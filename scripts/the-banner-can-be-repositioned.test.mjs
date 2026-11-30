// THE CHURCH BANNER CAN BE REPOSITIONED AFTER UPLOAD (owner 2026-11-30): a "Reposition" button in the branding
// panel re-opens ImageCropModal on the SAVED banner (data URI) so pan/zoom can be adjusted without re-uploading.
//   Run: node --test scripts/the-banner-can-be-repositioned.test.mjs
//
// POINT OF USE (CLAUDE.md rule 1): the real DashBrandingPanel and the real ImageCropModal are sliced from
// app/stew-dashboard.jsx, compiled with the packaged build's esbuild and run through the miniature React.
// Rule 3: nothing here matches text in app/*.jsx. Delete the button, the `src` prop pass-through or the
// src branch in the modal's load effect and a test below goes red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fnBody } from './test-slice.mjs';
import { miniReact, find, button } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const STEW = readFileSync(join(ROOT, 'app/stew-dashboard.jsx'), 'utf8');
const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };

async function loadMany(anchors, globals) {
  const names = anchors.map(a => a.name);
  const src = anchors.map(a => fnBody(STEW, a.anchor, a.name)).join('\n') + '\n' + fnBody(STEW, 'function stewNetView(', 'stewNetView') + `\nexport { ${names.join(', ')} };\n`;
  const tmp = join(tmpdir(), 'repos-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.jsx');
  let js;
  try {
    writeFileSync(tmp, src);
    js = execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [tmp, '--jsx=transform', '--format=esm', '--log-level=error'], { encoding: 'utf8' });
  } finally { rmSync(tmp, { force: true }); }
  const key = '__repos_' + Math.random().toString(36).slice(2);
  globalThis[key] = globals;
  const preamble = Object.keys(globals).map(k => `const ${k} = globalThis.${key}.${k};`).join('\n');
  return await import('data:text/javascript;base64,' + Buffer.from(preamble + '\n' + js).toString('base64'));
}

const BANNER = 'data:image/webp;base64,OLD';
const NEWURI = 'data:image/webp;base64,NEW';

async function panel(church) {
  const { React, draw } = miniReact();
  const published = [];
  const win = { Steward: { publishProfile: async (m) => { published.push(m); return true; } } };
  const mod = await loadMany([{ name: 'DashBrandingPanel', anchor: 'function DashBrandingPanel(' }], {
    React, window: win, setTimeout, clearTimeout,
    Panel: (p) => React.createElement('div', {}, p && p.children),
    ImageCropModal: Stub('ImageCropModal'), SkBadge: Stub('SkBadge'), SkToggle: Stub('SkToggle'),
    Icon: (p) => React.createElement('span', {}, 'ICON:' + (p && p.name || '')),
  });
  const render = () => draw(mod.DashBrandingPanel, { church });
  const modal = (t) => find(t, n => n.type && n.type.name === 'ImageCropModal')[0];
  return { published, render, modal };
}

test('no banner: there is no Reposition button', async () => {
  const p = await panel({ name: 'St Aidan', features: {} });
  assert.equal(button(p.render(), 'Reposition').length, 0);
});

test('with a banner: Reposition, Replace and Remove are all offered', async () => {
  const p = await panel({ name: 'St Aidan', banner: BANNER, features: {} });
  const t = p.render();
  assert.equal(button(t, 'Reposition').length, 1, 'no Reposition button');
  assert.equal(button(t, 'Remove').length, 1);
  assert.ok(find(t, n => n.type === 'label').some(l => JSON.stringify(l).includes('Replace banner')), 'no Replace banner');
});

test('Reposition opens the crop modal on the saved banner (src set, file not); save publishes and closes', async () => {
  const p = await panel({ name: 'St Aidan', banner: BANNER, features: {} });
  assert.ok(!p.modal(p.render()), 'modal open before click');
  button(p.render(), 'Reposition')[0].props.onClick();
  const m = p.modal(p.render());
  assert.ok(m, 'Reposition did not open the crop modal');
  assert.equal(m.props.src, BANNER);
  assert.equal(m.props.file, undefined);
  assert.equal(m.props.title, 'Reposition your banner');
  await m.props.onSave(NEWURI);
  assert.deepEqual(p.published, [{ banner: NEWURI }]);
  assert.ok(!p.modal(p.render()), 'modal still open after save');
});

test('closing the modal publishes nothing and closes it', async () => {
  const p = await panel({ name: 'St Aidan', banner: BANNER, features: {} });
  button(p.render(), 'Reposition')[0].props.onClick();
  p.modal(p.render()).props.onClose();
  assert.ok(!p.modal(p.render()));
  assert.deepEqual(p.published, []);
});

test('Reposition is disabled while a save is in flight', async () => {
  const p = await panel({ name: 'St Aidan', banner: BANNER, features: {} });
  button(p.render(), 'Reposition')[0].props.onClick();
  const pending = p.modal(p.render()).props.onSave(NEWURI);   // busy is true until publishProfile settles
  assert.equal(button(p.render(), 'Reposition')[0].props.disabled, true);
  await pending;
  assert.equal(button(p.render(), 'Reposition')[0].props.disabled, false);
});

test('Replace flow regression: a picked file reaches the modal as `file`, with no `src`', async () => {
  const p = await panel({ name: 'St Aidan', banner: BANNER, features: {} });
  const input = find(p.render(), n => n.type === 'input' && n.props.type === 'file')[0];
  const f = { name: 'x.png' };
  input.props.onChange({ target: { files: [f], value: 'x' } });
  const m = p.modal(p.render());
  assert.ok(m);
  assert.equal(m.props.file, f);
  assert.equal(m.props.src, undefined);
  assert.equal(m.props.title, 'Position your banner');
});

// ---- ImageCropModal itself ----
async function cropModal(props) {
  const { React, draw } = miniReact();
  const log = { imgSrc: [], reader: 0, closed: 0, saved: [] };
  class FakeImage { set src(v) { log.imgSrc.push(v); } }
  class FakeReader { readAsDataURL() { log.reader++; } }
  const mod = await loadMany([{ name: 'ImageCropModal', anchor: 'function ImageCropModal(' }], {
    React, Image: FakeImage, FileReader: FakeReader, document: {},
    CkModal: (p) => React.createElement('div', {}, p && p.children),
    Icon: Stub('Icon'),
  });
  const t = draw(mod.ImageCropModal, { outW: 768, outH: 256, onSave: (u) => log.saved.push(u), onClose: () => log.closed++, ...props });
  return { log, t };
}

test('ImageCropModal with src: the image is loaded from it directly, FileReader never used', async () => {
  const { log } = await cropModal({ src: BANNER });
  assert.deepEqual(log.imgSrc, [BANNER]);
  assert.equal(log.reader, 0);
});

test('ImageCropModal with file: FileReader is used as before', async () => {
  const { log } = await cropModal({ file: { name: 'a.png' } });
  assert.equal(log.reader, 1);
  assert.deepEqual(log.imgSrc, []);
});

test('the best-quality note shows only when repositioning a saved image', async () => {
  const a = await cropModal({ src: BANNER });
  const b = await cropModal({ file: {} });
  const has = (t) => JSON.stringify(t).includes('For best quality, Replace with the original image.');
  assert.ok(has(a.t));
  assert.ok(!has(b.t));
});
