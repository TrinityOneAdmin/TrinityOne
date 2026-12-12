// A church pass where at least one peer answered must be labelled 'reached', even if another peer 401'd.
// Lifts the REAL _notePeer401 + _finishChurchPass out of scripts/gateway.mjs and runs them (no text matching).
// Run: node --test scripts/relay-pass-label-reached-beats-refused.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const src = readFileSync(join(import.meta.dirname, 'gateway.mjs'), 'utf8');
function slice(from, to) { const a = src.indexOf(from); assert.ok(a >= 0, 'anchor missing: ' + from); const b = src.indexOf(to, a); assert.ok(b > a, 'end anchor missing: ' + to); return src.slice(a, b); }
const code = slice('const _churchPass = new Map();', 'function _exportAuth(') + slice('function _finishChurchPass(', 'async function syncAllChurches(');
const ctx = vm.createContext({ console: { log() {} }, Date, Math, String, _peerRefused: new Map(), _passRefused: 0, readCapped: async () => '' });
vm.runInContext(code + '\nglobalThis.__x = { _churchPass, _churchSync, _notePeer401, _finishChurchPass };', ctx);
const { _churchPass, _churchSync, _notePeer401, _finishChurchPass } = ctx.__x;

const CP = 'c'.repeat(64);
const begin = () => _churchPass.set(CP, { refused: false, reason: '', reached: false });
const reach = () => { _churchPass.get(CP).reached = true; };   // what syncAllChurches does when syncChurchFromPeer returns ok
const four01 = (peer) => _notePeer401(CP, peer, { status: 401 });
const end = (n) => { _finishChurchPass(CP, n); return _churchSync.get(CP); };

test('one peer 401s, another is reached: church is reached, refusedPasses does not grow', async () => {
  _churchSync.set(CP, { state: 'reached', reason: '', at: 1, lastReachedAt: 1, running: false, refusedPasses: 1 });
  begin(); await four01('http://sibling:1'); reach();
  const s = end(2);
  assert.equal(s.state, 'reached'); assert.equal(s.reason, ''); assert.equal(s.refusedPasses, 0);
  assert.ok(s.lastReachedAt > 1);
});
test('every peer 401s and none reached: still refused, and the count grows', async () => {
  _churchSync.delete(CP);
  begin(); await four01('http://a:1'); await four01('http://b:1');
  let s = end(2); assert.equal(s.state, 'refused'); assert.equal(s.reason, 'trust'); assert.equal(s.refusedPasses, 1);
  begin(); await four01('http://a:1');
  s = end(1); assert.equal(s.state, 'refused'); assert.equal(s.refusedPasses, 2);
});
test('nothing reached, nothing refused: unreached keeps the count; no peers: none', () => {
  begin(); let s = end(1); assert.equal(s.state, 'unreached'); assert.equal(s.refusedPasses, 2);
  begin(); s = end(0); assert.equal(s.state, 'none'); assert.equal(s.refusedPasses, 0);
});

// ── trustRefusedPasses: the heal's counter, independent of the label ─────────────────────────────────────────
const fresh = () => { _churchSync.delete(CP); };
test('trustRefusedPasses: grows across MIXED passes (one reached + one trust 401), label stays reached', async () => {
  fresh();
  for (let n = 1; n <= 3; n++) {
    begin(); await four01('http://sib:1'); reach();
    const s = end(2);
    assert.equal(s.state, 'reached'); assert.equal(s.refusedPasses, 0);
    assert.equal(s.trustRefusedPasses, n);
  }
});
test('trustRefusedPasses: HOLDS on an unreached pass, RESETS on a clean reached pass', async () => {
  begin(); let s = end(2); assert.equal(s.state, 'unreached'); assert.equal(s.trustRefusedPasses, 3);
  begin(); s = end(0); assert.equal(s.state, 'none'); assert.equal(s.trustRefusedPasses, 3);
  begin(); reach(); s = end(2); assert.equal(s.state, 'reached'); assert.equal(s.trustRefusedPasses, 0);
});
test('trustRefusedPasses: a pure-refused trust pass counts too; a TIME refusal does not', async () => {
  fresh();
  begin(); await four01('http://a:1'); let s = end(1); assert.equal(s.state, 'refused'); assert.equal(s.trustRefusedPasses, 1);
  fresh();
  // a 401 whose body carries the clock phrase is reason 'time'
  const phrase = src.match(/const _TIME_PHRASE = ([^;]+);/); assert.ok(phrase, '_TIME_PHRASE not found');
  const TP = vm.runInContext(phrase[1], ctx);
  ctx.readCapped = async () => TP;
  begin(); await four01('http://a:1'); reach(); s = end(2);
  assert.equal(_churchSync.get(CP).state, 'reached');
  assert.equal(s.trustRefusedPasses, 0, 'a clock refusal must not ask for a trust heal');
  begin(); await four01('http://a:1'); s = end(1);
  assert.equal(s.state, 'refused'); assert.equal(s.reason, 'time'); assert.equal(s.trustRefusedPasses, 0);
  ctx.readCapped = async () => '';
});
