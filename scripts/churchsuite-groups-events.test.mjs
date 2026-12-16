// ChurchSuite groups & events MAPPING (Phase-3 slice 1). Run: node --test scripts/churchsuite-groups-events.test.mjs
// NOTE: PURE LIBRARY with NO screen (app/churchsuite.jsx): these are UNIT tests of the shipped module, loaded
// as a classic script in a vm. Point-of-use tests (the runtime step that publishes group/event docs, and the
// steward's children-in-groups prompt) arrive with the runtime wiring; do not expect them here.
// HTTP is injected; no network, no real sleep. Fixtures follow the ChurchSuite OpenAPI (Group1, Member2,
// Role2, Event, Pagination). Each assertion group has a SCOPED sabotage proof (enclosing function sliced,
// anchor must occur exactly once inside it, then replaced).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../app/churchsuite.jsx', import.meta.url), 'utf8');
const host = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
function load(src = SRC) {
  const ctx = { window: {}, setTimeout, unescape, encodeURIComponent };
  vm.runInNewContext(src, ctx);
  const r = ctx.window.ChurchSuiteImport;
  return {
    fetchGroups: async (...a) => host(await r.fetchGroups(...a)),
    fetchEvents: async (...a) => host(await r.fetchEvents(...a)),
    toGroupModel: (...a) => host(r.toGroupModel(host(a[0]), host(a[1]))),
    toEventModel: (...a) => host(r.toEventModel(host(a[0]))),
  };
}
const API = load();
function sabotage(fn, anchor, replacement) {
  let start = SRC.indexOf('  async function ' + fn + '(');
  if (start < 0) start = SRC.indexOf('  function ' + fn + '(');
  assert.ok(start >= 0, 'function ' + fn);
  const rest = SRC.slice(start + 10);
  const m = rest.search(/\n  (async )?function /);
  const end = m < 0 ? SRC.length : start + 10 + m;
  const body = SRC.slice(start, end);
  assert.equal(body.split(anchor).length - 1, 1, 'anchor appears exactly once inside ' + fn + ': ' + anchor);
  return load(SRC.slice(0, start) + body.replace(anchor, replacement) + SRC.slice(end));
}

// ---- fixtures ---------------------------------------------------------------
const page = (data, next) => ({ data, pagination: { num_results: 9, per_page: 250, page: 1, next_page: next, prev_page: null } });
const G1 = { id: 1, name: 'Tuesday Home Group', day: 'tuesday', time: '19:30', location: { name: "Sam's house", type: 'physical', address: null, latitude: null, longitude: null, url: null } };
const G2 = { id: 2, name: 'Youth', day: 'friday', time: null, location: null };
const person = (type, id) => ({ type, id });
const mem = (id, group_id, p, role_ids = [], status = 'active') => ({ id, group_id, person: p, role_ids, status });
const M = [
  mem(10, 1, person('addressbook_contact', 100), [2]),   // leader (role 2 "Group Leader")
  mem(11, 1, person('addressbook_contact', 101), [3]),   // plain member
  mem(12, 1, person('children_child', 200), [3]),        // child
  mem(13, 1, person('addressbook_contact', 999), [3]),   // NOT imported
  mem(14, 2, person('addressbook_contact', 100), [3]),   // group 2: adults only
  mem(15, 2, person('addressbook_contact', 102), [3], 'pending'),
];
const ROLES = [{ id: 2, name: 'Group Leader', my_edit: true }, { id: 3, name: 'Member', my_edit: false }];
const PK = { 'cs:contact:100': 'pk100', 'cs:contact:101': 'pk101', 'cs:contact:102': 'pk102', 'cs:child:200': 'pkchild200' };
const CH = { 'cs:child:200': true };
const maps = { pubkeyByExternalId: PK, isChildByExternalId: CH };
const data = { groups: [G1, G2], members: M, roles: ROLES };
const byName = (a, n) => a.find((g) => g.name === n);

test('(a) members map to the right pubkeys', () => {
  const g = byName(API.toGroupModel(data, maps), 'Tuesday Home Group');
  assert.deepEqual(g.memberPubkeys, ['pk100', 'pk101', 'pkchild200']);
  assert.equal(g.sourceId, 'cs:group:1');
  assert.equal(g.day, 'tuesday'); assert.equal(g.time, '19:30'); assert.equal(g.location, "Sam's house");
  const y = byName(API.toGroupModel(data, maps), 'Youth');
  assert.deepEqual(y.memberPubkeys, ['pk100']);
  assert.equal(y.location, '');
  // sabotage: key by the bare id instead of the cs:<kind>:<id> externalId
  const bad = sabotage('toGroupModel', "var pk = Object.prototype.hasOwnProperty.call(pubkeyBy, extId) ? pubkeyBy[extId] : '';", "var pk = 'pk' + p.id;");
  assert.notDeepEqual(byName(bad.toGroupModel(data, maps), 'Tuesday Home Group').memberPubkeys, ['pk100', 'pk101', 'pkchild200']);
});

test('(b) un-imported (and pending) members are omitted and recorded in skipped; no key is invented', () => {
  const out = API.toGroupModel(data, maps);
  const g = byName(out, 'Tuesday Home Group');
  assert.ok(!g.memberPubkeys.some((k) => /999/.test(k)));
  assert.deepEqual(g.skipped, [{ externalId: 'cs:contact:999', reason: 'not-imported' }]);
  assert.deepEqual(byName(out, 'Youth').skipped, [{ externalId: 'cs:contact:102', reason: 'pending' }]);
  // sabotage: invent a key for unmapped people
  const bad = sabotage('toGroupModel', "if (!pk) { model.skipped.push({ externalId: extId, reason: 'not-imported' }); return; }", "if (!pk) pk = 'invented';");
  assert.ok(byName(bad.toGroupModel(data, maps), 'Tuesday Home Group').memberPubkeys.includes('invented'));
});

test('(c) leader role populates leaderPubkeys (and the leader is also a member)', () => {
  const g = byName(API.toGroupModel(data, maps), 'Tuesday Home Group');
  assert.deepEqual(g.leaderPubkeys, ['pk100']);
  assert.ok(g.memberPubkeys.includes('pk100'));
  assert.deepEqual(byName(API.toGroupModel(data, maps), 'Youth').leaderPubkeys, []);
  // a role is a leader by name alone too (my_edit false)
  const named = API.toGroupModel({ groups: [G1], members: [mem(1, 1, person('addressbook_contact', 101), [9])], roles: [{ id: 9, name: 'Co-leader', my_edit: false }] }, maps);
  assert.deepEqual(named[0].leaderPubkeys, ['pk101']);
  // sabotage: nobody is ever a leader
  const bad = sabotage('toGroupModel', "if ((mem.role_ids || []).some(function (id) { return leaderRole[String(id)]; })) model.leaderPubkeys.push(pk);", '');
  assert.deepEqual(byName(bad.toGroupModel(data, maps), 'Tuesday Home Group').leaderPubkeys, []);
});

test('(d) containsChildren is true iff a MAPPED child member is present', () => {
  const out = API.toGroupModel(data, maps);
  assert.equal(byName(out, 'Tuesday Home Group').containsChildren, true);
  assert.equal(byName(out, 'Youth').containsChildren, false);
  // a child who was not imported is skipped, so does not set the flag
  const unmapped = API.toGroupModel(data, { pubkeyByExternalId: { ...PK, 'cs:child:200': undefined }, isChildByExternalId: CH });
  assert.equal(byName(unmapped, 'Tuesday Home Group').containsChildren, false);
  // flag from the injected map alone (person typed as a contact but known child)
  const viaMap = API.toGroupModel(data, { pubkeyByExternalId: PK, isChildByExternalId: { 'cs:contact:101': true } });
  assert.equal(byName(viaMap, 'Tuesday Home Group').containsChildren, true);
  // sabotage: flag never set
  const never = sabotage('toGroupModel', "model.containsChildren = true;", 'void 0;');
  assert.equal(byName(never.toGroupModel(data, maps), 'Tuesday Home Group').containsChildren, false);
  // sabotage: flag always set
  const always = sabotage('toGroupModel', "containsChildren: false", 'containsChildren: true');
  assert.equal(byName(always.toGroupModel(data, maps), 'Youth').containsChildren, true);
});

test('(e) events map title / time / location; cancelled events are dropped', () => {
  const events = [
    { id: 5, name: 'Sunday Service', description: 'All welcome', starts_at: '2026-12-20T10:00:00Z', ends_at: '2026-12-20T11:30:00Z', status: 'confirmed', location: { name: 'Main hall', type: 'physical', address: null, latitude: null, longitude: null, url: null } },
    { id: 6, name: 'Carols', starts_at: '2026-12-24T18:00:00Z', ends_at: '2026-12-24T19:00:00Z', status: 'pending', location: null },
    { id: 7, name: 'Called off', starts_at: '2026-12-25T10:00:00Z', ends_at: '2026-12-25T11:00:00Z', status: 'cancelled' },
  ];
  const out = API.toEventModel({ events, signups: [] });
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { sourceId: 'cs:event:5', title: 'Sunday Service', description: 'All welcome', startsAt: '2026-12-20T10:00:00Z', endsAt: '2026-12-20T11:30:00Z', location: 'Main hall' });
  assert.equal(out[1].location, ''); assert.equal(out[1].title, 'Carols');
  assert.ok(!out.some((e) => e.title === 'Called off'));
  // sabotage: swap title for the description / drop location
  assert.notEqual(sabotage('toEventModel', "title: String(e.name || '').trim() || 'Event'", "title: String(e.description || '')").toEventModel({ events, signups: [] })[0].title, 'Sunday Service');
  assert.equal(sabotage('toEventModel', "location: (e.location && e.location.name) || ''", "location: ''").toEventModel({ events, signups: [] })[0].location, '');
  assert.equal(sabotage('toEventModel', "e.status !== 'cancelled'", 'true').toEventModel({ events, signups: [] }).length, 3);
});

test('(f) fetchGroups / fetchEvents paginate with the slice-1 Bearer + 429 handling', async () => {
  const calls = [];
  const http = {
    get: async (url, { headers }) => {
      calls.push({ url, auth: headers.Authorization });
      const u = new URL(url); const pg = u.searchParams.get('page');
      if (u.pathname.endsWith('/smallgroups/groups')) return pg === '1' ? { status: 200, headers: {}, body: page([G1], 2) } : { status: 200, headers: {}, body: page([G2], null) };
      if (u.pathname.endsWith('/smallgroups/members')) return { status: 200, headers: {}, body: page(M, null) };
      if (u.pathname.endsWith('/smallgroups/roles')) return { status: 200, headers: {}, body: page(ROLES, null) };
      if (u.pathname.endsWith('/calendar/events')) {
        if (!calls.some((c) => c.throttled)) { calls[calls.length - 1].throttled = true; return { status: 429, headers: { 'Retry-After': '0' }, body: null }; }
        return { status: 200, headers: {}, body: page([{ id: 5, name: 'X' }], null) };
      }
      if (u.pathname.endsWith('/calendar/signups')) return { status: 200, headers: {}, body: page([{ id: 1 }], null) };
      return { status: 404, headers: {}, body: null };
    },
  };
  const prog = [];
  const g = await API.fetchGroups('TOK', http, { onProgress: (p) => prog.push(p.phase + ':' + p.page), wait: async () => {} });
  assert.deepEqual(g.groups.map((x) => x.id), [1, 2]);
  assert.equal(g.members.length, 6); assert.equal(g.roles.length, 2);
  assert.deepEqual(prog.filter((p) => p.startsWith('groups')), ['groups:1', 'groups:2']);
  const e = await API.fetchEvents('TOK', http, { wait: async () => {} });
  assert.equal(e.events.length, 1); assert.equal(e.signups.length, 1);
  assert.ok(calls.length === 7 && calls.every((c) => c.auth === 'Bearer TOK'));
  assert.equal(calls.filter((c) => c.url.includes('/calendar/events')).length, 2, '429 was retried');
  // sabotage: stop paginating
  const bad = sabotage('pageAll', "page = b.pagination && b.pagination.next_page ? b.pagination.next_page : null;", 'page = null;');
  assert.equal((await bad.fetchGroups('TOK', http, { wait: async () => {} })).groups.length, 1);
  // sabotage: drop the roles fetch
  const noRoles = sabotage('fetchGroups', "var roles = await pageAll('/smallgroups/roles', 'group-roles', token, http, opts);", 'var roles = [];');
  assert.equal((await noRoles.fetchGroups('TOK', http, { wait: async () => {} })).roles.length, 0);
});
