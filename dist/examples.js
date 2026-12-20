(function (global) {
  const examples = [
    {
      name: 'Customer spending',
      ar: 'إنفاق العملاء',
      description: 'SUM · Customers, orders and tickets',
      descAr: 'مجموع الفواتير مع تذاكر الدعم',
      sql: `SELECT
  c.id AS customer_id,
  SUM(o.amount) AS total_spent
FROM customers c
LEFT JOIN orders o
  ON c.id = o.customer_id
LEFT JOIN tickets t
  ON c.id = t.customer_id
GROUP BY c.id;`,
    },
    {
      name: 'Post engagement',
      ar: 'تفاعل المنشورات',
      description: 'COUNT · Comments joined with likes',
      descAr: 'عدّ التعليقات بعد ربطها بالإعجابات',
      sql: `SELECT
  p.id AS post_id,
  COUNT(c.id) AS comment_count
FROM posts p
JOIN comments c
  ON p.id = c.post_id
JOIN likes l
  ON p.id = l.post_id
GROUP BY p.id;`,
      settings: { counts: [3, 4] },
    },
    {
      name: 'Product inventory',
      ar: 'مخزون المنتجات',
      description: 'Two sums · Sales and restocks',
      descAr: 'مجموعان للمبيعات والتوريدات',
      sql: `SELECT
  p.id AS product_id,
  SUM(s.qty) AS units_sold,
  SUM(r.qty) AS units_added
FROM products p
LEFT JOIN sales s
  ON p.id = s.product_id
LEFT JOIN restocks r
  ON p.id = r.product_id
GROUP BY p.id;`,
      settings: { counts: [3, 2], amount: 5 },
    },
    {
      name: 'Equal payment amounts',
      ar: 'دفعات متساوية',
      description: 'SUM(DISTINCT) · Missing payments',
      descAr: 'مبالغ مفقودة بسبب SUM(DISTINCT)',
      sql: `SELECT
  a.id AS account_id,
  SUM(DISTINCT p.amount) AS paid
FROM accounts a
LEFT JOIN payments p
  ON p.account_id = a.id
GROUP BY a.id;`,
      settings: { counts: [2], amount: 40 },
    },
    {
      name: 'Unique orders',
      ar: 'الطلبات الفريدة',
      description: 'COUNT(DISTINCT) · Correct count',
      descAr: 'العدّ الصحيح باستخدام COUNT(DISTINCT)',
      sql: `SELECT
  c.id AS customer_id,
  COUNT(DISTINCT o.id) AS orders_count
FROM customers c
LEFT JOIN orders o
  ON o.customer_id = c.id
LEFT JOIN tickets t
  ON t.customer_id = c.id
GROUP BY c.id;`,
    },
  ];
  if (typeof module === 'object' && module.exports) module.exports = examples;
  else global.qpExamples = examples;
})(globalThis);
