import { MongoMemoryServer } from 'mongodb-memory-server';
import { Connection, createConnection, Model, Types } from 'mongoose';
import { listAdminPayments, paymentFilters } from './admin-payments';
import { User, UserSchema } from './entities/user.entity';

describe('Paginated dashboard payments (isolated MongoDB)', () => {
  let mongo: MongoMemoryServer, db: Connection, users: Model<any>;
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    db = await createConnection(mongo.getUri(), { dbName: 'admin_payments_tests' }).asPromise();
    users = db.model(User.name, UserSchema);
  }, 120000);
  afterAll(async () => { await db?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    await users.deleteMany({});
    await db.collection('connection_orders').deleteMany({});
  });
  const list = (query: Record<string, unknown> = {}) => listAdminPayments(db, users, query);
  const row = (id: string, extra = {}) => ({ id, userId: new Types.ObjectId().toString(), status: 'pending',
    quantity: 2, amount: 100, currency: 'BDT', gateway: 'eps', gatewayMode: 'live', createdAt: new Date(), ...extra });

  it('paginates past the previous 200-order cap with exact totals', async () => {
    await db.collection('connection_orders').insertMany(Array.from({ length: 231 }, (_, i) =>
      row('order-' + i, { createdAt: new Date(i * 1000) })));
    const first = await list({ limit: '10' });
    expect(first).toMatchObject({ page: 1, limit: 10, totalItems: 231, totalPages: 24, hasNextPage: true, hasPreviousPage: false });
    expect(first.data).toHaveLength(10);
    expect(first.data[0].id).toBe('order-230');
    const last = await list({ page: '24', limit: '10' });
    expect(last.data.map(item => item.id)).toEqual(['order-0']);
    expect(last).toMatchObject({ hasNextPage: false, hasPreviousPage: true });
  });

  it('joins only member name/email/phone, retaining order and member IDs', async () => {
    const member = await users.create({ name: 'Ayesha Member', email: 'ayesha@example.com', phoneNumber: '+8801700000000',
      password: 'private-password', otpNumber: 'private-otp', fatherName: 'Private parent' });
    await db.collection('connection_orders').insertOne(row('order-contact', { userId: String(member._id), paymentFailure: { secret: 'private' } }));
    const result = await list();
    expect(result.data[0]).toMatchObject({ id: 'order-contact', userId: String(member._id), member: {
      name: 'Ayesha Member', email: 'ayesha@example.com', phoneNumber: '+8801700000000',
    } });
    expect(Object.keys(result.data[0].member).sort()).toEqual(['email', 'name', 'phoneNumber']);
    expect(JSON.stringify(result)).not.toContain('private');
    expect(result.data[0]._id).toBeUndefined();
  });

  it.each(['Ayesha', 'ayesha@example.com', '+8801700000000', 'order-contact', 'EPS-TXN-TEST'])(
    'searches all matching orders and member contacts for %s', async query => {
      const member = await users.create({ name: 'Ayesha Member', email: 'ayesha@example.com', phoneNumber: '+8801700000000' });
      await db.collection('connection_orders').insertMany([
        row('order-other'), row('order-contact', { userId: String(member._id), transactionId: 'EPS-TXN-TEST' }),
      ]);
      const result = await list({ query, page: '1', limit: '1' });
      expect(result.totalItems).toBe(1);
      expect(result.data[0].id).toBe('order-contact');
    },
  );

  it('treats search metacharacters literally and preserves orphaned orders', async () => {
    await db.collection('connection_orders').insertMany([
      row('order-a+b', { userId: 'deleted-account' }), row('order-aaab'),
    ]);
    const result = await list({ query: 'a+b' });
    expect(result.data.map(item => item.id)).toEqual(['order-a+b']);
    expect(result.data[0].member).toBeNull();
  });

  it('sorts pending manual payments first with stable page boundaries', async () => {
    const at = new Date('2026-12-07T00:00:00Z');
    await db.collection('connection_orders').insertMany([
      row('one', { createdAt: at }), row('two', { createdAt: at }), row('manual', { status: 'pending_manual', createdAt: new Date(0) }),
    ]);
    const ids: string[] = [];
    for (let page = 1; page <= 3; page++) ids.push((await list({ page, limit: 1 })).data[0].id);
    expect(ids).toEqual(['manual', 'two', 'one']);
  });

  it('counts filtered paid totals across pages while excluding demo money and refunded orders', async () => {
    await db.collection('connection_orders').insertMany([
      row('live', { status: 'paid', amount: 125.50 }), row('live-two', { status: 'paid', amount: 200 }),
      row('demo', { status: 'paid', gatewayMode: 'demo', amount: 999 }),
      row('refund', { status: 'refunded', amount: 500 }), row('manual', { status: 'pending_manual' }),
    ]);
    const result = await list({ status: 'paid', limit: 1 });
    expect(result).toMatchObject({ totalItems: 3, paidTotal: 325.50, pendingManualCount: 1 });
    expect(result.data).toHaveLength(1);
    expect((await list({ status: 'refunded' })).paidTotal).toBe(0);
  });

  it('clamps pages after filters reduce the result and handles empty lists', async () => {
    expect(await list({ page: 99 })).toMatchObject({ page: 1, totalItems: 0, totalPages: 1, data: [] });
    await db.collection('connection_orders').insertOne(row('only'));
    const result = await list({ page: 99, limit: 10 });
    expect(result.page).toBe(1);
    expect(result.data[0].id).toBe('only');
  });
});

describe('Payment list input limits', () => {
  it.each([{ page: 0 }, { page: '-1' }, { page: '1.1' }, { page: 'x' }, { page: 100001 },
    { limit: 101 }, { limit: 0 }, { status: 'unknown' }, { query: ['bad'] }, { query: 'x'.repeat(151) }])(
    'rejects invalid filters %j', query => { expect(() => paymentFilters(query)).toThrow(); },
  );
});
