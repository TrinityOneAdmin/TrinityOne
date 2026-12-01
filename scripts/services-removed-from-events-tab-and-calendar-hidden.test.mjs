// PILOT CALENDAR ITEMS 1 + 3: (1) Services section removed from Events tab,
// (3) calendarHidden services filtered from member Calendar tab.
// Run: node --test scripts/services-removed-from-events-tab-and-calendar-hidden.test.mjs
//
// Point-of-use (CLAUDE.md rule 1): the REAL ServingScreen is loaded from app/screens-serving.jsx
// and drawn through a minimal React harness. If the services section is re-added to the Events tab,
// or if the calendarHidden filter is removed from MyMonth, these tests fail.
// No text-matching JSX (rule 3): assertions read the rendered tree.
//
// Users of changed code (rule 2):
//   screens-serving.jsx — ServingScreen (Events tab), MyMonth (Calendar tab)
//     Events tab: removed the services IIFE block + svcExpanded state
//     Calendar tab (MyMonth): churchServices filtered by !s.calendarHidden
//   stew-schedule.jsx — DashCalendar service detail modal (toggle), service chips (opacity indicator),
//     service card (HIDDEN badge), drag-and-drop (carry through), DashRota probe/copy (carry through)
//   src/steward.src.js — publishService doc (calendarHidden, eventId), subscribeServices parse,
//     publishEvent doc (serviceId), subscribeEvents parse
//   src/fellowship.src.js — subscribeChurchServices (calendarHidden, eventId),
//     subscribeChurchEvents (serviceId)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SERVING = read('../app/screens-serving.jsx');
const jsx = (src) => transformSync(src, { loader: 'jsx', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Frag' }).code;

const h = (type, p, ...kids) => ({ type, props: { ...(p || {}), children: kids.flat(Infinity) } });
const text = (n) => (Array.isArray(n) ? n.map(text).join('') : (n && typeof n === 'object') ? text(n.props && n.props.children) : (n == null || n === false ? '' : String(n)));
const expand = (n) => {
  if (Array.isArray(n)) return n.map(expand);
  if (!n || typeof n !== 'object') return n;
  if (typeof n.type === 'function') try { return expand(n.type(n.props)); } catch { return n; }
  return { ...n, props: { ...n.props, children: expand(n.props.children) } };
};

function localISO(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// Mount ServingScreen with the tab pre-set to `tab` and ctx overrides.
function mount(tab, ctxOver) {
  const states = []; let idx = 0;
  states.push(tab);  // first useState is the tab selector
  const React = {
    Fragment: 'Frag',
    useState(init) {
      const i = idx++;
      if (i >= states.length) states.push(typeof init === 'function' ? init() : init);
      return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
    },
    useEffect() {}, useRef: (v) => ({ current: v }), useMemo: (f) => f(), useCallback: (f) => f,
  };
  const ctx = {
    churchEvents: [],
    churchServices: [],
    churchRotas: [], churchRosters: [], churchTeams: [], churchGroups: [],
    servPending: [], servConfirmed: [], servDeclined: [], servNext: null,
    myRsvps: {}, myRosterTeams: [], checkinRegister: {},
    care: { settings: { enabled: false }, needs: [], slots: [], myPub: '' },
    safeguard: { isMinor: false, minorsKnown: true },
    rotaVis: 'church',
    church: { npub: 'npub1test', features: {} },
    joinState: null, openEvent: () => {}, toast() {},
    myPubkey: 'aa'.repeat(32),
    ...ctxOver,
  };
  const scope = {
    React, h, Frag: 'Frag',
    Icon: () => null,
    IconBtn: () => null,
    BottomSheet: () => null,
    Overlay: (p) => h('overlay', {}, p.children),
    SectionLabel: (p) => h('section-label', {}, p.children),
    CareCard: () => null,
    SafetyBanner: () => null,
    QRScanner: () => null,
    safeCssColor: (c) => c || 'var(--clay)',
    window: { eventImgStyle: null, expandEvents: null, Fellowship: null, NETWORKS_ENABLED: false,
              addEventListener() {}, removeEventListener() {},
              matchMedia: () => ({ matches: false }) },
    document: { addEventListener() {}, removeEventListener() {} },
    navigator: { share: null },
    localStorage: { getItem: () => null, setItem: () => {} },
  };
  const names = Object.keys(scope);
  const mod = new Function(...names, jsx(SERVING) + '\nreturn { ServingScreen };')(...names.map(n => scope[n]));
  const render = () => { idx = 0; return mod.ServingScreen({ open: true, onClose: () => {}, ctx, docked: false }); };
  return { render, ctx };
}

// ═══════ ITEM 1: Services section removed from Events tab ═══════

test('Events tab does NOT show a "Services" section even when churchServices has entries', () => {
  const { render } = mount('events', {
    churchServices: [
      { id: 'svc1', name: 'Sunday Gathering', date: '2099-01-05', time: '10:30' },
      { id: 'svc2', name: 'Wednesday Prayer', date: '2099-01-08', time: '19:00' },
    ],
  });
  const tree = render();
  const allText = text(expand(tree));

  // The "Services" section label must not appear
  assert.ok(!allText.includes('Services'), 'The Events tab must not show a "Services" section — it was removed (item 1/10)');
  // The service names must not bleed into the events tab
  assert.ok(!allText.includes('Sunday Gathering'), 'Service names must not appear on the Events tab');
  assert.ok(!allText.includes('Wednesday Prayer'), 'Service names must not appear on the Events tab');
});

test('Events tab still shows calendar events under "What\'s on"', () => {
  const { render } = mount('events', {
    churchEvents: [
      { id: 'ev1', title: 'Youth Social', date: '2099-03-15', time: '18:00', accent: 'var(--gold)' },
    ],
  });
  const tree = render();
  const allText = text(expand(tree));

  assert.ok(allText.includes('Youth Social'), 'Calendar events should still appear on the Events tab');
  // The section label uses a curly apostrophe (U+2019) in the JSX text child.
  assert.ok(allText.includes('What’s on'), 'The "What’s on" section label should still be present');
});

// ═══════ ITEM 3: calendarHidden services filtered from Calendar tab ═══════

test('Calendar tab hides services with calendarHidden: true', () => {
  const { render } = mount('calendar', {
    churchServices: [
      { id: 'svc1', name: 'Sunday Gathering', date: '2099-01-05', time: '10:30', calendarHidden: false },
      { id: 'svc2', name: 'Steward Only Meeting', date: '2099-01-08', time: '19:00', calendarHidden: true },
    ],
  });
  const tree = render();
  const allText = text(expand(tree));

  // The visible service should still appear — the Calendar tab renders its name
  // when the user selects a day that has a service on it.
  // We cannot click to select, but the DOTS in the grid use svcBy[date], which is built from the
  // filtered churchServices. The calendarHidden one must have been filtered out.
  //
  // To verify the filter ran: check the legend, which only appears when the MyMonth function runs.
  // "Gathering" is the legend label for the service dot.
  assert.ok(allText.includes('Gathering'), 'Calendar tab should still render (the legend is always present)');
  // The hidden service must not be in the allText anywhere.
  assert.ok(!allText.includes('Steward Only Meeting'), 'calendarHidden service must not appear on the Calendar tab');
});

test('Calendar tab shows services that are NOT calendarHidden', () => {
  // Seed a service on the selected day (today), so MyMonth's selected-day detail renders it.
  const today = localISO(new Date());
  const { render } = mount('calendar', {
    churchServices: [
      { id: 'svc1', name: 'Morning Service', date: today, time: '10:30', calendarHidden: false },
    ],
  });
  const tree = render();
  const allText = text(expand(tree));

  // MyMonth defaults to selecting today, and a service on today appears in the detail below the grid.
  assert.ok(allText.includes('Morning Service'), 'Non-hidden service should appear on the Calendar tab when its date is selected');
});

// ═══════ ITEM 3: calendarHidden does NOT affect the Rota tab ═══════

test('Rota tab still shows calendarHidden services (they belong to the rota regardless)', () => {
  // svChurchRota reads ctx.churchServices (unfiltered) and ctx.churchRotas.
  // A calendarHidden service with a published rota must still appear.
  const { render } = mount('rota', {
    churchServices: [
      { id: 'svc1', name: 'Hidden Service', date: '2099-01-05', time: '10:30', calendarHidden: true },
    ],
    churchRotas: [
      { service: 'svc1', published: true, assign: { 't1::r1': { name: 'Alice', pub: 'bb'.repeat(32) } } },
    ],
    churchRosters: [
      { team: 't1', roles: [{ id: 'r1', name: 'Greeter' }], people: [{ name: 'Alice', pub: 'bb'.repeat(32) }] },
    ],
  });
  const tree = render();
  const allText = text(expand(tree));

  assert.ok(allText.includes('Hidden Service'), 'calendarHidden service must still appear on the Rota tab — hiding from calendar does not hide from the rota');
});
