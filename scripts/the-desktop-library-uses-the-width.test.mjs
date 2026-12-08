// ON A COMPUTER, THE LIBRARY HALF KEEPS ITS COUNTERS ON ONE ROW AND ITS MODULES ONE PER ROW.
// Run: node --test scripts/the-desktop-library-uses-the-width.test.mjs
//
// (PLAN-bible-webapp-desktop-space B4/B5, REWORKED by PLAN-desktop-library-2026-12-08 S3/D2.) The Library is now the RIGHT HALF of a two-column page
// (~430px at a 1280 window), so the 2 x 2 module grid of the first round is gone (it would wrap "Commentaries & Cross refs") and the counters are
// measured INSIDE the half, in the WHOLE app (openApp), not in a bare LibraryHome in a 1180px page. Counters are navigation and still show at zero.
// The phone test still drives the real LibraryHome with ctx.desktop false.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, mountLibrary, openBrowser, pageFor, startGateway } from './desktop-space-harness.mjs';
import { bootLibrary } from './desktop-library-world.mjs';

let B = null, gw = null;
before(async () => { B = await openBrowser(); if (CHROME) gw = await startGateway(); });
after(() => { B && B.close(); try { gw && gw.stop(); } catch {} });
const skip = !CHROME ? 'no chromium' : false;

const PROBE = `() => {
  const sc = document.querySelector('#col > div.no-scrollbar'), kids = [...sc.children];
  const r = e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), bottom: Math.round(b.bottom) }; };
  const strip = kids[0], grid = kids[2];
  return { strip: r(strip), counters: [...strip.children].map(r), tiles: [...grid.children].map(r), grid: r(grid) };
}`;
const HALF_PROBE = `JSON.stringify((() => {
  const half = document.querySelector('[data-lib-half="library"]'), hb = half.getBoundingClientRect();
  const r = e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right) }; };
  const counters = [...half.querySelectorAll('button')].filter(b => /^\\d+(Highlights|Bookmarks|Notes)$/.test(b.textContent.trim()));
  const tiles = [...half.querySelectorAll('div')].filter(d => d.style.cursor === 'pointer' && /^(Bibles|Commentaries|Dictionaries|Journals)/.test(d.textContent));
  return { half: r(half), counters: counters.map(c => ({ ...r(c), name: c.textContent.trim().replace(/^\\d+/, ''), clipped: c.scrollWidth > c.clientWidth
      // scrollWidth does NOT see content spilling into the button's own padding, and a flex child can shrink to 0 wide: so every child must also sit
      // INSIDE the content box and keep a real size (the first sabotage of this test passed on scrollWidth alone)
      || [...c.children].some(k => { const kb = k.getBoundingClientRect(), cb = c.getBoundingClientRect(), cs = getComputedStyle(c);
           return kb.width < 1 || kb.right > cb.right - parseFloat(cs.paddingRight) + 1 || kb.left < cb.left + parseFloat(cs.paddingLeft) - 1; }),
      // the label sits UNDER the icon + number: its top is at or below the number's bottom (uniform: all three alike, at every width)
      labelBelow: (() => { const k = [...c.children]; return k.length === 3 && k[2].getBoundingClientRect().top >= k[1].getBoundingClientRect().bottom - 1; })() })),
    tiles: tiles.map(t => ({ ...r(t), name: t.textContent.trim().match(/^(Bibles|Commentaries|Dictionaries|Journals)/)[1] })) };
})())`;
async function inHalf(width) { const a = await bootLibrary({ gw, width }); try { return JSON.parse(await a.ev(HALF_PROBE)); } finally { a.close(); } }

for (const w of [1120, 1280, 1440]) {
  test(`at ${w} the three counters sit in the Library half on ONE row, none clipped, still all three (shown at zero)`, { skip, timeout: 120000 }, async () => {
    const m = await inHalf(w);
    assert.deepEqual(m.counters.map(c => c.name), ['Highlights', 'Bookmarks', 'Notes'], 'Highlights, Bookmarks and Notes must all stay (they are navigation)');
    assert.ok(m.counters.every(c => Math.abs(c.y - m.counters[0].y) <= 1), 'the counters are not on one row');
    assert.ok(m.counters.every(c => c.x >= m.half.x - 1 && c.right <= m.half.right + 1), 'a counter pokes out of the Library half');
    assert.ok(m.counters.every(c => !c.clipped), 'a counter label is clipped (scrollWidth > clientWidth): ' + JSON.stringify(m.counters.map(c => c.clipped)));
    assert.deepEqual(m.counters.map(c => c.labelBelow), [true, true, true], 'the labels do not ALL sit under their numbers (a mix of wrapped and unwrapped)');
    assert.ok(m.counters.every(c => c.h <= 64), `a counter is ${Math.max(...m.counters.map(c => c.h))}px tall, over the 64px of a slim row`);
  });
}

test('at 1440 the four module rows are ONE PER ROW in the Library half, in the same order, each a full-size tap target', { skip, timeout: 120000 }, async () => {
  const m = await inHalf(1440);
  assert.deepEqual(m.tiles.map(t => t.name), ['Bibles', 'Commentaries', 'Dictionaries', 'Journals'], 'the module rows changed order or count');
  assert.ok(m.tiles.every((t, i) => i === 0 || t.y > m.tiles[i - 1].y), 'two module rows share a row: they are not one per row');
  assert.ok(m.tiles.every(t => t.h >= 44), 'a tap target shrank below 44px');
  assert.ok(m.tiles.every(t => t.x >= m.half.x - 1 && t.right <= m.half.right + 1), 'a module row pokes out of the half');
});

test('the same screen on a phone is unchanged: tall stacked counters and one module per row', { skip, timeout: 60000 }, async () => {
  const L = mountLibrary({ desktop: false, width: 390 });
  const m = await B.measure(pageFor(L.tree, { desktop: false, wrap: true }), { width: 390 }, PROBE);
  assert.ok(m.strip.h > 64, `the phone counters strip is ${m.strip.h}px: the desktop row leaked into the phone layout`);
  assert.ok(m.tiles.every((t, i) => i === 0 || t.y > m.tiles[i - 1].y), 'module rows are not one per row on a phone');
});
