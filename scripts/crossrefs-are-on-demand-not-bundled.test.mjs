// The four OPTIONAL cross-reference sets are not bundled into the APK; they must stay installable on demand.
// Runs the REAL scripts/sync-web.sh in a throwaway root (no android/, so `cap sync` is skipped) and checks
// its output + catalog.json (data, not app/*.jsx).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, copyFileSync, cpSync, readdirSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OPTIONAL = ['crossrefs-naves.json', 'crossrefs-commentaries.json', 'crossrefs-geneva.json', 'crossrefs-douayrheims.json'];
let root, mods;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'trin-xref-'));
  for (const n of readdirSync(REPO)) {
    if (['scripts', 'www', 'android', 'ios', '.git'].includes(n)) continue;
    // sync-web.sh transpiles app/ IN PLACE and deletes the .jsx, and `cp -r` of a symlink copies the link —
    // so the directories it rewrites must be real copies, never links into the repo.
    if (['app', 'vendor', 'icons'].includes(n)) cpSync(join(REPO, n), join(root, n), { recursive: true });
    else symlinkSync(join(REPO, n), join(root, n));
  }
  mkdirSync(join(root, 'scripts'));
  copyFileSync(join(REPO, 'scripts/sync-web.sh'), join(root, 'scripts/sync-web.sh'));
  const r = spawnSync('bash', [join(root, 'scripts/sync-web.sh')], { encoding: 'utf8' });
  assert.equal(r.status, 0, 'sync-web.sh failed: ' + r.stderr.slice(-500));
  mods = readdirSync(join(root, 'www/modules'));
});
after(() => { if (root) rmSync(root, { recursive: true, force: true }); });

test('the four optional crossref files are not in the bundled modules dir', () => {
  for (const f of OPTIONAL) assert.ok(!mods.includes(f), f + ' is still bundled');
});

test('the offline Bible and the Geneva commentary are still bundled', () => {
  assert.ok(mods.includes('engbsb.zip'));
  assert.ok(mods.includes('geneva-notes.cmt.mybible.zip'));
});

test('each optional crossref stays installable: catalog entry with a url and kind crossref', () => {
  const cat = JSON.parse(readFileSync(join(root, 'www/catalog.json'), 'utf8'));
  const all = [];
  (function walk(n) { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') { if (n.id) all.push(n); Object.values(n).forEach(walk); } })(cat);
  for (const f of OPTIONAL) {
    const id = f.replace(/\.json$/, '');
    const e = all.find(x => x && x.id === id);
    assert.ok(e, id + ' missing from catalog.json');
    assert.equal(e.kind, 'crossref');
    assert.ok(typeof e.url === 'string' && e.url.length > 0, id + ' has no url');
  }
});
