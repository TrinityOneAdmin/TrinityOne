// LINK PREVIEWS: OG parser, SSRF guard, and point-of-use hide in childsafe rooms.
//   Run: node --test scripts/a-link-preview-parses-and-hides.test.mjs
//
// Three layers (CLAUDE.md rule 3 — no text-matching app/*.jsx for behaviour):
//   1. _parseOg from gateway.mjs, sliced by line and run as real code — parses OG metadata from HTML.
//   2. isPrivateIp from gateway.mjs, sliced by line and run — SSRF guard rejects private addresses.
//   3. POINT OF USE: the real Bubble in screens-chat.jsx, drawn through mini React, to prove
//      (a) TrinityLinkPreview.Previews appears when a message contains a URL, and
//      (b) it is hidden when hidePreview is true (childsafe rooms with linkPreviews !== true).
//
// Users (CLAUDE.md rule 2): _parseOg is called by the /link-preview endpoint (gateway.mjs:10075).
// isPrivateIp is called by assertPublicUrl (gateway.mjs:7766). Bubble is called by ChatRoom
// (screens-chat.jsx:2560) and DMThread (screens-chat.jsx:3494).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { requireFreePort } from './test-ports.mjs';
import { loadScreen, miniReact, find } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;

// ── slice functions from gateway by line ─────────────────────────────────────────────────────────
const gwLines = readFileSync(join(ROOT, 'scripts/gateway.mjs'), 'utf8').split('\n');

function sliceByLine(anchor) {
  const start = gwLines.findIndex(l => l.startsWith(anchor) || l.trimStart().startsWith(anchor));
  assert.ok(start !== -1, 'could not find: ' + anchor);
  if (!anchor.startsWith('function ') && !anchor.startsWith('async function ')) return gwLines[start];
  let depth = 0;
  for (let i = start; i < gwLines.length; i++) {
    for (const c of gwLines[i]) { if (c === '{') depth++; if (c === '}') depth--; }
    if (depth === 0) return gwLines.slice(start, i + 1).join('\n');
  }
  throw new Error('unbalanced braces from: ' + anchor);
}

const decodeXml = new Function(sliceByLine('const decodeXml') + '\nreturn decodeXml;')();
const _parseOg = new Function('decodeXml', sliceByLine('function _parseOg') + '\nreturn _parseOg;')(decodeXml);
const isPrivateIp = new Function(sliceByLine('function isPrivateIp') + '\nreturn isPrivateIp;')();

// ── 1. _parseOg tests ───────────────────────────────────────────────────────────────────────────
describe('_parseOg: OG metadata parser', () => {
  it('extracts title, description, image and siteName from standard OG tags', () => {
    const html = '<html><head>'
      + '<meta property="og:title" content="Hello World">'
      + '<meta property="og:description" content="A description">'
      + '<meta property="og:image" content="https://example.com/img.jpg">'
      + '<meta property="og:site_name" content="Example">'
      + '</head></html>';
    const r = _parseOg(html, 'https://example.com/page');
    assert.equal(r.title, 'Hello World');
    assert.equal(r.description, 'A description');
    assert.equal(r.image, 'https://example.com/img.jpg');
    assert.equal(r.siteName, 'Example');
  });

  it('falls back to twitter:title, then <title>', () => {
    const html1 = '<html><head><meta name="twitter:title" content="Twitter Title"></head></html>';
    assert.equal(_parseOg(html1, 'https://x.com').title, 'Twitter Title');
    const html2 = '<html><head><title>Page Title</title></head></html>';
    assert.equal(_parseOg(html2, 'https://x.com').title, 'Page Title');
  });

  it('resolves a relative og:image to an absolute URL', () => {
    const html = '<meta property="og:title" content="T"><meta property="og:image" content="/img/card.png">';
    assert.equal(_parseOg(html, 'https://example.com/page').image, 'https://example.com/img/card.png');
  });

  it('returns error for pages with no metadata', () => {
    assert.equal(_parseOg('<html><body>nothing</body></html>', 'https://x.com').error, 'no_metadata');
  });

  it('truncates title to 300 and description to 500', () => {
    const html = '<meta property="og:title" content="' + 'a'.repeat(400) + '"><meta property="og:description" content="' + 'b'.repeat(600) + '">';
    const r = _parseOg(html, 'https://x.com');
    assert.equal(r.title.length, 300);
    assert.equal(r.description.length, 500);
  });

  it('decodes HTML entities in content', () => {
    const html = '<meta property="og:title" content="Tom &amp; Jerry&#39;s &quot;show&quot;">';
    assert.equal(_parseOg(html, 'https://x.com').title, "Tom & Jerry's \"show\"");
  });

  it('handles content-before-property attribute order', () => {
    const html = '<meta content="Reversed" property="og:title">';
    assert.equal(_parseOg(html, 'https://x.com').title, 'Reversed');
  });
});

// ── 2. isPrivateIp tests ────────────────────────────────────────────────────────────────────────
describe('isPrivateIp: SSRF guard', () => {
  it('rejects RFC-1918 and loopback', () => {
    for (const ip of ['10.0.0.1', '10.255.0.1', '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.168.1.100', '127.0.0.1', '127.0.0.2'])
      assert.ok(isPrivateIp(ip), ip + ' must be private');
  });

  it('rejects link-local 169.254 and CGN 100.64-127', () => {
    assert.ok(isPrivateIp('169.254.1.1'));
    assert.ok(isPrivateIp('100.64.0.1'));
    assert.ok(isPrivateIp('100.127.255.255'));
  });

  it('rejects IPv6 loopback, link-local, and ULA', () => {
    for (const ip of ['::1', '::', 'fe80::1', 'fc00::1', 'fd12::1'])
      assert.ok(isPrivateIp(ip), ip + ' must be private');
  });

  it('rejects ::ffff:-mapped private v4', () => {
    for (const ip of ['::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:192.168.0.1'])
      assert.ok(isPrivateIp(ip), ip + ' must be private');
  });

  it('allows public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '151.101.1.69', '104.16.0.1', '100.63.255.255', '172.32.0.1', '11.0.0.1'])
      assert.ok(!isPrivateIp(ip), ip + ' must be public');
  });

  it('rejects multicast (224+)', () => {
    for (const ip of ['224.0.0.1', '239.255.255.255', '255.255.255.255'])
      assert.ok(isPrivateIp(ip), ip + ' must be private');
  });
});

// ── 3. POINT OF USE: Bubble renders previews, hides in childsafe ────────────────────────────────
const ME = 'a'.repeat(64), OTHER = 'b'.repeat(64), CHURCH = 'c'.repeat(64);

function drawBubble(hidePreview) {
  const { React, draw } = miniReact();
  const F = { myPubkey: ME, displayFor: () => ({ handle: 'Bob' }) };
  const TLP = { Previews: function Previews({ text, hidden }) { return hidden ? null : React.createElement('div', { 'data-testid': 'link-preview', 'data-text': text }); } };
  const mod = loadScreen('app/screens-chat.jsx', ['Bubble', 'evtToMsg'], {
    React, window: { Fellowship: F, TrinityLinkPreview: TLP, addEventListener() {}, removeEventListener() {} },
    TrinityLinkPreview: TLP,
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }), UserAvatar: () => null,
    safeCssColor: (c, f) => f || 'var(--clay)', safeImgUrl: () => '', setTimeout: () => 0, clearTimeout: () => {},
  });
  const evt = { id: 'e1', pubkey: OTHER, created_at: 1763000000, tags: [['t', 'trinityone'], ['t', 'g1'], ['p', CHURCH]], content: 'check https://example.com/article' };
  const m = mod.evtToMsg(evt);
  const ctx = { church: { id: CHURCH, name: 'Test', accent: '#C25A38', initials: 'TC' }, shareText() {}, openShare() {} };
  return draw(mod.Bubble, { m, ctx, summary: [], live: false, hidePreview });
}

function findPreviews(tree) {
  return find(tree, n => n.props && n.props['data-testid'] === 'link-preview');
}

describe('POINT OF USE: link preview in Bubble', () => {
  it('a message with a URL renders a TrinityLinkPreview.Previews node', () => {
    const previews = findPreviews(drawBubble(false));
    assert.ok(previews.length >= 1, 'expected at least one link-preview node');
    assert.ok(previews[0].props['data-text'].includes('https://example.com/article'), 'preview receives message text');
  });

  it('hidePreview=true suppresses the preview (childsafe rooms)', () => {
    const previews = findPreviews(drawBubble(true));
    assert.equal(previews.length, 0, 'no preview should render when hidden');
  });
});

// ── 4. POINT OF USE: DMThread hides previews from a young person (audit 2026-12-17 #3) ──────────────
// DMThread's own reader derivation: ctx.safeguard.isMinor (confirmed) OR Fellowship.assumeMinor(church) (engine,
// fails safe to "minor" on error). Both reach the same `hidden` prop of TrinityLinkPreview.Previews.
const PEER = 'b'.repeat(64);
async function drawDM({ isMinor = false, assume = false, assumeThrows = false } = {}) {
  const { React, draw } = miniReact();
  const F = {
    myPubkey: ME, relays: ['wss://relay.example'], ready: Promise.resolve(),
    subscribeThread: (_p, add) => { add({ id: 'm1', mine: false, pubkey: PEER, ts: 1760000000, content: 'read https://example.com/article' }); return () => {}; },
    outboxForPeer: () => [], onOutbox: () => () => {}, dmPlaintextOf: () => '', displayFor: () => ({ handle: 'Sam' }),
    requestProfiles: () => {}, reactDM: () => {}, sendDM: async () => ({}), requeue: () => true, dropQueued: () => {},
    assumeMinor: async () => { if (assumeThrows) throw new Error('offline'); return assume; },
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
  const ctx = { toast() {}, canDMPeer: () => true, connTick: 0, openDM() {}, church: { npub: 'npub1church', id: CHURCH, name: 'T' }, safeguard: { isMinor, clearanceKnown: true } };
  const props = { peer: PEER, open: true, onClose() {}, ctx, docked: false };
  draw(mod.DMThread, props);                 // the subscription and the engine question start in effects
  await new Promise(r => setImmediate(r)); await Promise.resolve();
  return draw(mod.DMThread, props);
}

describe('POINT OF USE: link preview in DMThread', () => {
  it('an adult reader sees the preview under a DM that contains a URL', async () => {
    const hits = findPreviews(await drawDM());
    assert.ok(hits.length >= 1, 'no preview rendered for an adult in a DM - the feature is not on the screen');
    assert.ok(hits[0].props['data-text'].includes('https://example.com/article'));
  });
  it('a confirmed minor sees NO preview in a DM', async () => {
    assert.equal(findPreviews(await drawDM({ isMinor: true })).length, 0, 'a minor was shown a link preview in a DM');
  });
  it('a reader the engine ASSUMES is a minor sees NO preview in a DM', async () => {
    assert.equal(findPreviews(await drawDM({ assume: true })).length, 0, 'an assumed minor was shown a link preview in a DM');
  });
  it('if the engine cannot answer, the reader is treated as a minor (fails safe): no preview', async () => {
    assert.equal(findPreviews(await drawDM({ assumeThrows: true })).length, 0, 'a preview was shown while the minor question could not be answered');
  });
});

// ── 5. POINT OF USE: the REAL gateway caps /link-preview OUTBOUND fetches (audit 2026-12-17 #2, reworked v0.9.79 audit P3) ───
// This section used to assert per-x-forwarded-for bucket ISOLATION (a second "IP" was still served after the first was refused).
// That isolation WAS the vulnerability: behind the funnel every client is 127.0.0.1 and any header is client-forged, so a random
// x-forwarded-for per request minted a fresh bucket and defeated the cap. The bound is now a GLOBAL cap counted on a CACHE MISS,
// before the outbound fetch (set to 5 here via TRINITY_LP_GLOBAL_MAX, below the per-peer 30 so it is the binding limit). The URLs
// are loopback addresses that assertPublicUrl rejects, so nothing touches the network, and each is distinct so the error is not cached.
// Deleting the limiter from the route, or reading x-forwarded-for again, turns the 429 assertions red.
describe('POINT OF USE: /link-preview global cap on outbound fetches (spoofed x-forwarded-for mints no bucket)', () => {
  const GPORT = 19347;
  let proc, dataDir;
  before(async () => {
    await requireFreePort(GPORT, 'a-link-preview-parses-and-hides.test.mjs (it spawns its own gateway)');
    dataDir = mkdtempSync(join(tmpdir(), 'trin-lp-rl-'));
    proc = spawn(process.execPath, ['scripts/gateway.mjs', String(GPORT)], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, TRINITY_DATA_DIR: dataDir, TRINITY_TAILSCALE_BIN: '/nonexistent', TRINITY_LP_GLOBAL_MAX: '5' } });
    const t0 = Date.now();
    while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${GPORT}/status`)).ok) break; } catch {} await new Promise(r => setTimeout(r, 150)); }
  });
  after(() => { try { proc && proc.kill('SIGKILL'); } catch {} try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });
  const hit = (n, xff) => fetch(`http://127.0.0.1:${GPORT}/link-preview?url=${encodeURIComponent('http://127.0.0.1:' + (20000 + n) + '/')}`, { headers: { 'x-forwarded-for': xff } }).then(r => r.status);

  it('allows 5 outbound-bound requests, refuses the 6th, and a DIFFERENT x-forwarded-for is STILL refused', async () => {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push(await hit(i, '203.0.113.' + (10 + i)));
    assert.ok(codes.every(c => c === 200), 'under the cap every request should reach the handler, got ' + codes.join(','));
    assert.equal(await hit(5, '203.0.113.99'), 429, 'the 6th outbound-bound request in a minute was not refused');
    assert.equal(await hit(6, '198.51.100.9'), 429, 'a fresh x-forwarded-for minted a fresh bucket: the cap is bypassable by a header');
  });

  it('a CACHED preview makes no outbound call, so it is free even after the cap is hit', async () => {
    assert.equal(await hit(0, '192.0.2.1'), 200, 'a cache hit was counted against the outbound budget');
  });
});
