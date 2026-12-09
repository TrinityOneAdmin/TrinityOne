// DESKTOP reader toolbar: a story collection shows its TITLE (e.g. "Noah's Ark"), not "<Collection short-name> | <number>".
// Run: node --test scripts/desktop-reader-shows-story-title.test.mjs
//
// Renders the REAL readerBarParts (the desktop toolbar pill builder) from app/screens-read.jsx via loadScreen
// (rule 3: the shipped function is compiled + executed, not text-matched). The desktop header threads isStory/
// storyTitle into it. Discriminator: the BROKEN pill (no story branch) shows the collection short-name + chapter;
// the FIXED pill shows the story title. So removing the story branch (or the prop threading that feeds it) flips
// both assertions and fails the story test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts } from './render-jsx-screen.mjs';

function pillTexts(opts) {
  const { React } = miniReact();
  const Icon = (p) => React.createElement('i', { 'data-icon': p.name });
  const ReactDOM = { createPortal: (n) => n };
  const g = { React, ReactDOM, Icon, window: { safeImgUrl: (u) => u }, document: {}, navigator: { userAgent: '' } };
  const { readerBarParts } = loadScreen('app/screens-read.jsx', ['readerBarParts'], g);
  return texts(readerBarParts(opts).pill).map(String).join(' \u0001 ');
}

test('a STORY shows its title in the desktop pill, not the collection name + number', () => {
  const t = pillTexts({ isStory: true, storyTitle: "Noah's Ark", bookFull: 1001, bookShort: 'Kids Bible', abbr: true, ch: 3, version: 'KIDS', onChapter: () => {}, onBook: () => {}, onVersion: () => {} });
  assert.ok(t.includes("Noah's Ark"), 'desktop story pill must show the story title; got: ' + t);
  assert.ok(!t.includes('Kids Bible'), 'desktop story pill must NOT show the collection short-name (the old bug); got: ' + t);
});

test('a real BIBLE still shows the Book pill (collection-name path untouched)', () => {
  const t = pillTexts({ isStory: false, bookFull: 'John', bookShort: 'Jn', abbr: false, ch: 3, version: 'BSB', onChapter: () => {}, onBook: () => {}, onVersion: () => {} });
  assert.ok(t.includes('John'), 'Bible pill must show the book name; got: ' + t);
  assert.ok(!t.includes("Noah's Ark"), 'Bible pill must not carry a story title; got: ' + t);
});


// POINT OF USE (rule 1): render the REAL ReadMeasureRow — the desktop measuring row that renders on EVERY desktop
// reader paint. The first version of this fix forwarded isStory/storyTitle into a readerBarParts call inside this
// function without adding them to its signature -> ReferenceError -> the whole desktop reader white-screened. The
// readerBarParts-only tests above stayed green through that crash; THIS renders the component and would have caught it.
function measureRow(opts) {
  const { React } = miniReact();
  const Icon = (p) => React.createElement('i', { 'data-icon': p.name });
  const IconBtn = (p) => React.createElement('button', { 'data-icon': p.name });
  const ReactDOM = { createPortal: (n) => n };
  const g = { React, ReactDOM, Icon, IconBtn, window: { safeImgUrl: (u) => u }, document: {}, navigator: { userAgent: '' } };
  const { ReadMeasureRow } = loadScreen('app/screens-read.jsx', ['ReadMeasureRow'], g);
  return ReadMeasureRow({ innerRef: {}, ctx: { church: null }, cmpAbbr: null, ...opts });
}

test('ReadMeasureRow renders on desktop without throwing, for a story AND a Bible (catches the ReferenceError)', () => {
  const story = measureRow({ loc: { book: 'Kids Bible', ch: 3 }, version: 'KIDS', isStory: true, storyTitle: "Noah's Ark" });
  assert.ok(texts(story).map(String).join(' ').includes("Noah's Ark"), 'measure row must carry the story title for a story');
  const bible = measureRow({ loc: { book: 'John', ch: 3 }, version: 'BSB', isStory: false, storyTitle: null });
  assert.ok(texts(bible).map(String).join(' ').includes('John'), 'measure row must carry the book for a Bible');
});
