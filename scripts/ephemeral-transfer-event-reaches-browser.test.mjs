// A BROWSER WITH NO IDENTITY RECEIVES A SEALED HAND-OFF FROM A PHONE THROUGH THE RELAY, AND THE RELAY KEEPS NOTHING.
// Run: node --test scripts/ephemeral-transfer-event-reaches-browser.test.mjs
//
// Kind 20078, d=trinityone/xfer: accepted from an unauthenticated socket, delivered live to a #p subscriber
// without AUTH, never stored. Runs the REAL scripts/gateway.mjs (not a stub). Control: an ordinary kind-30078
// from the same unauthenticated key is still refused, so the accepts below mean something.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket as NodeWS } from 'ws';
import { finalizeEvent, getPublicKey, generateSecretKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';

const PORT = 9003;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const ROOT = new URL('../', import.meta.url).pathname;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const K = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const church = K();
let proc, dataDir;
const conn = () => new Promise((r, j) => { const s = new NodeWS(WS_URL); s.on('open', () => r(s)); s.on('error', j); });
const sendEv = (s, e) => new Promise(res => {
  const on = d => { const m = JSON.parse(d); if (m[0] === 'OK' && m[1] === e.id) { s.off('message', on); res(m); } };
  s.on('message', on); s.send(JSON.stringify(['EVENT', e])); setTimeout(() => res(['(no reply)', e.id, null, '']), 5000);
});
const xfer = (sender, browserPub, d = 'trinityone/xfer', kind = 20078) =>
  finalizeEvent({ kind, created_at: now(), tags: [['d', d], ['p', browserPub]], content: JSON.stringify({ v: 1, t: 'trinityone/link', s: sender.pub, c: 'sealed' }) }, sender.sk);

before(async () => {
  await requireFreePort(PORT, 'ephemeral-transfer-event-reaches-browser.test.mjs (it spawns its own gateway)');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-xfer-'));
  proc = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(church.pub), TRINITY_TAILSCALE_BIN: '/nonexistent' },
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(150); }
});
after(() => { try { proc && proc.kill('SIGKILL'); } catch {} try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

test('kind 20078 d=trinityone/xfer is accepted from an unauthenticated socket', async () => {
  const phone = K(), browser = K(); const s = await conn();
  const r = await sendEv(s, xfer(phone, browser.pub)); s.close();
  assert.equal(r[2], true, 'refused: ' + JSON.stringify(r));
});

test('kind 20078 with any other d-tag is refused', async () => {
  const phone = K(), browser = K(); const s = await conn();
  const r = await sendEv(s, xfer(phone, browser.pub, 'trinityone/other')); s.close();
  assert.equal(r[2], false, 'the xfer door accepted a different d-tag');
});

test('kind 20078 is delivered live to a #p subscriber with no AUTH, and is not delivered to another #p', async () => {
  const phone = K(), browser = K(), other = K();
  const b = await conn(), o = await conn(), got = [], gotOther = [];
  b.on('message', d => { const m = JSON.parse(d); if (m[0] === 'EVENT' && m[1] === 'link') got.push(m[2]); });
  o.on('message', d => { const m = JSON.parse(d); if (m[0] === 'EVENT' && m[1] === 'link') gotOther.push(m[2]); });
  b.send(JSON.stringify(['REQ', 'link', { kinds: [20078], '#p': [browser.pub] }]));
  o.send(JSON.stringify(['REQ', 'link', { kinds: [20078], '#p': [other.pub] }]));
  await sleep(500);
  const p = await conn(); const ev = xfer(phone, browser.pub);
  const r = await sendEv(p, ev); await sleep(500);
  b.close(); o.close(); p.close();
  assert.equal(r[2], true);
  assert.equal(got.length, 1, 'the browser did not receive the hand-off');
  assert.equal(got[0].id, ev.id);
  assert.equal(gotOther.length, 0, 'a subscriber on another #p received it');
});

test('kind 20078 is NOT stored: a later query returns nothing', async () => {
  const phone = K(), browser = K();
  const p = await conn(); const r = await sendEv(p, xfer(phone, browser.pub)); p.close();
  assert.equal(r[2], true);
  const q = await conn(), got = []; let eose = false;
  q.on('message', d => { const m = JSON.parse(d); if (m[0] === 'EVENT') got.push(m[2]); if (m[0] === 'EOSE') eose = true; });
  q.send(JSON.stringify(['REQ', 'later', { kinds: [20078] }])); await sleep(800); q.close();
  assert.ok(eose, 'the relay never answered the query');
  assert.equal(got.length, 0, 'the relay stored an ephemeral transfer');
});

test('control: an ordinary kind-30078 from an unauthenticated stranger is still refused', async () => {
  const stranger = K(); const s = await conn();
  const r = await sendEv(s, finalizeEvent({ kind: 30078, created_at: now(), tags: [['d', 'trinityone/notes']], content: 'x' }, stranger.sk)); s.close();
  assert.equal(r[2], false, 'a non-member 30078 was accepted - membership gating regressed');
});

// ── d=trinityone/xfer-confirm (133f8add: the holdback confirm the browser sends back) ──────────────────────────
// accept() admits it through the same kind-20078 door as d=trinityone/xfer. Nothing exercised it at the real gate (the QR sign-in test
// uses a mock relay with no accept()), so dropping it from the allow-list left the whole suite green. Same rules: never stored, delivered
// live to a #p subscriber only, body bounded.
const CONFIRM = 'trinityone/xfer-confirm';

test('kind 20078 d=trinityone/xfer-confirm is accepted from an unauthenticated socket', async () => {
  const phone = K(), browser = K(); const s = await conn();
  const r = await sendEv(s, xfer(phone, browser.pub, CONFIRM)); s.close();
  assert.equal(r[2], true, 'the holdback confirm was refused at the relay: ' + JSON.stringify(r));
});

test('xfer-confirm is delivered live to its #p subscriber and not to another #p', async () => {
  const phone = K(), browser = K(), other = K();
  const b = await conn(), o = await conn(), got = [], gotOther = [];
  b.on('message', d => { const m = JSON.parse(d); if (m[0] === 'EVENT' && m[1] === 'cf') got.push(m[2]); });
  o.on('message', d => { const m = JSON.parse(d); if (m[0] === 'EVENT' && m[1] === 'cf') gotOther.push(m[2]); });
  b.send(JSON.stringify(['REQ', 'cf', { kinds: [20078], '#p': [browser.pub] }]));
  o.send(JSON.stringify(['REQ', 'cf', { kinds: [20078], '#p': [other.pub] }]));
  await sleep(500);
  const p = await conn(); const ev = xfer(phone, browser.pub, CONFIRM);
  const r = await sendEv(p, ev); await sleep(500);
  b.close(); o.close(); p.close();
  assert.equal(r[2], true);
  assert.equal(got.length, 1, 'the confirm did not reach its subscriber');
  assert.equal(got[0].id, ev.id);
  assert.equal(gotOther.length, 0, 'a subscriber on another #p received the confirm');
});

test('xfer-confirm is NOT stored: a later query returns nothing', async () => {
  const phone = K(), browser = K();
  const p = await conn(); const r = await sendEv(p, xfer(phone, browser.pub, CONFIRM)); p.close();
  assert.equal(r[2], true);
  const q = await conn(), got = []; let eose = false;
  q.on('message', d => { const m = JSON.parse(d); if (m[0] === 'EVENT') got.push(m[2]); if (m[0] === 'EOSE') eose = true; });
  q.send(JSON.stringify(['REQ', 'later-cf', { kinds: [20078], '#d': [CONFIRM] }])); await sleep(800); q.close();
  assert.ok(eose, 'the relay never answered the query');
  assert.equal(got.length, 0, 'the relay stored a confirm');
});

test('xfer-confirm keeps the body bound: an oversize confirm is refused', async () => {
  const phone = K(), browser = K(); const s = await conn();
  const big = finalizeEvent({ kind: 20078, created_at: now(), tags: [['d', CONFIRM], ['p', browser.pub]], content: 'x'.repeat(8193) }, phone.sk);
  const r = await sendEv(s, big); s.close();
  assert.equal(r[2], false, 'the confirm door carried an oversize body');
});
