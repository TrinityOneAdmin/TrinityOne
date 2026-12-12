// WHEN THE REDIAL GIVES UP ON AN ADDRESS, THE PHONE LOOKS THE RELAY UP AGAIN BY NAME.
// Run: node --test scripts/redial-exhaustion-bridges-to-reresolve.test.mjs
//
// _scheduleRedial tries a dead relay URL 5 times, then stops. Before this fix it stopped silently; now it calls
// _bridgeToReResolve, which (when any church has a stored relay name) runs _reResolveAllRelayNames.
// Built per CLAUDE.md rules 1 and 3: the shipped block is LIFTED from vendor/fellowship.js and RUN; time is a queue
// the test advances. _reResolveAllRelayNames is a spy. Nothing matches text, except the sabotage control, which
// edits the lifted copy scoped to _scheduleRedial.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';

const BUNDLE = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');

function shipped() {
  const anchor = BUNDLE.indexOf('const _ensure = pool.ensureRelay.bind(pool);');
  assert.notEqual(anchor, -1, 'ensureRelay wrapper gone — rebuild: bash scripts/build-fellowship.sh');
  const start = BUNDLE.lastIndexOf('try {', anchor);
  const redial = fnBody(BUNDLE, 'async function _redialNow(url, key, st)', '_redialNow');
  const end = BUNDLE.indexOf(redial, start) + redial.length;
  assert.ok(end > start);
  const block = BUNDLE.slice(start, end);
  const bridge = fnBody(BUNDLE, 'function _bridgeToReResolve(url)', '_bridgeToReResolve');
  const handle = (BUNDLE.match(/var _relayHandle = [^\n]*;/) || [])[0];
  assert.ok(handle, '_relayHandle not found in bundle');
  const normName = (block.match(/return (normalizeURL\d*)\(url\)/) || [])[1];
  assert.ok(normName, 'normalizeURL anchor moved');
  return { block, bridge, handle, norm: fnBody(BUNDLE, 'function ' + normName + '(url)', normName) };
}
const S = shipped();
const CANON = JSON.parse(((BUNDLE.match(/(?:var|const) CANONICAL_RELAYS = [^\n]*: (\[[^\]]*\]);/) || [])[1] || 'null').replace(/'/g, '"'));
assert.ok(Array.isArray(CANON) && CANON.length, 'CANONICAL_RELAYS not found in bundle');

function world({ names, mutate } = {}) {
  let now = 1_000_000;
  const queue = [];
  const calls = { reResolve: 0, ensure: 0, dispatched: [] };
  const pool = { relays: new Map(), listConnectionStatus: () => new Map() };
  pool.ensureRelay = async () => { calls.ensure++; throw new Error('dead'); };
  pool.close = () => {};
  const win = { dispatchEvent: (e) => { calls.dispatched.push(e.type); return true; } };
  const CustomEvent = function (type, init) { this.type = type; this.detail = init && init.detail; };
  const ls = { getItem: (k) => (k === 'trinityone.relaynames' && names !== undefined ? JSON.stringify(names) : null) };
  const fakeMath = Object.create(Math); fakeMath.random = () => 0;
  const setTimeoutQ = (fn, ms) => { const id = queue.length + 1; queue.push({ id, at: now + Number(ms), fn, live: true }); return id; };
  let block = S.block;
  if (mutate) block = mutate(block);
  new Function('pool', 'window', 'CustomEvent', '_netRelays', 'setTimeout', 'document', 'Math', 'Date', 'localStorage', '_reResolveAllRelayNames', 'CANONICAL_RELAYS',
    S.norm + '\n' + S.handle + '\n' + S.bridge + '\n' + block)(
    pool, win, CustomEvent, (l) => l, setTimeoutQ, { visibilityState: 'visible' }, fakeMath, { now: () => now }, ls, () => { calls.reResolve++; }, CANON);
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  return {
    calls,
    async runAll() {
      for (let spins = 0; spins < 100; spins++) {
        const due = queue.filter((q) => q.live).sort((a, b) => a.at - b.at)[0];
        if (!due) return;
        due.live = false; now = due.at; due.fn(); await settle();
      }
      throw new Error('timers never settle');
    },
  };
}
const DEAD = 'wss://dead.example/relay';
const NAMES = { [('a').repeat(64)]: 'ourchurch' };

test('five failed redials, then the re-resolve runs (exactly once) and no trinity-relays is dispatched', async () => {
  const w2 = world({ names: NAMES, mutate: (b) => b + '\nglobalThis.__sr = _scheduleRedial;' });
  globalThis.__sr(DEAD);
  await w2.runAll();
  assert.equal(w2.calls.ensure, 5, 'CONTROL: all five attempts were made before giving up');
  assert.equal(w2.calls.reResolve, 1, 'redial exhaustion did not reach _reResolveAllRelayNames');
  assert.deepEqual(w2.calls.dispatched, [], 'the bridge must not dispatch events');
});

test('no church has a stored relay name: nothing to look up, the re-resolve is not run', async () => {
  const w = world({ names: {}, mutate: (b) => b + '\nglobalThis.__sr = _scheduleRedial;' });
  globalThis.__sr(DEAD);
  await w.runAll();
  assert.equal(w.calls.ensure, 5);
  assert.equal(w.calls.reResolve, 0);
});

test('SABOTAGE (scoped to _scheduleRedial): with the bridge call removed, the re-resolve is never run', async () => {
  const mutate = (block) => {
    const fn = fnBody(block, 'function _scheduleRedial(url)', '_scheduleRedial');
    assert.equal(fn.split('_bridgeToReResolve(url);').length - 1, 1, 'bridge call must appear exactly once in _scheduleRedial');
    return block.replace(fn, fn.replace('_bridgeToReResolve(url);', '')) + '\nglobalThis.__sr = _scheduleRedial;';
  };
  const w = world({ names: NAMES, mutate });
  globalThis.__sr(DEAD);
  await w.runAll();
  assert.equal(w.calls.ensure, 5);
  assert.equal(w.calls.reResolve, 0, 'sabotaged copy still re-resolved — the test is blind');
});

test('canonical relay exhaustion does NOT fire the bridge (fixed address, no relay-name handle)', async () => {
  const w = world({ names: NAMES, mutate: (b) => b + '\nglobalThis.__sr = _scheduleRedial;' });
  globalThis.__sr(CANON[0]);
  await w.runAll();
  assert.equal(w.calls.ensure, 5, 'CONTROL: all five attempts were made');
  assert.equal(w.calls.reResolve, 0, 'canonical URL must not trigger the re-resolve');
});
