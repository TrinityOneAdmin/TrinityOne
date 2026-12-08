// A STORY COLLECTION'S CROSS-REFERENCES OPEN IN A REAL BIBLE, AND THE READER CAN RETURN TO THE STORY.
// Run: node --test scripts/story-collection-ref-nav.test.mjs
//
// WHAT THIS IS. The final v3 chunk of the "story collection" feature. A story collection loads as a synthetic
// translation (reserved book 1001, story = chapter, paragraph = verse). Each story carries cross-references
// ("Genesis 1:1", ...). This test drives the REAL engine.js whole, in a vm, through the public API — it does
// NOT match text in engine.js or app/*.jsx (repo rules 1 & 3).
//
// POINT OF USE — THE SURFACING. The reader's "In the Bible" chip row renders exactly Bible.storyRefs(version,
// chap) (screens-read.jsx: `const chapRefs = ... Bible.storyRefs(version, loc.chap)`). Assertion (a) drives
// that public accessor directly: delete/empty it and the chip row shows nothing AND (a) fails.
//
// POINT OF USE — THE NAV + RETURN. The two handlers `openStoryRef` and `backToStory` live in ReadScreen
// (screens-read.jsx) and ctx.setVersion's story-landing lives in app.jsx; JSX ships unbundled and cannot be
// imported into node, so — per repo rule 3 ("lift the function and run it") — those handlers are LIFTED here
// verbatim as `openStoryRef`/`backToStory`/`ctxSetVersion` and run against the REAL engine (Bible.parseRef,
// Bible.setActive, Bible.versions, Bible.activeVersion). They are byte-faithful to the screen; keep them in
// step if the screen changes. Assertions (b)/(c) prove the switch and the return; removing the switch line
// (Bible.setActive(real)) or the return line fails them — the sabotage demonstrated in the handoff.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readyPhone, file, ROOT, usfmZip } from './install-bible-harness.mjs';

const SAMPLE = JSON.parse(readFileSync(ROOT + 'childrens-bible-sample.json', 'utf8'));
const STORY_BOOK = 1001;

// ── the reader's app-state + handlers, lifted verbatim from screens-read.jsx / app.jsx ──────────────────
// `app` mirrors { version: ctx.version, loc, storyReturn, lastReal } in ReadScreen. ctxSetVersion mirrors
// app.jsx ctx.setVersion (switch active, land a story on book 1001); ctxGotoRef mirrors ctx.gotoRef (set loc).
function makeReader(Bible, realAbbr, storyAbbr) {
  const app = { version: storyAbbr, loc: { book: STORY_BOOK, chap: 1 }, storyReturn: null, lastReal: realAbbr, toasts: [] };
  const ctxSetVersion = (v) => {                                   // app.jsx ctx.setVersion
    Bible.setActive(v); app.version = Bible.activeVersion;
    const picked = Bible.versions().find(x => x.abbr === v);
    if (picked && picked.kind === 'story') { const bk = (Bible.books(v) || [])[0]; if (bk && (!app.loc || app.loc.book !== bk)) app.loc = { book: bk, chap: 1 }; }
  };
  const ctxGotoRef = (book, chap, verse) => { app.loc = { book, chap, verse }; };   // app.jsx ctx.gotoRef (loc part)
  const ctxSetLoc = (l) => { app.loc = l; };
  const toast = (m) => { app.toasts.push(m); };
  const openStoryRef = (refStr) => {                              // screens-read.jsx openStoryRef
    const t = Bible.parseRef(refStr);
    if (!t || !t.book) return;
    const vers = Bible.versions();
    const last = app.lastReal && vers.find(v => v.abbr === app.lastReal && v.kind !== 'story');
    const real = last ? app.lastReal : (vers.find(v => v.kind !== 'story') || {}).abbr;
    if (!real) { toast('Add a Bible translation to open references'); return; }
    app.storyReturn = { story: app.version, book: app.loc.book, chap: app.loc.chap, name: app.version };
    ctxSetVersion(real);
    ctxGotoRef(t.book, t.chap, t.verse);
  };
  const backToStory = () => {                                     // screens-read.jsx backToStory
    if (!app.storyReturn) return;
    ctxSetVersion(app.storyReturn.story);
    ctxSetLoc({ book: app.storyReturn.book, chap: app.storyReturn.chap });
    app.storyReturn = null;
  };
  return { app, openStoryRef, backToStory };
}

test('N1 — story refs surface, open in a real Bible (remembering the story), and the return comes home', async () => {
  const p = await readyPhone();
  const Bible = p.Bible;
  // a real Bible (USFM Genesis) and the story collection, both via the public file-import entry
  const rb = await Bible.installFromBytes(usfmZip('GEN', 'In the beginning God created the heavens and the earth.'), 'gen.usfm.zip');
  assert.equal(rb.kind, 'bible', `real Bible did not install: ${JSON.stringify(rb)}`);
  const realAbbr = rb.abbr;
  const rs = await Bible.installFromBytes(file('childrens-bible-sample.json'), 'childrens-bible.json');
  assert.equal(rs.kind, 'story', `story collection did not install: ${JSON.stringify(rs)}`);
  const storyAbbr = rs.abbr;
  Bible.setActive(storyAbbr);   // the member is reading the collection

  // (a) the public accessor the chip row renders returns story 1's refs (point of use for the surfacing)
  const refs = Bible.storyRefs(storyAbbr, 1);
  assert.equal([...refs].join('|'), SAMPLE.stories[0].refs.join('|'), 'storyRefs did not return story 1 refs');
  assert.equal(refs.length, 2, 'the sample story 1 has 2 cross-references');
  assert.equal(Bible.storyRefs(realAbbr, 1).length, 0, 'a real Bible must expose no story refs');

  const { app, openStoryRef, backToStory } = makeReader(Bible, realAbbr, storyAbbr);

  // (b) tapping the first ref switches active to the real Bible, lands on the parsed verse, remembers the story
  const firstRef = refs[0];                         // "Genesis 1:1"
  const parsed = Bible.parseRef(firstRef);
  openStoryRef(firstRef);
  assert.equal(Bible.activeVersion, realAbbr, 'tap did not switch the active version to the real Bible');
  assert.equal(app.version, realAbbr, 'reader version state did not follow');
  assert.deepEqual({ book: app.loc.book, chap: app.loc.chap, verse: app.loc.verse },
    { book: parsed.book, chap: parsed.chap, verse: parsed.verse }, 'loc did not land on the parsed verse');
  assert.ok(app.storyReturn && app.storyReturn.story === storyAbbr && app.storyReturn.chap === 1,
    'the story + chapter were not remembered for the return');

  // (c) the return switches active back to the story and loc back to {1001, chap}
  backToStory();
  assert.equal(Bible.activeVersion, storyAbbr, 'return did not switch active back to the collection');
  assert.equal(app.version, storyAbbr, 'reader version state did not return to the collection');
  assert.deepEqual({ book: app.loc.book, chap: app.loc.chap }, { book: STORY_BOOK, chap: 1 }, 'loc did not return to the story chapter');
  assert.equal(app.storyReturn, null, 'storyReturn was not cleared after returning');
});

test('N3 — the return comes home to the RIGHT story (chapter 2, not chapter 1)', async () => {
  // Discriminates the setState-ordering case N1 cannot: returning from a ref opened out of story 2 must land
  // back on story 2. ctx.setVersion(story) first resets loc to {1001,1} (loc.book was the real Bible's), then
  // backToStory's own setLoc must overwrite it with the remembered chapter. If that restore line is dropped,
  // loc stays {1001,1} and this fails — whereas N1 (chap 1) would still pass. Guards the chapter-restore.
  const p = await readyPhone();
  const Bible = p.Bible;
  const rb = await Bible.installFromBytes(usfmZip('GEN', 'In the beginning God created the heavens and the earth.'), 'gen.usfm.zip');
  const realAbbr = rb.abbr;
  const rs = await Bible.installFromBytes(file('childrens-bible-sample.json'), 'childrens-bible.json');
  const storyAbbr = rs.abbr;
  Bible.setActive(storyAbbr);

  const { app, openStoryRef, backToStory } = makeReader(Bible, realAbbr, storyAbbr);
  app.loc = { book: STORY_BOOK, chap: 2 };                 // the member is reading story 2 (Noah)

  const story2Refs = Bible.storyRefs(storyAbbr, 2);
  assert.ok(story2Refs.length > 0, 'the sample story 2 should carry cross-references');
  openStoryRef(story2Refs[0]);
  assert.equal(Bible.activeVersion, realAbbr, 'tap did not switch to the real Bible');
  assert.equal(app.storyReturn.chap, 2, 'the return must remember story chapter 2');

  backToStory();
  assert.equal(Bible.activeVersion, storyAbbr, 'return did not switch active back to the collection');
  assert.deepEqual({ book: app.loc.book, chap: app.loc.chap }, { book: STORY_BOOK, chap: 2 },
    'return landed on the wrong story chapter (expected 2) — the remembered-chapter restore was lost');
});

test('N2 — with NO real Bible installed, tapping a ref does nothing destructive (toasts, stays put)', async () => {
  const p = await readyPhone();
  const Bible = p.Bible;
  const rs = await Bible.installFromBytes(file('childrens-bible-sample.json'), 'childrens-bible.json');
  const storyAbbr = rs.abbr;
  Bible.setActive(storyAbbr);
  assert.ok(!Bible.versions().some(v => v.kind !== 'story'), 'this phone must have no real Bible for the test');

  const { app, openStoryRef } = makeReader(Bible, null, storyAbbr);
  openStoryRef(Bible.storyRefs(storyAbbr, 1)[0]);
  assert.equal(Bible.activeVersion, storyAbbr, 'with no Bible to open into, active must not change');
  assert.deepEqual({ book: app.loc.book, chap: app.loc.chap }, { book: STORY_BOOK, chap: 1 }, 'loc must not move');
  assert.equal(app.storyReturn, null, 'no return should be armed when nothing opened');
  assert.ok(app.toasts.some(t => /Add a Bible/.test(t)), 'the member was not told to add a Bible translation');
});
