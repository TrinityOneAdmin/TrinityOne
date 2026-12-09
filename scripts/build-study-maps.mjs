// Build modules/study-maps.json — the "Bible Maps" study-notes commentary — from a maps manifest.
//
// The manifest (default: the sourcing run's maps.json) is an array of
//   { subject, book, chap, v, vTo, alt, html, src(data:image/webp), source_url, work, pd_basis }
// produced by the map-sourcing step. This script transforms it into the shippable study-notes module the engine
// installs through loadStudyNotes (kind:"study-notes"): each map becomes a chapter-level entry whose structured
// `image` is validated by the engine's _safeImg at read time and rendered as a controlled <img> in the Study panel.
//
// Maps are keyed at v:0 so the Study-panel pill reads "Note" (a map illustrates the whole passage, not one verse).
// One shared licence line (single-source atlas) renders once under the block.
//
// Usage:  node scripts/build-study-maps.mjs [path/to/maps.json]
//   writes  modules/study-maps.json              (the module, with embedded data: URIs)
//   writes  scripts/study-maps-provenance.json   (sources/credit trail, NO image bytes — committed for the record)
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const MANIFEST = process.argv[2] || '/tmp/claude-1000/s/792563351427/scratchpad/study-maps/maps.json';
const LICENSE = 'Maps: The Holy Land in Geography and in History (T. MacCoun), 1899 — public domain (Wikimedia Commons)';

const maps = JSON.parse(readFileSync(MANIFEST, 'utf8'));
if (!Array.isArray(maps) || !maps.length) { console.error('manifest has no maps:', MANIFEST); process.exit(1); }

const entries = [];
const provenance = [];
for (const m of maps) {
  const book = Number(m.book), chap = Number(m.chap);
  const src = String(m.src || '');
  if (!book || !chap) { console.error('skip: bad ref', m.subject); continue; }
  if (!/^data:image\/webp;base64,/.test(src)) { console.error('skip: not a webp data URI', m.subject); continue; }
  entries.push({ book, chap, v: 0, vTo: 0, html: String(m.html || ''), image: { src, alt: String(m.alt || m.subject || '') } });
  provenance.push({ subject: m.subject, book, chap, source_url: m.source_url, work: m.work, pd_basis: m.pd_basis, bytes: src.length });
}

const mod = { id: 'study-maps', kind: 'study-notes', name: 'Bible Maps', license: LICENSE, entries };
const json = JSON.stringify(mod, null, 1) + '\n';
writeFileSync('modules/study-maps.json', json);
writeFileSync('scripts/study-maps-provenance.json', JSON.stringify({ work: provenance[0] && provenance[0].work, license: LICENSE, count: provenance.length, maps: provenance }, null, 2) + '\n');

const sha = createHash('sha256').update(json).digest('hex');
console.log(`modules/study-maps.json: ${entries.length} maps, ${(json.length / 1024 / 1024).toFixed(2)} MB`);
console.log(`sha256: ${sha}`);
