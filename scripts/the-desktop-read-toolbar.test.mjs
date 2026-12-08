// THE DESKTOP READ TOOLBAR (CHUNKS 3 + 4): one row whenever the measured floor fits, the lower-priority controls in a More menu, the two-row toolbar with
// a short book name and a tighter row 2 at the narrow end, a floating chapter pager, a docked word study whose control goes BACK.
// Run: node --test scripts/the-desktop-read-toolbar.test.mjs
// Browser tests drive the WHOLE APP (index.html off a throwaway gateway, Chromium at a real window size); the unit tests run the REAL functions sliced out
// of app/screens-read.jsx through scripts/render-jsx-screen.mjs. Nothing matches text in app/*.jsx (CLAUDE.md rule 3).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHROME, sleep, startGateway, openApp, churchSeed, JOHN_USFM } from './desktop-space-harness.mjs';
import { loadScreen, miniReact } from './render-jsx-screen.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, SEED = null;
before(async () => { if (!CHROME) return; gw = await startGateway(); SEED = await churchSeed(null); });
after(() => { try { gw && gw.stop(); } catch {} });

// ── unit: the real functions ──
const lifted = () => {
  const { React } = miniReact();
  return loadScreen('app/screens-read.jsx', ['readerShortBookName', 'readerBarPlan', 'readerRow2Plan'], {
    React, window: {}, Bible: {}, TagFilterMenu: () => null, Icon: () => null, IconBtn: () => null, BottomSheet: () => null, Btn: () => null, Empty: () => null, Pill: () => null, Chip: () => null,
    setTimeout: () => 0, clearTimeout() {},
  });
};
test('every book id the engine can name has a readable short name (and an unknown id falls back to the full name)', () => {
  const m = lifted();
  const src = readFileSync(new URL('../engine.js', import.meta.url), 'utf8');
  const names = new Function('return ' + /const BOOK_NAMES = (\[[\s\S]*?\]);/.exec(src)[1])();
  assert.ok(names.length >= 84, 'could not read the engine book names: ' + names.length);
  const MISSING = '\u0000missing';
  const shorts = names.map((full, i) => {
    const short = m.readerShortBookName(i + 1, MISSING);
    assert.notEqual(short, MISSING, `book ${i + 1} (${full}) has NO entry in the short-name table`);
    assert.ok(short.length > 0 && short.length <= full.length, `book ${i + 1} (${full}) has no usable short name: ${short}`);
    assert.equal(m.readerShortBookName(i + 1, full), short);
    return short;
  });
  assert.equal(m.readerShortBookName(names.length + 1, MISSING), MISSING, 'the table has more entries than there are books');
  assert.equal(new Set(shorts).size, names.length, 'two books share a short name');
  assert.equal(m.readerShortBookName(52, '1 Thessalonians'), '1 Thess'); assert.equal(m.readerShortBookName(22, 'Song of Solomon'), 'Song');
  assert.equal(m.readerShortBookName(999, 'Mystery Book'), 'Mystery Book', 'an unknown id must fall back to the full name');
});
test('readerBarPlan: monotone in the available width, the ladder leaves in priority order (tabs, listen, text size, compare, search), two rows below the floor', () => {
  const { readerBarPlan } = lifted();
  const M = { pill: 140, ver: 70, cmp: 68, icon: 40, tabs: 160 };
  const o = { cmp: true, listen: true, plans: true, study: true };
  const ORDER = ['search', 'compare', 'sliders', 'listen', 'tabs'];
  let seenOne = false, prevN = -1, prevMore = null;
  for (let w = 0; w <= 1400; w++) {
    const p = readerBarPlan(w, M, o);
    if (p.mode === 'one') seenOne = true; else assert.equal(seenOne, false, `two-row again at ${w} after one-row (flip-flop)`);
    if (p.mode === 'one') {
      assert.deepEqual(p.shown, ORDER.slice(0, p.shown.length), 'items left the bar out of priority order at ' + w);
      assert.ok(p.shown.length >= prevN, 'fewer items at a WIDER bar: ' + w); prevN = p.shown.length;
      assert.equal(p.more, p.shown.length < ORDER.length, 'More must exist exactly when something is hidden, at ' + w);
    }
  }
  assert.equal(readerBarPlan(1400, M, o).more, false); assert.equal(readerBarPlan(1400, M, o).shown.length, 5);
  const floor = 24 + 4 + [140, 70, 68, 40, 40].reduce((t, x) => t + x + 8, 0);
  assert.equal(readerBarPlan(floor, M, o).mode, 'one'); assert.equal(readerBarPlan(floor - 1, M, o).mode, 'two');
  assert.deepEqual(readerBarPlan(floor, M, o).shown, [], 'at exactly the floor everything else is in More');
  // no compare chip -> a lower floor; no Plans -> tabs never in the ladder
  assert.ok(readerBarPlan(floor - 60, M, { ...o, cmp: false }).mode === 'one');
  assert.equal(readerBarPlan(1400, M, { ...o, plans: false }).shown.indexOf('tabs'), -1);
});
test('readerRow2Plan: the short name is chosen only when the full row does not fit, and never flips back as the row widens', () => {
  const { readerRow2Plan } = lifted();
  const M = { pill: 140, ver: 70, cmp: 68 };
  let seenFull = false;
  for (let w = 100; w <= 700; w++) { const p = readerRow2Plan(w, M, { cmp: true }); if (!p.abbr) seenFull = true; else assert.equal(seenFull, false, 'abbr again at ' + w); }
  assert.equal(readerRow2Plan(700, M, { cmp: true }).abbr, false); assert.equal(readerRow2Plan(200, M, { cmp: true }).abbr, true);
});

// ── browser ──
const READY = `document.querySelector('[data-read-bar]') && document.querySelector('[id^="rv-"]')`;
async function open({ width = 1440, book = 43, chap = 1, seed = SEED, compare = false } = {}) {
  const a = await openApp({ port: gw.port, width, seed: { ...seed, 'trinityone.readLoc.BSB': { book, chap, verse: 1 } }, path: '/index.html?tab=read' });
  try {
    await a.waitFor(READY, 'the reader'); await sleep(1800);
    if (compare) {
      await a.ev(`(async () => { await Bible.installFromBytes(new TextEncoder().encode(${JSON.stringify(JOHN_USFM('TST'))}), 'tst.usfm'); return true; })()`);
      await sleep(400);
      await a.ev(`document.querySelector('[data-read-bar] button[aria-label="Compare translations"]').click()`); await sleep(900);
    }
  } catch (e) { a.close(); throw e; }
  return a;
}
const J = (a, expr) => a.ev(`JSON.stringify(${expr})`).then(JSON.parse);
const BAR = `(() => { const bar = document.querySelector('[data-read-bar]'); const br = bar.getBoundingClientRect();
  const btns = [...bar.querySelectorAll('button')].map(b => { const r = b.getBoundingClientRect(); const sp = b.querySelector('span'); return { t: (b.textContent || '').trim(), label: b.getAttribute('aria-label') || '', title: b.getAttribute('title') || '', r: Math.round(r.right), clip: sp ? sp.scrollWidth - sp.clientWidth : 0 }; });
  const sc = document.querySelector('[data-reader-column]').parentElement;
  return { mode: bar.getAttribute('data-read-bar'), h: Math.round(br.height), sw: bar.scrollWidth, cw: bar.clientWidth, pad: parseFloat(getComputedStyle(sc).paddingTop), barR: Math.round(br.right),
    over: btns.filter(b => b.r > Math.round(br.right) + 0.5 || b.clip > 0).map(b => b.t + ' r' + b.r + ' clip' + b.clip), btns,
    measureInBar: !!bar.querySelector('[data-read-measure]'), measureTour: document.querySelectorAll('[data-read-measure] [data-tour]').length, measureCount: document.querySelectorAll('[data-read-measure]').length }; })()`;

const BOOKS = [[43, 'John', 'John'], [52, '1 Thessalonians', '1 Thess'], [22, 'Song of Solomon', 'Song'], [53, '2 Thessalonians', '2 Thess']];
test('NO CLIPPING at 900, 960, 1024, 1280, 1440, 1920: John, 1/2 Thessalonians, Song of Solomon, with and without compare; the short name appears only in the two-row toolbar and keeps the full name in title and aria-label', { skip, timeout: 590000 }, async () => {
  for (const [book, full, short] of BOOKS) {
    const a = await open({ book });
    try {
      for (const compare of [false, true]) {
        if (compare) { await a.ev(`(async () => { await Bible.installFromBytes(new TextEncoder().encode(${JSON.stringify(JOHN_USFM('TST'))}), 'tst.usfm'); return true; })()`); await sleep(400);
          await a.ev(`document.querySelector('[data-read-bar] button[aria-label="Compare translations"]').click()`); await sleep(900); }
        for (const w of [900, 960, 1024, 1280, 1440, 1920]) {
          await a.setSize(w); await sleep(900);
          const m = await J(a, BAR); const at = `${full} cmp=${compare} at ${w}`;
          assert.deepEqual(m.over, [], `${at}: clipped or past the bar edge: ${m.over}`);
          assert.ok(m.sw <= m.cw, `${at}: the bar scrolls sideways (${m.sw} > ${m.cw}), with the measure row present`);
          assert.equal(m.measureInBar, false, at + ': the measure row is inside [data-read-bar]'); assert.equal(m.measureCount, 1); assert.equal(m.measureTour, 0, at + ': the measure row carries a tour anchor');
          if (m.mode === 'one-row') { assert.ok(m.h <= 60, `${at}: one-row bar is ${m.h}px tall`); assert.equal(m.pad, 54, at + ': H is not 54'); }
          else { assert.equal(m.mode, 'two-row'); assert.equal(m.pad, 122, at + ': H is not 122'); }
          const bookBtn = m.btns.find(b => b.t === full || b.t === short);
          assert.ok(bookBtn, at + ': no book button: ' + JSON.stringify(m.btns.map(b => b.t)));
          if (bookBtn.t === short && short !== full) { assert.equal(m.mode, 'two-row', at + ': the short name is shown in the ONE-row bar'); assert.equal(bookBtn.title, full); assert.equal(bookBtn.label, full); }
        }
      }
    } finally { a.close(); }
  }
});

test('1280 is ONE row at H=54 for every book, with and without compare (the regression 2658ea28 introduced: at 1280 the narrowed reader had dropped to two rows)', { skip, timeout: 400000 }, async () => {
  for (const [book, full] of BOOKS.slice(0, 3)) {
    const a = await open({ width: 1280, book });
    try {
      for (const compare of [false, true]) {
        if (compare) { await a.ev(`(async () => { await Bible.installFromBytes(new TextEncoder().encode(${JSON.stringify(JOHN_USFM('TST'))}), 'tst.usfm'); return true; })()`); await sleep(400);
          await a.ev(`document.querySelector('[data-read-bar] button[aria-label="Compare translations"]').click()`); await sleep(900); }
        const m = await J(a, BAR);
        assert.equal(m.mode, 'one-row', `${full} cmp=${compare} at 1280 is ${m.mode}`); assert.equal(m.pad, 54);
      }
    } finally { a.close(); }
  }
});

test('the mode and the items in the bar are exactly what the REAL readerBarPlan says for the MEASURED widths, at every window width from 900 to 1500, and it holds still for ten frames at the boundary', { skip, timeout: 590000 }, async () => {
  const { readerBarPlan } = lifted();
  const a = await open({ width: 1500, book: 52, compare: true });
  try {
    const sample = () => J(a, `(() => { const g = k => { const e = document.querySelector('[data-read-measure] [data-m="' + k + '"]'); return e ? Math.ceil(e.getBoundingClientRect().width) : 0; };
      const bar = document.querySelector('[data-read-bar]'); const q = s => !!bar.querySelector(s);
      return { M: { pill: g('pill'), ver: g('ver'), cmp: g('cmp'), icon: g('icon'), tabs: g('tabs') }, colW: Math.round(bar.getBoundingClientRect().width), mode: bar.getAttribute('data-read-bar'),
        shown: { search: q('button[aria-label="Search"]'), compare: q('button[aria-label="Compare translations"]'), sliders: q('button[aria-label="Reading settings"]'), listen: q('[data-tour="listen"]'), tabs: [...bar.querySelectorAll('button')].some(b => b.textContent.trim() === 'Plans') }, more: q('[data-read-more]') }; })()`);
    let flips = 0, last = null, boundary = null;
    for (let w = 900; w <= 1500; w += 12) {
      await a.setSize(w); await sleep(450);
      const s = await sample(); const p = readerBarPlan(s.colW, s.M, { cmp: true, listen: true, plans: true, study: true });
      assert.equal(s.mode, p.mode === 'one' ? 'one-row' : 'two-row', `at ${w} (colW ${s.colW}) the page is ${s.mode}, the plan says ${p.mode}; M=${JSON.stringify(s.M)}`);
      if (p.mode === 'one') { assert.equal(s.more, p.more, `at ${w} More ${s.more} vs plan ${p.more}`); assert.equal(s.shown.search, p.shown.includes('search'), `at ${w} search`); assert.equal(s.shown.compare, p.shown.includes('compare'), `at ${w} compare`); assert.equal(s.shown.tabs, p.shown.includes('tabs'), `at ${w} tabs`); }
      if (last && last !== s.mode) { flips++; boundary = w; } last = s.mode;
    }
    assert.ok(flips <= 1, 'the toolbar changed mode ' + flips + ' times over a monotone sweep (flip-flop)');
    if (boundary) for (const w of [boundary, boundary - 12]) { await a.setSize(w); await sleep(500); const modes = new Set(); for (let i = 0; i < 10; i++) { modes.add((await sample()).mode); await sleep(40); } assert.equal(modes.size, 1, `the mode moved while idle at ${w}: ${[...modes]}`); }
  } finally { a.close(); }
});

test('More: it opens a menu of the hidden controls, takes focus, closes on Escape (focus back on More), closes on a click in the text WITHOUT selecting a verse, and its Plans row works', { skip, timeout: 300000 }, async () => {
  const a = await open({ width: 1280, book: 52, compare: true });
  try {
    const st = () => J(a, `(() => ({ menu: !!document.querySelector('[data-read-more-menu]'), expanded: document.querySelector('[data-read-more]') && document.querySelector('[data-read-more]').getAttribute('aria-expanded'), haspopup: document.querySelector('[data-read-more]') && document.querySelector('[data-read-more]').getAttribute('aria-haspopup'),
      focusIn: !!(document.querySelector('[data-read-more-menu]') && document.querySelector('[data-read-more-menu]').contains(document.activeElement)), focusMore: document.activeElement === document.querySelector('[data-read-more]'), rows: [...document.querySelectorAll('[data-more-row]')].map(r => r.getAttribute('data-more-row')) }))()`);
    assert.equal((await st()).menu, false);
    const mb = await J(a, `(() => { const b = document.querySelector('[data-read-more]'); return b ? { label: b.getAttribute('aria-label'), title: b.getAttribute('title') } : null; })()`);
    assert.ok(mb, 'no More button at 1280 with 1 Thessalonians + compare'); assert.equal(mb.label, 'More');
    await a.ev(`document.querySelector('[data-read-more]').click()`); await sleep(400);
    let s = await st();
    assert.equal(s.menu, true); assert.equal(s.expanded, 'true'); assert.equal(s.haspopup, 'menu'); assert.equal(s.focusIn, true, 'focus did not move into the menu');
    assert.ok(s.rows.length >= 1 && s.rows.includes('plans'), 'rows: ' + s.rows);
    await a.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await a.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(400);
    s = await st(); assert.equal(s.menu, false, 'Escape did not close the menu'); assert.equal(s.focusMore, true, 'focus did not return to More');
    // a click in the TEXT: the backdrop takes it, so no verse is selected
    await a.ev(`document.querySelector('[data-read-more]').click()`); await sleep(400);
    const hit = await a.ev(`(() => { const v = document.querySelector('#rv-1').getBoundingClientRect(); const el = document.elementFromPoint(v.left + 20, v.top + 8); const isBackdrop = !!(el && el.hasAttribute('data-read-more-backdrop')); if (el) el.click(); return isBackdrop; })()`);
    assert.equal(hit, true, 'the text is not covered by the menu backdrop'); await sleep(500);
    assert.equal((await st()).menu, false, 'a click in the text did not close the menu');
    assert.equal(await a.ev(`/Verse selected/.test(document.body.innerText)`), false, 'the click in the text selected a verse');
    // the Plans row
    await a.ev(`document.querySelector('[data-read-more]').click()`); await sleep(400);
    await a.ev(`document.querySelector('[data-more-row="plans"]').click()`); await sleep(900);
    // 2026-12-08 (round 4): Plans is a floating sheet over the reader, so the reader stays mounted and the Reading plans dialog is up (was: the reader left the page)
    assert.equal(await a.ev(`!!document.querySelector('[role="dialog"][aria-label="Reading plans"]') && !!document.querySelector('[data-read-bar]')`), true, 'the Plans row did not open the Plans sheet over the reader');
  } finally { a.close(); }
});

test('with the church\'s Resources OFF the More menu has no Plans row', { skip, timeout: 240000 }, async () => {
  const seed = await churchSeed({ resources: false });
  const a = await open({ width: 1280, book: 52, compare: true, seed });
  try {
    // with Plans off fewer controls compete for the row, so find a one-row width at which something is still in More
    let found = false;
    for (let w = 1280; w >= 940 && !found; w -= 20) { await a.setSize(w); await sleep(700); found = await a.ev(`document.querySelector('[data-read-bar="one-row"]') && !!document.querySelector('[data-read-more]')`); }
    assert.ok(found, 'no one-row width has a More menu with Plans off');
    await a.ev(`document.querySelector('[data-read-more]').click()`); await sleep(400);
    const rows = await J(a, `[...document.querySelectorAll('[data-more-row]')].map(r => r.getAttribute('data-more-row'))`);
    assert.ok(rows.length >= 1, 'the More menu is empty or absent'); assert.equal(rows.includes('plans'), false, 'a Plans row is offered with Plans turned off');
  } finally { a.close(); }
});

test('tour anchors: version, study (and compare-version) are in the bar and the viewport at every width; listen is in the bar when shown and ABSENT (so its tip waits) when it is in More; the measure row has none', { skip, timeout: 400000 }, async () => {
  const a = await open({ width: 1920, book: 52, compare: true });
  try {
    for (const w of [900, 1024, 1280, 1440, 1920]) {
      await a.setSize(w); await sleep(900);
      const m = await J(a, `(() => { const bar = document.querySelector('[data-read-bar]').getBoundingClientRect(); const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
        const inside = t => { const e = tourKitFind(t); if (!e) return null; const r = e.getBoundingClientRect(); return { inBar: r.left >= bar.left - 1 && r.right <= bar.right + 1 && r.top >= bar.top - 1 && r.bottom <= bar.bottom + 1, inView: r.left >= 0 && r.right <= vw && r.top >= 0 && r.bottom <= vh }; };
        const tip = typeof memberTourNextTip === 'function' ? memberTourNextTip({ seen: () => false, present: tourKitFind, audio: true }) : null;
        return { version: inside('version'), study: inside('study'), cmp: inside('compare-version'), listen: inside('listen'), verse: (() => { const e = tourKitFind('verse'); if (!e) return null; const r = e.getBoundingClientRect(); return { inView: r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh, r: [r.left, r.right, r.top, r.bottom].map(Math.round) }; })(), more: !!document.querySelector('[data-read-more]'), tipId: tip && tip.id, measure: document.querySelectorAll('[data-read-measure] [data-tour]').length }; })()`);
      for (const k of ['version', 'study', 'cmp']) { assert.ok(m[k], `${k} anchor does not resolve at ${w}`); assert.equal(m[k].inBar && m[k].inView, true, `${k} anchor is outside the bar or the viewport at ${w}: ${JSON.stringify(m[k])}`); }
      // the verse anchor lives on the single-version rows only (compare mode draws its own rows, as on main), so it is checked when present
      if (m.verse) assert.ok(m.verse.inView, 'the verse anchor is not in the viewport at ' + w + ': ' + JSON.stringify(m.verse));
      if (m.listen) assert.equal(m.listen.inBar && m.listen.inView, true, 'listen is outside the bar at ' + w);
      else { assert.ok(m.more || w <= 1024, `listen is nowhere at ${w}`); assert.notEqual(m.tipId, 'listen', 'the Listen tip would show with no Listen button at ' + w); }
      assert.equal(m.measure, 0);
    }
  } finally { a.close(); }
});

test('the floating chapter pager: names the chapter and its neighbours, turns the page, is disabled at the ends, hides while a sheet is open, and the in-flow footer is gone', { skip, timeout: 300000 }, async () => {
  const a = await open({ width: 1440, book: 43, chap: 1 });
  try {
    const P = () => J(a, `(() => { const p = document.querySelector('[data-reader-pager]'); if (!p) return null; const bs = [...p.querySelectorAll('button')]; return { text: p.textContent.trim(), labels: bs.map(b => b.getAttribute('aria-label')), titles: bs.map(b => b.getAttribute('title')), dis: bs.map(b => b.disabled), footer: [...document.querySelectorAll('button')].filter(b => !b.closest('[data-reader-pager]') && !b.closest('[data-read-measure]') && /^(John 2|Start|End)$/.test(b.textContent.trim())).length }; })()`);
    let p = await P();
    assert.ok(p, 'no pager'); assert.match(p.text, /John 1\s*·\s*1 of 21/); assert.equal(p.labels[1], 'Next chapter: John 2');
    assert.match(p.labels[0], /^Previous chapter: /); assert.deepEqual(p.titles, p.labels); assert.equal(p.footer, 0, 'the in-flow footer navigation is still on the page');
    await a.ev(`document.querySelector('[data-reader-pager] button[aria-label="Next chapter: John 2"]').click()`); await sleep(1200);
    p = await P(); assert.match(p.text, /John 2\s*·\s*2 of 21/); assert.equal(p.labels[1], 'Next chapter: John 3');
    await a.ev(`document.querySelector('[data-tour="version"]').click()`); await sleep(600);
    assert.equal(await a.ev(`!document.querySelector('[data-reader-pager]')`), true, 'the pager stays on screen over an open sheet');
  } finally { a.close(); }
  const g = await open({ width: 1440, book: 1, chap: 1 });
  try {
    const p = await J(g, `(() => { const p = document.querySelector('[data-reader-pager]'); const bs = [...p.querySelectorAll('button')]; return { dis: bs.map(b => b.disabled), labels: bs.map(b => b.getAttribute('aria-label')) }; })()`);
    assert.deepEqual(p.dis, [true, false]); assert.equal(p.labels[0], 'Start of the Bible');
  } finally { g.close(); }
});

test('the docked word study has NO close X (the panel X only ever hides the panel): its control is "Back to commentary", and it returns to the tabs with the panel still open', { skip, timeout: 300000 }, async () => {
  const a = await open({ width: 1440 });
  try {
    await a.ev(`(async () => { await Bible.installFromBytes(new TextEncoder().encode(${JSON.stringify(JOHN_USFM('TTB'))}), 'ttb.usfm'); return true; })()`); await sleep(400);
    await a.ev(`(() => { const g = Bible.getVerses; Bible.getVerses = (b, c, v) => { const r = g.call(Bible, b, c, v); return v === 'TTB' ? r.map(x => String(x.v) === '1' ? { ...x, html: x.html + ' love<sup class="st" data-s="G25">G25</sup>' } : x) : r; }; Bible.setActive('TTB'); })()`);
    await a.waitFor(`document.querySelector('#rv-1 sup.st')`, 'a tappable Strong\'s number', 20000);
    await a.ev(`document.querySelector('#rv-1 sup.st').click()`); await sleep(900);
    const m = await J(a, `(() => { const vw = document.documentElement.clientWidth; const right = el => el.getBoundingClientRect().left > vw - 560; const back = [...document.querySelectorAll('button[aria-label="Back to commentary"]')];
      return { back: back.length, closeBtns: [...document.querySelectorAll('button')].filter(b => right(b) && (/^(Close)$/.test(b.getAttribute('aria-label') || '') || b.hasAttribute('data-study-close'))).length, tabs: !!document.querySelector('[data-tab-grid]') }; })()`);
    assert.equal(m.back, 1, 'no "Back to commentary" control'); assert.equal(m.closeBtns, 0, 'a Close X is on the docked word study'); assert.equal(m.tabs, false, 'the commentary tabs are showing under the word study');
    await a.ev(`document.querySelector('button[aria-label="Back to commentary"]').click()`); await sleep(700);
    const n = await J(a, `({ tabs: !!document.querySelector('[data-tab-grid]'), x: !!document.querySelector('[data-study-close]'), panel: Math.round(document.querySelector('.t1-study').getBoundingClientRect().width), key: localStorage.getItem('trinityone.study-panel-off') })`);
    assert.equal(n.tabs, true); assert.equal(n.x, true, 'the panel X is not back with the tabs'); assert.equal(n.panel, 403); assert.notEqual(n.key, '1');
  } finally { a.close(); }
});

// "Additions to Esther" (the longest short name, "Add Esth") is not in the BSB, so install a one-book Bible whose book is ESG and make it the active one.
test('the LONGEST short name, "Add Esth" (a Bible whose only book is Additions to Esther): zero clipping at 900, 960, 1024, 1280, with and without compare', { skip, timeout: 400000 }, async () => {
  const a = await open({ width: 1280 });
  try {
    const usfm = ['\\id ESG APX Test Bible', '\\c 1', ...Array.from({ length: 8 }, (_, i) => `\\v ${i + 1} A verse of the additions to Esther, long enough to take a line of the reading column.`)].join('\n');
    const ab = await a.ev(`(async () => { const r = await Bible.installFromBytes(new TextEncoder().encode(${JSON.stringify(usfm)}), 'apx.usfm'); const ab = r && r.abbr ? r.abbr : r; Bible.setActive(ab); return ab; })()`);
    assert.ok(ab && typeof ab === 'string', 'the one-book Bible did not install');
    await sleep(800);
    await a.ev(`localStorage.setItem('trinityone.readLoc.${ab}', JSON.stringify({ book: 69, chap: 1, verse: 1 }))`);
    await a.reload();
    await a.waitFor(`[...document.querySelectorAll('[data-read-bar] button')].some(b => /Additions to Esther|Add Esth/.test(b.textContent))`, 'the Additions to Esther toolbar', 40000); await sleep(1200);
    for (const compare of [false, true]) {
      if (compare) { await a.ev(`document.querySelector('[data-read-bar] button[aria-label="Compare translations"]').click()`); await sleep(900); }
      for (const w of [900, 960, 1024, 1280]) {
        await a.setSize(w); await sleep(900);
        const m = await J(a, BAR); const at = `Additions to Esther cmp=${compare} at ${w}`;
        assert.deepEqual(m.over, [], `${at}: clipped: ${m.over}`); assert.ok(m.sw <= m.cw, `${at}: bar scrolls sideways`);
        const b = m.btns.find(x => x.t === 'Additions to Esther' || x.t === 'Add Esth'); assert.ok(b, at + ': no book button ' + JSON.stringify(m.btns.map(x => x.t)));
        if (b.t === 'Add Esth') { assert.equal(m.mode, 'two-row'); assert.equal(b.label, 'Additions to Esther'); assert.equal(b.title, 'Additions to Esther'); }
        if (w === 900 && compare) assert.equal(b.t, 'Add Esth', 'at 900 with compare the full name cannot fit, so the short one must show');
      }
    }
  } finally { a.close(); }
});
