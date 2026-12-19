// A MEMBER'S PERSONAL DOCUMENTS FOLLOW THEM FROM ONE DEVICE TO THE NEXT.
// Run: node --test scripts/personal-data-syncs-across-devices.test.mjs
//
// Owner decision 2026-12-15 reverses D1 (2026-09-27, "device-only"): highlights, bookmarks, notes, journal
// and settings sync through MyData, NIP-44 self-sealed, exactly like the unread marks (chatseen).
//
// POINT OF USE (CLAUDE.md rules 1 and 3): the first block runs the SHIPPED bundle vendor/mydata.js in a vm
// through its public API (window.MyData.put / remove / settings.set / list), against an in-memory relay that
// really stores kind-30078 replaceable events and answers REQ/EOSE. "Two devices" are two vm contexts with
// the same identity, separate localStorage and one relay. Deleting an entry from the SYNC map in
// src/mydata.src.js (and rebuilding) turns the matching test red; nothing here reads app/*.jsx text.
// The last block runs the REAL scripts/gateway.mjs and publishes each new d-tag as an ordinary member.
//
// KNOWN LIMIT (not asserted away): a relay holds ONE replaceable event per d-tag, and a device that is already
// running does not re-pull until its next startSync. Two devices open at once can therefore overwrite each
// other until one restarts/re-kicks; the merge below is what happens at that next pull.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { WebSocket as NodeWS } from 'ws';
import { finalizeEvent, getPublicKey, generateSecretKey } from 'nostr-tools/pure';
import { privateKeyFromSeedWords } from 'nostr-tools/nip06';
import { v2 as nip44 } from 'nostr-tools/nip44';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';
import { D } from './trinity-doc-types.mjs';

const BUNDLE = readFileSync(new URL('../vendor/mydata.js', import.meta.url), 'utf8');
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const RELAY_URL = 'wss://proved.example/relay';
const SK = privateKeyFromSeedWords(MNEMONIC), PK = getPublicKey(SK);
const CK = nip44.utils.getConversationKey(SK, PK);
const LISTS = ['highlights', 'bookmarks', 'notes', 'journal'];
const NEW_D = [...LISTS.map(t => 'trinityone/' + t), 'trinityone/settings'];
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
    console: { warn() {}, log() {}, error() {} }, setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: webcrypto, TextEncoder, TextDecoder, URL, WebSocket: relay.WS, queueMicrotask, Promise,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    TrinityIdentity: { ready: Promise.resolve(), exportMnemonic: async () => MNEMONIC },
    Fellowship: { relays: [RELAY_URL], churchOwnProvedRelays: () => [RELAY_URL] },
  };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  ctx.addEventListener = (t, f) => { (listeners[t] = listeners[t] || []).push(f); };
  ctx.dispatchEvent = (e) => { (listeners[e.type] || []).forEach(f => f(e)); return true; };
  vm.createContext(ctx);
  vm.runInContext(BUNDLE, ctx);
  return { ctx, md: ctx.MyData, ready: ctx.MyData.ready, rekick: () => ctx.dispatchEvent(new ctx.CustomEvent('trinity-identity')) };
}
const ids = (md, t) => Array.from(md.list(t)).map(i => i.id).sort();   // Array.from: a vm array has another realm's prototype

// 1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
for (const type of LISTS) {
  test(`${type}: an item put on one device is published encrypted and arrives on a second device`, async () => {
    const relay = makeRelay();
    const a = device(relay); await a.ready;
    a.md.put(type, { id: 'x1', ref: 'John 3:16', text: 'secret-' + type });
    const d = 'trinityone/' + type;
    await until(() => relay.raw(d), `${d} reaching the relay`);
    // encrypted: ciphertext on the wire, not JSON, and the secret text appears nowhere in it
    const wire = relay.raw(d);
    assert.notEqual(wire.charAt(0), '{', d + ' went up as cleartext');
    assert.ok(!wire.includes('secret-' + type) && !wire.includes('John 3:16'), d + ' leaks its contents');
    assert.deepEqual(relay.plain(d).items.map(i => i.id), ['x1'], 'the relay copy does not decrypt to the item');
    // a fresh device with the same identity and an empty phone pulls it back
    const b = device(relay); await b.ready;
    assert.deepEqual(ids(b.md, type), ['x1'], type + ' did not arrive on the second device');
    assert.equal(b.md.list(type)[0].text, 'secret-' + type);
  });
}

// 2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('settings: a setting made on one device is published encrypted and arrives on a second device', async () => {
  const relay = makeRelay();
  const a = device(relay); await a.ready;
  a.md.settings.set('fontScale', 1.4);
  await until(() => relay.raw('trinityone/settings'), 'trinityone/settings reaching the relay');
  assert.notEqual(relay.raw('trinityone/settings').charAt(0), '{', 'settings went up as cleartext');
  assert.equal(relay.plain('trinityone/settings').settings.fontScale, 1.4);
  const b = device(relay); await b.ready;
  assert.equal(b.md.settings.get('fontScale'), 1.4, 'the setting did not arrive on the second device');
});

// 3 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('two devices that each added a different highlight both end up with both', async () => {
  const relay = makeRelay();
  // device A publishes highlight X
  const a = device(relay); await a.ready;
  a.md.put('highlights', { id: 'X', ref: 'Gen 1:1', color: 'yellow' });
  await until(() => relay.plain('trinityone/highlights'), 'A publishing X');
  // device B had highlight Y on the phone before it ever synced (a different device, a different day)
  const b = device(relay, { 'data/highlights': [{ id: 'Y', ref: 'Ps 23:1', color: 'blue', ts: Date.now() }] });
  await b.ready;
  assert.deepEqual(ids(b.md, 'highlights'), ['X', 'Y'], 'B did not merge A\'s highlight into its own');
  await until(() => (relay.plain('trinityone/highlights').items || []).length === 2, 'B publishing the merge');
  // A re-pulls (its next startSync) and now holds both too
  a.rekick();
  await until(() => ids(a.md, 'highlights').join() === 'X,Y', 'A receiving Y');
});

// 4 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('a bookmark deleted on one device is gone from the other after it pulls', async () => {
  const relay = makeRelay();
  const a = device(relay); await a.ready;
  a.md.put('bookmarks', { id: 'b1', ref: 'Rom 8:28' });
  a.md.put('bookmarks', { id: 'b2', ref: 'Rom 8:29' });
  await until(() => (relay.plain('trinityone/bookmarks') || { items: [] }).items.length === 2, 'both bookmarks reaching the relay');
  const b = device(relay); await b.ready;
  assert.deepEqual(ids(b.md, 'bookmarks'), ['b1', 'b2']);
  a.md.remove('bookmarks', 'b1');
  await until(() => (relay.plain('trinityone/bookmarks').deleted || []).includes('b1'), 'A publishing the tombstone');
  b.rekick();
  await until(() => ids(b.md, 'bookmarks').join() === 'b2', 'B dropping the deleted bookmark');
  assert.ok(!ids(b.md, 'bookmarks').includes('b1'), 'the deleted bookmark came back on B');
});

// 5 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('data that existed before sync is pushed up when sync starts (migration)', async () => {
  const relay = makeRelay();
  const old = Date.now() - 86400000;
  const local = { settings: { theme: 'dark' } };
  LISTS.forEach(t => { local['data/' + t] = [{ id: 'old-' + t, ref: 'Mark 1:1', text: 'kept-' + t, ts: old }]; });
  const a = device(relay, local); await a.ready;
  await until(() => NEW_D.every(d => relay.raw(d)), 'every personal doc reaching the relay');
  LISTS.forEach(t => assert.deepEqual(relay.plain('trinityone/' + t).items.map(i => i.id), ['old-' + t], t + ' was not migrated'));
  assert.equal(relay.plain('trinityone/settings').settings.theme, 'dark');
  NEW_D.forEach(d => assert.notEqual(relay.raw(d).charAt(0), '{', d + ' migrated as cleartext'));
  // and the member's own phone still has it all
  LISTS.forEach(t => assert.deepEqual(ids(a.md, t), ['old-' + t]));
});

// 6 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// The REAL relay. A member publishes each new d-tag; the relay must accept it, keep it, and show it only to
// its author. `trinityone/zzz:` is the control: the same member, same door, an undeclared type -> refused.
const PORT = 9002;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const ROOT = new URL('../', import.meta.url).pathname;
const now = () => Math.floor(Date.now() / 1000);
const K = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const church = K(), mia = K(), eve = K();
let proc, dataDir;
const conn = () => new Promise((r, j) => { const s = new NodeWS(WS_URL); s.on('open', () => r(s)); s.on('error', j); });
const authOn = (s, sk) => (d) => { const m = JSON.parse(d); if (m[0] === 'AUTH') s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', WS_URL], ['challenge', m[1]]], content: '' }, sk)])); };
const sendEv = (s, e) => new Promise(res => {
  const on = d => { const m = JSON.parse(d); if (m[0] === 'OK' && m[1] === e.id) { s.off('message', on); res(m); } };
  s.on('message', on); s.send(JSON.stringify(['EVENT', e])); setTimeout(() => res(['(no reply)', e.id, null, '']), 5000);
});
async function publishAs(who, e) {
  const s = await conn(); s.on('message', authOn(s, who.sk));
  s.send(JSON.stringify(['REQ', 'warm', { kinds: [30078], limit: 1 }])); await sleep(400);
  const out = await sendEv(s, e); s.close(); return out;
}
async function readAs(who, filter) {
  const s = await conn(); const out = [];
  s.on('message', d => { const m = JSON.parse(d); if (m[0] === 'EVENT' && m[1] === 'q') out.push(m[2]); });
  s.on('message', authOn(s, who.sk));
  s.send(JSON.stringify(['REQ', 'warm', { kinds: [30078], limit: 1 }])); await sleep(400);
  s.send(JSON.stringify(['REQ', 'q', filter])); await sleep(900); s.close(); return out;
}
const docEv = (who, d, content) => finalizeEvent({ kind: 30078, created_at: now(), tags: [['d', d]], content }, who.sk);

before(async () => {
  await requireFreePort(PORT, 'personal-data-syncs-across-devices.test.mjs (it spawns its own gateway)');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-personal-sync-'));
  proc = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(church.pub), TRINITY_TAILSCALE_BIN: '/nonexistent' },
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(150); }
  const w = await conn();
  const join_ = async (who) => { const r = await sendEv(w, finalizeEvent({ kind: 30078, created_at: now(), tags: [['d', D.MEMBER + church.pub], ['t', 'trinityone']], content: JSON.stringify({ joined: now() }) }, who.sk)); assert.equal(r[2], true, 'fixture: member could not join: ' + JSON.stringify(r)); };
  await join_(mia); await join_(eve);
  w.close(); await sleep(300);
});
after(() => { try { proc && proc.kill('SIGKILL'); } catch {} try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

for (const d of NEW_D) {
  test(`the relay accepts a member's ${d}, stores it, and shows it to nobody else`, async () => {
    const sealed = nip44.encrypt(JSON.stringify({ items: [{ id: 'i', ts: 1 }], deleted: [] }), nip44.utils.getConversationKey(mia.sk, mia.pub));
    const frame = await publishAs(mia, docEv(mia, d, sealed));
    assert.equal(frame[2], true, `the relay REFUSED ${d}: ${JSON.stringify(frame)}`);
    const mine = await readAs(mia, { kinds: [30078], authors: [mia.pub], '#d': [d] });
    assert.equal(mine.length, 1, 'the author cannot read back her own ' + d);
    const theirs = await readAs(eve, { kinds: [30078], authors: [mia.pub], '#d': [d] });
    assert.equal(theirs.length, 0, 'another member could read mia\'s ' + d);
  });
}

test('prayer is NOT a synced type: the relay REFUSES trinityone/prayer as undeclared (sync was removed in d6bdeebc)', async () => {
  const sealed = nip44.encrypt(JSON.stringify({ items: [{ id: 'i', ts: 1 }], deleted: [] }), nip44.utils.getConversationKey(mia.sk, mia.pub));
  const frame = await publishAs(mia, docEv(mia, 'trinityone/prayer', sealed));
  assert.equal(frame[2], false, 'the relay accepted trinityone/prayer - prayer must not sync: ' + JSON.stringify(frame));
});

test('control: the same member writing an undeclared type is refused (so the accepts above mean something)', async () => {
  const frame = await publishAs(mia, docEv(mia, 'trinityone/zzz:' + church.pub, '{"x":1}'));
  assert.equal(frame[2], false, 'the relay accepted an undeclared type - the harness cannot tell accept from refuse');
});
