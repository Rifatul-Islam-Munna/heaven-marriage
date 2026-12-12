// Exercise actual unlock/payment callbacks and connection cards without starting or building Next.js.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');
function expression(file, matches) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found;
  function visit(node) {
    if (matches(node, ast)) found = ts.isVariableDeclaration(node) ? node.initializer : node.arguments[0];
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(found, 'Callback must exist in ' + file);
  return found.getText(ast);
}
function callback(code, context) {
  const module = { exports: {} };
  const js = ts.transpileModule('module.exports = (' + code + ');', { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  vm.runInNewContext(js, { module, exports: module.exports, ...context });
  return module.exports;
}
const unlockCode = expression('components/custom/biodata/ProfileView.tsx',
  (node, ast) => ts.isVariableDeclaration(node) && node.name.getText(ast) === 'unlock');
const syncPaymentCode = expression('app/payment/successfull/page.tsx',
  (node, ast) => ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect'
    && node.arguments[0]?.getText(ast).includes('setUserData'));
const requestCode = expression('actions/auth.ts',
  (node, ast) => ts.isVariableDeclaration(node) && node.name.getText(ast) === 'requestNumber');

async function checkUnlock(result) {
  const calls = { sent: [], cached: [], invalidated: [], pushed: [], success: [], errors: [], busy: [] };
  const toast = Object.assign(() => {}, { success: value => calls.success.push(value), error: value => calls.errors.push(value) });
  const unlock = callback(unlockCode, {
    user: { _id: 'member', numberOfConnections: 0 },
    userData: { _id: 'candidate', identityUnlocked: false },
    unlocking: false,
    profileKey: ['get-user', 'candidate', 'member'],
    queryClient: {
      fetchQuery: () => { throw Error('Client balance must not gate existing access'); },
      setQueryData: (...args) => calls.cached.push(args),
      invalidateQueries: async options => calls.invalidated.push(options.queryKey[0]),
    },
    requestNumber: async payload => { calls.sent.push(payload); return result; },
    setCheckingAccess: value => calls.busy.push(value), toast,
    setUnlockOpen: () => {},
    router: { push: value => calls.pushed.push(value) },
    window: { setTimeout: fn => fn() }, scrollTo: () => {},
  });
  await unlock();
  assert.deepEqual(calls.busy, [true, false]);
  assert.equal(calls.sent.length, 1);
  return calls;
}

(async () => {
  const profile = { _id: 'candidate', identityUnlocked: true, phoneNumber: '01700000000' };
  const success = await checkUnlock({ data: { profile, userData: { numberOfConnections: 0 } } });
  assert.equal(success.success.length, 1);
  assert.equal(success.errors.length, 0);
  assert.equal(success.pushed.length, 0);
  assert.equal(success.cached[0][1], profile, 'Render authoritative unlocked response immediately');
  for (const key of ['get-user-data', 'platform-summary', 'get-my-profile-for-success'])
    assert.ok(success.invalidated.includes(key), key);
  const insufficient = await checkUnlock({ error: { message: 'Not enough connections. Please purchase a package.' } });
  assert.deepEqual(insufficient.pushed, ['/pricing']);
  assert.equal(insufficient.cached.length, 0);
  const failure = await checkUnlock({ error: { message: 'Profile unavailable' } });
  assert.deepEqual(failure.errors, ['Profile unavailable']);
  assert.equal(failure.success.length, 0);

  const savedCookies = [];
  let cookieReads = 0;
  const cookies = async () => { cookieReads++; return { set: (...args) => savedCookies.push(args) }; };
  for (const ownProfile of [true, false]) {
    const data = { profile, ...(ownProfile ? {} : { userData: { _id: 'member', numberOfConnections: 0 } }) };
    const request = callback(requestCode, { PostRequestAxios: async () => [data, null], cookies, process });
    await request({ userId: 'member', requestUserId: 'candidate' });
    assert.equal(cookieReads, ownProfile ? 0 : 1, 'Own-profile response must preserve account cookie');
  }
  assert.equal(JSON.parse(savedCookies[0][1]).numberOfConnections, 0);

  for (const isPaid of [false, true]) {
    const cached = [], invalidated = [], cookies = [];
    const member = { _id: 'member', isSubscriber: true, numberOfConnections: 0 };
    const sync = callback(syncPaymentCode, { isPaid, data: member,
      setUserData: async data => cookies.push(data),
      queryClient: { setQueryData: (...args) => cached.push(args),
        invalidateQueries: async options => invalidated.push(options.queryKey[0]) },
    });
    sync();
    assert.equal(cached.length, isPaid ? 1 : 0);
    if (isPaid) {
      assert.equal(cached[0][0][0], 'get-my-profile-for-success');
      assert.equal(cookies[0].numberOfConnections, 0);
      assert.equal(cookies[0].isSubscriber, true);
      assert.ok(invalidated.includes('platform-summary'));
      assert.ok(invalidated.includes('member-purchase-history'));
    }
  }

  let queryResult;
  const h = React.createElement;
  const wrapper = tag => ({ children, size, variant, ...props }) => h(tag, props, children);
  const filename = path.join(root, 'app/profile/numbers/page.tsx');
  const module = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  vm.runInNewContext(js, { module, exports: module.exports, require: name => {
    if (name === 'react') return { ...React, useState: value => [value, () => {}] };
    if (name === 'react/jsx-runtime') return require(name);
    if (name === 'next/link') return { __esModule: true, default: wrapper('a') };
    if (name === 'lucide-react') return new Proxy({}, { get: () => () => null });
    if (name === '@/api-hooks/react-query-wrapper') return { useQueryWrapper: () => queryResult };
    if (name.startsWith('@/components/ui/')) return new Proxy({}, { get: (_, key) => wrapper(key === 'Button' ? 'button' : 'div') });
    throw Error('Unexpected import ' + name);
  } });
  const render = () => renderToStaticMarkup(module.exports.default());
  queryResult = { isError: true, refetch: () => {} };
  assert.ok(render().includes('কানেকশন লোড করা যায়নি'));
  queryResult = { data: { data: [{ _id: 'unlock', profileId: 'candidate', requestUserId: null }], totalItems: 1 } };
  const unavailable = render();
  assert.ok(unavailable.includes('আনলক সংরক্ষিত আছে'));
  assert.ok(!unavailable.includes('tel:undefined'));
  queryResult = { data: { data: [{ _id: 'unlock', profileId: 'candidate',
    requestUserId: { name: 'Candidate', phoneNumber: '01700000000', email: 'candidate@example.test', userId: '100' },
    createdAt: '2026-12-12T00:00:00Z' }], totalItems: 1, totalPages: 1 } };
  const unlocked = render();
  assert.ok(unlocked.includes('/biodata/candidate'));
  assert.ok(unlocked.includes('tel:01700000000'));
  console.log('PASS membership flow: zero-balance retry, immediate unlock, dashboard refresh, cookie preservation, payment sync, unavailable/error cards.');
})().catch(error => { console.error(error); process.exitCode = 1; });
