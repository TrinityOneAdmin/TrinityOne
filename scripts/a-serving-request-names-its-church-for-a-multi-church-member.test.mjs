// A SERVING REQUEST NAMES ITS CHURCH FOR A MEMBER OF 2+ CHURCHES (and says nothing to a member of one).
// Run: node --test scripts/a-serving-request-names-its-church-for-a-multi-church-member.test.mjs
//
// The "Can you serve?" feed is ONE cross-church subscription; every item carries .church (hex). Before this,
// nothing named it, and the bell stamped the ACTIVE church on a request from another. Each test DRAWS the shipped
// component (rule 1) and reads rendered text (rule 3); B5 runs the pure notifServingItems.
// NOT TESTED: that app.jsx passes the per-item resolver (App() cannot be rendered) nor the Today-strip JSX
// itself (svStripChurch, which both Today and chat call, is covered directly + via the chat sibling).
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { fakeReact, appBrowser, loadApp } from './app-screens.mjs';
import { loadServing, baseCtx, nodeText, slot } from './serving-screen-harness.mjs';
import { loadScreen, miniReact } from './render-jsx-screen.mjs';

const A = 'A'.repeat(64), B = 'B'.repeat(64);
const toPub = (np) => np === 'npub1a' ? A : np === 'npub1b' ? B : '';
const TWO = [{ id: 'npub1a', npub: 'npub1a', name: 'St Aidan' }, { id: 'npub1b', npub: 'npub1b', name: 'Grace Chapel' }];
const ONE = [TWO[0]];
let h;
before(() => { h = loadServing(); h.window.Fellowship.toPub = toPub; });
const screen = (ctx) => { h.r.reset(); const t = h.mod.ServingScreen({ open: true, onClose() {}, ctx, docked: false }); h.r.flush(); return t; };
const multi = (over = {}) => baseCtx({ churches: TWO, activeChurch: 'npub1a', ...over });

test('B1: multi-church pending rows each name their OWN church', () => {
  const out = nodeText(screen(multi({ servPending: [slot({ id: 'rA', church: A }), slot({ id: 'rB', church: B, role: 'Reader' })] })));
  assert.match(out, /St Aidan/); assert.match(out, /Grace Chapel/);
});
test('B1b: a request from church B is not labelled with the active church A', () => {
  const out = nodeText(screen(multi({ servPending: [slot({ id: 'rB', church: B })] })));
  assert.match(out, /Grace Chapel/); assert.doesNotMatch(out, /St Aidan/);
});
test('B2: a single-church member sees NO church label (2026-09-11 UI preserved)', () => {
  const out = nodeText(screen(baseCtx({ churches: ONE, activeChurch: 'npub1a', servPending: [slot({ id: 'rA', church: A })] })));
  assert.match(out, /Welcome · Greeter/, 'control: the row is on screen');
  assert.doesNotMatch(out, /St Aidan/);
});
test('B2b: an unresolved church name is omitted, not shown as a placeholder', () => {
  const ch = [{ id: 'npub1a', npub: 'npub1a', name: 'St Aidan' }, { id: 'npub1b', npub: 'npub1b', name: '' }];
  const out = nodeText(screen(multi({ churches: ch, servPending: [slot({ id: 'rB', church: B })] })));
  assert.match(out, /Welcome · Greeter/); assert.doesNotMatch(out, /Unknown|Your church/);
});
test('B3: the confirmed hero and the upcoming rows name the active church when multi-church', () => {
  const nx = slot({ id: 'c1', church: undefined }); delete nx.church;
  const up = slot({ id: 'c2', date: '2099-10-11', teamName: 'Music' }); delete up.church;
  const out = nodeText(screen(multi({ servNext: nx, servConfirmed: [nx, up] })));
  assert.ok((out.match(/St Aidan/g) || []).length >= 2, 'hero and upcoming row should both name the church: ' + out);
  const one = nodeText(screen(baseCtx({ churches: ONE, activeChurch: 'npub1a', servNext: nx, servConfirmed: [nx, up] })));
  assert.doesNotMatch(one, /St Aidan/);
});
test('B3b: a still-locked request names its church, never its content', () => {
  const lk = { id: 'L1', church: B, _locked: true, ts: 1 };
  const out = nodeText(screen(multi({ servPending: [lk] })));
  assert.match(out, /you can’t open yet/); assert.match(out, /Grace Chapel/);
  assert.doesNotMatch(nodeText(screen(baseCtx({ churches: ONE, activeChurch: 'npub1a', servPending: [lk] }))), /St Aidan|Grace/);
});
test('B4: the respond sheet names the request\'s church', () => {
  const t = h.mod.RespondSheet({ open: true, req: slot({ church: B }), onClose() {}, onSwap() {}, ctx: multi() });
  assert.match(nodeText(t), /Grace Chapel/);
  const t1 = h.mod.RespondSheet({ open: true, req: slot({ church: A }), onClose() {}, onSwap() {}, ctx: baseCtx({ churches: ONE, activeChurch: 'npub1a' }) });
  assert.doesNotMatch(nodeText(t1), /St Aidan/);
});

// B5 — the bell
const { React: MR } = miniReact();
const ex = loadScreen('app/screens-extras.jsx', ['notifServingItems'], { React: MR, window: { Fellowship: {}, addEventListener() {}, removeEventListener() {} } });
test('B5: each bell row names the church that SENT it, not the active church', () => {
  const reqs = [{ id: 'rA', church: A, role: 'Greeter', teamName: 'Welcome', date: '2099-10-04', ts: 5 }, { id: 'rB', church: B, role: 'Reader', teamName: 'Word', date: '2099-10-04', ts: 6 }];
  const rows = ex.notifServingItems(reqs, '2026-01-01', (cp) => cp === A ? 'St Aidan' : cp === B ? 'Grace Chapel' : 'Your church');
  assert.equal(rows.find(r => r.id === 'req:rA').group, 'St Aidan');
  assert.equal(rows.find(r => r.id === 'req:rB').group, 'Grace Chapel');
  assert.equal(ex.notifServingItems(reqs, '2026-01-01', 'Only')[0].group, 'Only', 'a plain string still works');
});

// B6 — the chat ServingEntry sibling (and svStripChurch, shared with the Today strip)
test('B6: chat ServingEntry names the church (multi) and not (single); pending spanning churches is summarised', () => {
  const r = fakeReact(); const env = appBrowser(); const w = env.window;
  w.Bible = { loaded: true, subscribe: () => () => {} }; w.TrinityData = {};
  w.MyData = { on: () => () => {}, list: () => [], settings: { get: () => ({}) }, count: () => 0, set: () => {} };
  w.Fellowship.toPub = toPub;
  const mod = loadApp({ React: r.React, window: w, expr: '({ ServingEntry, svStripChurch })', vendor: ['engine.js'] });
  const draw = (ctx) => { r.reset(); const t = mod.ServingEntry({ ctx }); r.flush(); return nodeText(t); };
  const nx = slot({ id: 'c1' }); delete nx.church;
  const base = { church: { name: 'St Aidan' }, openServing() {}, care: { settings: {} } };
  assert.match(draw({ ...base, churches: TWO, activeChurch: 'npub1a', servNext: nx }), /You’re serving · Welcome · Greeter · St Aidan/);
  assert.doesNotMatch(draw({ ...base, churches: ONE, activeChurch: 'npub1a', servNext: nx }), /St Aidan/);
  assert.match(draw({ ...base, churches: TWO, activeChurch: 'npub1a', servPending: [slot({ church: B })] }), /1 request waiting for your reply · Grace Chapel/);
  assert.match(draw({ ...base, churches: TWO, activeChurch: 'npub1a', servPending: [slot({ id: 'x', church: A }), slot({ id: 'y', church: B })] }), /2 requests waiting for your reply · 2 churches/);
  assert.equal(mod.svStripChurch({ churches: ONE, activeChurch: 'npub1a' }, [slot({ church: A })], null), '');
});
