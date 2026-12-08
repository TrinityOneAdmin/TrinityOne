// STORY COLLECTION: THE FLAG HIDES IT, AND THE PICKER DATA IS STORY TITLES (not numbers).
// Run: node --test scripts/story-collection-flag-and-picker.test.mjs
// Lifts the REAL flag helpers out of app/data.jsx and runs them (no text-matching of behaviour), and drives the
// real engine.js for the picker's data (bookMeta.chapterLabels + bookGroup "story").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { readyPhone, file, ROOT } from './install-bible-harness.mjs';

const src = readFileSync(ROOT + 'app/data.jsx', 'utf8');
// slice a top-level function by name (balanced braces) and return its source
function lift(name) {
  const i = src.indexOf('function ' + name + '(');
  assert.ok(i >= 0, name + ' not found in app/data.jsx');
  let d = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1); }
  throw new Error('unbalanced ' + name);
}
function world({ search = '', ls = {} } = {}) {
  const ctx = { location: { search }, localStorage: { getItem: k => (k in ls ? ls[k] : null) }, URLSearchParams };
  vm.createContext(ctx);
  vm.runInContext(lift('storiesEnabled') + '\n' + lift('visibleCatalogCategories'), ctx);
  return ctx;
}
const CATALOG = JSON.parse(readFileSync(ROOT + 'catalog.json', 'utf8'));
const ids = (w, on) => w.visibleCatalogCategories(CATALOG.categories, on).map(c => c.id);

test('F1 - the "stories" catalogue category is hidden with the flag off, shown with it on', () => {
  assert.ok(CATALOG.categories.some(c => c.id === 'stories'), 'catalog.json has no stories category');
  const off = world();
  assert.equal(off.storiesEnabled(), false);
  assert.ok(!ids(off, off.storiesEnabled()).includes('stories'), 'stories visible with flag off');
  assert.ok(ids(off, false).includes('bibles'), 'other categories must be untouched');
  for (const w of [world({ search: '?stories=1' }), world({ ls: { 'trinityone.flags.stories': '1' } })]) {
    assert.equal(w.storiesEnabled(), true);
    assert.ok(ids(w, w.storiesEnabled()).includes('stories'), 'stories hidden with flag on');
  }
  assert.equal(world({ search: '?stories=0' }).storiesEnabled(), false);
});

test('F2 - picker data: a story book is group "story" with story TITLES as chapter labels; real books have none', async () => {
  const p = await readyPhone();
  const r = await p.Bible.installFromBytes(file('modules/childrens-bible.json'), 'childrens-bible.json');
  assert.equal(r.ok, true, JSON.stringify(r));
  const sample = JSON.parse(readFileSync(ROOT + 'modules/childrens-bible.json', 'utf8'));
  const meta = p.Bible.bookMeta(r.abbr).find(b => b.num === 1001);
  assert.ok(meta, 'no story book in bookMeta');
  assert.equal(meta.group, 'story');
  assert.deepEqual(Array.from(meta.chapterLabels), sample.stories.map(s => s.title));
  assert.ok(meta.chapterLabels.every(t => t && !/^\d+$/.test(t)), 'labels are bare numbers');
});
