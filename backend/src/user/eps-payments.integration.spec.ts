import { MongoMemoryServer } from 'mongodb-memory-server';
import { createConnection, Connection, Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { PlatformService } from './platform.service';
import { QuestionConfigService } from '../profile-questions/question-config.service';
import { User, UserSchema, UserType } from './entities/user.entity';
import { EpsRequestError } from './eps.service';
import { EpsPaymentsController } from './eps-payments.controller';
import { buildIncomeReport } from './admin-income';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';

describe('EPS settlement and recovery (isolated MongoDB)', () => {
  let mongo: MongoMemoryServer, db: Connection, users: Model<any>, platform: PlatformService;
  let userId: string;
  const paymentId = '20261207123456789012';
  const eps = {
    mode: 'demo', merchantId: jest.fn(() => 'demo-merchant'), isConfigured: jest.fn(() => true),
    newTransactionId: jest.fn(() => paymentId), createInvoice: jest.fn(), verifyInvoice: jest.fn(),
    resultUrl: jest.fn((id, purpose) => `http://localhost:3000/payment/successfull?order_id=${id}&purpose=${purpose}`),
  };
  const legacy = { verifyInvoice: jest.fn() };
  const verified = { invoice_id: paymentId, amount: '250.50', status: 'COMPLETED', transaction_id: 'EPS1234' };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    db = await createConnection(mongo.getUri(), { dbName: 'eps_payment_tests' }).asPromise();
    users = db.model(User.name, UserSchema);
    platform = new PlatformService(db, users, legacy as any, {} as any, new QuestionConfigService(db), undefined, eps as any);
    await platform.onModuleInit();
  }, 120000);
  afterAll(async () => { await db?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    for (const collection of Object.values(db.collections)) await collection.deleteMany({});
    jest.clearAllMocks();
    eps.mode = 'demo';
    eps.verifyInvoice.mockReset().mockResolvedValue(verified);
    eps.createInvoice.mockReset().mockImplementation(async (_amount, id, purpose, _customer, reference) => {
      // Our durable payment reference must exist BEFORE contacting EPS.
      const order = await db.collection(purpose === 'premium' ? 'premium_orders' : 'connection_orders').findOne({ id });
      expect(order).toMatchObject({ paymentId: reference, status: 'pending', gateway: 'eps', gatewayMode: 'demo', gatewayMerchantId: 'demo-merchant' });
      return { paymentId: reference, paymentUrl: 'https://sandboxpg.eps.com.bd/PG?data=test', gatewayTransactionId: 'session-id' };
    });
    const user = await users.create({ name: 'EPS Member', email: 'member@example.com', phoneNumber: '01700000000',
      role: UserType.USER, numberOfConnections: 0 });
    userId = String(user._id);
  });

  async function order(purpose = 'connections', extra: any = {}) {
    const saved = { id: randomUUID(), paymentId, userId, amount: 250.50, currency: 'BDT',
      gateway: 'eps', gatewayMode: 'demo', gatewayMerchantId: 'demo-merchant', status: 'pending',
      createdAt: new Date(), quantity: 3, caseId: 'premium-case',
      premiumSnapshot: { fee: 250, serviceCharge: 0, includedConnections: 2, durationDays: 30 }, ...extra };
    await db.collection(purpose === 'premium' ? 'premium_orders' : 'connection_orders').insertOne(saved);
    return saved;
  }
  const execute = (purpose: string) => purpose === 'premium'
    ? platform.executePremiumPayment(paymentId) : platform.executePayment(paymentId);

  it('starts connection checkout using the server price and member contact', async () => {
    const pkg = await db.collection('pricings').insertOne({ title: '3 connections', originalPrice: 300,
      discountPrice: 250.50, numberOfConnections: 3, validityDays: 30 });
    await platform.createPayment(userId, String(pkg.insertedId));
    expect(eps.createInvoice).toHaveBeenCalledWith(250.50, expect.any(String), 'connections',
      expect.objectContaining({ email: 'member@example.com', phone: '01700000000' }), paymentId);
    const saved = await db.collection('connection_orders').findOne({ paymentId });
    expect(saved).toMatchObject({ currency: 'BDT', quantity: 3, amount: 250.50, gatewayTransactionId: 'session-id' });
    expect(legacy.verifyInvoice).not.toHaveBeenCalled();
  });

  it('starts Premium checkout and snapshots the configured entitlement', async () => {
    await db.collection('platform_settings').insertOne({ key: 'public', premium: { fee: 250, serviceCharge: 25,
      includedConnections: 2, durationDays: 60 } });
    await platform.createPremiumPayment(userId);
    expect(eps.createInvoice).toHaveBeenCalledWith(275, expect.any(String), 'premium', expect.any(Object), paymentId);
    expect(await db.collection('premium_orders').findOne({ paymentId })).toMatchObject({
      amount: 275, premiumSnapshot: expect.objectContaining({ includedConnections: 2, durationDays: 60 }),
    });
  });

  it.each(['connections', 'premium'])('settles %s once during concurrent callbacks and polls', async purpose => {
    await order(purpose);
    await db.collection('service_cases').insertOne({ id: 'premium-case', userId, kind: 'premium', status: 'pending' });
    await Promise.all(Array.from({ length: 12 }, () => execute(purpose)));
    const member = await users.findById(userId).lean();
    expect(member.numberOfConnections).toBe(purpose === 'premium' ? 2 : 3);
    expect(member.creditedPaymentIds).toEqual([paymentId]);
    expect(member.connectionGrants).toHaveLength(1);
    if (purpose === 'premium') {
      expect(member.premiumService.source).toBe('eps');
      expect(member.isSubscriber).toBe(true);
      expect(await db.collection('service_cases').findOne({ id: 'premium-case' })).toMatchObject({ status: 'active', method: 'eps' });
    }
    expect(await db.collection(purpose === 'premium' ? 'premium_orders' : 'connection_orders').findOne({ paymentId }))
      .toMatchObject({ status: 'paid', transactionId: 'EPS1234' });
  });

  it.each(['connections', 'premium'])('recovers %s when the browser and callback never arrive', async purpose => {
    await order(purpose);
    await platform.reconcileEpsPayments();
    expect((await users.findById(userId)).numberOfConnections).toBe(purpose === 'premium' ? 2 : 3);
    expect(eps.verifyInvoice).toHaveBeenCalledWith(paymentId, 'demo', 'demo-merchant');
  });

  it.each(['connections', 'premium'])('retains the %s reference after an ambiguous initialization timeout', async purpose => {
    eps.createInvoice.mockRejectedValue(new EpsRequestError('EPS initialize unavailable', true));
    const pkg = await db.collection('pricings').insertOne({ originalPrice: 250.50, numberOfConnections: 3 });
    await expect(purpose === 'premium' ? platform.createPremiumPayment(userId)
      : platform.createPayment(userId, String(pkg.insertedId))).rejects.toThrow();
    const saved = await db.collection(purpose === 'premium' ? 'premium_orders' : 'connection_orders').findOne({ paymentId });
    expect(saved).toMatchObject({ paymentId, status: 'pending' });
  });

  it('retries transient failures with durable backoff', async () => {
    await order();
    eps.verifyInvoice.mockRejectedValueOnce(new Error('network unavailable'));
    await platform.reconcileEpsPayments();
    await platform.reconcileEpsPayments();
    expect(eps.verifyInvoice).toHaveBeenCalledTimes(1);
    expect((await users.findById(userId)).numberOfConnections).toBe(0);
    await db.collection('connection_orders').updateOne({ paymentId }, { $set: { nextVerificationAt: new Date(0) } });
    await platform.reconcileEpsPayments();
    expect((await users.findById(userId)).numberOfConnections).toBe(3);
  });

  it.each(['connections', 'premium'])('recovers late %s success after an earlier Cancel status', async purpose => {
    await order(purpose, { createdAt: new Date(Date.now() - 3600000) });
    eps.verifyInvoice.mockResolvedValueOnce({ ...verified, status: 'FAILED' });
    await execute(purpose);
    const orders = db.collection(purpose === 'premium' ? 'premium_orders' : 'connection_orders');
    expect((await orders.findOne({ paymentId }))?.status).toBe('failed');
    await platform.reconcileEpsPayments();
    expect((await orders.findOne({ paymentId }))?.status).toBe('paid');
    expect((await users.findById(userId)).numberOfConnections).toBe(purpose === 'premium' ? 2 : 3);
  });

  it('keeps newly initialized Cancel sessions pending instead of expiring open checkout', async () => {
    await order();
    eps.verifyInvoice.mockResolvedValue({ ...verified, status: 'FAILED' });
    await platform.reconcileEpsPayments();
    expect((await db.collection('connection_orders').findOne({ paymentId }))?.status).toBe('pending');
    expect((await users.findById(userId)).numberOfConnections).toBe(0);
  });

  it.each(['connections', 'premium'])('recovers a %s DB failure after crediting without duplicate grants', async purpose => {
    await order(purpose);
    await db.collection('service_cases').insertOne({ id: 'premium-case', userId, kind: 'premium', status: 'pending' });
    const orders = db.collection(purpose === 'premium' ? 'premium_orders' : 'connection_orders');
    const original = orders.updateOne.bind(orders);
    const failure = jest.spyOn(orders, 'updateOne').mockImplementationOnce(async (filter: any, change: any) => {
      if (change.$set?.status === 'paid') throw new Error('DB acknowledgment lost');
      return original(filter, change) as any;
    });
    try { await expect(execute(purpose)).rejects.toThrow('DB acknowledgment lost'); }
    finally { failure.mockRestore(); }
    await platform.reconcileEpsPayments();
    expect((await orders.findOne({ paymentId }))?.status).toBe('paid');
    const member = await users.findById(userId).lean();
    expect(member.numberOfConnections).toBe(purpose === 'premium' ? 2 : 3);
    expect(member.connectionGrants).toHaveLength(1);
  });

  it('recovers a Premium case-save failure before marking the order paid', async () => {
    await order('premium');
    await db.collection('service_cases').insertOne({ id: 'premium-case', userId, kind: 'premium', status: 'pending' });
    const cases = db.collection('service_cases');
    const failure = jest.spyOn(cases, 'updateOne').mockRejectedValueOnce(new Error('case write unavailable'));
    try { await expect(platform.executePremiumPayment(paymentId)).rejects.toThrow('case write unavailable'); }
    finally { failure.mockRestore(); }
    expect((await db.collection('premium_orders').findOne({ paymentId }))?.status).toBe('pending');
    await platform.reconcileEpsPayments();
    expect((await cases.findOne({ id: 'premium-case' }))?.status).toBe('active');
    expect((await users.findById(userId)).numberOfConnections).toBe(2);
  });

  it('uses the stored demo environment after EPS_MODE switches to live', async () => {
    await order();
    eps.mode = 'live';
    await platform.executePayment(paymentId);
    expect(eps.verifyInvoice).toHaveBeenCalledWith(paymentId, 'demo', 'demo-merchant');
  });

  it.each([{ amount: '1.00' }, { invoice_id: 'wrong-id' }, { status: 'PENDING' }, { amount: NaN }])(
    'denies activation for mismatched or unverified payment %j', async override => {
      await order('premium');
      eps.verifyInvoice.mockResolvedValue({ ...verified, ...override });
      expect((await platform.executePremiumPayment(paymentId)).success).toBe(false);
      expect((await users.findById(userId)).isSubscriber).not.toBe(true);
      expect((await users.findById(userId)).numberOfConnections).toBe(0);
    },
  );

  it('requires order ownership for status polling', async () => {
    const saved = await order();
    await expect(platform.paymentStatus('someone-else', saved.id, 'connections')).rejects.toThrow('unavailable');
    expect(eps.verifyInvoice).not.toHaveBeenCalled();
  });

  it('never reactivates refunded orders', async () => {
    await order('premium', { status: 'refunded' });
    expect((await platform.executePremiumPayment(paymentId)).success).toBe(false);
    expect(eps.verifyInvoice).not.toHaveBeenCalled();
  });

  it('handles GET and POST callbacks through server verification and redirects to the result page', async () => {
    const saved = await order();
    const controller = new EpsPaymentsController(platform);
    const res = { redirect: jest.fn() };
    await controller.get(saved.id, 'connections', res as any);
    await controller.post(saved.id, 'connections', res as any);
    expect(res.redirect).toHaveBeenCalledWith(303, expect.stringContaining('/payment/successfull?'));
    expect(eps.verifyInvoice).toHaveBeenCalledTimes(1);
    expect((await users.findById(userId)).numberOfConnections).toBe(3);
    await expect(controller.get(saved.id, 'other', res as any)).rejects.toThrow('Invalid EPS order');
  });

  it('accepts real HTTP callbacks but ignores forged success fields', async () => {
    const saved = await order();
    eps.verifyInvoice.mockResolvedValue({ ...verified, status: 'PENDING' });
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }])],
      controllers: [EpsPaymentsController], providers: [{ provide: PlatformService, useValue: platform }],
    }).compile();
    const app = module.createNestApplication();
    await app.init();
    try {
      await request(app.getHttpServer()).get(`/user/eps-payment-callback/connections/${saved.id}/success`)
        .query({ order_id: saved.id, purpose: 'connections', status: 'Success', totalAmount: 0 })
        .expect(303).expect('Location', /\/payment\/successfull\?/);
      expect((await users.findById(userId)).numberOfConnections).toBe(0);
      eps.verifyInvoice.mockResolvedValue(verified);
      const result = await request(app.getHttpServer()).post(`/user/eps-payment-callback/connections/${saved.id}/failed`)
        .query({ order_id: saved.id, purpose: 'connections' }).send({ Status: 'Failed', amount: 0 }).expect(303);
      expect(result.headers.location).toContain('/payment/successfull?');
      expect((await users.findById(userId)).numberOfConnections).toBe(3);
    } finally { await app.close(); }
  });

  it('reports live EPS income separately and excludes demo money', () => {
    const now = new Date();
    const live = { gateway: 'eps', gatewayMode: 'live', status: 'paid', amount: 250.50, currency: 'BDT', paidAt: now };
    const demo = { ...live, gatewayMode: 'demo', amount: 99999 };
    const report = buildIncomeReport([live, demo], [], now);
    expect(report.current.epsNet).toBe(250.50);
    expect(report.current.net).toBe(250.50);
    expect(report.recent[0].method).toBe('EPS');
  });
});
