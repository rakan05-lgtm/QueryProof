'use strict';
const assert = require('node:assert/strict');
const L = require('../dist/lab');
const extra = require('../dist/more');
const proof = require('../dist/engine');
const Parser = require('../dist/assets/parser').Parser;
const init = require('../dist/assets/sql-asm');
const { performance } = require('node:perf_hooks');
let ok = 0,
  errors = [],
  byGroup = {};
async function test(group, description, fn) {
  try {
    await fn();
    ok++;
    byGroup[group] = (byGroup[group] || 0) + 1;
  } catch (e) {
    errors.push(description);
    console.error(description, String(e).slice(0, 260));
  }
}
(async () => {
  const lib = {
    proof,
    SQL: await init(),
    Parser,
    PGlite: (await import('../dist/pg/index.js')).PGlite,
  };
  const go = (query, o = {}) => L.run({ query, ...o }, lib);
  const last = async (query, o = {}) => (await go(query, o)).steps.at(-1);
  const rows = async (query, o = {}) => (await last(query, o)).rows;
  for (const x of require('../dist/examples')) {
    await test('routing', x.name, async () =>
      assert.equal((await go(x.sql, { config: x.settings })).kind, 'proof'),
    );
  }
  for (const e of extra) {
    await test('examples', e.name, async () => {
      const r = await go(e.sql, { dialect: e.dialect, rule: e.rule, setup: e.demo ? L.demo : '' });
      if (e.rule) assert.equal(r.check.status, e.name === 'Missing emails' ? 'failed' : 'passed');
      else assert.equal(r.syntax, true);
      if (e.name === 'Manage privileges') assert.deepEqual(r.steps[3].rows, [[true]]);
      if (e.name === 'Roll back a change') assert.deepEqual(r.steps[2].rows, [[5]]);
    });
  }
  const cases = [
    ['SELECT 1 + 2, NULL, 0, 1.5, -20', [[3, null, 0, 1.5, -20]]],
    ["SELECT 'مرحبا','A;B','x''y','<b>name</b>'", [['مرحبا', 'A;B', "x'y", '<b>name</b>']]],
    ["SELECT 9223372036854775807,X'0123'", [['9223372036854775807', "X'0123'"]]],
    ['SELECT COUNT(*) FROM users', [[3]]],
    ['SELECT MAX(amount),MIN(amount),ROUND(AVG(amount),1) FROM orders', [[120, 20, 56]]],
    ['SELECT DISTINCT status FROM orders ORDER BY status', [['open'], ['paid']]],
    ['SELECT name FROM users WHERE email IS NULL', [['Leo']]],
    ['SELECT name FROM users WHERE 0', []],
    ['SELECT id FROM users ORDER BY id DESC LIMIT 1 OFFSET 1', [[2]]],
    ['SELECT id FROM products WHERE price>(SELECT avg(price) FROM products)', [[1]]],
    [
      'SELECT id FROM customers c WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id=c.id)',
      [[4]],
    ],
    ['SELECT COUNT(*) FROM customers c LEFT JOIN orders o ON c.id=o.customer_id', [[6]]],
    ['SELECT COUNT(*) FROM orders o RIGHT JOIN customers c ON c.id=o.customer_id', [[6]]],
    ['SELECT COUNT(*) FROM customers c FULL OUTER JOIN orders o ON c.id=o.customer_id', [[6]]],
    ['SELECT COUNT(*) FROM customers CROSS JOIN products', [[12]]],
    ['SELECT COUNT(*) FROM users u JOIN users v ON u.id<v.id', [[3]]],
    [
      'SELECT customer_id, count(*) FROM orders GROUP BY customer_id HAVING COUNT(*)>=2 ORDER BY 1',
      [
        [1, 2],
        [2, 2],
      ],
    ],
    ['SELECT 1 UNION SELECT 2 UNION SELECT 1', [[1], [2]]],
    ['SELECT 1 UNION ALL SELECT 1', [[1], [1]]],
    ['SELECT 1 INTERSECT SELECT 1', [[1]]],
    ['SELECT 1 EXCEPT SELECT 2', [[1]]],
    ['SELECT CAST(10 AS TEXT),COALESCE(NULL,7),CASE WHEN 1 THEN 2 END', [['10', 7, 2]]],
    [
      'VALUES (1,2),(3,4)',
      [
        [1, 2],
        [3, 4],
      ],
    ],
    ["SELECT json_extract('{\"n\":1}', '$.n')", [[1]]],
    [
      'SELECT id, LAG(id) OVER(ORDER BY id) FROM users ORDER BY id',
      [
        [1, null],
        [2, 1],
        [3, 2],
      ],
    ],
    [
      'CREATE TABLE t(a); ALTER TABLE t ADD COLUMN b; INSERT INTO t VALUES(1,2); SELECT * FROM t',
      [[1, 2]],
    ],
    [
      'CREATE TABLE t(id INT); BEGIN; INSERT INTO t VALUES(5); SAVEPOINT s; DELETE FROM t; ROLLBACK TO s; RELEASE s; COMMIT; SELECT * FROM t',
      [[5]],
    ],
    [
      'CREATE TABLE t(a INT PRIMARY KEY); INSERT INTO t VALUES(8); REPLACE INTO t VALUES(8); SELECT * FROM t',
      [[8]],
    ],
    [
      "CREATE TABLE x(a); CREATE INDEX test_x ON x(a); DROP INDEX test_x; DROP TABLE x; SELECT COUNT(*) FROM sqlite_master WHERE name='x'",
      [[0]],
    ],
    ['-- a ; comment\n SELECT 3 /* ; */; -- end\n SELECT 4', [[4]]],
    [
      'CREATE TABLE t(a GENERATED ALWAYS AS (b*2),b INT); INSERT INTO t(b) VALUES (6); SELECT a FROM t',
      [[12]],
    ],
    ['PRAGMA foreign_keys', [[1]]],
  ];
  for (const [q, want] of cases)
    await test('SQLite', q, async () => assert.deepEqual(await rows(q), want));
  for (const dialect of Object.keys(L.engines).filter((d) => !L.executes(d))) {
    await test('dialect-accept', dialect, async () => {
      const r = await go('SELECT id FROM products WHERE price>0', { dialect });
      assert.ok(r.syntax);
      assert.ok(r.refs.includes('products'));
      assert.equal(r.steps[0].count, 0);
    });
    await test('dialect-reject', dialect, () => assert.rejects(go('SELECT ) FROM', { dialect })));
  }
  for (const q of [
    '',
    '   ',
    '-- no statement',
    'SELECT FROM',
    'CREATE TABLE t(a);INSERT INTO t(b) VALUES(1)',
    'SELECT missing FROM users',
    'SELECT * FROM no_table',
    'PRAGMA writable_schema=1;',
    "ATTACH DATABASE ':memory:' AS extra",
    'SELECT 1;\u0000',
    'a'.repeat(100001),
    'SELECT 1;'.repeat(101),
    'CREATE TABLE x(a UNIQUE); INSERT INTO x VALUES(1),(1);',
    'CREATE TABLE x(id INTEGER PRIMARY KEY); CREATE TABLE y(id INTEGER REFERENCES x(id));INSERT INTO y VALUES(42);',
  ]) {
    await test('rejections', q.slice(0, 50), () => assert.rejects(go(q)));
  }
  for (const [q, tag] of [
    ['UPDATE x SET a=2', 'unfiltered'],
    ['DELETE FROM x', 'unfiltered'],
    ['SELECT a FROM t WHERE b = NULL', 'nullCompare'],
    ['SELECT x FROM t LIMIT 1', 'unstable'],
    ['SELECT SUM(DISTINCT a) FROM t', 'distinct'],
    ['SELECT * FROM a CROSS JOIN b', 'cross'],
    ['SELECT * FROM x WHERE a NOT IN (SELECT y FROM t)', 'notIn'],
    ['DROP VIEW x', 'drop'],
  ]) {
    await test('diagnostics', tag, () => assert.ok(L.warnings(q).includes(tag)));
  }
  await test('diagnostics', 'ignore strings and comments', () =>
    assert.deepEqual(L.warnings("SELECT 'a = NULL; DROP TABLE x' -- DELETE FROM t"), []),
  );
  await test('isolation', 'separate runs', async () => {
    await go('CREATE TABLE private_table(n);');
    await assert.rejects(go('SELECT * FROM private_table'), /no such table/);
  });
  await test('isolation', 'explicit setup precedes auto data', async () =>
    assert.deepEqual(
      await rows('SELECT * FROM users', {
        setup: 'CREATE TABLE users(x); INSERT INTO users VALUES(99);',
      }),
      [[99]],
    ),
  );
  await test('isolation', 'explicit rows disable synthetic proof', async () => {
    const r = await go(require('../dist/examples')[0].sql, { setup: L.demo });
    assert.equal(r.kind, 'lab');
    assert.equal(r.steps[0].count, 4);
  });
  await test('isolation', 'rejected syntax reports correct panel and line', () =>
    assert.rejects(
      go('SELECT 1', { setup: 'CREATE TABLE x(id);\nINVALID;' }),
      (e) => e.stage === 'setup' && e.line === 2,
    ),
  );
  await test('isolation', 'ignored string literals', async () =>
    assert.deepEqual(await rows("SELECT 'ATTACH; DETACH;'"), [['ATTACH; DETACH;']]),
  );
  const rs = { rows: [[1], [1], [null]], count: 3, columns: ['v'], affected: null };
  for (const [kind, value, expect] of [
    ['exact', rs.rows, 'passed'],
    ['exact', [[1], [null], [1]], 'failed'],
    ['unordered', [[null], [1], [1]], 'passed'],
    ['unordered', [[null], [1]], 'failed'],
    ['exact', [[1], [1], ['NULL']], 'failed'],
    ['rows', 3, 'passed'],
    ['rows', 4, 'failed'],
    ['affected', 0, 'unavailable'],
  ]) {
    await test('expectations', kind + ' ' + expect, () =>
      assert.equal(L.compare(rs, { kind, value }).status, expect),
    );
  }
  for (const value of [-1, 0.3, '9', null])
    await test('expectations', 'invalid count', () =>
      assert.throws(() => L.checkSpec({ kind: 'rows', value })),
    );
  await test('expectations', 'invalid rows', () =>
    assert.throws(() => L.checkSpec({ kind: 'exact', value: [1, 2] })),
  );
  await test('expectations', 'DML count', async () =>
    assert.equal(
      (
        await go('UPDATE products SET stock=0 WHERE id>1', {
          setup: L.demo,
          rule: { kind: 'affected', value: 2 },
        })
      ).check.status,
      'passed',
    ),
  );
  await test('expectations', 'empty result', async () =>
    assert.equal(
      (await go('SELECT id FROM users WHERE 0', { rule: { kind: 'exact', value: [] } })).check
        .status,
      'passed',
    ),
  );
  await test('limits', '50000 rows', async () => {
    const start = performance.now();
    const s = await last(
      'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x < 50000) SELECT x FROM n',
    );
    assert.equal(s.count, 50000);
    assert.equal(s.rows.length, 500);
    assert.equal(L.compare(s, { kind: 'exact', value: s.rows }).status, 'incomplete');
    assert.equal(L.compare(s, { kind: 'rows', value: 50000 }).status, 'passed');
    console.log('50k rows in', Math.round(performance.now() - start), 'ms');
  });
  await test('limits', 'long strings', async () =>
    assert.equal((await last("SELECT printf('%05000d', 1)")).truncated, true),
  );
  await test('CSV', 'quotes, commas, formula protection', () =>
    assert.equal(
      L.csv(
        ['n', 't'],
        [
          [-5, '=A1'],
          [3, 'a,b"c'],
        ],
      ),
      '"n","t"\r\n"-5","\'=A1"\r\n"3","a,b""c"\r\n',
    ),
  );
  await test('PostgreSQL', 'overlapping transactions', async () => {
    const r = await go(
      'BEGIN; UPDATE products SET stock=80 WHERE id=1 RETURNING stock; ROLLBACK; SELECT stock FROM products WHERE id=1;',
      { dialect: 'postgresql', setup: L.demo },
    );
    assert.equal(r.steps[1].affected, 1);
    assert.deepEqual(r.steps[1].rows, [[80]]);
    assert.deepEqual(r.steps[3].rows, [[2]]);
  });
  await test('PostgreSQL', 'fresh database', async () =>
    assert.deepEqual(
      await rows("SELECT to_regclass('public.products') IS NULL", { dialect: 'postgresql' }),
      [[true]],
    ),
  );
  await test('PostgreSQL', 'plan and precision', async () => {
    let r = await go('SELECT 12.45::numeric, 5::int', { dialect: 'postgresql' });
    assert.deepEqual(r.steps[0].rows, [['12.45', 5]]);
    assert.ok(r.plan.length);
  });
  await test('PostgreSQL', 'error handling', () =>
    assert.rejects(
      go('SELECT x FROM missing_table', { dialect: 'postgresql' }),
      (e) => e.kind === 'missing',
    ),
  );
  console.log(JSON.stringify({ ok, byGroup, failed: errors.length }));
  if (errors.length) process.exitCode = 1;
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
