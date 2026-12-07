const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;
let queryResult;
const wrapper = tag => ({ children, variant, size, ...props }) => h(tag, props, children);
const ui = new Proxy({}, { get: (_, name) => wrapper(name === 'Button' ? 'button' : name === 'Badge' ? 'span' : 'div') });
const filename = path.join(__dirname, '../components/custom/profile/PurchaseHistory.tsx');
const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText;
const mod = { exports: {} };
vm.runInNewContext(output, { module: mod, exports: mod.exports, URLSearchParams, require: name => {
  if (name === 'react') return { ...React, useState: initial => [initial, () => {}] };
  if (name === 'react/jsx-runtime') return require(name);
  if (name === 'next/link') return { __esModule: true, default: wrapper('a') };
  if (name === 'lucide-react') return new Proxy({}, { get: () => () => null });
  if (name === '@/api-hooks/react-query-wrapper') return { useQueryWrapper: () => queryResult };
  if (name.startsWith('@/components/ui/')) return ui;
  throw Error('Unexpected import ' + name);
} });
const { PurchaseCard, default: PurchaseHistory } = mod.exports;
const receipt = { orderId: 'order-123456', purpose: 'connections', title: 'Starter package', quantity: 3,
  amount: 250.50, currency: 'BDT', status: 'paid', gateway: 'eps', gatewayMode: 'live', transactionId: 'EPS-ABC',
  createdAt: '2026-12-07T12:00:00Z', paidAt: '2026-12-07T12:01:00Z' };
const renderCard = overrides => renderToStaticMarkup(h(PurchaseCard, { purchase: { ...receipt, ...overrides } }));
const html = renderCard({});
for (const value of ['Starter package', 'Paid', '250.5', 'order-123456', 'EPS-ABC', '3 connections']) assert.ok(html.includes(value), value);
assert.doesNotMatch(html, /Check payment status/);
const premium = renderCard({ purpose: 'premium', title: 'Premium membership', quantity: 0 });
assert.match(premium, /Premium membership/);
assert.doesNotMatch(premium, /0 connections/);
const pending = renderCard({ status: 'pending' });
assert.match(pending, /Check payment status/);
assert.match(pending, /order_id=order-123456&amp;purpose=connections/);
assert.doesNotMatch(pending, /Paid on/);
assert.match(renderCard({ status: 'refunded' }), /Refunded/);
assert.match(renderCard({ status: 'failed' }), /Unsuccessful/);
assert.match(renderCard({ gatewayMode: 'demo' }), /Demo/);
assert.match(renderCard({ status: 'mystery', createdAt: 'invalid' }), /Unconfirmed/);
assert.match(renderCard({ status: 'mystery', createdAt: 'invalid' }), /Date unavailable/);
queryResult = { data: { data: [receipt], page: 1, limit: 6, totalItems: 8, totalPages: 2, hasNextPage: true, hasPreviousPage: false } };
const history = renderToStaticMarkup(PurchaseHistory());
assert.match(history, /Purchase history/);
assert.match(history, /1–6 of 8 purchases/);
assert.doesNotMatch(history, /My Connections/);
queryResult = { data: { data: [], totalItems: 0 } };
assert.match(renderToStaticMarkup(PurchaseHistory()), /No purchases yet/);
queryResult = { error: new Error('Unavailable') };
assert.match(renderToStaticMarkup(PurchaseHistory()), /Couldn’t load purchase history/);
queryResult = { isLoading: true };
assert.match(renderToStaticMarkup(PurchaseHistory()), /Loading purchase history/);
console.log('Purchase history checks passed: receipt cards, statuses, safe status links, pagination, empty/loading/error states.');
