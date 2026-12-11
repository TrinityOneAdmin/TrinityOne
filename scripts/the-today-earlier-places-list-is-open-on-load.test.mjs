// TODAY'S "WHERE YOU LEFT OFF" CARD: THE EARLIER READING PLACES ARE OPEN ON A COMPUTER AND COLLAPSED ON A PHONE, ON LOAD.
// Run: node --test scripts/the-today-earlier-places-list-is-open-on-load.test.mjs
// Owner 2026-12-10; refined 2026-12-11 (open on the webapp, collapsed on a phone). The REAL TodayScreen is rendered through the
// miniature React (scripts/desktop-space-harness.mjs mountToday) with a reading history in storage, exactly as app.jsx writes it;
// the FIRST render is serialised and inspected. No toggle is pressed in the two default tests.
// Nothing here matches text in app/*.jsx (CLAUDE.md rule 3): it inspects the serialised RENDER tree, and the chevron's aria-label
// is computed from histOpen at runtime. Hardcode histOpen's default (drop the ctx.desktop test, pin it true OR false) and one of
// the two default tests goes red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountToday, serialize } from './desktop-space-harness.mjs';

const HISTORY = [{ book: 43, chap: 3 }, { book: 43, chap: 5 }, { book: 43, chap: 4 }];   // chapter 3 is the live place; 5 and 4 are earlier

test('on a computer, the earlier places (John 5, John 4) are on the screen on first render and the chevron says Hide', () => {
  const M = mountToday({ desktop: true, readHistory: HISTORY });
  const html = serialize(M.tree);
  assert.match(html, /John 5/, 'John 5 is not listed on first render on a computer');
  assert.match(html, /John 4/, 'John 4 is not listed on first render on a computer');
  assert.match(html, /aria-label="Hide earlier places"/, 'the chevron is not in its open state on a computer');
  assert.doesNotMatch(html, /aria-label="Show earlier places"/);
});

test('on a phone, the earlier places are collapsed on first render — off the screen, and the chevron says Show', () => {
  for (const desktop of [undefined, false]) {
    const M = mountToday({ desktop, readHistory: HISTORY });
    const html = serialize(M.tree);
    assert.doesNotMatch(html, /John 5/, 'John 5 should be collapsed on a phone on load (desktop=' + desktop + ')');
    assert.doesNotMatch(html, /John 4/, 'John 4 should be collapsed on a phone on load (desktop=' + desktop + ')');
    assert.match(html, /aria-label="Show earlier places"/, 'the chevron is not in its collapsed state on a phone (desktop=' + desktop + ')');
    assert.doesNotMatch(html, /aria-label="Hide earlier places"/);
  }
});

test('the chevron still toggles it open, and a draw with no history has no earlier-places control at all', () => {
  const M = mountToday({ desktop: false, readHistory: HISTORY });   // starts collapsed on a phone
  const find = (label) => { const walk = (n) => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const c of n) { const x = walk(c); if (x) return x; } return null; } if (n.props && n.props['aria-label'] === label) return n; for (const c of (n.kids || [])) { const x = walk(c); if (x) return x; } return null; }; return walk(M.tree); };
  const chev = find('Show earlier places');
  assert.ok(chev, 'no Show control to press');
  chev.props.onClick({ stopPropagation() {} }); M.redraw();
  const html = serialize(M.tree);
  assert.match(html, /John 5/, 'opening the chevron did not reveal the earlier places');
  assert.match(html, /aria-label="Hide earlier places"/);
  assert.doesNotMatch(serialize(mountToday({}).tree), /earlier places/);
});
