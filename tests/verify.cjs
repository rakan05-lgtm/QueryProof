// All checks use the shipped engine. No online dependencies.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const initSqlJs = require('../dist/assets/sql-asm.js');
const examples = require('../dist/examples.js');
const { parse, run, format } = require('../dist/engine.js');

async function main() {
  const SQL = await initSqlJs();
  const verify = (sql, schema, settings) => run(SQL, sql, schema, settings);
  const expected = [
    [[240, 80]],
    [[12, 3]],
    [
      [30, 15],
      [30, 10],
    ],
    [[40, 80]],
    [[2, 2]],
  ];
  let cases = 0;
  const native = [];
  function collect(r) {
    const original = r.parsed.sql;
    const badScript = r.test.replace(
      r.fix
        .slice(0, -1)
        .split('\n')
        .map((l) => '  ' + l)
        .join('\n'),
      original,
    );
    assert.notEqual(r.test, badScript);
    native.push({
      test: r.test,
      original: badScript,
      shouldFail: r.metrics.some((m) => m.affected),
    });
    cases++;
  }
  for (const [i, e] of examples.entries()) {
    const res = verify(e.sql, '', e.settings);
    assert.deepEqual(
      res.metrics.map((m) => [m.actual, m.expected]),
      expected[i],
    );
    assert.deepEqual(
      res.metrics.map((m) => m.corrected),
      expected[i].map((pair) => pair[1]),
    );
    assert.deepEqual(verify(format(e.sql), res.schema, e.settings).query.values, res.query.values);
    collect(res);
  }
  const q = examples[0].sql;
  const seed = verify(q);
  assert.equal(seed.metrics[0].multipliers[0].line, 7);
  assert.equal(seed.metrics[0].groups[1].rows.filter((r) => r.repeat).length, 2);
  for (let orders = 1; orders <= 6; orders++)
    for (let tickets = 1; tickets <= 6; tickets++) {
      const price = 17 + tickets;
      const result = verify(q, '', { counts: [orders, tickets], amount: price });
      const m = result.metrics[0];
      assert.equal(m.n, orders * tickets);
      assert.equal(m.actual, orders * tickets * price);
      assert.equal(m.expected, orders * price);
      assert.equal(m.corrected, orders * price);
      assert.equal(m.affected, tickets !== 1);
      collect(result);
    }
  const ddl = `CREATE TABLE customers (id INTEGER PRIMARY KEY, code TEXT NOT NULL);
CREATE TABLE orders (oid INTEGER NOT NULL PRIMARY KEY, customer_id INT NOT NULL REFERENCES customers(id), amount DECIMAL(12,2));
CREATE TABLE tickets (tid INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL UNIQUE, FOREIGN KEY(customer_id) REFERENCES customers(id));`;
  const unique = verify(q, ddl, { counts: [4, 6], amount: 50 });
  assert.deepEqual(
    unique.data.map((d) => d.rows.length),
    [1, 4, 1],
  );
  assert.equal(unique.metrics[0].actual, 200);
  assert.equal(unique.metrics[0].affected, false);
  collect(unique);
  const flags = verify(
    'SELECT d.id, sum(w.pay) AS payroll\nFROM departments d\nJOIN projects p ON p.department_id=d.id\nJOIN workers w ON d.id=w.department_id\nGROUP BY d.id;',
    '',
    { counts: [2, 1], amount: 51 },
  );
  assert.equal(flags.metrics[0].actual, 102);
  assert.equal(flags.metrics[0].corrected, 51);
  assert.equal(flags.metrics[0].multipliers[0].line, 3);
  collect(flags);
  const more = [
    [
      'SELECT SUM(o.amount) FROM customers c LEFT JOIN orders o ON o.customer_id=c.id JOIN tickets t ON t.customer_id=c.id',
      240,
      80,
    ],
    ['SELECT COUNT(e.id) FROM employees e LEFT JOIN invoices i ON e.id=i.owner', 2, 1],
    [
      'SELECT a.id,SUM(a.fee) AS fee FROM authors a JOIN books b ON a.id=b.author_id GROUP BY a.id',
      80,
      40,
    ],
    [
      'SELECT a.id,COUNT(o.id) FROM users a LEFT JOIN orders o ON a.id=o.user_id LEFT JOIN tags t ON a.id=t.uid GROUP BY a.id',
      6,
      2,
    ],
    [
      '-- optional comment\nSELECT c.id, SUM(o.amount) AS total FROM customers c LEFT OUTER JOIN orders AS o ON o.customer_id=c.id JOIN tickets t ON t.customer_id=c.id GROUP BY c.id; -- end',
      240,
      80,
    ],
    [
      'SELECT c.id, SUM(o.amount) AS spent FROM clients c JOIN orders o ON o.client=c.id JOIN tags x ON c.id=x.owner JOIN notes n ON n.client=c.id LEFT JOIN calls b ON b.customer=c.id GROUP BY c.id',
      960,
      80,
    ],
    [
      'SELECT "p"."id" AS parent_key, COUNT("k"."id") FROM "parents" AS "p" JOIN "kids" AS "k" ON p.id=k.parent_id LEFT JOIN "visits" AS "v" ON p.id=v.parent_id GROUP BY parent_key',
      6,
      2,
    ],
    [
      'SELECT c.id,COUNT(DISTINCT t.id) AS n FROM customers c JOIN orders o ON c.id=o.customer_id JOIN tickets t ON c.id=t.customer_id GROUP BY c.id',
      3,
      3,
    ],
    [
      'SELECT c.id, SUM(DISTINCT o.amount) AS total FROM customers c LEFT JOIN orders o ON o.customer_id=c.id LEFT JOIN tickets t ON t.customer_id=c.id GROUP BY c.id',
      40,
      80,
    ],
  ];
  for (const [input, observed, expected] of more) {
    const res = verify(input);
    assert.equal(res.metrics[0].actual, observed);
    assert.equal(res.metrics[0].expected, expected);
    collect(res);
  }
  const reject = [
    '',
    'DELETE FROM orders',
    'SELECT COUNT(*) FROM customers c',
    q + '\nSELECT 2;',
    q.replace('GROUP BY', 'WHERE 1=1 GROUP BY'),
    q.replace('c.id = t.customer_id', 'o.id = t.customer_id'),
    q.replace('o.amount', 'x.amount'),
    q.replace('c.id;', 't.id;'),
  ];
  for (const input of reject) assert.throws(() => parse(input));
  assert.throws(() => verify(q, 'DROP TABLE orders;'));
  assert.throws(() => verify(q, ddl.replace('amount DECIMAL', 'value DECIMAL')));
  // Check that the fix still handles parents with missing matches.
  const db = new SQL.Database();
  db.exec(seed.fixture);
  db.exec('INSERT INTO customers VALUES (2),(3); INSERT INTO orders VALUES (333,3,50);');
  assert.deepEqual(db.exec(seed.fix)[0].values, [
    [1, 80],
    [2, null],
    [3, 50],
  ]);
  db.close();
  console.log(
    `Passed ${cases} query/data scenarios and ${reject.length + 2} rejection checks. Verified empty and unmatched child groups in the corrected SQL.`,
  );
  if (process.argv.includes('--native')) {
    const check = spawnSync(
      process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3'),
      [require('node:path').join(__dirname, 'native.py')],
      {
        input: JSON.stringify(native),
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    if (check.status !== 0) throw new Error(check.stderr || String(check.error));
    console.log(check.stdout.trim());
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
