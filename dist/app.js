'use strict';
const $ = (s) => document.querySelector(s);
const all = (s) => [...document.querySelectorAll(s)];
const code = $('#code'),
  modal = $('#modal');
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const storage = {
  get(k, fallback) {
    try {
      return JSON.parse(localStorage.getItem('qp.' + k)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('qp.' + k, JSON.stringify(v));
      return true;
    } catch {
      return false;
    }
  },
};
let ar = storage.get('ar', false),
  dark = storage.get('dark', false),
  saved = [];
let result = null,
  failure = null,
  changed = false,
  editorTab = 'query',
  detailTab = 'trace',
  metricIndex = 0,
  expanded = false,
  busy = false,
  fileName = '',
  notifyTimer,
  positions = {};
let query = qpExamples[0].sql,
  ddl = '',
  config = {},
  settingsFor = '';
function signature(sql) {
  try {
    return JSON.stringify(QueryProof.parse(sql).tables.map((t) => t.table.toLowerCase()));
  } catch {
    return '';
  }
}
const tr = (en, arabic) => (ar ? arabic : en);
const icon = (name, size = 18) =>
  `<svg class="icon" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${iconPaths[name] || ''}</svg>`;
const button = (action, label, ico, cl = '') =>
  `<button type="button" data-act="${action}" class="${cl}">${ico ? icon(ico) : ''}${label}</button>`;
const tool = (action, label, ico) =>
  `<button type="button" data-act="${action}" class="tool" title="${label}" aria-label="${label}">${icon(ico)}</button>`;
const metric = () => result?.metrics?.[metricIndex];
const fmt = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });
const inline = (s) => `<bdi class="inline" dir="ltr">${esc(s)}</bdi>`;
const bn = (n) => `<bdi dir="ltr">${fmt(n)}</bdi>`;
// Execution may finish successfully while edits are still unsaved. Keep the
// last opened or saved state separate from the worker's "changed" flag.
function editorEntry() {
  const settings = settingsFor && settingsFor === signature(query) ? config : {};
  return { sql: query, schema: ddl, dialect, rule, direct, settings };
}
let original = editorEntry();
function sameEntry(entry) {
  return (
    entry.sql === query &&
    entry.schema === ddl &&
    entry.dialect === dialect &&
    entry.direct === direct &&
    (entry.rule === rule || JSON.stringify(entry.rule) === JSON.stringify(rule)) &&
    (entry.settings === config ||
      JSON.stringify(entry.settings) === JSON.stringify(editorEntry().settings))
  );
}
function isSaved() {
  return saved.some(sameEntry);
}
function confirmReplace(message, action) {
  dialog(
    tr('Replace unsaved changes?', 'استبدال التعديلات غير المحفوظة؟'),
    `<p>${message}</p><div class="form-actions">${button('close', tr('Cancel', 'إلغاء'), null, 'btn')}${button('discard', tr('Replace', 'استبدال'), null, 'btn primary')}</div>`,
  );
  modal.querySelector('[data-act="discard"]').onclick = () => {
    modal.close();
    action();
  };
}
function loadEntry(entry) {
  const replace = () => {
    modal.close();
    openExample(entry);
  };
  if (sameEntry(original) || isSaved()) return replace();
  confirmReplace(
    tr(
      'This will replace the query, setup and test. Save your edits first to keep them.',
      'سيحل المحتوى الجديد محل الاستعلام والتهيئة والاختبار. احفظ تعديلاتك أولًا للاحتفاظ بها.',
    ),
    replace,
  );
}
function toast(message) {
  const el = $('#toast');
  clearTimeout(notifyTimer);
  el.textContent = message;
  el.hidden = false;
  notifyTimer = setTimeout(() => (el.hidden = true), 3100);
}
function layout() {
  document.documentElement.lang = ar ? 'ar' : 'en';
  document.documentElement.dir = ar ? 'rtl' : 'ltr';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.title = 'QueryProof · ' + tr('SQL analyzer and test runner', 'محلل استعلامات SQL');
  $('meta[name=theme-color]').content = dark ? '#11141b' : '#f6f7fb';
  $('#header').innerHTML = `<div class="wrap nav">
    <a class="brand" href="#workspace" dir="ltr" data-act="home"><img src="assets/logo.svg" alt="" width="36" height="36">QueryProof</a>
    <nav aria-label="${tr('Main', 'الرئيسية')}">
      ${button('home', tr('Analyzer', 'المحلّل'), 'square-code', 'current')}
      ${button('saved', tr('Saved queries', 'المحفوظات'), 'bookmark')}
      ${button('guide', tr('Guide', 'الدليل'), 'book-open')}
    </nav>
    <div class="tools">
      <span class="local" title="${tr('Your SQL stays in this browser', 'الاستعلامات تبقى في المتصفح')}">${icon('shield-check', 17)}${tr('Runs locally', 'يعمل محليًا')}</span>
      ${button('lang', ar ? 'English' : 'العربية', 'languages', 'language')}
      ${tool('theme', dark ? tr('Light mode', 'الوضع الفاتح') : tr('Dark mode', 'الوضع الداكن'), dark ? 'sun' : 'moon')}
    </div></div>`;
  $('#toolbar').innerHTML = `<h1>${tr('SQL analyzer', 'محلّل SQL')}</h1>
    <div class="actions">
      <div class="examples">${button('examples', tr('Load example', 'تحميل مثال') + icon('chevron-down', 16), 'layers', 'btn')}
        <div class="menu" hidden id="menu">${qpExamples.map((e, i) => `<button data-act="example" data-i="${i}">${icon(i === 4 ? 'circle-check' : 'file-code-2', 19)}<div><strong>${tr(e.name, e.ar)}</strong><small>${tr(e.description, e.descAr)}</small></div>${query === e.sql ? icon('check', 16) : ''}</button>`).join('')}</div>
      </div>
      <button class="btn primary" data-act="run" id="run" ${busy ? 'disabled' : ''}><span class="play">${icon('play', 16)}</span>${runsSQL() ? tr('Run analysis', 'تحليل الاستعلام') : tr('Check syntax', 'فحص الصياغة')}<kbd dir="ltr">${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} ↵</kbd></button>
    </div>`;
  $('[data-act="examples"]').setAttribute('aria-expanded', 'false');
  $('#footer').innerHTML =
    `<span>${icon('shield-check', 16)}${tr('Runs in a temporary database in your browser.', 'التنفيذ محلي في قاعدة مؤقتة داخل المتصفح.')}</span>${button('guide', tr('Supported SQL', 'الصيغ المدعومة'), 'book-open', 'link muted')}`;
  renderEd();
  renderAnalysis();
}

function inferred() {
  try {
    return QueryProof.infer(QueryProof.parse(query));
  } catch {
    return '';
  }
}
function renderEd(replace = false) {
  const q = editorTab === 'query';
  $('#ed-head').innerHTML =
    `<div class="ed-tabs"><button data-act="query" aria-pressed="${q}">${icon('code-xml', 19)}${tr('Query', 'الاستعلام')}</button>
    <button data-act="schema" aria-pressed="${!q}">${icon('database', 16)}${tr('Setup', 'التهيئة')}</button></div>
    <div class="ed-tools">
      ${tool('import', tr('Open SQL or test file', 'فتح SQL أو ملف اختبار'), 'folder-open')}
      ${tool('save', tr('Save query', 'حفظ الاستعلام'), isSaved() ? 'bookmark-check' : 'bookmark')}
      ${tool('copy-ed', tr('Copy editor contents', 'نسخ المحتوى'), 'copy')}
      ${tool('expand', expanded ? tr('Exit expanded view', 'تصغير') : tr('Expand editor', 'تكبير المحرر'), expanded ? 'minimize-2' : 'maximize-2')}
    </div>`;
  $('#ed-foot').innerHTML =
    `<div class="dialect"><button data-act="dialect" class="engine" dir="ltr" title="${tr('Choose SQL dialect', 'اختيار لهجة SQL')}">${icon('database', 15)}${dbName()}${icon('chevron-down', 14)}</button><span id="line-count"></span></div>
    <div class="entry-tools">${q ? (rule && runsSQL() ? `<button type="button" data-act="reset-rule" class="format test-on" aria-label="${tr('Remove test', 'حذف الاختبار')}">${tr('Test ×', 'الاختبار ×')}</button>` : '') + button('format', tr('Format SQL', 'تنسيق SQL'), 'wand-sparkles', 'format') : (ddl || direct ? button('auto', tr('Auto', 'تلقائي'), 'rotate-ccw', 'format') : '') + button('seed', tr('Demo data', 'عيّنة'), 'table-2', 'format')}</div>
    ${expanded ? button('run', runsSQL() ? tr('Run analysis', 'تحليل الاستعلام') : tr('Check syntax', 'فحص الصياغة'), 'play', 'btn primary small') : ''}`;
  if (replace || !code.dataset.ready) {
    code.value = q ? query : setupValue();
    code.dataset.ready = 'yes';
    code.scrollTop = positions[editorTab]?.top || 0;
    code.scrollLeft = positions[editorTab]?.left || 0;
  }
  code.setAttribute(
    'aria-label',
    q ? tr('SQL query', 'استعلام SQL') : tr('SQL setup', 'تهيئة الجداول والبيانات'),
  );
  code.placeholder = q
    ? tr('Paste SQL or choose an example…', 'ألصق SQL أو اختر مثالًا…')
    : tr(
        'Optional setup · CREATE TABLE and INSERT…',
        'أضف جداول وبيانات للتجربة باستخدام CREATE وINSERT…',
      );
  paint();
}
function colorSQL(text) {
  const re =
    /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|\[[^\]]*(?:\]|$)|\b[A-Za-z_]\w*\b|\b\d+(?:\.\d+)?\b|[=+*]/g;
  let out = '',
    start = 0,
    match;
  while ((match = re.exec(text))) {
    out += esc(text.slice(start, match.index));
    const value = match[0];
    let style = '';
    if (value.startsWith('--') || value.startsWith('/*')) style = 'comment';
    else if (
      /^(select|with|as|on|from|left|inner|join|outer|where|group|by|order|having|limit|distinct|and|or|not|null|is|case|then|else|when|end|create|temp|table|references|primary|key|into|insert|values|check|savepoint|rollback|release|pragma|to|unique|foreign|update|delete|set|drop|alter|replace|cross|right|full|natural|returning|partition|over|rows|range|between|join|in|exists|like|is|offset|recursive|union|all|except|intersect|desc|asc|begin|commit|rollback|index|view|trigger|procedure|function|call|declare|grant|revoke|merge|matched|conflict|do|explain|pragma|filter|window|current|row|constraint|cascade)$/i.test(
        value,
      )
    )
      style = 'keyword';
    else if (
      /^(sum|count|coalesce|max|min|avg|rank|dense_rank|lead|lag|row_number|round|length|strftime|date|integer|text|real|numeric|decimal|varchar)$/i.test(
        value,
      )
    )
      style = 'func';
    else if (/^['\d]/.test(value)) style = 'literal';
    else if (text[re.lastIndex] === '.' || /^(?:[=+*])$/.test(value)) style = 'alias';
    else if (
      /(?:from|join|table|into|references)\s+$/i.test(
        text.slice(Math.max(0, match.index - 15), match.index),
      )
    )
      style = 'tbl';
    out += style ? '<' + 'span class="' + style + '">' + esc(value) + '</span>' : esc(value);
    start = re.lastIndex;
  }
  return out + esc(text.slice(start));
}
function traceLine() {
  if (changed || !metric()?.affected) return 0;
  const m = metric();
  if (m.fn === 'SUM' && m.distinct && m.actual < m.expected) return m.line;
  return m.multipliers[0]?.line || 0;
}
// Keep the number of DOM nodes bounded even for 100,000 short lines.
const gutterView = { count: 1, line: 0, key: '' };
function paint() {
  const value = code.value,
    num = value.split('\n').length,
    line = editorTab === 'query' ? traceLine() : 0;
  const plain = value.length > 20000 || num > 1000;
  code.parentElement.classList.toggle('plain', plain);
  code.parentElement.style.setProperty('--number-width', String(num).length * 0.54 + 0.95 + 'rem');
  $('#pretty').innerHTML = plain ? '' : colorSQL(value) + '\n';
  gutterView.count = num;
  gutterView.line = line;
  $('#line-count').textContent =
    editorTab === 'query'
      ? tr(
          num + ' line' + (num === 1 ? '' : 's'),
          num === 1 ? 'سطر واحد' : num === 2 ? 'سطران' : num + (num > 10 ? ' سطرًا' : ' أسطر'),
        )
      : ddl
        ? tr('Custom', 'مخصص')
        : tr('Auto', 'تلقائي');
  $('#mark').hidden = !line;
  syncScroll();
}
function syncScroll() {
  const { count, line } = gutterView;
  const gutter = $('#gutter');
  const top = code.scrollTop;
  // Measure an actual line box to avoid cumulative rounding at fractional zoom.
  const height =
    gutter.firstElementChild?.getBoundingClientRect().height ||
    parseFloat(getComputedStyle(code).lineHeight);
  const start = Math.min(count - 1, Math.max(0, Math.floor(top / height) - 5));
  const end = Math.min(count, start + Math.ceil(code.clientHeight / height) + 11);
  const key = `${start}:${end}:${line}`;
  if (gutterView.key !== key) {
    gutterView.key = key;
    gutter.innerHTML = Array.from({ length: end - start }, (_, i) => {
      const number = start + i + 1;
      return `<span class="${number === line ? 'problem' : ''}">${number}</span>`;
    }).join('');
  }
  $('#pretty').style.transform = `translate(${-code.scrollLeft}px, ${-top}px)`;
  gutter.style.transform = `translateY(${start * height - top}px)`;
  if (line) $('#mark').style.transform = `translateY(${(line - 1) * height - top}px)`;
}
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(syncScroll).observe(code);
else window.addEventListener('resize', syncScroll);
function switchEd(tab) {
  if (tab === editorTab) return;
  positions[editorTab] = {
    top: code.scrollTop,
    left: code.scrollLeft,
    start: code.selectionStart,
    end: code.selectionEnd,
  };
  editorTab = tab;
  renderEd(true);
  const pos = positions[tab];
  code.setSelectionRange(pos?.start || 0, pos?.end || 0);
}
function expandEd(yes) {
  expanded = yes;
  $('#editor').classList.toggle('expanded', yes);
  document.body.classList.toggle('expanding', yes);
  for (const s of ['#header', '#toolbar', '#analysis', '#details', '#footer']) $(s).inert = yes;
  renderEd();
  code.focus({ preventScroll: true });
}
function markChanged() {
  const hadSetup = !!ddl;
  stopJob();
  result = null;
  if (editorTab === 'query') query = code.value;
  else ddl = code.value.trim() ? code.value : '';
  if (!changed) {
    changed = true;
    failure = null;
    renderAnalysis();
  }
  all('#menu button').forEach((b, i) => {
    const checked = b.querySelector('div + svg');
    if (query !== qpExamples[i].sql) checked?.remove();
    else if (!checked) b.insertAdjacentHTML('beforeend', icon('check', 16));
  });
  if (hadSetup !== !!ddl) renderEd();
  else {
    $('#ed-head [data-act="save"]').innerHTML = icon(isSaved() ? 'bookmark-check' : 'bookmark');
    paint();
  }
}
code.addEventListener('scroll', syncScroll);
code.addEventListener('input', markChanged);
code.addEventListener('keydown', (e) => {
  if (
    e.key === 'Tab' &&
    !e.shiftKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    code.selectionStart !== code.selectionEnd
  ) {
    e.preventDefault();
    const a = code.selectionStart,
      b = code.selectionEnd;
    const indented = code.value.slice(a, b).replace(/^/gm, '  ');
    if (code.value.length - (b - a) + indented.length > code.maxLength)
      return toast(
        tr('Indenting would exceed the editor limit.', 'ستتجاوز المسافة البادئة حد المحرّر.'),
      );
    code.setRangeText(indented, a, b, 'select');
    markChanged();
  }
});
function openExample(e, autoRun = true) {
  stopJob();
  dialect = e.dialect || 'sqlite';
  rule = e.rule || null;
  direct = !!e.direct;
  result = null;
  failure = null;
  changed = true;
  query = e.sql;
  ddl = e.demo ? QPLab.demo : e.schema || '';
  config = e.settings || {};
  settingsFor = signature(e.sql);
  original = editorEntry();
  fileName = e.title || '';
  editorTab = 'query';
  positions = {};
  detailTab = 'trace';
  metricIndex = 0;
  renderEd(true);
  layout();
  if (autoRun) run(false);
}
function run(manual = true) {
  execute(manual);
}

function renderAnalysis() {
  const out = $('#analysis');
  const title = `<div class="head-title">${icon('activity', 21)}<h2>${tr('Analysis results', 'نتائج التحليل')}</h2></div>`;
  $('#details').hidden = true;
  if (busy) {
    running();
    return;
  }
  if (activeLab()) {
    renderLab();
    return;
  }
  if (failure || changed || !result) {
    const label = failure
      ? tr('Check your SQL', 'راجع الاستعلام')
      : changed
        ? runsSQL()
          ? tr('Ready to analyze', 'جاهز للتحليل')
          : tr('Ready to check syntax', 'جاهز لفحص الصياغة')
        : tr('Ready', 'جاهز');
    const msg = failure
      ? esc(
          (failure.stage
            ? (failure.stage === 'setup' ? tr('Setup', 'التهيئة') : tr('Query', 'الاستعلام')) +
              (failure.line ? tr(' · line ', ' · السطر ') + failure.line : '') +
              ' · '
            : '') + (ar ? failure.ar || failure.message : failure.message),
        )
      : changed
        ? !runsSQL()
          ? tr(
              'Check the SQL against the selected parser. This will not execute it.',
              'افحص صياغة الاستعلام باللهجة المختارة بدون تشغيله.',
            )
          : tr(
              'Run the updated SQL and setup in a fresh database.',
              'شغّل التحليل لاختبار التعديلات على عيّنة جديدة.',
            )
        : '';
    out.innerHTML = `<div class="result-head">${title}</div><div class="empty ${failure ? 'failed' : ''}">${icon(failure ? 'circle-alert' : changed ? 'square-code' : 'database', 32)}<h3>${label}</h3><p dir="auto">${msg}</p>${failure?.kind === 'missing' ? button('schema', tr('Add tables in Setup', 'إضافة الجداول في التهيئة'), 'database', 'btn small') : ''}${failure ? button('guide', tr('Supported SQL', 'الصيغ المدعومة'), 'book-open', 'btn small') : changed ? button('run', runsSQL() ? tr('Run analysis', 'تحليل الاستعلام') : tr('Check syntax', 'فحص الصياغة'), 'play', 'btn small') : ''}</div>`;
    return;
  }
  const m = metric(),
    bad = m.affected,
    tooMuch = m.actual > m.expected;
  const diff = m.actual - m.expected;
  const status = bad
    ? tooMuch
      ? tr('Overcount detected', 'زيادة في النتيجة')
      : tr('Undercount detected', 'نقص في النتيجة')
    : tr('Totals match', 'نتيجة مطابقة');
  const ratio = diff > 0 && m.expected > 0 ? fmt(m.actual / m.expected) + '×' : fmt(diff);
  const bar = (v, label, actual) => {
    const pct = (v * 100) / Math.max(m.expected, m.actual, 1);
    const overflow = actual && tooMuch && v > 0 ? (100 * m.expected) / v : 100;
    return `<div class="comparison ${actual && bad ? 'red' : 'green'}">
      <div class="bar-label"><span>${label}</span>${actual && bad ? `<span class="factor" dir="ltr">${ratio}</span>` : ''}<strong>${bn(v)}</strong></div>
      <div class="track"><div class="bar" style="width:${pct}%"><span style="width:${100 - overflow}%"></span></div></div>
    </div>`;
  };
  const src = inline(m.source.table);
  let head, message;
  if (bad && !tooMuch) {
    head = tr('Equal amounts collapsed', 'اندماج القيم المتساوية');
    message = tr(
      `${inline('SUM(DISTINCT)')} keeps each amount once. Different rows in ${src} can share the same amount.`,
      `تحتسب ${inline('SUM(DISTINCT)')} كل قيمة مرة واحدة، حتى لو كانت في صفوف مختلفة من ${src}.`,
    );
  } else if (bad) {
    const cause = m.multipliers.map((t) => inline(t.table)).join(tr(' and ', ' و'));
    head = tr('Join fanout', 'تكرار الصفوف');
    message = tr(
      `Joining ${cause} repeats each row from ${src} ${bn(m.factor)} times. ${inline(m.label)} counts all ${bn(m.n)} joined rows instead of ${bn(m.groups.length)}.`,
      `الربط مع ${cause} كرّر كل صف من ${src} ليظهر ${m.factor === 2 ? 'مرتين' : bn(m.factor) + (m.factor > 10 ? ' مرة' : ' مرات')}. احتسبت ${inline(m.label)} الصفوف الـ${bn(m.n)} بدل ${bn(m.groups.length)}.`,
    );
  } else {
    head = tr('No mismatch in this sample', 'تطابق في هذه العيّنة');
    message =
      m.factor > 1
        ? tr(
            `The join produces ${bn(m.n)} rows. ${inline(m.label)} still matches the result from ${src} alone.`,
            `نتج عن الربط ${bn(m.n)} صفوف. تطابقت نتيجة ${inline(m.label)} مع حسابها من ${src} وحده.`,
          )
        : tr(
            `Each row in ${src} appears once in the join. Change the sample to test other row counts.`,
            `ظهر كل صف من ${src} مرة واحدة في الربط. يمكنك تعديل العيّنة لتجربة أعداد أخرى.`,
          );
  }

  const choices =
    result.metrics.length > 1
      ? `<div class="pick"><select id="pick" aria-label="${tr('Aggregate', 'التجميع')}">${result.metrics.map((f, i) => `<option value="${i}" ${i === metricIndex ? 'selected' : ''}>${esc(f.name)} ${f.affected ? '(!)' : '(✓)'}</option>`).join('')}</select>${icon('chevron-down', 15)}</div>`
      : '';
  out.innerHTML = `<div class="result-head">${title}<span class="status ${bad ? 'error' : 'good'}">${icon(bad ? 'triangle-alert' : 'circle-check', 15)}${status}</span></div>
    <div class="results-inner">
      ${choices}
      ${bar(m.actual, tr('Query result', 'نتيجة الاستعلام'), true)}
      ${bar(m.expected, tr('Expected result', 'النتيجة المتوقعة'), false)}
      <div class="reason">
        <div class="reason-head">${icon(bad ? 'git-fork' : 'circle-check', 18)}<h3>${head}</h3>${traceLine() ? button('locate', tr('Line ', 'السطر ') + traceLine(), null, 'line') : ''}
        ${bad ? button('fix', tr('View fix', 'عرض التصحيح'), 'braces', 'link') : button('edit-data', tr('Edit sample', 'تعديل العيّنة'), 'settings-2', 'link')}</div>
        <p>${message}</p>
      </div>
    </div>`;
  renderDetails();
}
function renderDetails() {
  const d = $('#details');
  d.hidden = false;
  const m = metric();
  const compact = {
    trace: tr('Rows', 'الصفوف'),
    fix: tr('Fixed SQL', 'التصحيح'),
    data: tr('Data', 'البيانات'),
    test: tr('Test', 'الاختبار'),
  };
  const tabs = [
    ['trace', tr('Row trace', 'تتبّع الصفوف'), 'workflow'],
    ['fix', tr('Fixed SQL', 'التصحيح'), 'braces'],
    ['data', tr('Test data', 'بيانات الاختبار'), 'database'],
    ['test', tr('Regression test', 'اختبار الانحدار'), 'flask-conical'],
  ];
  const download =
    detailTab === 'trace' ? tr('Export CSV', 'تصدير CSV') : tr('Download SQL', 'تنزيل SQL');
  const controls = `<div class="det-actions">${detailTab === 'data' ? button('edit-data', tr('Edit sample', 'تعديل العيّنة'), 'settings-2', 'btn small') : ''}
    ${['fix', 'test'].includes(detailTab) ? button('copy-result', tr('Copy', 'نسخ'), 'copy', 'btn small') : ''}
    ${button('download', download, 'download', 'btn small export')}</div>`;
  d.innerHTML = `<div class="detail-top"><div class="detail-tabs">${tabs.map(([k, title, ic]) => `<button type="button" data-act="tab" data-tab="${k}" aria-pressed="${detailTab === k}">${icon(ic, 17)}<span class="wide-label">${title}</span><span class="short-label">${compact[k]}</span>${k === 'trace' ? '<span class="badge">' + m.n + '</span>' : ''}</button>`).join('')}</div>${controls}</div>
    <div class="detail-body">${detailTab === 'trace' ? trace(m) : detailTab === 'data' ? dataPanel() : codePanel()}</div>`;
  const active = d.querySelector('button[aria-pressed="true"]');
  if (active.offsetLeft + active.offsetWidth > active.parentElement.clientWidth)
    active.parentElement.scrollLeft = active.offsetLeft - active.parentElement.offsetLeft;
}
function columns(m) {
  // The qualified identity of each table makes repeated source rows traceable.
  return result.parsed.tables.map((t, i) => ({
    tag: t.alias + '.' + t.identity,
    title:
      t.identity.toLowerCase() === 'id'
        ? t.table.replace(/ies$/, 'y').replace(/s$/, '') + '_' + t.identity
        : t.identity,
    index: i,
  }));
}
function trace(m) {
  const groups = m.groups,
    refs = columns(m),
    count = m.fn === 'COUNT';
  const n = m.factor;
  let colHeads = refs
    .map(
      (c) =>
        `<th title="${esc(c.tag)}"><span class="long">${esc(c.title)}</span><span class="short">${esc(c.tag)}</span></th>`,
    )
    .join('');
  const h = tr('Status', 'الحالة');
  const value = esc(m.ref.col);
  if (!count) colHeads += `<th>${value}</th>`;
  const repeatAffects = m.affected && !m.distinct;
  const body = groups
    .map((g, j) => {
      const rows = g.rows
        .map((row, k) => {
          const lost =
            m.distinct &&
            m.fn === 'SUM' &&
            (row.repeat || groups.slice(0, j).some((a) => a.value === row.value));
          const extra = row.repeat && repeatAffects;
          const markExtra = extra || lost;
          const status = lost
            ? tr('Excluded', 'مستبعد')
            : extra
              ? tr('Duplicate', 'مكرّر')
              : row.repeat
                ? tr('Repeated', 'متكرّر')
                : tr('Original', 'أصلي');
          const badge = `<span class="flag ${markExtra ? 'dup' : row.repeat ? 'same' : 'orig'}">${icon(markExtra ? 'copy' : row.repeat ? 'layers' : 'check', 14)}${status}</span>`;
          const ids = row.ids
            .map((v, i) => `<td class="${i === m.src ? 'key' : ''}">${esc(v)}</td>`)
            .join('');
          return `<tr class="${markExtra ? 'duplicate' : ''}">
        ${
          k === 0
            ? `<td class="origin" rowspan="${n}"><div><span class="source-id">${esc(m.source.identity)}<b>${esc(g.pk)}</b></span><span>${count ? tr('1 row', 'صف واحد') : value + ' <b>' + esc(g.value) + '</b>'}</span></div></td>
        <td class="connections" rowspan="${n}">${fan(n)}</td>`
            : ''
        }
        ${ids}${!count ? `<td class="amt ${markExtra ? 'warn' : ''}">${esc(row.value)}</td>` : ''}<td><span dir="${ar ? 'rtl' : 'ltr'}">${badge}</span></td></tr>`;
        })
        .join('');
      return `<tbody>${rows}</tbody>`;
    })
    .join('');
  return `<div class="trace-scroll" dir="ltr" tabindex="0" role="region" aria-label="${tr('Row trace', 'تتبّع الصفوف')}"><table class="trace"><thead><tr><th class="source-label"><span>${icon('table-2', 15)} ${esc(m.source.table)} <small>${groups.length}</small></span></th>
    <th class="conn-label"><span class="visually-hidden">${tr('Join mapping', 'تطابق الصفوف')}</span></th>${colHeads}<th class="plain">${h}</th></tr></thead>${body}</table></div>
    <div class="trace-footer">${icon('info', 16)}<span>${tr(`Expected result assumes each source row in ${inline(m.source.table)} contributes once.`, `النتيجة المتوقعة تفترض احتساب كل صف من ${inline(m.source.table)} مرة واحدة.`)}</span>${button('edit-data', tr('Edit sample', 'تعديل العيّنة'), 'settings-2', 'link')}</div>`;
}
function fan(n) {
  const height = 44 * n;
  const path = Array.from({ length: n }, (_, i) => {
    const y = 44 * i + 22;
    return `<path d="M 2 ${height / 2} C 68 ${height / 2},32 ${y},98 ${y}" fill="none" stroke="currentColor" stroke-width="1.7" vector-effect="non-scaling-stroke" /><circle cx="97" cy="${y}" r="3.3" fill="currentColor"/>`;
  }).join('');
  return `<svg viewBox="0 0 100 ${height}" preserveAspectRatio="none" aria-hidden="true">${path}<circle cx="3" cy="${height / 2}" r="3.3" fill="currentColor"/></svg>`;
}
function dataPanel() {
  return `<p class="panel-note">${icon('database', 17)}${tr('Generated for one parent record. Change the row counts to see how the join behaves.', 'بيانات تجريبية لسجل أساسي واحد. غيّر عدد الصفوف لترى أثر الربط.')}</p>
    <div class="sample-bar">${button('native-run', tr('Use these rows in Setup', 'استخدام هذه الصفوف في التهيئة'), 'table-properties', 'btn small')}</div>
    <div class="tables">${result.data.map((t) => `<section><h3 dir="ltr">${esc(t.title)} <span class="badge">${t.rows.length}</span></h3><div dir="ltr" class="table-scroll" tabindex="0" role="region" aria-label="${esc(t.title)}"><table><thead><tr>${t.columns.map((c) => '<th>' + esc(c) + '</th>').join('')}</tr></thead><tbody>${t.rows.map((r) => '<tr>' + r.map((v) => '<td>' + esc(v) + '</td>').join('') + '</tr>').join('')}</tbody></table></div></section>`).join('')}</div>`;
}
function codePanel() {
  const fix = detailTab === 'fix',
    m = metric();
  const msg = fix
    ? tr('Verified against the generated data', 'تم التحقق على البيانات التجريبية')
    : tr('Test passed in SQLite', 'نجح الاختبار على SQLite');
  const text = fix
    ? tr(
        'Aggregate the measured rows before joining. Unused LEFT JOINs are removed.',
        'تُجمّع قيم الجدول قبل الربط وتُحذف روابط LEFT JOIN غير المستخدمة.',
      )
    : tr(
        'Run this script in an empty SQLite database. Replace the candidate query to test a future change.',
        'شغّل الملف في قاعدة SQLite فارغة. استبدل الاستعلام المرشّح لاختبار أي تعديل لاحق.',
      );
  return `<div class="verification"><span>${icon('circle-check', 19)}${msg}</span>${fix ? `<span class="after">${tr('Corrected result', 'النتيجة المصححة')} <b>${bn(m.corrected)}</b></span>` : ''}</div><p class="explain">${text}</p>
    <pre dir="ltr" class="sql-block" tabindex="0">${colorSQL(fix ? result.fix : result.test)}</pre>`;
}
function changeTab(tab, scroll = false) {
  detailTab = tab;
  renderDetails();
  if (scroll) $('#details').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function dialog(title, content, type = '') {
  modal.className = type;
  modal.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2>${tool('close', tr('Close', 'إغلاق'), 'x')}</div><div class="dialog-body">${content}</div>`;
  if (!modal.open) modal.showModal();
}
const footerForm = (label, ico = 'check') =>
  `<div class="form-actions">${button('close', tr('Cancel', 'إلغاء'), null, 'btn')}<button type="submit" class="btn primary">${icon(ico, 16)}${label}</button></div>`;
function guide() {
  const items = [
    [
      tr('Run a script', 'تشغيل سكربت'),
      tr(
        'Choose the dialect below the editor. Query accepts one statement or a script. Use Setup for tables and sample rows that should exist before it runs. Each run starts fresh. Click a statement below to see its output.',
        'اختر اللهجة أسفل المحرر. الصق أمرًا أو سكربتًا كاملًا في الاستعلام، وجهّز الجداول والبيانات من التهيئة. يبدأ كل تشغيل بقاعدة جديدة. اضغط أي أمر بالأسفل لمعاينة ناتجه.',
      ),
    ],
    [
      tr('Engine coverage', 'التغطية'),
      tr(
        'SQLite and PostgreSQL (PGlite) execute locally. The other 11 dialects use a syntax parser only. Parser acceptance does not imply execution or vendor compatibility. External connections, file operations and server administration are outside this tool.',
        'تُنفّذ SQLite وPostgreSQL عبر PGlite محليًا. اللهجات الـ11 الأخرى لفحص الصياغة فقط، ولا يضمن قبول الصياغة التوافق مع خادم معيّن. لا يدعم الموقع ربط قواعد خارجية أو إدارة خادم أو ملفات.',
      ),
    ],
    [
      tr('Which data is used?', 'ما البيانات المستخدمة؟'),
      tr(
        'When Setup is blank, common read queries can use the built-in customers, orders, tickets, users and products. Setup shows that dataset. Enter a comment in Setup to start empty. No SQL is sent to a server. Saved queries stay in this browser.',
        'إذا كانت التهيئة فارغة قد تستخدم استعلامات القراءة عيّنة العملاء والطلبات والتذاكر والمستخدمين والمنتجات المعروضة في التهيئة. اكتب تعليقًا في التهيئة لبدء قاعدة فارغة. يبقى النص والمحفوظات في متصفحك.',
      ),
    ],
    [
      tr('Automatic proof', 'التحقق التلقائي'),
      tr(
        'Simple SQLite SUM and COUNT queries with joins on one parent key use generated matching rows when possible. Each source row is expected once. This model uses one parent and non-null values. Review the business rule before using the proposed fix. Use explicit INSERT data in Setup for ordinary execution.',
        'يختبر الموقع تلقائيًا استعلامات SUM وCOUNT البسيطة في SQLite عند ربط الجداول بنفس مفتاح الأب. تفترض العينة أبًا واحدًا وقيمًا غير فارغة واحتساب كل صف مرة واحدة. راجع القاعدة قبل اعتماد التصحيح. أضف INSERT للتهيئة للتنفيذ المعتاد.',
      ),
    ],
    [
      tr('Build a regression test', 'إنشاء اختبار'),
      tr(
        'Add test checks the final statement against an expected count or JSON rows. Repeated rows matter even if order is ignored. Numerical values outside safe precision, decimals and dates can appear as text. Export Test file and use the folder icon to reopen it. Heuristic warnings are prompts for review.',
        'اختبر آخر أمر بمقارنة العدد أو الصفوف بصيغة JSON. يحتفظ الفحص بالتكرارات عند تجاهل الترتيب. قد تظهر الأرقام الكبيرة والكسور والتواريخ كنص. نزّل ملف الاختبار وافتحه لاحقًا بأيقونة المجلد. التنبيهات إرشادات للمراجعة.',
      ),
    ],
    [
      tr('Practical limits', 'حدود التشغيل'),
      tr(
        '100 statements and 100,000 characters per editor. Results show up to 500 rows per statement, 120 columns and 10,000 total cells. Truncated values cannot pass an exact-match test. Long runs stop automatically. For offline use serve the extracted dist directory over localhost.',
        'الحد لكل محرّر 100 أمر و100 ألف حرف. نعرض حتى 500 صف لكل أمر و120 عمودًا و10 آلاف خلية إجمالًا. لا ينجح فحص التطابق الكامل على نتائج مقتطعة. التشغيل الطويل يتوقف تلقائيًا. للتشغيل المحلي استخدم خادم localhost للمجلد dist.',
      ),
    ],
  ];
  const bundle = document.querySelector('meta[name="source-bundle"]');
  const link = bundle
    ? `<div class="source-link"><a href="${esc(bundle.content)}" download="QueryProof.zip" class="btn">${icon('download', 17)}${tr('Download source code', 'تنزيل كود المشروع')} <span dir="ltr">ZIP</span></a></div>`
    : '';
  dialog(
    tr('QueryProof guide', 'دليل QueryProof'),
    link +
      '<div class="source-link"><a class="btn" download="QueryProof-QA.md" href="QA.md">' +
      icon('check-check', 17) +
      tr('Download QA report', 'تنزيل تقرير الاختبارات') +
      '</a></div>' +
      items.map(([a, b]) => `<article><h3>${a}</h3><p>${b}</p></article>`).join(''),
    'guide',
  );
}
function saveQuery() {
  if (!query.trim()) {
    toast(tr('Enter a query first.', 'أدخل استعلامًا أولاً.'));
    return;
  }
  const defaultName =
    (settingsFor === signature(query) ? fileName : '') ||
    tr(
      qpExamples.find((e) => e.sql === query)?.name,
      qpExamples.find((e) => e.sql === query)?.ar,
    ) ||
    tr('My query', 'استعلامي');
  dialog(
    tr('Save query', 'حفظ الاستعلام'),
    `<form id="save-form"><label>${tr('Query name', 'اسم الاستعلام')}<input required maxlength="80" name="title" value="${esc(defaultName)}" placeholder="${tr('Name your query', 'اكتب اسمًا للاستعلام')}"></label><p>${tr('The query, setup, dialect and test are stored in this browser. Reusing a name replaces that entry.', 'سيُحفظ الاستعلام والتهيئة واللهجة والاختبار في هذا المتصفح. الحفظ بنفس الاسم يستبدل النسخة السابقة.')}</p>${footerForm(tr('Save query', 'حفظ'), 'bookmark')}</form>`,
  );
  modal.querySelector('input').select();
}
function openSaved() {
  saved = readBookmarks();
  const items = saved
    .map(
      (
        s,
        i,
      ) => `<div class="save-line"><button data-act="open" data-i="${i}">${icon('file-code-2')}<span><strong dir="auto">${esc(s.title)}</strong><small dir="ltr">${esc(s.sql.replace(/\s+/g, ' ').slice(0, 66))}</small></span></button>
    <button class="tool" data-act="remove" data-i="${i}" aria-label="${tr('Remove', 'حذف')} ${esc(s.title)}">${icon('trash-2', 17)}</button></div>`,
    )
    .join('');
  dialog(
    tr('Saved queries', 'الاستعلامات المحفوظة'),
    items ||
      `<div class="empty">${icon('bookmark', 31)}<h3>${tr('No saved queries yet', 'ما في استعلامات محفوظة بعد')}</h3><p>${tr('Use the bookmark in the editor to save a query here.', 'اضغط على رمز الإشارة المرجعية في المحرّر لحفظ الاستعلام هنا.')}</p>${button('save', tr('Save current query', 'حفظ الاستعلام الحالي'), 'bookmark', 'btn primary')}</div>`,
  );
}
function editSample() {
  let labels = result.data
    .slice(1)
    .map(
      (t, i) =>
        `<label class="count"><span>${inline(t.title)} ${t.constrained ? tr('unique key', 'مفتاح فريد') : tr('rows', 'صفوف')}</span><input name="n${i}" type="number" inputmode="numeric" min="1" max="6" value="${t.rows.length}" required ${t.constrained ? 'readonly' : ''}></label>`,
    )
    .join('');
  if (result.data.some((t) => t.hasAmount))
    labels += `<label class="count">${tr('Value per measured row', 'قيمة كل صف')}<input type="number" inputmode="numeric" min="0" max="99999" name="amount" required value="${result.amount}"></label>`;
  dialog(
    tr('Edit test data', 'تعديل بيانات الاختبار'),
    `<form id="sample-form"><p>${tr('Choose 1–6 matching rows per table for one parent. Unique keys restrict a table to one match.', 'اختر من صف إلى ستة صفوف مطابقة لسجل أساسي واحد. المفتاح الفريد يسمح بصف واحد فقط.')}</p>${labels}${footerForm(tr('Run analysis', 'تحليل الاستعلام'), 'play')}</form>`,
  );
}
modal.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  if (e.target.id === 'assert-form') {
    try {
      const value = { kind: form.get('kind'), value: JSON.parse(form.get('expected')) };
      QPLab.checkSpec(value);
      setRule(value);
    } catch (err) {
      $('#test-error').textContent = tr(
        'Check the expected value and JSON format.',
        'راجع القيمة وصيغة JSON.',
      );
    }
    return;
  }
  if (e.target.id === 'sample-form') {
    config = {
      counts: result.data.slice(1).map((_, i) => Number(form.get('n' + i))),
      amount: Number(form.get('amount') ?? result.amount),
    };
    modal.close();
    run(true);
  } else if (e.target.id === 'save-form') {
    const title = form.get('title').trim();
    if (!title) return modal.querySelector('input').focus();
    const list = [{ ...editorEntry(), title }, ...readBookmarks().filter((s) => s.title !== title)];
    if (!storage.set('saved', list))
      return dialog(
        tr('Storage unavailable', 'التخزين غير متاح'),
        tr(
          'Your browser could not store the query. Copy it from the editor.',
          'تعذّر حفظ الاستعلام في المتصفح. انسخه من المحرّر.',
        ),
      );
    saved = list;
    original = list[0];
    fileName = title;
    modal.close();
    renderEd();
    toast(tr('Query saved in this browser', 'تم حفظ الاستعلام في المتصفح'));
  }
});
async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.style = 'position:fixed;top:0;left:0;opacity:0';
    document.body.append(ta);
    ta.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {}
    ta.remove();
    if (!copied) {
      dialog(
        tr('Select and copy', 'حدّد النص وانسخه'),
        '<textarea dir="ltr" class="manual-copy" readonly>' + esc(value) + '</textarea>',
      );
      modal.querySelector('textarea').select();
      return;
    }
  }
  toast(tr('Copied to clipboard', 'تم النسخ'));
}
function exportFile() {
  const m = metric();
  const csv = detailTab === 'trace';
  let content;
  if (csv) {
    content = QPLab.csv(
      columns(m)
        .map((c) => c.tag)
        .concat(['source_value', 'repeated_source_row']),
      m.groups.flatMap((g) => g.rows.map((r) => [...r.ids, r.value, r.repeat])),
    );
  } else
    content =
      detailTab === 'data'
        ? '-- Generated SQLite data. Run in an empty database.\n' + result.fixture
        : result[detailTab];
  const url = URL.createObjectURL(
    new Blob([csv ? content : content + '\n'], {
      type: csv ? 'text/csv;charset=utf-8' : 'application/sql;charset=utf-8',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'queryproof-' + detailTab + (csv ? '.csv' : '.sql');
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}
function toggleMenu(yes) {
  $('#menu').hidden = !yes;
  $('[data-act="examples"]').setAttribute('aria-expanded', String(yes));
}
function locate() {
  const line = traceLine();
  if (!line) return;
  if (editorTab !== 'query') switchEd('query');
  const lines = query.split('\n'),
    start = lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0);
  code.focus({ preventScroll: true });
  code.setSelectionRange(start, start + lines[line - 1].length);
  code.scrollTop = Math.max(0, (line - 3) * parseFloat(getComputedStyle(code).lineHeight));
  code.scrollLeft = 0;
  $('#editor').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'pick') {
    metricIndex = Number(e.target.value);
    renderAnalysis();
    paint();
  }
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'),
    action = b?.dataset.act;
  if (action !== 'examples') toggleMenu(false);
  if (e.target === modal) {
    const r = modal.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      modal.close();
  }
  if (!b) return;
  e.preventDefault();
  const i = Number(b.dataset.i);
  if (labAction(action, b)) return;
  switch (action) {
    case 'home':
      window.scrollTo({ top: 0, behavior: 'smooth' });
      code.focus({ preventScroll: true });
      break;
    case 'theme':
      dark = !dark;
      storage.set('dark', dark);
      layout();
      break;
    case 'lang':
      ar = !ar;
      storage.set('ar', ar);
      layout();
      break;
    case 'run':
      run();
      break;
    case 'guide':
      guide();
      break;
    case 'save':
      saveQuery();
      break;
    case 'saved':
      openSaved();
      break;
    case 'remove': {
      if (!b.dataset.confirm) {
        b.dataset.confirm = 'yes';
        b.className = 'link remove-confirm';
        b.textContent = tr('Delete?', 'حذف؟');
        b.setAttribute('aria-label', tr('Confirm deletion', 'تأكيد الحذف'));
        setTimeout(() => {
          if (b.isConnected && modal.open) openSaved();
        }, 4500);
        break;
      }
      const list = readBookmarks().filter((s) => s.title !== saved[i].title);
      if (storage.set('saved', list)) {
        saved = list;
        openSaved();
        renderEd();
      } else {
        dialog(
          tr('Storage unavailable', 'التخزين غير متاح'),
          tr('Unable to update saved queries.', 'تعذّر تعديل المحفوظات.'),
        );
      }
      break;
    }
    case 'open':
      loadEntry(saved[i]);
      break;
    case 'close':
      modal.close();
      break;
    case 'examples':
      toggleMenu($('#menu').hidden);
      break;
    case 'example':
      loadEntry(qpExamples[i]);
      break;
    case 'query':
    case 'schema':
      switchEd(action);
      break;
    case 'copy-ed':
      copyText(code.value);
      break;
    case 'copy-result':
      copyText(result[detailTab]);
      break;
    case 'expand':
      expandEd(!expanded);
      break;
    case 'format':
      formatQuery();
      break;
    case 'locate':
      locate();
      break;
    case 'tab':
      changeTab(b.dataset.tab);
      break;
    case 'fix':
      changeTab('fix', true);
      break;
    case 'download':
      exportFile();
      break;
    case 'edit-data':
      editSample();
      break;
  }
});
document.addEventListener('keydown', (e) => {
  if (modal.open) return;
  if (e.key === 'Escape') {
    if (expanded) expandEd(false);
    else toggleMenu(false);
  }
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    run();
  }
  if (e.key.toLowerCase() === 's' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    saveQuery();
  }
});
saved = readBookmarks();
layout();
run(false);
