// Combines PG #17162 (Mother Stories from the Old Testament) + #17163 (…New Testament) into ONE story collection.
// Usage: node scripts/_build-mother.mjs   (caches HTML + images in .story-raw-mother/)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pgImage, writeCollection } from './_story-image-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const raw = join(root, '.story-raw-mother');
mkdirSync(raw, { recursive: true });
const VOLS = [
  { key: 'ot', file: 'ot.htm', html: 'https://www.gutenberg.org/files/17162/17162-h/17162-h.htm', base: 'https://www.gutenberg.org/files/17162/17162-h/', img: join(raw, 'ot-img') },
  { key: 'nt', file: 'nt.htm', html: 'https://www.gutenberg.org/files/17163/17163-h/17163-h.htm', base: 'https://www.gutenberg.org/files/17163/17163-h/', img: join(raw, 'nt-img') },
];

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–',
  aelig: 'æ', eacute: 'é', egrave: 'è', agrave: 'à', ouml: 'ö', uuml: 'ü', iuml: 'ï', ccedil: 'ç', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, g) => {
  if (g[0] === '#') { const n = g[1].toLowerCase() === 'x' ? parseInt(g.slice(2), 16) : +g.slice(1); return String.fromCodePoint(n); }
  return ENT[g.toLowerCase()] ?? m;
});
const tidy = (s) => s.replace(/_/g, '').replace(/\s+/g, ' ').trim();
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s("-])([a-z])/g, (m, a, b) => a + b.toUpperCase())
  .replace(/\b(Of|The|And|To|In|On|At|For|By|A|An|With|From|Into|As|Upon)\b/g, (w, _, i) => i ? w.toLowerCase() : w)
  .replace(/'S\b/g, "'s");
const text = (h) => tidy(decode(h.replace(/<br[^>]*>/gi, ' ').replace(/<[^>]+>/g, '')));

async function parseVol(v) {
  if (!existsSync(join(raw, v.file))) {
    const r = await fetch(v.html); if (!r.ok) throw new Error(v.html + ' ' + r.status);
    writeFileSync(join(raw, v.file), Buffer.from(await r.arrayBuffer()));
  }
  let h = readFileSync(join(raw, v.file), 'utf8');
  const end = h.search(/\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG EBOOK/);
  if (end > 0) h = h.slice(0, end);
  const tail = h.lastIndexOf("<hr style='width: 45%;' />");          // trailing transcriber/boilerplate
  if (tail > 0) h = h.slice(0, tail);
  // List of Illustrations (if any): filename -> caption
  const caps = {};
  for (const m of h.matchAll(/<a href="#?(images\/[^"]+\.jpg)"[^>]*>([\s\S]*?)<\/a>/gi)) caps[m[1]] = text(m[2]);
  const anchors = [...h.matchAll(/<a name="([A-Z][A-Z_0-9\-]*)" id="\1"><\/a>(?:<a name="[^"]*" id="[^"]*"><\/a>)*<hr \/>/g)];
  const stories = [];
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const seg = h.slice(a.index + a[0].length, i + 1 < anchors.length ? anchors[i + 1].index : h.length);
    const hm = seg.match(/<h3>([\s\S]*?)<\/h3>/i);
    if (!hm) continue;
    const title = titleCase(text(hm[1].replace(/<span class="totoc">[\s\S]*?<\/span>/i, '')).replace(/\.$/, ''));
    // drop figure blocks (their captions are <p class="cen">) and page-number spans before reading paragraphs
    const clean = seg.replace(/<div class="footnote">[\s\S]*?<\/div>/gi, '').replace(/<div class="img">[\s\S]*?<\/div>/gi, '').replace(/<span class='pagenum'>[\s\S]*?<\/span>/gi, '');
    const body = [];
    for (const m of clean.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) { const p = text(m[1]); if (p) body.push(p); }
    if (!body.length) continue;
    const story = { title, refs: [], body };
    let im = [...seg.matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)].find((x) => /illus-\d+/i.test(x[1]));
    if (!im && /href="#frontis"/.test(seg)) {     // "(See Frontispiece)" stories: hero is the volume frontispiece
      const f = h.match(/<img\b[^>]*\bsrc="(images\/frontis\.jpg)"[^>]*>/i); if (f) im = f;
    }
    if (im) {
      const alt = (im[0].match(/\balt="([^"]*)"/i) || [, ''])[1];
      const cap = tidy(decode(alt)) || caps[im[1]] || title;
      const image = await pgImage(im[1], v.base, v.img, cap);
      if (image) story.image = image;
    }
    stories.push(story);
  }
  return stories;
}

const ot = await parseVol(VOLS[0]);
const nt = await parseVol(VOLS[1]);
const stories = [...ot, ...nt];
const res = writeCollection(root, { id: 'kids-mother-stories', name: 'Kids Bible — Mother Stories', author: 'Henry Altemus Co. (anonymous)', year: 'c.1900' }, stories);
console.log({ ot: ot.length, nt: nt.length, ...res });
