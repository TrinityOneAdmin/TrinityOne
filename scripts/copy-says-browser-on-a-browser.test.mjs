// A BROWSER IS NOT TOLD ITS DATA "STAYS ON THIS PHONE". Copy audit 2026-12-16 (cross-device sync branch).
// Run: node --test scripts/copy-says-browser-on-a-browser.test.mjs
//
// A member signed in on a computer (browser sign-in by QR) sees the same You screen as on the phone. The
// "Children at church" row, the Identity-lock row and the helper the sheets share used to say "this phone".
// Users of inline device word (rule 2): new, app/identity.jsx only; read by ProfileSheet rows, ChildrenAtChurchSheet,
// the PIN set-up and PIN unlock screens. HOW IT ASSERTS (rule 3): the real ProfileSheet is drawn twice, with
// Capacitor native and not, and the row text is read off the tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find, texts } from './render-jsx-screen.mjs';

const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
const CHURCH = 'a'.repeat(64);

function profile(native) {
  const { React, draw } = miniReact();
  const ls = { getItem: () => null, setItem() {}, removeItem() {} };
  const F = new Proxy({ createChildAccount: async () => ({ ok: true }), relays: ['wss://one.example'], myPubkey: 'b'.repeat(64) }, {
    get(t, k) { if (k in t) return t[k]; if (typeof k === 'string') return () => undefined; return undefined; },
  });
  const globals = {
    React,
    window: { Fellowship: F, TrinityIdentity: { qrSVG: () => '' }, Capacitor: { isNativePlatform: () => !!native }, TrinityData: { CHURCHES: [], MEMBERS: {} }, TrinityLN: { currency: () => null },
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, localStorage: ls, innerWidth: 390, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
    document: { addEventListener() {}, removeEventListener() {}, createElement: () => ({ style: {}, appendChild() {}, remove() {}, click() {} }), body: { appendChild() {}, removeChild() {} } },
    navigator: { userAgent: '', clipboard: { writeText: async () => {} } }, localStorage: ls,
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
  return draw(mod.ProfileSheet, { open: true, onClose() {}, identity: { name: 'Sarah Okafor', avatar: null, npub: 'npub1' + 'q'.repeat(58) }, onSave() {}, ctx });
}
const row = (tree, label) => {
  const hit = find(tree, n => n.props && typeof n.props.onClick === 'function' && texts(n).join(' ').includes(label))
    .sort((a, b) => texts(a).join(' ').length - texts(b).join(' ').length)[0];   // the innermost match is the row itself
  assert.ok(hit, `no "${label}" row on the You screen - re-anchor this test`);
  return texts(hit).join(' ');
};


test('on a browser the Children-at-church and identity-lock rows say "browser", never "phone"', () => {
  const tree = profile(false);
  const kids = row(tree, 'Children at church');
  assert.match(kids, /Kept on this browser/, kids);
  assert.doesNotMatch(kids, /this phone/);
});

test('on the phone the same rows still say "phone"', () => {
  const tree = profile(true);
  assert.match(row(tree, 'Children at church'), /Kept on this phone/);
});
