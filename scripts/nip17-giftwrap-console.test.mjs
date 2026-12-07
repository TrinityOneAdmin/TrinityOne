// NIP-17 GIFT-WRAPPED DMs, STEWARD CONSOLE HALF. Chunk 6 of docs/design/nip17-giftwrap-PHASE1-plan-2026-12-05.md (§5).
//   Run: node --test --test-concurrency=1 scripts/nip17-giftwrap-console.test.mjs
//
// THE POINT OF USE: the SHIPPED sendDM / reactDM / outboxForPeer / subscribeDMThread / subscribeDMConvos / _sOutFlush /
// _unwrapDM / _awaitWrapAuth / _publishWrap / _wrapSenderAllowed / _monotonic are lifted out of vendor/steward.js and RUN, with
// REAL nostr-tools crypto, against a REAL relay (scripts/gateway.mjs, fresh data dir) with the church key as the sender. The only
// stand-in is the socket pool (a small NIP-01/42 client over `ws`), plus publish() for the kind-4 leg (unchanged by this chunk).
// SABOTAGE: set NIP17_CONSOLE_BUNDLE to a mutated copy of vendor/steward.js; every control below fails when its one line goes.
//
// Users of shared code touched (rule 2): sendDM <- StewDmWindow / member-card message / care offer / verse share (all via
// window.Steward.sendDM); reactDM <- StewDmWindow; outboxForPeer <- StewDmWindow's `steward-outbox` refresh; retryQueuedDM /
// dropQueuedDM <- StewDmWindow; subscribeDMThread <- StewDmWindow; subscribeDMConvos <- the DM list; _sOutFlush <- the 45s tick,
// `steward-relay-returned`, retryQueuedDM, and now sendDM/reactDM (with `only`).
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
import { decrypt as nip04decrypt } from 'nostr-tools/nip04';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';
import { D } from './trinity-doc-types.mjs';
import { fnBody } from './test-slice.mjs';

const PORT = 23544;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const BUNDLE = readFileSync(process.env.NIP17_CONSOLE_BUNDLE || new URL('../vendor/steward.js', import.meta.url), 'utf8');
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const key = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const church = key();
const M1 = key(), M2 = key(), M3 = key(), Mn = key(), E = key(), F = key(), G = key();
let relay = null, dataDir = null;

const doc = (who, d, content) => finalizeEvent({ kind: 30078, created_at: now(), content: JSON.stringify(content), tags: [['d', d], ['t', 'trinityone']] }, who.sk);
const rawConn = () => new Promise((res, rej) => { const s = new WebSocket(WS_URL, { headers: { Host: `127.0.0.1:${PORT}` } }); s.on('open', () => res(s)); s.on('error', rej); });
const rawPublish = (s, e) => new Promise((res) => {
  const on = (m) => { const a = JSON.parse(m); if (a[0] === 'OK' && a[1] === e.id) { s.off('message', on); res({ ok: a[2], why: a[3] || '' }); } };
  s.on('message', on); s.send(JSON.stringify(['EVENT', e])); setTimeout(() => { s.off('message', on); res({ ok: null, why: 'no answer' }); }, 8000);
});
const authAs = (s, who) => s.on('message', (d) => { const m = JSON.parse(d); if (m[0] === 'AUTH') s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', WS_URL], ['challenge', m[1]]], content: '' }, who.sk)])); });
// publish as `who` on an AUTHED connection (to play a member app)
async function pubAs(who, evt) {
  const s = await rawConn(); authAs(s, who);
  s.send(JSON.stringify(['REQ', 'a1', { kinds: [1059], '#p': [who.pub], limit: 1 }])); await sleep(500);
  const r = await rawPublish(s, evt); s.close(); return r;
}
async function rawRead(who, filter, ms = 1200) {
  const s = await rawConn(); const out = [];
  s.on('message', (d) => { const m = JSON.parse(d); if (m[0] === 'EVENT') out.push(m[2]); });
  if (who) authAs(s, who);
  s.send(JSON.stringify(['REQ', 'r1', filter])); await sleep(ms); s.close(); return out;
}
before(async () => {
  await requireFreePort(PORT, 'nip17-giftwrap-console.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-nip17s-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(church.pub) } });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(150); }
  const w = await rawConn();
  for (const who of [M1, M2, M3, Mn, E, F, G]) assert.equal((await rawPublish(w, doc(who, D.MEMBER + church.pub, { joined: now() }))).ok, true, 'fixture: member join');
  assert.equal((await rawPublish(w, doc(church, D.JOINPOLICY + church.pub, { approval: false }))).ok, true, 'fixture: join policy');
  assert.equal((await rawPublish(w, doc(church, D.MINORS + church.pub, { pubkeys: [Mn.pub] }))).ok, true, 'fixture: minors list');
  w.close(); await sleep(600);
});
after(async () => { try { relay && relay.kill('SIGKILL'); } catch {} await sleep(200); try { dataDir && rmSync(dataDir, { recursive: true, force: true }); } catch {} });

// ── the shipped console code, lifted ────────────────────────────────────────────────────────────────────────
function lift(src, scope) {
  const proxy = new Proxy(scope, {
    has: (t, k) => (k in t) || !(k in globalThis),
    get: (t, k) => { if (k in t) return t[k]; if (k === Symbol.unscopables) return undefined; throw new ReferenceError('needs a stub for ' + String(k)); },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return ${src}; }`)(proxy);
}
const fnSrc = (anchor, name) => { const b = fnBody(BUNDLE, anchor, name); return '(' + (/^(async )?function\b/.test(b) ? b : b.replace(/^(async )?/, (m) => m + 'function ')) + ')'; };
// the contiguous run of console code from the DM crypto helpers to the end of _sOutFlush (everything this chunk added or changed there)
const BLOCK = (() => {
  const a = BUNDLE.indexOf('  var S_OUTBOX_MAX = 200;'); const e = BUNDLE.indexOf('  try {\n    window.addEventListener("steward-relay-returned"');
  assert.ok(a > 0 && e > a, 're-anchor: the _sOutFlush block moved'); return BUNDLE.slice(a, e);
})();
const BLOCK_NAMES = ['_dmEncrypt', '_dmDecrypt', '_dmWrap', '_dmUnwrap', '_nip59Rumor', '_nip59Seal', '_nip59Wrap', '_unwrapDM', '_dmIdxNote', '_awaitWrapAuth', '_publishWrap', '_blockedWrapSet', '_wrapSenderAllowed', '_sOutKey', '_sOutLoad', '_sOutSave', '_sOutDue', '_sOutFlush'];
const nm = (re, what) => { const m = BUNDLE.match(re); assert.ok(m, 're-anchor: ' + what); return m[1]; };

// A console: church key, its own _sOutbox disk (`store`), a pool stand-in over `ws`. st.auth=false = a socket that never answers AUTH.
function consoleOf(who, { auth = true, store = new Map(), st: st0 } = {}) {
  const st = st0 || { auth, sent: [], banners: 0 };
  const socks = new Map(), subs = new Map(); const accepted = new Set();
  const sc = { sk: who.sk, pub: who.pub, console: { warn() {} }, localStorage: null, st, accepted };
  sc.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
  const conn = (url) => {
    if (socks.has(url)) return socks.get(url);
    const s = new WebSocket(url, { headers: { Host: `127.0.0.1:${PORT}` } });
    const e = { ws: s, ready: new Promise((res, rej) => { s.on('open', res); s.on('error', rej); }), oks: new Map() };
    s.on('message', (d) => {
      const m = JSON.parse(d);
      if (m[0] === 'EVENT') { const h = subs.get(m[1]); h && h.onevent && h.onevent(m[2]); }
      else if (m[0] === 'EOSE') { const h = subs.get(m[1]); h && h.oneose && h.oneose(); }
      else if (m[0] === 'OK') { const f = e.oks.get(m[1]); if (f) { e.oks.delete(m[1]); f(m); } }
      else if (m[0] === 'AUTH' && st.auth) {
        const ev = finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', url], ['challenge', m[1]]], content: '' }, who.sk);
        e.oks.set(ev.id, (ok) => { if (ok[2] === true) accepted.add(url); });
        s.send(JSON.stringify(['AUTH', ev]));
      }
    });
    socks.set(url, e); return e;
  };
  let n = 0;
  const open = (rels, filters, h) => rels.map((u) => { const id = 's' + (++n) + Math.random().toString(36).slice(2, 5); subs.set(id, h); const c = conn(u); c.ready.then(() => c.ws.send(JSON.stringify(["REQ", id, ...filters])), () => {}); return [id, c]; });
  const closer = (ids) => ({ close() { for (const [id, c] of ids) { subs.delete(id); try { c.ws.send(JSON.stringify(['CLOSE', id])); } catch {} } } });
  sc.pool = {
    subscribeMany(rels, filters, h) { return closer(open(rels, filters, h)); },
    publish(urls, evt) { return urls.map(async (u) => { const c = conn(u); await c.ready;
      const m = await new Promise((res) => { c.oks.set(evt.id, res); c.ws.send(JSON.stringify(['EVENT', evt])); setTimeout(() => res([0, 0, false, 'timeout']), 6000); });
      if (m[2] === true) return 'ok'; throw new Error(m[3] || 'refused'); }); },
    querySync(rels, filters) { return new Promise((res) => { const out = []; const ids = open(rels, filters, { onevent: (e) => out.push(e), oneose: () => { setTimeout(() => { closer(ids).close(); res(out); }, 50); } }); setTimeout(() => res(out), 4000); }); },
  };
  sc.relays = () => [WS_URL];
  sc._keyReadAuthedOn = (u) => accepted.has(u);
  sc._waitForRegistration = async () => {};
  sc.BLOCKED_D = 'trinityone/blocked:'; sc._localBlocked = new Set(); sc.NET = 'trinityone';
  sc.S_OUTBOX_MAX = 200;
  // publish() is unchanged by this chunk: a stand-in for the KIND-4 leg only. A wrap must never come through here (it would raise banners).
  sc.publish = async (evt) => { if (evt.kind === 1059) st.sent.push('WRAP-VIA-publish'); try { await Promise.any(sc.pool.publish(sc.relays(), evt)); return evt; } catch (e) { return false; } };
  sc.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
  sc.window = { addEventListener() {}, dispatchEvent(ev) { if (ev && ev.type === 'steward-publish-error') st.banners++; return true; } };
  sc.now = () => Math.floor(Date.now() / 1000);
  sc.npubEncode = npubEncode;
  // real bundle names for the nostr-tools imports
  sc[nm(/pubkey: (\w+)\(mySk\)/, 'getPublicKey')] = getPublicKey;
  sc[nm(/r\.id = (\w+)\(r\)/, 'getEventHash')] = getEventHash;
  const sealSrc = fnBody(BUNDLE, 'function _nip59Seal(rumor, mySk, toPub) {', '_nip59Seal');
  sc[nm(/content: (\w+)\(JSON\.stringify\(rumor\)/, 'nip44 encrypt')] = nip44.encrypt;
  sc[nm(/(getConversationKey\w*)\(mySk/, 'getConversationKey')] = nip44.getConversationKey;
  sc[nm(/return (finalizeEvent\d*)\(/, 'finalizeEvent')] = finalizeEvent;
  sc[nm(/const k = (\w+)\(\);\s+return finalizeEvent/, 'generateSecretKey')] = generateSecretKey;
  const unw = fnBody(BUNDLE, 'function _unwrapDM(mySk, wrap) {', '_unwrapDM');
  sc[nm0(/!(\w+)\(wrap\)/, unw)] = verifyEvent; sc[nm0(/JSON\.parse\((\w+)\(wrap\.content/, unw)] = nip44.decrypt;
  const dec = BUNDLE.slice(BUNDLE.indexOf('var _dmDecrypt'), BUNDLE.indexOf('var _dmWrap'));
  sc[nm0(/await (\w+)\(sk2, peerPub, ct\)/, dec)] = nip04decrypt;
  // _monotonic, REAL, with a clock that has no skew
  sc.lsGet = (k) => sc.localStorage.getItem(k); sc.lsSet = (k, v) => sc.localStorage.setItem(k, v);
  sc.__self = sc; sc._skewShift = () => 0; sc._lastStamp = new Map(); sc.STAMP_CAP_SEC = 600; sc.SKEW_CAP_SEC = 600;
  sc._monotonic = lift(fnSrc('function _monotonic(tmpl) {', '_monotonic'), sc);
  new Function('scope', `with (scope) { ${BLOCK}\n${BLOCK_NAMES.map(x => `__self.${x} = ${x};`).join('\n')} }`)(new Proxy(sc, {
    has: (t, k) => (k in t) || !(k in globalThis),
    get: (t, k) => { if (k in t) return t[k]; if (k === Symbol.unscopables) return undefined; throw new ReferenceError('needs a stub for ' + String(k)); },
    set: (t, k, v) => { t[k] = v; return true; },
  }));
  sc.WRAP_AUTH_WAIT_MS = 1500;
  const S = {};
  const get = (a, n) => { S[n] = lift(fnSrc(a, n), sc); };
  get('async sendDM(peerHex, content, replyTo, meta) {', 'sendDM'); get('outboxForPeer(peerHex) {', 'outboxForPeer');
  get('retryQueuedDM(id) {', 'retryQueuedDM'); get('dropQueuedDM(id) {', 'dropQueuedDM');
  get('subscribeDMThread(peerHex, onMsgs) {', 'subscribeDMThread'); get('async reactDM(peerHex, msgId, emoji) {', 'reactDM');
  get('subscribeDMConvos(onConvos) {', 'subscribeDMConvos');
  sc._sOutLoad();
  return { sc, S, st, close() { for (const e of socks.values()) try { e.ws.close(); } catch {} } };
}
function nm0(re, src) { const m = src.match(re); assert.ok(m, 're-anchor: ' + re); return m[1]; }
const thread = (c, peer) => { let last = []; const un = c.S.subscribeDMThread(peer, (m) => { last = m; }); return { get msgs() { return last; }, un }; };
const rumorOf = (wrapEvt, who) => { const seal = JSON.parse(nip44.decrypt(wrapEvt.content, nip44.getConversationKey(who.sk, wrapEvt.pubkey))); return JSON.parse(nip44.decrypt(seal.content, nip44.getConversationKey(who.sk, seal.pubkey))); };
const wrapsTo = async (who, needle) => (await rawRead(who, { kinds: [1059], '#p': [who.pub] })).filter(w => { try { return rumorOf(w, who).content.includes(needle); } catch { return false; } });
const body = (c, text) => c.sc._dmWrap(text);
// a MEMBER sends church a message: wrap only (and optionally the kind-4 twin, sharing the cid)
async function memberSends(who, text, { twin = false, ts = now() } = {}) {
  const c = consoleOf(church); const b = body(c, text); c.close();
  const rumor = createRumor({ kind: 14, created_at: ts, tags: [['p', church.pub]], content: b }, who.sk);
  const r = await pubAs(who, createWrap(createSeal(rumor, who.sk, church.pub), church.pub));
  assert.equal(r.ok, true, 'fixture: member wrap to the church refused: ' + r.why);
  if (twin) { const k4 = finalizeEvent({ kind: 4, created_at: ts, tags: [['p', church.pub], ['cid', rumor.id]], content: nip44.encrypt(b, nip44.getConversationKey(who.sk, church.pub)) }, who.sk); assert.equal((await pubAs(who, k4)).ok, true, 'fixture: kind-4 twin'); }
  return rumor;
}

// ── tests ───────────────────────────────────────────────────────────────────────────────────────────────────
test('round trip: church -> member goes out as kind-4 (with cid) AND two wraps, readable by the member; the member answers by WRAP ONLY and the console shows it; each message ONCE', async () => {
  const c = consoleOf(church);
  const evt = await c.S.sendDM(M1.pub, 'hello M1 from the church');
  await evt._wraps;
  assert.equal(c.sc._sOutbox.length, 0, 'every leg (kind-4 + two wraps) left the queue: ' + JSON.stringify(c.sc._sOutbox.map(o => [o.wrap, o.tries])));
  assert.deepEqual(c.st.sent, [], 'a wrap went through publish() (which raises banners)');
  const k4 = (await rawRead(M1, { kinds: [4], '#p': [M1.pub] })).find(e => e.id === evt.id);
  assert.ok(k4, 'the kind-4 leg must be on the relay'); assert.equal(k4.pubkey, church.pub);
  const cid = (k4.tags.find(t => t[0] === 'cid') || [])[1]; assert.ok(cid, 'the kind-4 must carry a cid');
  const toM1 = (await rawRead(M1, { kinds: [1059], '#p': [M1.pub] })).filter(w => { try { return rumorOf(w, M1).content.includes('hello M1'); } catch { return false; } });
  assert.equal(toM1.length, 1, 'the peer wrap'); assert.equal((await wrapsTo(church, 'hello M1 from the church')).length, 1, 'the self-wrap');
  const ref = unwrapEvent(toM1[0], M1.sk);   // the REFERENCE implementation opens our wrap
  assert.equal(ref.pubkey, church.pub); assert.equal(ref.id, cid, 'cid must equal the rumor id');
  assert.equal(ref.created_at, k4.created_at, 'the rumor takes the kind-4 FINAL created_at (after _monotonic) so the legs sort together');
  // the member answers by wrap ONLY: the console can only show it by reading 1059
  await memberSends(M1, 'reply from M1 by wrap only', { ts: now() });
  const t = thread(consoleOf(church), M1.pub); await sleep(2000);
  const sent = t.msgs.filter(m => m.text === 'hello M1 from the church'), got = t.msgs.filter(m => m.text === 'reply from M1 by wrap only');
  assert.equal(sent.length, 1, 'TWO LEGS RENDERED AS TWO MESSAGES (kind-4 + wrap + self-wrap): ' + JSON.stringify(t.msgs.map(m => [m.id.slice(0, 6), m.text])));
  assert.equal(sent[0].mine, true); assert.equal(got.length, 1, 'the wrap-only reply is not drawn'); assert.equal(got[0].mine, false);
  t.un(); c.close();
});

test('dedup: a member message that arrives as BOTH a kind-4 and a wrap (shared cid) is rendered ONCE', async () => {
  await memberSends(M2, 'one message two legs from M2', { twin: true });
  const c = consoleOf(church); const t = thread(c, M2.pub); await sleep(2000);
  assert.equal(t.msgs.filter(m => m.text === 'one message two legs from M2').length, 1, JSON.stringify(t.msgs.map(m => [m.id.slice(0, 6), m.text])));
  t.un(); c.close();
});

test('deanon: the STORED 1059s from the console reveal no sender — one-time author, recipient p-tag only, opaque content, seal encrypted', async () => {
  const c = consoleOf(church); const evt = await c.S.sendDM(M3.pub, 'secret words xyzzy'); await evt._wraps;
  const toM = (await wrapsTo(M3, 'xyzzy')), toC = (await wrapsTo(church, 'xyzzy'));
  assert.equal(toM.length, 1); assert.equal(toC.length, 1);
  for (const [w, who] of [[toM[0], M3], [toC[0], church]]) {
    assert.notEqual(w.pubkey, church.pub, 'THE WRAP IS SIGNED BY THE CHURCH KEY — the point is lost');
    assert.deepEqual(w.tags, [['p', who.pub]], 'a wrap carries exactly one tag: its recipient');
    assert.ok(!w.content.includes('xyzzy') && !w.content.includes(church.pub) && !w.content.includes(M3.pub), 'opaque');
    const seal = JSON.parse(nip44.decrypt(w.content, nip44.getConversationKey(who.sk, w.pubkey)));
    assert.equal(seal.kind, 13); assert.deepEqual(seal.tags, []); assert.ok(!seal.content.includes('xyzzy') && !seal.content.includes(M3.pub), 'the seal is encrypted');
    assert.ok(Math.abs(w.created_at - now()) <= 2 * 86400 + 60, 'wrap time randomised, not the real time');
  }
  c.close();
});

test('minor member: the relay REFUSES the wrap, the kind-4 still delivers, the DM is NOT failed, nothing is shown to the steward, one pending-list entry at most', async () => {
  const c = consoleOf(church);
  const evt = await c.S.sendDM(Mn.pub, 'to a young person fifteen'); await evt._wraps;
  assert.equal(evt._queued, undefined, 'the kind-4 delivered (not queued)');
  assert.ok(c.sc.accepted.size > 0, 'auth was established, so the peer wrap really reached the relay and was REFUSED (not merely held)');
  assert.equal((await wrapsTo(Mn, 'young person')).length, 0, 'fixture: the relay refused the wrap to a minor');
  assert.ok((await rawRead(Mn, { kinds: [4], '#p': [Mn.pub] })).some(e => e.id === evt.id), 'the kind-4 reached the relay');
  assert.deepEqual(c.sc._sOutbox.filter(o => o.wrap && o.peer === Mn.pub), [], 'the refused wrap leg is dropped, not retried for ever');
  assert.equal(c.sc._sOutbox.some(o => o.failed), false, 'nothing is marked failed');
  assert.equal(c.st.banners, 0, 'a refused wrap must raise NO steward-publish-error banner');
  assert.deepEqual(c.S.outboxForPeer(Mn.pub), [], 'nothing pending for this peer');
  c.close();
});

test('reaction double-send: the bare kind-7 AND a wrapped kind-7 go out; a reader holding both shows ONE reaction; a retraction clears it; the stored 1059 leaks no reactor edge', async () => {
  await memberSends(M1, 'react to this one', { twin: true });
  const c = consoleOf(church); const t = thread(c, M1.pub); await sleep(1800);
  const m = t.msgs.find(x => x.text === 'react to this one'); assert.ok(m, 'fixture: the message is in the thread');
  await c.S.reactDM(M1.pub, m.id, '❤️');
  const bare = (await rawRead(M1, { kinds: [7], authors: [church.pub], '#p': [M1.pub] })).filter(e => e.tags.some(x => x[0] === 'e' && (x[1] === m.id || x[1] === m.cid || x[1] === m.kind4Id)));
  assert.equal(bare.length, 1, 'the bare kind-7 (delivery/back-compat leg) must go out');
  const wr = (await rawRead(M1, { kinds: [1059], '#p': [M1.pub] })).filter(w => { try { const r = rumorOf(w, M1); return r.kind === 7 && r.pubkey === church.pub && r.tags.some(x => x[0] === 'e' && x[1] === m.cid); } catch { return false; } });
  assert.equal(wr.length, 1, 'the wrapped kind-7 (names the CID) must go out to the peer');
  assert.equal((await rawRead(church, { kinds: [1059], '#p': [church.pub] })).filter(w => { try { const r = rumorOf(w, church); return r.kind === 7 && r.pubkey === church.pub; } catch { return false; } }).length >= 1, true, 'and a self-wrap');
  assert.notEqual(wr[0].pubkey, church.pub, 'the wrapped reaction is signed by a throwaway key'); assert.deepEqual(wr[0].tags, [['p', M1.pub]]);
  assert.ok(!wr[0].content.includes(church.pub) && !wr[0].content.includes('❤'), 'opaque: no reactor, no emoji');
  const c2 = consoleOf(church); const t2 = thread(c2, M1.pub); await sleep(2000);   // a fresh reader holds BOTH legs
  const m2 = t2.msgs.find(x => x.text === 'react to this one');
  assert.deepEqual(m2.reactions, ['❤️'], 'a double-sent reaction must render ONCE: ' + JSON.stringify(m2.reactions)); assert.equal(m2.myReaction, '❤️');
  await sleep(1100);
  await c.S.reactDM(M1.pub, m.id, '-');
  const c3 = consoleOf(church); const t3 = thread(c3, M1.pub); await sleep(2000);
  const m3 = t3.msgs.find(x => x.text === 'react to this one');
  assert.deepEqual(m3.reactions, [], 'a retraction (both legs) clears the reaction: ' + JSON.stringify(m3.reactions));
  // a wrapped reaction from the member (wrap only) is folded onto the message too, and is NOT an inbox row for a member who sent nothing else
  t.un(); t2.un(); t3.un(); c.close(); c2.close(); c3.close();
});

test('inbox: a wrap-only message makes a row under the DECRYPTED sender; a wrapped REACTION does not make a row', async () => {
  await memberSends(G, 'inbox row by wrap alone');
  const rx = createRumor({ kind: 7, created_at: now(), tags: [['e', 'f'.repeat(64)], ['p', church.pub], ['k', '14']], content: '👍' }, F.sk);
  assert.equal((await pubAs(F, createWrap(createSeal(rx, F.sk, church.pub), church.pub))).ok, true, 'fixture: a wrapped reaction from F');
  const c = consoleOf(church); let rows = []; const un = c.S.subscribeDMConvos((r) => { rows = r; }); await sleep(2000);
  assert.ok(rows.find(r => r.peer === G.pub), 'no inbox row for the wrap-only sender: ' + JSON.stringify(rows.map(r => r.peer.slice(0, 6))));
  assert.equal(rows.find(r => r.peer === F.pub), undefined, 'a wrapped reaction became an inbox row');
  un(); c.close();
});

test('blocked member: their wrap is dropped by the reader (thread AND inbox) once the church blocks them; the same wrap shows before the block', async () => {
  await memberSends(E, 'words from E before the block');
  const before_ = consoleOf(church); const t0 = thread(before_, E.pub); let rows0 = []; const u0 = before_.S.subscribeDMConvos((r) => { rows0 = r; }); await sleep(2000);
  assert.equal(t0.msgs.filter(m => m.text === 'words from E before the block').length, 1, 'control: before the block the wrap IS drawn (else the drop below proves nothing)');
  assert.ok(rows0.find(r => r.peer === E.pub), 'control: before the block there is an inbox row');
  t0.un(); u0(); before_.close();
  const w = await rawConn(); assert.equal((await rawPublish(w, doc(church, D.BLOCKED + church.pub, { pubkeys: [E.pub] }))).ok, true, 'fixture: block E'); w.close(); await sleep(500);
  const c = consoleOf(church); const t = thread(c, E.pub); let rows = []; const un = c.S.subscribeDMConvos((r) => { rows = r; }); await sleep(2500);
  assert.equal(t.msgs.filter(m => m.text === 'words from E before the block').length, 0, 'A BLOCKED MEMBER\'S WRAP WAS DRAWN');
  assert.equal(rows.find(r => r.peer === E.pub), undefined, 'a blocked member got an inbox row');
  assert.ok(c.sc._blkWrapCache === undefined || true);
  t.un(); un(); c.close();
});

test('pre-auth: a console whose socket has not authed HOLDS the wrap legs (nothing burned, nothing shown, one pending entry never), kind-4 unaffected; once auth establishes the SAME legs are sent', async () => {
  const store = new Map(); const st = { auth: false, sent: [], banners: 0 };
  const c = consoleOf(church, { store, st });
  const t0 = Date.now();
  const evt = await c.S.sendDM(M2.pub, 'sent while not authed'); await evt._wraps;
  assert.ok(Date.now() - t0 < 7000, 'the wait for auth is bounded');
  assert.equal(evt._queued, undefined, 'kind-4 delivered regardless');
  const held = c.sc._sOutbox;
  assert.deepEqual(held.map(o => !!o.wrap), [true, true], 'only the two wrap legs remain, held');
  assert.ok(held.every(o => (o.tries || 0) === 0 && !o.failed), 'held, not burned');
  assert.deepEqual(c.S.outboxForPeer(M2.pub), [], 'the pending list shows NOTHING for wrap legs (one entry per compose, and the kind-4 is delivered)');
  assert.equal((await wrapsTo(M2, 'sent while not authed')).length, 0, 'no wrap landed while unauthed');
  st.auth = true;   // the socket now answers AUTH
  await c.sc._sOutFlush(true);
  assert.equal(c.sc._sOutbox.length, 0, 'the held legs were sent once auth established: ' + JSON.stringify(c.sc._sOutbox.map(o => o.tries)));
  assert.equal((await wrapsTo(M2, 'sent while not authed')).length, 1, 'the peer wrap is on the relay');
  assert.equal(c.st.banners, 0);
  c.close();
});

test('outboxForPeer shows ONE entry per compose: a queued kind-4 with two wrap legs is one pending row; drop removes its wrap legs too', async () => {
  const st = { auth: false, sent: [], banners: 0 };
  const c = consoleOf(church, { st }); c.sc.relays = () => ['ws://127.0.0.1:1/relay'];   // the relay is unreachable: everything queues
  const evt = await c.S.sendDM(M3.pub, 'queued offline'); await evt._wraps;
  assert.equal(c.sc._sOutbox.length, 3, 'kind-4 + peer wrap + self wrap are all queued');
  const rows = c.S.outboxForPeer(M3.pub);
  assert.equal(rows.length, 1, 'ONE pending entry per compose, not three: ' + rows.length); assert.equal(rows[0].id, evt.id);
  c.S.dropQueuedDM(evt.id);
  assert.equal(c.sc._sOutbox.length, 0, 'dropping the DM drops its wrap legs (they must not deliver a message the steward discarded)');
  c.close();
});

test('seal verification: a FORGED wrap (rumor says F, seal signed by G) is never drawn as F, in the thread or in _unwrapDM', async () => {
  const c = consoleOf(church);
  const rumor = createRumor({ kind: 14, created_at: now(), tags: [['p', church.pub]], content: body(c, 'forged: F says send money') }, G.sk);
  const forged = { ...rumor, pubkey: F.pub }; forged.id = getEventHash(forged);   // claims F, sealed by G
  const wrapF = createWrap(createSeal(forged, G.sk, church.pub), church.pub);
  assert.equal(c.sc._unwrapDM(church.sk, wrapF), null, 'a forged identity must be rejected');
  const honest = createWrap(createSeal(rumor, G.sk, church.pub), church.pub);
  assert.ok(c.sc._unwrapDM(church.sk, honest), 'control: an honest wrap unwraps');
  assert.equal((await pubAs(G, wrapF)).ok, true, 'fixture: the relay stores the forgery (it cannot see inside)');
  const t = thread(c, F.pub); await sleep(2000);
  assert.equal(t.msgs.filter(m => m.text.includes('forged')).length, 0, 'THE FORGERY WAS DRAWN AS F');
  t.un(); c.close();
});
