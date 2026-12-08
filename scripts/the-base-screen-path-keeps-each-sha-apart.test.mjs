// baseScreenPath(rel, sha) writes `git show sha:rel` to a temp file. The temp name used to come from the path alone, so asking for the same file at
// two commits overwrote the first with the second and a guard written against 1de16e6f silently compared against 7e89ffc6.
// Run: node --test scripts/the-base-screen-path-keeps-each-sha-apart.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { baseScreenPath, cleanupBase, ROOT, BASE_SHA } from './desktop-space-harness.mjs';
after(cleanupBase);
const REL = 'app/screens-today.jsx', OLD = '1de16e6f', NEW = '7e89ffc6';
const git = (sha) => execFileSync('git', ['show', `${sha}:${REL}`], { cwd: ROOT, maxBuffer: 1 << 26 }).toString();

test('two shas of one file get two different paths, each holding its own commit\'s text', () => {
  const a = baseScreenPath(REL, OLD), b = baseScreenPath(REL, NEW);
  assert.notEqual(a, b, 'the two shas share one temp file: the second overwrites the first');
  // read the FIRST path AFTER the second was written: this is what the old code got wrong
  assert.equal(readFileSync(ROOT + a, 'utf8'), git(OLD), 'the first path no longer holds its own commit');
  assert.equal(readFileSync(ROOT + b, 'utf8'), git(NEW));
  assert.notEqual(git(OLD), git(NEW), 'the two commits do not differ for this file (git diff says they do): the check proves nothing');
});

test('with no sha the base is the harness\'s BASE_SHA, so the existing guards keep their base', () => {
  assert.equal(BASE_SHA, OLD);
  assert.equal(readFileSync(ROOT + baseScreenPath(REL), 'utf8'), git(OLD));
});
