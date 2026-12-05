// NIP-17 GIFT-WRAPPED DMs, CLIENT HALF (M1 send + M3 read). Chunk 3 of docs/design/nip17-giftwrap-PHASE1-plan-2026-12-05.md.
//   Run: node --test scripts/nip17-giftwrap-client.test.mjs
//
// THE POINT OF USE: the SHIPPED sendDM / subscribeThread / subscribeDMs / _unwrapDM / _publishGiftWraps /
// _awaitWrapAuth are lifted out of vendor/fellowship.js and RUN, with REAL nostr-tools crypto (nip44/nip59), against
// a REAL relay (scripts/gateway.mjs in a fresh data dir). The only stand-in is the socket pool (a small NIP-01/42
// client over `ws`), which answers the relay's AUTH challenge only while the lifted code's own `_needAuth` is true —
// exactly the condition of the real pool.automaticallyAuth.
//
// CLAUDE.md rule 3: nothing here matches text in app/*.jsx; the lifted source is bundle code, which the bundler
// dead-code-eliminates, so a deleted feature really disappears from what is run.
//
// Users of shared code touched by this chunk (rule 2): sendDM has 1 production path through Fellowship.sendDM
// (app DM composer + care-offer/verse-card shares, all via the one method); subscribeThread: DMThread
// (app/screens-chat.jsx); subscribeDMs: the inbox wiring in app/app.jsx. Each is exercised here.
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

const PORT = 23541;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const BUNDLE = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');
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
  await requireFreePort(PORT, 'nip17-giftwrap-client.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-nip17c-'));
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
  const sc = { sk: who.sk, pub: who.pub, _needAuth: needAuth, _relayAuth, _outbox: [], _outboxFailed: [], _dmSeenCalls: [], console: { warn() {} } };
  const conn = (url) => {
    if (socks.has(url)) return socks.get(url);
    const s = new WebSocket(url, { headers: { Host: `127.0.0.1:${PORT}` } });
    const e = { ws: s, ready: new Promise((res, rej) => { s.on('open', res); s.on('error', rej); }), oks: new Map() };
    s.on('message', (d) => {
      const m = JSON.parse(d);
      if (m[0] === 'EVENT') { const h = subs.get(m[1]); h && h.onevent && h.onevent(m[2]); }
      else if (m[0] === 'EOSE') { const h = subs.get(m[1]); h && h.oneose && h.oneose(); }
      else if (m[0] === 'OK') { const f = e.oks.get(m[1]); if (f) { e.oks.delete(m[1]); f(m); } }
      else if (m[0] === 'AUTH' && auth && sc._needAuth) {   // the real pool.automaticallyAuth declines when _needAuth is false
        const ev = finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', url], ['challenge', m[1]]], content: '' }, who.sk);
        e.oks.set(ev.id, (ok) => { if (ok[2] === true) _relayAuth.set(url, { okAt: Date.now() }); });
        s.send(JSON.stringify(['AUTH', ev]));
      }
    });
    socks.set(url, e); return e;
  };
  let n = 0;
  sc.pool = { subscribeMany(rels, filters, h) {
    const ids = rels.map((u) => { const id = 's' + (++n) + Math.random().toString(36).slice(2, 5); subs.set(id, h); const c = conn(u); c.ready.then(() => c.ws.send(JSON.stringify(['REQ', id, ...filters]))); return [id, c]; });
    return { close() { for (const [id, c] of ids) { subs.delete(id); try { c.ws.send(JSON.stringify(['CLOSE', id])); } catch {} } } };
  } };
  sc._publishAny = async (rels, evt) => {
    let why = 'no relay';
    for (const u of rels) { const c = conn(u); await c.ready;
      const m = await new Promise((res) => { c.oks.set(evt.id, res); c.ws.send(JSON.stringify(['EVENT', evt])); setTimeout(() => res([0, 0, null, 'timeout']), 6000); });
      if (m[2] === true) return; why = m[3] || 'refused'; }
    throw new Error(why);
  };
  sc._publishBounded = (rels, evt) => Promise.race([sc._publishAny(rels, evt), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
  sc.dmSendRelays = () => relays; sc.dmReadRelays = () => relays; sc._relayKey = (u) => u;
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
  F.ready = Promise.resolve();
  F._unwrapDM = (w) => sc._unwrapDM(sc.sk, w);
  F._dmSeen = (e) => sc._dmSeenCalls.push(e.created_at);
  F._dmWrap = lift(fnSrc('_dmWrap(text, replyTo, meta) {', '_dmWrap'), sc);
  F._dmUnwrap = lift(fnSrc('_dmUnwrap(body) {', '_dmUnwrap'), sc);
  F.sendDM = lift(fnSrc('async sendDM(peerPub, content, replyTo, meta) {', 'sendDM'), sc);
  F.subscribeThread = lift(fnSrc('subscribeThread(peerPub, onMsg) {', 'subscribeThread'), sc);
  F.subscribeDMs = lift(fnSrc('subscribeDMs(onConvos) {', 'subscribeDMs'), sc);
  return { sc, F, close() { for (const e of socks.values()) try { e.ws.close(); } catch {} } };
}
// publish a hand-made rumor's two wraps directly (for the READ-side tests); the SEND side is sendDM + the outbox, tested in nip17-giftwrap-outbox.test.mjs
async function pubWraps(p, peerPub, rumor) {
  const rep = { auth: await p.sc._awaitWrapAuth([WS_URL]), sent: 0 };
  for (const r of (peerPub === p.sc.pub ? [p.sc.pub] : [peerPub, p.sc.pub])) { await p.sc._publishBounded([WS_URL], p.sc._nip59Wrap(p.sc._nip59Seal(rumor, p.sc.sk, r), r)); rep.sent++; }
  return rep;
}
const thread = (p, peer) => { const msgs = []; const un = p.F.subscribeThread(peer, (m) => msgs.push(m)); return { msgs, un }; };
const rumorOf = (wrapEvt, who) => { const sealJson = JSON.parse(nip44.decrypt(wrapEvt.content, nip44.getConversationKey(who.sk, wrapEvt.pubkey))); return JSON.parse(nip44.decrypt(sealJson.content, nip44.getConversationKey(who.sk, sealJson.pubkey))); };

// ── tests ───────────────────────────────────────────────────────────────────────────────────────────────────
test('round trip: A -> B delivered by the 1059 ALONE (no kind-4): B reads it, sender = A, ts = the RUMOR time not the wrap time', async () => {
  const a = phone(A), b = phone(B);
  const ts = now() - 5000;   // a wrap's own created_at is randomised up to 2 days back; the message must keep THIS
  const rumor = createRumor({ kind: 14, created_at: ts, tags: [['p', B.pub]], content: a.F._dmWrap('hello B, by wrap only') }, A.sk);
  const rep = await pubWraps(a, B.pub, rumor);
  assert.equal(rep.auth, true, 'pre-auth did not establish');
  assert.equal(rep.sent, 2, 'both wraps (peer + self-copy) must land: ' + JSON.stringify(rep));
  const t = thread(b, A.pub);
  await sleep(1500);
  assert.equal(t.msgs.length, 1, 'B must see exactly one message, got ' + JSON.stringify(t.msgs));
  assert.equal(t.msgs[0].content, 'hello B, by wrap only');
  assert.equal(t.msgs[0].pubkey, A.pub, 'sender is the DECRYPTED seal author');
  assert.equal(t.msgs[0].mine, false);
  assert.equal(t.msgs[0].ts, ts, 'ordering time is the rumor time');
  assert.equal(t.msgs[0].id, rumor.id);
  assert.ok(b.sc._dmSeenCalls.includes(ts), 'the since-cursor (_dmSeen) must be fed the REAL time from the wrap path');
  t.un(); a.close(); b.close();
});

test('inbox (subscribeDMs): a wrap-only message appears under the DECRYPTED sender, with the rumor time, and feeds _dmSeen', async () => {
  const a = phone(A), b = phone(B);
  const ts = now() - 4000;
  const rumor = createRumor({ kind: 14, created_at: ts, tags: [['p', B.pub]], content: a.F._dmWrap('inbox preview via wrap') }, A.sk);
  assert.equal((await pubWraps(a, B.pub, rumor)).sent, 2);
  let last = []; const un = b.F.subscribeDMs((c) => { last = c; });
  await sleep(1500);
  const row = last.find(c => c.peer === A.pub);
  assert.ok(row, 'no inbox row for A: ' + JSON.stringify(last));
  assert.equal(row.preview, 'inbox preview via wrap');
  assert.equal(row.lastTs, ts);
  assert.ok(b.sc._dmSeenCalls.includes(ts), 'subscribeDMs must feed _dmSeen for a wrap');
  // and A's own inbox shows the conversation from the self-copy, under B
  const a2 = phone(A); let mine = []; const un2 = a2.F.subscribeDMs((c) => { mine = c; });
  await sleep(1500);
  const r2 = mine.find(c => c.peer === B.pub);
  assert.ok(r2 && r2.preview.startsWith('You: '), 'sender inbox from the self-wrap: ' + JSON.stringify(mine));
  un(); un2(); a.close(); b.close(); a2.close();
});

test('deanon: the STORED 1059s reveal no sender — one-time author, recipient p-tag only, nothing readable', async () => {
  const a = phone(A);
  const evt = await a.F.sendDM(B.pub, 'secret words xyzzy');
  await evt._wraps;
  assert.equal(a.sc._outbox.length, 0, 'every leg (kind-4 + both wraps) left the queue: delivered');
  const toB = (await rawRead(B, { kinds: [1059], '#p': [B.pub] })).filter(w => rumorOf(w, B).content.includes('xyzzy'));
  const toA = (await rawRead(A, { kinds: [1059], '#p': [A.pub] })).filter(w => rumorOf(w, A).content.includes('xyzzy'));
  assert.equal(toB.length, 1, 'the peer wrap'); assert.equal(toA.length, 1, 'the self wrap');
  for (const [w, who] of [[toB[0], B], [toA[0], A]]) {
    assert.notEqual(w.pubkey, A.pub, 'THE WRAP IS SIGNED BY THE SENDER — the whole point is lost');
    assert.notEqual(w.pubkey, B.pub);
    assert.deepEqual(w.tags, [['p', who.pub]], 'a wrap carries exactly one tag: its recipient');
    assert.ok(!w.content.includes('xyzzy') && !w.content.includes(A.pub) && !w.content.includes(B.pub), 'wrap content must be opaque');
    const seal = JSON.parse(nip44.decrypt(w.content, nip44.getConversationKey(who.sk, w.pubkey)));
    assert.equal(seal.kind, 13); assert.deepEqual(seal.tags, [], 'the seal carries no tags');
    assert.ok(!seal.content.includes('xyzzy') && !seal.content.includes(B.pub), 'the seal is encrypted');
    assert.ok(Math.abs(w.created_at - now()) <= 2 * 86400 + 60, 'wrap time within the randomisation window');
  }
  a.close();
});

test('dedup: B holding BOTH the kind-4 and the 1059 of one sendDM sees ONE message; the kind-4 cid IS the rumor id', async () => {
  const a = phone(A), b = phone(B);
  const evt = await a.F.sendDM(B.pub, 'one message, two legs');
  await evt._wraps;
  assert.equal(a.sc._outbox.length, 0, 'all three legs delivered');
  const k4 = (await rawRead(B, { kinds: [4], authors: [A.pub], '#p': [B.pub] })).find(e => e.id === evt.id);
  assert.ok(k4, 'the kind-4 leg must be on the relay');
  const cid = (k4.tags.find(t => t[0] === 'cid') || [])[1];
  assert.ok(cid, 'the kind-4 must carry a cid tag');
  const w = (await rawRead(B, { kinds: [1059], '#p': [B.pub] })).find(x => rumorOf(x, B).content.includes('one message, two legs'));
  assert.equal(rumorOf(w, B).id, cid, 'cid must equal the rumor id');
  const t = thread(b, A.pub); await sleep(1800);
  const mine = t.msgs.filter(m => m.content === 'one message, two legs');   // the relay is shared with the other tests; count THIS message
  assert.equal(mine.length, 1, 'TWO LEGS RENDERED AS TWO MESSAGES: ' + JSON.stringify(mine.map(m => m.id)));
  t.un(); a.close(); b.close();
});

test('transition: a kind-4-only reader still gets the message and is unharmed by the 1059 on the same relay; a new client with ONLY the kind-4 shows it', async () => {
  const a = phone(A);
  const evt = await a.F.sendDM(B.pub, 'for old clients too'); await evt._wraps;
  // an OLD client's exact filters (kinds 4/7 only)
  const old = await rawRead(B, { kinds: [4], '#p': [B.pub] });
  const k4 = old.find(e => e.id === evt.id);
  assert.ok(k4, 'an old client must still receive the kind-4');
  assert.equal(nip44.decrypt(k4.content, nip44.getConversationKey(B.sk, A.pub)).includes('for old clients too'), true);
  assert.ok(old.every(e => e.kind === 4), 'a kind-4 query returns no 1059');
  // a NEW client when only the kind-4 exists (no wrap ever sent): publish a bare kind-4 as A
  const body = a.F._dmWrap('kind-4 only, no wrap');
  const bare = finalizeEvent({ kind: 4, created_at: now(), tags: [['p', B.pub]], content: nip44.encrypt(body, nip44.getConversationKey(A.sk, B.pub)) }, A.sk);
  const w = await rawConn(); assert.equal((await rawPublish(w, bare)).ok, true); w.close();
  const b = phone(B); const t = thread(b, A.pub); await sleep(1800);
  assert.equal(t.msgs.filter(m => m.content === 'kind-4 only, no wrap').length, 1, 'a kind-4 with no twin must still render');
  t.un(); a.close(); b.close();
});

test('self-wrap: the SENDER reads their own sent message back from the self-copy alone (second device)', async () => {
  const a1 = phone(A), a2 = phone(A);
  const rumor = createRumor({ kind: 14, created_at: now() - 3000, tags: [['p', B.pub]], content: a1.F._dmWrap('sent from device one') }, A.sk);
  assert.equal((await pubWraps(a1, B.pub, rumor)).sent, 2);
  const t = thread(a2, B.pub); await sleep(1500);
  const m = t.msgs.filter(x => x.content === 'sent from device one');
  assert.equal(m.length, 1, 'device two must show it once: ' + JSON.stringify(t.msgs));
  assert.equal(m[0].mine, true); assert.equal(m[0].pubkey, A.pub);
  assert.equal(a2.sc._dmSeenCalls.length, 0, 'my own message must not advance the incoming-DM cursor');
  t.un(); a1.close(); a2.close();
});

test('seal check: a FORGED wrap (seal signed by M, rumor claiming to be A) is NOT drawn as A; nor a bad seal signature, wrong kinds, or a tampered rumor id', async () => {
  const b = phone(B); const M = key();
  const body = b.F._dmWrap('forged: A says send money');
  const mk = (rumorMut, sealMut, sealer = M) => {
    const rumor = createRumor({ kind: 14, created_at: now(), tags: [['p', B.pub]], content: body }, sealer.sk);
    const r = rumorMut ? rumorMut(rumor) : rumor;
    const seal = createSeal(r, sealer.sk, B.pub);
    const s = sealMut ? sealMut(seal) : seal;
    return createWrap(s, B.pub);
  };
  const forgedIdentity = mk((r) => { const x = { ...r, pubkey: A.pub }; x.id = getEventHash(x); return x; });   // rumor says A, seal signed by M
  const badSig = mk(null, (s) => ({ ...s, sig: s.sig.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')) }));
  const wrongSealKind = mk(null, (s) => { const e = finalizeEvent({ kind: 14, content: s.content, created_at: s.created_at, tags: [] }, M.sk); return e; });
  const badRumorId = mk((r) => ({ ...r, id: 'f'.repeat(64) }));
  const wrongRumorKind = mk((r) => { const x = { ...r, kind: 1 }; x.id = getEventHash(x); return x; });
  for (const [n, w] of Object.entries({ forgedIdentity, badSig, wrongSealKind, badRumorId, wrongRumorKind })) {
    assert.equal(b.sc._unwrapDM(B.sk, w), null, n + ' must be rejected');
  }
  // kind 7 (a wrapped reaction, chunk 5) is the ONE other rumor kind _unwrapDM now opens; a kind-7 rumor is bound to its seal author like any other
  const rx7 = mk((r) => { const x = { ...r, kind: 7 }; x.id = getEventHash(x); return x; }, null, A);
  assert.ok(b.sc._unwrapDM(B.sk, rx7) && b.sc._unwrapDM(B.sk, rx7).rumor.kind === 7, 'a wrapped reaction (kind 7) unwraps');
  const rx7forged = mk((r) => { const x = { ...r, kind: 7, pubkey: A.pub }; x.id = getEventHash(x); return x; });
  assert.equal(b.sc._unwrapDM(B.sk, rx7forged), null, 'a kind-7 rumor claiming to be A under M\'s seal is rejected');
  // control: the honest one is accepted
  const ok = b.sc._unwrapDM(B.sk, mk(null, null, A));
  assert.ok(ok && ok.rumor.pubkey === A.pub, 'control: an honest wrap from A must unwrap (else every rejection above is vacuous)');
  b.close();
});

test('refusal is NON-FATAL: a 1059 the relay refuses (recipient outside the sender’s church) does not fail the DM; the kind-4 still delivers', async () => {
  const a = phone(A);
  const evt = await a.F.sendDM(X.pub, 'to a stranger');
  await evt._wraps;
  assert.ok(a.sc._relayAuth.size > 0, 'auth was established, so the wrap leg really reached the relay and was REFUSED (not merely held)');
  assert.equal(a.sc._outbox.length, 0, 'the refused wrap leg is dropped, not retried');
  assert.equal(evt._delivered, true, 'a refused 1059 must not mark the DM undelivered');
  assert.equal(evt._refused, undefined, 'a refused 1059 must not mark the DM refused');
  assert.equal(a.sc._outbox.length, 0, 'the kind-4 left the queue — it was delivered');
  assert.equal(a.sc._outboxFailed.length, 0, 'nothing went to the failed list');
  const got = (await rawRead(X, { kinds: [4], '#p': [X.pub] })).find(e => e.id === evt.id);
  assert.ok(got, 'the kind-4 reached the relay');
  a.close();
});

test('pre-auth: without NIP-42 the relay refuses a 1059; the client’s own pre-auth makes it land, and a phone that cannot auth skips the wraps but still delivers the kind-4', async () => {
  // (1) the relay, raw: an unauthed socket is refused
  const s = await rawConn();
  const w = createWrap(createSeal(createRumor({ kind: 14, tags: [['p', B.pub]], content: 'x' }, A.sk), A.sk, B.pub), B.pub);
  const r = await rawPublish(s, w); s.close();
  assert.notEqual(r.ok, true, 'control: an unauthed 1059 publish must be refused (else pre-auth proves nothing)');
  // (2) the client with auth: the SAME publish lands, and _needAuth started false
  const a = phone(A, { needAuth: false });
  assert.equal(a.sc._needAuth, false, 'fixture: this phone starts with no reason to auth');
  const evt = await a.F.sendDM(B.pub, 'pre-auth lands'); await evt._wraps;
  assert.equal(a.sc._needAuth, true, 'the client must arm auth itself');
  assert.equal(a.sc._outbox.length, 0, 'both wrap legs landed and left the queue');
  assert.equal((await rawRead(B, { kinds: [1059], '#p': [B.pub] })).filter(x => { try { return rumorOf(x, B).content.includes('pre-auth lands'); } catch { return false; } }).length, 1, 'the peer wrap is on the relay');
  // (3) a phone whose auth never completes: no wraps, kind-4 fine, bounded wait
  const dumb = phone(A, { auth: false, needAuth: false });
  const t0 = Date.now();
  const e2 = await dumb.F.sendDM(B.pub, 'no auth phone'); await e2._wraps;
  assert.deepEqual(dumb.sc._outbox.map(o => !!o.wrap), [true, true], 'the wrap legs are HELD in the queue, the kind-4 is gone');
  assert.ok(dumb.sc._outbox.every(o => o.tries === 0 && !o.failed), 'held, not burned');
  assert.ok(Date.now() - t0 < 6000, 'the wait for auth is bounded');
  assert.equal(e2._delivered, true, 'kind-4 still delivered');
  const stored = (await rawRead(B, { kinds: [1059], '#p': [B.pub] })).filter(x => { try { return rumorOf(x, B).content.includes('no auth phone'); } catch { return false; } });
  assert.equal(stored.length, 0, 'no wrap landed from the phone that never authed');
  a.close(); dumb.close();
});

test('relay: an UNAUTHED REQ naming kind 1059 draws an AUTH challenge even when the inbox is EMPTY (wantsWrap)', async () => {
  const fresh = key();   // nobody has ever wrapped to this key: nothing to withhold
  const s = await rawConn(); let challenged = false;
  s.on('message', (d) => { if (JSON.parse(d)[0] === 'AUTH') challenged = true; });
  s.send(JSON.stringify(['REQ', 'w1', { kinds: [1059], '#p': [fresh.pub] }])); await sleep(700);
  assert.equal(challenged, true, 'no challenge: a first-ever DM sender could never authenticate to publish its wrap');
  // and the trigger changes WHO IS ASKED, never who is served: still nothing for a stranger, other people’s wraps stay withheld
  const got = []; const s2 = await rawConn(); s2.on('message', (d) => { const m = JSON.parse(d); if (m[0] === 'EVENT') got.push(m[2]); });
  s2.send(JSON.stringify(['REQ', 'w2', { kinds: [1059], '#p': [B.pub] }])); await sleep(700);
  assert.equal(got.length, 0, 'an unauthed reader was served somebody else’s wraps');
  // control: a plain kind-1 REQ is NOT challenged (the lazy-auth decision stands)
  let c3 = false; const s3 = await rawConn(); s3.on('message', (d) => { if (JSON.parse(d)[0] === 'AUTH') c3 = true; });
  s3.send(JSON.stringify(['REQ', 'w3', { kinds: [1], limit: 1 }])); await sleep(500);
  assert.equal(c3, false, 'control: an ordinary REQ must not be challenged');
  s.close(); s2.close(); s3.close();
});

test('interop with the REFERENCE nostr-tools/nip59: its unwrapEvent opens OUR wraps (same rumor), and our _unwrapDM opens ITS wraps', async () => {
  const a = phone(A), b = phone(B);
  const rumor = a.sc._nip59Rumor({ kind: 14, created_at: now() - 77, tags: [['p', B.pub]], content: 'interop' }, A.sk);
  const ours = a.sc._nip59Wrap(a.sc._nip59Seal(rumor, A.sk, B.pub), B.pub);
  assert.deepEqual(unwrapEvent(ours, B.sk), rumor, 'the reference cannot open our wrap, or it differs');
  assert.deepEqual(ours.tags, [['p', B.pub]]); assert.ok(verifyEvent(ours)); assert.notEqual(ours.pubkey, A.pub);
  assert.ok(Math.abs(ours.created_at - now()) <= 2 * 86400 + 5, 'wrap time randomised within 2 days');
  assert.equal(rumor.created_at, now() - 77, 'the rumor keeps the real time');
  const theirs = (await import('nostr-tools/nip59')).wrapEvent({ kind: 14, tags: [['p', B.pub]], content: 'ref' }, A.sk, B.pub);
  const got = b.sc._unwrapDM(B.sk, theirs);
  assert.ok(got && got.rumor.content === 'ref' && got.rumor.pubkey === A.pub, 'our reader cannot open a reference wrap');
  a.close(); b.close();
});
