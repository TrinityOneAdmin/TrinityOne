// A RECURRING EVENT WHOSE OCCURRENCES ARE MONTHS AHEAD STILL SHOWS ON THE STEWARD CALENDAR WHEN YOU PAGE TO
// ITS MONTH. Run: node --test scripts/far-month-recurring-event-shows-on-steward-calendar.test.mjs
//
// THE BUG (pilot, 2026-12): DashCalendar expanded recurring events over a FIXED 120-day window from "today"
// (stew-schedule.jsx), but the grid lets you page to any month. So a weekly series anchored ~4+ months out
// (a pilot church's April weekly, created in December — ~121 days) never generated for the grid even when the
// steward navigated to its month, while the member app (180 days) and ONE-OFF events (kept regardless by
// expandEvents) both showed it — so the steward made duplicates thinking it had failed. The fix makes
// DashCalendar expand for the MONTH BEING SHOWN via window.calMonthWindow(view) (app/recur.jsx).
//
// POINT OF USE (CLAUDE.md rule 1) + NO TEXT-MATCHING JSX (rule 3): app/stew-schedule.jsx ships UNBUNDLED, so a
// `false &&` would leave a condition's words in place and a grep would still pass. This builds the REAL
// DashCalendar out of app/stew-schedule.jsx, wires it to the REAL window.expandEvents + window.calMonthWindow
// lifted from app/recur.jsx (the existing calendar harnesses stub expandEvents to identity — those do NOT
// exercise the window), RENDERS it, PAGES the real "next month" button to the far month, and asserts the
// recurring chip is on the day. It fails if the window reverts to a fixed horizon from today.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SCHED = read('../app/stew-schedule.jsx');
const RECUR = read('../app/recur.jsx');
const jsx = (src) => transformSync(src, { loader: 'jsx', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Frag' }).code;
const pad = (n) => String(n).padStart(2, '0');

// The REAL engine out of app/recur.jsx (real Date — it only does date math on the strings it is handed).
function realRecur() {
  const win = {};
  new Function('window', jsx(RECUR))(win);
  assert.equal(typeof win.expandEvents, 'function', 'app/recur.jsx did not define expandEvents — re-anchor');
  assert.equal(typeof win.calMonthWindow, 'function', 'app/recur.jsx did not define calMonthWindow — the fix is missing');
  return win;
}

// Pin "today" to 2027-01-15 so the viewed month (June 2027, 5 pages forward) sits ~138 days out — comfortably
// BEYOND the old 120-day horizon, making the test deterministic regardless of the wall clock. FakeDate is the
// REAL Date for every call WITH arguments (so all the calendar's date math is real); only `new Date()` /
// Date.now() are pinned. Only app/stew-schedule.jsx sees FakeDate; recur.jsx keeps the real Date.
const FIXED_TODAY = '2027-01-15T12:00:00';
class FakeDate extends Date {
  constructor(...a) { if (a.length === 0) super(FIXED_TODAY); else super(...a); }
  static now() { return new Date(FIXED_TODAY).getTime(); }
}

function buildSched({ events = [], services = [] } = {}) {
  const recur = realRecur();
  const states = []; let idx = 0;
  const React = {
    useState(init) { const i = idx++; if (states.length <= i) states.push(typeof init === 'function' ? init() : init); return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v; }]; },
    useEffect() {}, useRef: (v) => ({ current: v === undefined ? null : v }), useMemo: (f) => f(), useCallback: (f) => f, Fragment: 'Frag',
  };
  const h = (type, p, ...kids) => ({ type, props: { ...(p || {}), children: kids.flat() } });
  const nil = () => [];
  const window = {
    expandEvents: recur.expandEvents, calMonthWindow: recur.calMonthWindow, eventImgStyle: () => ({}),
    Steward: { publishEvent() {}, publishService() {} },
    useStewardServices: () => services, useStewardEvents: () => events, useStewardRotas: nil,
    useStewardRosters: nil, useStewardGroups: nil, useStewardRsvps: () => ({}),
    useStewardMembers: nil, useStewardBlocked: nil, useStewardRequests: nil, useStewardRequestReplies: nil,
    useStewardBookings: nil, useStewardRooms: nil, useStewardRunsheets: nil, confirm: () => true,
  };
  const scope = {
    React, h, Frag: 'Frag', window, Date: FakeDate, Icon: () => null, CustomEvent: class {}, confirm: () => true,
    SkConfirm: () => null, useStewDialog: () => ({ current: null }), todayISO: () => '2027-01-15',
    document: { createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,AAAA' }) },
    Image: class { set src(v) {} }, FileReader: class { readAsDataURL() {} },
  };
  const names = Object.keys(scope);
  const mod = new Function(...names, jsx(SCHED) + '\nreturn { DashCalendar };')(...names.map(n => scope[n]));
  return { mod, reset: () => { idx = 0; } };
}

const flat = (n, out = []) => { if (!n || typeof n !== 'object') return out; if (Array.isArray(n)) { n.forEach(x => flat(x, out)); return out; } out.push(n); flat(n.props && n.props.children, out); return out; };
const label = (x) => { if (x == null) return ''; if (typeof x === 'string' || typeof x === 'number') return String(x); if (Array.isArray(x)) return x.map(label).join(''); return x.props ? label(x.props.children) : ''; };
function cellFor(nodes, key, Y, M) {
  for (const n of nodes) {
    if (n.type !== 'button' || !n.props || typeof n.props.onDrop !== 'function') continue;
    const dayDiv = (n.props.children || [])[0];
    const d = dayDiv && dayDiv.props && (dayDiv.props.children || [])[0];
    if (typeof d === 'number' && `${Y}-${pad(M + 1)}-${pad(d)}` === key) return n;
  }
  return null;
}
const chipIn = (cell, name) => cell && flat(cell).find(n => n && n.type === 'div' && n.props && n.props.draggable && label(n).includes(name));

// Render, then click the real "Next month" button `n` times, re-rendering between clicks (states persist).
function renderPagedForward(n, fixture) {
  const { mod, reset } = buildSched(fixture);
  reset(); let nodes = flat(mod.DashCalendar());
  for (let k = 0; k < n; k++) {
    const next = nodes.find(x => x.type === 'button' && x.props && x.props.title === 'Next month');
    assert.ok(next, 'the calendar has no "Next month" control — re-anchor');
    next.props.onClick();
    reset(); nodes = flat(mod.DashCalendar());
  }
  return nodes;
}

test('a WEEKLY series months past the old 120-day horizon shows when you page to its month', () => {
  // Jan 2027 -> +5 months = June 2027; 2027-06-02 is ~138 days after the pinned today (beyond the old window).
  const ev = { id: 'ev1', title: 'Prayer Meeting', time: '19:00', recur: 'weekly', date: '2027-06-02' };
  const nodes = renderPagedForward(5, { events: [ev] });
  const cell = cellFor(nodes, '2027-06-02', 2027, 5);
  assert.ok(cell, 'June 2027 did not render a day cell for the 2nd — navigation/grid re-anchor');
  assert.ok(chipIn(cell, 'Prayer Meeting'),
    'the recurring event is MISSING from the steward calendar in its own month — the expansion window is still a fixed horizon from today, not the viewed month');
  // and a later occurrence in the same month is there too (it really expanded the series, not one stray date)
  assert.ok(chipIn(cellFor(nodes, '2027-06-09', 2027, 5), 'Prayer Meeting'), 'only the first occurrence showed — the series did not expand across the month');
});

test('a ONE-OFF event in the same far month also shows (it always did — this is the asymmetry that misled the steward)', () => {
  const ev = { id: 'o1', title: 'Summer Fete', time: '12:00', recur: '', date: '2027-06-02' };
  const nodes = renderPagedForward(5, { events: [ev] });
  assert.ok(chipIn(cellFor(nodes, '2027-06-02', 2027, 5), 'Summer Fete'),
    'a one-off far-month event vanished — that would be a regression beyond the recurring-window bug');
});

test('a near-term WEEKLY series in the opening month still shows (no regression for the common case)', () => {
  const ev = { id: 'ev2', title: 'Bible Study', time: '19:00', recur: 'weekly', date: '2027-01-20' };
  const { mod, reset } = buildSched({ events: [ev] });   // opening view = Jan 2027 (pinned today)
  reset(); const nodes = flat(mod.DashCalendar());
  assert.ok(chipIn(cellFor(nodes, '2027-01-20', 2027, 0), 'Bible Study'),
    'a current-month weekly series no longer shows — the fix broke the common case');
});

test('ENGINE contrast: calMonthWindow recovers a far occurrence the old fixed window dropped', () => {
  const { expandEvents, calMonthWindow } = realRecur();
  const weekly = { id: 'w', recur: 'weekly', date: '2027-06-02', title: 'Prayer', time: '19:00' };
  // The viewed-month window the fix uses for June 2027:
  const w = calMonthWindow({ y: 2027, m: 5 });
  assert.deepEqual(w, { fromISO: '2027-06-01', days: 31 }, 'calMonthWindow did not return the whole June window');
  const kept = expandEvents([weekly], w.fromISO, w.days).filter(o => (o.date || '').startsWith('2027-06'));
  assert.ok(kept.length >= 4, 'the per-month window did not expand the June occurrences: ' + kept.length);
  // The OLD window (today-7, 120 days from the pinned 2027-01-15) reaches only ~2027-05-14, so June is dropped:
  const old = expandEvents([weekly], '2027-01-08', 120).filter(o => (o.date || '').startsWith('2027-06'));
  assert.equal(old.length, 0, 'the old fixed 120-day window should NOT reach June — the contrast that proves the bug is gone');
});
