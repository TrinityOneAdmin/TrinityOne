// ON A COMPUTER THE READER IS ONE TOOLBAR ROW, TIGHT HEADINGS, A DOCKED STUDY PANE YOU CAN HIDE.
// Run: node --test scripts/the-desktop-reader-uses-the-width.test.mjs
//
// CHUNK C of PLAN-bible-webapp-desktop-space, against the WHOLE APP (index.html off a throwaway gateway, in Chromium at a real window size
// set with Emulation.setDeviceMetricsOverride mobile:false). Every number is a getBoundingClientRect() of the shipped screen; nothing here
// matches text in app/*.jsx (CLAUDE.md rule 3). Ephemeral ports. A Bible is already there (the gateway serves the default BSB); a second
// one (TTB, with a footnote on John 1:1) is installed through Bible.installFromBytes where a test needs two or a one-line note.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { CHROME, ROOT, sleep, startGateway, openApp, churchSeed, JOHN_USFM } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, SEED = null;
before(async () => { if (!CHROME) return; gw = await startGateway(); SEED = await churchSeed(null); });
after(() => { try { gw && gw.stop(); } catch {} });

const READY = `document.querySelector('[data-read-toolbar]') && document.querySelector('#rv-1')`;
const AT_20 = () => ({ ...SEED, 'trinityone.readLoc.BSB': { book: 43, chap: 1, verse: 20 } });
async function reader({ width = 1440, seed = SEED, path = '/index.html?tab=read', ready = READY } = {}) {
  const a = await openApp({ port: gw.port, width, seed, path });
  await a.waitFor(ready, 'the reader at ' + width);
  await sleep(2000);
  return a;
}
// the toolbar = the box ReadHeader draws; its one row carries data-read-toolbar
const TOOLBAR = `(() => { const row = document.querySelector('[data-read-toolbar]'); const bar = row.parentElement; return { row, bar, bb: bar.getBoundingClientRect() }; })()`;
const installTTB = a => a.ev(`(async () => { const r = await Bible.installFromBytes(new TextEncoder().encode(${JSON.stringify(JOHN_USFM('TST'))}), 'tst.usfm'); return !!(r && r.ok); })()`);

// A REAL word tap. The shipped Bibles carry Strong's numbers only in MySword files, which the browser cannot install here, so the one seam is DATA:
// Bible.getVerses for the second Bible (TTB) returns verse 1 with the engine's own Strong's markup (<sup class="st" data-s="G25">), exactly what
// parseVerse emits. Everything after that is the shipped reader: the click lands on the rendered <sup>, VerseRow's handler routes it.
const tapWord = async (a, sid = 'G25') => {
  assert.equal(await installTTB(a), true, 'the second Bible did not install');
  await a.ev(`(() => { const g = Bible.getVerses; Bible.getVerses = (b, c, v) => { const r = g.call(Bible, b, c, v); return v === 'TTB' ? r.map(x => String(x.v) === '1' ? { ...x, html: x.html + ' love<sup class="st" data-s="${sid}">${sid}</sup>' } : x) : r; }; Bible.setActive('TTB'); })()`);
  await a.waitFor(`document.querySelector('#rv-1 sup.st')`, 'a tappable Strong\'s number in the chapter', 20000);
  await a.ev(`(() => { const s = document.querySelector('#rv-1 sup.st'); s.setAttribute('data-t1-tapword', '1'); s.click(); })()`);
};
const WORD_LABELS = `[...document.querySelectorAll('*')].filter(e => e.children.length === 0 && /^STRONG'S G25\\b/.test(e.textContent.trim()))`;

test('at 1440 every toolbar control shares one top; the chapter title sits just under the toolbar; the first verse is not far under it', { skip, timeout: 240000 }, async () => {
  const a = await reader();
  try {
    const m = JSON.parse(await a.ev(`JSON.stringify((() => { const T = ${TOOLBAR};
      const tops = [...T.row.children].filter(e => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().width > 0).map(e => Math.round(e.getBoundingClientRect().top));
      const title = document.querySelector('h1').parentElement.getBoundingClientRect();
      const gapBelow = parseFloat(getComputedStyle(document.querySelector('h1').parentElement).marginBottom);
      return { tops, barBottom: T.bb.bottom, titleTop: title.top, titleBottom: title.bottom, gapBelow, nBars: document.querySelectorAll('[data-read-toolbar]').length }; })())`));
    assert.equal(m.nBars, 1, 'there is more than one toolbar row');
    assert.ok(Math.max(...m.tops) - Math.min(...m.tops) <= 4, `toolbar controls do not share a row: tops ${m.tops}`);
    // owner 2026-12-09: the book name above the title was crowding the toolbar line, so it now sits a little lower: at least 10px clear, still close.
    assert.ok(m.titleTop - m.barBottom <= 24 && m.titleTop - m.barBottom >= 10, `the chapter title is ${m.titleTop - m.barBottom}px under the toolbar`);
    assert.ok(m.gapBelow <= 12, `the chapter title block keeps ${m.gapBelow}px below it; the phone keeps 22`);
  } finally { a.close(); }
});

test('the heading gaps in the text are halved on a computer (a section heading sits at no more than .5em above)', { skip, timeout: 240000 }, async () => {
  const a = await reader();
  try {
    const m = JSON.parse(await a.ev(`JSON.stringify((() => { const s = document.querySelector('.reader-body .sec'); if (!s) return { none: true };
      const cs = getComputedStyle(s); return { mt: parseFloat(cs.marginTop) / parseFloat(cs.fontSize), mb: parseFloat(cs.marginBottom) / parseFloat(cs.fontSize) }; })())`));
    assert.ok(!m.none, 'the default Bible has no section heading to measure');
    assert.ok(m.mt <= 0.55, `a section heading keeps ${m.mt}em above it; the phone layout keeps 1em`);
  } finally { a.close(); }
});

test('arriving at John 1:20, the top of verse 20 sits between the toolbar bottom and 24px below it', { skip, timeout: 240000 }, async () => {
  const a = await reader({ seed: AT_20(), ready: `document.querySelector('[data-read-toolbar]') && document.querySelector('#rv-20')` });
  try {
    const m = JSON.parse(await a.ev(`JSON.stringify({ bar: ${TOOLBAR}.bb.bottom, v: document.querySelector('#rv-20').getBoundingClientRect().top })`));
    assert.ok(m.v >= m.bar - 1 && m.v <= m.bar + 24, `verse 20 lands ${m.v - m.bar}px under the toolbar (toolbar bottom ${m.bar}, verse top ${m.v}): hidden behind it, or a doubled offset`);
  } finally { a.close(); }
});

test('the tour anchors version, listen, verse and study resolve through the real tourKitFind to a laid-out element', { skip, timeout: 240000 }, async () => {
  const a = await reader();
  try {
    const r = JSON.parse(await a.ev(`JSON.stringify(Object.fromEntries(['version', 'listen', 'verse', 'study'].map(t => { const e = tourKitFind(t); const b = e && e.getBoundingClientRect(); return [t, !!(e && b.width > 0 && b.height > 0)]; })))`));
    for (const t of ['version', 'listen', 'verse', 'study']) assert.equal(r[t], true, `tourKitFind('${t}') finds nothing laid out on the desktop reader`);
  } finally { a.close(); }
});

test('with compare on and two Bibles the compare-version anchor resolves (and the toolbar is still one row)', { skip, timeout: 240000 }, async () => {
  const a = await reader();
  try {
    assert.equal(await installTTB(a), true, 'the second Bible did not install');
    await a.ev(`[...document.querySelectorAll('[data-read-toolbar] button')].find(b => b.getAttribute('aria-label') === 'Compare translations').click()`);
    await a.waitFor(`tourKitFind('compare-version')`, 'compare-version anchor', 20000);
    const m = JSON.parse(await a.ev(`JSON.stringify((() => { const T = ${TOOLBAR}; const c = tourKitFind('compare-version').getBoundingClientRect();
      const tops = [...T.row.children].filter(e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0).map(e => e.getBoundingClientRect().top);
      return { w: c.width, tops, tourVerse: !!tourKitFind('verse') }; })())`));
    assert.ok(m.w > 0);
    assert.ok(Math.max(...m.tops) - Math.min(...m.tops) <= 4, `the toolbar broke onto two rows with compare on: tops ${m.tops}`);
  } finally { a.close(); }
});

test('a one-line note in the docked study panel has its verse chip and its text on the same line', { skip, timeout: 240000 }, async () => {
  const a = await reader();
  try {
    assert.equal(await installTTB(a), true);
    await a.ev(`Bible.setActive('TTB')`);
    await a.waitFor(`document.querySelector('.commentary-body')`, 'a note in the docked panel', 20000);
    const m = JSON.parse(await a.ev(`JSON.stringify((() => { const body = document.querySelector('.commentary-body'); const chip = body.previousElementSibling && body.previousElementSibling.previousElementSibling || body.previousElementSibling;
      let chipEl = body.previousElementSibling; while (chipEl && !/^v\\d|^Note/.test(chipEl.textContent.trim())) chipEl = chipEl.previousElementSibling;
      const rg = document.createRange(); const tw = document.createTreeWalker(body, NodeFilter.SHOW_TEXT); let tn; while ((tn = tw.nextNode()) && !tn.textContent.trim()); rg.selectNodeContents(tn); const t = rg.getClientRects()[0]; const c = chipEl.getBoundingClientRect();
      return { chipText: chipEl.textContent.trim(), cTop: c.top, cBottom: c.bottom, cRight: c.right, tTop: t.top, tBottom: t.bottom, tLeft: t.left, lines: new Set([...rg.getClientRects()].map(r => Math.round(r.top))).size }; })())`));
    assert.ok(m.tTop < m.cBottom && m.cTop < m.tBottom, `chip (${m.cTop}-${m.cBottom}) and text (${m.tTop}-${m.tBottom}) are on different lines`);
    assert.ok(m.tLeft >= m.cRight - 1, 'the text starts under the chip, not beside it');
  } finally { a.close(); }
});

// BELOW ~1240px of WINDOW (the reader column under ~680px, or what the book and version on screen really need) the reader column (window - sidebar - study panel) is too narrow for one row: it falls back to the phone's two rows,
// decided by the MEASURED column width, never the window. At 900 the one row cannot hold even the floor (pill, version, Study, More) in a ~340px column: the book name vanished
// and icons ran under the study panel. [chunk 3] 1024 is now ONE row with the lower-priority controls in More, so this test lives at 900.
test('at 900 the toolbar falls back to two rows: book name visible, nothing overflows, no control under the study panel, title clear of the bar; at 1440 it is still one row', { skip, timeout: 240000 }, async () => {
  const NARROW = `JSON.stringify((() => { const bar = document.querySelector('[data-read-bar]'); const bb = bar.getBoundingClientRect();
    const btns = [...bar.querySelectorAll('button')]; const book = btns.find(b => b.textContent.trim().startsWith('John')); const br = book.getBoundingClientRect(); const span = book.querySelector('span');
    let col = bar.parentElement; const colR = col.getBoundingClientRect();
    let a = bar; while (a && !(getComputedStyle(a).flexGrow === '1' && a.nextElementSibling)) a = a.parentElement;
    const panelLeft = a && a.nextElementSibling ? a.nextElementSibling.getBoundingClientRect().left : Infinity;
    const ctrls = [...bar.querySelectorAll('button')].map(b => b.getBoundingClientRect()).filter(r => r.width > 0);
    const title = document.querySelector('h1').getBoundingClientRect();
    return { layout: bar.getAttribute('data-read-bar'), bookW: br.width, spanVisible: span.scrollWidth <= span.clientWidth + 1 && span.clientWidth > 20, barSW: bar.scrollWidth, barCW: bar.clientWidth,
      maxRight: Math.max(...ctrls.map(r => r.right)), minLeft: Math.min(...ctrls.map(r => r.left)), colRight: colR.right, colLeft: colR.left, panelLeft, barBottom: bb.bottom, titleTop: title.top, topSpread: Math.max(...ctrls.map(r => (r.top + r.bottom) / 2)) - Math.min(...ctrls.map(r => (r.top + r.bottom) / 2)) }; })())`;
  const a1 = await reader({ width: 900, ready: `document.querySelector('[data-read-bar]') && document.querySelector('#rv-1')` });
  try {
    const m = JSON.parse(await a1.ev(NARROW));
    assert.equal(m.layout, 'two-row', 'at 900 the toolbar did not fall back to two rows');
    assert.ok(m.bookW > 60 && m.spanVisible, `the book name is clipped or gone: button ${m.bookW}px wide`);
    assert.ok(m.barSW <= m.barCW, `the toolbar overflows its container: scrollWidth ${m.barSW} > clientWidth ${m.barCW}`);
    assert.ok(m.maxRight <= m.panelLeft && m.maxRight <= m.colRight + 1 && m.minLeft >= m.colLeft - 1, `a toolbar control leaves the reader column or runs under the study panel: controls ${m.minLeft}..${m.maxRight}, column ${m.colLeft}..${m.colRight}, panel starts ${m.panelLeft}`);
    assert.ok(m.titleTop >= m.barBottom - 1, `the chapter title (${m.titleTop}) is hidden behind the two-row toolbar (bottom ${m.barBottom})`);
    assert.ok(m.topSpread >= 20, 'the fallback is not two rows: controls share a centre line within ' + m.topSpread + 'px');
  } finally { a1.close(); }
  const a2 = await reader({ width: 1440 });
  try {
    const m = JSON.parse(await a2.ev(NARROW));
    assert.equal(m.layout, 'one-row');
    assert.ok(m.topSpread <= 4, 'at 1440 the toolbar is no longer one row: centre lines spread ' + m.topSpread + 'px');
  } finally { a2.close(); }
});

test('a list inside a docked note sits clear of the floated verse chip (its bullets are not drawn under the chip)', { skip, timeout: 240000 }, async () => {
  const a = await reader();
  try {
    assert.equal(await installTTB(a), true);
    await a.ev(`Bible.setActive('TTB')`);
    await a.waitFor(`document.querySelector('.commentary-body')`, 'a note in the docked panel', 20000);
    // the note's body gets a short lead-in then a list and a nested div>p, the shapes the chip floated badly around
    await a.ev(`(() => { const b = document.querySelector('.commentary-body'); b.innerHTML = '<ul><li>first point of the note</li><li>second point</li></ul><ol><li>one</li><li>two</li></ol><div><p>a paragraph inside a div</p></div>'; })()`);
    await sleep(300);
    const m = JSON.parse(await a.ev(`JSON.stringify((() => { const body = document.querySelector('.commentary-body'); let chip = body.previousElementSibling; while (chip && !/^v\\d|^Note/.test(chip.textContent.trim())) chip = chip.previousElementSibling;
      const c = chip.getBoundingClientRect(); const ul = body.querySelector('ul').getBoundingClientRect(); const li = body.querySelector('ul li').getBoundingClientRect();
      return { chipRight: c.right, chipBottom: c.bottom, chipTop: c.top, ulLeft: ul.left, ulTop: ul.top, liLeft: li.left }; })())`));
    assert.ok(m.ulTop < m.chipBottom, 'the list starts below the chip, so this does not exercise the float: ' + JSON.stringify(m));
    assert.ok(m.ulLeft >= m.chipRight - 1, `the list box starts at ${m.ulLeft}, under the chip that ends at ${m.chipRight}`);
  } finally { a.close(); }
});

// [chunk 1] the docked panel is now clamp(320, 28% of the window, 560): 320 / 358 / 403 / 538 (was 380 at >=1440, else 320)
for (const [width, want] of [[1024, 320], [1280, 358], [1440, 403], [1920, 538]]) {
  test(`the study panel is ${want}px wide at a ${width}px window`, { skip, timeout: 240000 }, async () => {
    // [chunk 1] the panel is wider, so the reader column can fall under the one-row need (two rows at 1024 and 1280): wait for the bar, whichever row
    const a = await reader({ width, ready: `document.querySelector('[data-read-bar]') && document.querySelector('#rv-1')` });
    try {
      const w = await a.ev(`(() => { let a = document.querySelector('[data-read-bar]'); while (a) { if (a.nextElementSibling && getComputedStyle(a).flexGrow === '1' && getComputedStyle(a).borderRightWidth !== '0px') return Math.round(a.nextElementSibling.getBoundingClientRect().width); a = a.parentElement; } return 0; })()`);
      assert.equal(w, want);
    } finally { a.close(); }
  });
}

test('the toolbar toggle hides the study panel, it stays hidden after a reload, the text stays 760 wide and centred, and TAPPING A WORD in the text shows it again', { skip, timeout: 240000 }, async () => {
  const a = await reader();
  const PANEL = `(() => { let a = document.querySelector('[data-read-toolbar]'); while (a) { if (getComputedStyle(a).flexGrow === '1' && getComputedStyle(a.parentElement).display === 'flex' && a.parentElement.children.length >= 1 && a.querySelector('[data-read-toolbar]')) return { panel: a.nextElementSibling ? Math.round(a.nextElementSibling.getBoundingClientRect().width) : 0, textW: Math.round(document.querySelector('[data-reader-column]').getBoundingClientRect().width), textL: Math.round(document.querySelector('[data-reader-column]').getBoundingClientRect().left), vw: document.documentElement.clientWidth }; a = a.parentElement; } return null; })()`;
  try {
    assert.equal((JSON.parse(await a.ev(`JSON.stringify(${PANEL})`))).panel, 403, 'the panel is not there to begin with');
    await a.ev(`tourKitFind('study').click()`);
    await sleep(500);
    let m = JSON.parse(await a.ev(`JSON.stringify(${PANEL})`));
    assert.equal(m.panel, 0, 'the toggle did not hide the panel');
    assert.equal(m.textW, 724, 'the text column is no longer 724 wide (the old 760 box less the scroller\'s 18px each side)');
    // centred: the sidebar is to its left, so compare the gap on each side inside the content area
    await a.reload();
    await a.waitFor(READY, 'the reader after a reload');
    await sleep(1500);
    m = JSON.parse(await a.ev(`JSON.stringify(${PANEL})`));
    assert.equal(m.panel, 0, 'the panel came back after a reload');
    const gaps = JSON.parse(await a.ev(`JSON.stringify((() => { const r = document.querySelector('[data-reader-column]').getBoundingClientRect(); const c = document.querySelector('[data-read-toolbar]').parentElement.getBoundingClientRect(); return { l: r.left - c.left, r: c.right - r.right }; })())`));
    assert.ok(Math.abs(gaps.l - gaps.r) <= 2, `the text is not centred in the freed width: ${gaps.l} vs ${gaps.r}`);
    await tapWord(a);
    await sleep(600);
    m = JSON.parse(await a.ev(`JSON.stringify(${PANEL})`));
    assert.equal(m.panel, 403, 'tapping a word in the text did not show the hidden study panel again');
    assert.equal(await a.ev(`!!document.querySelector('[data-t1-tapword]')`), true);
    assert.equal(await a.ev(`localStorage.getItem('trinityone.study-panel-off')`), '0');
  } finally { a.close(); }
});

test('with the church\'s Resources OFF, TAPPING a word in the text mounts exactly ONE word-study sheet, and it is docked at the right edge', { skip, timeout: 240000 }, async () => {
  const seed = await churchSeed({ resources: false });
  const a = await openApp({ port: gw.port, width: 1440, seed, path: '/index.html?tab=read' });
  try {
    await a.waitFor(READY, 'the reader (resources off)');
    await sleep(1500);
    await tapWord(a);
    await sleep(800);
    const m = JSON.parse(await a.ev(`JSON.stringify((() => { const els = ${WORD_LABELS};
      return { n: els.length, rights: els.map(e => Math.round(e.getBoundingClientRect().right)), lefts: els.map(e => Math.round(e.getBoundingClientRect().left)), vw: document.documentElement.clientWidth }; })())`));
    assert.equal(m.n, 1, `${m.n} word-study sheets are mounted`);
    assert.ok(m.rights[0] <= m.vw && m.lefts[0] >= m.vw - 403, `the one sheet is not in the docked panel: ${m.lefts[0]}..${m.rights[0]} of ${m.vw}`);
  } finally { a.close(); }
});

test('PHONE: a word tap still opens the word-study SHEET (one, at the bottom, in the phone width), never a docked panel', { skip, timeout: 240000 }, async () => {
  const a = await openApp({ port: gw.port, width: 390, height: 844, mobile: true, seed: SEED, path: '/index.html?tab=read' });
  try {
    await a.waitFor(`document.querySelector('#rv-1')`, 'the phone reader');
    await sleep(1500);
    await tapWord(a);
    await sleep(800);
    const m = JSON.parse(await a.ev(`JSON.stringify((() => { const els = ${WORD_LABELS}; const e = els[0]; const b = e && e.getBoundingClientRect();
      return { n: els.length, top: b && b.top, right: b && b.right, vw: document.documentElement.clientWidth, vh: innerHeight, desktop: !!document.querySelector('.trinity.desktop') }; })())`));
    assert.equal(m.desktop, false);
    assert.equal(m.n, 1, `${m.n} word-study views on the phone`);
    assert.ok(m.top > 100 && m.right <= m.vw, `the phone word study is not a sheet in the screen: top ${m.top}, right ${m.right} of ${m.vw}`);
  } finally { a.close(); }
});

// PHONE GUARD: the Read screen at 390px, drawn by this branch and by the copy at the base commit (git show), has the same boxes
const BASE = '1de16e6f';
const show = p => execFileSync('git', ['show', `${BASE}:${p}`], { cwd: ROOT, maxBuffer: 1 << 26, encoding: 'utf8' });
test('phone guard: at 390px the Read screen has the same boxes as at the base commit', { skip, timeout: 300000 }, async () => {
  const BOXES = `JSON.stringify((() => { const root = document.querySelector('[data-player-room]') || document.body; const sc = [...document.querySelectorAll('div')].find(d => d.id === '' && getComputedStyle(d).overflowY === 'auto' && d.querySelector('#rv-1'));
    const rd = sc.parentElement; const out = []; const walk = (e, d) => { const b = e.getBoundingClientRect(); out.push([d, e.tagName, Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]); if (d < 5) [...e.children].forEach(c => walk(c, d + 1)); };
    walk(rd, 0); out.push(getComputedStyle(sc).paddingTop, getComputedStyle(sc).scrollPaddingTop); return out; })())`;
  const grab = async override => {
    const a = await openApp({ port: gw.port, width: 390, height: 844, mobile: true, seed: SEED, path: '/index.html?tab=read', override });
    try { await a.waitFor(`document.querySelector('#rv-1')`, 'the phone reader'); await sleep(2500); return JSON.parse(await a.ev(BOXES)); } finally { a.close(); }
  };
  const here = await grab(null);
  const base = await grab({ '/app/screens-read.jsx': show('app/screens-read.jsx'), '/app/ui.jsx': show('app/ui.jsx') });
  assert.ok(here.length > 30, 'too few boxes to be a real comparison: ' + here.length);
  assert.deepEqual(here, base);
});


// ── the audit round: a docked word study lives only in the docked panel ─────────────────────────────────────────────────────────────────────────
const wordLabels = (a, id = 'G25') => a.ev(`[...document.querySelectorAll('*')].filter(e => e.children.length === 0 && /^STRONG'S ${id}\\b/.test(e.textContent.trim())).length`);
// [chunk 3] scoped: a click may only land on a button in the toolbar rows, the More menu, or (for the sidebar) an explicit scope, and NEVER on the hidden measure row's clones
const clickBtn = (a, text, scope = '[data-read-bar], [data-read-more-menu]') => a.ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)})].flatMap(r => [...r.querySelectorAll('button')]).filter(b => !b.closest('[data-read-measure]')).find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true; })()`);
const PANEL_W = `(() => { let a = document.querySelector('[data-read-toolbar]') || document.querySelector('[data-read-bar]'); while (a) { if (getComputedStyle(a).flexGrow === '1' && a.querySelector('[data-read-bar]') && a.parentElement.children.length >= 1) return a.nextElementSibling ? Math.round(a.nextElementSibling.getBoundingClientRect().width) : 0; a = a.parentElement; } return -1; })()`;

test('a docked word study never becomes a sheet elsewhere: leaving the reader for Today, for the Plans list, or narrowing under 900px leaves NO word-study view', { skip, timeout: 300000 }, async () => {
  const a = await reader();
  try {
    await tapWord(a);
    await sleep(600);
    assert.equal(await wordLabels(a), 1, 'the docked study did not open');
    // 2026-12-08 (round 4): Plans is a floating sheet over a reader that STAYS mounted, so the docked study stays in its own panel (still exactly ONE view,
    // never a second copy as a sheet); closing the sheet leaves it as it was. (Was: Plans replaced the reader and the study was dropped.)
    assert.equal(await clickBtn(a, 'Plans'), true, 'no Plans tab');
    await sleep(900);
    assert.equal(await wordLabels(a), 1, 'opening the Plans sheet duplicated or dropped the docked word study');
    await a.ev(`document.querySelector('[role="dialog"][aria-label="Reading plans"] [aria-label="Close"]').click()`);
    await sleep(900);
    assert.equal(await wordLabels(a), 1, 'the docked study changed after the Plans sheet closed');
    await tapWord(a);
    await sleep(600);
    assert.equal(await wordLabels(a), 1);
    assert.equal(await clickBtn(a, 'Today', '.trinity.desktop'), true, 'no Today in the sidebar');
    await sleep(900);
    assert.equal(await wordLabels(a), 0, 'a word-study sheet popped over Today');
    assert.equal(await clickBtn(a, 'Read', '.trinity.desktop'), true);
    await sleep(1200);
    await tapWord(a);
    await sleep(600);
    assert.equal(await wordLabels(a), 1);
    await a.setSize(800);
    await sleep(1200);
    assert.equal(await wordLabels(a), 0, 'narrowing the window under 900px turned the docked study into a sheet');
  } finally { a.close(); }
});

test('in the docked study a derivation reference ("from G25") is a link that opens that word, and Back returns to the first', { skip, timeout: 300000 }, async () => {
  const a = await reader();
  try {
    await tapWord(a, 'G26');
    await a.waitFor(`document.querySelector('[data-t1-tapword]')`, 'the tap');
    await a.waitFor(`!Bible.lex('G26').missing && Bible.lex('G26').deriv`, 'the lexicon entry for G26 (derives from G25)', 40000);
    await sleep(800);
    assert.equal(await wordLabels(a, 'G26'), 1, 'G26 is not shown docked');
    assert.equal(await a.ev(`[...document.querySelectorAll('span')].some(s => s.textContent === 'G25' && s.style.cursor === 'pointer')`), true, 'the derivation reference to G25 is plain text, not a link');
    assert.equal(await a.ev(`!![...document.querySelectorAll('button[title="Back to the previous definition"]')].length`), false, 'a Back arrow before anything was followed');
    await a.ev(`[...document.querySelectorAll('span')].find(s => s.textContent === 'G25' && s.style.cursor === 'pointer').click()`);
    await sleep(700);
    assert.equal(await wordLabels(a, 'G25'), 1, 'the link did not open G25');
    assert.equal(await wordLabels(a, 'G26'), 0);
    await a.ev(`document.querySelector('button[title="Back to the previous definition"]').click()`);
    await sleep(700);
    assert.equal(await wordLabels(a, 'G26'), 1, 'Back did not return to G26');
    assert.equal(await a.ev(`!document.querySelector('button[title="Back to the previous definition"]')`), true, 'Back is still offered at the start of the history');
  } finally { a.close(); }
});

for (const [width, name] of [[1280, 'Song of Solomon'], [1440, 'Song of Solomon'], [1280, '1 Thessalonians'], [1440, '1 Thessalonians']]) {
  test(`the toolbar never clips the book name or the version label: ${name} at ${width}`, { skip, timeout: 240000 }, async () => {
    const book = name === 'Song of Solomon' ? 22 : 52;
    const a = await reader({ width, seed: { ...SEED, 'trinityone.readLoc.BSB': { book, chap: 1, verse: 1 } }, ready: `document.querySelector('[data-read-bar]') && document.querySelector('[id^="rv-"]')` });
    try {
      const m = JSON.parse(await a.ev(`JSON.stringify((() => { const bar = document.querySelector('[data-read-bar]'); const bb = [...bar.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(name)}));
        const vb = bar.querySelector('[data-tour="version"]'); const bs = bb && bb.querySelector('span'); const vs = vb.querySelector('span');
        return { layout: bar.getAttribute('data-read-bar'), hasBook: !!bb, bookClip: bs ? bs.scrollWidth - bs.clientWidth : 99, verClip: vs.scrollWidth - vs.clientWidth, verText: vs.textContent, barOver: bar.scrollWidth - bar.clientWidth }; })())`));
      assert.equal(m.hasBook, true, 'the toolbar shows no button reading ' + name + ' in full');
      assert.ok(m.bookClip <= 0, `the book name is clipped by ${m.bookClip}px (${m.layout})`);
      assert.ok(m.verClip <= 0 && m.verText === 'BSB', `the version label is clipped by ${m.verClip}px: "${m.verText}" (${m.layout})`);
      assert.ok(m.barOver <= 0, 'the toolbar overflows its box by ' + m.barOver);
    } finally { a.close(); }
  });
}

test('the hide-study toggle hides the panel even while a word study is open, and its label matches', { skip, timeout: 240000 }, async () => {
  const a = await reader();
  try {
    await tapWord(a);
    await sleep(600);
    assert.equal(await wordLabels(a), 1);
    assert.equal(await a.ev(`tourKitFind('study').getAttribute('aria-label')`), 'Hide study panel');
    await a.ev(`tourKitFind('study').click()`);
    await sleep(600);
    assert.equal(await a.ev(`tourKitFind('study').getAttribute('aria-label')`), 'Show study panel');
    assert.equal(await wordLabels(a), 0, 'the panel is still showing the word study after Hide');
    assert.equal(await a.ev(PANEL_W), 0, 'the study panel is still there');
    await a.ev(`tourKitFind('study').click()`);
    await sleep(600);
    assert.equal(await a.ev(PANEL_W), 403, 'Show did not bring the panel back');
  } finally { a.close(); }
});

test('the study toggle is kept in the two-row layout (900): it hides and shows the docked panel', { skip, timeout: 240000 }, async () => {
  const a = await reader({ width: 900, ready: `document.querySelector('[data-read-bar]') && document.querySelector('#rv-1')` });
  try {
    assert.equal(await a.ev(`document.querySelector('[data-read-bar]').getAttribute('data-read-bar')`), 'two-row');
    assert.equal(await a.ev(`!!tourKitFind('study') && tourKitFind('study').getBoundingClientRect().width > 0`), true, 'no study toggle in the two-row toolbar');
    const w0 = await a.ev(PANEL_W);
    assert.ok(w0 > 200, 'no panel to begin with: ' + w0);
    await a.ev(`tourKitFind('study').click()`);
    await sleep(600);
    assert.equal(await a.ev(PANEL_W), 0, 'the two-row toggle did not hide the panel');
    await a.ev(`tourKitFind('study').click()`);
    await sleep(600);
    assert.equal(await a.ev(PANEL_W), w0, 'the two-row toggle did not show it again');
  } finally { a.close(); }
});

test('the docked word study shows the ORIGINAL-LANGUAGE form of the tapped verse (ctx.openWord keeps the verse), and drops it when the chapter changes', { skip, timeout: 300000 }, async () => {
  const a = await reader();
  try {
    // a TWO-chapter Bible, so there is a chapter to move on to
    assert.equal(await a.ev(`(async () => { const r = await Bible.installFromBytes(new TextEncoder().encode(${JSON.stringify(JOHN_USFM('TST') + '\\c 2\n\\v 1 Chapter two, verse one of the test Bible.\n')}), 'tst.usfm'); return !!(r && r.ok); })()`), true);
    // the module seam: a Greek original for John 1:1 only, recording what the panel asked for
    await a.ev(`(() => { window.__asked = []; Bible.hasOriginal = () => true; Bible.getOriginal = (b, c, v, lang, id) => { window.__asked.push([b, c, String(v), lang, id]); return b === 43 && c === 1 && String(v) === '1' ? [{ w: 'ἀγαπάω', t: 'agapao', m: '' }] : []; }; })()`);
    await tapWord(a);
    await sleep(800);
    assert.equal(await a.ev(`!!document.querySelector('[data-testid="original-words"]') && /In this verse/.test(document.querySelector('[data-testid="original-words"]').textContent) && /ἀγαπάω/.test(document.querySelector('[data-testid="original-words"]').textContent)`), true, 'the docked study has no "In this verse" form');
    assert.ok((await a.ev(`JSON.stringify(window.__asked)`)).includes('[43,1,"1","greek","G25"]'), 'the panel did not ask for the tapped verse: ' + await a.ev(`JSON.stringify(window.__asked)`));
    // [chunk 4] the in-flow footer button ('John 2') is gone on a computer; the floating pager's Next button is the way on
    assert.equal(await a.ev(`(() => { const b = document.querySelector('[data-reader-pager] button[aria-label^="Next chapter"]'); if (!b || b.disabled) return false; b.click(); return true; })()`), true, 'no next-chapter button in the pager');
    await sleep(1500);
    assert.equal(await wordLabels(a), 1, 'the study itself should stay open');
    assert.equal(await a.ev(`!document.querySelector('[data-testid="original-words"]')`), true, '"In this verse" still refers to the previous chapter');
  } finally { a.close(); }
});
