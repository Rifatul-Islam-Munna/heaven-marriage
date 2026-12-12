import { Types, type Connection } from 'mongoose';
import { premiumEntitlement } from './premium-service';
import type { PremiumSettings } from './premium-settings';

type RecoveryPlan = {
  status: 'unchanged' | 'repair' | 'review';
  reason: string;
  credits: number;
  update?: any;
};
export type RecoveryResult = Omit<RecoveryPlan, 'update'> & {
  memberId: string;
  reference: string;
  applied: boolean;
};
const date = (value: unknown): Date | null => {
  if (!value || !(typeof value === 'string' || value instanceof Date)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
};
const unchanged = (reason: string): RecoveryPlan => ({ status: 'unchanged', reason, credits: 0 });
const review = (reason: string): RecoveryPlan => ({ status: 'review', reason, credits: 0 });

/** Every repair compares the original wallet/term; concurrent unlocks, refunds and grants force a retry. */
function memberFilter(member: any) {
  return Object.fromEntries(['_id', 'role', 'isSubscriber', 'premiumService', 'numberOfConnections', 'updatedAt',
    'connectionGrants', 'connectionUnlocks', 'connectionAdjustments', 'creditedPaymentIds']
    .map(key => [key, member[key] === undefined ? { $exists: false } : member[key]]));
}

function walletRecovery(member: any, input: {
  key: string; grantId: string; paymentId?: string; quantity: number; at: Date;
  expiresAt: Date | null; premium: boolean; set?: any;
}, legacyUnlocks: boolean, now: Date): RecoveryPlan {
  const { key, grantId, paymentId, quantity, at, expiresAt, premium } = input;
  const markers: string[] = member.creditedPaymentIds || [];
  if (markers.includes(key)) return unchanged('Already recovered');
  const grants: any[] = member.connectionGrants || [];
  const grant = grants.find(g => g.id === grantId || (paymentId && (g.id === paymentId || (g.coversPaymentIds || []).includes(paymentId))));
  const set = input.set || {};
  const push: any = {};
  let credits = 0;
  if (!grant && quantity > 0) {
    if (paymentId && markers.includes(paymentId))
      return review('Payment already credited without a grant; previous spending requires review');
    const linked = (member.connectionUnlocks || []).filter((x: any) =>
      x.paymentId === grantId || (paymentId && x.paymentId === paymentId));
    if (linked.some((x: any) => x.status !== 'active'))
      return review('Linked access was revoked; do not restore automatically');
    const used = linked.length;
    if (used > quantity) return review('Linked spending exceeds purchased credits');
    const allocated = grants.filter(g => g.status === 'active')
      .reduce((total, g) => total + Math.max(0, g.quantity - g.used), 0);
    const balance = member.numberOfConnections || 0;
    if (!Number.isSafeInteger(balance) || balance < 0 || balance !== allocated)
      return review('Unallocated or inconsistent balance may already contain these credits');
    if (legacyUnlocks || (member.connectionUnlocks || []).some((x: any) => x.paymentId === 'legacy'))
      return review('Legacy spending cannot be attributed to this purchase');
    if (grants.some(g => g.source === 'admin' && (date(g.createdAt)?.getTime() ?? Infinity) >= at.getTime()) ||
      (member.connectionAdjustments || []).some((x: any) => x.type !== 'entitlement-recovery' &&
        (date(x.createdAt)?.getTime() ?? Infinity) >= at.getTime()))
      return review('Manual wallet changes may already compensate this entitlement');
    const expired = !!expiresAt && expiresAt <= now;
    credits = expired ? 0 : quantity - used;
    push.connectionGrants = { id: grantId, quantity, used, status: expired ? 'expired' : 'active',
      source: premium ? 'premium' : 'purchase-recovery', createdAt: at, expiresAt, recoveredAt: now };
  }
  // A grant (including an exhausted, expired or refunded grant) proves previous crediting.
  // Never replenish it and never overwrite the saved Premium service or its usage.
  const needsMarker = paymentId && !markers.includes(paymentId);
  if (!Object.keys(set).length && !Object.keys(push).length && !needsMarker)
    return unchanged('Existing entitlement and spending preserved');
  push.connectionAdjustments = { id: key, type: 'entitlement-recovery', actor: 'system',
    before: member.numberOfConnections || 0, after: (member.numberOfConnections || 0) + credits,
    delta: credits, reason: 'Restore original purchased entitlement without renewing it', createdAt: now };
  return { status: 'repair', reason: 'Restore missing original entitlement', credits, update: {
    ...(Object.keys(set).length ? { $set: set } : {}),
    ...(credits ? { $inc: { numberOfConnections: credits } } : {}),
    $addToSet: { creditedPaymentIds: { $each: [key, ...(paymentId ? [paymentId] : [])] } },
    $push: push,
  } };
}

export function planPaidRecovery(member: any, order: any, purpose: 'premium' | 'connections',
  legacyUnlocks = false, now = new Date(), explicitlyDisabled = false): RecoveryPlan {
  if (!member || member.role !== 'user') return unchanged('Member unavailable');
  if (order.status !== 'paid') return unchanged('Only settled purchases can be recovered');
  if (typeof order.paymentId !== 'string' || !order.paymentId)
    return review('Purchase has no original payment reference');
  const originalGrant = (member.connectionGrants || []).find((g: any) =>
    g.id === order.paymentId || g.id === 'premium:' + order.paymentId || (g.coversPaymentIds || []).includes(order.paymentId));
  if (originalGrant?.status === 'refunded') return unchanged('Reversed grant preserved');
  if (originalGrant && (member.creditedPaymentIds || []).includes(order.paymentId) &&
    (purpose === 'connections' || member.isSubscriber === true || member.premiumService))
    return unchanged('Existing entitlement and spending preserved');
  const at = date(order.paidAt) || date(order.createdAt);
  if (!at) return review('Purchase date unavailable; do not restart its validity');
  let quantity: number, expiresAt: Date | null = null;
  const set: any = {};
  if (purpose === 'premium') {
    if (explicitlyDisabled || (member.isSubscriber === false && member.premiumService) || member.premiumService?.stage === 'paused')
      return unchanged('Explicitly disabled or paused membership preserved');
    const snapshot = order.premiumSnapshot;
    if (!snapshot || !Number.isSafeInteger(snapshot.includedConnections) || snapshot.includedConnections < 0 ||
      !Number.isSafeInteger(snapshot.assistedConnections) || snapshot.assistedConnections < 0 ||
      !Number.isSafeInteger(snapshot.durationDays) || snapshot.durationDays < 1)
      return review('Original Premium entitlement snapshot unavailable; current pricing cannot replace it');
    quantity = snapshot.includedConnections;
    const entitlement = premiumEntitlement(snapshot as PremiumSettings, at,
      order.gateway === 'eps' ? 'eps' : order.gateway === 'bkash' ? 'bkash' : 'zinipay');
    expiresAt = entitlement.expiresAt;
    // Preserve legacy unlimited Premium and every existing term/usage/admin decision.
    if (!member.premiumService && member.isSubscriber !== true && expiresAt > now) {
      set.isSubscriber = true;
      set.premiumService = entitlement;
    }
  } else {
    quantity = order.quantity;
    if (order.validityDays !== undefined && order.validityDays !== null) {
      if (!Number.isSafeInteger(order.validityDays) || order.validityDays < 1)
        return review('Original package validity is invalid');
      expiresAt = new Date(at.getTime() + order.validityDays * 86400000);
    }
  }
  if (!Number.isSafeInteger(quantity) || quantity < 0 || (purpose === 'connections' && quantity < 1))
    return review('Original credit quantity unavailable');
  return walletRecovery(member, { key: 'recovery:v1:' + purpose + ':' + order.paymentId,
    grantId: purpose === 'premium' ? 'premium:' + order.paymentId : order.paymentId,
    paymentId: order.paymentId, quantity, at, expiresAt, premium: purpose === 'premium', set }, legacyUnlocks, now);
}

export function planAdminPremiumRecovery(member: any, legacyUnlocks = false, now = new Date()): RecoveryPlan {
  const service = member?.premiumService;
  if (!member || member.role !== 'user' || !member.isSubscriber || service?.source !== 'admin')
    return unchanged('Existing legacy membership preserved');
  const quantity = service.includedConnections;
  if (!Number.isSafeInteger(quantity) || quantity < 0)
    return review('Saved Premium term has no original wallet allowance');
  if (!quantity) return unchanged('Saved Premium term includes no wallet credits');
  const at = date(service.startedAt), expiresAt = date(service.expiresAt);
  if (!at || !expiresAt) return review('Saved Premium term dates unavailable');
  if (expiresAt <= now || service.stage === 'paused') return unchanged('Expired or paused term preserved');
  // Current terms created by either checkout or admin activation already have a grant.
  if ((member.connectionGrants || []).some((g: any) =>
    (g.source === 'premium' || String(g.id).startsWith('premium:')) &&
    (date(g.expiresAt)?.getTime() === expiresAt.getTime() ||
      ((date(g.createdAt)?.getTime() ?? 0) >= at.getTime() && (date(g.createdAt)?.getTime() ?? Infinity) < expiresAt.getTime()))))
    return unchanged('Premium wallet grant already exists');
  return walletRecovery(member, { key: 'recovery:v1:admin:' + at.toISOString(),
    grantId: 'premium:legacy-admin:' + at.toISOString(), quantity, at, expiresAt, premium: true }, legacyUnlocks, now);
}

/** Shared by live member requests and the deployment dry-run/apply script. */
export async function recoverMemberEntitlements(db: Connection, memberId: string, apply = false): Promise<RecoveryResult[]> {
  if (!Types.ObjectId.isValid(memberId)) return [];
  const users = db.collection('users'), uid = new Types.ObjectId(memberId);
  const legacyUnlocks = !!await db.collection('requestnumbers').findOne({ userId: uid }, { projection: { _id: 1 } });
  const results: RecoveryResult[] = [];
  let preview = apply ? null : await users.findOne({ _id: uid });
  const run = async (reference: string, planner: (member: any) => RecoveryPlan | Promise<RecoveryPlan>) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const member = apply ? await users.findOne({ _id: uid }) : preview;
      if (!member) {
        results.push({ ...unchanged('Member unavailable'), memberId, reference, applied: false });
        return;
      }
      const plan = await planner(member);
      const result = { status: plan.status, reason: plan.reason, credits: plan.credits, memberId, reference, applied: false };
      if (!apply || plan.status !== 'repair') {
        if (!apply && plan.status === 'repair') {
          const nextPreview: NonNullable<typeof member> = { ...member, ...plan.update.$set };
          if (plan.update.$inc) nextPreview.numberOfConnections = (member.numberOfConnections || 0) + plan.credits;
          nextPreview.creditedPaymentIds = [...(member.creditedPaymentIds || []), ...plan.update.$addToSet.creditedPaymentIds.$each];
          for (const [key, value] of Object.entries(plan.update.$push)) nextPreview[key] = [...(member[key] || []), value];
          preview = nextPreview;
        }
        results.push(result); return;
      }
      const changed = await users.updateOne(memberFilter(member), plan.update);
      if (changed.modifiedCount) { results.push({ ...result, applied: true }); return; }
    }
    results.push({ status: 'review', reason: 'Account changed during recovery; retry safely', credits: 0,
      memberId, reference, applied: false });
  };
  // Process paid receipts before manual terms so an order grant cannot also be recovered as an admin term.
  for (const purpose of ['premium', 'connections'] as const) {
    const orders = db.collection(purpose === 'premium' ? 'premium_orders' : 'connection_orders');
    for await (const order of orders.find({ userId: memberId, status: 'paid' }).sort({ paidAt: 1, createdAt: 1 })) {
      // Re-read after a CAS retry; a concurrently recorded reversal must stay reversed.
      await run(purpose + ':' + (order.id || order.paymentId), async member => {
        const saved = await orders.findOne({ _id: order._id, status: 'paid' });
        if (!saved) return unchanged('Purchase no longer settled');
        if (purpose === 'premium' && await db.collection('service_cases').findOne({
          userId: memberId, kind: 'premium', status: { $in: ['refunded', 'rejected'] },
          $or: [{ paymentId: order.paymentId }, ...(order.caseId ? [{ id: order.caseId }] : [])],
        }, { projection: { _id: 1 } })) return unchanged('Reversed Premium service preserved');
        const paidAt = date(saved.paidAt) || date(saved.createdAt);
        const explicitlyDisabled = purpose === 'premium' && member?.isSubscriber === false &&
          !!await db.collection('platform_audit').findOne({
            target: memberId, action: { $in: ['premium.admin.deactivate', 'premium.admin.update'] },
            ...(paidAt ? { createdAt: { $gte: paidAt } } : {}),
          }, { projection: { _id: 1 } });
        return planPaidRecovery(member, saved, purpose, legacyUnlocks, new Date(), explicitlyDisabled);
      });
    }
  }
  await run('admin-premium', member => planAdminPremiumRecovery(member, legacyUnlocks));
  return results;
}
