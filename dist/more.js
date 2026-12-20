(function (root) {
  const extras = [
    [
      'Paid orders',
      'الطلبات المدفوعة',
      'JOIN · WHERE · HAVING · ORDER BY',
      `SELECT c.name, SUM(o.amount) AS paid
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE o.status = 'paid'
GROUP BY c.id, c.name
HAVING SUM(o.amount) >= 50
ORDER BY paid DESC;`,
      [
        ['Maya', 80],
        ['Leo', 60],
      ],
    ],
    [
      'Spending rank',
      'ترتيب العملاء',
      'CTE · RANK · OVER',
      `WITH totals AS (
  SELECT customer_id, SUM(amount) AS spent
  FROM orders GROUP BY customer_id
)
SELECT customer_id, spent,
  RANK() OVER (ORDER BY spent DESC) AS pos
FROM totals
ORDER BY pos, customer_id;`,
      [
        [3, 120, 1],
        [1, 80, 2],
        [2, 80, 2],
      ],
    ],
    [
      'Missing emails',
      'البريد المفقود',
      'NULL · Failing test',
      `SELECT id, name
FROM users
WHERE email = NULL;`,
      [[2, 'Leo']],
    ],
    [
      'Repeat customers',
      'عملاء لهم طلبات متعددة',
      'Correlated subquery · EXISTS',
      `SELECT c.name
FROM customers c
WHERE EXISTS (
  SELECT 1 FROM orders o
  WHERE o.customer_id = c.id
  GROUP BY o.customer_id
  HAVING COUNT(*) > 1
)
ORDER BY c.id;`,
      [['Maya'], ['Leo']],
    ],
    [
      'Roll back a change',
      'التراجع عن تعديل',
      'BEGIN · UPDATE · ROLLBACK',
      `BEGIN;
UPDATE products SET stock = stock + 5
WHERE id = 2;
SELECT stock FROM products WHERE id = 2;
ROLLBACK;
SELECT stock FROM products WHERE id = 2;`,
      [[0]],
      'sqlite',
      'demo',
    ],
    [
      'Inventory changes',
      'تعديل المخزون',
      'INSERT · UPSERT · DELETE · RETURNING',
      `INSERT INTO products VALUES (4,'Pen',3,9);
INSERT INTO products VALUES (2,'Lamp',30,4)
ON CONFLICT (id) DO UPDATE
SET stock = excluded.stock;
DELETE FROM products WHERE stock < 3
RETURNING id, name;`,
      [[1, 'Desk']],
      'sqlite',
      'demo',
    ],
    [
      'Audit trigger',
      'سجل التعديلات',
      'TABLE · INDEX · TRIGGER · VIEW',
      `CREATE TABLE log (msg TEXT);
CREATE TABLE items (id INTEGER PRIMARY KEY);
CREATE INDEX by_msg ON log(msg);
CREATE TRIGGER track AFTER INSERT ON items
BEGIN
  INSERT INTO log VALUES ('New item');
END;
CREATE VIEW audit AS SELECT * FROM log;
INSERT INTO items VALUES (7);
SELECT msg FROM audit;`,
      [['New item']],
    ],
    [
      'Recursive series',
      'سلسلة متكررة',
      'WITH RECURSIVE · UNION ALL',
      `WITH RECURSIVE nums(n) AS (
  SELECT 1 UNION ALL
  SELECT n + 1 FROM nums WHERE n < 5
)
SELECT n, n * n AS squared FROM nums;`,
      [
        [1, 1],
        [2, 4],
        [3, 9],
        [4, 16],
        [5, 25],
      ],
    ],
    [
      'PostgreSQL analytics',
      'تحليل PostgreSQL',
      'PostgreSQL · FILTER · GROUP BY',
      `SELECT customer_id,
  COUNT(*) FILTER (WHERE status = 'paid')
    AS paid_orders
FROM orders
GROUP BY customer_id
ORDER BY customer_id;`,
      [
        [1, 2],
        [2, 1],
        [3, 0],
      ],
      'postgresql',
      'demo',
    ],
    [
      'Manage privileges',
      'إدارة الصلاحيات',
      'PostgreSQL · GRANT · REVOKE',
      `CREATE ROLE viewer;
CREATE TABLE report (id integer);
GRANT SELECT ON report TO viewer;
SELECT has_table_privilege(
  'viewer','report','SELECT');
REVOKE SELECT ON report FROM viewer;
SELECT has_table_privilege(
  'viewer','report','SELECT');`,
      [[false]],
      'postgresql',
    ],
    [
      'Stored procedure',
      'إجراء مخزّن',
      'PostgreSQL · PROCEDURE · CALL',
      `CREATE TABLE audit (entry TEXT);
CREATE PROCEDURE note(msg TEXT)
LANGUAGE SQL AS $$
  INSERT INTO audit VALUES (msg);
$$;
CALL note('Ready');
SELECT * FROM audit;`,
      [['Ready']],
      'postgresql',
    ],
    [
      'Merge stock',
      'دمج المخزون',
      'PostgreSQL · MERGE',
      `MERGE INTO products AS p
USING (VALUES (2, 10)) AS s(id, units)
ON p.id = s.id
WHEN MATCHED THEN UPDATE
SET stock = p.stock + s.units;
SELECT stock FROM products WHERE id = 2;`,
      [[10]],
      'postgresql',
      'demo',
    ],
    [
      'MySQL style',
      'صياغة MySQL',
      'MySQL · Syntax only',
      `SELECT ` +
        '`products`' +
        `.name, IFNULL(stock, 0)
FROM products
ORDER BY id LIMIT 3;`,
      null,
      'MySQL',
    ],
    [
      'SQL Server style',
      'صياغة SQL Server',
      'T-SQL · Syntax only',
      `SELECT TOP 3 [name]
FROM [users] ORDER BY [id];`,
      null,
      'TransactSQL',
    ],
  ].map(([name, ar, description, sql, expected, dialect = 'sqlite', seed]) => ({
    name,
    ar,
    description,
    descAr: description
      .replace('Syntax only', 'فحص الصياغة')
      .replace('Failing test', 'اختبار يفشل'),
    sql,
    dialect,
    rule: expected ? { kind: 'exact', value: expected } : null,
    demo: seed === 'demo',
  }));
  if (typeof module !== 'undefined' && module.exports) module.exports = extras;
  else root.qpExamples.push(...extras);
})(globalThis);
