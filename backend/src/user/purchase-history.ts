import { BadRequestException } from '@nestjs/common';
import type { Connection } from 'mongoose';

/** Purchase receipts belong to the authenticated member; never return internal order data. */
export async function memberPurchaseHistory(db: Connection, actor: string, input: Record<string, unknown>) {
  function positive(value: unknown, fallback: number, max: number) {
    if (value === undefined) return fallback;
    if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d+$/.test(String(value)))
      throw new BadRequestException('Invalid purchase history pagination');
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1 || number > max)
      throw new BadRequestException('Invalid purchase history pagination');
    return number;
  }
  const requestedPage = positive(input.page, 1, 100000);
  const limit = positive(input.limit, 6, 50);
  const owned = { userId: actor, amount: { $gt: 0 } };
  const receipt = (purpose: 'connections' | 'premium') => ({ $project: {
    _id: 0, orderId: '$id', purpose: { $literal: purpose },
    title: purpose === 'premium' ? { $literal: 'Premium membership' } : { $ifNull: ['$packageName', 'Connection package'] },
    amount: 1, currency: { $ifNull: ['$currency', 'BDT'] }, status: 1,
    quantity: purpose === 'connections' ? { $ifNull: ['$quantity', 0] } : { $literal: 0 },
    gateway: 1, gatewayMode: 1, paymentId: 1, transactionId: 1, createdAt: 1, paidAt: 1,
  } });
  const base: any[] = [
    { $match: owned }, receipt('connections'),
    { $unionWith: { coll: 'premium_orders', pipeline: [{ $match: owned }, receipt('premium')] } },
    { $sort: { createdAt: -1, purpose: 1, orderId: 1 } },
  ];
  const [result] = await db.collection('connection_orders').aggregate([...base, { $facet: {
    data: [{ $skip: (requestedPage - 1) * limit }, { $limit: limit }],
    count: [{ $count: 'total' }],
  } }]).toArray();
  const totalItems = result?.count[0]?.total || 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / limit));
  const page = Math.min(requestedPage, totalPages);
  const data = page === requestedPage ? result?.data || [] : await db.collection('connection_orders')
    .aggregate([...base, { $skip: (page - 1) * limit }, { $limit: limit }]).toArray();
  return { data, page, limit, totalItems, totalPages, hasNextPage: page < totalPages, hasPreviousPage: page > 1 };
}
