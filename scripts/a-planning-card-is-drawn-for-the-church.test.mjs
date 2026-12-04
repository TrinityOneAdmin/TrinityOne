// A PLANNING CARD IS DRAWN FOR THE CHURCH — AND ONLY FOR THE CHURCH.
//   Run: node --test scripts/a-planning-card-is-drawn-for-the-church.test.mjs
//
// A steward shares a planning document into a group's chat as a kind-1 carrying ['card','1',{type:'planning',…}].
// The member app (app/screens-chat.jsx) draws it as a designed card: a PLANNING label, the title, the subtitle,
// the body clamped to eight lines and a "Read full document" link that opens the whole text in a sheet.
//
// CLAUDE.md rule 1 (test at the point of USE) and rule 3 (no text matching in app/*.jsx): the REAL screen is compiled
// with esbuild and drawn through the miniature React in render-jsx-screen.mjs; every assertion reads the tree that
// came back, so deleting the card from the screen — the dispatch in ChatCardBubble, the author-table entry, the
// preview, the search — fails here. Model: a-finance-statement-renders-as-a-branded-card.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find, button } from './render-jsx-screen.mjs';

const CHURCH = 'c'.repeat(64);
const MEMBER = 'a'.repeat(64);
const LONG = Array.from({ length: 30 }, (_, i) => 'Line ' + (i + 1) + ' of the Easter plan').join('\n');
const ENV = { type: 'planning', id: 'plan1', title: 'Easter weekend plan', subtitle: 'Fri 3 – Sun 5 April', text: LONG };
const BODY = 'Easter weekend plan\nFri 3 – Sun 5 April\n\n' + LONG;
const CTX = { church: { id: CHURCH, npub: CHURCH, name: 'Grace', accent: '#8bd3c7' }, shareText() {} };

const globalsFor = (React) => ({
  React,
  window: {
    Fellowship: { myPubkey: 'mehex', displayFor: (p) => (p === CHURCH ? { handle: 'Grace', isChurch: true } : { handle: 'x', isChurch: false }) },
    addEventListener() {}, removeEventListener() {},
  },
  Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
  UserAvatar: () => null,
  safeCssColor: (c, f) => (typeof c === 'string' && (/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6})$/.test(c.trim()) || /^var\(--[\w-]+\)$/.test(c.trim())) ? c.trim() : (f || 'var(--clay)')),
  safeImgUrl: (v) => '',
  ReactDOM: { createPortal: (el) => el }, document: { querySelector: () => null },
  setTimeout: () => 0, clearTimeout: () => {},
});
const load = (React) => loadScreen('app/screens-chat.jsx', ['Bubble', 'evtToMsg', 'chatCardKind', 'planningCardClean', 'chatActivityPreview', 'searchableText'], globalsFor(React));
const ev = (by, env = ENV, body = BODY) => ({ id: 'e1', pubkey: by, created_at: 1760000000, tags: [['t', 'net'], ['t', 'g1'], ['p', CHURCH], ['card', '1', JSON.stringify(env)]], content: body });
const bubble = (mod, draw, m) => draw(mod.Bubble, { m, ctx: CTX, summary: [], live: false });

test('chatCardKind: a planning card is drawn for the church and for nobody else', () => {
  const { React } = miniReact();
  const mod = load(React);
  assert.equal(mod.chatCardKind(ENV, CHURCH), 'planning');
  assert.equal(mod.chatCardKind(ENV, MEMBER), null, 'a member’s planning card was drawn as the church’s');
});

test('the church’s planning card renders the label, title, subtitle and body — and the plain body is not what is drawn', () => {
  const { React, draw } = miniReact();
  const mod = load(React);
  const tree = bubble(mod, draw, mod.evtToMsg(ev(CHURCH)));
  const seen = texts(tree);
  assert.ok(seen.includes('Planning'), 'the PLANNING label is not on the card');
  assert.ok(seen.includes('Easter weekend plan'), 'the title is not on the card');
  assert.ok(seen.includes('Fri 3 – Sun 5 April'), 'the subtitle is not on the card');
  assert.ok(seen.includes(LONG), 'the body is not on the card as one text block');
  assert.equal(find(tree, n => n.props && n.props['data-chat-card'] === 'planning').length, 1, 'no planning card in the tree');
});

test('the body is clamped to eight lines and keeps its line breaks', () => {
  const { React, draw } = miniReact();
  const mod = load(React);
  const tree = bubble(mod, draw, mod.evtToMsg(ev(CHURCH)));
  const body = find(tree, n => n.props && n.props.style && n.props.style.WebkitLineClamp === 8);
  assert.equal(body.length, 1, 'the body is not clamped to eight lines');
  assert.equal(body[0].props.style.whiteSpace, 'pre-wrap');
});

test('"Read full document" opens the whole text in a sheet, and Back shuts it', () => {
  const { React, draw } = miniReact();
  const mod = load(React);
  const m = mod.evtToMsg(ev(CHURCH));
  let tree = bubble(mod, draw, m);
  assert.equal(find(tree, n => n.props && n.props.role === 'dialog').length, 0, 'the reader is open before anyone asked');
  const link = button(tree, 'Read full document');
  assert.equal(link.length, 1, 'no "Read full document" link on a long document');
  link[0].props.onClick({ stopPropagation() {} });
  tree = bubble(mod, draw, m);
  const dialog = find(tree, n => n.props && n.props.role === 'dialog');
  assert.equal(dialog.length, 1, 'the link did not open the reader');
  assert.ok(texts(dialog[0]).includes(LONG), 'the reader does not carry the full text');
  const close = find(dialog[0], n => n.type === 'button' && n.props['aria-label'] === 'Back');
  assert.equal(close.length, 1);
  close[0].props.onClick();
  tree = bubble(mod, draw, m);
  assert.equal(find(tree, n => n.props && n.props.role === 'dialog').length, 0, 'Back did not shut the reader');
});

test('a SHORT document has no "Read full document" link — nothing is cut off', () => {
  const { React, draw } = miniReact();
  const mod = load(React);
  const short = { ...ENV, text: 'Set up 7am.' };
  const tree = bubble(mod, draw, mod.evtToMsg(ev(CHURCH, short, 'x')));
  assert.equal(button(tree, 'Read full document').length, 0);
  assert.ok(texts(tree).includes('Set up 7am.'));
});

test('a MEMBER-authored planning card is NOT drawn: the plain body shows and there is no card', () => {
  const { React, draw } = miniReact();
  const mod = load(React);
  const tree = bubble(mod, draw, mod.evtToMsg(ev(MEMBER, ENV, 'just a message')));
  assert.equal(find(tree, n => n.props && n.props['data-chat-card'] === 'planning').length, 0, 'a member forged the church’s planning card');
  assert.ok(texts(tree).includes('just a message'));
});

test('the text is DATA: markup in it becomes text, never an element', () => {
  const { React, draw } = miniReact();
  const mod = load(React);
  const evil = { ...ENV, title: '<b>bold</b>', text: '<img src=x onerror=alert(1)><script>1</script>' };
  const tree = bubble(mod, draw, mod.evtToMsg(ev(CHURCH, evil, 'x')));
  assert.equal(find(tree, n => n.type === 'img').length, 0);
  assert.equal(find(tree, n => n.type === 'script').length, 0);
  assert.equal(find(tree, n => n.props && 'dangerouslySetInnerHTML' in n.props).length, 0);
  assert.ok(texts(tree).includes('<img src=x onerror=alert(1)><script>1</script>'), 'the markup was not shown as plain text');
});

test('caps: title 120, subtitle 200, text 12000; bidi and zero-width controls are stripped; a card with nothing in it is no card', () => {
  const { React } = miniReact();
  const mod = load(React);
  const c = mod.planningCardClean({ type: 'planning', title: 'T'.repeat(500), subtitle: 'S'.repeat(500), text: 'x'.repeat(20000) });
  assert.equal(c.title.length, 120); assert.equal(c.subtitle.length, 200); assert.equal(c.text.length, 12000);
  const d = mod.planningCardClean({ type: 'planning', title: 'a‮b​c⁦d﻿e', text: 'x‪y' });
  assert.equal(d.title, 'abcde'); assert.equal(d.text, 'xy');
  assert.equal(mod.planningCardClean({ type: 'planning', title: '  ', text: '' }), null);
  assert.equal(mod.planningCardClean({ type: 'planning', title: 7, text: 9 }), null);
  assert.equal(mod.planningCardClean({ type: 'finance', title: 'x' }), null);
  assert.equal(mod.planningCardClean([]), null);
});

test('a church planning card with nothing drawable falls back to the plain body (never an empty card)', () => {
  const { React, draw } = miniReact();
  const mod = load(React);
  const tree = bubble(mod, draw, mod.evtToMsg(ev(CHURCH, { type: 'planning', title: '', text: '' }, 'plain fallback')));
  assert.equal(find(tree, n => n.props && n.props['data-chat-card'] === 'planning').length, 0);
  assert.ok(texts(tree).includes('plain fallback'));
});

test('the room list previews a church planning card as "Planning: <title>", not the whole document', () => {
  const { React } = miniReact();
  const mod = load(React);
  assert.equal(mod.chatActivityPreview(ev(CHURCH)), 'Planning: Easter weekend plan');
  assert.equal(mod.chatActivityPreview(ev(MEMBER, ENV, 'hello there')), 'hello there', 'a member’s forged card changed the preview');
  assert.equal(mod.chatActivityPreview({ id: 'x', pubkey: MEMBER, tags: [['k', 'verse']], content: '{}' }), '📖 Shared a verse', 'the other previews changed');
  assert.equal(mod.chatActivityPreview({ id: 'x', pubkey: MEMBER, tags: [], content: 'plain' }), 'plain');
});

test('search finds a planning card by its subtitle as well as its title', () => {
  const { React } = miniReact();
  const mod = load(React);
  const s = mod.searchableText(ev(CHURCH, { ...ENV, text: 'x' }, 'body words'));
  assert.match(s, /Easter weekend plan/); assert.match(s, /Fri 3 – Sun 5 April/); assert.match(s, /body words/);
});
