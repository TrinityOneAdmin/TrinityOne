// DESKTOP ROUND 4, ITEM 2: PLANS IS A FLOATING SHEET OVER THE BIBLE, NOT A PAGE THAT REPLACES IT.
// Run: node --test scripts/the-desktop-plans-opens-as-a-sheet.test.mjs
// Against the WHOLE APP (index.html off a throwaway gateway, real Chromium, Emulation.setDeviceMetricsOverride). Nothing matches text in app/*.jsx
// (CLAUDE.md rule 3): every claim is a rect, a hit test, a focus or a key press on the shipped page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CHROME, sleep, startGateway, openApp, churchSeedKeyed, publishChurchDocs } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
const SHOTS = join(homedir(), 'trin-shots');
let gw = null, K = null;
const opened = [];
const PLAN = { id: 'r4plan', title: 'Round four plan', sub: 'A test plan', len: 2, days: [{ d: 1, label: 'Opening words', ref: 'John 1:1-5' }, { d: 2, label: 'The light', ref: 'John 1:6-10' }] };

before(async () => {
  if (!CHROME) return;
  K = await churchSeedKeyed(); gw = await startGateway({ churchNpub: K.npub });
  const now = Math.floor(Date.now() / 1000);
  const acks = await publishChurchDocs(gw.port, K.sk, [{ d: 'trinityone/devotional:r4d1', created_at: now - 60, body: { id: 'r4d1', title: 'Round four devotional', ref: 'John 1', type: 'txt', text: 'A short reflection.' } }]);
  assert.ok(acks.every(a => a[0] === true), 'the relay refused a church write: ' + JSON.stringify(acks));
});
after(() => { opened.forEach(a => { try { a.close(); } catch {} }); try { gw && gw.stop(); } catch {} });

const DIALOG = `document.querySelector('[role="dialog"][aria-label="Reading plans"]')`;
const READY = `document.querySelector('[data-read-bar]') && document.querySelector('#rv-1') && document.querySelector('.t1-study')`;
async function app({ width = 1280, height = 900, path = '/index.html?tab=read', mobile = false, ready = READY, seed = K.seed } = {}) {
  const a = await openApp({ port: gw.port, width, height, seed, path, mobile });
  opened.push(a);
  await a.waitFor(ready, 'the app at ' + width, 150000);
  await sleep(1200);
  return a;
}
const J = (a, expr) => a.ev(`JSON.stringify(${expr})`).then(JSON.parse);
async function key(a, k) {   // a REAL key press at whatever has focus
  const code = k === 'Escape' ? 27 : 0;
  await a.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: code });
  await a.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code });
  await sleep(350);
}
const seedPlan = a => a.ev(`(() => { MyData.settings.set('myPlans', [${JSON.stringify(PLAN)}]); return true; })()`);
const plansBtn = `document.querySelector('[data-read-plans]')`;
const openSheet = async a => { await a.ev(`${plansBtn}.click()`); await a.waitFor(DIALOG, 'the Plans sheet', 20000); await sleep(400); };
const hasDialog = a => a.ev(`!!${DIALOG}`);
const clickText = (a, txt) => a.ev(`(() => { const e = [...document.querySelectorAll('*')].filter(x => x.children.length === 0 && x.textContent.trim() === ${JSON.stringify(txt)}).pop(); if (!e) return false; e.click(); return true; })()`);
// the reader's own scroller: the nearest scrollable ancestor of verse 1
const SCROLLER = `(() => { let e = document.querySelector('#rv-1'); while (e && !(e.scrollHeight > e.clientHeight + 50 && /(auto|scroll)/.test(getComputedStyle(e).overflowY))) e = e.parentElement; return e; })()`;
const detailRect = `(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(x => x.getAttribute('aria-label') !== 'Reading plans' && /Round four plan/.test(x.textContent)); if (!d) return null; const r = d.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, el: d }; })()`;

test('1. Plans in the toolbar opens a centred 760-880px sheet over a reader that stays mounted at its scroll position, study panel included', { skip, timeout: 300000 }, async () => {
  const a = await app();
  try {
    await seedPlan(a);
    assert.equal(await a.ev(`!!${SCROLLER}`), true, 'the reader has no scroller to test the position of');
    await a.ev(`${SCROLLER}.scrollTop = 600`); await sleep(300);
    const before = await a.ev(`${SCROLLER}.scrollTop`);
    assert.ok(before >= 500, 'could not scroll the reader (' + before + ')');
    await openSheet(a);
    const m = await J(a, `(() => { const d = ${DIALOG}.getBoundingClientRect(); const box = ${DIALOG}.parentElement.getBoundingClientRect();
      return { w: d.width, cx: d.x + d.width / 2, bcx: box.x + box.width / 2, top: d.y, bh: box.height, h: d.height,
        verse: !!document.querySelector('#rv-1'), study: !!document.querySelector('.t1-study'), plansTitle: /Reading Plans/.test(${DIALOG}.textContent),
        tabsInside: !!${DIALOG}.querySelector('[data-read-plans]') }; })()`);
    assert.ok(m.w >= 760 && m.w <= 880, `the sheet is ${m.w}px wide, wanted 760-880`);
    assert.ok(Math.abs(m.cx - m.bcx) <= 2, `the sheet is not centred over the content area (${m.cx} vs ${m.bcx})`);
    assert.ok(m.top > 8 && m.h < m.bh, 'the sheet fills the whole area instead of floating');
    assert.equal(m.verse, true, 'the reader (verse 1) is gone from the page while Plans is open');
    assert.equal(m.study, true, 'the study panel is gone from the page while Plans is open');
    assert.equal(m.plansTitle, true, 'the Reading Plans screen is not what the sheet holds');
    assert.equal(m.tabsInside, false, 'the sheet carries its own Bible | Plans switch');
    await a.ev(`document.querySelector('[role="dialog"][aria-label="Reading plans"] [aria-label="Close"]').click()`); await sleep(500);
    assert.equal(await hasDialog(a), false, 'the X did not close the sheet');
    assert.equal(await a.ev(`${SCROLLER}.scrollTop`), before, 'the reading position moved while Plans was open and closed');
  } finally { a.close(); }
});

test('2. The X, Escape and a click on the dimmed backdrop each close it; a click inside the sheet does not', { skip, timeout: 300000 }, async () => {
  const a = await app();
  try {
    await openSheet(a);
    await a.ev(`${DIALOG}.querySelector('h1').click()`); await sleep(300);
    assert.equal(await hasDialog(a), true, 'a click INSIDE the sheet closed it');
    await a.ev(`document.querySelector('[data-plans-backdrop]').click()`); await sleep(500);
    assert.equal(await hasDialog(a), false, 'the backdrop did not close it');
    await openSheet(a);
    await key(a, 'Escape');
    assert.equal(await hasDialog(a), false, 'Escape did not close it');
    await openSheet(a);
    await a.ev(`${DIALOG}.querySelector('[aria-label="Close"]').click()`); await sleep(500);
    assert.equal(await hasDialog(a), false, 'the X did not close it');
  } finally { a.close(); }
});

test('3. Focus moves into the sheet when it opens and back to the Plans button when it closes', { skip, timeout: 300000 }, async () => {
  const a = await app();
  try {
    await a.ev(`${plansBtn}.focus()`);
    await openSheet(a); await sleep(400);
    assert.equal(await a.ev(`${DIALOG}.contains(document.activeElement)`), true, 'focus did not move into the sheet');
    await key(a, 'Escape'); await sleep(400);
    assert.equal(await a.ev(`document.activeElement === ${plansBtn}`), true, 'focus did not return to the Plans button: ' + await a.ev(`document.activeElement && document.activeElement.outerHTML.slice(0, 80)`));
  } finally { a.close(); }
});

test('4. When Plans has moved into the More menu its row opens the same sheet, and focus returns to More', { skip, timeout: 300000 }, async () => {
  const a = await app({ width: 960 });
  try {
    assert.equal(await a.ev(`!${plansBtn}`), true, 'at 960 the Plans button is still in the bar, so this width does not exercise the More menu');
    await a.ev(`document.querySelector('[data-read-more]').click()`); await sleep(500);
    assert.equal(await a.ev(`!!document.querySelector('[data-more-row="plans"]')`), true, 'More has no Plans row');
    await a.ev(`document.querySelector('[data-more-row="plans"]').click()`);
    await a.waitFor(DIALOG, 'the sheet from the More row', 20000);
    await key(a, 'Escape'); await sleep(400);
    assert.equal(await hasDialog(a), false, 'the sheet did not close');
    assert.equal(await a.ev(`document.activeElement === document.querySelector('[data-read-more]')`), true, 'focus did not land on the More button');
  } finally { a.close(); }
});

test('5. Starting a plan day from the sheet closes it and the passage is in the reader with the plan bar', { skip, timeout: 300000 }, async () => {
  const a = await app();
  try {
    await seedPlan(a); await sleep(600);
    await openSheet(a);
    assert.equal(await clickText(a, 'Round four plan'), true, 'the plan is not listed in My Plans');
    await a.waitFor(detailRect + ' && true', 'the plan detail', 20000);
    assert.equal(await clickText(a, 'Opening words'), true, 'no day 1 in the plan detail');
    await sleep(1200);
    assert.equal(await hasDialog(a), false, 'the sheet is still open after starting a day');
    assert.equal(await a.ev(`!!document.querySelector('[data-testid="plan-read-bar"]')`), true, 'no plan bar: the reader is not showing the plan day');
    assert.equal(await a.ev(`!!document.querySelector('#rv-1') && !!document.querySelector('[data-read-bar]')`), true, 'the reader is not showing');
  } finally { a.close(); }
});

test('6. A plan detail opens ABOVE the sheet; the first Escape closes only the detail, the second the sheet', { skip, timeout: 300000 }, async () => {
  const a = await app();
  try {
    await seedPlan(a); await sleep(600);
    await openSheet(a);
    await clickText(a, 'Round four plan'); await sleep(900);
    const r = await J(a, `(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(x => x.getAttribute('aria-label') !== 'Reading plans' && /Round four plan/.test(x.textContent)); if (!d) return null;
      const b = d.getBoundingClientRect(); const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { onTop: !!e && d.contains(e), w: b.width, sheetW: ${DIALOG}.getBoundingClientRect().width }; })()`);
    assert.ok(r, 'the plan detail did not open');
    assert.equal(r.onTop, true, 'HIT TEST: the plan detail is underneath the sheet');
    assert.ok(r.w > r.sheetW, `the detail is ${r.w}px, no wider than the ${r.sheetW}px sheet: it is clipped inside it instead of full-window as before`);
    await key(a, 'Escape');
    assert.equal(await a.ev(`!!${DIALOG}`), true, 'the first Escape closed the SHEET as well as the detail');
    assert.equal(await a.ev(`!([...document.querySelectorAll('[role="dialog"]')].find(x => x.getAttribute('aria-label') !== 'Reading plans' && /Round four plan/.test(x.textContent)))`), true, 'the first Escape did not close the detail');
    await key(a, 'Escape');
    assert.equal(await hasDialog(a), false, 'the second Escape did not close the sheet');
  } finally { a.close(); }
});

test('6b. A church devotional opens ABOVE the sheet the same way', { skip, timeout: 400000 }, async () => {
  const a = await app({ ready: READY });
  try {
    await openSheet(a);
    await a.waitFor(`(() => { const b = [...${DIALOG}.querySelectorAll('div')].find(x => x.children.length === 0 && /^Devotionals$/.test(x.textContent.trim())); return true; })()`, 'the sheet', 5000);
    await a.ev(`[...${DIALOG}.querySelectorAll('button')].find(b => /^Devotionals$/.test(b.textContent.trim())).click()`);
    await a.waitFor(`/Round four devotional/.test(${DIALOG}.textContent)`, 'the church devotional to arrive (member-gated read)', 120000);
    await clickText(a, 'Round four devotional'); await sleep(900);
    const r = await J(a, `(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(x => x.getAttribute('aria-label') !== 'Reading plans' && /Round four devotional/.test(x.textContent)); if (!d) return null;
      const b = d.getBoundingClientRect(); const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { onTop: !!e && d.contains(e) }; })()`);
    assert.ok(r, 'the devotional did not open');
    assert.equal(r.onTop, true, 'HIT TEST: the devotional is underneath the sheet');
    await key(a, 'Escape');
    assert.equal(await a.ev(`!!${DIALOG}`), true, 'the first Escape closed the sheet as well as the devotional');
    await key(a, 'Escape');
    assert.equal(await hasDialog(a), false, 'the second Escape did not close the sheet');
  } finally { a.close(); }
});

test('7. The floating chapter pager is hidden while the sheet is open and comes back after', { skip, timeout: 300000 }, async () => {
  const a = await app();
  try {
    assert.equal(await a.ev(`!!document.querySelector('[data-reader-pager]')`), true, 'no pager to begin with');
    await openSheet(a);
    assert.equal(await a.ev(`!!document.querySelector('[data-reader-pager]')`), false, 'the pager is still there under the sheet');
    await key(a, 'Escape');
    assert.equal(await a.ev(`!!document.querySelector('[data-reader-pager]')`), true, 'the pager did not come back');
  } finally { a.close(); }
});

test('8. Shrinking the window under 900 with the sheet open gives the phone page (Plans with its own Bible | Plans switch); widening opens the sheet again', { skip, timeout: 300000 }, async () => {
  const a = await app();
  try {
    await openSheet(a);
    await a.setSize(899); await sleep(1000);
    assert.equal(await hasDialog(a), false, 'the sheet is still up at 899');
    assert.equal(await a.ev(`/Reading Plans/.test(document.body.innerText) && !!document.querySelector('[data-read-plans]')`), true, 'the full-page Plans (with its Bible | Plans switch) is not what shows at 899');
    await a.setSize(1280); await sleep(1000);
    assert.equal(await hasDialog(a), true, 'widening did not bring the sheet back');
  } finally { a.close(); }
});

test('9. PHONE (390, mobile): Plans is still the full-page screen that replaces the reader, no dialog', { skip, timeout: 300000 }, async () => {
  const a = await app({ width: 390, height: 800, mobile: true, ready: `document.querySelector('#rv-1')` });
  try {
    await sleep(800);
    await a.ev(`${plansBtn}.click()`); await sleep(900);
    assert.equal(await hasDialog(a), false, 'a phone got the sheet');
    assert.equal(await a.ev(`!document.querySelector('#rv-1') && /Reading Plans/.test(document.body.innerText)`), true, 'the phone did not show the full-page Plans in place of the reader');
  } finally { a.close(); }
});

test('10. ?tab=plans on a desktop opens the sheet over a mounted reader', { skip, timeout: 300000 }, async () => {
  const a = await app({ path: '/index.html?tab=plans', ready: `document.querySelector('[role="dialog"][aria-label="Reading plans"]')` });
  try {
    assert.equal(await a.ev(`!!document.querySelector('#rv-1') && !!document.querySelector('.t1-study')`), true, 'the reader is not mounted under the deep-linked sheet');
  } finally { a.close(); }
});

test('11. The NATIVE app (Capacitor, 1280 wide: a tablet) keeps the full-page Plans, no dialog', { skip, timeout: 300000 }, async () => {
  // A stub Capacitor shell that is there from the first script stops the app booting at all (it expects the real native plugins), so the shell is
  // announced AFTER the app is up and the window is resized to make the app re-read it: the gate is evaluated on every render.
  const a = await app({ path: '/index.html?tab=plans', ready: DIALOG });
  try {
    assert.equal(await hasDialog(a), true, 'the browser at 1280 should have the sheet before the shell is announced');
    await a.ev(`window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} }`);
    await a.setSize(1281); await sleep(1500);
    assert.equal(await hasDialog(a), false, 'a native app got the desktop sheet');
    assert.equal(await a.ev(`!document.querySelector('#rv-1') && /Reading Plans/.test(document.body.innerText)`), true, 'native Plans is not the full-page screen in place of the reader');
  } finally { a.close(); }
});

test('SHOT: the sheet at 1900x1000, for a person to look at', { skip, timeout: 300000 }, async () => {
  const a = await app({ width: 1900, height: 1000, seed: { ...K.seed, 'trinityone.tour.bible': 1, 'trinityone.tour.community': 1 } });   // first-run tips off so the picture is of the sheet
  try {
    await seedPlan(a); await sleep(600);
    await openSheet(a); await sleep(600);
    await a.ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Got it'); if (b) b.click(); })()`); await sleep(600);   // the first-run reader tip (it draws above the sheet)
    const r = await a.send('Page.captureScreenshot', { format: 'png' });
    if (process.env.TRIN_SHOTS) {   // the picture is written only when asked for (TRIN_SHOTS=1); the sheet assertion below always runs
      mkdirSync(SHOTS, { recursive: true });
      writeFileSync(join(SHOTS, 'round4-plans-sheet-1900.png'), Buffer.from(r.result.data, 'base64'));
    }
    assert.equal(await hasDialog(a), true);
  } finally { a.close(); }
});
