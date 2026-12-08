// A STORY COLLECTION LOADS AS A SYNTHETIC TRANSLATION, AND ITS LABELS ARE THE COLLECTION + STORY NAMES.
// Run: node --test scripts/story-collection-loads-and-names.test.mjs
//
// WHAT THIS IS. v3 of the "story collection" feature: a flat children's story bible is modelled as one
// reserved book (STORY_BOOK_BASE = 1001), each story a chapter, each paragraph a verse. This drives the REAL
// engine.js whole, in a vm, through the public file-import entry (Bible.installFromBytes) and the public
// reading/label API — no assertion matches text in engine.js or app/*.jsx (repo rules 1 & 3).
//
// POINT OF USE. The naming layer is a LOOKUP keyed off the owning src, not a rewrite of bookName's table. If
// that lookup is deleted, book 1001 falls back to "Book 1001" / "Chapter 1" and the last two assertions fail
// (demonstrated by sabotage in the handoff): the feature is proved AT THE SCREEN'S DATA, not just in the loader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readyPhone, phone, newStores, file, ROOT } from './install-bible-harness.mjs';

const SAMPLE = JSON.parse(readFileSync(ROOT + 'childrens-bible-sample.json', 'utf8'));
const STORY_BOOK = 1001;

test('S1 — the sample story collection installs as a story translation and reads as verses', async () => {
  const p = await readyPhone();
  const r = await p.Bible.installFromBytes(file('childrens-bible-sample.json'), 'childrens-bible.json');
  assert.equal(r.ok, true, `install failed: ${JSON.stringify(r)}`);
  assert.equal(r.kind, 'story', 'not filed as a story collection');
  const abbr = r.abbr;

  // it appears in versions() with kind "story"
  const v = p.Bible.versions().find(x => x.abbr === abbr);
  assert.ok(v, 'the collection is not in versions()');
  assert.equal(v.kind, 'story', 'the collection is not kind "story" in versions()');

  // getVerses(1001,1) is story 1's paragraphs, in order, as verses 1..N
  const vs = p.Bible.getVerses(STORY_BOOK, 1, abbr);
  const body = SAMPLE.stories[0].body;
  assert.equal(vs.length, body.length, `story 1 should read as ${body.length} verses`);
  assert.equal(vs.length, 3, 'the sample story 1 has 3 paragraphs');
  vs.forEach((row, i) => {
    assert.equal(row.v, i + 1, 'verse numbers are 1..N');
    assert.equal(row.text, body[i], `paragraph ${i + 1} text`);
    assert.ok(row.html.includes(body[i].replace(/&/g, '&amp;')), `paragraph ${i + 1} html carries the prose`);
  });

  // maxChapter == number of stories
  assert.equal(p.Bible.maxChapter(STORY_BOOK, abbr), SAMPLE.stories.length, 'maxChapter != story count');
  assert.equal(p.Bible.maxChapter(STORY_BOOK, abbr), 3, 'the sample has 3 stories');
});

test('S2 — the labels resolve to the collection name and the story titles (NOT "Book 1001"/"Chapter 1")', async () => {
  const p = await readyPhone();
  const r = await p.Bible.installFromBytes(file('childrens-bible-sample.json'), 'childrens-bible.json');
  const abbr = r.abbr;
  // Use the engine's REGISTERED name, not SAMPLE.name: the shipped catalogue now carries an entry also named
  // "The Children's Bible", so a file-import of the same name is correctly de-duped to "… (from a file)".
  // The point of these assertions is that the label resolves the COLLECTION name (not "Book 1001"), whatever
  // de-dup produced — so compare against what the engine actually registered.
  const name = p.Bible.versions().find(v => v.abbr === abbr).name;
  const title1 = SAMPLE.stories[0].title;   // "The Story of Creation"

  // the "book" label is the COLLECTION NAME — both with the version named and via the owning-src lookup
  assert.equal(p.Bible.bookName(STORY_BOOK, abbr), name, 'bookName(version) did not resolve the collection name');
  assert.equal(p.Bible.bookName(STORY_BOOK), name, 'bookName() did not resolve the collection via the owning src');
  assert.notEqual(p.Bible.bookName(STORY_BOOK), 'Book ' + STORY_BOOK, 'book label fell back to "Book 1001"');

  // the chapter-1 label is the FIRST STORY TITLE — not "Chapter 1", not "Book 1001 1"
  const label = p.Bible.refLabel({ book: STORY_BOOK, chap: 1 });
  assert.equal(label, title1, `refLabel chapter 1 should be the first story title, got ${JSON.stringify(label)}`);
  assert.notEqual(label, 'Book ' + STORY_BOOK + ' 1', 'refLabel fell back to "Book 1001 1"');
  assert.ok(!/Chapter 1/.test(label), 'refLabel still says "Chapter 1"');

  // a story book gets its own group (not "ap"), so the picker can section it separately
  assert.equal(p.Bible.bookGroup(STORY_BOOK), 'story', 'story book group is not "story"');
  assert.notEqual(p.Bible.bookGroup(STORY_BOOK), 'ap', 'story book was grouped with the apocrypha');

  // bookMeta carries the collection name and the story titles as per-chapter labels
  const meta = p.Bible.bookMeta(abbr).find(m => m.num === STORY_BOOK);
  assert.ok(meta, 'the story book is missing from bookMeta');
  assert.equal(meta.name, name, 'bookMeta name is not the collection name');
  assert.equal(meta.group, 'story', 'bookMeta group is not "story"');
  // (compare by value, not deepEqual: the engine runs in a vm realm, so its arrays have a different Array.prototype)
  assert.equal([...meta.chapterLabels].join('|'), SAMPLE.stories.map(s => s.title).join('|'), 'bookMeta chapterLabels are not the story titles');
  assert.equal(meta.chapterLabels[0], title1, 'first chapter label is not the first story title');
});

test('S3 — untrusted prose cannot inject markup (paragraphs are HTML-escaped)', async () => {
  const p = await readyPhone();
  const evil = JSON.stringify({
    id: 'evil-stories', kind: 'story-collection', name: 'Risky Tales', verse: false,
    stories: [{ title: 'A <b>bold</b> tale', body: ['<script>alert(1)</script> & "quotes" here'] }]
  });
  const r = await p.Bible.installFromBytes(new TextEncoder().encode(evil), 'risky.json');
  assert.equal(r.ok, true, `install failed: ${JSON.stringify(r)}`);
  const html = p.Bible.getVerses(STORY_BOOK, 1, r.abbr)[0].html;
  assert.ok(!/<script>/.test(html), 'raw <script> survived into the html');
  assert.ok(html.includes('&lt;script&gt;') && html.includes('&amp;') && html.includes('&quot;'), 'prose was not HTML-escaped');
});

// POINT OF USE for the restore/reboot path. A CATALOGUE-installed story collection carries a record with
// format:"JSON" + kind:"story-collection". On every cold boot restoreInstalled must route that record to
// loadStoryCollection (re-registering the synthetic translation), NOT fall through to loadDictJSON (which
// silently reloaded it as a junk dictionary and dropped it from versions()/the reader). This test seeds the
// installed map + cache exactly as a catalogue install leaves them, reboots a fresh engine on the same state,
// and proves the collection comes back as a readable story version. It FAILS if the "story" restore case is removed.
test('S4 — a catalogue-installed story survives a reboot (restore re-registers it, not as a dictionary)', async () => {
  const state = newStores();
  const key = 'modules/childrens-bible.json';
  // mimic what a catalogue install (installModule JSON branch + recordInstalled) leaves on disk:
  state.stores.set('modules', new Map([[key, file('childrens-bible-sample.json')]]));
  state.ls.set('trinityone.installed', JSON.stringify({
    [key]: { url: key, id: 'childrens-bible', abbr: 'childrens-bible', name: SAMPLE.name,
             kind: 'story-collection', format: 'JSON', category: 'bibles' }
  }));
  // cold boot a fresh engine on that persisted state → restoreInstalled runs
  const p = phone({ state });
  await p.boot();
  for (let t = 0; t < 2000 && !p.Bible.versions().some(v => v.kind === 'story'); t += 25) await new Promise(r => setTimeout(r, 25));

  const v = p.Bible.versions().find(x => x.kind === 'story');
  assert.ok(v, 'after reboot the story collection is gone from versions() (restore reloaded it as a dictionary)');
  assert.equal(v.name, SAMPLE.name, 'restored collection lost its name');
  const verses = p.Bible.getVerses(STORY_BOOK, 1, v.abbr);
  assert.equal(verses.length, SAMPLE.stories[0].body.length, 'restored story does not read back its paragraphs as verses');
  assert.equal(p.Bible.bookGroup(STORY_BOOK, v.abbr), 'story', 'restored book is not grouped as a story');
});

test('S5 — Bible.storyTitle feeds the reader heading: the story title for a story, "" for a real Bible', async () => {
  const p = await readyPhone();
  const r = await p.Bible.installFromBytes(file('childrens-bible-sample.json'), 'childrens-bible.json');
  const abbr = r.abbr;
  const last = SAMPLE.stories.length;
  // the reader's <h1> (screens-read.jsx) shows Bible.storyTitle(version, chap) IN PLACE OF "Chapter N" for a story
  assert.equal(p.Bible.storyTitle(abbr, 1), SAMPLE.stories[0].title, 'storyTitle chap 1 is not the first story title');
  assert.equal(p.Bible.storyTitle(abbr, last), SAMPLE.stories[last - 1].title, 'storyTitle last chapter is not that story title');
  assert.ok(!/^Chapter /.test(p.Bible.storyTitle(abbr, 1)), 'storyTitle still says "Chapter N"');
  // a real Bible returns "" so the reader keeps "Chapter N" for it
  assert.equal(p.Bible.storyTitle('BSB', 1), '', 'storyTitle must be "" for a non-story version');
});
