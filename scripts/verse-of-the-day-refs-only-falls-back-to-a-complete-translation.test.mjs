// A REFS-ONLY VERSE OF THE DAY STILL READS AS SCRIPTURE WHEN THE ACTIVE TRANSLATION CANNOT SUPPLY IT.
// Run: node --test scripts/verse-of-the-day-refs-only-falls-back-to-a-complete-translation.test.mjs
//
// DEVICE 2026-12-08 (Oppo): the pool grew 365 -> 750, the 385 new entries REFS-ONLY (no baked `text`; the
// wording is read live from the phone's Bible). The member's ACTIVE translation was a children's story bible
// ("CHILD") that carries one book, so Bible.getVerses() returned nothing for a normal reference and — because a
// refs-only entry has no baked fallback text — every one of those verses rendered as a BARE REFERENCE
// ("Genesis 1:27") instead of scripture. The original 365 still read, because they carry WEB text; only the new
// refs-only ones broke, matching "some come in at just the verse name".
//
// The fix: votdInTranslation falls back to ANY OTHER installed translation that holds the verse (the phone also
// has the complete Berean Standard Bible) before giving up to a bare reference.
//
// POINT OF USE (CLAUDE.md rule 1): this lifts and runs the REAL votdInTranslation from app/screens-today.jsx —
// the single function BOTH the verse card and the home-screen widget table call for their text. Delete the
// fallback (step 3) and the first assertion goes back to a bare reference and fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen } from './render-jsx-screen.mjs';

const React = { createElement: () => null };
const { votdInTranslation } = loadScreen('app/screens-today.jsx', ['votdInTranslation'], { React, window: {} });
assert.equal(typeof votdInTranslation, 'function', 'votdInTranslation not liftable from app/screens-today.jsx — re-anchor');

// A Bible whose ACTIVE translation ('CHILD') holds only the verses handed to it, and a second installed
// translation ('BSB') that holds everything. getVerses(book, chap, version) is the real engine's signature.
function bibleWith(active, have) {
  return {
    loaded: true,
    activeVersion: active,
    parseRef: (ref) => {
      const m = /^(\d?\s?[A-Za-z]+)\s+(\d+):(\d+)$/.exec(ref);
      if (!m) return null;
      return { book: m[1].trim(), chap: Number(m[2]), verse: Number(m[3]) };
    },
    versions: () => [{ abbr: 'CHILD' }, { abbr: 'BSB' }],
    books: (version) => {
      const src = have[version || active] || {};
      return [...new Set(Object.keys(src).map((k) => k.split(':')[0]))];
    },
    getVerses: (b, c, version) => {
      const src = have[version || active] || {};
      return src[b + ':' + c] || [];
    },
  };
}

test('a refs-only verse falls back to a complete translation when the active one lacks it', () => {
  // CHILD (active) has no Genesis; BSB does. The pick is refs-only (no `text`).
  const Bible = bibleWith('CHILD', {
    CHILD: {},                                                   // story bible: no normal verses
    BSB:   { 'Genesis:1': [{ v: 27, text: 'So God created man in His own image.' }] },
  });
  const out = votdInTranslation({ ref: 'Genesis 1:27' }, Bible);
  assert.equal(out.ref, 'Genesis 1:27');
  assert.ok(out.text && out.text.length > 0, 'refs-only verse rendered as a BARE REFERENCE — fallback missing');
  assert.match(out.text, /God created man/, 'did not read the verse from the complete translation');
  assert.equal(out.version, 'BSB', 'did not label the translation it actually read from');
});

test('the active translation still wins when it HAS the verse', () => {
  const Bible = bibleWith('BSB', {
    BSB: { 'Genesis:1': [{ v: 27, text: 'So God created man in His own image.' }] },
  });
  const out = votdInTranslation({ ref: 'Genesis 1:27' }, Bible);
  assert.equal(out.version, 'BSB');
  assert.match(out.text, /God created man/);
});

test('a baked-text entry keeps its WEB text when the active translation lacks it and no other has it', () => {
  const Bible = bibleWith('CHILD', { CHILD: {}, BSB: {} });     // nothing resolves it live
  const out = votdInTranslation({ ref: 'John 3:16', text: 'For God so loved the world' }, Bible);
  assert.equal(out.version, 'WEB');
  assert.match(out.text, /God so loved/);
});

test('a refs-only verse no translation can supply stays a bare reference (last resort, unchanged)', () => {
  const Bible = bibleWith('CHILD', { CHILD: {}, BSB: {} });
  const out = votdInTranslation({ ref: 'Obadiah 1:1' }, Bible);
  assert.equal(out.text, '', 'expected empty text so the card shows the reference alone');
});
