/* QueryProof's deliberately small SQL grammar. Only accepted tokens can reach SQLite. */
(function (global) {
  'use strict';
  const key = (s) => String(s).toLowerCase();
  const same = (a, b) => key(a) === key(b);
  const id = (s) => '"' + s.replace(/"/g, '""') + '"';
  const literal = (v) =>
    typeof v === 'string' ? "'" + v.replace(/'/g, "''") + "'" : v == null ? 'NULL' : String(v);
  const queryRows = (db, sql) => db.exec(sql)[0]?.values || [];
  const error = (en, ar) => {
    const e = new Error(en);
    e.ar = ar;
    throw e;
  };
  const need = (v, en, ar) => {
    if (!v) error(en, ar);
  };
  const reserved = new Set(
    'select as join left inner right full where cross outer from on union natural order by limit group offset having window using and or with intersect except'.split(
      ' ',
    ),
  );

  function lex(input) {
    need(
      input.length <= 20000,
      'Use at most 20,000 characters per editor.',
      'الحد الأقصى للنص 20 ألف حرف.',
    );
    need(!input.includes('\0'), 'Remove NUL characters.', 'احذف محارف NUL.');
    const pattern =
      /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|[A-Za-z_]\w*|"[A-Za-z_]\w*"|`[A-Za-z_]\w*`|\[[A-Za-z_]\w*\]|'(?:[^']|'')*'|\d+(?:\.\d+)?|[().,*;=+-]/gy;
    const out = [];
    let i = 0;
    while (i < input.length) {
      pattern.lastIndex = i;
      const m = pattern.exec(input);
      need(
        m,
        'Unsupported character near “' + input.slice(i, i + 12) + '”. Use simple SQL identifiers.',
        'رمز غير مدعوم قرب ' + input.slice(i, i + 12) + '. استخدم أسماء أعمدة بسيطة.',
      );
      const raw = m[0];
      if (!/^(?:\s|--|\/\*)/.test(raw)) {
        const name = /^[A-Za-z_"\[`]/.test(raw);
        const value = name && /^[\["`]/.test(raw) ? raw.slice(1, -1) : raw;
        out.push({ raw, name, value, k: key(raw), at: i, end: i + raw.length });
      }
      i += raw.length;
    }
    return out;
  }

  function parse(input) {
    const t = lex(input);
    let n = 0;
    const peek = () => t[n] || { k: '', at: input.length };
    const line = () => input.slice(0, peek().at).split('\n').length;
    const match = (s) => (peek().k === s ? t[n++] : null);
    const eat = (s) =>
      match(s) ||
      error(
        `Expected ${s.toUpperCase()} on line ${line()}. Check the supported SQL in the guide.`,
        `متوقع ${s.toUpperCase()} في السطر ${line()}. راجع الصيغ المدعومة في الدليل.`,
      );
    const name = () => {
      const a = peek();
      need(
        a.name && !reserved.has(a.k),
        'Expected a table or column name on line ' + line() + '.',
        'توقعت اسم جدول أو عمود في السطر ' + line() + '.',
      );
      n++;
      return a.value;
    };
    const alias = () => (match('as') || (peek().name && !reserved.has(peek().k)) ? name() : null);
    const ref = () => {
      const a = name();
      return match('.') ? { alias: a, col: name() } : { alias: null, col: a };
    };
    const table = () => {
      const table = name();
      need(
        !/^sqlite_|^__qp_/i.test(table),
        'Choose an application table name.',
        'استخدم اسم جدول من تطبيقك.',
      );
      return { table, alias: alias() || table };
    };
    const fields = [];
    const measures = [];
    need(
      t.length,
      'Paste a SELECT query or load an example to begin.',
      'ألصق استعلام SELECT أو اختر مثالاً للبدء.',
    );
    eat('select');
    do {
      let field = { index: fields.length, line: line() };
      if (peek().k === 'sum' || peek().k === 'count') {
        field.fn = t[n++].k.toUpperCase();
        eat('(');
        field.distinct = !!match('distinct');
        need(
          peek().k !== '*',
          'COUNT(*) has no source table. Choose the row you want to count, e.g. COUNT(o.id).',
          'حدّد الصف الذي تريد عدّه بكتابة COUNT(o.id) مثلاً بدل COUNT(*).',
        );
        field.ref = ref();
        eat(')');
        measures.push(field);
      } else field.ref = ref();
      field.output = alias();
      fields.push(field);
    } while (match(','));
    need(
      measures.length && measures.length <= 6 && fields.length <= 12,
      'Select one to six SUM or COUNT expressions and optional parent columns.',
      'استخدم من تعبير واحد إلى ستة من SUM أو COUNT مع أعمدة الجدول الأساسي اختيارياً.',
    );
    eat('from');
    const root = table();
    const tables = [root];
    while (['inner', 'left', 'join'].includes(peek().k)) {
      const loc = line();
      let type = 'INNER';
      if (match('left')) {
        type = 'LEFT';
        match('outer');
      } else match('inner');
      eat('join');
      const child = { ...table(), type, line: loc };
      need(
        tables.length < 5 &&
          !tables.some((t) => same(t.alias, child.alias) || same(t.table, child.table)),
        'Use up to four different joined tables with distinct aliases.',
        'استخدم حتى أربعة جداول مرتبطة بأسماء مختلفة.',
      );
      eat('on');
      let a = ref();
      eat('=');
      let b = ref();
      if (same(b.alias, root.alias)) [a, b] = [b, a];
      need(
        same(a.alias, root.alias) &&
          same(b.alias, child.alias) &&
          (!root.pk || same(root.pk, a.col)),
        'Join each table directly to the same parent key, e.g. c.id = o.customer_id.',
        'اربط كل جدول مباشرة بنفس مفتاح الجدول الأساسي، مثل c.id = o.customer_id.',
      );
      root.pk = a.col;
      child.fk = b.col;
      tables.push(child);
    }
    need(
      tables.length > 1,
      'Include a LEFT or INNER JOIN so the analyzer can trace row multiplication.',
      'أضف LEFT JOIN أو INNER JOIN لتتبّع تكرار الصفوف.',
    );
    const groups = [];
    const groupRefs = [];
    if (match('group')) {
      eat('by');
      do {
        const raw = ref();
        groupRefs.push(raw);
        // Resolve bare aliases provisionally for inference, then check against SQLite's
        // input-column precedence once the actual schema is available.
        const g =
          raw.alias || same(raw.col, root.pk)
            ? raw
            : fields.find((f) => !f.fn && f.output && same(f.output, raw.col))?.ref || raw;
        need(
          !g.alias || same(g.alias, root.alias),
          'Group by the parent key, not a joined column.',
          'استخدم مفتاح الجدول الأساسي للتجميع.',
        );
        groups.push(g.col);
      } while (match(','));
    }
    need(
      !peek().k || peek().k === ';',
      'Unsupported clause on line ' +
        line() +
        '. Try a SELECT with simple JOINs and optional GROUP BY. Filters, ordering and subqueries are outside this version.',
      'جزء غير مدعوم في السطر ' +
        line() +
        '. استخدم SELECT مع JOIN وGROUP BY اختياري بدون فلترة أو ترتيب أو استعلامات داخلية.',
    );
    const end = t[n - 1].end;
    match(';');
    need(
      n === t.length,
      'Analyze one SELECT statement at a time.',
      'اكتب استعلام SELECT واحداً في كل مرة.',
    );
    need(
      !groups.length || groups.some((g) => same(g, root.pk)),
      'Include ' + root.alias + '.' + root.pk + ' in GROUP BY.',
      'أضف ' + root.alias + '.' + root.pk + ' إلى GROUP BY.',
    );
    for (const f of fields) {
      if (!f.fn) {
        need(
          (!f.ref.alias || same(f.ref.alias, root.alias)) && groups.length,
          'Select parent columns alongside an aggregate only when grouping by the parent key.',
          'استخدم GROUP BY على المفتاح عند عرض أعمدة الجدول الأساسي مع المجموع.',
        );
        f.unqualified = !f.ref.alias;
        f.ref.alias = root.alias;
      } else {
        need(
          f.ref.alias,
          'Qualify the measured column with its table, e.g. SUM(o.amount).',
          'أضف اسم الجدول أو اختصاره قبل العمود مثل SUM(o.amount).',
        );
        need(
          !(f.fn === 'COUNT' && f.distinct && !groups.length),
          'Group by the parent key for COUNT(DISTINCT …).',
          'أضف GROUP BY على مفتاح الجدول الأساسي مع COUNT(DISTINCT …).',
        );
      }
      f.src = tables.findIndex((tbl) => same(tbl.alias, f.ref.alias));
      need(f.src >= 0, 'Unknown alias: ' + f.ref.alias, 'اختصار جدول غير معروف ' + f.ref.alias);
      f.label = f.fn
        ? f.fn + '(' + (f.distinct ? 'DISTINCT ' : '') + f.ref.alias + '.' + f.ref.col + ')'
        : f.ref.col;
      f.name = f.output || f.label;
    }
    return { sql: input.slice(0, end).trim(), tables, root, groups, groupRefs, fields, measures };
  }

  const isRowId = (name) => /^(?:rowid|_rowid_|oid)$/i.test(name);

  function infer(p) {
    return p.tables
      .map((t, i) => {
        const columns = new Map();
        const add = (col, type) => {
          if (!columns.has(key(col))) columns.set(key(col), '  ' + id(col) + ' ' + type);
        };
        if (!i) {
          add(t.pk, 'INTEGER PRIMARY KEY');
          for (const g of p.groups) add(g, 'TEXT');
        } else {
          // A synthetic key must not shadow an unqualified parent column.
          const reservedNames = new Set([
            key(t.fk),
            ...p.fields.filter((f) => f.unqualified).map((f) => key(f.ref.col)),
            ...p.groupRefs.filter((g) => !g.alias).map((g) => key(g.col)),
          ]);
          let identity = 'id';
          if (reservedNames.has(identity)) {
            identity = '_row_id';
            while (
              reservedNames.has(identity) ||
              p.fields.some((f) => f.src === i && same(identity, f.ref.col))
            )
              identity += '_';
          }
          add(identity, 'INTEGER PRIMARY KEY');
          add(t.fk, 'INTEGER REFERENCES ' + id(p.root.table) + '(' + id(p.root.pk) + ')');
        }
        p.fields
          .filter((f) => f.src === i && !isRowId(f.ref.col))
          .forEach((f) => add(f.ref.col, f.fn ? 'NUMERIC NOT NULL' : 'TEXT'));
        return 'CREATE TABLE ' + id(t.table) + ' (\n' + [...columns.values()].join(',\n') + '\n);';
      })
      .join('\n\n');
  }
  // Only simple column definitions and constraints are admitted. No executable DDL expressions.
  function schemaSQL(schema, p) {
    const tokens = lex(schema);
    let i = 0;
    const definitions = [];
    const fixture = [];
    while (i < tokens.length) {
      need(
        definitions.length < 100,
        'Use at most 100 statements per editor.',
        'الحد الأقصى 100 أمر في كل محرر.',
      );
      const table = tokens[i + 2];
      need(
        tokens[i]?.k === 'create' &&
          tokens[i + 1]?.k === 'table' &&
          table?.name &&
          tokens[i + 3]?.k === '(',
        'Schema accepts simple CREATE TABLE statements only. Remove inserts, IF NOT EXISTS and indexes.',
        'أدخل أوامر CREATE TABLE البسيطة فقط واحذف أوامر الإدخال والفهارس و IF NOT EXISTS.',
      );
      i += 4;
      let depth = 1;
      while (i < tokens.length && depth) {
        const tok = tokens[i++];
        need(
          ![
            'select',
            'as',
            'with',
            'generated',
            'check',
            ';',
            'collate',
            'trigger',
            'virtual',
            'attach',
            'pragma',
            'without',
            'on',
            'conflict',
          ].includes(tok.k),
          'Unsupported schema expression: ' +
            tok.value +
            '. Keep column types, keys and references.',
          'تعبير غير مدعوم في المخطط ' + tok.value + '. اترك أنواع الأعمدة والمفاتيح والعلاقات.',
        );
        if (tok.k === '(') {
          depth++;
          need(
            depth <= 2 && !['default', 'null', '('].includes(tokens[i - 2]?.k),
            'Remove expressions from your schema.',
            'احذف التعبيرات الحسابية من المخطط.',
          );
        } else if (tok.k === ')') depth--;
      }
      need(
        !depth && (i === tokens.length || tokens[i].k === ';'),
        'Separate complete CREATE TABLE statements with semicolons.',
        'افصل أوامر CREATE TABLE المكتملة بفاصلة منقوطة.',
      );
      // Validate every declaration, including unrelated tables. Keep the exported
      // fixture focused on the query's tables and synthetic rows.
      const ddl = 'CREATE TEMP TABLE ' + schema.slice(table.at, tokens[i - 1].end) + ';';
      definitions.push(ddl);
      if (p.tables.some((t) => same(t.table, table.value))) fixture.push(ddl);
      if (tokens[i]?.k === ';') i++;
    }
    return {
      definitions: definitions.join('\n'),
      ddl: fixture.join('\n'),
      schemaCount: definitions.length,
    };
  }

  function resolveColumns(p, data) {
    const has = (i, col) => data[i].columns.some((name) => same(name, col));
    for (const f of p.fields) {
      need(
        has(f.src, f.ref.col) || isRowId(f.ref.col),
        'Missing column ' + f.ref.alias + '.' + f.ref.col + ' in the schema.',
        'العمود ' + f.ref.alias + '.' + f.ref.col + ' غير موجود في المخطط.',
      );
    }
    p.groups = p.groupRefs.map((g) => {
      if (g.alias || has(0, g.col)) {
        need(
          has(0, g.col) || isRowId(g.col),
          'Missing parent column ' + g.col + '.',
          'العمود غير موجود في الجدول الأساسي ' + g.col + '.',
        );
        return g.col;
      }
      const field = p.fields.find((f) => f.output && same(f.output, g.col));
      need(
        !data.some((_, i) => has(i, g.col)) && field && !field.fn,
        'Qualify the parent column in GROUP BY, e.g. ' + p.root.alias + '.' + p.root.pk + '.',
        'حدّد اسم الجدول الأساسي في GROUP BY، مثل ' + p.root.alias + '.' + p.root.pk + '.',
      );
      return field.ref.col;
    });
    need(
      !p.groups.length || p.groups.some((g) => same(g, p.root.pk)),
      'Include ' + p.root.alias + '.' + p.root.pk + ' in GROUP BY.',
      'أضف ' + p.root.alias + '.' + p.root.pk + ' إلى GROUP BY.',
    );
  }

  function setup(db, p, schema, settings) {
    const { definitions, ddl, schemaCount } = schemaSQL(schema, p);
    db.run('PRAGMA foreign_keys=ON;' + definitions);
    let inserts = [];
    const amount = Number(settings.amount ?? 40);
    need(
      Number.isInteger(amount) && amount >= 0 && amount <= 99999,
      'Enter a whole amount between 0 and 99,999.',
      'أدخل عددًا صحيحًا بين 0 و99999.',
    );
    const data = p.tables.map((t, index) => {
      const columns = queryRows(db, 'PRAGMA table_info(' + id(t.table) + ')');
      need(
        columns.length && columns.length <= 60,
        'Schema must include ' + t.table + ' with 1–60 columns.',
        'يجب أن يتضمن المخطط جدول ' + t.table + ' ويحتوي على 1–60 عموداً.',
      );
      const pk = columns.filter((c) => c[5]);
      const joinCol = index ? t.fk : t.pk;
      const uniqueCols = new Set(pk.length === 1 ? [key(pk[0][1])] : []);
      const implicitRowId = isRowId(joinCol) && !columns.some((c) => same(joinCol, c[1]));
      if (implicitRowId) uniqueCols.add(key(joinCol));
      const compositeKeys = [];
      for (const idx of queryRows(db, 'PRAGMA index_list(' + id(t.table) + ')')) {
        if (idx[2] && !idx[4]) {
          const cols = queryRows(db, 'PRAGMA index_info(' + id(idx[1]) + ')');
          if (cols.length === 1) uniqueCols.add(key(cols[0][2]));
          else compositeKeys.push(cols.map((c) => key(c[2])));
        }
      }
      const constrained = !index || uniqueCols.has(key(joinCol));
      if (!index)
        need(
          uniqueCols.has(key(joinCol)),
          'Declare ' + t.table + '.' + joinCol + ' as PRIMARY KEY or UNIQUE in the schema.',
          'اجعل مفتاح الجدول الأساسي ' + t.table + '.' + joinCol + ' من نوع PRIMARY KEY أو UNIQUE.',
        );
      const n = constrained ? 1 : Number(settings.counts?.[index - 1] ?? (index === 2 ? 3 : 2));
      need(
        Number.isInteger(n) && n >= 1 && n <= 6,
        'Enter a whole row count between 1 and 6.',
        'أدخل عددًا صحيحًا للصفوف بين 1 و6.',
      );
      t.identity =
        pk.length === 1
          ? pk[0][1]
          : ['rowid', '_rowid_', 'oid'].find((k) => !columns.some((c) => same(k, c[1])));
      need(
        t.identity,
        'Include a primary key for ' + t.table,
        'أضف مفتاحاً أساسيّاً إلى ' + t.table,
      );
      const amountCols = new Set(
        p.measures
          .filter((m) => m.src === index && m.fn === 'SUM')
          .map((m) => key(m.ref.col))
          .filter(
            (col) =>
              !same(joinCol, col) && !uniqueCols.has(col) && !pk.some((c) => same(c[1], col)),
          ),
      );
      // A constant amount cannot be used for every member of a composite unique key.
      if (n > 1) {
        for (const cols of compositeKeys) {
          if (cols.every((col) => same(joinCol, col) || amountCols.has(col))) {
            amountCols.delete(cols.find((col) => !same(joinCol, col)));
          }
        }
      }
      const rows = [];
      for (let j = 0; j < n; j++) {
        const row = columns.map((c) => {
          const col = c[1];
          if (same(col, joinCol) || (implicitRowId && c[5] && same(c[2], 'INTEGER'))) return 1;
          if (amountCols.has(key(col))) return amount;
          if (c[5] || uniqueCols.has(key(col)) || same(col, 'id')) return index * 100 + j + 1;
          if (/char|text|clob/i.test(c[2])) return t.table + ' ' + (j + 1);
          return j + 1;
        });
        rows.push(row);
      }
      const sql =
        'INSERT INTO ' +
        id(t.table) +
        ' (' +
        columns.map((c) => id(c[1])).join(', ') +
        ') VALUES\n  ' +
        rows.map((r) => '(' + r.map(literal).join(', ') + ')').join(',\n  ') +
        ';';
      inserts.push(sql);
      db.run(sql);
      const stored = db.exec('SELECT * FROM ' + id(t.table))[0];
      return {
        title: t.table,
        columns: stored.columns,
        rows: stored.values,
        constrained,
        hasAmount: columns.some((c) => amountCols.has(key(c[1]))),
      };
    });
    resolveColumns(p, data);
    const insertSQL = inserts.join('\n');
    // Export a short self-contained fixture. In the editor preserve all user
    // declarations, comments and table names, including tables outside the query.
    const combined = schema + '\n;\n\n' + insertSQL;
    const editableSetup =
      schemaCount + inserts.length <= 100 && combined.length <= 100000 ? combined : null;
    return { data, fixture: ddl + '\n\n' + insertSQL, editableSetup, amount };
  }

  const colSQL = (t, col) => id(t.alias) + '.' + id(col);
  const asSQL = (t) => id(t.table) + (same(t.table, t.alias) ? '' : ' AS ' + id(t.alias));
  const joinSQL = (root, t) =>
    t.type + ' JOIN ' + asSQL(t) + ' ON ' + colSQL(root, root.pk) + ' = ' + colSQL(t, t.fk);
  const aggregate = (f, table) =>
    f.fn +
    '(' +
    (f.distinct && f.fn === 'COUNT' ? 'DISTINCT ' : '') +
    (table ? colSQL(table, f.ref.col) : id(f.ref.col)) +
    ')';
  function correction(p, columns) {
    const ctes = [],
      joins = [];
    const used = new Set(p.tables.flatMap((t) => [key(t.table), key(t.alias)]));
    const aliases = new Map();
    for (const [i, t] of p.tables.entries()) {
      if (!i) continue;
      const metrics = p.measures.filter((m) => m.src === i);
      // An unused INNER JOIN still enforces existence, so retain the keys.
      if (!metrics.length && t.type === 'LEFT') continue;
      let name = t.table + '_totals';
      while (used.has(key(name))) name += '_';
      used.add(key(name));
      // Group by the matched parent key. SQLite can match several distinct
      // text keys (such as '1' and '01') to the same numeric parent.
      const parentKey = colSQL(p.root, p.root.pk);
      const selections = [parentKey + ' AS ' + id(t.fk)];
      const taken = new Set([key(t.fk)]);
      for (const m of metrics) {
        let output = m.output || key(m.fn) + '_' + m.ref.col;
        while (taken.has(key(output))) output += '_';
        taken.add(key(output));
        aliases.set(m, output);
        selections.push(aggregate(m, t) + ' AS ' + id(output));
      }
      ctes.push(
        id(name) +
          ' AS (\n  SELECT ' +
          selections.join(',\n         ') +
          '\n  FROM ' +
          asSQL(p.root) +
          '\n  ' +
          joinSQL(p.root, { ...t, type: 'INNER' }) +
          '\n  GROUP BY ' +
          parentKey +
          '\n)',
      );
      joins.push(joinSQL(p.root, { ...t, table: name }));
    }
    // Keep the original grouping. UNIQUE keys can contain several NULLs
    // and aggregates must still respect SQLite's NULL and numeric coercion rules.
    const fields = p.fields.map((f) => {
      if (!f.fn) return colSQL(p.root, f.ref.col) + (f.output ? ' AS ' + id(f.output) : '');
      let expr;
      if (f.src === 0) expr = aggregate(f, p.root);
      else {
        expr = 'SUM(' + colSQL(p.tables[f.src], aliases.get(f)) + ')';
        if (f.fn === 'COUNT') expr = 'COALESCE(' + expr + ', 0)';
      }
      return expr + ' AS ' + id(columns[f.index]);
    });
    return (
      (ctes.length ? 'WITH ' + ctes.join(',\n') + '\n' : '') +
      'SELECT ' +
      fields.join(',\n       ') +
      '\nFROM ' +
      asSQL(p.root) +
      (joins.length ? '\n' + joins.join('\n') : '') +
      (p.groups.length ? '\nGROUP BY ' + p.groups.map((g) => colSQL(p.root, g)).join(', ') : '')
    );
  }

  function regression(p, fixture, fix, results, expectedRow) {
    const names = p.fields.map((f, i) => 'field_' + (i + 1));
    const checks = p.fields.map(
      (f, i) => '  AND MAX(' + names[i] + ') IS ' + literal(expectedRow[i]) + '  -- ' + f.label,
    );
    return [
      '-- QueryProof | SQLite regression fixture',
      '-- Run in an empty SQLite database. Counts each source row once.',
      '-- The assertion raises a CHECK error if the candidate fails.',
      '-- The schema and generated rows exist only inside this savepoint.',
      'PRAGMA foreign_keys = ON;',
      'SAVEPOINT queryproof_test;',
      fixture,
      '',
      '-- Original result on the generated rows',
      p.sql + ';',
      '',
      ...results.map(
        (m) => '-- ' + m.label + '   observed ' + m.actual + '   expected ' + m.expected,
      ),
      'CREATE TEMP TABLE "__qp_check" (ok INTEGER NOT NULL CHECK (ok = 1));',
      'WITH __qp_candidate (' + names.join(', ') + ') AS (',
      '  -- Change only the candidate to test another fix.',
      fix
        .split('\n')
        .map((s) => '  ' + s)
        .join('\n'),
      ')',
      'INSERT INTO "__qp_check" (ok)',
      'SELECT CASE WHEN COUNT(*) = 1',
      ...checks,
      '  THEN 1 ELSE 0 END',
      'FROM __qp_candidate;',
      'SELECT \u0027PASS\u0027 AS test_result FROM "__qp_check" WHERE ok = 1;',
      'ROLLBACK TO queryproof_test;',
      'RELEASE queryproof_test;',
    ].join('\n');
  }

  function run(SQL, input, schema = '', settings = {}) {
    const p = parse(input);
    if (!schema.trim()) schema = infer(p);
    const db = new SQL.Database();
    try {
      const { data, fixture, editableSetup, amount } = setup(db, p, schema, settings);
      const query = db.exec(p.sql)[0];
      need(
        query && query.values.length === 1,
        'The sample must produce one parent group. Check keys and joins.',
        'يجب أن تعطي العينة مجموعة واحدة. تحقق من المفاتيح والربط.',
      );
      const fix = correction(p, query.columns);
      const fixed = db.exec(fix)[0];
      need(
        fixed?.values.length === 1,
        'The proposed fix needs further review for this schema.',
        'يحتاج التصحيح إلى مراجعة إضافية في هذا المخطط.',
      );
      const from =
        ' FROM ' +
        asSQL(p.root) +
        ' ' +
        p.tables
          .slice(1)
          .map((t) => joinSQL(p.root, t))
          .join(' ');
      const metrics = p.measures.map((m) => {
        const source = p.tables[m.src];
        const expected = queryRows(
          db,
          'SELECT ' + aggregate(m) + ' FROM ' + id(source.table),
        )[0][0];
        const actual = query.values[0][m.index];
        const corrected = fixed.values[0][m.index];
        need(
          [expected, actual, corrected].every(Number.isFinite),
          'A numeric source value is required.',
          'يجب أن تكون قيمة المصدر رقمية.',
        );
        need(
          corrected === expected,
          'The fix did not match the source total. Check the column types and joins.',
          'نتيجة التصحيح لم تطابق المصدر. راجع أنواع الأعمدة والربط.',
        );
        const traceSQL =
          'SELECT ' +
          p.tables.map((t) => colSQL(t, t.identity)).join(', ') +
          ', ' +
          colSQL(source, m.ref.col) +
          from +
          ' ORDER BY ' +
          [m.src + 1, ...p.tables.map((_, i) => i + 1).filter((i) => i !== m.src + 1)].join(', ');
        const joined = queryRows(db, traceSQL);
        need(
          joined.length === data.reduce((n, t) => n * t.rows.length, 1) &&
            joined.every((row) => row.slice(0, -1).every((v) => v != null)),
          'Each generated row must match the parent key.',
          'يجب أن يتطابق كل صف تجريبي مع مفتاح الجدول الأساسي.',
        );
        const groups = new Map();
        for (const row of joined) {
          const pk = row[m.src];
          if (!groups.has(pk)) groups.set(pk, { pk, rows: [], value: row[row.length - 1] });
          const group = groups.get(pk);
          group.rows.push({
            ids: row.slice(0, -1),
            value: row[row.length - 1],
            repeat: group.rows.length > 0,
          });
        }
        const multiple = p.tables.filter((t, i) => i > 0 && i !== m.src && data[i].rows.length > 1);
        return {
          ...m,
          source,
          actual,
          expected,
          corrected,
          groups: [...groups.values()],
          multipliers: multiple,
          n: joined.length,
          factor: joined.length / groups.size,
          affected: actual !== expected,
        };
      });
      const expectedRow = [...query.values[0]];
      for (const m of metrics) expectedRow[m.index] = m.expected;
      const test = regression(p, fixture, fix, metrics, expectedRow);
      const checkDB = new SQL.Database();
      try {
        const ver = checkDB.exec(test);
        need(
          ver[ver.length - 1]?.values[0]?.[0] === 'PASS',
          'The regression test could not be verified.',
          'تعذّر التحقق من الاختبار.',
        );
      } finally {
        checkDB.close();
      }
      return {
        schema,
        parsed: p,
        data,
        amount,
        fixture,
        editableSetup,
        fix: fix + ';',
        test,
        metrics,
        query,
        fixed,
      };
    } catch (e) {
      if (!e.ar) e.ar = 'راجع أسماء الجداول والأعمدة والقيود في المخطط. ' + e.message;
      throw e;
    } finally {
      db.close();
    }
  }

  // Formatting is intentionally token preserving. Comments stay attached to their original text.
  function format(input) {
    const p = parse(input);
    if (input.includes('--') || input.includes('/*'))
      error(
        'Formatting preserves SQL without comments. Remove comments to format.',
        'أزل التعليقات قبل التنسيق للحفاظ على ترتيبها.',
      );
    const t = lex(p.sql);
    let text = '';
    for (let i = 0; i < t.length; i++) {
      const token = t[i],
        k = token.k,
        prev = t[i - 1]?.k;
      let prefix = ' ';
      if (
        ['from', 'left', 'inner', 'group'].includes(k) ||
        (k === 'join' && !['left', 'outer', 'inner'].includes(prev))
      )
        prefix = '\n';
      else if (k === 'on' || prev === 'select' || (prev === ',' && !text.includes('\nGROUP BY')))
        prefix = '\n  ';
      else if (!i || [',', '.', ')', '('].includes(k) || ['.', '('].includes(prev)) prefix = '';
      text +=
        prefix +
        (reserved.has(k) || ['count', 'sum', 'distinct'].includes(k) ? k.toUpperCase() : token.raw);
    }
    return text + ';';
  }

  const api = { parse, infer, run, format };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else global.QueryProof = api;
})(globalThis);
