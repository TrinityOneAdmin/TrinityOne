// Native-HTTP bridge, JS side (Phase-2 slice 2). Run: node --test scripts/native-http-bridge.test.mjs
// HONEST LIMITS: this is a UNIT test of the shipped bridge file with a MOCKED invoke. It is NOT a point-of-use
// test. It does not prove the bridge is injected into steward.html (deleting the on_page_load call leaves it
// green), that the ACL lets the page reach the command, that redirects are not followed, or that a real
// ChurchSuite token/people pull works. Only the owner's Suite device build proves those. The host allow-list is
// tested in Rust (cargo test, src/native_http.rs). Each group has a SCOPED sabotage: the anchor must occur
// exactly once, then it is replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../relay-app/desktop/src-tauri/resources/native-http-bridge.js', import.meta.url), 'utf8');

function load(src = SRC, invoke) {
  const calls = [];
  const win = { __TAURI_INTERNALS__: { invoke: (...a) => { calls.push(a); return invoke(...a); } } };
  const ctx = { window: win };
  vm.runInNewContext(src, ctx);
  const host = (v) => JSON.parse(JSON.stringify(v));
  return { win: ctx.window, calls, host };
}
function sab(anchor, replacement) {
  assert.equal(SRC.split(anchor).length - 1, 1, 'anchor exactly once: ' + anchor);
  return SRC.replace(anchor, replacement);
}
const ok = (text, status = 200) => async () => ({ status, headers: { 'content-type': 'x' }, body_text: text });

test('defines window.__t1NativeHttp.get/post and nothing else', () => {
  const { win } = load(SRC, ok('{}'));
  assert.equal(typeof win.__t1NativeHttp.get, 'function');
  assert.equal(typeof win.__t1NativeHttp.post, 'function');
  assert.deepEqual(Object.keys(win).sort(), ['__TAURI_INTERNALS__', '__t1NativeHttp']);
});

test('get calls invoke native_http with the exact shape', async () => {
  const { win, calls, host } = load(SRC, ok('{"a":1}'));
  const r = host(await win.__t1NativeHttp.get('https://api.churchsuite.com/x', { headers: { A: 'b' } }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'native_http');
  assert.deepEqual(host(calls[0][1]), { method: 'GET', url: 'https://api.churchsuite.com/x', headers: { A: 'b' }, body: null });
  assert.deepEqual(r, { status: 200, headers: { 'content-type': 'x' }, body: { a: 1 } });
});

test('sabotage: wrong method for get is caught', async () => {
  const { win, calls, host } = load(sab("'GET'", "'POST'"), ok('{}'));
  await win.__t1NativeHttp.get('https://api.churchsuite.com/x', {});
  assert.notEqual(host(calls[0][1]).method, 'GET');
});

test('bad JSON body becomes null; sabotage: removing the try/catch rejects', async () => {
  const { win, host } = load(SRC, ok('<html>nope'));
  assert.equal(host(await win.__t1NativeHttp.get('https://api.churchsuite.com/x')).body, null);
  const b = load(sab('try { parsed = JSON.parse(r.body_text); } catch (e) { parsed = null; }', 'parsed = JSON.parse(r.body_text);'), ok('<html>nope'));
  await assert.rejects(b.win.__t1NativeHttp.get('https://api.churchsuite.com/x'));
});

test('post forwards body and headers; sabotage: dropping body is caught', async () => {
  const { win, calls, host } = load(SRC, ok('{"t":"x"}'));
  await win.__t1NativeHttp.post('https://login.churchsuite.com/oauth2/token', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
  assert.deepEqual(host(calls[0][1]), { method: 'POST', url: 'https://login.churchsuite.com/oauth2/token', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
  const s = load(sab('body: o.body == null ? null : o.body,', 'body: null,'), ok('{}'));
  await s.win.__t1NativeHttp.post('https://login.churchsuite.com/x', { body: 'abc' });
  assert.equal(s.host(s.calls[0][1]).body, null);
});

test('a rejected invoke rejects the returned promise; sabotage: swallowing it resolves', async () => {
  const rej = async () => { throw 'request failed'; };
  const { win } = load(SRC, rej);
  await assert.rejects(win.__t1NativeHttp.get('https://evil.com/x'), (e) => e === 'request failed');
  await assert.rejects(win.__t1NativeHttp.post('https://evil.com/x', { body: 'a' }));
  const s = load(sab('.then(function (r) {', '.catch(function () { return {}; }).then(function (r) {'), rej);
  const r = await s.win.__t1NativeHttp.get('https://evil.com/x');
  assert.ok(r, 'sabotaged version resolves instead of rejecting (proves the real test would fail)');
});
