// THE BIBLE APP IS PUBLIC ON "GET THE APP"; THE SUITE AND THE STEWARD CONSOLE STAY PILOT-LOCKED.
//   Run: node --test scripts/the-bible-app-is-public-but-the-suite-and-steward-stay-locked.test.mjs
//
// Owner 2026-12-11, member app made public ahead of Suite+steward. Supersedes the 2026-09-23 invariant
// (formerly scripts/the-pilot-page-offers-no-downloads.test.mjs) that all NINE controls in welcome.html's
// #get section were inert. Now:
//   - the member card ("TrinityOne Bible") is LIVE: Android APK + iPhone/iPad + Computer web routes carry
//     real hrefs, so the member APK download is INTENTIONALLY reachable from this page;
//   - the Suite card (4 desktop builds) and the steward callout (console + steward APK) stay locked —
//     six controls on data-live-href, greyed, unfocusable, no link role;
//   - `data-pilot="on"` on <section id="get"> is unchanged and still governs the Suite/steward lock plus
//     the pilot copy, tags and contact CTA. The member controls are independent of that switch.
//
// CLAUDE.md rule 1 (test at the point of use) and rule 3: nothing here greps welcome.html's source. It
// renders the real served page (scripts/gateway.mjs) in headless Chromium and reads the live DOM:
// computed hrefs, focus outcome, rendered innerText, accessibility roles, computed style, layout width,
// and — by flipping `data-pilot` live with no reload — what the switch does and does not govern.
// Skips (does not fail) with no chromium, same contract as scripts/app-boots.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { requireFreePort } from './test-ports.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CHROME = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => existsSync(p));
// 8853, not 8850: a-churchs-public-calendar-is-served-only-when-asked.test.mjs took 8850 on 2026-09-22 and
// this file took it again on 2026-09-23 — the "checked" in the old comment was checked against a tree that
// did not yet have the other file. Under the suite runner one binds it and the other loses its fixture,
// which is not a code failure and reads exactly like one. `no two test files claim the same fixed port` in
// scripts/test-ports.test.mjs is the guard; it was red on this pair (and on 8971) until both lines changed.
// 8853 chosen 2026-09-26 by running that guard's own declaredPorts() over every .test.mjs and .probe.mjs.
// (Two branches fixed this independently and both landed on 8853 — that is declaredPorts() being
// deterministic, not a coincidence. Merged 2026-09-27; the code line was identical in both.)
const PORT = 8853, CDP = 9382;   // unique across scripts/*.test.mjs and scripts/*.probe.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let gateway, chrome, ws, id = 0, dataDir, profileDir, base;
const send = (method, params) => new Promise((res, rej) => {
  const n = ++id;
  const on = (d) => { const x = JSON.parse(d); if (x.id === n) { ws.off('message', on); x.error ? rej(new Error(JSON.stringify(x.error))) : res(x.result); } };
  ws.on('message', on); ws.send(JSON.stringify({ id: n, method, params }));
});
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('page threw: ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails));
  return r.result.value;
};

before(async () => {
  if (!CHROME) return;
  await requireFreePort(PORT, 'the pilot-downloads page test');
  await requireFreePort(CDP, 'the pilot-downloads page test');

  // The real server: scripts/gateway.mjs, so the page is exercised with the SAME headers (CSP included) and
  // HTML rewriting production gets — a static file server of my own would prove something a bit different.
  dataDir = mkdtempSync(join(tmpdir(), 'trin-pilot-dl-'));
  gateway = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, RELAY_SYNC: '0' },
  });
  gateway.stdout.resume(); gateway.stderr.resume();
  base = 'http://127.0.0.1:' + PORT;
  for (let i = 0; i < 100; i++) { await sleep(200); try { if ((await fetch(base + '/status')).ok) break; } catch {} }

  profileDir = mkdtempSync(join(tmpdir(), 'trin-pilot-dl-chrome-'));
  chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + CDP, '--no-sandbox',
    '--user-data-dir=' + profileDir, '--no-first-run', '--disable-gpu',
    // Never let this reach production — see the note in no-browser-reaches-production.test.mjs. Port 9
    // discards; this test never needs a live relay at all, it renders one static page.
    '--host-resolver-rules=MAP app.trinityone.church 127.0.0.1:9, MAP *.ts.net 127.0.0.1:9, MAP trinityone.church 127.0.0.1:9',
    'about:blank'], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(300);
    try { const r = await fetch(`http://127.0.0.1:${CDP}/json/list`); target = (await r.json()).find((t) => t.type === 'page'); } catch {}
  }
  if (!target) throw new Error('chromium never came up on the debug port');
  ws = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  await send('Page.enable', {});
  await send('Runtime.enable', {});
  await send('DOM.enable', {});
  await send('Accessibility.enable', {});
});

after(async () => {
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { gateway && gateway.kill('SIGKILL'); } catch {}
  try { dataDir && rmSync(dataDir, { recursive: true, force: true }); } catch {}
  try { profileDir && rmSync(profileDir, { recursive: true, force: true }); } catch {}
});

async function openAt(width) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 2, mobile: width < 500 });
  await send('Page.navigate', { url: base + '/welcome.html' });
  await sleep(500);
}

// The accessibility tree's role for a CSS selector's first match — 'link' for a real, reachable anchor;
// something else (or ignored) for an <a> with no href, which has no implicit ARIA role at all.
//
// F6, AUDIT-pilot-page-2026-09-23.md: this used to return `undefined` when the selector matched nothing,
// and the caller's `assert.notEqual(role, 'link')` treats `undefined` as "not link" — so a selector that
// stops matching (the element renamed, removed, or its class dropped) made the test PASS, for a reason
// having nothing to do with what it claims to check. It now throws, by name, so "the element is gone" and
// "the element has no link role" can never be confused with each other again.
async function axRoleOf(selector) {
  const doc = await send('DOM.getDocument', { depth: -1, pierce: true });
  const q = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
  if (!q.nodeId) throw new Error(`axRoleOf: selector "${selector}" matched no element — fix the selector, don't read this as "no role"`);
  const ax = await send('Accessibility.getPartialAXTree', { nodeId: q.nodeId, fetchRelatives: false });
  const node = (ax.nodes || [])[0];
  if (!node) throw new Error(`axRoleOf: selector "${selector}" matched an element with no accessibility node`);
  if (node.ignored) return 'IGNORED';
  return node.role && node.role.value;
}

test('there is a browser to render the page in', { skip: !CHROME ? 'no chromium on this box' : false }, () => {
  assert.ok(CHROME);
});

// Shared probe: for every #get control matching `sel`, report href/data-live-href, whether .focus() really
// moves document.activeElement there (the behavioural check — Chromium reports tabIndex 0 for an <a> with
// no href, so the IDL property lies), and computed opacity/filter/pointer-events.
const probe = async (sel) => JSON.parse(await ev(
  `JSON.stringify([].slice.call(document.querySelectorAll(${JSON.stringify(sel)})).map(function(a){` +
  `a.focus(); var stuck = document.activeElement === a; document.activeElement && document.activeElement.blur && document.activeElement.blur();` +
  `var s = getComputedStyle(a);` +
  `return {liveHref:a.getAttribute('data-live-href'), href:a.getAttribute('href'), focusable:stuck, opacity:s.opacity, filter:s.filter, pointerEvents:s.pointerEvents};}))`));

const SUITE_BASE = 'https://github.com/TrinityOneAdmin/TrinityOne/releases/latest/download/';
const LOCKED_TARGETS = [
  SUITE_BASE + 'TrinityOne-Suite-windows-x64-setup.exe',
  SUITE_BASE + 'TrinityOne-Suite-macos-arm64.dmg',
  SUITE_BASE + 'TrinityOne-Suite-linux-x86_64.AppImage',
  SUITE_BASE + 'TrinityOne-Suite-linux-x86_64.deb',
  'https://app.trinityone.church/steward.html',
  'https://app.trinityone.church/trinityone-steward.apk',
];

test('the member app is LIVE: real hrefs, focusable, link role, not greyed', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(1280);
  const android = await probe('#get a[href="https://app.trinityone.church/trinityone.apk"]');
  assert.equal(android.length, 1, `expected exactly one member Android control with the real APK href, found ${android.length}`);
  const web = await probe('#get a[href="https://app.trinityone.church/"]');
  assert.equal(web.length, 2, `expected two member web-route controls (iPhone & iPad, Computer) with href exactly https://app.trinityone.church/, found ${web.length}`);
  for (const c of [...android, ...web]) {
    assert.equal(c.focusable, true, `calling .focus() on a member control (${c.href}) did not move keyboard focus there`);
    assert.equal(c.liveHref, null, `a live member control (${c.href}) still carries data-live-href`);
    assert.equal(Number(c.opacity), 1, `a live member control (${c.href}) is dimmed (opacity ${c.opacity})`);
    assert.equal(c.filter, 'none', `a live member control (${c.href}) is desaturated (filter "${c.filter}")`);
    assert.equal(c.pointerEvents, 'auto', `a live member control (${c.href}) does not accept pointer events`);
  }
  for (const sel of ['#get a[href="https://app.trinityone.church/trinityone.apk"]', '#get a[href="https://app.trinityone.church/"]']) {
    assert.equal(await axRoleOf(sel), 'link', `${sel} does not expose the accessibility role "link"`);
  }
});

test('the Suite and steward controls are LOCKED: six inert, greyed, unfocusable controls keeping their go-live targets', { skip: !CHROME ? 'no chromium' : false }, async () => {
  const locked = await probe('#get [data-live-href]');
  assert.equal(locked.length, 6, `expected 6 locked controls (4 Suite builds + steward console + steward APK), found ${locked.length}`);
  for (const c of locked) {
    assert.equal(c.href, null, `a locked control (${c.liveHref}) still has href="${c.href}" — it would navigate`);
    assert.equal(c.focusable, false, `calling .focus() on a locked control (${c.liveHref}) moved keyboard focus there`);
    assert.ok(Number(c.opacity) < 1, `locked control ${c.liveHref} has computed opacity ${c.opacity} — no visual difference from a live one`);
    assert.match(c.filter, /grayscale/, `locked control ${c.liveHref} has computed filter "${c.filter}" — not desaturated`);
    assert.equal(c.pointerEvents, 'none', `locked control ${c.liveHref} still accepts pointer events`);
  }
  // Named, so deleting the wrapper around any ONE fails by name rather than by an anonymous count.
  for (const want of LOCKED_TARGETS) {
    assert.ok(locked.some((c) => c.liveHref === want), `no locked control names ${want} as its real target`);
  }
  // None of the six may be reachable via a real href, and no Suite build / steward route may appear on any #get href.
  const hrefs = JSON.parse(await ev(
    `JSON.stringify([].slice.call(document.querySelectorAll('#get a')).map(function(a){return a.getAttribute('href');}).filter(Boolean))`));
  for (const want of LOCKED_TARGETS) {
    assert.ok(!hrefs.includes(want), `${want} is reachable through a real href in #get`);
  }
  const reachable = hrefs.filter((h) => /\.exe(\?|$)|\.dmg(\?|$)|\.AppImage(\?|$)|\.deb(\?|$)|releases\/latest\/download|steward\.html|trinityone-steward/i.test(h));
  assert.deepEqual(reachable, [], 'a #get control still carries a reachable href to a Suite build or the steward console/app');
  for (const want of LOCKED_TARGETS) {
    const role = await axRoleOf(`#get a[data-live-href="${want}"]`);
    assert.notEqual(role, 'link', `locked control ${want} exposes the accessibility role "link"`);
  }
  // Selectivity anchor: an unrelated live control keeps its link role, so "everything ignored" cannot pass.
  assert.equal(await axRoleOf('#get a[href="help.html#console-relay"]'), 'link', '"Running your own relay" must stay a real link — if this fails the harness is broken');
});

test('the rendered copy: member intro is permanent, pilot copy remains for Suite/steward, the old safeguard and tamper lines are gone', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(1280);
  const text = await ev(`document.getElementById('get').innerText`);
  assert.match(text, /Install it on an Android phone, or just open it in your browser/, 'the member intro sentence is missing');
  assert.doesNotMatch(text, /We're not open to the public right now/, 'the pilot-only "not open to the public" intro is still rendering');
  assert.doesNotMatch(text, /Install from your church's own link/, 'the dropped safeguard sentence is rendering again');
  assert.match(text, /Joining the pilot\? Contact us\./, 'the pilot contact action is missing');
  assert.match(text, /We're bringing pilot churches on by hand right now/, 'the pilot explanation is missing from the contact CTA');
  assert.doesNotMatch(text, /Caution: if someone sends you the app/, 'the tamper warning is rendering while the pilot switch is on');
  const mailtos = JSON.parse(await ev(
    `JSON.stringify([].slice.call(document.querySelectorAll('#get .pilot-cta a')).map(function(a){return a.getAttribute('href');}))`));
  assert.deepEqual(mailtos, ['mailto:hello@trinityone.church'], 'the pilot CTA must have exactly one link, the hello@ mailto');
  const ctaVisible = await ev(`getComputedStyle(document.querySelector('#get .pilot-cta')).display !== 'none'`);
  assert.equal(ctaVisible, true, 'the contact CTA is not shown');
  const noteVisible = await ev(`getComputedStyle(document.querySelector('#get .sx-note')).display !== 'none'`);
  assert.equal(noteVisible, false, 'the .sx-note card is visible while the pilot switch is on');
});

test('the nav "Get the app" link is live and is the only inviting-verb control pointing at #get', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(1280);
  const r = JSON.parse(await ev(`(function(){
    var verbs = /\\b(download|install|get|start)\\b/i;
    var texts = [].slice.call(document.querySelectorAll('a[href="#get"]')).map(function(a){return (a.innerText || '').replace(/\\s+/g, ' ').trim();});
    return JSON.stringify({ all: texts, inviting: texts.filter(function(t){return verbs.test(t);}) });
  })()`));
  assert.ok(r.all.some((t) => /Get the app/.test(t)), 'no <a href="#get"> reads "Get the app": ' + JSON.stringify(r.all));
  for (const t of r.inviting) {
    assert.equal(t, 'Get the app', `an inviting #get control reads "${t}" — only the member "Get the app" link may invite while Suite/steward are locked`);
  }
});

test('the pilot cards are visibly tagged and the switch is the single "#get[data-pilot]" attribute', { skip: !CHROME ? 'no chromium' : false }, async () => {
  const tagCount = await ev(`document.querySelectorAll('#get .pilot-tag').length`);
  assert.ok(tagCount >= 3, `expected at least 3 "Pilot" tags (member + Suite + steward), found ${tagCount}`);
  const visibleTags = await ev(
    `[].slice.call(document.querySelectorAll('#get .pilot-tag')).every(function(t){return getComputedStyle(t).display !== 'none';})`);
  assert.equal(visibleTags, true, 'a "Pilot" tag exists but is not visible');
  const tagTexts = JSON.parse(await ev(
    `JSON.stringify([].slice.call(document.querySelectorAll('#get .pilot-tag')).map(function(t){return t.textContent.trim();}))`));
  for (const t of tagTexts) assert.equal(t, 'Pilot', `a pilot tag reads "${t}", not "Pilot"`);
  assert.equal(await ev(`document.getElementById('get').getAttribute('data-pilot')`), 'on', 'the pilot switch is not "on" on <section id="get">');
});

test('the section has no horizontal scroll at phone width', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(400);
  const widths = JSON.parse(await ev(
    `JSON.stringify({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, inner: window.innerWidth})`));
  assert.ok(widths.doc <= widths.inner + 1, `document.documentElement.scrollWidth (${widths.doc}) exceeds the 400px viewport (${widths.inner})`);
  assert.ok(widths.body <= widths.inner + 1, `document.body.scrollWidth (${widths.body}) exceeds the 400px viewport (${widths.inner})`);
});

// LAST ON PURPOSE: the only test that mutates the page (flips `data-pilot` live, no reload). Opens its own
// fresh copy first rather than trusting whatever state an earlier test left behind.
test('flipping the switch brings the Suite/steward go-live copy back together, while the member app stays live either way', { skip: !CHROME ? 'no chromium' : false }, async () => {
  await openAt(1280);
  const memberHref = `document.querySelector('#get a[href="https://app.trinityone.church/trinityone.apk"]') !== null`;
  assert.equal(await ev(`document.getElementById('get').getAttribute('data-pilot')`), 'on', 'expected the page to load with the pilot switch on');
  assert.equal(await ev(memberHref), true, 'member Android control is not live with the switch on');
  await ev(`document.getElementById('get').setAttribute('data-pilot', 'off')`);
  assert.equal(await ev(memberHref), true, 'member Android control stopped being live when the switch went off — it must be independent of the switch');
  const after_ = JSON.parse(await ev(`(function(){
    var text = document.getElementById('get').innerText;
    var tagVisible = [].slice.call(document.querySelectorAll('#get .pilot-tag')).some(function(t){return getComputedStyle(t).display !== 'none';});
    var ctaVisible = getComputedStyle(document.querySelector('#get .pilot-cta')).display !== 'none';
    var noteVisible = getComputedStyle(document.querySelector('#get .sx-note')).display !== 'none';
    return JSON.stringify({
      tagVisible: tagVisible, ctaVisible: ctaVisible, noteVisible: noteVisible,
      hasIntro: /Install it on an Android phone/.test(text),
      hasDownloadLine: /Download the app from this page/.test(text),
      hasCaution: /Caution: if someone sends you the app/.test(text),
      hasPilotIntro: /We're not open to the public right now/.test(text),
    });
  })()`));
  assert.equal(after_.tagVisible, false, 'a "Pilot" tag is still visible after the switch was turned off');
  assert.equal(after_.ctaVisible, false, 'the contact CTA is still visible after the switch was turned off');
  assert.equal(after_.noteVisible, true, 'the .sx-note card did not come back');
  assert.equal(after_.hasIntro, true, 'the pre-pilot intro sentence did not come back');
  assert.equal(after_.hasDownloadLine, true, 'the pre-pilot "download the app from this page" sentence did not come back');
  assert.equal(after_.hasCaution, true, 'the tamper warning did not come back');
  assert.equal(after_.hasPilotIntro, false, 'the pilot-only intro is showing after the switch was turned off');
});
