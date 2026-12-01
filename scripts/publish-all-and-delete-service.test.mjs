// PUBLISH ALL AND DELETE SERVICE — point-of-use tests for pilot feedback items A and B.
// Run: node --test scripts/publish-all-and-delete-service.test.mjs
//
// MOUNTS the shipped DashRota (esbuild-compiled app/stew-schedule.jsx, effects running) and
// presses its real buttons (CLAUDE.md rules 1 and 3). The board is the point of use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountBoard, PUB_A, PUB_B } from './rota-board-harness.mjs';
import { find, reads } from './render-jsx-screen.mjs';

const RUTH = { id: 'p1', name: 'Ruth Bexley', pub: PUB_A };
const SAM  = { id: 'p2', name: 'Sam Smith', pub: PUB_B };
const ROLES = [{ id: 'r1', name: 'Greeter' }];
const ROSTERS = [{ team: 't1', roles: ROLES, people: [RUTH, SAM], pods: [] }];
// Far-future dates so they are always "upcoming".
const SVC1 = { id: 'svc1', date: '2099-09-13', time: '10:30', name: 'Sunday Gathering' };
const SVC2 = { id: 'svc2', date: '2099-09-20', time: '10:30', name: 'Sunday Gathering' };
const SVC3 = { id: 'svc3', date: '2099-09-27', time: '10:30', name: 'Sunday Gathering' };
const rota = (service, ts, a, pub) => ({
  id: service, service, published: pub !== false, ts: ts || 100,
  assign: Object.fromEntries(Object.entries(a).map(([k, p]) => ['t1::' + k, { ...p }])),
});
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)); };

const SkConfirm = function SkConfirm() { return null; };

// ════════ ITEM A: PUBLISH ALL ════════

test('CONTROL: the "Publish all" button exists on the rota board', () => {
  const m = mountBoard({ effects: true, rosters: ROSTERS, services: [SVC1, SVC2],
    rotas: [rota('svc1', 100, { r1: RUTH }), rota('svc2', 100, { r1: RUTH })],
    scope: { SkConfirm } });
  m.draw();
  assert.ok(m.has('Publish all'), 'the board does not render a "Publish all" button');
});

test('Publish all publishes ONLY services with unsaved edits', async () => {
  // svc1: published and unchanged => should NOT be published again
  // svc2: published but draft differs (Sam instead of Ruth) => SHOULD be published
  const m = mountBoard({ effects: true, rosters: ROSTERS, services: [SVC1, SVC2],
    rotas: [rota('svc1', 100, { r1: RUTH }), rota('svc2', 100, { r1: RUTH })],
    scope: { SkConfirm } });
  m.draw();
  // Edit svc2: select it, then change the assignment by delivering a draft
  // We use the board's real assign mechanism: select the service chip, then change via the picker
  // But the harness approach is simpler: deliver rotas that seed the draft, then edit the draft
  // through the board's internal state. Actually, let's just call press on the svc2 chip to select it,
  // then edit via the picker.
  //
  // Simpler: mount with effects, the draft is seeded from the published rota. Then we directly
  // manipulate the draft through the assign modal's onAssign callback.
  const tree = m.draw();
  // Find the svc2 chip and select it
  const chips = find(tree, n => n.type === 'button' && n.props['data-svc-id'] === 'svc2');
  assert.ok(chips.length, 'no chip for svc2');
  chips[0].props.onClick();   // select svc2
  m.draw();

  // Click on Ruth's existing slot to open the picker and reassign
  const slots = find(m.draw(), n => n.type === 'button' && reads(n).includes('Ruth Bexley'));
  assert.ok(slots.length, 'no slot showing Ruth Bexley on svc2');
  slots[0].props.onClick();   // open the picker

  // Find the AssignModal and pick Sam
  const pickers = find(m.draw(), n => n.props && typeof n.props.onAssign === 'function');
  assert.ok(pickers.length, 'AssignModal did not open');
  pickers[0].props.onAssign(SAM);
  m.draw();

  // Now press Publish all
  m.calls.publishRota.length = 0;   // clear any prior calls
  await m.press('Publish all'); await settle();

  // Only svc2 should have been published (svc1 is unchanged)
  const published = m.calls.publishRota.filter(r => r.published);
  assert.equal(published.length, 1, 'expected exactly 1 service published, got ' + published.length);
  assert.equal(published[0].service, 'svc2', 'the wrong service was published');
  assert.equal(published[0].assign['t1::r1'].name, 'Sam Smith', 'the published rota has the wrong person');
});

test('Publish all says "Nothing to publish" when every rota is up to date', async () => {
  const m = mountBoard({ effects: true, rosters: ROSTERS, services: [SVC1],
    rotas: [rota('svc1', 100, { r1: RUTH })],
    scope: { SkConfirm } });
  m.draw();
  m.calls.publishRota.length = 0;
  await m.press('Publish all'); await settle();
  assert.equal(m.calls.publishRota.length, 0, 'a publish was attempted when nothing was dirty');
  assert.match(m.text(), /Nothing to publish/, 'the flash does not say "Nothing to publish"');
});

// ════════ ITEM B: DELETE SERVICE ════════

test('CONTROL: the delete service button exists on the rota board toolbar', () => {
  const m = mountBoard({ effects: true, rosters: ROSTERS, services: [SVC1],
    rotas: [rota('svc1', 100, { r1: RUTH })],
    scope: { SkConfirm } });
  m.draw();
  const trash = find(m.draw(), n => n.type === 'button' && (n.props.title || '').includes('Remove this service'));
  assert.ok(trash.length, 'the board does not have a "Remove this service" button');
});

test('pressing the delete button opens a confirmation dialog', () => {
  const m = mountBoard({ effects: true, rosters: ROSTERS, services: [SVC1],
    rotas: [rota('svc1', 100, { r1: RUTH })],
    scope: { SkConfirm } });
  m.draw();
  const trash = find(m.draw(), n => n.type === 'button' && (n.props.title || '').includes('Remove this service'));
  trash[0].props.onClick();
  const confirms = find(m.draw(), n => n.type === SkConfirm);
  assert.ok(confirms.length, 'no SkConfirm dialog appeared after pressing the delete button');
  assert.match(confirms[0].props.title || '', /Remove/, 'the dialog title does not mention removing');
});

test('confirming the deletion calls removeService and removeRota', async () => {
  const removed = { services: [], rotas: [] };
  const m = mountBoard({ effects: true, rosters: ROSTERS, services: [SVC1, SVC2],
    rotas: [rota('svc1', 100, { r1: RUTH }), rota('svc2', 100, { r1: RUTH })],
    steward: {
      removeService: async (id) => { removed.services.push(id); return true; },
      removeRota: async (id) => { removed.rotas.push(id); return true; },
    },
    scope: { SkConfirm } });
  m.draw();
  // Press the trash button
  const trash = find(m.draw(), n => n.type === 'button' && (n.props.title || '').includes('Remove this service'));
  trash[0].props.onClick();
  // Confirm
  const confirms = find(m.draw(), n => n.type === SkConfirm);
  await confirms[0].props.onConfirm(); await settle();
  assert.deepEqual(removed.services, ['svc1'], 'removeService was not called with the right id');
  assert.deepEqual(removed.rotas, ['svc1'], 'removeRota was not called with the right id');
});
