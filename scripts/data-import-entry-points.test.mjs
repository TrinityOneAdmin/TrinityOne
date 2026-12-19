// DATA IMPORT, INCREMENT 2 — the three doors to DataImportModal and the members-capability gate on every one.
//   Run: node --test scripts/data-import-entry-points.test.mjs
//
// The real app/stew-dashboard.jsx is compiled (esbuild --jsx=transform, as the packaged build does) and the REAL
// stewCapState / StewCapBlocked / DataImportHost / DashImportPage / ImportOnboardingCard / DashOverview /
// StewSetupWizard are rendered through miniReact and DRIVEN by their own handlers. Nothing matches text in app/*.jsx
// (CLAUDE.md rule 3). The capability comes from a real window.Steward.myStewardCaps(), so a delegate really is
// under-capped; only the hooks that read the relay are stubbed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen } from './render-jsx-screen.mjs';
import { miniReact, find, button, reads } from './render-jsx-screen.mjs';
import { readFileSync } from 'node:fs';

// The flow is open iff its first screen (the source picker) is on screen.
const MODAL = (t) => (reads(t).includes('Upload a spreadsheet (CSV)') ? [1] : []);

function boot({ caps, acting = !!caps, members = 0, step, extraWin = {} } = {}) {
  const { React: R, draw } = miniReact();
  const React = step == null ? R : { ...R, useState: (init) => (init === 0 ? [step, () => {}] : R.useState(init)) };
  const win = {
    Steward: {
      actingChurch: acting ? 'churchpub' : null, myStewardCaps: () => caps === undefined ? null : caps,
      isDelegated: () => acting, npub: 'npub1x', exportMnemonic: () => '', hasPinLock: () => true, needsPin: false,
      relayAuthed: () => true, packagedOrigin: () => false,
    },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; }, innerWidth: 1200, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    useStewardChurch: () => ({ name: 'Grace', features: {} }), useStewardSafeguard: () => ({ minors: [], approved: [], nophoto: [] }),
    useStewardMembers: () => Array.from({ length: members }, (_, i) => ({ pubkey: 'p' + i, name: 'M' + i })), useStewardGroups: () => [], useStewardRelays: () => [], useStewardStats: () => ({}),
    useStewardActivity: () => [], useStewardRosters: () => [], useStewardAdmitted: () => [], useStewardBlocked: () => [],
    useStewardJoinPolicy: () => false, rosterReadyFrom: () => true, __realMemberCountHeld: null, ...extraWin,
  };
  const Panel = ({ title, children }) => R.createElement('section', { title }, children);
  const mod = loadScreen('app/stew-dashboard.jsx',
    ['DashImportPage', 'ImportOnboardingCard', 'DashOverview', 'StewSetupWizard', 'settingsPageCapOk', 'DataImportHost', 'DashSettings'], {
      React, window: win, location: { hostname: 'app.trinityone.church', host: 'app.trinityone.church', protocol: 'https:' },
      localStorage: win.localStorage, document: { addEventListener() {}, removeEventListener() {} }, navigator: { userAgent: '' },
      setTimeout, clearTimeout, console, fetch: async () => ({ ok: false, json: async () => ({}) }),
      Icon: () => null, Panel, CkModal: ({ title, children }) => R.createElement('div', { title }, children),
      SkConfirm: () => null, GoPublicNote: () => null, GoPublicPanel: () => null, useGoPublicGate: () => ({ blocking: false }),
      churchMarkDataUrl: async () => '', FileReader: class {}, SkQR: () => null, SkPill: () => null, SK_TINT: new Proxy({}, { get: () => ({ bg: '#fff', fg: '#000', bd: '#ccc' }) }),
      WizMeetings: () => null, _wizMeetingId: () => 'e', useStewDialog: () => ({ current: null }), useStewModalOpen: () => {},
      useStewNarrow: () => false,
      Halo: () => null, SkBadge: () => null, SkKey: () => null, DashMealsPanel: () => null, DashMannaPanel: () => null, StewVersion: () => null,
      NetworkAnnounceComposer: () => null, DismissibleNote: (p) => p.children, ConsoleChrome: (p) => p.children, StewHelpButton: () => null,
      StewHelpLink: () => null, churchHandle: () => 'grace', setInterval, clearInterval, CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } },
      StatCard: ({ label }) => R.createElement('div', { 'data-stat': label }), GroupChatModal: () => null,
    });
  return { draw, mod, win };
}
const press = (t, label) => { const b = button(t, label).filter(n => !n.props.disabled); assert.ok(b.length, 'no enabled button reads "' + label + '"; screen says: ' + reads(t)); return b[0].props.onClick(); };
const has = (t, label) => button(t, label).length > 0;

const ALLOWED = ['members', 'groups'], DENIED = ['content', 'finance'];

test('SETTINGS: the Import page is listed and opens the flow for an owner and for a delegate WITH members', () => {
  for (const cfg of [{ caps: undefined, acting: false }, { caps: ALLOWED }]) {
    const { draw, mod } = boot(cfg);
    assert.equal(mod.settingsPageCapOk({ k: 'import' }), true);
    let t = draw(mod.DashImportPage, {});
    assert.equal(MODAL(t).length, 0);
    press(t, 'Start an import'); t = draw(mod.DashImportPage, {});
    assert.ok(MODAL(t).length, 'Start an import must open DataImportModal');
  }
});

test('SETTINGS: an under-capped delegate cannot list the Import page, and cannot reach the mint door through its body', () => {
  const { draw, mod } = boot({ caps: DENIED });
  assert.equal(mod.settingsPageCapOk({ k: 'import' }), false, 'the page must be hidden from the settings list');
  assert.equal(mod.settingsPageCapOk({ k: 'relays' }), true, 'only the import page is cap-filtered');
  const t = draw(mod.DashImportPage, {});
  assert.equal(has(t, 'Start an import'), false, 'no start control for an under-capped delegate: ' + reads(t));
  assert.match(reads(t), /isn’t yours to run/);
  assert.equal(MODAL(t).length, 0);
});

test('HOST: even if a door is left open by mistake, DataImportHost renders NOTHING for an under-capped delegate', () => {
  const denied = boot({ caps: DENIED });
  assert.equal(MODAL(denied.draw(denied.mod.DataImportHost, { onClose() {} })).length, 0, 'the flow (and so the account-minting step) must not draw');
  const ok = boot({ caps: ALLOWED });
  assert.ok(MODAL(ok.draw(ok.mod.DataImportHost, { onClose() {} })).length, 'with members it draws');
});

test('OVERVIEW CARD: shows for an empty church with members, opens the flow; recedes once members exist; absent without members cap', () => {
  const empty = boot({ caps: ALLOWED, members: 0 });
  let t = empty.draw(empty.mod.ImportOnboardingCard, { realCount: 0 });
  assert.ok(has(t, 'Import your people'), 'card must offer the import: ' + reads(t));
  press(t, 'Import your people'); t = empty.draw(empty.mod.ImportOnboardingCard, { realCount: 0 });
  assert.ok(MODAL(t).length, 'the card must open DataImportModal');
  for (const rc of [3, null]) assert.equal(has(empty.draw(empty.mod.ImportOnboardingCard, { realCount: rc }), 'Import your people'), false, 'hidden when realCount=' + rc);
  const denied = boot({ caps: DENIED });
  assert.equal(has(denied.draw(denied.mod.ImportOnboardingCard, { realCount: 0 }), 'Import your people'), false, 'absent without the members cap');
});

test('OVERVIEW (point of use): DashOverview draws the card on an empty church and not on a populated one or without members', () => {
  const cardOn = (cfg) => { const b = boot(cfg); return has(b.draw(b.mod.DashOverview, { onTab() {}, onNewPost() {}, onSettings() {}, onResources() {} }), 'Import your people'); };
  assert.equal(cardOn({ caps: ALLOWED, members: 0 }), true, 'empty church + members cap: card on the Overview');
  assert.equal(cardOn({ caps: ALLOWED, members: 5 }), false, 'populated church: card recedes');
  assert.equal(cardOn({ caps: DENIED, members: 0 }), false, 'no members cap: card absent');
});

test('WIZARD: the last screen offers the import, it opens the flow, it never blocks "Go to dashboard", and an under-capped steward is not offered it', () => {
  const last = (cfg) => { const b = boot({ ...cfg, step: 6 }); return { ...b, tree: b.draw(b.mod.StewSetupWizard, { church: { name: 'Grace' }, onDone() {}, onTab() {}, onSettings() {}, onInvite() {}, onNewPost() {} }) }; };
  const a = last({ caps: ALLOWED });
  assert.ok(has(a.tree, 'Import your existing data'), 'the wizard must offer the import: ' + reads(a.tree));
  assert.ok(has(a.tree, 'Go to dashboard'), 'skipping is just finishing');
  assert.equal(MODAL(a.tree).length, 0);
  press(a.tree, 'Import your existing data');
  const t2 = a.draw(a.mod.StewSetupWizard, { church: { name: 'Grace' }, onDone() {}, onTab() {}, onSettings() {}, onInvite() {}, onNewPost() {} });
  assert.ok(MODAL(t2).length, 'the offer must open DataImportModal');
  assert.ok(has(t2, 'Go to dashboard'));
  assert.equal(has(last({ caps: DENIED }).tree, 'Import your existing data'), false, 'no offer without the members cap');
});

test('SETTINGS LIST (point of use): the real DashSettings lists "Import" with members and omits it for an under-capped delegate', () => {
  const listed = (cfg) => {
    const b = boot(cfg);
    const render = () => b.draw(b.mod.DashSettings, { initialSection: 'identity', onSectionConsumed() {} });
    render();
    return find(render(), n => n.type === 'button' && /(^| )set-item( |$)/.test(String((n.props || {}).className || '')))
      .some(n => reads(n).startsWith('Import'));
  };
  assert.equal(listed({ caps: undefined, acting: false }), true, 'owner sees the Import page in the list');
  assert.equal(listed({ caps: DENIED }), false, 'an under-capped delegate must not see it');
});

// ---- 2026-12-17 owner test findings: (a) the import modal drew as "a window inside a window" from the wizard,
//      (b) generic surfaces hard-coded the one provider's name. ----
const WIZ_PROPS = { church: { name: 'Grace' }, onDone() {}, onTab() {}, onSettings() {}, onInvite() {}, onNewPost() {} };
const PICKER = 'Upload a spreadsheet (CSV)';

test('WIZARD MODAL (point of use): the import flow is NOT drawn inside the wizard panel (a transformed panel clips a fixed modal)', () => {
  const b = boot({ caps: ALLOWED, step: 6 });
  const t1 = b.draw(b.mod.StewSetupWizard, WIZ_PROPS);
  assert.ok(find(t1, n => (n.props || {})['data-stew-modal-panel'] !== undefined).length, 'harness must draw the wizard panel, or this test proves nothing');
  press(t1, 'Import your existing data');
  const t2 = b.draw(b.mod.StewSetupWizard, WIZ_PROPS);
  assert.ok(MODAL(t2).length, 'the import flow must be on screen');
  const panels = find(t2, n => (n.props || {})['data-stew-modal-panel'] !== undefined);
  assert.ok(panels.length, 'wizard panel still drawn behind the modal');
  for (const p of panels) assert.equal(reads(p).includes(PICKER), false, 'the import flow must not be a descendant of the wizard panel');
  assert.ok(has(t2, 'Go to dashboard'), 'the wizard stays behind the modal');
});

test('OTHER DOORS: Import page and onboarding card mount the flow outside any wizard panel', () => {
  const b = boot({ caps: ALLOWED, members: 0 });
  let t = b.draw(b.mod.DashImportPage, {}); press(t, 'Start an import'); t = b.draw(b.mod.DashImportPage, {});
  assert.ok(MODAL(t).length);
  assert.equal(find(t, n => (n.props || {})['data-stew-modal-panel'] !== undefined).filter(p => reads(p).includes(PICKER)).length, 0);
  let c = b.draw(b.mod.ImportOnboardingCard, { realCount: 0 }); press(c, 'Import your people'); c = b.draw(b.mod.ImportOnboardingCard, { realCount: 0 });
  assert.ok(MODAL(c).length);
  assert.equal(find(c, n => (n.props || {})['data-stew-modal-panel'] !== undefined).filter(p => reads(p).includes(PICKER)).length, 0);
});

test('COPY: generic import surfaces do not hard-code ChurchSuite; the provider picker still names it', () => {
  const b = boot({ caps: ALLOWED, members: 0, step: 6 });
  const w = reads(b.draw(b.mod.StewSetupWizard, WIZ_PROPS));
  assert.match(w, /Import your existing data/);
  assert.match(w, /your church software or a spreadsheet/);
  assert.doesNotMatch(w, /ChurchSuite/, 'wizard row: ' + w);
  const page = reads(b.draw(b.mod.DashImportPage, {}));
  assert.match(page, /Moving from church management software\?/);
  assert.equal((page.match(/ChurchSuite/g) || []).length, 0, 'the import page is now generic and must not name ChurchSuite: ' + page);
  assert.match(page, /connect your church software in the desktop app/);
  const card = reads(b.draw(b.mod.ImportOnboardingCard, { realCount: 0 }));
  assert.match(card, /Already using church management software, or a spreadsheet\?/);
  assert.doesNotMatch(card, /ChurchSuite/, 'card: ' + card);
  const settings = boot({ caps: undefined, acting: false });
  const render = () => settings.draw(settings.mod.DashSettings, { initialSection: 'identity', onSectionConsumed() {} });
  render();
  const item = find(render(), n => n.type === 'button' && /(^| )set-item( |$)/.test(String((n.props || {}).className || ''))).map(n => reads(n)).find(s => s.startsWith('Import'));
  assert.ok(item, 'settings list has the Import row');
  assert.match(item, /your church software or a spreadsheet/);
  assert.doesNotMatch(item, /ChurchSuite/, 'settings row: ' + item);
  let pt = b.draw(b.mod.DashImportPage, {}); press(pt, 'Start an import'); pt = b.draw(b.mod.DashImportPage, {});
  assert.match(reads(pt), /Connect ChurchSuite/, 'the real provider button must keep its name');
});

// ---- 2026-12-17 Planning Center connector (people-only): the SHIPPED modal, driven by its own handlers. ----
// The live pull needs a real token and the running Suite; here the bridge is a fake that answers one PCO person.
const PCO_SRC = readFileSync(new URL('../app/planningcenter.jsx', import.meta.url), 'utf8');
function pcoBoot() {
  const win = {};
  const calls = [];
  const bridge = {
    get: async (url) => { calls.push(url); return { status: 200, headers: {}, body: { data: [{ id: '5', attributes: { first_name: 'Ada', last_name: 'Lovelace', child: false } }], meta: { total_count: 1 } } }; },
    post: async () => ({ status: 500, headers: {}, body: null }),
  };
  const b = boot({ caps: ALLOWED, members: 0, extraWin: { __t1NativeHttp: bridge } });
  new Function('window', 'unescape', 'encodeURIComponent', PCO_SRC)(b.win, unescape, encodeURIComponent);
  return { ...b, calls };
}
const openPicker = (b) => { let t = b.draw(b.mod.DashImportPage, {}); press(t, 'Start an import'); return b.draw(b.mod.DashImportPage, {}); };
const checkboxes = (t) => find(t, n => n.type === 'input' && (n.props || {}).type === 'checkbox');

test('PLANNING CENTER (point of use): listed in the source picker, its connect step shows PCO help and not ChurchSuite', () => {
  const b = pcoBoot();
  let t = openPicker(b);
  assert.ok(has(t, 'Connect Planning Center'), 'source list: ' + reads(t));
  assert.ok(has(t, 'Connect ChurchSuite'));
  press(t, 'Connect Planning Center'); t = b.draw(b.mod.DashImportPage, {});
  const modal = find(t, n => (n.props || {}).title === 'Bring your data in');
  assert.ok(modal.length >= 1, 'the import modal is on screen');
  const said = reads(modal[modal.length - 1]);
  assert.match(said, /In Planning Center, create a Personal Access Token/);
  assert.doesNotMatch(said, /ChurchSuite/, 'PCO connect step must not mention ChurchSuite: ' + said);
});

test('PLANNING CENTER (point of use): after Connect the scope step offers People ONLY (ChurchSuite three: see data-import-surfaces test)', async () => {
  const b = pcoBoot();
  let t = openPicker(b);
  press(t, 'Connect Planning Center'); t = b.draw(b.mod.DashImportPage, {});
  find(t, n => n.type === 'input' && n.props.type === 'text')[0].props.onChange({ target: { value: 'app-id' } }); t = b.draw(b.mod.DashImportPage, {});
  find(t, n => n.type === 'input' && n.props.type === 'password')[0].props.onChange({ target: { value: 'sekret' } }); t = b.draw(b.mod.DashImportPage, {});
  await press(t, 'Connect'); t = b.draw(b.mod.DashImportPage, {});
  assert.ok(b.calls.length >= 1 && b.calls.every(u => u.startsWith('https://api.planningcenteronline.com/')), 'only the PCO host is dialled: ' + b.calls);
  { const m = find(t, n => (n.props || {}).title === 'Bring your data in'); t = m[m.length - 1]; }
  const boxes = checkboxes(t);
  assert.equal(boxes.length, 1, 'exactly one scope checkbox for PCO: ' + reads(t));
  assert.deepEqual(boxes.map(x => !!x.props.checked), [true]);
  assert.match(reads(t), /People/);
  assert.doesNotMatch(reads(t), /Groups|Events/, 'no Groups/Events offered for PCO: ' + reads(t));
});

// ---- the connector libs must actually be LOADED by every console page that carries the import modal.
// (HTML, so text-matching is allowed here.) Without the tags window.ChurchSuiteImport / PlanningCenterImport are
// undefined and the live connectors are dead in the real console, while every unit test still passes.
for (const page of ['steward.html', 'finance.html']) {
  test('LOAD GUARD: ' + page + ' loads both connector libs (churchsuite.jsx and planningcenter.jsx) as babel scripts', () => {
    const html = readFileSync(new URL('../' + page, import.meta.url), 'utf8');
    assert.ok(html.includes('app/stew-dashboard.jsx'), page + ' must still carry the import modal, or this guard is stale');
    for (const lib of ['churchsuite', 'planningcenter']) {
      const tags = html.split('\n').filter(l => /^\s*<script type="text\/babel" src="app\/(?:churchsuite|planningcenter)\.jsx"><\/script>/.test(l) && l.includes('app/' + lib + '.jsx'));
      assert.equal(tags.length, 1, page + ' must load app/' + lib + '.jsx exactly once');
    }
  });
}
