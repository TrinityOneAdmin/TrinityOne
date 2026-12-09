// THE BIBLES FILTER IS A DROPDOWN WITH "CHILDREN'S BIBLES" FIRST, IN REAL CHROMIUM.
// Run: node --test scripts/the-bibles-filter-is-a-dropdown-with-childrens-bibles.test.mjs
//
// Opens the real Library -> Bibles -> All bibles page; the language chip row is now select[data-bibles-filter]. Proves the first option is
// Children's Bibles, choosing it lists our kids collections with the TrinityOne note, and choosing a language brings back the ebible.org note.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { requireFreePort } from './test-ports.mjs';

const CHROME = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => existsSync(p));
const PORT = 8814, CDP = 9387;
const ROOT = new URL('..', import.meta.url).pathname;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let relay, dataDir, chr, ws, prof, send;

before(async () => {
  await requireFreePort(PORT, 'the-bibles-filter-is-a-dropdown-with-childrens-bibles.test.mjs');
  await requireFreePort(CDP, 'the-bibles-filter-is-a-dropdown-with-childrens-bibles.test.mjs (Chrome debug port)');
  if (!CHROME) return;
  dataDir = mkdtempSync(join(tmpdir(), 'trin-bfilt-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, TRINITY_DATA_DIR: dataDir } });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(200); }
  prof = mkdtempSync(join(tmpdir(), 'trin-bfilt-chr-'));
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



test('the Bibles filter is a dropdown: Children\'s Bibles first, kids rows + TrinityOne note, languages bring back ebible.org', { skip: !CHROME ? 'no chromium' : false, timeout: 240000 }, async () => {
  await waitEngine(); await sleep(3000);
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true }); await sleep(600);
  const r = JSON.parse(await ev(`(async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const clickText = async (re) => { for (let i = 0; i < 60; i++) { const el = [...document.querySelectorAll('button, [role=button], div')].reverse().find(x => re.test((x.textContent || '').trim()) && (x.textContent || '').length < 60); if (el) { el.click(); return true; } await wait(250); } return false; };
    const out = {};
    out.lib = await clickText(/^Library$/); await wait(600);
    out.bibles = await clickText(/^Bibles/); await wait(900);
    out.tab = await clickText(/^All bibles$/);
    let sel = null; for (let i = 0; i < 80 && !sel; i++) { sel = document.querySelector('select[data-bibles-filter]'); if (!sel) await wait(250); }
    out.hasSelect = !!sel;
    if (!sel) { out.body = document.body.innerText.slice(0, 400); return JSON.stringify(out); }
    const opts = [...sel.options];
    out.first = opts[0].textContent.trim(); out.firstValue = opts[0].value; out.optCount = opts.length;
    const pick = async (v) => { const sx = document.querySelector('select[data-bibles-filter]'); if (!sx) return; sx.value = v; sx.dispatchEvent(new Event('change', { bubbles: true })); await wait(900); };
    out.beforeText = document.body.innerText;
    await pick('__kids__');
    out.kidsText = document.body.innerText;
    // MEDIUM (privacy): a search while Children's Bibles is picked must restore the ebible disclosure, not keep the kids/TrinityOne note over ebible results
    const sbox = document.querySelector('input[placeholder="Search all translations & languages"]');
    out.hadSearch = !!sbox;
    if (sbox) { const setV = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setV.call(sbox, 'psalm'); sbox.dispatchEvent(new Event('input', { bubbles: true })); await wait(900); }
    out.kidsSearchText = document.body.innerText;
    if (sbox) { const setV = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; setV.call(sbox, ''); sbox.dispatchEvent(new Event('input', { bubbles: true })); await wait(700); }
    const lang = opts.find(o => o.value !== '__kids__');
    out.lang = lang ? lang.value : null;
    const eng = opts.find(o => o.value === 'eng');
    await pick(eng ? 'eng' : out.lang);
    out.langText = document.body.innerText;
    return JSON.stringify(out); })()`));
  assert.equal(r.bibles, true, JSON.stringify(r).slice(0, 400));
  assert.equal(r.hasSelect, true, 'select[data-bibles-filter] never appeared: ' + JSON.stringify(r).slice(0, 500));
  assert.ok(r.first.startsWith("Children's Bibles"), 'first option is ' + JSON.stringify(r.first));
  assert.equal(r.firstValue, '__kids__');
  assert.ok(r.optCount >= 2, 'no language options after Children\'s Bibles');
  assert.ok(r.kidsText.includes('Kids Bible'), 'no kids collection rows after choosing Children\'s Bibles');
  assert.ok(r.kidsText.includes('TrinityOne'), 'the note does not mention TrinityOne in kids mode');
  assert.ok(!r.kidsText.includes('ebible.org'), 'the ebible.org note is still shown in kids mode');
  assert.equal(r.hadSearch, true, 'the search box was not present in kids mode');
  assert.ok(r.kidsSearchText.includes('ebible.org'), 'searching in kids mode suppressed the ebible.org disclosure (privacy regression)');
  assert.ok(!r.kidsSearchText.includes('downloaded from TrinityOne'), 'searching in kids mode kept the kids/TrinityOne note over ebible results');
  assert.ok(r.langText.includes('ebible.org'), 'the ebible.org note did not return after picking a language');
});
