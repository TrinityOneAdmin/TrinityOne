// EDITING A SENT DM MUST NOT WAKE OR PING THE OTHER PERSON'S PHONE (owner decision 2026-12-08).
//   Run: node --test scripts/a-dm-edit-does-not-wake-the-phone.test.mjs
//
// An edit rides the same two legs as a message (a cleartext kind-4 and a kind-1059 wrap) with `ed:<cid>` inside the encrypted
// envelope, so the background reader (plugins/trinity-directpush/js/bg-entry.js) would count it as a new DM unless it looks.
// What runs is shipped code: selectCountable lifted from bg-entry.js and RUN; _dmEditOf (the kind-4 leg's detector) and
// _dmWrap/_dmUnwrap lifted from vendor/fellowship.js and RUN. Controls: an ordinary DM on the same legs still counts.
// NOT covered by an executable test: the one call in __dpStart that feeds the kind-4 ids found by _dmEditOf into selectCountable
// (that function needs a whole phone to run). The wrap leg and the detector are each tested; the join between them is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';

const BG = readFileSync(new URL('../plugins/trinity-directpush/js/bg-entry.js', import.meta.url), 'utf8');
const BUNDLE = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');
const selectCountable = new Function('DM_KIND', 'WRAP_KIND', fnBody(BG, 'function selectCountable(', 'selectCountable') + '\nreturn selectCountable;')(4, 1059);
function lift(src, scope) {
  const proxy = new Proxy(scope, { has: (t, k) => (k in t) || !(k in globalThis), get: (t, k) => { if (k in t) return t[k]; if (k === Symbol.unscopables) return undefined; throw new ReferenceError('needs a stub for ' + String(k)); }, set: (t, k, v) => { t[k] = v; return true; } });
  return new Function('scope', `with (scope) { return ${src}; }`)(proxy);
}
const fnSrc = (anchor, name) => { const b = fnBody(BUNDLE, anchor, name); return '(' + (/^(async )?function\b/.test(b) ? b : b.replace(/^(async )?/, (m) => m + 'function ')) + ')'; };
const dmWrap = lift(fnSrc('_dmWrap(text, replyTo, meta) {', '_dmWrap'), {});
const dmUnwrap = lift(fnSrc('_dmUnwrap(body) {', '_dmUnwrap'), {});

const ME = 'a'.repeat(64), PEER = 'b'.repeat(64);
const rumor = (id, from, body) => ({ id, kind: 14, pubkey: from, created_at: 1000, content: body, tags: [['p', ME]] });
const wrapEv = (id, r) => ({ id, kind: 1059, pubkey: 'r'.repeat(64), created_at: 1, tags: [['p', ME]], content: 'x', _r: r });
const unwrap = (w) => ({ rumor: w._r, seal: {} });
const k4 = (id, from, cid) => ({ id, kind: 4, pubkey: from, created_at: 1000, tags: [['p', ME], ['cid', cid]], content: 'ct' });
const edit = { body: (c) => dmUnwrap(c).edit, k4: new Set() };

test('CONTROL: an ordinary DM — a wrap and its kind-4 twin — counts once', () => {
  const r = rumor('m1', PEER, dmWrap('hello'));
  const out = selectCountable([wrapEv('w1', r), k4('k1', PEER, 'm1')], new Set(), unwrap, ME, edit);
  assert.equal(out.evs.length, 1, 'an ordinary DM stopped counting — every edit assertion below would be vacuous');
});
test('an EDIT arriving as a wrap is not counted', () => {
  const r = rumor('e1', PEER, dmWrap('corrected', null, { editOf: 'm1' }));
  const out = selectCountable([wrapEv('w2', r)], new Set(), unwrap, ME, edit);
  assert.equal(out.evs.length, 0, 'A DM EDIT WOULD WAKE THE PHONE (wrap leg)'); assert.equal(out.stats.edits, 1);
});
test('an EDIT arriving as a kind-4 (found by the detector) is not counted', () => {
  const out = selectCountable([k4('k2', PEER, 'e1')], new Set(), unwrap, ME, { body: edit.body, k4: new Set(['k2']) });
  assert.equal(out.evs.length, 0, 'A DM EDIT WOULD WAKE THE PHONE (kind-4 leg)');
  assert.equal(selectCountable([k4('k3', PEER, 'm9')], new Set(), unwrap, ME, { body: edit.body, k4: new Set(['k2']) }).evs.length, 1, 'control: a kind-4 NOT in the edit set must still count');
});
test('without the edit argument nothing changes (older callers)', () => {
  const r = rumor('e1', PEER, dmWrap('corrected', null, { editOf: 'm1' }));
  assert.equal(selectCountable([wrapEv('w2', r)], new Set(), unwrap, ME).evs.length, 1);
});
test('_dmEditOf (the kind-4 detector) returns the edited cid for an edit, null for an ordinary DM, and never throws', async () => {
  const sc = { sk: new Uint8Array(32), window: { Fellowship: { _dmUnwrap: dmUnwrap } }, _dmDecrypt: async (_s, _p, c) => c };
  const dmEditOf = lift(fnSrc('async _dmEditOf(e) {', '_dmEditOf'), sc);
  assert.equal(await dmEditOf({ pubkey: PEER, content: dmWrap('x', null, { editOf: 'cidZ' }) }), 'cidZ');
  assert.equal(await dmEditOf({ pubkey: PEER, content: 'just a message' }), null);
  sc._dmDecrypt = async () => { throw new Error('bad'); }; assert.equal(await dmEditOf({ pubkey: PEER, content: 'z' }), null);
});
