// POINT-OF-USE TESTS for the three UI-only features in integration/ux-batch-2026-12-02.
// Run: node --test scripts/ux-batch-2026-12-02-point-of-use.test.mjs
//
// CLAUDE.md rule 1: each feature needs a test that fails if the feature is deleted from the screen.
// CLAUDE.md rule 3: never match text in app/*.jsx — compile and render instead.
//
// 1. DM dismiss button  — ChatScreen renders a dismiss ✕ on DM cards; tapping it hides the card
// 2. ShareNudge card    — TodayScreen renders "Pass it on" with a "Share the app" button
// 3. Reconnect share    — IdentityOnboarding renders "Send to a steward" on the lost-words screen
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find, button, eventTarget } from './render-jsx-screen.mjs';

// ════════════════════════════════════════════════════════════════════════════════════════════════════════════
// 1. DM dismiss button
// ════════════════════════════════════════════════════════════════════════════════════════════════════════════

function chatScreen(dmThreads, store = new Map()) {
  const { React, draw } = miniReact();
  const Fellowship = {
    myPubkey: 'me', relays: ['wss://r'], relayReady: () => true, groupEncState: () => 'clear',
    subscribeGroup: () => () => {}, subscribeReactions: () => () => {}, subscribeGroupPin: (_g, cb) => { cb(null); return () => {}; },
    subscribeHidden: (_g, cb) => { cb(new Set()); return () => {}; }, subscribeMessageTags: () => () => {},
    displayFor: (pk) => ({ handle: pk, name: pk, color: '#888' }), requestProfiles: () => {}, outboxFor: () => [], onOutbox: () => () => {},
    canAddGroupEvent: () => false, react: () => {}, subscribeGroupEvents: (_g, cb) => { cb([]); return () => {}; },
  };
  const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const mod = loadScreen('app/screens-chat.jsx', ['ChatScreen'], {
    React,
    window: { ...eventTarget(), Fellowship, TrinityData: { CHAT_IDENTITY: { handle: 'me', color: '#123456' }, GROUPS: [], RELAYS: [] },
      TrinityIdentity: { current: { handle: 'me', color: '#123456' } },
      localStorage: ls, confirm: () => true, dispatchEvent: () => true },
    localStorage: ls,
    document: { createElement: () => ({ style: {} }), body: {}, addEventListener() {}, removeEventListener() {} },
    location: { search: '', href: 'https://app.trinityone.church/' },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    lsGet: (k, d) => (store.has(k) ? store.get(k) : d), lsSet: (k, v) => store.set(k, String(v)), todayISO: () => '2026-12-01',
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }), IconBtn: () => null,
    Overlay: ({ open, children }) => (open ? children : null), UserAvatar: () => null,
    SectionLabel: ({ children }) => children, CatLabel: ({ label }) => React.createElement('div', {}, label),
    BottomSheet: ({ children }) => children, safeCssColor: (c) => c, D: { GROUPS: [], RELAYS: [] },
    ChurchPill: () => null, ScreenScroll: ({ children }) => React.createElement('div', {}, ...(Array.isArray(children) ? children : [children])),
    HeaderBar: () => null,
  });
  const ctx = {
    toast() {}, church: { npub: 'npub1church', name: 'St Aidan', id: 'c1' }, myLeaderGroups: [],
    churchEvents: [], safeguard: {}, myPubkey: 'me', openDM() {}, openDMInbox() {}, canDMPeer: () => true,
    connTick: 0, dmThreads,
    joinState: { loaded: true, isPending: false, removed: false, offline: false },
  };
  let tree;
  const render = () => { tree = draw(mod.ChatScreen, { ctx }); return tree; };
  render();
  return { render, tree: () => tree, store };
}

test('DM dismiss: the ✕ button is present on a DM card and hides it when tapped', () => {
  const threads = [
    { peer: 'pk1', lastTs: 1000, preview: 'Hello' },
    { peer: 'pk2', lastTs: 2000, preview: 'Hey there' },
  ];
  const c = chatScreen(threads);
  let t = c.render();
  const dismissBtns = find(t, n => n.type === 'span' && n.props && n.props['aria-label'] === 'Dismiss');
  assert.equal(dismissBtns.length, 2, 'expected 2 dismiss buttons for 2 DM threads');
  dismissBtns[0].props.onClick({ stopPropagation() {} });
  t = c.render();
  const afterDismiss = find(t, n => n.type === 'span' && n.props && n.props['aria-label'] === 'Dismiss');
  assert.equal(afterDismiss.length, 1, 'dismiss did not hide the DM card');
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════════
// 2. ShareNudge card
// ════════════════════════════════════════════════════════════════════════════════════════════════════════════

function todayScreen(opts = {}) {
  const { React, draw } = miniReact();
  const store = new Map();
  const Fellowship = {
    myPubkey: 'me', relays: ['wss://r'], relayReady: () => true,
    displayFor: () => ({ handle: 'me', name: 'Test' }), requestProfiles: () => {},
    outboxFor: () => [], onOutbox: () => () => {},
    subscribeGroup: () => () => {}, subscribeReactions: () => () => {},
    subscribeGroupPin: (_g, cb) => { cb(null); return () => {}; },
    subscribeHidden: (_g, cb) => { cb(new Set()); return () => {}; },
    subscribeMessageTags: () => () => {},
    groupEncState: () => 'clear', canAddGroupEvent: () => false, react: () => {},
    subscribeGroupEvents: (_g, cb) => { cb([]); return () => {}; },
  };
  const VOTD_POOL = [{ ref: 'John 3:16', text: 'For God so loved the world' }];
  const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const mod = loadScreen('app/screens-today.jsx', ['TodayScreen'], {
    React,
    window: { ...eventTarget(), Fellowship,
      TrinityData: { CHAT_IDENTITY: { handle: 'me', color: '#123456' }, GROUPS: [], RELAYS: [], VOTD_POOL },
      TrinityIdentity: { current: { handle: 'me', color: '#123456' } },
      localStorage: ls, confirm: () => true, dispatchEvent: () => true, NETWORKS_ENABLED: false,
      Bible: { parseRef: () => null, loaded: false, books: () => [], getVerses: () => [], activeVersion: 'WEB', refKey: () => null } },
    localStorage: ls,
    document: { createElement: () => ({ style: {} }), body: {}, addEventListener() {}, removeEventListener() {} },
    location: { search: '', href: 'https://app.trinityone.church/' },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    lsGet: (k, d) => (store.has(k) ? store.get(k) : d), lsSet: (k, v) => store.set(k, String(v)), todayISO: () => '2026-12-01',
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }), IconBtn: () => null,
    Overlay: ({ open, children }) => (open ? children : null), UserAvatar: () => null,
    SectionLabel: ({ children }) => children, CatLabel: ({ label }) => React.createElement('div', {}, label),
    BottomSheet: ({ children }) => children, safeCssColor: (c) => c,
    D: { GROUPS: [], RELAYS: [], VOTD_POOL },
    ChurchPill: () => null, ScreenScroll: ({ children }) => React.createElement('div', {}, ...(Array.isArray(children) ? children : [children])),
    HeaderBar: () => null, AppBadge: () => null, BibleButton: () => null,
  });
  const ctx = {
    toast() {}, church: { npub: 'npub1church', name: 'St Aidan', id: 'c1' }, myLeaderGroups: [],
    churchEvents: [], safeguard: {}, myPubkey: 'me', openDM() {}, canDMPeer: () => true,
    connTick: 0, dmThreads: [], ...(opts.ctx || {}),
    joinState: { loaded: true, isPending: false, removed: false, offline: false },
  };
  let tree;
  const render = () => { tree = draw(mod.TodayScreen, { ctx }); return tree; };
  render();
  return { render, tree: () => tree, store };
}

test('ShareNudge: "Pass it on" card renders with a "Share the app" button', () => {
  const s = todayScreen();
  const t = s.render();
  const all = texts(t).join(' ');
  assert.match(all, /Pass it on/, 'ShareNudge title "Pass it on" not found on Today screen');
  const shareBtn = button(t, 'Share the app');
  assert.ok(shareBtn.length >= 1, 'no "Share the app" button found');
});

test('ShareNudge: snooze hides the card', () => {
  const s = todayScreen();
  let t = s.render();
  const snoozeBtn = find(t, n => n.type === 'button' && n.props && n.props['aria-label'] === 'Not now');
  assert.ok(snoozeBtn.length >= 1, 'no snooze button found');
  snoozeBtn[0].props.onClick({ stopPropagation() {} });
  t = s.render();
  const after = texts(t).join(' ');
  assert.doesNotMatch(after, /Pass it on/, 'ShareNudge still visible after snooze');
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════════
// 3. Reconnect share button ("Send to a steward")
// ════════════════════════════════════════════════════════════════════════════════════════════════════════════

function identityScreen() {
  const { React, draw } = miniReact();
  const store = new Map();
  const ls = { getItem: () => null, setItem() {}, removeItem() {} };
  const mod = loadScreen('app/identity.jsx', ['IdentityOnboarding'], {
    React,
    window: { ...eventTarget(),
      TrinityData: {},
      TrinityIdentity: { current: { handle: 'me', npub: 'npub1test123', color: '#123456' }, qrSVG: () => '<svg></svg>' },
      Capacitor: null, localStorage: ls, confirm: () => true, dispatchEvent: () => true },
    localStorage: ls,
    navigator: { clipboard: { writeText: async () => {} } },
    document: { createElement: () => ({ style: {}, setAttribute() {}, removeAttribute() {} }), body: {}, addEventListener() {}, removeEventListener() {} },
    location: { search: '', href: 'https://app.trinityone.church/' },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    lsGet: (k, d) => (store.has(k) ? store.get(k) : d), lsSet: (k, v) => store.set(k, String(v)),
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }), IconBtn: () => null,
    Overlay: ({ open, children }) => (open ? children : null),
    BottomSheet: ({ children }) => children, safeCssColor: (c) => c,
    useDialogA11y: () => {},
  });
  let tree;
  const render = (props = {}) => {
    tree = draw(mod.IdentityOnboarding, {
      open: true,
      identity: { handle: 'alice', npub: 'npub1test123', name: 'Alice', color: '#123456' },
      onSave() {}, onSkip() {},
      initialRestore: true,
      suggestedName: '',
      followChurch: null,
      ...props,
    });
    return tree;
  };
  render();
  return { render, tree: () => tree, store };
}

test('Reconnect share: "Send to a steward" button is present on lost-words screen', () => {
  const s = identityScreen();
  let t = s.render();
  const lostBtn = button(t, 'lost my 12 words');
  assert.ok(lostBtn.length >= 1, 'no "I\'ve lost my 12 words" button on the restore screen');
  lostBtn[0].props.onClick();
  t = s.render();
  const sendBtn = button(t, 'Send to a steward');
  assert.ok(sendBtn.length >= 1, 'no "Send to a steward" button found on the lost-words screen');
});
