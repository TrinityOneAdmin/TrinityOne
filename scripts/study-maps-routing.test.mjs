// A HOSTED study-notes MAP MODULE INSTALLS AS A COMMENTARY — AND STAYS ONE ACROSS A REBOOT.
// Run: node --test scripts/study-maps-routing.test.mjs
//
// A "Bible Maps" catalogue module is a study-notes JSON (kind:"study-notes") carrying per-verse map images. It
// must ride the COMMENTARY machinery, not the dictionary one. A JSON module is kind-routed at FOUR independent
// sites, and a miss at any one silently mis-files the module:
//   · loadModuleBytes (file-import)      — covered by study-notes-images.test.mjs (installFromBytes)
//   · installModule   (hosted/catalogue) — M1 here: the format:"JSON" kind-chain had NO study-notes branch, so a
//                                           hosted map module fell through to loadDictJSON and parsed as a dict.
//   · restoreInstalled(boot reload)      — M2 here: the boot kind-chain also had none, so even after a correct
//                                           first install the module reloaded as a JUNK DICTIONARY on the NEXT
//                                           launch and the maps vanished from the Study panel. (Same bug the
//                                           story-collection case at engine.js:~1442 was once added to fix.)
//   · detectModule    (file peek)        — covered by study-notes-images.test.mjs.
// catOf must also map kind "study-notes" -> "commentaries" (M1 asserts it lists as a commentary, not a Bible).
//
// Drives the REAL engine.js in the shipped harness: installModule/restoreInstalled over a mocked hosted fetch +
// IndexedDB/localStorage; a reboot is a fresh engine over the SAME stored state. No app/*.jsx text match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { phone, readyPhone, enc, sha, ROOT } from './install-bible-harness.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const ACTS = 44;
const mapsBytes = () => enc(JSON.stringify({
  id: 'study-maps', kind: 'study-notes', name: 'Bible Maps', license: 'PD test',
  entries: [{ book: ACTS, chap: 13, v: 1, vTo: 3, html: 'Paul and Barnabas are set apart at Antioch.', image: { src: PNG, alt: 'a map' } }],
}));
const URL_ = 'modules/study-maps.json';
const mapBlock = (B) => (B.getCommentary(ACTS, 13) || []).find(x => x.name && x.name.startsWith('Bible Maps'));
const item = async (bytes) => ({ url: URL_, id: 'study-maps', abbr: 'MAPS', name: 'Bible Maps', kind: 'study-notes', format: 'JSON', sha256: await sha(bytes) });

test('M1 (E1/E2) — a hosted study-notes map module installs via installModule as a COMMENTARY, not a dict/Bible', async () => {
  const bytes = mapsBytes();
  const p = await readyPhone({ hosted: { [URL_]: bytes } });
  await p.Bible.installModule(await item(bytes));
  const b = mapBlock(p.Bible);
  assert.ok(b, 'maps module absent from getCommentary — it did not install through the commentary path');
  assert.ok(b.rows[0].image && b.rows[0].image.src === PNG, 'the validated map image did not reach the Study-panel data');
  assert.ok(p.Bible.commentaryList().some(c => c.name && c.name.startsWith('Bible Maps')), 'not listed as a commentary (catOf/E2)');
  assert.ok(!p.Bible.versions().some(v => v.name && v.name.startsWith('Bible Maps')), 'wrongly registered as a Bible version');
});

test('M2 (E4) — the map module survives a reboot: restoreInstalled re-files it as a commentary, maps intact', async () => {
  const bytes = mapsBytes();
  const p1 = await readyPhone({ hosted: { [URL_]: bytes } });
  await p1.Bible.installModule(await item(bytes));
  assert.ok(mapBlock(p1.Bible), 'precondition: installed on first boot');
  // relaunch: a fresh engine over the SAME persisted state (localStorage install record + cached bytes)
  const p2 = phone({ state: p1.state, hosted: { [URL_]: bytes } });
  await p2.boot();
  const b = mapBlock(p2.Bible);
  assert.ok(b, 'after reboot the maps vanished from the Study panel (reloaded as a non-commentary)');
  assert.ok(b.rows[0].image && b.rows[0].image.src === PNG, 'after reboot the map image is gone');
  assert.ok(p2.Bible.commentaryList().some(c => c.name && c.name.startsWith('Bible Maps')), 'after reboot it is no longer a commentary');
});

test('M3 — a tampered hosted module (sha mismatch) is refused, so no mis-pinned map reaches the panel', async () => {
  const bytes = mapsBytes();
  const p = await readyPhone({ hosted: { [URL_]: bytes } });
  const bad = await item(bytes); bad.sha256 = '0'.repeat(64);
  await assert.rejects(() => p.Bible.installModule(bad), 'a wrong pin must throw');
  assert.ok(!mapBlock(p.Bible), 'a refused module must not appear in the Study panel');
});

test('M4 — the SHIPPED modules/study-maps.json: every map reaches the Study panel on its chapter, validated', async () => {
  // Drives the real file on disk through the real engine. Each entry's map must arrive as a validated data:
  // image on its own book+chapter, and all under one MacCoun credit. Deleting a map, or breaking its data URI,
  // turns this red — the point-of-use gate the device proof cannot automate for the <img> render itself.
  const mod = JSON.parse(readFileSync(ROOT + 'modules/study-maps.json', 'utf8'));
  assert.equal(mod.kind, 'study-notes'); assert.ok(mod.entries.length >= 12, 'expected >=12 maps');
  assert.ok(/MacCoun/.test(mod.license), 'single MacCoun credit line present');
  const p = await readyPhone();
  const r = await p.Bible.installFromBytes(Buffer.from(JSON.stringify(mod), 'utf8'), 'study-maps.json');
  assert.equal(r.ok, true); assert.equal(r.kind, 'comment', 'ships as a commentary');
  let shown = 0;
  for (const e of mod.entries) {
    const blk = (p.Bible.getCommentary(e.book, e.chap) || []).find(x => x.name && x.name.startsWith('Bible Maps'));
    assert.ok(blk, `no Bible Maps block on book ${e.book} ch ${e.chap}`);
    const row = blk.rows.find(rr => rr.image && rr.image.src);
    assert.ok(row, `the map image did not validate on book ${e.book} ch ${e.chap}`);
    assert.match(row.image.src, /^data:image\/webp;/, 'map is a webp data: URI');
    assert.ok(row.image.alt && row.image.alt.length > 3, 'map has descriptive alt');
    shown++;
  }
  assert.ok(shown >= 12, `only ${shown} maps reached the panel`);
});
