// DESKTOP ROUND 4, ITEM 4: COMPARE ON A COMPUTER WITH ONE BIBLE STILL OFFERS THE SECOND-TRANSLATION CHIP (so a Bible can be added from it).
// Run: node --test scripts/the-desktop-compare-offers-the-second-version.test.mjs
// The WHOLE app in Chromium at 1280. Nothing matches text in app/*.jsx (rule 3): a rect, a click and the dialog the click opens.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, sleep, startGateway, openApp, churchSeed } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, SEED = null;
before(async () => { if (!CHROME) return; gw = await startGateway(); SEED = await churchSeed(null); });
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
