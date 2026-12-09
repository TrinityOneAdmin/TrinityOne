// A STUDY-NOTES COMMENTARY'S OPTIONAL IMAGE (e.g. a MAP) REACHES THE STUDY PANEL ONLY AS A VALIDATED data: RASTER.
// Run: node --test scripts/study-notes-images.test.mjs
//
// WHAT THIS IS. A JSON "study-notes" commentary (kind:"study-notes") can carry a per-entry image. It rides the
// normal commentary path (getComment -> getCommentary -> the Study panel). engine.js sanitizeHtml still DROPs
// every <img> from commentary PROSE (unchanged); the image travels on a STRUCTURED field that getCommentary
// validates through _safeImg (same contract as story heroes) before the panel renders it as a controlled <img>.
// Drives the REAL engine through the public import entry (installFromBytes) + getCommentary. No app/*.jsx text match.
//
// POINT OF USE. The Study panel shows the picture iff the block row's `image` survives validation. If validation
// is deleted, the hostile srcs below (remote http, svg, oversize) would flow to the <img> — so the security is
// proved AT THE DATA THE PANEL READS, and the file-import path (which a map-bearing module uses) is covered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readyPhone } from './install-bible-harness.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const ACTS = 44;
const mod = {
  id: 'study-img-test', kind: 'study-notes', name: 'Study Image Test', license: 'test',
  entries: [
    { book: ACTS, chap: 13, v: 1, vTo: 3, html: 'valid map here', image: { src: PNG, alt: 'a map' } },
    { book: ACTS, chap: 14, v: 1, html: 'remote', image: { src: 'http://evil.example/x.png', alt: 'x' } },
    { book: ACTS, chap: 15, v: 1, html: 'svg', image: { src: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', alt: 'x' } },
    { book: ACTS, chap: 16, v: 1, html: 'oversize', image: { src: 'data:image/png;base64,' + 'A'.repeat(2000001), alt: 'x' } },
    { book: ACTS, chap: 17, v: 1, html: 'no image here' },
  ],
};
async function install(p) {
  const r = await p.Bible.installFromBytes(Buffer.from(JSON.stringify(mod), 'utf8'), 'study-img-test.json');
  assert.equal(r.ok, true, `install failed: ${JSON.stringify(r)}`);
  assert.equal(r.kind, 'comment', 'study-notes must file as a commentary');
  return r.abbr;
}
const blk = (p, c) => (p.Bible.getCommentary(ACTS, c) || []).find(x => x.name === 'Study Image Test');

test('N1 — a valid data:image raster survives, with its alt, on the right verse', async () => {
  const p = await readyPhone(); await install(p);
  const b = blk(p, 13); assert.ok(b, 'study module missing at Acts 13');
  const row = b.rows[0];
  assert.equal(row.html, 'valid map here', 'the prose is still there');
  assert.ok(row.image && row.image.src === PNG, 'the data: raster passes through');
  assert.equal(row.image.alt, 'a map', 'alt preserved');
});
test('N2 — remote http image is rejected (no beacon reaches the panel)', async () => {
  const p = await readyPhone(); await install(p);
  assert.equal(blk(p, 14).rows[0].image, null, 'remote url must be nulled by getCommentary');
});
test('N3 — data:image/svg+xml is rejected (raster only)', async () => {
  const p = await readyPhone(); await install(p);
  assert.equal(blk(p, 15).rows[0].image, null, 'svg data: must be nulled');
});
test('N4 — an oversize data: URI is rejected (length cap)', async () => {
  const p = await readyPhone(); await install(p);
  assert.equal(blk(p, 16).rows[0].image, null, 'oversize data: must be nulled');
});
test('N5 — an entry with no image yields a null image but keeps its prose', async () => {
  const p = await readyPhone(); await install(p);
  const row = blk(p, 17).rows[0];
  assert.equal(row.html, 'no image here');
  assert.ok(!row.image, 'no image field -> no/ null image');
});
