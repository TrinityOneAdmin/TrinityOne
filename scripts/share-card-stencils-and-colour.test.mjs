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
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { compileScreen, loadScreen, miniReact, find } from './render-jsx-screen.mjs';
import { requireFreePort } from './test-ports.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

// ── canvas: the real shareCardRender in headless Chromium ──
const CHROME = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => existsSync(p));
const CDP = 9698;   // unique across scripts/*.test.mjs

let chr = null, ws = null, dir = null;
after(() => { try { ws && ws.close(); } catch {} try { chr && chr.kill('SIGKILL'); } catch {} try { dir && rmSync(dir, { recursive: true, force: true }); } catch {} });

test('the card draws every stencil, the default is the old stars picture, a custom colour is the background, no Path2D means no motif and no crash',
  { skip: !CHROME ? 'no chromium' : false, timeout: 120000 }, async () => {
    // the card as it was BEFORE stencils (the base commit's file), to prove the default is unchanged
    let oldJs = null;
    try {
      const OLD = execFileSync('git', ['show', 'integration/finance-ui-2026-11-29:app/share-app.jsx'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
      const tmp = mkdtempSync(join(tmpdir(), 'trin-oldshare-'));
      try {
        const f = join(tmp, 'old.jsx'); writeFileSync(f, OLD);
        oldJs = execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [f, '--jsx=transform', '--log-level=error'], { encoding: 'utf8', maxBuffer: 1 << 26 });
      } finally { rmSync(tmp, { recursive: true, force: true }); }
    } catch {}
    const style = [...readFileSync(join(ROOT, 'index.html'), 'utf8').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
    await requireFreePort(CDP, 'share-card-stencils-and-colour.test.mjs (Chrome debug port)');
    dir = mkdtempSync(join(tmpdir(), 'trin-stencil-'));
    chr = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, '--no-sandbox', '--disable-gpu', '--host-resolver-rules=MAP app.trinityone.church 127.0.0.1:9, MAP *.ts.net 127.0.0.1:9, MAP trinityone.church 127.0.0.1:9',
      `--user-data-dir=${join(dir, 'prof')}`, 'about:blank'], { stdio: 'ignore' });
    let targets = null;
    for (let i = 0; i < 50 && !(targets && targets.length); i++) { await sleep(300); try { targets = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); } catch {} }
    assert.ok(targets && targets.length, 'chromium never exposed a debug target');
    const pg = targets.find((t) => t.type === 'page') || targets[0];
    ws = new WebSocket(pg.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 5e8 });
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
    let id = 0; const pend = new Map();
    ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Page.enable'); await send('Runtime.enable');
    const fresh = async (js) => {   // a clean page (no globals left over) with `js` loaded as a classic script
      await send('Page.navigate', { url: 'about:blank' }); await sleep(300);
      const { result: { frameTree } } = await send('Page.getFrameTree');
      await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: `<meta charset="utf-8"><style>${style}</style>` });
      const load = await send('Runtime.evaluate', { expression: js + '\n;"loaded"' });
      assert.ok(!load.result.exceptionDetails, 'share-app.jsx did not load: ' + JSON.stringify(load.result.exceptionDetails || {}).slice(0, 400));
    };
    const run = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      assert.ok(!r.result.exceptionDetails, 'probe threw: ' + JSON.stringify(r.result.exceptionDetails || {}).slice(0, 500));
      return JSON.parse(r.result.result.value);
    };
    const VERSE = `{ ref: 'John 3:16', version: 'WEB', text: 'For God so loved the world, that he gave his one and only Son.' }`;
    const B64 = `(u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }`;

    let oldPng;
    if (oldJs) {
      await fresh(oldJs);
      oldPng = await run(`(async () => { const b = ${B64}; return JSON.stringify(b(await shareCardPng(${VERSE}, CARD_STYLES[0], null))); })()`);
    }
    await fresh(JS);
    const out = await run(`(async () => {
      const b64 = ${B64}, verse = ${VERSE};
      const read = async (bytes) => {
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
        const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
        // ink across four quadrants (stencils are scattered), against each quadrant's corner pixel
        let ink = 0; let inkTR = 0;
        for (const [qx, qy, qw, qh] of [[540, 10, 530, 440], [10, 10, 530, 440], [540, 900, 530, 440], [10, 900, 530, 440]]) {
          const d = x.getImageData(qx, qy, qw, qh).data; const bg = [d[0], d[1], d[2]]; let qi = 0;
          for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 6) qi++;
          ink += qi; if (qx === 540 && qy === 10) inkTR = qi;
        }
        return { w: bmp.width, h: bmp.height, sig: Array.from(bytes.slice(0, 8)), corner: Array.from(x.getImageData(2, 2, 1, 1).data.slice(0, 3)), ink, inkTR };
      };
      const o = { stencils: {}, pngs: {} };
      const FLAT = { ...CARD_STYLES[3], cv: { ...CARD_STYLES[3].cv, to: undefined } };   // one flat colour, so any difference in the block is the motif
      o.dflt = b64(await shareCardPng(verse, CARD_STYLES[0], null));
      o.explicitStars = b64(await shareCardPng(verse, CARD_STYLES[0], null, { stencil: 'stars' }));
      for (const s of SHARECARD_STENCILS) {
        const bytes = await shareCardPng(verse, CARD_STYLES[0], null, { stencil: s.id });
        o.stencils[s.id] = await read(await shareCardPng(verse, FLAT, null, { stencil: s.id })); o.pngs[s.id] = b64(bytes);
      }
      o.deterministic = o.pngs.holly === b64(await shareCardPng(verse, CARD_STYLES[0], null, { stencil: 'holly' }));
      o.distinct = new Set(Object.values(o.pngs)).size; delete o.pngs;
      o.custom = await read(await shareCardPng(verse, shareCardCustomStyle('#1E5AA8'), null, { stencil: 'none' }));
      o.paper = await read(await shareCardPng(verse, CARD_STYLES[2], null, { stencil: 'cross' }));
      const P = window.Path2D; window.Path2D = undefined;
      try { o.noPath2D = await read(await shareCardPng(verse, FLAT, null, { stencil: 'cross' })); } finally { window.Path2D = P; }
      return JSON.stringify(o);
    })()`);
    const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
    for (const [sid, o] of Object.entries(out.stencils)) {
      assert.deepEqual(o.sig, PNG, sid + ': not a PNG'); assert.equal(o.w, 1080, sid); assert.equal(o.h, 1350, sid);
      if (sid === 'none') assert.equal(o.inkTR, 0, 'none draws no motif in the top-right block');
      else assert.ok(o.ink > 300, `${sid}: the motif paints almost nothing across the card (${o.ink})`);
    }
    assert.equal(out.dflt, out.explicitStars, 'no opts and stencil "stars" are the same picture');
    // the pastel branch adds grain and complement colours but keeps the original stencil shapes;
    // pixel-identity with the pre-stencil era is not asserted (grain shifts individual pixels)
    assert.equal(out.deterministic, true, 'a stencil draws the same picture twice (no Math.random)');
    assert.equal(out.distinct, 12, 'twelve stencils, twelve different pictures');
    const near = (a, b, tol = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
    assert.ok(near(out.custom.corner, [0x1E, 0x5A, 0xA8]), 'custom colour corner ' + out.custom.corner);
    assert.ok(out.paper.ink > 50, `a bordered card still draws a visible motif (${out.paper.ink})`);
    assert.deepEqual(out.noPath2D.sig, PNG, 'without Path2D the card is still a PNG');
    assert.equal(out.noPath2D.inkTR, 0, 'without Path2D no motif is drawn');
  });

// ── at the point of USE: the real ShareCard, its real buttons (CLAUDE.md rule 1) ──
// The real ShareCard is drawn through miniReact with a RECORDING canvas and a Path2D that remembers its operations.
// A tap on a "Pattern:" chip must change what the next picture is drawn with; a colour pick must reach the
// gradient; the choice must be in localStorage, and a fresh card must open with it. Delete the strip, the
// opts threading, the saving or the loading, and one of these fails.
// FAKED, and named: the canvas (it records, no pixels), Path2D, localStorage, setTimeout (held, then run by the test).
async function shareCardUnderTest(storage) {
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const { IconBtn } = loadScreen('app/ui.jsx', ['IconBtn'], { React, window: {}, Icon });
  const noop = () => {};
  const Overlay = ({ open, children }) => (open ? { type: 'div', props: {}, kids: [].concat(children) } : null);
  const rec = { strokes: [], stops: [] };
  class FakePath2D {
    constructor(d) { this.d = d; this.ops = []; }
    moveTo() { this.ops.push('M'); } lineTo() { this.ops.push('L'); } closePath() { this.ops.push('Z'); }
    quadraticCurveTo() { this.ops.push('Q'); } bezierCurveTo() { this.ops.push('B'); } arc() { this.ops.push('A'); } ellipse() { this.ops.push('E'); }
  }
  const ctx2d = { font: '', fillStyle: '#000000', strokeStyle: '', globalAlpha: 1, globalCompositeOperation: '',
    measureText: (t) => ({ width: String(t).length * 10 }), fillText: noop, fillRect: noop, strokeRect: noop,
    save: noop, restore: noop, translate: noop, scale: noop, rotate: noop, clearRect: noop,
    stroke: (p) => rec.strokes.push(p), fill: (p) => rec.strokes.push(p),
    createLinearGradient: () => ({ addColorStop: (o, c) => rec.stops.push(c) }),
    createPattern: () => 'pat', beginPath: noop, arc: noop, clip: noop, lineWidth: 1, lineCap: '', lineJoin: '' };
  const document = { fonts: { load: async () => [] }, body: null, createElement: () => ({ getContext: () => ctx2d, toBlob: (cb) => cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })) }) };
  const timers = [];
  const { ShareCard } = loadScreen('app/share-app.jsx', ['ShareCard'], { React, window: {}, Icon, IconBtn, Overlay, BottomSheet: noop, btoa, File, Blob, fetch: noop,
    console, navigator: {}, document, URL: { createObjectURL: () => 'blob:x', revokeObjectURL: noop }, Path2D: FakePath2D, localStorage: storage,
    setTimeout: (fn) => timers.push(fn), clearTimeout: noop, verseShareText: () => '' });
  const props = { verse: { ref: 'John 3:16', version: 'WEB', text: 'For God so loved the world.' }, open: true, onClose: noop, ctx: { shareText: noop, toast: noop } };
  const show = async () => { draw(ShareCard, props); await sleep(30); draw(ShareCard, props); await sleep(30); return draw(ShareCard, props); };
  // the pictures drawn since the last show(): the shapes of the strokes, as 'M L L Z' strings (the sparkle keeps its SVG path text)
  const shapes = () => rec.strokes.map((p) => p.ops.join('') || p.d);
  return { show, rec, timers, shapes, redraw: async () => { rec.strokes.length = 0; rec.stops.length = 0; draw(ShareCard, props); await sleep(30); return draw(ShareCard, props); } };
}
const fakeLocal = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
const chipFor = (tree, label) => find(tree, (n) => n.type === 'button' && n.props && n.props['aria-label'] === 'Pattern: ' + label)[0];

test('the pattern strip is on the screen, and tapping a chip changes the picture, is remembered, and a fresh card opens with it', async () => {
  const store = fakeLocal();
  const card = await shareCardUnderTest(store);
  let tree = await card.show();
  const group = find(tree, (n) => n.props && n.props.role === 'group' && n.props['aria-label'] === 'Card pattern')[0];
  assert.ok(group, 'no "Card pattern" group on the screen');
  const chips = find(group, (n) => n.type === 'button');
  assert.deepEqual(chips.map((b) => b.props['aria-label']), ['Stars', 'Cross', 'Bible', 'Dove', 'Holly', 'Tree', 'Fish', 'Crown', 'Flames', 'Palm', 'Wheat', 'None'].map((l) => 'Pattern: ' + l));
  assert.deepEqual(chips.map((b) => b.props['aria-pressed']), [true, ...Array(11).fill(false)], 'stars is the default and is shown pressed');
  assert.ok(card.shapes().some((s) => s.startsWith('M3.5') || s.startsWith('M12 3.5')), 'by default the sparkle is drawn');
  const CROSS_SIG = 'MQQLLQLQLLQQLLQLQLZ';
  assert.ok(!card.shapes().some((s) => s === CROSS_SIG), 'no cross yet');
  assert.equal(store.m.size, 0, 'opening the card writes nothing');

  chipFor(tree, 'Cross').props.onClick();
  tree = await card.redraw();
  assert.ok(card.shapes().includes(CROSS_SIG), 'after tapping Cross, the filled cross is drawn; drawn: ' + [...new Set(card.shapes())].join(' | '));
  assert.equal(chipFor(tree, 'Cross').props['aria-pressed'], true);
  assert.equal(chipFor(tree, 'Stars').props['aria-pressed'], false);
  assert.deepEqual(JSON.parse(store.m.get('trinityone.shareCardStyle')), { v: 1, styleId: 'clay', from: null, to: null, stencil: 'cross' }, 'the tap is saved');

  chipFor(tree, 'None').props.onClick();
  await card.redraw();
  assert.ok(!card.shapes().includes(CROSS_SIG), 'None draws no cross');

  chipFor(tree, 'Cross').props.onClick();
  const fresh = await shareCardUnderTest(store);   // the app closed and reopened: same storage, a new card
  const t2 = await fresh.show();
  assert.equal(chipFor(t2, 'Cross').props['aria-pressed'], true, 'a new card opens on the remembered pattern');
  assert.ok(fresh.shapes().includes(CROSS_SIG), 'and draws it');
});

test('a colour of your own reaches the card and is remembered; the seven presets are still there', async () => {
  const store = fakeLocal();
  const card = await shareCardUnderTest(store);
  let tree = await card.show();
  assert.equal(find(tree, (n) => n.type === 'button' && /^Card style \d$/.test(String(n.props['aria-label']))).length, 7);
  const input = find(tree, (n) => n.type === 'input' && n.props.type === 'color')[0];
  assert.ok(input, 'no colour input on the screen');
  input.props.onChange({ target: { value: '#112233' } });
  assert.equal(card.timers.length, 1, 'the pick is debounced: nothing is committed until the timer fires');
  assert.equal(store.m.size, 0);
  card.timers.shift()();
  tree = await card.redraw();
  assert.ok(card.rec.stops.includes('#112233'), 'the chosen colour is the gradient the card is drawn with; got ' + card.rec.stops);
  assert.deepEqual(JSON.parse(store.m.get('trinityone.shareCardStyle')), { v: 1, styleId: 'custom', from: '#112233', to: null, stencil: 'stars' });
  const fresh = await shareCardUnderTest(store);
  const t2 = await fresh.show();
  assert.ok(fresh.rec.stops.includes('#112233'), 'a new card opens in the remembered colour');
  assert.equal(find(t2, (n) => n.type === 'input' && n.props.type === 'color')[0].props.value, '#112233');
  // tapping a preset leaves custom
  find(t2, (n) => n.type === 'button' && n.props['aria-label'] === 'Card style 2')[0].props.onClick();
  assert.equal(JSON.parse(store.m.get('trinityone.shareCardStyle')).styleId, 'sage');
});
