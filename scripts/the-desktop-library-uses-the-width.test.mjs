// ON A COMPUTER, THE LIBRARY'S COUNTERS ARE ONE SLIM ROW AND ITS MODULES ARE TWO ACROSS.
// Run: node --test scripts/the-desktop-library-uses-the-width.test.mjs
//
// (PLAN-bible-webapp-desktop-space B4/B5.) The REAL LibraryHome, compiled by the build's esbuild with real app/data.jsx
// (D.COLLECTIONS = Highlights/Bookmarks/Notes, D.MODULES = 4), ctx.desktop set as app.jsx sets it, laid out in Chromium in
// index.html's own CSS. Counters are navigation and still show at zero. Delete the `ctx.desktop` branch from the screen and both go red.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, mountLibrary, openBrowser, pageFor } from './desktop-space-harness.mjs';

let B = null;
before(async () => { B = await openBrowser(); });
after(() => { B && B.close(); });
const skip = !CHROME ? 'no chromium' : false;

const PROBE = `() => {
  const sc = document.querySelector('#col > div.no-scrollbar'), kids = [...sc.children];
  const r = e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), bottom: Math.round(b.bottom) }; };
  const strip = kids[0], grid = kids[2];
  return { strip: r(strip), counters: [...strip.children].map(r), tiles: [...grid.children].map(r), grid: r(grid) };
}`;
async function lay(width, desktop) {
  const L = mountLibrary({ desktop, width });
  return B.measure(pageFor(L.tree, { desktop, wrap: true }), { width }, PROBE);
}

test('at 1440 the three counters are ONE slim row, still all three, still shown at zero', { skip, timeout: 60000 }, async () => {
  const m = await lay(1440, true);
  assert.equal(m.counters.length, 3, `${m.counters.length} counters: Highlights, Bookmarks and Notes must all stay (they are navigation)`);
  assert.ok(m.strip.h <= 64, `the counters strip is ${m.strip.h}px tall at 1440, over the 64px of a slim row`);
  assert.ok(m.counters.every(c => Math.abs(c.y - m.counters[0].y) <= 1), 'the counters are not on one row');
});

test('at 1440 the four module rows are two across (2 x 2), in the same order', { skip, timeout: 60000 }, async () => {
  const m = await lay(1440, true);
  assert.equal(m.tiles.length, 4, `${m.tiles.length} module rows`);
  assert.equal(m.tiles[0].y, m.tiles[1].y, 'tiles 1 and 2 do not share a top');
  assert.equal(m.tiles[2].y, m.tiles[3].y, 'tiles 3 and 4 do not share a top');
  assert.ok(m.tiles[1].x > m.tiles[0].x, 'tile 2 is not to the right of tile 1 (order changed)');
  assert.ok(m.tiles[2].y >= m.tiles[0].bottom, 'the second row does not sit below the first');
  assert.ok(m.tiles.every(t => t.h >= 44), 'a tap target shrank below 44px');
});

test('the same screen on a phone is unchanged: tall stacked counters and one module per row', { skip, timeout: 60000 }, async () => {
  const m = await lay(390, false);
  assert.ok(m.strip.h > 64, `the phone counters strip is ${m.strip.h}px: the desktop row leaked into the phone layout`);
  assert.ok(m.tiles.every((t, i) => i === 0 || t.y > m.tiles[i - 1].y), 'module rows are not one per row on a phone');
});
