// DEVICE REGISTRY (Phase 2): MyData.devices heartbeat/list/rename/remove + the MY DEVICES list in the You sheet.
// Run: node --test scripts/device-registry.test.mjs
// Users of shared code (rule 2): MyData gains `devices` (additive) and a 'devices' SYNC entry; the SYNC map is read by
// publish/reconcile/pull inside the NostrBackend only. ProfileSheet in app/identity.jsx gains the device list + sheet.
// POINT OF USE: engine tests run the SHIPPED vendor/mydata.js in a vm over an in-memory relay; UI tests draw the real ProfileSheet;
// the relay test lifts the gateway's real memberDocTypeOk and runs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { getPublicKey } from 'nostr-tools/pure';
import { privateKeyFromSeedWords } from 'nostr-tools/nip06';
import { v2 as nip44 } from 'nostr-tools/nip44';
import { D as DT, DOC_TYPES, MEMBER_WRITABLE_TYPES } from './trinity-doc-types.mjs';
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
// ── UI: the real ProfileSheet ──
const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
function sheet(native, status, extra = {}) {
  const { React, draw } = miniReact();
  const ls = { getItem: () => null, setItem() {}, removeItem() {} };
  const win = eventTarget();
  const F = new Proxy({ relays: ['wss://one.example'], myPubkey: 'b'.repeat(64) }, { get(t, k) { if (k in t) return t[k]; if (typeof k === 'string') return () => undefined; return undefined; } });
  Object.assign(win, { Fellowship: F, TrinityIdentity: { qrSVG: () => '' }, Capacitor: { isNativePlatform: () => !!native }, TrinityData: { CHURCHES: [], MEMBERS: {} }, TrinityLN: { currency: () => null },
    MyData: { syncStatus: () => status.v, syncNow: () => Promise.resolve(true), ...extra },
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
  perType: { notes: { count: 12, label: 'Notes' }, bookmarks: { count: 8, label: 'Bookmarks' }, highlights: { count: 3, label: 'Highlights' }, journal: { count: 5, label: 'Journal' }, prayer: { count: 2, label: 'Prayer list' }, settings: { count: null, label: 'Settings' } }, ...o });
const rowText = (tree, label) => {
  const hit = find(tree, n => n.type === 'button' && texts(n).join(' ').includes(label)).sort((a, b) => texts(a).join(' ').length - texts(b).join(' ').length)[0];
  assert.ok(hit, 'no ' + label + ' row');
  return texts(hit).join(' ');
};

const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

// ── engine ──
test('devices.id() is a stable 12-char hex id, persisted in localStorage', async () => {
  const d = device(makeRelay()); await d.ready;
  const a = d.md.devices.id(), b = d.md.devices.id();
  assert.match(a, /^[0-9a-f]{12}$/);
  assert.equal(a, b);
  assert.equal(d.ctx.localStorage.getItem('trinityone.deviceId'), a);
  assert.equal(d.md.devices.myId(), a);
});

test('a completed pull registers this device on its own (no explicit heartbeat call), and publishes it encrypted', async () => {
  const relay = makeRelay();
  const d = device(relay); await d.ready;
  await until(() => d.md.devices.list().length === 1, 'auto heartbeat');
  const me = d.md.devices.list()[0];
  assert.equal(me.id, d.md.devices.myId());
  await until(() => relay.raw('trinityone/devices'), 'devices doc on relay');
  assert.ok(!relay.raw('trinityone/devices').startsWith('{'), 'device list went up in plaintext');
  const wire = relay.plain('trinityone/devices');
  assert.ok(wire.settings && wire.settings[me.id], 'flat map keyed by device id under the wire field');
  assert.ok(!('devices' in wire.settings) && !Array.isArray(wire.settings), 'must be a flat map, not {devices:[...]}');
});

test('heartbeat() registers type/label/platform/firstSeen/lastSeen; list() returns id plus those', async () => {
  const d = device(makeRelay()); await d.ready;
  d.md.devices.heartbeat();
  const me = d.md.devices.list().find(x => x.id === d.md.devices.myId());
  assert.equal(me.type, 'browser');
  assert.equal(me.label, 'Browser');
  assert.equal(me.platform, 'Browser');       // vm has no navigator
  assert.ok(Date.parse(me.firstSeen) && Date.parse(me.lastSeen));
});

test('heartbeat() on a native phone says phone, and later calls move lastSeen but keep firstSeen and a renamed label', async () => {
  const d = device(makeRelay()); await d.ready;
  d.ctx.Capacitor = { isNativePlatform: () => true };
  d.md.devices.heartbeat();
  const id = d.md.devices.myId();
  assert.equal(d.md.devices.list().find(x => x.id === id).type, 'phone');
  d.md.devices.rename(id, 'Sarah phone');
  const first = d.md.devices.list().find(x => x.id === id);
  await sleep(20);
  d.md.devices.heartbeat();
  const second = d.md.devices.list().find(x => x.id === id);
  assert.ok(second.lastSeen > first.lastSeen, 'lastSeen did not advance');
  assert.equal(second.firstSeen, first.firstSeen);
  assert.equal(second.label, 'Sarah phone');
});

test('remove(id) drops a device; rename(id, label) changes only that label; renaming an unknown id adds nothing', async () => {
  const d = device(makeRelay()); await d.ready;
  d.md.putDoc('devices', { aaaa: { type: 'phone', label: 'Phone', lastSeen: iso(1000) }, bbbb: { type: 'browser', label: 'Browser', lastSeen: iso(2000) } });
  d.md.devices.rename('bbbb', 'Office laptop');
  assert.equal(d.md.devices.list().find(x => x.id === 'bbbb').label, 'Office laptop');
  assert.equal(d.md.devices.list().find(x => x.id === 'aaaa').label, 'Phone');
  d.md.devices.rename('zzzz', 'ghost');
  assert.ok(!d.md.devices.list().some(x => x.id === 'zzzz'));
  d.md.devices.remove('aaaa');
  assert.ok(!d.md.devices.list().some(x => x.id === 'aaaa'));
  assert.ok(d.md.devices.list().some(x => x.id === 'bbbb'));
});

test('two devices on one account both appear on both, after each syncs (flat-map merge, nobody is lost)', async () => {
  const relay = makeRelay();
  const a = device(relay); await a.ready;
  const b = device(relay); await b.ready;
  await until(() => a.md.devices.list().length >= 1 && b.md.devices.list().length >= 1, 'both heartbeats');
  await sleep(1200);                                   // let both publishes land
  await a.md.syncNow(); await b.md.syncNow();
  await until(() => a.md.devices.list().length === 2 && b.md.devices.list().length === 2, 'both devices see both');
  const ids = [a.md.devices.myId(), b.md.devices.myId()].sort();
  assert.notEqual(ids[0], ids[1]);
  assert.deepEqual(Array.from(a.md.devices.list(), x => x.id).sort(), ids);
  assert.deepEqual(Array.from(b.md.devices.list(), x => x.id).sort(), ids);
});

test('device renamed from another device persists after the renamed device syncs', async () => {
  const relay = makeRelay();
  const a = device(relay); await a.ready;
  const b = device(relay); await b.ready;
  await until(() => a.md.devices.list().length >= 1 && b.md.devices.list().length >= 1, 'both heartbeats');
  await sleep(1200);                                   // let both publishes land
  await a.md.syncNow(); await b.md.syncNow();
  await until(() => a.md.devices.list().length === 2 && b.md.devices.list().length === 2, 'both see both');
  // A renames B's device
  a.md.devices.rename(b.md.devices.myId(), 'Work laptop');
  await sleep(1200);  // let A's publish land
  // B syncs — the rename should persist (B's reconcile should NOT overwrite A's newer entry)
  await b.md.syncNow();
  await sleep(500);
  const bEntry = b.md.devices.list().find(d => d.id === b.md.devices.myId());
  assert.equal(bEntry.label, 'Work laptop', 'rename from another device must survive reconcile on the renamed device');
});

test('device removed from another device stays removed until that device heartbeats again', async () => {
  const relay = makeRelay();
  const a = device(relay); await a.ready;
  const b = device(relay); await b.ready;
  await until(() => a.md.devices.list().length >= 1 && b.md.devices.list().length >= 1, 'both heartbeats');
  await sleep(1200);                                   // let both publishes land
  await a.md.syncNow(); await b.md.syncNow();
  await until(() => a.md.devices.list().length === 2 && b.md.devices.list().length === 2, 'both see both');
  // A removes B
  a.md.devices.remove(b.md.devices.myId());
  await sleep(1200);  // let A's publish land
  // A syncs to confirm it's gone on A's side
  await a.md.syncNow();
  await sleep(500);
  const aList = a.md.devices.list();
  assert.equal(aList.length, 1, 'A sees only itself after removing B');
  assert.equal(aList[0].id, a.md.devices.myId());
});

test('a push does NOT trigger another heartbeat (no publish loop)', async () => {
  const relay = makeRelay();
  const d = device(relay); await d.ready;
  await until(() => relay.raw('trinityone/devices'), 'first publish');
  const n0 = relay.publishes.filter(e => e.tags.some(t => t[1] === 'trinityone/devices')).length;
  await sleep(2500);
  const n1 = relay.publishes.filter(e => e.tags.some(t => t[1] === 'trinityone/devices')).length;
  assert.equal(n1, n0, 'devices doc kept re-publishing with nothing pulling');
});

test('MAX_DEVICES: the 51st device prunes the one seen longest ago, and never this device', async () => {
  const d = device(makeRelay()); await d.ready;
  const seed = {};
  for (let i = 0; i < 50; i++) seed['d' + String(i).padStart(11, '0')] = { type: 'browser', label: 'B' + i, lastSeen: iso((60 - i) * 86400000) };   // d..0 is the oldest
  d.md.putDoc('devices', seed);
  assert.equal(d.md.devices.list().length, 50);
  d.md.devices.heartbeat();
  const ids = d.md.devices.list().map(x => x.id);
  assert.equal(ids.length, 50);
  assert.ok(!ids.includes('d' + '0'.padStart(11, '0')), 'oldest survived the cap');
  assert.ok(ids.includes(d.md.devices.myId()), 'this device was pruned');
});

// ── relay ──
test('the relay admits trinityone/devices from a member: the gateway\'s own memberDocTypeOk, lifted and run', () => {
  const src = readFileSync(new URL('./gateway.mjs', import.meta.url), 'utf8');
  const m = src.match(/function memberDocTypeOk\(d\) \{[\s\S]*?\n\}\n/);
  assert.ok(m, 'could not lift memberDocTypeOk');
  const ok = new Function('MEMBER_WRITABLE_TYPES', m[0] + '; return memberDocTypeOk;')(MEMBER_WRITABLE_TYPES);
  assert.equal(ok('trinityone/devices'), true);
  assert.equal(ok('trinityone/devices-x'), false, 'exact match only');
  assert.equal(ok('trinityone/not-declared'), false);
  assert.equal(DOC_TYPES['trinityone/devices'].read, 'author');
  assert.equal(DOC_TYPES['trinityone/devices'].write, 'member');
});

// ── UI: the real ProfileSheet ──
function md(list, me, calls) {
  return { devices: { list: () => list.slice(), myId: () => me, rename: (id, l) => calls.push(['rename', id, l]), remove: (id) => calls.push(['remove', id]) } };
}
const devRows = (tree) => find(tree, n => n.type === 'button' && n.props && n.props['data-device-row'] !== undefined);

test('MY DEVICES lists the other devices with Last seen, dims stale ones, and leaves the current device out of the tappable list', () => {
  const list = [
    { id: 'me', type: 'phone', label: 'Phone', platform: 'Android', lastSeen: iso(1000) },
    { id: 'o1', type: 'browser', label: 'Office laptop', platform: 'Chrome on Linux', lastSeen: iso(3 * 3600000) },
    { id: 'o2', type: 'browser', label: 'Old PC', platform: 'Firefox on Windows', lastSeen: iso(120 * 86400000) },
  ];
  const s = sheet(true, { v: ST() }, md(list, 'me', []));
  const rows = devRows(s.tree);
  assert.equal(rows.length, 2, 'expected one row per OTHER device');
  const t = rows.map(r => texts(r).join(' '));
  assert.ok(t.some(x => /Office laptop/.test(x) && /Chrome on Linux/.test(x) && /Last seen 3 hours ago/.test(x)), t.join(' | '));
  const stale = rows.find(r => /Old PC/.test(texts(r).join(' ')));
  assert.equal(stale.props['data-device-row'], 'stale');
  assert.equal(rows.find(r => /Office laptop/.test(texts(r).join(' '))).props['data-device-row'], 'ok');
  assert.ok(!t.some(x => /Android/.test(x)), 'current device listed as an other device');
  assert.match(texts(s.tree).join(' | '), /This phone/);
});

test('tapping another device opens Rename / Remove; Remove calls devices.remove with that id and says it does not sign the device out', () => {
  const calls = [];
  const list = [{ id: 'me', type: 'phone', label: 'Phone', lastSeen: iso(1) }, { id: 'o1', type: 'browser', label: 'Office laptop', lastSeen: iso(60000) }];
  const s = sheet(true, { v: ST() }, md(list, 'me', calls));
  devRows(s.tree)[0].props.onClick();
  const t2 = s.redraw();
  const all = texts(t2).join(' | ');
  assert.match(all, /Rename/); assert.match(all, /Remove from this list/); assert.match(all, /does not sign that device out/);
  assert.ok(!/Sign out of this device|Disconnect/.test(all));
  find(t2, n => n.type === 'button' && n.props && 'data-device-remove' in n.props)[0].props.onClick();
  assert.deepEqual(calls, [['remove', 'o1']]);
});

test('Rename prompts for a name and calls devices.rename; cancelling renames nothing', () => {
  const calls = [];
  const list = [{ id: 'me', type: 'phone', label: 'Phone', lastSeen: iso(1) }, { id: 'o1', type: 'browser', label: 'Office laptop', lastSeen: iso(60000) }];
  const open = () => { const s = sheet(true, { v: ST() }, md(list, 'me', calls)); devRows(s.tree)[0].props.onClick(); return { s, t: s.redraw() }; };
  let a = open(); a.s.win.prompt = () => 'Kitchen iPad';
  find(a.t, n => n.props && 'data-device-rename' in n.props)[0].props.onClick();
  assert.deepEqual(calls, [['rename', 'o1', 'Kitchen iPad']]);
  calls.length = 0;
  a = open(); a.s.win.prompt = () => null;
  find(a.t, n => n.props && 'data-device-rename' in n.props)[0].props.onClick();
  assert.deepEqual(calls, []);
});

test('Connect another device shows on the phone only; Sign out of this browser on a browser only', () => {
  const list = [{ id: 'me', type: 'phone', label: 'Phone', lastSeen: iso(1) }];
  const phone = texts(sheet(true, { v: ST() }, md(list, 'me', [])).tree).join(' | ');
  const web = texts(sheet(false, { v: ST() }, md(list, 'me', [])).tree).join(' | ');
  assert.match(phone, /Connect another device/); assert.ok(!/Sign out of this browser/.test(phone));
  assert.match(web, /Sign out of this browser/); assert.ok(!/Connect another device/.test(web));
});

test('another device\'s heartbeat does not raise a trinity-mydata-remote event (it would toast "Updated from another device" every time)', async () => {
  const relay = makeRelay();
  const a = device(relay); await a.ready;
  await until(() => relay.raw('trinityone/devices'), 'A published its heartbeat');
  const b = device(relay); await b.ready;
  b.ctx.__events.length = 0;
  await b.md.syncNow();
  assert.ok(b.md.devices.list().some(x => x.id === a.md.devices.myId()), 'B never saw A');
  const rem = b.ctx.__events.filter(e => e.type === 'trinity-mydata-remote');
  assert.equal(rem.length, 0, 'devices change announced as a remote data change: ' + JSON.stringify(rem));
});
