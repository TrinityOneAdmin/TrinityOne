// AN EDIT REWRITES THE ONE MESSAGE IT NAMES, IN PLACE — NEVER ANOTHER MEMBER'S, NEVER A NEW BUBBLE, WHATEVER ORDER THINGS ARRIVE.
//   Run: node --test scripts/an-edit-rewrites-the-message-it-names-and-nobody-elses.test.mjs
//
// The feature: the AUTHOR edits an already-sent message (group KIND_EDIT 1971; DM = an ordinary DM whose envelope carries
// `ed:<origCid>`). Readers fold newest-edit-wins keyed by the original id, in TWO steps: STASH (no author test: the target may not
// have arrived) then APPLY (the forgery guard edit.author === target.author, run when the target is in hand).
//
// CLAUDE.md rule 3: nothing here matches text in app/*.jsx. The jsx reducers are LIFTED out of app/screens-chat.jsx and RUN; the
// DM engine (subscribeThread, editDM, _dmWrap/_dmUnwrap) is LIFTED out of vendor/fellowship.js (the shipped bundle) and RUN. Rule 1: the screens are RENDERED (the real
// ChatRoom and DMThread) and the Edit item / composer dispatch is read off what is drawn, so deleting the wiring from the screen
// turns these red, not only breaking the helpers.
//
// SABOTAGE (each turns the named tests red; verified when this was written):
//   · move the author test into _editFold / chatFoldEdit (stash time)      -> "arrives BEFORE its message" tests
//   · delete the `ed.author !== m.pubkey` (jsx) / `ed.author !== authorPub` (subscribeThread's editFor) line -> the FORGERY tests
//   · delete `onEdit={chatCanEdit(...)}` from ChatRoom or `onEdit=` from DMThread -> the screen tests
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';
import { loadScreen, miniReact, texts, find, button } from './render-jsx-screen.mjs';

const BUNDLE = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');
const CHAT = readFileSync(new URL('../app/screens-chat.jsx', import.meta.url), 'utf8');
const ME = 'a'.repeat(64), PEER = 'b'.repeat(64), OTHER = 'c'.repeat(64);

function lift(src, scope) {
  const proxy = new Proxy(scope, {
    has: (t, k) => (k in t) || !(k in globalThis),
    get: (t, k) => { if (k in t) return t[k]; if (k === Symbol.unscopables) return undefined; throw new ReferenceError('needs a stub for ' + String(k)); },
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return ${src}; }`)(proxy);
}
const fnSrc = (src, anchor, name) => { const b = fnBody(src, anchor, name); return '(' + (/^(async )?function\b/.test(b) ? b : b.replace(/^(async )?/, (m) => m + 'function ')) + ')'; };

// ── the shipped group reducers (app/screens-chat.jsx), lifted ───────────────────────────────────────────────
const chatFoldEdit = lift(fnSrc(CHAT, 'function chatFoldEdit(stash, origId, ed) {', 'chatFoldEdit'), {});
const chatApplyEditTo = lift(fnSrc(CHAT, 'function chatApplyEditTo(msgs, stash, origId) {', 'chatApplyEditTo'), {});
const chatCanEdit = lift(fnSrc(CHAT, 'function chatCanEdit(m, room, engineHasEdit) {', 'chatCanEdit'), {});

const msg = (id, pubkey, text, extra = {}) => ({ id, pubkey, text, _ts: 1000, me: pubkey === ME, ...extra });
const ED = (text, ts, id, author) => ({ text, ts, id, author });

// ═══ 1. THE GROUP REDUCER ═══════════════════════════════════════════════════════════════════════════════════
test('an edit rewrites the target IN PLACE: same id, same position, same time, same reactions/reply fields, text changed, marked edited', () => {
  const stash = new Map(); const before = [msg('m1', ME, 'first'), msg('m2', ME, 'meet at 10', { when: '9:41', replyTo: 'm1', _podTag: 'p' }), msg('m3', PEER, 'ok')];
  assert.equal(chatFoldEdit(stash, 'm2', ED('meet at 11', 2000, 'e1', ME)), true);
  const after = chatApplyEditTo(before, stash, 'm2');
  assert.deepEqual(after.map(m => m.id), ['m1', 'm2', 'm3'], 'an edit moved or added a bubble');
  assert.equal(after[1].text, 'meet at 11'); assert.equal(after[1].edited, true);
  assert.equal(after[1].when, '9:41', 'the original time must stay'); assert.equal(after[1].replyTo, 'm1', 'the reply anchor must survive'); assert.equal(after[1]._ts, 1000, 'position (the original time) must not move');
  assert.equal(after[0], before[0], 'other messages must be untouched (same object)'); assert.equal(after[2].text, 'ok');
  assert.equal(before[1].text, 'meet at 10', 'the input must not be mutated');
});

test('an edit never CREATES a bubble: with no target present the list is returned unchanged', () => {
  const stash = new Map(); chatFoldEdit(stash, 'ghost', ED('x', 5, 'e1', ME));
  const list = [msg('m1', ME, 'a')];
  assert.equal(chatApplyEditTo(list, stash, 'ghost'), list, 'an edit with no target changed the list');
});

test('NEWEST EDIT WINS, whichever order two edits arrive in; ties break on the larger event id', () => {
  const run = (order) => { const st = new Map(); for (const e of order) chatFoldEdit(st, 'm1', e); return chatApplyEditTo([msg('m1', ME, 'orig')], st, 'm1')[0].text; };
  const old = ED('older', 100, 'e1', ME), neu = ED('newer', 200, 'e2', ME);
  assert.equal(run([old, neu]), 'newer'); assert.equal(run([neu, old]), 'newer', 'an older edit arriving LATE overwrote the newer one');
  const t1 = ED('tie-a', 300, 'aaa', ME), t2 = ED('tie-b', 300, 'bbb', ME);
  assert.equal(run([t1, t2]), run([t2, t1]), 'a tie resolved differently depending on arrival order'); assert.equal(run([t1, t2]), 'tie-b');
});

test('FORGERY (#2): an edit whose author is NOT the target\'s author is IGNORED — the message keeps its words', () => {
  const stash = new Map(); chatFoldEdit(stash, 'm1', ED('words A never wrote', 2000, 'e1', OTHER));   // OTHER is not the author of m1
  const list = [msg('m1', PEER, 'what PEER really said')];
  const out = chatApplyEditTo(list, stash, 'm1');
  assert.equal(out[0].text, 'what PEER really said', 'A MEMBER REWROTE SOMEBODY ELSE\'S MESSAGE'); assert.notEqual(out[0].edited, true);
  // control: the same edit signed by the real author DOES apply, so the refusal above is the author check and nothing else
  const ok = new Map(); chatFoldEdit(ok, 'm1', ED('PEER fixed a typo', 2000, 'e2', PEER));
  assert.equal(chatApplyEditTo(list, ok, 'm1')[0].text, 'PEER fixed a typo', 'control: the genuine author\'s edit did not apply');
});

test('OUT OF ORDER (#3a): an edit that arrives BEFORE its message is stashed, and when the message lands it folds if the authors match…', () => {
  const stash = new Map();
  assert.equal(chatFoldEdit(stash, 'm1', ED('edited words', 2000, 'e1', ME)), true, 'an edit for a message not here yet was DROPPED at stash time (the author is unknown then)');
  assert.equal(chatApplyEditTo([], stash, 'm1').length, 0, 'applied to nothing');
  const landed = [msg('m1', ME, 'original words')];   // the message arrives afterwards — the arrival handler calls chatApplyEditTo
  assert.equal(chatApplyEditTo(landed, stash, 'm1')[0].text, 'edited words', 'a message that arrived AFTER its edit was not rewritten');
});
test('OUT OF ORDER (#3a): …and is REJECTED when the stashed edit\'s author is not the message\'s author', () => {
  const stash = new Map(); chatFoldEdit(stash, 'm1', ED('forged, sent first', 2000, 'e1', OTHER));
  const landed = [msg('m1', ME, 'original words')];
  assert.equal(chatApplyEditTo(landed, stash, 'm1')[0].text, 'original words', 'A FORGED EDIT THAT BEAT ITS TARGET REWROTE IT (the guard must run at APPLY time)');
});

test('DELETE WINS: a deleted message is not in the list, so a later edit has nothing to rewrite and cannot bring it back', () => {
  const stash = new Map(); const afterDelete = [msg('m2', PEER, 'other')];   // m1 was dropped by the kind-5 handler
  chatFoldEdit(stash, 'm1', ED('resurrect me', 2000, 'e1', ME));
  assert.equal(chatApplyEditTo(afterDelete, stash, 'm1'), afterDelete); assert.equal(afterDelete.some(m => m.id === 'm1'), false);
});

test('TEXT ONLY: a verse/poll/card message is never rewritten by an edit', () => {
  const stash = new Map(); chatFoldEdit(stash, 'v1', ED('hello', 2000, 'e1', ME));
  const list = [msg('v1', ME, undefined, { kind: 'verse', verse: { ref: 'John 3:16' } })];
  assert.equal(chatApplyEditTo(list, stash, 'v1'), list);
});

test('chatFoldEdit refuses a malformed edit (no target, no author, non-string text)', () => {
  const s = new Map();
  assert.equal(chatFoldEdit(s, '', ED('x', 1, 'e', ME)), false); assert.equal(chatFoldEdit(s, 'm', ED('x', 1, 'e', '')), false); assert.equal(chatFoldEdit(s, 'm', { text: 5, ts: 1, id: 'e', author: ME }), false);
  assert.equal(s.size, 0);
});

// ═══ 2. THE MENU PREDICATE (Edit is yours only) ═════════════════════════════════════════════════════════════
test('chatCanEdit: offered on your OWN settled plain-text message; not on others\', not while queued/failed, not on cards/verses/polls, offered in a private room too (owner 2026-12-08), not without the engine', () => {
  const mine = msg('m1', ME, 'hi');
  assert.equal(chatCanEdit(mine, { invite: false, team: false, encrypted: false }, true), true, 'control: your own message must offer Edit');
  assert.equal(chatCanEdit(msg('m2', PEER, 'hi', { me: false }), {}, true), false, 'Edit offered on somebody else\'s message');
  assert.equal(chatCanEdit({ ...mine, _pending: true }, {}, true), false); assert.equal(chatCanEdit({ ...mine, _failed: true }, {}, true), false);
  assert.equal(chatCanEdit({ ...mine, kind: 'verse' }, {}, true), false); assert.equal(chatCanEdit({ ...mine, kind: 'poll' }, {}, true), false); assert.equal(chatCanEdit({ ...mine, card: { type: 'verse' } }, {}, true), false);
  assert.equal(chatCanEdit({ ...mine, kind: 'flagged', flag: 'prayer' }, {}, true), true, 'a flagged prayer line is plain words and may be edited');
  assert.equal(chatCanEdit(mine, { invite: true, encrypted: false }, true), true, 'owner 2026-12-08: Edit IS offered in an unsealed invite-only room (the relay serves the KIND_EDIT to members only)');
  assert.equal(chatCanEdit(mine, { team: true, encrypted: false }, true), true, 'same for an unsealed team room');
  assert.equal(chatCanEdit(mine, { invite: true, encrypted: true }, true), true, 'a sealed private room too (the edit is ciphertext)');
  assert.equal(chatCanEdit(mine, {}, false), false, 'no engine, no Edit');
  assert.equal(chatCanEdit(msg('me-123', ME, 'mock'), {}, true), false);
});

// ═══ 3. THE ENGINE: DM wrap/unwrap, editDM, and the thread fold (lifted from the shipped bundle) ═══════════════
const dmWrap = lift(fnSrc(BUNDLE, '_dmWrap(text, replyTo, meta) {', '_dmWrap'), {});
const dmUnwrap = lift(fnSrc(BUNDLE, '_dmUnwrap(body) {', '_dmUnwrap'), {});
test('the DM envelope carries `ed`, round-trips it, and a body without it is unchanged (a bare string stays a bare string)', () => {
  const env = dmWrap('new words', null, { editOf: 'cidX' });
  assert.deepEqual(JSON.parse(env), { v: 1, t: 'new words', ed: 'cidX' });
  const un = dmUnwrap(env); assert.equal(un.text, 'new words'); assert.equal(un.edit, 'cidX');
  assert.equal(dmWrap('plain', null, undefined), 'plain', 'an ordinary DM must stay a bare string'); assert.equal(dmUnwrap('plain').edit, undefined);
  assert.equal(dmUnwrap(dmWrap('reply', { id: 'r1' })).edit, undefined);
  assert.equal(dmUnwrap(JSON.stringify({ v: 1, t: 'x', ed: 42 })).edit, undefined, 'a non-string ed must not be read as an edit');
});

test('editDM resolves the message\'s cid through _dmIndex and sends through the UNCHANGED sendDM with { editOf: cid } (so it double-sends, dedups, safeguards and queues like any DM)', async () => {
  const calls = [];
  const sc = { window: { Fellowship: { sendDM: async (...a) => { calls.push(a); return { id: 'k4' }; } } }, _dmIndex: new Map([['kind4id', { cid: 'cidK', kind4Id: 'kind4id' }]]) };
  const editDM = lift(fnSrc(BUNDLE, 'async editDM(peerPub, msgId, newText) {', 'editDM'), sc);
  await editDM(PEER, 'kind4id', '  fixed  ');
  assert.equal(calls.length, 1); assert.deepEqual(calls[0], [PEER, 'fixed', null, { editOf: 'cidK' }]);
  await editDM(PEER, 'rumorid', 'x'); assert.equal(calls[1][3].editOf, 'rumorid', 'an id with no index entry is used as written');
  assert.deepEqual(await editDM(PEER, 'm', '   '), { _refused: 'empty' }); assert.equal(calls.length, 2, 'an empty edit was sent');
});

// subscribeThread, lifted with its REAL helpers where they matter: the fold lives in subscribeThread + _editFold/_editFor.
function threadHarness({ deleted = () => false } = {}) {
  const handlers = []; const out = [];
  const F = { _dmWrap: dmWrap, _dmUnwrap: dmUnwrap };
  const sc = {
    pub: ME, sk: new Uint8Array(32), window: { Fellowship: F }, console,
    pool: { subscribeMany: (_r, _f, h) => { handlers.push(h); return { close() {} }; } },
    dmReadRelays: () => ['wss://x'], _dmDecrypt: async (_sk, _p, c) => c,
    _dmIdxNote: () => ({}), _dmDeletedHas: deleted, _wrapSenderAllowed: async () => true,
  };
  F._dmSeen = () => {};
  const sub = lift(fnSrc(BUNDLE, 'subscribeThread(peerPub, onMsg, onEose) {', 'subscribeThread'), sc);
  sub(PEER, (m) => out.push(m));
  const k4 = (id, from, to, body, ts, cid) => ({ id, kind: 4, pubkey: from, created_at: ts, content: body, tags: [['p', to], ...(cid ? [['cid', cid]] : [])] });
  const deliver = async (e) => { await handlers[0].onevent(e); await new Promise(r => setTimeout(r, 5)); };
  const latest = (id) => [...out].reverse().find(m => m.id === id);
  return { out, deliver, k4, latest };
}
const editBody = (text, cid) => JSON.stringify({ v: 1, t: text, ed: cid });

test('DM: my edit folds onto my message — the bubble keeps its id and place, the text changes, it is marked edited, and the edit is NEVER drawn as a message', async () => {
  const h = threadHarness();
  await h.deliver(h.k4('k1', ME, PEER, 'see you at 10', 1000, 'cid1'));
  await h.deliver(h.k4('k2', ME, PEER, editBody('see you at 11', 'cid1'), 2000, 'cid2'));
  assert.equal(h.latest('k1').content, 'see you at 11'); assert.equal(h.latest('k1').edited, true);
  assert.deepEqual([...new Set(h.out.map(m => m.id))], ['k1'], 'the edit was drawn as a message of its own');
});

test('DM: an edit that ARRIVES BEFORE its message still folds when the message lands (and the second leg of the same edit is deduped)', async () => {
  const h = threadHarness();
  await h.deliver(h.k4('k2', ME, PEER, editBody('edited first', 'cid1'), 2000, 'cid2'));
  assert.equal(h.out.length, 0, 'an edit alone drew something');
  await h.deliver(h.k4('k1', ME, PEER, 'original', 1000, 'cid1'));
  assert.equal(h.latest('k1').content, 'edited first', 'a message that arrived after its edit was not rewritten');
});

test('DM FORGERY: the PEER\'s edit naming MY message is ignored — in either arrival order', async () => {
  const forged = editBody('words I never wrote', 'cid1');
  const a = threadHarness();
  await a.deliver(a.k4('k1', ME, PEER, 'my real words', 1000, 'cid1')); await a.deliver(a.k4('f1', PEER, ME, forged, 2000, 'cidF'));
  assert.equal(a.latest('k1').content, 'my real words', 'THE PEER REWROTE MY MESSAGE'); assert.notEqual(a.latest('k1').edited, true);
  const b = threadHarness();   // the forged edit beats its target
  await b.deliver(b.k4('f1', PEER, ME, forged, 2000, 'cidF')); await b.deliver(b.k4('k1', ME, PEER, 'my real words', 1000, 'cid1'));
  assert.equal(b.latest('k1').content, 'my real words', 'A FORGED EDIT THAT ARRIVED FIRST REWROTE MY MESSAGE'); assert.notEqual(b.latest('k1').edited, true);
  // control: the peer editing THEIR OWN message folds
  const c = threadHarness();
  await c.deliver(c.k4('p1', PEER, ME, 'peer says a', 1000, 'cidP')); await c.deliver(c.k4('p2', PEER, ME, editBody('peer says b', 'cidP'), 2000, 'cidP2'));
  assert.equal(c.latest('p1').content, 'peer says b', 'control: the genuine author\'s DM edit did not apply');
});

test('DM: newest edit wins in either order; reactions survive an edit', async () => {
  const run = async (order) => { const h = threadHarness(); await h.deliver(h.k4('k1', ME, PEER, 'orig', 1000, 'cid1'));
    for (const [id, t, ts] of order) await h.deliver(h.k4(id, ME, PEER, editBody(t, 'cid1'), ts, 'c' + id)); return h; };
  const first = await run([['e1', 'one', 2000], ['e2', 'two', 3000]]), second = await run([['e2', 'two', 3000], ['e1', 'one', 2000]]);
  assert.equal(first.latest('k1').content, 'two'); assert.equal(second.latest('k1').content, 'two');
  const h = threadHarness(); await h.deliver(h.k4('k1', ME, PEER, 'orig', 1000, 'cid1'));
  await h.deliver({ id: 'r1', kind: 7, pubkey: PEER, created_at: 1500, content: '🙏', tags: [['e', 'k1'], ['p', ME]] });
  await h.deliver(h.k4('e1', ME, PEER, editBody('new', 'cid1'), 2000, 'cE'));
  assert.deepEqual(h.latest('k1').reactions, ['🙏'], 'an edit dropped the reaction'); assert.equal(h.latest('k1').content, 'new');
});

test('DM DELETE WINS: a message I deleted stays gone even if an edit for it arrives; the edit draws nothing', async () => {
  const h = threadHarness({ deleted: (...ids) => ids.includes('cid1') || ids.includes('k1') });
  await h.deliver(h.k4('k1', ME, PEER, 'deleted words', 1000, 'cid1')); await h.deliver(h.k4('k2', ME, PEER, editBody('resurrect', 'cid1'), 2000, 'cid2'));
  assert.equal(h.out.length, 0, 'a deleted message (or its edit) was drawn');
});

// ═══ 4. POINT OF USE — the real screens ═══════════════════════════════════════════════════════════════════════
function stubs(React, F) {
  return {
    React,
    window: { Fellowship: F, TrinityData: { GROUP_MESSAGES: {} }, addEventListener() {}, removeEventListener() {} },
    document: { createElement: () => ({ style: {}, appendChild() {}, remove() {}, click() {} }), body: { appendChild() {}, removeChild() {} }, addEventListener() {}, removeEventListener() {} },
    location: { search: '', href: 'https://app.trinityone.church/' }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    lsGet: (_k, d) => d, lsSet: () => {}, todayISO: () => '2026-12-08',
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
    IconBtn: ({ name, title, onClick }) => React.createElement('button', { title: title || name, onClick }),
    Overlay: ({ children }) => children, ScreenScroll: ({ children }) => children, ChurchPill: () => null, UserAvatar: () => null, SectionLabel: ({ children }) => children,
    BottomSheet: ({ open, children }) => (open ? children : null), safeCssColor: (c) => c, relTime: () => 'now', D: { GROUPS: [], RELAYS: [] }, CareOfferAccept: () => null,
  };
}
function dmScreen({ withEdit = true } = {}) {
  const { React, draw } = miniReact(); const calls = []; let onMsg = null;
  globalThis.confirm = () => true;
  const F = { myPubkey: ME, ready: Promise.resolve(), displayFor: () => ({ handle: 'Sam', av: { kind: 'symbol', color: '#5E8C6A', symbol: 'halo' } }), requestProfiles() {},
    subscribeThread: (_p, cb) => { onMsg = cb; return () => {}; }, onOutbox: () => () => {}, outboxForPeer: () => [], dmPlaintextOf: () => '', requeue: () => true, dropQueued() {},
    deleteOwnDM: async () => ({}), sendDM: async (...a) => { calls.push(['sendDM', ...a]); return { id: 'n' }; } };
  if (withEdit) F.editDM = async (...a) => { calls.push(['editDM', ...a]); return { id: 'ed1' }; };
  const mod = loadScreen('app/screens-chat.jsx', ['DMThread'], stubs(React, F));
  const props = { peer: PEER, open: true, onClose() {}, ctx: { toast() {}, canDMPeer: () => true, connTick: 0, churchEvents: [] }, docked: false };
  const redraw = () => draw(mod.DMThread, props); redraw();
  onMsg({ id: 'mine1', cid: 'cidM', mine: true, content: 'my words', ts: 1000, pubkey: ME });
  onMsg({ id: 'their1', cid: 'cidT', mine: false, content: 'their words', ts: 2000, pubkey: PEER });
  let tree = redraw();
  const dots = () => find(tree, n => n.type === 'button' && n.props && n.props['aria-label'] === 'Message actions');
  return { calls, tree: () => tree, redraw: () => (tree = redraw()), openMenu: (i) => { dots()[i].props.onClick(); tree = redraw(); }, push: (m) => { onMsg(m); tree = redraw(); } };
}
test('POINT OF USE (DM): Edit is on the menu of MY message and NOT the other person\'s; choosing it puts my words in the composer in edit mode', () => {
  const t = dmScreen();
  t.openMenu(0); assert.equal(button(t.tree(), 'Edit').length, 1, 'no Edit on my own DM');
  t.openMenu(1); assert.equal(button(t.tree(), 'Edit').length, 0, 'Edit shown on a message I did not write');
  t.openMenu(0); button(t.tree(), 'Edit')[0].props.onClick(); t.redraw();
  const ta = find(t.tree(), n => n.type === 'textarea')[0];
  assert.equal(ta.props.value, 'my words', 'edit mode did not prefill the composer'); assert.ok(find(t.tree(), n => n.props && n.props['data-edit-bar']).length, 'no "Editing message" strip');
});
test('POINT OF USE (DM): sending in edit mode calls editDM with the message and the new text — and NOT sendDM (which would make a second bubble)', async () => {
  const t = dmScreen();
  t.openMenu(0); button(t.tree(), 'Edit')[0].props.onClick(); t.redraw();
  find(t.tree(), n => n.type === 'textarea')[0].props.onChange({ target: { value: 'my better words' } }); t.redraw();
  find(t.tree(), n => n.type === 'button' && n.props && n.props['aria-label'] === 'Send')[0].props.onClick();
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(t.calls.map(c => c[0]), ['editDM'], 'edit mode did not route to editDM only: ' + JSON.stringify(t.calls.map(c => c[0])));
  assert.deepEqual(t.calls[0].slice(1), [PEER, 'cidM', 'my better words']);
  t.redraw(); assert.match(texts(t.tree()).join(' | '), /my better words/, 'the bubble did not show the edit at once'); assert.match(texts(t.tree()).join(' | '), /edited/, 'no "edited" label');
});
test('POINT OF USE (DM): a build whose engine has no editDM offers no Edit', () => {
  const t = dmScreen({ withEdit: false }); t.openMenu(0); assert.equal(button(t.tree(), 'Edit').length, 0);
});
test('POINT OF USE (DM): an engine-folded edit (the message re-emitted with edited:true) shows the "edited" label', () => {
  const t = dmScreen(); t.push({ id: 'their1', cid: 'cidT', mine: false, content: 'their words, corrected', edited: true, ts: 2000, pubkey: PEER });
  const s = texts(t.tree()).join(' | '); assert.match(s, /their words, corrected/); assert.match(s, /edited/);
});

function roomScreen({ group = { id: 'g1', name: 'Room', kind: 'open' }, withEdit = true } = {}) {
  const { React, draw } = miniReact(); const calls = []; let onEvt = null; const toasts = [];
  globalThis.confirm = () => true;
  const F = { myPubkey: ME, ready: Promise.resolve(), churchPub: 'cc', requestProfiles() {}, displayFor: () => ({ handle: 'Sam', av: {} }), onOutbox: () => () => {}, outboxFor: () => [], outboxCount: () => 0,
    subscribeGroup: (_g, cb) => { onEvt = cb; return () => {}; }, subscribeReactions: () => () => {}, subscribeGroupPin: () => () => {}, subscribeHidden: () => () => {},
    deleteOwnMessage: () => {}, relayReady: () => true,
    publishMessage: async (...a) => { calls.push(['publishMessage', ...a]); return { id: 'n', _delivered: true }; } };
  if (withEdit) F.editMessage = async (...a) => { calls.push(['editMessage', ...a]); return { id: 'ed1', created_at: 3000, _delivered: true }; };
  const mod = loadScreen('app/screens-chat.jsx', ['ChatRoom'], { ...stubs(React, F), ChatShareCardView: () => null });
  const ctx = { toast: (m) => toasts.push(m), connTick: 0, churchEvents: [], church: { npub: 'x' }, openDM() {}, safeguard: {} };
  const props = { group, open: true, onClose() {}, ctx, docked: false };
  const redraw = () => draw(mod.ChatRoom, props); redraw();
  const ev = (id, pubkey, content, ts) => ({ id, kind: 1, pubkey, created_at: ts, content, tags: [['t', 'trinityone'], ['t', group.id]] });
  const ed = (id, origId, pubkey, content, ts) => ({ id, kind: 1971, pubkey, created_at: ts, content, tags: [['e', origId], ['t', 'trinityone'], ['t', group.id]] });
  let tree = redraw();
  const dots = () => find(tree, n => n.type === 'button' && n.props && n.props['aria-label'] === 'Message actions');
  return { calls, toasts, ev, ed, tree: () => tree, feed: (e) => { onEvt(e); tree = redraw(); }, redraw: () => (tree = redraw()), openMenu: (i) => { dots()[i].props.onClick(); tree = redraw(); } };
}
test('POINT OF USE (group): Edit is on MY message\'s menu only; an edit event rewrites the bubble in place with an "edited" label and draws NO new bubble', () => {
  const t = roomScreen();
  t.feed(t.ev('m1', ME, 'meet at 10', 1000)); t.feed(t.ev('m2', PEER, 'ok', 1100));
  t.openMenu(0); assert.equal(button(t.tree(), 'Edit').length, 1, 'no Edit on my own message');
  t.openMenu(1); assert.equal(button(t.tree(), 'Edit').length, 0, 'Edit offered on somebody else\'s message');
  t.feed(t.ed('e1', 'm1', ME, 'meet at 11', 2000));
  const s = texts(t.tree()).join(' | ');
  assert.match(s, /meet at 11/); assert.doesNotMatch(s, /meet at 10/, 'the original words are still on screen'); assert.match(s, /edited/);
  assert.equal((s.match(/meet at/g) || []).length, 1, 'the edit drew a second bubble');
});
test('POINT OF USE (group): a FORGED edit (not by the message\'s author) changes nothing on screen — even when it arrives before the message', () => {
  const t = roomScreen();
  t.feed(t.ev('m1', ME, 'my real words', 1000)); t.feed(t.ed('f1', 'm1', PEER, 'forged words', 2000));
  let s = texts(t.tree()).join(' | '); assert.match(s, /my real words/); assert.doesNotMatch(s, /forged words/, 'A MEMBER REWROTE ANOTHER\'S MESSAGE ON SCREEN'); assert.doesNotMatch(s, /edited/);
  const u = roomScreen(); u.feed(u.ed('f1', 'm9', PEER, 'forged first', 2000)); u.feed(u.ev('m9', ME, 'mine, arrived second', 1000));
  s = texts(u.tree()).join(' | '); assert.match(s, /mine, arrived second/); assert.doesNotMatch(s, /forged first/, 'A FORGED EDIT THAT BEAT ITS TARGET REWROTE IT ON SCREEN');
  const v = roomScreen(); v.feed(v.ed('g1', 'm8', ME, 'genuine, first', 2000)); v.feed(v.ev('m8', ME, 'orig', 1000));
  assert.match(texts(v.tree()).join(' | '), /genuine, first/, 'control: a genuine edit that arrived first did not fold');
});
test('POINT OF USE (group): choosing Edit and sending calls editMessage(group, id, text) — NOT publishMessage', async () => {
  const t = roomScreen();
  t.feed(t.ev('m1', ME, 'meet at 10', 1000)); t.openMenu(0); button(t.tree(), 'Edit')[0].props.onClick(); t.redraw();
  const ta = find(t.tree(), n => n.type === 'textarea')[0]; assert.equal(ta.props.value, 'meet at 10');
  ta.props.onChange({ target: { value: 'meet at 12' } }); t.redraw();
  find(t.tree(), n => n.type === 'button' && n.props && n.props['aria-label'] === 'Send')[0].props.onClick();
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(t.calls.map(c => c[0]), ['editMessage'], 'edit mode did not route to editMessage only');
  assert.deepEqual(t.calls[0].slice(1, 4), ['g1', 'm1', 'meet at 12']);
  t.redraw(); assert.match(texts(t.tree()).join(' | '), /meet at 12/);
});
test('POINT OF USE (group): Edit is offered in an unsealed invite-only room too (owner 2026-12-08; the relay serves the KIND_EDIT to members only — see an-edit-of-a-chat-line-is-gated-like-the-line-itself), as in a sealed one', () => {
  const open = roomScreen({ group: { id: 'g2', name: 'P', kind: 'open', invite: true, encrypted: false } }); open.feed(open.ev('m1', ME, 'x', 1000)); open.openMenu(0);
  assert.equal(button(open.tree(), 'Edit').length, 1, 'Edit not offered in an unsealed private room');
  const sealed = roomScreen({ group: { id: 'g3', name: 'P', kind: 'open', invite: true, encrypted: true } }); sealed.feed(sealed.ev('m1', ME, 'x', 1000)); sealed.openMenu(0);
  assert.equal(button(sealed.tree(), 'Edit').length, 1, 'control: a sealed private room lost Edit');
});

// ═══ 5. THE GROUP SEND — editMessage, lifted from the bundle (sealing, refusals, queue flag) ═══════════════════════
import * as nip44 from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
function editHarness({ gkey = null, wantsEnc = false } = {}) {
  const body = fnBody(BUNDLE, 'async editMessage(groupId, origId, newText, opts = {}) {', 'editMessage');
  const sealName = (body.match(/body = (\w+)\(text, gkey\)/) || [])[1]; const finName = (body.match(/\b(finalizeEvent\w*)\(\{/) || [])[1];
  assert.ok(sealName && finName, 're-anchor: editMessage no longer seals / signs the way this test reads');
  const sk = generateSecretKey(); const outbox = []; const published = [];
  const sc = { sk, NET: 'trinityone', KIND_EDIT: 1971, console: { warn() {} },
    window: { Fellowship: { ready: Promise.resolve(), churchPub: 'cc'.repeat(32) } },
    _gkeys: gkey ? { k: [gkey] } : {}, _gkKey: () => 'k', _wantsEncrypted: () => wantsEnc, _leavingFor: () => false, _outboxFull: () => false, _failedFull: () => false,
    get _outbox() { return outbox; }, set _outbox(v) { outbox.length = 0; outbox.push(...v); }, _outboxSave() {}, publishSetFor: () => ['wss://x'], _publishBounded: async (_r, e) => { published.push(e); } };
  sc[sealName] = (t, k) => nip44.encrypt(t, k); sc[finName] = (t, k) => finalizeEvent(t, k);
  return { fn: lift('(' + body.replace(/^async editMessage/, 'async function editMessage') + ')', sc), outbox, published, pub: getPublicKey(sk) };
}
test('editMessage (group): a KIND_EDIT [e,orig][t,net][t,group][p,church] in CLEAR for an open room; queued with edit:true first; empty text refused', async () => {
  const h = editHarness(); const evt = await h.fn('g1', 'orig1', '  fixed  ');
  assert.equal(evt.kind, 1971); assert.equal(evt.content, 'fixed'); assert.equal(evt.pubkey, h.pub, 'signed by the author');
  assert.deepEqual(evt.tags, [['e', 'orig1'], ['t', 'trinityone'], ['t', 'g1'], ['p', 'cc'.repeat(32)]]);
  assert.equal(h.published.length, 1); assert.equal(evt._delivered, true); assert.equal(h.outbox.length, 0, 'delivered, so off the queue');
  assert.deepEqual(await h.fn('g1', 'orig1', '  '), { _refused: 'empty' });
});
test('editMessage (group): in a SEALED room the content is CIPHERTEXT (the plain words never leave the phone) and carries enc', async () => {
  const gkey = nip44.getConversationKey(generateSecretKey(), getPublicKey(generateSecretKey()));
  const h = editHarness({ gkey, wantsEnc: true }); const evt = await h.fn('g1', 'orig1', 'secret correction', { encrypted: true });
  assert.ok(evt.tags.some(t => t[0] === 'enc'), 'no enc tag'); assert.doesNotMatch(evt.content, /secret correction/, 'THE EDIT WENT OUT IN CLEAR FROM A SEALED ROOM');
  assert.equal(nip44.decrypt(evt.content, gkey), 'secret correction');
});
test('editMessage (group): refuses a sealed room with no key; an unsealed PRIVATE room now SENDS in clear (owner 2026-12-08)', async () => {
  const noKey = editHarness({ wantsEnc: true }); assert.deepEqual(await noKey.fn('g1', 'o', 'x', { encrypted: true }), { _refused: 'nokey' });
  assert.equal(noKey.published.length, 0); assert.equal(noKey.outbox.length, 0);
  // owner 2026-12-08: an unsealed PRIVATE room is no longer refused — the edit goes out in clear, exactly like that
  // room's own messages, and the relay's KIND_EDIT read gate serves it to members only (an-edit-of-a-chat-line-is-gated-like-the-line-itself).
  const priv = editHarness(); const pv = await priv.fn('g1', 'o', 'x', { privateRoom: true });
  assert.ok(pv && pv.id, 'an unsealed private-room edit was refused instead of sent'); assert.equal(pv.content, 'x', 'it should go out in clear, like the room');
  assert.equal(priv.published.length, 1, 'the private-room edit did not publish');
});
test('editMessage (group): a failed publish stays QUEUED with edit:true (never drawn as a bubble by outboxFor) and reports _delivered false', async () => {
  const body = fnBody(BUNDLE, 'async editMessage(groupId, origId, newText, opts = {}) {', 'editMessage');   // rebuilt below with a publisher that fails
  const h2 = (() => { const sk = generateSecretKey(); const outbox = []; const finName = (body.match(/\b(finalizeEvent\w*)\(\{/) || [])[1]; const sealName = (body.match(/body = (\w+)\(text, gkey\)/) || [])[1];
    const sc = { sk, NET: 'trinityone', KIND_EDIT: 1971, console: { warn() {} }, window: { Fellowship: { ready: Promise.resolve(), churchPub: 'cc'.repeat(32) } }, _gkeys: {}, _gkKey: () => 'k', _wantsEncrypted: () => false, _leavingFor: () => false,
      _outboxFull: () => false, _failedFull: () => false, get _outbox() { return outbox; }, set _outbox(v) { outbox.length = 0; outbox.push(...v); }, _outboxSave() {}, publishSetFor: () => ['wss://x'], _publishBounded: async () => { throw new Error('timeout'); } };
    sc[sealName] = (t, k) => nip44.encrypt(t, k); sc[finName] = (t, k) => finalizeEvent(t, k);
    return { fn: lift('(' + body.replace(/^async editMessage/, 'async function editMessage') + ')', sc), outbox }; })();
  const evt = await h2.fn('g1', 'orig1', 'offline edit');
  assert.equal(evt._delivered, false); assert.equal(h2.outbox.length, 1, 'the edit was lost instead of queued'); assert.equal(h2.outbox[0].edit, true, 'the queued edit is not flagged edit:true');
  const outboxFor = lift(fnSrc(BUNDLE, 'outboxFor(groupId) {', 'outboxFor'), { _outbox: h2.outbox, _outboxFailed: [], _mine: () => true });
  assert.deepEqual(outboxFor('g1'), [], 'A QUEUED EDIT WAS DRAWN AS A NEW "WAITING TO SEND" BUBBLE');
  const ordinary = lift(fnSrc(BUNDLE, 'outboxFor(groupId) {', 'outboxFor'), { _outbox: [{ evt: { id: 'p1' }, groupId: 'g1' }], _outboxFailed: [], _mine: () => true });
  assert.equal(ordinary('g1').length, 1, 'control: an ordinary queued message must still be drawn');
});
