// Builds modules/kids-pollard.json from PG #39431 (Pollard, Young Folks' Bible in Words of Easy Reading, 1889).
// Usage: node scripts/_build-pollard.mjs   (caches downloads in .story-raw-pollard/)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pgImage, writeCollection } from './_story-image-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const raw = join(root, '.story-raw-pollard');
mkdirSync(raw, { recursive: true });
const BASE = 'https://www.gutenberg.org/files/39431/39431-h/';
const htm = join(raw, 'p.htm');
if (!existsSync(htm)) {
  const r = await fetch(BASE + '39431-h.htm'); if (!r.ok) throw new Error('fetch ' + r.status);
  writeFileSync(htm, Buffer.from(await r.arrayBuffer()));
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, g) => {
  if (g[0] === '#') { const n = g[1].toLowerCase() === 'x' ? parseInt(g.slice(2), 16) : +g.slice(1); return String.fromCodePoint(n); }
  return Object.prototype.hasOwnProperty.call(ENT, g.toLowerCase()) ? ENT[g.toLowerCase()] : m;
});
const tidy = (s) => s.replace(/\s+/g, ' ').trim();
const strip = (s) => tidy(decode(s.replace(/<span class="pagenum">[\s\S]*?<\/span>/gi, '').replace(/<br[^>]*>/gi, ' ').replace(/<[^>]+>/g, '')));
const SMALL = new Set(['a', 'an', 'and', 'the', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'or', 'who', 'was', 'his', 'her']);
const titleCase = (s_) => s_.toLowerCase().replace(/(^|[\s.;:(—"“-])([a-z])/g, (m, a, b, off) => a + b.toUpperCase())
  .replace(/\b(A|An|And|The|Of|To|In|On|At|By|For|Or)\b/g, (w, _g, off) => (off === 0 || /[.—"“]$/.test(s_.slice(0, off))) ? w : w.toLowerCase())
  .replace(/'S\b/g, "'s").replace(/’S\b/g, '’s');
const deSyl = (s) => s.replace(/(?<=[A-Za-z])-(?=[A-Za-z])/g, '');   // caption syllable breaks only

const h = readFileSync(htm, 'utf8');
const s0 = h.search(/\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG EBOOK/), e0 = h.search(/\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG EBOOK/);
if (s0 < 0 || e0 < 0) throw new Error('boilerplate markers missing');
const doc = h.slice(h.indexOf('\n', s0) + 1, e0);

const heads = [...doc.matchAll(/<h2>([\s\S]*?)<\/h2>/gi)].map((m) => ({ idx: m.index, end: m.index + m[0].length, t: strip(m[1]) }));
const stories = [];
for (let i = 0; i < heads.length; i++) {
  if (!/^CHAPTER [IVXL]+\.?$/i.test(heads[i].t)) continue;   // skips preface, contents, "History of ..." dividers
  const seg = doc.slice(heads[i].end, i + 1 < heads.length ? heads[i + 1].idx : doc.length);
  const tm = seg.match(/<div class=['"]chaptertitle['"]>([\s\S]*?)<\/div>/i);
  if (!tm) { console.warn('no title for', heads[i].t); continue; }
  const title = titleCase(strip(tm[1]).replace(/\.$/, ''));
  const body = [];
  for (const m of seg.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/gi)) {
    const p = strip(m[1]);
    if (p && !/^\[?\d+\]?$/.test(p)) body.push(p);
  }
  const story = { title, refs: [], body };
  const fig = seg.match(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>(?:\s*<span class="caption">([\s\S]*?)<\/span>)?/i);
  if (fig) {
    const cap = fig[2] ? titleCase(deSyl(strip(fig[2])).replace(/\.$/, '')) : title;
    const image = await pgImage(fig[1], BASE, join(raw, 'img'), cap);
    if (image) story.image = image;
  }
  stories.push(story);
}
const res = writeCollection(root, { id: 'kids-pollard', name: "Kids Bible — Young Folks' (Pollard)", author: 'Josephine Pollard', year: '1889' }, stories);
console.log(res);
