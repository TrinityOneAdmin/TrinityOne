// COMPARE ON A PHONE WITH ONE BIBLE STILL OFFERS THE SECOND-TRANSLATION CHIP (so a Bible can be added from it), as on a computer.
// Run: node --test scripts/the-phone-compare-offers-the-second-version.test.mjs
// The WHOLE app in Chromium at phone widths. Nothing matches text in app/*.jsx (rule 3): a rect, a click and the dialog the click opens.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { CHROME, sleep, startGateway, openApp, churchSeed } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, SEED = null;
// the four first-run reader tips are marked seen: on a fresh profile a tip floats over the version chips and would be what a hit test lands on
before(async () => { if (!CHROME) return; gw = await startGateway(); SEED = { ...(await churchSeed(null)), ...Object.fromEntries(['verse', 'version', 'listen', 'study'].map(k => ['trinityone.tour.tip.' + k, 1])) }; });
after(() => { try { gw && gw.stop(); } catch {} });
const CHIP = `document.querySelector('[data-read-bar] [data-tour="compare-version"]')`;

for (const width of [390, 360, 412]) {
  test(`PHONE (${width}), ONE Bible installed, compare on: the second-version chip is in the toolbar, reads the real abbreviation, opens the sheet with "Add a translation", and nothing overflows`, { skip, timeout: 300000 }, async () => {
    const a = await openApp({ port: gw.port, width, height: 800, seed: SEED, path: '/index.html?tab=read', mobile: true });
    try {
      await a.waitFor(`document.querySelector('[data-read-bar]') && document.querySelector('#rv-1')`, 'the phone reader', 150000); await sleep(1500);
      assert.equal(await a.ev(`Bible.versions().length`), 1, 'this test needs exactly one Bible installed');
      assert.equal(await a.ev(`!${CHIP}`), true, 'the compare chip is there before compare is on');
      await a.ev(`document.querySelector('[aria-label="Compare translations"]').click()`); await sleep(900);
      const m = JSON.parse(await a.ev(`JSON.stringify((() => { const c = ${CHIP}; if (!c) return null; const b = c.getBoundingClientRect();
        const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return { text: c.textContent.trim(), w: b.width, h: b.height, inView: b.x >= 0 && b.right <= innerWidth, hit: !!e && c.contains(e), ver: Bible.versions()[0].abbr }; })())`));
      assert.ok(m, 'no second-version chip on the phone toolbar with compare on and one Bible installed');
      assert.equal(m.text, m.ver, 'the chip should read the real abbreviation (' + m.ver + '), it reads "' + m.text + '"');
      assert.ok(m.w > 20 && m.inView && m.hit, 'the chip is not a visible, clickable part of the bar: ' + JSON.stringify(m));
      const lay = JSON.parse(await a.ev(`JSON.stringify((() => { const bar = document.querySelector('[data-read-bar]'); const c = ${CHIP}.getBoundingClientRect();
        const v = document.querySelector('[data-read-bar] [data-tour="version"]').getBoundingClientRect();
        return { over: bar.scrollWidth - bar.clientWidth, docOver: document.documentElement.scrollWidth - innerWidth, sameRow: Math.abs(c.y - v.y) < 4, chipH: c.height, verH: v.height }; })())`));
      assert.ok(lay.over <= 0 && lay.docOver <= 0, `the phone toolbar overflows with the chip in it: ${JSON.stringify(lay)}`);
      assert.ok(lay.sameRow && lay.chipH < 60, `the chip wrapped to its own line: ${JSON.stringify(lay)}`);
      if (process.env.TRIN_SHOTS) { const r = await a.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${process.env.TRIN_SHOTS}/phone-compare-${width}.png`, Buffer.from(r.data, 'base64')); }
      await a.ev(`${CHIP}.click()`); await sleep(900);
      assert.equal(await a.ev(`!![...document.querySelectorAll('[role="dialog"]')].find(x => /Add a translation/.test(x.textContent))`), true, 'clicking the chip did not open the version sheet with "Add a translation"');
    } finally { a.close(); }
  });
}
