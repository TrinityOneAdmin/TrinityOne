// Converts two public-domain Project Gutenberg children's Bibles into story-collection modules.
// Usage: node scripts/build-story-collections.mjs [rawDir]
// rawDir must hold sk.txt (PG #23580 plain text) and lb.htm (PG #25309 HTML). Downloads them if absent.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const raw = process.argv[2] || join(root, '.story-raw');
mkdirSync(raw, { recursive: true });
const SRC = {
  'sk.txt': 'https://www.gutenberg.org/cache/epub/23580/pg23580.txt',
  'lb.htm': 'https://www.gutenberg.org/files/25309/25309-h/25309-h.htm',
};
for (const [f, u] of Object.entries(SRC)) {
  if (!existsSync(join(raw, f))) {
    const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status);
    writeFileSync(join(raw, f), Buffer.from(await r.arrayBuffer()));
  }
}

// ── illustrations ──────────────────────────────────────────────────────────────────────────────
// PD scans from the PG HTML editions. We do NOT relax engine.js sanitizeHtml (it still DROPs <img>):
// each hero illustration becomes a SELF-CONTAINED data: URI on the story object. At runtime the engine's
// storyImage() accessor re-validates it (data:image/<raster> only + a length cap) and the reader renders
// it through a CONTROLLED React <img> — never dangerouslySetInnerHTML. data: => no network => no beacon.
const imgDir = join(raw, 'img'); mkdirSync(imgDir, { recursive: true });
async function fetchImg(url, file) {
  if (existsSync(file)) return true;
  const r = await fetch(url); if (!r.ok) return false;
  writeFileSync(file, Buffer.from(await r.arrayBuffer())); return true;
}
// First <IMG src="images/..."> inside a story segment -> downscaled grayscale webp data: URI + alt text.
// Grayscale ~520px (the scans are ~600px line engravings) keeps each hero ~60-70KB. RASTER ONLY.
async function heroImage(seg, baseUrl) {
  const m = seg.match(/<IMG\b[^>]*\bSRC="([^"]+)"[^>]*>/i);
  if (!m) return null;
  const src = m[1]; if (!/\.(jpe?g|png|gif)$/i.test(src)) return null;   // raster only; never svg
  const alt = (seg.match(/<IMG\b[^>]*\bALT="([^"]*)"/i) || [, ''])[1];
  const file = join(imgDir, basename(src));
  if (!(await fetchImg(baseUrl + src, file))) return null;
  let buf;
  try { buf = await sharp(file).resize({ width: 400, withoutEnlargement: true }).grayscale().webp({ quality: 52 }).toBuffer(); }
  catch (e) { return null; }
  return { src: 'data:image/webp;base64,' + buf.toString('base64'), alt: tidy(decode(alt)) };
}

function stripBoiler(t) {
  const s = t.search(/\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*/);
  const e = t.search(/\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG EBOOK/);
  if (s < 0 || e < 0) throw new Error('boilerplate markers missing');
  return t.slice(t.indexOf('\n', s) + 1, e);
}
const norm = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };
const jac = (a, b) => { const x = new Set(a.split(' ')), y = new Set(b.split(' ')); let n = 0; for (const w of x) if (y.has(w)) n++; return n / (x.size + y.size - n); };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, g) => {
  if (g[0] === '#') { const n = g[1].toLowerCase() === 'x' ? parseInt(g.slice(2), 16) : +g.slice(1); return String.fromCodePoint(n); }
  return ENT[g.toLowerCase()] ?? m;
});
const tidy = (s) => s.replace(/_/g, '').replace(/\s+/g, ' ').trim();
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s("-])([a-z])/g, (m, a, b) => a + b.toUpperCase())
  .replace(/\b(Of|The|And|To|In|On|At|For|By|A|An|With|From|Into|As)\b/g, (w, _, i) => i ? w.toLowerCase() : w)
  .replace(/'S\b/g, "'s");

// ---------- Sherman & Kent: plain text; TOC lists the titles, body headings are ALL-CAPS lines ----------
// TOC titles whose heading is missing from the body text (verified by hand): split where the story begins.
const NOHEAD = { 'THE WONDERS OF THE DAY OF PENTECOST': /^On the Day of Pentecost, as they were all together/ };
function shermanKent() {
  const t = stripBoiler(readFileSync(join(raw, 'sk.txt'), 'utf8')).replace(/\r/g, '');
  // publisher's advertisement for other books trails the last story
  const adv = t.indexOf('Scribner Illustrated Classics for Younger Readers');
  const lines = (adv > 0 ? t.slice(0, adv) : t).split('\n');
  const ci = lines.findIndex((l) => l.trim() === 'CONTENTS');
  const ii = lines.findIndex((l, i) => i > ci && l.trim() === 'ILLUSTRATIONS');
  const toc = [];
  for (const l of lines.slice(ci + 1, ii)) {
    const m = l.match(/^\s{2}(\S.*?)\s{2,}\d+\s*$/);
    if (m) toc.push(m[1].trim());
  }
  // body starts at the first TOC title occurring as a standalone heading after the illustrations list
  let pos = ii; const hits = [];
  for (const title of toc) {
    let k = -1;
    for (let i = pos + 1; i < lines.length; i++) {
      if (lines[i].startsWith(' ') || (lines[i - 1] || '').trim() !== '' || lines[i].trim() === '') continue;
      if (norm(lines[i]) === norm(title) || jac(norm(lines[i]), norm(title)) >= 0.7) { k = i; break; } // TOC and body headings differ slightly in places
    }
    if (k < 0 && NOHEAD[norm(title)]) { // body omits this heading: split at the paragraph that opens it
      for (let i = pos + 1; i < lines.length; i++) if (NOHEAD[norm(title)].test(lines[i])) { k = i - 1; break; }
    }
    if (k < 0) throw new Error('heading not found: ' + title);
    hits.push(k); pos = k;
  }
  const stories = [];
  hits.forEach((h, n) => {
    let end = n + 1 < hits.length ? hits[n + 1] : lines.length;
    let block = lines.slice(h + 1, end).join('\n');
    block = block.replace(/\[Illustration[\s\S]*?\]\s*(?=\n\s*\n|$)/g, '');          // illustration captions
    block = block.replace(/\[Illustration:[^\]]*\]/g, '');
    const paras = block.split(/\n\s*\n/).map((q) => {
      const ls = q.split('\n').filter((l) => l.trim());
      // indented block = verse (psalms, songs): keep one line per verse line, joined with \n
      if (ls.length > 1 && ls.every((l) => /^\s{2,}/.test(l))) return ls.map(tidy).join('\n');
      return tidy(q);
    }).filter(Boolean)
      .filter((p) => !/^(THE (OLD|NEW) TESTAMENT|\* +\*)/.test(p) && !/^\[?Illustration/.test(p));
    stories.push({ title: titleCase(toc[n]), refs: [], body: paras });
  });
  return stories;
}

// ---------- Lathbury: HTML; <A NAME="chapNNNN"> anchors, titles from the TOC links ----------
async function lathbury() {
  const h = stripBoiler(readFileSync(join(raw, 'lb.htm'), 'latin1'));
  const titles = {};
  for (const m of h.matchAll(/<A HREF="#(chap\d+)">([\s\S]*?)<\/A>/gi)) titles[m[1]] = tidy(decode(m[2].replace(/<[^>]+>/g, '')));
  const anchors = [...h.matchAll(/<A NAME="(chap\d+)"><\/A>/gi)];
  const stories = [];
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i], id = a[1];
    if (!titles[id] || /^AN AFTERWORD/i.test(titles[id])) continue; // afterword is a note, not a story
    const seg = h.slice(a.index + a[0].length, i + 1 < anchors.length ? anchors[i + 1].index : h.length);
    const body = [];
    for (const m of seg.matchAll(/<P[^>]*>([\s\S]*?)<\/P>/gi)) {
      const p = tidy(decode(m[1].replace(/<BR[^>]*>/gi, ' ').replace(/<[^>]+>/g, '')));
      if (p) body.push(p);
    }
    const story = { title: titles[id], refs: [], body };
    const img = await heroImage(seg, 'https://www.gutenberg.org/files/25309/25309-h/'); // PD illustration, if any
    if (img) story.image = img;
    stories.push(story);
  }
  return stories;
}

const mods = [
  { id: 'kids-sherman-kent', name: 'Kids Bible — Sherman & Kent', author: 'Henry A. Sherman & Charles Foster Kent', year: '1922', stories: shermanKent() },
  { id: 'kids-lathbury', name: 'Kids Bible — Lathbury', author: 'Mary A. Lathbury', year: '1898', stories: await lathbury() },
];
for (const m of mods) {
  const out = { id: m.id, kind: 'story-collection', name: m.name, author: m.author, year: m.year, source: 'Project Gutenberg', verse: false, stories: m.stories };
  writeFileSync(join(root, 'modules', m.id + '.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(m.id, m.stories.length, 'stories');
}
