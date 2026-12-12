import { MongoMemoryServer } from 'mongodb-memory-server';
import { createConnection, Connection, Model } from 'mongoose';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { getConnectionToken } from '@nestjs/mongoose';
import request from 'supertest';
import { AuthGuard } from '../lib/auth.guard';
import { RolesGuard } from '../lib/roles.guard';
import { User, UserSchema } from './entities/user.entity';
import { PremiumAdminService } from './premium-admin.service';
import { PremiumAdminController } from './premium-admin.controller';
import { PlatformService } from './platform.service';
import { QuestionConfigService } from '../profile-questions/question-config.service';

describe('Admin correction of existing Premium phone unlock allowance', () => {
  let mongo: MongoMemoryServer, db: Connection, users: Model<any>, platform: PlatformService;
  let admin: any, service: PremiumAdminService, app: any, jwt: JwtService;
  const secret = 'isolated-wallet-upgrade-tests';
  const at = new Date(Date.now() - 86400000), expiry = new Date(Date.now() + 30 * 86400000);
  const term = (extra: any = {}) => ({ source: 'admin', startedAt: at, expiresAt: expiry,
    includedConnections: 0, assistedAllowance: 3, assistedUsed: 2, stage: 'connecting', adminNotes: 'Keep progress', ...extra });
  const member = (extra: any = {}) => users.create({ name: 'Existing buyer', role: 'user', isSubscriber: true,
    premiumService: term(), isPublished: true, isPublishFromAdmin: true, verificationStatus: 'approved', ...extra });
  const preview = (extra: any = {}) => service.previewWalletUpgrade(String(admin._id), {
    target: 3, reason: 'Correct three Premium phone unlocks', ...extra });
  const apply = (id: string) => service.applyWalletUpgrade(String(admin._id), id);
  async function paid(id: string, extra: any = {}) {
    await db.collection('premium_orders').insertOne({ id: 'old-order', userId: id, paymentId: 'old-payment',
      status: 'paid', paidAt: at, createdAt: at, amount: 1000, gateway: 'zinipay',
      premiumSnapshot: { includedConnections: 0, assistedConnections: 3, durationDays: 31, fee: 1000, serviceCharge: 0 }, ...extra });
  }
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    db = await createConnection(mongo.getUri(), { dbName: 'premium_wallet_upgrade_tests' }).asPromise();
    users = db.model(User.name, UserSchema);
    platform = new PlatformService(db, users, {} as any, {} as any, new QuestionConfigService(db));
    await platform.onModuleInit();
    service = new PremiumAdminService(db, users, platform);
    const module = await Test.createTestingModule({ controllers: [PremiumAdminController], providers: [
      { provide: PremiumAdminService, useValue: service }, { provide: getConnectionToken(), useValue: db },
      { provide: ConfigService, useValue: new ConfigService({ ACCESS_TOKEN: secret }) },
      JwtService, AuthGuard, RolesGuard,
    ] }).compile();
    app = module.createNestApplication(); await app.init(); jwt = module.get(JwtService);
  }, 120000);
  afterAll(async () => { await app?.close(); await db?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    jest.restoreAllMocks();
    for (const collection of Object.values(db.collections)) await collection.deleteMany({});
    admin = await users.create({ name: 'Admin', role: 'admin' });
    await db.collection('platform_settings').insertOne({ key: 'public', premium: { includedConnections: 0 } });
  });

  it('previews without wallet writes, then grants three usable phone unlocks to an existing admin Premium member', async () => {
    const buyer = await member(), id = String(buyer._id);
    const p = await preview();
    expect(p).toMatchObject({ members: 1, credits: 3 });
    expect((await users.findById(id)).numberOfConnections).toBe(0);
    expect(p.rows[0]).not.toHaveProperty('fingerprint');
    const result = await apply(p.id);
    expect(result).toMatchObject({ applied: 1, credits: 3 });
    const saved = await users.findById(id).lean();
    expect(saved.premiumService).toMatchObject({ assistedUsed: 2, stage: 'connecting', adminNotes: 'Keep progress', expiresAt: expiry, includedConnections: 3 });
    expect(saved.connectionAdjustments[0]).toMatchObject({ actor: String(admin._id), delta: 3, type: 'premium-wallet-upgrade' });
    for (let i = 0; i < 3; i++) {
      const candidate = await member({ isSubscriber: false, premiumService: undefined, phoneNumber: '0170000000' + i });
      const unlocked = await platform.unlock(id, String(candidate._id));
      expect(unlocked.profile.phoneNumber).toBe(candidate.phoneNumber);
    }
    const fourth = await member({ isSubscriber: false, premiumService: undefined });
    await expect(platform.unlock(id, String(fourth._id))).rejects.toThrow('Not enough connections');
    expect((await preview()).members).toBe(0);
    expect((await users.findById(id)).numberOfConnections).toBe(0);
    expect((await db.collection('platform_settings').findOne({ key: 'public' }))?.premium.includedConnections).toBe(0);
  });

  it('upgrades an already paid zero-wallet plan without rewriting its receipt or duplicating during recovery', async () => {
    const buyer = await member({ premiumService: term({ source: 'zinipay' }), creditedPaymentIds: ['old-payment'] });
    const id = String(buyer._id); await paid(id);
    const p = await preview(); await apply(p.id);
    await platform.connections(id); await platform.connections(id);
    expect((await users.findById(id)).numberOfConnections).toBe(3);
    expect((await db.collection('premium_orders').findOne({ userId: id }))?.premiumSnapshot.includedConnections).toBe(0);
  });

  it('counts existing and spent Premium credits instead of refilling a consumed allowance', async () => {
    await member({ numberOfConnections: 1, premiumService: term({ includedConnections: 3 }),
      connectionGrants: [{ id: 'premium:paid', source: 'premium', quantity: 3, used: 2, status: 'active', createdAt: at, expiresAt: expiry }] });
    const p = await preview();
    expect(p).toMatchObject({ members: 0, credits: 0 });
    expect(p.rows[0]).toMatchObject({ status: 'unchanged', used: 2 });
  });

  it('only adds the missing part of a smaller original Premium allowance', async () => {
    const buyer = await member({ numberOfConnections: 1, premiumService: term({ includedConnections: 2 }),
      connectionGrants: [{ id: 'premium:paid', source: 'premium', quantity: 2, used: 1, status: 'active', createdAt: at, expiresAt: expiry }] });
    const p = await preview();
    expect(p).toMatchObject({ members: 1, credits: 1 });
    await apply(p.id);
    expect((await users.findById(buyer._id)).numberOfConnections).toBe(2);
    expect((await preview()).credits).toBe(0);
  });

  it('counts two legacy phone unlocks toward the three total', async () => {
    const buyer = await member({ premiumService: undefined, connectionUnlocks: [
      { profileId: 'first', status: 'active', paymentId: 'legacy', createdAt: at },
      { profileId: 'second', status: 'active', paymentId: 'legacy', createdAt: at },
    ] });
    const p = await preview(); expect(p.rows[0]).toMatchObject({ used: 2, additional: 1 });
    await apply(p.id);
    expect((await users.findById(buyer._id)).numberOfConnections).toBe(1);
    expect((await preview()).credits).toBe(0);
  });

  it.each(['manual', 'unallocated'])('does not duplicate previously granted %s wallet credits', async kind => {
    await member({ numberOfConnections: 3, ...(kind === 'manual' ? { connectionGrants: [
      { id: 'adjustment:support', source: 'admin', quantity: 3, used: 0, status: 'active', createdAt: at },
    ] } : {}) });
    expect((await preview()).credits).toBe(0);
  });

  it('preserves separately purchased wallet packages while adding the missing Premium allowance', async () => {
    const buyer = await member({ numberOfConnections: 3, connectionGrants: [
      { id: 'extra-package', quantity: 5, used: 2, status: 'active', createdAt: at },
    ] });
    const p = await preview(); expect(p.credits).toBe(3); await apply(p.id);
    const saved = await users.findById(buyer._id).lean();
    expect(saved.numberOfConnections).toBe(6);
    expect(saved.connectionGrants.find(g => g.id === 'extra-package')).toMatchObject({ quantity: 5, used: 2 });
  });

  it('restores a paid missing membership and grants its corrected allowance', async () => {
    const buyer = await member({ isSubscriber: false, premiumService: undefined });
    await paid(String(buyer._id));
    const p = await preview(); expect(p.members).toBe(1); await apply(p.id);
    const saved = await users.findById(buyer._id).lean();
    expect(saved).toMatchObject({ isSubscriber: true, numberOfConnections: 3 });
    expect(saved.premiumService.startedAt).toEqual(at);
    await platform.connections(String(buyer._id));
    expect((await users.findById(buyer._id)).numberOfConnections).toBe(3);
  });

  it('covers an uncredited original two-credit order without adding it again later', async () => {
    const buyer = await member({ premiumService: term({ source: 'zinipay', includedConnections: 2 }) });
    const id = String(buyer._id);
    await paid(id, { premiumSnapshot: { includedConnections: 2, assistedConnections: 3, durationDays: 31 } });
    const p = await preview(); expect(p.credits).toBe(3); await apply(p.id);
    await platform.connections(id);
    expect((await users.findById(id)).numberOfConnections).toBe(3);
  });

  it.each(['paused', 'expired', 'refunded', 'disabled'])('skips %s memberships', async kind => {
    const buyer = await member({ ...(kind === 'paused' ? { premiumService: term({ stage: 'paused' }) } : {}),
      ...(kind === 'expired' ? { premiumService: term({ expiresAt: new Date(0) }) } : {}),
      ...(kind === 'disabled' ? { isSubscriber: false } : {}),
      ...(kind === 'refunded' ? { premiumService: term({ source: 'zinipay' }) } : {}) });
    if (kind === 'refunded') await paid(String(buyer._id), { status: 'refunded' });
    expect((await preview()).members).toBe(0);
  });

  it('flags ambiguous previously credited orders for individual review', async () => {
    const buyer = await member({ premiumService: term({ source: 'zinipay', includedConnections: 3 }), creditedPaymentIds: ['old-payment'] });
    await paid(String(buyer._id), { premiumSnapshot: { includedConnections: 3, assistedConnections: 3, durationDays: 31 } });
    const p = await preview(); expect(p.members).toBe(0); expect(p.rows[0].status).toBe('review');
  });

  it('skips accounts changed after preview and allows a fresh preview', async () => {
    const buyer = await member(); const p = await preview();
    await users.updateOne({ _id: buyer._id }, { $inc: { numberOfConnections: 1 } });
    const result = await apply(p.id);
    expect(result).toMatchObject({ applied: 0, credits: 0, review: 1 });
    expect((await users.findById(buyer._id)).numberOfConnections).toBe(1);
    const next = await preview(); expect(next.credits).toBe(2); await apply(next.id);
    expect((await users.findById(buyer._id)).numberOfConnections).toBe(3);
  });

  it('rechecks refund eligibility when applying a preview', async () => {
    const buyer = await member({ premiumService: term({ source: 'zinipay' }) });
    const id = String(buyer._id); await paid(id);
    const p = await preview();
    await db.collection('premium_orders').updateOne({ userId: id }, { $set: { status: 'refunded' } });
    expect((await apply(p.id)).applied).toBe(0);
    expect((await users.findById(id)).numberOfConnections).toBe(0);
  });

  it('handles concurrent applies and repeated clicks without duplicate credits', async () => {
    const buyer = await member(); const p = await preview();
    await Promise.all([apply(p.id), apply(p.id), apply(p.id)]); await apply(p.id);
    const saved = await users.findById(buyer._id).lean();
    expect(saved.numberOfConnections).toBe(3); expect(saved.connectionAdjustments).toHaveLength(1);
    expect(saved.connectionGrants).toHaveLength(1);
    expect((await preview()).members).toBe(0);
  });

  it('resumes a partial apply after audit failure without granting credits twice', async () => {
    const buyer = await member(); const p = await preview();
    const audit = jest.spyOn(db.collection('platform_audit'), 'updateOne').mockRejectedValueOnce(new Error('Audit DB temporarily unavailable'));
    try { await expect(apply(p.id)).rejects.toThrow('temporarily unavailable'); }
    finally { audit.mockRestore(); }
    expect((await users.findById(buyer._id)).numberOfConnections).toBe(3);
    expect(await apply(p.id)).toMatchObject({ applied: 1, credits: 3 });
    expect((await users.findById(buyer._id)).numberOfConnections).toBe(3);
    expect((await users.findById(buyer._id)).connectionAdjustments).toHaveLength(1);
    expect(await db.collection('platform_audit').findOne({ target: p.id })).toMatchObject({ actor: String(admin._id), action: 'premium.wallet.upgrade' });
  });

  it('requires a valid reason, target and unexpired preview', async () => {
    await member();
    await expect(preview({ target: -1 })).rejects.toThrow();
    await expect(preview({ reason: '' })).rejects.toThrow();
    await expect(preview({ target: 3.5 })).rejects.toThrow();
    const p = await preview();
    await db.collection('premium_wallet_upgrades').updateOne({ id: p.id }, { $set: { expiresAt: new Date(0) } });
    await expect(apply(p.id)).rejects.toThrow('expired');
    const other = await users.create({ name: 'Other admin', role: 'admin' });
    await expect(service.applyWalletUpgrade(String(other._id), p.id)).rejects.toThrow('unavailable');
  });

  it('paginates all eligible members in batches of 100', async () => {
    await users.insertMany(Array.from({ length: 101 }, () => ({ name: 'Buyer', role: 'user', isSubscriber: true, premiumService: term() })));
    const first = await preview(); expect(first.rows).toHaveLength(100); expect(first.next).toBeTruthy();
    const second = await preview({ after: first.next }); expect(second.rows).toHaveLength(1); expect(second.next).toBeNull();
    expect(new Set([...first.rows, ...second.rows].map(row => row.memberId)).size).toBe(101);
  });

  it('protects both HTTP actions from users and managers, even managers with upgrades permission', async () => {
    await member();
    const manager = await users.create({ name: 'Manager', role: 'manager', dashboardPermissions: ['upgrades'] });
    const buyer = await users.create({ name: 'Ordinary user', role: 'user' });
    const path = '/platform/admin/premium-members/wallet-upgrade';
    const token = (u: any) => jwt.sign({ id: String(u._id), role: u.role, authVersion: 0 }, { secret });
    await request(app.getHttpServer()).post(path + '/preview').send({ target: 3, reason: 'Correct allowance' }).expect(401);
    for (const account of [manager, buyer]) {
      await request(app.getHttpServer()).post(path + '/preview').set('access_token', token(account))
        .send({ target: 3, reason: 'Correct allowance' }).expect(403);
      await request(app.getHttpServer()).post(path + '/forged/apply').set('access_token', token(account)).send({}).expect(403);
    }
    const response = await request(app.getHttpServer()).post(path + '/preview').set('access_token', token(admin))
      .send({ target: 3, reason: 'Correct allowance' }).expect(201);
    await request(app.getHttpServer()).post(path + '/' + response.body.id + '/apply').set('access_token', token(admin)).send({}).expect(201);
  });
});
