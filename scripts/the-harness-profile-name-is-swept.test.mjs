// The desktop-space harness names its chromium profile dirs trin-dsa-chr-XXXX so scripts/sweep-chromium-tmp.mjs (which run-tests.mjs runs before every
// suite) can reclaim the 171MB snap-private copy each browser run leaves. This runs the sweep's REAL pattern list (sliced out of the script and evaluated),
// against the real prefix the harness uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('sweep-chromium-tmp.mjs matches the harness profile prefix (trin-dsa-chr-) and would NOT match the old one (trin-dsa-)', () => {
  const sweep = readFileSync(new URL('./sweep-chromium-tmp.mjs', import.meta.url), 'utf8');
  const m = /const PATTERNS = (\[[^\n]*\]);/.exec(sweep);
  assert.ok(m, 'could not find the PATTERNS list in the sweep script');
  const PATTERNS = new Function('return ' + m[1])();
  const swept = (n) => PATTERNS.some(re => re.test(n));
  assert.equal(swept('trin-dsa-chr-Ab12Cd'), true, 'the harness prefix is not swept');
  assert.equal(swept('trin-dsa-Ab12Cd'), false, 'control: the old prefix would have been swept, so this test proves nothing');
  const h = readFileSync(new URL('./desktop-space-harness.mjs', import.meta.url), 'utf8');
  // every temp dir the harness makes that holds a CHROMIUM profile (the app browser's `prof` and the screen-render browser's `dir`, which holds .../prof)
  const prefixes = [/prof = mkdtempSync\(join\(tmpdir\(\), '(trin-[a-z-]*)'\)\)/, /const dir = mkdtempSync\(join\(tmpdir\(\), '(trin-[a-z-]*)'\)\)/].map(re => { const x = re.exec(h); assert.ok(x, 'could not find a browser profile dir in the harness: ' + re); return x[1]; });
  for (const prefix of prefixes) assert.equal(swept(prefix + 'Ab12Cd'), true, 'the prefix the harness really uses (' + prefix + ') is not swept');
});
