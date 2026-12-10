// ON A COMPUTER, TODAY IS TWO COLUMNS: THE CHURCH ON THE LEFT, YOUR OWN READING ON THE RIGHT.
// Run: node --test scripts/the-desktop-today-puts-church-left-and-reading-right.test.mjs
//
// Owner layout, 2026-12-07 (PLAN-bible-webapp-desktop-space, [v4]/[v5]):
//   · full width across the top, in order: the safety banner, the recovery nudge, the header row (bell + chevron, no wordmark);
//   · LEFT column: My children ... What's happening ... the pinned/church cards ... Verse of the day;
//   · RIGHT column: Continue reading (with its history), Keep it going, Search/Journal, then "Pass it on";
//   · narrower than ~1000px of column, or with nothing for the left column to hold: ONE column in today's exact order.
//
// HOW IT ASSERTS (CLAUDE.md rules 1 and 3). The REAL TodayScreen is compiled by the build's esbuild and rendered through the
// miniature React (scripts/render-jsx-screen.mjs) with ctx.desktop set exactly as app.jsx sets it; the tree is serialised, dressed in
// index.html's own <style> with `.trinity.desktop` on the root as app.jsx puts it, and laid out in real Chromium at real widths.
// Every assertion is a getBoundingClientRect() (or computed style) of the laid-out page; no text in app/*.jsx is matched. Delete the
// two-column branch from the screen and the columns, the order and the fallbacks all go red (sabotage in the commit).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, mountToday, openBrowser, pageFor } from './desktop-space-harness.mjs';

let B = null;
before(async () => { B = await openBrowser(); });
after(() => { B && B.close(); });
const skip = !CHROME ? 'no chromium' : false;

// What the page reports. Elements are found by what they ARE (a class the shell's CSS targets, a data-tour anchor the app's
// tour uses, a control's accessible name or visible words), never by position in the source.
const PROBE = `() => {
  const r = e => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), right: Math.round(b.right), bottom: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
  const root = document.querySelector('#col > div');
  const withText = (scope, re) => [...scope.querySelectorAll('*')].filter(e => e.children.length === 0 && re.test(e.textContent || ''))[0] || null;
  const cols = document.querySelector('.t1-today-cols'), left = document.querySelector('.t1-today-left'), right = document.querySelector('.t1-today-right'), right2 = document.querySelector('.t1-today-right2');
  const topKids = [...root.children].filter(e => !e.hasAttribute('data-player-room'));
  const safety = topKids.find(e => /I need help/.test(e.textContent) && !e.querySelector('[aria-label="Notifications"]')) || null;
  const header = topKids.find(e => e.querySelector('[aria-label="Notifications"]')) || null;
  const cont = withText(root, /^Continue reading$/), keep = withText(root, /^Keep it going$/);
  const happening = document.querySelector('[data-tour="happening"]'), votd = document.querySelector('[data-tour="votd"]');
  const pass = withText(root, /^Pass it on$/);
  const search = [...root.querySelectorAll('button')].find(b => /^Search/.test(b.textContent.trim()) && !b.hasAttribute('aria-label')) || null;
  const inside = (a, b) => !!(a && b && b.contains(a));
  const saved = [...root.querySelectorAll('.t1-saved-verses')][0] || null;
  const recent = [...root.querySelectorAll('[data-recent-share]')][0] || null;
  const verseText = withText(root, /only begotten Son/);
  return JSON.stringify({
    vw: document.documentElement.clientWidth, col: r(document.getElementById('col')),
    hasCols: !!cols, cols: r(cols), left: r(left), right: r(right), right2: r(right2),
    gridTracks: cols ? getComputedStyle(cols).gridTemplateColumns.split(' ').length : 0,
    safety: r(safety), header: r(header), wordmark: !!document.querySelector('svg[aria-label="TrinityOne"]'),
    bell: r(document.querySelector('[aria-label="Notifications"]')), searchBtn: r(document.querySelector('button[aria-label="Search"]')), darkBtn: r(document.querySelector('button[aria-label^="Switch to"]')), chev: r(document.querySelector('[data-hdr-more="chevron"]')),
    saved: r(saved), verseText: r(verseText), verseInRail: inside(verseText, right2), savedInRail: inside(saved, right2), savedInRight: inside(saved, right), recent: r(recent), recentInRail: inside(recent, right2), recentInRight: inside(recent, right),
    happening: r(happening), votd: r(votd), cont: r(cont), keep: r(keep), pass: r(pass), search: r(search),
    where: { happening: inside(happening, left) ? 'left' : inside(happening, right) ? 'right' : 'none',
      votd: inside(votd, left) ? 'left' : inside(votd, right) ? 'right' : 'none',
      cont: inside(cont, left) ? 'left' : inside(cont, right) ? 'right' : 'none',
      keep: inside(keep, left) ? 'left' : inside(keep, right) ? 'right' : 'none',
      pass: inside(pass, left) ? 'left' : inside(pass, right) ? 'right' : inside(pass, right2) ? 'right2' : 'none',
      search: inside(search, left) ? 'left' : inside(search, right) ? 'right' : inside(search, right2) ? 'right2' : 'none' },
    // document order of the anchors, for the one-column fallback
    order: [['happening', happening], ['votd', votd], ['cont', cont], ['keep', keep], ['pass', pass]].filter(x => x[1])
      .sort((a, b) => (a[1].compareDocumentPosition(b[1]) & 4) ? -1 : 1).map(x => x[0]),
  });
}`;
async function lay(opts, width, page = {}) {
  const M = mountToday({ desktop: true, width, safety: true, ...opts });
  return B.measure(pageFor(M.tree, { desktop: true, ...page }), { width }, PROBE).then(JSON.parse);
}

test('at 1440 the church is on the left and Continue reading, Keep it going, Search and Pass it on are beside it on the right', { skip, timeout: 60000 }, async () => {
  const m = await lay({}, 1440);
  assert.ok(m.hasCols, 'no two-column container on desktop');
  assert.equal(m.gridTracks, 2, `the columns are ${m.gridTracks} track(s) at 1440, not 2`);
  for (const [name, side] of [['happening', 'left'], ['votd', 'left'], ['cont', 'right'], ['keep', 'right'], ['search', 'right2'], ['pass', 'right2']]) {
    assert.ok(m[name], `${name} is not on the screen`);
    assert.equal(m.where[name], side, `${name} is in the ${m.where[name]} column, expected ${side}`);
  }
  assert.ok(m.cont.x > m.happening.right - 1, `Continue reading (x=${m.cont.x}) is not to the right of What's happening (right=${m.happening.right})`);
  // beside, not below: the two columns share vertical space
  assert.ok(m.cont.y < m.happening.bottom, `Continue reading starts at y=${m.cont.y}, below the end of What's happening (${m.happening.bottom}): it is not beside it`);
  assert.ok(m.pass.x >= m.right.x - 1 && m.search.x >= m.right.x - 1, 'Pass it on / Search are not in the right-hand column (the rail folds under it at 2 columns)');
  assert.ok(m.right2 && m.right2.y >= m.right.bottom - 1 && Math.abs(m.right2.x - m.right.x) <= 1, 'at 2 columns the rail is not directly under the right column');
  // two EQUAL columns
  assert.ok(Math.abs(m.left.w - m.right.w) <= 2, `columns are unequal: ${m.left.w} vs ${m.right.w}`);
});

test('the safety banner and the header sit ABOVE both columns, in their old order, full width', { skip, timeout: 60000 }, async () => {
  const m = await lay({}, 1440);
  assert.ok(m.safety && m.header, `missing: safety=${!!m.safety} header=${!!m.header}`);
  assert.ok(m.safety.bottom <= m.header.y + 1, 'the safety banner is not above the header row');
  assert.ok(m.header.bottom <= m.cols.y + 1, `the header row (bottom ${m.header.bottom}) is not above the columns (top ${m.cols.y})`);
  assert.ok(m.safety.w >= m.cols.w - 2 && m.header.w >= m.cols.w - 2, 'the banner/header are narrower than the two columns: they were put in a column');
  assert.ok(m.safety.x <= m.left.x + 1 && m.safety.right >= m.right.right - 1, 'the safety banner does not span both columns');
});

test('the wordmark is gone from the header on a computer; the bell, Search and Dark/Light are buttons in the row, right-aligned, in that order, with no chevron when there is nothing to put behind it', { skip, timeout: 60000 }, async () => {
  const m = await lay({}, 1440);
  assert.equal(m.wordmark, false, 'the TrinityOne wordmark is still in the Today header on desktop (the sidebar shows it)');
  assert.ok(m.bell && m.searchBtn && m.darkBtn, `a control is missing from the row: bell=${!!m.bell} search=${!!m.searchBtn} dark=${!!m.darkBtn}`);
  assert.equal(m.chev, null, 'a chevron is drawn on a computer for a church with no audio feed: it would open an empty panel');
  assert.ok(m.darkBtn.right >= m.header.right - 20, `the controls are not right-aligned: last right ${m.darkBtn.right}, header right ${m.header.right}`);
  assert.ok(m.bell.x < m.searchBtn.x && m.searchBtn.x < m.darkBtn.x, 'the order is not bell, Search, Dark/Light');
  assert.ok(m.bell.x > m.header.x + m.header.w / 2, 'the bell is not in the right half of the row');
  assert.ok([m.bell, m.searchBtn, m.darkBtn].every(b => b.w >= 44 && b.h >= 44), 'a header button is under 44px');
});

test('a church WITH an audio feed keeps the chevron on a computer, and its panel holds ONLY Listen (Search and Dark/Light moved into the row)', { skip, timeout: 60000 }, async () => {
  const M = mountToday({ desktop: true, width: 1440, audioFeed: 'https://example.org/feed.xml' });
  const chev = (function f(n) { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const c of n) { const x = f(c); if (x) return x; } return null; } if (n.props && n.props['data-hdr-more'] === 'chevron') return n; for (const c of (n.kids || [])) { const x = f(c); if (x) return x; } return null; })(M.tree);
  assert.ok(chev && typeof chev.props.onClick === 'function', 'no chevron to open for a church with an audio feed');
  chev.props.onClick({ stopPropagation() {} }); M.redraw();
  const m = await B.measure(pageFor(M.tree, { desktop: true }), { width: 1440 }, `() => JSON.stringify({ items: [...document.querySelectorAll('[data-hdr-item]')].map(e => ({ id: e.getAttribute('data-hdr-item'), w: e.getBoundingClientRect().width })), chevRight: Math.round(document.querySelector('[data-hdr-more="chevron"]').getBoundingClientRect().right), darkRight: Math.round(document.querySelector('button[aria-label^="Switch to"]').getBoundingClientRect().right) })`).then(JSON.parse);
  assert.deepEqual(m.items.map(x => x.id), ['listen'], 'the chevron panel is not exactly [Listen]: ' + JSON.stringify(m.items));
  assert.ok(m.items[0].w > 0);
  assert.ok(m.chevRight > m.darkRight, 'the chevron is not the right-most control');
});

test('narrower than the column needs (a 1000px window): ONE column, today\'s exact order, the same elements', { skip, timeout: 60000 }, async () => {
  const wide = await lay({}, 1440), narrow = await lay({}, 1000);
  assert.equal(narrow.gridTracks, 1, `${narrow.gridTracks} tracks at 1000px: the container query did not fall back to one column`);
  assert.ok(Math.abs(narrow.left.x - narrow.right.x) <= 1, 'the columns are still side by side at 1000px');
  assert.ok(narrow.cont.y >= narrow.votd.bottom - 1, 'in the one-column fallback Continue reading is not below the verse of the day');
  assert.deepEqual(narrow.order, ['happening', 'votd', 'cont', 'keep', 'pass'], 'the one-column order is not today\'s');
  assert.deepEqual(narrow.order, wide.order, 'the document order differs between widths: it must be ONE tree');
});

test('with nothing for the left column to hold, Today stays ONE column: no church, and a church with every left-hand card off', { skip, timeout: 60000 }, async () => {
  const noChurch = await lay({ church: false, safety: false }, 1440);
  assert.equal(noChurch.hasCols, false, 'a two-column container exists with no church');
  assert.ok(noChurch.cont, 'Continue reading disappeared with no church');
  // a church whose rota, calendar, care, kids, plans and verse are ALL off: the left column would be an empty box beside the right one
  const empty = await lay({ safety: false, care: false, votdOff: true, features: { rota: false, calendar: false, resources: false } }, 1440);
  assert.equal(empty.hasCols, false, 'a two-column container exists although the left column would be empty');
  assert.ok(empty.cont && !empty.happening && !empty.votd, 'the empty-left fixture is not empty on the left');
  // and the same church WITH the verse on has the columns again (the fallback is the emptiness, not the church)
  const withVerse = await lay({ safety: false, care: false, features: { rota: false, calendar: false, resources: false } }, 1440);
  assert.equal(withVerse.hasCols, true, 'with the verse of the day on, the left column has content and Today should be two columns');
});

test('Resources ON with nothing pinned or shared and every happening feature off is still ONE column (the flag alone fills nothing)', { skip, timeout: 60000 }, async () => {
  // features: rota/calendar off, resources left ON; no pinned sermon and no church reading in the fixture; verse of the day off; no care
  const m = await lay({ safety: false, care: false, votdOff: true, features: { rota: false, calendar: false } }, 1440);
  assert.equal(m.hasCols, false, 'a two-column container exists with an empty left column (resources on, nothing pinned or shared)');
  assert.ok(m.cont && !m.happening && !m.votd, 'the fixture is not empty on the left');
});

test('the verse of the day and What\'s happening keep their tour anchors', { skip, timeout: 60000 }, async () => {
  const m = await lay({}, 1440);
  assert.ok(m.happening && m.votd, 'data-tour="happening" or "votd" is no longer on a laid-out element');
  assert.ok(m.happening.w > 0 && m.votd.w > 0);
});

// ── the fuller desktop Today: a third column, the rail (saved verses, Search/Journal, Pass it on) ─────────────────────────────
// Flush-left and the vw>=1600 cap of 1540 are set in app/app.jsx's shell wrapper, which this harness does NOT compile (pageFor
// synthesises the column: `flushLeft`, `maxWidth`). They are DEVICE-VERIFIED ONLY and nothing here claims otherwise.
const SAVED = [{ id: '43.3.16', ref: '43.3.16', ts: 2000 }];
const WIDE = { maxWidth: 1540, flushLeft: true };

test('at 1680 (a 1540 column) Today is THREE columns and the right-most is the rail holding Search and Pass it on', { skip, timeout: 60000 }, async () => {
  const m = await lay({}, 1680, WIDE);
  assert.equal(m.gridTracks, 3, `${m.gridTracks} track(s) at 1680, not 3`);
  assert.ok(m.right2, 'there is no rail (.t1-today-right2)');
  assert.ok(m.right2.x >= m.right.right - 1 && m.right.x >= m.left.right - 1, 'the rail is not the right-most of three side-by-side columns');
  assert.ok(m.right2.w >= 330 && m.right2.w <= 350, `the rail is ${m.right2.w}px wide, not 340`);
  assert.equal(m.where.pass, 'right2', 'Pass it on is not in the rail');
  assert.equal(m.where.search, 'right2', 'Search is not in the rail');
  assert.ok(m.right2.y <= m.right.y + 1, 'the rail does not start level with the other columns');
});

test('the saved-verses card is laid out in the MIDDLE column under Keep it going, not the rail, and shows the verse TEXT of a canonical-key bookmark (delete the card from the screen and this goes red)', { skip, timeout: 60000 }, async () => {
  const m = await lay({ bookmarks: SAVED }, 1680, WIDE);
  assert.ok(m.saved && m.saved.h > 0, 'no saved-verses card on the screen');
  assert.equal(m.savedInRight, true, 'the card is not inside the middle column');
  assert.equal(m.savedInRail, false, 'the card is still in the rail');
  assert.ok(m.saved.y >= m.keep.bottom, 'the card is not under Keep it going');
  assert.ok(m.verseText && m.verseText.w > 0 && m.verseText.h > 0, 'the verse text of John 3:16 is not laid out: a "43.3.16" bookmark did not resolve');
  assert.equal(m.verseInRail, false, 'the verse text is in the rail');
});

test('no saved verses: no card, and the rail is still there with Search and Pass it on in it (the rail is never empty)', { skip, timeout: 60000 }, async () => {
  const m = await lay({}, 1680, WIDE);
  assert.equal(m.saved, null, 'a saved-verses card is drawn with nothing saved');
  assert.ok(m.right2 && m.right2.h > 0, 'the rail is gone with no bookmarks');
  assert.equal(m.where.pass, 'right2'); assert.equal(m.where.search, 'right2');
});

test('the saved-verses card lists the newest five, newest first, by their labels', { skip, timeout: 60000 }, async () => {
  const mk = (k, ts) => ({ id: k, ref: k, ts });
  const M = mountToday({ desktop: true, width: 1680, safety: true,
    bookmarks: [mk('43.3.16', 10), mk('43.1.1', 60), mk('43.2.2', 50), mk('43.4.4', 40), mk('43.5.5', 30), mk('43.6.6', 20), mk('43.7.7', 5)] });
  const m = await B.measure(pageFor(M.tree, { desktop: true, ...WIDE }), { width: 1680 }, `() => JSON.stringify([...document.querySelectorAll('.t1-saved-verses button')].map(b => b.firstChild.textContent))`).then(JSON.parse);
  assert.deepEqual(m, ['John 1:1', 'John 2:2', 'John 4:4', 'John 5:5', 'John 6:6']);
});

test('tapping a saved verse opens it at that verse; a church with the Bible tab off navigates nowhere', { skip, timeout: 60000 }, async () => {
  const find = (n) => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const c of n) { const x = find(c); if (x) return x; } return null; } if (n.props && n.props.className === 't1-saved-verses') return n; for (const c of (n.kids || [])) { const x = find(c); if (x) return x; } return null; };
  const btn = (n) => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const c of n) { const x = btn(c); if (x) return x; } return null; } if (n.type === 'button') return n; for (const c of (n.kids || [])) { const x = btn(c); if (x) return x; } return null; };
  const M = mountToday({ desktop: true, width: 1680, bookmarks: SAVED });
  const got = []; M.ctx.gotoRef = (...a) => got.push(a); M.redraw();
  btn(find(M.tree)).props.onClick({ stopPropagation() {} });
  assert.deepEqual(got, [[43, 3, 16]]);
  const M2 = mountToday({ desktop: true, width: 1680, bookmarks: SAVED, features: { read: false } });
  const got2 = []; M2.ctx.gotoRef = (...a) => got2.push(a); M2.ctx.openReader = () => got2.push('reader'); M2.redraw();
  btn(find(M2.tree)).props.onClick({ stopPropagation() {} });
  assert.deepEqual(got2, []);
});

const RECENT = { ts: 5000, styleId: 'a', stencil: null, ref: 'John 3:16', text: 'For God so loved the world.', thoughts: '', version: 'WEB' };
test('Recently shared is the TOP of the rail on a wide computer, above Search; not in the middle column (delete the rail mount and this goes red)', { skip, timeout: 60000 }, async () => {
  const m = await lay({ recentShare: RECENT, bookmarks: SAVED }, 1680, WIDE);
  assert.ok(m.recent && m.recent.h > 0, 'no Recently shared card on the screen');
  assert.equal(m.recentInRail, true, 'Recently shared is not in the rail');
  assert.equal(m.recentInRight, false, 'Recently shared is still in the middle column');
  assert.ok(m.recent.y < m.search.y && m.recent.y < m.pass.y, 'Recently shared is not above Search and Pass it on');
  assert.ok(m.recent.y <= m.right2.y + 1, 'Recently shared is not first in the rail');
  assert.ok(m.recent.w <= m.right2.w + 1, 'Recently shared overflows the rail width');
});

test('on a phone Recently shared stays one-column where it was, and no Saved verses appears', { skip, timeout: 60000 }, async () => {
  const M = mountToday({ desktop: false, width: 390, recentShare: RECENT, bookmarks: SAVED });
  const m = await B.measure(pageFor(M.tree, { desktop: false }), { width: 390 }, `() => JSON.stringify({ recent: document.querySelectorAll('[data-recent-share]').length, saved: document.querySelectorAll('.t1-saved-verses').length, rail: document.querySelectorAll('.t1-today-right2').length })`).then(JSON.parse);
  assert.deepEqual(m, { recent: 1, saved: 0, rail: 0 });
});
