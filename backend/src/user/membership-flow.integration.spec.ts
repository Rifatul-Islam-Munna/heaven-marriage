import { MongoMemoryServer } from 'mongodb-memory-server';
import { createConnection, Connection, Model } from 'mongoose';
import { PlatformService } from './platform.service';
import { PremiumAdminService } from './premium-admin.service';
import { UserService } from './user.service';
import { User, UserSchema } from './entities/user.entity';
import { QuestionConfigService } from '../profile-questions/question-config.service';

describe('Premium, credits, unlock and dashboard flow (isolated MongoDB)', () => {
  let mongo: MongoMemoryServer, db: Connection, users: Model<any>;
  let platform: PlatformService, premiumAdmin: PremiumAdminService;
  let phoneSequence = 0;
  const eps = { verifyInvoice: jest.fn() };
  const account = (extra: any = {}) => users.create({
    name: 'Member', role: 'user', isPublished: true, isPublishFromAdmin: true,
    verificationStatus: 'approved', phoneNumber: String(1700000000 + ++phoneSequence).padStart(11, '0'), ...extra,
  });
  const requests = (id: string, page = 1, limit = 10) =>
    UserService.prototype.getMyRequests.call({ platform }, id, { page, limit });
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    db = await createConnection(mongo.getUri(), { dbName: 'membership_flow_tests' }).asPromise();
    users = db.model(User.name, UserSchema);
    platform = new PlatformService(db, users, {} as any, {} as any,
      new QuestionConfigService(db), undefined, eps as any);
    premiumAdmin = new PremiumAdminService(db, users, platform);
    await platform.onModuleInit();
  }, 120000);
  afterAll(async () => { await db?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    for (const collection of Object.values(db.collections)) await collection.deleteMany({});
    jest.restoreAllMocks();
    eps.verifyInvoice.mockReset();
    await db.collection('platform_settings').insertOne({ key: 'public', premium: {
      includedConnections: 2, assistedConnections: 3, durationDays: 30,
    } });
  });

  it('grants configured credits once for concurrent Member Management activations', async () => {
    const member = await account();
    const id = String(member._id);
    await Promise.all(Array.from({ length: 8 }, () => platform.adminTogglePremium('admin', id, true)));
    const saved = await users.findById(id).lean();
    expect(saved).toMatchObject({ isSubscriber: true, numberOfConnections: 2,
      premiumService: { assistedAllowance: 3, includedConnections: 2 } });
    expect(saved.connectionGrants).toHaveLength(1);
    const candidate = await account();
    await platform.unlock(id, String(candidate._id));
    expect((await requests(id)).data[0].requestUserId.phoneNumber).toBe(candidate.phoneNumber);
    expect((await platform.summary(id)).connections.remaining).toBe(1);
  });

  it('grants credits atomically with Premium Admin term edits', async () => {
    const member = await account({ isSubscriber: true }); // Legacy flag without a service term.
    const id = String(member._id);
    const expiresAt = new Date(Date.now() + 45 * 86400000).toISOString();
    await premiumAdmin.update('admin', id, { activate: true, stage: 'shortlisting',
      adminNotes: 'Preferences recorded', expiresAt, reason: 'Verified manual activation' });
    await premiumAdmin.update('admin', id, { activate: true, reason: 'Retry manual activation' });
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(2);
    expect(saved.connectionGrants).toHaveLength(1);
    expect(saved.connectionGrants[0].expiresAt.toISOString()).toBe(expiresAt);
    expect(saved.premiumService).toMatchObject({ stage: 'shortlisting', adminNotes: 'Preferences recorded' });
  });

  it('does not double-grant when both admin activation screens race', async () => {
    const member = await account();
    const id = String(member._id);
    await Promise.allSettled([
      platform.adminTogglePremium('admin', id, true),
      premiumAdmin.update('admin', id, { activate: true, reason: 'Verified manual activation' }),
    ]);
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(2);
    expect(saved.connectionGrants).toHaveLength(1);
  });

  it('resumes an unexpired term without renewing credits or resetting service usage', async () => {
    const member = await account();
    const id = String(member._id);
    await platform.adminTogglePremium('admin', id, true);
    await users.updateOne({ _id: id }, { $set: { 'premiumService.assistedUsed': 1 } });
    const startedAt = (await users.findById(id)).premiumService.startedAt;
    await premiumAdmin.update('admin', id, { activate: false, reason: 'Temporarily pause service' });
    await platform.adminTogglePremium('admin', id, true);
    await platform.adminTogglePremium('admin', id, false);
    await premiumAdmin.update('admin', id, { activate: true, reason: 'Resume existing service' });
    const saved = await users.findById(id).lean();
    expect(saved).toMatchObject({ isSubscriber: true, numberOfConnections: 2,
      premiumService: { stage: 'onboarding', assistedUsed: 1, startedAt } });
    expect(saved.connectionGrants).toHaveLength(1);
  });

  it.each(['toggle', 'premiumAdmin', 'serviceCase'])('renews expired terms through %s with usable included credits', async route => {
    const member = await account({ isSubscriber: true,
      premiumService: { expiresAt: new Date(0), assistedUsed: 3, includedConnections: 2 } });
    const id = String(member._id);
    if (route === 'toggle') await platform.adminTogglePremium('admin', id, true);
    else if (route === 'premiumAdmin') await premiumAdmin.update('admin', id,
      { activate: true, reason: 'Verified membership renewal' });
    else {
      await db.collection('service_cases').insertOne({ id: 'manual-case', userId: id, kind: 'premium', status: 'paid' });
      await platform.caseAction('admin', 'manual-case', { status: 'active', reason: 'Verified membership renewal' });
      await platform.caseAction('admin', 'manual-case', { status: 'active', reason: 'Retry membership renewal' });
    }
    const saved = await users.findById(id).lean();
    expect(saved.numberOfConnections).toBe(2);
    expect(saved.connectionGrants).toHaveLength(1);
    expect(saved.premiumService.assistedUsed).toBe(0);
    expect((await platform.summary(id)).accountType).toBe('premium');
  });

  it('keeps assisted-only plans separate from wallet credits', async () => {
    await db.collection('platform_settings').updateOne({ key: 'public' }, { $set: { 'premium.includedConnections': 0 } });
    const member = await account();
    await platform.adminTogglePremium('admin', String(member._id), true);
    const saved = await users.findById(member._id).lean();
    expect(saved.premiumService.assistedAllowance).toBe(3);
    expect(saved.numberOfConnections).toBe(0);
    expect(saved.connectionGrants).toHaveLength(0);
  });

  it('returns existing unlock at zero balance without a second deduction', async () => {
    const member = await account({ numberOfConnections: 1 });
    const candidate = await account();
    const id = String(member._id), target = String(candidate._id);
    await platform.unlock(id, target);
    expect(await platform.unlock(id, target)).toMatchObject({ alreadyUnlocked: true,
      profile: { identityUnlocked: true }, userData: { numberOfConnections: 0 } });
    expect((await requests(id)).data).toHaveLength(1);
  });

  it('shows newest active unlocks first, with stable IDs and working pagination', async () => {
    const member = await account();
    const candidates = await Promise.all(Array.from({ length: 12 }, () => account()));
    const unlocks = candidates.map((candidate, i) => ({ id: 'unlock-' + i,
      profileId: String(candidate._id), status: 'active', createdAt: new Date(1000 + i) }));
    await users.updateOne({ _id: member._id }, { $set: { connectionUnlocks: [
      ...unlocks, { profileId: '', status: 'refund', createdAt: new Date() },
      { profileId: String(candidates[0]._id), status: 'revoked', createdAt: new Date() },
    ] } });
    await db.collection('requestnumbers').insertOne({ userId: member._id,
      requestUserId: candidates[0]._id, createdAt: new Date(0) });
    const first = await requests(String(member._id));
    expect(first).toMatchObject({ totalItems: 12, totalPages: 2, hasNextPage: true, hasPreviousPage: false });
    expect(first.data[0]).toMatchObject({ _id: 'unlock-11', profileId: String(candidates[11]._id),
      requestUserId: { identityUnlocked: true } });
    const second = await requests(String(member._id), 2);
    expect(second).toMatchObject({ hasNextPage: false, hasPreviousPage: true });
    expect(second.data).toHaveLength(2);
    expect((await platform.connections(String(member._id))).used).toBe(12);
  });

  it('retains unavailable history without disclosing unpublished contact details', async () => {
    const member = await account({ numberOfConnections: 1 }), candidate = await account();
    await platform.unlock(String(member._id), String(candidate._id));
    await users.updateOne({ _id: candidate._id }, { $set: { isPublished: false } });
    const history = await requests(String(member._id));
    expect(history.data).toHaveLength(1);
    expect(history.data[0].requestUserId).toBeNull();
    expect(history.data[0]._id).toBeTruthy();
  });

  it('reports persisted unlock success even if audit storage fails', async () => {
    const member = await account({ numberOfConnections: 1 }), candidate = await account();
    jest.spyOn(platform, 'audit').mockRejectedValueOnce(new Error('Audit unavailable'));
    const result = await platform.unlock(String(member._id), String(candidate._id));
    expect(result.profile.identityUnlocked).toBe(true);
    expect(result.userData.numberOfConnections).toBe(0);
    expect((await requests(String(member._id))).data).toHaveLength(1);
  });

  it.each(['connections', 'premium'])('carries verified %s payment through unlock and dashboard without duplicate credits', async purpose => {
    const member = await account(), candidate = await account();
    const id = String(member._id), paymentId = purpose + '-payment';
    const orders = db.collection(purpose === 'premium' ? 'premium_orders' : 'connection_orders');
    await orders.insertOne({ id: purpose + '-order', userId: id, paymentId, status: 'pending',
      gateway: 'eps', gatewayMode: 'live', gatewayMerchantId: 'merchant', amount: 500,
      quantity: 3, caseId: 'premium-case', createdAt: new Date(),
      premiumSnapshot: { includedConnections: 2, assistedConnections: 3, durationDays: 30 } });
    await db.collection('service_cases').insertOne({ id: 'premium-case', userId: id, kind: 'premium', status: 'pending' });
    eps.verifyInvoice.mockResolvedValue({ invoice_id: paymentId, status: 'COMPLETED', amount: '500', transaction_id: 'verified' });
    const settle = () => purpose === 'premium' ? platform.executePremiumPayment(paymentId) : platform.executePayment(paymentId);
    expect(await settle()).toEqual({ success: true });
    const credits = purpose === 'premium' ? 2 : 3;
    expect((await users.findById(id)).numberOfConnections).toBe(credits);
    const unlocked = await platform.unlock(id, String(candidate._id));
    expect(unlocked.profile.identityUnlocked).toBe(true);
    expect((await requests(id)).data[0].requestUserId.phoneNumber).toBe(candidate.phoneNumber);
    expect((await platform.summary(id)).connections).toMatchObject({ used: 1, remaining: credits - 1 });
    await settle();
    expect((await users.findById(id)).numberOfConnections).toBe(credits - 1);
    expect((await orders.findOne({ paymentId }))?.status).toBe('paid');
  });
});
