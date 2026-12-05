// A GROUP'S INFO PANEL SCROLLS ONCE THE MEMBER LIST IS OPENED.
// Run: node --test scripts/group-info-scrolls-when-the-member-list-is-open.test.mjs
//
// THE BUG (member app only). GroupInfo returns an <Overlay> whose child is meant to claim the overlay's
// flex column and scroll itself (Overlay gives that child `flex:1; minHeight:0` inside an `absolute; inset:0`
// panel — see app/ui.jsx). GroupInfo used a single padded <div> with NO overflow and NO flex, so the default
// (collapsed) screen fit but tapping the "N members" button expanded the roster past the viewport and the
// lower content — search box, roster rows, member card — was clipped with nowhere to scroll.
//
// THE FIX (GroupInfo-local; Overlay is untouched — it has ~33 callers, most already supplying their own
// scroll body, so a blanket scroll in Overlay would double-scroll them). The single child was split into the
// house pattern used by the book reader and the "You" sheet: a fixed `flexShrink:0` header (the back-row)
// OUTSIDE the scroll region, and a scrolling body (`flex:1; minHeight:0; overflowY:auto`) wrapping identity +
// upcoming events + the whole members section.
//
// HOW IT ASSERTS (CLAUDE.md §1 point-of-use, §3 no app/*.jsx text-matching). ChatRoom is compiled with the
// build's own esbuild and rendered through the miniature React in render-jsx-screen.mjs; every assertion
// reads the returned tree and its real inline `style` objects. The claim is structural: the roster rows sit
// inside an ancestor whose inline style is `overflowY:'auto'`, and the header back-control does NOT. Revert
// the body to a non-scrolling <div> and no overflow:auto ancestor holds the rows — the test reds (measured at
// the foot of this file).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find } from './render-jsx-screen.mjs';

const iconStub = (React) => ({ name }) => React.createElement('i', { 'data-icon': name });
const pk = (s) => s.padEnd(64, '0');

// A gated directory: pubkey -> display name (what displayFor resolves). A roster of several members so the
// opened list is the kind that overflowed the fold before the fix.
const NAMES = {
  [pk('ada')]: { name: 'Ada Lovelace', handle: 'ada', nip05: 'ada@stbride.church' },
  [pk('ben')]: { name: 'Ben Carter', handle: 'ben', nip05: '' },
  [pk('cat')]: { name: 'Cath Rowe', handle: 'cath', nip05: '' },
  [pk('don')]: { name: 'Don Pike', handle: 'don', nip05: '' },
  [pk('eve')]: { name: 'Eve North', handle: 'eve', nip05: '' },
  [pk('fay')]: { name: 'Fay Webb', handle: 'fay', nip05: '' },
};
const displayFor = (p) => {
  const d = NAMES[p] || { name: 'Member', handle: 'member', nip05: '' };
  return { pubkey: p, handle: d.handle, name: d.name, named: true, color: '#5E8C6A', av: undefined, picture: '', nip05: d.nip05, isChurch: false };
};
const row = (p) => ({ pubkey: p, name: NAMES[p].name, nip05: NAMES[p].nip05 });
const flush = () => Promise.resolve().then(() => Promise.resolve());

const ALL = Object.keys(NAMES);
// an invite-only room carrying its allowlist (the group's membership)
const INVITE = (members) => ({ id: 'g1', name: 'Prayer Partners', sub: 'A small group that prays together', kind: 'Group', invite: true, encrypted: true, childsafe: true, accent: '#7a5', memberPubs: members, members: members.length, openToChurch: false, prayer: false });

// mount ChatRoom, open the info panel, open the members list, return the rendered tree.
async function openInfoList(group, gatedSource) {
  const { React, draw } = miniReact();
  const Fellowship = {
    myPubkey: pk('me'), relays: ['wss://relay.example'], relayReady: () => true,
    groupEncState: () => 'clear',
    subscribeGroup: () => () => {}, subscribeReactions: () => () => {},
    subscribeGroupPin: (_g, cb) => { cb(null); return () => {}; },
    subscribeHidden: (_g, cb) => { cb(new Set()); return () => {}; },
    subscribeMessageTags: () => () => {},
    requestProfiles: () => {}, outboxFor: () => [], onOutbox: () => () => {},
    canAddGroupEvent: () => false, react: () => {},
    displayFor,
    subscribeChurchMembers: (_np, cb) => { cb(gatedSource.map(row), true); return () => {}; },
    assumeMinor: () => Promise.resolve(false),
  };
  const mod = loadScreen('app/screens-chat.jsx', ['ChatRoom'], {
    React,
    window: {
      Fellowship,
      TrinityData: { CHAT_IDENTITY: { handle: 'me', color: '#123456' }, GROUPS: [], RELAYS: [] },
      TrinityIdentity: { current: { handle: 'me', color: '#123456' } },
      addEventListener: () => {}, removeEventListener: () => {},
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      confirm: () => true,
    },
    document: { createElement: () => ({ style: {}, appendChild() {}, remove() {}, click() {} }), body: { appendChild() {}, removeChild() {} }, addEventListener() {}, removeEventListener() {} },
    location: { search: '', href: 'https://app.trinityone.church/' },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    lsGet: (_k, d) => d, lsSet: () => {},
    todayISO: () => '2026-10-19',
    Icon: iconStub(React),
    IconBtn: ({ name, title, onClick }) => React.createElement('button', { title: title || name, onClick }),
    Overlay: ({ open, children }) => (open ? children : null),
    UserAvatar: () => null, SectionLabel: ({ children }) => children,
    BottomSheet: ({ children }) => children,
    safeCssColor: (c) => c,
    safeImgUrl: (s) => s,
    D: { GROUPS: [], RELAYS: [] },
  });
  const ctx = {
    toast: () => {},
    church: { npub: 'npub1church', name: 'St Bride', id: 'c1' },
    myLeaderGroups: [], churchEvents: [], myPubkey: pk('me'),
    churchRosters: [],
    safeguard: { clearanceKnown: true, isMinor: false }, canDMPeer: () => true, openDM: () => {},
    joinState: { loaded: true, isPending: false, removed: false, offline: false },
  };
  const render = () => draw(mod.ChatRoom, { group, open: true, onClose: () => {}, ctx, docked: true });
  render();
  let tree = render();
  // tap the room header's "Group info" tap target to open the panel
  const header = find(tree, n => n.props && n.props.role === 'button' && n.props.title === 'Group info');
  assert.equal(header.length, 1, 'the room header has no single "Group info" tap target — re-anchor this test');
  header[0].props.onClick();
  render();
  await flush();
  tree = render();
  // tap the "N members" count button (the only control carrying aria-expanded) to reveal the roster
  const cb = find(tree, n => n.type === 'button' && n.props && ('aria-expanded' in n.props));
  assert.equal(cb.length, 1, 'there is no "N members" count button to open the list — re-anchor this test');
  cb[0].props.onClick();
  return render();
}

// a member row: a button whose visible text is exactly the member's name
const memberRowPred = (name) => (n) => n.type === 'button' && texts(n).some(t => t === name);
// a div whose inline style scrolls vertically
const scrollablePred = (n) => n.type === 'div' && n.props && n.props.style && n.props.style.overflowY === 'auto';
// the header back-control (an IconBtn → button titled "Back")
const backPred = (n) => n.type === 'button' && n.props && n.props.title === 'Back';

test('CONTROL: the opened panel renders the roster rows and the header back-control', async () => {
  const tree = await openInfoList(INVITE(ALL), ALL);
  assert.ok(find(tree, memberRowPred('Ada Lovelace')).length, 'no roster row rendered — re-anchor, this proves nothing');
  assert.ok(find(tree, memberRowPred('Fay Webb')).length, 'the roster did not fully render — re-anchor');
  assert.ok(find(tree, backPred).length, 'the header back-control is missing — re-anchor');
});

test('POINT OF USE: the roster rows live inside an overflowY:auto scroll body, and the back-control does not', async () => {
  const tree = await openInfoList(INVITE(ALL), ALL);
  // every div that scrolls vertically; pick the one that actually holds the roster (ChatRoom has its own
  // scrollers, which do NOT contain these member rows, so this ties the claim to GroupInfo's body).
  const scrollers = find(tree, scrollablePred);
  const body = scrollers.find(s => find(s, memberRowPred('Ada Lovelace')).length > 0);
  assert.ok(body, 'the roster rows are not inside any overflowY:auto ancestor — the panel cannot scroll when the list is open');
  // the whole members section scrolls: multiple rows + the search box share this scroll body
  assert.ok(find(body, memberRowPred('Fay Webb')).length, 'a roster row rendered outside the scroll body');
  assert.ok(find(body, n => n.type === 'input').length, 'the member search box is outside the scroll body');
  // the header back-control is OUTSIDE the scroll body (a fixed header, the house pattern)
  assert.equal(find(body, backPred).length, 0, 'the header back-control is inside the scroll body — the header is not fixed');
  // and the "Group info" header title is likewise outside the scroll region
  assert.equal(find(body, n => texts(n).some(t => t === 'Group info')).length, 0, 'the "Group info" header title is inside the scroll body — the header is not fixed');
});

// ── measured red/green, 2026-12-05, this file against app/screens-chat.jsx ──────────────────────────────────
// Scoped to the GroupInfo slice (anchor asserted exactly once before replacing) per CLAUDE.md "sabotage must
// be scoped". Measured on this machine:
//   · the fixed screen (scroll body present)                                   2 pass / 0 fail
//   · the body wrapper reverted to a plain non-scrolling <div>                  1 pass / 1 fail
//        (POINT OF USE reds: no overflowY:auto ancestor holds the roster rows; CONTROL still passes, so the
//         red is the scroll body going away, not the panel failing to render.)
