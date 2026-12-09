// Shared helper for building illustrated story collections from public-domain Project Gutenberg editions.
// Every collection MUST encode its hero images through here so they all match the shape the engine's
// Bible.storyImage() accessor validates and renders: a grayscale webp data: URI (raster only — never svg),
// which gives the "data: => no network fetch => no beacon" guarantee sanitizeHtml relies on.
//
// Usage from a per-title build script:
//   import { pgImage } from './_story-image-lib.mjs';
//   const image = await pgImage('images/i_001.jpg', 'https://www.gutenberg.org/files/39431/39431-h/', rawImgDir, 'a caption');
//   if (image) story.image = image;   // { src: 'data:image/webp;base64,...', alt: 'a caption' } or null
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import sharp from 'sharp';

// Size is NOT a concern for this product (owner, 2026-12-09), so we favour legibility: 480px wide, q62.
// Grayscale because these are old line/tone engravings and it roughly halves the bytes with no visible loss.
const WIDTH = 480, QUALITY = 62;

export async function fetchToFile(url, file) {
  if (existsSync(file)) return true;
  try { const r = await fetch(url); if (!r.ok) return false; writeFileSync(file, Buffer.from(await r.arrayBuffer())); return true; }
  catch (e) { return false; }
}

// Downscale a LOCAL raster file to a grayscale webp data: URI + alt. Returns null on any failure.
export async function toStoryImage(file, alt) {
  try {
    const buf = await sharp(file).resize({ width: WIDTH, withoutEnlargement: true }).grayscale().webp({ quality: QUALITY }).toBuffer();
    return { src: 'data:image/webp;base64,' + buf.toString('base64'), alt: String(alt == null ? '' : alt) };
  } catch (e) { return null; }
}

// Fetch a PG illustration (relSrc like "images/i_001.jpg", relative to baseUrl) into rawImgDir, then encode it.
// RASTER ONLY — a .svg is rejected here (defence in depth; the accessor rejects it again at read time).
export async function pgImage(relSrc, baseUrl, rawImgDir, alt) {
  if (!relSrc || !/\.(jpe?g|png|gif)$/i.test(relSrc)) return null;
  mkdirSync(rawImgDir, { recursive: true });
  const file = join(rawImgDir, basename(relSrc));
  if (!(await fetchToFile(baseUrl + relSrc, file))) return null;
  return toStoryImage(file, alt);
}

// Write a finished collection to modules/<id>.json in the given repo root. stories: [{title, body:[...], refs:[], image?}]
export function writeCollection(root, meta, stories) {
  const out = {
    id: meta.id, kind: 'story-collection', name: meta.name, author: meta.author || '',
    year: meta.year || '', source: meta.source || 'Project Gutenberg', verse: false, stories,
  };
  const path = join(root, 'modules', meta.id + '.json');
  writeFileSync(path, JSON.stringify(out, null, 2) + '\n');
  const withImg = stories.filter((s) => s.image && s.image.src).length;
  return { path, stories: stories.length, illustrated: withImg };
}
