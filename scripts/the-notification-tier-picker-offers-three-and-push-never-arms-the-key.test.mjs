// THE "WHILE THE APP IS CLOSED" PICKER IS HONEST PER PLATFORM, AND "PROMPT ALERTS" NEVER ARMS THE LOCK-READABLE KEY.
// Run: node --test scripts/the-notification-tier-picker-offers-three-and-push-never-arms-the-key.test.mjs
//
// Owner decisions (2026-11-25, reference/SCOPE-notifications.md §8/§9/§15):
//  - 2026-11-30: the radio picker became ONE "Alerts while closed" switch (NotifToggleRow). iOS: on = push;
//    Android: on = on-device polling; off = off. The tier machinery and storage keys are unchanged.
//  - Platform-honest tiers (still true behind the switch): iOS = APNs push + off; Android = polling + off. iOS does NOT list On-device (its BGAppRefresh native isn't wired — deferred
//    follow-up), and Android does NOT list Prompt alerts (push is out of scope there). Never a one-size list.
//  - Prompt alerts is PUSH-ONLY: it must NEVER write the lock-readable "Stay open 30 days" key (dpBgKeyWrite ->
//    DirectPushBridge.writeBgKey) — that key is the safeguarding cost generic push exists to remove.
//
// POINT OF USE (rule 1): the REAL NotifSettingsScreen is drawn and its tier buttons are clicked. Delete a tier
// and its button vanishes (the find fails); route Prompt alerts through dpBgKeyWrite and "push never arms the key"
// fails; drop apnsRegister() and the register assert fails; list the wrong tiers for a platform and the per-platform
// presence/absence asserts fail.
// Users of the changed code (rule 2): NotifSettingsScreen (app/screens-extras.jsx), opened from Notifications. The
// tier is read by bg-entry.js via the DERIVED trinityone.directpush.optin key and by the apnsToken listener. Native
// bridges: ApnsBridge (push, scripts/ios-fixup.sh) and DirectPushBridge (on-device, present on feat/ios-bgrefresh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find, texts } from './render-jsx-screen.mjs';

const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };

function harness(platform = 'ios', seed, opts = {}) {
  const grant = opts.grant !== false;   // does the OS permission prompt get granted?
  let permState = opts.permission || 'granted';
  const store = new Map(seed ? Object.entries(seed) : []);
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const spies = { ensurePerm: 0, register: 0, writeBgKey: 0, deleteBgKey: 0, deletePushToken: 0, publishPushToken: [] };
  const win = {
    addEventListener() {}, removeEventListener() {},
    TrinityNotif: { isNative: () => true, permission: () => permState, get: () => ({ enabled: !opts.masterOff, dm: true, announce: true, serving: true, reminders: true }), set: async (p) => p, ensurePerm: async () => { spies.ensurePerm++; permState = grant ? 'granted' : 'denied'; return grant; } },
    TrinityIdentity: { hasPin: () => false, isLocked: () => false, canRemember: () => false, rememberedUntil: async () => 0 },
    Fellowship: { deletePushToken: async () => { spies.deletePushToken++; return { ok: true }; }, publishPushToken: async (t, e) => { spies.publishPushToken.push([t, e]); return { ok: true }; } },
    Capacitor: { getPlatform: () => platform, Plugins: {
      ApnsBridge: { register: async () => { spies.register++; }, addListener: (name, cb) => { win._apnsCb = cb; return { remove() {} }; } },
      DirectPushBridge: { writeBgKey: async () => { spies.writeBgKey++; }, deleteBgKey: async () => { spies.deleteBgKey++; } },
      TrinityWidget: { clearMessageCount: async () => {} },
    } },
  };
  const { React, draw } = miniReact();
  const mod = loadScreen('app/screens-extras.jsx', ['NotifSettingsScreen', 'dpBootNotifications'], {
    React, Icon: Stub('Icon'), IconBtn: Stub('IconBtn'), safeCssColor: (c) => c, UserAvatar: Stub('UserAvatar'), Sheet: Stub('Sheet'),     Overlay: function Overlay(p) { return React.createElement('div', {}, p.open ? p.children : null); },
    window: win, localStorage, setTimeout, clearTimeout, lsGet: (k, d) => d, lsSet() {}, useTrinityAudio: () => ({}), fetch: async () => ({}),
    navigator: { userAgent: '' }, document: { addEventListener() {}, removeEventListener() {} },
  });
  const props = { open: true, onClose() {}, ctx: { toast() {} } };
  const tree = draw(mod.NotifSettingsScreen, props);
  return { tree, redraw: () => draw(mod.NotifSettingsScreen, props), spies, store, win, boot: mod.dpBootNotifications };
}

// THE ONE SWITCH under "WHILE THE APP IS CLOSED" (the real NotifToggleRow, drawn by the real screen).
const closedSwitch = (tree) => {
  const sw = find(tree, (n) => n.type === 'button' && n.props && n.props.role === 'switch' && String(n.props['aria-label'] || '').startsWith('Alerts while closed'));
  assert.equal(sw.length, 1, 'exactly one "Alerts while closed" switch');
  return sw[0];
};
const flip = (sw) => sw.props.onClick({ stopPropagation() {} });
const isOn = (tree) => closedSwitch(tree).props['aria-checked'] === true;

test('iOS: one switch, worded for Apple push; no radio buttons, no "On-device only"', () => {
  const { tree } = harness('ios');
  closedSwitch(tree);
  const all = texts(tree).join(' | ');
  assert.ok(all.includes('Apple'), 'iOS switch sub-text names Apple');
  assert.ok(!all.includes('On-device only'), 'iOS must NOT offer the unwired On-device tier');
  assert.ok(!all.includes('Prompt alerts'), 'the old radio label is gone');
  assert.equal(find(tree, (n) => n.props && 'aria-pressed' in n.props).length, 0, 'no radio-style aria-pressed node remains');
});

test('Android: one switch, worded for on-device checking; no push wording', () => {
  const { tree } = harness('android');
  closedSwitch(tree);
  const all = texts(tree).join(' | ');
  assert.ok(all.includes('checks now and then'));
  assert.ok(!all.includes('A wake-up signal through Apple'), 'Android switch must NOT be worded as push (out of scope)');
  assert.ok(!all.includes('On-device only') && !all.includes('Prompt alerts'));
  assert.equal(find(tree, (n) => n.props && 'aria-pressed' in n.props).length, 0);
});

test('web: no "while the app is closed" switch at all', () => {
  const { tree } = harness('web');
  assert.equal(find(tree, (n) => n.props && n.props.role === 'switch' && String(n.props['aria-label'] || '').startsWith('Alerts while closed')).length, 0);
});

test('iOS: flipping ON registers for APNs and NEVER arms the lock-readable key', async () => {
  const { tree, spies, store, win } = harness('ios', { 'trinityone.notif.tier': 'off' });
  assert.equal(closedSwitch(tree).props['aria-checked'], false);
  await flip(closedSwitch(tree));
  assert.equal(spies.register, 1, 'switching on must register for remote notifications');
  assert.equal(spies.writeBgKey, 0, 'PUSH MUST NOT arm the lock-readable "Stay open 30 days" key');
  assert.equal(store.get('trinityone.notif.tier'), 'push');
  assert.equal(store.get('trinityone.directpush.optin'), '0', 'push does not opt into the on-device reader');
  assert.equal(typeof win._apnsCb, 'function', 'a token listener was wired');
  await win._apnsCb({ token: 'AABB1122', env: 'production' });
  assert.deepEqual(spies.publishPushToken, [['AABB1122', 'production']], 'an arriving token publishes the signed pushtoken doc');
});

test('iOS: flipping OFF deregisters the push token', async () => {
  const { tree, spies, redraw } = harness('ios', { 'trinityone.notif.tier': 'off' });
  await flip(closedSwitch(tree));
  const t2 = redraw();
  assert.equal(isOn(t2), true, 'the switch shows on after flipping on');
  await flip(closedSwitch(t2));
  assert.equal(spies.deletePushToken, 1, 'leaving push must tell the relay to forget this device token');
  assert.equal(spies.writeBgKey, 0, 'no lock-readable key is ever touched on the push/off path');
  assert.equal(isOn(redraw()), false);
});

test('Android: flipping ON arms the key; flipping OFF clears it; push is never registered', async () => {
  const { tree, spies, store, redraw } = harness('android', { 'trinityone.notif.tier': 'off' });
  await flip(closedSwitch(tree));
  assert.equal(spies.writeBgKey, 1, 'on arms the lock-readable key (its reader needs it)');
  assert.equal(spies.register, 0, 'Android never registers for push');
  assert.equal(store.get('trinityone.directpush.optin'), '1', 'the legacy reader key is kept in step');
  await flip(closedSwitch(redraw()));
  assert.equal(spies.deleteBgKey, 1, 'off clears the lock-readable key the on-device tier wrote');
  assert.equal(store.get('trinityone.notif.tier'), 'off');
});

test('master switch off: the closed-app switch is disabled and flipping does nothing', async () => {
  const { tree, spies, store } = harness('ios', { 'trinityone.notif.tier': 'off' }, { masterOff: true });
  const sw = closedSwitch(tree);
  assert.equal(sw.props.disabled, true, 'dimmed and disabled while the master switch is off');
  await flip(sw);
  assert.equal(spies.register, 0);
  assert.equal(store.get('trinityone.notif.tier'), 'off', 'nothing armed');
});

const tick = () => new Promise((r) => setTimeout(r, 0));

test('fresh install defaults ON per platform: Android on-device, iOS push pre-selected, web off', () => {
  assert.equal(isOn(harness('ios').tree), true);
  assert.equal(isOn(harness('android').tree), true);
  assert.equal(find(harness('web').tree, (n) => n.props && n.props.role === 'switch' && String(n.props['aria-label'] || '').startsWith('Alerts while closed')).length, 0);
});

test('Android fresh install: the on-device key is ARMED AT BOOT (point of use: dpBootNotifications), push never registered', async () => {
  const { boot, spies, store } = harness('android', undefined, { permission: 'default' });
  await boot(); await tick();
  assert.equal(store.get('trinityone.notif.tier'), 'ondevice');
  assert.equal(spies.writeBgKey, 1, 'a default-ON on-device tier must arm the lock-readable key at boot, not only on a picker tap');
  assert.equal(spies.register, 0, 'Android never registers for push');
  assert.equal(spies.ensurePerm, 0, 'on-device polling needs no APNs permission prompt');
});

test('Android boot never re-flips an explicit Off, and arms nothing', async () => {
  const { boot, spies } = harness('android', { 'trinityone.notif.tier': 'off' });
  await boot(); await tick();
  assert.equal(spies.writeBgKey, 0);
  assert.equal(spies.register, 0);
});

test('web fresh install: tier off, nothing armed, no prompt', async () => {
  const { boot, spies, store } = harness('web');
  await boot(); await tick();
  assert.equal(store.get('trinityone.notif.tier'), 'off');
  assert.deepEqual([spies.writeBgKey, spies.register, spies.ensurePerm, spies.publishPushToken.length], [0, 0, 0, 0]);
});

test('iOS boot WITHOUT permission: prompt shown, NO APNs register, NO token published, key never armed', async () => {
  const { boot, spies } = harness('ios', undefined, { permission: 'default', grant: false });
  await boot(); await tick();
  assert.equal(spies.ensurePerm, 1, 'the OS permission prompt is requested first');
  assert.equal(spies.register, 0, 'no grant => no registration with APNs');
  assert.deepEqual(spies.publishPushToken, [], 'no grant => no token doc published');
  assert.equal(spies.writeBgKey, 0);
});

test('iOS boot WITH permission granted: registers, and an arriving token is published; the on-device key is still never armed', async () => {
  const { boot, spies, win } = harness('ios', undefined, { permission: 'default', grant: true });
  await boot(); await tick();
  assert.equal(spies.ensurePerm, 1);
  assert.equal(spies.register, 1, 'grant => register for APNs');
  await win._apnsCb({ token: 'CCDD', env: 'sandbox' });
  assert.deepEqual(spies.publishPushToken, [['CCDD', 'sandbox']]);
  assert.equal(spies.writeBgKey, 0, 'PUSH MUST NOT arm the lock-readable key, even at boot');
});

test('iOS picker: choosing Prompt alerts when permission is refused does not register or publish', async () => {
  const { tree, spies, win } = harness('ios', { 'trinityone.notif.tier': 'off' }, { permission: 'default', grant: false });
  await flip(closedSwitch(tree));
  assert.equal(spies.register, 0);
  assert.deepEqual(spies.publishPushToken, []);
  assert.equal(spies.writeBgKey, 0);
});

test('migration: Android legacy opt-in stays On-device; a legacy iOS opt-in clamps to a LISTED tier (push, the iOS default)', () => {
  assert.equal(isOn(harness('android', { 'trinityone.directpush.optin': '1' }).tree), true,
    'Android must keep an existing on-device opt-in, never silently turn it off');
  assert.equal(isOn(harness('ios', { 'trinityone.directpush.optin': '1' }).tree), true,
    'iOS never offered a working on-device tier, so a legacy opt-in clamps to the listed iOS default (never a selected-but-unlisted option)');
});
