// THE CONSOLE'S PLANNING PAGE: LIST, SAVE, SHARE TO CHAT, DELETE — AND WHAT EACH ONE SAYS WHEN IT FAILS.
// Run: node --test scripts/a-planning-page-lists-saves-shares-and-deletes.test.mjs
//
// The REAL DashPlanning and NewPlanningModal, loaded with every other console script into one scope
// (console-screens.mjs, the way steward.html loads them) and driven through the props the drawn buttons carry.
// Nothing matches text in app/*.jsx (CLAUDE.md rules 1 and 3): delete the Share button, the confirm, the
// "cards remain" warning or the retry-keeps-the-id rule and a test below goes red. window.Steward is a SPY on the
// engine's four planning methods, whose own behaviour is proved in a-planning-document-engine-roundtrip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConsole, fakeReact, fakeBrowser, fakeSteward, nodes, texts } from './console-screens.mjs';

const settle = () => new Promise(r => setTimeout(r, 0));
const GROUPS = [
  { id: 'g-open', name: 'Whole church', kind: 'open' },
  { id: 'g-ann', name: 'Announcements', kind: 'broadcast' },
  { id: 'g-lead', name: 'Leaders', kind: 'open', visibility: 'invite' },
  { id: 'g-team', name: 'Welcome team', kind: 'team' },
];
const DOCS = [
  { id: 'p1', groupId: 'g-open', title: 'Easter plan', subtitle: 'Fri 3 – Sun 5 April', text: 'Set up 7am', created: 1788573385 },
  { id: 'p2', groupId: '', title: 'Staff notes', subtitle: '', text: 'private', created: 1788400000 },
  { id: 'p3', _locked: true, groupId: '' },
];
const text = (n) => texts(n).join(' ');
const btn = (tree, label) => nodes(tree).find(n => n.type === 'button' && (text(n).includes(label) || n.props['aria-label'] === label || String(n.props.title || '') === label));
const el = (tree, name) => nodes(tree).find(n => typeof n.type === 'function' && n.type.name === name);

function rig({ docs = DOCS, groups = GROUPS, steward = {} } = {}) {
  const calls = { publish: [], post: [], remove: [] };
  const Steward = fakeSteward({
    churchPub: 'cp',
    publishPlanningDoc: (d) => { calls.publish.push(d); return Promise.resolve(steward.publishResult === undefined ? { ...d, id: d.id || 'new1', created: d.created || 111 } : steward.publishResult); },
    postPlanningCard: (d) => { calls.post.push(d); return steward.postError ? Promise.reject(new Error(steward.postError)) : Promise.resolve(true); },
    removePlanningDoc: (id) => { calls.remove.push(id); return Promise.resolve(true); },
    lastSaveFailure: () => steward.fail || '',
  });
  const { React, reset, flush, unmount } = fakeReact();
  const { window } = fakeBrowser({ Steward });
  const mod = loadConsole({ React, window, expr: '{ DashPlanning, NewPlanningModal }' });
  window.useStewardPlanning = () => docs;
  window.useStewardGroups = () => groups;
  return { mod, calls, reset, flush, unmount };
}
function mount(r, Comp, props) {
  let tree;
  const draw = () => { r.reset(); tree = Comp(props); r.flush(); return tree; };
  draw();
  return { draw, get tree() { return tree; } };
}

test('an empty church says "No planning documents yet."', () => {
  const r = rig({ docs: [] });
  const p = mount(r, r.mod.DashPlanning, {});
  assert.match(text(p.tree), /No planning documents yet\./);
  r.unmount();
});

test('each row shows title, subtitle, its group (or "Stewards only") and the date; only a group document can be shared', () => {
  const r = rig();
  const p = mount(r, r.mod.DashPlanning, {});
  const all = text(p.tree);
  assert.match(all, /Easter plan/); assert.match(all, /Fri 3 – Sun 5 April/); assert.match(all, /Whole church/); assert.match(all, /2026/);
  assert.match(all, /Staff notes/); assert.match(all, /Stewards only/);
  assert.equal(nodes(p.tree).filter(n => n.type === 'button' && text(n).includes('Share to chat')).length, 1, 'Share to chat must be offered for the group document only');
  assert.match(all, /Sealed — this console does not hold its key yet/);
  r.unmount();
});

test('a sealed (locked) document cannot be edited blind', () => {
  const r = rig({ docs: [DOCS[2]] });
  const p = mount(r, r.mod.DashPlanning, {});
  const edit = btn(p.tree, 'Sealed with a key this console does not hold yet');
  assert.ok(edit && edit.props.disabled === true);
  r.unmount();
});

test('Share to chat asks first, then posts the document as a card; Cancel posts nothing', async () => {
  const r = rig({ docs: [DOCS[0]] });
  const p = mount(r, r.mod.DashPlanning, {});
  btn(p.tree, 'Share to chat').props.onClick(); p.draw();
  const confirm = el(p.tree, 'SkConfirm');
  assert.ok(confirm, 'no confirmation before posting into a chat');
  assert.match(confirm.props.body, /Whole church/); assert.match(confirm.props.body, /will not post it again/);
  confirm.props.onCancel(); p.draw();
  assert.equal(el(p.tree, 'SkConfirm'), undefined); assert.equal(r.calls.post.length, 0, 'Cancel posted anyway');
  btn(p.tree, 'Share to chat').props.onClick(); p.draw();
  el(p.tree, 'SkConfirm').props.onConfirm(); await settle(); p.draw();
  assert.equal(r.calls.post.length, 1); assert.equal(r.calls.post[0].id, 'p1'); assert.equal(r.calls.post[0].groupId, 'g-open');
  assert.match(text(p.tree), /Shared to Whole church\./);
  r.unmount();
});

test('a refused share says so in the engine’s words and never claims success', async () => {
  const r = rig({ docs: [DOCS[0]], steward: { postError: 'Not shared. The console is locked, so nothing left it. Unlock it and try again.' } });
  const p = mount(r, r.mod.DashPlanning, {});
  btn(p.tree, 'Share to chat').props.onClick(); p.draw();
  el(p.tree, 'SkConfirm').props.onConfirm(); await settle(); p.draw();
  assert.match(text(p.tree), /Not shared\. The console is locked/);
  assert.doesNotMatch(text(p.tree), /Shared to/);
  r.unmount();
});

test('Delete asks first and warns that cards already posted remain; a no-group note has no such warning', async () => {
  const r = rig({ docs: [DOCS[0], DOCS[1]] });
  const p = mount(r, r.mod.DashPlanning, {});
  btn(p.tree, 'Delete Easter plan').props.onClick(); p.draw();
  let c = el(p.tree, 'SkConfirm');
  assert.match(c.props.title, /Delete this planning document/); assert.match(c.props.body, /Cards already posted in chat will remain\./);
  c.props.onCancel(); p.draw(); assert.equal(r.calls.remove.length, 0, 'Cancel deleted');
  btn(p.tree, 'Delete Easter plan').props.onClick(); p.draw();
  el(p.tree, 'SkConfirm').props.onConfirm(); await settle();
  assert.deepEqual(r.calls.remove, ['p1']);
  btn(p.tree, 'Delete Staff notes').props.onClick(); p.draw();
  assert.doesNotMatch(el(p.tree, 'SkConfirm').props.body, /remain/);
  r.unmount();
});

test('Edit opens the modal on that document, with the groups list', () => {
  const r = rig({ docs: [DOCS[0]] });
  const p = mount(r, r.mod.DashPlanning, {});
  btn(p.tree, 'Edit').props.onClick(); p.draw();
  const m = el(p.tree, 'NewPlanningModal');
  assert.ok(m); assert.equal(m.props.editing.id, 'p1'); assert.equal(m.props.groups.length, GROUPS.length);
  r.unmount();
});

// ── the modal ──
const field = (tree, label) => nodes(tree).find(n => n.props && n.props['aria-label'] === label);
const type = (m, label, v) => { field(m.tree, label).props.onChange({ target: { value: v } }); m.draw(); };

test('the group picker offers "None (stewards only)" first, then every group — open, broadcast, invite-only, team', () => {
  const r = rig();
  const m = mount(r, r.mod.NewPlanningModal, { onClose() {}, groups: GROUPS });
  const opts = nodes(field(m.tree, 'Group')).filter(n => n.type === 'option');
  assert.deepEqual(opts.map(o => text(o)), ['None (stewards only)', 'Whole church', 'Announcements · announcements', 'Leaders · invite-only', 'Welcome team · team']);
  assert.equal(field(m.tree, 'Group').props.disabled, false);
  r.unmount();
});

test('editing FIXES the group: the picker is disabled and the document keeps its group', () => {
  const r = rig();
  const m = mount(r, r.mod.NewPlanningModal, { onClose() {}, groups: GROUPS, editing: DOCS[0] });
  assert.equal(field(m.tree, 'Group').props.disabled, true);
  assert.equal(field(m.tree, 'Group').props.value, 'g-open');
  r.unmount();
});

test('Save needs a title; "Save and share to chat" also needs a group', () => {
  const r = rig();
  const m = mount(r, r.mod.NewPlanningModal, { onClose() {}, groups: GROUPS });
  assert.equal(btn(m.tree, 'Save').props.disabled, true);
  type(m, 'Title', 'Easter plan');
  assert.equal(btn(m.tree, 'Save').props.disabled, false);
  assert.equal(btn(m.tree, 'Save and share to chat').props.disabled, true, 'sharing is offered with no group to share to');
  field(m.tree, 'Group').props.onChange({ target: { value: 'g-open' } }); m.draw();
  assert.equal(btn(m.tree, 'Save and share to chat').props.disabled, false);
  r.unmount();
});

test('the text box counts to 12,000 and refuses more', () => {
  const r = rig();
  const m = mount(r, r.mod.NewPlanningModal, { onClose() {}, groups: GROUPS });
  type(m, 'Planning text', 'hello');
  assert.match(text(m.tree), /5\s+\/\s+12,000/);
  assert.equal(field(m.tree, 'Planning text').props.maxLength, 12000);
  assert.equal(field(m.tree, 'Title').props.maxLength, 120); assert.equal(field(m.tree, 'Subtitle').props.maxLength, 200);
  r.unmount();
});

test('Save publishes the document and closes — and posts NOTHING to chat', async () => {
  let closed = 0;
  const r = rig();
  const m = mount(r, r.mod.NewPlanningModal, { onClose: () => { closed++; }, groups: GROUPS });
  type(m, 'Title', 'Easter plan'); type(m, 'Subtitle', 'Sunday'); type(m, 'Planning text', 'Set up');
  field(m.tree, 'Group').props.onChange({ target: { value: 'g-open' } }); m.draw();
  btn(m.tree, 'Save').props.onClick(); await settle();
  assert.equal(r.calls.publish.length, 1);
  assert.deepEqual({ g: r.calls.publish[0].groupId, t: r.calls.publish[0].title, s: r.calls.publish[0].subtitle, x: r.calls.publish[0].text }, { g: 'g-open', t: 'Easter plan', s: 'Sunday', x: 'Set up' });
  assert.equal(r.calls.post.length, 0, 'saving posted a card to chat');
  assert.equal(closed, 1);
  r.unmount();
});

test('"Save and share to chat" publishes, then posts the SAVED document, then closes', async () => {
  let closed = 0;
  const r = rig();
  const m = mount(r, r.mod.NewPlanningModal, { onClose: () => { closed++; }, groups: GROUPS });
  type(m, 'Title', 'Easter plan');
  field(m.tree, 'Group').props.onChange({ target: { value: 'g-open' } }); m.draw();
  btn(m.tree, 'Save and share to chat').props.onClick(); await settle();
  assert.equal(r.calls.publish.length, 1); assert.equal(r.calls.post.length, 1);
  assert.equal(r.calls.post[0].id, 'new1'); assert.equal(r.calls.post[0].groupId, 'g-open');
  assert.equal(closed, 1);
  r.unmount();
});

test('a save the engine refused keeps the dialog open with the words, explains the reason, and posts nothing', async () => {
  for (const [fail, re] of [['nokey', /church’s key has not reached this console/], ['locked', /sealed with a key this console does not hold/], ['clash', /newer version/], ['relay', /nothing reached your church/]]) {
    let closed = 0;
    const r = rig({ steward: { publishResult: null, fail } });
    const m = mount(r, r.mod.NewPlanningModal, { onClose: () => { closed++; }, groups: GROUPS });
    type(m, 'Title', 'Easter plan'); type(m, 'Planning text', 'my words');
    field(m.tree, 'Group').props.onChange({ target: { value: 'g-open' } }); m.draw();
    btn(m.tree, 'Save and share to chat').props.onClick(); await settle(); m.draw();
    assert.equal(closed, 0, fail + ': the dialog closed over an unsaved document');
    assert.equal(r.calls.post.length, 0, fail + ': posted a card for a document that was not saved');
    assert.match(text(nodes(m.tree).find(n => n.props && n.props.role === 'alert')), re, fail);
    assert.equal(field(m.tree, 'Planning text').props.value, 'my words', 'the typed text was lost');
    r.unmount();
  }
});

test('a share the chat refused: the document IS saved, the dialog stays, it says so — and the retry reuses the same document id', async () => {
  let closed = 0;
  const r = rig({ steward: { postError: 'Not shared. This console does not have the key for that private group, so nothing left it. Try again once the key has arrived.' } });
  const m = mount(r, r.mod.NewPlanningModal, { onClose: () => { closed++; }, groups: GROUPS });
  type(m, 'Title', 'Easter plan');
  field(m.tree, 'Group').props.onChange({ target: { value: 'g-lead' } }); m.draw();
  btn(m.tree, 'Save and share to chat').props.onClick(); await settle(); m.draw();
  assert.equal(closed, 0);
  const said = text(nodes(m.tree).find(n => n.props && n.props.role === 'alert'));
  assert.match(said, /^Saved, but not shared\./); assert.match(said, /key for that private group/);
  btn(m.tree, 'Save and share to chat').props.onClick(); await settle();
  assert.equal(r.calls.publish.length, 2);
  assert.equal(r.calls.publish[1].id, 'new1', 'the retry minted a SECOND document');
  assert.equal(r.calls.publish[1].created, 111, 'the retry did not keep the created date');
  r.unmount();
});
