// THE FULL-SCREEN NOTIFICATIONS PAGE IS UNCHANGED BY THE DESKTOP DROPDOWN WORK (phone, native phone, and `?extra=notif`).
// Run: node --test scripts/the-notifications-page-did-not-move.test.mjs
//
// The list pieces were lifted out of NotificationsScreen into app/notif-popover.jsx so the dropdown can reuse them. "The page did not change" is
// only a claim until it is compared, so: the REAL NotificationsScreen at the BASE commit 7e89ffc6 (git show, via baseScreenPath, never the working
// tree) and the REAL one on this branch are drawn from the same fixture through the same miniature React and their whole trees are compared:
// empty, a mixed list, a long notice, and the detail sheet of a network row opened by tapping it. Row taps are compared too (what ctx is called with,
// and whether the page closed). Nothing here matches text in app/*.jsx (CLAUDE.md rule 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact } from './render-jsx-screen.mjs';
import { baseScreenPath, cleanupBase } from './desktop-space-harness.mjs';
import { after } from 'node:test';
after(cleanupBase);

const BASE = '7e89ffc6';
const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
const NOW = Math.floor(Date.now() / 1000), DAY = 86400;
const store = { 'trinityone.net-seen': String(NOW - 2 * DAY) };   // everything newer than two days ago is unread

function mount(file) {
  const { React, draw } = miniReact();
  const Icon = function Icon(p) { return React.createElement('i', { 'data-icon': p.name }); };
  const IconBtn = function IconBtn(p) { return React.createElement('button', { 'aria-label': p['aria-label'] || p.title || p.name, onClick: p.onClick }, p.name); };
  const mod = loadScreen(file, ['NotificationsScreen'], {
    React, Icon, IconBtn, safeCssColor: (c) => c, UserAvatar: Stub('UserAvatar'), Sheet: Stub('Sheet'),
    Overlay: function Overlay(p) { return React.createElement('div', {}, p.open ? p.children : null); },
    window: { Fellowship: {}, addEventListener() {}, removeEventListener() {} },
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem() {} }, setTimeout, clearTimeout,
    lsGet: (k, d) => d, lsSet() {}, useTrinityAudio: () => ({}), fetch: async () => ({}),
  });
  return { React, draw, Screen: mod.NotificationsScreen };
}
// a tree as plain DOM data: tags, props (functions as 'fn'), kids. COMPONENT nodes (and fragments) are looked through, because lifting a piece into
// a component of its own is the very change under test: what a person sees is the DOM it draws.
function snap(n) {
  const flat = (x) => (Array.isArray(x) ? x.flatMap(flat) : (x == null || x === false ? [] : (typeof x === 'object' && (typeof x.type === 'function' || x.type === 'Fragment') ? flat(x.kids || []) : [snapOne(x)])));
  return flat(n);
}
function snapOne(n) {
  if (typeof n === 'string' || typeof n === 'number') return n;
  const props = {};
  for (const [k, v] of Object.entries(n.props || {})) props[k] = typeof v === 'function' ? 'fn' : (v && typeof v === 'object' && (v.kids || Array.isArray(v)) ? snap(v) : v);
  return { t: n.type, p: props, k: snap(n.kids || []) };
}
const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(c => walk(c, f)); return; } f(n); (n.kids || []).forEach(c => walk(c, f)); };
const buttonsWith = (tree, re) => { const out = []; walk(tree, n => { if (n.type === 'button' && JSON.stringify(snap(n)).match(re)) out.push(n); }); return out; };

const LONG = 'Order of service. '.repeat(40);
const items = [
  { id: 'devo:1', kind: 'devotional', group: 'St Bart', text: 'Shared a devotional · Hope', ts: NOW - 3600, devo: { id: '1', title: 'Hope' } },
  { id: 'plan:1', kind: 'plan', group: 'St Bart', text: 'Shared a reading plan · John', ts: NOW - DAY, go: 'plans' },
  { id: 'evt:1', kind: 'event', group: 'St Bart', text: 'New event · Prayer breakfast', ts: NOW - 5 * DAY, go: 'event', event: { id: 'e1', date: '2026-12-13', time: '09:30', title: 'Prayer breakfast' } },
  { id: 'net:1', kind: 'network', group: 'Harvest Network', text: 'Network post: ' + LONG, ts: NOW - 7200, detail: true, networkPub: 'np' },
  { id: 'bc:1', kind: 'notice', group: 'St Bart', text: 'Welcome to the church', ts: NOW - 9 * DAY, groupObj: null },
  { id: 'srv:1', kind: 'serving', group: 'St Bart', text: 'Asked you to serve · Welcome', ts: NOW - 8 * DAY, go: 'serving', req: { date: '2026-12-20' } },
];
const mkCtx = (list, calls) => ({
  notifications: list, markNetSeen() { calls.push(['markNetSeen']); }, toast(m) { calls.push(['toast', m]); },
  openChurchDevo(d) { calls.push(['openChurchDevo', d.id]); }, openPlans() { calls.push(['openPlans']); }, openEvent(e) { calls.push(['openEvent', e.id]); },
  openServing() { calls.push(['openServing']); }, go(t) { calls.push(['go', t]); },
});

function run(file, list, steps) {
  const m = mount(file), calls = [];
  const ctx = mkCtx(list, calls);
  let closed = 0;
  const props = { open: true, onClose() { closed++; }, ctx };
  m.draw(m.Screen, props);                 // first draw runs the mount effects
  let tree = m.draw(m.Screen, props);
  const shots = [snap(tree)];
  for (const re of steps) {
    const b = buttonsWith(tree, re)[0];
    assert.ok(b, 'no button matching ' + re + ' on the page (re-anchor the fixture)');
    b.props.onClick({ stopPropagation() {} });
    tree = m.draw(m.Screen, props);
    shots.push(snap(tree));
  }
  return { shots, calls, closed };
}
const same = (list, steps, what) => {
  const a = run(baseScreenPath('app/screens-extras.jsx', BASE), list, steps), b = run('app/screens-extras.jsx', list, steps);
  assert.equal(a.shots.length, b.shots.length);
  a.shots.forEach((s, i) => assert.deepEqual(b.shots[i], s, `${what}: the page drawn at step ${i} differs from the base commit`));
  assert.deepEqual(b.calls, a.calls, `${what}: what the page called differs from the base commit`);
  assert.equal(b.closed, a.closed, `${what}: whether the page closed differs from the base commit`);
  return { a, b };
};

test('the empty page is the base commit\'s', () => { same([], [], 'empty'); });
test('a mixed list (new and earlier, a long notice) is the base commit\'s, tree for tree', () => {
  const { b } = same(items, [], 'mixed');
  assert.ok(JSON.stringify(b.shots[0]).includes('NEW') && JSON.stringify(b.shots[0]).includes('EARLIER'), 'the fixture does not exercise both groups');
});
test('tapping a row that navigates calls the same ctx function and closes, as at the base commit', () => {
  const { b } = same(items, [/Hope/], 'devotional tap');
  assert.deepEqual(b.calls.filter(c => c[0] === 'openChurchDevo'), [['openChurchDevo', '1']]);
  assert.equal(b.closed, 1);
});
test('tapping a network row opens the detail sheet, identical to the base commit\'s', () => {
  const { b } = same(items, [/Network post/], 'network detail');
  assert.ok(JSON.stringify(b.shots[1]).includes('Network announcement'), 'the detail sheet did not open (re-anchor)');
  assert.equal(b.closed, 0, 'a network row must not close the page');
});
