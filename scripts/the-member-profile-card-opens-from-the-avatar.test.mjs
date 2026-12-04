// THE MEMBERS LIST AVATAR OPENS THE MEMBER'S PROFILE CARD (console, first scope: Members list only).
//   Run: node --test scripts/the-member-profile-card-opens-from-the-avatar.test.mjs
//
// CLAUDE.md rule 1 (point of use) + rule 3 (no text matching in app/*.jsx). Same mechanism as
// scripts/console-safeguarding-controls-are-wired.test.mjs: slice the REAL memberRow, profileSheet and
// StewMemberProfileCard out of app/stew-dashboard.jsx, compile with the real esbuild, run them through the
// miniature React, and read the tree and the handlers.
//
// What this proves, and what it does not:
//   · pressing the avatar on a row (phone AND desktop shape) calls setProfileFor(<that member's pubkey>) —
//     delete the onClick on either avatar and tests 1 and 2 go red;
//   · profileSheet, given profileFor, builds the card for that member with their bio, verse, handle, facts,
//     and returns nothing for a blocked member;
//   · the card shows the bio and verse, Chat dispatches steward-open-dm, "More..." hands over to the existing
//     actions sheet (setMoreFor), and close clears it.
// It does NOT prove the one line `{profileFor ? profileSheet() : null}` in DashMembers' return is present
// (that line is inside a 1,000-line JSX return and cannot be lifted); that needs the browser walk on a device.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fnBody } from './test-slice.mjs';
import { miniReact, find, texts } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const STEW = readFileSync(join(ROOT, 'app/stew-dashboard.jsx'), 'utf8');
const PK = 'bramhexpubkey', NAME = 'Bram Whitlock';

async function load(globals) {
  const anchors = [
    ['function StewMemberProfileCard(', 'StewMemberProfileCard'],
    ['const profileSheet = () => {', 'profileSheet'],
    ['const memberRow = (m, inactive) => {', 'memberRow'],
  ];
  const src = anchors.map(([a, w]) => fnBody(STEW, a, w)).join('\n');
  const tmp = join(tmpdir(), 'profcard-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.jsx');
  let js;
  try {
    writeFileSync(tmp, src + '\nexport { StewMemberProfileCard, profileSheet, memberRow };\n');
    js = execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [tmp, '--jsx=transform', '--format=esm', '--log-level=error'], { encoding: 'utf8' });
  } finally { rmSync(tmp, { force: true }); }
  const key = '__profcard_' + Math.random().toString(36).slice(2);
  globalThis[key] = globals;
  const pre = Object.keys(globals).map(k => `const ${k} = globalThis.${key}.${k};`).join('\n');
  return await import('data:text/javascript;base64,' + Buffer.from(pre + '\n' + js).toString('base64'));
}

const Stub = (n) => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };

async function setup({ narrow, blocked = false, member = {} }) {
  const { React } = miniReact();
  const calls = { profile: [], more: [], events: [] };
  const m = { pubkey: PK, npub: 'npub1abc', name: NAME, nip05: 'bram@example.org', count: 3, lastTs: 1, joined: 1,
    about: 'Hospitality team, loves hymns.', pinnedVerse: { ref: 'Psalm 23:1', text: 'The Lord is my shepherd', version: 'KJV' }, ...member };
  const win = { dispatchEvent: (e) => { calls.events.push(e); return true; }, Steward: {} };
  const mod = await load({
    React, window: win, CustomEvent, Promise,
    members: [m], isBlocked: () => blocked,
    profileFor: PK, setProfileFor: (v) => calls.profile.push(v), setMoreFor: (v) => calls.more.push(v),
    narrow, moreFor: null,
    useStewDialog: () => ({ current: null }),
    SkBadge: Stub('SkBadge'), SkPill: Stub('SkPill'), Icon: Stub('Icon'),
    SK_TINT: { gold: { fg: '#000' }, sage: { fg: '#000' }, clay: { fg: '#000' }, ink: { fg: '#000' } },
    nameHandle: () => 'bram', shortNpub: () => 'npub1abc…', ago: () => 'a while ago',
    memberFacts: () => ['FACT-PILL'],
    minorsSet: new Set(), approvedSet: new Set(), nophotoSet: new Set(), parentSet: new Set(), ckClearedSet: new Set(),
    nameByPub: { [PK]: NAME }, guardians: {}, guardiansClosed: {}, guardiansAt: 0, guardReqs: [],
    minorNotice: null, delegated: false, photosAllowed: false, kidPhotosAllowed: false,
    doCopy: () => {}, copied: null, confirmBlock: null, block: () => {}, setConfirmBlock: () => {},
    blocking: new Set(), blockingLine: () => '', blockOnce: () => {},
    setLinkChild: () => {}, setReseatFor: () => {}, toggleNoPhoto: () => {}, toggleMinor: () => {}, toggleApproved: () => {},
    setMinorNotice: () => {}, _reseal: () => {}, stewCapState: () => ({ allowed: false }),
  });
  return { mod, m, calls };
}

for (const narrow of [true, false]) {
  test(`PRESSING THE AVATAR ON A ${narrow ? 'PHONE' : 'DESKTOP'} ROW OPENS THAT MEMBER'S PROFILE`, async () => {
    const { mod, m, calls } = await setup({ narrow });
    const tree = mod.memberRow(m, false);
    const hits = find(tree, n => n.type === 'button' && String((n.props || {})['aria-label'] || '') === 'Open profile of ' + NAME);
    assert.equal(hits.length, 1, `expected exactly one avatar control on the ${narrow ? 'phone' : 'desktop'} row, found ${hits.length}`);
    hits[0].props.onClick();
    assert.deepEqual(calls.profile, [PK], 'pressing the avatar did not open the profile of the member whose row it is');
  });
}

test('profileSheet builds the card for the member, with bio, verse, handle and safeguarding facts', async () => {
  const { mod, calls } = await setup({ narrow: false });
  const el = mod.profileSheet();
  assert.equal(el.type, mod.StewMemberProfileCard);
  assert.equal(el.props.label, NAME);
  assert.equal(el.props.handle, 'bram');
  assert.equal(el.props.about, 'Hospitality team, loves hymns.');
  assert.equal(el.props.verse.ref, 'Psalm 23:1');
  assert.deepEqual(el.props.facts, ['FACT-PILL']);
  assert.match(el.props.activityText, /3 messages/);
  // the card itself draws them
  const tree = mod.StewMemberProfileCard(el.props);
  const all = texts(tree).join(' | ');
  assert.match(all, /Hospitality team, loves hymns\./);
  assert.match(all, /The Lord is my shepherd/);
  assert.match(all, /Psalm 23:1/);
  assert.match(all, /FACT-PILL/);
  assert.match(all, /Joined a while ago/);
  assert.deepEqual(calls.events, []);
});

test('a member with no bio or verse gets a card without those blocks', async () => {
  const { mod } = await setup({ narrow: false, member: { about: '', pinnedVerse: null } });
  const tree = mod.StewMemberProfileCard(mod.profileSheet().props);
  assert.equal(find(tree, n => n.props && n.props['data-profile-about'] !== undefined).length, 0);
  assert.equal(find(tree, n => n.props && n.props['data-profile-verse'] !== undefined).length, 0);
});

test('a blocked member gets no card', async () => {
  const { mod } = await setup({ narrow: false, blocked: true });
  assert.equal(mod.profileSheet(), null);
});

test('Chat dispatches steward-open-dm and closes; More... hands over to the actions sheet; Close clears', async () => {
  const { mod, calls } = await setup({ narrow: true });
  const tree = mod.StewMemberProfileCard(mod.profileSheet().props);
  const btn = (label) => { const h = find(tree, n => n.type === 'button' && (n.props || {})['aria-label'] === label); assert.equal(h.length, 1, label); return h[0]; };
  btn('Chat with ' + NAME).props.onClick();
  assert.equal(calls.events.length, 1);
  assert.equal(calls.events[0].type, 'steward-open-dm');
  assert.equal(calls.events[0].detail.pubkey, PK);
  assert.equal(calls.events[0].detail.name, NAME);
  assert.deepEqual(calls.profile, [null], 'Chat left the profile open over the DM');
  btn('More for ' + NAME).props.onClick();
  assert.deepEqual(calls.more, [PK], 'More... did not open the actions sheet for this member');
  btn('Close profile of ' + NAME).props.onClick();
  assert.deepEqual(calls.profile, [null, null, null]);
});
