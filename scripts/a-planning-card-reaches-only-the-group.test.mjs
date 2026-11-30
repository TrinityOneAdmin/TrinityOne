// A PLANNING CARD REACHES ONLY THE GROUP IT WAS SHARED TO — SEALED WHEN THE ROOM IS SEALED, REFUSED WHEN IT CANNOT BE.
//   Run: node --test scripts/a-planning-card-reaches-only-the-group.test.mjs
//
// "Share to chat" posts a kind-1 into ONE group, carrying ['card','1',{type:'planning',…}]. The shipped publishPost
// (lifted out of vendor/steward.js, bundle names — dead code is removed there, so this reads what the console loads)
// is run with a real room key:
//   · an OPEN room: the body and the card travel in the clear, tagged to that group and to no other;
//   · a SEALED room: the body AND the card are sealed under the room key (['card','1',<ciphertext>,'enc']) — a planning
//     document's text must not be handed to the relay in the clear because it rides in a tag;
//   · refusals — no key for a sealed room ('nokey'), a body or card that will not seal or is over the 65535-byte NIP-44
//     limit ('unsealable'), a locked console ('locked') — resolve null with lastPostRefusal set and NOTHING published;
// and postPlanningCard turns each refusal into the steward's own words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { v2 as nip44v2 } from 'nostr-tools/nip44';
import { fnBody } from './test-slice.mjs';

const STEWARD = readFileSync(new URL('../vendor/steward.js', import.meta.url), 'utf8');
const SRC = readFileSync(new URL('../src/steward.src.js', import.meta.url), 'utf8');
const CHURCH = 'c'.repeat(64);
const ROOMKEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1);

function rig({ sk = new Uint8Array(32).fill(1), keys = {}, sealed = [], publishOk = true } = {}) {
  const sent = [];
  const self = { lastPostRefusal: '' };
  const scope = {
    sk, pub: CHURCH, NET: 'trinityone', now: () => 1788573385, _skeys: keys, _sealedGroupIds: new Set(sealed),
    encrypt2: (p, k) => nip44v2.encrypt(p, k), TextEncoder,   // the BUNDLE's name for nip44e console: { warn() {} }, Promise, Array,
    feChurch: (e) => e, publish: (e) => { sent.push(e); return Promise.resolve(publishOk); },
  };
  const body = fnBody(STEWARD, 'publishPost(content, group, replyTo, opts) {', 'publishPost');
  const api = new Function('scope', 'with (scope) { return ({ ' + body + ' }); }')(scope);
  return { post: (...a) => api.publishPost.apply(self, a), self, sent };
}
const CARD = { type: 'planning', id: 'p1', title: 'Easter plan', subtitle: 'Sunday', text: 'Set up at 7am — bring the red crates' };
const tags = (card = CARD) => ({ tags: [['card', '1', JSON.stringify(card)]] });

test('into an OPEN room the card is posted to that group and no other, with the church scope', async () => {
  const r = rig();
  assert.ok(await r.post('Easter plan\nSunday\n\nSet up', 'g-open', null, tags()));
  const e = r.sent[0];
  assert.equal(e.kind, 1);
  assert.deepEqual(e.tags.filter(t => t[0] === 't').map(t => t[1]), ['trinityone', 'g-open']);
  assert.deepEqual(e.tags.find(t => t[0] === 'p'), ['p', CHURCH]);
  assert.deepEqual(JSON.parse(e.tags.find(t => t[0] === 'card')[2]), CARD);
  assert.equal(r.self.lastPostRefusal, '');
});

test('into a SEALED room the body AND the card are sealed under the room key — no title or text on the wire', async () => {
  const r = rig({ keys: { 'g-sealed': [ROOMKEY] }, sealed: ['g-sealed'] });
  assert.ok(await r.post('Easter plan\nSunday\n\nSet up', 'g-sealed', null, tags()));
  const e = r.sent[0];
  const wire = JSON.stringify(e);
  assert.doesNotMatch(wire, /Easter plan|red crates|Set up/, 'the document is legible on the wire');
  assert.ok(e.tags.some(t => t[0] === 'enc'));
  const card = e.tags.find(t => t[0] === 'card');
  assert.equal(card[3], 'enc');
  assert.deepEqual(JSON.parse(nip44v2.decrypt(card[2], ROOMKEY)), CARD);
  assert.equal(nip44v2.decrypt(e.content, ROOMKEY), 'Easter plan\nSunday\n\nSet up');
});

test('a sealed room this console holds NO key for is refused: nothing is published and the reason is "nokey"', async () => {
  const r = rig({ sealed: ['g-sealed'] });
  assert.equal(await r.post('x', 'g-sealed', null, tags()), null);
  assert.equal(r.sent.length, 0, 'the card went out in the clear');
  assert.equal(r.self.lastPostRefusal, 'nokey');
});

test('a card that will not seal (over the 65535-byte limit) is refused as "unsealable", never sent without its card', async () => {
  const r = rig({ keys: { 'g-sealed': [ROOMKEY] }, sealed: ['g-sealed'] });
  const huge = { ...CARD, text: 'é'.repeat(40000) };   // 80,000 bytes of UTF-8
  assert.equal(await r.post('short body', 'g-sealed', null, tags(huge)), null);
  assert.equal(r.sent.length, 0);
  assert.equal(r.self.lastPostRefusal, 'unsealable');
});

test('a body over 65535 bytes into a sealed room is refused as "unsealable"', async () => {
  const r = rig({ keys: { 'g-sealed': [ROOMKEY] }, sealed: ['g-sealed'] });
  assert.equal(await r.post('é'.repeat(40000), 'g-sealed', null, tags()), null);
  assert.equal(r.sent.length, 0);
  assert.equal(r.self.lastPostRefusal, 'unsealable');
});

test('a locked console (no signing key) publishes nothing and says "locked"', async () => {
  const r = rig({ sk: null });
  assert.equal(await r.post('x', 'g-open', null, tags()), null);
  assert.equal(r.sent.length, 0);
  assert.equal(r.self.lastPostRefusal, 'locked');
});

test('the largest legal document (12000 characters of 3-byte text) still seals: caps keep a card inside the limit', async () => {
  const r = rig({ keys: { 'g-sealed': [ROOMKEY] }, sealed: ['g-sealed'] });
  const text = '€'.repeat(12000);   // 36,000 bytes
  const fallback = 'T\nS\n\n' + text;
  assert.ok(await r.post(fallback, 'g-sealed', null, tags({ ...CARD, text })), 'a document at the cap could not be shared to a sealed room');
});

test('postPlanningCard, on top of the shipped publishPost, says why a sealed room refused it — and posts nothing', async () => {
  const end = fnBody(SRC, 'async postPlanningCard(doc) {', 'postPlanningCard');
  const fn = new Function('return ' + end.replace('async postPlanningCard(doc) {', 'async function (doc) {') + ';')();
  const r = rig({ sealed: ['g-sealed'] });
  const self = { get lastPostRefusal() { return r.self.lastPostRefusal; }, publishPost: (...a) => r.post(...a) };   // the refusal is set on publishPost's own `this`; read it through
  await assert.rejects(() => fn.call(self, { id: 'p1', groupId: 'g-sealed', title: 'T', subtitle: '', text: 'x' }), /key for that private group/);
  assert.equal(r.sent.length, 0);
});
