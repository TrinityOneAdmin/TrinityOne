// scripts/optimize-splash.mjs shrinks generated splash PNGs without changing their dimensions.
// Uses a synthetic 16-bit gradient (the generator's output shape) in a temp res dir; never touches android/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import sharp from 'sharp';

// sharp will not write a 16-bit RGB PNG, so build one by hand (the generator's output shape).
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(4), c = Buffer.alloc(4); o.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([o, b, c]); };
function png16(W, H, raw) {
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(H, 4); ih[8] = 16; ih[9] = 2;
  const rows = Buffer.alloc((W * 6 + 1) * H);
  for (let y = 0; y < H; y++) raw.copy(rows, y * (W * 6 + 1) + 1, y * W * 6, (y + 1) * W * 6);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(rows, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}
import { optimizeSplashes } from './optimize-splash.mjs';

test('a 16-bit splash is re-encoded smaller, same size, still a valid image; a second run is a no-op', async () => {
  const res = mkdtempSync(join(tmpdir(), 'trin-splash-opt-'));
  try {
    mkdirSync(join(res, 'drawable-port-xxxhdpi'));
    const W = 400, H = 600, px = Buffer.alloc(W * H * 3 * 2);
    for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) px.writeUInt16LE(40000 + ((i * 7 + c * 3000) % 20000), (i * 3 + c) * 2);
    const src = png16(W, H, px);
    const f = join(res, 'drawable-port-xxxhdpi', 'splash.png');
    writeFileSync(f, src);
    assert.equal((await sharp(src).metadata()).depth, 'ushort');
    const r = await optimizeSplashes(res);
    const after = readFileSync(f), m = await sharp(after).metadata();
    assert.equal(r.files, 1);
    assert.ok(after.length < src.length / 2, `${after.length} vs ${src.length}`);
    assert.deepEqual([m.width, m.height, m.depth], [W, H, 'uchar']);
    const again = await optimizeSplashes(res);
    assert.ok(again.after <= again.before);
  } finally { rmSync(res, { recursive: true, force: true }); }
});
