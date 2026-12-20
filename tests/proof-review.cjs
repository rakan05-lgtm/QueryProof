'use strict';
// Run with node tests/proof-review.cjs. Add --native to repeat the SQL checks in Python's SQLite.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const init = require('../dist/assets/sql-asm');
const proof = require('../dist/engine');
const lab = require('../dist/lab');

async function main() {
  const SQL = await init();
  const run = (query, schema, config) => proof.run(SQL, query, schema, config);
  const independent = [];
  const withDB = (fn) => {
    const db = new SQL.Database();
    try {
      fn(db);
    } finally {
      db.close();
    }
  };
  function verify(result, extra, expected) {
    const setup = result.fixture + '\n' + extra;
    assert.deepEqual(result.query.columns, result.fixed.columns);
    withDB((db) => {
      db.run(setup);
      assert.deepEqual(db.exec(result.fix)[0]?.values ?? [], expected);
    });
    independent.push({ setup, sql: result.fix, expected, script: result.test });
  }

  // Several NULL parent keys share a group. Numeric affinity also equates '01' with 1.
  const schema = `
    CREATE TABLE parent(id INTEGER UNIQUE, fee TEXT);
    CREATE TABLE kids(pid TEXT, cost NUMERIC);
    CREATE TABLE flags(pid INTEGER);`;
  const from = `FROM parent p LEFT JOIN kids k ON k.pid=p.id
    LEFT JOIN flags f ON p.id=f.pid`;
  const query = `SELECT p.id, SUM(p.fee), COUNT(p.fee), sum(k.cost),
    count(k.cost), COUNT(DISTINCT k.cost), COUNT(f.pid) ${from} GROUP BY p.id`;
  const rows = `
    INSERT INTO parent VALUES (NULL, '3'),(NULL, '7'),(2, NULL),(3, '12'),(4, '4');
    INSERT INTO kids VALUES ('01', 2),('1', NULL),('3', NULL),('4', 4),(NULL, 999);
    INSERT INTO flags VALUES (2),(2),(3),(3);`;
  verify(run(query, schema), rows, [
    [null, 10, 2, null, 0, 0, 0],
    [1, 40, 1, 82, 3, 2, 3],
    [2, null, 0, null, 0, 0, 2],
    [3, 12, 1, null, 0, 0, 2],
    [4, 4, 1, 4, 1, 1, 0],
  ]);
  const global = `SELECT SUM(p.fee), COUNT(p.fee), SUM(k.cost), COUNT(k.cost) ${from}`;
  verify(run(global, schema), rows, [[66, 5, 86, 4]]);
  const inner = global.replace('LEFT JOIN flags', 'JOIN flags');
  verify(run(inner, schema), rows, [[52, 2, 82, 3]]);
  verify(run(inner, schema), 'DELETE FROM flags;', [[null, 0, null, 0]]);
  verify(run(query, schema), 'DELETE FROM parent;', []);

  // Preserve alias spelling and avoid collisions with generated fields, CTEs and test names.
  const aliases = run(`SELECT kids_totals.id AS "key", SUM(k.cost) AS pid, COUNT(k.cost) AS PID,
      COUNT(DISTINCT k.rowid) FROM candidate AS kids_totals
      JOIN kids AS k ON kids_totals.id=k.pid GROUP BY "key"`);
  verify(aliases, '', [[1, 80, 2, 2]]);
  const simple =
    'SELECT id, SUM(k.cost) AS total FROM parent p JOIN kids k ON p.id=k.pid GROUP BY id';
  const inferred = run(simple);
  verify(inferred, '', [[1, 80]]);
  const identity = run(simple.replace('SUM(k.cost)', 'SUM(k.rowid)'));
  assert.equal(identity.data[1].hasAmount, false);
  verify(identity, '', [[1, 203]]);
  const distinct = run(simple.replace('SUM(k.cost)', 'COUNT(DISTINCT k.cost)'));
  assert.equal(distinct.data[1].hasAmount, false);
  verify(distinct, '', [[1, 2]]);
  const zero = run(simple, '', { amount: 0, counts: [6] });
  assert.equal(zero.data[1].hasAmount, true);
  verify(zero, '', [[1, 0]]);

  const composite = run(simple, schema.replace('cost NUMERIC', 'cost NUMERIC, UNIQUE(pid, cost)'));
  assert.equal(composite.data[1].hasAmount, false);
  verify(composite, '', [[1, 3]]);
  const hidden = run(
    'SELECT p.id, COUNT(k.cost) FROM parent p LEFT JOIN kids k ON p.id=k.rowid GROUP BY p.id',
    'CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE kids(id INTEGER PRIMARY KEY, cost INT);',
  );
  assert.equal(hidden.data[1].constrained, true);
  assert.equal(hidden.data[1].rows.length, 1);
  verify(hidden, '', [[1, 1]]);

  // A test must fail even if only the grouping key is wrong.
  const candidate = inferred.fix
    .trim()
    .slice(0, -1)
    .split('\n')
    .map((l) => '  ' + l)
    .join('\n');
  const bad = inferred.test.replace(candidate, '  SELECT 999, 80');
  assert.notEqual(bad, inferred.test);
  withDB((db) => assert.throws(() => db.exec(bad), /CHECK constraint failed/));

  const shadow =
    'SELECT p.id AS pid, SUM(k.cost) FROM parent p LEFT JOIN kids k ON p.id=k.pid GROUP BY pid';
  assert.throws(() => run(shadow), /Qualify the parent/);
  const shadowParent = shadow
    .replaceAll('AS pid', 'AS fee')
    .replace('GROUP BY pid', 'GROUP BY fee');
  assert.throws(() => run(shadowParent, schema), /Include p.id/);
  assert.throws(() => run(simple.replace('SELECT id', 'SELECT cost'), schema), /Missing column/);
  assert.throws(() => run(simple, schema.replace('cost', 'other')), /Missing column/);
  assert.throws(
    () => run(simple, schema + 'CREATE TABLE broken(id);CREATE TABLE broken(id);'),
    /already exists/,
  );
  assert.throws(() => run(simple, schema + 'CREATE TABLE bad (a INTEGER,,b);'), /syntax error/);
  assert.throws(() => run(simple, schema + 'INSERT INTO flags VALUES(1)'), /CREATE TABLE/);
  const many = Array.from({ length: 98 }, (_, i) => 'CREATE TABLE extra' + i + '(id);');
  assert.throws(() => run(simple, schema + many.join('')), /100 statements/);
  const full = run(simple, schema + many.slice(1).join(''));
  verify(full, '', [[1, 80]]);
  assert.throws(() => run(simple, '', { amount: 2.5 }), /whole amount/);
  assert.throws(() => run(simple, '', { counts: [0] }), /whole row count/);
  assert.throws(() => run(simple + ' --\0'), /NUL/);
  const viaLab = (query, setup) => lab.run({ query, setup }, { SQL, proof });
  assert.equal((await viaLab(simple, schema)).kind, 'proof');
  assert.equal((await viaLab(shadow, schema)).kind, 'lab');
  await assert.rejects(
    viaLab(simple, schema + 'CREATE TABLE flags(id);'),
    (e) => e.stage === 'setup',
  );

  console.log(
    'Proof review passed for NULL groups, affinity, names, exported tests, settings, schema validation and routing.',
  );
  if (process.argv.includes('--native')) {
    const check = spawnSync(
      process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3'),
      [
        '-E',
        '-c',
        `
import json, sqlite3, sys
data = json.load(sys.stdin)
for case in data['cases']:
    db = sqlite3.connect(':memory:')
    db.executescript(case['script'])
    db.executescript(case['script'])
    db.executescript(case['setup'])
    values = [list(r) for r in db.execute(case['sql'])]
    assert values == case['expected'], (values, case['expected'])
    db.close()
try:
    sqlite3.connect(':memory:').executescript(data['bad'])
except sqlite3.IntegrityError as exc:
    assert 'CHECK constraint failed' in str(exc)
else:
    raise AssertionError('Wrong parent key was accepted')
print(f"SQLite {sqlite3.sqlite_version} verified {len(data['cases'])} cases and rejected a wrong parent key.")
`,
      ],
      { encoding: 'utf8', input: JSON.stringify({ cases: independent, bad }) },
    );
    assert.equal(check.status, 0, check.stderr);
    console.log(check.stdout.trim());
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
