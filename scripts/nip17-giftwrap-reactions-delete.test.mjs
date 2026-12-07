// NIP-17 GIFT-WRAPPED REACTIONS (M4) AND DM DELETE (M5) + the _outboxMineCount back-off fix. Chunk 5 of
// docs/design/nip17-giftwrap-PHASE1-plan-2026-12-05.md.   Run: node --test scripts/nip17-giftwrap-reactions-delete.test.mjs
//
// The SHIPPED reactDM / deleteOwnDM / subscribeThread / subscribeDMs / sendDM / _outboxFlush / _outboxMineCount are lifted out of
// vendor/fellowship.js and RUN against the REAL relay (scripts/gateway.mjs) with REAL crypto; the only stand-in is the socket pool.
// SABOTAGE: set NIP17_BUNDLE to a mutated copy of vendor/fellowship.js; every control below fails when its one line is removed.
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

const PORT = 23543;
const DEAD = 'ws://127.0.0.1:1/relay';   // nothing listens: connection refused = the phone is offline
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const BUNDLE = readFileSync(process.env.NIP17_BUNDLE || new URL('../vendor/fellowship.js', import.meta.url), 'utf8');   // NIP17_BUNDLE: a sabotaged copy, for the sabotage runs
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const key = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const church = key();
const A = key(), B = key(), X = key(), Mn = key();   // Mn: a young person of church C; A is on C's cleared-adults list (so A<->Mn kind-4 is allowed, wraps are not)
void 0;   // A, B: adults of church C. X: an adult of NO church C (a stranger to it)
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
  await requireFreePort(PORT, 'nip17-giftwrap-reactions-delete.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-nip17r-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(church.pub) } });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(150); }
  const w = await rawConn();
  for (const who of [A, B]) assert.equal((await rawPublish(w, doc(who, D.MEMBER + church.pub, { joined: now() }))).ok, true, 'fixture: member join');
  assert.equal((await rawPublish(w, doc(Mn, D.MEMBER + church.pub, { joined: now() }))).ok, true, 'fixture: minor joins');
  assert.equal((await rawPublish(w, doc(church, D.MINORS + church.pub, { pubkeys: [Mn.pub] }))).ok, true, 'fixture: minors list');
  assert.equal((await rawPublish(w, doc(church, D.APPROVED + church.pub, { pubkeys: [A.pub] }))).ok, true, 'fixture: A is cleared');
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
  sc.sent = []; sc.wire = [];   // every publish the lifted code attempts: [kind, id]
  sc.failNext = null;   // (evt) => Error|null, a hook to make one publish fail
  sc._publishAny = async (rels, evt) => {
    sc.wire.push([evt.kind, evt.id]); sc.sent.push(evt);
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
  sc.NET = 'trinityone'; sc.DM_DELETED_KEY = 'trinityone.dm.deleted'; sc.DM_DELETED_MAX = 3000; sc._dmDeleted = null; sc._dmDeletedFor = null; sc._dmIndex = new Map();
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
  set('_mine', fnSrc('function _mine(o) {', '_mine')); set('_itemChurch', fnSrc('function _itemChurch(o) {', '_itemChurch')); set('_outboxRelays', fnSrc('function _outboxRelays(item) {', '_outboxRelays'));
  set('_outboxSave', fnSrc('function _outboxSave() {', '_outboxSave')); set('_outboxLoad', fnSrc('function _outboxLoad() {', '_outboxLoad'));
  set('_outboxFull', fnSrc('function _outboxFull() {', '_outboxFull')); set('_failedCount', fnSrc('function _failedCount() {', '_failedCount')); set('_failedFull', fnSrc('function _failedFull() {', '_failedFull'));
  set('_outboxFlush', fnSrc('async function _outboxFlush(only) {', '_outboxFlush'));
  sc._outboxLoad();
  set('_dmIdxNote', fnSrc('function _dmIdxNote(cid, kind4Id) {', '_dmIdxNote')); set('_dmDeletedSet', fnSrc('function _dmDeletedSet() {', '_dmDeletedSet'));
  set('_dmDeletedHas', fnSrc('function _dmDeletedHas() {', '_dmDeletedHas')); set('_dmDeletedAdd', fnSrc('function _dmDeletedAdd() {', '_dmDeletedAdd'));
  set('_outboxMineMsgCount', fnSrc('function _outboxMineMsgCount() {', '_outboxMineMsgCount')); set('_outboxMineCount', fnSrc('function _outboxMineCount() {', '_outboxMineCount')); sc.toPub = (x) => x;
  F.ready = Promise.resolve();
  F._unwrapDM = (w) => sc._unwrapDM(sc.sk, w);
  F._dmSeen = (e) => sc._dmSeenCalls.push(e.created_at);
  F._dmWrap = lift(fnSrc('_dmWrap(text, replyTo, meta) {', '_dmWrap'), sc);
  F._dmUnwrap = lift(fnSrc('_dmUnwrap(body) {', '_dmUnwrap'), sc);
  F.sendDM = lift(fnSrc('async sendDM(peerPub, content, replyTo, meta) {', 'sendDM'), sc);
  F.outboxForPeer = lift(fnSrc('outboxForPeer(peerPub) {', 'outboxForPeer'), sc); F.outboxCount = lift(fnSrc('outboxCount() {', 'outboxCount'), sc); F.dropQueued = lift(fnSrc('dropQueued(id) {', 'dropQueued'), sc);
  F.subscribeThread = lift(fnSrc('subscribeThread(peerPub, onMsg) {', 'subscribeThread'), sc);
  F.reactDM = lift(fnSrc('async reactDM(peerPub, msgId, emoji) {', 'reactDM'), sc); F.deleteOwnDM = lift(fnSrc('async deleteOwnDM(peerPub, msgId) {', 'deleteOwnDM'), sc);
  F.subscribeDMs = lift(fnSrc('subscribeDMs(onConvos) {', 'subscribeDMs'), sc);
  return { sc, F, close() { for (const e of socks.values()) try { e.ws.close(); } catch {} } };
}

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────
const rumorOf = (wrapEvt, who) => { const sealJson = JSON.parse(nip44.decrypt(wrapEvt.content, nip44.getConversationKey(who.sk, wrapEvt.pubkey))); return JSON.parse(nip44.decrypt(sealJson.content, nip44.getConversationKey(who.sk, sealJson.pubkey))); };
const wrapsFor = async (who) => (await rawRead(who, { kinds: [1059], '#p': [who.pub] }));
const wrapsOn = async (who, text) => (await wrapsFor(who)).filter(w => { try { return rumorOf(w, who).content.includes(text); } catch { return false; } });
const rxWraps = async (who) => (await wrapsFor(who)).map(w => ({ w, r: (() => { try { return rumorOf(w, who); } catch { return null; } })() })).filter(x => x.r && x.r.kind === 7);
const k4Ids = async (who, from) => (await rawRead(who, { kinds: [4], authors: [from.pub], '#p': [from === A ? B.pub : A.pub] })).map(e => e.id);
const thread = (p, peer) => { const msgs = []; const un = p.F.subscribeThread(peer, (m) => msgs.push(m)); return { msgs, un }; };
const lastOf = (t, text) => [...t.msgs].reverse().find(m => m.content === text);
async function until(fn, ms = 9000) { const t0 = Date.now(); for (;;) { try { const v = fn(); if (v) return v; } catch {} if (Date.now() - t0 > ms) return null; await sleep(150); } }
const bareRx = (who, target, peer, emoji) => finalizeEvent({ kind: 7, created_at: now(), tags: [['e', target], ['p', peer], ['t', 'trinityone'], ['k', '4']], content: emoji }, who.sk);
const bareOnRelay = async (who, from, to) => (await rawRead(who, { kinds: [7], authors: [from.pub], '#p': [to.pub] }));

// ── M4: reactions ───────────────────────────────────────────────────────────────────────────────────────────
test('REACTION round trip via a wrap: B sees A\'s reaction on the right message; the stored reaction WRAP reveals NO reactor and NO edge; the bare delivery leg is also sent and BOTH fold into ONE reaction', async () => {
  const a = phone(A), b = phone(B);
  const e1 = await a.F.sendDM(B.pub, 'rx target one'); await e1._wraps;
  const e2 = await a.F.sendDM(B.pub, 'rx decoy two'); await e2._wraps;
  const ta = thread(a, B.pub), tb = thread(b, A.pub);
  const mB = await until(() => lastOf(tb, 'rx target one')); const mA = await until(() => lastOf(ta, 'rx target one'));
  assert.ok(mB && mA, 'fixture: both ends render the message');
  const r = await b.F.reactDM(A.pub, mB.id, '👍');   // B reacts to A's message
  assert.ok(r && r.kind === 7);
  assert.equal(b.sc._outbox.length, 0, 'both reaction wraps flushed through the outbox');
  const seen = await until(() => { const m = lastOf(ta, 'rx target one'); return m && m.reactions.includes('👍') && m; });
  assert.ok(seen, 'A must see B\'s reaction applied to the message: ' + JSON.stringify(ta.msgs.map(m => [m.content, m.reactions])));
  assert.deepEqual(lastOf(ta, 'rx decoy two').reactions, [], 'the OTHER message is untouched');
  // the stored form
  const stored = await rxWraps(A);
  assert.ok(stored.length >= 1, 'a reaction wrap is on the relay for A');
  for (const { w, r: ru } of stored) {
    assert.notEqual(w.pubkey, B.pub); assert.notEqual(w.pubkey, A.pub, 'the wrap author is a one-time key');
    assert.deepEqual(w.tags, [['p', A.pub]], 'recipient p-tag only — no reactor, no edge');
    assert.ok(!JSON.stringify(w).includes(B.pub), 'the reactor\'s key appears nowhere in the stored wrap');
  }
  // DOUBLE SEND: the bare kind-7 is the delivery leg (no new edge: the kind-4 already exposes this thread). Both legs fold into ONE reaction.
  assert.equal((await bareOnRelay(B, B, A)).filter(e => e.content === '👍').length, 1, 'the bare kind-7 delivery leg is on the relay');
  assert.equal(b.sc.sent.filter(e => e.kind === 7).length, 1, 'exactly one bare kind-7 put on the wire');
  assert.equal(stored.filter(x => x.r.content === '👍').length, 1, 'and exactly one wrapped reaction for the peer');
  await sleep(1200);   // let BOTH legs reach A
  for (const m of ta.msgs.filter(m => m.content === 'rx target one')) assert.ok(m.reactions.length <= 1, 'TWO LEGS RENDERED AS TWO REACTIONS: ' + JSON.stringify(m.reactions));
  assert.deepEqual(lastOf(ta, 'rx target one').reactions, ['👍'], 'exactly ONE reaction after both legs');
  ta.un(); tb.un(); a.close(); b.close();
});

test('REACTION retraction through a wrap: "-" clears it for the other side', async () => {
  const a = phone(A), b = phone(B);
  const e1 = await a.F.sendDM(B.pub, 'rx retract three'); await e1._wraps;
  const ta = thread(a, B.pub), tb = thread(b, A.pub);
  const mB = await until(() => lastOf(tb, 'rx retract three'));
  await b.F.reactDM(A.pub, mB.id, '🔥');
  assert.ok(await until(() => lastOf(ta, 'rx retract three').reactions.includes('🔥')), 'fixture: applied');
  await sleep(1100);   // reaction times are whole seconds: the retraction must be newer
  await b.F.reactDM(A.pub, lastOf(tb, 'rx retract three').id, '-');
  assert.ok(await until(() => lastOf(ta, 'rx retract three').reactions.length === 0), 'retraction applied: ' + JSON.stringify(lastOf(ta, 'rx retract three')));
  ta.un(); tb.un(); a.close(); b.close();
});

test('LEGACY bare kind-7 is still read (old history / old clients), whether it names the kind-4 id or the cid', async () => {
  const a = phone(A), b = phone(B);
  const e1 = await a.F.sendDM(B.pub, 'rx legacy four'); await e1._wraps;
  const cid = e1.tags.find(t => t[0] === 'cid')[1];
  const w = await rawConn();
  assert.equal((await rawPublish(w, bareRx(B, e1.id, A.pub, '🙏'))).ok, true, 'fixture: relay takes a legacy kind-7');
  w.close();
  const ta = thread(a, B.pub);
  assert.ok(await until(() => { const m = lastOf(ta, 'rx legacy four'); return m && m.reactions.includes('🙏'); }), 'a legacy kind-7 naming the KIND-4 id must fold in: ' + JSON.stringify(ta.msgs));
  const w2 = await rawConn(); const e2 = await a.F.sendDM(B.pub, 'rx legacy five'); await e2._wraps;
  const cid2 = e2.tags.find(t => t[0] === 'cid')[1];
  assert.equal((await rawPublish(w2, bareRx(B, cid2, A.pub, '😀'))).ok, true); w2.close();
  assert.ok(await until(() => { const m = lastOf(ta, 'rx legacy five'); return m && m.reactions.includes('😀'); }), 'and one naming the cid');
  ta.un(); a.close(); b.close();
});

test('RESOLUTION across legs: B holding ONLY the kind-4 reacts; the wrapped reaction names the CID (not the kind-4 id) and lands on A\'s message however A rendered it', async () => {
  const a = phone(A), b = phone(B);
  a.sc.failNext = (e) => (e.kind === 1059 ? new Error('timeout') : null);   // no wrap reaches the relay: the kind-4 is the only leg
  const e1 = await a.F.sendDM(B.pub, 'rx leg k4only six'); await e1._wraps;
  a.sc.failNext = null;
  const cid = e1.tags.find(t => t[0] === 'cid')[1];
  const tb = thread(b, A.pub);
  const mB = await until(() => lastOf(tb, 'rx leg k4only six'));
  assert.equal(mB.id, e1.id, 'fixture: B rendered the message by its KIND-4 id'); assert.equal(mB.cid, cid, 'the message object carries its cid'); assert.equal(mB.kind4Id, e1.id, 'and its kind-4 id');
  await b.F.reactDM(A.pub, mB.id, '❤️');
  const rw = (await rxWraps(A)).find(x => x.r.content === '❤️' && x.r.tags.some(t => t[0] === 'e' && t[1] === cid));
  assert.ok(rw, 'the reaction rumor targets the CID, not the kind-4 id the screen held');
  assert.ok(!(await rxWraps(A)).some(x => x.r.tags.some(t => t[0] === 'e' && t[1] === e1.id)), 'no reaction names the kind-4 id');
  // A renders its own message from the kind-4 (no wrap exists) AND, separately, a phone that renders it from the self-wrap
  a.sc._relays = [WS_URL]; await a.sc._outboxFlush();   // the held wrap legs now land: A's other device can render by the 1059
  const ta = thread(a, B.pub);
  assert.ok(await until(() => { const m = lastOf(ta, 'rx leg k4only six'); return m && m.reactions.includes('❤️'); }), 'reaction applies on A: ' + JSON.stringify(ta.msgs));
  // wrap-only render (the kind-4 never arrives): a phone whose message object is the RUMOR id still gets a cid-named reaction
  const c = phone(A), tc = thread(c, B.pub);
  const mC = await until(() => { const m = lastOf(tc, 'rx leg k4only six'); return m && m.reactions.includes('❤️') && m; });
  assert.ok(mC, 'a fresh phone shows the reaction too, whichever leg won the race');
  // wrap-only message: B reacts using the RUMOR id it holds
  b.sc.failNext = null; const a2 = phone(A), b2 = phone(B);
  a2.sc.failNext = (e) => (e.kind === 4 ? new Error('timeout') : null);
  const e3 = await a2.F.sendDM(B.pub, 'rx leg wraponly seven'); await e3._wraps;
  const tb2 = thread(b2, A.pub); const mB2 = await until(() => lastOf(tb2, 'rx leg wraponly seven'));
  assert.equal(mB2.id, mB2.cid, 'fixture: wrap-only rendering, id is the rumor id'); assert.equal(mB2.kind4Id, null);
  await b2.F.reactDM(A.pub, mB2.id, '🎉');
  const ta2 = thread(a2, B.pub);
  assert.ok(await until(() => { const m = lastOf(ta2, 'rx leg wraponly seven'); return m && m.reactions.includes('🎉'); }), 'applies to a wrap-rendered message');
  for (const t of [ta, tb, tc, tb2, ta2]) t.un(); for (const p of [a, b, c, a2, b2]) p.close();
});

test('RESOLUTION: the wrap rendered first; the kind-4 twin arrives LATER and is learned, so a legacy kind-7 naming the kind-4 id still lands', async () => {
  const a = phone(A), b = phone(B);
  a.sc.failNext = (e) => (e.kind === 4 ? new Error('timeout') : null);   // only the wraps reach the relay
  const e1 = await a.F.sendDM(B.pub, 'rx late k4 fourteen'); await e1._wraps;
  a.sc.failNext = null;
  const tb = thread(b, A.pub); const m = await until(() => lastOf(tb, 'rx late k4 fourteen'));
  assert.ok(m && m.kind4Id === null && m.id === m.cid, 'fixture: rendered by the wrap, kind-4 not seen yet');
  await a.sc._outboxFlush();   // the kind-4 leg lands now, live
  await sleep(1200);
  const w = await rawConn(); assert.equal((await rawPublish(w, bareRx(A, e1.id, B.pub, '🕊️'))).ok, true); w.close();   // an old client reacts, naming the KIND-4 id
  assert.ok(await until(() => { const x = lastOf(tb, 'rx late k4 fourteen'); return x && x.reactions.includes('🕊️') && x; }), 'the late kind-4 must be learned as an alias of the message: ' + JSON.stringify(lastOf(tb, 'rx late k4 fourteen')));
  tb.un(); a.close(); b.close();
});

test('SELF-REACTION visible: the reactor\'s own reaction shows (myReaction) on another device, from the self-wrap alone', async () => {
  const a = phone(A), b = phone(B);
  const e1 = await a.F.sendDM(B.pub, 'rx self eight'); await e1._wraps;
  const tb = thread(b, A.pub); const mB = await until(() => lastOf(tb, 'rx self eight'));
  await b.F.reactDM(A.pub, mB.id, '😮');
  // the SELF-WRAP is stored for the day kind-7 retires (until then B's own bare kind-7 also reaches this device, so visibility alone cannot prove the wrap)
  assert.equal((await rxWraps(B)).filter(x => x.r.content === '😮').length, 1, 'the reactor\'s self-wrap is on the relay');
  const b2 = phone(B), tb2 = thread(b2, A.pub);   // B's second device
  const m2 = await until(() => { const m = lastOf(tb2, 'rx self eight'); return m && m.myReaction === '😮' && m; });
  assert.ok(m2, 'myReaction must come back from the self-wrap: ' + JSON.stringify(tb2.msgs));
  const convos = []; const unI = b2.F.subscribeDMs((c) => convos.push(c)); await sleep(1500);
  const row = convos.length ? convos[convos.length - 1].find(c => c.peer === A.pub) : null;
  assert.ok(row && !row.preview.includes('😮'), 'a wrapped reaction is not a message: it must not become the inbox preview: ' + JSON.stringify(row));
  unI(); tb.un(); tb2.un(); a.close(); b.close(); b2.close();
});

// ── M5: delete ──────────────────────────────────────────────────────────────────────────────────────────────
test('DELETE retracts the kind-4 (kind-5 carries the cid), hides BOTH legs at once, and survives a reload (persisted cid tombstone)', async () => {
  const store = new Map();
  const a = phone(A, { store }), b = phone(B);
  const e1 = await a.F.sendDM(B.pub, 'delete me nine'); await e1._wraps;
  const e2 = await a.F.sendDM(B.pub, 'keep me ten'); await e2._wraps;
  const cid = e1.tags.find(t => t[0] === 'cid')[1];
  const ta = thread(a, B.pub); const m = await until(() => lastOf(ta, 'delete me nine'));
  assert.ok(m && await until(() => lastOf(ta, 'keep me ten')));
  assert.ok((await k4Ids(A, A)).includes(e1.id), 'fixture: kind-4 on the relay');
  const del = await a.F.deleteOwnDM(B.pub, m.id);   // m.id is whatever leg won; either must work
  assert.ok(del && del.kind === 5);
  assert.deepEqual(del.tags.filter(t => t[0] === 'e' || t[0] === 'cid'), [['e', e1.id], ['cid', cid]], 'kind-5 retracts the KIND-4 id and carries the cid');
  await sleep(500);
  assert.ok(!(await k4Ids(A, A)).includes(e1.id), 'the relay tombstoned the sender\'s kind-4');
  assert.ok((await k4Ids(A, A)).includes(e2.id), 'the other message is untouched');
  // both legs gone from a LIVE thread: a late reaction must not re-draw the deleted message
  const before = ta.msgs.length;
  const tb = thread(b, A.pub); const mB = await until(() => lastOf(tb, 'delete me nine'));
  assert.ok(mB, 'honest: B still has their copy (delete is for you)');
  await b.F.reactDM(A.pub, mB.id, '👍'); await sleep(1800);
  assert.equal(ta.msgs.slice(before).filter(x => x.content === 'delete me nine').length, 0, 'a reaction must not resurrect a deleted message');
  // RELOAD: same disk, a new phone, fresh subscription — the self-wrap is still on the relay
  assert.equal((await wrapsOn(A, 'delete me nine')).length, 1, 'the self-wrap is STILL on the relay (we do not claim to have removed it)');
  assert.deepEqual(JSON.parse(store.get('trinityone.dm.deleted:' + A.pub)).includes(cid), true, 'persisted under the per-identity key, by cid');
  const a2 = phone(A, { store }), ta2 = thread(a2, B.pub);
  assert.ok(await until(() => lastOf(ta2, 'keep me ten')), 'fixture: the thread loaded');
  await sleep(1200);
  assert.equal(ta2.msgs.filter(x => x.content === 'delete me nine').length, 0, 'the deleted DM must not resurrect from the self-wrap on reload');
  // the inbox honours it too
  const convos = []; const un = a2.F.subscribeDMs((c) => convos.push(c)); await sleep(1500);
  const lastPreview = convos.length ? convos[convos.length - 1].find(c => c.peer === B.pub) : null;
  assert.ok(!lastPreview || !lastPreview.preview.includes('delete me nine'), 'inbox preview never shows the deleted DM');
  un(); ta.un(); ta2.un(); tb.un(); a.close(); a2.close(); b.close();
});

test('DELETE is honest: BOTH 1059 copies (sender self-wrap and recipient\'s) remain on the relay after delete', async () => {
  const a = phone(A);
  const e1 = await a.F.sendDM(B.pub, 'residual eleven'); await e1._wraps;
  const ta = thread(a, B.pub); const m = await until(() => lastOf(ta, 'residual eleven'));
  await a.F.deleteOwnDM(B.pub, m.id); await sleep(500);
  assert.equal((await wrapsOn(A, 'residual eleven')).length, 1, 'sender self-wrap persists');
  assert.equal((await wrapsOn(B, 'residual eleven')).length, 1, 'recipient wrap persists');
  assert.ok(!(await k4Ids(B, A)).includes(e1.id), 'only the kind-4 is retracted');
  ta.un(); a.close();
});

test('DELETE with only a 1059 ever seen (no kind-4 known): still hidden locally and across reload, nothing to retract, nothing published', async () => {
  const store = new Map();
  const a = phone(A, { store }), b = phone(B);
  b.sc.failNext = (e) => (e.kind === 4 ? new Error('timeout') : null);
  const e1 = await b.F.sendDM(A.pub, 'wrap only twelve'); await e1._wraps;   // B -> A, kind-4 never published
  b.sc.failNext = null;
  const ta = thread(a, B.pub); const m = await until(() => lastOf(ta, 'wrap only twelve'));
  assert.ok(m, 'fixture: delivered by wrap alone'); assert.equal(m.kind4Id, null);
  const rec = await a.F.deleteOwnDM(B.pub, m.id);
  assert.equal(rec, null, 'no kind-4 to retract');
  assert.ok(!a.sc.sent.some(e => e.kind === 5), 'nothing published');
  const a2 = phone(A, { store }), ta2 = thread(a2, B.pub); await sleep(1800);
  assert.equal(ta2.msgs.filter(x => x.content === 'wrap only twelve').length, 0, 'hidden after reload by the cid tombstone alone');
  ta.un(); ta2.un(); a.close(); a2.close(); b.close();
});

test('MINOR <-> ADULT: the relay REFUSES the minor\'s wrap, the bare kind-7 still delivers and the reaction renders (the delivery leg is load-bearing)', async () => {
  const a = phone(A), m = phone(Mn);
  const e1 = await a.F.sendDM(Mn.pub, 'to a young person fifteen'); await e1._wraps;
  assert.equal(e1._delivered, true, 'fixture: A (cleared) may message the minor on kind-4');
  assert.equal((await wrapsOn(Mn, 'to a young person fifteen')).length, 0, 'fixture: the relay refused the wrap to a minor');
  const tm = thread(m, A.pub), ta = thread(a, Mn.pub);
  const mm = await until(() => lastOf(tm, 'to a young person fifteen'));
  assert.ok(mm, 'fixture: the minor reads it by kind-4');
  await m.F.reactDM(A.pub, mm.id, '🙏');
  assert.equal((await rxWraps(A)).filter(x => x.r.content === '🙏').length, 0, 'the relay refused the minor\'s reaction wrap (no wrap-only route exists for a minor)');
  const got = await until(() => { const x = lastOf(ta, 'to a young person fifteen'); return x && x.reactions.includes('🙏') && x; });
  assert.ok(got, 'A must see the minor\'s reaction via the bare kind-7: ' + JSON.stringify(ta.msgs));
  assert.equal(got.reactions.length, 1);
  const back = await a.F.reactDM(Mn.pub, got.id, '❤️');   // and the adult's reaction reaches the minor the same way
  assert.ok(await until(() => { const x = lastOf(tm, 'to a young person fifteen'); return x && x.reactions.includes('❤️'); }), 'the minor sees the adult\'s reaction');
  tm.un(); ta.un(); a.close(); m.close();
});

test('TOMBSTONE FILTER, wrap path, on its own: a tombstoned cid\'s wrap is dropped BEFORE it is processed (no since-cursor advance), independent of the push guard', async () => {
  await sleep(1100);
  const a = phone(A), b = phone(B);
  a.sc.failNext = (e) => (e.kind === 4 ? new Error('timeout') : null);   // wrap-only
  const e1 = await a.F.sendDM(B.pub, 'tombstoned wrap sixteen'); await e1._wraps; a.sc.failNext = null;
  const ts = e1.created_at; await sleep(1100);
  const cid = e1.tags.find(t => t[0] === 'cid')[1];
  b.sc._dmDeletedAdd(cid);   // B holds a tombstone for this cid (as deleteOwnDM would leave one)
  const tb = thread(b, A.pub); await sleep(2200);
  assert.equal(tb.msgs.filter(m => m.content === 'tombstoned wrap sixteen').length, 0, 'never drawn');
  assert.ok(!b.sc._dmSeenCalls.includes(ts), 'the wrap was dropped by the filter BEFORE the since-cursor advanced: ' + JSON.stringify(b.sc._dmSeenCalls));
  const ctl = phone(B), tc = thread(ctl, A.pub); await sleep(2200);
  assert.ok(tc.msgs.some(m => m.content === 'tombstoned wrap sixteen') && ctl.sc._dmSeenCalls.includes(ts), 'control: without the tombstone it is drawn and advances the cursor');
  tb.un(); tc.un(); a.close(); b.close(); ctl.close();
});

// ── folded-in fix ───────────────────────────────────────────────────────────────────────────────────────────
test('BACK-OFF: a held wrap leg does not inflate _outboxMineCount (it drives the retry back-off for the OTHER queued items)', async () => {
  const a = offline(phone(A));
  const e1 = await a.F.sendDM(B.pub, 'backoff thirteen'); await e1._wraps;
  assert.equal(a.sc._outbox.length, 3, 'fixture: kind-4 + two wrap legs queued');
  assert.equal(a.sc._outboxMineCount(), 1, 'one message = one: the two wrap legs are not counted');
  a.sc._outbox = a.sc._outbox.filter(o => o.wrap);   // the kind-4 delivered; only held wrap legs remain
  assert.equal(a.sc._outboxMineCount(), 0, 'a forever-held wrap leg alone must read as an empty queue to the back-off');
  a.close();
});
const offline = (p) => { p.sc._relays = [DEAD]; return p; };
