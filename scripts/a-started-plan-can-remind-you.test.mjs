// A STARTED READING PLAN CAN REMIND YOU DAILY -- engine AND point of use.
//   Run: node --test scripts/a-started-plan-can-remind-you.test.mjs
// Point of use: `plrSyncPlansNow` (the body of the app.jsx effect keyed on the started count) and
// `plrStartedCount` are sliced out of app/app.jsx and EXECUTED, so a `false &&` in front of the call fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, liftFn, lift, APP, PLAN_ID, fnBody } from './plan-reminders-harness.mjs';

const days = (n) => Array.from({ length: n }, (_, i) => ({ d: i + 1, ref: 'Gen 1' }));
const P = (id, n = 5) => ({ id, days: days(n), len: n });

test('default is OFF: no reminder and no permission request without opting in', async () => {
  const e = makeEnv();
  assert.equal(e.win.TrinityNotif.get().plans, false);
  assert.equal(e.win.TrinityNotif.get().planTime, '08:00');
  await e.win.TrinityReminders.syncPlans(3);
  assert.equal(e.scheduled.length, 0);
  assert.equal(e.permAsks, 0);
});

test('engine: plans on + a started plan schedules ONE repeating daily notification at the chosen time', async () => {
  const e = makeEnv({ plans: true, planTime: '20:00' });
  await e.win.TrinityReminders.syncPlans(2, '20:00');
  assert.equal(e.scheduled.length, 1);
  const n = e.scheduled[0];
  assert.equal(n.id, PLAN_ID);
  assert.deepEqual(JSON.parse(JSON.stringify(n.schedule)), { on: { hour: 20, minute: 0 }, repeats: true });
  await e.win.TrinityReminders.syncPlans(2, '20:00');            // idempotent
  assert.equal(e.scheduled.length, 1);
  await e.win.TrinityReminders.syncPlans(2, '12:00');            // time change -> cancel + reschedule, same id
  assert.equal(e.scheduled.length, 2);
  assert.equal(e.scheduled[1].schedule.on.hour, 12);
  assert.ok(e.cancelled.includes(PLAN_ID));
});

test('engine: permission is asked only when there is a started plan to remind about', async () => {
  const e = makeEnv({ plans: true });
  await e.win.TrinityReminders.syncPlans(0);
  assert.equal(e.permAsks, 0);
  await e.win.TrinityReminders.syncPlans(1);
  assert.equal(e.permAsks, 1);
});

test('POINT OF USE: the app effect body calls syncPlans with the live started count and saved time', async () => {
  const calls = [];
  const win = { TrinityReminders: { syncPlans: async (c, t) => { calls.push([c, t]); } }, TrinityNotif: { get: () => ({ planTime: '12:00' }) } };
  const now = liftFn('plrStartedCount', {});   // sanity: lifts
  assert.equal(typeof now, 'function');
  const body = lift('const plrSyncPlansNow = async () =>', { window: win, plrCount: 3 }, b => b.replace(/^const plrSyncPlansNow = /, ''));
  await body();
  assert.deepEqual(calls, [[3, '12:00']]);
  // and with no reminders engine present it does nothing and does not throw
  const none = lift('const plrSyncPlansNow = async () =>', { window: {}, plrCount: 3 }, b => b.replace(/^const plrSyncPlansNow = /, ''));
  await none();
});

test('POINT OF USE: the started count is what the member is engaged in and has not finished', () => {
  const count = liftFn('plrStartedCount', {});
  const church = [P('c1'), P('c2'), P('c3')];
  const some = { c1: [1], c2: [1], c3: [1] };
  assert.equal(count([], church, [], [], [], some), 3);                        // church plans with a day done count
  assert.equal(count([], church, [], [], ['c2'], some), 2);                    // removed (hidden) one drops
  assert.equal(count([], church, [], [], [], { ...some, c1: [1, 2, 3, 4, 5] }), 2);   // finished drops
  assert.equal(count([P('b1')], [], [], [], [], {}), 0);                       // a built-in not followed is not in My Plans
  assert.equal(count([P('b1')], [], [], ['b1'], [], {}), 1);                   // followed discover plan counts at 0 progress
  assert.equal(count([], [], [P('mine-1')], ['mine-1'], [], {}), 1);           // a file plan counts at 0 progress
  assert.equal(count([], [], [P('mine-1')], [], [], { 'mine-1': [1, 2, 3, 4, 5] }), 0);
  assert.equal(count([], [{ id: 'x', days: days(3) }], [], [], [], { x: [1, 2, 3] }), 0);   // len derived from days when absent
});

test('POINT OF USE: a church plan that merely sits in My Plans does NOT count; opening it (a day done) does', () => {
  const count = liftFn('plrStartedCount', {});
  const church = [P('c1'), P('c2')];
  assert.equal(count([], church, [], [], [], {}), 0);                          // shared by the church, never opened
  assert.equal(count([], church, [], [], [], { c1: [] }), 0);
  assert.equal(count([], church, [], [], [], { c1: [2] }), 1);                 // one day done -> engaged
  assert.equal(count([], church, [P('mine-1')], ['mine-1'], [], {}), 1);      // only the member's own file plan
  assert.equal(count([P('b1')], church, [], ['b1'], [], {}), 1);               // only the followed discover plan
});
