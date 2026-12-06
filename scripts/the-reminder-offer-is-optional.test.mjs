// THE DAILY-NUDGE OFFER IS OPTIONAL, ONE-TIME, AND ONLY FROM AN ACTIVE START.
//   Run: node --test scripts/the-reminder-offer-is-optional.test.mjs
// Every function here is lifted from app/app.jsx and executed; the three start paths are run for real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liftFn, lift, liftObjMethod } from './plan-reminders-harness.mjs';

function rig({ asked = false, plans = false, hasNotif = true } = {}) {
  const store = { plansReminderAsked: asked };
  const log = { setAsk: [], notifSet: [], synced: [], note: 0, upf: null };
  const MD = { settings: { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } } };
  const N = hasNotif ? { get: () => ({ plans, planTime: '08:00' }), set: async (p) => { log.notifSet.push(p); } } : undefined;
  const window = { TrinityNotif: N, TrinityReminders: { syncPlans: async (c, t) => { log.synced.push([c, t]); } } };
  const plrShouldAsk = liftFn('plrShouldAsk', {});
  const vars = { MD, window, plrShouldAsk, setPlrAsk: (v) => log.setAsk.push(v), plrCount: 2 };
  const plrNotePlanStart = lift('const plrNotePlanStart = () =>', vars, b => b.replace(/^const plrNotePlanStart = /, ''));
  const plrSyncPlansNow = lift('const plrSyncPlansNow = async () =>', vars, b => b.replace(/^const plrSyncPlansNow = /, ''));
  const plrAnswer = lift('const plrAnswer = async (yes) =>', { ...vars, plrSyncPlansNow }, b => b.replace(/^const plrAnswer = /, ''));
  return { store, log, MD, plrNotePlanStart, plrSyncPlansNow, plrAnswer, window };
}

test('an active start offers it once: not asked + plans off', () => {
  const r = rig(); r.plrNotePlanStart();
  assert.deepEqual(r.log.setAsk, [true]);
});

test('already asked, already opted in, or no notification engine: no offer', () => {
  for (const o of [{ asked: true }, { plans: true }, { hasNotif: false }]) { const r = rig(o); r.plrNotePlanStart(); assert.deepEqual(r.log.setAsk, [], JSON.stringify(o)); }
});

test('"No thanks" records asked, schedules nothing, asks for no permission; a later active start does not re-offer', async () => {
  const r = rig();
  r.plrNotePlanStart(); assert.deepEqual(r.log.setAsk, [true]);
  await r.plrAnswer(false);
  assert.equal(r.store.plansReminderAsked, true);
  assert.deepEqual(r.log.notifSet, []); assert.deepEqual(r.log.synced, []);
  r.plrNotePlanStart();
  assert.deepEqual(r.log.setAsk, [true, false], 'second start must not re-show');   // [true] from the first + false from the answer
});

test('"Set a reminder" opts in, THEN explicitly syncs with the started count (prefs are not MD-reactive)', async () => {
  const r = rig();
  const order = [];
  r.window.TrinityNotif.set = async (p) => { order.push('set'); r.log.notifSet.push(p); };
  r.window.TrinityReminders.syncPlans = async (c, t) => { order.push('sync'); r.log.synced.push([c, t]); };
  await r.plrAnswer(true);
  assert.equal(r.store.plansReminderAsked, true);
  assert.deepEqual(r.log.notifSet, [{ plans: true }]);
  assert.deepEqual(r.log.synced, [[2, '08:00']]);
  assert.deepEqual(order, ['set', 'sync']);
});

test('POINT OF USE: the three ACTIVE start paths call the offer; a failed add, a remove and an undo do not', () => {
  // addMyPlan (both file paths route through it)
  let n = 0; const plrNotePlanStart = () => { n++; };
  let res = { ok: true };
  const add = liftObjMethod('addMyPlan: (plan) =>', { upfAddMyPlan: () => res, MD: {}, plrNotePlanStart }).addMyPlan;
  add({}); assert.equal(n, 1);
  res = { ok: false, reason: 'already' }; add({}); assert.equal(n, 1);
  // setPlanInMine
  const st = {};
  const MD = { settings: { get: (k, d) => (k in st ? st[k] : d), set: (k, v) => { st[k] = v; } } };
  const upfDeleteMyPlan = () => true;
  const setIn = liftObjMethod('setPlanInMine: (id, inMine, isChurch) =>', { MD, upfDeleteMyPlan, plrNotePlanStart }).setPlanInMine;
  n = 0; setIn('d1', true, false); assert.equal(n, 1);
  setIn('d1', false, false); assert.equal(n, 1);
  setIn('c1', true, true); assert.equal(n, 2);     // un-hiding a church plan is an active add
  // togglePlanDay: only the first day ever marked done
  const tog = liftObjMethod('togglePlanDay: (pid, day) =>', { MD, plrNotePlanStart }).togglePlanDay;
  n = 0; tog('p', 1); assert.equal(n, 1);          // 0 -> 1
  tog('p', 2); assert.equal(n, 1);                 // 1 -> 2
  tog('p', 2); assert.equal(n, 1);                 // undo
  tog('p', 1); assert.equal(n, 1);                 // 1 -> 0 (undo of the only day)
  tog('p', 1); assert.equal(n, 2);                 // 0 -> 1 again is a start
});
