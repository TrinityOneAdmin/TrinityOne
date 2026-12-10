// TODAY'S "WHERE YOU LEFT OFF" CARD SHOWS ITS EARLIER READING PLACES ON LOAD, NOT COLLAPSED BEHIND THE CHEVRON.
// Run: node --test scripts/the-today-earlier-places-list-is-open-on-load.test.mjs
// Owner 2026-12-10. The REAL TodayScreen is rendered through the miniature React (scripts/desktop-space-harness.mjs mountToday) with
// a reading history in storage, exactly as app.jsx writes it; the FIRST render is serialised and inspected. No toggle is pressed.
// Nothing here matches text in app/*.jsx (CLAUDE.md rule 3). Flip histOpen's default back to false and the first test goes red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountToday, serialize } from './desktop-space-harness.mjs';

const HISTORY = [{ book: 43, chap: 3 }, { book: 43, chap: 5 }, { book: 43, chap: 4 }];   // chapter 3 is the live place; 5 and 4 are earlier

test('with reading history, the earlier places (John 5, John 4) are on the screen on first render, and the chevron says Hide', () => {
  for (const desktop of [undefined, true]) {
    const M = mountToday({ desktop, readHistory: HISTORY });
    const html = serialize(M.tree);
    assert.match(html, /John 5/, 'John 5 is not listed on first render (desktop=' + desktop + ')');
    assert.match(html, /John 4/, 'John 4 is not listed on first render (desktop=' + desktop + ')');
    assert.match(html, /aria-label="Hide earlier places"/, 'the chevron is not in its open state');
    assert.doesNotMatch(html, /aria-label="Show earlier places"/);
  }
});

test('the chevron still closes it, and a draw with no history has no earlier-places control at all', () => {
  const M = mountToday({ readHistory: HISTORY });
  const find = (n) => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const c of n) { const x = find(c); if (x) return x; } return null; } if (n.props && n.props['aria-label'] === 'Hide earlier places') return n; for (const c of (n.kids || [])) { const x = find(c); if (x) return x; } return null; };
  const chev = find(M.tree);
  assert.ok(chev, 'no Hide control to press');
  chev.props.onClick({ stopPropagation() {} }); M.redraw();
  const html = serialize(M.tree);
  assert.doesNotMatch(html, /John 5/);
  assert.match(html, /aria-label="Show earlier places"/);
  assert.doesNotMatch(serialize(mountToday({}).tree), /earlier places/);
});
