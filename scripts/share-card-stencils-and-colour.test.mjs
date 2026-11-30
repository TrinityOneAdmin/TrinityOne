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

// ── canvas: the real shareCardRender in headless Chromium ──
const CHROME = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => existsSync(p));
const CDP = 9698;   // unique across scripts/*.test.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
        // ink in the top-right block, where the motif is drawn, against the colour at that block's first pixel
        const d = x.getImageData(540, 10, 530, 440).data; const bg = [d[0], d[1], d[2]]; let ink = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 6) ink++;
        return { w: bmp.width, h: bmp.height, sig: Array.from(bytes.slice(0, 8)), corner: Array.from(x.getImageData(2, 2, 1, 1).data.slice(0, 3)), ink };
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
      if (sid === 'none') assert.equal(o.ink, 0, 'none draws no motif in the corner block');
      else assert.ok(o.ink > 300, `${sid}: the motif paints almost nothing in the top-right block (${o.ink})`);
    }
    assert.equal(out.dflt, out.explicitStars, 'no opts and stencil "stars" are the same picture');
    if (oldPng !== undefined) assert.equal(out.dflt, oldPng, 'the default card is pixel-identical to the card before stencils existed');
    assert.equal(out.deterministic, true, 'a stencil draws the same picture twice (no Math.random)');
    assert.equal(out.distinct, 11, 'eleven stencils, eleven different pictures');
    const near = (a, b, tol = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
    assert.ok(near(out.custom.corner, [0x1E, 0x5A, 0xA8]), 'custom colour corner ' + out.custom.corner);
    assert.ok(out.paper.ink > 50 && out.paper.ink < out.stencils.cross.ink, `a bordered card draws the motif fainter (${out.paper.ink} vs ${out.stencils.cross.ink})`);
    assert.deepEqual(out.noPath2D.sig, PNG, 'without Path2D the card is still a PNG');
    assert.equal(out.noPath2D.ink, 0, 'without Path2D no motif is drawn');
  });
