// THE "NOT A MINOR" ANSWER IS PER CHURCH: church A's adult answer must not unhide a DM link preview in church B.
//   Run: node --test scripts/assume-minor-cache-is-per-church.test.mjs
//
// v0.9.79 pre-deploy audit P1. c94eebc4 cached Fellowship.assumeMinor's answer under one global sessionStorage key AND kept
// it in component state, so after a church switch (or a shared-device account switch) a young person's first frame in the
// new church was drawn as an adult's: DM link previews showed until the engine re-answered.
//
// POINT OF USE (CLAUDE.md rule 1): the REAL DMThread is mounted through render-jsx-screen with a Map-backed sessionStorage,
// and the link-preview component is a stub that honours `hidden` exactly as TrinityLinkPreview.Previews does. Rule 3: nothing
// here matches text in app/*.jsx.
//
// Users (rule 2) of what changed: the three readers of the cache, all in app/screens-chat.jsx — ChatScreen (group-room filter;
// covered in scripts/adults-only-rooms-stay-hidden.test.mjs), the DM-peers panel, DMThread (this file). The legacy global key
// 't1.assumeMinor' has no other reader or writer in app/ or src/.
//
// Test count (rule 8): +3 (new file); nothing removed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, find } from './render-jsx-screen.mjs';

const ME = 'a'.repeat(64), PEER = 'b'.repeat(64);
const mapStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, _m: m }; };

function mountDM(ss, answerFor, church = { npub: 'npubA', id: 'a'.repeat(64), name: 'A' }) {
  const { React, draw } = miniReact();
  const F = {
    myPubkey: ME, relays: ['wss://relay.example'], ready: Promise.resolve(),
    subscribeThread: (_p, add) => { add({ id: 'm1', mine: false, pubkey: PEER, ts: 1760000000, content: 'read https://example.com/article' }); return () => {}; },
    outboxForPeer: () => [], onOutbox: () => () => {}, dmPlaintextOf: () => '', displayFor: () => ({ handle: 'Sam' }),
    requestProfiles: () => {}, reactDM: () => {}, sendDM: async () => ({}), requeue: () => true, dropQueued: () => {},
    assumeMinor: (np) => answerFor(np),
  };
  const TLP = { Previews: function Previews({ text, hidden }) { return hidden ? null : React.createElement('div', { 'data-testid': 'link-preview', 'data-text': text }); } };
  const mod = loadScreen('app/screens-chat.jsx', ['DMThread', 'DMSwipe'], {
    React,
    window: { matchMedia: () => ({ matches: true }), Fellowship: F, TrinityLinkPreview: TLP, addEventListener() {}, removeEventListener() {} },
    TrinityLinkPreview: TLP, sessionStorage: ss,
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
  const ctx = { toast() {}, canDMPeer: () => true, connTick: 0, openDM() {}, church, safeguard: { isMinor: false, clearanceKnown: true } };
  const props = { peer: PEER, open: true, onClose() {}, ctx, docked: false };
  return { ctx, draw: () => draw(mod.DMThread, props) };
}
const previews = (tree) => find(tree, n => n.props && n.props['data-testid'] === 'link-preview').length;
const tick = async () => { await new Promise(r => setImmediate(r)); await Promise.resolve(); };
const NEVER = () => new Promise(() => {});

describe('P1: the adult answer is cached per church and account', () => {
  it('a FRESH mount in church B does not read church A’s cached "adult"', async () => {
    const ss = mapStore();
    const a = mountDM(ss, () => Promise.resolve(false));
    a.draw(); await tick(); a.draw();
    assert.ok(previews(a.draw()) >= 1, 'precondition: church A’s adult sees the preview');
    const b = mountDM(ss, NEVER, { npub: 'npubB', id: 'c'.repeat(64), name: 'B' });
    b.draw(); await tick();
    assert.equal(previews(b.draw()), 0, 'church A’s cached adult answer showed a link preview in church B before B answered');
  });

  it('the SAME mounted thread after a church switch hides the preview until the new church answers', async () => {
    const ss = mapStore();
    const m = mountDM(ss, (np) => (np === 'npubA' ? Promise.resolve(false) : NEVER()));
    m.draw(); await tick(); m.draw();
    assert.ok(previews(m.draw()) >= 1, 'precondition: adult in church A sees the preview');
    m.ctx.church = { npub: 'npubB', id: 'c'.repeat(64), name: 'B' };
    m.draw(); await tick();
    assert.equal(previews(m.draw()), 0, 'the component carried church A’s adult answer into church B');
  });

  it('control: the same church still uses its own cached adult answer on a fresh mount (flicker fix kept)', async () => {
    const ss = mapStore();
    const a = mountDM(ss, () => Promise.resolve(false));
    a.draw(); await tick(); a.draw();
    const again = mountDM(ss, NEVER);
    again.draw(); await tick();
    assert.ok(previews(again.draw()) >= 1, 'the cache no longer remembers an adult in the church that answered');
  });
});
