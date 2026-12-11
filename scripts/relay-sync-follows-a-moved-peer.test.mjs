// A relay copies a church from a peer at that peer's CURRENT address, found by the peer's identity key.
// Run: node --test scripts/relay-sync-follows-a-moved-peer.test.mjs
//
// THE GAP: _syncPeerBases() dialled the address written in the church's signed relays list. A peer on a tunnel
// changes address on every restart, so that address went dead and the pull went unreached. The relay already
// keeps a key -> current-address directory (RELAY_NAMES / _handleByPub); this wires it into the pull.
//
// THE POINT-OF-USE TESTS drive REAL gateways through a REAL sync pass (POST /sync-now -> syncAllChurches ->
// syncChurchFromPeer) and read what arrived. They fail if the resolution line in _syncPeerBases is deleted.
// A resolved address is NOT church-signed, so the pull proves the box there holds the key first
// (src/relay-identity.src.js, nonce-bound): the wrong-key test proves a box that answers but holds a DIFFERENT key
// is not pulled from, and that is staged with a real second relay holding the whole corpus, so a missing gate
// would show as imported > 0, not as an absence we assumed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { finalizeEvent } from 'nostr-tools/pure';
import * as H from './relay-network-harness.mjs';
import { fnBody } from './test-slice.mjs';

const church = H.key();
const relayEntry = (r, url) => ({ pubkey: r.relayPub, url: url || r.base });
const listDoc = (entries) => H.churchDoc(church, H.RELAYS_D, entries);
// A directory claim for `signer`'s key at `wsUrl`, exactly as the relay itself would sign it (gateway relayNameClaimEvent).
const claimFor = (sk, handle, wsUrl) => 'Nostr ' + Buffer.from(JSON.stringify(finalizeEvent({ kind: 27235, created_at: H.now(),
  tags: [['u', 'relay-names/claim'], ['method', 'POST'], ['handle', handle], ['relay', wsUrl]], content: '' }, sk))).toString('base64');
async function seedDirectory(into, sk, handle, wsUrl) {
  const r = await fetch(into.base + '/relay-names/claim', { method: 'POST', headers: { Authorization: claimFor(sk, handle, wsUrl) } });
  assert.equal(r.status, 200, `could not seed the directory on ${into.name}: ${r.status} ${await r.text()}`);
}

let A, Z, B1, B2, Y, dead, aIds = [], Q;

before(async () => {
  A = await H.startRelay({ name: 'A', churches: [church.pub] });      // the peer that holds the church, and moves
  Z = await H.startRelay({ name: 'Z', churches: [church.pub] });      // a DIFFERENT relay (other key) that also holds all of it
  B1 = await H.startRelay({ name: 'B1', churches: [church.pub] });    // pulls, and learns A's new address
  B2 = await H.startRelay({ name: 'B2', churches: [church.pub] });    // pulls, and is told A's address is Z's
  Q = H.key();                                                        // a relay key the church's list does NOT contain
  Y = await H.startImpostor({ name: 'Y', handler: (req, res, u) => { Y.hits.push(u.pathname); res.writeHead(404); res.end(); } });
  Y.hits = [];
  // The address A used to have. Nothing listens on it: a real connection failure, asserted below rather than assumed.
  dead = 'http://127.0.0.1:' + await H.freePort('the address A used to have');

  // A and Z trust the pullers (a relay only serves /sync to a key the church listed).
  const trust = listDoc([relayEntry(A), relayEntry(Z), relayEntry(B1), relayEntry(B2)]);
  for (const r of [A, Z]) await H.publishAll(r, [trust]);
  // Each puller's list carries A at the DEAD address, plus only itself.
  await H.publishAll(B1, [listDoc([relayEntry(A, dead), relayEntry(B1)])]);
  await H.publishAll(B2, [listDoc([relayEntry(A, dead), relayEntry(B2)])]);

  const notices = [1, 2, 3].map(n => H.churchDoc(church, `trinityone/notice:a${n}`, { text: `notice ${n}` }));
  aIds = (await H.publishAll(A, notices));
  await H.publishAll(Z, notices);
});
after(() => { H.stopAll(); try { Y && Y.stop(); } catch {} setTimeout(() => process.exit(process.exitCode || 0), 2000).unref(); });

test('setup: the stored address is genuinely dead, and the pullers start without the notices', async () => {
  await assert.rejects(fetch(dead + '/status', { signal: AbortSignal.timeout(3000) }), 'the "dead" address answered, so success would not need resolution');
  assert.notEqual(A.relayPub, Z.relayPub);
  for (const r of [B1, B2]) for (const id of aIds) assert.ok(!(await H.corpusIds(r, church)).has(id), `${r.name} already held a notice`);
});

test('with no directory entry for A, a puller whose stored address is dead copies nothing (today\'s behaviour, kept as the fallback)', async () => {
  const ran = await H.syncNow(B1);
  assert.equal(ran.imported, 0);
  for (const id of aIds) assert.ok(!(await H.corpusIds(B1, church)).has(id));
});

test('POINT OF USE: once the directory holds A\'s current address by A\'s key, the real pull copies the church from it', async () => {
  await seedDirectory(B1, A.relaySk, 'relay-a-moved', A.wsUrl);
  const ran = await H.syncNow(B1);
  assert.equal(ran.ok, true);
  const onB1 = await H.corpusIds(B1, church);
  for (const id of aIds) assert.ok(onB1.has(id), `B1 never copied ${id.slice(0, 8)} from A at A's new address`);
  assert.ok(ran.imported >= aIds.length, `B1 imported ${ran.imported}; expected at least ${aIds.length}`);
});

test('WRONG KEY: a box at the resolved address that holds a DIFFERENT key is not pulled from, though it holds the whole church', async () => {
  // The directory (signed by A's key, so genuine as a record) says A is now at Z's address. Z answers, holds every notice
  // and trusts B2 - but it proves Z's key, not A's. Without the proof gate B2 would copy the church from Z.
  await seedDirectory(B2, A.relaySk, 'relay-a-elsewhere', Z.wsUrl);
  const zProof = await (await fetch(Z.base + '/relay-identity?nonce=' + '0'.repeat(32) + '&for=' + encodeURIComponent(Z.wsUrl))).json();
  assert.equal(zProof.proof.pubkey, Z.relayPub, 'Z does not prove its own key, so this test stages nothing');
  assert.notEqual(Z.relayPub, A.relayPub);
  const ran = await H.syncNow(B2);
  assert.equal(ran.ok, true);
  assert.equal(ran.imported, 0, 'B2 imported from a box that did not prove the key the church listed');
  const onB2 = await H.corpusIds(B2, church);
  for (const id of aIds) assert.ok(!onB2.has(id), `B2 holds ${id.slice(0, 8)}: it was copied from a box that proved the wrong key`);
});

test('NO WIDENING: a directory entry for a key the church did not list is never dialled', async () => {
  // Q is not in B1's list. The directory says Q lives at Y. Y records every request it gets.
  await seedDirectory(B1, Q.sk, 'relay-not-listed', Y.base.replace(/^http/, 'ws') + '/relay');
  await H.syncNow(B1); await H.syncNow(B1);
  assert.deepEqual(Y.hits, [], 'B1 contacted an address it was only told about by the directory for a key the church never listed');
});

// ── supplementary: the engine, lifted from the shipped gateway and run ───────────────────────────────────────────
// NOT sufficient alone (the tests above are the point of use); it pins the corner cases a live pass cannot stage.
const GW = readFileSync(new URL('./gateway.mjs', import.meta.url), 'utf8');
function lift({ peers, names = {}, handleByPub = {}, relayPub = 'f'.repeat(64) }) {
  const body = fnBody(GW, 'function _directoryPeerBase(peerPub) {', '_directoryPeerBase') + '\n' + fnBody(GW, 'function _syncPeerBases(cp, selfHosts, via) {', '_syncPeerBases');
  const PEER_URLS = new Map([['cp', new Map(Object.entries(peers))]]);
  const f = new Function('PEER_URLS', 'RELAY_PUB', 'RELAY_NAMES', '_handleByPub', body + '\nreturn _syncPeerBases;')(PEER_URLS, relayPub, names, new Map(Object.entries(handleByPub)));
  return f;
}
const P = 'a'.repeat(64), O = 'b'.repeat(64);
test('lifted: the resolved address replaces the stored one and is flagged for proof; the stored one is kept as the fallback', () => {
  const f = lift({ peers: { 'http://old.example': P }, names: { n: { url: 'wss://new.example/relay', pub: P } }, handleByPub: { [P]: 'n' } });
  const via = new Map();
  assert.deepEqual(f('cp', new Set(), via), ['https://new.example']);
  assert.deepEqual(via.get('https://new.example'), { pub: P, wss: 'wss://new.example/relay', stored: 'http://old.example' });
});
test('lifted: a resolved address that is one of OUR hosts is not used; the stored address stands', () => {
  const f = lift({ peers: { 'http://old.example': P }, names: { n: { url: 'wss://me.example/relay', pub: P } }, handleByPub: { [P]: 'n' } });
  const via = new Map();
  assert.deepEqual(f('cp', new Set(['me.example']), via), ['http://old.example']);
  assert.equal(via.size, 0);
});
test('lifted: a directory entry for a key not in the church\'s list adds no peer; our own key is still skipped', () => {
  const f = lift({ peers: { 'http://old.example': P, 'http://me.example': 'f'.repeat(64) }, names: { n: { url: 'wss://other.example/relay', pub: O } }, handleByPub: { [O]: 'n' } });
  assert.deepEqual(f('cp', new Set()), ['http://old.example']);
});
test('lifted: with no directory entry the stored address is returned unchanged, and a directory entry owned by another key is ignored', () => {
  const f = lift({ peers: { 'http://old.example': P }, names: { n: { url: 'wss://x.example/relay', pub: O } }, handleByPub: { [P]: 'n' } });
  assert.deepEqual(f('cp', new Set()), ['http://old.example']);
});

// ── fail-closed must be VISIBLE, and quiet when it is only a box that fails to prove its key ─────────────────────
function liftProve(importSpec) {
  const body = 'let _relayIdentityWarned = false;\n' + fnBody(GW, 'async function _proveResolvedPeer(wss, pub, memo) {', '_proveResolvedPeer')
    .replace("import('../src/relay-identity.src.js')", 'import(' + JSON.stringify(importSpec) + ')');
  const warns = [];
  const f = new Function('console', 'return (async () => {' + body + '\nreturn _proveResolvedPeer;})();')({ warn: (...a) => warns.push(a.join(' ')) });
  return { f, warns };
}
test('a missing relay-identity module fails closed with ONE visible warning, not one per call', async () => {
  const { f, warns } = liftProve('/nonexistent/relay-identity.src.js');
  const prove = await f;
  assert.equal(await prove('wss://a.example/relay', P), false);
  assert.equal(await prove('wss://b.example/relay', P), false);
  assert.equal(warns.length, 1, 'expected exactly one warning, got ' + warns.length);
  assert.match(warns[0], /relay-identity module unavailable/);
});
test('a box that simply fails to prove its key stays silent', async () => {
  const { f, warns } = liftProve(new URL('../src/relay-identity.src.js', import.meta.url).pathname);
  const prove = await f;
  assert.equal(await prove('ws://127.0.0.1:1/relay', P), false);   // real module, nothing listening
  assert.deepEqual(warns, []);
});
