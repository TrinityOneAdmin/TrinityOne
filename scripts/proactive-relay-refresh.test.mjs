// PROACTIVE RELAY-ADDRESS REFRESH (device only). Run: node scripts/run-tests.mjs scripts/proactive-relay-refresh.test.mjs
//
// A member phone follows every one of its churches' relay names to their CURRENT address while the church's
// other boxes are up, WITHOUT telling the directory which church it belongs to: it pulls the whole directory
// slice (GET /relay-names/sync — the same request for every member), verifies each signed record on the
// device, keeps only its OWN handles, and adopts through the unchanged isNetworkRelay proof.
//
// Everything below LIFTS the real functions out of src/fellowship.src.js and runs them (rule 3 — no text
// matching of app/*.jsx). The admission predicate is the REAL proveRelay/isNetworkRelay from
// src/relay-net.src.js, fed a stubbed relay-identity verifier, so "a url that fails the proof is not adopted"
// is the shipped predicate answering, not a mock of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { verifyEvent as _verifyEvt } from 'nostr-tools/pure';
import { isNetworkRelay as realIsNetworkRelay } from '../src/relay-net.src.js';
import { fnBody, stmt } from './test-slice.mjs';

const SRC = readFileSync(new URL('../src/fellowship.src.js', import.meta.url), 'utf8');
const BACKUP = readFileSync(new URL('../app/backup.jsx', import.meta.url), 'utf8');

const CANON = 'wss://canon.test/relay';
const HEX = (c) => c.repeat(64);

function memStore(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}
function claim(handle, url, sk = generateSecretKey(), at = Math.floor(Date.now() / 1000)) {
  return finalizeEvent({ kind: 27235, created_at: at, tags: [['handle', handle], ['relay', url]], content: '' }, sk);
}

// the shipped registration block, sliced verbatim from the source (so deleting it from the source removes it here)
const _li = SRC.indexOf("if (typeof window !== 'undefined' && window.addEventListener) {\n  window.addEventListener('trinity-relays', _reResolveAllRelayNames);");
const LISTENER_BLOCK = _li < 0 ? '' : SRC.slice(_li, SRC.indexOf('\n}', _li) + 2);
function lifted(listener = false) {
  return [
    stmt(SRC, 'const RELAYDIR_KEY = '), stmt(SRC, 'const RELAYDIR_MAX_BYTES = '), stmt(SRC, 'const RELAYDIR_MAX_RECORDS = '),
    stmt(SRC, 'const RELAYDIR_MIN_GAP_MS = '), stmt(SRC, 'const ADOPT_PROBE_CAP = '),
    stmt(SRC, 'let _refreshingDir = '), stmt(SRC, 'let _relayDirLastPull = '), stmt(SRC, 'let _adoptProbing = '),
    stmt(SRC, 'const _relayHandle = '),
    fnBody(SRC, 'function _ownRelayHandles', '_ownRelayHandles'),
    fnBody(SRC, 'function _loadRelayDir', '_loadRelayDir'),
    fnBody(SRC, 'function _verifyDirRecord', '_verifyDirRecord'),
    fnBody(SRC, 'async function refreshRelayDirectory', 'refreshRelayDirectory'),
    stmt(SRC, 'const _resolving = '),
    fnBody(SRC, 'async function _reResolveRelayName', '_reResolveRelayName'),
    ...(listener ? [fnBody(SRC, 'function _reResolveAllRelayNames', '_reResolveAllRelayNames'), LISTENER_BLOCK] : []),
  ].join('\n');
}

// A phone. `directory` = (url) => response body object | {status}; `proofs` = { url: relayPubHex | null }.
function phone({ listener = false, names, relays = [], directory, proofs = {}, canonical = [CANON], extraStore = {} }) {
  const store = memStore({ 'trinityone.relaynames': names, ...extraStore });
  const wire = [];   // every outbound fetch URL
  const handlers = [];
  const win = { addEventListener: (n, f) => { if (n === 'trinity-relays') handlers.push(f); }, fire: () => handlers.forEach(f => f()), Fellowship: { relays: [...relays], setRelays(r) { win.Fellowship.relays = [...r]; }, resolveRelayName: async (n) => { wire.push('RESOLVE:' + n); return null; } } };
  const fetch = async (url) => {
    wire.push(String(url));
    const body = directory(String(url));
    if (body && body.status) return { ok: false, status: body.status, text: async () => '' };
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text) };
  };
  const isNetworkRelay = (cp, url) => realIsNetworkRelay(cp, url, {
    verify: async (u) => (proofs[u] ? { relayPub: proofs[u] } : null),
    netEntries: async () => [], origin: null, pins: {},
  });
  const api = new Function('scope', `with (scope) { ${lifted(listener)}
    return { refreshRelayDirectory, reResolve: _reResolveRelayName, loadDir: _loadRelayDir, probing: () => _adoptProbing }; }`)(
    new Proxy({ localStorage: store, window: win, fetch, CANONICAL_RELAYS: canonical, _verifyEvt, isNetworkRelay, console, JSON, Set, Map, Promise, AbortController, setTimeout, clearTimeout, Date, Math, Array, Object, String, Number, encodeURIComponent },
      { has: (t, k) => k in t, get: (t, k) => (k === Symbol.unscopables ? undefined : t[k]) }));
  return { api, store, win, wire, relays: () => win.Fellowship.relays };
}

const CP_A = 'a'.repeat(64), CP_B = 'b'.repeat(64);
const PRIMARY_A = 'wss://primary-a.example/relay', PRIMARY_B = 'wss://primary-b.example/relay';
const MOVED_A = 'wss://moved-a-9f3.trycloudflare.com/relay', MOVED_B = 'wss://moved-b-7c1.trycloudflare.com/relay';

function twoChurchFixture(over = {}) {
  const skA = generateSecretKey(), skB = generateSecretKey(), skOther = generateSecretKey();
  const records = [
    claim('stpauls-box', MOVED_A, skA),
    claim('grace-box', MOVED_B, skB),
    claim('someone-elses-church', 'wss://not-ours.example/relay', skOther),   // another church's address: must never be kept
    claim('another-private-box', 'wss://private.example/relay'),
  ];
  const pubs = { [MOVED_A]: getPublicKey(skA), [MOVED_B]: getPublicKey(skB) };
  return phone({
    names: { [CP_A]: 'stpauls-box', [CP_B]: 'grace-box' },
    relays: [PRIMARY_A, PRIMARY_B],
    directory: () => ({ records, now: 1 }),
    proofs: { [MOVED_A]: pubs[MOVED_A], [MOVED_B]: pubs[MOVED_B] },
    ...over,
  });
}

// ── POINT OF USE: both churches' MOVED secondaries are adopted from ONE pull, with the primaries UP ───────
test('1. both churches follow their moved secondary from ONE directory pull (primaries up) — dies if the refresh is deleted', async () => {
  const p = twoChurchFixture();
  // the churn handler fires once per followed church for ONE trinity-relays event
  await Promise.all([p.api.reResolve(CP_A), p.api.reResolve(CP_B)]);
  assert.ok(p.relays().includes(MOVED_A), 'church A’s moved secondary was not adopted');
  assert.ok(p.relays().includes(MOVED_B), 'church B’s moved secondary was not adopted');
  assert.ok(p.relays().includes(PRIMARY_A) && p.relays().includes(PRIMARY_B), 'the reachable primaries were lost');
  const pulls = p.wire.filter(u => u.includes('/relay-names/sync'));
  assert.equal(pulls.length, 1, 'N churches fired N pulls instead of one: ' + JSON.stringify(p.wire));
});

// ── SECURITY (fold-in 1): a forged / non-canonical-served record is never adopted ────────────────────────
test('2a. a record whose signature does not match its pubkey (forged for the church handle) is rejected', async () => {
  const attacker = generateSecretKey(), victim = getPublicKey(generateSecretKey());
  const forged = claim('stpauls-box', 'wss://attacker.example/relay', attacker);
  forged.pubkey = victim;                                   // claims to be signed by the real owner; it is not
  const tampered = claim('stpauls-box', MOVED_A);
  tampered.tags = [['handle', 'stpauls-box'], ['relay', 'wss://attacker.example/relay']];   // content changed after signing
  const p = phone({
    names: { [CP_A]: 'stpauls-box' }, relays: [PRIMARY_A],
    directory: () => ({ records: [forged, tampered], now: 1 }),
    proofs: { 'wss://attacker.example/relay': HEX('c') },   // it WOULD pass the software proof — only the signature check stands in the way
  });
  await p.api.reResolve(CP_A);
  assert.ok(!p.relays().includes('wss://attacker.example/relay'), 'a forged directory record was adopted');
  assert.deepEqual(p.api.loadDir().byHandle, {}, 'a forged record was stored');
});
test('2b. the pull goes ONLY to a canonical host — with the canonical host down, a software-proved community relay is NOT asked and its poisoned address is not adopted', async () => {
  const POISON = 'wss://attacker.example/relay';
  const p = phone({
    names: { [CP_A]: 'stpauls-box' }, relays: [PRIMARY_A, 'wss://community-box.example/relay'],
    // a perfectly well-signed record, served by the community relay for OUR handle; the canonical host is unreachable
    directory: (u) => (u.includes('community-box') ? { records: [claim('stpauls-box', POISON)], now: 1 } : { status: 503 }),
    proofs: { [POISON]: HEX('d') },   // it would pass the software proof
  });
  await p.api.reResolve(CP_A);
  assert.ok(p.wire.length > 0 && p.wire.every(u => u.startsWith('https://canon.test/')), 'a non-canonical host was used for the directory pull: ' + JSON.stringify(p.wire));
  assert.ok(!p.relays().includes(POISON), 'a poisoned address served by a community relay was adopted');
});

// ── PRIVACY (fold-in 5): no church selector on the wire; no per-handle resolve on the member path ────────
test('3. the outbound requests carry no handle, and /relay-names/resolve/<ownHandle> is never emitted', async () => {
  const p = twoChurchFixture();
  await Promise.all([p.api.reResolve(CP_A), p.api.reResolve(CP_B)]);
  await p.api.refreshRelayDirectory(true); await p.api.reResolve(CP_A);   // later beats too
  assert.ok(p.wire.length >= 2);
  for (const u of p.wire) {
    assert.match(u, /^https:\/\/canon\.test\/relay-names\/sync\?since=\d+$/, 'unexpected request on the member path: ' + u);
    for (const h of ['stpauls-box', 'grace-box', CP_A, CP_B]) assert.ok(!u.includes(h), 'a church selector went out on the wire: ' + u);
  }
  assert.ok(!p.wire.some(u => /resolve/i.test(u)), 'a per-handle resolve was emitted');
});

// ── ADMISSION UNCHANGED: rule 10 ─────────────────────────────────────────────────────────────────────────
test('4. a moved url that fails the relay-identity proof is NOT adopted, and a record’s pub is never proof', async () => {
  const skA = generateSecretKey();
  const p = phone({
    names: { [CP_A]: 'stpauls-box' }, relays: [PRIMARY_A],
    directory: () => ({ records: [claim('stpauls-box', MOVED_A, skA)], now: 1 }),
    proofs: {},                                              // the box at MOVED_A proves no key at all
  });
  await p.api.reResolve(CP_A);
  assert.equal(p.api.loadDir().byHandle['stpauls-box'].url, MOVED_A, 'fixture: the record should have been read');
  assert.ok(!p.relays().includes(MOVED_A), 'an unproved address was adopted on the strength of the directory record (its pub: ' + getPublicKey(skA) + ')');
});

// ── AT REST (fold-in 2) ──────────────────────────────────────────────────────────────────────────────────
test('5. only the phone’s OWN handles are persisted; the rest of the directory is discarded', async () => {
  const p = twoChurchFixture();
  await Promise.all([p.api.reResolve(CP_A), p.api.reResolve(CP_B)]);
  const raw = p.store.getItem('trinityone.relaydir');
  const dir = JSON.parse(raw);
  assert.deepEqual(Object.keys(dir.byHandle).sort(), ['grace-box', 'stpauls-box']);
  for (const leak of ['someone-elses-church', 'not-ours.example', 'another-private-box', 'private.example']) assert.ok(!raw.includes(leak), 'the global directory reached storage: ' + leak);
});

// ── BACKUP EXCLUSION ─────────────────────────────────────────────────────────────────────────────────────
test('6. trinityone.relaydir is not carried by a member backup (absent from MEMBER_PREFIXES / MEMBER_EXACT)', async () => {
  const store = new Map();
  const localStorage = { get length() { return store.size; }, key: (i) => [...store.keys()][i], getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(String(k), String(v)); }, removeItem: (k) => { store.delete(k); } };
  const { webcrypto } = await import('node:crypto');
  const fn = new Function('window', 'localStorage', 'crypto', 'btoa', 'atob', 'TextEncoder', 'TextDecoder', 'document', 'navigator', 'Blob', 'File', 'URL', 'FileReader', 'setTimeout',
    BACKUP + '\nreturn window.TrinityBackup;');
  const api = fn({ TrinityRecovery: {} }, localStorage, webcrypto, (b) => Buffer.from(b, 'binary').toString('base64'), (b) => Buffer.from(b, 'base64').toString('binary'), TextEncoder, TextDecoder, undefined, undefined, undefined, undefined, undefined, undefined, setTimeout);
  localStorage.setItem('trinityone.mydata:data/notes', '["mine"]');
  localStorage.setItem('trinityone.relaydir', '{"byHandle":{"stpauls-box":{"url":"wss://x.example/relay"}}}');
  const member = await api.collectMember();
  assert.equal(member.local['trinityone.mydata:data/notes'], '["mine"]', 'control: the member backup still carries member data');
  assert.equal('trinityone.relaydir' in member.local, false, 'the member backup carries the relay address store');
});

// ── COST GUARDS (fold-in 3) ──────────────────────────────────────────────────────────────────────────────
test('7a. the second pull is incremental (?since=<cursor>); the first is the whole slice', async () => {
  const at = Math.floor(Date.now() / 1000) - 50;
  const p = phone({ names: { [CP_A]: 'stpauls-box' }, relays: [PRIMARY_A], directory: () => ({ records: [claim('stpauls-box', MOVED_A, generateSecretKey(), at)], now: at + 10 }) });
  await p.api.refreshRelayDirectory(true);
  await p.api.refreshRelayDirectory(true);
  const pulls = p.wire.filter(u => u.includes('/sync'));
  assert.match(pulls[0], /since=0$/);
  assert.match(pulls[1], new RegExp('since=' + at + '$'), 'the second pull did not send the persisted cursor: ' + pulls[1]);
});
test('7b. a handle the phone has not pulled for (church joined later) forces a whole-slice pull', async () => {
  const at = Math.floor(Date.now() / 1000) - 50;
  const p = phone({ names: { [CP_A]: 'stpauls-box' }, relays: [], directory: () => ({ records: [claim('stpauls-box', MOVED_A, generateSecretKey(), at), claim('grace-box', MOVED_B, generateSecretKey(), at - 5)], now: at + 10 }) });
  await p.api.refreshRelayDirectory(true);
  p.store.setItem('trinityone.relaynames', JSON.stringify({ [CP_A]: 'stpauls-box', [CP_B]: 'grace-box' }));
  await p.api.refreshRelayDirectory(true);
  assert.match(p.wire.filter(u => u.includes('/sync'))[1], /since=0$/);
  assert.ok(p.api.loadDir().byHandle['grace-box'], 'the newly followed church’s handle was never resolved');
});
test('7c. the record cap and the byte cap are honoured; an oversize body is not parsed and the cursor does not move', async () => {
  const at = Math.floor(Date.now() / 1000) - 50;
  const many = [];
  for (let i = 0; i < 5; i++) many.push(claim('filler-' + i + '-box', 'wss://f' + i + '.example/relay', generateSecretKey(), at));
  const capHit = phone({ names: { [CP_A]: 'tail-box' }, directory: () => ({ records: [...Array(5000).fill(many[0]), claim('tail-box', MOVED_A, generateSecretKey(), at)], now: 1 }) });
  await capHit.api.refreshRelayDirectory(true);
  assert.equal(capHit.api.loadDir().byHandle['tail-box'], undefined, 'a record past the 5000-record cap was read');
  const big = phone({ names: { [CP_A]: 'stpauls-box' }, directory: () => 'x'.repeat(4 * 1024 * 1024 + 1) });
  await big.api.refreshRelayDirectory(true);
  assert.equal(big.store.getItem('trinityone.relaydir'), null, 'an oversize response was accepted');
});
test('7d. pulls are coalesced: a churn storm inside the minimum gap makes ONE request', async () => {
  const p = twoChurchFixture();
  await Promise.all([p.api.reResolve(CP_A), p.api.reResolve(CP_B)]);
  await p.api.reResolve(CP_A); await p.api.reResolve(CP_B);
  assert.equal(p.wire.filter(u => u.includes('/sync')).length, 1);
});
test('7e. adoption probes are capped (progress-based): extra churches wait for the next beat', async () => {
  const names = {}, recs = [], proofs = {};
  for (let i = 0; i < 4; i++) { const cp = String(i).repeat(64), sk = generateSecretKey(), u = 'wss://m' + i + '.example/relay'; names[cp] = 'church-' + i + '-box'; recs.push(claim('church-' + i + '-box', u, sk)); proofs[u] = getPublicKey(sk); }
  const p = phone({ names, relays: [], directory: () => ({ records: recs, now: 1 }), proofs });
  await Promise.all(Object.keys(names).map(cp => p.api.reResolve(cp)));
  assert.equal(p.relays().length, 2, 'ADOPT_PROBE_CAP not honoured: ' + JSON.stringify(p.relays()));
  assert.equal(p.api.probing(), 0);
});

// ── POINT OF USE: the GLOBAL churn listener drives EVERY church, with NO per-church subscription ─────────
test('8. one trinity-relays event follows BOTH churches\' moved relays with no subscribeChurchRelays/onchurn — dies if the listener is deleted', async () => {
  assert.ok(LISTENER_BLOCK.includes("addEventListener('trinity-relays', _reResolveAllRelayNames)"), 'the listener registration is missing from src/fellowship.src.js');
  const p = twoChurchFixture({ listener: true });
  assert.equal(p.relays().includes(MOVED_A) || p.relays().includes(MOVED_B), false, 'fixture: nothing adopted yet');
  p.win.fire();   // the same event the app's relay churn raises; neither church is "active"
  for (let i = 0; i < 100 && !(p.relays().includes(MOVED_A) && p.relays().includes(MOVED_B)); i++) await new Promise(r => setTimeout(r, 10));
  assert.ok(p.relays().includes(MOVED_A), 'church A was not followed by the global listener');
  assert.ok(p.relays().includes(MOVED_B), 'church B was not followed by the global listener');
  assert.deepEqual(Object.keys(p.api.loadDir().byHandle).sort(), ['grace-box', 'stpauls-box']);
  assert.equal(p.wire.filter(u => u.includes('/relay-names/sync')).length, 1, 'N churches fired N pulls: ' + JSON.stringify(p.wire));
});
