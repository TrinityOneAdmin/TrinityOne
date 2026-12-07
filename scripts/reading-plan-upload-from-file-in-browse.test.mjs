// A MEMBER CAN ADD A READING PLAN FROM A FILE, ON THE READING PLANS > BROWSE TAB.   Run: node --test scripts/reading-plan-upload-from-file-in-browse.test.mjs
// Scope: TrinityOne-internal/SCOPE-reading-plan-upload-2026-12-06.md. Formats: steward .md/.txt template AND a small .json.
// POINT OF USE (rules 1, 3): the REAL PlansScreen, PlanDetail, planReadBarShown and TodayScreen are compiled and drawn; the REAL parser
// (app/plan-upload.jsx) is run; ctx.addMyPlan / ctx.deleteMyPlan / ctx.setPlanInMine are SLICED OUT OF app/app.jsx and run. Nothing matches text in app/*.jsx
// (the slice anchors are only used to FIND a function, then it is executed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadScreen, miniReact, find, texts, button, reads } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const APP = readFileSync(ROOT + 'app/app.jsx', 'utf8');
const Stub = n => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
const BottomSheet = ({ open, children }) => (open ? children : null);

// ── the shipped pieces ──
function upfLib() {
  const { React } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  return loadScreen('app/plan-upload.jsx', ['upfParsePlan', 'upfAddMyPlan', 'upfDeleteMyPlan', 'upfUnresolved', 'UpfAddFromFile', 'UpfDeleteSheet', 'UpfAddSheet'], { React, window: {}, Icon, BottomSheet });
}
const U = upfLib();
const parse = U.upfParsePlan;

// ctx members cut out of app.jsx's ctx literal between their key and the next, then RUN
function liftCtx(startKey, endKey, scope) {
  const a = APP.indexOf('\n    ' + startKey + ':'), b = APP.indexOf('\n    ' + endKey + ':', a);
  assert.ok(a > 0 && b > a && APP.indexOf('\n    ' + startKey + ':', a + 1) < 0, 're-anchor: ' + startKey);
  const names = Object.keys(scope);
  return new Function(...names, 'return ({' + APP.slice(a, b) + '\n});')(...names.map(k => scope[k]))[startKey];
}
// a one-line member of the ctx literal ('    key: <expr>,')
function liftLine(key, scope) {
  const a = APP.indexOf('\n    ' + key + ':'); assert.ok(a > 0 && APP.indexOf('\n    ' + key + ':', a + 1) < 0, 're-anchor: ' + key);
  const b = APP.indexOf('\n', a + 1);
  const names = Object.keys(scope);
  return new Function(...names, 'return ({' + APP.slice(a, b) + '\n});')(...names.map(k => scope[k]))[key];
}
function liftSetPlanInMine(scope) {
  const a = APP.indexOf('\n    setPlanInMine:'), b = APP.indexOf('\n    },\n  };', a);
  assert.ok(a > 0 && b > a, 're-anchor: setPlanInMine');
  const names = Object.keys(scope);
  return new Function(...names, 'return ({' + APP.slice(a, b) + '\n    }\n});')(...names.map(k => scope[k])).setPlanInMine;
}

const MD_FILE = `# Advent at Home\n\n*Four short readings for the weeks before Christmas.*\n\n## Series 1 of "Advent"\n\n### Day 7 — The promise\n**Read: Isaiah 9:1–7**\n\n### Day 9 — The angel\n**Read: Luke 1:26–38**\n\n### Day 2 — The song\n**Read: Luke 1:46-55**\n`;
const JSON_FILE = JSON.stringify({ 'trinityone-plan': 1, title: 'Three Psalms', sub: 'Short', tag: 'Psalms', blurb: 'b', days: [{ ref: 'Psalm 1', label: 'Blessed' }, { ref: 'Psalm 23' }, { ref: 'Psalm 100', label: 'Thanks' }] });

// ── 1. THE PARSER (lifted and run) ──
test('.md template: title, tag, blurb, renumbered days 1..n, dashes normalised, plan has no id', () => {
  const r = parse('advent.md', MD_FILE);
  assert.equal(r.ok, true);
  assert.equal(r.plan.title, 'Advent at Home');
  assert.equal(r.plan.tag, 'Advent');
  assert.match(r.plan.blurb, /Four short readings/);
  assert.deepEqual(r.plan.days.map(d => d.d), [1, 2, 3], 'the file\'s own day numbers (7, 9, 2) leaked through');
  assert.deepEqual(r.plan.days.map(d => d.ref), ['Isaiah 9:1-7', 'Luke 1:26-38', 'Luke 1:46-55']);
  assert.equal(r.plan.days[0].label, 'The promise');
  assert.equal(r.plan.len, 3);
  assert.ok(!('id' in r.plan));
});
test('.json: happy path, label defaults to the ref', () => {
  const r = parse('p.json', JSON_FILE);
  assert.equal(r.ok, true);
  assert.equal(r.plan.title, 'Three Psalms'); assert.equal(r.plan.tag, 'Psalms');
  assert.deepEqual(r.plan.days, [{ d: 1, ref: 'Psalm 1', label: 'Blessed' }, { d: 2, ref: 'Psalm 23', label: 'Psalm 23' }, { d: 3, ref: 'Psalm 100', label: 'Thanks' }]);
});
test('.md bare reference per line (and .txt, and CRLF)', () => {
  const r = parse('my-john-plan.txt', 'John 1\r\nJohn 2\r\n\r\nJohn 3\r\n');
  assert.equal(r.ok, true);
  assert.equal(r.plan.title, 'my john plan');
  assert.deepEqual(r.plan.days.map(d => d.ref), ['John 1', 'John 2', 'John 3']);
  const crlf = parse('a.md', MD_FILE.replace(/\n/g, '\r\n'));
  assert.equal(crlf.ok, true); assert.equal(crlf.plan.days.length, 3);
});
test('refusals: empty, whitespace, binary, malformed JSON, wrong JSON shape, non-string', () => {
  assert.deepEqual(parse('a.md', ''), { ok: false, reason: 'no-readings' });
  assert.deepEqual(parse('a.md', '  \n \n'), { ok: false, reason: 'no-readings' });
  assert.equal(parse('a.md', 'John 1\u0000\u0001\u0002').reason, 'unreadable');
  assert.equal(parse('a.md', '\u0001\u0002\u0003\u0004\u0005\u0006\u0007\u0008\u0001\u0002\u0003 John 1').reason, 'unreadable');
  assert.equal(parse('a.json', '{ not json').reason, 'unreadable');
  assert.equal(parse('a.json', '[1,2]').reason, 'unreadable');
  assert.equal(parse('a.json', JSON.stringify({ title: 'x', days: [{ ref: 'John 1' }] })).reason, 'unreadable', 'JSON without the schema marker was accepted');
  assert.equal(parse('a.json', JSON.stringify({ 'trinityone-plan': 1, days: 'John 1' })).reason, 'unreadable');
  assert.equal(parse('a.json', JSON.stringify({ 'trinityone-plan': 1, days: [{ ref: 5 }, null, {}] })).reason, 'no-readings');
  assert.equal(parse('a.md', null).reason, 'unreadable');
});
test('size and day caps: 10 MB and 257 KB refused, 400 days ok, 401 days refused (both formats), JSON never parsed when oversize', () => {
  assert.equal(parse('a.md', 'John 1\n'.repeat(1.5e6)).reason, 'too-big');
  assert.equal(parse('a.json', ' '.repeat(257 * 1024)).reason, 'too-big');
  const lines = (n) => Array.from({ length: n }, (_, i) => 'John ' + (i + 1)).join('\n');
  assert.equal(parse('a.txt', lines(400)).ok, true);
  assert.equal(parse('a.txt', lines(401)).reason, 'too-many-days');
  const js = (n) => JSON.stringify({ 'trinityone-plan': 1, days: Array.from({ length: n }, (_, i) => ({ ref: 'John ' + (i + 1) })) });
  assert.equal(parse('a.json', js(400)).ok, true);
  assert.equal(parse('a.json', js(401)).reason, 'too-many-days');
  const orig = JSON.parse; let parsed = 0; JSON.parse = (...a) => { parsed++; return orig(...a); };
  try { parse('a.json', '{"x":"' + 'y'.repeat(300 * 1024) + '"}'); } finally { JSON.parse = orig; }
  assert.equal(parsed, 0, 'JSON.parse ran on an oversize blob');
});
test('line caps: ref cut at 120, label at 80', () => {
  const r = parse('a.md', '### Day 1 — ' + 'L'.repeat(300) + '\n**Read: ' + 'John 3 '.repeat(60) + '**\n');
  assert.equal(r.ok, true);
  assert.ok(r.plan.days[0].label.length <= 80); assert.ok(r.plan.days[0].ref.length <= 120);
  const t = parse('a.txt', 'R'.repeat(5000));
  assert.ok(t.plan.days[0].ref.length <= 120);
});
test('accent, id and len are NEVER read from the file: hostile accent/id/len in .json and .md come out as a palette value, no id, real len', () => {
  const hostile = ['url(https://evil.example/x.png)', 'javascript:alert(1)', '<script>alert(1)</script>', 'red; background:url(x)'];
  const PAL = ['var(--clay)', 'var(--sage)', 'var(--gold)'];
  for (const h of hostile) {
    const r = parse('a.json', JSON.stringify({ 'trinityone-plan': 1, title: 'T', accent: h, id: 'church-1', len: 9999, '__proto__': { accent: h }, constructor: { x: 1 }, d: 5, days: [{ ref: 'John 1', accent: h, id: 'x', d: 99 }] }));
    assert.equal(r.ok, true);
    assert.ok(PAL.includes(r.plan.accent), 'accent escaped the palette: ' + r.plan.accent);
    assert.ok(!('id' in r.plan)); assert.equal(r.plan.len, 1);
    assert.deepEqual(Object.keys(r.plan).sort(), ['accent', 'blurb', 'days', 'len', 'sub', 'tag', 'title']);
    assert.deepEqual(Object.keys(r.plan.days[0]).sort(), ['d', 'label', 'ref']);
    assert.equal(r.plan.days[0].d, 1);
    const m = parse('a.md', '# T\n*blurb*\n## Series 1 of "Tag"\naccent: ' + h + '\n### Day 1 — x\n**Read: John 1**\n');
    assert.ok(PAL.includes(m.plan.accent));
  }
});
test('text is sanitised: bidi, zero-width, control characters and BOM stripped from title, tag, sub, label, blurb, ref', () => {
  const dirty = 'A‮B​C⁦D\u0007E﻿F­G';
  const r = parse('a.json', JSON.stringify({ 'trinityone-plan': 1, title: dirty, sub: dirty, tag: dirty, blurb: dirty, days: [{ ref: 'John​ 1‮', label: dirty }] }));
  const all = [r.plan.title, r.plan.sub, r.plan.tag, r.plan.blurb, r.plan.days[0].ref, r.plan.days[0].label].join('|');
  assert.doesNotMatch(all, /[\u0000-\u001f\u007f-\u009f­​-‏‪-‮⁠-⁯﻿]/);
  assert.match(r.plan.title, /^A B C D E F G$/);
  const m = parse('a.md', '# T‮itle\n### Day 1 — La​bel\n**Read: Jo\u0007hn 1**\n');
  assert.doesNotMatch(m.plan.title + m.plan.days[0].label + m.plan.days[0].ref, /[\u0000-\u001f​-‏‪-‮]/);
  // markup stays inert TEXT: the parser keeps it as characters, the screens only ever draw React children
  assert.equal(parse('a.json', JSON.stringify({ 'trinityone-plan': 1, title: '<img src=x onerror=1>', days: [{ ref: 'John 1' }] })).plan.title, '<img src=x onerror=1>');
});

// ── 2. STORAGE (the shipped functions, run) ──
function settingsStore(init = {}) {
  const o = { ...init };
  return { o, get: (k, d) => (k in o ? o[k] : d), set: (k, v) => { o[k] = JSON.parse(JSON.stringify(v)); } };
}
test('upfAddMyPlan mints a mine- id, follows it, rebuilds the plan from a whitelist; refuses duplicates, >30 plans, >1 MB', () => {
  const S = settingsStore();
  const parsed = parse('a.md', MD_FILE).plan;
  const r = U.upfAddMyPlan(S, { ...parsed, id: 'church-1', accent: 'url(x)', len: 9999, evil: 1 });
  assert.equal(r.ok, true);
  assert.match(r.plan.id, /^mine-[0-9a-z]+$/);
  assert.equal(r.plan.len, 3); assert.equal(r.plan.accent === 'url(x)', false); assert.ok(!('evil' in r.plan));
  assert.deepEqual(S.o.plansFollowed, [r.plan.id]);
  assert.equal(S.o.myPlans.length, 1);
  assert.equal(U.upfAddMyPlan(S, parsed).reason, 'already');
  for (let i = 0; i < 29; i++) assert.equal(U.upfAddMyPlan(S, { title: 'P' + i, days: [{ ref: 'John ' + (i + 1) }] }).ok, true);
  assert.equal(S.o.myPlans.length, 30);
  assert.equal(U.upfAddMyPlan(S, { title: 'one more', days: [{ ref: 'John 1' }] }).reason, 'full');
  const S2 = settingsStore({ myPlans: Array.from({ length: 5 }, (_, i) => ({ id: 'mine-' + i, title: 'big' + i, days: [{ d: 1, ref: 'x' + i, label: 'y'.repeat(UPF_PAD) }], pad: 'z'.repeat(250 * 1024) })) });
  assert.equal(U.upfAddMyPlan(S2, { title: 'n', days: [{ ref: 'John 1' }] }).reason, 'full');
});
const UPF_PAD = 5;
test('upfDeleteMyPlan removes myPlans, plansFollowed, plans and plansLast for that plan only, and refuses a non-uploaded id', () => {
  const S = settingsStore({ plansFollowed: ['john21'], plans: { john21: [1], 'church-1': [2] }, plansLast: { john21: 5 } });
  const id = U.upfAddMyPlan(S, parse('a.md', MD_FILE).plan).plan.id;
  S.set('plans', { ...S.o.plans, [id]: [1, 2] }); S.set('plansLast', { ...S.o.plansLast, [id]: 99 });
  assert.equal(U.upfDeleteMyPlan(S, 'church-1'), false);
  assert.deepEqual(S.o.plans['church-1'], [2], 'a church plan\'s progress was touched');
  assert.equal(U.upfDeleteMyPlan(S, id), true);
  assert.deepEqual(S.o.myPlans, []); assert.deepEqual(S.o.plansFollowed, ['john21']);
  assert.ok(!(id in S.o.plans) && !(id in S.o.plansLast));
  assert.deepEqual(S.o.plans.john21, [1]); assert.equal(S.o.plansLast.john21, 5);
});
test('the shipped ctx.addMyPlan / ctx.deleteMyPlan / ctx.setPlanInMine (cut out of app.jsx and run) reach the same storage', () => {
  const S = settingsStore();
  const MD = { settings: S };
  const add = liftLine('addMyPlan', { upfAddMyPlan: U.upfAddMyPlan, MD, plrNotePlanStart() {} });
  const del = liftLine('deleteMyPlan', { upfDeleteMyPlan: U.upfDeleteMyPlan, MD });
  const spm = liftSetPlanInMine({ MD, upfDeleteMyPlan: U.upfDeleteMyPlan, plrNotePlanStart() {} });
  const r = add(parse('a.md', MD_FILE).plan);
  assert.equal(r.ok, true); assert.equal(S.o.myPlans.length, 1);
  spm(r.plan.id, true, false); assert.equal(S.o.myPlans.length, 1, 'adding a custom plan via setPlanInMine must not drop it');
  spm('john21', true, false); assert.deepEqual(S.o.plansFollowed.sort(), ['john21', r.plan.id].sort(), 'the existing discover-plan behaviour changed');
  spm('church-1', false, true); assert.deepEqual(S.o.plansHidden, ['church-1'], 'the existing church-plan hide changed');
  del(r.plan.id); assert.deepEqual(S.o.myPlans, []);
});

// ── 3. POINT OF USE: the Browse tab ──
class FakeFileReader { readAsText(f) { Promise.resolve().then(() => { this.result = f.__text; this.onload && this.onload(); }); } }
function world({ churchPlans = [], settings = {} } = {}) {
  const S = settingsStore(settings);
  const MD = { settings: S };
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const Bible = { parseRef: (r) => { const m = /^(John|Luke|Psalm) (\d+)/.exec(r); return m ? { book: { John: 43, Luke: 42, Psalm: 19 }[m[1]], chap: +m[2] } : null; }, books: () => [43, 42, 19] };
  const win = { TrinityData: { PLANS: [] }, Bible, localStorage: { getItem: () => null, setItem() {} } };
  const toasts = [];
  const add = liftLine('addMyPlan', { upfAddMyPlan: U.upfAddMyPlan, MD, plrNotePlanStart() {} });
  const del = liftLine('deleteMyPlan', { upfDeleteMyPlan: U.upfDeleteMyPlan, MD });
  const lib = loadScreen('app/plan-upload.jsx', ['UpfAddFromFile', 'UpfDeleteSheet'], { React, window: win, Icon, BottomSheet });
  globalThis.FileReader = FakeFileReader;
  const globals = { React, window: win, Icon, BottomSheet, UpfAddFromFile: lib.UpfAddFromFile, UpfDeleteSheet: lib.UpfDeleteSheet, FileReader: FakeFileReader,
    ScreenScroll: ({ children }) => children, ReadPlansTabs: Stub('ReadPlansTabs'), SectionLabel: ({ children }) => children, Overlay: ({ children }) => children,
    groupDevosBySeries: () => ({ groups: [], singles: [] }), DevoSeriesHero: Stub('x'), DevoSeriesCard: Stub('y'), DevoCard: Stub('z'), console, setTimeout, clearTimeout };
  const sc = loadScreen('app/screens-plans.jsx', ['PlansScreen', 'PlanDetail', 'planReadBarShown'], globals);
  const ctx = {
    get churchPlans() { return churchPlans; }, church: { name: 'Grace' }, planProgress: {}, planLast: {}, openPlan() {}, openPlanDay() {}, churchDevos: [],
    get myPlans() { return S.get('myPlans', []); }, get plansFollowed() { return S.get('plansFollowed', []); }, plansHidden: [],
    get planProgressNow() { return S.get('plans', {}); },
    addMyPlan: add, deleteMyPlan: del, toast: (m) => toasts.push(m), setPlanInMine() {},
  };
  Object.defineProperty(ctx, 'planProgress', { get: () => S.get('plans', {}) });
  Object.defineProperty(ctx, 'planLast', { get: () => S.get('plansLast', {}) });
  const screen = () => draw(sc.PlansScreen, { ctx });
  const tab = (label) => { button(screen(), label)[0].props.onClick(); return screen(); };
  const inputOf = (tree) => find(tree, n => n.type === 'input' && 'data-plan-file-input' in n.props)[0];
  const tick = () => new Promise(r => setTimeout(r, 5));
  const fileOf = (name, text, size) => ({ name, size: size == null ? text.length : size, __text: text });
  const pick = async (name, text, size) => { inputOf(screen()).props.onChange({ target: { files: [fileOf(name, text, size)], value: 'x' } }); await tick(); return screen(); };
  const pickMany = async (files) => { inputOf(screen()).props.onChange({ target: { files: files.map(f => fileOf(...f)), value: 'x' } }); await tick(); return screen(); };
  return { S, ctx, sc, screen, tab, pick, pickMany, toasts, win, draw, React, Icon, inputOf };
}
const has = (tree, attr) => find(tree, n => n.props && attr in n.props).length;

test('POINT OF USE: the Browse tab carries the floating "+" (add a reading plan from a file) with a multi-file input, in BOTH the empty and the church-plans state, and no other tab does', () => {
  const empty = world().tab('Browse');
  assert.equal(has(empty, 'data-plans-empty'), 1, 'not the empty state');
  assert.equal(has(empty, 'data-plan-from-file'), 1, 'no add-from-file button in the EMPTY Browse state');
  const fab = find(empty, n => n.type === 'button' && 'data-plan-from-file' in n.props)[0];
  assert.equal(fab.props['aria-label'], 'Add a reading plan from a file');
  assert.equal(fab.props.style.position, 'absolute'); assert.match(fab.props.style.right, /16px/); assert.equal(fab.props.style.left, undefined, 'the FAB must be bottom-RIGHT');
  assert.match(fab.props.style.bottom, /74px/, 'the FAB does not clear the 66px tab bar + gap'); assert.equal(fab.props.style.width, 56);
  const inp = find(empty, n => n.type === 'input' && 'data-plan-file-input' in n.props)[0];
  assert.match(inp.props.accept, /\.md/); assert.match(inp.props.accept, /\.json/); assert.equal(inp.props.type, 'file'); assert.equal(inp.props.multiple, true);
  const CH = { id: 'church-1', title: 'Advent at Grace', sub: '', tag: 'A', accent: 'var(--sage)', len: 1, days: [{ d: 1, ref: 'John 1', label: 'x' }] };
  const withPlans = world({ churchPlans: [CH] }).tab('Browse');
  assert.equal(has(withPlans, 'data-plans-empty'), 0);
  assert.equal(has(withPlans, 'data-plan-from-file'), 1, 'no add-from-file button when the church HAS plans');
  const w3 = world({ churchPlans: [CH] });
  assert.equal(has(w3.screen(), 'data-plan-from-file'), 0, 'the + floats on My Plans');
  assert.equal(has(w3.tab('Devotionals'), 'data-plan-from-file'), 0, 'the + floats on Devotionals');
  assert.equal(has(w3.tab('Browse'), 'data-plan-from-file'), 1);
});
test('POINT OF USE: pick a .md -> preview (title, day count, readings) -> editable title -> Add -> My Plans, toast, stored', async () => {
  const w = world();
  w.tab('Browse');
  let t = await w.pick('advent.md', MD_FILE);
  assert.equal(has(t, 'data-upf-preview'), 1, 'no preview sheet after picking a file');
  const all = reads(t);
  assert.match(all, /3 days/); assert.match(all, /Day 1 · Isaiah 9:1-7/); assert.match(all, /Day 3 · Luke 1:46-55/);
  assert.equal(find(t, n => n.type === 'input' && 'data-upf-title' in n.props)[0].props.value, 'Advent at Home');
  assert.match(reads(t), /1 reading isn.t in this Bible translation/, 'the unresolved-reading warning is missing (Isaiah is not in the stub translation)');
  find(t, n => n.type === 'input' && 'data-upf-title' in n.props)[0].props.onChange({ target: { value: 'Our Advent' } });
  t = w.screen();
  assert.equal(find(t, n => n.type === 'input' && 'data-upf-title' in n.props)[0].props.value, 'Our Advent');
  assert.equal(w.S.o.myPlans, undefined, 'stored before the member confirmed');
  find(t, n => n.type === 'button' && 'data-upf-confirm' in n.props)[0].props.onClick();
  assert.equal(w.S.o.myPlans.length, 1); assert.equal(w.S.o.myPlans[0].title, 'Our Advent');
  assert.ok(w.S.o.plansFollowed.includes(w.S.o.myPlans[0].id));
  assert.ok(w.toasts.some(m => /Our Advent/.test(m)), 'no toast');
  assert.equal(has(w.screen(), 'data-upf-preview'), 0, 'the sheet stayed open');
});
test('POINT OF USE: after Add the screen switches to My Plans and lists the plan', async () => {
  const w = world();
  w.tab('Browse');
  const t = await w.pick('p.json', JSON_FILE);
  find(t, n => n.type === 'button' && 'data-upf-confirm' in n.props)[0].props.onClick();
  const s = texts(w.screen()).join(' | ');
  assert.match(s, /Three Psalms/); assert.match(s, /Begin · Day 1/, 'not on My Plans / not listed there');
  assert.equal(has(w.screen(), 'data-plan-from-file'), 0, 'the + is still showing on My Plans');
});
test('errors reach the member in words: too big BEFORE the read, unreadable, no readings, too many days, already added', async () => {
  const w = world(); w.tab('Browse');
  let reads = 0; const orig = FakeFileReader.prototype.readAsText; FakeFileReader.prototype.readAsText = function (f) { reads++; return orig.call(this, f); };
  try {
    let t = await w.pick('big.md', 'John 1', 300 * 1024);
    assert.match(texts(t).join(' '), /too big/); assert.equal(reads, 0, 'an oversize file was read before being refused');
    t = await w.pick('a.md', ''); assert.match(texts(t).join(' '), /No readings found/);
    t = await w.pick('a.json', '{nope'); assert.match(texts(t).join(' '), /can.t read that file/);
    t = await w.pick('a.txt', Array.from({ length: 401 }, (_, i) => 'John ' + (i + 1)).join('\n')); assert.match(texts(t).join(' '), /Too many days/);
    assert.equal(w.S.o.myPlans, undefined);
    t = await w.pick('a.md', MD_FILE); find(t, n => n.type === 'button' && 'data-upf-confirm' in n.props)[0].props.onClick();
    w.tab('Browse'); t = await w.pick('a.md', MD_FILE); find(t, n => n.type === 'button' && 'data-upf-confirm' in n.props)[0].props.onClick();
    assert.match(texts(w.screen()).join(' '), /Already added/); assert.equal(w.S.o.myPlans.length, 1);
  } finally { FakeFileReader.prototype.readAsText = orig; }
});

// ── 4. THE UNIONS: the read bar and Today ──
function addedWorld() {
  const w = world();
  const r = w.ctx.addMyPlan(parse('p.json', JSON_FILE).plan);
  return { w, plan: r.plan };
}
test('POINT OF USE: opening a day of an uploaded plan shows the read bar (planReadBarShown unions myPlans)', () => {
  const { w, plan } = addedWorld();
  const d = plan.days[0];
  const ctx = { ...w.ctx, churchPlans: [], myPlans: w.ctx.myPlans, planRead: { plan, day: d, loc: { book: 19, chap: 1 }, church: 'A' }, planChurch: 'A' };
  w.win.Bible = { parseRef: (r) => ({ book: 19, chap: 1 }) };
  // same loc object identity, as the reader holds it
  ctx.planRead.loc = ctx.planRead.loc;
  assert.equal(w.sc.planReadBarShown(ctx, ctx.planRead.loc), true, 'no read bar for an uploaded plan');
  assert.equal(w.sc.planReadBarShown({ ...ctx, myPlans: [] }, ctx.planRead.loc), false, 'the bar shows for a plan that no longer exists');
});
function todayOf({ myPlans, progress, planLast = {} }) {
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const date = new Date('2026-09-30T09:00:00Z');
  const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const win = { addEventListener() {}, removeEventListener() {}, innerWidth: 360, localStorage,
    Fellowship: { subscribeCareRequests: () => () => {}, cancelCareRequest() {}, childCareAudience: async () => [] }, ChurchBadge: Stub('ChurchBadge'),
    TrinityData: { NOTIFICATIONS: [], PLANS: [], VOTD_POOL: [{ ref: 'John 3:16', text: 'x' }] },
    Bible: { parseRef: () => null, loaded: false, books: () => [], getVerses: () => [], maxChapter: () => 1, activeVersion: 'WEB', refLabel: () => '', defaultLoc: () => ({ book: 43, chap: 1 }) } };
  const globals = { React, window: win, localStorage, document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null }, navigator: { userAgent: '' },
    location: { search: '', hostname: 'x' }, setTimeout, clearTimeout, setInterval, clearInterval, console, Icon, ChurchBadge: Stub('ChurchBadge'),
    lsGet: (k, d) => d, lsSet: () => {}, cx: (...a) => a.filter(Boolean).join(' '), SectionLabel: ({ children }) => ({ type: 'SectionLabel', props: {}, kids: [children] }),
    Halo: Stub('Halo'), Sheet: Stub('Sheet'), IconBtn: Stub('IconBtn'), useTrinityAudio: () => ({ track: null, playing: false }), todayISO: () => '2026-09-30',
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [date])); } static now() { return date.getTime(); } }, fetch: async () => ({ ok: false, json: async () => ({}) }) };
  const { TodayScreen } = loadScreen('app/screens-today.jsx', ['TodayScreen'], globals);
  const ctx = { church: { name: 'Grace', initials: 'G', npub: 'np1' }, openChurchSwitcher() {}, openSearch() {}, openNotifications() {}, toggleDark() {}, dark: false, toast() {}, netUnread: 0,
    openServing() {}, openListen() {}, openShareSheet() {}, openPlan() {}, planProgress: progress, planLast, churchPlans: [], myPlans, plans: [], bookmarks: [], notes: {}, highlights: {} };
  const tree = draw(TodayScreen, { ctx });
  return { all: texts(tree).join(' | '), card: find(tree, n => n.props && 'data-plan-line' in n.props).length };
}
test('POINT OF USE: Today "Keep it going" lists an uploaded plan once a day is done, and not before', () => {
  const { w, plan } = addedWorld();
  const none = todayOf({ myPlans: w.ctx.myPlans, progress: {} });
  assert.equal(none.card, 0);
  const some = todayOf({ myPlans: w.ctx.myPlans, progress: { [plan.id]: [1] } });
  assert.equal(some.card, 1, 'an uploaded plan with progress is not on Today');
  assert.match(some.all, /Three Psalms/);
});

// ── 5. DELETE ──
test('POINT OF USE: delete on the card (My Plans) asks first, then removes the plan, its follow and its progress', async () => {
  const w = world(); w.tab('Browse');
  const t = await w.pick('p.json', JSON_FILE);
  find(t, n => n.type === 'button' && 'data-upf-confirm' in n.props)[0].props.onClick();
  const id = w.S.o.myPlans[0].id;
  const id2 = w.ctx.addMyPlan(parse('b.md', MD_FILE).plan).plan.id;   // the MORE-progressed plan is the hero; the one under test is a card
  w.S.set('plans', { [id]: [1], [id2]: [1, 2] }); w.S.set('plansLast', { [id]: 5, [id2]: 9 });
  let s = w.screen();
  const del = find(s, n => n.type === 'button' && n.props['aria-label'] === 'Delete plan');
  assert.ok(del.length >= 1, 'no Delete plan control on an uploaded plan card');
  del[0].props.onClick({ stopPropagation() {} });
  s = w.screen();
  assert.equal(has(s, 'data-upf-delete'), 1, 'no confirm before deleting');
  assert.ok(w.S.o.myPlans.length === 2, 'deleted without asking');
  find(s, n => n.type === 'button' && 'data-upf-delete-confirm' in n.props)[0].props.onClick();
  assert.ok(!w.S.o.myPlans.some(p => p.id === id)); assert.ok(!w.S.o.plansFollowed.includes(id));
  assert.ok(!(id in w.S.o.plans) && !(id in w.S.o.plansLast));
});
test('POINT OF USE: the plan detail of an uploaded plan has Delete plan (and a built-in/church plan does not)', () => {
  const { w, plan } = addedWorld();
  const d = w.draw(w.sc.PlanDetail, { plan, open: true, onClose() {}, ctx: w.ctx });
  assert.equal(has(d, 'data-upf-delete-plan'), 1, 'no Delete plan on the detail');
  find(d, n => n.type === 'button' && 'data-upf-delete-plan' in n.props)[0].props.onClick();
  const d2 = w.draw(w.sc.PlanDetail, { plan, open: true, onClose() {}, ctx: w.ctx });
  assert.equal(has(d2, 'data-upf-delete'), 1);
  find(d2, n => n.type === 'button' && 'data-upf-delete-confirm' in n.props)[0].props.onClick();
  assert.deepEqual(w.S.o.myPlans, []);
  const church = { id: 'church-1', title: 'C', sub: '', tag: '', accent: 'var(--sage)', len: 1, days: [{ d: 1, ref: 'John 1', label: 'x' }] };
  assert.equal(has(w.draw(w.sc.PlanDetail, { plan: church, open: true, onClose() {}, ctx: w.ctx }), 'data-upf-delete-plan'), 0);
});

// ── 6. BACKUP ROUND-TRIP: the real backup.jsx collectMember -> applyMember ──
test('backup round trip: an uploaded plan (and its progress) survives collectMember -> wipe -> applyMember', async () => {
  const { webcrypto } = await import('node:crypto');
  const store = new Map();
  const localStorage = { get length() { return store.size; }, key: (i) => [...store.keys()][i], getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  // MD.settings as the real LocalBackend stores it: JSON under 'trinityone.mydata:settings'
  const S = { get: (k, d) => { const s = JSON.parse(store.get('trinityone.mydata:settings') || '{}'); return k in s ? s[k] : d; },
    set: (k, v) => { const s = JSON.parse(store.get('trinityone.mydata:settings') || '{}'); s[k] = v; store.set('trinityone.mydata:settings', JSON.stringify(s)); } };
  const r = U.upfAddMyPlan(S, parse('a.md', MD_FILE).plan);
  S.set('plans', { [r.plan.id]: [1] });
  const win = { TrinityIdentity: null };
  const SRC = (await import('./render-jsx-screen.mjs')).compileScreen('app/backup.jsx');
  const api = new Function('window', 'localStorage', 'crypto', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', 'document', 'navigator', 'Blob', 'File', 'URL', 'FileReader', 'setTimeout',
    SRC + '\nreturn window.TrinityBackup;')(win, localStorage, webcrypto, (b) => Buffer.from(b, 'binary').toString('base64'), (b) => Buffer.from(b, 'base64').toString('binary'), TextEncoder, TextDecoder, undefined, undefined, undefined, undefined, undefined, undefined, setTimeout);
  const file = JSON.parse(JSON.stringify(await api.collectMember()));
  store.clear();
  assert.deepEqual(S.get('myPlans', []), []);
  await api.applyMember(file);
  const back = S.get('myPlans', []);
  assert.equal(back.length, 1); assert.equal(back[0].id, r.plan.id); assert.equal(back[0].title, 'Advent at Home'); assert.deepEqual(S.get('plans', {}), { [r.plan.id]: [1] });
});

// ── 7. CSV / TSV, and the four audit nits ──
const refs = (r) => r.plan.days.map(d => d.ref);
test('CSV: with a header row (Day, Reference, Title) -> reference column by shape, day column ignored and renumbered, title column becomes the label', () => {
  const r = parse('plan.csv', 'Day,Reference,Title\n5,John 1,The Word\n9,John 2:1-11,A wedding\n12,"Genesis 1-2, 4",Beginnings\n');
  assert.equal(r.ok, true);
  assert.deepEqual(refs(r), ['John 1', 'John 2:1-11', 'Genesis 1-2, 4'], 'the quoted comma split the reference');
  assert.deepEqual(r.plan.days.map(d => d.d), [1, 2, 3]);
  assert.deepEqual(r.plan.days.map(d => d.label), ['The Word', 'A wedding', 'Beginnings']);
  assert.equal(r.plan.title, 'plan'); assert.equal(r.plan.len, 3);
});
test('CSV: no header, reference only; and a date column AND a day column are both ignored', () => {
  assert.deepEqual(refs(parse('p.csv', 'John 1\nJohn 2\nJohn 3\n')), ['John 1', 'John 2', 'John 3']);
  const r = parse('p.csv', 'Date,Day,Passage\n2026-01-05,Day 1,Psalm 1\n2026-01-06,Day 2,Psalm 23\n');
  assert.deepEqual(refs(r), ['Psalm 1', 'Psalm 23']);
  assert.deepEqual(r.plan.days.map(d => d.label), ['Psalm 1', 'Psalm 23'], 'a date/day column became the label');
  const r2 = parse('p.csv', '1,John 1\n2,John 2\n');
  assert.deepEqual(refs(r2), ['John 1', 'John 2']);
});
test('CSV: escaped quotes ("") and a quoted label with a comma', () => {
  const r = parse('p.csv', 'Reference,Title\nJohn 1,"He said ""hi"", then left"\nJohn 2,Plain\n');
  assert.equal(r.plan.days[0].label, 'He said "hi", then left');
});
test('TSV (by extension and by content) and semicolon (no commas)', () => {
  assert.deepEqual(refs(parse('p.tsv', 'Day\tReference\n1\tJohn 1\n2\tJohn 2\n')), ['John 1', 'John 2']);
  assert.deepEqual(refs(parse('p.txt', '1\tJohn 1\tIn the beginning\n2\tJohn 2\tCana\n')), ['John 1', 'John 2'], 'a TSV saved as .txt');
  assert.deepEqual(refs(parse('p.csv', 'Day;Reference\n1;John 1\n2;Luke 2\n')), ['John 1', 'Luke 2']);
  assert.deepEqual(refs(parse('p.txt', '1;John 1;Word\n2;Luke 2;Birth\n')), ['John 1', 'Luke 2']);
});
test('CSV saved as .txt/.md is detected; but a plain ref list, a ref list with commas, and the steward template are NOT taken for CSV', () => {
  assert.deepEqual(refs(parse('p.txt', 'Day,Reference\n1,John 1\n2,John 2\n')), ['John 1', 'John 2']);
  assert.deepEqual(refs(parse('p.md', '1,John 1,Word\n2,John 2,Cana\n')), ['John 1', 'John 2']);
  const list = parse('p.txt', 'John 1\nJohn 2\nJohn 3\n');
  assert.deepEqual(refs(list), ['John 1', 'John 2', 'John 3']);
  const commas = parse('p.txt', 'Genesis 1-2, 4\nExodus 3, 5\nPsalm 1, 2\n');
  assert.deepEqual(refs(commas), ['Genesis 1-2, 4', 'Exodus 3, 5', 'Psalm 1, 2'], 'a bare list with commas was read as a CSV');
  const semi = parse('p.txt', 'John 3:16; Romans 5:8\nPsalm 23; Psalm 24\n');
  assert.deepEqual(refs(semi), ['John 3:16; Romans 5:8', 'Psalm 23; Psalm 24'], 'a multi-reference line was split as a CSV');
  const tpl = parse('a.md', MD_FILE);
  assert.deepEqual(refs(tpl), ['Isaiah 9:1-7', 'Luke 1:26-38', 'Luke 1:46-55']); assert.equal(tpl.plan.title, 'Advent at Home');
  // a template whose day titles contain commas is still the template
  const tpl2 = parse('a.md', '# T\n### Day 1 — Hello, world\n**Read: John 1**\n### Day 2 — Again, again\n**Read: John 2**\n');
  assert.deepEqual(refs(tpl2), ['John 1', 'John 2']); assert.equal(tpl2.plan.title, 'T');
});
test('CSV: hostile cells stay sanitised, accent stays on the palette, no id', () => {
  const r = parse('p.csv', 'Day,Reference,Title,Accent\n1,John‮ 1,"<script>alert(1)</script>​",url(https://evil.example/x)\n2,Luke 2,javascript:alert(1),red\n');
  assert.equal(r.ok, true);
  assert.ok(['var(--clay)', 'var(--sage)', 'var(--gold)'].includes(r.plan.accent));
  assert.ok(!('id' in r.plan)); assert.equal(r.plan.len, 2);
  assert.doesNotMatch(JSON.stringify(r.plan), /[‮​]/);
  assert.equal(r.plan.days[0].ref, 'John 1');
  assert.equal(r.plan.days[0].label, '<script>alert(1)</script>', 'markup is inert text, not interpreted');
  assert.deepEqual(Object.keys(r.plan).sort(), ['accent', 'blurb', 'days', 'len', 'sub', 'tag', 'title']);
});
test('CSV: 400 days ok, 401 refused, a huge row count refused without building a day array', () => {
  const rows = (n) => 'Day,Reference\n' + Array.from({ length: n }, (_, i) => (i + 1) + ',John ' + (i + 1)).join('\n');
  assert.equal(parse('p.csv', rows(400)).ok, true);
  assert.equal(parse('p.csv', rows(401)).reason, 'too-many-days');
  assert.equal(parse('p.csv', rows(6000)).reason, 'too-many-days');
  assert.equal(parse('p.csv', 'a,b\nc,d\n').reason, 'no-readings');
  assert.equal(parse('p.csv', '').reason, 'no-readings');
});
test('NIT 1: the bare-reference path refuses a 401-day list while it is being built (and the template path too)', () => {
  const orig = Array.prototype.push; let max = 0;
  const lines = Array.from({ length: 5000 }, (_, i) => 'John ' + (i + 1)).join('\n');
  Array.prototype.push = function (...a) { if (this.length > max && this.every && this.length && this[0] && this[0].label !== undefined) max = this.length; return orig.apply(this, a); };
  let r; try { r = parse('a.txt', lines); } finally { Array.prototype.push = orig; }
  assert.equal(r.reason, 'too-many-days');
  assert.ok(max <= 401, 'the day array was built to ' + max + ' entries before the cap');
  const tpl = Array.from({ length: 450 }, (_, i) => '### Day ' + (i + 1) + ' — t\n**Read: John ' + (i + 1) + '**').join('\n');
  assert.equal(parse('a.md', tpl).reason, 'too-many-days');
});
test('NIT 2: U+FFFD (a stray replacement character) is stripped from the title and refs, not shown as a glyph', () => {
  const r = parse('a.json', JSON.stringify({ 'trinityone-plan': 1, title: 'Ti�tle', days: [{ ref: 'John� 1', label: 'L�' }] }));
  assert.equal(r.plan.title, 'Ti tle'); assert.equal(r.plan.days[0].ref, 'John 1'); assert.equal(r.plan.days[0].label, 'L');
});
test('NIT 3: our JSON saved as .txt/.md parses as JSON; a .txt that merely starts with { falls back to the text reader', () => {
  assert.equal(parse('p.txt', JSON_FILE).plan.title, 'Three Psalms');
  assert.equal(parse('p.md', JSON_FILE).plan.days.length, 3);
  const f = parse('p.txt', '{ not json at all\nJohn 1\nJohn 2\n');
  assert.equal(f.ok, true); assert.deepEqual(refs(f), ['{ not json at all', 'John 1', 'John 2'], 'the md path was broken by the JSON attempt');
  assert.equal(parse('p.json', '{ not json').reason, 'unreadable', '.json still refuses a bad file');
  assert.equal(parse('p.json', '{"title":"x","days":[{"ref":"John 1"}]}').reason, 'unreadable');
});
test('NIT 4: a corrupted/hostile myPlans entry (null, number, no days) does not throw on Browse, My Plans, the detail or storage', async () => {
  const w = world({ settings: { myPlans: [null, 7, { title: 'no id' }, { id: 'mine-x', title: 'ok', sub: 's', tag: 't', accent: 'var(--clay)', len: 1, days: [{ d: 1, ref: 'John 1', label: 'L' }] }], plansFollowed: [] } });
  assert.doesNotThrow(() => w.screen());
  assert.match(texts(w.screen()).join(' '), /ok/);
  assert.doesNotThrow(() => w.tab('Browse'));
  const good = w.S.o.myPlans[3];
  assert.doesNotThrow(() => w.draw(w.sc.PlanDetail, { plan: good, open: true, onClose() {}, ctx: w.ctx }));
  assert.doesNotThrow(() => w.sc.planReadBarShown({ ...w.ctx, planRead: { plan: good, day: good.days[0], loc: {}, church: 'A' }, planChurch: 'A' }, {}));
  assert.equal(U.upfAddMyPlan(w.S, { title: 'new', days: [{ ref: 'John 3' }] }).ok, true);
  assert.equal(U.upfDeleteMyPlan(w.S, 'mine-x'), true);
});
test('the file input accepts .csv and .tsv', () => {
  const inp = find(world().tab('Browse'), n => n.type === 'input' && 'data-plan-file-input' in n.props)[0];
  assert.match(inp.props.accept, /\.csv/); assert.match(inp.props.accept, /\.tsv/); assert.match(inp.props.accept, /text\/csv/); assert.match(inp.props.accept, /tab-separated-values/);
});

// ── 8. MULTI-SELECT ──
const GOOD2 = ['two.md', '# Second plan\nJohn 1\nJohn 2\n'];
test('MULTI: two valid files -> ONE batch sheet listing both with day counts -> Add 2 plans -> both in My Plans, tab switched, toast', async () => {
  const w = world(); w.tab('Browse');
  const t = await w.pickMany([['one.md', MD_FILE], ['two.json', JSON_FILE]]);
  assert.equal(has(t, 'data-upf-batch'), 1, 'no batch sheet'); assert.equal(has(t, 'data-upf-preview'), 0, 'the single preview opened for two files');
  const r = reads(t);
  assert.match(r, /Advent at Home 3 days/); assert.match(r, /Three Psalms 3 days/);
  assert.equal(find(t, n => n.type === 'input' && 'data-upf-title' in n.props).length, 0, 'batch mode must not edit titles');
  assert.equal(w.S.o.myPlans, undefined, 'stored before confirm');
  const b = find(t, n => n.type === 'button' && 'data-upf-batch-confirm' in n.props)[0];
  assert.match(texts(b).join(''), /Add 2 plans/);
  b.props.onClick();
  assert.deepEqual(w.S.o.myPlans.map(p => p.title).sort(), ['Advent at Home', 'Three Psalms']);
  assert.ok(w.toasts.some(m => /Added 2 plans/.test(m)), w.toasts.join('|'));
  const s = reads(w.screen());
  assert.match(s, /Advent at Home|Three Psalms/); assert.equal(has(w.screen(), 'data-plan-from-file'), 0, 'not switched to My Plans');
});
test('MULTI: one good + one unreadable -> the failure is reported with its file name and reason, and "Add 1 plan" adds only the good one', async () => {
  const w = world(); w.tab('Browse');
  const t = await w.pickMany([['good.md', MD_FILE], ['bad.json', '{nope']]);
  const r = reads(t);
  assert.match(r, /bad\.json · TrinityOne can.t read that file/); assert.equal(has(t, 'data-upf-batch-bad'), 1); assert.equal(has(t, 'data-upf-batch-good'), 1);
  const b = find(t, n => n.type === 'button' && 'data-upf-batch-confirm' in n.props)[0];
  assert.match(texts(b).join(''), /Add 1 plan$/);
  b.props.onClick();
  assert.equal(w.S.o.myPlans.length, 1); assert.equal(w.S.o.myPlans[0].title, 'Advent at Home');
  assert.ok(w.toasts.some(m => /Added 1 plan$/.test(m)), w.toasts.join('|'));
});
test('MULTI: an oversize file in a batch is refused before it is read; all-bad batch offers no Add button', async () => {
  const w = world(); w.tab('Browse');
  let reads_ = 0; const orig = FakeFileReader.prototype.readAsText; FakeFileReader.prototype.readAsText = function (f) { reads_++; return orig.call(this, f); };
  try {
    const t = await w.pickMany([['big.md', 'John 1', 300 * 1024], ['empty.txt', '']]);
    assert.equal(reads_, 1, 'the oversize file was read'); assert.match(reads(t), /big\.md · That file is too big/); assert.match(reads(t), /empty\.txt · No readings found/);
    assert.equal(find(t, n => n.type === 'button' && 'data-upf-batch-confirm' in n.props).length, 0);
  } finally { FakeFileReader.prototype.readAsText = orig; }
});
test('MULTI: a batch past the 30-plan cap adds up to the cap and reports the rest skipped; duplicates count as skipped too', async () => {
  const w = world({ settings: { myPlans: Array.from({ length: 28 }, (_, i) => ({ id: 'mine-' + i, title: 'T' + i, sub: 's', tag: 't', accent: 'var(--clay)', len: 1, days: [{ d: 1, ref: 'Psalm ' + (i + 1), label: 'x' }] })), plansFollowed: [] } });
  w.tab('Browse');
  const t = await w.pickMany([['a.md', '# A\nJohn 1\n'], ['b.md', '# B\nJohn 2\n'], ['c.md', '# C\nJohn 3\n'], ['d.md', '# D\nJohn 4\n']]);
  find(t, n => n.type === 'button' && 'data-upf-batch-confirm' in n.props)[0].props.onClick();
  assert.equal(w.S.o.myPlans.length, 30, 'went past the cap or stopped short');
  assert.ok(w.toasts.some(m => /Added 2 plans, 2 skipped/.test(m) && /a lot of plans/.test(m)), w.toasts.join('|'));
  const w2 = world(); w2.tab('Browse');
  let t2 = await w2.pickMany([['a.md', '# A\nJohn 1\n'], ['a-again.md', '# A\nJohn 1\n']]);
  find(t2, n => n.type === 'button' && 'data-upf-batch-confirm' in n.props)[0].props.onClick();
  assert.equal(w2.S.o.myPlans.length, 1); assert.ok(w2.toasts.some(m => /Added 1 plan, 1 skipped/.test(m)), w2.toasts.join('|'));
});
test('MULTI: ONE picked file still opens the single editable preview (unchanged)', async () => {
  const w = world(); w.tab('Browse');
  const t = await w.pickMany([['one.md', MD_FILE]]);
  assert.equal(has(t, 'data-upf-preview'), 1); assert.equal(has(t, 'data-upf-batch'), 0);
  assert.equal(find(t, n => n.type === 'input' && 'data-upf-title' in n.props)[0].props.value, 'Advent at Home');
});
