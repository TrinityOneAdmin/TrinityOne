// "I'M HERE TO HELP" IS A FLOATING BUTTON + SHEET ON THE CARE TAB (owner 2026-12-06).
//   Run: node --test scripts/the-help-offer-is-a-floating-button.test.mjs
// POINT OF USE (rule 1): the REAL CareCard, embedded, rendered through the miniature React. Nothing here
// matches text in app/*.jsx (rule 3); every claim is about a rendered tree or a stub the screen really called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find, button } from './render-jsx-screen.mjs';

const Stub = (n) => function S(p) { return { type: n, props: p, kids: [] }; };
const ME = 'm'.repeat(64), RECIP = 'r'.repeat(64);
const NEED = { id: 'n1', type: 'meals', status: 'open', recipient: RECIP, startDate: '2026-10-05', endDate: '2026-10-06', meals: ['dinner'], title: 'Meals for the Okafor family' };
const tick = () => new Promise(r => setTimeout(r, 0));

function card({ focus = true, minorState = 'adult', isMinor = false, embedded = true, needs = [NEED], avail = [], setAvail } = {}) {
  const { React, draw } = miniReact();
  const globals = {
    React, console, setTimeout, clearTimeout, setInterval, clearInterval,
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
    ChurchBadge: Stub('ChurchBadge'),
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null },
    navigator: { userAgent: '' }, location: { search: '', hostname: 'x' },
    localStorage: { getItem: (k) => (k === 'trinityone.care.sec.need' || k === 'trinityone.care.sec.give') ? '1' : null, setItem() {}, removeItem() {} },
    lsGet: (k, d) => d, lsSet: () => {}, cx: (...a) => a.filter(Boolean).join(' '),
    SectionLabel: Stub('SectionLabel'), Halo: Stub('Halo'), Sheet: Stub('Sheet'), IconBtn: Stub('IconBtn'),
    useTrinityAudio: () => ({ track: null, playing: false }),
    todayISO: () => '2026-10-02', fetch: async () => ({ ok: false, json: async () => ({}) }),
    window: { addEventListener() {}, removeEventListener() {}, innerWidth: 360,
      Fellowship: { myPubkey: ME, churchPub: 'c'.repeat(64), subscribeCareRequests: (cb) => { cb([]); return () => {}; }, childCareAudience: async () => [] },
      TrinityData: { NOTIFICATIONS: [], PLANS: [], VOTD_POOL: [] },
      Bible: { parseRef: () => null, loaded: false, books: () => [], getVerses: () => [], maxChapter: () => 1, activeVersion: 'WEB', refLabel: () => '', defaultLoc: () => ({ book: 43, chap: 1 }) } },
  };
  const { CareCard } = loadScreen('app/screens-today.jsx', ['CareCard'], globals);
  const calls = [], toasts = [];
  const ctx = { church: { npub: 'npub1church' }, toast: (m) => toasts.push(m), connTick: 0, churchRosters: [], minorState,
    safeguard: { minors: [], approved: [], guardians: {}, isMinor, minorsKnown: true },
    care: { myPub: ME, settings: { enabled: true, visibility: 'church' }, needs, slots: [], skips: [], avail,
      fill() {}, clearFill() {}, skip() {}, clearSkip() {},
      setAvail: (...a) => { calls.push(['set', ...a]); return setAvail ? setAvail(...a) : Promise.resolve({ ok: true }); },
      clearAvail: () => { calls.push(['clear']); return Promise.resolve({ ok: true }); } } };
  if (focus) ctx.careFocus = 'n1';   // deep-link: opens the need so its "I’ll help" rows render
  const props = { ctx, embedded };
  draw(CareCard, props);
  const redraw = () => draw(CareCard, props);
  const fab = (t) => find(t, n => n.type === 'button' && n.props && n.props['aria-label'] === 'I’m here to help' && n.props['data-care-help-fab'] !== undefined);
  const sheet = (t) => find(t, n => n.props && n.props['data-care-help-sheet'] !== undefined);
  return { calls, toasts, redraw, fab, sheet, words: (t) => texts(t).join(' | ') };
}

test('an ADULT sees the floating "I’m here to help" button, and the offer is NOT inline before it is tapped', () => {
  const c = card(); const t = c.redraw();
  assert.equal(c.fab(t).length, 1, 'no floating button. Screen: ' + c.words(t));
  assert.equal(c.sheet(t).length, 0, 'the sheet is open before anyone tapped');
  assert.doesNotMatch(c.words(t), /Willing to lend a hand/, 'the offer card is still inline');
  assert.doesNotMatch(c.words(t), /If you can help/, 'the old heading survived');
  assert.match(c.words(t), /Ways to help/);
});

test('open needs still render inline for the adult (only the offer moved)', () => {
  const c = card(); const t = c.redraw();
  assert.match(c.words(t), /Sign up for a day/);
  assert.ok(button(t, 'I’ll help').length >= 1, 'sign-up rows went missing');
});

test('tapping the button opens the sheet straight on the REAL form; saving reaches care.setAvail and closes the sheet', async () => {
  const c = card(); let t = c.redraw();
  c.fab(t)[0].props.onClick();
  t = c.redraw();
  assert.equal(c.sheet(t).length, 1, 'the sheet did not open');
  assert.match(c.words(c.sheet(t)), /What can you help with\?/, 'sheet did not open on the form');
  button(c.sheet(t), 'Meals')[0].props.onClick(); t = c.redraw();
  button(c.sheet(t), 'I’m available')[0].props.onClick();
  await tick(); await tick();
  assert.equal(c.calls.length, 1); assert.deepEqual(c.calls[0][1], ['meals']);
  t = c.redraw();
  assert.equal(c.sheet(t).length, 0, 'the sheet stayed open after a confirmed save');
});

test('a FAILED save keeps the sheet open and tells the member (close only on success)', async () => {
  const c = card({ setAvail: async () => ({ ok: false, reason: 'no-key' }) }); let t = c.redraw();
  c.fab(t)[0].props.onClick(); t = c.redraw();
  button(c.sheet(t), 'Meals')[0].props.onClick(); t = c.redraw();
  button(c.sheet(t), 'I’m available')[0].props.onClick();
  await tick(); await tick();
  t = c.redraw();
  assert.equal(c.sheet(t).length, 1, 'a failed save closed the sheet');
  assert.equal(c.toasts.length, 1, 'the member was not told the save failed');
});

test('Cancel closes the sheet and the scrim closes it; calls nothing', () => {
  const c = card(); let t = c.redraw();
  c.fab(t)[0].props.onClick(); t = c.redraw();
  button(c.sheet(t), 'Cancel')[0].props.onClick(); t = c.redraw();
  assert.equal(c.sheet(t).length, 0);
  c.fab(t)[0].props.onClick(); t = c.redraw();
  c.sheet(t)[0].props.onClick(); t = c.redraw();
  assert.equal(c.sheet(t).length, 0, 'the scrim did not close the sheet');
  assert.equal(c.calls.length, 0);
});

test('already listed: the sheet shows "You’re ready to help"; Take a break calls clearAvail and closes it', async () => {
  const c = card({ avail: [{ pubkey: ME, tags: ['meals'], note: '', ts: 5, dates: null }] }); let t = c.redraw();
  assert.equal(c.fab(t).length, 1);
  c.fab(t)[0].props.onClick(); t = c.redraw();
  assert.match(c.words(c.sheet(t)), /You’re ready to help/);
  button(c.sheet(t), 'Take a break')[0].props.onClick();
  await tick(); await tick();
  assert.deepEqual(c.calls, [['clear']]);
  assert.equal(c.sheet(c.redraw()).length, 0);
});

for (const [label, args] of [['a confirmed MINOR', { minorState: 'minor', isMinor: true }], ['a MAYBE-child', { minorState: 'maybe' }]]) {
  test(`${label} is offered NO floating button`, () => {
    const c = card(args); const t = c.redraw();
    assert.equal(c.fab(t).length, 0, 'A CHILD WAS OFFERED THE HELP BUTTON. Screen: ' + c.words(t));
    assert.equal(button(t, 'I’m here to help').length, 0);
  });
}

test('the Today (non-embedded) card renders no floating button', () => {
  const c = card({ embedded: false }); assert.equal(c.fab(c.redraw()).length, 0);
});
