// THE RESOURCES PAGE HAS A PLANNING TAB — FIFTH, DEEP-LINKABLE, AND WITHOUT BULK UPLOAD.
// Run: node --test scripts/a-resources-page-has-a-planning-tab.test.mjs
//
// Mounts the REAL DashResources the way the phone mounts it (console-screens.mjs compiles every console script
// into one scope, as steward.html does) and reads the rendered tree — nothing here matches text in app/*.jsx
// (CLAUDE.md rules 1 and 3). It fails if the tab button is deleted, if the view is not mounted, if the deep link
// stops honouring 'planning', or if Bulk upload leaks onto the Planning view. Model:
// bulk-upload-is-devotionals-only.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConsole, fakeReact, fakeBrowser, fakeSteward, nodes, texts } from './console-screens.mjs';

const buttonWith = (tree, label) => nodes(tree).find(n => n.type === 'button' && texts(n).join(' ').trim() === label);
const mounted = (tree, name) => nodes(tree).some(n => typeof n.type === 'function' && n.type.name === name);

function resources(props = {}) {
  const { React, reset, flush, unmount } = fakeReact();
  const Steward = fakeSteward({ churchPub: 'cp' });
  const { window } = fakeBrowser({ Steward });
  const mod = loadConsole({ React, window, expr: '{ DashResources, RESOURCES_VIEWS }' });
  let tree;
  const draw = () => { reset(); tree = mod.DashResources(props); flush(); return tree; };
  draw();
  return { draw, mod, window, get tree() { return tree; }, unmount };
}

test('RESOURCES_VIEWS includes planning, so a deep link to it is honoured', () => {
  const r = resources();
  assert.ok(r.mod.RESOURCES_VIEWS.includes('planning'));
  r.unmount();
});

test('the segment has a Planning button as the FIFTH tab, after Verse prompt', () => {
  const r = resources();
  const labels = nodes(r.tree).filter(n => n.type === 'button').map(n => texts(n).join(' ').trim()).filter(Boolean);
  assert.deepEqual(labels.slice(0, 5), ['Reading plans', 'Devotionals', 'Sermons', 'Verse prompt', 'Planning']);
  assert.ok(String(buttonWith(r.tree, 'Planning').props.title).length > 10, 'the tab has no tip');
  r.unmount();
});

test('pressing Planning mounts the planning page, and not the plans page', () => {
  const r = resources();
  assert.ok(mounted(r.tree, 'DashPlans'), 're-anchor: the default view is not reading plans');
  assert.equal(mounted(r.tree, 'DashPlanning'), false);
  buttonWith(r.tree, 'Planning').props.onClick();
  r.draw();
  assert.ok(mounted(r.tree, 'DashPlanning'), 'the Planning tab did not mount the planning page');
  assert.equal(mounted(r.tree, 'DashPlans'), false);
  r.unmount();
});

test('the deep link opens straight onto Planning, once, and an unknown view falls back to reading plans', () => {
  let consumed = 0;
  const a = resources({ initialView: 'planning', onViewConsumed: () => { consumed++; } });
  assert.ok(mounted(a.tree, 'DashPlanning'), 'initialView "planning" was not honoured');
  assert.equal(consumed, 1, 'the one-shot request was not cleared');
  a.unmount();
  const b = resources({ initialView: 'nonsense' });
  assert.ok(mounted(b.tree, 'DashPlans'));
  b.unmount();
});

test('Bulk upload is NOT offered on the Planning view (devotionals only)', () => {
  const r = resources();
  buttonWith(r.tree, 'Planning').props.onClick();
  r.draw();
  assert.equal(nodes(r.tree).some(n => n.type === 'button' && texts(n).join(' ').includes('Bulk upload')), false);
  buttonWith(r.tree, 'Devotionals').props.onClick();
  r.draw();
  assert.ok(nodes(r.tree).some(n => n.type === 'button' && texts(n).join(' ').includes('Bulk upload')), 're-anchor: devotionals lost Bulk upload');
  r.unmount();
});

test('the real steward-root installs the useStewardPlanning hook the page reads', () => {
  const r = resources();
  assert.equal(typeof r.window.useStewardPlanning, 'function', 'window.useStewardPlanning is not installed — DashPlanning would silently list nothing');
  r.unmount();
});
