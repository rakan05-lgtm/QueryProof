'use strict';
// Exercise the real controller with a minimal DOM, deterministic worker races
// and the local SQLite runtime. No browser, file picker or network is needed.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const QPLab = require('../dist/lab');
const QueryProof = require('../dist/engine');
const qpExamples = require('../dist/examples');
const init = require('../dist/assets/sql-asm');

const elements = new Map();
function find(selector) {
  if (!elements.has(selector))
    elements.set(selector, {
      dataset: {},
      style: { setProperty() {} },
      value: '',
      maxLength: 100000,
      clientHeight: 300,
      parentElement: { style: { setProperty() {} }, classList: { toggle() {} } },
      scrollTop: 0,
      scrollLeft: 0,
      setAttribute() {},
      addEventListener() {},
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
      },
      setSelectionRange(a, b) {
        this.selectionStart = a;
        this.selectionEnd = b;
      },
      querySelector: find,
      select() {},
      click() {},
    });
  return elements.get(selector);
}
const workers = [];
class Worker {
  postMessage(input) {
    this.input = input;
    // Keep callbacks already queued when terminate() gets called.
    this.respond = this.onmessage;
    this.fail = this.onerror;
    workers.push(this);
  }
  terminate() {
    this.stopped = true;
  }
}
let bookmarks = [];
const context = vm.createContext({
  QPLab,
  QueryProof,
  qpExamples,
  Worker,
  iconPaths: {},
  navigator: { platform: '' },
  localStorage: { getItem: (k) => (k === 'qp.saved' ? JSON.stringify(bookmarks) : null) },
  document: {
    addEventListener() {},
    querySelector: find,
    querySelectorAll: () => [],
    createElement: find,
    documentElement: find('html'),
  },
  window: { addEventListener() {}, matchMedia: () => ({ matches: false }) },
  location: { protocol: 'http:' },
  getComputedStyle: () => ({ lineHeight: '24px' }),
  setTimeout() {},
  clearTimeout() {},
});
const ui = (script) => vm.runInContext(script, context);
for (const file of ['lab-ui.js', 'app.js'])
  ui(readFileSync(join(__dirname, '../dist', file), 'utf8'));

(async () => {
  const lib = { SQL: await init(), proof: QueryProof };
  async function finish() {
    const w = workers.at(-1);
    w.respond({ data: { result: await QPLab.run(w.input, lib) } });
  }
  for (const action of [
    "code.value = 'SELECT 1'; markChanged()",
    "labAction('cancel')",
    "labAction('pick-engine', {dataset:{key:'MySQL'}})",
  ]) {
    const stale = workers.at(-1);
    ui(action);
    assert.ok(stale.stopped);
    ui('execute(false)');
    stale.respond({ data: { error: { message: 'late error' } } });
    stale.fail();
    assert.ok(ui('busy && !failure && !result'));
  }
  console.log('PASS late callbacks after editing, cancellation and dialect changes');

  ui("openExample({sql:'SELECT 1',rule:{kind:'exact',value:[[2]]}})");
  await finish();
  assert.equal(ui('result.check.status'), 'failed');
  find('#kind').value = 'exact';
  ui('testDialog()');
  const change = (kind) => {
    find('#kind').value = kind;
    find('#kind').onchange();
  };
  change('unordered');
  assert.equal(find('#expected').value, '[[2]]');
  find('#expected').value = '[[3]]';
  change('rows');
  find('#expected').value = '8';
  change('exact');
  assert.equal(find('#expected').value, '[[3]]');
  change('rows');
  assert.equal(find('#expected').value, '8');
  ui("setRule({kind:'unordered',value:[[3]]})");
  assert.equal(ui('result.check.status'), 'failed');
  ui("labAction('reset-rule')");
  assert.ok(ui('activeLab() && !rule && !result.check'));
  console.log('PASS expected values and unsaved drafts survive comparison changes');

  for (const data of [
    { dialect: ['sqlite'] },
    { dialect: 'constructor' },
    { rule: false },
    { rule: { kind: 'rows', value: -1 } },
    { sql: 'x'.repeat(100001) },
    { schema: '\0' },
    { direct: 'false' },
  ])
    assert.throws(() => ui('readEntry(' + JSON.stringify({ sql: 'SELECT 1', ...data }) + ')'));
  bookmarks = [
    null,
    { title: 'bad', sql: 'SELECT 1', rule: {} },
    { title: 'ok', sql: 'SELECT 1\r\n', settings: { counts: [2, 4] } },
  ];
  ui('saved = readBookmarks(); openExample(saved[0],false)');
  assert.ok(ui("saved.length === 1 && query === 'SELECT 1\\n' && isSaved()"));
  ui('direct = true');
  assert.equal(ui('isSaved()'), false);
  ui("code.value = 'SELECT 3'; markChanged(); loadEntry(qpExamples[0])");
  assert.ok(ui("modal.open && query === 'SELECT 3'"));
  ui(
    "modal.close(); code.setSelectionRange(3,5); switchEd('schema'); code.value = 'CREATE TABLE t(a) -- note;'; markChanged()",
  );
  ui("labAction('auto')");
  assert.ok(ui('modal.open && ddl.includes("CREATE TABLE")'));
  ui("modal.close(); switchEd('query')");
  assert.ok(
    ui("code.value === 'SELECT 3' && code.selectionStart === 3 && code.selectionEnd === 5"),
  );
  ui("code.value = 'SELECT * FROM t'; markChanged(); execute(false)");
  await finish();
  ui("downloadLab = (_,text) => { globalThis.exported = text }; labAction('script')");
  const script = await QPLab.run({ query: context.exported }, lib);
  assert.deepEqual(script.steps.at(-1).columns, ['a']);
  console.log('PASS entry validation, dirty editor protection and SQL comment boundaries');

  ui(`openExample({sql:'SELECT id FROM "users"',rule:{kind:'rows',value:3}})`);
  await finish();
  assert.ok(ui('result.auto && result.check.status === "passed"'));
  ui("switchEd('schema'); labAction('bundle')");
  assert.equal(find('#code').value, QPLab.demo);
  const bundle = JSON.parse(context.exported);
  assert.equal(bundle.schema, QPLab.demo);
  ui("switchEd('query'); code.value = 'SELECT 42'; markChanged(); importFile()");
  const before = workers.length;
  find('input').files = [
    { name: 'test.json', size: context.exported.length, text: async () => context.exported },
  ];
  await find('input').onchange();
  assert.ok(
    ui("modal.open && query === 'SELECT 42' && modal.innerHTML.includes('CREATE TABLE users')"),
  );
  find('#import-confirm').onclick();
  assert.equal(workers.length, before);
  assert.ok(
    ui("!modal.open && changed && !busy && !result && ddl === QPLab.demo && query !== 'SELECT 42'"),
  );
  ui('execute(false)');
  await finish();
  assert.ok(ui('result.check.status === "passed" && !result.auto'));
  console.log('PASS automatic setup agrees with the exported test and its rerun');

  const large = { sql: 'SELECT 1; -- ' + 'a'.repeat(51000), schema: '-- ' + 'b'.repeat(51000) };
  ui('openExample(' + JSON.stringify(large) + ')');
  await finish();
  assert.ok(ui('needsSeparateEditors() && activeLab()'));
  assert.match(find('#details').innerHTML, /Save JSON/);
  ui("labAction('bundle')");
  const imported = JSON.parse(context.exported);
  assert.equal(imported.schema, large.schema);
  assert.equal(imported.sql, large.sql);
  assert.doesNotThrow(() => ui('readEntry(' + context.exported + ')'));
  console.log('PASS combined SQL over the single-editor limit can be reopened as JSON');

  ui('openExample(qpExamples[0])');
  await finish();
  assert.equal(ui('result.kind'), 'proof');
  assert.ok(find('#gutter').innerHTML.includes('class="problem">7</span>'));
  ui("switchEd('schema')");
  assert.ok(find('#mark').hidden);
  assert.ok(!find('#gutter').innerHTML.includes('class="problem"'));
  ui("switchEd('query'); code.value = '\\n'.repeat(99999); markChanged()");
  const gutter = find('#gutter');
  const lines = () => (gutter.innerHTML.match(/<span/g) || []).length;
  assert.equal(find('#line-count').textContent, '100000 lines');
  assert.ok(lines() > 0 && lines() <= 25);
  assert.equal(find('#pretty').innerHTML, '');
  ui('code.scrollTop = (100000 - 12) * 24; syncScroll()');
  assert.match(gutter.innerHTML, />100000<\/span>$/);
  assert.ok(lines() <= 25);
  ui('code.scrollTop = 0; code.value = "SELECT 1"; markChanged()');
  assert.ok(find('#pretty').innerHTML.includes('class="keyword"'));
  assert.equal(lines(), 1);
  console.log('PASS query-only line marker and bounded line numbers across 100,000 lines');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
