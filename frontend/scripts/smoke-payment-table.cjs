// Render and exercise the payment table without building or launching Next.js.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;
const hooks = { ...React, useState: initial => [initial, () => {}], useRef: value => ({ current: value }) };
const nullComponent = () => null;
const ui = new Proxy({}, { get: () => nullComponent });
const kit = {
  Panel: ({ title, description, actions, children }) => h('section', null, h('h2', null, title), h('p', null, description), actions, children),
  DashButton: ({ tone, ...props }) => h('button', props),
  PlainHeader: ({ label, ...props }) => h('th', props, label),
  StatusPill: ({ tone, children }) => h('span', null, children),
  fieldClass: '', labelClass: '',
};
const filename = path.join(__dirname, '../components/custom/dashboard/ServicesManager.tsx');
const source = fs.readFileSync(filename, 'utf8') + '\nexport { PaymentsTab };';
const output = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText;
const moduleScope = { exports: {} };
vm.runInNewContext(output, { exports: moduleScope.exports, module: moduleScope, require: name => {
  if (name === 'react') return hooks;
  if (name === 'react/jsx-runtime') return require(name);
  if (name === 'lucide-react') return ui;
  if (name === './dashboard-kit') return kit;
  if (name === '@/lib/utils') return { cn: (...values) => values.filter(value => typeof value === 'string').join(' ') };
  if (name === '@/lib/premium-settings') return { formatPremiumFee: String };
  if (name.startsWith('@/components/ui/')) return ui;
  if (name.startsWith('./')) return { __esModule: true, default: nullComponent };
  return {};
}, URLSearchParams, console });
const { PaymentsTab } = moduleScope.exports;
const payment = { id: 'order-contact-123', userId: '507f1f77bcf86cd799439011', quantity: 3, amount: 250.50,
  status: 'paid', gateway: 'eps', gatewayMode: 'live', member: { name: 'Ayesha Member', email: 'ayesha@example.com', phoneNumber: '+8801700000000' } };
const filters = { page: 1, limit: 25, query: '', status: 'all' };
const data = { data: [payment], page: 1, limit: 25, totalItems: 80, totalPages: 4,
  hasNextPage: true, hasPreviousPage: false, paidTotal: 8000, pendingManualCount: 0 };
let changed, refreshed = 0;
const props = { payments: data, filters, onFilters: value => { changed = value; }, onChanged: () => refreshed++,
  askConfirm: () => {}, loading: false, fetching: false };
function find(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(child => find(child, predicate));
  if (!React.isValidElement(node)) return [];
  const found = predicate(node) ? [node] : [];
  const children = typeof node.type === 'function' ? node.type(node.props) : node.props.children;
  return [...found, ...find(children, predicate)];
}
const tree = PaymentsTab(props);
const html = renderToStaticMarkup(tree);
assert.match(html, /Ayesha Member/);
assert.match(html, /mailto:ayesha@example.com/);
assert.match(html, /tel:\+8801700000000/);
assert.match(html, /title="order-contact-123"/);
assert.match(html, /1–25 of 80 orders/);
assert.match(html, /Page 1 of 4/);
const control = label => find(tree, node => node.props['aria-label'] === label)[0];
assert.equal(control('Previous payment page').props.disabled, true);
control('Next payment page').props.onClick();
assert.equal(changed.page, 2);
control('Payment rows per page').props.onChange({ target: { value: '50' } });
assert.equal(changed.limit, 50);
assert.equal(changed.page, 1);
control('Payment status').props.onChange({ target: { value: 'failed' } });
assert.equal(changed.status, 'failed');
assert.equal(changed.page, 1);
const search = find(tree, node => node.type === 'input' && node.props.placeholder === 'Order, name, email or phone')[0];
search.props.onChange({ target: { value: 'ayesha@example.com' } });
assert.equal(changed.query, 'ayesha@example.com');
assert.equal(changed.page, 1);
const busy = PaymentsTab({ ...props, fetching: true });
assert.equal(find(busy, node => node.props['aria-label'] === 'Next payment page')[0].props.disabled, true);
const missing = renderToStaticMarkup(PaymentsTab({ ...props, payments: { ...data, data: [{ ...payment, member: null }] } }));
assert.match(missing, /Member unavailable/);
assert.match(missing, /No contact details/);
const failed = PaymentsTab({ ...props, error: 'Network unavailable' });
assert.match(renderToStaticMarkup(failed), /Couldn’t load payments/);
assert.doesNotMatch(renderToStaticMarkup(failed), /ayesha@example.com/);
find(failed, node => typeof node.props.onClick === 'function' && node.props.children === 'Retry')[0].props.onClick();
assert.equal(refreshed, 1);
console.log('Payment table checks passed: contacts, paging, search/filter reset, loading, missing members and retry.');
