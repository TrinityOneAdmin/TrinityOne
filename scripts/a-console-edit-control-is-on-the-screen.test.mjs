// THE CONSOLE'S EDIT CONTROL IS ON THE SCREEN — POINT OF USE (CLAUDE.md rules 1 and 3).
//   Run: node --test scripts/a-console-edit-control-is-on-the-screen.test.mjs
//
// app/stew-dashboard.jsx ships UNBUNDLED, so the real GroupChatModal and StewDmWindow are sliced out of it, compiled and RENDERED through the
// mini React; the handlers a finger would trigger are called and the drawn tree is read. Nothing matches text in app/*.jsx. The engine half
// (fold, forgery, editPost/editDM) is a-console-folds-an-edit-onto-its-message-and-nobody-elses.test.mjs.
// SABOTAGE (each reds the named tests): delete the Edit <button> in GroupChatModal's menu / StewDmWindow's menu; make the group edit-mode
// send call publishPost instead of editPost (or the DM one call sendDM instead of editDM); delete the `edited` label span in either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadComponent, Stub, settle } from './console-component-rig.mjs';
import { miniReact, find, texts } from './render-jsx-screen.mjs';

const CHURCH = 'c'.repeat(64), RUTH = 'a'.repeat(64);
const said = (t) => texts(t).join(' | ');
const editBtn = (t) => find(t, n => n.type === 'button' && /(^|\s)Edit$/.test(texts(n).join(' ').trim()));
const flush = async () => { await settle(); await settle(); };

// ── group chat ───────────────────────────────────────────────────────────────────────────────────────────
async function room({ withEdit = true } = {}) {
  const { React, draw } = miniReact(); const calls = []; let push = null;
  const base = [{ id: 'm1', by: RUTH, text: 'Can someone bring chairs?', ts: 1, mine: false, editable: false },
                { id: 'm2', by: CHURCH, text: 'I will', ts: 2, mine: true, editable: true }];
  const Steward = { pubkey: CHURCH, stewardLabels: () => ({}),
    subscribeGroupChat: (_i, cb) => { push = cb; cb(base); return () => {}; }, subscribeGroupPin: (_i, cb) => { cb(null); return () => {}; }, subscribeGroupEvents: (_i, cb) => { cb([]); return () => {}; },
    publishPost: (...a) => { calls.push(['publishPost', ...a]); return Promise.resolve({ id: 'n' }); } };
  if (withEdit) Steward.editPost = (...a) => { calls.push(['editPost', ...a]); return Promise.resolve({ id: 'ed1' }); };
  const mod = await loadComponent('app/stew-dashboard.jsx', ['function GroupChatModal({ group, onClose }) {', 'function groupIcon('], {
    React, window: { Steward, useStewardMembers: () => [{ pubkey: RUTH, name: 'Ruth' }], useStewardChurch: () => ({ name: 'St Bride’s' }), useStewardStewards: () => [], dispatchEvent: () => true, addEventListener() {}, removeEventListener() {} },
    CustomEvent, setTimeout, clearTimeout, document: { addEventListener() {}, removeEventListener() {} }, get TrinityReplyKit() { return globalThis.TrinityReplyKit; },
    Icon: Stub('Icon'), SkBadge: Stub('SkBadge'), useStewDialog: () => ({}), cardRenderable: () => false, ConsoleCard: Stub('ConsoleCard') });
  const props = { group: { id: 'g1', name: 'Whole Church', kind: 'group' }, onClose() {} };
  const paint = () => draw(mod.GroupChatModal, props); paint(); await settle();
  let tree = paint();
  const dots = (i) => find(tree, n => n.type === 'button' && n.props.title === 'Moderate')[i];
  return { calls, tree: () => tree, paint: () => (tree = paint()), openMenu: (i) => { dots(i).props.onClick(); tree = paint(); },
    emit: (msgs) => { push(msgs); tree = paint(); },
    input: () => find(tree, n => n.type === 'input' && n.props.placeholder === 'Message your church…')[0], send: () => find(tree, n => n.type === 'button' && n.props.title === 'Send this message')[0], base };
}
test('console GROUP: Edit is on the church\'s OWN message menu and NOT on somebody else\'s', async () => {
  const r = await room();
  r.openMenu(0); assert.equal(editBtn(r.tree()).length, 0, 'Edit offered on a member\'s message');
  r.openMenu(1); assert.equal(editBtn(r.tree()).length, 1, 'no Edit on the church\'s own message (the console Edit control is gone)');
});
test('console GROUP: a build whose engine has no editPost offers no Edit', async () => {
  const r = await room({ withEdit: false }); r.openMenu(1); assert.equal(editBtn(r.tree()).length, 0);
});
test('console GROUP: choosing Edit fills the composer; Send calls editPost(id, text, group) and NOT publishPost', async () => {
  const r = await room(); r.openMenu(1); editBtn(r.tree())[0].props.onClick(); r.paint();
  assert.equal(r.input().props.value, 'I will', 'edit mode did not prefill the composer');
  assert.ok(find(r.tree(), n => n.props && n.props['data-edit-bar']).length, 'no edit bar');
  r.input().props.onChange({ target: { value: 'I will, at nine' } }); r.paint(); r.send().props.onClick(); await flush(); r.paint();
  assert.deepEqual(r.calls, [['editPost', 'm2', 'I will, at nine', 'g1']], 'edit mode sent the wrong thing: ' + JSON.stringify(r.calls));
  assert.equal(r.input().props.value, '', 'the composer kept the words after an accepted edit');
});
test('console GROUP: an edit folded by the engine (message re-emitted edited:true) shows the "edited" label', async () => {
  const r = await room(); assert.doesNotMatch(said(r.tree()), /edited/, 'control: "edited" shown with no edit');
  r.emit([r.base[0], { ...r.base[1], text: 'I will, at nine', edited: true }]);
  assert.match(said(r.tree()), /I will, at nine/); assert.match(said(r.tree()), /edited/, 'no "edited" label');
});

// ── DM window ────────────────────────────────────────────────────────────────────────────────────────────
async function dm({ withEdit = true } = {}) {
  const { React, draw: paintC } = miniReact(); const calls = []; let push = null;
  const mine = { id: 'k1', cid: 'cidM', mine: true, text: 'call me at ten', ts: 1000, by: CHURCH };
  const theirs = { id: 'k2', cid: 'cidT', mine: false, text: 'ok', ts: 2000, by: RUTH };
  const Steward = { subscribeDMThread: (_p, cb) => { push = cb; return () => {}; }, sendDM: async (...a) => { calls.push(['sendDM', ...a]); return { id: 'n' }; }, reactDM() {}, outboxForPeer: () => [] };
  if (withEdit) Steward.editDM = async (...a) => { calls.push(['editDM', ...a]); return { id: 'ed1' }; };
  const Comp = await loadComponent('app/stew-dashboard.jsx', ['function stewDmAnnounceLabel(', 'function stewDmMayAnnounce(', 'function StewDmWindow('], {
    React, window: { Steward, useStewardEvents: () => [], useStewardStewards: () => [], addEventListener() {}, removeEventListener() {} }, document: { addEventListener() {}, removeEventListener() {} },
    Icon: () => null, SkBadge: () => null, SK_TINT: { gold: { fg: '#000' } }, nameHandle: () => '', shortNpub: () => 'npub1',
    TrinityReplyKit: { handlers: () => ({}), style: () => ({}), cue: () => null, quote: () => null, bar: () => null, tapOffHandler: () => () => {}, replyOnlyDots: () => true, replyDotsMode: () => 'visible', atDots: () => ({ style: {} }), dotsProps: (_l, _s, b) => ({ style: b }) } });
  const draw = () => paintC(Comp.StewDmWindow, { peer: { pubkey: RUTH, name: 'Ruth' }, offset: 0, onClose() {} });
  draw(); push([mine, theirs]); let tree = draw();
  const dots = (i) => find(tree, n => n.type === 'button' && n.props.title === 'Message actions')[i];
  return { calls, mine, theirs, tree: () => tree, paint: () => (tree = draw()), openMenu: (i) => { dots(i).props.onClick(); tree = draw(); }, emit: (m) => { push(m); tree = draw(); },
    input: () => find(tree, n => n.type === 'input')[0], send: () => find(tree, n => n.type === 'button' && n.props.title === 'Send this message')[0] };
}
test('console DM: Edit is on MY message\'s menu and NOT on the other person\'s', async () => {
  const d = await dm(); assert.equal(find(d.tree(), n => n.type === 'button' && n.props.title === 'Message actions').length, 2, 'control: both messages should carry a menu');
  d.openMenu(0); assert.equal(editBtn(d.tree()).length, 1, 'no Edit on my own DM (the console Edit control is gone)');
  d.openMenu(1); assert.equal(editBtn(d.tree()).length, 0, 'Edit shown on a message I did not write');
});
test('console DM: a queued/failed own message, and an engine without editDM, offer no Edit', async () => {
  const d = await dm(); d.emit([{ ...d.mine, _pending: true }, d.theirs]); d.openMenu(0); assert.equal(editBtn(d.tree()).length, 0, 'Edit offered on a message that has not settled');
  const n = await dm({ withEdit: false }); n.openMenu(0); assert.equal(editBtn(n.tree()).length, 0);
});
test('console DM: choosing Edit fills the composer; Send calls editDM(peer, cid, text) and NOT sendDM', async () => {
  const d = await dm(); d.openMenu(0); editBtn(d.tree())[0].props.onClick(); d.paint();
  assert.equal(d.input().props.value, 'call me at ten'); assert.ok(find(d.tree(), n => n.props && n.props['data-edit-bar']).length, 'no edit bar');
  d.input().props.onChange({ target: { value: 'call me at eleven' } }); d.paint(); d.send().props.onClick(); await flush();
  assert.deepEqual(d.calls, [['editDM', RUTH, 'cidM', 'call me at eleven']], 'edit mode sent the wrong thing: ' + JSON.stringify(d.calls));
});
test('console DM: an engine-folded edit (message re-emitted edited:true) shows the "edited" label', async () => {
  const d = await dm(); assert.doesNotMatch(said(d.tree()), /edited/, 'control: "edited" shown with no edit');
  d.emit([{ ...d.mine, text: 'call me at eleven', edited: true }, d.theirs]);
  assert.match(said(d.tree()), /call me at eleven/); assert.match(said(d.tree()), /edited/, 'no "edited" label');
});
