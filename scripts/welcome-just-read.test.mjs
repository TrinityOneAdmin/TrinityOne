// "JUST READ THE BIBLE": the welcome screen's way out reads as what it is in a web browser, and is unchanged in the app.
// Run: node --test scripts/welcome-just-read.test.mjs
// The real IdentityOnboarding is RENDERED (CLAUDE.md rule 3: no assertion matches text in app/*.jsx). What this file claims:
// which words the welcome screen shows (web vs Capacitor), which handler each button carries, and that the wizard's step-0 link is
// untouched. It does NOT claim where a click LANDS: that is scripts/welcome-just-read-app.test.mjs (real browser) and
// scripts/member-walkthrough.test.mjs (App's own handlers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find, button } from './render-jsx-screen.mjs';

const Stub = (n) => function S(p) { return { type: n, props: p, kids: [] }; };
function welcome(native) {
  const { React, draw } = miniReact();
  const win = { addEventListener() {}, removeEventListener() {}, innerWidth: 360,
    TrinityIdentity: { current: null, locked: false, hasPin: () => false, isLocked: () => false, canRemember: () => false, rememberDays: 30 },
    Fellowship: { ready: Promise.resolve() } };
  if (native) win.Capacitor = { isNativePlatform: () => true };
  const globals = { React, console, setTimeout, clearTimeout, setInterval, clearInterval, useDialogA11y: () => {},
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null, createElement: () => ({ style: {} }) },
    navigator: { userAgent: '', clipboard: null }, location: { search: '', hostname: 'x', href: 'https://localhost/' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 },
    fetch: async () => ({ ok: false, json: async () => ({}) }), cx: (...a) => a.filter(Boolean).join(' '),
    ...Object.fromEntries(['UserAvatar','AvatarPicker','Chip','Toast','BottomSheet','Overlay'].map(n => [n, Stub(n)])), Sheet: Stub('Sheet'), IconBtn: Stub('IconBtn'), Halo: Stub('Halo'), SectionLabel: Stub('SectionLabel'),
    lsGet: (k, d) => d, lsSet: () => {}, window: win };
  const { IdentityOnboarding } = loadScreen('app/identity.jsx', ['IdentityOnboarding'], globals);
  const onSkip = () => {}, onJustRead = () => {};
  const tree = draw(IdentityOnboarding, { open: true, onDone() {}, onSkip, onJustRead });
  assert.match(texts(tree).join(' '), /Welcome to TrinityOne/, 'not the welcome screen: re-anchor');
  return { tree, draw, IdentityOnboarding, onSkip, onJustRead };
}
const SUB = 'No sign-up needed. You can set up later.';

test('web: the link reads "Just read the Bible" with the sub-line, and its handler is onJustRead', () => {
  const { tree, onJustRead } = welcome(false);
  const words = texts(tree).join(' | ');
  assert.match(words, /Just read the Bible/);
  assert.ok(words.includes(SUB), 'the sub-line is not under the link');
  assert.ok(!/Skip setup for now/.test(words), 'the old wording is still on the web welcome screen');
  const b = find(tree, n => n.props && n.props['data-welcome-skip'] === '1')[0];
  assert.ok(b, 'the welcome link carries no data-welcome-skip');
  assert.equal(b.props.onClick, onJustRead, 'the web link is not wired to onJustRead');
});

test('native (Capacitor): unchanged "Skip setup for now", no sub-line, handler is onSkip', () => {
  const { tree, onSkip } = welcome(true);
  const words = texts(tree).join(' | ');
  assert.match(words, /Skip setup for now/);
  assert.ok(!/Just read the Bible/.test(words) && !words.includes(SUB), 'the app shows the web wording');
  const b = find(tree, n => n.props && n.props['data-welcome-skip'] === '1')[0];
  assert.equal(b.props.onClick, onSkip, 'the app link is not wired to onSkip');
});

test('web, no onJustRead given: falls back to the old link and handler (App must supply it)', () => {
  const { React, draw } = miniReact();
  // same stubs, but without onJustRead
  const w = welcome(false);
  const tree = w.draw(w.IdentityOnboarding, { open: true, onDone() {}, onSkip: w.onSkip });
  const b = find(tree, n => n.props && n.props['data-welcome-skip'] === '1')[0];
  assert.equal(b.props.onClick, w.onSkip);
  assert.match(texts(tree).join(' '), /Skip setup for now/);
});

test('the wizard step-0 link still reads "Skip setup for now" on the web and is wired to onSkip', () => {
  const w = welcome(false);
  const nb = button(w.tree, 'I’m new here')[0];
  assert.ok(nb, 'no "I’m new here" choice');
  nb.props.onClick();
  const t2 = w.draw(w.IdentityOnboarding, { open: true, onDone() {}, onSkip: w.onSkip, onJustRead: w.onJustRead });
  const words = texts(t2).join(' | ');
  assert.ok(!/Welcome to TrinityOne/.test(words), 'still on the welcome screen: the click did not reach step 0');
  const skip = button(t2, 'Skip setup for now')[0];
  assert.ok(skip, 'step 0 lost its "Skip setup for now" link');
  assert.equal(skip.props.onClick, w.onSkip, 'step 0 is not wired to onSkip');
  assert.ok(!words.includes(SUB), 'the sub-line leaked onto step 0');
});
