// ROTA CARDS COLLAPSE; THE FIRST IS OPEN (owner 2026-12-07). Member Rota tab, services only.
//   Run: node --test scripts/the-rota-cards-collapse-and-the-first-is-open.test.mjs
// POINT OF USE: the REAL ServingScreen rendering servingTab:'rota'. Rule 3: no app/*.jsx text matching; every claim is about a rendered tree.
// miniReact: setters do not re-render, and effects fire AFTER a draw — so every state change needs a FOLLOWING draw before reading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find } from './render-jsx-screen.mjs';

const ME = 'a'.repeat(64), ANNA = 'b'.repeat(64), BEA = 'c'.repeat(64), CAL = 'd'.repeat(64), CHURCH = 'e'.repeat(64);
const words = (t) => texts(t).join(' | ');
const toggles = (t) => find(t, n => n.type === 'button' && n.props && n.props['aria-expanded'] !== undefined);
const expanded = (t) => toggles(t).map(b => b.props['aria-expanded']);

function rota({ services, rotas, rosters }) {
  const { React, draw } = miniReact();
  const Stub = (n) => () => React.createElement('i', { 'data-stub': n });
  const g = { React, window: { Fellowship: { myPubkey: ME }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, innerWidth: 390, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
    document: { addEventListener() {}, removeEventListener() {}, createElement: () => ({ style: {}, appendChild() {}, remove() {}, click() {} }), body: { appendChild() {}, removeChild() {} } },
    navigator: { userAgent: '' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {}, console,
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }), IconBtn: Stub('IconBtn'), UserAvatar: Stub('UserAvatar'), ChurchBadge: Stub('ChurchBadge'),
    Overlay: ({ open, children }) => (open === false ? null : children), BottomSheet: ({ open, children }) => (open ? children : null), safeCssColor: (c) => c, lsGet: (_k, d) => d, lsSet: () => {}, todayISO: () => '2026-11-26',
    Math, Date, JSON, Set, Map, Number, String, Array, Promise, Object, isNaN, Boolean, parseInt, parseFloat,
    SectionLabel: ({ children }) => React.createElement('h2', {}, children), CareCard: () => null, SafetyBanner: () => null };
  const mod = loadScreen('app/screens-serving.jsx', ['ServingScreen'], g);
  const ctx = { church: { name: 'St Bride', id: CHURCH, npub: CHURCH }, myPubkey: ME, openMember() {}, rotaVis: 'church', toast() {}, servingTab: 'rota',
    checkinRegister: { cleared: false, lapsed: false, notYet: false, withdrawn: false, from: null, until: null, lifetime: '', sessions: [], keysHeld: 0, unreadable: 0, foreign: 0, settled: true },
    churchRosters: rosters, churchEvents: [], churchServices: services, churchRotas: rotas, churchTeams: [], servPending: [], servConfirmed: [], servDeclined: [], myRsvps: {},
    care: { settings: { enabled: false }, needs: [], slots: [], myPub: ME }, myChildren: { children: [], askAtDesk: 0, settled: true },
    openHelp() {}, respondServing: async () => true, checkinAdd: async () => ({ ok: true }), checkinRelease: async () => ({ ok: true }) };
  const props = (open = true) => ({ open, onClose() {}, ctx });
  // two draws: the first queues the open effect (tab reset), the second shows what it settled on
  const settle = (open = true) => { draw(mod.ServingScreen, props(open)); return draw(mod.ServingScreen, props(open)); };
  const redraw = () => draw(mod.ServingScreen, props(true));
  return { settle, redraw, draw, mod, props };
}

const ROSTERS = [{ team: 't1', roles: [{ id: 'r1', name: 'Greeter' }], people: [{ pub: ANNA, name: 'Anna Alder' }, { pub: BEA, name: 'Bea Birch' }, { pub: CAL, name: 'Cal Cedar' }, { pub: ME, name: 'Me' }] }];
const asg = (pub, name) => ({ 't1::r1': { name, pub } });
const SVCS = [{ id: 's1', name: 'Sunday AM', date: '2099-01-03', time: '10:00' }, { id: 's2', name: 'Evening Prayer', date: '2099-01-10', time: '18:00' }, { id: 's3', name: 'Carols', date: '2099-01-17', time: '17:00' }];
const ROTAS = [{ service: 's1', published: true, assign: asg(ANNA, 'Anna Alder') }, { service: 's2', published: true, assign: asg(BEA, 'Bea Birch') }, { service: 's3', published: true, assign: asg(CAL, 'Cal Cedar') }];
const three = (over = {}) => rota({ services: SVCS, rotas: ROTAS, rosters: ROSTERS, ...over });

test('by default the FIRST card is open and the rest are collapsed to their headers', () => {
  const t = three().settle();
  assert.deepEqual(expanded(t), [true, false, false]);
  const w = words(t);
  assert.match(w, /Anna Alder/); assert.doesNotMatch(w, /Bea Birch|Cal Cedar/);
  for (const h of ['Sunday AM', 'Evening Prayer', 'Carols']) assert.ok(w.includes(h), 'header gone: ' + h);
  assert.equal((w.match(/ serving/g) || []).length >= 3, true, 'the "N serving" summary must stay on a collapsed card');
});

test('tapping the 2nd header opens it and leaves the others alone', () => {
  const r = three(); let t = r.settle();
  toggles(t)[1].props.onClick(); t = r.redraw();
  assert.deepEqual(expanded(t), [true, true, false]);
  assert.match(words(t), /Bea Birch/); assert.doesNotMatch(words(t), /Cal Cedar/);
});

test('the first card has no special status: it collapses and re-opens too', () => {
  const r = three(); let t = r.settle();
  toggles(t)[0].props.onClick(); t = r.redraw();
  assert.deepEqual(expanded(t), [false, false, false]);
  assert.doesNotMatch(words(t), /Anna Alder/); assert.match(words(t), /Sunday AM/);
  toggles(t)[0].props.onClick(); t = r.redraw();
  assert.match(words(t), /Anna Alder/);
});

test('a single service is still collapsible, and open by default', () => {
  const r = rota({ services: [SVCS[0]], rotas: [ROTAS[0]], rosters: ROSTERS }); let t = r.settle();
  assert.deepEqual(expanded(t), [true]); assert.match(words(t), /Anna Alder/);
  toggles(t)[0].props.onClick(); t = r.redraw();
  assert.deepEqual(expanded(t), [false]); assert.doesNotMatch(words(t), /Anna Alder/);
});

test('a collapsed card still shows "You’re on" and keeps its clay border; opening the overlay again resets the choices', () => {
  const rotas = [ROTAS[0], { service: 's2', published: true, assign: { 't1::r1': { name: 'Me', pub: ME } } }, ROTAS[2]];
  const r = three({ rotas }); let t = r.settle();
  assert.deepEqual(expanded(t), [true, false, false]);
  assert.match(words(t), /You.re on/, 'the pill must show while the card is collapsed');
  const mineCard = find(t, n => n.type === 'div' && n.props && n.props.style && /clay/.test(String(n.props.style.border || '')) && toggles(n).length === 1);
  assert.ok(mineCard.length >= 1, 'the clay border on the member’s own card is gone');
  toggles(t)[1].props.onClick(); r.redraw();           // open card 2
  toggles(r.redraw())[0].props.onClick(); r.redraw();  // close card 1
  r.draw(r.mod.ServingScreen, r.props(false));         // overlay closes…
  r.draw(r.mod.ServingScreen, r.props(true));          // …reopens: this draw queues the reset effect…
  t = r.draw(r.mod.ServingScreen, r.props(true));      // …this one shows it
  assert.deepEqual(expanded(t), [true, false, false], 'choices must reset each time the overlay opens');
});
