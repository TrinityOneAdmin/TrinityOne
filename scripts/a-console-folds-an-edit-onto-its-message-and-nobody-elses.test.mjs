// THE STEWARD CONSOLE FOLDS AN EDIT ONTO THE ONE MESSAGE IT NAMES — AND NEVER DRAWS AN EDIT AS A MESSAGE.
//   Run: node --test scripts/a-console-folds-an-edit-onto-its-message-and-nobody-elses.test.mjs
//
// The console carries its OWN copy of the member app's two-step fold (stash with no author test; author check at apply time) in
// subscribeGroupChat and subscribeDMThread (src/steward.src.js). Rule 3: the SHIPPED functions are lifted out of vendor/steward.js
// and RUN; nothing here matches text in app/*.jsx. No browser is driven.
// SABOTAGE (each turns the named tests red): delete `ed.author === m0.by` in subscribeGroupChat / `ed.author !== authorPub` in
// subscribeDMThread's editFor -> the FORGERY tests; make the stash require a known target -> the OUT-OF-ORDER tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { encrypt as nip44e, decrypt as nip44d, getConversationKey as nip44ck } from 'nostr-tools/nip44';
import { decrypt as nip04d } from 'nostr-tools/nip04';
import { fnBody, stmt } from './test-slice.mjs';

const ST = readFileSync(new URL('../vendor/steward.js', import.meta.url), 'utf8');
const churchSk = generateSecretKey(), CHURCH = getPublicKey(churchSk);
const memberSk = generateSecretKey(), MEMBER = getPublicKey(memberSk);
const OTHER = 'c'.repeat(64);

// ── group chat ──────────────────────────────────────────────────────────────────────────────────────────
function room() {
  const body = fnBody(ST, 'subscribeGroupChat(groupId, onMsgs) {', 'subscribeGroupChat');
  let onevent = null; const out = [];
  const pool = { subscribeMany: (_r, _f, h) => { onevent = h.onevent; return { close() {} }; } };
  const scope = { pool, relays: () => [], pub: CHURCH, _skeys: {}, _careRoster: new Set(), _careRosterKnown: false, _memberEmitters: new Set(),
    setTimeout: () => 0, clearTimeout() {}, window: { Steward: { subscribeHidden: (cb) => { cb(new Set()); return () => {}; } } }, Map, Set, JSON };
  new Function('scope', 'with (scope) { return ({ ' + body + ' }); }')(scope).subscribeGroupChat('g1', (m) => { out.length = 0; out.push(...m); });
  const line = (id, by, text, ts = 1000) => ({ kind: 1, id, pubkey: by, content: text, created_at: ts, tags: [['t', 'g1'], ['p', CHURCH]] });
  const edit = (id, orig, by, text, ts) => ({ kind: 1971, id, pubkey: by, content: text, created_at: ts, tags: [['e', orig], ['t', 'g1'], ['p', CHURCH]] });
  return { send: (e) => onevent(e), line, edit, out };
}
test('console group: an edit rewrites the line IN PLACE (same id, "edited"), and draws NO second message', () => {
  const r = room(); r.send(r.line('m1', MEMBER, 'meet at 10')); r.send(r.line('m2', CHURCH, 'ok'));
  r.send(r.edit('e1', 'm1', MEMBER, 'meet at 11', 2000));
  assert.deepEqual(r.out.map(m => m.id), ['m1', 'm2'], 'the edit became a message');
  assert.equal(r.out[0].text, 'meet at 11'); assert.equal(r.out[0].edited, true); assert.notEqual(r.out[1].edited, true);
});
test('console group FORGERY: an edit by anybody but the line\'s author changes nothing — in either arrival order', () => {
  const a = room(); a.send(a.line('m1', MEMBER, 'real words')); a.send(a.edit('f1', 'm1', OTHER, 'forged', 2000));
  assert.equal(a.out[0].text, 'real words', 'A MEMBER REWROTE ANOTHER\'S LINE ON THE CONSOLE'); assert.notEqual(a.out[0].edited, true);
  const b = room(); b.send(b.edit('f1', 'm1', OTHER, 'forged first', 2000)); b.send(b.line('m1', MEMBER, 'real words'));
  assert.equal(b.out[0].text, 'real words', 'A FORGED EDIT THAT BEAT ITS LINE REWROTE IT ON THE CONSOLE');
});
test('console group OUT OF ORDER: an edit that arrives BEFORE its line folds when the line lands (authors match); newest wins either order', () => {
  const a = room(); a.send(a.edit('e1', 'm1', MEMBER, 'edited first', 2000)); assert.equal(a.out.length, 0, 'an edit alone drew a message');
  a.send(a.line('m1', MEMBER, 'original')); assert.equal(a.out[0].text, 'edited first');
  const b = room(); b.send(b.line('m1', MEMBER, 'orig')); b.send(b.edit('e2', 'm1', MEMBER, 'newer', 3000)); b.send(b.edit('e1', 'm1', MEMBER, 'older', 2000));
  assert.equal(b.out[0].text, 'newer', 'an older edit arriving late won');
});
test('console group: "editable" is true for the church\'s own plain line only — not a member\'s, not a card/flagged line', () => {
  const r = room(); r.send(r.line('m1', MEMBER, 'theirs')); r.send(r.line('m2', CHURCH, 'ours'));
  const own = r.out.find(m => m.id === 'm2'), theirs = r.out.find(m => m.id === 'm1');
  assert.equal(own.editable, true, 'control: the church could not edit its own line'); assert.equal(theirs.editable, false, 'Edit offered on a member\'s line (edit is self-only)');
});

// ── DMs ─────────────────────────────────────────────────────────────────────────────────────────────────
const DEC = stmt(ST, 'var _dmDecrypt =', '_dmDecrypt'), ENC = stmt(ST, 'var _dmEncrypt =', '_dmEncrypt');
const WRP = stmt(ST, 'var _dmWrap =', '_dmWrap'), UNW = stmt(ST, 'var _dmUnwrap =', '_dmUnwrap');
const decName = (DEC.match(/return (\w+)\(ct, (\w+)\(/) || [])[1], ckName = (DEC.match(/return \w+\(ct, (\w+)\(/) || [])[1], dec04Name = (DEC.match(/await (\w+)\(sk2/) || [])[1], encName = (ENC.match(/=> (\w+)\(text, /) || [])[1];
assert.ok(decName && ckName && dec04Name && encName, 're-anchor: bundle crypto helper names');
const helpers = new Function(decName, ckName, dec04Name, encName, ENC + '\n' + DEC + '\n' + WRP + '\n' + UNW + '\nreturn { _dmEncrypt, _dmDecrypt, _dmWrap, _dmUnwrap };')((ct, k) => nip44d(ct, k), nip44ck, nip04d, (t, k) => nip44e(t, k));
function lift(method, stubs) {
  const proxy = new Proxy(stubs, { has: (t, k) => (k in t) || !(k in globalThis), get: (t, k) => { if (k in t) return t[k]; if (k === Symbol.unscopables) return undefined; throw new ReferenceError('needs a stub for ' + String(k)); }, set: (t, k, v) => { t[k] = v; return true; } });
  return new Function('scope', `with (scope) { return ({ ${fnBody(ST, method.anchor, method.name)} }).${method.name}; }`)(proxy);
}
function thread() {
  const handlers = {}; const out = { msgs: [] };
  const pool = { subscribeMany: (_r, _f, h) => { Object.assign(handlers, h); return { close() {} }; } };
  const sub = lift({ anchor: 'subscribeDMThread(peerHex, onMsgs) {', name: 'subscribeDMThread' }, { pool, relays: () => [], sk: churchSk, pub: CHURCH, _dmDecrypt: helpers._dmDecrypt, _dmUnwrap: helpers._dmUnwrap, _dmIdxNote: () => ({}), _unwrapDM: () => null, _wrapSenderAllowed: async () => true });
  sub(MEMBER, (m) => { out.msgs = m; });
  out.deliver = async (e) => { handlers.onevent(e); await new Promise(r => setTimeout(r, 20)); };
  return out;
}
const k4 = (fromSk, to, body, cid, ts) => finalizeEvent({ kind: 4, created_at: ts, tags: [['p', to], ['cid', cid]], content: nip44e(body, nip44ck(fromSk, to)) }, fromSk);
const editBody = (text, cid) => JSON.stringify({ v: 1, t: text, ed: cid });
test('console DM: a member\'s edit of their own message rewrites it in place and is NEVER shown as a message of its own', async () => {
  const t = thread();
  await t.deliver(k4(memberSk, CHURCH, 'call me at ten', 'cid1', 1000));
  await t.deliver(k4(memberSk, CHURCH, editBody('call me at eleven', 'cid1'), 'cid2', 2000));
  assert.equal(t.msgs.length, 1, 'THE EDIT WAS SHOWN AS A SECOND MESSAGE ON THE CONSOLE');
  assert.equal(t.msgs[0].text, 'call me at eleven'); assert.equal(t.msgs[0].edited, true); assert.doesNotMatch(JSON.stringify(t.msgs), /"ed"|v":1/, 'the raw envelope leaked into the thread');
});
test('console DM OUT OF ORDER: an edit that arrives before its message folds when the message lands', async () => {
  const t = thread();
  await t.deliver(k4(memberSk, CHURCH, editBody('edited first', 'cid1'), 'cid2', 2000));
  assert.equal(t.msgs.length, 0, 'an edit alone drew something');
  await t.deliver(k4(memberSk, CHURCH, 'original', 'cid1', 1000)); assert.equal(t.msgs[0].text, 'edited first');
});
test('console DM FORGERY: the member\'s edit naming the CHURCH\'s message is ignored — in either arrival order', async () => {
  const a = thread();
  await a.deliver(k4(churchSk, MEMBER, 'our real words', 'cidC', 1000)); await a.deliver(k4(memberSk, CHURCH, editBody('forged', 'cidC'), 'cidF', 2000));
  assert.equal(a.msgs.length, 1); assert.equal(a.msgs[0].text, 'our real words', 'THE MEMBER REWROTE THE CHURCH\'S MESSAGE'); assert.notEqual(a.msgs[0].edited, true);
  const b = thread();
  await b.deliver(k4(memberSk, CHURCH, editBody('forged first', 'cidC'), 'cidF', 2000)); await b.deliver(k4(churchSk, MEMBER, 'our real words', 'cidC', 1000));
  assert.equal(b.msgs[0].text, 'our real words', 'A FORGED EDIT THAT BEAT ITS TARGET REWROTE IT');
});
// ── the send side ───────────────────────────────────────────────────────────────────────────────────────
test('console _dmWrap/_dmUnwrap round-trip `ed`; an ordinary DM stays a bare string; editDM sends through sendDM with { editOf: cid }', async () => {
  assert.deepEqual(JSON.parse(helpers._dmWrap('new', undefined, { editOf: 'cidX' })), { v: 1, t: 'new', ed: 'cidX' });
  assert.equal(helpers._dmUnwrap(helpers._dmWrap('new', undefined, { editOf: 'cidX' })).edit, 'cidX'); assert.equal(helpers._dmWrap('plain'), 'plain');
  const calls = []; const editDM = lift({ anchor: 'editDM(peerHex, msgId, text) {', name: 'editDM' }, { _dmIndex: new Map([['k4', { cid: 'cidK' }]]), Promise });
  const r = await editDM.call({ sendDM: async (...a) => { calls.push(a); return { id: 'x' }; } }, MEMBER, 'k4', '  fixed ');
  assert.deepEqual(calls[0], [MEMBER, 'fixed', undefined, { editOf: 'cidK' }]); assert.ok(r);
  assert.equal(await editDM.call({ sendDM: async () => { throw new Error('no'); } }, MEMBER, 'k4', '   '), null, 'an empty edit was sent');
});
test('console editPost: a KIND_EDIT [e,orig][t,net][t,group][p,church] in clear for an open room; CIPHERTEXT + enc in a sealed room; refuses (null, nothing published) a sealed room with no key', async () => {
  const gkey = nip44ck(generateSecretKey(), getPublicKey(generateSecretKey())); const pubd = [];
  const enc = (ST.match(/body = (\w+)\(text, gkey\)/) || [])[1]; assert.ok(enc, 're-anchor: editPost sealing call');
  const mk = (skeys, sealed) => lift({ anchor: 'editPost(origId, content, group) {', name: 'editPost' }, { sk: churchSk, pub: CHURCH, NET: 'trinityone', KIND_EDIT: 1971, _skeys: skeys, _sealedGroupIds: new Set(sealed), TextEncoder, now: () => 5, feChurch: (t) => t, publish: async (t) => { const e = finalizeEvent(t, churchSk); pubd.push(e); return e; }, [enc]: (t, k) => nip44e(t, k) });
  const open = await mk({}, []).call({}, 'm1', ' fixed ', 'g1');
  assert.equal(open.kind, 1971); assert.equal(open.content, 'fixed'); assert.deepEqual(open.tags, [['e', 'm1'], ['t', 'trinityone'], ['t', 'g1'], ['p', CHURCH]]);
  const sealed = await mk({ g2: [gkey] }, ['g2']).call({}, 'm1', 'secret fix', 'g2');
  assert.ok(sealed.tags.some(t => t[0] === 'enc')); assert.doesNotMatch(sealed.content, /secret fix/, 'A SEALED ROOM\'S EDIT WENT OUT IN CLEAR'); assert.equal(nip44d(sealed.content, gkey), 'secret fix');
  const n = pubd.length; assert.equal(await mk({}, ['g3']).call({}, 'm1', 'x', 'g3'), null); assert.equal(pubd.length, n, 'nothing may be published for a sealed room with no key');
});
