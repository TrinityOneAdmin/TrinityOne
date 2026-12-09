// KEEP YOUR READING SPOT across a translation switch when the book doesn't carry.
// Run: node --test scripts/keep-reading-spot-on-version-switch.test.mjs
//
// Lifts the REAL locOnVersionSwitch (and its dependency resolveStartLoc) from app/app.jsx and runs them
// (rule 3: no text-matching app/*.jsx — the functions are executed). locOnVersionSwitch decides where the
// reader opens when the active translation changes: null = carry the current passage (the book exists in the
// target, e.g. comparing BSB->KJV); otherwise the location to open (the target's own saved spot, validated to
// that translation, else a fallback) — so a kids story collection's reserved book (>= 1001) or a partial
// translation that lacks the current book never strands the reader, and each translation keeps its own place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';

const APP = readFileSync(new URL('../app/app.jsx', import.meta.url), 'utf8');
const resolveStartLoc = new Function('return (' + fnBody(APP, 'function resolveStartLoc(saved, books, maxChapter, fallback) {', 'resolveStartLoc') + ')')();
const locOnVersionSwitch = new Function('resolveStartLoc', 'return (' + fnBody(APP, 'function locOnVersionSwitch(loc, vbooks, savedLoc, maxChapter, defaultLoc) {', 'locOnVersionSwitch') + ')')(resolveStartLoc);

const FULL = []; for (let b = 1; b <= 66; b++) FULL.push(b);   // a full Bible: books 1..66
const NT = []; for (let b = 40; b <= 66; b++) NT.push(b);      // an NT-only partial: books 40..66
const KIDS = [1001];                                           // a story collection: one reserved book
const mc = () => 150;                                          // maxChapter stub (generous)
const JOHN1 = { book: 43, chap: 1 };                           // a Bible's default location

test('carry the passage when the book exists in the target (BSB John 3 -> KJV John 3)', () => {
  assert.equal(locOnVersionSwitch({ book: 43, chap: 3 }, FULL, { book: 50, chap: 1 }, mc, JOHN1), null);
});

test('kids -> full Bible: restore the Bible\'s own last spot (the reported bug)', () => {
  // on a story (reserved book 1001), switching to BSB which has John 3 saved -> reopen John 3, not the story book
  assert.deepEqual(locOnVersionSwitch({ book: 1001, chap: 5 }, FULL, { book: 43, chap: 3 }, mc, JOHN1), { book: 43, chap: 3 });
});

test('kids -> full Bible with nothing saved: fall back to the Bible default (John 1)', () => {
  assert.deepEqual(locOnVersionSwitch({ book: 1001, chap: 5 }, FULL, null, mc, JOHN1), { book: 43, chap: 1 });
});

test('full Bible -> kids (fresh): open the first story, never the Bible book', () => {
  // default (John, book 43) is NOT in the kids books, so fall back to the collection's first book + chapter 1
  assert.deepEqual(locOnVersionSwitch({ book: 43, chap: 3 }, KIDS, null, mc, JOHN1), { book: 1001, chap: 1 });
});

test('kids -> kids / back to a story you read: restore the saved story spot', () => {
  assert.deepEqual(locOnVersionSwitch({ book: 43, chap: 3 }, KIDS, { book: 1001, chap: 5 }, mc, JOHN1), { book: 1001, chap: 5 });
});

test('full -> partial (NT-only) when on Genesis: book missing -> reopen the partial\'s spot', () => {
  // Genesis (book 1) is not in the NT partial -> restore its saved spot (Matthew 2)
  assert.deepEqual(locOnVersionSwitch({ book: 1, chap: 10 }, NT, { book: 40, chap: 2 }, mc, JOHN1), { book: 40, chap: 2 });
});

test('full -> partial when on John: book present -> carry the passage', () => {
  assert.equal(locOnVersionSwitch({ book: 43, chap: 3 }, NT, null, mc, JOHN1), null);
});

test('an invalid saved spot (chapter past the book) falls back, not strands', () => {
  // saved John 999 is invalid (maxChapter 150) -> fall back to default John 1
  assert.deepEqual(locOnVersionSwitch({ book: 1001, chap: 2 }, FULL, { book: 43, chap: 999 }, mc, JOHN1), { book: 43, chap: 1 });
});

test('empty target book list: carry (no safe target to open)', () => {
  assert.equal(locOnVersionSwitch({ book: 43, chap: 3 }, [], null, mc, JOHN1), null);
});
