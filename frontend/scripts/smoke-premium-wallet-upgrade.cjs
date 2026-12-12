// Run the real admin component and callbacks without building or starting Next.js.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');
const calls = [], errors = [], successes = [], invalidated = [];
let states = [], cursor = 0, response, appliedCallback = 0;
const h = React.createElement;
const kit = {
  Panel: ({ title, description, children }) => h('section', {}, h('h2', {}, title), h('p', {}, description), children),
  DashButton: ({ children, tone, ...props }) => h('button', props, children),
  fieldClass: '', labelClass: '',
};
const fakeReact = { ...React, useState(initial) {
  const index = cursor++;
  if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
  return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
} };
const filename = path.join(root, 'components/custom/dashboard/PremiumWalletUpgrade.tsx');
const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText;
const moduleValue = { exports: {} };
vm.runInNewContext(output, { module: moduleValue, exports: moduleValue.exports, require: name => {
  if (name === 'react') return fakeReact;
  if (name === 'react/jsx-runtime') return require(name);
  if (name === 'lucide-react') return new Proxy({}, { get: () => () => null });
  if (name === '@tanstack/react-query') return { useQueryClient: () => ({
    invalidateQueries: async options => invalidated.push(options.queryKey[0]),
  }) };
  if (name === 'sonner') return { toast: { error: value => errors.push(value), success: value => successes.push(value) } };
  if (name === '@/api-hooks/api-hooks') return { PostRequestAxios: async (url, body) => {
    calls.push({ url, body }); return response(url, body);
  } };
  if (name === './dashboard-kit') return kit;
  throw Error('Unexpected import ' + name);
} });
let tree;
function render() {
  cursor = 0;
  tree = moduleValue.exports.default({ onApplied: () => appliedCallback++ });
  return renderToStaticMarkup(tree);
}
function descendants(node, predicate, found = []) {
  if (!React.isValidElement(node)) return found;
  if (predicate(node)) found.push(node);
  React.Children.forEach(node.props.children, child => descendants(child, predicate, found));
  return found;
}
function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return React.isValidElement(node) ? React.Children.toArray(node.props.children).map(text).join('') : '';
}
const button = label => descendants(tree, node => node.type === kit.DashButton && text(node).includes(label))[0];
const input = id => descendants(tree, node => node.type === 'input' && node.props.id === id)[0];
const settle = () => new Promise(resolve => setImmediate(resolve));
const preview = { id: 'reviewed-batch', target: 3, reason: 'Correct allowance', members: 1, credits: 2,
  next: 'next-cursor', expiresAt: '2026-12-12T20:00:00Z', rows: [{ memberId: 'member-id', name: 'Existing buyer',
    userId: '001', balance: 0, used: 1, allowance: 3, additional: 2, status: 'ready', reason: 'Two credits missing' }] };

(async () => {
  let html = render();
  assert.equal(input('existing-premium-unlocks').props.value, '3');
  assert.ok(html.includes('3 different profiles'));
  assert.ok(html.includes('Team-assisted connections do not unlock phone numbers'));
  assert.equal(button('Apply allowance'), undefined);
  response = async () => [preview, null];
  button('Preview existing members').props.onClick(); await settle(); html = render();
  assert.equal(calls[0].body.target, 3);
  assert.ok(!calls[0].url.includes('/apply'));
  assert.ok(html.includes('1 members will receive 2 wallet credits'));
  assert.ok(html.includes('Existing buyer'));
  assert.equal(button('Apply allowance').props.disabled, false);

  response = async () => [null, { message: 'Temporary failure; retry safely' }];
  button('Apply allowance').props.onClick(); await settle(); render();
  assert.ok(errors.at(-1).includes('Temporary failure'));
  assert.ok(button('Apply allowance'), 'Failed apply must keep the reviewed preview for safe retry');
  assert.ok(calls.at(-1).url.endsWith('/reviewed-batch/apply'));

  response = async () => [{ ...preview, applied: 1, credits: 2, rows: preview.rows.map(row => ({ ...row, applied: true })) }, null];
  button('Apply allowance').props.onClick(); await settle(); html = render();
  assert.ok(calls.at(-1).url.endsWith('/reviewed-batch/apply'), 'Retry must reuse the same batch ID');
  assert.equal(appliedCallback, 1);
  assert.ok(html.includes('1 members updated'));
  assert.equal(button('Apply allowance'), undefined);
  assert.ok(invalidated.includes('premium-member-list'));
  assert.ok(invalidated.includes('platform-audit'));
  assert.equal(successes.length, 1);

  response = async () => [{ ...preview, id: 'next-batch', members: 0, credits: 0, rows: [], next: null }, null];
  button('Preview next 100').props.onClick(); await settle(); render();
  assert.equal(calls.at(-1).body.after, 'next-cursor');
  assert.ok(button('Start over'));
  assert.equal(button('Apply allowance').props.disabled, true);
  input('existing-premium-unlocks').props.onChange({ target: { value: '4' } }); html = render();
  assert.equal(button('Apply allowance'), undefined, 'Changing allowance must invalidate its preview');
  assert.equal(button('Start over'), undefined);
  input('existing-premium-unlocks').props.onChange({ target: { value: '0' } }); render();
  assert.equal(button('Preview existing members').props.disabled, true);

  // Execute the actual settings shortcut: it edits the new-order allowance form only.
  const source = fs.readFileSync(path.join(root, 'components/custom/dashboard/ServicesManager.tsx'), 'utf8');
  const ast = ts.createSourceFile('ServicesManager.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let shortcut;
  function visit(node) {
    if (ts.isJsxElement(node) && node.getText(ast).includes('Use 3 phone unlocks for new buyers') &&
      node.openingElement.tagName.getText(ast) === 'button')
      shortcut = node.openingElement.attributes.properties.find(p => p.name?.getText(ast) === 'onClick')?.initializer.expression;
    ts.forEachChild(node, visit);
  }
  visit(ast); assert.ok(shortcut);
  const writes = [];
  const script = ts.transpileModule('(' + shortcut.getText(ast) + ')();', { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(script, { set: (...args) => writes.push(args) });
  assert.equal(writes[0][0], 'includedConnections'); assert.equal(writes[0][1], 3);
  console.log('PASS admin wallet correction: preview, apply, retry, used credits, pagination, stale preview reset, new-buyer setting shortcut.');
})().catch(error => { console.error(error); process.exitCode = 1; });
