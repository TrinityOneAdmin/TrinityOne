// DM LINK PREVIEWS ARE HIDDEN UNTIL THE MINOR CHECK RESOLVES (L4 safety default).
//   Run: node --test scripts/dm-preview-hides-until-minor-check-resolves.test.mjs
//
// The `dmAssumeMinor` flag in DMThread inits to true (safe), so iAmMinor is true on first render
// BEFORE Fellowship.assumeMinor has answered. TrinityLinkPreview.Previews receives hidden=true
// and must NOT render any preview cards. Once the engine resolves to false (not a minor), previews
// appear — but never before.
//
// POINT OF USE (CLAUDE.md rule 1): the REAL DMThread from app/screens-chat.jsx is loaded via
// render-jsx-screen and driven through miniReact. Reverting dmAssumeMinor init from true to false
// makes the first test fail: iAmMinor starts false and the preview renders immediately, exposing
// a possible child to link previews during the async window.
//
// RULE 3: no text-matching in app/*.jsx. Both tests mount the real component and inspect the tree.
//
// Users (CLAUDE.md rule 2):
//   - dmAssumeMinor: DMThread (screens-chat.jsx:3302) only.
//   - assumeMinor (ChatScreen): screens-chat.jsx:413 — group room filter, same init-to-true.
//   - assumeMinor (DM peers panel): screens-chat.jsx:1942 — peer visibility, same init-to-true.
//   - TrinityLinkPreview.Previews: Bubble (screens-chat.jsx:1427) and DMThread (screens-chat.jsx:3507).
//
// Test count (CLAUDE.md rule 8): +2 (this new file; no tests removed).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find } from './render-jsx-screen.mjs';

const ME = 'a'.repeat(64), OTHER = 'b'.repeat(64), CHURCH = 'c'.repeat(64), PEER = 'b'.repeat(64);

function drawDMWithMinorDelay({ neverResolves = false, isMinor = false } = {}) {
  const { React, draw } = miniReact();
  let releaseMinor;
  const minorPromise = neverResolves
    ? new Promise(() => {})  // never resolves — simulates the async window
    : new Promise(r => { releaseMinor = r; });
  const F = {
    myPubkey: ME, relays: ['wss://relay.example'], ready: Promise.resolve(),
    subscribeThread: (_p, add) => { add({ id: 'm1', mine: false, pubkey: PEER, ts: 1760000000, content: 'read https://example.com/article' }); return () => {}; },
    outboxForPeer: () => [], onOutbox: () => () => {}, dmPlaintextOf: () => '', displayFor: () => ({ handle: 'Sam' }),
    requestProfiles: () => {}, reactDM: () => {}, sendDM: async () => ({}), requeue: () => true, dropQueued: () => {},
    assumeMinor: () => minorPromise,
  };
  const TLP = { Previews: function Previews({ text, hidden }) { return hidden ? null : React.createElement('div', { 'data-testid': 'link-preview', 'data-text': text }); } };
  const mod = loadScreen('app/screens-chat.jsx', ['DMThread', 'DMSwipe'], {
    React,
    window: { matchMedia: () => ({ matches: true }), Fellowship: F, TrinityLinkPreview: TLP, addEventListener() {}, removeEventListener() {} },
    TrinityLinkPreview: TLP,
    document: { createElement: () => ({ style: {}, appendChild() {}, remove() {}, click() {} }), body: { appendChild() {}, removeChild() {} }, addEventListener() {}, removeEventListener() {} },
    location: { search: '', href: 'https://app.trinityone.church/' },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    lsGet: (_k, d) => d, lsSet: () => {}, todayISO: () => '2026-12-17',
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
    IconBtn: ({ name, title, onClick }) => React.createElement('button', { title: title || name, onClick }),
    Overlay: ({ children }) => children, ScreenScroll: ({ children }) => children,
    ChurchPill: () => null, UserAvatar: () => null, SectionLabel: ({ children }) => children,
    BottomSheet: ({ open, children }) => (open ? children : null),
    safeCssColor: (c) => c, relTime: () => 'now', D: { GROUPS: [], RELAYS: [] },
  });
  const ctx = { toast() {}, canDMPeer: () => true, connTick: 0, openDM() {}, church: { npub: 'npub1church', id: CHURCH, name: 'T' }, safeguard: { isMinor, clearanceKnown: !neverResolves } };
  const props = { peer: PEER, open: true, onClose() {}, ctx, docked: false };
  // Draw ONCE — do NOT await anything. This is the first render, before the engine answers.
  const tree = draw(mod.DMThread, props);
  return { tree, releaseMinor, draw: () => draw(mod.DMThread, props), mod };
}

function findPreviews(tree) {
  return find(tree, n => n.props && n.props['data-testid'] === 'link-preview');
}

describe('L4: DM link previews fail safe to hidden before minor check resolves', () => {
  it('on first render (engine has not answered), DM link previews are hidden', async () => {
    const { draw } = drawDMWithMinorDelay({ neverResolves: true });
    // Flush effects so the subscription delivers messages — but the minor promise never resolves,
    // so dmAssumeMinor stays at its init value.
    await new Promise(r => setImmediate(r));
    await Promise.resolve();
    const tree = draw();
    assert.equal(findPreviews(tree).length, 0,
      'a link preview rendered before the engine confirmed the reader is NOT a minor — a possible child saw it');
  });

  it('after the engine answers "not a minor", DM link previews appear', async () => {
    const { releaseMinor, draw } = drawDMWithMinorDelay({ neverResolves: false });
    releaseMinor(false);  // engine says: not a minor
    await new Promise(r => setImmediate(r));
    await Promise.resolve();
    const tree = draw();
    assert.ok(findPreviews(tree).length >= 1,
      'link preview did not appear after the engine confirmed the reader is an adult');
  });
});
