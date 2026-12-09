// Builds modules/kids-wonder-book.json from PG #16042 (The Wonder Book of Bible Stories, ed. Logan Marshall, 1904).
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pgImage, writeCollection, fetchToFile } from './_story-image-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const raw = join(root, '.story-raw-wonder'); mkdirSync(raw, { recursive: true });
const RAW_IMG = join(raw, 'img');
const BASE = 'https://www.gutenberg.org/files/16042/16042-h/';
const htm = join(raw, 'book.htm');
if (!existsSync(htm)) await fetchToFile(BASE + '16042-h.htm', htm);

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, g) => {
  if (g[0] === '#') { const n = g[1].toLowerCase() === 'x' ? parseInt(g.slice(2), 16) : +g.slice(1); return String.fromCodePoint(n); }
  return ENT[g.toLowerCase()] ?? m;
});
const tidy = (s) => s.replace(/_/g, '').replace(/\s+/g, ' ').trim();
const text = (s) => tidy(decode(s.replace(/<br[^>]*>/gi, ' ').replace(/<[^>]+>/g, '')));
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s("-])([a-z])/g, (m, a, b) => a + b.toUpperCase())
  .replace(/\b(Of|The|And|To|In|On|At|For|By|A|An|With|From|Into|As)\b/g, (w, _, i) => i ? w.toLowerCase() : w)
  .replace(/'S\b/g, "'s");

let h = readFileSync(htm, 'utf8');
const s = h.search(/\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG EBOOK/), e = h.search(/\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG EBOOK/);
if (s < 0 || e < 0) throw new Error('boilerplate markers missing');
h = h.slice(s, e);
const start = h.search(/<h2>\s*<a name="THE_STORY_OF_ADAM_AND_EVE"/i);
if (start < 0) throw new Error('first story not found');
h = h.slice(start);

// caption map from the "List of Illustrations": anchor id -> caption (also used as fallback via figure <i>)
const full = readFileSync(htm, 'utf8');
const capById = {};
for (const m of full.matchAll(/<a href="#([A-Z0-9_]+)"><b>([\s\S]*?)<\/b><\/a>/g)) capById[m[1]] = text(m[2]);

const heads = [...h.matchAll(/<h2>([\s\S]*?)<\/h2>/gi)];
const stories = []; const notes = [];
for (let i = 0; i < heads.length; i++) {
  const hd = heads[i];
  const title = titleCase(text(hd[1]));
  const seg = h.slice(hd.index + hd[0].length, i + 1 < heads.length ? heads[i + 1].index : h.length);
  const body = [];
  for (const m of seg.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) { const p = text(m[1]); if (p) body.push(p); }
  const story = { title, refs: [], body };
  const im = seg.match(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/i);
  if (im) {
    const rel = im[1].replace(/^\.\//, '');
    const before = seg.slice(0, im.index);
    const aname = [...before.matchAll(/<a name="([A-Z0-9_]+)"/g)].pop();
    const altm = im[0].match(/\balt="([^"]*)"/i);
    const cap = (aname && capById[aname[1]]) || (altm && text(altm[1])) || title;
    const image = await pgImage(rel, BASE, RAW_IMG, cap);
    if (image) story.image = image; else notes.push('image failed: ' + rel + ' (' + title + ')');
  }
  stories.push(story);
}
const r = writeCollection(root, { id: 'kids-wonder-book', name: 'Kids Bible — Wonder Book (Marshall)', author: 'ed. Logan Marshall', year: '1904' }, stories);
console.log(r, notes);
