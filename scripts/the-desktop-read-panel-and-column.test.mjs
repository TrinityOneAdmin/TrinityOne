// THE DESKTOP READ PAGE, CHUNK 1: A WIDER STUDY PANEL YOU CAN CLOSE, TABS IN ONE ROW WHEN THERE IS ROOM, ONE CENTRED TEXT COLUMN.
// Run: node --test scripts/the-desktop-read-panel-and-column.test.mjs
// Against the WHOLE APP (index.html off a throwaway gateway, in Chromium at a real window size, Emulation.setDeviceMetricsOverride mobile:false).
// Every number is a getBoundingClientRect() of the shipped page; nothing matches text in app/*.jsx (CLAUDE.md rule 3). The one lifted unit
// (PlanReadBar) runs the real function through scripts/render-jsx-screen.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, sleep, startGateway, openApp, churchSeed, JOHN_USFM } from './desktop-space-harness.mjs';
import { loadScreen, miniReact, find } from './render-jsx-screen.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, SEED = null;
before(async () => { if (!CHROME) return; gw = await startGateway(); SEED = await churchSeed(null); });
after(() => { try { gw && gw.stop(); } catch {} });

const READY = `document.querySelector('[data-read-bar]') && document.querySelector('#rv-1') && document.querySelector('.t1-study')`;
async function reader({ width = 1440, seed = SEED } = {}) {
  const a = await openApp({ port: gw.port, width, seed, path: '/index.html?tab=read' });
  await a.waitFor(READY, 'the reader at ' + width);
  await sleep(1500);
  return a;
}
const J = (a, expr) => a.ev(`JSON.stringify(${expr})`).then(JSON.parse);
const PANEL = `(() => { const p = document.querySelector('.t1-study'); return p ? Math.round(p.getBoundingClientRect().width) : 0; })()`;
const TABS = `(() => { const g = document.querySelector('[data-tab-grid]'); const t = [...g.querySelectorAll('[data-tab]')]; return { tops: [...new Set(t.map(x => Math.round(x.getBoundingClientRect().top)))].length, clipped: t.filter(x => x.scrollWidth > x.clientWidth).map(x => x.getAttribute('data-tab')), gridOver: g.scrollWidth - g.clientWidth, n: t.length }; })()`;

test('the tabs are ONE row from a 514px panel (1920) and 2x2 below it (1024, 1280, 1440), and no tab is clipped in either layout', { skip, timeout: 240000 }, async () => {
  const a = await reader({ width: 1920 });
  try {
    for (const [w, rows] of [[1920, 1], [1440, 2], [1280, 2], [1024, 2]]) {
      await a.setSize(w); await sleep(900);
      const m = await J(a, TABS);
      assert.equal(m.n, 4, 'the four tabs are not all there at ' + w);
      assert.equal(m.tops, rows, `at ${w} the four tabs sit in ${m.tops} row(s), wanted ${rows}`);
      assert.deepEqual(m.clipped, [], `at ${w} these tabs are clipped: ${m.clipped}`);
      assert.ok(m.gridOver <= 0, `at ${w} the tab grid overflows by ${m.gridOver}px`);
    }
  } finally { a.close(); }
});

test('Notes and Bookmarks are tabs of the one panel: a seeded note and bookmark show there, and tapping a bookmark leaves the panel OPEN', { skip, timeout: 240000 }, async () => {
  const a = await reader();
  try {
    await a.ev(`(() => { MyData.put('notes', { id: '43.1.2', ref: '43.1.2', text: 'A note about verse two.' }); MyData.put('bookmarks', { id: '43.1.3', ref: '43.1.3' }); })()`);
    await sleep(600);
    await a.ev(`document.querySelector('.t1-study [data-tab="notes"]').click()`); await sleep(400);
    assert.equal(await a.ev(`/A note about verse two\\./.test(document.querySelector('.t1-study').textContent)`), true, 'the note is not in the Notes tab');
    await a.ev(`document.querySelector('.t1-study [data-tab="bookmarks"]').click()`); await sleep(400);
    assert.equal(await a.ev(`!!document.querySelector('.t1-study [data-bookmark="43.1.3"]')`), true, 'the bookmark is not in the Bookmarks tab');
    await a.ev(`document.querySelector('.t1-study [data-bookmark="43.1.3"] button').click()`); await sleep(900);
    assert.ok(await a.ev(PANEL) > 0, 'tapping a bookmark closed the study panel');
    assert.equal(await a.ev(`!!document.querySelector('.t1-study [data-tab="bookmarks"]')`), true, 'the panel is gone or lost its tabs after a bookmark tap');
  } finally { a.close(); }
});

test('the X closes the panel and remembers it; the toolbar button brings it back; a stored 1 starts closed, nothing stored starts open', { skip, timeout: 300000 }, async () => {
  const a = await reader();
  try {
    assert.equal(await a.ev(`localStorage.getItem('trinityone.study-panel-off')`), null, 'a fresh profile has the key already');
    assert.equal(await a.ev(`!!document.querySelector('.t1-study [data-study-close]')`), true, 'the docked panel has no X');
    await a.ev(`document.querySelector('.t1-study [data-study-close]').click()`); await sleep(600);
    assert.equal(await a.ev(PANEL), 0, 'the X did not close the panel');
    assert.equal(await a.ev(`localStorage.getItem('trinityone.study-panel-off')`), '1');
    const colL = await J(a, `(() => { const c = document.querySelector('[data-reader-column]').getBoundingClientRect(); const b = document.querySelector('[data-read-bar]').getBoundingClientRect(); return { l: c.left - b.left, r: b.right - c.right }; })()`);
    assert.ok(Math.abs(colL.l - colL.r) <= 2, `the text is not centred once the panel is closed: ${colL.l} vs ${colL.r}`);
    await a.reload(); await a.waitFor(`document.querySelector('[data-read-bar]') && document.querySelector('#rv-1')`, 'the reader after reload'); await sleep(1500);
    assert.equal(await a.ev(PANEL), 0, 'the panel came back after a reload');
    await a.ev(`tourKitFind('study').click()`); await sleep(600);
    assert.ok(await a.ev(PANEL) > 0, 'the toolbar button did not bring the panel back');
    assert.equal(await a.ev(`localStorage.getItem('trinityone.study-panel-off')`), '0');
  } finally { a.close(); }
  // a stored '1' (an existing user who closed it) starts closed. openApp's seeds are JSON-encoded, so set the RAW key in the page and reload.
  const c = await openApp({ port: gw.port, width: 1440, seed: SEED, path: '/index.html?tab=read' });
  try {
    await c.waitFor(READY, 'the reader'); await c.ev(`localStorage.setItem('trinityone.study-panel-off', '1')`);
    await c.reload(); await c.waitFor(`document.querySelector('[data-read-bar]') && document.querySelector('#rv-1')`, 'the reader with a stored 1'); await sleep(1500);
    assert.equal(await c.ev(PANEL), 0, 'a stored 1 did not start closed');
  } finally { c.close(); }
});

test('the text is ONE centred column at 1440 and 1920 (724 wide), whatever the area is', { skip, timeout: 240000 }, async () => {
  const a = await reader({ width: 1920 });
  try {
    for (const w of [1920, 1440]) {
      await a.setSize(w); await sleep(900);
      const m = await J(a, `(() => { const c = document.querySelector('[data-reader-column]').getBoundingClientRect(); const b = document.querySelector('[data-read-bar]').getBoundingClientRect(); return { w: Math.round(c.width), l: c.left - b.left, r: b.right - c.right, bar: Math.round(b.width) }; })()`);
      assert.equal(m.w, 724, `at ${w} the column is ${m.w}px wide`);
      assert.ok(Math.abs(m.l - m.r) <= 2, `at ${w} the column is not centred: ${m.l} vs ${m.r}`);
      assert.ok(m.bar > 760, `at ${w} the toolbar area is ${m.bar}px: it is still capped at 760`);
    }
  } finally { a.close(); }
});

test('compare view is wider than the single column (two columns side by side) but never wider than 1080', { skip, timeout: 240000 }, async () => {
  const a = await reader({ width: 1920 });
  try {
    await a.ev(`(async () => { await Bible.installFromBytes(new TextEncoder().encode(${JSON.stringify(JOHN_USFM('TST'))}), 'tst.usfm'); return true; })()`);
    await sleep(500);
    await a.ev(`[...document.querySelectorAll('[data-read-bar] button')].find(x => /compar/i.test(x.getAttribute('aria-label') || '')).click()`); await sleep(1200);
    const m = await J(a, `(() => { const c = document.querySelector('[data-reader-column]').getBoundingClientRect(); const row = document.querySelector('[id^="rv-"]'); const cells = [...row.children].filter(e => e.getBoundingClientRect().width > 20); return { w: Math.round(c.width), cellTops: cells.map(e => Math.round(e.getBoundingClientRect().top)), cellLefts: cells.map(e => Math.round(e.getBoundingClientRect().left)) }; })()`);
    assert.ok(m.w > 724 && m.w <= 1080, `compare column is ${m.w}px`);
    assert.ok(m.cellLefts.length >= 2 && m.cellLefts[0] < m.cellLefts[m.cellLefts.length - 1] && m.cellTops[0] === m.cellTops[m.cellTops.length - 1], 'the two versions are not side by side: ' + JSON.stringify(m));
  } finally { a.close(); }
});

test('with no Bible loaded the empty state stays within 760 and centred (the reader no longer caps it)', { skip, timeout: 240000 }, async () => {
  const a = await reader({ width: 1920 });
  try {
    await a.ev(`(() => { Object.defineProperty(Bible, 'loaded', { configurable: true, get: () => false }); })()`);
    await a.setSize(1921); await sleep(1200);
    const m = await J(a, `(() => { const p = document.querySelector('.t1-study'); const area = p ? p.parentElement.previousElementSibling : null; if (!area) return { none: 'panel' }; const w = area.firstElementChild.getBoundingClientRect(), ar = area.getBoundingClientRect(); return { w: Math.round(w.width), l: w.left - ar.left, r: ar.right - w.right, reader: !!document.querySelector('[data-read-bar]') }; })()`);
    assert.ok(!m.none, 'the docked panel is gone, so this cannot find the reader area');
    assert.equal(m.reader, false, 'the reader is still drawn: the empty state is not showing, so this proves nothing');
    assert.ok(m.w <= 760, `the empty state is ${m.w}px wide`);
    assert.ok(Math.abs(m.l - m.r) <= 2, `the empty state is not centred: ${m.l} vs ${m.r}`);
  } finally { a.close(); }
});

// PlanReadBar (the plan day's Mark done / Next bar) must keep the width it had when the reader was 760 wide: reader width - 24, at most 736, centred
// on a computer; unchanged on a phone. The REAL function, drawn.
test('the plan day bar is capped at 736 and centred on a computer, and is the full-width bar on a phone', () => {
  const { React, draw } = miniReact();
  const win = { Bible: { parseRef: () => ({ book: 43, chap: 3 }) }, TrinityData: { PLANS: [{ id: 'p1' }] } };
  const mod = loadScreen('app/screens-plans.jsx', ['PlanReadBar'], { React, window: win, Icon: () => null, Overlay: () => null });
  const loc = { book: 43, chap: 3 };
  const ctx = d => ({ desktop: d, planChurch: 'A', churchPlans: [], planProgress: {}, planRead: { loc, church: 'A', plan: { id: 'p1', days: [{ d: 1, ref: 'John 3' }, { d: 2, ref: 'John 4' }] }, day: { d: 1, ref: 'John 3' } }, togglePlanDay() {}, openPlanDay() {} });
  const bar = d => find(draw(mod.PlanReadBar, { ctx: ctx(d), loc }), n => n.props && n.props['data-testid'] === 'plan-read-bar')[0];
  const dk = bar(true), ph = bar(false);
  assert.ok(dk && ph, 'the bar did not draw');
  assert.equal(dk.props.style.maxWidth, 736, 'the desktop bar is not capped');
  assert.equal(dk.props.style.left, '50%'); assert.equal(dk.props.style.transform, 'translateX(-50%)');
  assert.equal(ph.props.style.maxWidth, undefined, 'the PHONE bar gained a cap');
  assert.equal(ph.props.style.left, 12); assert.equal(ph.props.style.right, 12); assert.equal(ph.props.style.transform, undefined);
});
