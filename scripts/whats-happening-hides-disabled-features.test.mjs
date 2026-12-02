// THE "WHAT'S HAPPENING" CARD HIDES WHAT THE CHURCH HAS SWITCHED OFF.
//   Run: node --test scripts/whats-happening-hides-disabled-features.test.mjs
//
// The card's subtitle used to read "See what's on · RSVP · your rota" whatever the church had enabled, and the card
// stayed up with every section behind it off. Two cards carry it: the Today card (TodayScreen,
// app/screens-today.jsx) and the Community hub card (ServingEntry, app/screens-chat.jsx). Both are RENDERED here
// (CLAUDE.md rules 1 and 3): every claim is read off a drawn tree, none off the source text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find, texts } from './render-jsx-screen.mjs';

const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
const vis = (n, out = []) => {
  if (n == null || n === false) return out;
  if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return out; }
  if (Array.isArray(n)) { n.forEach(c => vis(c, out)); return out; }
  (n.kids || []).forEach(c => vis(c, out));
  return out;
};
// The subtitle line: the smallest node whose visible text starts with "See what's on".
const subtitle = (tree) => {
  const hits = find(tree, n => n && n.kids && /^See what.s on/.test(vis(n).join('')));
  if (!hits.length) return null;
  return hits.map(n => vis(n).join('')).sort((a, b) => a.length - b.length)[0];
};

const REG_KIDS = { cleared: true };
const NET = [{ key: 'net:1', title: 'Network' }];

function today(features, over = {}, netEnabled = false) {
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const store = new Map();
  const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem(k, v) { store.set(k, String(v)); }, removeItem(k) { store.delete(k); } };
  const win = {
    addEventListener() {}, removeEventListener() {}, innerWidth: 360, localStorage, NETWORKS_ENABLED: netEnabled,
    Fellowship: { subscribeCareRequests: () => () => {}, cancelCareRequest() {}, childCareAudience: async () => [] },
    TrinityData: { NOTIFICATIONS: [], PLANS: [], VOTD_POOL: [{ ref: 'John 3:16', text: 'For God so loved the world.' }] },
    Bible: { parseRef: () => null, loaded: false, books: () => [], getVerses: () => [], maxChapter: () => 1, activeVersion: 'WEB', bookName: () => 'Genesis', bookAbbr: () => 'Gen' },
  };
  const globals = {
    React, window: win, localStorage,
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null },
    navigator: { userAgent: '' }, location: { search: '', hostname: 'x' },
    setTimeout, clearTimeout, setInterval, clearInterval, console, Icon,
    lsGet: (k, d) => d, lsSet: () => {},
    cx: (...a) => a.filter(Boolean).join(' '),
    SectionLabel: function SectionLabel(p) { return React.createElement('h2', {}, p.children); },
    Halo: Stub('Halo'), Sheet: Stub('Sheet'), IconBtn: Stub('IconBtn'), ChurchBadge: Stub('ChurchBadge'),
    useTrinityAudio: () => ({ track: null, playing: false }),
    todayISO: () => '2026-09-30',
    fetch: async () => ({ ok: false, json: async () => ({}) }),
  };
  const { TodayScreen } = loadScreen('app/screens-today.jsx', ['TodayScreen'], globals);
  const ctx = {
    church: { name: 'Grace', initials: 'GR', npub: 'np1', features },
    openSearch() {}, openNotifications() {}, toggleDark() {}, dark: false, toast() {}, netUnread: 0,
    openListen() {}, openShareSheet() {}, openServing() {}, openReader() {}, openPlan() {}, openChurchDevo() {}, go() {}, gotoRef() {},
    planProgress: {}, planLast: {}, plans: [], churchPlans: [], churchDevos: [],
    churchEvents: [], myRsvps: {}, servPending: [], servNext: null, servingSeenTs: null,
    care: { settings: { enabled: false }, needs: [], myPub: 'me' }, loc: null, checkinRegister: {},
    ...over,
  };
  if (over.church === null) ctx.church = null;
  return draw(TodayScreen, { ctx });
}

function entry(features, over = {}, netEnabled = false) {
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const { ServingEntry } = loadScreen('app/screens-chat.jsx', ['ServingEntry'], { React, window: { NETWORKS_ENABLED: netEnabled }, localStorage, Icon, console });
  const ctx = {
    church: { name: 'Grace', features }, openServing() {}, servNext: null, servPending: [],
    care: { settings: { enabled: false }, needs: [], myPub: 'me' }, checkinRegister: {},
    ...over,
  };
  return draw(ServingEntry, { ctx });
}

const hasCard = (tree) => find(tree, n => n && n.props && n.props['data-tour'] === 'happening').length > 0
  || /What.s happening/.test(vis(tree).join(''));
const CARE = { care: { settings: { enabled: true }, needs: [], myPub: 'me' } };

for (const [label, draw, hasTourAttr] of [['Today card', today, true], ['Community ServingEntry', entry, false]]) {
  const T = (name, fn) => test(`${label}: ${name}`, fn);
  const card = (tree) => (hasTourAttr ? find(tree, n => n && n.props && n.props['data-tour'] === 'happening').length > 0 : /What.s happening/.test(vis(tree).join('')));

  T('all on by default: subtitle names RSVP and your rota', () => {
    const s = subtitle(draw({}));
    assert.ok(s, 're-anchor: no subtitle drawn');
    assert.match(s, /RSVP/); assert.match(s, /your rota/);
  });
  T('rota off: no "your rota", still RSVP', () => {
    const s = subtitle(draw({ rota: false }));
    assert.ok(s, 're-anchor: card gone although calendar is on');
    assert.doesNotMatch(s, /your rota/); assert.match(s, /RSVP/);
  });
  T('calendar off: no RSVP, still your rota', () => {
    const s = subtitle(draw({ calendar: false }));
    assert.ok(s, 're-anchor: card gone although rota is on');
    assert.doesNotMatch(s, /RSVP/); assert.match(s, /your rota/);
  });
  T('rota + calendar off but care on: card shows "See what’s on · Care"', () => {
    const tree = draw({ rota: false, calendar: false }, CARE);
    assert.ok(card(tree), 'card hidden although care is enabled');
    assert.equal(subtitle(tree), 'See what’s on · Care'.replace(/\s+/g, ' ').replace(' · Care', ' · Care'));
  });
  T('everything off: the card is absent', () => {
    assert.ok(!card(draw({ rota: false, calendar: false })), 'card still drawn with every section off');
  });
  T('any one section keeps the card: kids / care / network / rota / calendar', () => {
    const off = { rota: false, calendar: false };
    assert.ok(card(draw(off, { checkinRegister: REG_KIDS })), 'kids only');
    assert.ok(card(draw(off, CARE)), 'care only');
    assert.ok(card(draw(off, { netTabs: NET }, true)), 'network only');
    assert.ok(card(draw({ calendar: false })), 'rota only');
    assert.ok(card(draw({ rota: false })), 'calendar only');
  });
  T('network tabs do not count while the Networks switch is off', () => {
    assert.ok(!card(draw({ rota: false, calendar: false }, { netTabs: NET }, false)));
  });
  T('no dangling separator', () => {
    for (const f of [{ rota: false }, { calendar: false }, {}]) {
      const s = subtitle(draw(f)).trim();
      assert.doesNotMatch(s, /·\s*·/); assert.doesNotMatch(s, /·$/); assert.doesNotMatch(s, /^·/);
    }
    assert.equal(subtitle(draw({ rota: false, calendar: false }, CARE)).includes('· ·'), false);
  });
}

test('Today card: a locked app (ctx.church null) draws no card even with features on', () => {
  const tree = today({}, { church: null });
  assert.ok(find(tree, n => n && n.props && n.props['data-tour'] === 'happening').length === 0, 'locked phone draws the card');
  assert.ok(texts(tree).length > 0, 're-anchor: the screen drew nothing');
});
