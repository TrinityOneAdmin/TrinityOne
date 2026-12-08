// "JUST READ THE BIBLE", AT THE POINT OF USE: the WHOLE app (index.html off a throwaway gateway) in Chromium, a fresh profile that has
// never onboarded. Click the welcome link; the Read tab must be showing the Bible, no follow-a-church sheet may be open, the 4-step Bible
// tour starts, and a church can still be followed later from You. Nothing here matches text in app/*.jsx (CLAUDE.md rule 3).
// Run: node --test scripts/welcome-just-read-app.test.mjs      (ephemeral ports; the gateway serves the default BSB, so #rv-1 is real verse text)
//
// NATIVE IS NOT RUN HERE ON PURPOSE: the Capacitor core replaces window.Capacitor, so a browser stub cannot stand in for the app.
// The app's wording/handler is proved by welcome-just-read.test.mjs (own window stub) and its landing by member-walkthrough.test.mjs (onSkip).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, sleep, startGateway, openApp } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, NPUB = null;
before(async () => {
  if (!CHROME) return;
  gw = await startGateway();
  const { generateSecretKey, getPublicKey } = await import('nostr-tools/pure');
  const { npubEncode } = await import('nostr-tools/nip19');
  NPUB = npubEncode(getPublicKey(generateSecretKey()));      // a throwaway church key, never a real one
});
after(() => { try { gw && gw.stop(); } catch {} });

const WELCOME = `document.body.innerText.includes('Welcome to TrinityOne')`;
const LINK = `document.querySelector('[data-welcome-skip]')`;
// a modal other than the tour: the follow-a-church sheet is a BottomSheet (role=dialog); the tour is [data-member-tour]
const OTHER_DIALOGS = `[...document.querySelectorAll('[role="dialog"]')].filter(e => !e.closest('[data-member-tour]') && !e.hasAttribute('data-member-tour')).length`;
const FOLLOW_SHEET_TEXT = `/Follow a church|Add a church|Scan|church code/i.test([...document.querySelectorAll('[role="dialog"]')].filter(e => !e.hasAttribute('data-member-tour') && !e.closest('[data-member-tour]')).map(e => e.innerText).join(' '))`;
const TOUR = `(() => { const t = document.querySelector('[data-member-tour]'); return t ? t.innerText : ''; })()`;

async function app({ width = 390, height = 800, path = '/index.html' } = {}) {
  const a = await openApp({ port: gw.port, width, height, seed: {}, path, mobile: width < 500 });
  await a.waitFor(WELCOME, 'the welcome screen', 90000);
  await sleep(500);
  return a;
}
const landed = async (a) => {
  await a.waitFor(`document.querySelector('#rv-1')`, 'verse 1 of the Bible on screen', 90000);
  await sleep(800);
};

test('web: click "Just read the Bible" -> the Read tab shows Bible text, no follow sheet, a 4-step tour, and a church can still be followed from You', { skip, timeout: 240000 }, async () => {
  const a = await app();
  try {
    assert.equal(await a.ev(`${LINK}.innerText.trim()`), 'Just read the Bible');
    assert.ok(await a.ev(`document.body.innerText.includes('No sign-up needed. You can set up later.')`), 'the sub-line is not on screen');
    await a.ev(`${LINK}.click()`);
    await landed(a);
    const r = JSON.parse(await a.ev(`JSON.stringify({
      verse: (document.querySelector('#rv-1').innerText || '').trim().length,
      readToolbar: !!document.querySelector('[data-tour="version"]'),
      today: !!document.querySelector('[data-tour="votd"]'),
      other: ${OTHER_DIALOGS}, sheetText: ${FOLLOW_SHEET_TEXT}, onboarded: localStorage.getItem('trinityone.onboarded'), tour: ${TOUR} })`));
    assert.ok(r.verse > 10, 'verse 1 has no text');
    assert.ok(r.readToolbar, 'the reader is not on screen');
    assert.equal(r.today, false, 'Today is showing (its Verse-of-the-day anchor exists)');
    assert.equal(r.other, 0, 'a sheet/dialog other than the tour is open (the follow-a-church sheet?)');
    assert.equal(r.sheetText, false);
    assert.equal(r.onboarded, 'true');
    assert.match(r.tour, /1 of 4/, 'the Bible tour did not start on Read as "1 of 4"');
    // the way to follow a church later, with no onboarding behind us
    await a.ev(`document.querySelector('[data-tour="tab-you"]').click()`);
    await a.waitFor(`document.body.innerText.includes('Join a church')`, 'the "Join a church" row under You', 30000);
  } finally { a.close(); }
});

test('CONTROL: the step-0 "Skip setup for now" (onSkip) DOES open the follow sheet, so the check above can see one', { skip, timeout: 240000 }, async () => {
  const a = await app();
  try {
    await a.ev(`[...document.querySelectorAll('button')].find(b => b.innerText.includes('new here')).click()`);
    await a.waitFor(`[...document.querySelectorAll('button')].some(b => b.innerText.trim() === 'Skip setup for now')`, 'step 0', 30000);
    await a.ev(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Skip setup for now').click()`);
    await a.waitFor(`${OTHER_DIALOGS} > 0`, 'the follow-a-church sheet after onSkip', 30000);
  } finally { a.close(); }
});

test('web: a pending ?follow= link is honoured on the Just-read path: the church is followed, then the Bible shows, no sheet', { skip, timeout: 240000 }, async () => {
  const a = await app({ path: '/index.html?follow=' + NPUB });
  try {
    // followChurch adds the church at once and a church with no published profile may be dropped again a moment later, so WATCH the write
    await a.ev(`(() => { window.__fw = false; const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'trinityone.followedChurches' && String(v).includes(${JSON.stringify(NPUB)})) window.__fw = true; return set.apply(this, arguments); }; })()`);
    await a.ev(`${LINK}.click()`);
    await landed(a);
    await a.waitFor(`window.__fw === true`, 'the linked church followed (written to the followed list)', 30000);
    assert.equal(await a.ev(OTHER_DIALOGS), 0, 'a sheet is open over the Bible');
    assert.equal(await a.ev(`!!document.querySelector('[data-tour="votd"]')`), false, 'landed on Today');
  } finally { a.close(); }
});

test('a 320x480 screen: the welcome content is not cut off at the top, and the link and its sub-line are inside the screen', { skip, timeout: 240000 }, async () => {
  const a = await app({ width: 320, height: 480 });
  try {
    const m = JSON.parse(await a.ev(`JSON.stringify((() => {
      const first = [...document.querySelectorAll('button')].find(b => b.innerText.includes('new here')).getBoundingClientRect();
      const link = document.querySelector('[data-welcome-skip]').getBoundingClientRect();
      const sub = [...document.querySelectorAll('div')].find(d => d.children.length === 0 && d.innerText.trim() === 'No sign-up needed. You can set up later.').getBoundingClientRect();
      const box = document.querySelector('[data-welcome-skip]').closest('[role="dialog"], div').parentElement;
      const scroller = [...document.querySelectorAll('.no-scrollbar')].find(e => e.contains(document.querySelector('[data-welcome-skip]')) === false && e.innerText.includes('Welcome to TrinityOne'));
      const top = scroller ? scroller.children[0].getBoundingClientRect().top : null;
      return { first: first.top, linkB: link.bottom, subB: sub.bottom, vh: innerHeight, top, sh: scroller && scroller.scrollHeight, ch: scroller && scroller.clientHeight }; })())`));
    assert.ok(m.top !== null && m.top >= 0, 'the welcome content starts above the screen (' + m.top + '): clipped at the top and unreachable by scrolling');
    assert.ok(m.first >= 0, 'the first choice is above the screen');
    assert.ok(m.subB <= m.vh, 'the sub-line runs off the bottom (' + m.subB + ' > ' + m.vh + ')');
    assert.ok(m.linkB <= m.vh);
  } finally { a.close(); }
});
