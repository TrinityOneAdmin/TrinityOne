// A DISMISSED DM CARD STAYS GONE AFTER THE APP IS REOPENED, until that person messages AGAIN.
// Run: node --test scripts/a-dismissed-dm-card-stays-gone-after-reopen.test.mjs
//
// THE BUG: dismissed cards reappeared on app reopen / church switch. The original fix (a373a456) stored the
// wall-clock second of the tap, but clock skew between sender and receiver still let a message whose created_at
// was ahead of the receiver's Date.now() resurrect the card.
// THE FIX: store the event ID (thread.cid) of the newest message. The card stays dismissed as long as the
// newest message hasn't changed. For threads without cid (old kind-4), store max(now, lastTs+1).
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
const adaRow = (lastTs, preview, cid) => ({ peer: ADA, lastTs, preview, cid });
const benRow = () => ({ peer: BEN, lastTs: NOW - 500, preview: 'Ben says hi', cid: 'ben_cid_1' });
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
    const t = render([adaRow(NOW - 1000, 'Ada: older', 'ada_cid_1'), benRow()]);
    assert.ok(has(t, 'Ada: older') && has(t, 'Ben says hi'));
  } finally { Date.now = realNow; }
});

test('dismiss then quiescent reopen: the card is gone, an untouched neighbour stays', () => {
  Date.now = () => NOW * 1000;
  try {
    const { render } = setup();
    const t = render([adaRow(NOW - 1000, 'Ada: older', 'ada_cid_1'), benRow()]);
    tap(t, 'Ada: older');
    const re = render([adaRow(NOW - 1000, 'Ada: older', 'ada_cid_1'), benRow()]);
    assert.ok(!has(re, 'Ada: older'), 'dismissed card came back on reopen');
    assert.ok(has(re, 'Ben says hi'), 'the other person\'s card vanished');
  } finally { Date.now = realNow; }
});

test('HEADLINE: dismiss on a partial inbox, reopen when a late-arriving older message lifts lastTs: still gone', () => {
  const { render } = setup();
  try {
    Date.now = () => NOW * 1000;
    const t = render([adaRow(NOW - 5000, 'Ada: partial', 'ada_cid_1')]);
    tap(t, 'Ada: partial');
    // reopen: the true newest (NOW-2000) existed before the tap but streamed in late -> newer than the old lastTs
    // cid is UNCHANGED — same message, same event ID — so the cid match keeps it dismissed
    Date.now = () => (NOW + 3600) * 1000;
    const re = render([adaRow(NOW - 2000, 'Ada: late-delivered', 'ada_cid_1')]);
    assert.ok(!has(re, 'Ada: late-delivered'), 'card resurrected with no new message sent');
  } finally { Date.now = realNow; }
});

test('a genuinely newer INBOUND message after the tap brings the card back', () => {
  const { render } = setup();
  try {
    Date.now = () => NOW * 1000;
    const t = render([adaRow(NOW - 1000, 'Ada: old', 'ada_cid_1')]);
    tap(t, 'Ada: old');
    const re = render([adaRow(NOW + 60, 'Ada: are you there?', 'ada_cid_2')]);
    assert.ok(has(re, 'Ada: are you there?'), 'a new message from them did not resurface the card');
  } finally { Date.now = realNow; }
});

test('a message YOU send afterwards (preview begins "You: ") does not bring the card back', () => {
  const { render } = setup();
  try {
    Date.now = () => NOW * 1000;
    const t = render([adaRow(NOW - 1000, 'Ada: old', 'ada_cid_1')]);
    tap(t, 'Ada: old');
    const re = render([adaRow(NOW + 60, 'You: sent from my other phone', 'ada_cid_2')]);
    assert.ok(!has(re, 'sent from my other phone'), 'own later message resurfaced the dismissed card');
  } finally { Date.now = realNow; }
});

// ── clock-skew tests (the cid fix) ──

test('CLOCK SKEW: sender clock 10s ahead — dismissed card stays gone on reopen (cid path)', () => {
  const { render } = setup();
  try {
    // Sender's created_at is 10s AHEAD of my wall clock — the scenario that broke the old code
    Date.now = () => NOW * 1000;
    const senderTs = NOW + 10;
    const t = render([adaRow(senderTs, 'Ada: from the future', 'ada_cid_future')]);
    tap(t, 'Ada: from the future');
    // Reopen: same message replays with the same cid and the same ahead-of-clock lastTs
    const re = render([adaRow(senderTs, 'Ada: from the future', 'ada_cid_future')]);
    assert.ok(!has(re, 'Ada: from the future'), 'clock-skew resurrected a dismissed card (cid path)');
  } finally { Date.now = realNow; }
});

test('CLOCK SKEW: sender clock 10s ahead — dismissed card stays gone on reopen (timestamp fallback, no cid)', () => {
  const { render } = setup();
  try {
    // Kind-4 thread without cid — falls to max(now, lastTs+1) timestamp
    Date.now = () => NOW * 1000;
    const senderTs = NOW + 10;
    const t = render([adaRow(senderTs, 'Ada: from the future')]);  // no cid
    tap(t, 'Ada: from the future');
    // Reopen: same ahead-of-clock lastTs, still no cid
    const re = render([adaRow(senderTs, 'Ada: from the future')]);
    assert.ok(!has(re, 'Ada: from the future'), 'clock-skew resurrected a dismissed card (timestamp fallback)');
  } finally { Date.now = realNow; }
});
