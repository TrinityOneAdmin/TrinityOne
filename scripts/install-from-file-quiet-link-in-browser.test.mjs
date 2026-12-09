// THE FLOATING "+" INSTALL-FROM-FILE BUTTON, IN REAL CHROMIUM, AT 320 AND 360 PX WIDE.
// Run: node --test scripts/install-from-file-quiet-link-in-browser.test.mjs
//
// The inline 'Have a Bible file? Install it' text line was replaced by a 56px round + FAB (data-install-from-file, icon only, bottom-right).
// This opens the real app and MEASURES it at phone widths on every tab, checks aria-labels per category, and the tap target in light/dark.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { requireFreePort } from './test-ports.mjs';

const CHROME = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => existsSync(p));
const PORT = 8813, CDP = 9386;
const ROOT = new URL('..', import.meta.url).pathname;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let relay, dataDir, chr, ws, prof, send;

before(async () => {
  await requireFreePort(PORT, 'install-from-file-quiet-link-in-browser.test.mjs');
  await requireFreePort(CDP, 'install-from-file-quiet-link-in-browser.test.mjs (Chrome debug port)');
  if (!CHROME) return;
  dataDir = mkdtempSync(join(tmpdir(), 'trin-quiet-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, TRINITY_DATA_DIR: dataDir } });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(200); }
  prof = mkdtempSync(join(tmpdir(), 'trin-quiet-chr-'));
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



const HELP = `
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const clickText = async (re) => { for (let i = 0; i < 60; i++) { const el = [...document.querySelectorAll('button, [role=button], div')].reverse().find(x => re.test((x.textContent || '').trim()) && (x.textContent || '').length < 60); if (el) { el.click(); return true; } await wait(250); } return false; };
  const goBack = () => { const h = [...document.querySelectorAll('h1')].find(x => /Bibles|Dictionaries|Commentaries/.test(x.textContent)); const b = h && h.parentElement.parentElement.querySelector('button'); if (b) b.click(); return !!b; };
`;

async function measure(width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: true });
  await sleep(600);
  return JSON.parse(await ev(`(async () => { ${HELP}
    const lib = await clickText(/^Library$/); await wait(600);
    const bibles = await clickText(/^Bibles/); await wait(900);
    const out = { lib, bibles, tabs: {} };
    for (const tab of ['Featured', 'All bibles', 'Installed']) {
      await clickText(new RegExp('^' + tab + '$')); await wait(500);
      const b = document.querySelector('button[data-install-from-file]');
      if (!b) { out.tabs[tab] = null; continue; }
      const r = b.getBoundingClientRect();
      out.tabs[tab] = { right: r.right, bottom: r.bottom, w: r.width, h: r.height, svg: !!b.querySelector('svg'), text: b.textContent.trim(), scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth, innerH: window.innerHeight };
    }
    out.oldText = /Have a Bible file\? Install it/.test(document.body.innerText);
    return JSON.stringify(out);
  })()`));
}

for (const width of [320, 360]) {
  test(`the floating + install button is a 56px icon-only FAB at the bottom-right on every tab at ${width} px`, { skip: !CHROME ? 'no chromium' : false, timeout: 240000 }, async () => {
    await waitEngine(); await sleep(3000);
    const m = await measure(width);
    assert.equal(m.bibles, true, 'could not open Library -> Bibles: ' + JSON.stringify(m));
    for (const tab of ['Featured', 'All bibles', 'Installed']) {
      const t = m.tabs[tab];
      assert.ok(t, `${tab}: the + button is not on the page`);
      assert.ok(Math.abs(t.w - 56) <= 3 && Math.abs(t.h - 56) <= 3, `${tab}: ${t.w}x${t.h}, expected ~56x56`);
      assert.ok(t.innerW - t.right <= 30 && t.innerW - t.right >= -1, `${tab}: not at the right edge (right ${t.right} of ${t.innerW})`);
      assert.ok(t.innerH - t.bottom <= 130 && t.innerH - t.bottom >= -1, `${tab}: not near the bottom (bottom ${t.bottom} of ${t.innerH})`);
      assert.equal(t.svg, true, `${tab}: no icon svg inside the button`);
      assert.equal(t.text, '', `${tab}: the button carries text: ${JSON.stringify(t.text)}`);
      assert.ok(t.scrollW <= t.innerW, `${tab}: the page scrolls sideways (${t.scrollW} > ${t.innerW})`);
    }
    assert.equal(m.oldText, false, 'the old inline "Have a Bible file? Install it" text is still on the page');
  });
}

test('tapping the + opens the real file input', { skip: !CHROME ? 'no chromium' : false, timeout: 120000 }, async () => {
  const clicked = await ev(`(async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    let n = 0; const orig = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () { if (this.type === 'file') n++; return orig.apply(this, arguments); };
    document.querySelector('button[data-install-from-file]').click(); await wait(500);
    HTMLInputElement.prototype.click = orig; return n;
  })()`);
  assert.ok(clicked >= 1, 'pressing the + did not open the file input');
});

test('the + aria-label says "Install a Bible from a file" on Bibles and "Install a module from a file" on Dictionaries and Commentaries', { skip: !CHROME ? 'no chromium' : false, timeout: 240000 }, async () => {
  await waitEngine();
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true }); await sleep(600);
  const got = JSON.parse(await ev(`(async () => { ${HELP}
    const out = {}; await clickText(/^Library$/); await wait(600);
    for (const [key, re] of [['dictionaries', /^Dictionaries/], ['commentaries', /^Commentaries/], ['bibles', /^Bibles/]]) {
      const opened = await clickText(re); await wait(900);
      const b = document.querySelector('button[data-install-from-file]');
      out[key] = { opened, label: b ? b.getAttribute('aria-label') : null }; goBack(); await wait(700);
    }
    return JSON.stringify(out); })()`));
  assert.deepEqual([got.dictionaries.label, got.commentaries.label, got.bibles.label],
    ['Install a module from a file', 'Install a module from a file', 'Install a Bible from a file'], JSON.stringify(got));
});

test('the + is at least a 44px tap target in light and dark mode', { skip: !CHROME ? 'no chromium' : false, timeout: 240000 }, async () => {
  for (const theme of ['light', 'dark']) {
    await ev(`localStorage.setItem('trinityone.settings', JSON.stringify({ dark: ${theme === 'dark'}, accent: 'clay' }))`);   // the app's own setting, as the Profile switch writes it
    await send('Page.reload'); await sleep(1500); await waitEngine(); await sleep(3000);
    await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true }); await sleep(600);
    const r = JSON.parse(await ev(`(async () => { ${HELP}
      await clickText(/^Library$/); await wait(600); await clickText(/^Bibles/); await wait(900);
      const b = document.querySelector('button[data-install-from-file]');
      const q = b && b.getBoundingClientRect();
      return JSON.stringify({ dark: document.querySelector('.trinity').classList.contains('dark'), w: q && q.width, h: q && q.height }); })()`));
    assert.equal(r.dark, theme === 'dark');
    assert.ok(r.w >= 44 && r.h >= 44, `${theme}: tap target ${r.w}x${r.h} is under 44px`);
  }
});
