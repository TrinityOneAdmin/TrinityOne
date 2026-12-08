// ON A COMPUTER THE BELL ON TODAY OPENS A DROPDOWN, AND SEARCH AND DARK MODE ARE BUTTONS IN THE ROW (owner 2026-12-08).
// Run: node --test scripts/the-desktop-today-bell-is-a-dropdown.test.mjs
//
// HOW IT ASSERTS (CLAUDE.md rules 1 and 3). The WHOLE app (index.html off a throwaway gateway) in real Chromium at real window sizes, with REAL
// pointer and key events sent through CDP (Input.dispatchMouseEvent / Input.dispatchKeyEvent), not a handler called from a test. The church is a
// throwaway key; the notifications are 14 church-signed devotionals published to its own throwaway gateway (the instrument is proved by
// the-throwaway-gateway-serves-notifications-to-the-seed-member), plus the RecoveryNudge ("Secure your account") stands above the header in a fresh seed, which is
// the demanding case for the height cap. The SafetyBanner is NOT seeded: a church-signed safetycheck doc published here never reached the screen
// (not chased), so the banner-up case is covered only by the nudge. Nothing matches text in app/*.jsx.
//
// NOT COVERED HERE, and not claimed: the inline network-announcement detail (network rows are relay-sealed and are not seeded: the logic is in
// the-desktop-bell-dropdown-behaves, the real focus moves are an owner device check); sermon, serving, group and chat rows; a minor's filtering
// (that is App's memo, upstream of this component); a native tablet (the gate is `fullscreen && vw >= 900`, so a native tablet that wide gets
// the dropdown too, and nothing here drives a native shell).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CHROME, sleep, startGateway, openApp, churchSeedKeyed, publishChurchDocs } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
const SHOTS = join(homedir(), 'trin-shots');
let gw = null, K = null, KF = null;
const open = [];            // every app opened, closed in after()
const N = 14, title = i => 'Bell devotional ' + i;
const TITLES = Array.from({ length: N }, (_, i) => title(i + 1));

before(async () => {
  if (!CHROME) return;
  K = await churchSeedKeyed(); gw = await startGateway({ churchNpub: K.npub });
  // a second seed for the SAME church whose church record carries an audio feed (the chevron then has Listen behind it)
  KF = { ...K, seed: { ...K.seed, 'trinityone.followedChurches': K.seed['trinityone.followedChurches'].map(c => ({ ...c, audioFeed: 'https://example.org/feed.xml' })) } };
  const now = Math.floor(Date.now() / 1000);
  const docs = TITLES.map((t, i) => ({ d: 'trinityone/devotional:bell' + (i + 1), created_at: now - (i + 1) * 90, body: { id: 'bell' + (i + 1), title: t, ref: 'John 1', type: 'txt', text: 'A short reflection ' + (i + 1), public: true } }));
  const acks = await publishChurchDocs(gw.port, K.sk, docs);
  assert.ok(acks.every(a => a[0] === true), 'the relay refused a church write: ' + JSON.stringify(acks.filter(a => !a[0])));
});
after(() => { open.forEach(a => { try { a.close(); } catch {} }); gw && gw.stop(); });

// ── driving the page with real events ─────────────────────────────────────────────────────────────────────────
const cache = new Map();
async function app(name, width, { mobile = false, height = 900, seed } = {}) {
  if (cache.has(name)) return cache.get(name);
  const a = await openApp({ port: gw.port, width, height, seed: (seed || K.seed), path: '/index.html', mobile });
  open.push(a); cache.set(name, a);
  await a.waitFor(`document.querySelector('[aria-label="Notifications"]')`, 'the Today header', 90000);
  // the church's rows arrive once the member doc has landed: the bell's unread dot is the sign that they have
  await a.waitFor(`document.querySelector('[aria-label="Notifications"] span')`, 'the bell\'s unread dot (reads are member-gated: the member doc must land first)', 90000);
  return a;
}
const rect = (a, sel) => a.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, w: b.width, h: b.height }; })()`);
async function mouse(a, type, x, y) { await a.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse' }); }
async function clickAt(a, x, y) { await a.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await mouse(a, 'mousePressed', x, y); await mouse(a, 'mouseReleased', x, y); await sleep(250); }
// the screen's cards fade and slide in for half a second and the nudge/rows arrive late, so wait until the target has stopped moving before pressing it
async function settled(a, sel) {
  let prev = null;
  for (let i = 0; i < 30; i++) {
    const r = await rect(a, sel);
    // also: the target must be what a real press at its centre would HIT (a splash or a fading layer can sit over it for the first seconds)
    const hit = r && await a.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const b = e.getBoundingClientRect(); const t = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!(t && (t === e || e.contains(t))); })()`);
    if (r && hit && prev && Math.abs(r.x - prev.x) < 0.5 && Math.abs(r.y - prev.y) < 0.5) return r;
    prev = r; await sleep(300);
  }
  return prev;
}
async function clickSel(a, sel) { const r = await settled(a, sel); assert.ok(r, 'nothing to click: ' + sel); await clickAt(a, r.x + r.w / 2, r.y + r.h / 2); }
const KEYS = { Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 } };
async function press(a, name, modifiers = 0) { const k = KEYS[name]; await a.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', modifiers, ...k }); await a.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...k }); await sleep(250); }
const PANEL = '[data-notif-pop="panel"]', BELL = '[data-notif-pop="bell"]';
const hasPanel = a => a.ev(`!!document.querySelector('${PANEL}')`);
const modals = a => a.ev(`document.querySelectorAll('[role="dialog"][aria-modal="true"]').length`);
async function ensureClosed(a) { if (await hasPanel(a)) { await press(a, 'Escape'); } assert.equal(await hasPanel(a), false, 'could not close the dropdown to reset'); }
async function openBell(a) { await ensureClosed(a); await clickSel(a, BELL); assert.equal(await hasPanel(a), true, 'the bell did not open the dropdown: ' + await a.ev(`JSON.stringify({ exp: document.querySelector('${BELL}').getAttribute('aria-expanded'), active: document.activeElement && (document.activeElement.getAttribute('aria-label') || document.activeElement.tagName), modals: document.querySelectorAll('[role=dialog]').length, bell: (() => { const r = document.querySelector('${BELL}').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })(), top: (() => { const r = document.querySelector('${BELL}').getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return e && (e.tagName + ':' + (e.getAttribute('aria-label') || '') + ':' + (e.getAttribute('style') || '').slice(0, 160) + '|' + (e.parentElement && e.parentElement.getAttribute('style') || '').slice(0, 120)); })() })`)); await a.waitFor(`document.querySelector('${PANEL}').innerText.includes(${JSON.stringify(title(1))})`, 'the rows in the dropdown', 60000); }
async function shot(a, name) { const r = await a.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(SHOTS, name), Buffer.from(r.result.data, 'base64')); }
const hdrRow = `(() => { const b = document.querySelector('[aria-label="Notifications"]'); return b && (b.closest('[data-notif-pop="bell"]') ? b.parentElement.parentElement : b.parentElement); })()`;
const inRow = (a, sel) => a.ev(`(() => { const row = ${hdrRow}; const e = row && row.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, w: b.width, h: b.height }; })()`);

for (const W of [1280, 1440]) {
  test(`at ${W}: the bell opens a dropdown under it, with no route change and no full-screen page; the rows are the seeded notifications`, { skip, timeout: 240000 }, async () => {
    const a = await app('d' + W, W);
    await ensureClosed(a);
    const before = { href: await a.ev('location.href'), modals: await modals(a) };
    await openBell(a);
    assert.equal(await a.ev('location.href'), before.href, 'the bell changed the URL');
    assert.equal(await modals(a), before.modals, 'the bell opened a modal page, not a dropdown');
    const bell = await rect(a, BELL), p = await rect(a, PANEL), vw = await a.ev('innerWidth');
    assert.ok(p.y >= bell.bottom - 1 && p.y - bell.bottom < 24, `the dropdown is not hung under the bell (bell bottom ${bell.bottom}, panel top ${p.y})`);
    assert.ok(Math.abs(p.right - bell.right) <= 2, `the dropdown is not right-aligned to the bell (${p.right} vs ${bell.right})`);
    assert.ok(p.x >= 0 && p.right <= vw, 'the dropdown runs off the window');
    const txt = await a.ev(`document.querySelector('${PANEL}').innerText`);
    assert.ok(TITLES.slice(0, 5).every(t => txt.includes(t)), 'the dropdown does not list the seeded notifications');
    assert.equal(await a.ev(`document.querySelector('${PANEL}').getAttribute('aria-modal')`), null, 'the dropdown claims to be modal');
    assert.equal(await a.ev(`document.querySelector('${BELL}').getAttribute('aria-expanded')`), 'true');
    await shot(a, `desktop-today-dropdown-${W}.png`);
    await ensureClosed(a);
  });

  test(`at ${W}: Search and Dark/Light are always-visible buttons in the row (the chevron is never touched), and they work`, { skip, timeout: 240000 }, async () => {
    const a = await app('d' + W, W);
    await ensureClosed(a);
    const bell = await inRow(a, BELL), search = await inRow(a, 'button[aria-label="Search"]'), dark = await inRow(a, 'button[aria-label^="Switch to"]');
    assert.ok(bell && search && dark, `missing from the row: bell=${!!bell} search=${!!search} dark=${!!dark}`);
    assert.ok(search.w >= 44 && dark.w >= 44 && bell.x < search.x && search.x < dark.x, 'the order or size of the row buttons is wrong');
    assert.equal(await a.ev(`!!document.querySelector('[data-hdr-more="chevron"]')`), false, 'a chevron is drawn for a church with no audio feed');
    assert.equal(await a.ev(`document.querySelectorAll('[data-hdr-item]').length`), 0);
    // Search: a real click opens the search overlay (a modal dialog); Escape closes it
    const m0 = await modals(a);
    await clickSel(a, `button[aria-label="Search"]`);
    assert.equal(await modals(a), m0 + 1, 'Search did not open its overlay');
    await press(a, 'Escape');
    await a.waitFor(`document.querySelectorAll('[role="dialog"][aria-modal="true"]').length === ${m0}`, 'Escape to close the search overlay (it slides out first)', 8000);
    // Dark/Light: a real click flips the button's own name, focus stays on it, and a second click restores it
    const n0 = await a.ev(`document.querySelector('button[aria-label^="Switch to"]').getAttribute('aria-label')`);
    await clickSel(a, 'button[aria-label^="Switch to"]');
    const n1 = await a.ev(`document.querySelector('button[aria-label^="Switch to"]').getAttribute('aria-label')`);
    assert.notEqual(n1, n0, 'Dark/Light did not flip');
    assert.equal(await a.ev(`document.activeElement && document.activeElement.getAttribute('aria-label')`), n1, 'focus left the Dark/Light button after it was used');
    await clickSel(a, 'button[aria-label^="Switch to"]');
    assert.equal(await a.ev(`document.querySelector('button[aria-label^="Switch to"]').getAttribute('aria-label')`), n0, 'the second click did not restore the mode');
  });
}

test('1280: a press outside closes it (and a press inside does not); the bell toggles; Escape closes it once and hands focus back to the bell', { skip, timeout: 240000 }, async () => {
  const a = await app('d1280', 1280);
  await openBell(a);
  const p = await rect(a, PANEL);
  await clickAt(a, p.x + 40, p.y + 22);                                   // on the dropdown's own heading
  assert.equal(await hasPanel(a), true, 'a press INSIDE closed the dropdown');
  const row = await rect(a, '[aria-label="Notifications"]'), hdr = await a.ev(`(() => { const r = document.querySelector('${BELL}').parentElement.parentElement.parentElement.getBoundingClientRect(); return { x: r.x, y: r.y, h: r.height, w: r.width }; })()`);   // the FULL-WIDTH header row, not just its controls
  assert.ok(hdr.w > 600, 'the header row is not the full-width row: ' + hdr.w);
  await clickAt(a, hdr.x + 24, row.y + 22);                               // the empty left of the header row, outside the dropdown
  assert.equal(await hasPanel(a), false, 'a press OUTSIDE did not close the dropdown');
  await clickSel(a, BELL); assert.equal(await hasPanel(a), true);
  await clickSel(a, BELL); assert.equal(await hasPanel(a), false, 'the bell did not toggle it shut (it closed and reopened, or did nothing)');
  await openBell(a);
  await press(a, 'Escape');
  assert.equal(await hasPanel(a), false, 'Escape did not close it');
  assert.equal(await a.ev(`document.activeElement && document.activeElement.getAttribute('data-notif-pop')`), 'bell', 'focus did not return to the bell');
  const mm = await modals(a);
  await press(a, 'Escape');
  assert.equal(await modals(a), mm, 'a second Escape with nothing open did something');
});

test('1280: keyboard: Tab from the bell reaches Mark all read, then the rows; Shift+Tab out of the dropdown closes it', { skip, timeout: 240000 }, async () => {
  const a = await app('d1280', 1280);
  await openBell(a);
  await a.ev(`document.querySelector('${BELL}').focus()`);
  await press(a, 'Tab');
  assert.match(await a.ev(`document.activeElement.innerText`), /Mark all read/, 'Tab from the bell did not land on Mark all read (the first control in the dropdown)');
  await press(a, 'Tab'); await press(a, 'Tab');
  assert.equal(await a.ev(`!!document.activeElement.closest('${PANEL}')`), true, 'Tab did not reach the rows');
  assert.equal(await a.ev(`document.activeElement.tagName`), 'BUTTON');
  // back out: Shift+Tab x3 passes Mark all read... to the bell, then one more leaves
  await a.ev(`document.querySelector('${PANEL} button').focus()`);       // Mark all read
  await press(a, 'Tab', 8);                                              // Shift+Tab -> the bell (inside [data-notif-pop])
  assert.equal(await hasPanel(a), true, 'Shift+Tab to the bell closed it');
  await press(a, 'Tab', 8);                                              // one more -> out of the bell
  assert.equal(await hasPanel(a), false, 'focus left the dropdown and it stayed open');
});

test('1280: opening clears the bell dot, NEW stays visible, Mark all read moves the rows to EARLIER; a row tap closes it and opens what the page would', { skip, timeout: 240000 }, async () => {
  const a = await app('d1280fresh', 1280);   // its own app: the earlier tests have already opened the bell on the shared one (that clears the dot)
  await ensureClosed(a);
  const dot = () => a.ev(`!!document.querySelector('${BELL} span')`);
  assert.equal(await dot(), true, 'the bell has no unread dot before it is opened (the seeded rows are unread)');
  await openBell(a);
  assert.equal(await dot(), false, 'opening did not mark the list seen: the dot is still there');
  assert.match(await a.ev(`document.querySelector('${PANEL}').innerText`), /NEW/, 'NEW vanished at once; the dropdown should keep what was new');
  await clickAt(a, ...(await (async () => { const r = await a.ev(`(() => { const b = [...document.querySelectorAll('${PANEL} button')].find(x => /Mark all read/.test(x.innerText)); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`); return r; })()));
  assert.doesNotMatch(await a.ev(`document.querySelector('${PANEL}').innerText`), /NEW/, 'a row is still NEW after Mark all read');
  assert.ok(await a.ev(`document.body.innerText.includes('All caught up')`), 'no toast after Mark all read');
  // a row tap: closes the dropdown and opens the devotional, as the full-screen page's row does
  const m0 = await modals(a);
  const r = await a.ev(`(() => { const b = [...document.querySelectorAll('${PANEL} button')].find(x => x.innerText.includes(${JSON.stringify(title(1))})); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  await clickAt(a, r[0], r[1]);
  assert.equal(await hasPanel(a), false, 'a row that navigates left the dropdown open');
  await a.waitFor(`document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > ${m0}`, 'the devotional the row points at', 20000);
  await press(a, 'Escape');
});

test('1440: the dropdown fits the room under the bell with the recovery nudge UP above the header and 14 rows, scrolls inside itself, grows nothing, and paints OVER the two columns', { skip, timeout: 240000 }, async () => {
  const a = await app('d1440', 1440);
  await ensureClosed(a);
  const geo = () => a.ev(`(() => { const bell = document.querySelector('${BELL}'), sc = bell.closest('.no-scrollbar'); const span = bell.parentElement.getBoundingClientRect(); const s = sc.getBoundingClientRect(); return { room: s.bottom - span.bottom - 12, scrollH: sc.scrollHeight, clientH: sc.clientHeight, banner: document.body.innerText.includes('Secure your account') }; })()`);
  const g0 = await geo();
  assert.ok(g0.banner, 'the recovery nudge is not above the header');
  await openBell(a);
  const g1 = await geo(), p = await rect(a, PANEL);
  assert.equal(g1.scrollH, g0.scrollH, 'opening the dropdown grew the page (' + g0.scrollH + ' -> ' + g1.scrollH + ')');
  assert.ok(p.h <= Math.min(560, g1.room) + 1, `the dropdown (${p.h}) is taller than the room under the bell (${g1.room}) or 560`);
  assert.ok(p.bottom <= 900, 'the dropdown runs off the bottom of the window');
  const body = await a.ev(`(() => { const b = document.querySelector('[data-notif-body]'); const cs = getComputedStyle(b); return { over: b.scrollHeight - b.clientHeight, oy: cs.overflowY, ob: cs.overscrollBehaviorY }; })()`);
  assert.ok(body.over > 0 && body.oy === 'auto', `the list does not scroll inside the dropdown: ${JSON.stringify(body)}`);
  assert.equal(body.ob, 'contain');
  // over the two columns: the element at the dropdown's lower middle is the dropdown, and there IS a column under it
  const hit = await a.ev(`(() => { const p = document.querySelector('${PANEL}').getBoundingClientRect(), c = document.querySelector('.t1-today-cols'); if (!c) return { cols: false }; const cr = c.getBoundingClientRect();
    const y = (Math.max(p.y, cr.y) + Math.min(p.bottom, cr.bottom)) / 2, x = p.x + p.width / 2; const e = document.elementFromPoint(x, y);
    // an element of the page's columns that sits at that point if the dropdown were not there: the columns' own box covers the point
    return { cols: true, overlap: cr.y < p.bottom - 20 && cr.bottom > p.y + 20 && x > cr.x && x < cr.right, inside: !!(e && e.closest('${PANEL}')) }; })()`);
  assert.ok(hit.cols, 'Today is not in two columns at 1440 here, so this does not prove stacking over them');
  assert.ok(hit.overlap, 'the dropdown does not overlap the two-column area, so stacking is not exercised: ' + JSON.stringify(hit));
  assert.equal(hit.inside, true, 'the dropdown is painted UNDER the columns');
  await shot(a, 'desktop-today-dropdown-1440-banner.png');
  await ensureClosed(a);
});

test('1440: the tour anchor on Today still resolves (the verse of the day)', { skip, timeout: 120000 }, async () => {
  const a = await app('d1440', 1440);
  assert.ok(await rect(a, '[data-tour="votd"]'), 'the votd anchor is gone');
});

test('crossing 900px with it open: no dropdown at 800 (the phone bell opens the full-screen page); back at 1280 it is not there either', { skip, timeout: 240000 }, async () => {
  const a = await app('d1280', 1280);
  await openBell(a);
  await a.setSize(800);
  await a.waitFor(`!document.querySelector('${PANEL}')`, 'the dropdown to be gone at 800px', 20000);
  await a.waitFor(`document.querySelector('[aria-label="Notifications"]')`, 'the bell at 800px', 20000);
  assert.equal(await a.ev(`document.querySelector('[aria-label="Notifications"]').hasAttribute('aria-haspopup')`), false, 'the phone bell carries the dropdown\'s attributes');
  const m0 = await modals(a);
  await clickSel(a, '[aria-label="Notifications"]');
  assert.equal(await modals(a), m0 + 1, 'the bell below 900px did not open the full-screen page');
  await press(a, 'Escape');
  await a.setSize(1280);
  await a.waitFor(`document.querySelector('${BELL}')`, 'the desktop bell again', 20000);
  assert.equal(await hasPanel(a), false, 'the dropdown came back on widening');
});

test('with an audio feed the chevron stays on a computer and holds ONLY Listen', { skip, timeout: 240000 }, async () => {
  const a = await app('d1280feed', 1280, { seed: KF.seed });
  await clickSel(a, '[data-hdr-more="chevron"]');
  assert.deepEqual(await a.ev(`[...document.querySelectorAll('[data-hdr-item]')].map(e => e.getAttribute('data-hdr-item'))`), ['listen']);
  assert.ok(await inRow(a, 'button[aria-label="Search"]') && await inRow(a, 'button[aria-label^="Switch to"]'), 'Search/Dark are not in the row for a church with Listen');
});

test('390 (a phone): the bell opens the FULL-SCREEN page, no dropdown, Search and Dark/Light stay behind the chevron', { skip, timeout: 240000 }, async () => {
  const a = await app('p390', 390, { mobile: true });
  assert.equal(await a.ev(`!!document.querySelector('[data-notif-pop]')`), false);
  assert.equal(await a.ev(`!!document.querySelector('[aria-label="Notifications"]').closest('div').querySelector('button[aria-label="Search"]')`), false, 'Search is in the phone header row');
  await clickSel(a, '[data-hdr-more="chevron"]');
  const items = await a.ev(`[...document.querySelectorAll('[data-hdr-item]')].map(e => e.getAttribute('data-hdr-item'))`);
  assert.deepEqual(items, ['search', 'mode'], 'the phone chevron panel is not Search + Dark/Light: ' + JSON.stringify(items));
  await clickSel(a, '[data-hdr-more="chevron"]');
  await shot(a, 'desktop-today-phone-390.png');
  const m0 = await modals(a);
  await clickSel(a, '[aria-label="Notifications"]');
  assert.equal(await modals(a), m0 + 1, 'the phone bell did not open the full-screen page');
  assert.equal(await a.ev(`!!document.querySelector('[data-notif-pop]')`), false);
  await a.waitFor(`document.body.innerText.includes(${JSON.stringify(title(1))})`, 'the rows on the full-screen page', 60000);
  await shot(a, 'desktop-today-phone-390-notifications-page.png');
});
