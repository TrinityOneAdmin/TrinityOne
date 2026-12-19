// Planning Center import CLIENT (people-only). Run: node --test scripts/planningcenter-import-client.test.mjs
// UNIT tests of the shipped app/planningcenter.jsx, loaded as a classic script in a vm. HTTP and the wait are
// injected: no network, no real sleep. The screen-level tests are in data-import-entry-points.test.mjs.
// HONEST LIMIT: a real Planning Center pull needs a real Personal Access Token and the running Suite; that is
// the owner's device test and is NOT claimed here. Each group has a SCOPED sabotage proof (enclosing function
// sliced out, anchor must occur exactly once inside it, then replaced).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../app/planningcenter.jsx', import.meta.url), 'utf8');
function load(src = SRC) {
  const ctx = { window: {}, setTimeout, unescape, encodeURIComponent };
  vm.runInNewContext(src, ctx);
  const raw = ctx.window.PlanningCenterImport;
  const host = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    getToken: async (...a) => host(await raw.getToken(...a)),
    fetchPeople: async (...a) => host(await raw.fetchPeople(...a)),
    toImportRows: async (...a) => host(await raw.toImportRows(...a)),
    methods: Object.keys(raw).sort(),
  };
}
const API = load();

function sabotage(fn, anchor, replacement) {
  const start = SRC.indexOf('  async function ' + fn + '(') >= 0 ? SRC.indexOf('  async function ' + fn + '(') : SRC.indexOf('  function ' + fn + '(');
  assert.ok(start >= 0, 'function ' + fn);
  const rest = SRC.slice(start + 10);
  const m = rest.search(/\n  (async )?function /);
  const end = m < 0 ? SRC.length : start + 10 + m;
  const body = SRC.slice(start, end);
  assert.equal(body.split(anchor).length - 1, 1, 'anchor appears exactly once inside ' + fn + ': ' + anchor);
  return load(SRC.slice(0, start) + body.replace(anchor, replacement) + SRC.slice(end));
}

const person = (id, attributes) => ({ type: 'Person', id: String(id), attributes });
const ok = (body) => ({ status: 200, headers: {}, body });
function mockHttp(routes) {
  const calls = [];
  return { calls, async get(url, opts) { calls.push({ url, opts }); return routes(url, calls); } };
}
const BASIC = (s) => 'Basic ' + Buffer.from(s, 'utf8').toString('base64');
const PCO = 'https://api.planningcenteronline.com/people/v2/people';

// ---- (a) auth ----
async function checkAuth(api) {
  const http = mockHttp(() => ok({ data: [], meta: { total_count: 0 } }));
  const r = await api.getToken({ clientId: 'app id', clientSecret: 's3cr€t' }, http);
  assert.deepEqual(r, { token: Buffer.from('app id:s3cr€t', 'utf8').toString('base64'), expiresIn: 0 });
  const c = http.calls[0];
  assert.equal(c.url, PCO + '?per_page=1');
  assert.equal(c.opts.headers.Authorization, BASIC('app id:s3cr€t'));
  assert.equal(c.opts.headers.Accept, 'application/json');
  assert.equal(c.opts.headers['X-PCO-API-Version'], '2026-10-05');
}
async function checkAuthFailure(api) {
  for (const status of [401, 403]) {
    const http = mockHttp(() => ({ status, headers: {}, body: null }));
    await assert.rejects(() => api.getToken({ clientId: 'ID', clientSecret: 'SUPERSECRET' }, http), (e) => {
      assert.ok(!/SUPERSECRET/.test(e.message) && !/U1VQRVJTRUNSRVQ/.test(e.message)); return new RegExp(String(status)).test(e.message);
    });
  }
  await assert.rejects(() => api.getToken({ clientId: '', clientSecret: 'x' }, mockHttp(() => ok({}))));
}
test('(a) getToken builds a UTF-8 Basic value, pins the version header and verifies with one request', () => checkAuth(API));
test('(a) getToken throws on 401/403 without echoing the secret, and on missing creds', () => checkAuthFailure(API));
test('(a) sabotage: a wrong Basic value / a swallowed 401 are caught', async () => {
  await assert.rejects(() => checkAuth(sabotage('getToken', "id + ':' + secret", "id + secret")));
  await assert.rejects(() => checkAuthFailure(sabotage('getToken', "res.status !== 200", "false")));
});

// ---- (b) offset pagination ----
async function checkPaging(api) {
  const mk = (from, n) => Array.from({ length: n }, (_, i) => person(from + i, { first_name: 'P' + (from + i) }));
  const http = mockHttp((url) => {
    const off = Number(/offset=(\d+)/.exec(url)[1]);
    return ok({ data: off === 0 ? mk(0, 100) : off === 100 ? mk(100, 100) : mk(200, 30),
      meta: { total_count: 230 }, links: { next: 'https://evil.example/steal' } });
  });
  const progress = [];
  const r = await api.fetchPeople('TOK', http, { onProgress: (p) => progress.push(p) });
  assert.equal(r.people.length, 230);
  assert.deepEqual(r.people.map((p) => p.id).slice(98, 102), ['98', '99', '100', '101']);
  assert.deepEqual(http.calls.map((c) => c.url), [0, 100, 200].map((o) => PCO + '?per_page=100&offset=' + o));
  assert.ok(http.calls.every((c) => c.opts.headers.Authorization === 'Basic TOK' && c.opts.headers['X-PCO-API-Version'] === '2026-10-05'));
  assert.equal(progress.length, 3);
}
test('(b) fetchPeople offset-paginates across pages, concatenates, and never follows links.next', () => checkPaging(API));
test('(b) sabotage: no offset advance is caught', async () => {
  await assert.rejects(() => checkPaging(sabotage('fetchPeople', 'offset += PER_PAGE;', '')));
});
test('(b) a server that never ends is stopped by the runaway guard', async () => {
  const http = mockHttp(() => ok({ data: Array.from({ length: 100 }, (_, i) => person(i, { first_name: 'x' })) }));
  const r = await API.fetchPeople('T', http);
  assert.equal(http.calls.length, 1000);
  assert.equal(r.people.length, 100000);
});

// ---- (c) 429 ----
async function checkRetry(api) {
  let n = 0; const waits = [];
  const http = mockHttp(() => (++n === 1 ? { status: 429, headers: { 'retry-after': '7' }, body: null } : ok({ data: [person(1, { first_name: 'A' })] })));
  const r = await api.fetchPeople('T', http, { wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [7000]);
  assert.equal(r.people.length, 1);
  assert.equal(http.calls.length, 2);
  const forever = mockHttp(() => ({ status: 429, headers: {}, body: null }));
  const w2 = [];
  await assert.rejects(() => api.fetchPeople('T', forever, { wait: async (ms) => { w2.push(ms); } }), /rate limit/);
  assert.deepEqual(w2, [1000, 2000, 4000, 8000, 16000]);
}
test('(c) 429 + Retry-After is honoured via the injected wait (case-insensitive header); no header backs off 1..16s then gives up', () => checkRetry(API));
test('(c) sabotage: ignoring Retry-After is caught', async () => {
  await assert.rejects(() => checkRetry(sabotage('getJson', 'await wait(secs * 1000);', 'await wait(1);')));
});

// ---- (d) isChild ----
const rowsOf = (api, attrs, ...opts) => api.toImportRows({ people: [person(1, { first_name: 'Kid', last_name: 'Test', ...attrs })] }, ...opts);
const YEARS = (n) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - n); return d.toISOString().slice(0, 10); };
async function checkChild(api) {
  assert.equal((await rowsOf(api, { child: true }))[0].isChild, true, 'child:true');
  assert.equal((await rowsOf(api, { child: false, grade: 4 }))[0].isChild, true, 'grade set, child:false');
  assert.equal((await rowsOf(api, { child: null, grade: 0 }))[0].isChild, true, 'grade 0 (not null) is still a grade');
  assert.equal((await rowsOf(api, { child: false, grade: null, birthdate: YEARS(30) }))[0].isChild, false, 'adult, child:false');
  assert.equal((await rowsOf(api, { child: false, grade: null }))[0].isChild, false, 'no signal at all');
}
// THE PRODUCTION CALL SHAPE: the modal calls toImportRows(await fetchPeople(...)) with ONE argument.
// No options, so `now` is undefined; the birthdate tier must still fire.
async function checkBirthdateAsProductionCalls(api) {
  const two = await api.toImportRows({ people: [person(2, { first_name: 'Young', last_name: 'One', child: false, grade: null, birthdate: YEARS(9) })] });
  assert.equal(two[0].isChild, true, 'birthdate under 18, child:false, no grade, NO options argument => child');
  const nul = await api.toImportRows({ people: [person(3, { first_name: 'Young', last_name: 'Two', child: null, birthdate: YEARS(17) })] });
  assert.equal(nul[0].isChild, true, 'child:null, 17 years old, NO options argument => child');
  const adult = await api.toImportRows({ people: [person(4, { first_name: 'Old', last_name: 'One', child: false, birthdate: YEARS(18) })] });
  assert.equal(adult[0].isChild, false, 'exactly 18 today is not a child');
}
test('(d) child:true, grade set, and adults are classified', () => checkChild(API));
test('(d) PRODUCTION SHAPE: birthdate under 18 with child:false/null and no grade is a child with NO options argument', () => checkBirthdateAsProductionCalls(API));
test('(d) an injected now is honoured', async () => {
  const r = await API.toImportRows({ people: [person(1, { first_name: 'A', last_name: 'B', birthdate: '2000-06-15' })] }, { now: '2010-01-01' });
  assert.equal(r[0].isChild, true);
});
test('(d) sabotage: trusting child:false, dropping the grade tier, a dead birthdate tier, and a missing now default are all caught', async () => {
  await assert.rejects(() => checkChild(sabotage('isChildOf', 'if (a.grade != null) return true;', '')));
  await assert.rejects(() => checkChild(sabotage('isChildOf', 'if (a.child === true) return true;', 'if (a.child === false) return false;')));
  await assert.rejects(() => checkBirthdateAsProductionCalls(sabotage('isChildOf', 'if (age < 18) return true;', '')));
  // the audit-HIGH regression: reading new Date(now) with no default makes age NaN in production
  await assert.rejects(() => checkBirthdateAsProductionCalls(sabotage('toImportRows', 'var ref = (now != null) ? new Date(now) : new Date();', 'var ref = new Date(now);')));
});

// ---- (e) names, (f) externalId, (g) safeguardChecked, (h) photo ----
async function checkNames(api) {
  const rows = await api.toImportRows({ people: [
    person(1, { first_name: 'Robert', given_name: 'Bob', last_name: 'Smith' }),
    person(2, { first_name: 'Cher' }),
    person(3, { name: 'Only Name' }),
    person(4, { first_name: '', last_name: '' }),
    person(5, {}),
  ] });
  assert.deepEqual(rows.map((r) => r.name), ['Bob Smith', 'Cher', 'Only Name']);
}
async function checkExternalId(api) {
  const rows = await rowsOf(api, {});
  assert.equal(rows[0].externalId, 'pco:person:1');
  assert.equal(rows[0].source, 'planningcenter');
  assert.equal(rows[0].about, '');
}
async function checkNoClearance(api) {
  const rows = await rowsOf(api, { passed_background_check: true, child: false });
  assert.equal(rows[0].safeguardChecked, false);
}
async function checkNoPhoto(api) {
  let transcoded = 0;
  const rows = await rowsOf(api, { avatar: 'https://x.example/a.png' }, { transcode: async () => { transcoded++; return 'data:image/png;base64,AAA'; } });
  assert.equal(rows[0].photo, '');
  assert.equal(transcoded, 0);
}
test('(e) name: given_name wins over first_name, falls back to name, rows without a name are skipped', () => checkNames(API));
test('(f) externalId is pco:person:<id> and source is planningcenter', () => checkExternalId(API));
test('(g) safeguardChecked is false EVEN WHEN passed_background_check is true', () => checkNoClearance(API));
test('(h) photo is empty and the transcoder is never called', () => checkNoPhoto(API));
test('only the people methods exist: groups and events are deliberately omitted', () => {
  assert.deepEqual(API.methods, ['fetchPeople', 'getToken', 'toImportRows']);
});
test('(e-h) sabotage: each guard is caught', async () => {
  await assert.rejects(() => checkNames(sabotage('nameOf', "a.given_name || a.first_name", "a.first_name || a.given_name")));
  await assert.rejects(() => checkExternalId(sabotage('toImportRows', "'pco:person:'", "'pc:'")));
  await assert.rejects(() => checkNoClearance(sabotage('toImportRows', 'safeguardChecked: false', 'safeguardChecked: a.passed_background_check === true')));
  await assert.rejects(() => checkNoPhoto(sabotage('toImportRows', "photo: ''", "photo: String(a.avatar || '')")));
});
