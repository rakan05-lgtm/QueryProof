'use strict';
let dialect = 'sqlite',
  rule = null,
  job = null,
  stepIndex = 0,
  labTab = 'checks',
  direct = false;
const runsSQL = () => QPLab.executes(dialect);
const activeLab = () => !busy && !failure && !changed && result?.kind === 'lab';
const dbName = () => QPLab.engines[dialect];
function chooseDb() {
  const choices = Object.entries(QPLab.engines);
  const draw = ([key, name]) =>
    `<button type="button" data-act="pick-engine" data-key="${key}" aria-pressed="${key === dialect}">${icon(key === dialect ? 'circle-check' : QPLab.executes(key) ? 'database' : 'code-xml', 17)}${name}</button>`;
  dialog(
    tr('SQL dialect', 'لهجة SQL'),
    `<h3>${tr('Run in a temporary database', 'التنفيذ في قاعدة مؤقتة')}</h3><p>${tr('SQLite includes automatic join analysis. PostgreSQL runs locally using PGlite and downloads its engine on first use.', 'تشمل SQLite تحليل الربط التلقائي. تعمل PostgreSQL محليًا عبر PGlite ويُحمّل المحرك عند أول استعمال.')}</p>
  <div class="engine-choices">${choices
    .filter(([k]) => QPLab.executes(k))
    .map(draw)
    .join('')}</div>
  <h3>${tr('Syntax check only', 'فحص الصياغة فقط')}</h3><p>${tr('Inspect statement types and table names. Parsing does not run the script or confirm database compatibility.', 'فحص أنواع الأوامر وأسماء الجداول. لا يُنفَّذ الكود ولا نضمن توافقه مع كل إصدار.')}</p><div class="engine-choices">${choices
    .filter(([k]) => !QPLab.executes(k))
    .map(draw)
    .join('')}</div>`,
  );
}
function stopJob() {
  if (job) {
    const previous = job;
    job = null;
    clearTimeout(previous.timer);
    previous.worker.onmessage = previous.worker.onerror = previous.worker.onmessageerror = null;
    previous.worker.terminate();
  }
  busy = false;
  const b = $('#run');
  if (b) b.disabled = false;
}
function execute(manual) {
  if (expanded) expandEd(false);
  stopJob();
  const key = signature(query);
  if (key !== settingsFor) {
    config = {};
    fileName = '';
  }
  settingsFor = key;
  result = null;
  failure = null;
  busy = true;
  changed = false;
  $('#run').disabled = true;
  renderAnalysis();
  paint();
  let current = null;
  const finish = (r, e) => {
    if (current !== job) return;
    stopJob();
    failure = e;
    result = r;
    changed = false;
    if (r?.kind === 'proof') {
      metricIndex = Math.max(
        0,
        r.metrics.findIndex((m) => m.affected),
      );
      detailTab = 'trace';
    }
    if (r?.kind === 'lab') {
      stepIndex = r.steps.length - 1;
      labTab = r.steps.length > 1 ? 'steps' : 'checks';
    }
    renderAnalysis();
    renderEd(editorTab === 'schema' && !ddl);
    if (manual && window.matchMedia('(max-width: 850px)').matches && !modal.open)
      $('#analysis').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const timeout = () =>
    finish(null, {
      message: 'The time limit was reached. Try a smaller script or data set.',
      ar: 'انتهت مهلة التشغيل. جرّب استعلامًا أقصر أو بيانات أقل.',
    });
  const broken = () =>
    finish(null, {
      message:
        location.protocol === 'file:'
          ? 'Open the project using the local server in README.md.'
          : 'The local worker could not start. Reload or try a smaller script.',
      ar:
        location.protocol === 'file:'
          ? 'شغّل المشروع عبر الخادم المحلي المبيّن في README.md.'
          : 'تعذّر تشغيل المحرّك المحلي. أعد تحميل الصفحة أو جرّب نصًا أصغر.',
    });
  try {
    const worker = window.qpLocalWorker ? window.qpLocalWorker(dialect) : new Worker('worker.js');
    current = job = { worker, timer: setTimeout(timeout, 30000) };
    worker.onerror = worker.onmessageerror = broken;
    worker.onmessage = ({ data }) => {
      if (current !== job) return;
      if (data.type === 'ready') {
        clearTimeout(job.timer);
        job.timer = setTimeout(timeout, dialect === 'postgresql' ? 20000 : 7500);
        return;
      }
      finish(data.result || null, data.error || null);
    };
    worker.postMessage({
      query,
      setup: ddl,
      config,
      dialect,
      rule: runsSQL() ? rule : null,
      direct,
    });
  } catch {
    broken();
  }
}
function running() {
  $('#analysis').innerHTML =
    `<div class="result-head"><div class="head-title">${icon('activity')}<h2>${dbName()}</h2></div></div><div class="empty"><span class="spinner"></span><h3>${runsSQL() ? tr('Running locally…', 'جاري التنفيذ محليًا…') : tr('Checking syntax…', 'جاري فحص الصياغة…')}</h3><p>${dialect === 'postgresql' ? tr('Starting a fresh PostgreSQL database. The first run takes longer.', 'يتم تجهيز قاعدة PostgreSQL جديدة. التشغيل الأول يستغرق وقتًا أطول.') : ''}</p>${button('cancel', tr('Cancel', 'إلغاء'), 'x', 'btn small')}</div>`;
}
const warningsText = () => ({
  unfiltered: tr(
    'UPDATE or DELETE has no WHERE filter. Verify the number of affected rows.',
    'يوجد تعديل أو حذف بدون WHERE. راجع عدد الصفوف المتأثرة.',
  ),
  nullCompare: tr(
    'A comparison with NULL returns unknown. Use IS NULL or IS NOT NULL.',
    'المقارنة مع NULL لا تعطي قيمة صحيحة أو خاطئة. استخدم IS NULL أو IS NOT NULL.',
  ),
  unstable: tr(
    'LIMIT without ORDER BY can give different rows on later runs.',
    'قد تتغير صفوف LIMIT من تشغيل لآخر بدون ORDER BY.',
  ),
  distinct: tr(
    'SUM(DISTINCT) can discard separate rows with equal amounts.',
    'قد تحذف SUM(DISTINCT) صفوفًا مستقلة متساوية القيمة.',
  ),
  cross: tr('Check how many rows this join creates.', 'راجع عدد الصفوف الناتجة عن هذا الربط.'),
  notIn: tr(
    'A NULL in a NOT IN subquery can exclude unexpected rows. Check NOT EXISTS.',
    'وجود NULL ضمن NOT IN قد يستبعد صفوفًا إضافية. راجع NOT EXISTS.',
  ),
  drop: tr(
    'This script removes an object or its data in the temporary database.',
    'هذا السكربت يزيل كائنًا أو بياناته في القاعدة المؤقتة.',
  ),
});
function labelCheck(c) {
  if (!c) return tr('Executed', 'تم التنفيذ');
  return {
    passed: tr('Test passed', 'نجح الاختبار'),
    failed: tr('Test failed', 'فشل الاختبار'),
    unavailable: tr('Incompatible test', 'اختبار غير مناسب'),
    incomplete: tr('Incomplete result', 'نتيجة ناقصة'),
  }[c.status];
}
function tableMarkup(headers, rows) {
  return `<div dir="ltr" class="table-scroll lab-table" tabindex="0"><table><thead><tr>${headers.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => '<tr>' + row.map((v) => '<td>' + (v === null ? '<i>NULL</i>' : v === '' ? "<i>''</i>" : esc(v)) + '</td>').join('') + '</tr>').join('')}</tbody></table></div>`;
}
function summary(s) {
  if (result.syntax) return s.command;
  const view = [];
  if (s.columns.length)
    view.push(
      tr(`${fmt(s.count)} ${s.count === 1 ? 'row' : 'rows'}`, `صفوف النتيجة ${fmt(s.count)}`),
    );
  if (s.affected !== null) view.push(tr(`${fmt(s.affected)} affected`, `تأثر ${fmt(s.affected)}`));
  return view.join(' · ') || tr('Completed', 'تم التنفيذ');
}
function labScript() {
  const seed = result.auto ? QPLab.demo : ddl;
  // The last semicolon may be inside a line comment.
  return (seed.trim() ? seed.trimEnd() + '\n;\n\n' : '') + query;
}
function needsSeparateEditors() {
  return result.setupCount + result.steps.length > 100 || labScript().length > 100000;
}
function renderLab() {
  const s = result.steps[stepIndex],
    last = result.steps.at(-1),
    final = s === last;
  const check = final ? result.check : null;
  const name = result.syntax ? tr('Syntax parsed', 'تم تحليل الصياغة') : labelCheck(check);
  let content;
  if (result.syntax) {
    content =
      `<div class="notice">${icon('code-xml', 25)}<div><h3>${dbName()} · ${esc(s.command)}</h3><p>${tr('Parsed only. No statement was run.', 'تم فحص الصياغة فقط، بدون تنفيذ الأوامر.')}</p></div></div>` +
      (result.refs.length
        ? tableMarkup(
            [tr('Referenced tables', 'الجداول المشار إليها')],
            result.refs.map((x) => [x]),
          )
        : '');
  } else if (s.columns.length) {
    content =
      tableMarkup(s.columns, s.rows) +
      (s.count === 0 ? `<p class="lab-info">${tr('No rows returned.', 'النتيجة فارغة.')}</p>` : '');
  } else {
    content = `<div class="notice">${icon('circle-check', 26)}<div><h3>${esc(s.command)} · ${summary(s)}</h3><p>${tr('Changes are discarded when the run ends. Add a SELECT to inspect them in the same script.', 'تنتهي التغييرات مع التشغيل. أضف SELECT في نفس السكربت لمعاينتها.')}</p></div></div>`;
  }
  const title = result.syntax
    ? tr('Syntax report', 'تقرير الصياغة')
    : tr('Query results', 'نتيجة التنفيذ');
  const health = check && check.status !== 'passed' ? 'error' : check ? 'good' : 'neutral';
  const tip = check
    ? checkNote(check)
    : result.syntax
      ? tr(
          'Table existence and column types were not checked.',
          'لم يُختبر وجود الجداول أو أنواع الأعمدة.',
        )
      : result.auto
        ? tr(
            'Using the built-in dataset. Review it in Setup.',
            'تُستخدم عيّنة الموقع. راجعها من التهيئة.',
          )
        : final
          ? tr('Set an expectation to verify the result.', 'حدّد النتيجة المتوقعة للتحقق منها.')
          : tr('Tests apply to the final statement.', 'الاختبار يخص آخر أمر في السكربت.');
  $('#analysis').innerHTML =
    `<div class="result-head"><div class="head-title">${icon('activity', 21)}<h2>${title}</h2></div><span class="status ${health}">${icon(health === 'error' ? 'circle-alert' : health === 'good' ? 'circle-check' : 'code-xml', 16)}${name}</span></div>
  <div class="lab-inner"><div class="lab-meta"><bdi dir="ltr">${esc(s.command)} · ${dbName()}</bdi><span>${result.syntax ? '' : summary(s) + ' · '}<bdi>${result.ms} ms</bdi></span></div>
  <div>${content}${s.truncated ? `<p class="truncated">${tr('Preview limited. Full-row comparison is unavailable.', 'العرض محدود وتعذّرت مقارنة الصفوف كاملة.')}</p>` : ''}</div>
  <div class="lab-tip"><span>${tip}</span>${result.syntax ? '' : button('assert', rule ? tr('Edit test', 'تعديل الاختبار') : tr('Add test', 'إضافة اختبار'), 'flask-conical', 'link')}</div></div>`;
  const options = [
    ['checks', tr('QA checks', 'الجودة'), 'circle-check', result.warnings.length],
    ['steps', tr('Statements', 'الأوامر'), 'list-tree', result.steps.length],
  ];
  if (result.plan.length) options.push(['plan', tr('Query plan', 'الخطة'), 'workflow', 0]);
  const list = options
    .map(
      ([k, t, i, n]) =>
        `<button data-act="lab-tab" data-key="${k}" aria-pressed="${labTab === k}">${icon(i, 17)}${t}${n ? '<span class="badge">' + n + '</span>' : ''}</button>`,
    )
    .join('');
  const tests = `<div class="checks">
    <div>${icon('check-check', 18)}<span>${result.syntax ? tr('Syntax accepted by the selected parser. Some vendor features may differ.', 'قبل المحلّل الصياغة. بعض ميزات المورّد قد تختلف.') : tr(`${result.setupCount} setup ${result.setupCount === 1 ? 'statement' : 'statements'} and ${result.steps.length} query ${result.steps.length === 1 ? 'statement' : 'statements'} ran in a fresh database.`, `نُفّذ ${result.setupCount} من أوامر التهيئة و${result.steps.length} من أوامر الاستعلام في قاعدة جديدة.`)}</span></div>
    ${result.syntax ? '' : `<div class="${result.check && result.check.status !== 'passed' ? 'warn' : ''}">${icon('flask-conical', 18)}<span>${result.check ? checkNote(result.check, true) : tr('No expected result set. Successful execution alone cannot verify the business rule.', 'لم تُحدَّد نتيجة متوقعة. نجاح التنفيذ وحده لا يؤكد صحة منطق الاستعلام.')}</span></div>`}
    ${result.warnings.map((w) => `<div class="warn">${icon('triangle-alert', 18)}<span>${warningsText()[w]}</span></div>`).join('')}
    </div>`;
  const steps = `<div class="steps">${result.steps.map((step, i) => `<button data-act="step" data-i="${i}" aria-pressed="${i === stepIndex}"><strong dir="ltr">${i + 1} · ${esc(step.command)}</strong><span dir="ltr">${esc(step.preview || '')}</span><small>${summary(step)}</small></button>`).join('')}</div>`;
  const controls =
    button('script', tr('Export SQL', 'تنزيل SQL'), 'download', 'btn small') +
    (!result.syntax && s.columns.length && !s.truncated
      ? button('csv', 'CSV', 'table-2', 'btn small')
      : '') +
    (rule && runsSQL()
      ? button('bundle', tr('Test file', 'ملف اختبار'), 'file-down', 'btn small')
      : needsSeparateEditors()
        ? button('bundle', tr('Save JSON', 'حفظ JSON'), 'file-down', 'btn small')
        : '');
  const d = $('#details');
  d.hidden = false;
  d.innerHTML = `<div class="detail-top lab-top"><div class="detail-tabs">${list}</div><div class="det-actions">${controls}</div></div>
  <div class="detail-body">${labTab === 'checks' ? tests : labTab === 'steps' ? steps : `<pre dir="ltr" class="sql-block" tabindex="0">${esc(result.plan.join('\n'))}</pre>`}</div>`;
}
function checkNote(c, full = false) {
  const label = tr('Last statement', 'آخر أمر');
  if (c.status === 'incomplete')
    return tr(
      'Too many cells to compare safely. Try a row-count test.',
      'عدد الخلايا أكبر من حد العرض. جرّب اختبار عدد الصفوف.',
    );
  if (c.status === 'unavailable')
    return tr(
      'The test type does not apply to the final statement.',
      'نوع الاختبار لا ينطبق على آخر أمر.',
    );
  if (c.kind === 'rows' || c.kind === 'affected')
    return `${label} · ${c.kind === 'rows' ? tr('Rows', 'الصفوف') : tr('Affected rows', 'الصفوف المتأثرة')} · ${tr('Expected', 'المتوقع')} ${c.expected} · ${tr('Actual', 'الفعلي')} ${c.actual}`;
  if (c.diff)
    return `${tr('Expected', 'المتوقع')} ${inline(c.diff.expected ?? '—')} · ${tr('Actual', 'الفعلي')} ${inline(c.diff.actual ?? '—')}`;
  return full
    ? `${label} · ${labelCheck(c)} · ${c.kind === 'exact' ? tr('Ordered rows', 'صفوف مرتّبة') : tr('Order ignored', 'بدون ترتيب')}`
    : tr('The returned rows match the expectation.', 'تطابق الناتج مع الصفوف المتوقعة.');
}

function testDialog() {
  const last = result.steps.at(-1);
  const kind = rule?.kind || (last.columns.length ? 'rows' : 'affected');
  const types = {
    rows: tr('Row count', 'عدد الصفوف'),
    affected: tr('Rows affected by a write', 'عدد الصفوف المعدّلة'),
    exact: tr('Exact rows in order', 'قيم الصفوف بالترتيب'),
    unordered: tr('Exact rows in any order', 'قيم الصفوف بأي ترتيب'),
  };
  dialog(
    tr('Test the final statement', 'اختبار الأمر الأخير'),
    `<form id="assert-form">
    <p>${tr('Keep this expectation when editing the query. Only the final statement is tested.', 'تظل القيمة المتوقعة ثابتة عند تعديل الاستعلام. يُختبر الأمر الأخير فقط.')}</p>
    <label>${tr('Compare', 'نوع المقارنة')}<span class="custom-pick"><select id="kind" name="kind">${Object.entries(
      types,
    )
      .map(([k, v]) => `<option value="${k}" ${kind === k ? 'selected' : ''}>${v}</option>`)
      .join('')}</select>${icon('chevron-down', 17)}</span></label>
    <label>${tr('Expected value', 'القيمة المتوقعة')}<textarea required dir="ltr" name="expected" id="expected" maxlength="100000" spellcheck="false"></textarea></label>
    <div id="test-error" role="alert"></div><p id="test-note"></p>
    ${rule ? button('clear-rule', tr('Remove test', 'حذف الاختبار'), 'trash-2', 'link') : ''}${footerForm(tr('Check result', 'تحقق من النتيجة'))}</form>`,
  );
  // Changing row order must keep the user's expected rows, even when the
  // script returned different values. Keep separate drafts for each count.
  const drafts = new Map();
  const key = (kind) => (['exact', 'unordered'].includes(kind) ? 'values' : kind);
  let previous;
  const set = () => {
    const k = $('#kind').value,
      rows = ['exact', 'unordered'].includes(k);
    if (previous) drafts.set(previous, $('#expected').value);
    previous = key(k);
    $('#test-error').textContent = '';
    $('#expected').rows = rows ? 5 : 1;
    const current = rows
      ? last.truncated
        ? []
        : last.rows
      : k === 'rows'
        ? last.count
        : (last.affected ?? 0);
    const value = drafts.get(previous) ?? JSON.stringify(k === rule?.kind ? rule.value : current);
    $('#expected').value = value.length <= 100000 ? value : '';
    $('#test-note').textContent = rows
      ? tr(
          'Use JSON like [[1,"Maya"],[2,null]]. Review the suggested values. Quote integers beyond ±9,007,199,254,740,991 and PostgreSQL dates, timestamps, numeric, json and jsonb values as strings.',
          'استخدم JSON مثل [[1,"Maya"],[2,null]] وراجع القيم المقترحة. ضع الأعداد الصحيحة التي تتجاوز ±9,007,199,254,740,991 بين علامتي اقتباس، وكذلك التواريخ والطوابع الزمنية وقيم numeric وjson وjsonb في PostgreSQL.',
        )
      : tr(
          'Enter the count you expect. The current count is suggested for a new test.',
          'أدخل العدد المتوقع. يُقترح العدد الحالي للاختبار الجديد.',
        );
  };
  $('#kind').onchange = set;
  set();
  $('#expected').select();
}
function setRule(value) {
  if (!activeLab() || result.syntax) return;
  const check = QPLab.compare(result.steps.at(-1), value);
  rule = value;
  modal.close();
  // Removing a rule can re-enable SQLite's automatic proof and change
  // the effective input data. Never label the old output as a new proof.
  if (!value && !direct && dialect === 'sqlite' && signature(query)) return refreshEditor();
  result.check = check;
  stepIndex = result.steps.length - 1;
  labTab = 'checks';
  renderLab();
  renderEd();
}
function downloadLab(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'queryproof-' + name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function readEntry(item) {
  const { sql, schema = '', dialect = 'sqlite', rule = null, direct = false } = item;
  if (
    typeof dialect !== 'string' ||
    !Object.hasOwn(QPLab.engines, dialect) ||
    typeof direct !== 'boolean' ||
    (rule !== null && (typeof rule !== 'object' || Array.isArray(rule))) ||
    [sql, schema].some((s) => typeof s !== 'string' || s.length > 100000 || s.includes('\0'))
  )
    throw new Error('Invalid QueryProof entry');
  QPLab.checkSpec(rule);
  return {
    sql: sql.replace(/\r\n?/g, '\n'),
    schema: schema.replace(/\r\n?/g, '\n'),
    dialect,
    direct,
    rule: rule && { kind: rule.kind, value: rule.value },
  };
}
function readBookmarks() {
  const list = storage.get('saved', saved);
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    try {
      const entry = readEntry(item);
      if (typeof item.title !== 'string') return [];
      const { counts, amount } = item.settings || {};
      const settings = {};
      if (Array.isArray(counts) && counts.every((n) => Number.isInteger(n) && n >= 1 && n <= 6))
        settings.counts = counts;
      if (Number.isInteger(amount) && amount >= 0 && amount <= 99999) settings.amount = amount;
      return [{ ...entry, title: item.title, settings }];
    } catch {
      return [];
    }
  });
}
function importFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,.sql,.txt';
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      // Both editors and the expectation can contain escaped or multi-byte text.
      if (file.size > 2000000) throw new Error();
      const value = await file.text();
      const clean = readEntry(
        file.name.toLowerCase().endsWith('.json') ? JSON.parse(value) : { sql: value, dialect },
      );
      const preview = (label, text) =>
        text
          ? `<h3>${label}</h3><pre dir="ltr" class="sql-block" tabindex="0">${esc(text)}</pre>`
          : '';
      dialog(
        tr('Import SQL', 'استيراد ملف'),
        `<p><bdi>${esc(file.name)}</bdi> · ${QPLab.engines[clean.dialect]}</p><p>${tr('This replaces the query, setup and test. Review the script before running.', 'سيحل الملف محل نص الاستعلام والتهيئة والاختبار. راجع الكود قبل التشغيل.')}</p>
        ${preview(tr('Setup', 'التهيئة'), clean.schema)}
        ${preview(tr('Query', 'الاستعلام'), clean.sql)}
        ${clean.rule ? preview(tr('Test', 'الاختبار'), JSON.stringify(clean.rule)) : ''}
        <div class="form-actions">${button('close', tr('Cancel', 'إلغاء'), null, 'btn')}<button type="button" class="btn primary" id="import-confirm">${tr('Load into editor', 'فتح في المحرّر')}</button></div>`,
      );
      $('#import-confirm').onclick = () => {
        modal.close();
        openExample(clean, false);
      };
    } catch {
      toast(
        tr(
          'Choose a SQL file or a valid QueryProof test.',
          'اختر ملف SQL أو اختبار QueryProof صالحًا.',
        ),
      );
    }
  };
  input.click();
}
function refreshEditor() {
  stopJob();
  result = null;
  changed = true;
  failure = null;
  positions = {};
  renderEd(true);
  layout();
}
function labAction(action, b) {
  switch (action) {
    case 'cancel':
      stopJob();
      changed = true;
      result = null;
      renderAnalysis();
      break;
    case 'dialect':
      chooseDb();
      break;
    case 'pick-engine': {
      const d = b.dataset.key;
      modal.close();
      if (d === dialect) return true;
      dialect = d;
      direct = false;
      refreshEditor();
      break;
    }
    case 'seed': {
      if (ddl.trim() && ddl !== QPLab.demo) {
        dialog(
          tr('Replace setup?', 'استبدال التهيئة؟'),
          `<p>${tr('Replace your setup with demo customers, orders, tickets, users and products?', 'استبدال التهيئة الحالية بجداول العملاء والطلبات والتذاكر والمستخدمين والمنتجات؟')}</p><div class="form-actions">${button('close', tr('Cancel', 'إلغاء'), null, 'btn')}${button('replace-data', tr('Use demo', 'استخدام العيّنة'), 'database', 'btn primary')}</div>`,
        );
      } else {
        ddl = QPLab.demo;
        direct = true;
        refreshEditor();
      }
      break;
    }
    case 'replace-data':
      modal.close();
      ddl = QPLab.demo;
      direct = true;
      refreshEditor();
      break;
    case 'auto': {
      const reset = () => {
        ddl = '';
        direct = false;
        refreshEditor();
      };
      if (ddl.trim() && ddl !== QPLab.demo && ddl !== result?.fixture)
        confirmReplace(
          tr('This will clear your custom setup.', 'سيؤدي هذا إلى حذف التهيئة المخصّصة.'),
          reset,
        );
      else reset();
      break;
    }
    case 'lab-tab':
      labTab = b.dataset.key;
      renderLab();
      break;
    case 'step':
      stepIndex = Number(b.dataset.i);
      renderLab();
      if (matchMedia('(max-width:850px)').matches)
        $('#analysis').scrollIntoView({ block: 'start' });
      break;
    case 'assert':
      testDialog();
      break;
    case 'clear-rule':
      setRule(null);
      break;
    case 'csv': {
      const s = result.steps[stepIndex];
      downloadLab('result.csv', QPLab.csv(s.columns, s.rows), 'text/csv;charset=utf-8');
      break;
    }
    case 'script': {
      downloadLab('script.sql', labScript(), 'application/sql');
      if (needsSeparateEditors())
        toast(
          tr(
            'Combined SQL exceeds one editor. Use the JSON file to reopen it here.',
            'حجم SQL المدمج يتجاوز حد المحرّر الواحد. استخدم ملف JSON لإعادة فتحه هنا.',
          ),
        );
      break;
    }
    case 'bundle':
      downloadLab(
        rule && runsSQL() ? 'test.json' : 'workspace.json',
        JSON.stringify(
          { dialect, schema: result.auto ? QPLab.demo : ddl, sql: query, rule, direct: true },
          null,
          2,
        ),
        'application/json',
      );
      break;
    case 'import':
      importFile();
      break;
    case 'reset-rule':
      if (activeLab() && !result.syntax) setRule(null);
      else {
        rule = null;
        refreshEditor();
      }
      break;
    case 'native-run':
      if (!result.editableSetup)
        return toast(
          tr(
            'The setup with sample rows exceeds the editor limit. Export the fixture instead.',
            'التهيئة مع بيانات العينة تتجاوز حد المحرر. يمكنك تنزيل العينة من هذا التبويب.',
          ),
        );
      ddl = result.editableSetup;
      direct = true;
      rule = null;
      editorTab = 'schema';
      positions = {};
      renderEd(true);
      execute(true);
      break;
    default:
      return false;
  }
  return true;
}
function formatQuery() {
  try {
    let next;
    if (dialect === 'sqlite' && signature(query) && !query.includes('--') && !query.includes('/*'))
      next = QueryProof.format(query);
    else {
      let language = dialect.toLowerCase();
      if (!sqlFormatter.supportedDialects.includes(language)) language = 'sql';
      next = sqlFormatter.format(query, {
        language,
        tabWidth: 2,
        keywordCase: 'upper',
        expressionWidth: 50,
      });
    }
    if (next.length > 100000) throw new Error();
    if (next === query) {
      toast(tr('SQL is already formatted.', 'الاستعلام منسّق مسبقًا.'));
      return;
    }
    code.value = next;
    markChanged();
  } catch {
    toast(
      tr(
        'Could not safely format this statement. The input is unchanged.',
        'تعذّر تنسيق الاستعلام. النص الأصلي محفوظ.',
      ),
    );
  }
}
function setupValue() {
  if (ddl) return ddl;
  if (activeLab()) return result.auto ? QPLab.demo : '';
  if (result?.kind === 'proof') return result.schema;
  if (dialect === 'sqlite' && !rule && !direct) {
    const d = inferred();
    if (d) return d;
  }
  return runsSQL() ? QPLab.resolveSetup(query, '', dialect).setup : '';
}
