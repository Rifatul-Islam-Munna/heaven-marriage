// Isolated CV regressions: no app build, server, account or real clipboard.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const modules = new Map();
function load(file) {
  const full = path.resolve(root, file);
  if (modules.has(full)) return modules.get(full).exports;
  if (full.endsWith('.json')) return JSON.parse(fs.readFileSync(full, 'utf8'));
  const mod = { exports: {} };
  modules.set(full, mod);
  const code = ts.transpileModule(fs.readFileSync(full, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  vm.runInThisContext('(function(require,module,exports){' + code + '\n})', { filename: full })(name => {
    if (!name.startsWith('@/') && !name.startsWith('.')) return require(name);
    const base = name.startsWith('@/') ? path.join(root, name.slice(2)) : path.resolve(path.dirname(full), name);
    return load([base, base + '.ts', base + '.json'].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()));
  }, mod, mod.exports);
  return mod.exports;
}
const { defaultQuestions } = load('lib/profile-questions.ts');
const { buildBiodataWhatsappText, copyBiodataWhatsappText } = load('lib/biodata-whatsapp-share.ts');
const { marriedStatus } = load('staticData/all-data.ts');
const original = defaultQuestions.questions.find(q => q.path === 'maritalStatus');
const edited = { ...original, type: 'multi_checkbox', answerStorage: 'dynamic', options: [
  { value: 'one-wife', label: 'বিবাহিত (একজন স্ত্রী রয়েছেন)' },
  { value: 'divorced-children', label: 'ডিভোর্সড (সন্তান আছে)' },
] };
const schema = { ...defaultQuestions, questions: defaultQuestions.questions.map(q => q.id === original.id ? edited : q) };
const user = { userId: '001319', name: 'Example', maritalStatus: 'Unmarried',
  phoneNumber: '01711111111', whatsapp: '01811111111', guardianPhone: '01911111111',
  profileQuestionSchema: schema };
const origin = 'https://example.com';
let clipboard;
Object.defineProperty(globalThis, 'navigator', { configurable: true,
  value: { clipboard: { writeText: async value => { clipboard = value; } } } });
// Exercise the actual desktop/mobile copy controls without starting Next.js.
const adminSource = fs.readFileSync(path.join(root, 'components/custom/dashboard/AdminUsersTable.tsx'), 'utf8');
const adminAst = ts.createSourceFile('AdminUsersTable.tsx', adminSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let actions;
function findActions(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(adminAst) === 'actions') actions = node.initializer;
  ts.forEachChild(node, findActions);
}
findActions(adminAst);
assert.ok(actions);
const actionCode = ts.transpileModule('module.exports = (' + actions.getText(adminAst) + ');', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const calls = [];
const actionModule = { exports: {} };
vm.runInNewContext(actionCode, { module: actionModule, exports: actionModule.exports, require, ...require('lucide-react'),
  cn: (...values) => values.join(' '), copyingUserId: null,
  copyProfile: (...args) => calls.push(args),
});
for (const compact of [false, true]) {
  const controls = actionModule.exports({ ...user, _id: 'member-id' }, compact);
  const buttons = require('react').Children.toArray(controls.props.children);
  assert.equal(buttons.length, 7, 'Keep the original action buttons only');
  const copyButtons = buttons.filter(button => button.props.title?.includes('শর্ট CV'));
  assert.equal(copyButtons.length, 2);
  copyButtons.forEach(button => button.props.onClick());
  assert.deepEqual(calls.splice(0).map(call => Array.from(call).slice(1)), [[], [true]]);
  const html = require('react-dom/server').renderToStaticMarkup(controls);
  assert.ok(!html.includes('লং CV'));
}
(async () => {
  for (const [gender, label, choice] of [
    ['male', 'পাত্রের বৈবাহিক অবস্থাঃ', 'one-wife'],
    ['female', 'পাত্রীর বৈবাহিক অবস্থাঃ', 'divorced-children'],
  ]) {
    const profile = { ...user, gender, dynamicAnswers: { [edited.id]: [choice] } };
    const status = edited.options.find(option => option.value === choice).label;
    for (const includeContactNumber of [false, true]) {
      const options = { includeContactNumber };
      const result = await copyBiodataWhatsappText(profile, origin, options);
      assert.equal(result.copied, true);
      assert.equal(clipboard.split(`*${label}* ${status}`).length - 1, 1);
      assert.ok(!clipboard.includes('অবিবাহিত'), 'Use the saved edited answer');
      for (const number of [user.phoneNumber, user.whatsapp, user.guardianPhone])
        assert.equal(clipboard.includes(number), includeContactNumber);
      const cleared = { ...profile, dynamicAnswers: { [edited.id]: [] } };
      assert.ok(!buildBiodataWhatsappText(cleared, origin, options).includes(`*${label}*`));
      const legacy = { ...profile, dynamicAnswers: {}, maritalStatus: 'Unmarried' };
      assert.ok(buildBiodataWhatsappText(legacy, origin, options).includes(`*${label}* অবিবাহিত`));
      // "Show publicly" does not hide saved answers from this explicit admin copy.
      const hiddenSchema = { ...schema, questions: schema.questions.map(q =>
        q.id === edited.id ? { ...q, showPublic: false } : q) };
      assert.ok(buildBiodataWhatsappText({ ...profile, profileQuestionSchema: hiddenSchema }, origin, options)
        .includes(`*${label}* ${status}`));
      const publicProfile = { ...profile, profileQuestionSchema: undefined, dynamicAnswers: undefined,
        publicQuestionSchema: schema, publicAnswers: { [edited.id]: [choice] } };
      assert.ok(buildBiodataWhatsappText(publicProfile, origin, options).includes(`*${label}* ${status}`));
      assert.ok(!buildBiodataWhatsappText({ ...publicProfile, publicQuestionSchema: hiddenSchema }, origin, options)
        .includes(`*${label}*`));

      // Separate bride/groom questions have no maritalStatus path.
      const separate = { ...edited, id: 'custom-' + gender, path: undefined, gender,
        question: label, publicLabel: label, legacyKey: label };
      const separateSchema = { ...schema, questions: [...schema.questions, separate] };
      const separateProfile = { ...profile, profileQuestionSchema: separateSchema,
        dynamicAnswers: { [edited.id]: ['one-wife'], [separate.id]: [choice] } };
      assert.ok(buildBiodataWhatsappText(separateProfile, origin, options).includes(`*${label}* ${status}`));
      const legacyCustom = { ...separateProfile, dynamicAnswers: {}, customFields: { [label]: status } };
      assert.ok(buildBiodataWhatsappText(legacyCustom, origin, options).includes(`*${label}* ${status}`));
      assert.ok(!buildBiodataWhatsappText({ ...separateProfile,
        dynamicAnswers: { [separate.id]: [] } }, origin, options).includes(`*${label}*`));
      const separatePublic = { ...separateProfile, profileQuestionSchema: undefined,
        dynamicAnswers: undefined, maritalStatus: undefined, publicQuestionSchema: separateSchema,
        publicAnswers: { [separate.id]: [choice] } };
      assert.ok(buildBiodataWhatsappText(separatePublic, origin, options).includes(`*${label}* ${status}`));
      for (const excluded of [{ showPublic: false }, { enabled: false },
        { gender: gender === 'male' ? 'female' : 'male' }]) {
        const excludedSchema = { ...separateSchema, questions: separateSchema.questions.map(q =>
          q.id === separate.id ? { ...q, ...excluded } : q) };
        assert.ok(!buildBiodataWhatsappText({ ...separatePublic, publicQuestionSchema: excludedSchema }, origin, options)
          .includes(`*${label}*`));
      }
    }
  }
  // Keep both gender-specific questions and both answers in the same schema/profile.
  const genderQuestions = [
    { ...edited, id: 'custom-male', path: undefined, gender: 'male',
      question: 'পাত্রের বৈবাহিক অবস্থা', publicLabel: 'পাত্রের বৈবাহিক অবস্থা' },
    { ...edited, id: 'custom-female', path: undefined, gender: 'female',
      question: 'পাত্রীর বৈবাহিক অবস্থা', publicLabel: 'পাত্রীর বৈবাহিক অবস্থা' },
  ];
  const combinedSchema = { ...schema, questions: [...schema.questions, ...genderQuestions] };
  for (const [index, gender] of ['male', 'female'].entries()) {
    const label = genderQuestions[index].publicLabel + 'ঃ';
    for (const includeContactNumber of [false, true]) {
      const bothAnswers = { ...user, gender, profileQuestionSchema: combinedSchema,
        dynamicAnswers: { [edited.id]: ['Unmarried'],
          'custom-male': ['one-wife'], 'custom-female': ['divorced-children'] } };
      const status = edited.options[index].label;
      await copyBiodataWhatsappText(bothAnswers, origin, { includeContactNumber });
      assert.equal(clipboard.split(`*${label}* ${status}`).length - 1, 1);
      assert.ok(!clipboard.includes(edited.options[1 - index].label));
      assert.ok(!clipboard.includes('অবিবাহিত'));

      for (const option of marriedStatus.filter(option => option.en !== 'all' &&
        (option.gender === 'all' || option.gender === gender))) {
        // Check every actual saved male/female status, including legacy scalar storage.
        for (const saved of [
          { maritalStatus: option.en, profileQuestionSchema: defaultQuestions },
          { maritalStatus: '', profileQuestionSchema: schema, dynamicAnswers: { [edited.id]: [option.en] } },
        ]) {
          await copyBiodataWhatsappText({ ...user, ...saved, gender }, origin, { includeContactNumber });
          assert.equal(clipboard.split(`*${label}* ${option.bn}`).length - 1, 1);
        }
      }
    }
    console.log(`PASS: ${gender} marital status copied with/without contacts; all saved status options`);
  }
  console.log('PASS: both existing copy buttons, separate male/female questions, legacy/dynamic answers, contact options');
})().catch(error => { console.error(error); process.exitCode = 1; });
