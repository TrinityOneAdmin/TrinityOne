// BIBLE SEARCH — MULTI-WORD IS "AND", AND A BOOK FILTER SCOPES THE RESULTS.
//   Run: node --test scripts/bible-search-multiword-and-and-book-filter.test.mjs
//
// Owner decision 2026-12-05: a multi-word query matches a verse iff the verse contains EVERY word (any order,
// any position) — NOT the old phrase-only substring. And the Search screen gains a book filter that narrows the
// results to one book or a section (OT / NT / Gospels). Plan: PLAN-1-bible-search-multiword-bookfilter.md.
//
// These tests drive the REAL engine.js through the install harness (a real installFromBytes), over BOTH module
// shapes: a MySword SQLite module (engine.js:578 fast path — SQL LIKE on the longest word, refine with the AND
// predicate) and a USFM module (the generic chapter scan). Nothing matches text in engine.js — every claim is a
// call into Bible.search and an assertion on what it returns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readyPhone, realFflate, enc, sqliteBytes } from './install-bible-harness.mjs';

// ── the SQLite (MySword) fixture: five books spanning OT / Gospels / NT, chosen so AND, OR and the book filter
// each give a DIFFERENT answer. No apostrophes in the verse text (it is pasted into SQL). ───────────────────
// Gen 1:1   has 'light' AND 'beginning' (different order, non-adjacent)
// Gen 2:5   has 'beginning' only (and 'bright', which does NOT contain the word 'light')
// Psa 23:1  has 'shepherd' only
// Mat 5:14  has 'light' only          (book 40, a Gospel)
// Jhn 1:1   has 'light' AND 'beginning'                      (book 43, a Gospel)
// Rom 13:12 has 'light' only          (book 45, NT but not a Gospel)
const SQL = [
  "CREATE TABLE Details (Description TEXT, Abbreviation TEXT);",
  "INSERT INTO Details VALUES ('Fixture Bible', 'FIX');",
  "CREATE TABLE Bible (Book INT, Chapter INT, Verse INT, Scripture TEXT);",
  "INSERT INTO Bible VALUES (1, 1, 1, 'In the beginning God created the light and the dark');",
  "INSERT INTO Bible VALUES (1, 2, 5, 'only beginning here and nothing bright');",
  "INSERT INTO Bible VALUES (19, 23, 1, 'The Lord is my shepherd I shall not want');",
  "INSERT INTO Bible VALUES (40, 5, 14, 'You are the light of the world');",
  "INSERT INTO Bible VALUES (43, 1, 1, 'In the beginning was the Word and the Word became light');",
  "INSERT INTO Bible VALUES (45, 13, 12, 'let us put on the armour of light');",
].join('\n');

// ── the USFM fixture: the SAME shape, as plain books, to drive the GENERIC scan path (no .search). ──
// Gen 1:3 carries 'light' but NOT 'beginning' — so an AND of "light beginning" must exclude it, which is what
// makes the generic-scan AND test sensitive to a broken predicate (keeping only the first word would admit it).
const USFM = {
  '01-GEN.usfm': '\\id GEN Fixture\n\\c 1\n\\p \\v 1 In the beginning God made the light\n\\v 2 only beginning here and nothing bright\n\\v 3 the great light shone at noon\n',
  '02-JHN.usfm': '\\id JHN Fixture\n\\c 1\n\\p \\v 1 the Word was light in the beginning\n',
};

const zipSqlite = async () => realFflate.zipSync({ 'fix.bbl.mybible': await sqliteBytes(SQL) });
const zipUsfm = () => realFflate.zipSync(Object.fromEntries(Object.entries(USFM).map(([k, v]) => [k, enc(v)])));

async function installed(zip, hint) {
  const p = await readyPhone();
  const r = await p.Bible.installFromBytes(zip, hint);
  assert.equal(r.ok, true, 'fixture did not install: ' + JSON.stringify(r));
  return { Bible: p.Bible, abbr: r.abbr };
}
// Array.from pulls the rows (returned from the engine's VM realm) into THIS realm, so deepEqual compares against
// a same-realm Array (a foreign-realm Array has a different prototype and trips "not reference-equal").
const refs = (rows) => Array.from(rows, x => x.ref).sort();
const books = (rows) => Array.from(new Set(Array.from(rows, x => x.book))).sort((a, b) => a - b);

// ════════════════════ FAST PATH (SQLite MySword module) ════════════════════

test('SQLite fast path: a multi-word query is AND — both words anywhere, in either order (NOT phrase-only)', async () => {
  const { Bible, abbr } = await installed(await zipSqlite(), 'fix.bbl.mybible.zip');
  const rows = Bible.search('light beginning', 250, abbr);
  // Gen 1:1 ("beginning ... light") and Jhn 1:1 ("beginning ... light") both contain BOTH words, out of order.
  assert.deepEqual(refs(rows), ['Genesis 1:1', 'John 1:1'],
    'AND BROKEN: expected the two verses that contain both words (any order); got ' + JSON.stringify(refs(rows)));
  // The OLD phrase-only behaviour would differ: the literal substring "light beginning" is in NO verse, so the
  // pre-change engine returned 0. The new result is 2 — proof the semantics changed as the owner approved.
  const texts = ['In the beginning God created the light and the dark', 'In the beginning was the Word and the Word became light'];
  assert.equal(texts.filter(t => t.includes('light beginning')).length, 0,
    'fixture is wrong: a verse literally contains the phrase, so this does not prove AND vs phrase');
});

test('SQLite fast path: the AND is enforced by the refine predicate, not just the SQL prefilter', async () => {
  // "beginning dark": the LONGEST word ('beginning') is the one the SQL LIKE narrows on, so 'dark' is enforced
  // ONLY by the match predicate. Gen 2:5 and John 1:1 both contain 'beginning' (they survive the LIKE) but not
  // 'dark', so only a working AND predicate drops them. (This is the case that catches an AND break which the
  // LIKE would otherwise mask.)
  const { Bible, abbr } = await installed(await zipSqlite(), 'fix.bbl.mybible.zip');
  const rows = Bible.search('beginning dark', 250, abbr);
  assert.deepEqual(refs(rows), ['Genesis 1:1'],
    'AND NOT ENFORCED AT REFINE: verses with the longest word but not the other were kept: ' + JSON.stringify(refs(rows)));
});

test('SQLite fast path: multi-word is AND, NOT OR — a verse with only one of the two words is excluded', async () => {
  const { Bible, abbr } = await installed(await zipSqlite(), 'fix.bbl.mybible.zip');
  const rows = Bible.search('light shepherd', 250, abbr);
  // No verse has BOTH 'light' and 'shepherd'. OR would return 5 verses; AND returns none.
  assert.equal(rows.length, 0, 'OR LEAK: a query of two words returned verses with only one of them: ' + JSON.stringify(refs(rows)));
});

test('SQLite fast path: a single-word query is unchanged by the AND rewrite', async () => {
  const { Bible, abbr } = await installed(await zipSqlite(), 'fix.bbl.mybible.zip');
  const rows = Bible.search('light', 250, abbr);
  assert.deepEqual(refs(rows), ['Genesis 1:1', 'John 1:1', 'Matthew 5:14', 'Romans 13:12'],
    'single-word search changed: ' + JSON.stringify(refs(rows)));
});

test('SQLite fast path: bookFilter = a single book number returns results from that book only', async () => {
  const { Bible, abbr } = await installed(await zipSqlite(), 'fix.bbl.mybible.zip');
  const rows = Bible.search('light', 250, abbr, 40);   // 40 = Matthew
  assert.deepEqual(books(rows), [40], 'book filter leaked other books: ' + JSON.stringify(books(rows)));
  assert.deepEqual(refs(rows), ['Matthew 5:14'], 'wrong verse for the single-book filter: ' + JSON.stringify(refs(rows)));
});

test('SQLite fast path: bookFilter = an array (a section) returns results only within that set', async () => {
  const { Bible, abbr } = await installed(await zipSqlite(), 'fix.bbl.mybible.zip');
  const rows = Bible.search('light', 250, abbr, [40, 43]);   // the Gospels in this fixture
  assert.deepEqual(books(rows), [40, 43], 'section filter leaked a book outside the set: ' + JSON.stringify(books(rows)));
  assert.deepEqual(refs(rows), ['John 1:1', 'Matthew 5:14'], 'wrong verses for the section filter: ' + JSON.stringify(refs(rows)));
});

test('SQLite fast path: no bookFilter (null/omitted) still scans every book — backward compatible', async () => {
  const { Bible, abbr } = await installed(await zipSqlite(), 'fix.bbl.mybible.zip');
  assert.deepEqual(books(Bible.search('light', 250, abbr)), [1, 40, 43, 45], 'omitting the filter dropped books');
  assert.deepEqual(books(Bible.search('light', 250, abbr, null)), [1, 40, 43, 45], 'null filter dropped books');
});

// ════════════════════ GENERIC SCAN (USFM module, no .search) ════════════════════

test('USFM generic scan: multi-word AND and the bookFilter both work on the non-fast path', async () => {
  const { Bible, abbr } = await installed(zipUsfm(), 'fix-usfm.zip');
  const and = Bible.search('light beginning', 250, abbr);
  assert.deepEqual(refs(and), ['Genesis 1:1', 'John 1:1'],
    'AND broken on the generic scan: ' + JSON.stringify(refs(and)));
  const filtered = Bible.search('light beginning', 250, abbr, 43);   // 43 = John
  assert.deepEqual(refs(filtered), ['John 1:1'],
    'book filter broken on the generic scan: ' + JSON.stringify(refs(filtered)));
});
