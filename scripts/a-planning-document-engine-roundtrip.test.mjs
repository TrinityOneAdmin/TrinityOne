// THE PLANNING DOCUMENT ENGINE, RUN — NOT READ.
//   Run: node --test scripts/a-planning-document-engine-roundtrip.test.mjs
//
// publishPlanningDoc / postPlanningCard / removePlanningDoc / subscribePlanningDocs (src/steward.src.js) and
// subscribeGroupPlanningDocs (src/fellowship.src.js) are LIFTED out of the source and executed, with the real
// seal pair and a real NIP-44 key. Only `publish` is a spy (it is the thing whose arguments are asserted).
// The shipped bundles (vendor/*.js — esbuild removes dead code there, so a text match means something) are
// checked to carry the same functions, so a stale rebuild fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { v2 as nip44v2 } from 'nostr-tools/nip44';
import { fnBody, stripComments } from './test-slice.mjs';

const STEW = readFileSync(new URL('../src/steward.src.js', import.meta.url), 'utf8');
const FELL = readFileSync(new URL('../src/fellowship.src.js', import.meta.url), 'utf8');
const V_STEW = readFileSync(new URL('../vendor/steward.js', import.meta.url), 'utf8');
const V_FELL = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');

const unhex = (h) => Uint8Array.from(h.match(/.{2}/g).map(x => parseInt(x, 16)));
const KEY = 'cd'.repeat(32);
const PLANNING_D = 'trinityone/planning:';

const lift = (src, sig, name) => {
  const body = stripComments(fnBody(src, sig, name));
  assert.ok(body.startsWith(sig), name + ' slice drifted — re-anchor rather than widening');
  return body.replace(sig, sig.startsWith('async') ? 'async function (' + sig.slice(sig.indexOf('(') + 1) : 'function (' + sig.slice(sig.indexOf('(') + 1));
};

function rig({ ring = [KEY], relayAccepts = true, sk = new Uint8Array(32), reason = '' } = {}) {
  const sent = [];
  const fails = [];
  let clock = 1788573385;   // ticks on every call, so a created date that is NOT kept stable shows up
  const scope = {
    sk, _nameKeyRing: ring.slice(), _unhex: unhex,
    nip44e: (p, k) => nip44v2.encrypt(p, k), nip44d: (c, k) => nip44v2.decrypt(c, k),
    NAME_KEY_WAIT_MS: 150, PLANNING_D, NET: 'trinityone', now: () => (clock += 100), _evtSeq: 0,
    feChurch: (e) => e,
    _addrLocked: () => false,
    _saveFailed: (why) => { fails.push(why); return null; }, _lastSaveFail: '',
    publish: (e, po) => { sent.push(e); if (!relayAccepts && po) po.reason = reason; return Promise.resolve(relayAccepts); },
  };
  const seal = stripComments(fnBody(STEW, 'function _sealChurchDoc(obj)', '_sealChurchDoc')) + '\n' + stripComments(fnBody(STEW, 'function _sealChurchDocReady(obj)', '_sealChurchDocReady'));
  const pub = lift(STEW, 'async publishPlanningDoc(doc, asPub)', 'publishPlanningDoc');
  const names = Object.keys(scope);
  // `_evtSeq` is incremented by the lifted function, so it lives in the closure, not in the argument list
  const fns = new Function(...names, seal + '\nconst publishPlanningDoc = ' + pub + ';\nreturn { publishPlanningDoc };')(...names.map(n => scope[n]));
  return { ...fns, sent, fails };
}
const open = (content) => JSON.parse(nip44v2.decrypt(JSON.parse(content).e, unhex(KEY)));

test('a planning document with NO title is refused and nothing is published', async () => {
  const r = rig();
  assert.equal(await r.publishPlanningDoc({ title: '   ', text: 'x', groupId: 'g1' }), null);
  assert.equal(r.sent.length, 0);
});

test('a document with a group is tagged to it, sealed, and round-trips', async () => {
  const r = rig();
  const out = await r.publishPlanningDoc({ groupId: 'g1', title: 'Easter plan', subtitle: 'Sunday 5 April', text: 'Set up at 7am — Margaret Hoyle leads' });
  assert.ok(out && out.id && out.id.startsWith('plan'), 'the document reported failure');
  assert.equal(r.sent.length, 1);
  const ev = r.sent[0];
  assert.equal(ev.kind, 30078);
  assert.deepEqual(ev.tags.filter(t => t[0] !== 'd' || true), [['d', PLANNING_D + out.id], ['t', 'trinityone'], ['t', 'g1']]);
  assert.doesNotMatch(ev.content, /Easter|Margaret/, 'the title or a name is legible on the wire');
  const body = open(ev.content);
  assert.equal(body.title, 'Easter plan'); assert.equal(body.groupId, 'g1'); assert.equal(body.subtitle, 'Sunday 5 April');
  assert.equal(body.text, 'Set up at 7am — Margaret Hoyle leads');
});

test('a document with NO group carries no group tag at all (a steward-only note)', async () => {
  const r = rig();
  const out = await r.publishPlanningDoc({ title: 'Staff notes', text: 'private' });
  assert.ok(out);
  assert.deepEqual(r.sent[0].tags, [['d', PLANNING_D + out.id], ['t', 'trinityone']]);
  assert.equal(open(r.sent[0].content).groupId, '');
});

test('the created date is STABLE across an edit, and the id is kept', async () => {
  const r = rig();
  const first = await r.publishPlanningDoc({ groupId: 'g1', title: 'A', text: 'x' });
  const second = await r.publishPlanningDoc({ ...first, text: 'edited' });
  assert.equal(second.id, first.id);
  assert.equal(second.created, first.created);
  assert.equal(r.sent.length, 2);
  assert.equal(open(r.sent[1].content).text, 'edited');
});

test('caps: title 120, subtitle 200, text 12000', async () => {
  const r = rig();
  await r.publishPlanningDoc({ groupId: 'g', title: 'T'.repeat(500), subtitle: 'S'.repeat(500), text: 'x'.repeat(20000) });
  const b = open(r.sent[0].content);
  assert.equal(b.title.length, 120); assert.equal(b.subtitle.length, 200); assert.equal(b.text.length, 12000);
});

test('with NO name key (that never arrives) nothing is published and the failure is "nokey"', async () => {
  const r = rig({ ring: [] });
  assert.equal(await r.publishPlanningDoc({ groupId: 'g1', title: 'A', text: 'x' }), null);
  assert.equal(r.sent.length, 0, 'it published without a key — in the clear');
  assert.deepEqual(r.fails, ['nokey']);
});

test('a document no relay accepted resolves null, not a success object', async () => {
  const r = rig({ relayAccepts: false });
  assert.equal(await r.publishPlanningDoc({ groupId: 'g1', title: 'A', text: 'x' }), null);
  assert.equal(r.sent.length, 1, 'the publish was never attempted');
  assert.deepEqual(r.fails, ['relay']);
});

test('a locked console (no signing key) publishes nothing', async () => {
  const r = rig({ sk: null });
  assert.equal(await r.publishPlanningDoc({ groupId: 'g1', title: 'A', text: 'x' }), null);
  assert.equal(r.sent.length, 0);
});

// ── the chat card ──
function cardRig(refusal, result) {
  const calls = [];
  const self = { lastPostRefusal: '', publishPost(body, group, reply, opts) { calls.push({ body, group, reply, opts }); self.lastPostRefusal = refusal || ''; return Promise.resolve(result); } };
  const fn = new Function('return ' + lift(STEW, 'async postPlanningCard(doc)', 'postPlanningCard') + ';')();
  return { post: (d) => fn.call(self, d), calls };
}
const DOC = { id: 'plan1', groupId: 'g1', title: 'Easter plan', subtitle: 'Sunday', text: 'Line one\nLine two' };

test('postPlanningCard posts a planning card into the group, with the plain text as the fallback body', async () => {
  const c = cardRig('', { id: 'e' });
  assert.equal(await c.post(DOC), true);
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].group, 'g1');
  assert.equal(c.calls[0].body, 'Easter plan\nSunday\n\nLine one\nLine two');
  const tag = c.calls[0].opts.tags[0];
  assert.equal(tag[0], 'card'); assert.equal(tag[1], '1');
  assert.deepEqual(JSON.parse(tag[2]), { type: 'planning', id: 'plan1', title: 'Easter plan', subtitle: 'Sunday', text: 'Line one\nLine two', branded: true });   // branded defaults ON (doc.branded !== false)
});

test('postPlanningCard with NO group refuses and posts nothing', async () => {
  const c = cardRig('', { id: 'e' });
  await assert.rejects(() => c.post({ ...DOC, groupId: '' }), /no group/);
  assert.equal(c.calls.length, 0);
});

test('a refused post says why — locked, nokey, unsealable, and a plain refusal — and a relay failure says so', async () => {
  for (const [why, re] of [['locked', /locked/], ['nokey', /key for that private group/], ['unsealable', /could not be sealed/], ['', /Nothing left this console/]]) {
    await assert.rejects(() => cardRig(why, null).post(DOC), re, 'refusal "' + why + '"');
  }
  await assert.rejects(() => cardRig('', false).post(DOC), /nothing reached your church/);
});

test('removePlanningDoc publishes a tombstone at the same address', async () => {
  const sent = [];
  const fn = new Function('sk', 'publish', 'feChurch', 'now', 'PLANNING_D', 'NET', 'return ' + lift(STEW, 'removePlanningDoc(id)', 'removePlanningDoc') + ';')(new Uint8Array(32), (e) => { sent.push(e); return Promise.resolve(true); }, (e) => e, () => 1, PLANNING_D, 'trinityone');
  await fn('plan9');
  assert.deepEqual(sent[0].tags, [['d', PLANNING_D + 'plan9'], ['t', 'trinityone'], ['deleted', '1']]);
  assert.equal(sent[0].content, '');
});

// ── readers ──
test('the console subscription maps the sealed body, sorts newest first, and gives a locked copy a shape', () => {
  let args;
  const self = { _subAddr: (...a) => { args = a; } };
  const fn = new Function('PLANNING_D', 'return ' + lift(STEW, 'subscribePlanningDocs(onDocs)', 'subscribePlanningDocs') + ';')(PLANNING_D);
  let got; fn.call(self, (d) => { got = d; });
  assert.equal(args[0], PLANNING_D);
  assert.deepEqual(args[1]({ groupId: 'g', title: 'T', subtitle: 'S', text: 'X', draft: true, created: 5 }, 'p1'), { id: 'p1', groupId: 'g', title: 'T', subtitle: 'S', text: 'X', draft: true, created: 5 });
  args[2]([{ id: 'a', created: 1 }, { id: 'b', created: 9 }, { id: 'c', created: 4 }]);
  assert.deepEqual(got.map(d => d.id), ['b', 'c', 'a']);
  assert.equal(args[3]('zz').id, 'zz');
});

test('the member subscription returns ONLY this group’s, readable, non-draft documents — never a note or another group’s', () => {
  let args;
  const win = { Fellowship: { _subChurchAddr: (...a) => { args = a; return () => {}; } } };
  const fn = new Function('window', 'return ' + lift(FELL, 'subscribeGroupPlanningDocs(churchNpub, groupId, onDocs)', 'subscribeGroupPlanningDocs') + ';')(win);
  let got; fn('npub1x', 'g1', (d) => { got = d; });
  assert.equal(args[1], PLANNING_D);
  args[3]([
    { id: 'mine', groupId: 'g1', title: 'Mine', created: 5 },
    { id: 'mine2', groupId: 'g1', title: 'Mine too', created: 9 },
    { id: 'other', groupId: 'g2', title: 'Other group' },
    { id: 'note', groupId: '', title: 'Steward-only note' },
    { id: 'locked', _locked: true },
    { id: 'draft', groupId: 'g1', draft: true, title: 'Draft' },
  ]);
  assert.deepEqual(got.map(d => d.id), ['mine2', 'mine']);
  let empty; fn('npub1x', '', (d) => { empty = d; });
  assert.deepEqual(empty, [], 'no group id must return nothing, not every document');
});

test('the shipped bundles carry the engine, and the member bundle opens planning: under the name key', () => {
  for (const [name, v] of [['vendor/steward.js', V_STEW]]) {
    for (const w of ['publishPlanningDoc', 'postPlanningCard', 'removePlanningDoc', 'subscribePlanningDocs']) assert.match(v, new RegExp(w), name + ' lacks ' + w + ' — rebuild with scripts/build-steward.sh');
  }
  assert.match(V_FELL, /subscribeGroupPlanningDocs/, 'vendor/fellowship.js lacks subscribeGroupPlanningDocs — rebuild with scripts/build-fellowship.sh');
  assert.match(V_FELL, /CHURCH_SEALED_PFXS = \[[^\]]*trinityone\/planning:/s, 'planning: is not in the sealed-prefix list, so a late name key would never re-open it');
});
