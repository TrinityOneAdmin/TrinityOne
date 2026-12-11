// A transient NIP-11 probe timeout must not strand a self-hosted member for the rest of the session.
// Run: node --test scripts/relay-info-cache-clears-on-null.test.mjs
//
// M-7c. `_relayInfo` caches its promise, including when it resolves null. The #3 recovery re-drive in
// `subscribeChurchRelays` re-reads the cache on every churn, so a cached null means "never probe again
// this session". The fix clears null entries after the promise resolves, so the next churn retries.
//
// This drives the SHIPPED bundle (CLAUDE.md rule 1): the function is lifted out of vendor/fellowship.js
// and executed, so the test fails if the fix is deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody, stmt } from './test-slice.mjs';

const BUNDLE = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');

// Lift _relayInfoCache and _relayInfo from the shipped bundle.
function liftRelayInfo() {
  const cache = new Map();
  let fetchResult = null;     // what the next fetch returns: {trinityone:{enforces:true}} or null
  let fetchReached = false;   // did the lifted code actually call fetch?
  let fetchCount = 0;

  const stubFetch = async (url, opts) => {
    fetchReached = true;
    fetchCount++;
    if (fetchResult === 'timeout') throw new Error('relay-info timeout');
    if (fetchResult === null) return { ok: false };
    return { ok: true, json: async () => fetchResult };
  };

  // Build the lifted code. We inject our stub fetch and cache, and wrap _relayInfo to use them.
  const infoBody = fnBody(BUNDLE, 'function _relayInfo(wssUrl)', '_relayInfo');

  const fn = new Function('_relayInfoCache', 'fetch', 'setTimeout', 'clearTimeout', 'Promise',
    'AbortController', 'Error', 'String', 'console',
    infoBody + '\nreturn _relayInfo;'
  )(cache, stubFetch, setTimeout, clearTimeout, Promise,
    typeof AbortController !== 'undefined' ? AbortController : class { constructor() { this.signal = {}; } abort() {} },
    Error, String, console);

  return {
    probe: (url) => fn(url),
    cache,
    setResult: (r) => { fetchResult = r; },
    get reached() { return fetchReached; },
    get count() { return fetchCount; },
    resetReached: () => { fetchReached = false; },
  };
}

test('a null probe result is cleared from the cache so the next churn retries', async () => {
  const ri = liftRelayInfo();
  ri.setResult(null);   // the relay is unreachable

  // First probe: should cache the promise, then clear it when it resolves null.
  const p1 = ri.probe('wss://mybox.example.com');
  const v1 = await p1;
  assert.equal(v1, null, 'expected null for an unreachable relay');
  assert.ok(ri.reached, 'fetch was never called — the lifted code is not running');

  // Wait a tick for the .then(v => { if (!v) delete }) to run.
  await new Promise(r => setTimeout(r, 10));

  assert.ok(!ri.cache.has('wss://mybox.example.com'),
    'THE CACHE STILL HOLDS THE NULL ENTRY — a self-hosted member is stranded for the rest of the ' +
    'session because the #3 recovery re-read the cached null and never probes again. Cache keys: ' +
    JSON.stringify([...ri.cache.keys()]));
});

test('CONTROL: a successful probe IS cached (we must not probe every churn)', async () => {
  const ri = liftRelayInfo();
  ri.setResult({ trinityone: { enforces: true }, name: 'mybox' });

  const p1 = ri.probe('wss://mybox.example.com');
  const v1 = await p1;
  assert.ok(v1 && v1.enforces === true, 'the successful probe should return the trinityone block');

  await new Promise(r => setTimeout(r, 10));

  assert.ok(ri.cache.has('wss://mybox.example.com'),
    'a SUCCESSFUL probe was deleted from the cache — every churn would re-probe it, which is ' +
    'the single-HTTP-round-trip-per-named-relay-per-pass the comment warns about');
});

test('after clearing a null entry, a second probe actually fetches again', async () => {
  const ri = liftRelayInfo();
  ri.setResult(null);

  await ri.probe('wss://retry.example.com');
  await new Promise(r => setTimeout(r, 10));
  assert.ok(!ri.cache.has('wss://retry.example.com'), 'null entry not cleared');

  // Now the relay comes up
  ri.setResult({ trinityone: { enforces: true }, name: 'retry' });
  ri.resetReached();

  const v2 = await ri.probe('wss://retry.example.com');
  assert.ok(ri.reached, 'the second probe did not fetch — the cache was not actually cleared');
  assert.ok(v2 && v2.enforces === true,
    'the second probe should succeed now that the relay is up. Got: ' + JSON.stringify(v2));
});

// M-7a: adoptInviteRelays persists the relay name so the member engine can re-resolve on dead boxes.
test('adoptInviteRelays persists the relay name for this church', async () => {
  const store = new Map();
  const stubs = {
    localStorage: {
      getItem: (k) => store.get(k) || null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };

  // Check that the adoption code writes to trinityone.relaynames
  const adoptBody = fnBody(BUNDLE, 'async adoptInviteRelays(npubOrHex, raw)', 'adoptInviteRelays');
  assert.match(adoptBody, /trinityone\.relaynames/,
    'adoptInviteRelays does not persist the relay name — member phones cannot re-resolve on dead boxes');
});

// ── M-7b: the churn handler in subscribeChurchRelays calls _reResolveRelayName ──────────────────────
// Verified against the SHIPPED bundle (rule 3: text-match on vendor/*.js IS valid because the bundler
// strips dead code, so deleting the call removes the reference from the bundle).
test('subscribeChurchRelays churn handler calls _reResolveRelayName', () => {
  const scrBody = fnBody(BUNDLE, 'subscribeChurchRelays(churchNpub)', 'subscribeChurchRelays');
  assert.match(scrBody, /_reResolveRelayName/,
    'subscribeChurchRelays does not call _reResolveRelayName — phones cannot follow a church\'s ' +
    'relay to a new tunnel address on churn');
});

// ── M-7b: _reResolveRelayName lifted and EXECUTED ──────────────────────────────────────────────────
// Drives the shipped bundle: the healer and the directory refresh it now runs are lifted, wrapped with stubs,
// and run. Since the proactive refresh the lookup is LOCAL (a membership-blind GET /relay-names/sync, own
// handles resolved on the device), so these four assert the same properties through that path. The fuller
// behaviour tests live in scripts/proactive-relay-refresh.test.mjs.
import { verifyEvent, finalizeEvent, generateSecretKey } from 'nostr-tools/pure';

function healer({ names, boxes, relays, proof, record }) {
  const src = BUNDLE;
  const body = [
    stmt(src, 'var RELAYDIR_KEY = ', 'RELAYDIR_KEY'), stmt(src, 'var RELAYDIR_MAX_BYTES = ', 'x'), stmt(src, 'var RELAYDIR_MAX_RECORDS = ', 'x'),
    stmt(src, 'var RELAYDIR_MIN_GAP_MS = ', 'x'), stmt(src, 'var ADOPT_PROBE_CAP = ', 'x'), stmt(src, 'var _refreshingDir = ', 'x'),
    stmt(src, 'var _relayDirLastPull = ', 'x'), stmt(src, 'var _adoptProbing = ', 'x'), stmt(src, 'var _relayHandle = ', 'x'),
    fnBody(src, 'function _ownRelayHandles', 'x'), fnBody(src, 'function _loadRelayDir', 'x'), fnBody(src, 'function _verifyDirRecord', 'x'),
    fnBody(src, 'async function refreshRelayDirectory', 'x'), stmt(src, 'var _resolving = ', 'x'),
    fnBody(src, 'async function _reResolveRelayName(cp)', '_reResolveRelayName'),
  ].join('\n');
  const mem = new Map([['trinityone.relaynames', JSON.stringify(names)]]);
  const out = { relaysSet: null, probed: null, pulls: [], resolverCalls: 0 };
  const win = { Fellowship: { relays, setRelays: (rs) => { out.relaysSet = rs; }, resolveRelayName: async () => { out.resolverCalls++; return null; } } };
  const scope = {
    localStorage: { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) },
    window: win, _churchRelays: new Map(boxes || []), CANONICAL_RELAYS: ['wss://canon.test/relay'], verifyEvent2: verifyEvent,
    fetch: async (u) => { out.pulls.push(String(u)); const t = JSON.stringify({ records: record ? [record] : [] }); return { ok: true, text: async () => t }; },
    // the bundler renames the src import to isNetworkRelay2; both spellings, so neither can go missing silently
    isNetworkRelay2: async (cp, url) => { out.probed = { cp, url }; return proof; },
    isNetworkRelay: async (cp, url) => { out.probed = { cp, url }; return proof; },
    JSON, Set, Map, Promise, AbortController, setTimeout, clearTimeout, Date, Math, Array, Object, String, Number, encodeURIComponent,
  };
  const fn = new Function('scope', `with (new Proxy(scope, { has: (t, k) => k in t, get: (t, k) => (k === Symbol.unscopables ? undefined : t[k]) })) { ${body}\nreturn _reResolveRelayName; }`)(scope);
  return { fn, out };
}
const moved = (handle, url) => finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['handle', handle], ['relay', url]], content: '' }, generateSecretKey());
const CPX = 'a'.repeat(64);

test('_reResolveRelayName looks up the stored name in the (local) directory slice, not by a per-name request', async () => {
  const h = healer({ names: { [CPX]: 'mychurch.relay' }, relays: ['wss://old.example.com'], proof: true, record: moved('mychurchrelay', 'wss://new-tunnel.example.com') });
  await h.fn(CPX);
  assert.deepEqual(h.out.pulls.length, 1);
  assert.ok(/\/relay-names\/sync\?since=0$/.test(h.out.pulls[0]) && !/mychurch/.test(h.out.pulls[0]), 'the request carried the church handle: ' + h.out.pulls[0]);
  assert.equal(h.out.resolverCalls, 0, 'the per-name resolver (which names the church to the directory) was called');
  assert.equal(h.out.probed && h.out.probed.url, 'wss://new-tunnel.example.com', 'the stored name was not resolved to the moved address');
});

test('_reResolveRelayName calls isNetworkRelay before adopting a new URL', async () => {
  const h = healer({ names: { [CPX]: 'mychurch.relay' }, relays: ['wss://old.example.com'], proof: true, record: moved('mychurchrelay', 'wss://new-tunnel.example.com') });
  await h.fn(CPX);
  assert.ok(h.out.probed, '_reResolveRelayName did not call isNetworkRelay — a new tunnel address is adopted without proof');
  assert.equal(h.out.probed.cp, CPX);
  assert.equal(h.out.probed.url, 'wss://new-tunnel.example.com', 'isNetworkRelay was called with the wrong URL');
  assert.ok(h.out.relaysSet && h.out.relaysSet.includes('wss://new-tunnel.example.com'), 'the new URL was not adopted after isNetworkRelay passed');
});

test('_reResolveRelayName does NOT adopt a URL that fails isNetworkRelay', async () => {
  const h = healer({ names: { [CPX]: 'mychurch.relay' }, relays: ['wss://old.example.com'], proof: false, record: moved('mychurchrelay', 'wss://impostor.example.com') });
  await h.fn(CPX);
  assert.ok(h.out.probed, 'fixture: the proof was never asked');
  assert.equal(h.out.relaysSet, null, '_reResolveRelayName adopted a URL that FAILED isNetworkRelay — an unproven relay gets the data');
});

// REPLACES "skips when the church already has working boxes" (the M-7a gate). That gate existed because the
// lookup was a per-name request that told the directory which church this device belongs to. The lookup is
// now local, so the church's working boxes no longer suppress it — and what must still hold is the PRIVACY
// the gate protected: working boxes or not, no per-name request leaves the device.
test('_reResolveRelayName with working boxes up still follows a moved address, and still asks the directory nothing church-specific', async () => {
  const h = healer({ names: { [CPX]: 'mychurch.relay' }, boxes: [[CPX, new Map([['wss://healthy.example.com', 'abc']])]], relays: ['wss://healthy.example.com'],
    proof: true, record: moved('mychurchrelay', 'wss://new-tunnel.example.com') });
  await h.fn(CPX);
  assert.equal(h.out.resolverCalls, 0, 'a per-name directory lookup was made (S3 privacy)');
  assert.ok(h.out.pulls.every(u => /\/relay-names\/sync\?since=\d+$/.test(u)), 'a church selector reached the wire: ' + h.out.pulls);
  assert.ok(h.out.relaysSet && h.out.relaysSet.includes('wss://new-tunnel.example.com'), 'a moved box was not followed while another box was up');
});
