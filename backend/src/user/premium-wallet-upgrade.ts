import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Types, type Connection } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { premiumIsActive } from './premium-service';
import { planPaidRecovery } from './membership-recovery';

const BATCH_SIZE = 100;
const asDate = (value: any) => value && Number.isFinite(new Date(value).getTime()) ? new Date(value) : null;
const fields = ['role', 'isSubscriber', 'premiumService', 'numberOfConnections', 'connectionGrants',
  'connectionUnlocks', 'connectionAdjustments', 'creditedPaymentIds', 'updatedAt', 'deletedAt', 'verificationStatus'];
const fingerprint = (member: any) => createHash('sha256')
  .update(JSON.stringify(fields.map(key => member[key] ?? null))).digest('hex');
type Context = { order?: any; legacy: any[]; disabled: boolean; reversed: boolean };
type Plan = { status: 'ready' | 'unchanged' | 'review' | 'skipped'; reason: string;
  additional: number; used: number; allowance: number; update?: any };

async function assertAdmin(db: Connection, actor: string) {
  if (!Types.ObjectId.isValid(actor) || !await db.collection('users').findOne({
    _id: new Types.ObjectId(actor), role: 'admin',
  }, { projection: { _id: 1 } })) throw new ForbiddenException('Only administrators can correct Premium wallet allowances');
}

async function contextFor(db: Connection, member: any): Promise<Context> {
  const id = String(member._id), service = member.premiumService;
  const orders = await db.collection('premium_orders').find({ userId: id, status: { $in: ['paid', 'refunded'] } })
    .sort({ paidAt: -1, createdAt: -1 }).toArray();
  const start = asDate(service?.startedAt);
  const order = service?.source === 'admin' && start
    ? orders.find(o => Math.abs((asDate(o.paidAt || o.createdAt)?.getTime() ?? 0) - start.getTime()) < 60000)
    : orders[0];
  const legacy = await db.collection('requestnumbers').find({ userId: member._id },
    { projection: { requestUserId: 1, createdAt: 1 } }).toArray();
  const disabled = member.isSubscriber === false && !!await db.collection('platform_audit').findOne({
    target: id, action: { $in: ['premium.admin.deactivate', 'premium.admin.update'] },
    ...(order && asDate(order.paidAt || order.createdAt) ? { createdAt: { $gte: asDate(order.paidAt || order.createdAt) } } : {}),
  }, { projection: { _id: 1 } });
  const reversed = order?.status === 'refunded' || (!!order && !!await db.collection('service_cases').findOne({
    userId: id, kind: 'premium', status: { $in: ['refunded', 'rejected'] },
    $or: [{ paymentId: order.paymentId }, ...(order.caseId ? [{ id: order.caseId }] : [])],
  }, { projection: { _id: 1 } }));
  return { order, legacy, disabled, reversed };
}

/** An explicit admin upgrade of the total Premium allowance, never a balance reset. */
export function planPremiumWalletUpgrade(member: any, target: number, context: Context, actor: string,
  requestKey: string, reason: string, now = new Date()): Plan {
  const outcome = (status: Plan['status'], message: string): Plan =>
    ({ status, reason: message, additional: 0, used: 0, allowance: target });
  if (!member || member.role !== 'user' || member.deletedAt ||
    ['suspended', 'rejected'].includes(member.verificationStatus)) return outcome('skipped', 'Member unavailable');
  if (context.disabled || context.reversed || member.premiumService?.stage === 'paused')
    return outcome('skipped', 'Paused, deactivated or reversed membership');
  let effective = member;
  if (!premiumIsActive(member)) {
    if (!context.order || member.premiumService) return outcome('skipped', 'No active Premium membership');
    const recovery = planPaidRecovery(member, context.order, 'premium', !!context.legacy.length, now, context.disabled);
    if (recovery.update?.$set?.isSubscriber !== true)
      return outcome(recovery.status === 'review' ? 'review' : 'skipped', recovery.reason);
    effective = { ...member, ...recovery.update.$set };
  }
  const service = effective.premiumService;
  const start = asDate(service?.startedAt), expiry = asDate(service?.expiresAt);
  const inTerm = (value: any) => !start || !asDate(value) || asDate(value)!.getTime() >= start.getTime() - 1000;
  const grants: any[] = member.connectionGrants || [];
  if (grants.some(g => !Number.isSafeInteger(g.quantity) || !Number.isSafeInteger(g.used) || g.used < 0 || g.used > g.quantity))
    return outcome('review', 'Invalid wallet grant history');
  const premiumGrants = grants.filter(g => (g.source === 'premium' || String(g.id).startsWith('premium:')) &&
    (inTerm(g.createdAt) || (expiry && asDate(g.expiresAt)?.getTime() === expiry.getTime())));
  if (premiumGrants.some(g => ['refunded', 'revoked'].includes(g.status)))
    return outcome('review', 'Premium credits were reversed');
  if ((member.connectionAdjustments || []).some((x: any) => x.delta < 0 && inTerm(x.createdAt)))
    return outcome('review', 'Wallet was deliberately reduced; inspect its adjustment history');
  const manualGrants = grants.filter(g => g.source === 'admin' && inTerm(g.createdAt));
  const allocated = grants.filter(g => g.status === 'active').reduce((n, g) => n + g.quantity - g.used, 0);
  const balance = member.numberOfConnections || 0;
  if (!Number.isSafeInteger(balance) || balance < allocated)
    return outcome('review', 'Wallet balance does not match its grant history');
  const allowance = Math.max(target, Number.isSafeInteger(service?.includedConnections) ? service.includedConnections : 0,
    Number.isSafeInteger(context.order?.premiumSnapshot?.includedConnections) ? context.order.premiumSnapshot.includedConnections : 0);
  const activeUnlocks = (member.connectionUnlocks || []).filter((x: any) => x.status === 'active');
  const grantIds = new Set(grants.map(g => g.id));
  const orphanProfiles = new Set<string>();
  for (const x of activeUnlocks) if (inTerm(x.createdAt) && !grantIds.has(x.paymentId) &&
    (!x.paymentId || x.paymentId === 'legacy' || x.paymentId === context.order?.paymentId || x.paymentId === 'premium:' + context.order?.paymentId))
    orphanProfiles.add(String(x.profileId));
  const recordedProfiles = new Set(activeUnlocks.map((x: any) => String(x.profileId)));
  for (const x of context.legacy) if (inTerm(x.createdAt) && !recordedProfiles.has(String(x.requestUserId)))
    orphanProfiles.add(String(x.requestUserId));
  const counted = [...premiumGrants, ...manualGrants];
  const accounted = counted.reduce((n, g) => n + (g.originalQuantity ?? g.quantity), 0) +
    balance - allocated + orphanProfiles.size;
  const used = counted.reduce((n, g) => n + g.used, 0) + orphanProfiles.size;
  const additional = Math.max(0, allowance - accounted);
  if (!additional) return { status: 'unchanged', reason: 'Allowance already granted, including used credits', additional: 0, used, allowance };
  const order = context.order;
  const originalGranted = order && grants.some(g => g.id === 'premium:' + order.paymentId ||
    (g.coversPaymentIds || []).includes(order.paymentId));
  if (order && order.premiumSnapshot?.includedConnections !== 0 && !originalGranted &&
    (member.creditedPaymentIds || []).includes(order.paymentId))
    return { ...outcome('review', 'Original payment was credited without a grant; verify previous spending'), used, allowance };
  const termKey = start?.toISOString() || 'legacy';
  const id = 'premium:wallet-upgrade:' + termKey;
  const existing = grants.find(g => g.id === id);
  if (existing && existing.status !== 'active') return outcome('review', 'Earlier allowance correction is no longer active');
  const upgraded = existing ? { ...existing, quantity: existing.quantity + additional } : {
    id, quantity: additional, used: 0, status: 'active', source: 'premium',
    createdAt: now, expiresAt: expiry, coversPaymentIds: order?.paymentId ? [order.paymentId] : [],
  };
  const set: any = { connectionGrants: existing ? grants.map(g => g.id === id ? upgraded : g) : [...grants, upgraded], updatedAt: now };
  if (service) set.premiumService = { ...service, includedConnections: allowance, updatedAt: now };
  if (effective !== member) set.isSubscriber = true;
  return { status: 'ready', reason: 'Raise total Premium phone unlock allowance; preserve previous spending', additional, used, allowance,
    update: {
      $set: set, $inc: { numberOfConnections: additional },
      $addToSet: { creditedPaymentIds: { $each: [requestKey, ...(order?.paymentId ? [order.paymentId] : [])] } },
      $push: { connectionAdjustments: { id: requestKey, type: 'premium-wallet-upgrade', actor,
        before: balance, after: balance + additional, delta: additional,
        reason: `Premium phone unlock allowance ${allowance}; ${reason}`, createdAt: now } },
    } };
}

export async function previewPremiumWalletUpgrade(db: Connection, actor: string, body: any) {
  await assertAdmin(db, actor);
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
    Object.keys(body).some(key => !['target', 'reason', 'after'].includes(key))) throw new BadRequestException('Invalid preview');
  const target = body.target, reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!Number.isSafeInteger(target) || target < 1 || target > 10000) throw new BadRequestException('Use 1–10000 phone unlocks');
  if (reason.length < 6 || reason.length > 500) throw new BadRequestException('Reason must contain 6–500 characters');
  if (body.after && !Types.ObjectId.isValid(body.after)) throw new BadRequestException('Invalid page cursor');
  const paid = await db.collection('premium_orders').distinct('userId', { status: 'paid' });
  const members = await db.collection('users').find({ role: 'user',
    $or: [{ isSubscriber: true }, { premiumService: { $exists: true } },
      { _id: { $in: paid.filter(id => typeof id === 'string' && Types.ObjectId.isValid(id)).map(id => new Types.ObjectId(id)) } }],
    ...(body.after ? { _id: { $gt: new Types.ObjectId(body.after) } } : {}),
  }).sort({ _id: 1 }).limit(BATCH_SIZE + 1).toArray();
  const id = randomUUID(), rows: any[] = [];
  const planMember = async (member: any) => {
    const plan = planPremiumWalletUpgrade(member, target, await contextFor(db, member), actor,
      'premium-wallet-upgrade:' + id + ':' + member._id, reason);
    return { memberId: String(member._id), name: member.name || 'Member', userId: member.userId || '',
      balance: member.numberOfConnections || 0, status: plan.status, reason: plan.reason, additional: plan.additional,
      used: plan.used, allowance: plan.allowance, fingerprint: fingerprint(member) };
  };
  for (let offset = 0; offset < Math.min(members.length, BATCH_SIZE); offset += 4)
    rows.push(...await Promise.all(members.slice(offset, Math.min(offset + 4, BATCH_SIZE)).map(planMember)));
  const preview = { id, actor, target, reason, rows, createdAt: new Date(), expiresAt: new Date(Date.now() + 30 * 60000),
    next: members.length > BATCH_SIZE ? String(members[BATCH_SIZE - 1]._id) : null, status: 'preview' };
  await db.collection('premium_wallet_upgrades').insertOne(preview);
  return publicPreview(preview);
}

function publicPreview(preview: any) {
  return { id: preview.id, target: preview.target, reason: preview.reason, next: preview.next,
    expiresAt: preview.expiresAt, rows: preview.rows.map(({ fingerprint: _fingerprint, ...row }: any) => row),
    members: preview.rows.filter((r: any) => r.status === 'ready').length,
    credits: preview.rows.reduce((sum: number, r: any) => sum + r.additional, 0) };
}

export async function applyPremiumWalletUpgrade(db: Connection, actor: string, id: string) {
  await assertAdmin(db, actor);
  if (typeof id !== 'string' || id.length > 100) throw new BadRequestException('Invalid preview ID');
  const batches = db.collection('premium_wallet_upgrades');
  const preview = await batches.findOne({ id, actor });
  if (!preview) throw new NotFoundException('Preview unavailable; create a new preview');
  if (preview.status === 'completed') return preview.result;
  if (new Date(preview.expiresAt) <= new Date()) throw new BadRequestException('Preview expired; preview again');
  const results: any[] = [];
  const applyRow = async (row: any) => {
    if (row.status !== 'ready') return { ...row, applied: false };
    const requestKey = 'premium-wallet-upgrade:' + id + ':' + row.memberId;
    for (let attempt = 0; attempt < 3; attempt++) {
      const member = await db.collection('users').findOne({ _id: new Types.ObjectId(row.memberId) });
      if (!member) return { ...row, status: 'skipped', reason: 'Member unavailable', applied: false };
      const recorded = (member.connectionAdjustments || []).find((x: any) => x.id === requestKey);
      if (recorded) return { ...row, additional: recorded.delta, applied: true };
      if (fingerprint(member) !== row.fingerprint)
        return { ...row, status: 'review', reason: 'Account changed after preview; preview again', applied: false };
      const plan = planPremiumWalletUpgrade(member, preview.target, await contextFor(db, member), actor, requestKey, preview.reason);
      if (plan.status !== 'ready' || plan.additional !== row.additional)
        return { ...row, status: 'review', reason: 'Eligibility changed after preview; preview again', applied: false };
      const filter = Object.fromEntries(['_id', ...fields].map(key => [key,
        member[key] === undefined ? { $exists: false } : member[key]]));
      const changed = await db.collection('users').updateOne(filter, plan.update);
      if (changed.modifiedCount) return { ...row, applied: true };
    }
    return { ...row, status: 'review', reason: 'Account changed; preview again', applied: false };
  };
  for (let offset = 0; offset < preview.rows.length; offset += 4)
    results.push(...await Promise.all(preview.rows.slice(offset, offset + 4).map(applyRow)));
  const result = { ...publicPreview(preview), rows: results.map(({ fingerprint: _fingerprint, ...row }) => row),
    applied: results.filter(r => r.applied).length,
    credits: results.filter(r => r.applied).reduce((sum, r) => sum + r.additional, 0),
    review: results.filter(r => r.status === 'review').length };
  await db.collection('platform_audit').updateOne({ actor, action: 'premium.wallet.upgrade', target: id }, {
    $setOnInsert: { actor, action: 'premium.wallet.upgrade', target: id,
      reason: `${preview.reason}; total allowance ${preview.target}; ${result.applied} members; ${result.credits} credits`, createdAt: new Date() },
  }, { upsert: true });
  await batches.updateOne({ id, actor }, { $set: { status: 'completed', result, completedAt: new Date() } });
  return result;
}
