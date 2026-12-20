'use strict';
const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const lab = require('../dist/lab');
const lib = {
  Parser: require('../dist/assets/parser').Parser,
  proof: require('../dist/engine'),
};
before(async () => {
  lib.SQL = await require('../dist/assets/sql-asm')();
  lib.PGlite = (await import('../dist/pg/index.js')).PGlite;
});
const run = (query, options = {}) => lab.run({ query, ...options }, lib);
const pg = { dialect: 'postgresql' };
const exact = (value) => ({ kind: 'exact', value });
const limit = (stage) => (e) => e.stage === stage && /100 statements/.test(e.message);

test('CTE names shadow demo tables, including in nested queries and recursive definitions', async () => {
  for (const query of [
    'WITH users(id) AS (VALUES(7)) SELECT * FROM users',
    'WITH a AS (VALUES(7)), "orders" AS MATERIALIZED (SELECT * FROM a) SELECT * FROM (SELECT * FROM orders)',
    'WITH RECURSIVE tickets(x) AS (SELECT 7 UNION ALL SELECT x+1 FROM tickets WHERE x<7) SELECT * FROM tickets',
  ]) {
    const out = await run(query);
    assert.equal(out.auto, false);
    assert.equal(out.setupCount, 0);
    assert.deepEqual(out.steps[0].rows, [[7]]);
  }
});

test('quoted and schema-qualified demo tables work with blank setup', async () => {
  for (const name of ['"users"', '[Users]', '`users`', 'main.users', '"main"."users"']) {
    const out = await run('SELECT COUNT(*) FROM ' + name);
    assert.equal(out.auto, true);
    assert.deepEqual(out.steps[0].rows, [[3]]);
  }
});

test('a CTE can read a different demo table, and names do not leak across statements', async () => {
  for (const query of [
    'WITH users AS (SELECT * FROM products) SELECT count(*) FROM users',
    'WITH users(id) AS (VALUES(7)) SELECT * FROM users; SELECT count(*) FROM users',
    'WITH users(id) AS (VALUES(7)) SELECT count(*) FROM main.users',
  ]) {
    const out = await run(query);
    assert.equal(out.auto, true);
    assert.deepEqual(out.steps.at(-1).rows, [[3]]);
  }
});

test('demo data excluded for explicit setup, write scripts and quoted SQL fragments', () => {
  assert.equal(lab.resolveSetup('SELECT * FROM users', '-- blank').auto, false);
  for (const query of [
    'SELECT * FROM users; REPLACE INTO users VALUES(1)',
    'WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d',
    "SELECT 'FROM customers', $$ FROM users $$ /* JOIN tickets */",
    'SELECT * FROM "Users"',
  ])
    assert.equal(lab.resolveSetup(query, '', 'postgresql').auto, false);
});

test('outer statement diagnostics disregard nested WHERE and ORDER BY', () => {
  assert.deepEqual(lab.warnings('WITH a AS (SELECT 1 WHERE 1) DELETE FROM t'), ['unfiltered']);
  assert.deepEqual(lab.warnings('UPDATE t SET v=(SELECT 1 WHERE 1)'), ['unfiltered']);
  assert.deepEqual(lab.warnings('SELECT row_number() OVER (ORDER BY id) FROM t LIMIT 1'), [
    'unstable',
  ]);
  assert.deepEqual(lab.warnings('SELECT * FROM (SELECT id FROM t LIMIT 1) ORDER BY id'), [
    'unstable',
  ]);
});

test('NULL assignments, comparisons and ignored code are distinct', () => {
  assert.deepEqual(lab.warnings('UPDATE users SET email=NULL WHERE id=1'), []);
  assert.deepEqual(lab.warnings('UPDATE users SET email=NULL WHERE NULL!=name'), ['nullCompare']);
  assert.deepEqual(
    lab.warnings(
      'SELECT $x$ DROP TABLE a; LIMIT 1 $x$ /* x /* y */ DELETE FROM z */',
      'postgresql',
    ),
    [],
  );
});

test('SQLite text retains embedded NUL, byte order marks and Unicode', async () => {
  const value = 'a\0b';
  const out = await run("SELECT 'a'||char(0)||'b', char(65279)||'س😀'", {
    rule: exact([['a', '\ufeffس😀']]),
  });
  assert.deepEqual(out.steps[0].rows, [[value, '\ufeffس😀']]);
  assert.equal(out.check.status, 'failed');
});

test('unsafe numeric expectations cannot silently round or serialize to NULL', async () => {
  for (const v of [NaN, Infinity, -Infinity, 9007199254740992]) {
    assert.throws(() => lab.checkSpec(exact([[v]])));
  }
  await assert.rejects(run('SELECT NULL', { rule: exact(JSON.parse('[[1e500]]')) }));
  const out = await run('SELECT 9223372036854775807, -9223372036854775808', {
    rule: exact([['9223372036854775807', '-9223372036854775808']]),
  });
  assert.equal(out.check.status, 'passed');
});

test('partial result sets cannot pass full comparisons, but counts remain usable', async () => {
  const result = await run("SELECT printf('%05000d',1)", { rule: { kind: 'rows', value: 1 } });
  assert.equal(result.check.status, 'passed');
  const step = result.steps[0];
  assert.equal(lab.compare(step, exact(step.rows)).status, 'incomplete');
  const short = { ...step, truncated: false, rows: [] };
  assert.equal(lab.compare(short, { kind: 'unordered', value: [] }).status, 'incomplete');
});

test('global preview budget never reports a later omitted row as empty', async () => {
  const fields = Array(20).fill('x').join(',');
  const out = await run(
    'WITH RECURSIVE s(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM s WHERE x<500) SELECT ' +
      fields +
      ' FROM s; SELECT 1',
    { rule: exact([]) },
  );
  assert.equal(out.steps[0].rows.length, 500);
  assert.equal(out.steps[1].count, 1);
  assert.equal(out.check.status, 'incomplete');
});

test('SQLite CTE writes count changes for that statement alone', async () => {
  const out = await run(
    'CREATE TABLE t(i); INSERT INTO t VALUES (1),(2); WITH ids AS (SELECT 3) UPDATE t SET i=0 WHERE i IN ids',
    { rule: { kind: 'affected', value: 0 } },
  );
  assert.equal(out.check.status, 'passed');
  assert.deepEqual(
    out.steps.map((s) => s.affected),
    [null, 2, 0],
  );
});

test('syntax-only statements obey the same limit in each editor', async () => {
  const many = 'SELECT 1;'.repeat(101);
  await assert.rejects(run(many, { dialect: 'MySQL' }), limit('query'));
  await assert.rejects(run('SELECT 1', { dialect: 'MySQL', setup: many }), limit('setup'));
});

test('proof routing cannot bypass the SQLite setup statement limit', async () => {
  const setup = Array.from({ length: 101 }, (_, i) => 'CREATE TABLE t' + i + '(id int);').join(
    '\n',
  );
  await assert.rejects(run(require('../dist/examples')[0].sql, { setup }), limit('setup'));
});

test('CSV protects headers and strings without changing real negative numbers', () => {
  assert.equal(
    lab.csv(
      ['+header', 'id'],
      [
        ['\t=x', -1],
        [' @x', null],
      ],
    ),
    '"\'+header","id"\r\n"\'\t=x","-1"\r\n"\' @x","NULL"\r\n',
  );
});

test('PostgreSQL retains JSON precision, microseconds, SQL NULL and per-statement counts', async () => {
  const out = await run(
    `CREATE TABLE t(n int);
    INSERT INTO t VALUES(1),(2);
    UPDATE t SET n=3 WHERE n=1;
    DELETE FROM t WHERE FALSE;
    SELECT '9223372036854775807'::jsonb, 'null'::json, NULL, 9223372036854775807::bigint,
      '2025-01-01 12:03:34.123456'::timestamp, '2025-01-01'::date;`,
    {
      ...pg,
      setup: '-- empty',
      rule: exact([
        [
          '9223372036854775807',
          'null',
          null,
          '9223372036854775807',
          '2025-01-01 12:03:34.123456',
          '2025-01-01',
        ],
      ]),
    },
  );
  assert.equal(out.setupCount, 0);
  assert.deepEqual(
    out.steps.map((s) => s.affected),
    [null, 2, 1, 0, null],
  );
  assert.equal(out.check.status, 'passed');
});

test('PostgreSQL comment-only input is not reported as executed', async () => {
  await assert.rejects(run('-- empty', pg), /complete SQL statement/);
});

test('PostgreSQL reports setup overflow against the setup editor', async () => {
  await assert.rejects(
    run('SELECT bad', { ...pg, setup: 'SELECT 1;'.repeat(101) }),
    limit('setup'),
  );
});

test('an unterminated bracket identifier consumes the remaining input once', () => {
  const sql = 'SELECT ' + '['.repeat(99993);
  assert.equal(lab.resolveSetup(sql, '').auto, false);
  assert.deepEqual(lab.warnings(sql), []);
});

test('invalid SQLite UTF-8 is a preview, never a successful text comparison', async () => {
  const out = await run("SELECT CAST(x'ff' AS TEXT)", { rule: exact([["X'ff'"]]) });
  assert.equal(out.check.status, 'incomplete');
});

test('quoted, schema-qualified SQLite configuration names are checked', async () => {
  await assert.rejects(run('PRAGMA "main"."writable_schema"=ON'), (e) => e.kind === 'restricted');
  assert.deepEqual((await run("SELECT 'PRAGMA writable_schema=ON'")).steps[0].rows, [
    ['PRAGMA writable_schema=ON'],
  ]);
});
