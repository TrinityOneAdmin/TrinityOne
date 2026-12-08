// ON A COMPUTER THE LIBRARY PAGE SHOWS WATCH & LISTEN AND LIBRARY SIDE BY SIDE, WITH NO TABS.
// Run: node --test scripts/the-desktop-library-shows-both-halves.test.mjs
//
// PLAN-desktop-library-2026-12-08 T1 + T7. The WHOLE app (index.html off a throwaway gateway, Chromium at a real window size). Google is never
// reached (desktop-library-world.mjs blocks it). Nothing matches text in app/*.jsx (CLAUDE.md rule 3). The layout is flex-wrap with no @media, so the
// halves stack by themselves when the content column is narrow: the cutover is MEASURED here (content = window - 240 sidebar - 36 padding).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { CHROME, ROOT, startGateway, openApp, churchSeed, BASE_SHA } from './desktop-space-harness.mjs';
import { bootLibrary, GEO } from './desktop-library-world.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null;
before(async () => { if (!CHROME) return; gw = await startGateway(); });
after(() => { try { gw && gw.stop(); } catch {} });
const geo = async w => { const a = await bootLibrary({ gw, width: w }); try { return JSON.parse(await a.ev(`JSON.stringify(${GEO})`)); } finally { a.close(); } };

// the page content column: the node that holds both halves. The sidebar has its OWN "Library" button, so every text query is scoped to it.
const COLUMN_TEXT = `(() => { const col = document.querySelector('[data-desktop-library]');
  const heads = ['watch', 'library'].map(h => [...col.querySelectorAll('[data-lib-heading="' + h + '"]')].map(e => ({ text: e.textContent.trim(), tag: e.tagName })));
  const btns = [...col.querySelectorAll('button')].map(b => b.textContent.trim()).filter(t => t === 'Watch & Listen' || t === 'Library');
  const asHead = t => [...col.querySelectorAll('*')].filter(e => e.children.length === 0 && e.textContent.trim() === t && e.tagName !== 'BUTTON');
  return { heads, btns, watchText: asHead('Watch & Listen').length, libText: asHead('Library').length }; })()`;

for (const w of [1120, 1280, 1440]) {
  test(`at ${w}: both halves are visible side by side, Watch & Listen on the left and wider, no tabs, no sideways scroll`, { skip, timeout: 120000 }, async () => {
    const a = await bootLibrary({ gw, width: w });
    try {
      const g = JSON.parse(await a.ev(`JSON.stringify(${GEO})`));
      assert.ok(g.watch.right <= g.lib.x, `the halves overlap or stack: watch ends ${g.watch.right}, library starts ${g.lib.x}`);
      assert.ok(Math.abs(g.watch.y - g.lib.y) <= 2, 'the halves do not share a top');
      const ratio = g.watch.w / (g.watch.w + g.lib.w);
      assert.ok(ratio >= 0.5 && ratio <= 0.62, `Watch & Listen is ${(ratio * 100).toFixed(1)}% of the two halves; wanted 50-62% (about 55)`);
      assert.ok(g.watch.w > g.lib.w, 'Watch & Listen is not the wider half');
      assert.ok(g.lib.right <= g.vw && g.docW <= g.vw, `sideways scroll: page ${g.docW}px in a ${g.vw}px window`);
      const t = JSON.parse(await a.ev(`JSON.stringify(${COLUMN_TEXT})`));
      assert.deepEqual(t.btns, [], 'a tab button reading "Watch & Listen" or "Library" is still in the content column');
      assert.deepEqual(t.heads, [[{ text: 'Watch & Listen', tag: 'H2' }], [{ text: 'Library', tag: 'H2' }]], 'each half needs exactly one heading');
      assert.equal(t.watchText, 1, '"Watch & Listen" appears more than once as non-button text in the column');
    } finally { a.close(); }
  });
}

test('the cutover: stacked at 900, 1000 and 1079; side by side from 1080 (content 804 = 440 + 24 + 340); Watch & Listen is first when stacked', { skip, timeout: 300000 }, async () => {
  const seen = {};
  for (const w of [900, 1000, 1079, 1080]) {
    const g = await geo(w); seen[w] = g;
    const side = g.watch.right <= g.lib.x;
    if (w < 1080) {
      assert.equal(side, false, `${w}: the halves are still side by side`);
      assert.ok(g.lib.y >= g.watch.bottom - 1, `${w}: Library is not under Watch & Listen`);
      assert.ok(g.watch.w >= g.col.w - 2 && g.lib.w >= g.col.w - 2, `${w}: a stacked half is not full width (${g.watch.w}, ${g.lib.w} of ${g.col.w})`);
    } else assert.equal(side, true, `${w}: the halves are not side by side`);
    assert.ok(g.docW <= g.vw, `${w}: sideways scroll`);
  }
  console.log('MEASURED cutover: stacked at 1079, side by side at 1080; halves at 1080 = ' + seen[1080].watch.w + ' / ' + seen[1080].lib.w);
});

// ── T7: the phone is unchanged ─────────────────────────────────────────────────────────────────────────────
// At 390px (a phone: ctx.desktop false) the REAL LibraryScreen still shows the two tabs, Library first. The boxes of the tab strip and the
// scroller's children are measured from the app running the BASE commit's copy of the screen (git show, served through openApp's override) and from this branch.
const PHONE_PROBE = `(() => { const strip = [...document.querySelectorAll('#page button, button')].find(b => /Watch & Listen/.test(b.textContent)); if (!strip) return null;
  const row = strip.parentElement, sc = row.parentElement;
  const rr = e => { const b = e.getBoundingClientRect(); return [e.tagName.toLowerCase(), Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)].join(' '); };
  const walk = (e, d) => [' '.repeat(d) + rr(e), ...(d < 2 ? [...e.children].flatMap(c => walk(c, d + 1)) : [])];
  return { tabs: [...row.querySelectorAll('button')].map(b => b.textContent.trim()), lib: !!document.querySelector('[data-lib-heading]'), boxes: [...sc.children].slice(0, 6).flatMap(e => walk(e, 0)).slice(0, 60) }; })()`;
async function phone(override) {
  const seed = await churchSeed(null);
  const a = await openApp({ port: gw.port, width: 390, seed, path: '/index.html?tab=library', mobile: true, override });
  try { await a.waitFor(`document.querySelector('button') && [...document.querySelectorAll('button')].some(b => /Watch & Listen/.test(b.textContent))`, 'the phone Library tabs'); await new Promise(r => setTimeout(r, 1200));
    return JSON.parse(await a.ev(`JSON.stringify(${PHONE_PROBE})`)); } finally { a.close(); }
}
test('PHONE at 390px: the two tabs are still there (Watch & Listen, Library), no desktop heading, and every box equals the base commit\'s', { skip, timeout: 240000 }, async () => {
  const base = execFileSync('git', ['show', `${BASE_SHA}:app/screens-library.jsx`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  const baseMeasured = await phone({ '/app/screens-library.jsx': base });
  const now = await phone(null);
  assert.deepEqual(now.tabs, ['Watch & Listen', 'Library'], 'the phone tab strip changed');
  assert.equal(now.lib, false, 'the desktop Library heading leaked onto the phone');
  assert.ok(now.boxes.length >= 8, 'the probe saw almost nothing: the guard is vacuous');
  assert.deepEqual(now.boxes, baseMeasured.boxes, 'the phone Library layout moved against the base commit');
});
