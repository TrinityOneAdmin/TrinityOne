#!/usr/bin/env node
// Re-encode the GENERATED Android splash PNGs (android/app/src/main/res/drawable*/splash.png, produced by
// `@capacitor/assets generate`, gitignored) as 8-bit RGB(A) at max deflate effort. The generator writes them
// 16-bit and barely compressed: ~5.9 MB across 11 files, 1.17 MB for xxxhdpi alone; the same pixels as 8-bit
// (all an Android display shows) are ~50 KB. Dimensions are unchanged; a file is replaced only if the new
// encoding is smaller AND decodes to the same width/height. Idempotent. No palette / no quantization.
// Usage: node scripts/optimize-splash.mjs [resDir]   (default android/app/src/main/res)
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

export async function optimizeSplashes(resDir) {
  const out = { files: 0, before: 0, after: 0 };
  if (!existsSync(resDir)) return out;
  for (const d of readdirSync(resDir)) {
    if (!d.startsWith('drawable')) continue;
    const f = join(resDir, d, 'splash.png');
    if (!existsSync(f)) continue;
    const old = readFileSync(f), m = await sharp(old).metadata();
    const neu = await sharp(old).png({ compressionLevel: 9, effort: 10, adaptiveFiltering: true }).toBuffer();
    const m2 = await sharp(neu).metadata();
    out.files++; out.before += old.length;
    if (neu.length < old.length && m2.width === m.width && m2.height === m.height) { writeFileSync(f, neu); out.after += neu.length; }
    else out.after += old.length;
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const res = resolve(process.argv[2] || join(fileURLToPath(new URL('..', import.meta.url)), 'android/app/src/main/res'));
  const r = await optimizeSplashes(res);
  console.log(`optimize-splash: ${r.files} splash PNGs, ${r.before} -> ${r.after} bytes`);
}
