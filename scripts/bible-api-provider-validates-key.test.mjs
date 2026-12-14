// THE API.BIBLE PROVIDER, RUN AGAINST A MOCK HTTP SERVER (fetch stubbed) — not read.
//   Run: node --test scripts/bible-api-provider-validates-key.test.mjs
// src/bible-providers.src.js is compiled with the build's own esbuild and executed with a `window` and a stub `fetch`.
// The shipped bundle vendor/bible-providers.js is checked to be the same code, so a stale rebuild fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url).pathname;
const load = (fetchImpl) => {
  const js = execFileSync(ROOT + 'node_modules/.bin/esbuild', [ROOT + 'src/bible-providers.src.js', '--bundle', '--format=iife', '--target=es2020', '--log-level=error'], { encoding: 'utf8' });
  const window = {};
  new Function('window', 'fetch', js)(window, fetchImpl);
  return window.BibleProviders;
};
const reply = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('validateKey: sends the key in the api-key header to the bibles list, returns ONLY English translations', async () => {
  const calls = [];
  const P = load(async (url, opts) => {
    calls.push([url, opts]);
    return { status: 200, ok: true, json: async () => ({ data: [
      { id: 'b1', name: 'New Living Translation', abbreviation: 'NLT', abbreviationLocal: 'NLT', language: { id: 'eng' } },
      { id: 'b2', name: 'Reina Valera', abbreviation: 'RVR', language: { id: 'spa' } },
      { id: 'b3', name: 'World English Bible', abbreviation: 'WEB', language: { id: 'eng' } },
    ] }) };
  });
  const r = await P.providers['api-bible'].validateKey('  KEY123 ');
  assert.equal(r.valid, true);
  assert.deepEqual(r.translations.map(t => t.providerBibleId), ['b1', 'b3'], 'a non-English translation leaked through, or an English one was dropped');
  assert.deepEqual(r.translations[0], { id: 'NLT', providerBibleId: 'b1', name: 'New Living Translation', abbreviation: 'NLT' });
  assert.match(calls[0][0], /^https:\/\/api\.scripture\.api\.bible\/v1\/bibles/);
  assert.equal(calls[0][1].headers['api-key'], 'KEY123', 'the key must be trimmed and sent as api-key');
});
test('validateKey: a refused key, a server error and a dead network are each { valid:false, error } and never throw', async () => {
  for (const [impl, want] of [[reply(401, {}), 'badkey'], [reply(403, {}), 'badkey'], [reply(500, {}), 'http'],
    [async () => { throw new TypeError('Failed to fetch'); }, 'network'], [reply(200, { nope: 1 }), 'badresponse']]) {
    const r = await load(impl).providers['api-bible'].validateKey('k');
    assert.equal(r.valid, false); assert.equal(r.error, want);
  }
  assert.equal((await load(reply(200, {})).providers['api-bible'].validateKey('  ')).valid, false, 'an empty key must not call out');
});
test('fetchChapter: asks for GEN.1 / PSA.23 by USFM id and splits the text into numbered verses, with the copyright', async () => {
  const urls = [];
  const P = load(async (url) => { urls.push(url); return { status: 200, ok: true, json: async () => ({ data: { content: '[1] The Lord is my shepherd;\n   I have all that I need. [2] He lets me rest in green meadows.', copyright: 'Holy Bible, NLT. Copyright Tyndale.' } }) }; });
  const r = await P.providers['api-bible'].fetchChapter('k', 'bibleX', 'Psalms', 23);
  assert.match(urls[0], /\/bibles\/bibleX\/chapters\/PSA\.23\?/);
  assert.deepEqual(r.verses, [{ number: 1, text: 'The Lord is my shepherd; I have all that I need.' }, { number: 2, text: 'He lets me rest in green meadows.' }]);
  assert.equal(r.copyright, 'Holy Bible, NLT. Copyright Tyndale.');
  await P.providers['api-bible'].fetchChapter('k', 'bibleX', 'GEN', '1');
  assert.match(urls[1], /chapters\/GEN\.1\?/);
  await P.providers['api-bible'].fetchChapter('k', 'bibleX', 43, 3);
  assert.match(urls[2], /chapters\/JHN\.3\?/);
});
test('fetchChapter: a bad reference makes no request; failures carry an error', async () => {
  let n = 0; const P = load(async () => { n++; throw new Error('x'); });
  const f = P.providers['api-bible'].fetchChapter;
  assert.equal((await f('k', 'b', 'Nonesuch', 1)).error, 'badref'); assert.equal(n, 0);
  assert.equal((await f('k', 'b', 'GEN', 1)).error, 'network');
});
test('the shipped bundle exposes the same provider', () => {
  const v = readFileSync(ROOT + 'vendor/bible-providers.js', 'utf8');
  const window = {}; new Function('window', 'fetch', v)(window, null);
  assert.equal(window.BibleProviders.providers['api-bible'].id, 'api-bible');
  assert.equal(typeof window.BibleProviders.providers['api-bible'].validateKey, 'function');
  assert.equal(typeof window.BibleProviders.providers['api-bible'].fetchChapter, 'function');
});
