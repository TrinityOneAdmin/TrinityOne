// NIP-17 GIFT-WRAPPED DMs, NOTIFICATIONS + BLOCKED-WRAP DROP (chunk 5, plan §3b — with ONE CORRECTION to the plan).
//   Run: node --test --test-concurrency=1 scripts/nip17-giftwrap-notify.test.mjs
//
// CORRECTION. §3b said the background reader could rely on the relay read gate (dmBlockedBetween) to withhold a blocked pair's
// wraps. It cannot: a 1059 hides its sender, so canRead has no sender to test. A block on a wrap is enforceable only at the
// WRITE gate (R1, honest path) and CLIENT-SIDE after unwrap, where the real sender is recovered from the seal. This file pins
// the client-side half in BOTH readers (background selectCountable; foreground _wrapSenderAllowed in subscribeThread/DMs).
//
// What runs is shipped code: maybePushMessage and wrapRecipientHex lifted from scripts/gateway.mjs; selectCountable lifted from
// plugins/trinity-directpush/js/bg-entry.js; subscribeThread / subscribeDMs / _unwrapDM / _wrapSenderAllowed lifted from
// vendor/fellowship.js (bundle names) and run against a REAL relay, with REAL nostr-tools crypto.
// NOT covered here (device only): the background WebView actually executing, real push delivery to a phone.
//
// Users of the shared code touched (rule 2): maybePushMessage — ONE call site, gateway.mjs store path (after the R1 write gate +
// rate limit); also push-does-not-name-adult-rooms.test.mjs and a-cancelled-event-...test.mjs lift it. The bg reader's filter
// block — only __dpStart, and four tests that slice it (updated: they now also lift selectCountable). subscribeThread /
// subscribeDMs — DMThread (app/screens-chat.jsx) and the inbox in app/app.jsx.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { build } from 'esbuild';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, getEventHash } from 'nostr-tools/pure';
import { createRumor, createSeal, createWrap } from 'nostr-tools/nip59';
import * as nip44 from 'nostr-tools/nip44';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';
import { D } from './trinity-doc-types.mjs';
import { fnBody } from './test-slice.mjs';

const PORT = 23553;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const ROOT = new URL('..', import.meta.url).pathname;
const GW = readFileSync(new URL('../scripts/gateway.mjs', import.meta.url), 'utf8');
const BG = readFileSync(new URL('../plugins/trinity-directpush/js/bg-entry.js', import.meta.url), 'utf8');
const BUNDLE = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const key = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const church = key(), A = key(), B = key(), C = key();

// ── relay push: maybePushMessage lifted from the gateway ────────────────────────────────────────────────
function pushRelay(src = GW, wrapPush = true) {
  const sent = [];
  const scope = { WRAP_PUSH: wrapPush, toHexPub: (x) => String(x).toLowerCase(), pushTo: (who, payload, cat) => sent.push({ who, payload, cat }), gidOf: () => '', BROADCAST: new Set(), npubEncode };
  const names = Object.keys(scope);
  const fn = new Function(...names, fnBody(src, 'function wrapRecipientHex(', 'wrapRecipientHex') + '\n' + fnBody(src, 'function maybePushMessage(', 'maybePushMessage') + '\nreturn maybePushMessage;')(...names.map(k => scope[k]));
  return { fn, sent };
}
const wrapTo = (to) => createWrap(createSeal(createRumor({ kind: 14, content: 'x', tags: [['p', to]] }, A.sk), A.sk, to), to);
const kind4 = (from, to) => finalizeEvent({ kind: 4, created_at: now(), tags: [['p', to]], content: 'c' }, from.sk);

test('relay push: a stored 1059 pushes a GENERIC notice to the p-tag recipient — no sender, no dm= deep link, no sender-derived tag', () => {
  const r = pushRelay(); const w = wrapTo(B.pub);
  r.fn(w, A.pub);   // authed as A (the real sender); recipient is B
  assert.equal(r.sent.length, 1);
  const { who, payload, cat } = r.sent[0];
  assert.equal(who, B.pub); assert.equal(cat, 'dm');
  assert.equal(payload.body, 'You have a new direct message');
  assert.equal(payload.url, '/?tab=chat');
  const blob = JSON.stringify(payload);
  for (const leak of [w.pubkey, w.pubkey.slice(0, 8), A.pub, A.pub.slice(0, 8), 'dm=']) assert.ok(!blob.includes(leak), 'push payload leaks ' + leak);
});
test('relay push: the sender\'s OWN self-copy wrap (authed publisher === recipient) never rings the sender; an unauthed publish still notifies', () => {
  const r = pushRelay();
  r.fn(wrapTo(A.pub), A.pub);
  assert.equal(r.sent.length, 0, 'self-copy pushed to the sender');
  r.fn(wrapTo(B.pub), null);
  assert.equal(r.sent.length, 1, 'fail toward notify when the publisher is not authed');
});
test('relay push, FLAG OFF (the Phase 1 default): a stored 1059 produces NO push while its kind-4 twin pushes once — never two notifications', () => {
  assert.match(GW, /const WRAP_PUSH = process\.env\.RELAY_WRAP_PUSH === '1';/, 'the default must be off unless RELAY_WRAP_PUSH=1');
  const r = pushRelay(GW, false);
  r.fn(wrapTo(B.pub), A.pub); r.fn(kind4(A, B.pub), A.pub);
  assert.equal(r.sent.length, 1, 'double notification: ' + JSON.stringify(r.sent.map(s => s.payload.tag)));
  assert.equal(r.sent[0].payload.url, '/?tab=chat&dm=' + A.pub, 'the one push is the kind-4 one');
});
test('relay push, FLAG ON: the 1059 pushes the generic sender-free notice and the self-copy is still suppressed', () => {
  const r = pushRelay(GW, true);
  r.fn(wrapTo(B.pub), A.pub); r.fn(wrapTo(A.pub), A.pub);
  assert.equal(r.sent.length, 1); assert.equal(r.sent[0].who, B.pub); assert.equal(r.sent[0].payload.url, '/?tab=chat');
});
test('relay push: a kind-4 still produces its existing push (deep link + tag unchanged)', () => {
  const r = pushRelay(); const e = kind4(A, B.pub);
  r.fn(e, A.pub);
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].payload.url, '/?tab=chat&dm=' + A.pub);
  assert.equal(r.sent[0].payload.tag, 'dm-' + A.pub.slice(0, 8));
});
test('SABOTAGE relay push: delete the 1059 branch, or the self-copy guard, and the tests above go red', () => {
  const fnSrc = fnBody(GW, 'function maybePushMessage(', 'maybePushMessage');
  const i1 = fnSrc.indexOf('if (evt.kind === 1059) {'); assert.equal(fnSrc.lastIndexOf('if (evt.kind === 1059) {'), i1); assert.ok(i1 > 0);
  const noBranch = GW.replace(fnSrc, fnSrc.replace('if (evt.kind === 1059) {', 'if (false) {'));
  assert.notEqual(noBranch, GW);
  const a = pushRelay(noBranch); a.fn(wrapTo(B.pub), A.pub);
  assert.equal(a.sent.length, 0, 'sabotaged: the wrap should no longer push (test would catch it)');
  const gate = 'if (!WRAP_PUSH) return;'; assert.equal(fnSrc.split(gate).length, 2);
  const noGate = GW.replace(fnSrc, fnSrc.replace(gate, ''));
  const c = pushRelay(noGate, false); c.fn(wrapTo(B.pub), A.pub); c.fn(kind4(A, B.pub), A.pub);
  assert.equal(c.sent.length, 2, 'sabotaged: without the gate a message pushes twice (the flag-off test would catch it)');
  const g = 'if (authedHex && String(authedHex).toLowerCase() === target) return;'; assert.equal(fnSrc.split(g).length, 2);
  const noGuard = GW.replace(fnSrc, fnSrc.replace(g, ''));
  const b = pushRelay(noGuard); b.fn(wrapTo(A.pub), A.pub);
  assert.equal(b.sent.length, 1, 'sabotaged: self-copy now pushes (the guard test would catch it)');
});
test('relay push: the gateway call site hands the push the connection\'s NIP-42 identity (after the write gates)', () => {
  const m = GW.match(/\n(\s*)maybePushMessage\(evt, ws\._auth\);/); assert.ok(m, 'call site lost its authed argument');
  assert.ok(GW.indexOf("'blocked: not a member or not permitted for this group'") < GW.indexOf(m[0]) && GW.indexOf('gift-wrap rate limit') < GW.indexOf(m[0]), 'push must come after the write gates');
});

// ── background reader: selectCountable lifted ───────────────────────────────────────────────────────────
const selectCountable = new Function('DM_KIND', 'WRAP_KIND', fnBody(BG, 'function selectCountable(', 'selectCountable') + '\nreturn selectCountable;')(4, 1059);
const unwrapAs = (who) => (w) => { try { const seal = JSON.parse(nip44.decrypt(w.content, nip44.getConversationKey(who.sk, w.pubkey)));
  if (!verifyEvent(seal) || seal.kind !== 13) return null;
  const rumor = JSON.parse(nip44.decrypt(seal.content, nip44.getConversationKey(who.sk, seal.pubkey)));
  if (rumor.pubkey !== seal.pubkey || getEventHash(rumor) !== rumor.id) return null; return { rumor, seal }; } catch { return null; } };
const mkRumor = (from, to, text, ts = now() - 100) => createRumor({ kind: 14, created_at: ts, content: text, tags: [['p', to]] }, from.sk);
const wrapOf = (from, to, rumor) => createWrap(createSeal(rumor, from.sk, to), to);
const kind4Of = (from, to, cid, text = 'enc') => finalizeEvent({ kind: 4, created_at: now() - 90, tags: [['p', to], ...(cid ? [['cid', cid]] : [])], content: text }, from.sk);

test('bg dedup: ONE message arriving as kind-4 (cid tag) + 1059 counts ONCE, in either arrival order; two messages count twice', () => {
  const r1 = mkRumor(A, B.pub, 'hi'), r2 = mkRumor(A, B.pub, 'second');
  const k = kind4Of(A, B.pub, r1.id), w = wrapOf(A, B.pub, r1);
  for (const evs of [[k, w], [w, k]]) {
    const out = selectCountable(evs, new Set(), unwrapAs(B), B.pub);
    assert.equal(out.evs.length, 1, 'double counted'); assert.equal(out.stats.deduped, 1);
  }
  assert.equal(selectCountable([k, w, wrapOf(A, B.pub, r2)], new Set(), unwrapAs(B), B.pub).evs.length, 2);
  assert.equal(selectCountable([kind4Of(A, B.pub, null, 'e1'), kind4Of(A, B.pub, null, 'e2')], new Set(), unwrapAs(B), B.pub).evs.length, 2, 'cid-less kind-4s are distinct messages');
  const one = selectCountable([w], new Set(), unwrapAs(B), B.pub).evs[0];
  assert.equal(one.pubkey, A.pub, 'sender is the unwrapped seal author, not the random wrap key'); assert.equal(one.created_at, r1.created_at, 'time is the rumor time');
});
test('bg blocked drop: a 1059 whose UNWRAPPED sender is blocked is not counted; others are; unparseable blocklist fails closed', () => {
  const wa = wrapOf(A, B.pub, mkRumor(A, B.pub, 'from blocked')), wc = wrapOf(C, B.pub, mkRumor(C, B.pub, 'from ok'));
  assert.notEqual(wa.pubkey, A.pub, 'precondition: the wrap itself is signed by a random key, so an e.pubkey check could never see A');
  const out = selectCountable([wa, wc], new Set([A.pub]), unwrapAs(B), B.pub);
  assert.deepEqual(out.evs.map(e => e.pubkey), [C.pub]); assert.equal(out.stats.droppedBlocked, 1);
  assert.equal(selectCountable([wa, wc], new Set([A.pub.toUpperCase().toLowerCase()]), unwrapAs(B), B.pub).evs.length, 1);
  const closed = selectCountable([wa, wc, kind4Of(C, B.pub, 'x')], null, unwrapAs(B), B.pub);
  assert.equal(closed.evs.length, 0, 'null blocklist must fail closed'); assert.equal(closed.stats.droppedBlocked, 3);
});
test('bg: undecryptable / forged / own self-copy / wrapped reaction wraps never count', () => {
  const stranger = wrapOf(A, C.pub, mkRumor(A, C.pub, 'for C'));   // wrapped to C, B cannot open it
  const own = wrapOf(B, B.pub, mkRumor(B, B.pub, 'my copy'));
  const rx = wrapOf(A, B.pub, createRumor({ kind: 7, content: '👍', tags: [['e', 'x'], ['p', B.pub]] }, A.sk));
  const out = selectCountable([stranger, own, rx], new Set(), unwrapAs(B), B.pub);
  assert.equal(out.evs.length, 0); assert.equal(out.stats.wrapsUndecryptable, 1); assert.equal(out.stats.wrapsNotAMessage, 2);
  assert.equal(selectCountable([stranger], new Set(), () => { throw new Error('boom'); }, B.pub).evs.length, 0, 'a throwing unwrap is a drop, not a crash');
});
test('SABOTAGE bg: remove the blocked check or the cid dedup from selectCountable and the tests above would fail', () => {
  const src = fnBody(BG, 'function selectCountable(', 'selectCountable');
  const blk = "if (bl.has(String(item.pubkey || '').toLowerCase())) { stats.droppedBlocked++; continue; }"; assert.equal(src.split(blk).length, 2);
  const dd = "if (keys.has(k)) { stats.deduped++; continue; }"; assert.equal(src.split(dd).length, 2);
  const mk = (s) => new Function('DM_KIND', 'WRAP_KIND', s + '\nreturn selectCountable;')(4, 1059);
  const wa = wrapOf(A, B.pub, mkRumor(A, B.pub, 'x')), r = mkRumor(A, B.pub, 'y');
  assert.equal(mk(src.replace(blk, ''))([wa], new Set([A.pub]), unwrapAs(B), B.pub).evs.length, 1, 'sabotage must let a blocked wrap through');
  assert.equal(mk(src.replace(dd, ''))([kind4Of(A, B.pub, r.id), wrapOf(A, B.pub, r)], new Set(), unwrapAs(B), B.pub).evs.length, 2, 'sabotage must double count');
});
test('bg point of use (built bundle text, which dead-code-eliminates): the shipped __dpStart REQs kind 1059 and routes what it collects through selectCountable', async () => {
  const r = await build({ entryPoints: [join(ROOT, 'plugins/trinity-directpush/js/bg-entry.js')], bundle: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none',
    minifySyntax: true, define: { DP_DEBUG: 'false' }, nodePaths: [join(ROOT, 'node_modules')], logLevel: 'silent' });
  const js = r.outputFiles[0].text;
  const start = js.indexOf('window.__dpStart = async function'); assert.ok(start > 0);
  const body = js.slice(start);
  assert.match(body, /kinds: \[WRAP_KIND\], "#p": \[pub\d*\]/, 'the REQ must ask for gift wraps');
  assert.match(body, /selectCountable\(\[\.\.\.seen\.values\(\)\]/, 'collected events must pass through selectCountable');
});

// ── foreground: a synced blocked-pair wrap is not rendered ──────────────────────────────────────────────
let relay = null, dataDir = null;
const doc = (who, d, content) => finalizeEvent({ kind: 30078, created_at: now(), content: JSON.stringify(content), tags: [['d', d], ['t', 'trinityone']] }, who.sk);
const rawConn = () => new Promise((res, rej) => { const s = new WebSocket(WS_URL, { headers: { Host: `127.0.0.1:${PORT}` } }); s.on('open', () => res(s)); s.on('error', rej); });
const rawPublish = (s, e) => new Promise((res) => {
  const on = (m) => { const a = JSON.parse(m); if (a[0] === 'OK' && a[1] === e.id) { s.off('message', on); res({ ok: a[2], why: a[3] || '' }); } };
  s.on('message', on); s.send(JSON.stringify(['EVENT', e])); setTimeout(() => { s.off('message', on); res({ ok: null, why: 'no answer' }); }, 8000);
});
// publish as `who` with NIP-42 answered, so the relay's write gates see the real identity (the honest path)
async function publishAs(who, evt) {
  const s = await rawConn();
  s.on('message', (d) => { const m = JSON.parse(d); if (m[0] === 'AUTH') s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', WS_URL], ['challenge', m[1]]], content: '' }, who.sk)])); });
  s.send(JSON.stringify(['REQ', 'au', { kinds: [1059], '#p': [who.pub], limit: 1 }]));   // a wrap REQ is what draws the relay's challenge (as _awaitWrapAuth does)
  await sleep(700); const r = await rawPublish(s, evt); s.close(); return r;
}
before(async () => {
  await requireFreePort(PORT, 'nip17-giftwrap-notify.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-nip17n-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(church.pub) } });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(150); }
  const w = await rawConn();
  for (const who of [A, B, C]) assert.equal((await rawPublish(w, doc(who, D.MEMBER + church.pub, { joined: now() }))).ok, true, 'fixture: member join');
  assert.equal((await rawPublish(w, doc(church, D.JOINPOLICY + church.pub, { approval: false }))).ok, true, 'fixture: join policy');
  w.close(); await sleep(600);
});
after(async () => { try { relay && relay.kill('SIGKILL'); } catch {} await sleep(200); try { dataDir && rmSync(dataDir, { recursive: true, force: true }); } catch {} });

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
function phone(who, { bundle = BUNDLE } = {}) {
  const socks = new Map(), subs = new Map(), _auths = new Map();
  const sc = { sk: who.sk, pub: who.pub, _dmSeenCalls: [], console: { warn() {} } };
  const conn = (url) => {
    if (socks.has(url)) return socks.get(url);
    const s = new WebSocket(url, { headers: { Host: `127.0.0.1:${PORT}` } });
    const e = { ws: s, ready: new Promise((res, rej) => { s.on('open', res); s.on('error', rej); }) };
    s.on('message', (d) => { const m = JSON.parse(d);
      if (m[0] === 'EVENT') { const h = subs.get(m[1]); h && h.onevent && h.onevent(m[2]); }
      else if (m[0] === 'EOSE') { const h = subs.get(m[1]); h && h.oneose && h.oneose(); }
      else if (m[0] === 'AUTH') s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', url], ['challenge', m[1]]], content: '' }, who.sk)])); });
    socks.set(url, e); return e;
  };
  let n = 0;
  const subscribeMany = (rels, filters, h) => { const ids = rels.map((u) => { const id = 's' + (++n) + Math.random().toString(36).slice(2, 5); subs.set(id, h); const c = conn(u); c.ready.then(() => c.ws.send(JSON.stringify(['REQ', id, ...filters]))); return [id, c]; });
    return { close() { for (const [id, c] of ids) { subs.delete(id); try { c.ws.send(JSON.stringify(['CLOSE', id])); } catch {} } } }; };
  // querySync: a one-shot read that resolves on EOSE (after the AUTH replay window)
  const querySync = (rels, filters) => new Promise((res) => { const out = []; let t = null;
    const sub = subscribeMany(rels, filters, { onevent: (e) => out.push(e), oneose: () => { clearTimeout(t); t = setTimeout(() => { sub.close(); res(out); }, 500); } });
    setTimeout(() => { try { sub.close(); } catch {} res(out); }, 5000); });
  sc.pool = { subscribeMany, querySync };
  sc.dmReadRelays = () => [WS_URL]; sc.churchRelays = () => [WS_URL]; sc.BLOCKED_DOC = 'trinityone/blocked:';
  sc._coalesce = (fn) => { const f = () => fn(); f.cancel = () => {}; return f; };
  sc.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  sc.DM_DELETED_KEY = 'trinityone.dm.deleted'; sc.DM_DELETED_MAX = 3000; sc._dmDeleted = null; sc._dmDeletedFor = null; sc._dmIndex = new Map(); sc._dmPlain = new Map();
  sc._dmDecrypt = async (k, p, c) => nip44.decrypt(c, nip44.getConversationKey(k, p));
  sc._blkCache = null;
  const unwrapSrc = fnBody(bundle, 'function _unwrapDM(mySk, wrap) {', '_unwrapDM');
  sc[one(/!(\w+)\(wrap\)/, unwrapSrc, 'verifyEvent')] = verifyEvent;
  sc[one(/JSON\.parse\((\w+)\(wrap\.content/, unwrapSrc, 'nip44 decrypt')] = nip44.decrypt;
  sc[one(/\(wrap\.content, (\w+)\(/, unwrapSrc, 'getConversationKey')] = nip44.getConversationKey;
  sc[one(/(\w+)\(rumor\)/, unwrapSrc, 'getEventHash')] = getEventHash;
  const F = {}; sc.window = { Fellowship: F, addEventListener() {} };
  const set = (name, src) => { sc[name] = lift(src, sc); return sc[name]; };
  set('_unwrapDM', fnSrc('function _unwrapDM(mySk, wrap) {', '_unwrapDM'));
  set('_dmIdxNote', fnSrc('function _dmIdxNote(cid, kind4Id) {', '_dmIdxNote')); set('_dmDeletedSet', fnSrc('function _dmDeletedSet() {', '_dmDeletedSet')); set('_dmDeletedHas', fnSrc('function _dmDeletedHas() {', '_dmDeletedHas'));
  set('_blockedSenderSet', fnSrc('async function _blockedSenderSet(cp) {', '_blockedSenderSet')); set('_wrapSenderAllowed', fnSrc('async function _wrapSenderAllowed(senderHex) {', '_wrapSenderAllowed'));
  F.churchPub = church.pub;
  F._unwrapDM = (w) => sc._unwrapDM(sc.sk, w); F._dmSeen = (e) => sc._dmSeenCalls.push(e.created_at);
  F._dmWrap = lift(fnSrc('_dmWrap(text, replyTo, meta) {', '_dmWrap'), sc); F._dmUnwrap = lift(fnSrc('_dmUnwrap(body) {', '_dmUnwrap'), sc);
  F.subscribeThread = lift(fnSrc('subscribeThread(peerPub, onMsg) {', 'subscribeThread'), sc);
  F.subscribeDMs = lift(fnSrc('subscribeDMs(onConvos) {', 'subscribeDMs'), sc);
  return { sc, F, close() { for (const e of socks.values()) try { e.ws.close(); } catch {} } };
}
const sendWrap = async (from, to, text) => {
  const rumor = createRumor({ kind: 14, created_at: now() - 50, tags: [['p', to.pub]], content: text }, from.sk);
  const r = await publishAs(from, createWrap(createSeal(rumor, from.sk, to.pub), to.pub)); assert.equal(r.ok, true, 'fixture wrap refused: ' + r.why); return rumor;
};

test('foreground: BEFORE the block B renders A\'s wrap (rig control); AFTER the church blocks A, the already-synced wrap is NOT rendered in subscribeThread or subscribeDMs, and C is unaffected', async () => {
  await sendWrap(A, B, 'synced-before-block'); await sendWrap(C, B, 'from-c-ok');
  // control: the harness and relay really deliver and render a wrap while A is not blocked
  const b0 = phone(B); const m0 = []; const un0 = b0.F.subscribeThread(A.pub, (m) => m0.push(m)); await sleep(1800);
  assert.ok(m0.some(m => m.content === 'synced-before-block'), 'control: unblocked wrap must render (else this test is vacuous): ' + JSON.stringify(m0));
  un0(); b0.close();
  // the church blocks A. (Publishing A's wrap AFTER this is refused by the write gate — the honest path; this models sync/import.)
  const rb = await publishAs(church, doc(church, D.BLOCKED + church.pub, { pubkeys: [A.pub] })); assert.equal(rb.ok, true, 'fixture: block doc ' + rb.why);
  await sleep(500);
  const b = phone(B); const msgs = []; const un = b.F.subscribeThread(A.pub, (m) => msgs.push(m)); await sleep(2500);
  assert.equal(msgs.filter(m => m.content === 'synced-before-block').length, 0, 'BLOCKED SENDER\'S WRAP RENDERED IN THE THREAD');
  assert.equal(b.sc._dmSeenCalls.length, 0, 'a dropped wrap must not advance the DM-seen cursor');
  const b2 = phone(B); let rows = []; const un2 = b2.F.subscribeDMs((c) => { rows = c; }); await sleep(2500);
  assert.ok(!rows.some(r => r.peer === A.pub), 'BLOCKED SENDER HAS AN INBOX ROW: ' + JSON.stringify(rows));
  assert.ok(rows.some(r => r.peer === C.pub && r.preview === 'from-c-ok'), 'an unblocked sender must still show: ' + JSON.stringify(rows));
  const b3 = phone(B); const m3 = []; const un3 = b3.F.subscribeThread(C.pub, (m) => m3.push(m)); await sleep(1800);
  assert.ok(m3.some(m => m.content === 'from-c-ok'), 'C thread unaffected');
  un(); un2(); un3(); b.close(); b2.close(); b3.close();
});
test('SABOTAGE foreground: with the sender check removed from subscribeThread / subscribeDMs the blocked wrap IS rendered (so the test above bites)', async () => {
  // the bundle may print `!await` or `!(await …)`; find the actual forms and neutralise exactly the two call sites
  const forms = BUNDLE.match(/if \(!\(?await _wrapSenderAllowed\(r\.pubkey\)\)?\) return;/g) || [];
  assert.equal(forms.length, 2, 'expected exactly the two call sites (deliverWrap, handleWrap), found ' + forms.length);
  const sab = BUNDLE.replace(/if \(!\(?await _wrapSenderAllowed\(r\.pubkey\)\)?\) return;/g, '');
  const b = phone(B, { bundle: sab });
  // lift again from the sabotaged bundle
  const sc = b.sc;
  const fnS = (anchor, name) => { const x = fnBody(sab, anchor, name); return '(' + (/^(async )?function\b/.test(x) ? x : x.replace(/^(async )?/, (m) => m + 'function ')) + ')'; };
  b.F.subscribeThread = lift(fnS('subscribeThread(peerPub, onMsg) {', 'subscribeThread'), sc);
  const msgs = []; const un = b.F.subscribeThread(A.pub, (m) => msgs.push(m)); await sleep(2500);
  assert.ok(msgs.some(m => m.content === 'synced-before-block'), 'sabotaged reader should render the blocked wrap');
  un(); b.close();
});
