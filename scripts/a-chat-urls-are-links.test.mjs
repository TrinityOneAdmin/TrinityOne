// URLS IN CHAT MESSAGES ARE CLICKABLE LINKS (owner request 2026-11-30).
//   Run: node --test scripts/a-chat-urls-are-links.test.mjs
//
// Two layers, both on the SHIPPED code (no text-matching in app/*.jsx for behaviour — CLAUDE.md rule 3):
//   split()  the real app/linkify.jsx, compiled by esbuild and run;
//   render   the real Bubble in app/screens-chat.jsx drawn through the mini React, fed by the real evtToMsg, so
//            deleting the TrinityLinkify.render call from a bubble fails the matching test (rule 1).
// The one source-text check (no dangerouslySetInnerHTML) is a NEGATIVE: it can only fail by that word appearing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScreen, miniReact, find, texts } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const js = execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [join(ROOT, 'app/linkify.jsx'), '--jsx=transform', '--log-level=error'], { encoding: 'utf8' });
const opened = [];
const mkReact = { createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }) };
const L = new Function('React', 'window', js + '\nreturn TrinityLinkify;')(mkReact, { open: (...a) => opened.push(a) });

const urls = (t) => L.split(t).filter(s => s.t === 'url');
const same = (t) => assert.equal(L.split(t).map(s => s.v).join(''), t, 'round trip: ' + JSON.stringify(t));

test('a full URL is one url segment, href unchanged', () => {
  const s = L.split('https://example.com/a?b=1#c');
  assert.deepEqual(s, [{ t: 'url', v: 'https://example.com/a?b=1#c', href: 'https://example.com/a?b=1#c' }]);
});
test('www. and bare domains gain https://', () => {
  assert.equal(urls('www.example.com')[0].href, 'https://www.example.com/');
  assert.equal(urls('watch youtu.be/abc123 now')[0].href, 'https://youtu.be/abc123');
  assert.equal(urls('example.co.uk/x')[0].href, 'https://example.co.uk/x');
});
test('trailing punctuation stays outside; balanced parens stay inside', () => {
  const s = L.split('see https://x.com/a.');
  assert.equal(s[1].v, 'https://x.com/a');
  assert.equal(s[2].v, '.');
  assert.equal(urls('(go to https://x.com/a)')[0].v, 'https://x.com/a');
  assert.equal(urls('https://en.wikipedia.org/wiki/Foo_(bar)')[0].v, 'https://en.wikipedia.org/wiki/Foo_(bar)');
  assert.equal(urls('"https://x.com/a",')[0].v, 'https://x.com/a');
  assert.equal(urls('really? https://x.com/a?!')[0].v, 'https://x.com/a');
});
test('two URLs in one message', () => {
  const u = urls('first https://a.com and then www.b.org/p ok');
  assert.deepEqual(u.map(x => x.v), ['https://a.com', 'www.b.org/p']);
});
test('things that are NOT links', () => {
  for (const t of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'ftp://x.com', 'mailto:a@b.com', 'a@b.com',
    'e.g.', 'Mr.Smith', '3.14', 'John 3:16', 'file.txt', 'https://good.com@evil.com', 'good.com@evil.com', 'user:pw@x.com']) {
    assert.equal(urls(t).length, 0, 'linkified: ' + t);
    same(t);
  }
});
test('hostile strings only ever yield http(s) hrefs', () => {
  for (const t of ['<script>alert(1)</script> https://x.com/<img src=x onerror=alert(1)>', 'https://x.com/"onmouseover="alert(1)', 'JaVaScRiPt:alert(1) www.x.com',
    'https://', 'http://', 'www.', 'https://x.com/‮', 'HTTPS://X.COM']) {
    for (const s of L.split(t)) if (s.t === 'url') assert.match(s.href, /^https?:\/\//, t);
    same(t);
  }
});
test('non-strings come back unchanged / empty', () => {
  assert.deepEqual(L.split(null), []); assert.deepEqual(L.split(undefined), []); assert.deepEqual(L.split(42), []);
  assert.equal(L.render(null), null); assert.equal(L.render(undefined), undefined); assert.equal(L.render(7), 7);
});
test('caps: 20 links, and a 5000+ char text is not scanned; both round-trip', () => {
  const many = Array.from({ length: 30 }, (_, i) => 'https://a' + i + '.com').join(' ');
  assert.equal(urls(many).length, 20); same(many);
  const big = 'https://x.com ' + 'a'.repeat(5001);
  assert.equal(urls(big).length, 0); same(big);
});
test('round trip holds for ordinary and awkward text', () => {
  for (const t of ['hello', 'a\nb https://x.com/\nc', '  www.x.com  ', 'x.com. Next: y.org!', 'see (https://x.com/a_(b)).', '']) same(t);
});
test('render: <a> with the right attributes; click stops propagation, prevents default and opens', () => {
  const r = L.render('hi https://x.com/a ok');
  const a = r.find(n => n && n.type === 'a');
  assert.equal(a.props.href, 'https://x.com/a'); assert.equal(a.props.target, '_blank');
  assert.match(a.props.rel, /noopener/); assert.match(a.props.rel, /noreferrer/);
  let stopped = 0, prevented = 0; opened.length = 0;
  a.props.onClick({ stopPropagation() { stopped++; }, preventDefault() { prevented++; } });
  assert.deepEqual([stopped, prevented], [1, 1]);
  assert.deepEqual(opened, [['https://x.com/a', '_blank', 'noopener,noreferrer']]);
  assert.equal(r[0], 'hi '); assert.equal(r[2], ' ok');
});

// ── the real screen ──────────────────────────────────────────────────────────────────────────────────────────
const ME = 'a'.repeat(64), ANNA = 'b'.repeat(64), CHURCH = 'c'.repeat(64);
function draw(evt) {
  const { React, draw } = miniReact();
  const F = { myPubkey: ME, displayFor: () => ({ handle: 'Anna' }) };
  const mod = loadScreen('app/screens-chat.jsx', ['Bubble', 'evtToMsg'], {
    React, window: { Fellowship: F, addEventListener() {}, removeEventListener() {} },
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }), UserAvatar: () => null,
    safeCssColor: (c, f) => f || 'var(--clay)', safeImgUrl: () => '', setTimeout: () => 0, clearTimeout: () => {},
  });
  const m = mod.evtToMsg(evt);
  const ctx = { church: { id: CHURCH, name: 'St Bride’s', accent: '#C25A38', initials: 'SB' }, shareText() {}, openShare() {} };
  return draw(mod.Bubble, { m, ctx, summary: [], live: false });
}
const evt = (content, tags = []) => ({ id: 'e1', pubkey: ANNA, created_at: 1763000000, tags: [['t', 'trinityone'], ['t', 'g1'], ['p', CHURCH], ...tags], content });
const anchors = (tree) => find(tree, n => n.type === 'a');
const URL1 = 'https://example.com/x';

test('POINT OF USE: a plain message with a URL draws a real link', () => {
  const a = anchors(draw(evt('read ' + URL1 + ' tonight')));
  assert.equal(a.length, 1); assert.equal(a[0].props.href, URL1); assert.equal(a[0].props.target, '_blank');
});
test('POINT OF USE: a plain message with no URL draws none, and keeps its words', () => {
  const t = draw(evt('see you at 7.30 John 3:16'));
  assert.equal(anchors(t).length, 0);
  assert.ok(texts(t).join(' ').includes('see you at 7.30 John 3:16'));
});
test('POINT OF USE: a flagged notice draws a link', () => {
  const t = draw(evt('Pray: ' + URL1, [['k', 'prayer']]));
  assert.equal(anchors(t).length, 1);
});
test('POINT OF USE: a verse card links the sender\'s comment but never the scripture', () => {
  const v = { ref: 'John 3:16', text: 'See ' + URL1 + ' in scripture', version: 'BSB', comment: 'more at www.example.org/study' };
  const t = draw(evt(JSON.stringify(v), [['k', 'verse']]));
  const a = anchors(t);
  assert.equal(a.length, 1); assert.equal(a[0].props.href, 'https://www.example.org/study');
});
test('POINT OF USE: a note card links its note, not the quoted verse', () => {
  const c = { ref: 'John 3:16', text: 'quoted ' + URL1, note: 'my note www.example.org/n' };
  const t = draw(evt(JSON.stringify(c), [['k', 'note']]));
  const a = anchors(t);
  assert.equal(a.length, 1); assert.equal(a[0].props.href, 'https://www.example.org/n');
});
test('POINT OF USE: the sender\'s thoughts under a shared-verse card link', () => {
  const card = { type: 'verse', ref: 'John 3:16', text: 'For God so loved', version: 'BSB' };
  const body = '“For God so loved” — John 3:16 · BSB\n\nthoughts ' + URL1;
  const t = draw(evt(body, [['card', '1', JSON.stringify(card)]]));
  assert.equal(anchors(t).length, 1);
});
test('a poll question and options are NOT linkified', () => {
  const p = { question: 'Vote at ' + URL1, options: ['www.a.com', 'b.org'] };
  const t = draw(evt(JSON.stringify(p), [['k', 'poll']]));
  assert.equal(anchors(t).length, 0);
});
test('linkify.jsx never injects raw HTML; screens-chat.jsx still has only its one pre-existing use (the join-QR, built by our own code)', () => {
  assert.ok(!readFileSync(join(ROOT, 'app/linkify.jsx'), 'utf8').includes('dangerouslySetInnerHTML'));
  const chat = readFileSync(join(ROOT, 'app/screens-chat.jsx'), 'utf8');
  assert.equal(chat.split('dangerouslySetInnerHTML').length - 1, 1, 'a new raw-HTML use appeared in screens-chat.jsx');
  assert.ok(chat.includes('dangerouslySetInnerHTML={{ __html: ID.qrSVG('));
});
