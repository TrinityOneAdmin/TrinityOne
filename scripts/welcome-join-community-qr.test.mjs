// JOIN-OUR-COMMUNITY QR on welcome.html: renders the real served page (scripts/gateway.mjs) in headless Chromium and
// asserts the live DOM (CLAUDE.md rules 1+3). The QR must encode the BARE npub, scanned IN the app, never a browser link.
//   Run: node --test scripts/welcome-join-community-qr.test.mjs   (skips with no chromium)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { requireFreePort } from './test-ports.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CHROME = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => existsSync(p));
// 8853, not 8850: a-churchs-public-calendar-is-served-only-when-asked.test.mjs took 8850 on 2026-09-22 and
// this file took it again on 2026-09-23 — the "checked" in the old comment was checked against a tree that
// did not yet have the other file. Under the suite runner one binds it and the other loses its fixture,
// which is not a code failure and reads exactly like one. `no two test files claim the same fixed port` in
// scripts/test-ports.test.mjs is the guard; it was red on this pair (and on 8971) until both lines changed.
// 8853 chosen 2026-09-26 by running that guard's own declaredPorts() over every .test.mjs and .probe.mjs.
// (Two branches fixed this independently and both landed on 8853 — that is declaredPorts() being
// deterministic, not a coincidence. Merged 2026-09-27; the code line was identical in both.)
const PORT = 8904, CDP = 9495;   // unique across scripts/*.test.mjs and scripts/*.probe.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let gateway, chrome, ws, id = 0, dataDir, profileDir, base;
const send = (method, params) => new Promise((res, rej) => {
  const n = ++id;
  const on = (d) => { const x = JSON.parse(d); if (x.id === n) { ws.off('message', on); x.error ? rej(new Error(JSON.stringify(x.error))) : res(x.result); } };
  ws.on('message', on); ws.send(JSON.stringify({ id: n, method, params }));
});
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('page threw: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
  return r.result.value;
};

before(async () => {
  if (!CHROME) return;
  await requireFreePort(PORT, 'the join-community QR test');
  await requireFreePort(CDP, 'the join-community QR test');

  // The real server: scripts/gateway.mjs, so the page is exercised with the SAME headers (CSP included) and
  // HTML rewriting production gets — a static file server of my own would prove something a bit different.
  dataDir = mkdtempSync(join(tmpdir(), 'trin-join-qr-'));
  gateway = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, RELAY_SYNC: '0' },
  });
  gateway.stdout.resume(); gateway.stderr.resume();
  base = 'http://127.0.0.1:' + PORT;
  for (let i = 0; i < 100; i++) { await sleep(200); try { if ((await fetch(base + '/status')).ok) break; } catch {} }

  profileDir = mkdtempSync(join(tmpdir(), 'trin-join-qr-chrome-'));
  chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + CDP, '--no-sandbox',
    '--user-data-dir=' + profileDir, '--no-first-run', '--disable-gpu',
    // Never let this reach production — see the note in no-browser-reaches-production.test.mjs. Port 9
    // discards; this test never needs a live relay at all, it renders one static page.
    '--host-resolver-rules=MAP app.trinityone.church 127.0.0.1:9, MAP *.ts.net 127.0.0.1:9, MAP trinityone.church 127.0.0.1:9',
    'about:blank'], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(300);
    try { const r = await fetch(`http://127.0.0.1:${CDP}/json/list`); target = (await r.json()).find((t) => t.type === 'page'); } catch {}
  }
  if (!target) throw new Error('chromium never came up on the debug port');
  ws = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  await send('Page.enable', {});
  await send('Runtime.enable', {});
  await send('DOM.enable', {});
  await send('Accessibility.enable', {});
});

after(async () => {
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { gateway && gateway.kill('SIGKILL'); } catch {}
  try { dataDir && rmSync(dataDir, { recursive: true, force: true }); } catch {}
  try { profileDir && rmSync(profileDir, { recursive: true, force: true }); } catch {}
});

async function openAt(width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 2, mobile: width < 500 });
  await send('Page.navigate', { url: base + '/welcome.html' });
  await sleep(500);
}

// The accessibility tree's role for a CSS selector's first match — 'link' for a real, reachable anchor;
// something else (or ignored) for an <a> with no href, which has no implicit ARIA role at all.
//
// F6, AUDIT-pilot-page-2026-09-23.md: this used to return `undefined` when the selector matched nothing,
// and the caller's `assert.notEqual(role, 'link')` treats `undefined` as "not link" — so a selector that
// stops matching (the element renamed, removed, or its class dropped) made the test PASS, for a reason
// having nothing to do with what it claims to check. It now throws, by name, so "the element is gone" and
// "the element has no link role" can never be confused with each other again.
async function axRoleOf(selector) {
  const doc = await send('DOM.getDocument', { depth: -1, pierce: true });
  const q = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
  if (!q.nodeId) throw new Error(`axRoleOf: selector "${selector}" matched no element — fix the selector, don't read this as "no role"`);
  const ax = await send('Accessibility.getPartialAXTree', { nodeId: q.nodeId, fetchRelatives: false });
  const node = (ax.nodes || [])[0];
  if (!node) throw new Error(`axRoleOf: selector "${selector}" matched an element with no accessibility node`);
  if (node.ignored) return 'IGNORED';
  return node.role && node.role.value;
}

test('there is a browser to render the page in', { skip: !CHROME ? 'no chromium on this box' : false }, () => {
  assert.ok(CHROME);
});

test('"Join our community" + QR sit in #get under the member-app download controls, and say to scan IN the app', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(1280);
  const r = JSON.parse(await ev(`(function(){
    var get = document.getElementById('get');
    var cta = [].slice.call(get.querySelectorAll('b')).filter(function(b){return /Join our community/.test(b.textContent);})[0];
    var svg = get.querySelector('svg');
    var acts = document.querySelector('#get a[href="https://app.trinityone.church/trinityone.apk"]');
    acts = acts && acts.closest('.sx-acts');
    var box = svg && svg.closest('.join-community');
    var vis = function(e){ if(!e) return false; var s=getComputedStyle(e), r=e.getBoundingClientRect(); return s.display!=='none' && s.visibility!=='hidden' && r.width>0 && r.height>0; };
    return JSON.stringify({
      ctaVisible: vis(cta), svgVisible: vis(svg), svgW: svg && Math.round(svg.getBoundingClientRect().width),
      sameCard: !!(acts && box && acts.parentElement === box.parentElement),
      below: !!(acts && box && acts.getBoundingClientRect().bottom <= box.getBoundingClientRect().top + 1),
      boxText: box ? box.innerText.replace(/\\s+/g,' ') : '',
      boxLinks: box ? box.querySelectorAll('a[href]').length : -1,
      svgLinks: svg ? svg.querySelectorAll('a').length : -1,
    });
  })()`));
  assert.equal(r.ctaVisible, true, 'the "Join our community" heading is not rendered/visible in #get');
  assert.equal(r.svgVisible, true, 'the QR <svg> is not rendered/visible in #get');
  assert.ok(r.svgW >= 140 && r.svgW <= 180, `QR rendered ${r.svgW}px wide, expected ~150-170`);
  assert.equal(r.sameCard, true, 'the QR block is not in the same member-app card as the download controls');
  assert.equal(r.below, true, 'the QR block is not below the Android/iPhone/Computer controls');
  assert.match(r.boxText, /in the app/i, 'the copy does not say to scan IN the app: ' + r.boxText);
  assert.match(r.boxText, /Scan this in the app to join the TrinityOne community/);
  assert.doesNotMatch(r.boxText, /\b(open|tap|click)\b[^.]*\b(link|browser)\b|https?:\/\//i, 'the copy presents the QR as a link/browser action: ' + r.boxText);
  assert.equal(r.boxLinks, 0, 'the community block contains a link - it must be a QR only, never a browser link');
  assert.equal(r.svgLinks, 0, 'the QR svg contains a link');
});

test('the QR actually decodes to the bare npub (nothing else) - re-encode with the shipped module and compare modules', { skip: !CHROME ? 'no chromium' : false }, async () => {
  const { createRequire } = await import('node:module');
  const qrcode = createRequire(import.meta.url)('qrcode-generator');
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const NPUB = 'npub1rvfy9a7fmj9sz53hwk27jttkdnaudqg4gm055xx54zt8kmunvzxsjym6c0';
  const qr = qrcode(0, 'M'); qr.addData(NPUB); qr.make();
  const n = qr.getModuleCount();
  let want = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) want += qr.isDark(y, x) ? '1' : '0';
  await openAt(1280);
  // Rebuild the module grid from the RENDERED svg path ("M x,y l4,0 ..." squares, 4 units per module, 2 margin).
  const got = await ev(`(function(){
    var p = document.querySelector('#get #join-community-qr path'); var d = p.getAttribute('d');
    var grid = {}; (d.match(/M(\\d+),(\\d+)/g)||[]).forEach(function(m){var a=m.slice(1).split(',');grid[((+a[0]-2)/4)+','+((+a[1]-2)/4)]=1;});
    return JSON.stringify(grid);
  })()`);
  const grid = JSON.parse(got);
  let have = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) have += grid[x + ',' + y] ? '1' : '0';
  assert.equal(have, want, 'the QR on the page does not encode exactly the bare npub');
});
