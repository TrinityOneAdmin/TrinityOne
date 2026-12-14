// NIP-17 GIFT-WRAP LEGS ARE DURABLE (M2). Chunk 4 of docs/design/nip17-giftwrap-PHASE1-plan-2026-12-05.md.
//   Run: node --test scripts/nip17-giftwrap-outbox.test.mjs
//
// sendDM builds the kind-4 AND both wraps once and queues all three in the outbox; the shipped _outboxFlush (lifted, with
// the shipped _mine / _outboxFull / _outboxSave / _outboxLoad / outboxForPeer / outboxCount / dropQueued) sends the wrap
// legs verbatim, after NIP-42, and drops a refused one silently. REAL relay (scripts/gateway.mjs), REAL crypto; the only
// stand-in is the socket pool. "Offline" = the phone's relay set is a port nothing listens on.
//
// SABOTAGE: set NIP17_BUNDLE to a mutated copy of vendor/fellowship.js; each control below fails when its one line is removed.
//
// _mine callers (rule 2) are listed in the commit message; the ones that decide a wrap leg's fate are exercised here:
// _outboxFlush (flush + parking), _outboxFull (no overcount), outboxForPeer / outboxCount (one bubble).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, getEventHash } from 'nostr-tools/pure';
import { createRumor, createSeal, createWrap, unwrapEvent } from 'nostr-tools/nip59';
import * as nip44 from 'nostr-tools/nip44';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';
import { D } from './trinity-doc-types.mjs';
import { fnBody } from './test-slice.mjs';

const PORT = 23542;
const DEAD = 'ws://127.0.0.1:1/relay';   // nothing listens: connection refused = the phone is offline
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const BUNDLE = readFileSync(process.env.NIP17_BUNDLE || new URL('../vendor/fellowship.js', import.meta.url), 'utf8');   // NIP17_BUNDLE: a sabotaged copy, for the sabotage runs
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const key = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const church = key();
const A = key(), B = key(), X = key();   // A, B: adults of church C. X: an adult of NO church C (a stranger to it)
let relay = null, dataDir = null;

// ── the real relay ──────────────────────────────────────────────────────────────────────────────────────────
const doc = (who, d, content) => finalizeEvent({ kind: 30078, created_at: now(), content: JSON.stringify(content), tags: [['d', d], ['t', 'trinityone']] }, who.sk);
const rawConn = () => new Promise((res, rej) => { const s = new WebSocket(WS_URL, { headers: { Host: `127.0.0.1:${PORT}` } }); s.on('open', () => res(s)); s.on('error', rej); });
const rawPublish = (s, e) => new Promise((res) => {
  const on = (m) => { const a = JSON.parse(m); if (a[0] === 'OK' && a[1] === e.id) { s.off('message', on); res({ ok: a[2], why: a[3] || '' }); } };
  s.on('message', on); s.send(JSON.stringify(['EVENT', e])); setTimeout(() => { s.off('message', on); res({ ok: null, why: 'no answer' }); }, 8000);
});
// read the relay as `who` (answering AUTH), raw — to inspect what is STORED, independent of the client under test
async function rawRead(who, filter, ms = 1200) {
  const s = await rawConn(); const out = [];
  s.on('message', (d) => { const m = JSON.parse(d);
    if (m[0] === 'EVENT') out.push(m[2]);
    else if (m[0] === 'AUTH' && who) s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', WS_URL], ['challenge', m[1]]], content: '' }, who.sk)])); });
  s.send(JSON.stringify(['REQ', 'r1', filter])); await sleep(ms); s.close(); return out;
}
before(async () => {
  await requireFreePort(PORT, 'nip17-giftwrap-outbox.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-nip17o-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(church.pub) } });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(150); }
  const w = await rawConn();
  for (const who of [A, B]) assert.equal((await rawPublish(w, doc(who, D.MEMBER + church.pub, { joined: now() }))).ok, true, 'fixture: member join');
  assert.equal((await rawPublish(w, doc(church, D.JOINPOLICY + church.pub, { approval: false }))).ok, true, 'fixture: join policy');
  w.close(); await sleep(600);
});
after(async () => { try { relay && relay.kill('SIGKILL'); } catch {} await sleep(200); try { dataDir && rmSync(dataDir, { recursive: true, force: true }); } catch {} });

// ── the shipped client code, lifted ─────────────────────────────────────────────────────────────────────────
function lift(src, scope) {
  const proxy = new Proxy(scope, {
    has: (t, k) => (k in t) || !(k in globalThis),
    get: (t, k) => { if (k in t) return t[k]; if (k === Symbol.unscopables) return undefined; throw new ReferenceError('needs a stub for ' + String(k)); },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return ${src}; }`)(proxy);
}
const fnSrc = (anchor, name) => { const b = fnBody(BUNDLE, anchor, name); return '(' + (/^(async )?function\b/.test(b) ? b : b.replace(/^(async )?/, (m) => m + 'function ')) + ')'; };
const one = (re, src, what) => { const m = src.match(re); assert.ok(m, 're-anchor: cannot find ' + what + ' in the bundle'); return m[1]; };

// A phone: its own sockets, its own _relayAuth, a pool stand-in over `ws`. `auth:false` = a client that never
// answers the relay's challenge (the no-NIP-42 phone).
function phone(who, { auth = true, needAuth = true, relays = [WS_URL], store = new Map() } = {}) {  // a member of a church normally has gated reading to do, so _needAuth starts true
  const socks = new Map(), subs = new Map();   // url -> {ws, ready}
  const _relayAuth = new Map();
  const sc = { _canAuth: auth, _relays: relays, sk: who.sk, pub: who.pub, _needAuth: needAuth, _relayAuth, _outbox: [], _outboxFailed: [], _dmSeenCalls: [], console: { warn() {} } };
  const conn = (url) => {
    if (socks.has(url)) return socks.get(url);
    const s = new WebSocket(url, { headers: { Host: `127.0.0.1:${PORT}` } });
    const e = { ws: s, ready: new Promise((res, rej) => { s.on('open', res); s.on('error', rej); }), oks: new Map() };
    s.on('message', (d) => {
      const m = JSON.parse(d);
      if (m[0] === 'EVENT') { const h = subs.get(m[1]); h && h.onevent && h.onevent(m[2]); }
      else if (m[0] === 'EOSE') { const h = subs.get(m[1]); h && h.oneose && h.oneose(); }
      else if (m[0] === 'OK') { const f = e.oks.get(m[1]); if (f) { e.oks.delete(m[1]); f(m); } }
      else if (m[0] === 'AUTH' && sc._canAuth && sc._needAuth) {   // the real pool.automaticallyAuth declines when _needAuth is false
        const ev = finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', url], ['challenge', m[1]]], content: '' }, who.sk);
        e.oks.set(ev.id, (ok) => { if (ok[2] === true) _relayAuth.set(url, { okAt: Date.now() }); });
        s.send(JSON.stringify(['AUTH', ev]));
      }
    });
    socks.set(url, e); return e;
  };
  let n = 0;
  sc.pool = { subscribeMany(rels, filters, h) {
    const ids = rels.map((u) => { const id = 's' + (++n) + Math.random().toString(36).slice(2, 5); subs.set(id, h); const c = conn(u); c.ready.then(() => c.ws.send(JSON.stringify(['REQ', id, ...filters])), () => {}); return [id, c]; });
    return { close() { for (const [id, c] of ids) { subs.delete(id); try { c.ws.send(JSON.stringify(['CLOSE', id])); } catch {} } } };
  } };
  sc.wire = [];   // every publish the lifted code attempts: [kind, id]
  sc.failNext = null;   // (evt) => Error|null, a hook to make one publish fail
  sc._publishAny = async (rels, evt) => {
    sc.wire.push([evt.kind, evt.id]);
    const f = sc.failNext && sc.failNext(evt); if (f) throw f;
    let why = 'no relay';
    for (const u of rels) { const c = conn(u); await c.ready;
      const m = await new Promise((res) => { c.oks.set(evt.id, res); c.ws.send(JSON.stringify(['EVENT', evt])); setTimeout(() => res([0, 0, null, 'timeout']), 6000); });
      if (m[2] === true) return; why = m[3] || 'refused'; }
    throw new Error(why);
  };
  sc._publishBounded = (rels, evt) => Promise.race([sc._publishAny(rels, evt), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
  sc.dmSendRelays = () => sc._relays; sc.dmReadRelays = () => sc._relays; sc._relayKey = (u) => u;
  sc.WRAP_AUTH_WAIT_MS = 1500; sc.PUBLISH_TIMEOUT_MS = 8000;
  // the SHIPPED outbox (lifted below): real _outboxSave/_outboxLoad over an in-memory localStorage, real _mine / _outboxFull /
  // _outboxFlush. `store` lets a test hand the SAME disk to a second phone = a reload.
  sc.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
  sc.OUTBOX_KEY = 'trinityone.outbox'; sc.OUTBOX_FAILED_KEY = 'trinityone.outbox.failed'; sc.OUTBOX_MAX = 200; sc.FAILED_MAX = 500; sc._outboxSubs = new Set();
  sc._flushing = false; sc.MAX_TRIES = 50; sc._announceBlocked = () => false; sc._heldForUnprovedBoxes = async () => false; sc._checkIfBlocked = () => {};
  sc.isConnectionFailure = (e) => /timeout|network|websocket|failed to (fetch|connect)|connection|econn|enotfound|socket|offline|unreachable/i.test(String((e && e.message) || e || ''));
  sc.isNoNetworkRelay = () => false; sc.isRateLimited = (e) => /^rate-limited/i.test(String((e && e.message) || e || ''));
  sc.CustomEvent = class {}; sc.store = store;
  sc.isPermanentRefusal = (e) => /^(blocked|invalid|restricted)/i.test(String((e && e.message) || e || ''));
  sc._coalesce = (fn) => { const f = () => fn(); f.cancel = () => {}; return f; };
  sc._dmPlain = new Map();
  sc.DM_DELETED_KEY = 'trinityone.dm.deleted'; sc.DM_DELETED_MAX = 3000; sc._dmDeleted = null; sc._dmDeletedFor = null; sc._dmIndex = new Map();   // chunk 5: delete tombstones + id index (the shipped fns, lifted below)
  sc._dmEncrypt = (k, p, t) => nip44.encrypt(t, nip44.getConversationKey(k, p));
  sc._dmDecrypt = async (k, p, c) => nip44.decrypt(c, nip44.getConversationKey(k, p));
  // real bundle names for the nostr-tools imports the lifted code calls (esbuild mangles them: verifyEvent2 ...)
  const unwrapSrc = fnBody(BUNDLE, 'function _unwrapDM(mySk, wrap) {', '_unwrapDM');
  sc[one(/!(\w+)\(wrap\)/, unwrapSrc, 'verifyEvent')] = verifyEvent;
  sc[one(/JSON\.parse\((\w+)\(wrap\.content/, unwrapSrc, 'nip44 decrypt')] = nip44.decrypt;
  sc[one(/\(wrap\.content, (\w+)\(/, unwrapSrc, 'getConversationKey')] = nip44.getConversationKey;
  sc[one(/(\w+)\(rumor\)/, unwrapSrc, 'getEventHash')] = getEventHash;
  // the shipped builders (src/fellowship.src.js _nip59Rumor/_nip59Seal/_nip59Wrap), lifted with the bundle's own names for the primitives
  const rs = fnBody(BUNDLE, 'function _nip59Rumor(ev, mySk) {', '_nip59Rumor'), ss = fnBody(BUNDLE, 'function _nip59Seal(rumor, mySk, toPub2) {', '_nip59Seal'), ws_ = fnBody(BUNDLE, 'function _nip59Wrap(seal, toPub2) {', '_nip59Wrap');
  sc[one(/pubkey: (\w+)\(mySk\)/, rs, 'getPublicKey')] = getPublicKey;
  sc[one(/r\.id = (\w+)\(r\)/, rs, 'getEventHash')] = getEventHash;
  sc[one(/content: (\w+)\(JSON\.stringify\(rumor\)/, ss, 'nip44 encrypt')] = nip44.encrypt;
  sc[one(/getConversationKey\w*\(mySk/, ss, 'x') && one(/(getConversationKey\w*)\(mySk/, ss, 'getConversationKey')] = nip44.getConversationKey;
  sc[one(/return (finalizeEvent\d*)\(/, ss, 'finalizeEvent(seal)')] = finalizeEvent;
  sc[one(/const k = (\w+)\(\)/, ws_, 'generateSecretKey')] = generateSecretKey;
  sc._W2D = 2 * 24 * 60 * 60; sc._wrapNow = () => Math.round(Date.now() / 1e3 - Math.random() * 2 * 24 * 60 * 60);
  const sendSrc = fnBody(BUNDLE, 'async sendDM(peerPub, content, replyTo, meta) {', 'sendDM');
  sc[one(/\b(finalizeEvent\d*)\(/, sendSrc, 'finalizeEvent')] = finalizeEvent;
  sc._relayKey2 = sc._relayKey;
  const F = {};
  sc.window = { Fellowship: F, addEventListener() {} };
  const set = (name, src) => { sc[name] = lift(src, sc); return sc[name]; };
  set('_nip59Rumor', fnSrc('function _nip59Rumor(ev, mySk) {', 'r')); set('_nip59Seal', fnSrc('function _nip59Seal(rumor, mySk, toPub2) {', 's')); set('_nip59Wrap', fnSrc('function _nip59Wrap(seal, toPub2) {', 'w'));
  set('_unwrapDM', fnSrc('function _unwrapDM(mySk, wrap) {', '_unwrapDM'));
  set('_wrapSenderAllowed', fnSrc('async function _wrapSenderAllowed(senderHex) {', '_wrapSenderAllowed'));   // chunk 5: the blocked-sender gate on a wrap (no churchPub in these rigs = nobody blocked)
  set('_awaitWrapAuth', fnSrc('async function _awaitWrapAuth(relays) {', '_awaitWrapAuth'));
  set('_dmIdxNote', fnSrc('function _dmIdxNote(cid, kind4Id) {', '_dmIdxNote')); set('_dmDeletedSet', fnSrc('function _dmDeletedSet() {', '_dmDeletedSet')); set('_dmDeletedHas', fnSrc('function _dmDeletedHas() {', '_dmDeletedHas')); set('_dmDeletedAdd', fnSrc('function _dmDeletedAdd() {', '_dmDeletedAdd'));
  set('_mine', fnSrc('function _mine(o) {', '_mine')); set('_itemChurch', fnSrc('function _itemChurch(o) {', '_itemChurch')); set('_outboxRelays', fnSrc('function _outboxRelays(item) {', '_outboxRelays'));
  set('_outboxSave', fnSrc('function _outboxSave() {', '_outboxSave')); set('_outboxLoad', fnSrc('function _outboxLoad() {', '_outboxLoad'));
  set('_outboxFull', fnSrc('function _outboxFull() {', '_outboxFull')); set('_failedCount', fnSrc('function _failedCount() {', '_failedCount')); set('_failedFull', fnSrc('function _failedFull() {', '_failedFull'));
  set('_outboxFlush', fnSrc('async function _outboxFlush(only) {', '_outboxFlush'));
  sc._outboxLoad();
  set('_outboxMineMsgCount', fnSrc('function _outboxMineMsgCount() {', '_outboxMineMsgCount')); set('_outboxMineCount', fnSrc('function _outboxMineCount() {', '_outboxMineCount')); sc.toPub = (x) => x;
  F.ready = Promise.resolve();
  F._unwrapDM = (w) => sc._unwrapDM(sc.sk, w);
  F._dmSeen = (e) => sc._dmSeenCalls.push(e.created_at);
  F._dmWrap = lift(fnSrc('_dmWrap(text, replyTo, meta) {', '_dmWrap'), sc);
  F._dmUnwrap = lift(fnSrc('_dmUnwrap(body) {', '_dmUnwrap'), sc);
  F.sendDM = lift(fnSrc('async sendDM(peerPub, content, replyTo, meta) {', 'sendDM'), sc);
  F.outboxForPeer = lift(fnSrc('outboxForPeer(peerPub) {', 'outboxForPeer'), sc); F.outboxCount = lift(fnSrc('outboxCount() {', 'outboxCount'), sc); F.dropQueued = lift(fnSrc('dropQueued(id) {', 'dropQueued'), sc);
  F.subscribeThread = lift(fnSrc('subscribeThread(peerPub, onMsg, onEose) {', 'subscribeThread'), sc);
  F.subscribeDMs = lift(fnSrc('subscribeDMs(onConvos) {', 'subscribeDMs'), sc);
  return { sc, F, close() { for (const e of socks.values()) try { e.ws.close(); } catch {} } };
}

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────
const wrapsOn = async (who, text) => (await rawRead(who, { kinds: [1059], '#p': [who.pub] })).filter(w => { try { return rumorOf(w, who).content.includes(text); } catch { return false; } });
const k4On = async (who, id) => (await rawRead(who, { kinds: [4], '#p': [who.pub] })).filter(e => e.id === id);
const rumorOf = (wrapEvt, who) => { const sealJson = JSON.parse(nip44.decrypt(wrapEvt.content, nip44.getConversationKey(who.sk, wrapEvt.pubkey))); return JSON.parse(nip44.decrypt(sealJson.content, nip44.getConversationKey(who.sk, sealJson.pubkey))); };
const thread = (p, peer) => { const msgs = []; const un = p.F.subscribeThread(peer, (m) => msgs.push(m)); return { msgs, un }; };
const wrapLegs = (p) => p.sc._outbox.filter(o => o.wrap);
const offline = (p) => { p.sc._relays = [DEAD]; return p; };

// ── tests ───────────────────────────────────────────────────────────────────────────────────────────────────
test('DURABLE: composed offline, all THREE legs are queued and PERSISTED, and survive a reload (same disk, new phone)', async () => {
  const store = new Map();
  const a = offline(phone(A, { store }));
  const evt = await a.F.sendDM(B.pub, 'durable words 1');
  assert.equal(evt._delivered, false, 'fixture: offline');
  await evt._wraps;
  assert.equal(a.sc._outbox.length, 3, 'kind-4 + peer wrap + self wrap queued: ' + JSON.stringify(a.sc._outbox.map(o => [o.evt.kind, !!o.wrap])));
  assert.deepEqual(a.sc._outbox.map(o => o.evt.kind).sort(), [1059, 1059, 4]);
  const disk = JSON.parse(store.get('trinityone.outbox'));
  assert.equal(disk.length, 3, 'persisted to the outbox store');
  assert.deepEqual(disk.map(o => o.evt.id).sort(), a.sc._outbox.map(o => o.evt.id).sort(), 'the same events, byte for byte');
  assert.ok(disk.filter(o => o.wrap).every(o => o.owner === A.pub && o.peer === B.pub && o.twin === evt.id), 'wrap legs carry owner/peer/twin');
  assert.ok(disk.filter(o => o.wrap).every(o => o.evt.pubkey !== A.pub), 'the wrap author is a random key, NOT the sender (why _mine needs owner)');
  const a2 = phone(A, { store });   // a reload: new process state, same disk
  assert.equal(a2.sc._outbox.length, 3, 'all three legs survive the reload');
  a.close(); a2.close();
});

test('_mine + FLUSH: after a reload the wrap legs ARE this identity\'s and SEND on reconnect; another identity\'s stay PARKED', async () => {
  const store = new Map();
  const a = offline(phone(A, { store }));
  const evt = await a.F.sendDM(B.pub, 'flush me back 2'); await evt._wraps;
  assert.equal(a.sc._outbox.length, 3);
  // ANOTHER IDENTITY on the same device/disk (B), relay live: must send NOTHING of A's, kind-4 or wrap
  const bOnDisk = phone(B, { store: new Map(store) });
  await bOnDisk.sc._outboxFlush();
  assert.equal(bOnDisk.sc._outbox.length, 3, 'B must leave A\'s three legs parked');
  assert.equal(bOnDisk.sc.wire.length, 0, 'B attempted NO publish of A\'s items');
  // A reconnects
  a.sc._relays = [WS_URL];
  await a.sc._outboxFlush();
  assert.equal(a.sc._outbox.length, 0, 'every leg flushed — including the wrap legs, whose author is not A: ' + JSON.stringify(a.sc._outbox.map(o => [o.evt.kind, o.tries])));
  assert.equal((await k4On(B, evt.id)).length, 1, 'kind-4 on the relay');
  assert.equal((await wrapsOn(B, 'flush me back 2')).length, 1, 'peer wrap on the relay');
  assert.equal((await wrapsOn(A, 'flush me back 2')).length, 1, 'self wrap on the relay');
  assert.equal(JSON.parse(store.get('trinityone.outbox')).length, 0, 'and the disk is emptied');
  a.close(); bOnDisk.close();
});

test('ONE mechanism: an ONLINE compose puts the kind-4 once and each wrap ONCE on the wire (no best-effort double send), all dedup to one message', async () => {
  const a = phone(A), b = phone(B);
  const evt = await a.F.sendDM(B.pub, 'online once 3'); await evt._wraps;
  assert.equal(evt._delivered, true, 'the kind-4 leg is delivered as ever');
  assert.deepEqual(a.sc.wire.map(w => w[0]).sort(), [1059, 1059, 4], 'exactly three publishes: ' + JSON.stringify(a.sc.wire));
  assert.equal(new Set(a.sc.wire.map(w => w[1])).size, 3);
  assert.equal(a.sc._outbox.length, 0);
  const t = thread(b, A.pub); await sleep(1800);
  assert.equal(t.msgs.filter(m => m.content === 'online once 3').length, 1, 'B sees ONE message from three legs');
  t.un(); a.close(); b.close();
});

test('VERBATIM retry: a wrap leg that fails transiently is republished with the SAME id (never re-wrapped); the recipient still sees one message', async () => {
  const a = phone(A), b = phone(B);
  let failed = null;
  a.sc.failNext = (e) => { if (e.kind === 1059 && !failed) { failed = e.id; return new Error('timeout'); } return null; };
  const evt = await a.F.sendDM(B.pub, 'verbatim retry 4'); await evt._wraps;
  assert.ok(failed, 'fixture: one wrap publish was failed');
  assert.deepEqual(wrapLegs(a).map(o => o.evt.id), [failed], 'exactly the failed wrap stays queued');
  assert.equal(wrapLegs(a)[0].tries, 0, 'a connection failure burns no try');
  await a.sc._outboxFlush();
  assert.equal(a.sc._outbox.length, 0);
  assert.equal(a.sc.wire.filter(w => w[1] === failed).length, 2, 'the SAME event id was published twice (first failed, retry landed)');
  const total = (await wrapsOn(A, 'verbatim retry 4')).length + (await wrapsOn(B, 'verbatim retry 4')).length;
  assert.equal(total, 2, 'one wrap per recipient on the relay, no duplicates from a re-wrap');
  const t = thread(b, A.pub); await sleep(1800);
  assert.equal(t.msgs.filter(m => m.content === 'verbatim retry 4').length, 1);
  t.un(); a.close(); b.close();
});

test('SILENT, NON-FATAL: a permanently refused wrap leg is dropped — NOT in the didn\'t-send bin — and the kind-4 twin delivers and the DM is not marked failed', async () => {
  // X is not in A's church: the relay refuses the peer wrap permanently (and the kind-4 is accepted, as the existing refusal test shows)
  const a = offline(phone(A));
  const evt = await a.F.sendDM(X.pub, 'to a stranger 5'); await evt._wraps;
  assert.equal(a.sc._outbox.length, 3, 'fixture: queued offline');
  a.sc._relays = [WS_URL];
  await a.sc._outboxFlush();
  assert.equal(a.sc._outboxFailed.length, 0, 'a refused WRAP must not reach the visible didn\'t-send bin');
  assert.equal(a.sc._outbox.filter(o => o.wrap && o.peer === X.pub && o.evt.id).length, 0, 'no wrap leg left queued for ever');
  assert.equal(a.F.outboxForPeer(X.pub).length, 0, 'no pending bubble');
  assert.equal(a.sc._outbox.length, 0, 'every leg resolved: delivered or dropped');
  assert.equal(evt._refused, undefined, 'the DM is not marked refused');
  assert.equal((await k4On(X, evt.id)).length, 1, 'the kind-4 twin delivered');
  assert.equal((await wrapsOn(X, 'to a stranger 5')).length, 0, 'control: the relay really did refuse the peer wrap');
  assert.equal((await wrapsOn(A, 'to a stranger 5')).length, 1, 'the self wrap (accepted) still landed');
  a.close();
});

test('NO OVERCOUNT: with room for N messages the queue fills at N, not at N/3 (the wrap legs are not counted)', async () => {
  const a = offline(phone(A)); a.sc.OUTBOX_MAX = 3;
  for (let i = 0; i < 3; i++) { const e = await a.F.sendDM(B.pub, 'fill ' + i); assert.equal(e._refused, undefined, 'message ' + i + ' must be accepted: ' + JSON.stringify(e._refused)); assert.ok(!e._refused); await e._wraps; }
  assert.equal(a.sc._outbox.length, 9, 'three messages = nine legs queued');
  const r = await a.F.sendDM(B.pub, 'fill 3');
  assert.equal(r._refused, 'queue-full', 'the 4th is refused at N=3 — the control still bites');
  a.close();
});

test('AUTH-GATED: with no NIP-42 the wrap legs are HELD — never put on the wire, no try burned — and go once auth establishes', async () => {
  const a = phone(A, { auth: false, needAuth: false });
  const t0 = Date.now();
  const evt = await a.F.sendDM(B.pub, 'auth gated 6'); await evt._wraps;
  assert.equal(evt._delivered, true, 'kind-4 delivered regardless');
  assert.equal(a.sc.wire.filter(w => w[0] === 1059).length, 0, 'NO wrap was attempted on an unauthed socket');
  assert.equal(wrapLegs(a).length, 2, 'both held in the queue'); assert.ok(wrapLegs(a).every(o => o.tries === 0 && !o.failed), 'held, not burned');
  assert.equal(a.sc._outboxFailed.length, 0);
  assert.ok(Date.now() - t0 < 12000, 'bounded');
  a.sc._canAuth = true;   // the phone can answer the challenge now (a reconnect)
  await a.sc._outboxFlush();
  assert.equal(a.sc._outbox.length, 0, 'wrap legs sent once auth established: ' + JSON.stringify(a.sc._outbox.map(o => [o.evt.kind, o.tries, o.lastError])));
  assert.equal((await wrapsOn(B, 'auth gated 6')).length, 1);
  a.close();
});

test('ONE pending bubble per compose (and one in the waiting count), not three; discarding the message takes its wrap legs with it', async () => {
  const a = offline(phone(A));
  const evt = await a.F.sendDM(B.pub, 'bubble 7'); await evt._wraps;
  assert.equal(a.sc._outbox.length, 3);
  const pend = a.F.outboxForPeer(B.pub);
  assert.equal(pend.length, 1, 'three legs, ONE bubble: ' + JSON.stringify(pend.map(p => p.kind)));
  assert.equal(pend[0].id, evt.id); assert.equal(pend[0].kind, 4);
  assert.equal(a.F.outboxCount(), 1, 'the "waiting to send" count is one message');
  a.F.dropQueued(evt.id);
  assert.equal(a.sc._outbox.length, 0, 'discarding the words must not leave their wraps queued to send later');
  a.close();
});
