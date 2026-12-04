// THE CONSOLE DRAWS A PLANNING CARD ONLY FROM THE CHURCH — AND DRAWS IT THE WAY THE MEMBER APP DOES.
// Run: node --test scripts/a-console-draws-a-planning-card-only-from-the-church.test.mjs
//
// Nothing on the relay restricts a ['card'] tag, so the console's subscribeGroupChat vouches for a card's author:
// finance statements were already church-only (a-member-cannot-forge-a-church-statement-in-the-console); a PLANNING card is
// the church speaking too, so it follows the same rule. The shipped subscribeGroupChat (vendor/steward.js, bundle names) is
// lifted and its output fed into the REAL GroupChatModal + ConsolePlanningCard (compiled from app/*.jsx with the build's
// esbuild) and drawn. Every assertion reads the drawn tree. Model: the finance test named above.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { loadComponent, Stub, settle, ROOT } from './console-component-rig.mjs';
import { miniReact, texts, find, button } from './render-jsx-screen.mjs';
import { fnBody } from './test-slice.mjs';

const STEWARD = readFileSync(join(ROOT, 'vendor/steward.js'), 'utf8');
const CHURCH = 'c'.repeat(64), MEMBER = 'a'.repeat(64), STEW = 'd'.repeat(64);
const LONG = Array.from({ length: 30 }, (_, i) => 'Line ' + (i + 1) + ' of the plan').join('\n');
const ENV = { type: 'planning', id: 'p1', title: 'Easter weekend plan', subtitle: 'Fri 3 – Sun 5 April', text: LONG };
const BODY = 'PLAIN FALLBACK BODY';
const cardTag = (env = ENV) => ['card', '1', JSON.stringify(env)];

function engine(src = STEWARD) {
  const body = fnBody(src, 'subscribeGroupChat(groupId, onMsgs) {', 'subscribeGroupChat');
  let onevent = null;
  const pool = { subscribeMany: (r, f, h) => { if (f.some(x => x.kinds && x.kinds.includes(1))) onevent = h.onevent; return { close() {} }; } };
  const scope = { pool, relays: () => [], pub: CHURCH, _skeys: {}, decrypt3: () => { throw new Error('no'); },
    _careRoster: new Set(), _careRosterKnown: false, _memberEmitters: new Set(),
    setTimeout: () => 0, clearTimeout() {}, Map, Set, JSON,
    window: { Steward: { subscribeHidden: (cb) => { cb(new Set()); return () => {}; } } } };
  const api = new Function('scope', 'with (scope) { return ({ ' + body + ' }); }')(scope);
  const ev = (id, by, content, extra = [], ts = 1) => ({ kind: 1, id, pubkey: by, content, created_at: ts, tags: [['t', 'g1'], ['p', CHURCH], ...extra] });
  return { api, scope, ev, send: (e) => onevent(e) };
}
function loadCards(React) {
  const js = execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [join(ROOT, 'app/stew-cards.jsx'), '--jsx=transform', '--format=cjs', '--log-level=error'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const m = { exports: {} };
  new Function('React', 'ReactDOM', 'document', 'Icon', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', 'module', 'exports', js + '\nmodule.exports = { ConsoleCard, ConsoleFinanceCard, ConsolePlanningCard, cardRenderable, consolePlanningClean };')(React, { createPortal: (el) => el }, { querySelector: () => null }, () => null, { addEventListener() {}, removeEventListener() {} }, () => 0, () => {}, m, m.exports);
  return m.exports;
}
async function screen(eng, events, quoteCalls = []) {
  const { React, draw } = miniReact();
  const cards = loadCards(React);
  const win = {
    Steward: { pubkey: CHURCH, stewardLabels: () => ({}),
      subscribeGroupChat: (id, cb) => eng.api.subscribeGroupChat(id, cb),
      subscribeGroupPin: (id, cb) => { cb(null); return () => {}; }, subscribeGroupEvents: (id, cb) => { cb([]); return () => {}; },
      publishPost: () => Promise.resolve({ id: 'e1' }) },
    useStewardMembers: () => [{ pubkey: MEMBER, name: 'Mallory' }], useStewardChurch: () => ({ name: 'Grace', accent: '#8bd3c7' }),
    useStewardStewards: () => [], dispatchEvent: () => true, addEventListener() {}, removeEventListener() {},
  };
  const replyKit = { quote: (o) => { quoteCalls.push(o); return null; }, bar: () => null, cue: () => null, style: () => ({}), dotsProps: () => ({}) };
  const mod = await loadComponent('app/stew-dashboard.jsx', ['function GroupChatModal({ group, onClose }) {', 'function groupIcon('], {
    React, window: win, CustomEvent, setTimeout, clearTimeout, document: { addEventListener() {}, removeEventListener() {} },
    TrinityReplyKit: replyKit, Icon: Stub('Icon'), SkBadge: Stub('SkBadge'), useStewDialog: () => ({}),
    ConsoleCard: cards.ConsoleCard, ConsoleFinanceCard: cards.ConsoleFinanceCard, cardRenderable: cards.cardRenderable,
  });
  const props = { group: { id: 'g1', name: 'Whole Church', kind: 'group' }, onClose() {} };
  const paint = () => draw(mod.GroupChatModal, props);
  paint(); await settle();
  for (const e of events) eng.send(e);
  await settle(); paint(); await settle();
  return { paint, seen: () => texts(paint()).join(' | '), tree: () => paint() };
}
const drawn = (tree) => find(tree, n => n.props && n.props['data-console-card'] === 'planning').length;

test('the CHURCH’s planning card is drawn on the console: label, title, subtitle, body', async () => {
  const eng = engine(); eng.scope._careRosterKnown = true;
  const s = await screen(eng, [eng.ev('p1', CHURCH, BODY, [cardTag()])]);
  assert.equal(drawn(s.tree()), 1, 'no planning card on the console');
  const seen = texts(s.tree());
  assert.ok(seen.includes('Planning')); assert.ok(seen.includes('Easter weekend plan')); assert.ok(seen.includes('Fri 3 – Sun 5 April')); assert.ok(seen.includes(LONG));
});

test('a rostered STEWARD’s planning card is drawn too, once the roster is known', async () => {
  const eng = engine(); eng.scope._careRoster = new Set([STEW]); eng.scope._careRosterKnown = true;
  const s = await screen(eng, [eng.ev('p1', STEW, BODY, [cardTag()])]);
  assert.equal(drawn(s.tree()), 1);
});

test('a MEMBER-authored planning card is NOT drawn on the console — its plain body shows', async () => {
  const eng = engine(); eng.scope._careRoster = new Set([STEW]); eng.scope._careRosterKnown = true;
  const s = await screen(eng, [eng.ev('p1', MEMBER, 'FORGED PLANNING BODY', [cardTag()])]);
  assert.equal(drawn(s.tree()), 0, 'a member forged the church’s planning card on the stewards’ console');
  assert.match(s.seen(), /FORGED PLANNING BODY/);
});

test('"Read full document" opens the whole text in a reader sheet, and Back shuts it', async () => {
  const eng = engine(); eng.scope._careRosterKnown = true;
  const s = await screen(eng, [eng.ev('p1', CHURCH, BODY, [cardTag()])]);
  const body = (t) => find(t, n => n.props && n.props.style && n.props.style.WebkitLineClamp === 8);
  const dialogs = (t) => find(t, n => n.props && n.props.role === 'dialog');
  assert.equal(body(s.tree()).length, 1, 'the console body is not clamped to eight lines');
  assert.equal(dialogs(s.tree()).length, 0, 'the reader is open before anyone asked');
  button(s.tree(), 'Read full document')[0].props.onClick({ stopPropagation() {} });
  const d = dialogs(s.tree());
  assert.equal(d.length, 1, 'the link did not open the reader');
  assert.ok(texts(d[0]).includes(LONG), 'the reader does not carry the full text');
  find(d[0], n => n.type === 'button' && n.props['aria-label'] === 'Back')[0].props.onClick();
  assert.equal(dialogs(s.tree()).length, 0, 'Back did not shut the reader');
});

test('a reply quoting a planning card quotes "Planning · <title>", not the document', async () => {
  const eng = engine(); eng.scope._careRosterKnown = true;
  const quotes = [];
  await screen(eng, [eng.ev('p1', CHURCH, BODY, [cardTag()], 1), eng.ev('r1', CHURCH, 'thanks', [['e', 'p1', '', 'reply']], 2)], quotes);
  const q = quotes.map(c => c.text).filter(Boolean).join(' | ');
  assert.match(q, /Planning · Easter weekend plan/);
  assert.doesNotMatch(q, /Line 12/);
});

test('the text is DATA on the console too: markup becomes text, caps and bidi stripping match the member app', async () => {
  const eng = engine(); eng.scope._careRosterKnown = true;
  const evil = { ...ENV, title: 'T‮' + 'x'.repeat(300), text: '<img src=x onerror=alert(1)>' };
  const s = await screen(eng, [eng.ev('p1', CHURCH, BODY, [cardTag(evil)])]);
  assert.equal(find(s.tree(), n => n.type === 'img').length, 0);
  assert.ok(texts(s.tree()).includes('<img src=x onerror=alert(1)>'));
  const t = texts(s.tree()).find(x => x.startsWith('Tx'));
  assert.equal(t.length, 120, 'the title was not capped at 120 / the bidi override was not stripped');
});

test('a church planning card with nothing drawable shows the plain body, never an empty card', async () => {
  const eng = engine(); eng.scope._careRosterKnown = true;
  const s = await screen(eng, [eng.ev('p1', CHURCH, 'EMPTY CARD BODY', [cardTag({ type: 'planning', title: '', text: '' })])]);
  assert.equal(drawn(s.tree()), 0);
  assert.match(s.seen(), /EMPTY CARD BODY/);
});

test('DELETION: with the author check ignoring planning cards, a forged one is drawn — so the pair above is pinned to it', async () => {
  const slice = fnBody(STEWARD, 'subscribeGroupChat(groupId, onMsgs) {', 'subscribeGroupChat');
  const ANCHOR = 'const cardFor = (card, by) =>';
  assert.equal(slice.split(ANCHOR).length - 1, 1, 'the anchor is not unique in subscribeGroupChat - re-scope');
  const sab = STEWARD.replace(slice, slice.replace(ANCHOR, 'const cardFor = (card, by) => card; const _unused = (card, by) =>'));
  assert.notEqual(sab, STEWARD);
  const eng = engine(sab); eng.scope._careRosterKnown = true;
  const s = await screen(eng, [eng.ev('p1', MEMBER, 'FORGED', [cardTag()])]);
  assert.equal(drawn(s.tree()), 1, 'with the check gone the forged card must draw');
});

test('the shipped bundle vouches for planning as well as finance (a stale bundle fails here)', () => {
  const slice = fnBody(STEWARD, 'subscribeGroupChat(groupId, onMsgs) {', 'subscribeGroupChat');
  assert.match(slice, /card\.type === "planning"/, 'vendor/steward.js still trusts any author’s planning card — rebuild with scripts/build-steward.sh');
});
