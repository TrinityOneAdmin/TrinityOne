// THE PLAN NUDGE IS WIRED TO THE SCREEN: the started-set effect in the app root, and the Settings toggle/presets.
//   Run: node --test scripts/the-plan-reminder-follows-the-started-set-and-settings.test.mjs
// Rule 1/3: nothing here matches text to claim behaviour. The effect registration is located structurally and
// its callback EXECUTED with a recording useAE; the Settings screen is the REAL NotifSettingsScreen, drawn and clicked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP } from './plan-reminders-harness.mjs';
import { loadScreen, miniReact, find } from './render-jsx-screen.mjs';

test('POINT OF USE: the app-root effect keyed on the started count really calls the sync, and its deps are [plrCount]', async () => {
  // a registration is a single-line statement `useAE(() => { ... plrSyncPlansNow ... }, [deps]);` that is not commented out
  const rx = /^[ \t]*useAE\(\(\) => \{([^\n]*)\}, (\[[^\]\n]*\])\);/gm;
  const regs = [...APP.matchAll(rx)].filter(m => m[1].includes('plrSyncPlansNow'));
  assert.equal(regs.length, 1, 'exactly one live useAE registration that runs plrSyncPlansNow (removed or commented out = no reminder cancel on finish/remove)');
  const [, bodySrc, depsSrc] = regs[0];
  let called = 0, captured = null;
  const useAE = (cb, deps) => { captured = { cb, deps }; };
  const plrSyncPlansNow = async () => { called++; };
  new Function('useAE', 'plrSyncPlansNow', 'plrCount', `useAE(() => {${bodySrc}}, ${depsSrc});`)(useAE, plrSyncPlansNow, 7);
  assert.ok(captured, 'the registration ran');
  assert.deepEqual(captured.deps, [7], 'the effect re-runs when the started count changes (a [] dep would freeze the schedule)');
  captured.cb();
  assert.equal(called, 1, 'the effect callback calls the sync');
});

function settings(seed) {
  const prefs = { enabled: true, dm: true, announce: true, serving: true, reminders: true, plans: false, planTime: '08:00', ...seed };
  const syncs = [];
  const win = {
    addEventListener() {}, removeEventListener() {},
    TrinityNotif: { isNative: () => false, permission: () => 'granted', get: () => ({ ...prefs }), set: async (p) => { Object.assign(prefs, p); return { ...prefs }; }, ensurePerm: async () => true },
    TrinityIdentity: { hasPin: () => false, isLocked: () => false, canRemember: () => false, rememberedUntil: async () => 0 },
    Fellowship: {}, Capacitor: { getPlatform: () => 'web', Plugins: {} },
  };
  const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
  const { React, draw } = miniReact();
  const mod = loadScreen('app/screens-extras.jsx', ['NotifSettingsScreen'], {
    React, Icon: Stub('Icon'), IconBtn: Stub('IconBtn'), safeCssColor: (c) => c, UserAvatar: Stub('UserAvatar'), Sheet: Stub('Sheet'),
    Overlay: function Overlay(p) { return React.createElement('div', {}, p.open ? p.children : null); },
    window: win, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, setTimeout, clearTimeout, lsGet: (k, d) => d, lsSet() {}, useTrinityAudio: () => ({}), fetch: async () => ({}),
    navigator: { userAgent: '' }, document: { addEventListener() {}, removeEventListener() {} },
  });
  const props = { open: true, onClose() {}, ctx: { toast() {}, syncPlanReminders: async () => { syncs.push(JSON.stringify(prefs)); } } };
  return { draw: () => draw(mod.NotifSettingsScreen, props), syncs, prefs };
}
const tick = () => new Promise(r => setTimeout(r, 0));
const planSwitch = (tree) => {
  const sw = find(tree, n => n.type === 'button' && n.props && n.props.role === 'switch' && String(n.props['aria-label'] || '').startsWith('Reading plan reminders'));
  assert.equal(sw.length, 1, 'exactly one "Reading plan reminders" switch on the screen');
  return sw[0];
};

test('POINT OF USE: flipping "Reading plan reminders" turns the pref on and then re-syncs the nudge', async () => {
  const s = settings();
  const sw = planSwitch(s.draw());
  assert.equal(sw.props['aria-checked'], false);
  sw.props.onClick({ stopPropagation() {} });
  await tick(); await tick();
  assert.equal(s.prefs.plans, true);
  assert.equal(s.syncs.length, 1, 'ctx.syncPlanReminders ran after the toggle (prefs are not MD-reactive, nothing else would)');
  assert.equal(JSON.parse(s.syncs[0]).plans, true, 'and ran AFTER the pref was saved');
});

test('POINT OF USE: with the nudge on, the time presets are shown and picking one saves the time then re-syncs', async () => {
  const s = settings({ plans: true });
  const tree = s.draw();
  const presets = find(tree, n => n.props && 'data-plan-time-presets' in n.props);
  assert.equal(presets.length, 1, 'presets shown when plans is on');
  const evening = find(presets[0], n => n.type === 'button' && JSON.stringify(n.kids || n.props.children).includes('Evening'));
  assert.ok(evening.length >= 1, 'Evening preset exists');
  evening[0].props.onClick();
  await tick(); await tick();
  assert.equal(s.prefs.planTime, '20:00');
  assert.equal(s.syncs.length, 1);
  assert.equal(JSON.parse(s.syncs[0]).planTime, '20:00');
  // and with it off there are no presets
  assert.equal(find(settings({ plans: false }).draw(), n => n.props && 'data-plan-time-presets' in n.props).length, 0);
});
