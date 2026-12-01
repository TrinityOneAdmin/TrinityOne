// PILOT CALENDAR ITEM 2/11: "Also add to the rota" checkbox on event creation.
// Run: node --test scripts/event-also-creates-rota-service.test.mjs
//
// Point-of-use (CLAUDE.md rule 1): the REAL SchEventModal is loaded from app/stew-schedule.jsx
// and driven through a minimal React harness. If the checkbox or the publishService call is
// removed, these tests fail.
// No text-matching JSX (rule 3): assertions check the rendered tree for the control, and check
// that publishService was called with the correct arguments.
//
// Users of changed code (rule 2):
//   app/stew-schedule.jsx — SchEventModal (alsoRota state, save function, checkbox UI)
//   src/steward.src.js — publishService doc (eventId field), publishEvent doc (serviceId field)
//   src/fellowship.src.js — subscribeChurchServices (eventId), subscribeChurchEvents (serviceId)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SCHEDULE = read('../app/stew-schedule.jsx');
const jsx = (src) => transformSync(src, { loader: 'jsx', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Frag' }).code;

const h = (type, p, ...kids) => ({ type, props: { ...(p || {}), children: kids.flat(Infinity) } });
const text = (n) => (Array.isArray(n) ? n.map(text).join('') : (n && typeof n === 'object') ? text(n.props && n.props.children) : (n == null || n === false ? '' : String(n)));
const nodes = (n) => {
  if (!n || typeof n !== 'object') return [];
  const out = [n];
  const kids = Array.isArray(n) ? n : (n.props && n.props.children ? (Array.isArray(n.props.children) ? n.props.children : [n.props.children]) : []);
  for (const c of kids) out.push(...nodes(c));
  return out;
};
const expand = (n) => {
  if (Array.isArray(n)) return n.map(expand);
  if (!n || typeof n !== 'object') return n;
  if (typeof n.type === 'function') try { return expand(n.type(n.props)); } catch { return n; }
  return { ...n, props: { ...n.props, children: expand(n.props.children) } };
};

function mountEventModal() {
  const states = []; let idx = 0;
  const React = {
    Fragment: 'Frag',
    useState(init) {
      const i = idx++;
      if (i >= states.length) states.push(typeof init === 'function' ? init() : init);
      return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
    },
    useEffect() {}, useRef: (v) => ({ current: v }),
    useMemo: (f) => f(), useCallback: (f) => f,
  };

  const publishedEvents = [];
  const publishedServices = [];

  const window = {
    Steward: {
      publishEvent: async (ev) => {
        const id = 'evt-' + publishedEvents.length;
        const result = { id, ...ev };
        publishedEvents.push(result);
        return result;
      },
      publishService: async (svc) => {
        const id = 'svc-' + publishedServices.length;
        const result = { id, ...svc };
        publishedServices.push(result);
        return result;
      },
      isDelegated: () => false,
      setWebsiteHeld: async () => true,
      setWebsiteShown: async () => true,
      ownedNetworks: () => [],
      nameKeyReady: () => true,
    },
    useStewardGroups: () => [],
    useStewardEvents: () => [],
    NETWORKS_ENABLED: false,
    addEventListener() {}, removeEventListener() {},
    dispatchEvent() {},
    matchMedia: () => ({ matches: false }),
    expandEvents: null,
  };

  // The file declares its own consts (SCH_MAX_DATE, etc.) so we must NOT pass them as
  // function parameters — that would redeclare them. Only pass globals the file reads
  // from outside but does not define itself.
  const scope = {
    React, h, Frag: 'Frag',
    Icon: () => null,
    window,
    document: { addEventListener() {}, removeEventListener() {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    navigator: {},
    // Components the file calls but does not define
    useStewDialog: () => ({ current: null }),
    useStewNarrow: () => false,
    groupIcon: () => 'chat',
    safeCssColor: (c) => c || 'var(--clay)',
  };

  const names = Object.keys(scope);
  const code = jsx(SCHEDULE);
  const mod = new Function(...names, code + '\nreturn { SchEventModal };')(...names.map(n => scope[n]));

  const render = () => { idx = 0; return mod.SchEventModal({ day: '2099-06-15', onClose: () => {} }); };

  return { render, states, publishedEvents, publishedServices };
}

test('SchEventModal shows "Also add to the rota" checkbox', () => {
  const { render } = mountEventModal();
  const tree = render();
  const allText = text(expand(tree));

  assert.ok(allText.includes('Also add to the rota'), 'The "Also add to the rota" checkbox must be present on the event creation dialog');
});

test('SchEventModal with alsoRota creates a service after creating an event', async () => {
  const { render, states, publishedEvents, publishedServices } = mountEventModal();

  // First render to initialise states
  render();

  // Set title (state 0) and alsoRota (state 17)
  states[0] = 'Prayer Evening';
  states[17] = true;

  // Re-render to pick up states, then find the save button
  const tree = render();
  const allNodes = nodes(expand(tree));
  const addBtn = allNodes.find(n => n && n.type === 'button' && n.props && n.props.onClick && text(n).includes('Add event'));

  assert.ok(addBtn, 'The "Add event" button must exist');

  // Call save
  await addBtn.props.onClick();

  // Check that publishEvent was called
  assert.ok(publishedEvents.length >= 1, 'publishEvent must have been called at least once');
  assert.strictEqual(publishedEvents[0].title, 'Prayer Evening', 'Event title should match');

  // Check that publishService was also called (the rota service)
  assert.ok(publishedServices.length >= 1, 'publishService must have been called (alsoRota was true)');
  assert.strictEqual(publishedServices[0].name, 'Prayer Evening', 'Service name should match the event title');
  assert.strictEqual(publishedServices[0].date, '2099-06-15', 'Service date should match the event date');
  assert.strictEqual(publishedServices[0].eventId, publishedEvents[0].id, 'Service must carry eventId linking to the event');
});

test('SchEventModal WITHOUT alsoRota does NOT create a service', async () => {
  const { render, states, publishedEvents, publishedServices } = mountEventModal();

  render();
  states[0] = 'Quiz Night';
  // alsoRota (state 17) defaults to false — do NOT set it

  const tree = render();
  const allNodes = nodes(expand(tree));
  const addBtn = allNodes.find(n => n && n.type === 'button' && n.props && n.props.onClick && text(n).includes('Add event'));

  await addBtn.props.onClick();

  assert.ok(publishedEvents.length >= 1, 'publishEvent must have been called');
  assert.strictEqual(publishedServices.length, 0, 'publishService must NOT be called when alsoRota is false');
});
