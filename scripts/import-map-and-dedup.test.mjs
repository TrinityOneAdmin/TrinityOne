// DATA IMPORT, PHASE 1 — the preset-driven CSV mapper, the preset picker, no-duplicate re-runs, 200-row batches.
//   Run: node --test scripts/import-map-and-dedup.test.mjs
//
// WHAT IS REAL HERE. ImportMap is the SHIPPED app/import-map.jsx, evaluated as the browser would (a classic
// script that sets window.ImportMap). The modal is the real SetupAccountsModal sliced from
// app/stew-dashboard.jsx with the same esbuild the packaged build uses, rendered, and DRIVEN by its own
// handlers (the <select>, the file <input>, the buttons). Nothing here matches text in app/*.jsx to claim
// behaviour (CLAUDE.md rule 3). The modal tests are the point-of-use tests: delete the picker, the dedup or
// the batching from the modal and they fail, whatever ImportMap does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fnBody } from './test-slice.mjs';
import { miniReact, find, button, texts, reads } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const STEW = readFileSync(join(ROOT, 'app/stew-dashboard.jsx'), 'utf8');
const MAP_SRC = readFileSync(join(ROOT, 'app/import-map.jsx'), 'utf8');

function loadImportMap() {
  const win = {};
  new Function('window', MAP_SRC)(win);
  assert.ok(win.ImportMap && typeof win.ImportMap.parse === 'function', 'app/import-map.jsx must set window.ImportMap.parse');
  return win.ImportMap;
}
const IM = loadImportMap();
const legacyParse = new Function(fnBody(STEW, 'function parseAccountsCsv(txt, info) {', 'parseAccountsCsv') + '\nreturn parseAccountsCsv;')();
const NOW = new Date(2026, 11, 16);   // 16 Dec 2026, local

const CHURCHSUITE_LIKE = { id: 't-cs', label: 'Test ChurchSuite', name: { combine: ['First Name', 'Last Name'] }, child: { column: 'Child', yes: ['yes', 'y', 'true', '1', 'x'] }, about: { column: 'Notes' }, safeguard: { column: 'DBS', yes: ['yes', 'cleared'] } };

// ── (a) a vendor header row maps to names + pre-ticked children ─────────────────────────────────────────
test('(a) a preset maps first+last to a name, pre-ticks the child column, carries about and safeguard', () => {
  const csv = 'First Name,Last Name,Child,Notes,DBS,Mobile\nMaria,Gonzalez,,Likes tea,cleared,0700\nTam,Okafor,Yes,,,0701\n"Anne, Jr",Park,x,,no,\n';
  const { rows, info } = IM.parse(csv, CHURCHSUITE_LIKE, { now: NOW });
  assert.deepEqual(rows, [
    { name: 'Maria Gonzalez', isChild: false, about: 'Likes tea', safeguardChecked: true },
    { name: 'Tam Okafor', isChild: true, about: '', safeguardChecked: false },
    { name: 'Anne, Jr Park', isChild: true, about: '', safeguardChecked: false },
  ]);
  assert.equal(info.childColumn, true); assert.equal(info.safeguardColumn, true); assert.equal(info.nameFound, true);
  assert.deepEqual(info.unmatchedHeaders, ['Mobile'], 'the phone column is NOT read, and is reported as unmatched');
  assert.equal(info.rowsDropped, 0);
});

test('(a2) role mode, one-name-column mode, and a preset whose name column is absent', () => {
  const role = { id: 'r', label: 'R', name: { column: 'Full Name' }, child: { fromRole: 'Family Role', childRoles: ['child', 'Dependent'] } };
  const out = IM.parse('Full Name,Family Role\nA One,Head\nB Two,Child\nC Three,dependent\n,Child\n', role, { now: NOW });
  assert.deepEqual(out.rows.map(r => [r.name, r.isChild]), [['A One', false], ['B Two', true], ['C Three', true]]);
  assert.equal(out.info.rowsDropped, 1, 'a row with no name is counted, not silently lost');
  const wrong = IM.parse('Surname,Given\nX,Y\n', role, { now: NOW });
  assert.equal(wrong.info.nameFound, false); assert.deepEqual(wrong.rows, [], 'a wrong preset yields NOTHING rather than guessing names');
});

// ── (b) semicolons and quotes ──────────────────────────────────────────────────────────────────────────
test('(b) a semicolon export and a quoted "Smith, John" still parse under a preset and without one', () => {
  const semi = 'First Name;Last Name;Child\nAna;Silva;yes\n"Smith; Jo";Lee;\n';
  const out = IM.parse(semi, CHURCHSUITE_LIKE, { now: NOW });
  assert.deepEqual(out.rows.map(r => [r.name, r.isChild]), [['Ana Silva', true], ['Smith; Jo Lee', false]]);
  assert.deepEqual(IM.parse('Full Name,Child\n"Smith, John",yes\n', null).rows.map(r => [r.name, r.isChild]), [['Smith, John', true]]);
});

// ── (c) date of birth: under-18 pre-ticks, nothing else, and the date is never kept ────────────────────────
test('(c) DOB mode pre-ticks under-18 on the import date only, and the date appears nowhere in the output', () => {
  const p = { id: 'd', label: 'D', name: { combine: ['First Name', 'Last Name'] }, child: { fromDob: 'Date of Birth' } };
  const csv = ['First Name,Last Name,Date of Birth',
    'Kid,Seventeen,2009-12-17',     // turns 18 tomorrow  -> child
    'Adult,Eighteen,2008-12-16',    // 18 today           -> adult
    'Kid,Small,03/04/2015',         // ambiguous d/m vs m/d, both under 18 -> child
    'Kid,Dmy,25/12/2010',           // unambiguous d/m/y  -> child
    'Old,Person,1950-01-02',
    'Bad,Date,not a date',
    'Fut,Ure,2030-01-01',           // a future date is bad data, not a child
    'Blank,Dob,'].join('\n');
  const { rows, info } = IM.parse(csv, p, { now: NOW });
  const got = Object.fromEntries(rows.map(r => [r.name, r.isChild]));
  assert.deepEqual(got, { 'Kid Seventeen': true, 'Adult Eighteen': false, 'Kid Small': true, 'Kid Dmy': true, 'Old Person': false, 'Bad Date': false, 'Fut Ure': false, 'Blank Dob': false });
  assert.equal(info.childColumn, true);
  const dump = JSON.stringify({ rows, info });
  for (const d of ['2009-12-17', '2008-12-16', '03/04/2015', '25/12/2010', '1950-01-02', '2015', '2010']) assert.ok(!dump.includes(d), 'the date of birth "' + d + '" leaked into the output');
  assert.deepEqual(Object.keys(rows[0]).sort(), ['about', 'isChild', 'name', 'safeguardChecked'], 'rows carry exactly the four canonical fields, no dob');
});

// ── (f) no preset == today's parseAccountsCsv ──────────────────────────────────────────────────────────
test('(f) with no preset (or an unknown one) ImportMap.parse equals parseAccountsCsv on every shape it handles', () => {
  const inputs = ['Full Name,Child\n"Smith, John",yes\nMaria Gonzalez,\nLittle Ana,X', 'Maria Gonzalez\nJohn Park', 'name,age\nAna,9',
    'person,young person\nTam,true', 'name;child\n"Smith; John";yes\nAna;', 'Ana;9\nBob;10', '', '\n\n', 'Name\n\nA\n,\nB'];
  for (const csv of inputs) {
    const want = legacyParse(csv, {});
    for (const preset of [undefined, null, { id: 'nope' }, { id: 'x', label: 'x' }]) {
      const got = IM.parse(csv, preset).rows.map(r => ({ name: r.name, isChild: r.isChild }));
      assert.deepEqual(got, want, 'diverged from parseAccountsCsv on ' + JSON.stringify(csv));
    }
    const i1 = {}, i2 = IM.parse(csv, null).info; legacyParse(csv, i1);
    assert.equal(i2.childColumn, i1.childColumn, 'info.childColumn diverged on ' + JSON.stringify(csv));
  }
});

test('the built-in fallback presets are well-formed and parse a header row', () => {
  assert.ok(IM.FALLBACK_PRESETS.length >= 1);
  for (const p of IM.FALLBACK_PRESETS) {
    assert.ok(p.id && p.label && p.name, 'fallback preset missing id/label/name');
    const first = (p.name.combine || [p.name.column])[0];
    assert.equal(IM.parse(first + '\nSomeone\n', p, { now: NOW }).rows[0].name, 'Someone');
  }
});

// ── the modal, rendered and driven ─────────────────────────────────────────────────────────────────────
function loadModal({ steward, win, presets, withMap = true, extraGlobals = {} }) {
  const { React, draw } = miniReact();
  const src = fnBody(STEW, 'function parseAccountsCsv(txt, info) {', 'parseAccountsCsv')
    + '\n' + fnBody(STEW, 'function SetupAccountsModal({ onClose, sg, kidPhotosAllowed, nameByPub, delegated }) {', 'SetupAccountsModal');
  const tmp = join(tmpdir(), 'importmodal-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.jsx');
  let js;
  try {
    writeFileSync(tmp, src + '\nexport { SetupAccountsModal };\n');
    js = execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [tmp, '--jsx=transform', '--format=esm', '--log-level=error'], { encoding: 'utf8' });
  } finally { rmSync(tmp, { force: true }); }
  const CkModal = ({ title, children }) => React.createElement('div', { title }, children);
  const w = win || {};
  Object.assign(w, { Steward: steward, addEventListener: () => {}, removeEventListener: () => {}, useStewardChurch: () => ({ name: 'St Hilda’s', accent: '#b4533f' }), skPrintable: () => {} });
  if (withMap) new Function('window', MAP_SRC)(w);
  if (presets) w.IMPORT_PRESETS = presets;
  const globals = {
    React, CkModal, SkConfirm: () => null, GoPublicNote: () => null, GoPublicPanel: () => null, Icon: () => null,
    useGoPublicGate: () => ({ blocking: false }), churchMarkDataUrl: async () => '',
    FileReader: class { readAsText(f) { this.result = String((f && f.__csv) || ''); if (this.onload) this.onload(); } },
    window: w, ...extraGlobals,
  };
  const key = '__importmodal_' + Math.random().toString(36).slice(2);
  globalThis[key] = globals;
  const preamble = Object.keys(globals).map(k => `const ${k} = globalThis.${key}.${k};`).join('\n');
  return { draw, win: w, load: import('data:text/javascript;base64,' + Buffer.from(preamble + '\n' + js).toString('base64')) };
}
const spy = (log, { failSecondBatch = false } = {}) => {
  let n = 0, calls = 0;
  return {
    relayAuthed: () => true, npub: 'npub1church',
    mintAccountKey: () => 'key-' + (++n),
    createMemberAccounts: async (entries, opts) => {
      calls++;
      log.push(['create', entries.map(e => ({ name: e.name, isChild: !!e.isChild, key: e.mnemonic }))]);
      if (failSecondBatch && calls === 2) return { results: [], refused: 'the relay is busy' };
      const rs = entries.map(e => ({ ok: true, attempted: true, name: e.name, pubkey: 'pk-' + e.mnemonic, isChild: !!e.isChild, mnemonic: e.mnemonic, reason: '' }));
      rs.forEach((r, i) => opts && opts.onProgress && opts.onProgress({ done: i + 1, total: rs.length, current: r.name, ok: true, reason: '' }));
      return { results: rs, authed: true, childrenRefused: '' };
    },
    memberInviteUrl: (m) => 'u#' + m, qrSVG: () => '', setNoPhoto: () => Promise.resolve(true), tombstoneMemberAccount: async () => true,
  };
};
const props = (nameByPub = {}) => ({ onClose: () => {}, sg: { loaded: true, nophoto: ['x'] }, kidPhotosAllowed: true, nameByPub, delegated: false });
const pickFile = (tree, csv) => { const inp = find(tree, n => n.type === 'input' && n.props.type === 'file'); assert.ok(inp.length, 'the CSV file input is gone from the modal'); inp[0].props.onChange({ target: { files: [{ __csv: csv }] } }); };
const pickPreset = (tree, id) => { const sel = find(tree, n => n.type === 'select'); assert.ok(sel.length, 'the preset picker (<select>) is gone from the modal'); sel[0].props.onChange({ target: { value: id } }); };
const press = (tree, label) => { const b = button(tree, label).filter(n => !n.props.disabled); assert.ok(b.length, 'no enabled button reads "' + label + '"'); return b[0].props.onClick(); };
const say = (tree) => reads(tree);   // laid-out text: texts().join() cannot see JSX whitespace
const names = (tree) => find(tree, n => n.type === 'textarea')[0].props.value;

test('POINT OF USE: picking a preset in the real modal reads the vendor columns and pre-ticks children, steward still sees them', async () => {
  const { draw, load } = loadModal({ steward: spy([]), presets: [CHURCHSUITE_LIKE] });
  const { SetupAccountsModal } = await load; const p = props();
  let tree = draw(SetupAccountsModal, p);
  assert.ok(say(tree).includes('Which software is this exporting from?'), 'the picker label is not on screen');
  pickPreset(tree, 't-cs');
  tree = draw(SetupAccountsModal, p);
  pickFile(tree, 'First Name,Last Name,Child,DBS\nMaria,Gonzalez,,cleared\nTam,Okafor,yes,\n');
  tree = draw(SetupAccountsModal, p);
  assert.equal(names(tree), 'Maria Gonzalez\nTam Okafor', 'names must be first+last, not the first column alone');
  assert.ok(say(tree).includes('1 child'), 'Tam is pre-ticked as a child: ' + say(tree));
  assert.ok(say(tree).includes('background-check column'), 'a safeguarding column in the file must be SAID, not silently read');
  assert.ok(!say(tree).includes('No child column found'), 'a child column was found');
  // switching to the wrong preset after the file is loaded re-reads it and says so
  pickPreset(tree, '');
  tree = draw(SetupAccountsModal, p);
  assert.equal(names(tree), 'Maria\nTam', 'un-picking the preset re-reads the SAME file the plain way (first-name column only)');
});

test('POINT OF USE: a preset whose name column is not in the file says so and fills nothing', async () => {
  const { draw, load } = loadModal({ steward: spy([]), presets: [CHURCHSUITE_LIKE] });
  const { SetupAccountsModal } = await load; const p = props();
  let tree = draw(SetupAccountsModal, p);
  pickPreset(tree, 't-cs'); tree = draw(SetupAccountsModal, p);
  pickFile(tree, 'Surname,Given\nX,Y\n'); tree = draw(SetupAccountsModal, p);
  assert.ok(say(tree).includes('No name column matched that software'));
  assert.equal(names(tree), '');
});

test('POINT OF USE: with no ImportMap or presets the modal is the plain CSV importer and shows no picker', async () => {
  const { draw, load } = loadModal({ steward: spy([]), withMap: false });
  const { SetupAccountsModal } = await load; const p = props();
  let tree = draw(SetupAccountsModal, p);
  assert.equal(find(tree, n => n.type === 'select').length, 0);
  pickFile(tree, 'Full Name,Child\nA B,yes\nC D,\n'); tree = draw(SetupAccountsModal, p);
  assert.equal(names(tree), 'A B\nC D'); assert.ok(say(tree).includes('1 child'));
});

test('POINT OF USE: the built-in fallback presets appear when IMPORT_PRESETS is absent', async () => {
  const { draw, load } = loadModal({ steward: spy([]) });
  const { SetupAccountsModal } = await load;
  const sel = find(draw(SetupAccountsModal, props()), n => n.type === 'select')[0];
  const labels = find(sel, n => n.type === 'option').map(o => (o.kids || []).join(''));
  assert.ok(labels.includes('ChurchSuite') && labels.length >= 3, 'got ' + labels.join('|'));
});

// ── (d) duplicates are skipped, never re-minted ────────────────────────────────────────────────────────
test('POINT OF USE (d): a name already in the church is skipped by default, counted on screen, never given a key', async () => {
  const log = []; const steward = spy(log);
  const { draw, load } = loadModal({ steward });
  const { SetupAccountsModal } = await load; const p = props({ pk1: 'Maria Gonzalez' });
  let tree = draw(SetupAccountsModal, p);
  tree = (find(tree, n => n.type === 'textarea')[0].props.onChange({ target: { value: 'Maria Gonzalez\nJohn Park' } }), draw(SetupAccountsModal, p));
  assert.ok(say(tree).includes('1 name is already in your church'), 'skipped count not said: ' + say(tree));
  assert.ok(say(tree).includes('Continue with 1'), 'only the new person is offered');
  press(tree, 'Continue with'); await 0;
  tree = draw(SetupAccountsModal, p);
  await press(tree, 'Create');
  assert.equal(log.filter(l => l[0] === 'create').length, 1);
  assert.deepEqual(log.find(l => l[0] === 'create')[1].map(e => e.name), ['John Park'], 'Maria must not be sent to the engine');
});

test('POINT OF USE (d): running the SAME file a second time makes nobody twice, even before the member list has caught up', async () => {
  const log = []; const win = {};
  const csv = 'Full Name,Child\nAna Silva,\nBen Lee,yes\n';
  for (const run of [1, 2]) {
    const { draw, load } = loadModal({ steward: spy(log), win });
    const { SetupAccountsModal } = await load; const p = props({});   // nameByPub never updates: the lag case
    let tree = draw(SetupAccountsModal, p);
    pickFile(tree, csv); tree = draw(SetupAccountsModal, p);
    if (run === 1) {
      press(tree, 'Continue with'); tree = draw(SetupAccountsModal, p);
      await press(tree, 'Create');
    } else {
      assert.ok(say(tree).includes('2 names are already in your church (or already set up here)'), 'second run does not say they are skipped: ' + say(tree));
      assert.equal(button(tree, 'Continue with').filter(n => !n.props.disabled).length, 0, 'nothing is left to create, Continue must be disabled');
      // the explicit override still works (two real people can share a name)
      press(tree, 'Make accounts for them anyway'); tree = draw(SetupAccountsModal, p);
      assert.ok(say(tree).includes('Continue with 2') && button(tree, 'Continue with').filter(n => !n.props.disabled).length === 1, 'override re-offers both: ' + say(tree).slice(-200));
    }
  }
  assert.equal(log.filter(l => l[0] === 'create').length, 1, 'the engine ran once in total');
});

// ── (e) more than 200 rows: batches, nothing dropped ───────────────────────────────────────────────────
test('POINT OF USE (e): 250 rows reach the engine as 200 + 50, none dropped, keys unique, marks kept in both batches', async () => {
  const log = []; const steward = spy(log);
  const { draw, load } = loadModal({ steward });
  const { SetupAccountsModal } = await load; const p = props();
  const lines = ['Full Name,Child'];
  for (let i = 1; i <= 250; i++) lines.push('Person ' + i + (i === 3 || i === 240 ? ',yes' : ','));
  let tree = draw(SetupAccountsModal, p);
  pickFile(tree, lines.join('\n')); tree = draw(SetupAccountsModal, p);
  assert.ok(say(tree).includes('250 names'), 'the modal must show all 250, not 200: ' + say(tree).slice(0, 300));
  press(tree, 'Continue with'); tree = draw(SetupAccountsModal, p);
  assert.ok(say(tree).includes('2 batches'), 'the steward is told it runs in batches');
  await press(tree, 'Create');
  const calls = log.filter(l => l[0] === 'create');
  assert.deepEqual(calls.map(c => c[1].length), [200, 50]);
  const all = calls.flatMap(c => c[1]);
  assert.equal(new Set(all.map(e => e.name)).size, 250, 'every person exactly once');
  assert.equal(new Set(all.map(e => e.key)).size, 250, 'one key per person');
  assert.deepEqual(all.filter(e => e.isChild).map(e => e.name), ['Person 3', 'Person 240'], 'the child marks survive in BOTH batches');
  tree = draw(SetupAccountsModal, p);
  assert.ok(say(tree).includes('250 accounts created'), 'done screen counts all 250: ' + say(tree).slice(0, 300));
});

test('POINT OF USE (e): a refused SECOND batch keeps the first 200 (slips printable) and says what was not made', async () => {
  const log = []; const steward = spy(log, { failSecondBatch: true });
  const { draw, load } = loadModal({ steward });
  const { SetupAccountsModal } = await load; const p = props();
  const lines = ['Full Name']; for (let i = 1; i <= 250; i++) lines.push('P' + i);
  let tree = draw(SetupAccountsModal, p);
  pickFile(tree, lines.join('\n')); tree = draw(SetupAccountsModal, p);
  press(tree, 'Continue with'); tree = draw(SetupAccountsModal, p);
  await press(tree, 'Create'); tree = draw(SetupAccountsModal, p);
  const s = say(tree);
  assert.ok(s.includes('200 accounts created'), s.slice(0, 300));
  assert.ok(s.includes('200 of 250') && s.includes('NOT made') && s.includes('the relay is busy'), 'partial failure not said: ' + s.slice(0, 500));
  assert.ok(button(tree, 'Print 200 slips').length === 1, 'the 200 made accounts must still be printable');
});

// ── unreadable dates of birth must be SAID (audit finding) ─────────────────────────────────────────────
const DOB_PRESET = { id: 't-dob', label: 'Test DOB', name: { combine: ['First Name', 'Last Name'] }, child: { fromDob: 'Date of Birth' } };
const DOB_CSV = ['First Name,Last Name,Date of Birth',
  'Kid,Readable,2015-05-11',        // under 18, readable -> pre-ticked
  'Adult,Readable,1960-01-02',      // readable adult
  'Kid,Words,5 Nov 2015',           // unreadable
  'Kid,Compact,20150511',           // unreadable
  'Kid,Serial,42310',               // unreadable (Excel serial)
  'Blank,Dob,'].join('\n');          // empty is NOT unreadable

test('(g) a DOB preset counts filled-but-unreadable dates, still pre-ticks the readable child, and does not count blanks or adults', () => {
  const { rows, info } = IM.parse(DOB_CSV, DOB_PRESET, { now: NOW });
  assert.equal(info.dobColumn, true);
  assert.equal(info.dobUnreadable, 3);
  assert.equal(info.dobPreticked, 1);
  assert.deepEqual(rows.map(r => r.isChild), [true, false, false, false, false, false]);
  const ok = IM.parse('First Name,Last Name,Date of Birth\nA,B,2015-05-11\nC,D,\n', DOB_PRESET, { now: NOW }).info;
  assert.equal(ok.dobUnreadable, 0);
  const role = IM.parse('First Name,Last Name,Date of Birth\nA,B,garbage\n', { ...DOB_PRESET, child: { column: 'Nope' } }, { now: NOW }).info;
  assert.equal(role.dobColumn, false); assert.equal(role.dobUnreadable, 0);
});

test('POINT OF USE (g): the modal shows the unreadable-dates notice when such a file is loaded, and not when every date reads', async () => {
  const { draw, load } = loadModal({ steward: spy([]), presets: [DOB_PRESET] });
  const { SetupAccountsModal } = await load; const p = props();
  let tree = draw(SetupAccountsModal, p);
  pickPreset(tree, 't-dob');
  tree = draw(SetupAccountsModal, p);
  pickFile(tree, DOB_CSV);
  tree = draw(SetupAccountsModal, p);
  const s = say(tree);
  assert.ok(s.includes('couldn’t read the dates in 3 rows') && s.includes('not marked as children'), 'notice missing: ' + s.slice(0, 600));
  assert.ok(s.includes('1 child'), 'the readable under-18 is still pre-ticked: ' + s.slice(0, 400));
  tree = draw(SetupAccountsModal, p);
  pickFile(tree, 'First Name,Last Name,Date of Birth\nA,B,2015-05-11\n');
  tree = draw(SetupAccountsModal, p);
  assert.ok(!say(tree).includes('couldn’t read the dates'), 'notice shown although every date read');
});
