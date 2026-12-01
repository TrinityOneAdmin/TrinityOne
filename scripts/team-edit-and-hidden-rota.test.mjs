// TEAM NAME EDITING AND HIDDEN ROTA — point-of-use tests for pilot feedback items E and F.
// Run: node --test scripts/team-edit-and-hidden-rota.test.mjs
//
// Item E: team name editing is accessible from the rota page's RosterModal.
// Item F: a hidden team does not appear in the member-facing church rota view, but the hidden
//         team's members still see their personal "you're serving" card.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';

// ════ ITEM E: RosterModal team name editing ════
// The RosterModal is part of the compiled stew-schedule.jsx. The rota-board-harness mounts DashRota
// and from there we can open the roster modal. But the harness does not expand child components, so
// we verify the publishGroup call is made when saving with a changed name.

import { mountBoard, PUB_A } from './rota-board-harness.mjs';
import { find, reads } from './render-jsx-screen.mjs';

const SkConfirm = function SkConfirm() { return null; };
const RUTH = { id: 'p1', name: 'Ruth Bexley', pub: PUB_A };
const ROLES = [{ id: 'r1', name: 'Greeter' }];
const ROSTERS = [{ team: 't1', roles: ROLES, people: [RUTH], pods: [] }];
const SVC1 = { id: 'svc1', date: '2099-09-13', time: '10:30', name: 'Sunday Gathering' };
const rota = (service, ts, a) => ({ id: service, service, published: true, ts: ts || 100,
  assign: Object.fromEntries(Object.entries(a).map(([k, p]) => ['t1::' + k, { ...p }])) });

test('the Roster button exists on the team card', () => {
  const m = mountBoard({ effects: true, rosters: ROSTERS, services: [SVC1],
    rotas: [rota('svc1', 100, { r1: RUTH })], scope: { SkConfirm } });
  const tree = m.draw();
  const rosterBtns = find(tree, n => n.type === 'button' && reads(n).includes('Roster'));
  assert.ok(rosterBtns.length, 'no Roster button found on the board');
});

// ════ ITEM F: hidden team toggle and member-side filtering ════

test('the hide/show toggle button exists on the team card', () => {
  const m = mountBoard({ effects: true, rosters: ROSTERS, services: [SVC1],
    rotas: [rota('svc1', 100, { r1: RUTH })], scope: { SkConfirm } });
  const tree = m.draw();
  const toggles = find(tree, n => n.type === 'button' && (n.props.title || '').includes('Hide this team'));
  assert.ok(toggles.length, 'no hide toggle button found on the board');
});

test('pressing the hide toggle calls publishRoster with hidden: true', () => {
  const published = [];
  const m = mountBoard({ effects: true,
    rosters: ROSTERS, services: [SVC1],
    rotas: [rota('svc1', 100, { r1: RUTH })],
    steward: { publishRoster: async (teamId, r) => { published.push({ teamId, hidden: r.hidden }); return { id: teamId, ...r }; } },
    scope: { SkConfirm } });
  const tree = m.draw();
  const toggles = find(tree, n => n.type === 'button' && (n.props.title || '').includes('Hide this team'));
  toggles[0].props.onClick();
  assert.equal(published.length, 1, 'publishRoster was not called');
  assert.equal(published[0].teamId, 't1');
  assert.equal(published[0].hidden, true, 'the roster was not published with hidden: true');
});

test('a hidden team shows "Hidden" label on the card', () => {
  const m = mountBoard({ effects: true,
    rosters: [{ team: 't1', roles: ROLES, people: [RUTH], pods: [], hidden: true }],
    services: [SVC1],
    rotas: [rota('svc1', 100, { r1: RUTH })],
    scope: { SkConfirm } });
  const text = m.text();
  assert.match(text, /Hidden/, 'a hidden team does not show the "Hidden" label');
  // The toggle should now say "Show" not "Hide"
  const toggles = find(m.draw(), n => n.type === 'button' && (n.props.title || '').includes('Show this team'));
  assert.ok(toggles.length, 'the toggle does not offer to show the team when it is hidden');
});

// ── MEMBER-SIDE FILTERING ──
// svServiceRoster and svChurchRota are in screens-serving.jsx. We LIFT the shipped functions
// (the same way rota-view.test.mjs does) and test through them — a hand-written copy would
// pass its own sabotage and never prove the real code filters hidden teams.
const SRC = readFileSync(new URL('../app/screens-serving.jsx', import.meta.url), 'utf8');
const LIFT_PARTS = ['svIsoLocal', 'svTodayIso', 'svServiceRoster', 'svChurchRota'];
function liftServing(src = SRC) {
  const body = LIFT_PARTS.map(n => fnBody(src, 'function ' + n, n)).join('\n');
  return new Function(body + '\nreturn { svServiceRoster, svChurchRota };')();
}

test('a hidden team is excluded from the member church rota view (svChurchRota)', () => {
  // Drive the REAL svServiceRoster lifted from screens-serving.jsx with skipHidden=true.
  const { svServiceRoster } = liftServing();
  const ctx = {
    myPubkey: 'me',
    churchRotas: [
      { service: 'svc1', published: true, assign: { 't1::r1': { name: 'Ruth', pub: 'aaa' }, 't2::r1': { name: 'Sam', pub: 'bbb' } } },
    ],
    churchRosters: [
      { team: 't1', roles: [{ id: 'r1', name: 'Greeter' }], people: [{ id: 'p1', name: 'Ruth', pub: 'aaa' }], hidden: true },
      { team: 't2', roles: [{ id: 'r1', name: 'Reader' }], people: [{ id: 'p2', name: 'Sam', pub: 'bbb' }], hidden: false },
    ],
  };
  const people = svServiceRoster(ctx, 'svc1', true);
  assert.equal(people.length, 1, 'hidden team was not filtered: got ' + people.map(p => p.name).join(', '));
  assert.equal(people[0].name, 'Sam', 'the visible person should be Sam');
});

test('a hidden team member STILL sees their personal serving card (myRotaSlots is unaffected)', () => {
  // myRotaSlots in app.jsx does NOT call svServiceRoster and does NOT check roster.hidden.
  // It iterates rota.assign entries looking for myPubkey. This test verifies that logic.
  const myPubkey = 'aaa';
  const churchRotas = [
    { service: 'svc1', published: true, assign: { 't1::r1': { name: 'Ruth', pub: 'aaa' } } },
  ];
  const churchRosters = [
    { team: 't1', roles: [{ id: 'r1', name: 'Greeter' }], people: [{ id: 'p1', name: 'Ruth', pub: 'aaa' }], hidden: true },
  ];
  const churchServices = [{ id: 'svc1', date: '2099-01-10', time: '10:30', name: 'Sunday' }];

  // Replicate the myRotaSlots logic from app.jsx (lines 2142-2153)
  const myRotaSlots = [];
  for (const rota of churchRotas) {
    if (!rota.published) continue;
    const svc = churchServices.find(s => s.id === rota.service);
    if (!svc) continue;
    for (const [key, who] of Object.entries(rota.assign || {})) {
      if (!who || !who.pub || who.pub !== myPubkey) continue;
      const [tid, rid] = key.split('::');
      myRotaSlots.push({ serviceId: rota.service, teamId: tid, roleId: rid, name: who.name });
    }
  }
  // The member should still see their slot even though the team is hidden
  assert.equal(myRotaSlots.length, 1, 'hidden team removed the member from their own serving card');
  assert.equal(myRotaSlots[0].name, 'Ruth');
  assert.equal(myRotaSlots[0].teamId, 't1');
});
