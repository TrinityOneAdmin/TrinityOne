// plan-upload.jsx — "Add a reading plan from a file" (Reading Plans > Browse).
//
// A member can add a plan of their own from a file on the phone. TWO formats, both text:
//   · .md / .markdown / .txt — the steward template (READPLAN_TPL): `# Title`, optional `*blurb*`, optional
//     `## Series N of "Tag"`, then `### Day N — Title` + `**Read: Ref**` per day. Fallback: one reference per line.
//   · .json — { "trinityone-plan": 1, title, sub, tag, blurb, days: [{ ref, label }] }.
// MEMBER APP ONLY. index.html loads no stew-* file, so this is its OWN pure copy of the idea; it does not import or
// change the steward parsers, and it never writes to the shared window.TrinityData.PLANS.
//
// THE FILE IS A STRANGER'S. What it may decide is TEXT and nothing else:
//   · `id`, `accent` and `len` are NEVER read from the file. The id is minted here, the accent is one of three
//     palette values (PlanCard puts p.accent straight into a style), len is the number of days kept.
//   · title / sub / tag / label / blurb / ref are stripped of control, zero-width and bidi characters and are drawn as
//     React children only — never dangerouslySetInnerHTML.
//   · size is refused BEFORE the file is read (256 KB), and JSON.parse only ever sees text that already passed that cap.
//
// Globals this file adds (app/*.jsx share ONE scope — a repeat of any of these in another file blanks the APK):
// UPF_MAX_BYTES, UPF_MAX_DAYS, UPF_MAX_REF, UPF_MAX_LABEL, UPF_MAX_PLANS, UPF_MAX_TOTAL, UPF_ACCENTS, upfClean, upfHash,
// upfParsePlan, upfParseCsv, upfCsvRows, upfIsRef, UPF_NOTBOOK, UPF_REF_RX, UPF_DAYLIKE_RX, UPF_HEADER_RX, UPF_MAX_CSV_ROWS, upfUnresolved, upfAddMyPlan, upfDeleteMyPlan, upfReasonText, UPF_MAX_FILES, upfReadFile, UpfBatchSheet, UpfAddSheet, UpfDeleteSheet, UpfAddFromFile.

const UPF_MAX_BYTES = 256 * 1024;     // a 1,000-day plan is ~40 KB; refuse anything past this BEFORE reading
const UPF_MAX_DAYS = 400;
const UPF_MAX_REF = 120;              // a reference line longer than this is cut
const UPF_MAX_LABEL = 80;             // a day's label longer than this is cut
const UPF_MAX_PLANS = 30;             // stored plans per member
const UPF_MAX_TOTAL = 1024 * 1024;    // bytes of JSON across all stored plans: keeps the single settings doc small
const UPF_ACCENTS = ['var(--clay)', 'var(--sage)', 'var(--gold)'];

// Plain text only: drops control characters, zero-width and bidi controls (RLO and friends), the BOM and soft hyphens,
// collapses whitespace, and cuts at `max` characters (by code point, so no surrogate is split).
function upfClean(s, max) {
  const t = String(s == null ? '' : s)
    .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffd]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const a = Array.from(t);
  return a.length > max ? a.slice(0, max).join('').trim() : t;
}
// 64 bits (two 32-bit hashes) so a collision cannot swallow a different plan as "already added".
function upfHash(str) {
  let a = 5381, b = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    a = ((a << 5) + a + c) | 0;
    b = Math.imul(b ^ c, 0x01000193);
  }
  return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
}
const upfDash = (s) => String(s).replace(/[–—]/g, '-');
const upfPlanHash = (p) => upfHash(String(p.title).toLowerCase() + '\n' + (p.days || []).map(d => d.ref).join('|'));
// a palette colour chosen from the TITLE, never from the file
const upfAccentFor = (title) => UPF_ACCENTS[parseInt(upfHash(String(title)).split('.')[0], 36) % UPF_ACCENTS.length];

function upfBaseTitle(name) {
  return upfClean(String(name || '').replace(/^.*[\\/]/, '').replace(/\.(txt|md|markdown|json|csv|tsv)$/i, '').replace(/[-_]+/g, ' '), 80) || 'My reading plan';
}

// ── CSV / TSV (a plan tool's export: day or date, reference, maybe a title). Pure: the reference column is chosen by SHAPE,
// never by asking window.Bible, so this stays testable. ──
const UPF_NOTBOOK = /^(?:day|week|month|date|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\b/i;
const UPF_REF_RX = /^(?:[1-3]\s*)?[A-Za-z][A-Za-z.]*(?:\s+(?:of\s+)?[A-Za-z][A-Za-z.]*){0,2}\s+\d{1,3}(?:\s*:\s*\d{1,3})?(?:\s*-\s*(?:[1-3]\s*)?(?:[A-Za-z][A-Za-z.]*\s+)?\d{1,3}(?:\s*:\s*\d{1,3})?)?(?:\s*,\s*\d{1,3}(?:\s*:\s*\d{1,3})?(?:\s*-\s*\d{1,3})?)*$/;
const UPF_DAYLIKE_RX = /^(?:day\s*)?\d{1,3}$|^\d{4}-\d{2}-\d{2}$|^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/i;
const UPF_HEADER_RX = /^(?:day|date|reference|ref|passage|reading|readings|title|label|scripture|verse|verses|chapter|description|notes?|week|#|no\.?)$/i;
const UPF_MAX_CSV_ROWS = 2000;      // rows tokenised at most: a CSV past this is "too many days" long before 256 KB is spent
const upfIsRef = (c) => c.length > 0 && c.length <= 60 && UPF_REF_RX.test(upfDash(c)) && !UPF_NOTBOOK.test(c);

// quote-aware tokeniser: "a, b" is one field, "" inside quotes is a quote. Stops (tooMany) past UPF_MAX_CSV_ROWS rows.
function upfCsvRows(src, delim) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"' && cell === '') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); cell = ''; if (row.some(x => x.trim())) rows.push(row); row = []; if (rows.length > UPF_MAX_CSV_ROWS) return { rows, tooMany: true }; }
    else cell += c;
  }
  row.push(cell); if (row.some(x => x.trim())) rows.push(row);
  return { rows, tooMany: rows.length > UPF_MAX_CSV_ROWS };
}
// -> null (not a CSV plan) | {tooMany:true} | {days, skipped}.   explicit = the file is .csv/.tsv; otherwise (a .txt/.md) the shape must be convincing.
function upfParseCsv(src, ext, explicit) {
  const sample = src.split('\n').filter(l => l.trim()).slice(0, 30).join('\n');
  const n = (ch) => sample.split(ch).length - 1;
  const tabs = n('\t'), commas = n(','), semis = n(';');
  let delim = null;
  if (ext === 'tsv' && tabs) delim = '\t';
  else if (tabs && tabs >= commas) delim = '\t';
  else if (commas) delim = ',';
  else if (semis) delim = ';';
  if (!delim && explicit) delim = ',';        // a one-column .csv: just the references
  if (!delim) return null;
  const tk = upfCsvRows(src, delim);
  if (tk.tooMany) return { tooMany: true };
  let rows = tk.rows.map(r => r.map(c => upfClean(c, 200)));
  if (rows.length < (explicit ? 1 : 2)) return null;
  // a header row: no reference-shaped cell, at least one header word
  if (!rows[0].some(upfIsRef) && rows[0].some(c => UPF_HEADER_RX.test(c))) rows = rows.slice(1);
  if (!rows.length) return null;
  const width = Math.max(...rows.map(r => r.length));
  if (!explicit && rows.filter(r => r.length >= 2).length < rows.length * 0.8) return null;
  // the reference column = the one whose cells most look like references (leftmost wins a tie)
  let col = -1, best = 0;
  for (let c = 0; c < width; c++) { const k = rows.filter(r => upfIsRef(r[c] || '')).length; if (k > best) { best = k; col = c; } }
  if (col < 0 || best < rows.length * 0.5) return null;
  const nonEmpty = (c) => rows.filter(r => (r[c] || '') !== '');
  const dayCol = (c) => c !== col && nonEmpty(c).length > 0 && nonEmpty(c).every(r => UPF_DAYLIKE_RX.test(r[c]));
  const labCols = [];
  for (let c = 0; c < width; c++) if (c !== col && !dayCol(c) && nonEmpty(c).some(r => !upfIsRef(r[c]))) labCols.push(c);
  if (!explicit) {
    // a plain list like "Genesis 1-2, 4" is two columns too, but it has no day column BEFORE the reference and no title column
    const dayBefore = Array.from({ length: col }, (_, c) => c).some(dayCol);
    if (!dayBefore && !labCols.length) return null;
  }
  const days = []; let skipped = 0;
  for (const r of rows) {
    const ref = upfClean(upfDash(r[col] || ''), UPF_MAX_REF);
    if (!upfIsRef(ref)) { skipped++; continue; }
    if (days.length >= UPF_MAX_DAYS) return { tooMany: true };       // capped while building, not after
    const lc = labCols.find(c => (r[c] || '') !== '' && !upfIsRef(r[c]));
    days.push({ ref, label: lc != null ? upfClean(r[lc], UPF_MAX_LABEL) : ref });
  }
  return { days, skipped };
}

// text -> {ok:true, plan, warnings} | {ok:false, reason}.  reason: 'too-big' | 'unreadable' | 'no-readings' | 'too-many-days'
// `plan` has NO id: the app mints one when it is stored (upfAddMyPlan).
function upfParsePlan(name, text) {
  if (typeof text !== 'string') return { ok: false, reason: 'unreadable' };
  if (text.length > UPF_MAX_BYTES) return { ok: false, reason: 'too-big' };       // second guard: the file size is refused before the read
  let src = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  if (!src.trim()) return { ok: false, reason: 'no-readings' };
  // binary: a NUL, or a noticeable share of other control characters / replacement characters
  if (src.indexOf('\u0000') >= 0) return { ok: false, reason: 'unreadable' };
  const bad = (src.match(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\ufffd]/g) || []).length;
  if (bad > 8 && bad / src.length > 0.02) return { ok: false, reason: 'unreadable' };
  const ext = (/\.([a-z0-9]+)$/i.exec(String(name || '')) || [])[1];
  const extL = (ext || '').toLowerCase();
  // JSON: a .json file, or ANY file whose content opens with `{` and really is our JSON. A .txt/.md that merely starts with `{` and is not
  // plan JSON falls through to the text readers below instead of being refused.
  let jsonObj = null;
  if (extL === 'json' || /^\s*\{/.test(src)) { try { jsonObj = JSON.parse(src); } catch (e) { jsonObj = null; } }
  const isPlanJson = !!jsonObj && typeof jsonObj === 'object' && !Array.isArray(jsonObj) && jsonObj['trinityone-plan'] === 1 && Array.isArray(jsonObj.days);
  if (extL === 'json' && !isPlanJson) return { ok: false, reason: 'unreadable' };
  const isJson = isPlanJson;
  let meta, days, warnings = [];

  if (isJson) {
    const o = jsonObj;
    if (o.days.length > UPF_MAX_DAYS) return { ok: false, reason: 'too-many-days' };
    const raw = [];
    let skipped = 0;
    o.days.forEach((x) => {
      const ref = upfClean(upfDash(typeof x === 'string' ? x : (x && typeof x === 'object' && typeof x.ref === 'string' ? x.ref : '')), UPF_MAX_REF);
      if (!ref) { skipped++; return; }
      const lab = x && typeof x === 'object' && typeof x.label === 'string' ? upfClean(x.label, UPF_MAX_LABEL) : '';
      raw.push({ ref, label: lab || ref });
    });
    if (skipped) warnings.push(skipped + ' empty day' + (skipped === 1 ? '' : 's') + ' skipped');
    days = raw;
    meta = {
      title: upfClean(o.title, 80) || upfBaseTitle(name),
      sub: typeof o.sub === 'string' ? upfClean(o.sub, 120) : '',
      tag: (typeof o.tag === 'string' && upfClean(o.tag, 24)) || 'Custom',
      blurb: typeof o.blurb === 'string' ? upfClean(o.blurb, 500) : '',
    };
  } else {
    const lines = src.split('\n').map(s => s.slice(0, 1000).trim()).filter(Boolean);
    let title = upfBaseTitle(name);
    if (lines[0] && /^#+\s+/.test(lines[0])) title = upfClean(lines[0].replace(/^#+\s*/, '').replace(/\s*[—–-]\s*Weekly Plan$/i, ''), 80) || title;
    const dayRx = /^#{2,3}\s+Day\s+(\d+)\s*[—–-]\s*(.+)/i;
    const readRx = /^\*\*Read:\s*(.+?)\*\*/;
    const rich = [];
    for (let i = 0; i < lines.length; i++) {
      const dm = dayRx.exec(lines[i]);
      if (!dm) continue;
      const rm = i + 1 < lines.length ? readRx.exec(lines[i + 1]) : null;
      const ref = rm ? upfClean(upfDash(rm[1]), UPF_MAX_REF) : '';
      if (ref) rich.push({ ref, label: upfClean(dm[2], UPF_MAX_LABEL) || ref });
      if (rich.length > UPF_MAX_DAYS) return { ok: false, reason: 'too-many-days' };
    }
    let sub = '', tag = 'Custom', blurb = '';
    const csvExplicit = extL === 'csv' || extL === 'tsv';
    // the steward template wins; then a CSV (explicit by extension, or a .txt/.md whose shape is convincing); then one reference per line
    const csv = rich.length ? null : upfParseCsv(src, extL, csvExplicit);
    if (csv && csv.tooMany) return { ok: false, reason: 'too-many-days' };
    if (csvExplicit && !rich.length && !csv) return { ok: false, reason: 'no-readings' };
    if (csv) {
      days = csv.days;
      title = upfBaseTitle(name);
      if (csv.skipped) warnings.push(csv.skipped + ' row' + (csv.skipped === 1 ? '' : 's') + ' without a reading skipped');
    } else if (rich.length) {
      days = rich;
      const subLine = lines.find(l => /^#{2,3}\s+Series\s+/i.test(l));
      if (subLine) { sub = upfClean(subLine.replace(/^#+\s*/, ''), 120); const tm = /of\s+"([^"]+)"/.exec(subLine); if (tm) tag = upfClean(tm[1], 24) || 'Custom'; }
      const bl = lines.find(l => /^\*[^*]/.test(l) && l.endsWith('*'));
      if (bl) blurb = upfClean(bl.replace(/^\*|\*$/g, ''), 500);
    } else {
      // one reference per line (headings and *blurb* lines are not readings)
      const bare = lines.filter(l => !/^#/.test(l) && !/^\*[^*]/.test(l));
      days = [];
      for (const l of bare) {
        const ref = upfClean(upfDash(l), UPF_MAX_REF);
        if (!ref) continue;
        if (days.length >= UPF_MAX_DAYS) return { ok: false, reason: 'too-many-days' };   // capped while building, not after
        days.push({ ref, label: ref });
      }
      const bl = lines.find(l => /^\*[^*]/.test(l) && l.endsWith('*'));
      if (bl) blurb = upfClean(bl.replace(/^\*|\*$/g, ''), 500);
    }
    meta = { title, sub, tag, blurb };
  }

  if (days.length > UPF_MAX_DAYS) return { ok: false, reason: 'too-many-days' };
  if (!days.length) return { ok: false, reason: 'no-readings' };
  const out = days.map((d, i) => ({ d: i + 1, ref: d.ref, label: d.label || d.ref }));   // renumbered 1..n: the file's own numbers are ignored
  const plan = { title: meta.title, sub: meta.sub || (out.length + (out.length === 1 ? ' day' : ' days')), tag: meta.tag, accent: upfAccentFor(meta.title), blurb: meta.blurb, days: out, len: out.length };
  return { ok: true, plan, warnings };
}

// how many readings the ACTIVE translation cannot open (a warning at the preview; never a rejection)
function upfUnresolved(plan, B) {
  if (!B || !B.parseRef || !B.books) return 0;
  let books; try { books = B.books(); } catch (e) { return 0; }
  return (plan.days || []).filter((d) => { let at = null; try { at = B.parseRef(d.ref); } catch (e) {} return !at || !books.includes(at.book); }).length;
}

// ── storage: MD.settings key `myPlans` (device-only, rides the member backup; never relayed) ──
// `S` is anything with get(key, fallback) / set(key, value) — MD.settings in the app.
function upfAddMyPlan(S, plan, now, rnd) {
  const prev = S.get('myPlans', []);
  const list = Array.isArray(prev) ? prev.filter(p => p && typeof p === 'object') : [];
  if (list.length >= UPF_MAX_PLANS) return { ok: false, reason: 'full' };
  // rebuilt from scratch: nothing the caller (or an edited title) carries survives except the whitelisted text
  const days = (Array.isArray(plan && plan.days) ? plan.days : []).slice(0, UPF_MAX_DAYS)
    .map((x, i) => ({ d: i + 1, ref: upfClean(x && x.ref, UPF_MAX_REF), label: upfClean(x && x.label, UPF_MAX_LABEL) })).filter(x => x.ref);
  if (!days.length) return { ok: false, reason: 'no-readings' };
  days.forEach(x => { if (!x.label) x.label = x.ref; });
  const title = upfClean(plan.title, 80) || 'My reading plan';
  const stored = {
    id: 'mine-' + (now == null ? Date.now() : now).toString(36) + (rnd || Math.random().toString(36).slice(2, 8)),
    title, sub: upfClean(plan.sub, 120) || (days.length + (days.length === 1 ? ' day' : ' days')), tag: upfClean(plan.tag, 24) || 'Custom',
    accent: UPF_ACCENTS.includes(plan.accent) ? plan.accent : upfAccentFor(title),
    blurb: upfClean(plan.blurb, 500), days, len: days.length,
  };
  if (list.some(p => upfPlanHash(p) === upfPlanHash(stored))) return { ok: false, reason: 'already' };
  const next = [...list, stored];
  if (JSON.stringify(next).length > UPF_MAX_TOTAL) return { ok: false, reason: 'full' };
  S.set('myPlans', next);
  S.set('plansFollowed', [...new Set([...(S.get('plansFollowed', []) || []), stored.id])]);
  return { ok: true, plan: stored };
}
// A REAL delete: the plan, its follow, its progress and its last-read stamp. Only a plan this member added —
// a church plan or built-in id is refused, so this cannot be used to wipe someone else's progress.
function upfDeleteMyPlan(S, id) {
  const list = S.get('myPlans', []) || [];
  if (!list.some(p => p && p.id === id)) return false;
  S.set('myPlans', list.filter(p => p && p.id !== id));
  S.set('plansFollowed', (S.get('plansFollowed', []) || []).filter(x => x !== id));
  const pr = { ...(S.get('plans', {}) || {}) }; delete pr[id]; S.set('plans', pr);
  const pl = { ...(S.get('plansLast', {}) || {}) }; delete pl[id]; S.set('plansLast', pl);
  return true;
}

function upfReasonText(reason) {
  if (reason === 'too-big') return ['That file is too big', 'A reading plan file is a few kilobytes. This one is over 256 KB, so nothing was added.'];
  if (reason === 'too-many-days') return ['Too many days', 'A plan can have up to ' + UPF_MAX_DAYS + ' days. Nothing was added.'];
  if (reason === 'no-readings') return ['No readings found in this file', 'Each line should be a Bible reference, such as John 3 or Psalm 23:1-6. Nothing was added.'];
  if (reason === 'already') return ['Already added', 'You already have a plan with these readings.'];
  if (reason === 'full') return ['You have a lot of plans already', 'Delete one you no longer need, then try again.'];
  return ['TrinityOne can’t read that file', 'It isn’t a reading plan TrinityOne understands. Nothing was added.'];
}

// ── the preview / confirm / error sheet. Presentational: AddFromFile holds the state. ──
function UpfAddSheet({ state, onTitle, onConfirm, onClose }) {
  const open = !!state;
  const s = state || {};
  const pl = s.plan;
  const days = pl ? pl.days : [];
  const btn = (primary) => ({ width: '100%', padding: 14, borderRadius: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 15,
    border: primary ? 'none' : '1px solid var(--line)', background: primary ? 'var(--clay)' : 'var(--surface)', color: primary ? 'var(--on-clay)' : 'var(--ink-2)' });
  let body = null;
  if (pl) {
    const sample = days.length > 4 ? [days[0], days[1], days[2], null, days[days.length - 1]] : days;
    body = (
      <div data-upf-preview="" style={{ padding: '6px 4px 4px' }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 21, fontWeight: 700, lineHeight: 1.2, marginBottom: 10 }}>Add this reading plan?</div>
        <input data-upf-title="" value={pl.title} maxLength={80} aria-label="Plan name" onChange={(e) => onTitle && onTitle(e.target.value)}
          style={{ width: '100%', boxSizing: 'border-box', padding: '11px 13px', borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 600 }} />
        <div data-upf-count="" style={{ fontSize: 14, fontWeight: 700, color: 'var(--clay)', margin: '10px 0 6px' }}>{days.length} {days.length === 1 ? 'day' : 'days'}</div>
        <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>
          {sample.map((d, i) => d ? <div key={i}>Day {d.d} · {d.ref}</div> : <div key={i}>…</div>)}
        </div>
        {s.unresolved ? <div data-upf-warn="" style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 8 }}>{s.unresolved} {s.unresolved === 1 ? 'reading isn’t' : 'readings aren’t'} in this Bible translation, so {s.unresolved === 1 ? 'it' : 'they'} won’t open.</div> : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 16 }}>
          <button data-upf-confirm="" onClick={() => onConfirm && onConfirm()} style={btn(true)}>Add to My Plans</button>
          <button data-upf-cancel="" onClick={() => onClose && onClose()} style={btn(false)}>Cancel</button>
        </div>
      </div>
    );
  } else if (state) {
    const t = upfReasonText(s.reason);
    body = (
      <div data-upf-error="" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', padding: '6px 4px 4px' }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 21, fontWeight: 700, lineHeight: 1.2 }}>{t[0]}</div>
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '8px 0 18px' }}>{t[1]}</p>
        <button onClick={() => onClose && onClose()} style={btn(true)}>OK</button>
      </div>
    );
  }
  return <BottomSheet open={open} onClose={onClose} maxHeight="82%" z={70}>{body}</BottomSheet>;
}

// "Delete this plan?" — a delete discards its progress, so it asks.
function UpfDeleteSheet({ plan, onConfirm, onClose }) {
  const b = (primary) => ({ width: '100%', padding: 14, borderRadius: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 15,
    border: primary ? 'none' : '1px solid var(--line)', background: primary ? 'var(--clay)' : 'var(--surface)', color: primary ? 'var(--on-clay)' : 'var(--ink-2)' });
  return (
    <BottomSheet open={!!plan} onClose={onClose} z={70}>
      {plan ? (
        <div data-upf-delete="" style={{ textAlign: 'center', padding: '6px 4px 4px' }}>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 21, fontWeight: 700 }}>Delete this plan?</div>
          <div style={{ fontFamily: 'var(--font-read)', fontSize: 17, fontWeight: 600, margin: '8px 0 0', overflowWrap: 'anywhere' }}>{plan.title}</div>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '8px 0 18px' }}>It will be removed from this phone along with the days you have marked done.</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            <button data-upf-delete-confirm="" onClick={() => onConfirm && onConfirm(plan)} style={b(true)}>Delete plan</button>
            <button onClick={() => onClose && onClose()} style={b(false)}>Keep it</button>
          </div>
        </div>
      ) : null}
    </BottomSheet>
  );
}

// Several files at once: each is listed as a plan (title + days) or as a refusal (file name + why). No title editing here.
function UpfBatchSheet({ state, onConfirm, onClose }) {
  const open = !!state;
  const items = (state && state.batch) || [];
  const good = items.filter(x => x.plan), bad = items.filter(x => !x.plan);
  const btn = (primary) => ({ width: '100%', padding: 14, borderRadius: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 15,
    border: primary ? 'none' : '1px solid var(--line)', background: primary ? 'var(--clay)' : 'var(--surface)', color: primary ? 'var(--on-clay)' : 'var(--ink-2)' });
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="82%" z={70}>
      {state ? (
        <div data-upf-batch="" style={{ padding: '6px 4px 4px' }}>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 21, fontWeight: 700, lineHeight: 1.2, marginBottom: 10 }}>{good.length ? 'Add ' + good.length + (good.length === 1 ? ' reading plan?' : ' reading plans?') : 'No reading plans found'}</div>
          {good.map((x, i) => (
            <div key={'g' + i} data-upf-batch-good="" style={{ padding: '8px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
              <div style={{ fontWeight: 700, fontSize: 15, overflowWrap: 'anywhere' }}>{x.plan.title}</div>
              <div style={{ fontSize: 13, color: 'var(--clay)', fontWeight: 600 }}>{x.plan.days.length} {x.plan.days.length === 1 ? 'day' : 'days'}</div>
            </div>
          ))}
          {bad.length ? <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-3)', margin: '12px 0 4px' }}>Couldn{'’'}t add</div> : null}
          {bad.map((x, i) => (
            <div key={'b' + i} data-upf-batch-bad="" style={{ padding: '6px 0', fontSize: 13.5, color: 'var(--ink-2)', overflowWrap: 'anywhere' }}>{x.name} · {upfReasonText(x.reason)[0]}</div>
          ))}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 16 }}>
            {good.length ? <button data-upf-batch-confirm="" onClick={() => onConfirm && onConfirm(good)} style={btn(true)}>{'Add ' + good.length + (good.length === 1 ? ' plan' : ' plans')}</button> : null}
            <button data-upf-cancel="" onClick={() => onClose && onClose()} style={btn(!good.length)}>{good.length ? 'Cancel' : 'OK'}</button>
          </div>
        </div>
      ) : null}
    </BottomSheet>
  );
}

const UPF_MAX_FILES = 50;      // files read from one pick: more than a member can store anyway
// -> Promise<{ok:true,text}|{ok:false,reason}>. The size is refused BEFORE the file is read.
function upfReadFile(f) {
  return new Promise((res) => {
    if (!f) { res({ ok: false, reason: 'unreadable' }); return; }
    if (f.size > UPF_MAX_BYTES) { res({ ok: false, reason: 'too-big' }); return; }
    const r = new FileReader();
    r.onload = () => res({ ok: true, text: String(r.result == null ? '' : r.result) });
    r.onerror = () => res({ ok: false, reason: 'unreadable' });
    r.readAsText(f);
  });
}

// The floating "+" (bottom-left, above the tab bar), the hidden multi-file input and the sheets. `onAdded(plans)` runs after plans are stored.
// Rendered by PlansScreen OUTSIDE its scroller, only on the Browse tab, so it floats instead of scrolling away.
function UpfAddFromFile({ ctx, onAdded }) {
  const [st, setSt] = React.useState(null);     // null | {reason} | {plan, warnings, unresolved} | {batch:[{name, plan?|reason?}]}
  const inputRef = React.useRef(null);
  const pick = (e) => {
    const list = e.target && e.target.files ? Array.prototype.slice.call(e.target.files, 0, UPF_MAX_FILES) : [];
    if (e.target) e.target.value = '';           // so the same file can be picked again
    if (!list.length) return;
    Promise.all(list.map(upfReadFile)).then((reads) => {
      const items = reads.map((rd, i) => {
        const name = upfClean(list[i] && list[i].name, 60) || 'file';
        if (!rd.ok) return { name, reason: rd.reason };
        const res = upfParsePlan(list[i].name, rd.text);
        return res.ok ? { name, plan: res.plan, warnings: res.warnings } : { name, reason: res.reason };
      });
      if (items.length === 1) {                  // ONE file: the preview with an editable name
        const it = items[0];
        setSt(it.plan ? { plan: it.plan, warnings: it.warnings, unresolved: upfUnresolved(it.plan, window.Bible) } : { reason: it.reason });
      } else setSt({ batch: items });
    });
  };
  const confirm = () => {
    const res = ctx.addMyPlan(st.plan);
    if (!res || !res.ok) { setSt({ reason: (res && res.reason) || 'unreadable' }); return; }
    setSt(null);
    ctx.toast && ctx.toast('Added “' + res.plan.title + '” to My Plans');
    onAdded && onAdded([res.plan]);
  };
  const confirmBatch = (good) => {
    const added = []; let skipped = 0, full = false, lastReason = null;
    for (let i = 0; i < good.length; i++) {
      if (full) { skipped++; continue; }                                 // the cap is hit: stop adding, count the rest
      const res = ctx.addMyPlan(good[i].plan);
      if (res && res.ok) added.push(res.plan);
      else { skipped++; lastReason = (res && res.reason) || 'unreadable'; if (lastReason === 'full') full = true; }
    }
    if (!added.length) { setSt({ reason: lastReason || 'unreadable' }); return; }
    setSt(null);
    ctx.toast && ctx.toast('Added ' + added.length + (added.length === 1 ? ' plan' : ' plans') + (skipped ? ', ' + skipped + ' skipped' + (full ? ' — you have a lot of plans' : '') : ''));
    onAdded && onAdded(added);
  };
  return (
    <React.Fragment>
      <button onClick={() => inputRef.current && inputRef.current.click()} data-plan-from-file="" aria-label="Add a reading plan from a file" title="Add a reading plan from a file" style={{
        position: 'absolute', right: 'calc(16px + env(safe-area-inset-right, 0px))', zIndex: 24,
        bottom: 'max(calc(max(12px, env(safe-area-inset-bottom)) + 74px), var(--trinity-player-h, 0px))',   // above the 66px tab bar + 8px gap, and above the mini-player
        width: 56, height: 56, borderRadius: 999, border: 'none', background: 'var(--clay)', color: 'var(--on-clay, #fff)', cursor: 'pointer',
        boxShadow: '0 4px 16px rgba(0,0,0,.22)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="plus" size={24} color="currentColor" />
      </button>
      <input ref={inputRef} data-plan-file-input="" type="file" multiple accept=".md,.markdown,.txt,.json,.csv,.tsv,text/plain,text/markdown,application/json,text/csv,text/tab-separated-values" onChange={pick} style={{ display: 'none' }} />
      <UpfAddSheet state={st && !st.batch ? st : null} onClose={() => setSt(null)} onConfirm={confirm}
        onTitle={(v) => setSt(cur => (cur && cur.plan ? { ...cur, plan: { ...cur.plan, title: v } } : cur))} />
      <UpfBatchSheet state={st && st.batch ? st : null} onClose={() => setSt(null)} onConfirm={confirmBatch} />
    </React.Fragment>
  );
}

Object.assign(window, { upfParsePlan, upfAddMyPlan, upfDeleteMyPlan, UpfAddFromFile, UpfDeleteSheet });
