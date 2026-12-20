/* Core shared by a disposable worker and the QA suite. */
(function (root) {
  'use strict';
  const engines = {
    sqlite: 'SQLite',
    postgresql: 'PostgreSQL',
    MySQL: 'MySQL',
    TransactSQL: 'SQL Server',
    MariaDB: 'MariaDB',
    BigQuery: 'BigQuery',
    Snowflake: 'Snowflake',
    Redshift: 'Redshift',
    Hive: 'Hive',
    Trino: 'Trino',
    DB2: 'Db2',
    Athena: 'Athena',
    FlinkSQL: 'Flink SQL',
  };
  const executes = (d) => d === 'sqlite' || d === 'postgresql';
  const demo = `CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, city TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), amount INTEGER, status TEXT);
CREATE TABLE tickets (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id));
CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, active INTEGER);
CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price INTEGER, stock INTEGER);
INSERT INTO customers VALUES (1,'Maya','Amman'),(2,'Leo','Berlin'),(3,'Aya','Tokyo'),(4,'Lina',NULL);
INSERT INTO orders VALUES (101,1,40,'paid'),(102,1,40,'paid'),(103,2,60,'paid'),(104,2,20,'open'),(105,3,120,'open');
INSERT INTO tickets VALUES (201,1),(202,1),(203,1),(204,2);
INSERT INTO users VALUES (1,'Maya','maya@example.org',1),(2,'Leo',NULL,0),(3,'Aya','aya@example.org',1);
INSERT INTO products VALUES (1,'Desk',120,2),(2,'Lamp',30,0),(3,'Chair',60,5);`;
  function fail(message, ar, extra = {}) {
    throw Object.assign(new Error(message), { ar, ...extra });
  }
  function clean(sql, dialect = 'sqlite', names = false) {
    // Keep positions for diagnostics. Identifiers survive only in the source lookup pass.
    const pg = dialect === 'postgresql';
    const opaque = pg
      ? /--[^\r\n]*|\/\*|\b[Ee]'(?:''|\\[\s\S]|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|\$([A-Za-z_]\w*|)\$/g
      : /--[^\n]*|\/\*|'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*(?:\]|$)/g;
    let text = '',
      at = 0,
      match;
    while ((match = opaque.exec(sql))) {
      const part = match[0];
      if (part === '/*') {
        const delimiters = pg ? /\/\*|\*\//g : /\*\//g;
        delimiters.lastIndex = opaque.lastIndex;
        let depth = 1,
          token;
        while (depth && (token = delimiters.exec(sql))) depth += token[0] === '/*' ? 1 : -1;
        opaque.lastIndex = depth ? sql.length : delimiters.lastIndex;
      } else if (part[0] === '$') {
        const end = sql.indexOf(part, opaque.lastIndex);
        opaque.lastIndex = end < 0 ? sql.length : end + part.length;
      } else if (names && /^["`\[]/.test(part)) continue;
      text +=
        sql.slice(at, match.index) +
        sql.slice(match.index, opaque.lastIndex).replace(/[^\n]/g, ' ');
      at = opaque.lastIndex;
    }
    return text + sql.slice(at);
  }
  // Group parentheses so that e.g. a window's ORDER BY cannot satisfy the outer LIMIT.
  function scopes(plain) {
    const roots = [],
      groups = [];
    let current;
    for (const match of plain.matchAll(
      /"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*(?:\]|$)|[\w$\u0080-\uffff]+|<>|!=|>=|<=|==|[^\s]/g,
    )) {
      const token = match[0];
      if (token === ';') {
        current = null;
        continue;
      }
      if (!current) {
        current = { words: [] };
        groups.push(current);
        roots.push(current);
      }
      if (token === '(') {
        current.words.push('()');
        current = { words: [], parent: current };
        groups.push(current);
      } else if (token === ')') current = current.parent;
      else current.words.push(/^["`\[]/.test(token) ? token : token.toUpperCase());
    }
    return { roots, groups };
  }
  function command(words) {
    if (words[0] !== 'WITH') return words[0] || 'SQL';
    return (
      words.find((w) => /^(SELECT|DELETE|UPDATE|INSERT|VALUES|MERGE|REPLACE|TABLE)$/.test(w)) ||
      'WITH'
    );
  }
  function keyword(sql, dialect) {
    return command(scopes(clean(sql, dialect)).roots[0]?.words || []);
  }
  function warnings(sql, dialect = /\$(?:[a-z_]\w*)?\$/i.test(sql) ? 'postgresql' : 'sqlite') {
    const found = new Set();
    const plain = clean(sql, dialect);
    for (const { words } of scopes(plain).groups) {
      const cmd = command(words);
      if (['UPDATE', 'DELETE'].includes(cmd) && !words.includes('WHERE')) found.add('unfiltered');
      const q = words.join(' ');
      // Direct SET assignments are valid. A NULL comparison inside a predicate is different.
      const predicates = q.replace(/\bSET\b.*?(?=\b(?:WHERE|FROM|RETURNING|WHEN)\b|$)/g, '');
      if (
        /(?:^| )(?:=|==|<>|!=|<=|>=|<|>) NULL\b|\bNULL (?:=|==|<>|!=|<=|>=|<|>)(?: |$)/.test(
          predicates,
        )
      )
        found.add('nullCompare');
      if (words.includes('LIMIT') && !q.includes('ORDER BY')) found.add('unstable');
      if (/\b(CROSS JOIN|NATURAL JOIN)\b/.test(q)) found.add('cross');
      if (/\b(DROP|TRUNCATE)\b/.test(q)) found.add('drop');
    }
    if (/\bSUM\s*\(\s*DISTINCT\b/i.test(plain)) found.add('distinct');
    if (/\bNOT\s+IN\s*\(\s*(SELECT|WITH)\b/i.test(plain)) found.add('notIn');
    return [...found];
  }
  function validate(sql, dialect) {
    if (typeof sql !== 'string' || sql.length > 100000 || sql.includes('\0'))
      fail(
        'Use up to 100,000 characters per editor with no NUL characters.',
        'استخدم حتى 100 ألف حرف لكل محرّر بدون رموز NUL.',
      );
    if (!executes(dialect)) return;
    const plain = clean(sql, dialect);
    if (
      /\b(?:ATTACH|DETACH|LOAD_EXTENSION|READFILE|WRITEFILE|PG_READ_FILE|PG_READ_BINARY_FILE|PG_WRITE_FILE|PG_LS_DIR|LO_IMPORT|LO_EXPORT|DBLINK|PG_TERMINATE_BACKEND)\b|\b(?:CREATE\s+(?:EXTENSION|SERVER|SUBSCRIPTION|FOREIGN|TABLESPACE)|ALTER\s+SYSTEM|VACUUM\s+(?:\w+\s+)?INTO)\b/i.test(
        plain,
      ) ||
      (dialect === 'sqlite' &&
        /\bPRAGMA\b/i.test(plain) &&
        /\bPRAGMA\s+(?:(?:\w+|"[^"]*"|\[[^\]]*\]|`[^`]*`)\s*\.\s*)?["`\[]?(?:writable_schema|temp_store_directory|data_store_directory|hard_heap_limit)\b/i.test(
          clean(sql, dialect, true),
        )) ||
      (dialect === 'postgresql' && /(?:^|;)\s*(?:COPY|LOAD)\b/i.test(plain))
    )
      fail(
        'File, system and external-access commands are unavailable here.',
        'أوامر الملفات والنظام والاتصال الخارجي غير متاحة هنا.',
        { kind: 'restricted' },
      );
  }
  function checkSpec(rule) {
    if (rule == null) return;
    let valid = false;
    if (['rows', 'affected'].includes(rule.kind))
      valid = Number.isSafeInteger(rule.value) && rule.value >= 0;
    if (['exact', 'unordered'].includes(rule.kind))
      valid =
        Array.isArray(rule.value) &&
        rule.value.length <= 500 &&
        rule.value.every(
          (row) =>
            Array.isArray(row) &&
            row.length <= 120 &&
            row.every(
              (v) =>
                v === null ||
                typeof v === 'string' ||
                typeof v === 'boolean' ||
                (Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v))),
            ),
        ) &&
        JSON.stringify(rule.value).length <= 100000;
    if (!valid)
      fail(
        'Enter a non-negative whole number or JSON rows such as [[1,"Maya"],[2,null]].',
        'أدخل عددًا صحيحًا غير سالب أو مصفوفة صفوف JSON مثل [[1,"Maya"],[2,null]].',
      );
  }
  function compare(last, rule) {
    if (rule == null) return null;
    checkSpec(rule);
    const kind = rule.kind;
    if (
      ['exact', 'unordered'].includes(kind) &&
      (last.truncated || last.count !== last.rows.length)
    )
      return { status: 'incomplete', kind };
    if (kind === 'affected' && !Number.isSafeInteger(last.affected))
      return { status: 'unavailable', kind };
    if (kind !== 'affected' && !last.columns.length) return { status: 'unavailable', kind };
    const actual = kind === 'rows' ? last.count : kind === 'affected' ? last.affected : last.rows;
    const normalized = (a) => (kind === 'unordered' ? a.map((r) => JSON.stringify(r)).sort() : a);
    const ok = JSON.stringify(normalized(actual)) === JSON.stringify(normalized(rule.value));
    let diff = null;
    if (!ok && Array.isArray(actual)) {
      const lines = (a) => {
        const list = a.map((x) => JSON.stringify(x));
        return kind === 'unordered' ? list.sort() : list;
      };
      let left = lines(actual),
        right = lines(rule.value);
      const i = Array.from({ length: Math.max(left.length, right.length) }, (_, i) => i).find(
        (i) => left[i] !== right[i],
      );
      if (i != null)
        diff = { index: i + 1, actual: left[i]?.slice(0, 250), expected: right[i]?.slice(0, 250) };
    }
    return {
      status: ok ? 'passed' : 'failed',
      kind,
      actual: Array.isArray(actual) ? actual.length : actual,
      expected: Array.isArray(rule.value) ? rule.value.length : rule.value,
      diff,
    };
  }
  function output(command, columns, affected = null) {
    if (columns.length > 120) fail('Limit the result to 120 columns.', 'اختر 120 عمودًا أو أقل.');
    return {
      command,
      columns: columns.map(String),
      rows: [],
      count: 0,
      truncated: false,
      affected,
    };
  }
  function plainValue(v) {
    if (typeof v === 'bigint')
      return v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER)
        ? Number(v)
        : String(v);
    if (
      typeof v === 'number' &&
      (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v)))
    )
      return String(v);
    if (v instanceof Uint8Array)
      return (
        "X'" +
        Array.from(v.subarray(0, 2050), (b) => b.toString(16).padStart(2, '0')).join('') +
        "'"
      );
    if (v instanceof Date) return v.toISOString();
    if (v !== null && typeof v === 'object')
      return JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x));
    return v;
  }
  const utf8 = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
  function record(r, row, budget, stmt) {
    r.count++;
    if (r.rows.length >= 500 || budget.used >= 2000000 || budget.cells + r.columns.length > 10000) {
      r.truncated = true;
      return;
    }
    if (stmt) row = stmt.get(null, { useBigInt: true });
    const values = row.map((x, i) => {
      // sql.js reads TEXT as a C string, silently stopping at embedded NUL.
      let v = plainValue(x);
      if (stmt && typeof x === 'string' && x.length <= 4096) {
        const bytes = stmt.getBlob(i);
        try {
          v = utf8.decode(bytes);
        } catch {
          // Invalid UTF-8 cannot safely participate in a full text comparison.
          v = plainValue(bytes);
          r.truncated = true;
        }
      }
      if (typeof v === 'string' && v.length > 4096) {
        r.truncated = true;
        v = v.slice(0, 4096) + '…';
      }
      budget.used += typeof v === 'string' ? v.length : 12;
      return v;
    });
    if (budget.used > 2000000) r.truncated = true;
    else {
      budget.cells += values.length;
      r.rows.push(values);
    }
  }
  function normalizeError(e, stage, n, line) {
    const msg = String(e.message || e).slice(0, 850);
    const missing = /no such table|relation .* does not exist/i.test(msg);
    return Object.assign(new Error(msg), {
      stage,
      number: n,
      line,
      kind: e.kind || (missing ? 'missing' : 'sql'),
      ar: e.ar ?? msg,
    });
  }
  function checkLimit(n) {
    if (n > 100) fail('Use at most 100 statements per editor.', 'الحد الأقصى 100 أمر في كل محرّر.');
  }
  const changes = /^(UPDATE|INSERT|DELETE|REPLACE|MERGE)$/;
  function sqlite(SQL, query, setup) {
    const db = new SQL.Database(),
      steps = [],
      budget = { used: 0, cells: 0 };
    let plan = [],
      setupCount = 0;
    function batch(sql, stage) {
      let offset = 0,
        n = 0;
      try {
        for (const stmt of db.iterateStatements(sql)) {
          checkLimit(n + 1);
          const raw = stmt.getSQL(),
            cmd = keyword(raw),
            start = sql.indexOf(raw, offset);
          if (start >= 0) offset = start;
          const r = output(cmd, stmt.getColumnNames());
          while (stmt.step()) if (stage === 'query') record(r, null, budget, stmt);
          if (changes.test(cmd)) r.affected = db.getRowsModified();
          if (stage === 'query') {
            r.preview = raw.trim().split('\n').join(' ').slice(0, 130);
            steps.push(r);
            if (n === 0 && cmd === 'SELECT') {
              try {
                plan =
                  db.exec('EXPLAIN QUERY PLAN ' + raw)[0]?.values.map((row) => String(row[3])) ||
                  [];
              } catch {}
            } else plan = [];
          }
          n++;
          offset += raw.length;
        }
      } catch (e) {
        const segment = sql.slice(offset);
        const line = sql
          .slice(0, offset + Math.max(0, clean(segment).search(/\S/)))
          .split('\n').length;
        throw normalizeError(e, stage, n + 1, line);
      }
      return n;
    }
    try {
      db.run(
        'PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA max_page_count=8192;',
      );
      if (setup.trim()) setupCount = batch(setup, 'setup');
      batch(query, 'query');
      return { steps, plan, setupCount };
    } finally {
      db.close();
    }
  }
  async function postgres(PGlite, query, setup) {
    const db = await PGlite.create('memory://'),
      opts = {
        rowMode: 'array',
        // Keep PostgreSQL's text for JSON, dates, and timestamps (and their arrays).
        // JS JSON.parse rounds big integers and Date drops sub-millisecond precision.
        parsers: Object.fromEntries(
          [114, 3802, 1082, 1114, 1184, 199, 3807, 1182, 1115, 1185].map((oid) => [oid, (v) => v]),
        ),
      };
    let stage = 'setup';
    try {
      await db.exec("SET statement_timeout = '4500ms'; SET TIME ZONE 'UTC'; SET work_mem = '2MB';");
      const batch = async (sql) => {
        // SQL-standard routine bodies may contain real semicolons inside BEGIN ATOMIC.
        const plain = clean(sql, 'postgresql');
        if (!/\bBEGIN\s+ATOMIC\b/i.test(plain))
          checkLimit(plain.split(';').filter((part) => part.trim()).length);
        // PGlite emits an empty, commandless result for a comment or an empty script.
        const results = (await db.exec(sql, opts)).filter((rs) => rs.command || rs.fields?.length);
        checkLimit(results.length);
        return results;
      };
      const setupCount = setup.trim() ? (await batch(setup)).length : 0;
      stage = 'query';
      const results = await batch(query);
      const budget = { used: 0, cells: 0 };
      const steps = results.map((rs) => {
        const cmd = rs.command || 'SQL',
          columns = rs.fields?.map((f) => f.name) || [];
        const r = output(
          cmd,
          columns,
          // affectedRows is cumulative across the batch. Only rowCount is per statement.
          changes.test(cmd) ? (rs.rowCount ?? null) : null,
        );
        for (const row of rs.rows) record(r, row, budget);
        return r;
      });
      let plan = [];
      if (
        steps.length === 1 &&
        steps[0].command === 'SELECT' &&
        keyword(query, 'postgresql') === 'SELECT' &&
        !/\b(?:INSERT|UPDATE|DELETE|MERGE|INTO)\b/i.test(clean(query, 'postgresql'))
      ) {
        try {
          const explain = await db.query('EXPLAIN ' + query, [], opts);
          plan = explain.rows.map((row) => row[0]).slice(0, 120);
        } catch {}
      }
      return { steps, plan, setupCount };
    } catch (e) {
      const sql = stage === 'setup' ? setup : query;
      throw normalizeError(
        e,
        stage,
        null,
        // PostgreSQL error positions count Unicode code points, unlike JS string offsets.
        e.position
          ? [...sql]
              .slice(0, Number(e.position) - 1)
              .join('')
              .split('\n').length
          : null,
      );
    } finally {
      try {
        await db.close();
      } catch {}
    }
  }
  function syntax(Parser, query, setup, dialect) {
    const parser = new Parser();
    const batch = (s, stage) => {
      if (!s.trim()) return { steps: [], refs: [] };
      try {
        const parsed = parser.parse(s, { database: dialect });
        const list = (Array.isArray(parsed.ast) ? parsed.ast : [parsed.ast]).filter(Boolean);
        checkLimit(list.length);
        return {
          steps: list.map((n) => output(String(n.type || 'SQL').toUpperCase(), [])),
          refs: [
            ...new Set(
              parsed.tableList.map((v) =>
                v
                  .split('::')
                  .slice(1)
                  .filter((x) => x !== 'null')
                  .join('.'),
              ),
            ),
          ],
        };
      } catch (e) {
        throw normalizeError(e, stage, null, e.location?.start?.line);
      }
    };
    const seed = batch(setup, 'setup'),
      parsed = batch(query, 'query');
    return { ...parsed, setupCount: seed.steps.length, plan: [], syntax: true };
  }
  function resolveSetup(query, setup, dialect = 'sqlite') {
    const manual = { setup, auto: false };
    if (setup.trim()) return manual;
    const { roots, groups } = scopes(clean(query, dialect, true));
    // A read-only script may use a demo table directly, in a subquery, or in a CTE.
    if (
      roots.some(({ words }) => !['SELECT', 'EXPLAIN', 'VALUES', 'TABLE'].includes(command(words)))
    )
      return manual;
    const identifier = (w = '') => {
      if (!/^["`\[]/.test(w)) return w.toLowerCase();
      const name = w.slice(1, -1);
      return dialect === 'postgresql' ? name : name.toLowerCase();
    };
    const schema = dialect === 'postgresql' ? 'public' : 'main';
    let found = false;
    for (const group of groups) {
      const { words, parent } = group;
      if (
        words.some((word) =>
          /^(CREATE|ALTER|DROP|DELETE|UPDATE|INSERT|MERGE|INTO|TRUNCATE)$/.test(word),
        )
      )
        return manual;
      // CTE names shadow unqualified tables only within their own query.
      group.names = parent?.names;
      let pos = words.indexOf('WITH');
      if (pos !== -1) {
        group.names = new Set(parent?.names);
        pos++;
        if (words[pos] === 'RECURSIVE') pos++;
        do {
          const name = identifier(words[pos++]);
          if (words[pos] === '()') pos++; // optional column list
          if (words[pos++] !== 'AS') break;
          if (words[pos] === 'NOT') pos++;
          if (words[pos] === 'MATERIALIZED') pos++;
          if (words[pos++] !== '()') break;
          if (/^(customers|orders|tickets|users|products)$/.test(name)) group.names.add(name);
        } while (words[pos++] === ',');
      }
      let inFrom = false;
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (/^(WHERE|GROUP|HAVING|ORDER|LIMIT|UNION|EXCEPT|INTERSECT)$/.test(w)) inFrom = false;
        if (w === 'FROM') inFrom = true;
        if (
          !(
            w === 'FROM' ||
            w === 'JOIN' ||
            (w === ',' && inFrom) ||
            (w === 'TABLE' && dialect === 'postgresql')
          )
        )
          continue;
        const qualified = words[i + 2] === '.';
        if (qualified && identifier(words[i + 1]) !== schema) continue;
        const name = identifier(words[i + (qualified ? 3 : 1)]);
        if (
          /^(customers|orders|tickets|users|products)$/.test(name) &&
          (qualified || !group.names?.has(name))
        )
          found = true;
      }
    }
    return found ? { setup: demo, auto: true } : manual;
  }
  async function run(input, lib) {
    const start = performance.now();
    const {
      dialect = 'sqlite',
      query,
      setup = '',
      rule = null,
      config = {},
      direct = false,
    } = input;
    if (typeof dialect !== 'string' || !Object.hasOwn(engines, dialect))
      fail('Unknown SQL engine.', 'محرّك غير معروف.');
    validate(query, dialect);
    validate(setup, dialect);
    if (!query.trim()) fail('Enter SQL or select an example.', 'أدخل استعلامًا أو اختر مثالًا.');
    if (executes(dialect)) checkSpec(rule);
    if (
      dialect === 'sqlite' &&
      !direct &&
      !rule &&
      lib.proof &&
      clean(setup)
        .split(';')
        .filter((s) => s.trim()).length <= 100 &&
      !/\b(?:INSERT|UPDATE|DELETE|CREATE\s+(VIEW|INDEX|TRIGGER))\b/i.test(clean(setup))
    ) {
      try {
        return { ...lib.proof.run(lib.SQL, query, setup, config), kind: 'proof', dialect };
      } catch {
        /* The native grammar accepts more than the join proof engine. */
      }
    }
    const source = executes(dialect) ? resolveSetup(query, setup, dialect) : { setup, auto: false };
    const res =
      dialect === 'sqlite'
        ? sqlite(lib.SQL, query, source.setup)
        : dialect === 'postgresql'
          ? await postgres(lib.PGlite, query, source.setup)
          : syntax(lib.Parser, query, source.setup, dialect);
    if (!res.steps.length) fail('Enter a complete SQL statement.', 'أدخل أمر SQL كاملًا.');
    const check = res.syntax ? null : compare(res.steps.at(-1), rule);
    return {
      ...res,
      kind: 'lab',
      check,
      dialect,
      auto: source.auto,
      warnings: warnings(query, dialect),
      ms: Math.round((performance.now() - start) * 10) / 10,
    };
  }
  function csv(fields, rows) {
    const cell = (v) => {
      let val = v === null ? 'NULL' : String(v);
      if (typeof v === 'string' && /^[\s]*[=+@-]|^[\t\r\n]/.test(v)) val = "'" + val;
      return '"' + val.replaceAll('"', '""') + '"';
    };
    return [fields, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }
  const api = {
    run,
    compare,
    checkSpec,
    executes,
    engines,
    resolveSetup,
    demo,
    keyword,
    warnings,
    csv,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QPLab = api;
})(globalThis);
