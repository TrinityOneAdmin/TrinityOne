// The church's own pubkey must never appear as a member row in the Members list.
// Run: node --test scripts/the-church-is-not-in-its-own-members-list.test.mjs
//
// Pilot 2026-12-01: the church entity itself showed as a regular member entry — once in the
// console's DashMembers, once in the member app's PeopleScreen. The event handlers
// (subscribeMembers, _memHubOpen) filter e.pubkey === cp, but localStorage can carry the church
// key from before those filters existed, and neither the emit functions nor the display layer
// filtered it.
//
// Fixed at the emit level in both engines and defense-in-depth at the display level in
// DashMembers. This test renders the REAL DashMembers body and asserts the church's pubkey
// does not appear as a member row (rule 1: point of USE, not point of change).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { find } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const compile = (rel) => execFileSync(join(ROOT, 'node_modules/.bin/esbuild'),
  [join(ROOT, rel), '--jsx=transform', '--log-level=error'], { encoding: 'utf8', maxBuffer: 1 << 26 });

const CHURCH_PUB = 'aaaa000000000000000000000000000000000000000000000000000000000001';

let JS = null;
const React = {
  useState: (i) => [typeof i === 'function' ? i() : i, () => {}],
  useEffect: () => {}, useLayoutEffect: () => {}, useRef: (i) => ({ current: i === undefined ? null : i }),
  useMemo: (f) => f(), useCallback: (f) => f, useContext: () => null,
  createElement: (type, props, ...kids) => ({ type, props: props || {}, kids: kids.flat(Infinity) }),
  Fragment: 'Fragment',
};
const H = (v) => () => v;
function renderDashMembers({ members, churchPub }) {
  JS = JS || compile('app/stew-data.jsx') + '\n' + compile('app/stew-dashboard.jsx');
  const cp = churchPub || CHURCH_PUB;
  const win = {
    innerWidth: 1200, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    localStorage: { getItem() { return ''; }, setItem() {} },
    rosterReadyFrom: () => true,
    useStewardMembers: H(members), useStewardAdmitted: H(members.map(m => m.pubkey)),
    useStewardBlocked: H([]), useStewardJoinPolicy: H(false),
    useStewardGroups: H([]), useStewardRosters: H([]), useStewardRotas: H([]), useStewardServices: H([]),
    useStewardStewards: H([]), useStewardChurch: H({ name: 'Test Church', features: {} }),
    useStewardGuardians: H({ links: {}, closed: {} }),
    useStewardGuardianRequests: H([]), useStewardSafeguard: H({ approved: [], expiry: {}, loaded: false }),
    useStewardCheckinPermissions: H({}), useMealsSettings: H({ enabled: false }), useStewardConn: H(0),
    useStewardIdv: H(0), useStewardDirectory: H({}), usePendingStewards: H([]),
    useStewardStats: H({}), useStewardActivity: H([]), useStewardRelays: H([]),
    Steward: { actingChurch: '', churchPub: cp, activePub: cp, myStewardCaps: () => null,
               blockedHere: () => [], isDelegated: () => false, isOrWasSteward: () => false },
  };
  const w = new Proxy(win, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' && /^use[A-Z]/.test(k) ? () => [] : undefined)) });
  const g = { React, window: w, CustomEvent: function (t, d) { this.type = t; this.detail = (d || {}).detail; },
    Icon: () => null, DismissibleNote: () => null, StewHelpLink: () => null, localStorage: win.localStorage,
    location: { search: '', hash: '', href: '', hostname: 'x' }, useStewDialog: () => ({ current: null }),
    setTimeout, clearTimeout, navigator: { onLine: true },
    document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible', querySelector: () => null, body: {} } };
  const names = Object.keys(g);
  const mod = new Function(...names, JS + '\nreturn { DashMembers };')(...names.map(k => g[k]));
  return mod.DashMembers({ dmConvos: [] });
}

const M = (pk, name) => ({
  pubkey: pk, npub: 'npub1' + pk.slice(0, 20), name: name || '', picture: '',
  count: 1, lastTs: Math.floor(Date.now() / 1000), firstTs: 0, joined: Math.floor(Date.now() / 1000) - 86400,
});

test('the church pubkey does not appear as a member row in DashMembers', () => {
  const members = [M(CHURCH_PUB, 'Test Church'), M('bbbb000100000000000000000000000000000000000000000000000000000000', 'Alice'), M('bbbb000200000000000000000000000000000000000000000000000000000000', 'Bob')];
  const tree = renderDashMembers({ members, churchPub: CHURCH_PUB });
  // memberRow assigns React keys by m.pubkey, so a row keyed on the church pubkey means the church
  // appeared as a member. find() walks the whole rendered tree.
  const churchRows = find(tree, n => n.props && n.props.key === CHURCH_PUB);
  assert.equal(churchRows.length, 0,
    'the church pubkey appears as a keyed member row in DashMembers — the display filter is not working');
  // CONTROL: the two real members must have rows.
  const aliceRows = find(tree, n => n.props && n.props.key === 'bbbb000100000000000000000000000000000000000000000000000000000000');
  assert.ok(aliceRows.length > 0, 'CONTROL: Alice should appear as a member row');
  const bobRows = find(tree, n => n.props && n.props.key === 'bbbb000200000000000000000000000000000000000000000000000000000000');
  assert.ok(bobRows.length > 0, 'CONTROL: Bob should appear as a member row');
});
