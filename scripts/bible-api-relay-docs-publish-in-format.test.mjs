// THE LICENSED-BIBLE RELAY DOCUMENTS, PUBLISHED — lifted from src/steward.src.js and RUN with a real NIP-44 key.
//   Run: node --test scripts/bible-api-relay-docs-publish-in-format.test.mjs
// Only `publish` is a spy. Also: trinityone/bible-api-key is in the member app's CHURCH_SEALED_PFXS (and the shipped
// bundles), and trinityone/bible-api (the cleartext list) is deliberately NOT.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { v2 as nip44v2 } from 'nostr-tools/nip44';
import { fnBody, stripComments } from './test-slice.mjs';

const R = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const STEW = R('src/steward.src.js'), FELL = R('src/fellowship.src.js');
const unhex = (h) => Uint8Array.from(h.match(/.{2}/g).map(x => parseInt(x, 16)));
const KEY = 'ab'.repeat(32);
const lift = (sig, name) => {
  const body = stripComments(fnBody(STEW, sig, name));
  assert.ok(body.startsWith(sig), name + ' slice drifted');
  return body.replace(sig, (sig.startsWith('async') ? 'async ' : '') + 'function (' + sig.slice(sig.indexOf('(') + 1));
};
function rig({ ring = [KEY], accepts = true } = {}) {
  const sent = [], fails = []; let clock = 1800000000;
  const scope = { sk: new Uint8Array(32), _nameKeyRing: ring.slice(), _unhex: unhex, nip44e: (p, k) => nip44v2.encrypt(p, k), nip44d: (c, k) => nip44v2.decrypt(c, k),
    NAME_KEY_WAIT_MS: 150, BIBLE_API_D: 'trinityone/bible-api', BIBLE_API_KEY_D: 'trinityone/bible-api-key', NET: 'trinityone', now: () => (clock += 10),
    feChurch: (e) => e, _addrLocked: () => false, _saveFailed: (w) => { fails.push(w); return null; }, _lastSaveFail: '',
    publish: (e, po) => { sent.push(e); return Promise.resolve(accepts); } };
  const seal = ['function _sealChurchDoc(obj)', 'function _sealChurchDocReady(obj)'].map(s => stripComments(fnBody(STEW, s, s))).join('\n');
  const names = Object.keys(scope);
  const out = new Function(...names, seal + '\nconst publishBibleApi = ' + lift('async publishBibleApi(cfg)', 'publishBibleApi')
    + ';\nconst removeBibleApi = ' + lift('async removeBibleApi()', 'removeBibleApi') + ';\nreturn { publishBibleApi, removeBibleApi };')(...names.map(n => scope[n]));
  return { ...out, sent, fails };
}
const T = [{ id: 'NLT', providerBibleId: 'b1', name: 'New Living Translation', abbreviation: 'NLT' }, { id: 'WEB', providerBibleId: 'b3', name: 'World English Bible', default: true }];
const dTag = (e) => e.tags.find(t => t[0] === 'd')[1];

test('publishes the sealed KEY doc first, then the cleartext LIST doc, both kind 30078 tagged trinityone', async () => {
  const r = rig();
  const out = await r.publishBibleApi({ provider: 'api-bible', key: ' sekret-key ', translations: T });
  assert.ok(out); assert.equal(r.sent.length, 2);
  const [k, l] = r.sent;
  assert.equal(k.kind, 30078); assert.equal(l.kind, 30078);
  assert.deepEqual(k.tags, [['d', 'trinityone/bible-api-key'], ['t', 'trinityone']]);
  assert.deepEqual(l.tags, [['d', 'trinityone/bible-api'], ['t', 'trinityone']]);
  assert.doesNotMatch(k.content, /sekret/, 'the API key is legible on the wire');
  assert.deepEqual(JSON.parse(nip44v2.decrypt(JSON.parse(k.content).e, unhex(KEY))), { provider: 'api-bible', key: 'sekret-key' });
  const list = JSON.parse(l.content);
  assert.equal(list.provider, 'api-bible');
  assert.doesNotMatch(l.content, /sekret/, 'the key leaked into the cleartext list');
  assert.deepEqual(list.translations.map(t => [t.id, t.providerBibleId, !!t.default]), [['NLT', 'b1', false], ['WEB', 'b3', true]]);
});
test('exactly one default: none given -> first; two given -> first kept', async () => {
  let r = rig(); await r.publishBibleApi({ provider: 'api-bible', key: 'k', translations: [{ id: 'A', providerBibleId: '1', name: 'A' }, { id: 'B', providerBibleId: '2', name: 'B' }] });
  assert.deepEqual(JSON.parse(r.sent[1].content).translations.map(t => !!t.default), [true, false]);
  r = rig(); await r.publishBibleApi({ provider: 'api-bible', key: 'k', translations: [{ id: 'A', providerBibleId: '1', name: 'A', default: true }, { id: 'B', providerBibleId: '2', name: 'B', default: true }] });
  assert.deepEqual(JSON.parse(r.sent[1].content).translations.map(t => !!t.default), [true, false]);
});
test('no church name key: NOT saved, nothing published, never in the clear', async () => {
  const r = rig({ ring: [] });
  assert.equal(await r.publishBibleApi({ provider: 'api-bible', key: 'k', translations: T }), null);
  assert.equal(r.sent.length, 0); assert.deepEqual(r.fails, ['nokey']);
});
test('a refused key doc stops the list being published (no list without a key behind it)', async () => {
  const r = rig({ accepts: false });
  assert.equal(await r.publishBibleApi({ provider: 'api-bible', key: 'k', translations: T }), null);
  assert.equal(r.sent.length, 1); assert.equal(dTag(r.sent[0]), 'trinityone/bible-api-key');
});
test('empty key, no provider or no translations publishes nothing', async () => {
  const r = rig();
  for (const c of [{ provider: 'api-bible', key: '', translations: T }, { provider: '', key: 'k', translations: T }, { provider: 'api-bible', key: 'k', translations: [] }]) assert.equal(await r.publishBibleApi(c), null);
  assert.equal(r.sent.length, 0);
});
test('removeBibleApi tombstones BOTH documents', async () => {
  const r = rig(); assert.equal(await r.removeBibleApi(), true);
  assert.deepEqual(r.sent.map(dTag), ['trinityone/bible-api', 'trinityone/bible-api-key']);
  for (const e of r.sent) { assert.ok(e.tags.some(t => t[0] === 'deleted')); assert.equal(e.content, ''); }
});
test('CHURCH_SEALED_PFXS carries the key doc and NOT the cleartext list (source and shipped bundle)', () => {
  const grab = (src) => { const m = /(?:const|var) CHURCH_SEALED_PFXS = (\[[^\]]*\])/.exec(stripComments(src)); assert.ok(m, 'array not found'); return new Function('return ' + m[1])(); };
  for (const [name, src] of [['src', FELL], ['vendor', R('vendor/fellowship.js')]]) {
    const a = grab(src);
    assert.ok(a.includes('trinityone/bible-api-key'), name + ': bible-api-key missing from CHURCH_SEALED_PFXS');
    assert.ok(!a.includes('trinityone/bible-api'), name + ': the cleartext list must not be treated as sealed');
  }
  assert.match(R('vendor/steward.js'), /publishBibleApi/, 'vendor/steward.js is stale — run scripts/build-steward.sh');
});
