// A PINNED PLANNING CARD BANNER IS ITS TITLE, NOT THE WHOLE DOCUMENT. Run:
//   node --test scripts/a-pinned-planning-card-is-a-summary.test.mjs
//
// A planning card carries up to 12,000 characters. Pinned unsummarised, the top of a group's chat would show
// the whole document. Both pin builders store `Planning · <title>` for a planning card and leave every other
// message exactly as before. Same technique as a-pinned-finance-card-is-a-summary-not-the-body: the shipped
// functions are LIFTED out of the REBUILT bundles (vendor/*.js — dead code is removed there, so this reads what
// the apps actually load) and run.
//
// Users of the code touched (rule 2): steward pinPost <- GroupChatModal doPin (app/stew-dashboard.jsx);
// member pinPost <- the pin action in app/screens-chat.jsx. Their render sites are unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';

const STEWARD = readFileSync(new URL('../vendor/steward.js', import.meta.url), 'utf8');
const FELLOWSHIP = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');
const CHURCH = 'c'.repeat(64);
const LONG = 'Set-up rota for Easter weekend. '.repeat(300);   // ~9,600 characters
const CARD = { type: 'planning', id: 'plan1', title: 'Easter weekend plan', subtitle: 'Fri 3 - Sun 5 April', text: LONG };

function runStewardPin(body, msg) {
  let published = null;
  const scope = { sk: new Uint8Array(32).fill(1), now: () => 1000, publish: (e) => { published = e; return Promise.resolve(e); },
    feChurch: (e) => e, PIN_D: 'trinityone/pin:', NET: 'net', pub: CHURCH, JSON, Promise };
  const fn = new Function('scope', 'with (scope) { return ({ ' + body + ' }); }')(scope);
  fn.pinPost('g1', msg);
  return JSON.parse(published.content);
}
const stewardPin = (msg) => runStewardPin(fnBody(STEWARD, 'pinPost(groupId, msg) {', 'pinPost'), msg);

async function runMemberPin(body, msg) {
  const scope = { sk: new Uint8Array(32).fill(1), window: { Fellowship: { ready: Promise.resolve() } }, toPub: (x) => x,
    finalizeEvent2: (e) => e, _monotonicF: (e) => e, NET: 'net', _publishBounded: () => Promise.resolve(), publishSetFor: () => [],
    _pubReason: () => 'x', console, JSON, Math, Date, Promise };
  const fn = new Function('scope', 'with (scope) { return ({ ' + body + ' }); }')(scope);
  const r = await fn.pinPost(CHURCH, 'g1', msg);
  return JSON.parse(r.evt.content);
}
const memberPin = (msg) => runMemberPin(fnBody(FELLOWSHIP, 'async pinPost(churchNpub, groupId, msg) {', 'pinPost'), msg);

test('CONSOLE: pinning a planning card stores its title, not the document', () => {
  const pin = stewardPin({ id: 'm1', text: LONG, card: CARD, by: CHURCH, ts: 7 });
  assert.equal(pin.text, 'Planning · Easter weekend plan');
  assert.ok(pin.text.length < 200, 'the banner still carries the document');
  assert.equal(pin.msgId, 'm1');
});

test('MEMBER: pinning a planning card stores its title, not the document', async () => {
  const pin = await memberPin({ id: 'm1', text: LONG, card: CARD, pubkey: 'author' });
  assert.equal(pin.text, 'Planning · Easter weekend plan');
});

test('a planning card with no usable title falls back to the plain body (both)', async () => {
  for (const card of [{ type: 'planning', title: '' }, { type: 'planning', title: '   ' }, { type: 'planning', title: 7 }, { type: 'planning' }]) {
    assert.equal(stewardPin({ id: 'x', text: 'PLAIN', card, by: CHURCH }).text, 'PLAIN');
    assert.equal((await memberPin({ id: 'x', text: 'PLAIN', card, pubkey: 'a' })).text, 'PLAIN');
  }
});

test('a plain message and a finance card are unchanged by the planning branch (both)', async () => {
  assert.equal(stewardPin({ id: 'p', text: 'Chairs on Sunday?', by: CHURCH }).text, 'Chairs on Sunday?');
  assert.equal((await memberPin({ id: 'p', text: 'Chairs on Sunday?', pubkey: 'a' })).text, 'Chairs on Sunday?');
  const fin = { type: 'finance', title: 'Grace', periodLabel: 'Q4 2026' };
  assert.equal(stewardPin({ id: 'f', text: 'BIG DUMP', card: fin, by: CHURCH }).text, 'Grace · Financial statement · Q4 2026');
  assert.equal((await memberPin({ id: 'f', text: 'BIG DUMP', card: fin, pubkey: 'a' })).text, 'Grace · Financial statement · Q4 2026');
});

test('a very long title is capped in the banner', () => {
  const pin = stewardPin({ id: 'm', text: 'x', card: { type: 'planning', title: 'T'.repeat(500) }, by: CHURCH });
  assert.equal(pin.text.length, 'Planning · '.length + 120);
});
