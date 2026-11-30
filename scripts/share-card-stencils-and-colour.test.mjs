// SHARE-AS-IMAGE CARD: SELECTABLE STENCILS AND A COLOUR OF THE MEMBER'S OWN.
// Run: node --test scripts/share-card-stencils-and-colour.test.mjs
//
// The real app/share-app.jsx is compiled (esbuild --jsx=transform, as sync-web.sh does) and RUN — in a bare node
// vm for the pure helpers, in headless Chromium for the canvas. Nothing is re-typed here and nothing asserts by
// matching text in the .jsx (CLAUDE.md rule 3).
// NOT PROVED HERE: how the stencils LOOK (a device/eyes check), and the strip's layout on a phone.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { compileScreen } from './render-jsx-screen.mjs';
import { requireFreePort } from './test-ports.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const JS = compileScreen('app/share-app.jsx');

// ── pure: the file's own helpers, run in a vm with just enough around them to load ──
const lib = (() => {
  const sandbox = { window: {}, React: { useState() {}, useEffect() {}, useRef() {} }, document: {}, console };
  vm.createContext(sandbox);
  return vm.runInContext(JS + '\n;({ shareCardCustomStyle, shareCardLoadPref, shareCardSavePref, shareCardNormPref, shareCardStyleOf, SHARECARD_STENCILS, SHARECARD_PREF_KEY, CARD_STYLES })', sandbox);
})();
const fakeStorage = (init) => { const m = new Map(Object.entries(init || {})); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

test('shareCardCustomStyle: white words on dark, dark words on light, the better contrast on mid-grey, clay on a bad hex', () => {
  const S = lib.shareCardCustomStyle;
  assert.equal(S('#102030').cv.fg[0], '#ffffff');
  assert.equal(S('#FFF4D0').cv.fg[0], '#221C16');
  assert.equal(S('#808080', '#808080').cv.fg[0], '#221C16', 'mid-grey: the dark words have the better contrast (4.3 vs 3.9)');
  assert.equal(S('#102030').cv.from[0], '#102030');
  assert.equal(S('#102030', '#000000').cv.to[0], '#000000');
  assert.match(S('#C25A38').cv.to[0], /^#[0-9a-f]{6}$/, 'a missing second colour is made, 18% darker');
  assert.equal(S('#C25A38').cv.to[0], '#9f4a2e');
  for (const bad of ['red', '#12', '#12345g', '', null, undefined, 42, '#1234567']) assert.equal(S(bad), lib.CARD_STYLES[0], 'bad hex ' + String(bad));
  assert.equal(S('#102030', 'nope').cv.to[0], '#0d1a27', 'a bad second colour falls back to the darker one');
});

test('the remembered choice: round trip, corrupt JSON and unknown ids fall back to the defaults, a broken store never throws', () => {
  const loadPref = (st) => JSON.parse(JSON.stringify(lib.shareCardLoadPref(st)));   // out of the vm's realm, so deepEqual compares plain objects
  const K = lib.SHARECARD_PREF_KEY, D = { styleId: 'clay', custom: null, stencil: 'stars' };
  const st = fakeStorage();
  assert.deepEqual(loadPref(st), D, 'nothing stored: defaults');
  lib.shareCardSavePref(st, { styleId: 'sage', custom: null, stencil: 'cross' });
  assert.deepEqual(JSON.parse(st.m.get(K)), { v: 1, styleId: 'sage', from: null, to: null, stencil: 'cross' });
  assert.deepEqual(loadPref(st), { styleId: 'sage', custom: null, stencil: 'cross' });
  lib.shareCardSavePref(st, { styleId: 'custom', custom: { from: '#AABBCC', to: null }, stencil: 'fish' });
  assert.deepEqual(loadPref(st), { styleId: 'custom', custom: { from: '#aabbcc', to: null }, stencil: 'fish' });
  assert.deepEqual(loadPref(fakeStorage({ [K]: '{not json' })), D, 'corrupt JSON');
  assert.deepEqual(loadPref(fakeStorage({ [K]: JSON.stringify({ v: 1, styleId: 'neon', stencil: 'unicorn' }) })), D, 'unknown ids');
  assert.deepEqual(loadPref(fakeStorage({ [K]: JSON.stringify({ v: 1, styleId: 'paper', stencil: 'unicorn' }) })), { styleId: 'paper', custom: null, stencil: 'stars' }, 'one good id survives');
  assert.deepEqual(loadPref(fakeStorage({ [K]: JSON.stringify({ v: 1, styleId: 'custom', from: 'red', stencil: 'tree' }) })), { ...D, stencil: 'tree' }, 'custom with a bad colour');
  assert.deepEqual(loadPref(fakeStorage({ [K]: JSON.stringify({ v: 2, styleId: 'sage' }) })), D, 'a version we do not know');
  const boom = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.deepEqual(loadPref(boom), D);
  assert.equal(lib.shareCardSavePref(boom, D), false);
  assert.deepEqual(loadPref(null), D);
});

test('the stencil registry: unique ids and labels, stars first (the default), none exists, every other draw is a function', () => {
  const R = lib.SHARECARD_STENCILS;
  assert.equal(R[0].id, 'stars');
  assert.equal(new Set(R.map((s) => s.id)).size, R.length);
  assert.equal(new Set(R.map((s) => s.label)).size, R.length);
  const none = R.find((s) => s.id === 'none');
  assert.ok(none && none.draw === null);
  for (const s of R) { assert.ok(s.label); if (s.id !== 'none') assert.equal(typeof s.draw, 'function', s.id); }
});
