// Click the actual profile controls and confirmation callback without building Next.js.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const modules = new Map();
let states, cursor, tree, profile, user, reply, sent, messages, invalidated, scrolls, fetched;
const noop = () => {};
const toast = Object.assign((...args) => messages.push(args), {
  success: value => messages.push(['success', value]), error: value => messages.push(['error', value]),
});
const h = React.createElement;
const dialog = ({ open, children }) => open ? h('div', { role: 'alertdialog' }, children) : null;
const wrapper = tag => ({ children, asChild, ...props }) => h(tag, props, children);
const alertUi = new Proxy({ AlertDialog: dialog }, { get: (object, key) => object[key] ||= wrapper(
  key === 'AlertDialogAction' || key === 'AlertDialogCancel' ? 'button' : 'div') });
const fakeReact = { ...React,
  useState(initial) {
    const index = cursor++;
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
    return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
  },
  useRef: initial => ({ current: initial }), useEffect: noop,
};
const mocks = {
  react: fakeReact,
  'next/navigation': { useRouter: () => ({ push: value => messages.push(['route', value]), back: noop }) },
  'next/image': { default: ({ src, alt }) => h('img', { src, alt }) },
  'next/link': { default: ({ children, ...props }) => h('a', props, children) },
  'lucide-react': new Proxy({}, { get: () => () => null }),
  sonner: { toast },
  '@tanstack/react-query': { useQueryClient: () => ({
    setQueryData: (_key, value) => { profile = value; },
    invalidateQueries: async options => invalidated.push(options.queryKey[0]),
  }) },
  '@/api-hooks/api-hooks': { PostRequestAxios: async () => [{}, null], GetRequestNormal: async url => { fetched.push(url); return profile; } },
  '@/api-hooks/react-query-wrapper': { useQueryWrapper: key => ({ data: key[0] === 'get-user' ? profile : {}, isLoading: false }) },
  '@/api-hooks/use-api-mutation': { useCommonMutationApi: () => ({ mutate: noop }) },
  '@/lib/useUser': { useUser: () => ({ user, loading: false }) },
  '@/actions/auth': { requestNumber: async payload => { sent.push(payload); return reply(); } },
  '@/lib/google-tag-manager': {},
  '@/components/ui/alert-dialog': alertUi,
  '@/components/ui/dialog': { Dialog: () => null },
};
function load(file) {
  const full = path.resolve(root, file);
  if (modules.has(full)) return modules.get(full).exports;
  if (full.endsWith('.json')) return JSON.parse(fs.readFileSync(full, 'utf8'));
  const module = { exports: {} }; modules.set(full, module);
  const code = ts.transpileModule(fs.readFileSync(full, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText;
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})', { filename: full })(name => {
    if (mocks[name]) return new Proxy(mocks[name], { get: (object, key) => key === '__esModule' ? true : object[key] });
    if (!name.startsWith('@/') && !name.startsWith('.')) return require(name);
    const base = name.startsWith('@/') ? path.join(root, name.slice(2)) : path.resolve(path.dirname(full), name);
    return load([base, base + '.ts', base + '.tsx', base + '.json'].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()));
  }, module, module.exports);
  return module.exports;
}
global.document = { getElementById: id => ({ scrollIntoView: () => scrolls.push(id) }) };
global.window = { matchMedia: () => ({ matches: true }), setTimeout: fn => fn() };
const ProfileView = load('components/custom/biodata/ProfileView.tsx').default;
function render() { cursor = 0; tree = ProfileView({ id: 'target-id' }); return renderToStaticMarkup(tree); }
function walk(node, predicate, out = []) {
  if (!React.isValidElement(node)) return out;
  if (predicate(node)) out.push(node);
  React.Children.forEach(node.props.children, child => walk(child, predicate, out));
  return out;
}
function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return React.isValidElement(node) ? React.Children.toArray(node.props.children).map(text).join('') : '';
}
const button = label => walk(tree, node => (node.type === 'button' || node.type === alertUi.AlertDialogAction) && text(node).trim() === label)[0];
const isOpen = () => walk(tree, node => node.type === dialog)[0].props.open;
const settle = () => new Promise(resolve => setImmediate(resolve));
function reset(overrides = {}) {
  states = []; sent = []; messages = []; invalidated = []; scrolls = []; fetched = [];
  user = { _id: 'member-id', role: 'user', numberOfConnections: 3 };
  profile = { _id: 'target-id', userId: '001372', gender: 'female', identityUnlocked: false, ...overrides };
  reply = async () => ({ data: { profile: { ...profile, identityUnlocked: true, phoneNumber: '01700000000' },
    userData: { numberOfConnections: 2 } } });
  render();
}
(async () => {
  reset();
  button('নম্বর দেখুন').props.onClick(); render();
  assert.equal(isOpen(), true, 'Main View number button must open unlock confirmation for a locked profile');
  assert.equal(sent.length, 0, 'Opening confirmation must not spend credits');
  button('হ্যাঁ, আনলক করুন').props.onClick({ preventDefault: noop }); await settle();
  const unlockedHtml = render();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].requestUserId, 'target-id');
  assert.ok(unlockedHtml.includes('01700000000'));
  assert.ok(unlockedHtml.includes('tel:01700000000'));
  assert.equal(isOpen(), false, 'Confirmation closes after successful unlock');
  assert.ok(invalidated.includes('get-user-data'));
  button('নম্বর দেখুন').props.onClick(); render();
  assert.equal(sent.length, 1, 'Already unlocked profile must not spend another credit');
  assert.ok(scrolls.includes('contact'));

  reset(); user = null; render();
  button('নম্বর দেখুন').props.onClick(); render();
  assert.ok(messages.some(message => message[0] === 'route' && message[1] === '/login'));
  assert.equal(sent.length, 0);

  reset(); button('আনলক করুন (১ কানেকশন)').props.onClick(); render();
  assert.equal(isOpen(), true, 'Lower unlock button must use the same confirmation');
  let finish;
  reply = () => new Promise(resolve => { finish = resolve; });
  button('হ্যাঁ, আনলক করুন').props.onClick({ preventDefault: noop }); render();
  assert.equal(button('হ্যাঁ, আনলক করুন').props.disabled, true);
  assert.equal(button('নম্বর দেখুন').props.disabled, true);
  finish({ error: { message: 'Profile unavailable' } }); await settle(); render();
  assert.equal(isOpen(), true, 'Failed unlock keeps confirmation open for retry');
  assert.ok(messages.some(message => message[0] === 'error' && message[1] === 'Profile unavailable'));
  assert.equal(button('হ্যাঁ, আনলক করুন').props.disabled, false);

  reset(); button('নম্বর দেখুন').props.onClick(); render();
  reply = async () => ({ data: { profile: { ...profile, identityUnlocked: false } } });
  button('হ্যাঁ, আনলক করুন').props.onClick({ preventDefault: noop }); await settle(); render();
  assert.ok(!messages.some(message => message[0] === 'success'), 'Locked response must never announce successful unlock');
  assert.equal(isOpen(), true);

  reset(); button('নম্বর দেখুন').props.onClick(); render();
  reply = async () => {
    profile = { ...profile, identityUnlocked: true, phoneNumber: '01700000000' };
    return { data: { userData: { numberOfConnections: 2 } } };
  };
  button('হ্যাঁ, আনলক করুন').props.onClick({ preventDefault: noop }); await settle();
  const legacyHtml = render();
  assert.equal(fetched.length, 1, 'Older successful responses must re-read saved access');
  assert.ok(legacyHtml.includes('tel:01700000000'));
  assert.equal(isOpen(), false);
  console.log('PASS phone unlock UI: main/lower buttons, login, confirmation, phone display, pending controls, retries, and no false success.');
})().catch(error => { console.error(error); process.exitCode = 1; });
