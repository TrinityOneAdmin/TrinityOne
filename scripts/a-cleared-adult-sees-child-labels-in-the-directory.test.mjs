// A cleared adult sees "Child" labels in the People directory and on the member card.
// An uncleared adult and a child do NOT.
// Run: node --test scripts/a-cleared-adult-sees-child-labels-in-the-directory.test.mjs
//
// Pilot 2026-12-01: a steward approved for youth work sees children displayed as plain "Member"
// in the member app. The relay now serves `minors:` to cleared adults (gateway.mjs canRead), and
// the UI shows a "Child" label on each minor's row in PeopleScreen and on MemberCard — but ONLY
// when the viewer is cleared. This test renders both screens and asserts the label appears or
// does not, depending on who is looking (rule 1: test at the point of USE).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find, texts } from './render-jsx-screen.mjs';

const CHURCH = 'cccc000000000000000000000000000000000000000000000000000000000001';
const CHILD  = 'dddd000000000000000000000000000000000000000000000000000000000001';
const ADULT  = 'eeee000000000000000000000000000000000000000000000000000000000001';
const ME_CLR = 'ffff000000000000000000000000000000000000000000000000000000000001';  // me, cleared
const ME_UNC = 'ffff000000000000000000000000000000000000000000000000000000000002';  // me, uncleared
const ME_KID = 'ffff000000000000000000000000000000000000000000000000000000000003';  // me, a child

const members = [
  { pubkey: CHILD, npub: 'npub1child', name: 'Jamie', nip05: '', picture: '', msgs: 1, joined: 1, lastTs: Date.now() / 1000 },
  { pubkey: ADULT, npub: 'npub1adult', name: 'Sarah', nip05: '', picture: '', msgs: 1, joined: 1, lastTs: Date.now() / 1000 },
];

function makeCtx(myPub, safeguard) {
  return {
    church: { npub: 'npub1church', name: 'Test Church' },
    churchPeople: members,
    churchPeopleLoading: false,
    openDM: () => {},
    openPeople: () => {},
    openProfile: () => {},
    openMember: () => {},
    canDMPeer: () => true,
    minorState: 'adult',
    safeguard: safeguard || { minors: [], approved: [], isMinor: false, cleared: false },
    myPubkey: myPub,
  };
}

// ── PeopleScreen ─────────────────────────────────────────────────────────────

const { React, draw } = miniReact();
const FS = {
  myPubkey: ME_CLR,
  displayFor: (pk) => ({ handle: members.find(m => m.pubkey === pk)?.name || 'Member', name: '', color: '#5E8C6A', av: { kind: 'symbol', color: '#5E8C6A', symbol: 'dove' }, picture: '', nip05: '' }),
  churchPub: CHURCH,
  myProfile: { name: 'Tester' },
};
const Icon = (props) => React.createElement('i', props);
const IconBtn = (props) => React.createElement('button', props);
const Overlay = (props, ...kids) => React.createElement('div', { ...props, 'data-overlay': '1' }, ...kids);
const UserAvatar = () => null;
const BottomSheet = (props) => props.open ? React.createElement('div', { 'data-sheet': '1' }, ...(Array.isArray(props.children) ? props.children : props.children ? [props.children] : [])) : null;

const { PeopleScreen } = loadScreen('app/screens-chat.jsx', ['PeopleScreen'], {
  React, window: { Fellowship: FS, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; }, matchMedia: () => ({ matches: true }) },
  Icon, IconBtn, Overlay, UserAvatar, BottomSheet, setTimeout, clearTimeout,
  document: { addEventListener() {}, removeEventListener() {} },
  navigator: { onLine: true },
});

function findChildLabels(tree) {
  return find(tree, n => n.props && (n.props['data-child-label'] === '1' || n.props['data-child-label'] === 1));
}

test('a cleared adult sees "Child" labels in PeopleScreen', () => {
  const sg = { minors: [CHILD], approved: [ME_CLR], isMinor: false, cleared: true };
  FS.myPubkey = ME_CLR;
  const tree = draw(() => PeopleScreen({ open: true, onClose: () => {}, ctx: makeCtx(ME_CLR, sg), docked: true }));
  const labels = findChildLabels(tree);
  assert.ok(labels.length > 0, 'a cleared adult should see at least one "Child" label in the directory');
  // The label should be on the child row, not the adult row
  const allTexts = texts(tree);
  assert.ok(allTexts.some(t => t === 'Child'), '"Child" text must appear in the rendered tree');
});

test('an uncleared adult does NOT see "Child" labels', () => {
  const sg = { minors: [CHILD], approved: [], isMinor: false, cleared: false };
  FS.myPubkey = ME_UNC;
  const tree = draw(() => PeopleScreen({ open: true, onClose: () => {}, ctx: makeCtx(ME_UNC, sg), docked: true }));
  const labels = findChildLabels(tree);
  assert.equal(labels.length, 0, 'an uncleared adult must NOT see "Child" labels — safeguarding leak');
});

test('a child does NOT see "Child" labels for other children', () => {
  const sg = { minors: [CHILD, ME_KID], approved: [], isMinor: true, cleared: false };
  FS.myPubkey = ME_KID;
  const tree = draw(() => PeopleScreen({ open: true, onClose: () => {}, ctx: makeCtx(ME_KID, sg), docked: true }));
  const labels = findChildLabels(tree);
  assert.equal(labels.length, 0, 'a child must NOT see "Child" labels for other children — safeguarding leak');
});

// ── MemberCard ───────────────────────────────────────────────────────────────

const { MemberCard } = loadScreen('app/identity-extras.jsx', ['MemberCard'], {
  React, window: { Fellowship: FS, TrinityIdentity: { current: { npub: 'npub1me' } }, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } },
  Icon, IconBtn, BottomSheet, UserAvatar,
  localStorage: { getItem: () => null, setItem: () => {} },
  document: { addEventListener() {}, removeEventListener() {} },
});

test('MemberCard shows "Child" for a cleared viewer looking at a minor', () => {
  const sg = { minors: [CHILD], approved: [ME_CLR], isMinor: false, cleared: true };
  FS.myPubkey = ME_CLR;
  const tree = draw(() => MemberCard({ pubkey: CHILD, open: true, onClose: () => {}, ctx: makeCtx(ME_CLR, sg) }));
  const labels = findChildLabels(tree);
  assert.ok(labels.length > 0, 'a cleared adult should see "Child" on a minor\'s MemberCard');
});

test('MemberCard does NOT show "Child" for an uncleared viewer', () => {
  const sg = { minors: [CHILD], approved: [], isMinor: false, cleared: false };
  FS.myPubkey = ME_UNC;
  const tree = draw(() => MemberCard({ pubkey: CHILD, open: true, onClose: () => {}, ctx: makeCtx(ME_UNC, sg) }));
  const labels = findChildLabels(tree);
  assert.equal(labels.length, 0, 'an uncleared adult must NOT see "Child" on a MemberCard');
});

test('MemberCard does NOT show "Child" when a child views another child', () => {
  const sg = { minors: [CHILD, ME_KID], approved: [], isMinor: true, cleared: false };
  FS.myPubkey = ME_KID;
  const tree = draw(() => MemberCard({ pubkey: CHILD, open: true, onClose: () => {}, ctx: makeCtx(ME_KID, sg) }));
  const labels = findChildLabels(tree);
  assert.equal(labels.length, 0, 'a child must NOT see "Child" on another child\'s MemberCard');
});
