// THE BIBLE SEARCH SCREEN IS A CENTRED MODAL ON THE DESKTOP WEB APP, FULL-SCREEN ON MOBILE.
//   Run: node --test scripts/search-overlay-is-a-modal-on-desktop.test.mjs
// Loads the REAL Overlay (app/ui.jsx) and the REAL SearchOverlay (app/screens-extras.jsx, with that real Overlay
// injected) and renders them. Fails if SearchOverlay stops passing ctx.desktop through, or Overlay loses its compact branch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find } from './render-jsx-screen.mjs';

function load() {
  const { React, draw } = miniReact();
  const win = { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
  const doc = { addEventListener() {}, removeEventListener() {}, body: {}, activeElement: null };
  const ui = loadScreen('app/ui.jsx', ['Overlay'], {
    React, window: win, document: doc, navigator: {}, location: { search: '' }, localStorage: { getItem() { return null; }, setItem() {} },
    useBackLayer() {}, useDialogA11y() {}, useAutoDialogLabel: (o, r, l) => l || 'dialog',
  });
  return { React, draw, Overlay: ui.Overlay };
}

test('Overlay compact=true renders a centred definite-height dialog with a click-to-close backdrop', () => {
  const { draw, Overlay, React } = load();
  let closed = 0;
  const tree = draw(Overlay, { open: true, onClose: () => { closed++; }, compact: true, children: React.createElement('p', null, 'x') });
  const dlg = find(tree, n => n.props && n.props.role === 'dialog');
  assert.equal(dlg.length, 1, 'no dialog node');
  assert.ok(dlg[0].props.style.height, 'the modal box has no definite height (children are inset:0 and would collapse)');
  assert.equal(dlg[0].props.style.position, 'relative');
  const backdrop = find(tree, n => n.props && typeof n.props.onClick === 'function' && n.props.style && n.props.style.position === 'fixed');
  assert.equal(backdrop.length, 1, 'no fixed backdrop');
  backdrop[0].props.onClick();
  assert.equal(closed, 1, 'backdrop click does not close');
  let stopped = 0; dlg[0].props.onClick({ stopPropagation() { stopped++; } });
  assert.equal(stopped, 1, 'clicks inside the box must not reach the backdrop');
});

test('Overlay without compact is still the full-height absolute panel with no backdrop', () => {
  const { draw, Overlay, React } = load();
  const tree = draw(Overlay, { open: true, onClose() {}, children: React.createElement('p', null, 'x') });
  const dlg = find(tree, n => n.props && n.props.role === 'dialog');
  assert.equal(dlg.length, 1);
  assert.equal(dlg[0].props.style.position, 'absolute');
  assert.equal(dlg[0].props.style.inset, 0);
  assert.equal(find(tree, n => n.props && n.props.style && n.props.style.position === 'fixed').length, 0, 'unexpected backdrop');
});

function searchOverlay(desktop) {
  const { React, draw, Overlay } = load();
  const { SearchOverlay } = loadScreen('app/screens-extras.jsx', ['SearchOverlay'], {
    React, Overlay, SearchScreen: () => React.createElement('div', null, 'search'),
    window: {}, document: {}, Icon: () => null, IconBtn: () => null, Chip: () => null, ScreenScroll: (p) => p.children,
  });
  return draw(SearchOverlay, { open: true, onClose() {}, ctx: { desktop } });
}

test('SearchOverlay on desktop is the compact modal; on mobile it is the full-screen panel', () => {
  const d = searchOverlay(true), m = searchOverlay(false);
  assert.equal(find(d, n => n.props && n.props.style && n.props.style.position === 'fixed').length, 1, 'desktop: no modal backdrop');
  assert.equal(find(m, n => n.props && n.props.style && n.props.style.position === 'fixed').length, 0, 'mobile must not get a backdrop');
  assert.equal(find(m, n => n.props && n.props.role === 'dialog')[0].props.style.position, 'absolute');
});
