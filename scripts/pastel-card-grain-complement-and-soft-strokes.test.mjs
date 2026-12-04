// PASTEL SHARE CARDS: GRAIN, COMPLEMENTARY STENCIL COLOUR, AND SOFT STROKES.
// Run: node --test scripts/pastel-card-grain-complement-and-soft-strokes.test.mjs
//
// Tests at the POINT OF USE (CLAUDE.md rule 1): if the grain, the complement colour, or the soft double-stroke
// is deleted from app/share-app.jsx, these tests fail — they do not match text; they run the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execSync } from 'node:child_process';

const ROOT = new URL('../', import.meta.url).pathname;
const src = execSync('cat app/share-app.jsx | node_modules/.bin/esbuild --jsx=transform --loader=jsx', { cwd: ROOT, encoding: 'utf8' });

function makeLib() {
  const sandbox = { window: {}, React: { useState() {}, useEffect() {}, useRef() {} }, document: {}, console, Path2D: function() { this._ops = []; },
    OffscreenCanvas: undefined };
  vm.createContext(sandbox);
  sandbox.Path2D.prototype.moveTo = function(x, y) { this._ops.push(['M', x, y]); };
  sandbox.Path2D.prototype.lineTo = function(x, y) { this._ops.push(['L', x, y]); };
  sandbox.Path2D.prototype.closePath = function() { this._ops.push(['Z']); };
  sandbox.Path2D.prototype.arc = function() {};
  sandbox.Path2D.prototype.quadraticCurveTo = function() {};
  sandbox.Path2D.prototype.bezierCurveTo = function() {};
  sandbox.Path2D.prototype.ellipse = function() {};
  return vm.runInContext(src + '\n;({ shareCardHexToHsl, shareCardHslToHex, shareCardComplement, shareCardCustomStyle,' +
    ' shareCardGrain, shareCardDrawCross, shareCardDrawStars, CARD_STYLES, SHARECARD_STENCILS })', sandbox);
}

test('shareCardComplement: produces a muted, shifted hue that is visually distinct from the input', () => {
  const lib = makeLib();
  const cases = [
    ['#C25A38', 'clay'],
    ['#6BA17C', 'sage-ish'],
    ['#112233', 'very dark'],
    ['#FFEE00', 'bright yellow'],
    ['#FFFFFF', 'white'],
    ['#000000', 'black'],
    ['#808080', 'mid-grey'],
  ];
  for (const [hex, label] of cases) {
    const comp = lib.shareCardComplement(hex);
    assert.match(comp, /^#[0-9a-f]{6}$/, `${label}: complement is a valid hex`);
    // achromatic colours (greys) may complement to themselves — the hue rotation has no effect when saturation is 0
    const [, srcSat] = lib.shareCardHexToHsl(hex);
    if (srcSat > 0.05) assert.notEqual(comp, hex.toLowerCase(), `${label}: complement differs from input`);
    const [, s, l] = lib.shareCardHexToHsl(comp);
    assert.ok(s <= 0.46, `${label}: complement saturation is muted (${s.toFixed(3)})`);
    assert.ok(l >= 0.34 && l <= 0.66, `${label}: complement lightness is mid-range (${l.toFixed(3)})`);
  }
});

test('shareCardHexToHsl round-trips: hex -> HSL -> hex is the same colour', () => {
  const lib = makeLib();
  for (const hex of ['#c25a38', '#6ba17c', '#2a2218', '#f0e8dd', '#c8b8d0', '#e8d0a0', '#000000', '#ffffff']) {
    const [h, s, l] = lib.shareCardHexToHsl(hex);
    const back = lib.shareCardHslToHex(h, s, l);
    assert.equal(back, hex, `round-trip ${hex} -> (${h.toFixed(1)}, ${s.toFixed(3)}, ${l.toFixed(3)}) -> ${back}`);
  }
});

test('shareCardCustomStyle: the stencil mark is the complement of the chosen colour, not the text colour', () => {
  const lib = makeLib();
  const st = lib.shareCardCustomStyle('#C25A38');
  const comp = lib.shareCardComplement('#c25a38');
  assert.equal(st.cv.mark[0], comp, 'the mark (stencil) colour is the complement');
  assert.notEqual(st.cv.mark[0], st.cv.fg[0], 'the mark is NOT the same as the text colour');
  assert.ok(st.cv.grain, 'custom style has grain');
  assert.equal(st.cv.soft, true, 'custom style has soft strokes');
});

test('the three new pastel presets exist and each has grain and soft strokes', () => {
  const lib = makeLib();
  for (const id of ['cream', 'lavender', 'honey']) {
    const st = lib.CARD_STYLES.find(s => s.id === id);
    assert.ok(st, `preset ${id} exists in CARD_STYLES`);
    assert.ok(st.cv.grain, `${id} has a grain config`);
    assert.equal(st.cv.grain.length, 2, `${id} grain is [color, alpha]`);
    assert.ok(st.cv.grain[1] > 0 && st.cv.grain[1] < 0.1, `${id} grain alpha is subtle (${st.cv.grain[1]})`);
    assert.equal(st.cv.soft, true, `${id} has soft strokes`);
  }
});

test('the four original presets are unchanged: no grain, no soft flag', () => {
  const lib = makeLib();
  for (const id of ['clay', 'sage', 'paper', 'night']) {
    const st = lib.CARD_STYLES.find(s => s.id === id);
    assert.ok(st, `preset ${id} still exists`);
    assert.ok(!st.cv.grain, `${id} has no grain (unchanged)`);
    assert.ok(!st.cv.soft, `${id} has no soft flag (unchanged)`);
  }
});

test('shareCardGrain: draws nothing when alpha is 0 or falsy; does not throw without OffscreenCanvas', () => {
  const lib = makeLib();
  let fillRectCalls = 0;
  const fakeCx = {
    save() {}, restore() {}, globalAlpha: 1,
    fillStyle: '', fillRect() { fillRectCalls++; },
    createPattern() { return 'pat'; },
  };
  lib.shareCardGrain(fakeCx, 1080, 1350, '#000', 0);
  assert.equal(fillRectCalls, 0, 'alpha=0: nothing drawn');
  lib.shareCardGrain(fakeCx, 1080, 1350, '#000', null);
  assert.equal(fillRectCalls, 0, 'alpha=null: nothing drawn');
});

test('soft strokes: a stencil draws MORE strokes when soft=true (the double-stroke offset)', () => {
  const lib = makeLib();
  let strokeCalls = 0;
  const fakeCx = {
    save() {}, restore() {}, stroke() { strokeCalls++; },
    globalAlpha: 1, strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '',
    translate() {}, scale() {}, rotate() {},
  };
  strokeCalls = 0;
  lib.shareCardDrawCross(fakeCx, 1080, 1350, '#fff', 0.14, null, false);
  const withoutSoft = strokeCalls;
  strokeCalls = 0;
  lib.shareCardDrawCross(fakeCx, 1080, 1350, '#fff', 0.14, null, true);
  const withSoft = strokeCalls;
  assert.ok(withSoft > withoutSoft, `soft=true draws more strokes (${withSoft} vs ${withoutSoft})`);
});
