// The sync pull proves a directory-resolved peer with src/relay-identity.src.js. If that file were left out of the shipped
// relay payload (e.g. a .gitattributes export-ignore), the proof would fail closed and the resolved-peer path would go inert.
// Run: node --test scripts/relay-identity-module-ships.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('src/relay-identity.src.js is in the git-archive payload the relay is built from', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const list = execFileSync('sh', ['-c', 'git archive --format=tar HEAD | tar -t'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n');
  assert.ok(list.includes('src/relay-identity.src.js'), 'src/relay-identity.src.js is not in `git archive HEAD`');
});
