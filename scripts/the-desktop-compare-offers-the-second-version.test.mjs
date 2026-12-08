// DESKTOP ROUND 4, ITEM 4: COMPARE ON A COMPUTER WITH ONE BIBLE STILL OFFERS THE SECOND-TRANSLATION CHIP (so a Bible can be added from it).
// Run: node --test scripts/the-desktop-compare-offers-the-second-version.test.mjs
// The WHOLE app in Chromium at 1280. Nothing matches text in app/*.jsx (rule 3): a rect, a click and the dialog the click opens.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, sleep, startGateway, openApp, churchSeed } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, SEED = null;
// the four first-run reader tips are marked seen: on a fresh profile the 'version' tip floats over the version chips and would be what a hit test lands on
before(async () => { if (!CHROME) return; gw = await startGateway(); SEED = { ...(await churchSeed(null)), ...Object.fromEntries(['verse', 'version', 'listen', 'study'].map(k => ['trinityone.tour.tip.' + k, 1])) }; });
after(() => { try { gw && gw.stop(); } catch {} });
const READY = `document.querySelector('[data-read-bar]') && document.querySelector('#rv-1')`;
const CHIP = `document.querySelector('[data-read-bar] [data-tour="compare-version"]')`;

test('1280, ONE Bible installed, compare on: the second-version chip is in the toolbar, shows the real abbreviation, and opens the version sheet with the way to add a translation', { skip, timeout: 240000 }, async () => {
  const a = await openApp({ port: gw.port, width: 1280, seed: SEED, path: '/index.html?tab=read' });
  try {
    await a.waitFor(READY, 'the reader', 150000); await sleep(1200);
    const n = await a.ev(`Bible.versions().length`);
    assert.equal(n, 1, 'this test needs exactly one Bible installed; the app has ' + n);
    assert.equal(await a.ev(`!${CHIP}`), true, 'the compare chip is there before compare is on');
    await a.ev(`document.querySelector('[data-read-bar] [aria-label="Compare translations"]').click()`); await sleep(700);
    const m = JSON.parse(await a.ev(`JSON.stringify((() => { const c = ${CHIP}; if (!c) return null; const b = c.getBoundingClientRect(); const bar = document.querySelector('[data-read-bar]').getBoundingClientRect();
      const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { text: c.textContent.trim(), w: b.width, inBar: b.right <= bar.right + 1 && b.x >= bar.x, hit: !!e && c.contains(e), ver: Bible.versions()[0].abbr }; })())`));
    assert.ok(m, 'no second-version chip in the toolbar with compare on and one Bible installed');
    assert.equal(m.text, m.ver, 'the chip should read the real abbreviation (' + m.ver + '), it reads "' + m.text + '"');
    assert.ok(m.w > 20 && m.inBar && m.hit, 'the chip is not a visible, clickable part of the bar: ' + JSON.stringify(m));
    await a.ev(`${CHIP}.click()`); await sleep(900);
    assert.equal(await a.ev(`(() => { const d = [...document.querySelectorAll('[role="dialog"]')].find(x => /Add a translation/.test(x.textContent)); return !!d; })()`), true, 'clicking the chip did not open the version sheet with "Add a translation"');
    // the one-row decision still holds with the chip in it: no clipping, nothing wrapped
    await a.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await a.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(500);
    const bar = JSON.parse(await a.ev(`JSON.stringify((() => { const b = document.querySelector('[data-read-bar]'); return { over: b.scrollWidth - b.clientWidth, h: Math.round(b.getBoundingClientRect().height) }; })())`));
    assert.ok(bar.over <= 0, `the toolbar overflows by ${bar.over}px with the chip in it`);
    assert.ok(bar.h <= 70, `the toolbar is ${bar.h}px tall: it has wrapped to two rows`);
  } finally { a.close(); }
});

// ROUND 5 (a): the chip is one more control in the bar, so the one-row ladder has to COUNT it. Sweep the tight widths with ONE Bible and compare on: at every
// width the bar must not overflow, no control may be clipped, and a one-row bar stays one row (height 54) while a two-row bar is the phone's 122.
test('one Bible, compare on, 900 to 1100 wide: the bar never overflows, nothing is clipped, and a one-row bar is one row', { skip, timeout: 600000 }, async () => {
  const a = await openApp({ port: gw.port, width: 1100, seed: SEED, path: '/index.html?tab=read' });
  try {
    await a.waitFor(READY, 'the reader', 150000); await sleep(1200);
    await a.ev(`document.querySelector('[data-read-bar] [aria-label="Compare translations"]').click()`); await sleep(700);
    const seen = [];
    for (let w = 1100; w >= 900; w -= 10) {
      await a.setSize(w); await sleep(700);
      const m = JSON.parse(await a.ev(`JSON.stringify((() => { const b = document.querySelector('[data-read-bar]'); const r = b.getBoundingClientRect();
        const clipped = [...b.querySelectorAll('button')].filter(x => { const q = x.getBoundingClientRect(); return q.width > 0 && (q.right > r.right + 1 || q.x < r.x - 1); }).map(x => (x.getAttribute('aria-label') || x.textContent).trim().slice(0, 16));
        return { mode: b.getAttribute('data-read-bar'), over: b.scrollWidth - b.clientWidth, h: Math.round(r.height), clipped, more: !!document.querySelector('[data-read-more]'), chip: !!document.querySelector('[data-read-bar] [data-tour="compare-version"]') }; })())`));
      seen.push(w + ':' + m.mode + (m.more ? '+more' : '') + (m.chip ? '+chip' : ''));
      assert.ok(m.over <= 0, `at ${w} the bar overflows by ${m.over}px (${JSON.stringify(m)})`);
      assert.deepEqual(m.clipped, [], `at ${w} these controls are clipped: ${m.clipped}`);
      if (m.mode === 'one-row') assert.ok(m.h <= 70, `at ${w} a one-row bar is ${m.h}px tall`);
      assert.ok(m.chip || m.mode === 'two-row', `at ${w} the compare chip is not in the bar`);
    }
    console.log('SWEPT ' + seen.join(' '));
  } finally { a.close(); }
});

// ROUND 5 (b): the phone is unchanged: ONE Bible, compare on, there is no second chip (it appears once a second version exists).
test('PHONE (390): one Bible, compare on, there is NO second-version chip', { skip, timeout: 300000 }, async () => {
  const a = await openApp({ port: gw.port, width: 390, height: 800, seed: SEED, path: '/index.html?tab=read', mobile: true });
  try {
    await a.waitFor(`document.querySelector('#rv-1')`, 'the phone reader', 150000); await sleep(1500);
    assert.equal(await a.ev(`Bible.versions().length`), 1, 'this test needs exactly one Bible');
    await a.ev(`document.querySelector('[aria-label="Compare translations"]').click()`); await sleep(900);
    assert.equal(await a.ev(`!!document.querySelector('[aria-label="Compare translations"]')`), true, 'no compare control on the phone toolbar: the test is not exercising compare');
    assert.equal(await a.ev(`!document.querySelector('[data-tour="compare-version"]')`), true, 'the phone got a second-version chip with one Bible installed');
  } finally { a.close(); }
});
