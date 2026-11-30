// ENGINE HALF of "the steward console shows each relay's real software version" (feat/relay-version-console).
// Lifts the REAL relayVersions out of the SHIPPED bundle (vendor/steward.js) and runs it with fetch stubbed.
// Run: node --test scripts/console-reads-relay-version.test.mjs
//
// Every /status field is an unproven claim from an unauthenticated GET: this pins that it is type-checked, that
// a dead relay cannot hold the others up, and that the method only walks relays() (it adds none).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';

const BUNDLE = readFileSync(new URL('../vendor/steward.js', import.meta.url), 'utf8');
const SRC = fnBody(BUNDLE, '    async relayVersions(onEach) {', 'relayVersions');

function lift({ relays, fetch, timeouts = [] }) {
  const stubs = {
    relays, fetch, JSON, Promise, String, Date, Error, Array, Object,
    // The real wait is 6s; record the delay asked for and fire at once so the suite stays fast.
    setTimeout: (f, ms) => { timeouts.push(ms); return globalThis.setTimeout(f, 5); },
  };
  const scope = new Proxy(stubs, {
    has: (t, k) => (k in t) || !(String(k) in globalThis),
    get: (t, k) => { if (k === Symbol.unscopables) return undefined; if (k in t) return t[k]; throw new ReferenceError('needs ' + String(k)); },
  });
  return new Function('scope', 'with (scope) { return ({ ' + SRC + ' }); }')(scope);
}
const json = (o) => Promise.resolve({ json: () => Promise.resolve(o) });
const GOOD = { version: 'a'.repeat(40), versionShort: 'aaaaaaa', builtAt: '2026-11-20T10:00:00Z', update: { available: true, latestShort: 'b1b2b3c', latestBuiltAt: '2026-11-28T09:00:00Z', pending: false, stalled: false } };

test('a normal /status gives ok with the hash, the date and the update block', async () => {
  const urls = [];
  const S = lift({ relays: () => ['wss://one.example/relay'], fetch: (u, o) => { urls.push([u, o]); return json(GOOD); } });
  const [r] = await S.relayVersions();
  assert.equal(urls[0][0], 'https://one.example/status');
  assert.equal(urls[0][1].cache, 'no-store');
  assert.equal(r.state, 'ok'); assert.equal(r.versionShort, 'aaaaaaa'); assert.equal(r.builtAt, '2026-11-20T10:00:00Z');
  assert.deepEqual(r.update, { available: true, latestShort: 'b1b2b3c', latestBuiltAt: '2026-11-28T09:00:00Z', pending: false, stalled: false });
});

test('no answer within 6 seconds is "unreachable"', async () => {
  const timeouts = [];
  const S = lift({ timeouts, relays: () => ['wss://dead.example/relay'], fetch: () => new Promise(() => {}) });
  const [r] = await S.relayVersions();
  assert.equal(r.state, 'unreachable');
  assert.ok(timeouts.includes(6000), 'the wait must be 6000ms; saw ' + JSON.stringify(timeouts));
});

test('a refused connection, and a non-JSON answer, are "unreachable"', async () => {
  const S = lift({ relays: () => ['wss://a.example/relay', 'wss://b.example/relay'],
    fetch: (u) => u.includes('a.example') ? Promise.reject(new Error('ECONNREFUSED')) : Promise.resolve({ json: () => Promise.reject(new SyntaxError('html')) }) });
  const out = await S.relayVersions();
  assert.deepEqual(out.map(x => x.state), ['unreachable', 'unreachable']);
});

test('an answer with no versionShort is "noversion" (an older relay)', async () => {
  const S = lift({ relays: () => ['wss://old.example/relay'], fetch: () => json({ ok: true, uptimeMs: 5 }) });
  const [r] = await S.relayVersions();
  assert.equal(r.state, 'noversion'); assert.equal(r.versionShort, null);
});

test('garbage is rejected without throwing: non-hex hash, non-string date, hostile update block', async () => {
  const bad = [
    { versionShort: '<script>alert(1)</script>', builtAt: 'x' },
    { versionShort: 12345678, builtAt: 1 },
    { versionShort: 'zzzzzzz' },
    { versionShort: 'abc' },                       // too short to be a hash
    { versionShort: ['aaaaaaa'] },
  ];
  for (const b of bad) {
    const S = lift({ relays: () => ['wss://x.example/relay'], fetch: () => json(b) });
    const [r] = await S.relayVersions();
    assert.equal(r.state, 'noversion', JSON.stringify(b));
  }
  const S = lift({ relays: () => ['wss://x.example/relay'], fetch: () => json({ versionShort: 'ccccccc', builtAt: 'not a date', update: { available: 'yes', latestShort: '<b>', latestBuiltAt: 5, pending: 'true', stalled: {} } }) });
  const [r] = await S.relayVersions();
  assert.equal(r.state, 'ok'); assert.equal(r.builtAt, null);
  assert.deepEqual(r.update, { available: null, latestShort: null, latestBuiltAt: null, pending: false, stalled: false });
  const S2 = lift({ relays: () => ['wss://x.example/relay'], fetch: () => json(null) });
  assert.equal((await S2.relayVersions())[0].state, 'unreachable');
});

test('onEach fires for every relay, and a dead relay does not block the others', async () => {
  const landed = [];
  const urls = ['wss://dead.example/relay', 'wss://one.example/relay', 'wss://two.example/relay'];
  const S = lift({ relays: () => urls, fetch: (u) => u.includes('dead') ? new Promise(() => {}) : json(GOOD) });
  const all = await S.relayVersions((e) => landed.push(e));
  assert.equal(landed.length, 3, 'onEach must be called once per relay');
  assert.ok(landed.slice(0, 2).every(e => e.state === 'ok'), 'the live relays must land before the dead one times out');
  assert.equal(landed[2].state, 'unreachable');
  assert.deepEqual(all.map(x => x.url), urls, 'the returned array is in relay order');
});

test('a throwing onEach does not lose the result', async () => {
  const S = lift({ relays: () => ['wss://one.example/relay'], fetch: () => json(GOOD) });
  const [r] = await S.relayVersions(() => { throw new Error('boom'); });
  assert.equal(r.state, 'ok');
});
