// A "READY TO HELP" ROW IS COLLAPSED TO NAME + CHEVRON; THE DETAIL OPENS ON DEMAND (owner 2026-12-06).
//   Run: node --test scripts/a-ready-to-help-row-opens-on-demand.test.mjs
// POINT OF USE: the REAL CareAvailRow, and the REAL CareCard (embedded) listing it. Rule 3: no app/*.jsx text matching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find, button } from './render-jsx-screen.mjs';

const Stub = (n) => function S(p) { return { type: n, props: p, kids: [] }; };
const ME = 'm'.repeat(64), ANNA = 'a'.repeat(64), BEN = 'b'.repeat(64);
const A = { pubkey: ANNA, tags: ['meals', 'rides'], note: 'Weekday evenings' };
const B = { pubkey: BEN, tags: ['diy'], note: '' };

function globalsFor(React) {
  return {
    React, console, setTimeout, clearTimeout, setInterval, clearInterval,
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
    ChurchBadge: Stub('ChurchBadge'), SectionLabel: Stub('SectionLabel'), Halo: Stub('Halo'), Sheet: Stub('Sheet'), IconBtn: Stub('IconBtn'),
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null },
    navigator: { userAgent: '' }, location: { search: '', hostname: 'x' },
    localStorage: { getItem: (k) => (k === 'trinityone.care.sec.need' || k === 'trinityone.care.sec.give') ? '1' : null, setItem() {}, removeItem() {} },
    lsGet: (k, d) => d, lsSet: () => {}, cx: (...a) => a.filter(Boolean).join(' '),
    useTrinityAudio: () => ({ track: null, playing: false }), todayISO: () => '2026-10-02',
    fetch: async () => ({ ok: false, json: async () => ({}) }),
    window: { addEventListener() {}, removeEventListener() {}, innerWidth: 360,
      Fellowship: { myPubkey: ME, churchPub: 'c'.repeat(64), subscribeCareRequests: (cb) => { cb([]); return () => {}; }, childCareAudience: async () => [] },
      TrinityData: { NOTIFICATIONS: [], PLANS: [], VOTD_POOL: [] },
      Bible: { parseRef: () => null, loaded: false, books: () => [], getVerses: () => [], maxChapter: () => 1, activeVersion: 'WEB', refLabel: () => '', defaultLoc: () => ({ book: 43, chap: 1 }) } },
  };
}
const words = (t) => texts(t).join(' | ');
const toggles = (t) => find(t, n => n.type === 'button' && n.props && n.props['aria-expanded'] !== undefined && /what they offer/.test(n.props['aria-label'] || ''));
const avatars = (t) => find(t, n => n.props && n.props.role === 'button' && /profile/.test(n.props['aria-label'] || ''));

function rows(list, ctxOver = {}) {
  const { React, draw } = miniReact();
  const { CareAvailRow } = loadScreen('app/screens-today.jsx', ['CareAvailRow'], globalsFor(React));
  const log = [];
  const ctx = { openMember: (pk) => log.push(['member', pk]), openDM: (pk) => log.push(['dm', pk]), canDMPeer: () => true, ...ctxOver };
  const Both = () => React.createElement(React.Fragment, null, list.map(a => React.createElement(CareAvailRow, { key: a.pubkey, a, ctx, myPub: ME })));
  draw(Both, {});
  return { log, redraw: () => draw(Both, {}) };
}

test('a row is collapsed by default: name only, no pills, note or Message', () => {
  const r = rows([A]); const t = r.redraw();
  assert.match(words(t), /aaaa|member|[A-Za-z]/);
  const tg = toggles(t); assert.equal(tg.length, 1); assert.equal(tg[0].props['aria-expanded'], false);
  assert.match(tg[0].props['aria-label'], /show what they offer/);
  assert.doesNotMatch(words(t), /Meals|Rides|Weekday evenings/);
  assert.equal(button(t, 'Message').length, 0);
});

test('tapping the chevron button reveals pills, note and Message; Message calls openDM; a second tap collapses', () => {
  const r = rows([A]); let t = r.redraw();
  toggles(t)[0].props.onClick(); t = r.redraw();
  assert.equal(toggles(t)[0].props['aria-expanded'], true);
  assert.match(words(t), /Meals/); assert.match(words(t), /Rides/); assert.match(words(t), /Weekday evenings/);
  button(t, 'Message')[0].props.onClick();
  assert.deepEqual(r.log, [['dm', ANNA]]);
  toggles(t)[0].props.onClick(); t = r.redraw();
  assert.doesNotMatch(words(t), /Meals|Weekday evenings/); assert.equal(button(t, 'Message').length, 0);
});

test('two rows open independently', () => {
  const r = rows([A, B]); let t = r.redraw();
  toggles(t)[0].props.onClick(); t = r.redraw();
  assert.match(words(t), /Meals/); assert.doesNotMatch(words(t), /DIY/);
  assert.equal(toggles(t)[1].props['aria-expanded'], false);
});

test('no Message when DMs are not allowed, even expanded; the pills still show', () => {
  const r = rows([A], { canDMPeer: () => false }); let t = r.redraw();
  toggles(t)[0].props.onClick(); t = r.redraw();
  assert.match(words(t), /Meals/); assert.equal(button(t, 'Message').length, 0);
});

test('a helper with no tags and no note gets a quiet line when expanded', () => {
  const r = rows([{ pubkey: ANNA, tags: [], note: '' }]); let t = r.redraw();
  assert.doesNotMatch(words(t), /no specifics/);
  toggles(t)[0].props.onClick(); t = r.redraw();
  assert.match(words(t), /Glad to help — no specifics listed/);
});

test('the avatar still opens the member card while collapsed', () => {
  const r = rows([A]); const t = r.redraw();
  assert.equal(avatars(t).length, 1);
  avatars(t)[0].props.onClick({ stopPropagation() {} });
  assert.deepEqual(r.log, [['member', ANNA]]);
});

test('POINT OF USE: the Care tab lists the helper collapsed; expanding it reveals Message', () => {
  const { React, draw } = miniReact();
  const { CareCard } = loadScreen('app/screens-today.jsx', ['CareCard'], globalsFor(React));
  const dm = [];
  const ctx = { church: { npub: 'x' }, toast() {}, connTick: 0, churchRosters: [], minorState: 'adult', openDM: (p) => dm.push(p), canDMPeer: () => true,
    safeguard: { minors: [], approved: [], guardians: {}, isMinor: false, minorsKnown: true },
    care: { myPub: ME, settings: { enabled: true, visibility: 'church' }, needs: [], slots: [], skips: [], avail: [A], fill() {}, clearFill() {}, skip() {}, clearSkip() {}, setAvail: async () => ({ ok: true }), clearAvail: async () => ({ ok: true }) } };
  const props = { ctx, embedded: true }; draw(CareCard, props);
  let t = draw(CareCard, props);
  assert.match(words(t), /Ready to help/);
  assert.equal(find(t, n => n.type === 'button' && n.props['aria-label'] === 'I’m here to help').length, 1, 'harness sanity: FAB present');
  assert.equal(button(t, 'Message').length, 0, 'Message shown on a collapsed row');
  const tg = toggles(t); assert.equal(tg.length, 1);
  tg[0].props.onClick(); t = draw(CareCard, props);
  button(t, 'Message')[0].props.onClick();
  assert.deepEqual(dm, [ANNA]);
});
