// THE SEARCH SCREEN PASSES THE WHOLE MULTI-WORD TERM AND THE CHOSEN BOOK FILTER TO Bible.search.
//   Run: node --test scripts/search-screen-passes-multiword-term-and-book-filter.test.mjs
//
// CLAUDE.md rule 1 (point of USE) + rule 3 (no text-matching app/*.jsx). app/*.jsx ships UNBUNDLED, so a text
// match on the source survives `false && ` in front of any of it. So this compiles the REAL SearchScreen out of
// app/screens-search.jsx, renders it through the miniature React, stubs window.Bible.search to CAPTURE its
// arguments, and asserts on those captured args and on the rendered chip controls — never on the file text.
//
// Each assertion FAILS if the feature is deleted from the SCREEN:
//  - 'passes the whole two-word term'  : if the box stops handing the full query to the engine, term is wrong.
//  - 'a section chip narrows the arg'  : if the OT chip is removed, chip() finds nothing and throws; if the
//                                        screen drops the 4th arg (the sabotage), the captured bookFilter is
//                                        `undefined`, not the OT book array.
//  - 'the Book picker sets one book'   : if the Book chip / picker is removed, the Genesis button is not found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find, texts } from './render-jsx-screen.mjs';

function mountSearch() {
  const { React, draw } = miniReact();
  const calls = [];
  const Bible = {
    versions: () => [{ abbr: 'FIX', name: 'Fixture', kind: 'mysword' }, { abbr: 'KJV', name: 'King James', kind: 'mysword' }],
    activeVersion: 'FIX',
    subscribe: () => () => {},
    lex: () => null,
    searchDict: () => [],
    books: () => [1, 19, 40, 43, 45],
    // group + the Gospels' own book numbers 40-43 come from the engine's numbering (bookGroup / USFM_BOOK)
    bookMeta: () => [
      { num: 1, name: 'Genesis', abbr: 'Gen', group: 'ot', ch: 50 },
      { num: 19, name: 'Psalms', abbr: 'Psa', group: 'ot', ch: 150 },
      { num: 40, name: 'Matthew', abbr: 'Mat', group: 'nt', ch: 28 },
      { num: 43, name: 'John', abbr: 'Joh', group: 'nt', ch: 21 },
      { num: 45, name: 'Romans', abbr: 'Rom', group: 'nt', ch: 16 },
    ],
    search: (term, cap, ver, bookFilter) => {
      calls.push({ term, cap, ver, bookFilter });
      return [{ book: 1, chap: 1, verse: 1, ref: 'Genesis 1:1', text: 'In the beginning God created the light' }];
    },
  };
  const g = {
    React,
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
    IconBtn: ({ name, onClick }) => React.createElement('button', { title: name, onClick }),
    Chip: (p) => React.createElement('button', { onClick: p.onClick }, p.children),
    ScreenScroll: (p) => p.children,
    window: { Bible, sanitizeHtml: h => h, addEventListener() {}, removeEventListener() {} },
    document: { addEventListener() {}, removeEventListener() {} },
    location: { search: '' },
    URLSearchParams,
  };
  const { SearchScreen } = loadScreen('app/screens-search.jsx', ['SearchScreen'], g);
  const props = { ctx: { toast() {}, gotoRef() {}, openStore() {} }, onBack: null };
  const render = () => draw(SearchScreen, props);
  const input = () => { const i = find(render(), n => n.type === 'input'); assert.ok(i.length, 'the search input is gone'); return i[0]; };
  const chip = (label) => find(render(), n => n.type === 'button' && texts(n).join('').trim() === label);
  return {
    render, calls, chip,
    type: (v) => { input().props.onChange({ target: { value: v } }); input().props.onKeyDown({ key: 'Enter' }); render(); },
    click: (label) => { const c = chip(label); assert.equal(c.length, 1, 'chip not found (or not unique): ' + label); c[0].props.onClick(); render(); },
    bookButton: (name) => { const b = find(render(), n => n.type === 'button' && texts(n).join('').trim() === name); assert.equal(b.length, 1, 'book button not found in picker: ' + name); b[0].props.onClick(); render(); },
    last: () => calls[calls.length - 1],
  };
}

test('SearchScreen hands the WHOLE two-word term to Bible.search, with no book filter by default', async () => {
  const m = mountSearch();
  m.type('living water');
  assert.ok(m.calls.length, 'the screen never called Bible.search for an active query');
  assert.equal(m.last().term, 'living water', 'the screen did not pass the full multi-word term: ' + JSON.stringify(m.last()));
  assert.equal(m.last().bookFilter, null, 'with no book chip chosen the 4th arg must be null, got: ' + JSON.stringify(m.last().bookFilter));
  // the default chip ('All books') is present and the engine is called with the active version
  assert.equal(m.chip('All books').length, 1, 'the "All books" chip is not on the screen');
  assert.equal(m.last().ver, 'FIX', 'the active version was not passed');
});

test('SearchScreen: choosing the OT section chip re-runs the search with that section book array', async () => {
  const m = mountSearch();
  m.type('living water');
  assert.equal(m.chip('OT').length, 1, 'the OT section chip is not on the screen');
  m.click('OT');
  assert.equal(m.last().term, 'living water', 'the term was lost when the section chip was chosen');
  assert.deepEqual(m.last().bookFilter, [1, 19],
    'the OT chip did not pass its section book array as the 4th arg (dropped/wrong): ' + JSON.stringify(m.last().bookFilter));
  // and "All books" clears it again
  m.click('All books');
  assert.equal(m.last().bookFilter, null, 'All books did not clear the filter: ' + JSON.stringify(m.last().bookFilter));
});

test('SearchScreen: the Book picker scopes the search to the one chosen book', async () => {
  const m = mountSearch();
  m.type('living water');
  assert.equal(m.chip('Book ▾').length, 1, 'the Book picker chip is not on the screen');
  m.click('Book ▾');                 // open the picker
  m.bookButton('Genesis');                // choose a single book
  assert.equal(m.last().term, 'living water', 'the term was lost when a book was picked');
  assert.equal(m.last().bookFilter, 1, 'picking Genesis did not pass book number 1 as the 4th arg: ' + JSON.stringify(m.last().bookFilter));
});
