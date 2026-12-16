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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
