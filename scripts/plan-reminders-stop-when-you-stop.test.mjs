// THE DAILY PLAN NUDGE STOPS WHEN YOU STOP, and never touches the serving reminders.
//   Run: node --test scripts/plan-reminders-stop-when-you-stop.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, liftFn, PLAN_ID } from './plan-reminders-harness.mjs';

const SERV = 'trinityone.reminders.scheduled', PLANS = 'trinityone.reminders.plans';
const fut = () => { const d = new Date(); d.setDate(d.getDate() + 5); return d.toISOString().slice(0, 10); };
async function armed() {
  const e = makeEnv({ plans: true });
  await e.win.TrinityReminders.sync([{ id: 'slot1', date: fut(), role: 'Door' }]);
  await e.win.TrinityReminders.syncPlans(1);
  assert.ok(e.storage[PLANS] && e.storage[SERV]);
  e.cancelled.length = 0;
  return e;
}

test('started count reaching 0 (finished / removed last plan) cancels the nudge and clears only its own store', async () => {
  const e = await armed();
  const servBefore = e.storage[SERV];
  await e.win.TrinityReminders.syncPlans(0);
  assert.deepEqual(e.cancelled, [PLAN_ID]);
  assert.equal(PLANS in e.storage, false);
  assert.equal(e.storage[SERV], servBefore);
});

test('the count really drops to 0 when the last plan is finished or removed (the app function the effect feeds on)', () => {
  const count = liftFn('plrStartedCount', {});
  const p = { id: 'c1', days: [1, 2], len: 2 };
  assert.equal(count([], [p], [], [], [], { c1: [1] }), 1);
  assert.equal(count([], [p], [], [], [], { c1: [1, 2] }), 0);
  assert.equal(count([], [p], [], [], ['c1'], { c1: [1] }), 0);
});

test('turning the plan toggle off, or the master switch off, cancels the nudge but not serving', async () => {
  let e = await armed();
  await e.win.TrinityNotif.set({ plans: false });
  assert.deepEqual(e.cancelled, [PLAN_ID]);
  assert.equal(PLANS in e.storage, false);
  assert.ok(e.storage[SERV] && e.storage[SERV] !== '{}');
  e = await armed();
  await e.win.TrinityNotif.set({ enabled: false });
  assert.ok(e.cancelled.includes(PLAN_ID));
  assert.equal(PLANS in e.storage, false);
});

test('serving reminders being turned off does not cancel the plan nudge', async () => {
  const e = await armed();
  await e.win.TrinityNotif.set({ reminders: false });
  assert.equal(e.cancelled.includes(PLAN_ID), false);
  assert.ok(e.storage[PLANS]);
});

test('tapping the nudge routes to Plans; other notifications do not', () => {
  const e = makeEnv({ plans: true });
  let n = 0;
  e.win.TrinityReminders.onPlanNudgeTap(() => { n++; });
  e.win.TrinityReminders.onPlanNudgeTap(() => { n += 100; });       // registered once only
  assert.equal(e.listeners.length, 1);
  const f = e.listeners[0][1];
  f({ notification: { id: 5 } }); assert.equal(n, 0);
  f({ notification: { id: PLAN_ID } }); assert.equal(n, 1);
});
