// IMPORT MAP — turns a church-software people export (CSV) into the rows SetupAccountsModal understands.
// Pure and DOM-free so a test can lift and run it. Classic script: wrapped in an IIFE so it adds ONE global
// (window.ImportMap) and cannot collide with another app/*.jsx name.
//
//   ImportMap.parse(csvText, presetOrMapping, opts?) -> { rows: [{ name, isChild, about, safeguardChecked }],
//     info: { childColumn, safeguardColumn, nameFound, unmatchedHeaders, rowsDropped } }
//
// With NO preset (or an unknown one) it behaves exactly like parseAccountsCsv in stew-dashboard.jsx (bare
// names, or a header with a literal name/child column) — same delimiter sniff, same quoted-field rules.
//
// THE MARK IS THE STEWARD'S: `isChild` here is only a PRE-TICK. Nothing in this file decides who is a child;
// the modal shows every row and the steward confirms. A date of birth, when a preset reads one, is reduced to
// a boolean on the spot and is never put in the output (rows carry no dob field, info carries no date).
//
// Preset shape: see reference/SPEC-DATA-IMPORT-PHASE1-2026-12-16.md. Real presets come from
// app/import-presets.jsx (window.IMPORT_PRESETS); FALLBACK_PRESETS exists so this works standalone.
(function () {
  const YES = ['yes', 'y', 'true', '1', 'x', '✓'];
  const NAME_COLS = ['name', 'first name', 'full name', 'member', 'person'];
  const CHILD_COLS = ['child', 'minor', 'young person', 'youth'];

  function sniffDelim(first) { return first.split(';').length > first.split(',').length ? ';' : ','; }
  function makeSplit(delim) {
    return (line) => {
      const out = []; let cur = '', q = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
        else if (c === '"') q = true;
        else if (c === delim) { out.push(cur); cur = ''; }
        else cur += c;
      }
      out.push(cur);
      return out.map(s => s.trim());
    };
  }
  const low = (s) => String(s == null ? '' : s).trim().toLowerCase();

  // age < 18 on `now`, from a free-text date. ISO y-m-d is unambiguous; d/m/y vs m/d/y is decided by a part
  // over 12, and when it is genuinely ambiguous BOTH readings are tried and the row is pre-ticked if EITHER
  // is under 18 (a missed child is silent, a wrong pre-tick is one tap for the steward). Unreadable -> false.
  // readDob: null when the text is not a readable calendar date (empty is NOT counted here, the caller
  // checks that); otherwise true/false = under 18.
  function readDob(raw, now) {
    const s = String(raw || '').trim();
    if (!s) return false;
    const cands = [];
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) cands.push([+m[1], +m[2], +m[3]]);
    else {
      m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
      if (!m) return null;
      let y = +m[3]; if (m[3].length === 2) y += (y > (now.getFullYear() % 100) ? 1900 : 2000);
      const a = +m[1], b = +m[2];
      if (a > 12 && b <= 12) cands.push([y, b, a]);       // d/m/y
      else if (b > 12 && a <= 12) cands.push([y, a, b]);  // m/d/y
      else if (a <= 12 && b <= 12) { cands.push([y, b, a]); cands.push([y, a, b]); }
    }
    let readable = false;
    const under = cands.some(([y, mo, d]) => {
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900) return false;
      const born = new Date(y, mo - 1, d);
      if (born.getMonth() !== mo - 1) return false;          // 31 Feb etc.
      readable = true;
      if (born.getTime() > now.getTime()) return false;      // a future date is not a child, it is bad data
      let age = now.getFullYear() - y;
      if (now.getMonth() < mo - 1 || (now.getMonth() === mo - 1 && now.getDate() < d)) age--;
      return age < 18;
    });
    return readable ? under : null;
  }
  function underEighteen(raw, now) { return readDob(raw, now) === true; }

  // ── FIELD MAPPING (column-remap step) ──────────────────────────────────────────────────────────────────
  // A mapping is the preset shape minus id/label: { name:{combine:[..]}|{column}, child:{column,yes}|
  // {fromRole,childRoles}|{fromDob}|null, about:{column}|null, safeguard:{column,yes}|null }. A preset RESOLVES
  // to its initial mapping; the steward can override any column in the modal and parse() is re-run on the result.
  // resolveMapping(x) -> a clean mapping, or null when x is not usable (no preset / unknown / no name rule).
  function resolveMapping(x) {
    if (!x || typeof x !== 'object' || !x.name || !(Array.isArray(x.name.combine) || x.name.column)) return null;
    return { name: x.name, child: x.child || null, about: x.about || null, safeguard: x.safeguard || null };
  }
  // the file's real header row, as written (what the remap <select>s are populated from)
  function headers(csvText) {
    const first = String(csvText || '').split(/\r?\n/).find(l => l.trim());
    return first ? makeSplit(sniffDelim(first))(first).filter(Boolean) : [];
  }
  const ROLE_DEFAULTS = ['child', 'son', 'daughter', 'dependent'];
  // mapping -> the flat per-role choices the editor shows, each resolved to a header AS WRITTEN IN THE FILE ('' = ignore / not in file)
  function toFlat(mapping, heads) {
    const m = resolveMapping(mapping), hs = heads || [];
    const real = (col) => { const h = hs.find(x => low(x) === low(col)); return h || ''; };
    const flat = { first: '', last: '', flag: '', role: '', dob: '', about: '' };
    if (!m) return flat;
    const nm = Array.isArray(m.name.combine) ? m.name.combine : [m.name.column];
    flat.first = real(nm[0]); flat.last = nm[1] ? real(nm[1]) : '';
    if (m.child) {
      if (m.child.column) flat.flag = real(m.child.column);
      else if (m.child.fromRole) flat.role = real(m.child.fromRole);
      else if (m.child.fromDob) flat.dob = real(m.child.fromDob);
    }
    if (m.about && m.about.column) flat.about = real(m.about.column);
    return flat;
  }
  // flat editor choices -> a mapping. `base` (the preset's own mapping) lends the parts the editor does not edit:
  // the value lists (which cells mean yes / child) and the safeguarding column. Name is ALWAYS a combine array, so a
  // mapping with no name chosen reads nothing and says so (nameFound false) rather than falling back to guessing.
  function fromFlat(flat, base) {
    const f = flat || {}, b = resolveMapping(base) || {};
    const m = { name: { combine: [f.first, f.last].filter(Boolean) }, child: null, about: f.about ? { column: f.about } : null, safeguard: b.safeguard || null };
    if (f.flag) m.child = { column: f.flag, yes: (b.child && b.child.column && b.child.yes) || YES };
    else if (f.role) m.child = { fromRole: f.role, childRoles: (b.child && b.child.childRoles) || ROLE_DEFAULTS };
    else if (f.dob) m.child = { fromDob: f.dob };
    return m;
  }

  function parse(csvText, presetOrMapping, opts) {
    const preset = resolveMapping(presetOrMapping);
    const info = { childColumn: false, safeguardColumn: false, nameFound: false, unmatchedHeaders: [], rowsDropped: 0, dobColumn: false, dobUnreadable: 0, dobPreticked: 0 };
    const now = (opts && opts.now instanceof Date) ? opts.now : new Date();
    const lines = String(csvText || '').split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) return { rows: [], info };
    const split = makeSplit(sniffDelim(lines[0]));
    const mk = (name, isChild, about, sg) => ({ name, isChild: !!isChild, about: about || '', safeguardChecked: !!sg });
    const headRaw = split(lines[0]);
    const head = headRaw.map(low);
    const usable = preset && typeof preset === 'object' && preset.name && (Array.isArray(preset.name.combine) || preset.name.column);

    if (!usable) {
      // today's parseAccountsCsv, to the letter
      const nameAt = head.findIndex(h => NAME_COLS.includes(h));
      if (nameAt === -1) {
        const rows = lines.map(l => split(l)[0] || '').filter(Boolean).map(n => mk(n, false));
        info.rowsDropped = lines.length - rows.length;
        return { rows, info };
      }
      info.nameFound = true;
      const childAt = head.findIndex(h => CHILD_COLS.includes(h));
      info.childColumn = childAt !== -1;
      info.unmatchedHeaders = headRaw.filter((h, i) => i !== nameAt && i !== childAt && h);
      const body = lines.slice(1).map(l => split(l));
      const rows = body.map(f => mk(f[nameAt] || '', childAt !== -1 && YES.includes(low(f[childAt])))).filter(r => r.name);
      info.rowsDropped = body.length - rows.length;
      return { rows, info };
    }

    const idx = (col) => (col ? head.indexOf(low(col)) : -1);
    const nameCols = (Array.isArray(preset.name.combine) ? preset.name.combine : [preset.name.column]).map(idx).filter(i => i !== -1);
    const used = new Set(nameCols);
    info.nameFound = nameCols.length > 0;
    if (!info.nameFound) {
      info.unmatchedHeaders = headRaw.filter(Boolean);
      return { rows: [], info };
    }
    // child hint: exactly one mode
    const c = preset.child || null;
    let childFn = null;
    if (c) {
      if (c.column) {
        const at = idx(c.column);
        if (at !== -1) { info.childColumn = true; used.add(at); const yes = (c.yes || YES).map(low); childFn = (f) => yes.includes(low(f[at])); }
      } else if (c.fromRole) {
        const at = idx(c.fromRole);
        if (at !== -1) { info.childColumn = true; used.add(at); const roles = (c.childRoles || []).map(low); childFn = (f) => roles.includes(low(f[at])); }
      } else if (c.fromDob) {
        const at = idx(c.fromDob);
        if (at !== -1) {
          info.childColumn = true; info.dobColumn = true; used.add(at);
          childFn = (f) => {
            const v = readDob(f[at], now);
            if (v === null) { info.dobUnreadable++; return false; }
            return v;
          };
        }
      }
    }
    const aboutAt = preset.about && preset.about.column ? idx(preset.about.column) : -1;
    if (aboutAt !== -1) used.add(aboutAt);
    const sgAt = preset.safeguard && preset.safeguard.column ? idx(preset.safeguard.column) : -1;
    if (sgAt !== -1) { info.safeguardColumn = true; used.add(sgAt); }
    const sgYes = ((preset.safeguard && preset.safeguard.yes) || YES).map(low);
    info.unmatchedHeaders = headRaw.filter((h, i) => h && !used.has(i));
    const body = lines.slice(1).map(l => split(l));
    const rows = body.map(f => { const nm = nameCols.map(i => f[i] || '').filter(Boolean).join(' '); return mk(
      nm,
      childFn && nm ? childFn(f) : false,   // a nameless row is dropped below, so its date is not counted
      aboutAt !== -1 ? (f[aboutAt] || '') : '',
      sgAt !== -1 && sgYes.includes(low(f[sgAt])),
    ); }).filter(r => r.name);
    if (info.dobColumn) info.dobPreticked = rows.filter(r => r.isChild).length;
    info.rowsDropped = body.length - rows.length;
    return { rows, info };
  }

  // Inline so the importer works before / without app/import-presets.jsx. Headers are the most-documented
  // names for each vendor and are UNVERIFIED against a live export; the real, researched set is IMPORT_PRESETS.
  const FALLBACK_PRESETS = [
    { id: 'churchsuite', label: 'ChurchSuite', name: { combine: ['First Name', 'Last Name'] }, child: { fromDob: 'Date of Birth' } },
    { id: 'planningcenter', label: 'Planning Center', name: { combine: ['First Name', 'Last Name'] }, child: { column: 'Child', yes: ['yes', 'y', 'true', '1', 'x'] }, about: { column: 'Notes' }, safeguard: { column: 'Background Check', yes: ['yes', 'cleared', 'passed', 'true', '1'] } },
  ];

  window.ImportMap = { parse, resolveMapping, headers, toFlat, fromFlat, FALLBACK_PRESETS, underEighteen };
})();
