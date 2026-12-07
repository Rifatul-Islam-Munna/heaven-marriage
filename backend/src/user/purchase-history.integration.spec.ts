import { MongoMemoryServer } from 'mongodb-memory-server';
import { Connection, createConnection } from 'mongoose';
import { memberPurchaseHistory } from './purchase-history';

describe('Member purchase history (isolated MongoDB)', () => {
  let mongo: MongoMemoryServer, db: Connection;
  const actor = '507f1f77bcf86cd799439011';
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    db = await createConnection(mongo.getUri(), { dbName: 'member_purchase_history_tests' }).asPromise();
  }, 120000);
  afterAll(async () => { await db?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    await db.collection('connection_orders').deleteMany({});
    await db.collection('premium_orders').deleteMany({});
  });
  const row = (id: string, extra = {}) => ({ id, userId: actor, amount: 250.50, currency: 'BDT', status: 'paid',
    gateway: 'eps', gatewayMode: 'live', quantity: 3, packageName: '3 connections', createdAt: new Date(), ...extra });
  const history = (query: Record<string, unknown> = {}) => memberPurchaseHistory(db, actor, query);

  it('merges only the authenticated member’s connection and Premium purchases', async () => {
    await db.collection('connection_orders').insertMany([
      row('own-connections', { createdAt: new Date('2026-12-01') }), row('other-connections', { userId: 'other-member' }),
      row('free-adjustment', { amount: 0, paymentId: 'adjustment:free' }),
    ]);
    await db.collection('premium_orders').insertMany([
      row('own-premium', { createdAt: new Date('2026-12-02') }), row('other-premium', { userId: 'other-member' }),
    ]);
    const result = await history();
    expect(result.totalItems).toBe(2);
    expect(result.data.map(purchase => purchase.orderId)).toEqual(['own-premium', 'own-connections']);
    expect(result.data[0]).toMatchObject({ purpose: 'premium', title: 'Premium membership', quantity: 0 });
    expect(result.data[1]).toMatchObject({ purpose: 'connections', title: '3 connections', quantity: 3, amount: 250.50 });
  });

  it('returns receipt fields without account IDs or internal order data', async () => {
    await db.collection('premium_orders').insertOne(row('receipt', { premiumSnapshot: { adminNotes: 'private-secret' },
      paymentFailure: { details: 'private-secret' }, transactionId: 'EPS123', paymentId: '202612070000001', paidAt: new Date() }));
    const result = await history();
    expect(result.data[0]).toMatchObject({ orderId: 'receipt', transactionId: 'EPS123', gateway: 'eps' });
    expect(result.data[0].userId).toBeUndefined();
    expect(result.data[0]._id).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('private-secret');
  });

  it('paginates across both order types and clamps unavailable pages', async () => {
    await db.collection('connection_orders').insertMany(Array.from({ length: 7 }, (_, i) => row('connection-' + i, { createdAt: new Date(i * 2000) })));
    await db.collection('premium_orders').insertMany(Array.from({ length: 7 }, (_, i) => row('premium-' + i, { createdAt: new Date(i * 2000 + 1000) })));
    const first = await history();
    expect(first).toMatchObject({ page: 1, limit: 6, totalPages: 3, totalItems: 14, hasNextPage: true, hasPreviousPage: false });
    expect(first.data).toHaveLength(6);
    expect(first.data[0].orderId).toBe('premium-6');
    const last = await history({ page: 999 });
    expect(last).toMatchObject({ page: 3, hasNextPage: false, hasPreviousPage: true });
    expect(last.data.map(purchase => purchase.orderId)).toEqual(['premium-0', 'connection-0']);
    const ids = new Set([...first.data, ...(await history({ page: 2 })).data, ...last.data].map(purchase => purchase.orderId));
    expect(ids.size).toBe(14);
  });

  it('preserves paid, pending, unsuccessful and refunded states', async () => {
    for (const status of ['paid', 'pending', 'pending_manual', 'failed', 'refunded'])
      await db.collection('connection_orders').insertOne(row(status, { status }));
    expect((await history()).data.map(purchase => purchase.status).sort()).toEqual(['failed', 'paid', 'pending', 'pending_manual', 'refunded']);
  });

  it('returns a usable empty state', async () => {
    expect(await history()).toEqual({ data: [], page: 1, limit: 6, totalItems: 0, totalPages: 1, hasNextPage: false, hasPreviousPage: false });
  });

  it.each([{ page: 0 }, { page: 'wrong' }, { page: -1 }, { limit: 51 }, { limit: [] }])('rejects invalid pagination %j', async query => {
    await expect(history(query)).rejects.toThrow('Invalid purchase history pagination');
  });
});
