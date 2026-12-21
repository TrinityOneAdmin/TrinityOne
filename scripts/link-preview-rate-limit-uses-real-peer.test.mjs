// /link-preview IS RATE-LIMITED BY A GLOBAL CAP, AND NO CLIENT HEADER CHOOSES A BUCKET.
//   Run: node --test scripts/link-preview-rate-limit-uses-real-peer.test.mjs
//
// v0.9.79 audit P3. The limiter keyed on the LEFTMOST x-forwarded-for, which any client sets, so a random value per request
// minted a fresh bucket and defeated the 30/min cap (an unauthenticated open fetch proxy). Behind the Tailscale funnel every
// public client reaches the gateway from 127.0.0.1 and no ingress header is trustworthy, so the bound is a GLOBAL cap on
// cache-miss (outbound-bound) requests; the per-peer cap applies only to a non-loopback peer, keyed on socket.remoteAddress.
//
// UNIT: lpClientKey / linkPreviewRateOk are lifted out of scripts/gateway.mjs and EXECUTED (server code, not app/*.jsx).
// POINT OF USE: the REAL gateway, started with TRINITY_LP_GLOBAL_MAX=3 (below the per-peer 30, so the global cap is the binding
// limit and removing it cannot be masked). Requests use distinct loopback URLs that assertPublicUrl rejects: cache-missing, no network.
//
// Users (rule 2): linkPreviewRateOk has ONE caller, the /link-preview route; LP_RL is internal; lpClientKey has one caller.
// Known siblings with the same x-forwarded-for pattern, untouched: clientIp()/azRateLimited and the SUB_RL signup path.
// Test count (rule 8): +4 here. Plus scripts/a-link-preview-parses-and-hides.test.mjs section 5 REWRITTEN (1 test -> 2, +1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

const ROOT = new URL('../', import.meta.url).pathname;
const GW = readFileSync(join(ROOT, 'scripts/gateway.mjs'), 'utf8');

function slice(anchor, endAnchor) {
  const a = GW.indexOf(anchor); assert.notEqual(a, -1, 'could not find ' + anchor);
  const b = GW.indexOf(endAnchor, a); assert.notEqual(b, -1, 'could not find end ' + endAnchor);
  return GW.slice(a, b);
}
const SRC = slice('const LP_RL = new Map();', '// ---- web push (VAPID)');
const lift = (src, max) => new Function('process', src + '\nreturn { lpClientKey, linkPreviewRateOk, LP_GLOBAL_MAX };')({ env: max ? { TRINITY_LP_GLOBAL_MAX: String(max) } : {} });

test('lpClientKey is the socket peer and consults NO client header', () => {
  const { lpClientKey } = lift(SRC);
  const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '9.9.9.9', 'cf-connecting-ip': '8.8.8.8', 'tailscale-ingress-src': '7.7.7.7', 'x-real-ip': '6.6.6.6', forwarded: 'for=5.5.5.5' } };
  assert.equal(lpClientKey(req), '127.0.0.1');
  assert.equal(lpClientKey({ socket: { remoteAddress: '100.64.1.2' }, headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' } }), '100.64.1.2');
  assert.equal(lpClientKey({ headers: {} }), 'unknown');
});

test('the global key "*" is refused on the 4th call with max=3, and per-key limits stay separate', () => {
  const { linkPreviewRateOk } = lift(SRC);
  const now = Date.now();
  assert.deepEqual([1, 2, 3, 4].map(() => linkPreviewRateOk('*', now, 3)), [true, true, true, false]);
  assert.equal(linkPreviewRateOk('ra:100.64.1.2', now), true, 'a different key was limited by the global one');
  assert.equal(linkPreviewRateOk('*', now + 61000, 3), true, 'the window never reopens');
});

test('TRINITY_LP_GLOBAL_MAX sets the global cap; the default is 300', () => {
  assert.equal(lift(SRC).LP_GLOBAL_MAX, 300);
  assert.equal(lift(SRC, 3).LP_GLOBAL_MAX, 3);
});

// ── point of use ───────────────────────────────────────────────────────────────────────────────────────
let proc, dataDir, PORT;
before(async () => {
  PORT = await new Promise((r) => { const s = createServer(); s.listen(0, '0.0.0.0', () => { const p = s.address().port; s.close(() => r(p)); }); });
  dataDir = mkdtempSync(join(tmpdir(), 'trin-lp-peer-'));
  proc = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, TRINITY_TAILSCALE_BIN: '/nonexistent', TRINITY_LP_GLOBAL_MAX: '3' } });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await new Promise(r => setTimeout(r, 150)); }
});
after(() => { try { proc && proc.kill('SIGKILL'); } catch {} try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

test('REAL gateway: the 4th cache-missing request is 429 although every one carries a different random x-forwarded-for', async () => {
  const codes = [];
  for (let i = 0; i < 4; i++) {
    const xff = `${1 + Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${i + 1}`;
    const r = await fetch(`http://127.0.0.1:${PORT}/link-preview?url=${encodeURIComponent('http://127.0.0.1:' + (30000 + i) + '/')}`, { headers: { 'x-forwarded-for': xff } });
    codes.push(r.status);
  }
  assert.deepEqual(codes, [200, 200, 200, 429], 'a spoofed x-forwarded-for bypassed the cap: ' + codes.join(','));
});
