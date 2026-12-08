// ROUND 5: THE FIRST-RUN READER TIP MUST NOT FLOAT OVER A SHEET THAT OPENS AFTER IT.
// Run: node --test scripts/the-reader-tip-never-covers-a-sheet.test.mjs
// The WHOLE app in Chromium on a FRESH profile (no tour flags in the seed). Nothing matches text in app/*.jsx (rule 3): a tip is a node in the page, a sheet is
// a click, "covered" is elementFromPoint. The tour's design is "seen when drawn, dropped when covered": a covered tip does NOT come back (the full tour can be
// replayed from Help); these tests pin exactly that. Phone tips now hide promptly under any sheet; the desktop More menu is a blocker too.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, sleep, startGateway, openApp, churchSeed } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, SEED = null;
before(async () => { if (!CHROME) return; gw = await startGateway(); SEED = await churchSeed(null); });
after(() => { try { gw && gw.stop(); } catch {} });
const TIP = `document.querySelector('[data-member-tour="tip-card"]')`;
async function fresh({ width = 1280, height = 900, mobile = false } = {}) {
  const a = await openApp({ port: gw.port, width, height, seed: SEED, path: '/index.html?tab=read', mobile });
  await a.waitFor(`document.querySelector('#rv-1')`, 'the reader', 150000);
  await a.waitFor(TIP, 'the first-run reader tip', 60000);
  // let the page go QUIET first: any other re-render of the app after the sheet opens would re-read the blocker for the tour by accident and hide the very
  // bug this file tests (measured: with the watch timer off, the host did not render again for 1.5s after the sheet opened and the tip stayed up)
  await sleep(2000);
  return a;
}
const tipBox = a => a.ev(`JSON.stringify((() => { const t = ${TIP}; if (!t) return null; const b = t.getBoundingClientRect(); const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, hit: !!e && t.contains(e) }; })())`).then(JSON.parse);
const coveredAt = (a, x, y) => a.ev(`(() => { const e = document.elementFromPoint(${x}, ${y}); return !!(e && e.closest('[data-member-tour]')); })()`);
const gone = async (a, ms = 1500) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await a.ev(`!${TIP}`)) return true; await sleep(100); } return false; };
const stays = async (a, ms = 1800) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await a.ev(`!!${TIP}`)) return false; await sleep(150); } return true; };
async function esc(a) {
  await a.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await a.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(500);
}

test('1. on a fresh profile at 1280 the reader tip is up and is the thing at its own centre', { skip, timeout: 300000 }, async () => {
  const a = await fresh();
  try { const b = await tipBox(a); assert.ok(b && b.w > 50 && b.hit, 'no visible reader tip: ' + JSON.stringify(b)); } finally { a.close(); }
});

test('2. opening Plans takes the tip away promptly: nothing from the tour is at the place it was', { skip, timeout: 300000 }, async () => {
  const a = await fresh();
  try {
    const b = await tipBox(a);
    await a.ev(`document.querySelector('[data-read-plans]').click()`);
    await a.waitFor(`document.querySelector('[role="dialog"][aria-label="Reading plans"]')`, 'the Plans sheet', 20000);
    assert.equal(await gone(a), true, 'the tip is STILL on screen over the Plans sheet');
    assert.equal(await coveredAt(a, b.x, b.y), false, 'the tour is still the thing at the tip\'s old place');
  } finally { a.close(); }
});

test('3. closing the sheet does NOT bring the SAME tip back: it was seen when drawn and dropped when covered (the next unseen tip may follow; the full tour is replayed from Help)', { skip, timeout: 300000 }, async () => {
  const a = await fresh();
  try {
    const first = await a.ev(`${TIP}.textContent`);
    await a.ev(`document.querySelector('[data-read-plans]').click()`);
    await a.waitFor(`document.querySelector('[role="dialog"][aria-label="Reading plans"]')`, 'the Plans sheet', 20000);
    assert.equal(await gone(a), true, 'the tip did not go');
    await esc(a);
    assert.equal(await a.ev(`!document.querySelector('[role="dialog"][aria-label="Reading plans"]')`), true, 'the sheet did not close');
    await sleep(2500);
    const after = await a.ev(`(() => { const t = ${TIP}; return t ? t.textContent : null; })()`);
    assert.notEqual(after, first, 'the SAME tip ("' + String(first).slice(0, 40) + '") came back after the sheet closed');
  } finally { a.close(); }
});

test('4. an idle tip costs no renders: with the tip up and nothing opened, the timer forces ZERO host renders in 2s', { skip, timeout: 300000 }, async () => {
  const a = await fresh();
  try {
    await a.ev(`window.__memberTourForces = 0`);
    await sleep(2000);
    assert.equal(await a.ev(`window.__memberTourForces`), 0, 'the watch timer forced renders although nothing changed');
    assert.equal(await a.ev(`!!${TIP}`), true, 'the tip went away by itself');
  } finally { a.close(); }
});

test('5. PHONE (390, mobile): tapping a verse opens the verse sheet and the tip hides promptly under it', { skip, timeout: 300000 }, async () => {
  const a = await fresh({ width: 390, height: 800, mobile: true });
  try {
    await a.ev(`[...document.querySelector('#rv-1').querySelectorAll('span')].forEach((x, i) => { if (i < 3) x.click(); })`);   // tap the verse text
    await sleep(900);
    // the verse card is a passthrough sheet (not aria-modal), so "a sheet is open" is read off the app's own back stack, which every sheet joins
    assert.equal(await a.ev(`(window.__trinityBackStack || []).some(e => e && !e.memberTour)`), true, 'tapping the verse did not open a sheet, so this does not test a tip under a sheet');
    assert.equal(await gone(a), true, 'the phone tip is still on screen over the verse sheet');
  } finally { a.close(); }
});

test('6. the desktop More menu is a blocker too: opening it hides the tip', { skip, timeout: 300000 }, async () => {
  const a = await fresh({ width: 960 });
  try {
    assert.equal(await a.ev(`!!document.querySelector('[data-read-more]')`), true, 'no More button at 960');
    await a.ev(`document.querySelector('[data-read-more]').click()`);
    await sleep(500);
    assert.equal(await gone(a), true, 'the tip is still on screen over the More menu');
  } finally { a.close(); }
});
