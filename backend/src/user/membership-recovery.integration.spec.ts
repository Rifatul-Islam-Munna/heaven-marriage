import { MongoMemoryServer } from 'mongodb-memory-server';
import { createConnection, Connection, Model } from 'mongoose';
import { recoverMemberEntitlements } from './membership-recovery';
import { PlatformService } from './platform.service';
import { User, UserSchema } from './entities/user.entity';
import { QuestionConfigService } from '../profile-questions/question-config.service';

describe('Existing buyer entitlement recovery (isolated MongoDB)', () => {
  let mongo: MongoMemoryServer, db: Connection, users: Model<any>, platform: PlatformService;
  const at = new Date(Date.now() - 3 * 86400000);
  const expiry = new Date(at.getTime() + 30 * 86400000);
  const snapshot = { includedConnections: 4, assistedConnections: 3, durationDays: 30, fee: 900, serviceCharge: 100 };
  const account = (extra: any = {}) => users.create({ name: 'Existing member', role: 'user',
    isPublished: true, isPublishFromAdmin: true, verificationStatus: 'approved', ...extra });
  const savedTerm = (extra: any = {}) => ({ source: 'admin', startedAt: at, expiresAt: expiry,
    includedConnections: 4, assistedAllowance: 3, assistedUsed: 2, stage: 'connecting',
    adminNotes: 'Existing team progress', ...extra });
  async function paid(id: string, purpose = 'premium', extra: any = {}) {
    return db.collection(purpose === 'premium' ? 'premium_orders' : 'connection_orders').insertOne({
      id: 'existing-order', userId: id, paymentId: 'existing-payment', status: 'paid',
      gateway: 'zinipay', amount: 1000, paidAt: at, createdAt: at, quantity: 4,
      premiumSnapshot: snapshot, ...extra,
    });
  }
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    db = await createConnection(mongo.getUri(), { dbName: 'membership_recovery_tests' }).asPromise();
    users = db.model(User.name, UserSchema);
    platform = new PlatformService(db, users, {} as any, {} as any, new QuestionConfigService(db));
    await platform.onModuleInit();
  }, 120000);
  afterAll(async () => { await db?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    jest.restoreAllMocks();
    for (const collection of Object.values(db.collections)) await collection.deleteMany({});
    // Changed current pricing must never rewrite what previous buyers purchased.
    await db.collection('platform_settings').insertOne({ key: 'public', premium: { includedConnections: 99, durationDays: 365 } });
  });

  it('preserves legacy Premium flags, wallet and existing unlock access without imposing a new expiry', async () => {
    const member = await account({ isSubscriber: true, numberOfConnections: 2 });
    const candidate = await account();
    const id = String(member._id);
    const result = await platform.unlock(id, String(candidate._id));
    expect(result.profile.identityUnlocked).toBe(true);
    expect((await platform.summary(id)).accountType).toBe('premium');
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(1);
    expect(saved.premiumService).toBeUndefined();
    expect(saved.connectionGrants).toHaveLength(0);
  });

  it('repairs an existing admin term once on dashboard access without replacing its service progress', async () => {
    const member = await account({ isSubscriber: true, premiumService: savedTerm() });
    const id = String(member._id);
    await Promise.all(Array.from({ length: 8 }, () => platform.connections(id)));
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(4);
    expect(saved.premiumService).toEqual(member.toObject().premiumService);
    expect(saved.connectionGrants).toHaveLength(1);
    expect(saved.connectionGrants[0]).toMatchObject({ quantity: 4, used: 0, expiresAt: expiry });
    expect(saved.connectionAdjustments).toHaveLength(1);
    const candidate = await account();
    await platform.unlock(id, String(candidate._id));
    await platform.connections(id);
    expect((await users.findById(id)).numberOfConnections).toBe(3);
  });

  it('repairs paid Premium using its original snapshot, preserving an existing legacy membership', async () => {
    const member = await account({ isSubscriber: true });
    const id = String(member._id);
    await paid(id);
    await platform.connections(id);
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(4);
    expect(saved.premiumService).toBeUndefined();
    expect(saved.connectionGrants[0].expiresAt).toEqual(expiry);
    expect(saved.creditedPaymentIds).toContain('existing-payment');
    await platform.connections(id);
    expect((await users.findById(id)).numberOfConnections).toBe(4);
  });

  it('restores entirely missing paid Premium before building the dashboard summary', async () => {
    const member = await account();
    const id = String(member._id);
    await paid(id);
    const dashboard = await platform.summary(id);
    expect(dashboard).toMatchObject({ accountType: 'premium', connections: { remaining: 4 } });
    const saved = await users.findById(id).lean();
    expect(saved.premiumService).toMatchObject({ startedAt: at, expiresAt: expiry, assistedAllowance: 3, assistedUsed: 0 });
    expect(saved.premiumService.expiresAt.getTime() - saved.premiumService.startedAt.getTime()).toBe(30 * 86400000);
  });

  it('restores an old assisted-only purchase without inventing wallet credits', async () => {
    const member = await account(), id = String(member._id);
    await paid(id, 'premium', { premiumSnapshot: { ...snapshot, includedConnections: 0 } });
    expect((await platform.summary(id)).accountType).toBe('premium');
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(0);
    expect(saved.premiumService.assistedAllowance).toBe(3);
    expect(saved.connectionGrants).toHaveLength(0);
  });

  it('restores a missed activation when the old non-Premium flag was never explicitly disabled', async () => {
    const member = await account({ isSubscriber: false }), id = String(member._id);
    await paid(id);
    expect((await platform.summary(id)).accountType).toBe('premium');
    expect((await users.findById(id)).numberOfConnections).toBe(4);
  });

  it('never upgrades an unverified pending order to paid during recovery', async () => {
    const member = await account(), id = String(member._id);
    await paid(id, 'premium', { status: 'pending' });
    const before = await users.findById(id).lean();
    expect((await recoverMemberEntitlements(db, id, true)).every(x => !x.applied)).toBe(true);
    expect(await users.findById(id).lean()).toEqual(before);
    expect((await db.collection('premium_orders').findOne({ userId: id }))?.status).toBe('pending');
  });

  it.each(['premium', 'connections'])('subtracts already linked spending while recovering %s credits', async purpose => {
    const grantId = purpose === 'premium' ? 'premium:existing-payment' : 'existing-payment';
    const member = await account({ isSubscriber: true, connectionUnlocks: [
      { id: 'used-1', profileId: 'first', paymentId: grantId, status: 'active' },
      { id: 'used-2', profileId: 'second', paymentId: grantId, status: 'active' },
    ] });
    const id = String(member._id);
    await paid(id, purpose);
    await recoverMemberEntitlements(db, id, true);
    await recoverMemberEntitlements(db, id, true);
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(2);
    expect(saved.connectionGrants).toHaveLength(1);
    expect(saved.connectionGrants[0]).toMatchObject({ quantity: 4, used: 2 });
    expect(saved.connectionUnlocks).toHaveLength(2);
  });

  it('never replenishes an already credited, partially consumed grant', async () => {
    const member = await account({ isSubscriber: true, premiumService: savedTerm({ source: 'zinipay' }),
      numberOfConnections: 1, creditedPaymentIds: ['existing-payment'],
      connectionGrants: [{ id: 'premium:existing-payment', source: 'premium', quantity: 4, used: 3,
        status: 'active', createdAt: at, expiresAt: expiry }] });
    const id = String(member._id);
    await paid(id);
    const before = await users.findById(id).lean();
    expect((await recoverMemberEntitlements(db, id, true)).every(x => !x.applied)).toBe(true);
    expect(await users.findById(id).lean()).toEqual(before);
  });

  it('adds a missing deduplication marker without adding credits when a grant already exists', async () => {
    const member = await account({ isSubscriber: true, numberOfConnections: 1,
      connectionGrants: [{ id: 'premium:existing-payment', quantity: 4, used: 3, status: 'active' }] });
    const id = String(member._id);
    await paid(id);
    await recoverMemberEntitlements(db, id, true);
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(1);
    expect(saved.creditedPaymentIds).toContain('existing-payment');
    expect(saved.connectionGrants).toHaveLength(1);
  });

  it('flags credited payments without grants for review instead of recreating spent credits', async () => {
    const member = await account({ isSubscriber: true, creditedPaymentIds: ['existing-payment'] });
    const id = String(member._id);
    await paid(id);
    const results = await recoverMemberEntitlements(db, id, true);
    expect(results.some(x => x.status === 'review')).toBe(true);
    expect((await users.findById(id)).numberOfConnections).toBe(0);
  });

  it.each(['unallocatedBalance', 'manualGrant', 'legacyUnlock', 'legacyRequest', 'balanceReduction'])(
    'leaves ambiguous %s records untouched for review', async scenario => {
      const extra: any = { isSubscriber: true, premiumService: savedTerm() };
      if (scenario === 'unallocatedBalance') extra.numberOfConnections = 2;
      if (scenario === 'manualGrant') Object.assign(extra, { numberOfConnections: 4,
        connectionGrants: [{ id: 'adjustment:support', source: 'admin', quantity: 4, used: 0, status: 'active', createdAt: new Date() }] });
      if (scenario === 'legacyUnlock') extra.connectionUnlocks = [{ profileId: 'legacy', paymentId: 'legacy', status: 'active' }];
      if (scenario === 'balanceReduction') extra.connectionAdjustments = [{ delta: -4, createdAt: new Date() }];
      const member = await account(extra), id = String(member._id);
      if (scenario === 'legacyRequest') await db.collection('requestnumbers').insertOne({ userId: member._id, requestUserId: member._id });
      const before = await users.findById(id).lean();
      expect((await recoverMemberEntitlements(db, id, true)).some(x => x.status === 'review')).toBe(true);
      expect(await users.findById(id).lean()).toEqual(before);
    },
  );

  it('does not invent allowances from new pricing when the original receipt has no snapshot', async () => {
    const member = await account({ isSubscriber: true }), id = String(member._id);
    await paid(id, 'premium', { premiumSnapshot: null });
    expect((await recoverMemberEntitlements(db, id, true))[0].status).toBe('review');
    expect((await users.findById(id)).numberOfConnections).toBe(0);
  });

  it.each(['paused', 'disabled', 'refundedOrder', 'refundedGrant', 'refundedCase'])(
    'preserves %s membership decisions', async scenario => {
      const member = await account({ isSubscriber: scenario !== 'disabled',
        ...(scenario === 'paused' ? { premiumService: savedTerm({ stage: 'paused' }) } : {}),
        ...(scenario === 'refundedGrant' ? { connectionGrants: [{ id: 'premium:existing-payment', status: 'refunded', quantity: 4, used: 0 }] } : {}),
      });
      const id = String(member._id);
      await paid(id, 'premium', scenario === 'refundedOrder' ? { status: 'refunded' } : {});
      if (scenario === 'disabled') await db.collection('platform_audit').insertOne({
        target: id, action: 'premium.admin.deactivate', createdAt: new Date(),
      });
      if (scenario === 'refundedCase') await db.collection('service_cases').insertOne({ userId: id,
        kind: 'premium', paymentId: 'existing-payment', status: 'refunded' });
      const before = await users.findById(id).lean();
      expect((await recoverMemberEntitlements(db, id, true)).every(x => !x.applied)).toBe(true);
      expect(await users.findById(id).lean()).toEqual(before);
    },
  );

  it('does not renew expired purchases or turn expired credits into a fresh balance', async () => {
    const member = await account(), id = String(member._id);
    await paid(id, 'premium', { paidAt: new Date(Date.now() - 100 * 86400000) });
    await recoverMemberEntitlements(db, id, true);
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(0);
    expect(saved.isSubscriber).not.toBe(true);
    expect(saved.premiumService).toBeUndefined();
    expect(saved.connectionGrants[0].status).toBe('expired');
  });

  it('dry-runs without writes and predicts a single recovery for a paid admin term', async () => {
    const member = await account({ isSubscriber: true, premiumService: savedTerm() }), id = String(member._id);
    await paid(id);
    const before = await users.findById(id).lean();
    const preview = await recoverMemberEntitlements(db, id);
    expect(preview.filter(x => x.status === 'repair')).toHaveLength(1);
    expect(preview.filter(x => x.status === 'repair')[0].credits).toBe(4);
    expect(preview.every(x => !x.applied)).toBe(true);
    expect(await users.findById(id).lean()).toEqual(before);
    const applied = await recoverMemberEntitlements(db, id, true);
    expect(applied.filter(x => x.applied)).toHaveLength(1);
    expect((await users.findById(id)).numberOfConnections).toBe(4);
  });

  it.each([false, true])('safely skips a deleted member with an existing paid receipt (apply=%s)', async apply => {
    const member = await account(), id = String(member._id);
    await paid(id);
    await users.deleteOne({ _id: member._id });
    const results = await recoverMemberEntitlements(db, id, apply);
    expect(results.length).toBeGreaterThan(0);
    expect(results.every(result => result.status === 'unchanged' && !result.applied)).toBe(true);
    expect(await users.findById(id)).toBeNull();
  });

  it('re-checks order status when concurrent account changes force a retry', async () => {
    const member = await account({ isSubscriber: true }), id = String(member._id);
    await paid(id);
    const collection = db.collection('users');
    const failure = jest.spyOn(collection, 'updateOne').mockImplementationOnce(async () => {
      await db.collection('premium_orders').updateOne({ userId: id }, { $set: { status: 'refunded' } });
      return { modifiedCount: 0 } as any;
    });
    try { expect((await recoverMemberEntitlements(db, id, true)).every(x => !x.applied)).toBe(true); }
    finally { failure.mockRestore(); }
    expect((await users.findById(id)).numberOfConnections).toBe(0);
  });
});
