// NIP-17 GIFT WRAP: THE DEANONYMISATION PROOF (plan §7, "Deanon sim (pass/fail bar)"). Chunk 7 of
// docs/design/nip17-giftwrap-PHASE1-plan-2026-12-05.md.   Run: node --test --test-concurrency=1 scripts/nip17-giftwrap-deanon.test.mjs
//
// QUESTION: what does a SEIZED (or synced) relay learn about adult DMs? The SHIPPED client (sendDM / reactDM / subscribeThread, lifted
// from vendor/fellowship.js, real nostr-tools crypto) drives a REAL relay (scripts/gateway.mjs, fresh data dir, NIP-42 auth). Four
// adults in two conversations (A<->B, C<->D) trade DMs and reactions. Then the relay's STORE (relay.sqlite, opened read-only: that is
// what a seizure yields) is dumped and interrogated with one EDGE DETECTOR: "which real member sent to which real member, going only
// by the cleartext fields author / p-tag / e-tag / created_at".
//
// WHAT THIS PROVES
//   Part 1  the kind-1059 rows alone: author is a one-time key (never a member, never reused), exactly one tag (the recipient p),
//           opaque content, randomised times, no member key / plaintext in ANY column; the edge detector finds ZERO member->member edges.
//   Part 2  the Phase-1 RESIDUAL, measured and pinned, NOT hidden: the kind-4 twins and the bare kind-7 reactions DO expose the full
//           graph in cleartext (the same detector recovers every edge from them — that is what makes Part 1's zero meaningful).
//           Drop them (kind-4/kind-7 retired) and the field-level graph is gone.
//   Part 3  push: with RELAY_WRAP_PUSH unset a stored 1059 causes no server push and no iOS wake; the kind-4 push body is generic.
//   Part 4  a minor can be neither author nor recipient of a 1059 (the gate holds end-to-end).
//
// WHAT THIS DOES NOT PROVE (read before quoting it)
//   * Phase 1 is NOT graph-free: the kind-4/kind-7 legs expose it today (Part 2). Only 1059-alone is graph-free.
//   * Part 2d: a seized store keeps INSERTION ORDER. A sender publishes the peer wrap and its own self-copy back to back, so adjacent
//     wraps to two different recipients pair them. The test pins that as a measured timing residual of the wrap layer itself. It
//     survives kind-4 retirement. Randomised created_at does not touch it.
//   * the relay sees ws._auth (the publisher's real NIP-42 key) LIVE while a wrap arrives; this test reads only what is STORED.
//   * the church column on each row names the church; recipients are visible. Message count per recipient is visible.
//   * the kind-4 push url/tag carry the sender key (Part 3) — part of the kind-4 residual.
//   * device behaviour; relay logs; network-level observers (IP/timing).
//
// Users of shared code: none edited; this chunk is a test only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, getEventHash } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';
import { D } from './trinity-doc-types.mjs';
import { fnBody } from './test-slice.mjs';

const PORT = 23555;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const GW = readFileSync(new URL('../scripts/gateway.mjs', import.meta.url), 'utf8');
const BUNDLE = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const key = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const church = key();
const A = key(), B = key(), C = key(), Dd = key();   // four ADULTS of church C: conversations A<->B and C<->Dd
const Mn = key();                                     // a young person of church C (Part 4)
const MEMBERS = new Set([A.pub, B.pub, C.pub, Dd.pub]);
const NAME = { [A.pub]: 'A', [B.pub]: 'B', [C.pub]: 'C', [Dd.pub]: 'D' };
let relay = null, dataDir = null;
let ROWS = [];          // every stored event: { rowid, pubkey, kind, created_at, dtag, church, repl, structured, raw, ev }
const SEND = [];        // [{ from, to, text, lo, hi }]: the REAL wall-clock window of each sendDM
const PLAIN = ['zorblax-one', 'zorblax-two', 'zorblax-three', 'quuxfrob-four', 'quuxfrob-five', 'blimpo-six', 'blimpo-seven', 'blimpo-eight'];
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
// an AUTHED raw connection (NIP-42), for Part 4
const authed = (who) => new Promise((res, rej) => rawConn().then((s) => {
  const t = setTimeout(() => rej(new Error('no AUTH challenge / OK within 8s')), 8000);
  s.on('message', (d) => { const m = JSON.parse(d);
    if (m[0] === 'AUTH') s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', WS_URL], ['challenge', m[1]]], content: '' }, who.sk)]));
    else if (m[0] === 'OK' && m[2] === true) { clearTimeout(t); res(s); } });
  s.send(JSON.stringify(['REQ', 'auth0', { kinds: [30078], '#d': [D.SAFETY + church.pub] }]));
}, rej));
const wrapEvt = (to, text) => finalizeEvent({ kind: 1059, created_at: now() - Math.floor(Math.random() * 1000), content: text, tags: [['p', to]] }, generateSecretKey());

// ── the shipped client code, lifted (same harness as nip17-giftwrap-reactions-delete.test.mjs) ───────────────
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
  F.subscribeThread = lift(fnSrc('subscribeThread(peerPub, onMsg, onEose) {', 'subscribeThread'), sc);
  F.reactDM = lift(fnSrc('async reactDM(peerPub, msgId, emoji) {', 'reactDM'), sc); F.deleteOwnDM = lift(fnSrc('async deleteOwnDM(peerPub, msgId) {', 'deleteOwnDM'), sc);
  F.subscribeDMs = lift(fnSrc('subscribeDMs(onConvos) {', 'subscribeDMs'), sc);
  return { sc, F, close() { for (const e of socks.values()) try { e.ws.close(); } catch {} } };
}

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────
const rumorOf = (wrapEvt, who) => { const sealJson = JSON.parse(nip44.decrypt(wrapEvt.content, nip44.getConversationKey(who.sk, wrapEvt.pubkey))); return JSON.parse(nip44.decrypt(sealJson.content, nip44.getConversationKey(who.sk, sealJson.pubkey))); };
const thread = (p, peer) => { const msgs = []; const un = p.F.subscribeThread(peer, (m) => msgs.push(m)); return { msgs, un }; };
const lastOf = (t, text) => [...t.msgs].reverse().find(m => m.content === text);
async function until(fn, ms = 9000) { const t0 = Date.now(); for (;;) { try { const v = fn(); if (v) return v; } catch {} if (Date.now() - t0 > ms) return null; await sleep(150); } }
const ptag = (e) => (e.tags.find(t => t[0] === 'p') || [])[1];

// THE EDGE DETECTOR. Cleartext fields only: author -> p-tag. It reports every directed edge between two REAL members.
// It is the instrument; it is validated below (it MUST find the graph in the kind-4 set, and in a deliberately leaky wrap).
const memberEdges = (events) => {
  const out = new Set();
  for (const e of events) { const p = ptag(e); if (p && MEMBERS.has(e.pubkey) && MEMBERS.has(p)) out.add(NAME[e.pubkey] + '>' + NAME[p]); }
  return [...out].sort();
};
// Does ONE stored 1059 row leak anything? (returns the list of reasons; empty = clean). Applied to every row below AND to a leaky fake.
const wrapLeaks = (row, knownAuthors) => {
  const why = [], e = row.ev, blob = JSON.stringify(row);   // the WHOLE row: every column, not just the event
  if (MEMBERS.has(e.pubkey) || e.pubkey === Mn.pub || e.pubkey === church.pub) why.push('author is a real key');
  if (knownAuthors.has(e.pubkey)) why.push('author is a key seen elsewhere on this relay');
  if (e.tags.length !== 1 || e.tags[0][0] !== 'p' || e.tags[0].length !== 2) why.push('tags are not exactly one [p, recipient]');
  try { const j = JSON.parse(e.content); if (j && typeof j === 'object') why.push('content parses as readable JSON'); } catch {}
  for (const k of [...MEMBERS, Mn.pub]) if (k !== ptag(e) && blob.includes(k)) why.push('a member key other than the recipient appears in the row');
  for (const w of PLAIN) if (blob.includes(w)) why.push('plaintext in the row');
  return why;
};

// ── the real relay + the traffic ─────────────────────────────────────────────────────────────────────────────
before(async () => {
  await requireFreePort(PORT, 'nip17-giftwrap-deanon.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-nip17d-'));
  const env = { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(church.pub) };
  delete env.RELAY_WRAP_PUSH;   // the Phase-1 default: unset
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore', env });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(150); }
  const w = await rawConn();
  for (const who of [A, B, C, Dd, Mn]) assert.equal((await rawPublish(w, doc(who, D.MEMBER + church.pub, { joined: now() }))).ok, true, 'fixture: member join');
  assert.equal((await rawPublish(w, doc(church, D.MINORS + church.pub, { pubkeys: [Mn.pub] }))).ok, true, 'fixture: minors list');
  assert.equal((await rawPublish(w, doc(church, D.JOINPOLICY + church.pub, { approval: false }))).ok, true, 'fixture: join policy');
  w.close(); await sleep(600);

  // the traffic: REAL sendDM / reactDM, both directions, two interleaved conversations
  const ph = { A: phone(A), B: phone(B), C: phone(C), D: phone(Dd) };
  const who = { A, B, C, D: Dd };
  const send = async (f, t, text) => {
    const lo = Date.now() / 1000; const evt = await ph[f].F.sendDM(who[t].pub, text); await evt._wraps; const hi = Date.now() / 1000;
    assert.equal(ph[f].sc._outbox.length, 0, 'fixture: every leg of "' + text + '" was delivered');
    SEND.push({ from: f, to: t, text, lo, hi }); await sleep(120);
  };
  await send('A', 'B', PLAIN[0]); await send('C', 'D', PLAIN[3]); await send('B', 'A', PLAIN[1]); await send('A', 'B', PLAIN[2]);
  await send('D', 'C', PLAIN[4]); await send('B', 'A', PLAIN[5]); await send('C', 'D', PLAIN[6]); await send('A', 'B', PLAIN[7]);
  // reactions, through the shipped reactDM: B on A's first message, A on B's, D on C's
  const tA = thread(ph.A, B.pub), tB = thread(ph.B, A.pub), tD = thread(ph.D, C.pub);
  const mB = await until(() => lastOf(tB, PLAIN[0])), mA = await until(() => lastOf(tA, PLAIN[1])), mD = await until(() => lastOf(tD, PLAIN[3]));
  assert.ok(mB && mA && mD, 'fixture: the messages to react to are rendered');
  assert.ok(await ph.B.F.reactDM(A.pub, mB.id, '👍')); assert.ok(await ph.A.F.reactDM(B.pub, mA.id, '❤️')); assert.ok(await ph.D.F.reactDM(C.pub, mD.id, '🙏'));
  for (const p of [ph.A, ph.B, ph.D]) assert.equal(p.sc._outbox.length, 0, 'fixture: the reaction legs flushed');
  await sleep(800);
  tA.un(); tB.un(); tD.un(); for (const p of Object.values(ph)) p.close();

  // SEIZE the relay: read its store, read-only, raw.
  const db = new DatabaseSync(join(dataDir, 'relay.sqlite'), { readOnly: true });
  ROWS = db.prepare('SELECT rowid AS rowid, id, pubkey, kind, created_at, dtag, church, repl, structured, raw FROM events ORDER BY rowid').all().map(r => ({ ...r, ev: JSON.parse(r.raw) }));
  db.close();
});
after(async () => { try { relay && relay.kill('SIGKILL'); } catch {} await sleep(200); try { dataDir && rmSync(dataDir, { recursive: true, force: true }); } catch {} });

const W = () => ROWS.filter(r => r.kind === 1059);
const K4 = () => ROWS.filter(r => r.kind === 4).map(r => r.ev);
const K7 = () => ROWS.filter(r => r.kind === 7).map(r => r.ev);
const otherAuthors = () => new Set(ROWS.filter(r => r.kind !== 1059).map(r => r.pubkey));

// ── fixture sanity: if these fail, nothing below means anything ───────────────────────────────────────────────
test('fixture: the real relay holds the traffic — 8 DMs x (kind-4 + 2 wraps), 3 reactions x (bare kind-7 + 2 wraps)', () => {
  assert.equal(K4().filter(e => MEMBERS.has(e.pubkey)).length, 8, 'eight kind-4 twins');
  assert.equal(K7().filter(e => MEMBERS.has(e.pubkey)).length, 3, 'three bare kind-7 reactions');
  assert.equal(W().length, 22, 'eleven sends x two wraps (peer + self-copy); got ' + W().length);
  // and the wraps really carry what we think: count by decrypting as each recipient (the instrument must see the real thing)
  const who = { [A.pub]: A, [B.pub]: B, [C.pub]: C, [Dd.pub]: Dd };
  let msgs = 0, rx = 0;
  for (const r of W()) { const ru = rumorOf(r.ev, who[ptag(r.ev)]); if (ru.kind === 14) msgs++; else if (ru.kind === 7) rx++; }
  assert.equal(msgs, 16, 'sixteen wrapped message rumors'); assert.equal(rx, 6, 'six wrapped reaction rumors (kind-7 INSIDE the wrap)');
});

// ── PART 1: the 1059 set leaks nothing ───────────────────────────────────────────────────────────────────────
test('PART 1a: every stored 1059 has a one-time author — never a member, never reused, never any key seen elsewhere on the relay', () => {
  const ws = W(), authors = ws.map(r => r.pubkey);
  assert.equal(new Set(authors).size, ws.length, 'a wrap author was reused: wraps are linkable to each other');
  const seen = otherAuthors();
  for (const r of ws) { assert.ok(!MEMBERS.has(r.pubkey), 'A WRAP IS SIGNED BY A REAL MEMBER'); assert.ok(!seen.has(r.pubkey), 'wrap author is a key that also authored a non-wrap event'); }
});
test('PART 1b: every stored 1059 has exactly one tag (the recipient p), opaque content, and NOTHING identifying in ANY column of its row', () => {
  const known = otherAuthors();
  for (const r of W()) assert.deepEqual(wrapLeaks(r, known), [], 'a wrap row leaks: ' + JSON.stringify(wrapLeaks(r, known)));
  // control, so the loop above cannot be vacuous: the same checker on the kind-4 twin rows MUST complain
  const k4row = ROWS.find(r => r.kind === 4 && MEMBERS.has(r.pubkey));
  assert.ok(wrapLeaks(k4row, known).length > 0, 'the leak-checker did not flag a kind-4 row — it would pass anything');
});
test('PART 1c: created_at on the wraps is randomised — spread over days, not clustered on the real send times (which the kind-4 twins carry)', () => {
  const k4t = K4().filter(e => MEMBERS.has(e.pubkey)).map(e => e.created_at);
  const lo = Math.min(...SEND.map(s => s.lo)) - 5, hi = Math.max(...SEND.map(s => s.hi)) + 5;
  assert.ok(k4t.every(t => t >= lo && t <= hi), 'control: the kind-4 twins carry the REAL send times (that is what a wrap must not)');
  const wt = W().map(r => r.created_at);
  const near = wt.filter(t => t >= lo - 120 && t <= hi + 120).length;
  assert.ok(near <= 1, near + ' of ' + wt.length + ' wraps sit on the real send window: times are not randomised');
  assert.ok(Math.max(...wt) - Math.min(...wt) > 3600, 'wrap times are not spread: range ' + (Math.max(...wt) - Math.min(...wt)) + 's');
  assert.ok(wt.every(t => t <= now() + 5 && t >= now() - 2 * 86400 - 3600), 'wrap times outside the 2-day window');
});
test('PART 1d: from the 1059 rows ALONE the edge detector finds NO member->member edge (and the SAME detector DOES find the graph in a leaky wrap)', () => {
  assert.deepEqual(memberEdges(W().map(r => r.ev)), [], 'THE 1059 SET EXPOSES A SENDER->RECIPIENT EDGE');
  // non-vacuity: a "wrap" signed by A's real key to B — what a broken client would publish — is caught by BOTH instruments
  const leaky = finalizeEvent({ kind: 1059, created_at: now(), content: 'x', tags: [['p', B.pub]] }, A.sk);
  assert.deepEqual(memberEdges([leaky]), ['A>B'], 'the edge detector missed a wrap signed by the sender');
  assert.ok(wrapLeaks({ ev: leaky }, new Set()).includes('author is a real key'), 'the wrap checker missed it');
  // what IS derivable: a count of wraps per recipient, nothing about who they came from
  const perRecipient = {}; for (const r of W()) perRecipient[NAME[ptag(r.ev)]] = (perRecipient[NAME[ptag(r.ev)]] || 0) + 1;
  assert.deepEqual(Object.keys(perRecipient).sort(), ['A', 'B', 'C', 'D'], 'the only derivable fact: a count of wraps per recipient');
});
test('PART 1e: reactions inside wraps — the stored reaction WRAPS show no reactor (6 wrapped kind-7 rumors, all with one-time authors and a recipient tag only)', () => {
  const who = { [A.pub]: A, [B.pub]: B, [C.pub]: C, [Dd.pub]: Dd };
  const rxw = W().filter(r => rumorOf(r.ev, who[ptag(r.ev)]).kind === 7);
  assert.equal(rxw.length, 6);
  const known = otherAuthors();
  for (const r of rxw) { assert.deepEqual(wrapLeaks(r, known), []); assert.deepEqual(r.ev.tags, [['p', ptag(r.ev)]]); }
  assert.deepEqual(memberEdges(rxw.map(r => r.ev)), []);
});

// ── PART 2: the Phase-1 residual, measured, not hidden ───────────────────────────────────────────────────────
test('PART 2a: PHASE-1 RESIDUAL — the kind-4 twins expose the FULL sender->recipient graph in cleartext (the same detector that found nothing in the wraps)', () => {
  assert.deepEqual(memberEdges(K4()), ['A>B', 'B>A', 'C>D', 'D>C'],
    'the edge detector should recover all four directed edges from the kind-4 set; if it does not, Part 1d\'s "zero" proves nothing');
});
test('PART 2b: PHASE-1 RESIDUAL — the bare kind-7 reactions expose reactor->target in cleartext (author + p-tag + the e-tag of the message)', () => {
  const rx = K7().filter(e => MEMBERS.has(e.pubkey));
  assert.deepEqual(memberEdges(rx), ['A>B', 'B>A', 'D>C']);
  for (const e of rx) assert.ok(e.tags.some(t => t[0] === 'e'), 'a bare reaction names the message it reacts to');
});
test('PART 2c: END STATE — keep only the 1059s (kind-4 / kind-7 retired) and NO field-level graph remains; keep the whole store and the graph is exactly the kind-4 + kind-7 legs', () => {
  const all = ROWS.map(r => r.ev), only1059 = all.filter(e => e.kind === 1059);
  assert.deepEqual(memberEdges(only1059), [], 'after retiring kind-4/kind-7 the 1059s still reveal an edge');
  const whole = memberEdges(all.filter(e => e.kind !== 1059));
  assert.deepEqual(whole, ['A>B', 'B>A', 'C>D', 'D>C'], 'everything the store reveals comes from non-wrap kinds');
  assert.deepEqual(memberEdges(all), whole, 'adding the 1059s to the store adds NO edge: the gift-wrap layer contributes zero sender leak');
});
test('PART 2d: MEASURED TIMING RESIDUAL OF THE WRAP LAYER — a seized store keeps insertion order, and each message\'s two wraps are stored back to back, so pairing them recovers the conversations; this survives kind-4 retirement', () => {
  // Honest finding, pinned so nobody reads Part 2c as "no graph at all". The client publishes the peer wrap and its own self-copy back to
  // back, and the relay stores them back to back. Under SEQUENTIAL traffic (the best case for the adversary; concurrent traffic blurs it)
  // pairing the stored wraps two by two names the two recipients of every message: i.e. the conversation partners. The author/tag/created_at
  // fields give none of this (1c, 1d); it comes from rowid order alone.
  const key = (a, b) => [NAME[ptag(a.ev)], NAME[ptag(b.ev)]].sort().join('-');
  const pairUp = (rows, off) => { const o = []; for (let i = off; i + 1 < rows.length; i += 2) o.push(key(rows[i], rows[i + 1])); return o; };
  const ws = W();
  const byInsertion = pairUp(ws, 0);
  console.log('# 2d insertion-order pairing:', JSON.stringify(byInsertion));
  assert.equal(byInsertion.length, 11);
  assert.deepEqual([...new Set(byInsertion)].sort(), ['A-B', 'C-D'], 'insertion order recovers the conversation partners');
  // control 1: the detector measures something — mis-aligned by one row, the pairs are NOT the conversations
  assert.ok(pairUp(ws, 1).some(k => k !== 'A-B' && k !== 'C-D'), 'control: a one-row shift should break the pairing');
  // control 2: randomised created_at ORDER does not recover them (this is what the randomisation buys)
  const byTime = pairUp([...ws].sort((x, y) => x.created_at - y.created_at), 0);
  assert.ok(byTime.some(k => k !== 'A-B' && k !== 'C-D'), 'created_at ordering reproduced every pair: the randomisation is not working');
});

// ── PART 3: push ──────────────────────────────────────────────────────────────────────────────────────────────
function pushRelay(wrapPush) {
  const sent = [];
  const scope = { WRAP_PUSH: wrapPush, toHexPub: (x) => String(x).toLowerCase(), pushTo: (who, payload, cat) => sent.push({ who, payload, cat }), gidOf: () => '', BROADCAST: new Set(), npubEncode };
  const names = Object.keys(scope);
  const fn = new Function(...names, fnBody(GW, 'function wrapRecipientHex(', 'wrapRecipientHex') + '\n' + fnBody(GW, 'function maybePushMessage(', 'maybePushMessage') + '\nreturn maybePushMessage;')(...names.map(k => scope[k]));
  return { fn, sent };
}
test('PART 3a: with RELAY_WRAP_PUSH unset (Phase-1 default) NO stored 1059 produces a server push, while its kind-4 twins push (the generic notice) — and a push can name no sender-free wrap', () => {
  assert.match(GW, /const WRAP_PUSH = process\.env\.RELAY_WRAP_PUSH === '1';/, 'the default must be off unless RELAY_WRAP_PUSH=1');
  assert.equal(process.env.RELAY_WRAP_PUSH, undefined, 'fixture: the spawned relay ran with the flag unset (the test strips it)');
  const off = pushRelay(false);
  for (const r of W()) off.fn(r.ev, null);
  assert.equal(off.sent.length, 0, 'a stored 1059 caused a server push with the flag off');
  const k4 = pushRelay(false);
  for (const e of K4().filter(e => MEMBERS.has(e.pubkey))) k4.fn(e, e.pubkey);
  assert.equal(k4.sent.length, 8, 'control: each real kind-4 twin pushes once');
  for (const s of k4.sent) { assert.equal(s.payload.body, 'You have a new direct message'); assert.equal(s.payload.title, 'New message'); }
  // the body carries no name and no message text
  for (const s of k4.sent) for (const w of PLAIN) assert.ok(!JSON.stringify(s.payload).includes(w));
});
test('PART 3b: the kind-4 push payload NAMES THE SENDER KEY in its url and tag — an honest Phase-1 residual; with the wrap push ON the payload carries no sender at all', () => {
  const k4 = pushRelay(false); const e = K4().find(e => MEMBERS.has(e.pubkey)); k4.fn(e, e.pubkey);
  const blob4 = JSON.stringify(k4.sent[0].payload);
  assert.ok(blob4.includes(e.pubkey), 'the kind-4 push url is expected to carry the sender key (dm=<sender>); if this changes, update the claim');
  assert.ok(blob4.includes('dm=' + e.pubkey));
  const on = pushRelay(true);   // the FUTURE end state (RELAY_WRAP_PUSH=1, kind-4 retired)
  for (const r of W()) on.fn(r.ev, null);
  assert.equal(on.sent.length, 22, 'control: with the flag on every wrap pushes (so the flag-off zero in 3a is the flag, not a dead path)');
  for (const s of on.sent) {
    const blob = JSON.stringify(s.payload);
    for (const k of MEMBERS) assert.ok(!blob.includes(k), 'a wrap push carries a member key');
    const row = W().find(r => ptag(r.ev) === s.who); assert.ok(row);
    assert.ok(!JSON.stringify(s.payload).includes(row.pubkey), 'a wrap push carries the wrap author key');
    assert.equal(s.payload.body, 'You have a new direct message'); assert.ok(!blob.includes('dm='));
  }
});
test('PART 3c: the iOS wake path (maybePushNotify) fires for a kind-4 and NEVER for a 1059 or a kind-7', () => {
  const calls = []; const names = ['gidOf', 'TOKENS_BY_PUB', 'canRead', 'sendContentlessPush'];
  const scope = { gidOf: () => '', TOKENS_BY_PUB: new Map([[B.pub, { t: 1 }]]), canRead: () => true, sendContentlessPush: (pub, rec, e) => calls.push([pub, e.kind]) };
  const fn = new Function(...names, fnBody(GW, 'function maybePushNotify(', 'maybePushNotify') + '\nreturn maybePushNotify;')(...names.map(k => scope[k]));
  for (const r of W()) fn(r.ev); for (const e of K7()) fn(e);
  assert.equal(calls.length, 0, 'a 1059/kind-7 woke a phone: ' + JSON.stringify(calls));
  const k = K4().find(e => e.pubkey !== B.pub); fn(k);
  assert.equal(calls.length, 1, 'control: a kind-4 does wake the token holder');
});

// ── PART 4: minors ────────────────────────────────────────────────────────────────────────────────────────────
test('PART 4: a minor can be neither author nor recipient of a 1059 on this relay (control: adult->adult is accepted on the same relay); the store holds none', async () => {
  const sA = await authed(A), sM = await authed(Mn);
  try {
    assert.equal((await rawPublish(sA, wrapEvt(B.pub, 'ctl'))).ok, true, 'control: adult->adult wrap refused, so the refusals below prove nothing');
    assert.notEqual((await rawPublish(sM, wrapEvt(A.pub, 'minor-out'))).ok, true, 'A MINOR PUBLISHED A GIFT WRAP');
    assert.notEqual((await rawPublish(sA, wrapEvt(Mn.pub, 'minor-in'))).ok, true, 'AN ADULT PUBLISHED A GIFT WRAP TO A CHILD');
  } finally { sA.close(); sM.close(); }
  await sleep(300);
  const db = new DatabaseSync(join(dataDir, 'relay.sqlite'), { readOnly: true });
  const rows = db.prepare("SELECT raw FROM events WHERE kind = 1059").all().map(r => JSON.parse(r.raw)); db.close();
  assert.ok(rows.some(e => e.content === 'ctl'), 'control stored');
  assert.ok(!rows.some(e => ptag(e) === Mn.pub), 'a wrap to the minor is stored');
  assert.ok(!rows.some(e => e.content === 'minor-out' || e.content === 'minor-in'));
});
