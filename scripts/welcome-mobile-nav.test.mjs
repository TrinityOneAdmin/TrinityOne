// MOBILE NAV on welcome.html: the header Download button + the hamburger drawer (nav-menu.js). Renders the REAL served
// page (scripts/gateway.mjs) in headless Chromium and drives the live DOM (CLAUDE.md rules 1+3) — it fails if the burger,
// the drawer, or the header Download is removed from the page, or if nav-menu.js stops being served/loaded.
//   Run: node --test scripts/welcome-mobile-nav.test.mjs   (skips with no chromium)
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
const PORT = 8905, CDP = 9496;   // unique across scripts/*.test.mjs and scripts/*.probe.mjs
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
  await requireFreePort(PORT, 'the welcome mobile-nav test');
  await requireFreePort(CDP, 'the welcome mobile-nav test');

  // The REAL server, so the page is exercised with the same headers (CSP included) and HTML rewriting production gets.
  dataDir = mkdtempSync(join(tmpdir(), 'trin-mobnav-'));
  gateway = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, RELAY_SYNC: '0' },
  });
  gateway.stdout.resume(); gateway.stderr.resume();
  base = 'http://127.0.0.1:' + PORT;
  for (let i = 0; i < 100; i++) { await sleep(200); try { if ((await fetch(base + '/status')).ok) break; } catch {} }

  profileDir = mkdtempSync(join(tmpdir(), 'trin-mobnav-chrome-'));
  chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + CDP, '--no-sandbox',
    '--user-data-dir=' + profileDir, '--no-first-run', '--disable-gpu',
    // Never let this reach production (see no-browser-reaches-production.test.mjs). Port 9 discards.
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

const VIS = `var vis=function(e){if(!e)return false;var s=getComputedStyle(e),r=e.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0;};`;

test('there is a browser to render the page in', { skip: !CHROME ? 'no chromium on this box' : false }, () => {
  assert.ok(CHROME);
});

test('mobile: header Download (-> #get) and the hamburger are visible; the drawer starts closed', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(390);
  const r = JSON.parse(await ev(`(function(){${VIS}
    var burger=document.getElementById('navBurger'), dl=document.getElementById('navDownload'), menu=document.getElementById('navMenu');
    return JSON.stringify({
      burgerVisible: vis(burger), dlVisible: vis(dl), dlHref: dl&&dl.getAttribute('href'),
      menuHidden: menu? menu.hidden : null, aria: burger&&burger.getAttribute('aria-expanded'),
      primaryVisible: vis(document.querySelector('.nav-primary')),
    });
  })()`));
  assert.equal(r.dlVisible, true, 'header Download is not visible at mobile width (must show even in pilot mode)');
  assert.equal(r.dlHref, '#get', 'header Download does not link to the downloads section (#get)');
  assert.equal(r.burgerVisible, true, 'the hamburger is not visible at mobile width');
  assert.equal(r.menuHidden, true, 'the drawer should start hidden');
  assert.equal(r.aria, 'false', 'the hamburger should start aria-expanded="false"');
  assert.equal(r.primaryVisible, false, 'the standalone primary CTA must drop out of the mobile header (it would clip the burger under ~392px)');
});

test('mobile: tapping the hamburger opens a drawer that links to #get and each section', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(390);
  const o = JSON.parse(await ev(`(function(){${VIS}
    var burger=document.getElementById('navBurger'); burger.click();
    var menu=document.getElementById('navMenu');
    var hrefs=[].slice.call(menu.querySelectorAll('a[href]')).map(function(a){return a.getAttribute('href');});
    return JSON.stringify({ open: !menu.hidden, menuVisible: vis(menu), aria: burger.getAttribute('aria-expanded'), hrefs: hrefs });
  })()`));
  assert.equal(o.open, true, 'tapping the hamburger did not open the drawer (is nav-menu.js served and loaded?)');
  assert.equal(o.menuVisible, true, 'the drawer is not visible after opening');
  assert.equal(o.aria, 'true', 'aria-expanded was not set true on open');
  for (const h of ['#get', '#how', '#what', '#features', '#churches', '#support']) {
    assert.ok(o.hrefs.includes(h), 'the drawer is missing a link to ' + h);
  }
});

test('mobile: Esc (and a link click) closes the drawer and restores aria-expanded', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(390);
  const r = JSON.parse(await ev(`(function(){
    var burger=document.getElementById('navBurger'), menu=document.getElementById('navMenu');
    burger.click();                 // open
    var openedOk = !menu.hidden;
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));   // Esc
    var closedByEsc = menu.hidden, ariaAfter = burger.getAttribute('aria-expanded');
    burger.click();                 // open again
    menu.querySelector('a').click();// link click should close
    var closedByLink = menu.hidden;
    return JSON.stringify({ openedOk: openedOk, closedByEsc: closedByEsc, ariaAfter: ariaAfter, closedByLink: closedByLink });
  })()`));
  assert.equal(r.openedOk, true, 'drawer did not open before the close checks');
  assert.equal(r.closedByEsc, true, 'Esc did not close the drawer');
  assert.equal(r.ariaAfter, 'false', 'aria-expanded was not reset to false on close');
  assert.equal(r.closedByLink, true, 'clicking a drawer link did not close the drawer');
});

test('desktop: the hamburger is hidden and the normal nav is shown', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(1280);
  const r = JSON.parse(await ev(`(function(){${VIS}
    return JSON.stringify({ burgerVisible: vis(document.getElementById('navBurger')), navCtaVisible: vis(document.querySelector('.nav-cta')), primaryVisible: vis(document.querySelector('.nav-primary')) });
  })()`));
  assert.equal(r.burgerVisible, false, 'the hamburger must be hidden on desktop');
  assert.equal(r.navCtaVisible, true, 'the desktop nav CTAs should be visible');
  assert.equal(r.primaryVisible, true, 'the primary CTA should be visible on desktop');
});
