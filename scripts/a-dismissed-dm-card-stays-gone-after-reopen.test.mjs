// A DISMISSED DM CARD STAYS GONE AFTER THE APP IS REOPENED, until that person messages AGAIN.
// Run: node --test scripts/a-dismissed-dm-card-stays-gone-after-reopen.test.mjs
//
// THE BUG: the X on a Messages-preview card stored thread.lastTs (the newest created_at streamed in SO FAR).
// The DM inbox has no persisted cache and is rebuilt live from relays on every open, so on reopen a later-arriving
// OLDER message raised lastTs above the stored value and the card came back with nothing new sent.
// THE FIX: store the wall-clock second of the tap; a message sent by you (preview 'You: ') never resurrects it.
//
// Drives the REAL ChatScreen (app/screens-chat.jsx) through render-jsx-screen.mjs and reads the rendered tree.
// Reds if the `.filter(t => !isDmDismissed(t))` at the point of use is removed, or the old store is restored.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find } from './render-jsx-screen.mjs';

const iconStub = (React) => ({ name }) => React.createElement('i', { 'data-icon': name });
const pk = (s) => s.padEnd(64, '0');
const NOW = 1_800_000_000; // seconds
const realNow = Date.now;

function setup() {
  const { React, draw } = miniReact();
  const store = new Map();
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
  const Fellowship = {
    myPubkey: pk('me'), relays: [], relayReady: () => true,
    displayFor: (p) => ({ pubkey: p, handle: p.slice(0, 3), name: p.slice(0, 3).toUpperCase() + ' Person', named: true, color: '#5E8C6A', av: undefined, picture: '' }),
    subscribeChurchGroups: (_n, cb) => { cb([]); return () => {}; }, subscribeChurchCategories: (_n, cb) => { cb([]); return () => {}; },
    subscribeGroups: () => () => {}, subscribeDMs: () => () => {}, requestProfiles: () => {}, assumeMinor: () => Promise.resolve(false),
    subscribeChurchMembers: (_n, cb) => { cb([], true); return () => {}; },
    outboxFor: () => [], onOutbox: () => () => {},
  };
  const mod = loadScreen('app/screens-chat.jsx', ['ChatScreen'], {
    React, localStorage,
    window: {
      matchMedia: () => ({ matches: true }), Fellowship, TrinityData: { CHAT_IDENTITY: { handle: 'me', color: '#123456' }, GROUPS: [], RELAYS: [] },
      TrinityIdentity: { current: { handle: 'me', color: '#123456' } },
      addEventListener: () => {}, removeEventListener: () => {}, localStorage, confirm: () => true,
    },
    document: { createElement: () => ({ style: {}, appendChild() {}, remove() {}, click() {} }), body: { appendChild() {}, removeChild() {} }, addEventListener() {}, removeEventListener() {} },
    location: { search: '', href: 'https://app.trinityone.church/' },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    lsGet: (_k, d) => d, lsSet: () => {}, todayISO: () => '2026-12-08', relTime: () => 'now',
    Icon: iconStub(React),
    IconBtn: ({ name, title, onClick }) => React.createElement('button', { title: title || name, onClick }),
    Overlay: ({ open, children }) => (open ? children : null),
    ScreenScroll: ({ children }) => children, ChurchPill: () => null,
    UserAvatar: () => null, SectionLabel: ({ children }) => children, BottomSheet: ({ children }) => children,
    safeCssColor: (c) => c, safeImgUrl: (s) => s, memberTapFor: () => undefined,
    D: { GROUPS: [], RELAYS: [] },
  });
  const mk = (dmThreads) => ({
    toast: () => {}, church: { npub: 'npub1church', name: 'St Bride', id: 'c1', accent: '#C25A38', initials: 'SB' }, shareText() {}, openShare() {}, openPeople() {}, openGroup() {}, myPubkey: pk('me'),
    dmThreads, openDM: () => {}, openDMInbox: () => {}, myLeaderGroups: [], churchEvents: [], churchRosters: [],
    safeguard: { clearanceKnown: true, isMinor: false }, canDMPeer: () => true,
    joinState: { loaded: true, isPending: false, removed: false, offline: false },
    groups: [], myGroups: [],
  });
  // a fresh app launch: a NEW row object built the way subscribeDMs builds it ({peer, lastTs, preview})
  const render = (rows) => { const c = mk(rows.map(r => ({ ...r }))); draw(mod.ChatScreen, { ctx: c }); return draw(mod.ChatScreen, { ctx: c }); };
  return { render };
}
const ADA = pk('ada'), BEN = pk('ben');
const adaRow = (lastTs, preview) => ({ peer: ADA, lastTs, preview });
const benRow = () => ({ peer: BEN, lastTs: NOW - 500, preview: 'Ben says hi' });
const has = (tree, t) => texts(tree).some(x => x.includes(t));
const tap = (tree, preview) => {
  const card = find(tree, n => n.props && n.props.onClick && n.type === 'div' && texts(n).some(x => x.includes(preview)));
  assert.ok(card.length, 'card not found — re-anchor');
  const x = find(card[card.length - 1], n => n.props && n.props['aria-label'] === 'Dismiss');
  assert.equal(x.length, 1, 'no single Dismiss control on the card — re-anchor');
  x[0].props.onClick({ stopPropagation() {} });
};

test('CONTROL: an undismissed card renders (a green here means the screen draws DM cards at all)', () => {
  Date.now = () => NOW * 1000;
  try {
    const { render } = setup();
    const t = render([adaRow(NOW - 1000, 'Ada: older'), benRow()]);
    assert.ok(has(t, 'Ada: older') && has(t, 'Ben says hi'));
  } finally { Date.now = realNow; }
});

test('dismiss then quiescent reopen: the card is gone, an untouched neighbour stays', () => {
  Date.now = () => NOW * 1000;
  try {
    const { render } = setup();
    const t = render([adaRow(NOW - 1000, 'Ada: older'), benRow()]);
    tap(t, 'Ada: older');
    const re = render([adaRow(NOW - 1000, 'Ada: older'), benRow()]);
    assert.ok(!has(re, 'Ada: older'), 'dismissed card came back on reopen');
    assert.ok(has(re, 'Ben says hi'), 'the other person\'s card vanished');
  } finally { Date.now = realNow; }
});

test('HEADLINE: dismiss on a partial inbox, reopen when a late-arriving older message lifts lastTs: still gone', () => {
  const { render } = setup();
  try {
    Date.now = () => NOW * 1000;
    const t = render([adaRow(NOW - 5000, 'Ada: partial')]);
    tap(t, 'Ada: partial');
    // reopen: the true newest (NOW-2000) existed before the tap but streamed in late -> newer than the old lastTs
    Date.now = () => (NOW + 3600) * 1000;
    const re = render([adaRow(NOW - 2000, 'Ada: late-delivered')]);
    assert.ok(!has(re, 'Ada: late-delivered'), 'card resurrected with no new message sent');
  } finally { Date.now = realNow; }
});

test('a genuinely newer INBOUND message after the tap brings the card back', () => {
  const { render } = setup();
  try {
    Date.now = () => NOW * 1000;
    const t = render([adaRow(NOW - 1000, 'Ada: old')]);
    tap(t, 'Ada: old');
    const re = render([adaRow(NOW + 60, 'Ada: are you there?')]);
    assert.ok(has(re, 'Ada: are you there?'), 'a new message from them did not resurface the card');
  } finally { Date.now = realNow; }
});

test('a message YOU send afterwards (preview begins "You: ") does not bring the card back', () => {
  const { render } = setup();
  try {
    Date.now = () => NOW * 1000;
    const t = render([adaRow(NOW - 1000, 'Ada: old')]);
    tap(t, 'Ada: old');
    const re = render([adaRow(NOW + 60, 'You: sent from my other phone')]);
    assert.ok(!has(re, 'sent from my other phone'), 'own later message resurfaced the dismissed card');
  } finally { Date.now = realNow; }
});
