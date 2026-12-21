// ChurchSuite import CLIENT (Phase-2 slice 1). Run: node --test scripts/churchsuite-import-client.test.mjs
// NOTE: this slice is a PURE LIBRARY with NO screen (app/churchsuite.jsx), so these are UNIT tests of the
// shipped module, loaded as a classic script in a vm. The point-of-use tests (the "Import from
// ChurchSuite" modal, mint wiring, child-photo publish gate) arrive in slice 2; do not expect them here.
// HTTP and the image transcoder are injected; no network, no real sleep. Fixtures follow the ChurchSuite
// OpenAPI (Contact / Child / Image / Pagination). Each assertion group has a SCOPED sabotage proof: the
// enclosing function is sliced out, the anchor must occur exactly once inside it, then it is replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../app/churchsuite.jsx', import.meta.url), 'utf8');
function load(src = SRC) {
  const ctx = { window: {}, setTimeout, unescape, encodeURIComponent };
  vm.runInNewContext(src, ctx);
  const raw = ctx.window.ChurchSuiteImport;
  // vm results carry the vm realm's prototypes, which strict deepEqual rejects: clone into this realm.
  const host = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    getToken: async (...a) => host(await raw.getToken(...a)),
    fetchPeople: async (...a) => host(await raw.fetchPeople(...a)),
    toImportRows: async (...a) => host(await raw.toImportRows(...a)),
  };
}
const API = load();

// ---- scoped sabotage helper -------------------------------------------------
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

// ---- fixtures (ChurchSuite-shaped) -------------------------------------------
const img = (n) => ({ thumbnail: `https://cdn.churchsuite.com/x/${n}_thumb.jpg`, small: `https://cdn.churchsuite.com/x/${n}_sm.jpg`,
  medium: `https://cdn.churchsuite.com/x/${n}_md.jpg`, large: `https://cdn.churchsuite.com/x/${n}_lg.jpg`, uploaded_at: '2014-04-25T10:10:32Z' });
const C1 = { id: 12, first_name: 'Charlotte', middle_name: 'Deborah', last_name: 'MacDonald', formal_name: 'Her majesty', image: img('c12') };
const C2 = { id: 13, first_name: 'Mike', last_name: 'Jones', image: null };
const C3 = { id: 14, first_name: '', last_name: '', formal_name: 'Rev Formal', image: null };
const C4 = { id: 15, first_name: '', last_name: '', image: null };           // no name at all -> skipped
const K1 = { id: 7, first_name: 'Bart', last_name: 'Simpson', image: img('k7') };
const page = (data, next) => ({ data, pagination: { num_results: 99, per_page: 250, page: 1, next_page: next, prev_page: null } });
const STUB = 'data:image/webp;base64,STUB';
const transcode = async () => STUB;

function mockHttp(routes) {
  const calls = [];
  return {
    calls,
    async get(url, opts) { calls.push({ m: 'GET', url, opts }); const r = routes(url, calls); return r; },
    async post(url, opts) { calls.push({ m: 'POST', url, opts }); return routes(url, calls); },
  };
}
const ok = (body) => ({ status: 200, headers: {}, body });

// ---- checks (run against shipped AND sabotaged builds) -------------------------
async function checkAuth(api) {
  const http = mockHttp(() => ok({ access_token: 'TOK123', expires_in: 3600, token_type: 'Bearer' }));
  const r = await api.getToken({ clientId: 'my id', clientSecret: 's3cr€t' }, http);
  assert.deepEqual(r, { token: 'TOK123', expiresIn: 3600 });
  const c = http.calls[0];
  assert.equal(c.m, 'POST');
  assert.equal(c.url, 'https://login.churchsuite.com/oauth2/token');
  assert.equal(c.opts.headers.Authorization, 'Basic ' + Buffer.from('my id:s3cr€t', 'utf8').toString('base64'));
  assert.equal(c.opts.headers.Accept, 'application/json');
  assert.equal(c.opts.body, 'grant_type=client_credentials&scope=addressbook.read%20children.read%20smallgroups.read%20calendar.read');
}
async function checkAuthFailureHidesSecret(api) {
  const http = mockHttp(() => ({ status: 401, headers: {}, body: { error: 'invalid_client' } }));
  await assert.rejects(() => api.getToken({ clientId: 'ID', clientSecret: 'SUPERSECRET' }, http), (e) => {
    assert.ok(!/SUPERSECRET/.test(e.message) && !/U1VQRVJTRUNSRVQ/.test(e.message)); return /401/.test(e.message);
  });
  await assert.rejects(() => api.getToken({ clientId: '', clientSecret: 'x' }, http));
}
async function checkPaging(api) {
  const A = { id: 1, first_name: 'A', last_name: 'One' }, B = { id: 2, first_name: 'B', last_name: 'Two' }, D = { id: 3, first_name: 'D', last_name: 'Three' };
  const http = mockHttp((url) => {
    if (url.includes('/addressbook/contacts')) return ok(url.endsWith('page=1') ? page([A, B], 2) : page([D], null));
    return ok(page([K1], null));
  });
  const seen = [];
  const r = await api.fetchPeople('TOK', http, { onProgress: (p) => seen.push(p) });
  assert.deepEqual(r.contacts.map((x) => x.id), [1, 2, 3]);
  assert.deepEqual(r.children.map((x) => x.id), [7]);
  const urls = http.calls.map((c) => c.url);
  assert.deepEqual(urls, [
    'https://api.churchsuite.com/v2/addressbook/contacts?per_page=250&page=1',
    'https://api.churchsuite.com/v2/addressbook/contacts?per_page=250&page=2',
    'https://api.churchsuite.com/v2/children/children?per_page=250&page=1']);
  assert.ok(http.calls.every((c) => c.opts.headers.Authorization === 'Bearer TOK'));
  assert.deepEqual(seen.map((p) => p.phase + p.page + ':' + p.count), ['contacts1:2', 'contacts2:3', 'children1:1']);
}
async function checkRetry429(api) {
  let n = 0; const waits = [];
  const http = mockHttp((url) => {
    if (url.includes('/children/')) return ok(page([], null));
    n++; return n === 1 ? { status: 429, headers: { 'retry-after': '7' }, body: { error: { status: 429 } } } : ok(page([C2], null));
  });
  const r = await api.fetchPeople('T', http, { wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [7000]);               // honoured Retry-After (case-insensitive header), no real sleep
  assert.deepEqual(r.contacts.map((x) => x.id), [13]);
  // a server that never stops 429-ing is abandoned after a bounded number of retries
  let hits = 0; const w2 = [];
  const stuck = mockHttp(() => { hits++; return { status: 429, headers: { 'Retry-After': '1' }, body: {} }; });
  await assert.rejects(() => api.fetchPeople('T', stuck, { wait: async (ms) => { w2.push(ms); } }), /rate limit/);
  assert.equal(hits, 6); assert.equal(w2.length, 5);
}
async function checkSplitAndNames(api) {
  const rows = await api.toImportRows({ contacts: [C1, C2, C3, C4], children: [K1] }, { transcode });
  const by = Object.fromEntries(rows.map((r) => [r.externalId, r]));
  assert.equal(by['cs:child:7'].isChild, true);
  assert.equal(by['cs:contact:12'].isChild, false);
  assert.equal(by['cs:contact:13'].isChild, false);
  assert.equal(by['cs:contact:12'].name, 'Charlotte MacDonald');   // first + last, middle not included
  assert.equal(by['cs:contact:14'].name, 'Rev Formal');            // formal_name fallback
  assert.equal(by['cs:contact:15'], undefined);                    // nameless skipped
  assert.equal(rows.length, 4);
  for (const r of rows) { assert.equal(r.source, 'churchsuite'); assert.equal(r.about, ''); }
}
async function checkPhoto(api) {
  const urls = [];
  const rows = await api.toImportRows({ contacts: [C1, C2], children: [K1] }, { transcode: async (u) => { urls.push(u); return STUB; } });
  const by = Object.fromEntries(rows.map((r) => [r.externalId, r]));
  assert.equal(by['cs:contact:12'].photo, STUB);
  assert.equal(by['cs:child:7'].photo, STUB);       // children included in slice 1; publish gate is slice 2
  assert.equal(by['cs:contact:13'].photo, '');
  assert.deepEqual(urls.sort(), ['https://cdn.churchsuite.com/x/c12_md.jpg', 'https://cdn.churchsuite.com/x/k7_md.jpg']);
  for (const r of rows) assert.ok(!/^https?:/.test(r.photo));
  // no transcoder, or a transcoder that returns a remote URL / throws -> no photo, never a raw URL
  const none = await api.toImportRows({ contacts: [C1], children: [] }, {});
  assert.equal(none[0].photo, '');
  const raw = await api.toImportRows({ contacts: [C1], children: [] }, { transcode: async (u) => u });
  assert.equal(raw[0].photo, '');
  const boom = await api.toImportRows({ contacts: [C1], children: [] }, { transcode: async () => { throw new Error('x'); } });
  assert.equal(boom[0].photo, ''); assert.equal(boom.length, 1);
}
async function checkSafeguard(api) {
  const rows = await api.toImportRows({ contacts: [{ ...C1, safeguardChecked: true, dbs: true }, C2], children: [K1] }, { transcode });
  assert.ok(rows.length === 3 && rows.every((r) => r.safeguardChecked === false));
}
async function checkDedup(api) {
  const both = { id: 7, first_name: 'Bart', last_name: 'Simpson', image: null };
  const rows = await api.toImportRows({ contacts: [both, C2], children: [K1, K1] }, { transcode });
  const bart = rows.filter((r) => r.name === 'Bart Simpson');
  assert.equal(bart.length, 1); assert.equal(bart[0].isChild, true); assert.equal(bart[0].externalId, 'cs:child:7');
  // same id but a DIFFERENT person across modules is not a duplicate
  const clash = await api.toImportRows({ contacts: [{ id: 7, first_name: 'Other', last_name: 'Adult' }], children: [K1] }, {});
  assert.equal(clash.length, 2);
}

// v0.9.79 audit P2: a child held ONLY in the Address Book (no /children record) used to import as an adult, because DOB was
// never read. Fail-safe: DOB under 18 => child; absent/unparseable DOB changes nothing (the steward's per-row review is the
// backstop). The DOB field name is UNVERIFIED (docs were not retrievable), so the module tries several; `date_of_birth` is used here.
async function checkDobChild(api) {
  const NOW = '2026-12-21T12:00:00Z';
  const kid = { id: 16, first_name: 'Mia', last_name: 'Young', date_of_birth: '2016-05-01' };
  const adult = { id: 17, first_name: 'Ann', last_name: 'Old', date_of_birth: '1980-01-01' };
  const junk = { id: 18, first_name: 'Jo', last_name: 'Junk', date_of_birth: 'not-a-date' };
  const turns18Today = { id: 19, first_name: 'Eve', last_name: 'Eighteen', date_of_birth: '2008-12-21' };
  const turns18Tomorrow = { id: 20, first_name: 'Sam', last_name: 'Seventeen', date_of_birth: '2008-12-22' };
  const rows = await api.toImportRows({ contacts: [kid, adult, junk, turns18Today, turns18Tomorrow], children: [] }, { now: NOW });
  const by = Object.fromEntries(rows.map((r) => [r.externalId, r]));
  assert.equal(by['cs:contact:16'].isChild, true);        // id stays in the contact id-space, so it cannot collide with a children-module id
  assert.equal(by['cs:contact:17'].isChild, false);
  assert.equal(by['cs:contact:18'].isChild, false);       // unparseable never flags (and never clears: the steward reviews every row)
  assert.equal(by['cs:contact:19'].isChild, false);       // 18 today
  assert.equal(by['cs:contact:20'].isChild, true);        // 18 tomorrow
  // production passes NO options: `now` must default inside the module. A DOB five years back is a child on any day this runs.
  const y = new Date().getUTCFullYear() - 5;
  const dflt = await api.toImportRows({ contacts: [{ id: 21, first_name: 'Tiny', last_name: 'Tim', date_of_birth: y + '-06-15' }], children: [] });
  assert.equal(dflt[0].isChild, true);
  // a children-module record is a child whatever DOB it carries
  const k = await api.toImportRows({ contacts: [], children: [{ id: 22, first_name: 'No', last_name: 'Dob' }] }, { now: NOW });
  assert.equal(k[0].isChild, true); assert.equal(k[0].externalId, 'cs:child:22');
}

// ---- tests on the shipped module ----------------------------------------------
test('(a) getToken: Basic auth, grant_type, parses bearer + expiresIn', () => checkAuth(API));
test('(a) getToken: failure message never carries the secret; blank creds refused', () => checkAuthFailureHidesSecret(API));
test('(b) fetchPeople follows next_page, concatenates, sends Bearer, reports progress', () => checkPaging(API));
test('(c) 429 honours Retry-After via injected wait, retry is bounded', () => checkRetry429(API));
test('(d)(e) child/adult split is structural; name combine, formal_name fallback, skip nameless', () => checkSplitAndNames(API));
test('(f) photo = transcoded data URI for records with image, empty otherwise, never a raw URL', () => checkPhoto(API));
test('(g) safeguardChecked is always false', () => checkSafeguard(API));
test('(h) a person in both modules dedups to one child row; id clash alone does not', () => checkDedup(API));
test('(i) an Address-Book contact under 18 by date of birth imports as a child; absent/unparseable DOB is not a flag', () => checkDobChild(API));

// ---- scoped sabotage: each check must FAIL against its broken function --------
const fails = async (check, api) => assert.rejects(() => check(api), undefined, 'sabotaged build should fail the check');
test('sabotage (a): Basic header dropped in getToken', () => fails(checkAuth, sabotage('getToken', "'Basic ' + b64(id + ':' + secret)", "'Bearer ' + b64(id + ':' + secret)")));
test('sabotage (a): getToken error echoes the secret', () => fails(checkAuthFailureHidesSecret, sabotage('getToken', "'ChurchSuite sign-in failed (HTTP '", "'ChurchSuite sign-in failed ' + secret + ' (HTTP '")));
test('sabotage (a): scope dropped from getToken token request', () => fails(checkAuth, sabotage('getToken', '&scope=addressbook.read%20children.read%20smallgroups.read%20calendar.read', '')));
test('sabotage (b): pagination stops after page 1', () => fails(checkPaging, sabotage('pageAll', 'b.pagination && b.pagination.next_page ? b.pagination.next_page : null', 'null')));
test('sabotage (c): Retry-After ignored', () => fails(checkRetry429, sabotage('getJson', 'await wait(secs * 1000)', 'await wait(1)')));
test('sabotage (d): children mapped as adults', () => fails(checkSplitAndNames, sabotage('toImportRows', 'var c = await row(children[i] || {}, true, \'child\');', 'var c = await row(children[i] || {}, false, \'child\');')));
test('sabotage (e): nameless rows kept', () => fails(checkSplitAndNames, sabotage('row', 'if (!name) return null;', '')));
test('sabotage (f): raw remote URL attached as photo', () => fails(checkPhoto, sabotage('row', "try { photo = (await transcode(url)) || ''; } catch (e) { photo = ''; }", 'photo = url;')));
test('sabotage (g): safeguardChecked passes through', () => fails(checkSafeguard, sabotage('row', 'safeguardChecked: false,', 'safeguardChecked: r.safeguardChecked === true,')));
test('sabotage (h): dedup removed', () => fails(checkDedup, sabotage('toImportRows', "if (k.id != null && childKeys[String(k.id) + '|' + nameOf(k).toLowerCase()]) continue;", '')));
test('sabotage (i): the DOB is ignored when mapping contacts', () => fails(checkDobChild, sabotage('toImportRows', "row(k, dobIsMinor(k, ref), 'contact')", "row(k, false, 'contact')")));
test('sabotage (i): the under-18 test is broken', () => fails(checkDobChild, sabotage('dobIsMinor', 'return age < 18;', 'return age < 0;')));
test('sabotage (i): `now` stops defaulting inside the module', () => fails(checkDobChild, sabotage('toImportRows', ': new Date();', ': new Date(NaN);')));
