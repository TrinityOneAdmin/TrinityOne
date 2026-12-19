// DATA IMPORT, INCREMENT 1 — the "bring your data in" surfaces: DataImportModal (source -> connect -> scope ->
// preview -> review) and the Settings -> Import page that opens it.
//   Run: node --test scripts/data-import-surfaces.test.mjs
//
// WHAT IS REAL HERE. DataImportModal, DashImportPage and SetupAccountsModal are SLICED out of app/stew-dashboard.jsx
// with the same esbuild the packaged build uses (--jsx=transform), rendered through miniReact and DRIVEN by their
// own handlers. ChurchSuiteImport and ImportMap are the shipped files, evaluated as the browser would. Nothing here
// matches text in app/*.jsx (CLAUDE.md rule 3): delete the source picker, the desktop gate, the scope checkboxes,
// the credential form or the Settings button from the screen and the matching test below goes red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fnBody, stmt } from './test-slice.mjs';
import { miniReact, find, button, reads } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const STEW = readFileSync(join(ROOT, 'app/stew-dashboard.jsx'), 'utf8');
const MAP_SRC = readFileSync(join(ROOT, 'app/import-map.jsx'), 'utf8');
const CS_SRC = readFileSync(join(ROOT, 'app/churchsuite.jsx'), 'utf8');

function load({ bridge, extraWin = {} } = {}) {
  const { React, draw } = miniReact();
  const src = fnBody(STEW, 'function parseAccountsCsv(txt, info) {', 'parseAccountsCsv')
    + '\n' + fnBody(STEW, 'function SetupAccountsModal({ onClose, sg, kidPhotosAllowed, nameByPub, delegated, initialRows, connectedSource }) {', 'SetupAccountsModal')
    + '\n' + stmt(STEW, 'const DATA_IMPORT_SOURCES = [', 'DATA_IMPORT_SOURCES')
    + '\n' + fnBody(STEW, 'function dataImportHttp() {', 'dataImportHttp')
    + '\n' + fnBody(STEW, 'function DataImportModal({ onClose, sg, kidPhotosAllowed, nameByPub, delegated }) {', 'DataImportModal')
    + '\n' + stmt(STEW, 'const STEW_CAP_LABEL = {', 'STEW_CAP_LABEL')
    + '\n' + fnBody(STEW, 'function stewCapState(cap) {', 'stewCapState')
    + '\n' + fnBody(STEW, 'function StewCapBlocked({ cap, note }) {', 'StewCapBlocked')
    + '\n' + fnBody(STEW, 'function DataImportHost({ onClose }) {', 'DataImportHost')
    + '\n' + fnBody(STEW, 'function DashImportPage() {', 'DashImportPage');
  const tmp = join(tmpdir(), 'dataimport-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.jsx');
  let js;
  try {
    writeFileSync(tmp, src + '\nexport { DataImportModal, DashImportPage, SetupAccountsModal };\n');
    js = execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [tmp, '--jsx=transform', '--format=esm', '--log-level=error'], { encoding: 'utf8' });
  } finally { rmSync(tmp, { force: true }); }
  const CkModal = ({ title, children }) => React.createElement('div', { title }, children);
  const Panel = ({ title, children }) => React.createElement('section', { title }, children);
  const w = { StewHelpLink: ({ label }) => React.createElement('button', {}, label), Steward: { relayAuthed: () => true, npub: 'npub1x' }, addEventListener: () => {}, removeEventListener: () => {}, useStewardChurch: () => ({ name: 'St Hilda’s' }), ...extraWin };
  new Function('window', MAP_SRC)(w);
  new Function('window', CS_SRC)(w);
  if (bridge) w.__t1NativeHttp = bridge;
  const globals = {
    React, CkModal, Panel, SkConfirm: () => null, GoPublicNote: () => null, GoPublicPanel: () => null, Icon: () => null,
    useGoPublicGate: () => ({ blocking: false }), churchMarkDataUrl: async () => '', window: w,
    FileReader: class {},
  };
  const key = '__dataimport_' + Math.random().toString(36).slice(2);
  globalThis[key] = globals;
  const preamble = Object.keys(globals).map(k => `const ${k} = globalThis.${key}.${k};`).join('\n');
  return { draw, win: w, load: import('data:text/javascript;base64,' + Buffer.from(preamble + '\n' + js).toString('base64')) };
}
const props = () => ({ onClose: () => {}, sg: { loaded: true, nophoto: [] }, kidPhotosAllowed: true, nameByPub: {}, delegated: false });
const say = (t) => reads(t);
const press = (t, label) => { const b = button(t, label).filter(n => !n.props.disabled); assert.ok(b.length, 'no enabled button reads "' + label + '"; screen says: ' + say(t)); return b[0].props.onClick(); };

// A fake native bridge speaking the churchsuite.jsx adapter contract; records every call.
function bridgeFor(log, { failToken = false, forbid = [] } = {}) {
  const page = (data) => ({ status: 200, headers: {}, body: { data, pagination: { next_page: null } } });
  return {
    post: async (url, o) => { log.push(['post', url, o]); return failToken ? { status: 401, headers: {}, body: null } : { status: 200, headers: {}, body: { access_token: 'tok', expires_in: 3600 } }; },
    get: async (url) => {
      log.push(['get', url]);
      if (forbid.some(f => url.includes(f))) return { status: 403, headers: {}, body: { message: 'You do not have sufficient permissions for this action.' } };
      if (url.includes('/addressbook/contacts')) return page([{ id: 1, first_name: 'Maria', last_name: 'Gonzalez' }]);
      if (url.includes('/children/children')) return page([{ id: 7, first_name: 'Tam', last_name: 'Okafor' }]);
      if (url.includes('/smallgroups/groups')) return page([{ id: 3, name: 'Alpha' }]);
      if (url.includes('/smallgroups/members')) return page([{ id: 1, group_id: 3, person: { type: 'children_child', id: 7 }, status: 'active', role_ids: [] }]);
      if (url.includes('/calendar/events')) return page([{ id: 9, name: 'Harvest', starts_at: '2026-10-01T10:00:00Z', status: 'confirmed' }]);
      return page([]);
    },
  };
}
const inputs = (t) => find(t, n => n.type === 'input');

test('POINT OF USE: the source picker offers CSV and, with a native bridge, ChurchSuite', async () => {
  const { draw, load: l } = load({ bridge: bridgeFor([]) });
  const { DataImportModal } = await l;
  const t = draw(DataImportModal, props());
  assert.ok(say(t).includes('Upload a spreadsheet (CSV)'), 'CSV option missing: ' + say(t));
  assert.ok(button(t, 'Connect ChurchSuite').length, 'ChurchSuite must be a clickable button when the bridge is present');
  assert.ok(!say(t).includes('Available in the desktop app'));
});

test('POINT OF USE: with NO bridge ChurchSuite is a muted, non-clickable note and CSV still works', async () => {
  const { draw, load: l } = load({});
  const { DataImportModal } = await l;
  let t = draw(DataImportModal, props());
  assert.equal(button(t, 'Connect ChurchSuite').length, 0, 'ChurchSuite must NOT be clickable without a native bridge');
  assert.ok(say(t).includes('Connect ChurchSuite') && say(t).includes('Available in the desktop app'), 'the muted note is missing: ' + say(t));
  assert.ok(find(t, n => n.props && n.props['aria-disabled'] === 'true').length, 'the muted option must be aria-disabled');
  press(t, 'Upload a spreadsheet'); t = draw(DataImportModal, props());
  assert.ok(find(t, n => n.type === 'input' && n.props.type === 'file').length, 'CSV must hand off to the real SetupAccountsModal (its file input)');
});

test('a half-bridge (get only) does not count as a bridge', async () => {
  const { draw, load: l } = load({ bridge: { get: async () => ({}) } });
  const { DataImportModal } = await l;
  assert.equal(button(draw(DataImportModal, props()), 'Connect ChurchSuite').length, 0);
});

test('POINT OF USE: the ChurchSuite path shows the credential form, secret masked and not autofilled', async () => {
  const { draw, load: l } = load({ bridge: bridgeFor([]) });
  const { DataImportModal } = await l;
  let t = draw(DataImportModal, props());
  press(t, 'Connect ChurchSuite'); t = draw(DataImportModal, props());
  const ins = inputs(t);
  assert.equal(ins.length, 2, 'client id + client secret');
  const secret = ins.find(i => i.props.type === 'password'); assert.ok(secret, 'the secret field must be type=password');
  for (const i of ins) { assert.equal(i.props.autoComplete, 'off'); assert.equal(i.props.spellCheck, false); }
  assert.equal(button(t, 'Connect').filter(b => !b.props.disabled).length, 0, 'Connect is disabled until both fields are filled');
});

test('POINT OF USE: connect -> scope checkboxes drive what is fetched; the secret is blanked and the error is generic', async () => {
  const log = [];
  const { draw, load: l } = load({ bridge: bridgeFor(log) });
  const { DataImportModal } = await l;
  const p = props();
  let t = draw(DataImportModal, p);
  press(t, 'Connect ChurchSuite'); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'text').props.onChange({ target: { value: 'my-id' } });
  t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'password').props.onChange({ target: { value: 'S3CRET-VALUE' } });
  t = draw(DataImportModal, p);
  await press(t, 'Connect'); t = draw(DataImportModal, p);
  assert.equal(log.filter(c => c[0] === 'post').length, 1, 'getToken must have been called through the bridge');
  const boxes = find(t, n => n.type === 'input' && n.props.type === 'checkbox');
  assert.equal(boxes.length, 3, 'People / Groups / Events checkboxes: ' + say(t));
  assert.deepEqual(boxes.map(b => !!b.props.checked), [true, false, false]);
  boxes[1].props.onChange({ target: { checked: true } }); t = draw(DataImportModal, p);
  boxes[2].props.onChange({ target: { checked: true } }); t = draw(DataImportModal, p);
  assert.deepEqual(find(t, n => n.type === 'input' && n.props.type === 'checkbox').map(b => !!b.props.checked), [true, true, true]);
  await press(t, 'Continue'); t = draw(DataImportModal, p);
  assert.ok(say(t).includes('People: 2 (1 marked as children)'), say(t));
  assert.ok(say(t).includes('Groups: 1 groups, 1 memberships, 1 with children'), say(t));
  assert.ok(say(t).includes('Events: 1 events'), say(t));
  assert.ok(say(t).includes('preview only'), 'groups/events must be said to be preview-only');
  assert.ok(!JSON.stringify(t, (k, v) => typeof v === 'function' ? undefined : v).includes('S3CRET-VALUE'), 'the secret must not survive on screen');
});

test('only the ticked scopes are fetched', async () => {
  const log = [];
  const { draw, load: l } = load({ bridge: bridgeFor(log) });
  const { DataImportModal } = await l; const p = props();
  let t = draw(DataImportModal, p); press(t, 'Connect ChurchSuite'); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'text').props.onChange({ target: { value: 'id' } }); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'password').props.onChange({ target: { value: 's' } }); t = draw(DataImportModal, p);
  await press(t, 'Connect'); t = draw(DataImportModal, p);
  find(t, n => n.type === 'input' && n.props.type === 'checkbox')[0].props.onChange({ target: { checked: false } }); t = draw(DataImportModal, p);
  assert.equal(button(t, 'Continue').filter(b => !b.props.disabled).length, 0, 'nothing ticked -> Continue is disabled');
  find(t, n => n.type === 'input' && n.props.type === 'checkbox')[2].props.onChange({ target: { checked: true } }); t = draw(DataImportModal, p);
  await press(t, 'Continue'); t = draw(DataImportModal, p);
  const urls = log.filter(c => c[0] === 'get').map(c => c[1]).join(' ');
  assert.ok(urls.includes('/calendar/events')); assert.ok(!urls.includes('/addressbook/contacts') && !urls.includes('/smallgroups'), urls);
  assert.ok(say(t).includes('Events: 1 events') && !say(t).includes('People:'));
});

test('a failed sign-in says something generic and never echoes the secret', async () => {
  const { draw, load: l } = load({ bridge: bridgeFor([], { failToken: true }) });
  const { DataImportModal } = await l; const p = props();
  let t = draw(DataImportModal, p); press(t, 'Connect ChurchSuite'); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'text').props.onChange({ target: { value: 'id' } }); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'password').props.onChange({ target: { value: 'TOPSECRET' } }); t = draw(DataImportModal, p);
  await press(t, 'Connect'); t = draw(DataImportModal, p);
  assert.ok(say(t).includes('Couldn’t connect'), say(t));
  assert.ok(!say(t).includes('TOPSECRET') && !say(t).includes('401'), 'no secret, no HTTP detail on screen');
});

test('POINT OF USE: live people reach the EXISTING review modal, children pre-ticked, under its own gates', async () => {
  const { draw, load: l } = load({ bridge: bridgeFor([]) });
  const { DataImportModal } = await l; const p = props();
  let t = draw(DataImportModal, p); press(t, 'Connect ChurchSuite'); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'text').props.onChange({ target: { value: 'id' } }); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'password').props.onChange({ target: { value: 's' } }); t = draw(DataImportModal, p);
  await press(t, 'Connect'); t = draw(DataImportModal, p);
  await press(t, 'Continue'); t = draw(DataImportModal, p);
  press(t, 'Review people'); t = draw(DataImportModal, p);
  const ta = find(t, n => n.type === 'textarea')[0];
  assert.ok(ta, 'the existing SetupAccountsModal list must be on screen');
  assert.equal(ta.props.value, 'Tam Okafor\nMaria Gonzalez', 'children first, as ChurchSuiteImport orders them');
  assert.ok(say(t).includes('1 child'), 'Tam arrives pre-ticked as a child: ' + say(t));
});

test('POINT OF USE: Settings -> Import renders a control that opens the modal', async () => {
  const { draw, load: l } = load({ bridge: bridgeFor([]), extraWin: { useStewardSafeguard: () => ({ minors: [] }), useStewardMembers: () => [{ pubkey: 'a', name: 'Ann' }] } });
  const { DashImportPage } = await l;
  let t = draw(DashImportPage, {});
  assert.ok(say(t).includes('Backup & data') || say(t).includes('Backup &amp; data'), 'the page must say it is separate from Backup & data: ' + say(t));
  assert.equal(find(t, n => n.type === 'div' && n.props.title === 'Bring your data in').length, 0, 'modal closed at first');
  press(t, 'Start an import'); t = draw(DashImportPage, {});
  assert.ok(find(t, n => n.type === 'div' && n.props.title === 'Bring your data in').length, 'pressing the button must open DataImportModal');
  assert.ok(say(t).includes('Upload a spreadsheet (CSV)'));
});

test('SetupAccountsModal without initialRows is unchanged: empty list, no pre-ticked children', async () => {
  const { draw, load: l } = load({});
  const { SetupAccountsModal } = await l;
  const t = draw(SetupAccountsModal, props());
  assert.equal(find(t, n => n.type === 'textarea')[0].props.value, '');
});

// ---- 2026-12-19 follow-ups: a forbidden module is skipped and said so; review screen locks to the source; connect copy ----
async function toScope(forbid, extra = {}) {
  const log = [];
  const { draw, load: l } = load({ bridge: bridgeFor(log, { forbid }) });
  const { DataImportModal } = await l; const p = props();
  let t = draw(DataImportModal, p); press(t, 'Connect ChurchSuite'); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'text').props.onChange({ target: { value: 'id' } }); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'password').props.onChange({ target: { value: 'TOPSECRET' } }); t = draw(DataImportModal, p);
  await press(t, 'Connect'); t = draw(DataImportModal, p);
  const tick = (i, v) => { find(t, n => n.type === 'input' && n.props.type === 'checkbox')[i].props.onChange({ target: { checked: v } }); t = draw(DataImportModal, p); };
  for (const [i, v] of Object.entries(extra)) tick(Number(i), v);
  return { draw, DataImportModal, p, get t() { return t; }, set t(v) { t = v; } };
}

test('POINT OF USE: one forbidden module (Groups 403) is skipped and named; People and Events still reach the preview', async () => {
  const h = await toScope(['/smallgroups/'], { 1: true, 2: true });
  await press(h.t, 'Continue'); h.t = h.draw(h.DataImportModal, h.p);
  const s = say(h.t);
  assert.ok(s.includes('People: 2 (1 marked as children)'), s);
  assert.ok(s.includes('Events: 1 events'), s);
  assert.ok(s.includes('Groups were skipped'), 'the skip must be told: ' + s);
  assert.ok(!s.includes('Groups:'), 'no Groups count for a skipped module: ' + s);
  assert.ok(!s.includes('TOPSECRET') && !s.includes('403'), 'no secret or status in a forbidden note');
});

test('POINT OF USE: when the only ticked module is forbidden, Continue does not advance and says what to do', async () => {
  const h = await toScope(['/smallgroups/'], { 0: false, 1: true });
  await press(h.t, 'Continue'); h.t = h.draw(h.DataImportModal, h.p);
  const s = say(h.t);
  assert.equal(button(h.t, 'Continue').length, 1, 'still on the scope step: ' + s);
  assert.ok(!s.includes('Here is what was found'), s);
  assert.ok(s.includes('isn’t allowed to read Groups') && s.includes('Give it permission') && s.includes('untick Groups'), s);
});

test('regression: all-200 path reaches the preview with all three counts and no skip notes', async () => {
  const h = await toScope([], { 1: true, 2: true });
  await press(h.t, 'Continue'); h.t = h.draw(h.DataImportModal, h.p);
  const s = say(h.t);
  assert.ok(s.includes('People: 2') && s.includes('Groups: 1 groups') && s.includes('Events: 1 events'), s);
  assert.ok(!s.includes('skipped') && !s.includes('couldn’t be read'), s);
});

test('POINT OF USE: People forbidden (no null sentinel) shows a People-skipped note, not "People: 0", and no Review people button', async () => {
  const h = await toScope(['/addressbook/', '/children/'], { 2: true });
  await press(h.t, 'Continue'); h.t = h.draw(h.DataImportModal, h.p);
  const s = say(h.t);
  assert.ok(s.includes('Events: 1 events'), s);
  assert.ok(s.includes('People were skipped'), s);
  assert.ok(!s.includes('People:'), 'must not read "People: 0": ' + s);
  assert.equal(button(h.t, 'Review people').length, 0, 'no Review people on a skipped People module');
  assert.equal(button(h.t, 'Done').length, 1);
});

test('POINT OF USE: a non-403 failure of every module still shows the generic error', async () => {
  const log = []; const b = bridgeFor(log); const g = b.get;
  b.get = async (u) => u.includes('/calendar/events') ? { status: 500, headers: {}, body: null } : g(u);
  const { draw, load: l } = load({ bridge: b });
  const { DataImportModal } = await l; const p = props();
  let t = draw(DataImportModal, p); press(t, 'Connect ChurchSuite'); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'text').props.onChange({ target: { value: 'id' } }); t = draw(DataImportModal, p);
  inputs(t).find(i => i.props.type === 'password').props.onChange({ target: { value: 'S' } }); t = draw(DataImportModal, p);
  await press(t, 'Connect'); t = draw(DataImportModal, p);
  find(t, n => n.type === 'input' && n.props.type === 'checkbox')[0].props.onChange({ target: { checked: false } }); t = draw(DataImportModal, p);
  find(t, n => n.type === 'input' && n.props.type === 'checkbox')[2].props.onChange({ target: { checked: true } }); t = draw(DataImportModal, p);
  await press(t, 'Continue'); t = draw(DataImportModal, p);
  assert.ok(say(t).includes('Couldn’t read everything from ChurchSuite'), say(t));
  assert.ok(!say(t).includes('500'), 'no HTTP detail in the generic error');
});

test('POINT OF USE: the review screen reached from ChurchSuite reads "ChurchSuite" and offers no editable source selector', async () => {
  const h = await toScope([]);
  await press(h.t, 'Continue'); h.t = h.draw(h.DataImportModal, h.p);
  press(h.t, 'Review people'); h.t = h.draw(h.DataImportModal, h.p);
  assert.ok(say(h.t).includes('Which software is this exporting from?') && say(h.t).includes('ChurchSuite'), say(h.t));
  assert.equal(find(h.t, n => n.type === 'select').length, 0, 'the source must be locked, not a select');
  assert.ok(!say(h.t).includes('A plain list of names'), say(h.t));
});

test('SetupAccountsModal with no connectedSource still offers the editable selector defaulting to "A plain list of names"', async () => {
  const { draw, load: l } = load({});
  const { SetupAccountsModal } = await l;
  const t = draw(SetupAccountsModal, props());
  assert.equal(find(t, n => n.type === 'select').length, 1);
  assert.ok(say(t).includes('A plain list of names'), say(t));
});

test('POINT OF USE: the ChurchSuite connect screen warns not to use an OAuth App', async () => {
  const { draw, load: l } = load({ bridge: bridgeFor([]) });
  const { DataImportModal } = await l;
  let t = draw(DataImportModal, props()); press(t, 'Connect ChurchSuite'); t = draw(DataImportModal, props());
  assert.ok(say(t).includes('OAuth App') && !say(t).includes('API access'), say(t));
  assert.ok(button(t, 'How to set this up').length, 'connect screen must offer the help link; says: ' + say(t));
});

test('POINT OF USE: the source step offers the "How importing works" guide link', async () => {
  const { draw, load: l } = load({ bridge: bridgeFor([]) });
  const { DataImportModal } = await l;
  const t = draw(DataImportModal, props());
  assert.ok(button(t, 'How importing works').length, say(t));
});

test('POINT OF USE: the ChurchSuite connect step is the one-line copy plus a "How to set this up" link', async () => {
  const { draw, load: l } = load({ bridge: bridgeFor([]) });
  const { DataImportModal } = await l;
  let t = draw(DataImportModal, props()); press(t, 'Connect ChurchSuite'); t = draw(DataImportModal, props());
  assert.ok(say(t).includes('not an OAuth App'), say(t));
  assert.ok(!say(t).includes('My profile'), 'the long setup steps moved to the guide: ' + say(t));
  assert.ok(button(t, 'How to set this up').length, say(t));
});
