// SYNC INDICATORS (Phase 3): the engine reports its own sync state and the You screen shows it.
// Run: node --test scripts/sync-indicators.test.mjs
// Users of shared code (rule 2): MyData gains syncStatus/syncNow/onSync (additive; existing callers app.jsx, screens-library.jsx,
// share-app.jsx, screens-chat.jsx untouched). ProfileSheet in app/identity.jsx gains a hook, a toast listener and a YOUR DATA block.
// POINT OF USE: engine tests run the SHIPPED vendor/mydata.js in a vm over an in-memory relay; UI tests draw the real ProfileSheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { getPublicKey } from 'nostr-tools/pure';
import { privateKeyFromSeedWords } from 'nostr-tools/nip06';
import { v2 as nip44 } from 'nostr-tools/nip44';
import { loadScreen, miniReact, eventTarget, find, texts } from './render-jsx-screen.mjs';

const BUNDLE = readFileSync(new URL('../vendor/mydata.js', import.meta.url), 'utf8');
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const RELAY_URL = 'wss://proved.example/relay';
const SK = privateKeyFromSeedWords(MNEMONIC), PK = getPublicKey(SK);
const CK = nip44.utils.getConversationKey(SK, PK);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function until(pred, label, ms = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await pred()) return; await sleep(100); }
  assert.fail('timed out waiting for: ' + label);
}

// ── an in-memory relay: replaceable kind 30078 per (author, d); REQ -> stored matches + EOSE; EVENT -> OK ──
function makeRelay() {
  const held = new Map();                                   // pub|d -> event
  const dOf = (e) => (e.tags.find(t => t[0] === 'd') || [])[1];
  const relay = {
    held, publishes: [],
    docs: () => [...held.values()],
    plain: (d) => { const e = [...held.values()].find(x => dOf(x) === d); return e ? JSON.parse(nip44.decrypt(e.content, CK)) : null; },
    raw: (d) => { const e = [...held.values()].find(x => dOf(x) === d); return e ? e.content : null; },
  };
  relay.WS = class {
    constructor(url) {
      this.url = url; this.readyState = 0;
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); }, 0);
    }
    send(raw) {
      const m = JSON.parse(raw);
      const reply = (x) => setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify(x) }), 0);
      if (m[0] === 'REQ') {
        const f = m[2] || {};
        held.forEach((e) => {
          if (f.authors && !f.authors.includes(e.pubkey)) return;
          if (f['#d'] && !f['#d'].includes(dOf(e))) return;
          reply(['EVENT', m[1], e]);
        });
        reply(['EOSE', m[1]]);
      } else if (m[0] === 'EVENT') {
        const e = m[1]; relay.publishes.push(e);
        held.set(e.pubkey + '|' + dOf(e), e);
        reply(['OK', e.id, true, '']);
      }
    }
    close() { this.readyState = 3; } addEventListener() {} removeEventListener() {}
  };
  relay.WS.OPEN = 1; relay.WS.CONNECTING = 0; relay.WS.CLOSING = 2; relay.WS.CLOSED = 3;
  return relay;
}

// ── a device: the shipped bundle in a vm. `local` pre-seeds localStorage (data that predates sync). ─────────
function device(relay, local = {}) {
  const listeners = {}, store = new Map();
  Object.keys(local).forEach(k => store.set('trinityone.mydata:' + k, JSON.stringify(local[k])));
  const ctx = {
    __derives: 0,
    console: { warn() {}, log() {}, error() {} }, setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: webcrypto, TextEncoder, TextDecoder, URL, WebSocket: relay.WS, queueMicrotask, Promise,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    TrinityIdentity: { ready: Promise.resolve(), exportMnemonic: async () => { ctx.__derives++; return MNEMONIC; } },
    Fellowship: { relays: [RELAY_URL], churchOwnProvedRelays: () => [RELAY_URL] },
  };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  ctx.addEventListener = (t, f) => { (listeners[t] = listeners[t] || []).push(f); };
  ctx.removeEventListener = (t, f) => { listeners[t] = (listeners[t] || []).filter(x => x !== f); };
  ctx.dispatchEvent = (e) => { (listeners[e.type] || []).forEach(f => f(e)); return true; };
  ctx.__events = [];
  ['trinity-mydata-sync', 'trinity-mydata-remote'].forEach(t => ctx.addEventListener(t, (e) => ctx.__events.push({ type: t, detail: e.detail })));
  vm.createContext(ctx);
  vm.runInContext(BUNDLE, ctx);
  return { ctx, md: ctx.MyData, ready: ctx.MyData.ready, rekick: () => ctx.dispatchEvent(new ctx.CustomEvent('trinity-identity')) };
}

test('syncStatus() has the documented shape and leaves chatseen out', async () => {
  const d = device(makeRelay()); await d.ready;
  const st = d.md.syncStatus();
  for (const k of ['syncing', 'lastSync', 'lastPush', 'deferred', 'reconciled', 'perType']) assert.ok(k in st, 'missing ' + k);
  assert.deepEqual(Object.keys(st.perType).sort(), ['bookmarks', 'highlights', 'journal', 'notes', 'settings']);
  assert.equal(st.perType.notes.label, 'Notes');
  assert.equal(st.perType.settings.count, null);
});

test('a pull sets lastSync and syncing ends false; a put sets lastPush', async () => {
  const relay = makeRelay();
  const d = device(relay);
  assert.equal(d.md.syncStatus().lastSync, 0);
  await d.ready;
  const st = d.md.syncStatus();
  assert.equal(st.syncing, false);
  assert.ok(st.lastSync > 0, 'lastSync not recorded');
  d.md.put('notes', { id: 'n1', text: 'x' });
  assert.equal(d.md.syncStatus().perType.notes.count, 1);
  await until(() => d.md.syncStatus().lastPush > 0, 'lastPush');
});

test('syncNow() pulls again WITHOUT re-deriving the key', async () => {
  const relay = makeRelay();
  const d = device(relay); await d.ready;
  const derives = d.ctx.__derives, first = d.md.syncStatus().lastSync;
  await sleep(5);
  assert.equal(await d.md.syncNow(), true);
  assert.equal(d.ctx.__derives, derives, 'syncNow re-derived the identity');
  assert.ok(d.md.syncStatus().lastSync > first, 'syncNow did not pull');
});

test('trinity-mydata-sync fires at the start and end of a pull, and onSync() subscribes and unsubscribes', async () => {
  const relay = makeRelay();
  const d = device(relay); await d.ready;
  const kinds = d.ctx.__events.filter(e => e.type === 'trinity-mydata-sync').map(e => e.detail.kind);
  assert.ok(kinds.includes('start') && kinds.includes('pull'), kinds.join());
  const seen = []; const off = d.md.onSync(x => seen.push(x.kind));
  await d.md.syncNow();
  assert.ok(seen.includes('pull'));
  off(); const n = seen.length; await d.md.syncNow();
  assert.equal(seen.length, n, 'unsubscribe did not stop events');
});

test('trinity-mydata-remote fires ONCE per pull, carrying the keys another device changed', async () => {
  const relay = makeRelay();
  const b = device(relay); await b.ready;
  const a = device(relay); await a.ready;
  a.md.put('notes', { id: 'n1', text: 'from A' });
  a.md.put('bookmarks', { id: 'b1', ref: 'John 3:16' });
  await until(() => relay.raw('trinityone/notes') && relay.raw('trinityone/bookmarks'), 'A publishing');
  b.ctx.__events.length = 0;
  await b.md.syncNow();
  const rem = b.ctx.__events.filter(e => e.type === 'trinity-mydata-remote');
  assert.equal(rem.length, 1, 'expected one remote event per pull');
  assert.deepEqual([...rem[0].detail.keys].sort(), ['data/bookmarks', 'data/notes']);
  b.ctx.__events.length = 0;
  await b.md.syncNow();
  assert.equal(b.ctx.__events.filter(e => e.type === 'trinity-mydata-remote').length, 0, 'a no-change pull announced a remote change');
});

// ── UI: the real ProfileSheet ──
const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
function sheet(native, status, extra = {}) {
  const { React, draw } = miniReact();
  const ls = { getItem: () => null, setItem() {}, removeItem() {} };
  const win = eventTarget();
  const F = new Proxy({ relays: ['wss://one.example'], myPubkey: 'b'.repeat(64) }, { get(t, k) { if (k in t) return t[k]; if (typeof k === 'string') return () => undefined; return undefined; } });
  Object.assign(win, { Fellowship: F, TrinityIdentity: { qrSVG: () => '' }, Capacitor: { isNativePlatform: () => !!native }, TrinityData: { CHURCHES: [], MEMBERS: {} }, TrinityLN: { currency: () => null },
    MyData: { syncStatus: () => status.v, syncNow: () => { status.syncNowCalls = (status.syncNowCalls || 0) + 1; return Promise.resolve(true); } },
    localStorage: ls, innerWidth: 390, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  const globals = { React, window: win,
    document: { addEventListener() {}, removeEventListener() {}, createElement: () => ({ style: {}, appendChild() {}, remove() {}, click() {} }), body: { appendChild() {}, removeChild() {} } },
    navigator: { userAgent: '', clipboard: { writeText: async () => {} } }, localStorage: ls,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {}, console, fetch: async () => ({ ok: false }),
    Icon: Stub('Icon'), IconBtn: Stub('IconBtn'), UserAvatar: Stub('UserAvatar'), AvatarPicker: Stub('AvatarPicker'), QRScanner: Stub('QRScanner'),
    BackupCard: Stub('BackupCard'), ChurchBadge: Stub('ChurchBadge'),
    Overlay: function Overlay(p) { return React.createElement('div', {}, p.open ? p.children : null); },
    BottomSheet: ({ open, children }) => (open ? children : null),
    NotifToggleRow: function NotifToggleRow(p) { return React.createElement('div', {}, String(p.label)); },
    safeCssColor: (c) => c, lsGet: (k, d) => d, lsSet() {}, WALLET_ENABLED: false,
    Math, Date, JSON, Set, Map, Number, String, Array, Promise, Object, isNaN, Boolean, parseInt, parseFloat };
  const mod = loadScreen('app/identity.jsx', ['ProfileSheet'], globals);
  const toasts = [];
  const ctx = { church: { id: 'c1', name: 'St Chad', npub: 'a'.repeat(64) }, safeguard: {}, toast: (m) => toasts.push(m), openHelp() {}, openChurchSwitcher() {}, openNotifSettings() {}, openCurrency() {}, openShareApp() {}, openWallet() {}, openRelays() {}, openBackup() {}, openAbout() {} };
  const props = { open: true, onClose() {}, identity: { name: 'Sarah', avatar: null, npub: 'npub1' + 'q'.repeat(58) }, onSave() {}, ctx };
  draw(mod.ProfileSheet, props);            // first draw runs the effect, which reads the status
  const tree = draw(mod.ProfileSheet, props);
  return { tree, win, toasts, redraw: () => draw(mod.ProfileSheet, props) };
}
const ST = (o) => ({ syncing: false, lastSync: Date.now() - 5 * 60000, lastPush: 0, deferred: false, reconciled: true,
  perType: { notes: { count: 12, label: 'Notes' }, bookmarks: { count: 8, label: 'Bookmarks' }, highlights: { count: 3, label: 'Highlights' }, journal: { count: 5, label: 'Journal' }, settings: { count: null, label: 'Settings' } }, ...o });
const rowText = (tree, label) => {
  const hit = find(tree, n => n.type === 'button' && texts(n).join(' ').includes(label)).sort((a, b) => texts(a).join(' ').length - texts(b).join(' ').length)[0];
  assert.ok(hit, 'no ' + label + ' row');
  return texts(hit).join(' ');
};

test('MY DEVICES shows live relative sync time on the phone and on a browser, not static text', () => {
  assert.match(rowText(sheet(true, { v: ST() }).tree, 'This phone'), /Synced 5 min ago/);
  assert.match(rowText(sheet(false, { v: ST() }).tree, 'This browser'), /Synced 5 min ago/);
});

test('MY DEVICES shows Syncing\u2026 while pulling and Waiting for relay\u2026 when deferred', () => {
  assert.match(rowText(sheet(true, { v: ST({ syncing: true }) }).tree, 'This phone'), /Syncing\u2026/);
  assert.match(rowText(sheet(true, { v: ST({ deferred: true }) }).tree, 'This phone'), /Waiting for relay\u2026/);
});

test('YOUR DATA lists each type with its count; Sync now calls syncNow and is disabled while syncing', () => {
  const status = { v: ST() };
  const { tree } = sheet(true, status);
  const all = texts(tree).join(' | ');
  for (const w of ['Notes', '12', 'Bookmarks', '8', 'Highlights', 'Journal', 'Settings']) assert.ok(all.includes(w), w + ' missing: ' + all);
  assert.ok(!/prayer/i.test(all), 'prayer does not sync and must not be listed: ' + all);
  assert.ok(!/chatseen/i.test(all));
  const btn = find(tree, n => n.type === 'button' && n.props && 'data-sync-now' in n.props)[0];
  assert.ok(btn, 'no Sync now button');
  assert.ok(!btn.props.disabled);
  btn.props.onClick();
  assert.equal(status.syncNowCalls, 1);
  const busy = find(sheet(true, { v: ST({ syncing: true }) }).tree, n => n.type === 'button' && n.props && 'data-sync-now' in n.props)[0];
  assert.equal(busy.props.disabled, true);
});

test('a remote-change event toasts once; an event with no keys does not', () => {
  const s = sheet(true, { v: ST() });
  s.win.dispatchEvent({ type: 'trinity-mydata-remote', detail: { keys: ['data/notes', 'data/bookmarks'] } });
  assert.deepEqual(s.toasts, ['Updated from another device']);
  s.win.dispatchEvent({ type: 'trinity-mydata-remote', detail: { keys: [] } });
  assert.equal(s.toasts.length, 1);
});
