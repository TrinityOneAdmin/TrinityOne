// DESKTOP ROUND 4, ITEM 3: WATCH & LISTEN SITS BY THE SIDEBAR, LIBRARY AT THE RIGHT EDGE AT ITS OLD WIDTH, WATCH TAKES THE REST.
// Run: node --test scripts/the-desktop-library-fills-the-width.test.mjs
// The WHOLE app in Chromium (bootLibrary). Every number is a getBoundingClientRect() of the shipped page; nothing matches text in app/*.jsx (rule 3).
// BASELINES were MEASURED at 0d963951 (before the change), Library half width: 1120 -> 358, 1280 -> 430, 1440 -> 493, 1900 -> 493, 2560 -> 493
// (and Watch 462 / 550 at 1120 / 1280). They are pinned here, not derived from the formula.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CHROME, startGateway } from './desktop-space-harness.mjs';
import { bootLibrary, GEO, WATCH_STATE, vid } from './desktop-library-world.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null;
before(async () => { if (!CHROME) return; gw = await startGateway(); });
after(() => { try { gw && gw.stop(); } catch {} });
const FEED = videos => ({ channel: { name: 'Desktop Lib Channel', url: 'https://www.youtube.com/@desktoplib', platform: 'youtube' }, videos });
const SCROLLBAR = `(() => { const sc = document.querySelector('[data-desktop-library]').parentElement; return sc.offsetWidth - sc.clientWidth; })()`;
async function measure(w, opts = {}) {
  const a = await bootLibrary({ gw, width: w, ...opts });
  try { return { g: JSON.parse(await a.ev(`JSON.stringify(${GEO})`)), sb: await a.ev(SCROLLBAR), a, s: opts.feed ? JSON.parse(await a.ev(WATCH_STATE)) : null }; } finally { a.close(); }
}

test('at 1900 Watch & Listen starts by the sidebar and Library ends at the right edge, both with the page padding (scrollbar measured, not assumed)', { skip, timeout: 180000 }, async () => {
  const { g, sb } = await measure(1900);
  assert.ok(Math.abs(g.watch.x - (240 + 18)) <= 2, `Watch & Listen starts at x=${g.watch.x}, wanted 258 (sidebar 240 + 18 padding)`);
  assert.ok(Math.abs(g.lib.right - (1900 - sb - 18)) <= 2, `Library ends at x=${g.lib.right}, wanted ${1900 - sb - 18} (window - scrollbar ${sb} - 18)`);
});

for (const [w, share] of [[1900, 0.692], [2560, 0.782]]) {
  test(`at ${w} Library is still 493px wide and Watch & Listen takes ALL the rest (share of the two halves ${share} +-0.002)`, { skip, timeout: 180000 }, async () => {
    const { g } = await measure(w);
    assert.ok(Math.abs(g.lib.w - 493) <= 1, `Library is ${g.lib.w}px, it should keep its 493px`);
    assert.ok(Math.abs(g.watch.w + 24 + g.lib.w - g.col.w) <= 2, `Watch (${g.watch.w}) + gap + Library (${g.lib.w}) does not fill the row (${g.col.w})`);
    const ratio = g.watch.w / (g.watch.w + g.lib.w);
    assert.ok(Math.abs(ratio - share) <= 0.002, `Watch & Listen is ${(ratio * 100).toFixed(2)}% of the two halves, wanted ${(share * 100).toFixed(1)}%`);
  });
}

for (const [w, lib, watch] of [[1120, 358, 462], [1280, 430, 550], [1440, 493, null], [1900, 493, null], [2560, 493, null]]) {
  test(`at ${w} the Library half is the width it had at 0d963951 (${lib}px, within 1px)${watch ? ' and so is Watch & Listen (' + watch + 'px)' : ''}`, { skip, timeout: 180000 }, async () => {
    const { g } = await measure(w);
    assert.ok(Math.abs(g.lib.w - lib) <= 1, `Library is ${g.lib.w}px at ${w}, it was ${lib}`);
    if (watch) assert.ok(Math.abs(g.watch.w - watch) <= 1, `Watch & Listen is ${g.watch.w}px at ${w}, it was ${watch}`);
  });
}

test('the video hero is capped at 1120px (630 tall) on a very wide window and still fills its half where the half is narrower', { skip, timeout: 240000 }, async () => {
  const wide = await measure(2560, { feed: FEED([vid(3), vid(5)]) });
  assert.ok(wide.s.hero, 'no hero at 2560');
  assert.ok(wide.s.heroW <= 1120 && wide.s.heroW >= 1119, `the hero is ${wide.s.heroW}px at 2560, wanted the 1120 cap (the half is ${wide.s.halfW})`);
  assert.ok(wide.s.heroH <= 631, `the hero is ${wide.s.heroH}px tall at 2560`);
  const mid = await measure(1900, { feed: FEED([vid(3), vid(5)]) });
  assert.ok(Math.abs(mid.s.heroW - mid.s.halfW) <= 1, `the hero is ${mid.s.heroW}px in a ${mid.s.halfW}px half at 1900: the cap bites where it should not`);
});

test('the cutover is unchanged: stacked at 1079 with Library FULL width under Watch & Listen, side by side from 1080', { skip, timeout: 240000 }, async () => {
  const s = (await measure(1079)).g, d = (await measure(1080)).g;
  assert.ok(s.lib.y > s.watch.y + s.watch.h - 2, 'at 1079 the halves are not stacked');
  assert.ok(Math.abs(s.lib.w - s.col.w) <= 1, `stacked Library is ${s.lib.w}px in a ${s.col.w}px row: it should fill the line`);
  assert.ok(Math.abs(d.lib.y - d.watch.y) <= 2 && d.lib.x > d.watch.right - 1, 'at 1080 the halves are not side by side');
});

test('SHOT: the Library page at 1900x1000, for a person to look at', { skip, timeout: 240000 }, async () => {
  const a = await bootLibrary({ gw, width: 1900, feed: FEED([vid(3), vid(5), vid(2)]) });
  try {
    await a.setSize(1900, 1000); await new Promise(r => setTimeout(r, 1200));
    const r = await a.send('Page.captureScreenshot', { format: 'png' });
    if (process.env.TRIN_SHOTS) {   // the picture is written only when asked for (TRIN_SHOTS=1); the measurements above always run
      mkdirSync(join(homedir(), 'trin-shots'), { recursive: true });
      writeFileSync(join(homedir(), 'trin-shots', 'round4-library-1900.png'), Buffer.from(r.result.data, 'base64'));
    }
  } finally { a.close(); }
});
