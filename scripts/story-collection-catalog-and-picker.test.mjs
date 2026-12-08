// STORY COLLECTIONS LIST AS BIBLE TRANSLATIONS, AND THE BOOK-PICKER DATA IS STORY TITLES (not numbers).
// Run: node --test scripts/story-collection-catalog-and-picker.test.mjs
//
// Owner decision 2026-12-08: the two kids bibles are two DISTINCT TRANSLATIONS, listed in the normal
// Bible-translations list (with a "· Story" tag in the version picker), generally available — NOT behind a
// feature flag in a separate "Bible Stories" category. C1 guards that listing from catalog.json; F2 drives the
// real engine for the book-picker's per-story labels. Point-of-use, no behaviour asserted by text-matching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readyPhone, file, ROOT } from './install-bible-harness.mjs';

const CATALOG = JSON.parse(readFileSync(ROOT + 'catalog.json', 'utf8'));

test('C1 - the two kids bibles are catalogue Bible translations (no separate "stories" category)', () => {
  assert.ok(!CATALOG.categories.some(c => c.id === 'stories'),
    'the separate "Bible Stories" category must be gone — they list as translations now');
  const bibles = CATALOG.categories.find(c => c.id === 'bibles');
  assert.ok(bibles, 'no bibles category in catalog.json');
  for (const id of ['kids-sherman-kent', 'kids-lathbury']) {
    const it = (bibles.items || []).find(i => i.id === id);
    assert.ok(it, id + ' is not listed in the Bible Translations category');
    assert.equal(it.kind, 'story-collection', id + ' must stay a story-collection under the hood');
    assert.ok(/^modules\/.+\.json$/.test(it.url || ''), id + ' needs a module JSON url, got ' + it.url);
  }
});

test('F2 - book-picker data: a story book is group "story" with story TITLES as chapter labels; real books have none', async () => {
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
