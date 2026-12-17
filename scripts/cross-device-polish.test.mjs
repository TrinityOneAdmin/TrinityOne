// CROSS-DEVICE SYNC, PHASE 4 POLISH: the copy no longer says synced data "stays on your phone", the error screen is
// device-neutral, and a browser session says what a browser session is. Run: node --test scripts/cross-device-polish.test.mjs
// Users of shared code touched (rule 2): app/help-data.jsx (read by Help screens), app/error-boundary.jsx (both apps),
// app/identity.jsx ProfileSheet (MY DEVICES section only).
// HOW IT ASSERTS (rule 3): help text is read off the REAL help article blocks drawn through the real Block renderer;
// the error screen is the real class's render(); the ProfileSheet is drawn with Capacitor native and not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find, texts } from './render-jsx-screen.mjs';

const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
const CHURCH = 'a'.repeat(64);

// ── help ──
function helpData() {
  const win = {};
  loadScreen('app/help-data.jsx', [], { window: win });
  return win.HelpData;
}
function articleText(id) {
  const D = helpData();
  const a = D.articles.find(x => x.id === id);
  assert.ok(a, 'no help article ' + id + ' - re-anchor');
  const { React, draw } = miniReact();
  const win = {};
  const g = { React, window: win, Icon: Stub('Icon'), HelpIllo: Stub('HelpIllo'), Halo: Stub('Halo'), useState: React.useState, useEffect: React.useEffect, useRef: React.useRef, useMemo: React.useMemo, useCallback: React.useCallback,
    speechSynthesis: undefined, document: { addEventListener() {}, removeEventListener() {} }, localStorage: { getItem: () => null, setItem() {} }, Math, Date, JSON, Object, Array, String, Number, Set, Map };
  const mod = loadScreen('app/screens-help.jsx', ['Block'], g);
  return a.blocks.map(b => texts(draw(mod.Block, { b, fs: 1 })).join(' ')).join(' ');
}
const allHelp = () => helpData().articles.map(a => articleText(a.id)).join('\n');

test('help: notes, highlights and bookmarks are said to sync across devices', () => {
  const t = allHelp();
  assert.match(t, /Highlight a verse, add a note, or bookmark it — these stay private and sync across your devices/);
});
test('help: reading plan progress is said to sync across devices', () => {
  assert.match(allHelp(), /Your progress is saved and syncs across your devices/);
  assert.match(allHelp(), /what you follow and your progress sync across your devices/);
});
test('help: the old "stays on your phone" copy for synced data is gone, and the key line is untouched', () => {
  const t = allHelp();
  assert.doesNotMatch(t, /these stay private on your phone/);
  assert.doesNotMatch(t, /progress is saved on your phone/);
  assert.doesNotMatch(t, /your progress stay on your phone/);
  assert.match(t, /stays on your phone\. It’s how your church knows/, 'the key genuinely stays on the phone - that line must remain');
});
test('help: the restore article lists every synced type', () => {
  const t = allHelp();
  assert.match(t, /Your notes, bookmarks, highlights, journal and prayer sync automatically/);
});

// ── error boundary ──
test('error screen says "this device", never "this phone"', () => {
  const { React } = miniReact();
  class Component { constructor(p) { this.props = p; } setState() {} }
  const g = { React: { ...React, Component }, window: {}, localStorage: { setItem() {} }, location: { pathname: '/', reload() {} }, console };
  const mod = loadScreen('app/error-boundary.jsx', ['TrinityErrorBoundary'], g);
  const b = new mod.TrinityErrorBoundary({ children: null });
  b.state = { err: new Error('x') };
  const t = texts(b.render()).join(' ').replace(/\s+/g, ' ');
  assert.match(t, /noted on this device/);
  assert.doesNotMatch(t, /this phone/);
});

// ── ProfileSheet: browser banner + shared-computer note ──
function profile(native, store) {
  const { React, draw } = miniReact();
  const ls = { getItem: () => null, setItem() {}, removeItem() {} };
  const F = new Proxy({ createChildAccount: async () => ({ ok: true }), relays: ['wss://one.example'], myPubkey: 'b'.repeat(64) }, {
    get(t, k) { if (k in t) return t[k]; if (typeof k === 'string') return () => undefined; return undefined; },
  });
  const ss = store || { _: {}, getItem(k) { return this._[k] || null; }, setItem(k, v) { this._[k] = v; } };
  const globals = {
    React,
    window: { Fellowship: F, TrinityIdentity: { qrSVG: () => '' }, Capacitor: { isNativePlatform: () => !!native }, TrinityData: { CHURCHES: [], MEMBERS: {} }, TrinityLN: { currency: () => null },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, localStorage: ls, innerWidth: 390, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
    document: { addEventListener() {}, removeEventListener() {}, createElement: () => ({ style: {}, appendChild() {}, remove() {}, click() {} }), body: { appendChild() {}, removeChild() {} } },
    navigator: { userAgent: '', clipboard: { writeText: async () => {} } }, localStorage: ls, sessionStorage: ss,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {}, console, fetch: async () => ({ ok: false }),
    Icon: Stub('Icon'), IconBtn: Stub('IconBtn'), UserAvatar: Stub('UserAvatar'), AvatarPicker: Stub('AvatarPicker'), QRScanner: Stub('QRScanner'),
    BackupCard: Stub('BackupCard'), ChurchBadge: Stub('ChurchBadge'),
    Overlay: function Overlay(p) { return React.createElement('div', {}, p.open ? p.children : null); },
    BottomSheet: ({ open, children }) => (open ? children : null),
    NotifToggleRow: function NotifToggleRow(p) { return React.createElement('div', {}, String(p.label)); },
    safeCssColor: (c) => c, lsGet: (k, d) => d, lsSet() {}, WALLET_ENABLED: false,
    Math, Date, JSON, Set, Map, Number, String, Array, Promise, Object, isNaN, Boolean, parseInt, parseFloat,
  };
  const mod = loadScreen('app/identity.jsx', ['ProfileSheet'], globals);
  const ctx = { church: { id: 'c1', name: 'St Chad’s', npub: CHURCH }, safeguard: {}, toast() {}, openHelp() {}, openChurchSwitcher() {}, openNotifSettings() {}, openCurrency() {}, openShareApp() {},
    openWallet() {}, openRelays() {}, openBackup() {}, openAbout() {} };
  const props = { open: true, onClose() {}, identity: { name: 'Sarah Okafor', avatar: null, npub: 'npub1' + 'q'.repeat(58) }, onSave() {}, ctx };
  return { tree: draw(mod.ProfileSheet, props), redraw: () => draw(mod.ProfileSheet, props), ss };
}
const BANNER = /You’re signed in on this browser\. Your account stays until you sign out or clear your browser data\. In a private window, it lasts until the window closes\./;
const flat = (t) => texts(t).join(' ').replace(/\s+/g, ' ');

test('browser: the info banner shows, and dismissing it records the session flag and removes it', () => {
  const { tree, redraw, ss } = profile(false);
  assert.match(flat(tree), BANNER);
  const x = find(tree, n => n.props && n.props['aria-label'] === 'Dismiss')[0];
  assert.ok(x, 'banner has no dismiss button');
  x.props.onClick();
  assert.equal(ss.getItem('trinityone.browserWarnShown'), '1');
  assert.doesNotMatch(flat(redraw()), BANNER);
});
test('browser: the banner is not shown again once the session flag is set', () => {
  const ss = { getItem: (k) => (k === 'trinityone.browserWarnShown' ? '1' : null), setItem() {} };
  assert.doesNotMatch(flat(profile(false, ss).tree), BANNER);
});
test('native: no browser banner', () => {
  assert.doesNotMatch(flat(profile(true).tree), /signed in on this browser/);
});
test('shared-computer note appears on the browser path only', () => {
  assert.match(flat(profile(false).tree), /Sign out when you’re done on a shared computer\./);
  assert.doesNotMatch(flat(profile(true).tree), /shared computer/);
});
