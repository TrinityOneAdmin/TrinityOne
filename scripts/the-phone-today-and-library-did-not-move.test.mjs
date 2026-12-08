// THE PHONE LAYOUT OF TODAY AND LIBRARY DID NOT MOVE. Run: node --test scripts/the-phone-today-and-library-did-not-move.test.mjs
//
// The desktop-space work (PLAN-bible-webapp-desktop-space) changes TodayScreen and LibraryHome only behind `ctx.desktop`. This is the
// guard that says so by MEASURING: at 390px wide, in real Chromium, the bounding box of every top-level child of the Today screen and of
// the Library screen is recorded from the screen AS IT WAS at the base commit (`git show 1de16e6f:app/screens-*.jsx`, written to a temp
// file; never the working tree, which would compare the branch with itself) and from the branch, and the two lists must be identical.
// A wrapper div leaking in around the cards, a moved card, a changed gap or the header losing its wordmark all change a box (the probe records each top-level child AND its descendants three levels down, so the wordmark inside the header row is a box of its own).
// Both are rendered with the same fixtures, and the branch with ctx.desktop false (a phone) and ALSO with it absent (as every old caller passes it).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, mountToday, mountLibrary, openBrowser, pageFor, baseScreenPath, cleanupBase } from './desktop-space-harness.mjs';

let B = null, BASE_TODAY, BASE_LIB, TIP_TODAY;
before(async () => { B = await openBrowser(); BASE_TODAY = baseScreenPath('app/screens-today.jsx'); BASE_LIB = baseScreenPath('app/screens-library.jsx'); TIP_TODAY = baseScreenPath('app/screens-today.jsx', '7e89ffc6'); });
after(() => { B && B.close(); cleanupBase(); });
const skip = !CHROME ? 'no chromium' : false;

const PROBE = `() => {
  const sc = document.querySelector('#col > div.no-scrollbar');
  // every top-level child AND its descendants down to three levels, so an element inside the header row (the wordmark, the bell) is a box too
  const row = e => { const b = e.getBoundingClientRect();
    return [e.tagName.toLowerCase(), Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height), (e.getAttribute('data-tour') || '')].join(' '); };
  const walk = (e, d) => [' '.repeat(d) + row(e), ...(d < 3 ? [...e.children].flatMap(c => walk(c, d + 1)) : [])];
  return [...sc.children].flatMap(e => walk(e, 0));
}`;
const phone = (tree, wrap) => B.measure(pageFor(tree, { desktop: false, wrap }), { width: 390, mobile: true }, PROBE);

for (const [label, opts] of [
  ['a church with an open safety check', { safety: true }],
  ['a church, no safety check, verse of the day off', { votdOff: true }],
  ['no church at all', { church: false }],
  ['a church with resources off', { resources: false }],
]) {
  test(`Today at 390px: every top-level box matches the base commit (${label})`, { skip, timeout: 90000 }, async () => {
    const base = await phone(mountToday({ file: BASE_TODAY, width: 390, ...opts }).tree, false);
    assert.ok(base.length >= 5, `the base Today has only ${base.length} top-level children: the fixture is too thin to guard anything`);
    for (const desktop of [false, undefined]) {
      const now = await phone(mountToday({ desktop, width: 390, ...opts }).tree, false);
      assert.deepEqual(now, base, `Today's phone layout moved (ctx.desktop=${desktop})`);
    }
  });
}

test('Library at 390px: every top-level box matches the base commit', { skip, timeout: 90000 }, async () => {
  const base = await phone(mountLibrary({ file: BASE_LIB, width: 390 }).tree, true);
  assert.ok(base.length >= 6, `the base Library has only ${base.length} top-level children`);
  for (const desktop of [false, undefined]) {
    const now = await phone(mountLibrary({ desktop, width: 390 }).tree, true);
    assert.deepEqual(now, base, `Library's phone layout moved (ctx.desktop=${desktop})`);
  }
});

// ── THE DESKTOP BELL DROPDOWN WORK (branch feat/desktop-today-2026-12-08, base 7e89ffc6) ─────────────────────────────────────────────────────
// The 1de16e6f guards above cannot see what that branch added to the header, so these compare the header against 7e89ffc6, the commit it was cut from.
// The WHOLE header block (the element holding the bell, as markup) must be identical on a phone: attributes of the bell (no aria-haspopup/
// aria-expanded/aria-controls/data-notif-pop), the wrapper's style (no position/z-index), the row, the chevron, and the opened chevron panel (Search,
// Listen, Dark/Light). A phone is ctx.desktop false AND ctx.desktop absent.
const HEADER = `() => { const sc = document.querySelector('#col > div.no-scrollbar'); const h = [...sc.children].find(e => e.querySelector('[aria-label="Notifications"]')); return h ? h.outerHTML : null; }`;
function openChevron(M) {
  const f = (n) => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const c of n) { const x = f(c); if (x) return x; } return null; } if (n.props && n.props['data-hdr-more'] === 'chevron') return n; for (const c of (n.kids || [])) { const x = f(c); if (x) return x; } return null; };
  const chev = f(M.tree); assert.ok(chev, 'no chevron to open'); chev.props.onClick({ stopPropagation() {} }); M.redraw();
}
for (const [label, opts, open] of [
  ['closed, no audio feed', {}, false],
  ['chevron OPEN, no audio feed (Search, Dark/Light)', {}, true],
  ['chevron OPEN, church with an audio feed (Search, Listen, Dark/Light)', { audioFeed: 'https://example.org/feed.xml' }, true],
]) {
  test(`the phone's Today header markup is identical to 7e89ffc6's (${label})`, { skip, timeout: 90000 }, async () => {
    const mk = (file, desktop) => { const M = mountToday({ file, desktop, width: 390, ...opts }); if (open) openChevron(M); return M.tree; };
    const base = await B.measure(pageFor(mk(TIP_TODAY, false), { desktop: false }), { width: 390, mobile: true }, HEADER);
    assert.ok(base && base.includes('aria-label="Notifications"'), 'the base header was not found');
    assert.ok(!base.includes('data-notif-pop'), 'the base header already has the new attribute: the base is wrong');
    for (const desktop of [false, undefined]) {
      const now = await B.measure(pageFor(mk(undefined, desktop), { desktop: false }), { width: 390, mobile: true }, HEADER);
      assert.equal(now, base, `the phone header changed (ctx.desktop=${desktop})`);
    }
  });
}
