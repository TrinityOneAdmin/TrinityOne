// NIP-17 GIFT WRAP (kind 1059): THE RELAY'S WRITE AND READ GATES. Adult↔adult only; minors keep to kind-4.
//   Run: node --test scripts/nip17-giftwrap-relay-gates.test.mjs
//
// Spec: docs/design/nip17-giftwrap-PHASE1-plan-2026-12-05.md (C5, R1, R2, §7). Scope: ONLY the relay gates.
// A wrap's author is a random one-time key, so the sender is the CONNECTION's NIP-42 identity (accept(e, ws._auth)).
//
// THE POINT OF USE is a real relay: scripts/gateway.mjs spawned in a fresh data dir, spoken to over NIP-01/42 as a
// phone does. Each refusal below has a CONTROL that is accepted/served on the same relay, so a relay that refuses
// every 1059 (the pre-change behaviour) fails the controls.
//
// Users of the shared code (rule 2): accept() has ONE caller (the websocket EVENT handler, now passing ws._auth);
// canRead() has the live broadcast, the REQ scan and the NIP-42 replay, all through the one function.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';
import { D } from './trinity-doc-types.mjs';

const PORT = 23517;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const key = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };

const church = key(), churchB = key();
const A = key(), B = key(), C = key();   // three adults of church C
const M = key(), M2 = key();             // young people of church C (M2 turns minor only AFTER its wrap is stored)
const E = key();                          // an adult of church C who gets BLOCKED
const X = key();                          // an adult of an UNRELATED church B
const S = key();                          // a stranger: belongs to no church
let relay = null, dataDir = null, w = null;

const doc = (who, d, content, tags = []) => finalizeEvent({
  kind: 30078, created_at: now(), content: typeof content === 'string' ? content : JSON.stringify(content),
  tags: [['d', d], ['t', 'trinityone'], ...tags],
}, who.sk);
// a gift wrap: random one-time author, p-tag = recipient, opaque content
const wrap = (to, text) => finalizeEvent({ kind: 1059, created_at: now() - Math.floor(Math.random() * 1000), content: text, tags: [['p', to.pub]] }, generateSecretKey());
const conn = () => new Promise((res, rej) => { const s = new WebSocket(WS_URL, { headers: { Host: `127.0.0.1:${PORT}` } }); s.on('open', () => res(s)); s.on('error', rej); });
const publish = (s, e) => new Promise((res) => {
  const on = (m) => { const a = JSON.parse(m); if (a[0] === 'OK' && a[1] === e.id) { s.off('message', on); res({ ok: a[2], why: a[3] || '' }); } };
  s.on('message', on); s.send(JSON.stringify(['EVENT', e]));
  setTimeout(() => { s.off('message', on); res({ ok: null, why: 'no answer in 8s' }); }, 8000);
});
// An authed connection, the way a phone gets one: ask for something the relay challenges for, answer the challenge.
// (d=safetycheck: is challenged from the FILTER alone, so nothing needs to be stored first.)
const authed = (who) => new Promise((res, rej) => conn().then((s) => {
  const t = setTimeout(() => rej(new Error('no AUTH challenge / OK within 8s')), 8000);
  s.on('message', (d) => {
    const m = JSON.parse(d);
    if (m[0] === 'AUTH') s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', WS_URL], ['challenge', m[1]]], content: '' }, who.sk)]));
    else if (m[0] === 'OK' && m[2] === true) { clearTimeout(t); res(s); }
  });
  s.send(JSON.stringify(['REQ', 'auth0', { kinds: [30078], '#d': [D.SAFETY + church.pub] }]));
}, rej));
function req(s, sub, filter, who, ms = 1000) {
  return new Promise((res) => {
    const out = [];
    const on = (d) => {
      const m = JSON.parse(d);
      if (m[0] === 'EVENT' && m[1] === sub) out.push(m[2]);
      else if (m[0] === 'AUTH' && who) s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', WS_URL], ['challenge', m[1]]], content: '' }, who.sk)]));
    };
    s.on('message', on); s.send(JSON.stringify(['REQ', sub, filter]));
    setTimeout(() => { s.off('message', on); res(out); }, ms);
  });
}
const readAs = async (who, filter, ms) => { const s = await conn(); try { return await req(s, 'r' + Math.random().toString(36).slice(2, 6), filter, who, ms); } finally { s.close(); } };
const wrapsFor = (who) => readAs(who, { kinds: [1059] });
const texts = (evs) => evs.map(e => e.content).sort();
const pubAs = async (who, e) => { const s = await authed(who); try { return await publish(s, e); } finally { s.close(); } };
const must = async (p, what) => { const r = await p; assert.equal(r.ok, true, `fixture: ${what} was refused (${r.why}) — nothing below would mean anything`); };

before(async () => {
  await requireFreePort(PORT, 'nip17-giftwrap-relay-gates.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-nip17-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], {
    cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: `${npubEncode(church.pub)},${npubEncode(churchB.pub)}` },
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(150); }
  w = await conn();
  for (const who of [A, B, C, M, M2, E]) await must(publish(w, doc(who, D.MEMBER + church.pub, { joined: now() })), 'a member joining church C');
  await must(publish(w, doc(X, D.MEMBER + churchB.pub, { joined: now() })), 'a member joining church B');
  await must(publish(w, doc(church, D.JOINPOLICY + church.pub, { approval: false })), 'the join policy');
  await must(publish(w, doc(church, D.MINORS + church.pub, { pubkeys: [M.pub] })), 'the minors list');
  await sleep(600);
});
after(async () => {
  try { w && w.close(); } catch {}
  try { relay && relay.kill('SIGKILL'); } catch {}
  await sleep(200);
  try { dataDir && rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

// ---- WRITE GATE ------------------------------------------------------------------------------------------------
test('(a) CONTROL: an adult member’s AUTHED connection can publish a wrap to another adult of the same church', async () => {
  const r = await pubAs(A, wrap(B, 'A to B'));
  assert.equal(r.ok, true, 'adult→adult wrap refused (' + r.why + ') — every refusal below would be vacuous');
});

test('(b) a MINOR’s authed connection cannot publish a wrap to anyone', async () => {
  const r = await pubAs(M, wrap(A, 'minor to adult'));
  assert.notEqual(r.ok, true, 'A MINOR PUBLISHED A GIFT WRAP — their DM would bypass the kind-4 safeguarding read gate');
});

test('(c) nobody can publish a wrap whose recipient is a minor — not an adult member, not the church key', async () => {
  const byAdult = await pubAs(A, wrap(M, 'adult to minor'));
  assert.notEqual(byAdult.ok, true, 'AN ADULT PUBLISHED A GIFT WRAP TO A CHILD');
  const byChurch = await pubAs(church, wrap(M, 'church to minor'));
  assert.notEqual(byChurch.ok, true, 'THE CHURCH KEY PUBLISHED A GIFT WRAP TO A CHILD');
});

test('(d) an UNAUTHED connection cannot publish a wrap (even to an adult of a real church)', async () => {
  const s = await conn();
  try { const r = await publish(s, wrap(B, 'anon to B')); assert.notEqual(r.ok, true, 'an unauthenticated connection published a gift wrap'); }
  finally { s.close(); }
});

test('(e) a blocked pair cannot: a member cannot wrap to a person their church blocked', async () => {
  await sleep(1100);
  await must(publish(w, doc(church, D.BLOCKED + church.pub, { pubkeys: [E.pub] })), 'the blocklist');
  await sleep(500);
  const r = await pubAs(A, wrap(E, 'A to blocked'));
  assert.notEqual(r.ok, true, 'a wrap to a blocked member was accepted');
  const ctl = await pubAs(A, wrap(C, 'A to C'));
  assert.equal(ctl.ok, true, 'control: an unblocked adult pair is refused after the block (' + ctl.why + ')');
});

test('a sender outside the recipient’s church, and a recipient no church claims, are refused (fail closed)', async () => {
  assert.notEqual((await pubAs(X, wrap(B, 'other church to B'))).ok, true, 'a member of an UNRELATED church wrapped to B');
  assert.notEqual((await pubAs(S, wrap(B, 'stranger to B'))).ok, true, 'a stranger (no church) wrapped to B');
  assert.notEqual((await pubAs(A, wrap(S, 'A to stranger'))).ok, true, 'a wrap to a recipient no church claims was accepted');
});

// ---- READ GATE -------------------------------------------------------------------------------------------------
test('(f) a wrap is served ONLY to its p-tag recipient — not to a third party, an anonymous reader, or the sender', async () => {
  assert.ok(texts(await wrapsFor(B)).includes('A to B'), 'the RECIPIENT is not served their wrap — the withholds below prove nothing');
  assert.deepEqual(texts(await wrapsFor(C)).filter(t => t === 'A to B'), [], 'A THIRD PARTY WAS SERVED SOMEONE ELSE’S WRAP');
  assert.deepEqual(texts(await wrapsFor(null)).filter(t => t === 'A to B'), [], 'AN ANONYMOUS READER WAS SERVED A WRAP');
  assert.deepEqual(texts(await wrapsFor(A)).filter(t => t === 'A to B'), [], 'the SENDER’s real key was served the wrap (the relay must not tie a wrap to a sender)');
});

test('(g) a wrap p-tagged to a minor is withheld even from that minor (and was served before they became one)', async () => {
  await must(pubAs(A, wrap(M2, 'A to M2')), 'a wrap to M2 while M2 was an adult');
  assert.deepEqual(texts(await wrapsFor(M2)).filter(t => t === 'A to M2'), ['A to M2'], 'control: the adult recipient is not served their wrap');
  await sleep(1100);
  await must(publish(w, doc(church, D.MINORS + church.pub, { pubkeys: [M.pub, M2.pub] })), 'the minors list marking M2');
  await sleep(500);
  assert.deepEqual(texts(await wrapsFor(M2)).filter(t => t === 'A to M2'), [], 'A MINOR RECIPIENT WAS SERVED A GIFT WRAP');
});

// ---- REGRESSION: the kind-4 gate is untouched -------------------------------------------------------------------
test('(h) kind-4 is untouched: an adult member can still DM an adult, and a minor↔uncleared-adult DM is still refused', async () => {
  const dm = (from, to, t) => finalizeEvent({ kind: 4, created_at: now(), content: t, tags: [['p', to.pub]] }, from.sk);
  const s = await conn();
  try {
    assert.equal((await publish(s, dm(A, B, 'k4 adult'))).ok, true, 'control: an adult kind-4 DM is refused');
    assert.notEqual((await publish(s, dm(A, M, 'k4 to child'))).ok, true, 'an uncleared adult DM’d a child on kind-4');
  } finally { s.close(); }
});
