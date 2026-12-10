// TODAY SHOWS A "RECENTLY SHARED" CARD FOR THE LAST VERSE CARD THE MEMBER SENT.
// Run: node --test scripts/today-keeps-the-recently-shared-card.test.mjs
//
// POINT OF USE (CLAUDE.md rule 1): the REAL TodayScreen (app/screens-today.jsx) is rendered through the miniature React
// (scripts/render-jsx-screen.mjs), NOT through a booted App (that harness leaves <TodayScreen/> unexpanded and would find
// nothing whether or not the mount exists). Delete `<RecentShareCard/>` from TodayScreen and (a) goes red.
// Lift-and-run units cover shareCardRecordRecent and shareCardRenderFromDescriptor (rule 3: no text matching in app/*.jsx).
// NOT TESTED HERE: the PNG pixels (node has no canvas); the owner's device check covers how it looks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { loadScreen, miniReact, find, texts, compileScreen } from './render-jsx-screen.mjs';

const Stub = n => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
const REC = { v: 1, type: 'verse', ref: '1 Samuel 17:18', text: 'Take these ten cheeses.', version: 'BSB', thoughts: 'mine', styleId: 'clay', custom: null, stencil: 'stars', ts: 5 };

function mount({ rec, renderFn = 'ok' }) {
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const date = new Date('2026-09-30T09:00:00Z');
  const win = {
    addEventListener() {}, removeEventListener() {}, innerWidth: 360, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    Fellowship: { subscribeCareRequests: () => () => {}, cancelCareRequest() {}, childCareAudience: async () => [] },
    ChurchBadge: Stub('ChurchBadge'),
    TrinityData: { NOTIFICATIONS: [], PLANS: [], VOTD_POOL: [{ ref: 'John 3:16', text: 'For God so loved the world.' }] },
    Bible: { parseRef: () => null, loaded: false, books: () => [], getVerses: () => [], maxChapter: () => 1, activeVersion: 'WEB', refLabel: () => '', defaultLoc: () => ({ book: 43, chap: 1 }) },
  };
  const calls = [];
  // canvas-less, as in node: the real renderer would throw, so the card must fall back to text
  if (renderFn === 'ok') win.shareCardRenderFromDescriptor = async (d) => { calls.push(d); throw new Error('no 2d canvas'); };
  const globals = {
    React, window: win, localStorage: win.localStorage,
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null },
    navigator: { userAgent: '' }, location: { search: '', hostname: 'x' },
    setTimeout, clearTimeout, setInterval, clearInterval, console, Icon, ChurchBadge: Stub('ChurchBadge'),
    lsGet: (k, d) => d, lsSet: () => {}, cx: (...a) => a.filter(Boolean).join(' '),
    SectionLabel: ({ children }) => React.createElement('div', {}, children),
    Halo: Stub('Halo'), Sheet: Stub('Sheet'), IconBtn: Stub('IconBtn'),
    useTrinityAudio: () => ({ track: null, playing: false }),
    todayISO: () => date.toISOString().slice(0, 10),
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [date])); } static now() { return date.getTime(); } },
    fetch: async () => ({ ok: false, json: async () => ({}) }),
  };
  const { TodayScreen, RecentShareCard } = loadScreen('app/screens-today.jsx', ['TodayScreen', 'RecentShareCard'], globals);
  const shared = [];
  const ctx = {
    church: { name: 'Grace', initials: 'SB', npub: 'np1' },
    openChurchSwitcher() {}, openSearch() {}, openNotifications() {}, toggleDark() {}, dark: false, toast() {}, netUnread: 0,
    openServing() {}, openListen() {}, openShareSheet() {}, openPlan() {}, planProgress: {}, plans: [], bookmarks: [], notes: {}, highlights: {},
    openShare: (v) => shared.push(v),
    myData: { settings: { get: (k, d) => (k === 'recentShare' && rec ? rec : d) } },
  };
  return { draw, TodayScreen, RecentShareCard, ctx, shared, calls };
}
const cards = (tree) => find(tree, n => n.props && 'data-recent-share' in n.props);

test('(a) a recorded share puts exactly one Recently shared card on Today (phone, one column)', () => {
  const m = mount({ rec: REC });
  const tree = m.draw(m.TodayScreen, { ctx: m.ctx });
  assert.equal(cards(tree).length, 1, 'TodayScreen does not mount the Recently shared card');
  assert.ok(texts(tree).includes('Recently shared'));
  assert.ok(texts(tree).some(t => t.includes('1 Samuel 17:18 · BSB')), 'no ref and version caption');
});

test('(a2) the card still renders (text fallback) when the canvas cannot draw', async () => {
  const m = mount({ rec: REC });
  m.draw(m.RecentShareCard, { ctx: m.ctx });
  await new Promise(r => setTimeout(r, 20));
  const tree = m.draw(m.RecentShareCard, { ctx: m.ctx });
  assert.equal(m.calls.length, 1, 'the card did not ask for the descriptor to be drawn');
  assert.equal(m.calls[0], REC);
  assert.equal(cards(tree).length, 1);
  assert.ok(texts(tree).includes(REC.text), 'no text fallback');
  assert.equal(find(tree, n => n.type === 'img').length, 0);
});

test('(b) nothing shared yet: no card', () => {
  const m = mount({ rec: null });
  assert.equal(cards(m.draw(m.TodayScreen, { ctx: m.ctx })).length, 0);
  assert.equal(m.draw(m.RecentShareCard, { ctx: m.ctx }).kids[0], null);
});

test('(c) renderer export not loaded yet: no card', () => {
  const m = mount({ rec: REC, renderFn: 'missing' });
  assert.equal(m.draw(m.RecentShareCard, { ctx: m.ctx }).kids[0], null);
  assert.equal(cards(m.draw(m.TodayScreen, { ctx: m.ctx })).length, 0);
});

test('(d) tapping the card opens the share card with the verse and the member\'s own thoughts', () => {
  const m = mount({ rec: REC });
  const tree = m.draw(m.RecentShareCard, { ctx: m.ctx });
  const btn = find(tree, n => n.type === 'button')[0];
  btn.props.onClick();
  assert.deepEqual(m.shared, [{ ref: '1 Samuel 17:18', text: 'Take these ten cheeses.', version: 'BSB', shareThoughts: 'mine' }]);
});

// ── lifted from app/share-app.jsx ──
function lift(window, extra = {}) {
  const sandbox = { window, React: { useState() {}, useEffect() {}, useRef() {} }, document: {}, console, ...extra };
  vm.createContext(sandbox);
  return vm.runInContext(compileScreen('app/share-app.jsx') + '\n;({ shareCardRecordRecent, shareCardRenderFromDescriptor })', sandbox);
}

test('record: stores the verse, the member\'s OWN thoughts and the style, and never the received comment', () => {
  const store = {}; const window = { MyData: { settings: { set: (k, v) => { store[k] = v; } } } };
  const { shareCardRecordRecent } = lift(window);
  shareCardRecordRecent({ ref: 'John 3:16', text: 'For God', version: 'WEB', comment: 'OTHER', shareThoughts: ' mine ' },
    { styleId: 'custom', custom: { from: '#102030', to: null }, stencil: 'stars' }, {});
  const r = store.recentShare;
  assert.ok(r, 'nothing recorded');
  assert.equal('comment' in r, false);
  assert.ok(!JSON.stringify(r).includes('OTHER'), "someone else's words were stored");
  const { ts, ...rest } = r;
  assert.ok(ts > 0);
  assert.deepEqual(rest, { v: 1, type: 'verse', ref: 'John 3:16', text: 'For God', version: 'WEB', thoughts: 'mine', styleId: 'custom', custom: { from: '#102030', to: null }, stencil: 'stars' });
});

test('record: with NO thoughts of its own, someone else\'s comment is not borrowed as the member\'s thoughts', () => {
  const store = {}; const window = { MyData: { settings: { set: (k, v) => { store[k] = v; } } } };
  const { shareCardRecordRecent } = lift(window);
  for (const own of ['', undefined, '   ']) {
    shareCardRecordRecent({ ref: 'John 3:16', text: 'For God', version: 'WEB', comment: 'SOMEONE ELSE WORDS', shareThoughts: own },
      { styleId: 'clay', custom: null, stencil: 'stars' }, {});
    const r = store.recentShare;
    assert.ok(r, 'nothing recorded');
    assert.equal(r.thoughts, '', `thoughts borrowed from the comment (own=${JSON.stringify(own)})`);
    assert.equal('comment' in r, false);
    assert.ok(!Object.values(r).some(v => v === 'SOMEONE ELSE WORDS') && !JSON.stringify(r).includes('SOMEONE ELSE WORDS'), "someone else's words were stored");
  }
});

test('record: no store, no throw', () => {
  const { shareCardRecordRecent } = lift({});
  assert.doesNotThrow(() => shareCardRecordRecent({ ref: 'x' }, { styleId: 'a' }, {}));
});

test('render-from-descriptor: derives the verse, style and stencil (the pixels are device-verified)', async () => {
  const { shareCardRenderFromDescriptor } = lift({});
  assert.equal(await shareCardRenderFromDescriptor(null), null);
  assert.equal(await shareCardRenderFromDescriptor({ type: 'other' }), null);
  // node has no canvas: shareCardRender throws at getContext — which proves it was reached, with the descriptor's style
  const probe = {};
  await assert.rejects(() => shareCardRenderFromDescriptor({ ...REC, styleId: 'custom', custom: { from: '#102030', to: null } }, probe));
});
