'use strict';
// Browser entry points and worker event contract, including the downloadable build.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { join } = require('node:path');
const { readFileSync, statSync } = require('node:fs');
const vm = require('node:vm');

const file = (name) => join(__dirname, '../dist', name);
const read = (name) => readFileSync(file(name), 'utf8');

test('both hosted and local entry points keep scripts, assets and icons available', () => {
  const html = read('index.html');
  const resources = [
    ...Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g), (m) => m[1]),
    ...Array.from(read('style.css').matchAll(/url\(['"]?([^'")]+)['"]?\)/g), (m) => m[1]),
    'worker.js',
    'QA.md',
    'pg/index.js',
    'pg/pglite.wasm',
    'pg/pglite.data',
    'pg/initdb.wasm',
  ];
  for (const path of new Set(resources)) {
    assert.doesNotMatch(path, /^(?:https?:|\/\/)/);
    assert.ok(statSync(file(path)).size > 0, path);
  }
  const scripts = [...html.matchAll(/<script defer src="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(scripts.at(-1), 'app.js');
  assert.equal(html.includes('name="source-bundle"'), !scripts.includes('offline.js'));
  const sandbox = vm.createContext({ TextDecoder });
  for (const name of scripts.filter((x) =>
    ['examples.js', 'more.js', 'icons.js', 'lab.js'].includes(x),
  )) {
    vm.runInContext(read(name), sandbox, { filename: name });
  }
  const examples = sandbox.qpExamples;
  assert.equal(examples.length, 19);
  assert.equal(new Set(examples.map((e) => e.name)).size, examples.length);
  for (const e of examples) {
    assert.ok(e.ar && e.name && e.sql && e.description && e.descAr, e.name);
    assert.ok(Object.hasOwn(sandbox.QPLab.engines, e.dialect || 'sqlite'));
    sandbox.QPLab.checkSpec(e.rule);
  }
  const icons = vm.runInContext('iconPaths', sandbox);
  const ui = read('app.js') + '\n' + read('lab-ui.js');
  for (const [, name] of ui.matchAll(/\bicon\('([\w-]+)'/g)) assert.ok(icons[name], name);
  const controls = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const id of ['code', 'paint', 'pretty', 'mark', 'gutter', 'modal', 'workspace'])
    assert.ok(controls.has(id));
});

// Run worker.js as a classic script. importScripts resolves the shipped files,
// and structuredClone rejects any result the real worker could not deliver.
async function dispatch(input) {
  const seen = [],
    messages = [];
  const ctx = vm.createContext({
    performance,
    console,
    TextDecoder,
    TextEncoder,
    clearTimeout,
    setTimeout,
    location: { href: 'https://example.invalid/worker.js' },
    postMessage(value) {
      messages.push(structuredClone(value));
    },
    importScripts(...names) {
      for (const name of names) {
        seen.push(name);
        vm.runInContext(read(name), ctx, { filename: name });
      }
    },
  });
  ctx.self = ctx;
  vm.runInContext(read('worker.js'), ctx, { filename: 'worker.js' });
  const inflight = ctx.onmessage({ data: input });
  assert.equal(ctx.onmessage, null, 'a second job can enter this worker');
  await inflight;
  return { seen, messages };
}

test('invalid worker inputs reject before engine loading with a localized error', async () => {
  for (const bad of [
    null,
    { dialect: ['sqlite'] },
    { dialect: 'constructor' },
    { dialect: 'unlisted' },
  ]) {
    const { seen, messages } = await dispatch(bad);
    assert.deepEqual(seen, ['lab.js']);
    assert.equal(messages.length, 1);
    assert.match(messages[0].error.message, /Unknown SQL engine/);
    assert.ok(messages[0].error.ar);
  }
});

test('SQL results and rule status survive worker serialization', async () => {
  const { seen, messages } = await dispatch({
    dialect: 'sqlite',
    query: "SELECT 1 AS id, 'مرحبا' AS message",
    rule: { kind: 'exact', value: [[1, 'مرحبا']] },
  });
  assert.deepEqual(seen, ['lab.js', 'assets/sql-asm.js', 'engine.js']);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].type, 'ready');
  const { result, error } = messages[1];
  assert.ok(result, error?.message);
  assert.equal(result.check.status, 'passed');
  assert.deepEqual(result.steps[0].rows, [[1, 'مرحبا']]);
});

test('the worker reports setup errors with the right stage, statement and line', async () => {
  const { messages } = await dispatch({
    dialect: 'sqlite',
    setup: 'SELECT 0;\n-- note\nSELECT * FROM missing;',
    query: 'SELECT 1',
  });
  const { error } = messages[1];
  assert.equal(error.stage, 'setup');
  assert.equal(error.number, 2);
  assert.equal(error.line, 3);
  assert.equal(error.kind, 'missing');
});

test('syntax checking loads the parser alone and never marks a test as passed', async () => {
  const { seen, messages } = await dispatch({
    dialect: 'TransactSQL',
    query: 'SELECT TOP 3 [name] FROM [users] ORDER BY [id];',
  });
  assert.deepEqual(seen, ['lab.js', 'assets/parser.js']);
  assert.equal(messages[1].result.syntax, true);
  assert.equal(messages[1].result.check, null);
});

test('the editable proof preserves custom declarations while the exported fixture stays focused', async () => {
  const proof = require('../dist/engine');
  const query = require('../dist/examples')[0].sql;
  const setup = proof.infer(proof.parse(query)) + '\nCREATE TABLE spare(id) -- preserve me;';
  const { messages } = await dispatch({ dialect: 'sqlite', query, setup });
  const { result } = messages[1];
  assert.equal(result.kind, 'proof');
  assert.ok(result.editableSetup.startsWith(setup));
  assert.doesNotMatch(result.fixture, /spare/);
  const again = await dispatch({
    dialect: 'sqlite',
    query: query + '\nSELECT count(*) FROM spare;',
    setup: result.editableSetup,
    direct: true,
  });
  assert.deepEqual(again.messages[1].result.steps[0].rows, result.query.values);
  assert.deepEqual(again.messages[1].result.steps[1].rows, [[0]]);
  const crowded =
    setup +
    '\n;\n' +
    Array.from({ length: 96 }, (_, i) => 'CREATE TABLE spare' + i + '(id);').join('\n');
  const max = await dispatch({ dialect: 'sqlite', query, setup: crowded });
  assert.equal(max.messages[1].result.kind, 'proof');
  assert.equal(max.messages[1].result.editableSetup, null);
});
