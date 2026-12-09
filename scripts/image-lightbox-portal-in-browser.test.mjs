// THE ENLARGED-ILLUSTRATION LIGHTBOX MUST STAY ON THE SCREEN, IN REAL CHROMIUM.
// Run: node --test scripts/image-lightbox-portal-in-browser.test.mjs
//
// Bug (seen on a phone): the reader wraps its page in a CSS-transformed <div>. A transformed ancestor becomes the containing
// block for position:fixed, so the lightbox sized itself to the whole tall chapter and centred the picture far below the fold.
// Fix: ImageLightbox portals to document.body. This drives the real reader: installs a story collection with an illustration,
// opens it, taps the hero picture, and MEASURES the dialog. Also proves the trap is real here (a transformed ancestor taller than
// the viewport exists around the mount point), so the test cannot pass without the portal.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { requireFreePort } from './test-ports.mjs';

const CHROME = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => existsSync(p));
const PORT = 8816, CDP = 9389;
const ROOT = new URL('..', import.meta.url).pathname;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let relay, dataDir, chr, ws, prof, send;

before(async () => {
  await requireFreePort(PORT, 'image-lightbox-portal-in-browser.test.mjs');
  await requireFreePort(CDP, 'image-lightbox-portal-in-browser.test.mjs (Chrome debug port)');
  if (!CHROME) return;
  dataDir = mkdtempSync(join(tmpdir(), 'trin-lbx-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, TRINITY_DATA_DIR: dataDir } });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(200); }
  prof = mkdtempSync(join(tmpdir(), 'trin-lbx-chr-'));
  chr = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, '--no-sandbox', '--disable-gpu',
    '--host-resolver-rules=MAP app.trinityone.church 127.0.0.1:9, MAP *.ts.net 127.0.0.1:9, MAP trinityone.church 127.0.0.1:9',
    `--user-data-dir=${prof}`, '--window-size=1000,900', `http://127.0.0.1:${PORT}/`], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 40 && !targets; i++) { await sleep(400); try { targets = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); } catch {} }
  assert.ok(targets && targets.length, 'chromium never exposed a debug target');
  ws = new WebSocket((targets.find(t => t.type === 'page') || targets[0]).webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 5e8 });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  let id = 0; const pend = new Map();
  ws.on('message', d => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
  send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
});
after(() => { try { ws && ws.close(); } catch {} try { chr && chr.kill('SIGKILL'); } catch {} try { relay && relay.kill('SIGKILL'); } catch {}
  try { rmSync(prof, { recursive: true, force: true }); } catch {} try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result.exceptionDetails) throw new Error('page threw: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
  return r.result.result.value;
}
async function waitEngine() { for (let i = 0; i < 150; i++) { try { if (await ev('!!(window.Bible && window.Bible.installFromBytes && window.Bible.loaded)')) return; } catch {} await sleep(300); } assert.fail('the engine never came up'); }



const PNG_1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const coll = { id: 'kids-lightbox-test', kind: 'story-collection', name: 'Lightbox Test Collection', verse: false,
  stories: [{ title: 'Lamb', body: Array.from({ length: 40 }, (_, i) => 'A long paragraph of story text number ' + i + ' that makes the chapter taller than the phone screen.'), image: { src: PNG_1x1, alt: 'test illustration' } }] };

test('the enlarged picture is portaled to body and fully on-screen, though the reader page is transformed and taller than the phone', { skip: !CHROME ? 'no chromium' : false, timeout: 240000 }, async () => {
  await waitEngine(); await sleep(2000);
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 730, deviceScaleFactor: 1, mobile: true }); await sleep(600);
  const inst = await ev(`(async () => { const b = new TextEncoder().encode(${JSON.stringify(JSON.stringify(coll))}); const r = await window.Bible.installFromBytes(b, 'kids-lightbox-test.json'); return JSON.stringify(r); })()`);
  const r = JSON.parse(inst); assert.equal(r.ok, true, 'install failed: ' + inst);
  const abbr = r.abbr;
  await ev(`window.Bible.setActive ? window.Bible.setActive(${JSON.stringify(abbr)}) : 0`);
  const out = JSON.parse(await ev(`(async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const clickText = async (re) => { for (let i = 0; i < 40; i++) { const el = [...document.querySelectorAll('button, [role=button], div')].reverse().find(x => re.test((x.textContent || '').trim()) && (x.textContent || '').length < 60); if (el) { el.click(); return true; } await wait(250); } return false; };
    const o = { active: window.Bible.activeVersion };
    o.readTab = await clickText(/^Read$/); await wait(1200);
    o.go = await clickText(/^Go to Lightbox Test Collection 1$/); await wait(1200);   // the app's own jump into the installed collection
    const hero = () => [...document.querySelectorAll('img')].find(i => i.getBoundingClientRect().width > 120 && i.getBoundingClientRect().height > 120 && !i.closest('[role=dialog]'));
    let h = null; for (let i = 0; i < 30 && !(h = hero()); i++) await wait(250);
    o.hero = !!h;
    if (!h) { o.body = document.body.innerText.slice(0, 300); return JSON.stringify(o); }
    // NON-VACUITY: walk up from the hero; the trap is a transformed ancestor taller than the viewport
    o.trap = []; for (let e = h.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e), r = e.getBoundingClientRect();
      if (cs.transform !== 'none') o.trap.push({ tag: e.tagName, transform: cs.transform, height: r.height });
    }
    o.innerH = window.innerHeight; o.innerW = window.innerWidth;
    h.click(); await wait(800);
    const d = [...document.querySelectorAll('[role=dialog][aria-modal="true"]')].find(x => x.getAttribute('aria-label') === 'test illustration');   // the lightbox (aria-label = the image alt); other modals may be open too
    o.dialog = !!d;
    if (d) { const dr = d.getBoundingClientRect(), im = d.querySelector('img').getBoundingClientRect();
      o.parentIsBody = d.parentElement === document.body; o.dh = dr.height; o.dtop = dr.top;
      o.cx = im.left + im.width / 2; o.cy = im.top + im.height / 2; }
    return JSON.stringify(o); })()`));
  assert.equal(out.hero, true, 'the story hero picture never appeared in the real reader: ' + JSON.stringify(out));
  // non-vacuity guard: the trap really exists in this harness (a transformed ancestor taller than the phone)
  const tall = out.trap.filter(t => t.height > out.innerH);
  assert.ok(tall.length, 'no transformed ancestor taller than the viewport above the hero: the test could not catch the bug. ' + JSON.stringify(out.trap));
  console.log('trap ancestor: ' + JSON.stringify(tall[0]));
  assert.equal(out.dialog, true, 'tapping the picture did not open the lightbox');
  assert.equal(out.parentIsBody, true, 'the lightbox is not portaled to document.body');
  assert.ok(Math.abs(out.dh - out.innerH) <= 2, `the lightbox is ${out.dh}px tall, not the ${out.innerH}px screen`);
  assert.ok(out.cy > 0 && out.cy < out.innerH && out.cx > 0 && out.cx < out.innerW, `the enlarged picture is centred off-screen at (${out.cx}, ${out.cy}) of ${out.innerW}x${out.innerH}`);
});
