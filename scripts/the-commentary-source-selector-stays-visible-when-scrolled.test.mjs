// THE COMMENTARY (AND CROSS-REFS) SOURCE SELECTOR IS PINNED, NOT IN THE SCROLLING BODY.
// Run: node --test scripts/the-commentary-source-selector-stays-visible-when-scrolled.test.mjs
// Structural, on the rendered tree of the real CommentaryPanel: the selector's button must NOT sit inside the
// overflowY:'auto' subtree. (Rule 3: no source text is matched.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, button, texts } from './render-jsx-screen.mjs';
import { panel } from './commentary-panel-fixture.mjs';

const TWO = [{ abbr: 'MHC', name: 'Matthew Henry', rows: [{ v: 1, html: '<p>x</p>' }] }, { abbr: 'JFB', name: 'Jamieson Fausset Brown', rows: [] }];
const LIST2 = [{ abbr: 'MHC', name: 'Matthew Henry' }, { abbr: 'JFB', name: 'Jamieson Fausset Brown' }];
const scrollBody = tree => { const s = find(tree, n => n.props && n.props.style && n.props.style.overflowY === 'auto' && n.props.className === 'no-scrollbar'); assert.equal(s.length, 1, 'scroll body not found'); return s[0]; };
const inside = (root, node) => find(root, n => n === node).length > 0;

test('1. with two commentaries the selector button is on the screen and NOT inside the scroll body', () => {
  const { tree } = panel({ commentary: TWO, commList: LIST2 });
  const pin = find(tree, n => n.props && n.props['data-source-pin'] === 'commentary');
  assert.equal(pin.length, 1, 'no pinned commentary selector rendered');
  const sel = button(pin[0], 'Matthew Henry');
  assert.equal(sel.length, 1, 'the pinned region has no selector button naming the active source');
  assert.ok(!inside(scrollBody(tree), sel[0]), 'THE DEFECT: the selector is inside the scrolling body');
  assert.equal(button(scrollBody(tree), 'chevD').length + button(scrollBody(tree), 'chevU').length, 0, 'a dropdown chevron button is still in the scrolling body');
});

test('2. with one commentary there is no selector (the >1 guard survived the lift)', () => {
  const { tree } = panel({ commentary: TWO.slice(0, 1), commList: LIST2.slice(0, 1) });
  assert.equal(find(tree, n => n.props && n.props['data-source-pin'] === 'commentary').length, 0);
});

test('3. Cross refs tab: with two sources the picker is pinned outside the scroll body; with one, absent', () => {
  const XR2 = [{ abbr: 'TSK', name: 'Treasury' }, { abbr: 'ALT', name: 'Alt set' }];
  const go = (xrList) => { const p = panel({ xrList }); button(p.tree, 'Cross refs')[0].props.onClick(); p.render(); return { ...p, tree: p.render() }; };
  const two = go(XR2);
  const pin = find(two.tree, n => n.props && n.props['data-source-pin'] === 'crossrefs');
  assert.equal(pin.length, 1, 'no pinned cross-ref picker');
  assert.ok(!inside(scrollBody(two.tree), pin[0]), 'cross-ref picker is inside the scrolling body');
  assert.equal(find(go(XR2.slice(0, 1)).tree, n => n.props && n.props['data-source-pin'] === 'crossrefs').length, 0);
});
