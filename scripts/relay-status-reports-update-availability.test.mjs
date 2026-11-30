// GATEWAY HALF of "the steward console shows each relay's real software version" (feat/relay-version-console).
// The PUBLIC GET /status now carries an `update` block, so a console can say "update available" without the
// operator's token. REAL gateway, REAL HTTP, against a fake release source we control.
// Run: node --test scripts/relay-status-reports-update-availability.test.mjs
//
//  · update.available / latestShort / latestBuiltAt come from the box's update source (here a fake /status).
//  · nothing private rides along: no origin, codeSource, last, reason or path anywhere in /status.update.
//  · /status is unauthenticated, so the lookup is CACHED: a burst of calls makes ONE outbound fetch.
//  · GET /update is still token-gated.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import * as H from './relay-network-harness.mjs';

let hits = 0, src, srcBase, relay, relayNoSource, relayDown;
const LATEST = 'f'.repeat(40);
after(() => { H.stopAll(); try { src.close(); } catch {} setTimeout(() => process.exit(process.exitCode || 0), 1500).unref(); });

before(async () => {
  src = createServer((req, res) => {
    if (req.url === '/status') {
      hits++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ version: LATEST, versionShort: 'fffffff', builtAt: '2026-11-29T08:00:00Z' }));
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => src.listen(0, '127.0.0.1', r));
  srcBase = 'http://127.0.0.1:' + src.address().port;
  relay = await H.startRelay({ name: 'upd', origin: srcBase });
  relayNoSource = await H.startRelay({ name: 'upd-nosrc', origin: ' ' });
  // A source that does not answer at all: a lookup failure must read "unknown", never "up to date".
  relayDown = await H.startRelay({ name: 'upd-down', origin: 'http://127.0.0.1:1' });
});

const statusOf = async (r) => (await fetch(r.base + '/status')).json();

test('/status reports update availability from the code source', async () => {
  const s = await statusOf(relay);
  assert.ok(s.update && typeof s.update === 'object', 'no update block in /status');
  assert.equal(s.update.available, s.version !== LATEST, 'available must be (running sha !== latest sha)');
  assert.equal(s.update.available, true);
  assert.equal(s.update.latestShort, 'fffffff');
  assert.equal(s.update.latestBuiltAt, '2026-11-29T08:00:00Z');
  assert.equal(s.update.pending, false); assert.equal(s.update.stalled, false);
});

test('the update block carries nothing private', async () => {
  const s = await statusOf(relay);
  assert.deepEqual(Object.keys(s.update).sort(), ['available', 'latestBuiltAt', 'latestShort', 'pending', 'stalled']);
  const blob = JSON.stringify(s.update);
  for (const bad of ['origin', 'codeSource', 'code-source', 'reason', '127.0.0.1', '/tmp', 'last']) assert.ok(!blob.includes(bad), bad + ' leaked into /status.update: ' + blob);
  assert.equal(s.update.last, undefined); assert.equal(s.update.codeSource, undefined); assert.equal(s.update.origin, undefined);
});

test('a lookup that fails, or no source at all, reads "unknown" (null), never "up to date"', async () => {
  for (const r of [relayDown, relayNoSource]) {
    const s = await statusOf(r);
    assert.equal(s.update.available, null, r.name);
    assert.equal(s.update.latestShort, null); assert.equal(s.update.latestBuiltAt, null);
  }
});

test('the lookup is cached: a burst of /status calls makes ONE outbound fetch', async () => {
  await statusOf(relay);
  const before = hits;
  await Promise.all(Array.from({ length: 12 }, () => statusOf(relay)));
  for (let i = 0; i < 5; i++) await statusOf(relay);
  assert.equal(hits, before, 'cached answers must not re-fetch the source (saw ' + (hits - before) + ' extra fetches)');
  assert.ok(hits <= 1, 'the source was fetched ' + hits + ' times for this relay across boot + 17 calls');
});

test('GET /update is still token-gated', async () => {
  const r = await fetch(relay.base + '/update');
  assert.equal(r.status, 401);
  const withToken = await fetch(relay.base + '/update', { headers: { Authorization: 'Bearer ' + relay.adminToken } });
  assert.equal(withToken.status, 200);
  const j = await withToken.json();
  assert.equal(j.latest.versionShort, 'fffffff', 'the token-gated /update still names the latest build');
});
