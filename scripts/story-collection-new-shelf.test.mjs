// THREE NEW KIDS STORY COLLECTIONS INSTALL AND READ THROUGH THE REAL ENGINE.
// Run: node --test scripts/story-collection-new-shelf.test.mjs
// Installs each REAL shipped module file via Bible.installFromBytes and checks what the reader reads:
// kind, collection name, chapter count (= stories.length), story title, and storyImage (data:image raster).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readyPhone } from './install-bible-harness.mjs';

const BOOK = 1001;
const load = id => {
  const bytes = readFileSync(new URL(`../modules/${id}.json`, import.meta.url));
  return { bytes, mod: JSON.parse(bytes.toString('utf8')) };
};

async function check(id) {
  const { bytes, mod } = load(id);
  const p = await readyPhone();
  const r = await p.Bible.installFromBytes(Buffer.from(bytes), `${id}.json`);
  assert.equal(r.ok, true, `install failed: ${JSON.stringify(r)}`);
  assert.equal(r.kind, 'story', 'not filed as a story collection');
  const abbr = r.abbr;
  const v = p.Bible.versions().find(x => x.abbr === abbr);
  assert.ok(v, 'collection not registered');
  assert.equal(v.kind, 'story');
  assert.ok(v.name.startsWith(mod.name), `registered name "${v.name}" does not start with "${mod.name}"`);
  assert.equal(p.Bible.bookName(BOOK, abbr), v.name, 'book label is not the collection name');
  assert.ok(mod.stories.length > 0);
  assert.equal(p.Bible.maxChapter(BOOK, abbr), mod.stories.length, 'engine chapter count != stories.length');
  const t1 = p.Bible.storyTitle(abbr, 1);
  assert.ok(t1 && t1.trim().length > 0, 'first story title is empty');
  assert.equal(t1, mod.stories[0].title);
  assert.ok(p.Bible.getVerses(BOOK, 1, abbr).length > 0, 'first story has no body');
  const illustrated = mod.stories.map((s, i) => (s.image ? i + 1 : 0)).filter(Boolean);
  assert.ok(illustrated.length > 0, 'module carries no illustrations');
  const im = p.Bible.storyImage(abbr, illustrated[0]);
  assert.ok(im && /^data:image\//.test(im.src), 'illustrated story has no data:image src');
  assert.ok(typeof im.alt === 'string');
  return { p, abbr, mod, illustrated };
}

test('NS1 — kids-pollard installs and reads (40 stories, illustrated)', async () => {
  const { mod } = await check('kids-pollard');
  assert.equal(mod.stories.length, 40);
});

test('NS2 — kids-wonder-book installs and reads (39 stories, some illustrated)', async () => {
  const { p, abbr, mod, illustrated } = await check('kids-wonder-book');
  assert.equal(mod.stories.length, 39);
  const bare = mod.stories.findIndex(s => !s.image) + 1;
  if (bare) assert.equal(p.Bible.storyImage(abbr, bare), null, 'a story without a picture must be null');
  assert.ok(illustrated.length < mod.stories.length);
});

test('NS3 — kids-mother-stories installs and reads (86 stories, illustrated)', async () => {
  const { mod } = await check('kids-mother-stories');
  assert.equal(mod.stories.length, 86);
});
