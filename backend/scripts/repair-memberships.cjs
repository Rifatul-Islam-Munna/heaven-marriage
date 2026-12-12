// Defaults to read-only. Uses the same conservative recovery rules as member requests.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../tsconfig.spec.json'), transpileOnly: true });
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const { createConnection, Types } = require('mongoose');
const { recoverMemberEntitlements } = require('../src/user/membership-recovery');

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const memberArg = args.find(value => value.startsWith('--member='));
  if (args.some(value => value !== '--apply' && !value.startsWith('--member=')))
    throw new Error('Supported options: --apply, --member=<MongoDB user ID>');
  if (memberArg && !Types.ObjectId.isValid(memberArg.slice(9))) throw new Error('Invalid member ID');
  if (!process.env.MONGODB_URL) throw new Error('MONGODB_URL is required');
  const db = await createConnection(process.env.MONGODB_URL, { autoIndex: false,
    serverSelectionTimeoutMS: 10000, connectTimeoutMS: 10000 }).asPromise();
  const summary = { mode: apply ? 'apply' : 'dry-run', members: 0, repairs: 0, applied: 0, credits: 0, review: 0 };
  const processed = new Set();
  async function recover(id) {
    if (processed.has(id)) return;
    processed.add(id);
    summary.members++;
    for (const result of await recoverMemberEntitlements(db, id, apply)) {
      if (result.status === 'repair') {
        summary.repairs++; summary.credits += result.credits;
        if (result.applied) summary.applied++;
      }
      if (result.status === 'review') summary.review++;
      if (result.status !== 'unchanged') console.log(JSON.stringify(result));
    }
  }
  try {
    if (memberArg) await recover(memberArg.slice(9));
    else {
      for (const collection of ['premium_orders', 'connection_orders']) {
        for await (const row of db.collection(collection).aggregate([
          { $match: { status: 'paid' } }, { $group: { _id: '$userId' } },
        ])) if (typeof row._id === 'string' && Types.ObjectId.isValid(row._id)) await recover(row._id);
      }
      for await (const member of db.collection('users').find({ role: 'user',
        $or: [{ isSubscriber: true }, { 'premiumService.source': 'admin' }] }, { projection: { _id: 1 } }))
        await recover(String(member._id));
    }
    console.log(JSON.stringify(summary));
  } finally { await db.close(); }
}
main().catch(error => {
  // Connection errors may contain credentials or addresses. Never print them.
  console.error(['MONGODB_URL is required', 'Invalid member ID', 'Supported options: --apply, --member=<MongoDB user ID>']
    .includes(error.message) ? error.message : 'Membership recovery failed (' + error.name + '). Check deployment DB connectivity.');
  process.exitCode = 1;
});
