import { BadRequestException } from '@nestjs/common';
import type { Connection, Model } from 'mongoose';
import type { UserDocument } from './entities/user.entity';

export const PAYMENT_STATUSES = ['pending', 'pending_manual', 'paid', 'failed', 'refunded'] as const;

function integer(value: unknown, fallback: number, maximum: number): number {
  if (value === undefined) return fallback;
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d+$/.test(String(value)))
    throw new BadRequestException('Invalid payment pagination');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum)
    throw new BadRequestException('Invalid payment pagination');
  return parsed;
}

export function paymentFilters(input: Record<string, unknown>) {
  const page = integer(input.page, 1, 100000);
  const limit = integer(input.limit, 25, 100);
  const status = input.status ?? 'all';
  if (typeof status !== 'string' || (status !== 'all' && !PAYMENT_STATUSES.includes(status as any)))
    throw new BadRequestException('Invalid payment status');
  const query = input.query ?? '';
  if (typeof query !== 'string' || query.length > 150) throw new BadRequestException('Invalid payment search');
  return { page, limit, status, query: query.trim() };
}

/** Admin-only list: bound page sizes and return only the requested account contacts. */
export async function listAdminPayments(db: Connection, users: Model<UserDocument>, input: Record<string, unknown>) {
  const filters = paymentFilters(input);
  const orders = db.collection('connection_orders');
  const lookup = [
    { $lookup: { from: users.collection.name,
      let: { memberId: { $convert: { input: '$userId', to: 'objectId', onError: null, onNull: null } } },
      pipeline: [
        { $match: { $expr: { $eq: ['$_id', '$$memberId'] } } },
        { $project: { _id: 0, name: 1, email: 1, phoneNumber: 1 } },
      ], as: 'member' } },
    { $set: { member: { $ifNull: [{ $arrayElemAt: ['$member', 0] }, null] } } },
  ];
  const base: any[] = filters.status === 'all' ? [] : [{ $match: { status: filters.status } }];
  if (filters.query) {
    // Literal search: regex metacharacters must never change matching or query cost.
    const regex = new RegExp(filters.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    base.push(...lookup, { $match: { $or: ['id', 'paymentId', 'userId', 'transactionId',
      'member.name', 'member.email', 'member.phoneNumber'].map(field => ({ [field]: regex })) } });
  }
  const rows = (page: number) => [
    { $set: { manualPriority: { $cond: [{ $eq: ['$status', 'pending_manual'] }, 1, 0] } } },
    { $sort: { manualPriority: -1, createdAt: -1, _id: -1 } },
    { $skip: (page - 1) * filters.limit }, { $limit: filters.limit },
    ...(!filters.query ? lookup : []),
    { $project: { _id: 0, id: 1, userId: 1, member: 1, status: 1, quantity: 1, amount: 1,
      gateway: 1, gatewayMode: 1, paymentId: 1, transactionId: 1, paidAt: 1, refundedAt: 1, createdAt: 1 } },
  ];
  const [result] = await orders.aggregate([...base, { $facet: {
    data: rows(filters.page),
    totals: [{ $group: { _id: null, totalItems: { $sum: 1 }, paidTotal: { $sum: {
      $cond: [{ $and: [{ $eq: ['$status', 'paid'] },
        { $not: [{ $and: [{ $eq: ['$gateway', 'eps'] }, { $eq: ['$gatewayMode', 'demo'] }] }] }] },
      '$amount', 0],
    } } } }],
  } }]).toArray();
  const totalItems = result?.totals[0]?.totalItems || 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / filters.limit));
  const page = Math.min(filters.page, totalPages);
  // Filters or concurrent deletions may invalidate the current page.
  const data = page === filters.page ? result?.data || []
    : await orders.aggregate([...base, ...rows(page)]).toArray();
  const pendingManualCount = await orders.countDocuments({ status: 'pending_manual' });
  return { data, page, limit: filters.limit, totalItems, totalPages,
    hasNextPage: page < totalPages, hasPreviousPage: page > 1,
    paidTotal: result?.totals[0]?.paidTotal || 0, pendingManualCount };
}
