// A STORY COLLECTION'S OPTIONAL ILLUSTRATION REACHES THE READER ONLY AS A VALIDATED data: RASTER.
// Run: node --test scripts/story-collection-images.test.mjs
//
// WHAT THIS IS. Story collections may carry a per-story PD illustration. engine.js sanitizeHtml still DROPs
// every <img> from verse/commentary prose (unchanged); images travel ONLY on a structured field read through
// Bible.storyImage(version, chap), which the reader renders via a controlled <img>. This drives the REAL engine
// through the public file-import entry (installFromBytes) and the public storyImage API — no assertion matches
// text in engine.js or app/*.jsx (repo rules 1 & 3).
//
// POINT OF USE. The reader shows the picture iff Bible.storyImage returns a non-null {src}. If the validation is
// deleted, the hostile srcs below (remote http, svg, oversize) would flow to the <img> — so the security of the
// feature is proved AT THE DATA THE SCREEN READS, and the import path (which never runs the generator) is covered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readyPhone } from './install-bible-harness.mjs';

const PNG_1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const coll = {
  id: 'kids-img-test', kind: 'story-collection', name: 'Image Test Collection', verse: false,
  stories: [
    { title: 'Good raster', body: ['p'], image: { src: PNG_1x1, alt: 'a lamb' } },     // 1: valid
    { title: 'Remote beacon', body: ['p'], image: { src: 'http://evil.example/x.png', alt: 'x' } }, // 2: must reject
    { title: 'SVG script', body: ['p'], image: { src: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', alt: 'x' } }, // 3: reject
    { title: 'Oversize', body: ['p'], image: { src: 'data:image/png;base64,' + 'A'.repeat(2000001), alt: 'x' } }, // 4: reject
    { title: 'No picture', body: ['p'] },                                                // 5: no image field
  ],
};

async function installColl(p) {
  const bytes = Buffer.from(JSON.stringify(coll), 'utf8');
  const r = await p.Bible.installFromBytes(bytes, 'kids-img-test.json');
  assert.equal(r.ok, true, `install failed: ${JSON.stringify(r)}`);
  assert.equal(r.kind, 'story', 'not filed as a story collection');
  return r.abbr;
}

test('SI1 — a valid data:image raster is returned with its alt', async () => {
  const p = await readyPhone();
  const abbr = await installColl(p);
  const im = p.Bible.storyImage(abbr, 1);
  assert.ok(im && im.src, 'story 1 should have an image');
  assert.equal(im.src, PNG_1x1, 'the data: raster passes through unchanged');
  assert.equal(im.alt, 'a lamb', 'alt text preserved');
});

test('SI2 — a REMOTE http src is rejected (no beacon reaches the reader)', async () => {
  const p = await readyPhone();
  const abbr = await installColl(p);
  assert.equal(p.Bible.storyImage(abbr, 2), null, 'remote url must not pass storyImage');
});

test('SI3 — a data:image/svg+xml src is rejected (raster only)', async () => {
  const p = await readyPhone();
  const abbr = await installColl(p);
  assert.equal(p.Bible.storyImage(abbr, 3), null, 'svg data: must not pass storyImage');
});

test('SI4 — an oversize data: URI is rejected (length cap)', async () => {
  const p = await readyPhone();
  const abbr = await installColl(p);
  assert.equal(p.Bible.storyImage(abbr, 4), null, 'oversize data: must not pass storyImage');
});

test('SI5 — a story with no image returns null, and a real Bible returns null', async () => {
  const p = await readyPhone();
  const abbr = await installColl(p);
  assert.equal(p.Bible.storyImage(abbr, 5), null, 'a story with no image field is null');
  assert.equal(p.Bible.storyImage('BSB', 1), null, 'a real (non-story) version is null');
});
