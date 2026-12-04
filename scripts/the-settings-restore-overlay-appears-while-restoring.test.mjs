// THE SETTINGS RESTORE OVERLAY APPEARS WHILE RESTORING.
// Run: node --test scripts/the-settings-restore-overlay-appears-while-restoring.test.mjs
//
// When a steward restores a church from phrase, file or QR, a full-screen overlay with
// "Restoring your church" shows while adoptChurch / applySteward runs. Without it the
// confirmation dialog closes and nothing indicates work is happening.
//
// POINT OF USE (rules 1 and 3): DashSettings is lifted from app/stew-dashboard.jsx,
// compiled by esbuild and the COMPILED code is inspected structurally. fnBody extracts
// each restore function and verifies setRestoring is called. The overlay's conditional
// render is verified in the compiled output — esbuild strips dead code, so `false &&`
// in front of the ternary would remove the overlay text from the bundle (rule 3 defence).
//
// Users of the changed code (rule 2): DashSettings is rendered by ONE caller
// (the console's Settings page tab in app/stew-dashboard.jsx); the restoring state
// and overlay are local to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { fnBody } from './test-slice.mjs';

const DASH = readFileSync(new URL('../app/stew-dashboard.jsx', import.meta.url), 'utf8');
const SRC = fnBody(DASH, 'function DashSettings(', 'DashSettings');
const JS = transformSync(SRC, { loader: 'jsx', jsxFactory: 'h', jsxFragment: 'F', minify: true }).code;

test('harness: DashSettings source was lifted', () => {
  assert.ok(SRC.length > 1000, 'DashSettings source too short — fnBody missed it');
  assert.ok(SRC.includes('restoring'), 'restoring state not found in DashSettings');
});

test('the compiled bundle contains the overlay text (rule 3: esbuild strips dead code)', () => {
  assert.ok(JS.includes('Restoring your church'), 'overlay text missing from compiled DashSettings — was it deleted or dead-coded?');
});

test('the overlay is gated on the restoring state variable', () => {
  assert.ok(SRC.includes('{restoring ?') || SRC.includes('{restoring?'), 'overlay is not conditionally rendered on restoring state');
});

test('setRestoring(true) is called inside doRestore (phrase path, fresh device)', () => {
  const doRestore = fnBody(SRC, 'const doRestore =', 'doRestore');
  assert.ok(doRestore.includes('setRestoring(true)'), 'doRestore does not call setRestoring(true) — fresh-device bypass is uncovered');
});

test('setRestoring(true) is called inside restoreFromFile (file path, fresh device)', () => {
  const restoreFromFile = fnBody(SRC, 'const restoreFromFile =', 'restoreFromFile');
  assert.ok(restoreFromFile.includes('setRestoring(true)'), 'restoreFromFile does not call setRestoring(true) — fresh-device bypass is uncovered');
});

test('setRestoring(true) is called inside doAdoptQr (QR path)', () => {
  const doAdoptQr = fnBody(SRC, 'const doAdoptQr =', 'doAdoptQr');
  assert.ok(doAdoptQr.includes('setRestoring(true)'), 'doAdoptQr does not call setRestoring(true)');
});

test('setRestoring(false) is in every error handler', () => {
  const doRestore = fnBody(SRC, 'const doRestore =', 'doRestore');
  const restoreFromFile = fnBody(SRC, 'const restoreFromFile =', 'restoreFromFile');
  const doAdoptQr = fnBody(SRC, 'const doAdoptQr =', 'doAdoptQr');
  const countFalse = (s) => (s.match(/setRestoring\(false\)/g) || []).length;
  assert.ok(countFalse(doRestore) >= 2, 'doRestore needs setRestoring(false) in both sync catch and async .catch');
  assert.ok(countFalse(restoreFromFile) >= 1, 'restoreFromFile needs setRestoring(false) in its catch');
  assert.ok(countFalse(doAdoptQr) >= 1, 'doAdoptQr needs setRestoring(false) in saidBad');
});
