// THE BOOKMARK BAR DOES NOT COVER A SECTION HEADING.
// Run: node --test scripts/a-bookmark-bar-does-not-cover-a-heading.test.mjs
//
// The USFM parser hangs a heading on the END of the verse before it (Philippians 4:9 ends with "The Generosity of
// the Philippians" and its parallel reference), and at a chapter start on the START of verse 1. The reader wrapped a
// bookmarked verse's whole html in the clay-bar span, so the bar ran down over the heading. The point of use: the
// real member app in headless Chromium against a throwaway gateway, the shipped BSB, assertions read off the
// rendered DOM and computed style (rule 3: nothing matches app/*.jsx text).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';

const CHROME = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => existsSync(p));
const PORT = 8956, CDP = 9387;   // unique across scripts/*.test.mjs and scripts/*.probe.mjs
const ROOT = new URL('..', import.meta.url).pathname;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let relay, dataDir, chr, ws, prof, send;
const errors = [];

before(async () => {
  await requireFreePort(PORT, 'a-bookmark-bar-does-not-cover-a-heading.test.mjs');
  await requireFreePort(CDP, 'a-bookmark-bar-does-not-cover-a-heading.test.mjs (Chrome debug port)');
  if (!CHROME) return;
  dataDir = mkdtempSync(join(tmpdir(), 'trin-bmbar-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(getPublicKey(generateSecretKey())), RELAY_MAX_EVENTS: '2000' },
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(200); }
  const BLOCK_PROD = '--host-resolver-rules=MAP app.trinityone.church 127.0.0.1:9, MAP *.ts.net 127.0.0.1:9, MAP trinityone.church 127.0.0.1:9';
  prof = mkdtempSync(join(tmpdir(), 'trin-bmbar-chr-'));
  // a phone-width window: the device was 360 CSS px wide
  chr = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, '--no-sandbox', '--disable-gpu',
    BLOCK_PROD, `--user-data-dir=${prof}`, '--window-size=380,900', `http://127.0.0.1:${PORT}/?tab=read`],
    { stdio: 'ignore', cwd: prof });
  let targets = null;
  for (let i = 0; i < 40 && !targets; i++) { await sleep(400); try { targets = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); } catch {} }
  assert.ok(targets && targets.length, 'chromium never exposed a debug target');
  const page = targets.find(t => t.type === 'page') || targets[0];
  ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 5e8 });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  let id = 0; const pend = new Map();
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.method === 'Runtime.exceptionThrown') { const e = m.params.exceptionDetails; errors.push((e.exception?.description || e.text || '').split('\n')[0]); }
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  });
  send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable');
  await send('Page.enable');
  await settle();
});
after(() => {
  try { ws && ws.close(); } catch {}
  try { chr && chr.kill('SIGKILL'); } catch {}
  try { relay && relay.kill('SIGKILL'); } catch {}
  try { rmSync(prof, { recursive: true, force: true }); } catch {}
  try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

async function evalIn(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  const d = r && r.result;
  if (d && d.exceptionDetails) throw new Error('page threw: ' + (d.exceptionDetails.exception?.description || d.exceptionDetails.text));
  return d && d.result ? d.result.value : undefined;
}
async function evalSoft(expr) { try { return await evalIn(expr); } catch { return undefined; } }
async function settle() {
  for (let i = 0; i < 160; i++) { if (await evalSoft('!!(window.Bible && window.Bible.loaded === true && window.Bible.loading === false)')) break; await sleep(250); }
  for (let i = 0; i < 60; i++) { if (await evalSoft('!!document.getElementById("rv-2")')) break; await sleep(250); }
  await sleep(1200);   // fonts and layout settle before anything is measured
}
// Open a chapter by the reader's own remembered place (trinityone.readLoc.<translation>) and a real reload.
async function openChapter(book, chap) {
  await evalIn(`localStorage.setItem('trinityone.readLoc.' + window.Bible.activeVersion, JSON.stringify({ book: ${book}, chap: ${chap} })); window.__marker = 1; true`);
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/?tab=read` });
  for (let i = 0; i < 160; i++) { if (await evalSoft('typeof window.__marker === "undefined"') === true) break; await sleep(250); }
  await settle();
}
// the bar spans: elements in the reader whose computed left border is a solid line >= 1.5px
const bars = () => evalIn(`(() => {
  const body = document.querySelector('.reader-body');
  const bars = [...body.querySelectorAll('span')].filter(e => { const c = getComputedStyle(e); return c.borderLeftStyle === 'solid' && parseFloat(c.borderLeftWidth) >= 1.5; });
  return { bars: bars.map(b => ({ text: b.textContent, secInside: [...b.querySelectorAll('.sec, .parref')].map(h => h.textContent.trim()), breaksInside: b.querySelectorAll('.pp, br').length })),
           secs: [...body.querySelectorAll('.sec, .parref')].map(h => h.textContent.trim()) };
})()`);
async function bookmarkAndOpen(keys, book, chap) {
  for (const k of keys) await evalIn(`window.MyData.put('bookmarks', { id: '${k}', ref: '${k}' }); true`);
  await openChapter(book, chap);
}

test('Philippians 4:9 bookmarked: the bar covers the verse body, NOT the heading that follows it', { skip: !CHROME ? 'no chromium' : false, timeout: 180000 }, async () => {
  assert.match(String(await evalIn('window.Bible.activeVersion')), /BSB/i, 'CONTROL: the reader is not on the shipped BSB');
  await bookmarkAndOpen(['50.4.9'], 50, 4);
  const r = await bars();
  assert.ok(r.secs.some(t => /Generosity/.test(t)), 'CONTROL: the heading is not on screen, so this tests nothing: ' + JSON.stringify(r.secs));
  assert.equal(r.bars.length, 1, 'a single bookmark must show exactly one bar: ' + r.bars.length);
  const t = r.bars[0].text;
  assert.ok(t.includes('with you'), 'the bar does not cover verse 9’s body: ' + t.slice(-80));
  assert.ok(!t.includes('Generosity') && !t.includes('2 Corinthians 8'), 'THE FINDING: the clay bar is drawn over the section heading: ' + t.slice(-120));
  assert.ok(!t.includes('Now I rejoice'), 'verse 10 is not bookmarked but is inside the bar');
  assert.deepEqual(errors, [], `the app threw:\n  ${errors.join('\n  ')}`);
});

test('two adjacent bookmarked verses with no heading between: ONE continuous bar, still not over the trailing heading', { skip: !CHROME ? 'no chromium' : false, timeout: 180000 }, async () => {
  // 50.4.9 is already bookmarked by the test above (the store persists); add verse 8
  await bookmarkAndOpen(['50.4.8', '50.4.9'], 50, 4);
  const r = await bars();
  assert.equal(r.bars.length, 1, 'verses 8 and 9 have no heading between them: expected one continuous bar, got ' + r.bars.length);
  const t = r.bars[0].text;
  assert.ok(/Finally/.test(t) && t.includes('with you'), 'the one bar does not cover both verse 8 and verse 9: ' + t.slice(0, 60));
  assert.ok(!t.includes('Generosity'), 'the heading after verse 9 is inside the bar');
});

test('John 1:1 bookmarked (it OPENS with a heading): the heading is outside the bar, the verse is inside it', { skip: !CHROME ? 'no chromium' : false, timeout: 180000 }, async () => {
  await bookmarkAndOpen(['43.1.1'], 43, 1);
  const r = await bars();
  assert.ok(r.secs.length >= 1, 'CONTROL: John 1 shows no heading, so this tests nothing');
  assert.equal(r.bars.length, 1, 'expected one bar for the single bookmark, got ' + r.bars.length);
  assert.deepEqual(r.bars[0].secInside, [], 'THE FINDING: the bar is drawn over the heading John 1:1 opens with: ' + JSON.stringify(r.bars[0].secInside));
  assert.ok(r.bars[0].text.includes('In the beginning'), 'the bar does not cover verse 1’s words: ' + r.bars[0].text.slice(0, 60));
  assert.deepEqual(errors, [], `the app threw:\n  ${errors.join('\n  ')}`);
});

test('Nehemiah 2:19 bookmarked (it ENDS a paragraph): the bar stops at the verse, the paragraph break is OUTSIDE it', { skip: !CHROME ? 'no chromium' : false, timeout: 180000 }, async () => {
  // Nehemiah 2:19 ends a paragraph, so its html ends with a <br> + <span class="pp"> break. That trailing block
  // sat INSIDE the inline bar span and the clay bar bled down over the whole of verse 20 (which is NOT bookmarked).
  await bookmarkAndOpen(['16.2.19'], 16, 2);
  const r = await bars();
  assert.equal(r.bars.length, 1, 'expected one bar for the single bookmark, got ' + r.bars.length);
  assert.ok(r.bars[0].text.includes('rebelling against the king'), 'CONTROL: verse 19 is not on screen, so this tests nothing: ' + r.bars[0].text.slice(0, 60));
  assert.ok(!r.bars[0].text.includes('So I answered'), 'verse 20 is not bookmarked but its text is inside the bar: ' + r.bars[0].text.slice(-80));
  assert.equal(r.bars[0].breaksInside, 0, 'THE FINDING: the trailing paragraph break (<br>/.pp) is inside the bar span, so the inline clay bar bleeds down over verse 20');
  assert.deepEqual(errors, [], `the app threw:\n  ${errors.join('\n  ')}`);
});
