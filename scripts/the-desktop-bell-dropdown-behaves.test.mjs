// THE DESKTOP BELL DROPDOWN (app/notif-popover.jsx NotifPopover), driven through the miniature React with the REAL ui.jsx back stack and the REAL
// TrinityReplyKit. Run: node --test scripts/the-desktop-bell-dropdown-behaves.test.mjs
//
// WHAT THIS CAN AND CANNOT SEE. The miniature React has no DOM: no focus, no layout, no real pointer or key events. So this file holds the LOGIC
// (what opens, closes, is marked read, and in which order), by calling the handlers the component REGISTERED (the pointerdown listener it put on
// `document`, the entry it pushed on the app's back stack). Real focus moves, real pointer presses, the measured height and the z-index are for the
// real-app tests (chunk 3), and the inline detail's FOCUS moves are an owner device check: they are NOT claimed here.
// A harness that swallows effect errors would pass a dead effect, so every test also asserts the effects' OBSERVABLE results (the listener is on
// document, the back entry exists, markNetSeen ran): the miniature React throws on an effect error, and these assertions catch an effect that never ran.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find, texts } from './render-jsx-screen.mjs';
import { mountToday } from './desktop-space-harness.mjs';

const NOW = Math.floor(Date.now() / 1000), DAY = 86400;
const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };

function mount(over = {}) {
  const { React, draw } = miniReact();
  const Icon = function Icon(p) { return React.createElement('i', { 'data-icon': p.name }); };
  const store = { 'trinityone.net-seen': String(NOW - 2 * DAY) };
  const winObj = {};
  const docListeners = [];
  const document = { activeElement: null, addEventListener(t, f, c) { docListeners.push({ t, f, c, on: true }); }, removeEventListener(t, f) { docListeners.forEach(l => { if (l.f === f && l.t === t) l.on = false; }); } };
  const localStorage = { getItem: k => (k in store ? store[k] : null), setItem(k, v) { store[k] = String(v); } };
  const base = { React, Icon, safeCssColor: (c) => c, window: winObj, document, localStorage, setTimeout, clearTimeout, navigator: {} };
  const { useBackLayer } = loadScreen('app/ui.jsx', ['useBackLayer'], { ...base, PhoneFrame: Stub('PhoneFrame') });
  const mod = loadScreen('app/notif-popover.jsx', ['NotifPopover'], { ...base, useBackLayer, ...over });
  return { React, draw, NotifPopover: mod.NotifPopover, store, winObj, docListeners, backStack: () => winObj.__trinityBackStack || [] };
}
const items = [
  { id: 'devo:1', kind: 'devotional', group: 'St Bart', text: 'Shared a devotional · Hope', ts: NOW - 3600, devo: { id: '1', title: 'Hope' } },
  { id: 'net:1', kind: 'network', group: 'Harvest Network', text: 'Network post: the whole announcement', ts: NOW - 7200, detail: true, networkPub: 'np' },
  { id: 'bc:1', kind: 'notice', group: 'St Bart', text: 'Welcome to the church', ts: NOW - 9 * DAY, groupObj: null },
];
function open(extraCtx = {}, list = items) {
  const m = mount();
  const calls = [];
  const ctx = { notifications: list,
    // like App: markNetSeen stores the newest ts (this is what makes the page's own NEW group empty the moment it opens)
    markNetSeen() { calls.push('markNetSeen'); const top = list[0] && list[0].ts; if (top) m.store['trinityone.net-seen'] = String(top); },
    toast(t) { calls.push('toast:' + t); }, openChurchDevo(d) { calls.push('openChurchDevo:' + d.id); }, ...extraCtx };
  let closed = 0;
  const props = { ctx, onClose() { closed++; } };
  const redraw = () => m.draw(m.NotifPopover, props);
  let tree = redraw(); tree = redraw();
  return { m, calls, ctx, props, get closed() { return closed; }, get tree() { return tree; }, redraw: () => (tree = redraw()) };
}
const buttonWith = (tree, re) => find(tree, n => n.type === 'button' && texts(n).join(' ').match(re))[0];
const words = (tree) => texts(tree).join(' | ');

test('opening marks the list seen once, registers its listener and its back entry, and still shows what was NEW', () => {
  const o = open();
  assert.deepEqual(o.calls.filter(c => c === 'markNetSeen'), ['markNetSeen'], 'markNetSeen did not run exactly once on open (an effect that never ran passes a quiet harness)');
  assert.ok(o.m.docListeners.some(l => l.t === 'pointerdown' && l.c === true && l.on), 'no capture pointerdown listener on document: a press outside cannot close it');
  assert.equal(o.m.backStack().length, 1, 'no entry on the back stack: Escape and Back cannot close it');
  // App's markNetSeen has advanced net-seen past every item, yet the dropdown keeps the snapshot taken at open
  assert.ok(Number(o.m.store['trinityone.net-seen']) >= items[0].ts);
  assert.match(words(o.tree), /NEW/, 'the NEW group vanished the moment the list was marked seen (the snapshot is gone)');
  assert.match(words(o.tree), /EARLIER/);
});

test('the rows are exactly ctx.notifications, nothing else', () => {
  const o = open({ netAnnouncements: [{ id: 'x', text: 'SHOULD NOT SHOW' }], churchDevos: [{ id: 'd', title: 'SHOULD NOT SHOW' }] });
  const w = words(o.tree);
  for (const n of items) assert.ok(w.includes(n.text), 'a notification is missing: ' + n.text);
  assert.ok(!w.includes('SHOULD NOT SHOW'), 'the dropdown read a source other than ctx.notifications');
  assert.equal(find(o.tree, n => n.type === 'button' && /St Bart|Harvest/.test(texts(n).join(' '))).length, items.length, 'rows differ from ctx.notifications in count');
});

test('Mark all read toasts once, marks seen again and moves every row to EARLIER', () => {
  const o = open();
  const before = o.calls.length;
  buttonWith(o.tree, /Mark all read/).props.onClick();
  o.redraw();
  assert.deepEqual(o.calls.slice(before), ['markNetSeen', 'toast:All caught up']);
  assert.doesNotMatch(words(o.tree), /NEW/, 'a row is still NEW after Mark all read');
  assert.match(words(o.tree), /EARLIER/);
});

test('a row that goes somewhere closes the dropdown and calls the same ctx function; the dropdown does not open a detail', () => {
  const o = open();
  buttonWith(o.tree, /Hope/).props.onClick();
  o.redraw();
  assert.equal(o.closed, 1);
  assert.ok(o.calls.includes('openChurchDevo:1'));
  assert.doesNotMatch(words(o.tree), /Network announcement/);
});

test('a network row opens its full message INLINE with a Back button; the back-stack entry goes back to the list first, and only then closes', () => {
  const o = open();
  buttonWith(o.tree, /Harvest/).props.onClick();
  o.redraw();
  assert.match(words(o.tree), /Network announcement/, 'the inline detail did not open');
  assert.ok(find(o.tree, n => n.type === 'button' && n.props['data-notif-back'] !== undefined).length === 1, 'no Back button in the detail view');
  assert.doesNotMatch(words(o.tree), /NEW|EARLIER/, 'the list is still showing behind the detail');
  const entry = o.m.backStack()[o.m.backStack().length - 1];
  entry.close(); o.redraw();                                  // Escape / hardware Back, #1
  assert.equal(o.closed, 0, 'Escape in the detail view CLOSED the dropdown; it must return to the list first');
  assert.match(words(o.tree), /EARLIER/, 'Escape in the detail did not return to the list');
  o.m.backStack()[o.m.backStack().length - 1].close(); o.redraw();   // #2
  assert.equal(o.closed, 1, 'a second Escape did not close the dropdown');
});

test('the Back button in the detail view returns to the list without closing', () => {
  const o = open();
  buttonWith(o.tree, /Harvest/).props.onClick(); o.redraw();
  find(o.tree, n => n.type === 'button' && n.props['data-notif-back'] !== undefined)[0].props.onClick(); o.redraw();
  assert.equal(o.closed, 0);
  assert.match(words(o.tree), /EARLIER/);
});

test('a press outside closes it; a press on the dropdown or the bell does not', () => {
  const o = open();
  const press = o.m.docListeners.find(l => l.t === 'pointerdown' && l.on).f;
  press({ target: { closest: (sel) => (sel === '[data-notif-pop]' ? {} : null) } });   // on the panel or on the bell (both carry the attribute)
  assert.equal(o.closed, 0, 'a press INSIDE closed it');
  press({ target: { closest: () => null } });
  assert.equal(o.closed, 1, 'a press OUTSIDE did not close it');
});

test('with no notifications it says so, and offers no Mark all read', () => {
  const o = open({}, []);
  assert.match(words(o.tree), /all caught up/i);
  assert.equal(buttonWith(o.tree, /Mark all read/), undefined);
});

test('focus moving outside the dropdown and the bell closes it; focus on either does not (the bell is a SIBLING, so a blur handler on the box could not see it)', () => {
  const o = open();
  const focusin = o.m.docListeners.find(l => l.t === 'focusin' && l.on);
  assert.ok(focusin && focusin.c === true, 'no capture focusin listener on document');
  focusin.f({ target: { closest: (sel) => (sel === '[data-notif-pop]' ? {} : null) } });
  assert.equal(o.closed, 0, 'focus INSIDE (or on the bell) closed it');
  focusin.f({ target: { closest: () => null } });
  assert.equal(o.closed, 1, 'focus OUTSIDE did not close it');
});

// THE SHIPPED TodayScreen, not the component alone: loadScreen prepends notif-popover.jsx into it BECAUSE it mentions NotifPopover (so this also
// proves the prepend fires in a Today loader), and the bell is what opens the dropdown on a computer and the page on a phone.
const bellOf = (tree) => find(tree, n => n.type === 'button' && n.props && n.props['aria-label'] === 'Notifications')[0];
test('Today on a computer: the bell opens the dropdown (the component is rendered by the shipped screen); on a phone it is still ctx.openNotifications and renders none', () => {
  const D = mountToday({ desktop: true, width: 1440 });
  assert.equal(find(D.tree, n => n.props && n.props['data-notif-pop'] === 'panel').length, 0, 'the dropdown is open before the bell was pressed');
  const b = bellOf(D.tree);
  assert.equal(b.props['aria-haspopup'], 'dialog');
  assert.notEqual(b.props.onClick, D.ctx.openNotifications, 'the desktop bell is the full-screen opener');
  b.props.onClick(); D.redraw();
  assert.equal(find(D.tree, n => n.props && n.props['data-notif-pop'] === 'panel').length, 1, 'pressing the desktop bell did not render the dropdown');
  assert.equal(bellOf(D.tree).props['aria-expanded'], true);
  const P = mountToday({ desktop: false, width: 390 });
  const pb = bellOf(P.tree);
  assert.equal(pb.props.onClick, P.ctx.openNotifications, 'the phone bell is not ctx.openNotifications');
  assert.ok(!('aria-haspopup' in pb.props) && !('aria-expanded' in pb.props) && !('data-notif-pop' in pb.props), 'the phone bell carries the dropdown\'s attributes');
});
