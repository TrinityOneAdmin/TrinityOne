// ON A COMPUTER A CLICK ON THE NEWEST VIDEO PLAYS IT RIGHT THERE, A PLAYLIST CLICK SWITCHES IT, AND AUDIO AND VIDEO NEVER PLAY TOGETHER.
// Run: node --test scripts/the-desktop-watch-column-plays-inline.test.mjs
//
// PLAN-desktop-library-2026-12-08 chunk 3 (T2 frame half, T3, the audio rules, the pinned hero, the frame-refused fallback). The WHOLE app in
// Chromium with REAL mouse events (a user gesture, so autoplay is permitted). Google is blocked at the network (Network.enable, then setBlockedURLs),
// so every assertion reads an iframe's src attribute, never loaded content. The audio tests play a real, decodable 30s WAV through the real engine
// (the one stub is Fellowship.fetchSermon, which hands the engine that blob): each one first ASSERTS the audio is really playing, so it cannot pass vacuously.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, startGateway } from './desktop-space-harness.mjs';
import { bootLibrary, realClick, WATCH_STATE, vid, ownVideo, ownAudio } from './desktop-library-world.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null;
before(async () => { if (!CHROME) return; gw = await startGateway(); });
after(() => { try { gw && gw.stop(); } catch {} });
const FEED = (videos) => ({ channel: { name: 'Desktop Lib Channel', url: 'https://www.youtube.com/@desktoplib', platform: 'youtube' }, videos });
const THREE = FEED([vid(3), vid(7), vid(5)]);          // newest 7; then 5, 3
const st = async a => JSON.parse(await a.ev(WATCH_STATE));
const frames = async a => JSON.parse(await a.ev(`JSON.stringify([...document.querySelectorAll('iframe')].map(f => ({ src: f.getAttribute('src'), inWatch: !!f.closest('[data-lib-half="watch"]'), w: Math.round(f.getBoundingClientRect().width) })))`));
const idOf = src => (String(src).match(/\/embed\/([A-Za-z0-9_-]{11})\?/) || [])[1];
const audio = async a => JSON.parse(await a.ev(`JSON.stringify({ playing: !!(window.__aud && window.__aud.playing), track: window.__aud && window.__aud.track ? window.__aud.track.title : null })`));
const boot = (opts) => bootLibrary({ gw, wav: true, ...opts });
const listenAndConfirm = async (a, id) => { await realClick(a, `[data-watch-listen="${id}"] button`); await a.waitFor(`window.__aud && window.__aud.playing`, 'the audio to really be playing', 20000); assert.equal((await audio(a)).playing, true, 'PRECONDITION: the audio is not playing, the test would pass vacuously'); };

for (const w of [1280, 1440]) {
  test(`at ${w} a click on the hero plays the NEWEST video in one frame filling the column; the facade held until then`, { skip, timeout: 120000 }, async () => {
    const a = await boot({ width: w, feed: THREE });
    try {
      assert.equal((await frames(a)).length, 0, 'a frame exists before the click');
      await realClick(a, '[data-watch-poster]');
      const f = await frames(a), s = await st(a);
      assert.equal(f.length, 1, `${f.length} frames after the click`);
      assert.equal(f[0].inWatch, true); assert.equal(idOf(f[0].src), 'abcdefghi07', 'the frame is not the newest video');
      assert.ok(String(f[0].src).startsWith('https://www.youtube-nocookie.com/embed/'), 'the frame is not on the cookieless host: ' + f[0].src);
      assert.ok(/[?&]autoplay=1(&|$)/.test(f[0].src), 'the frame does not autoplay after the click');
      assert.ok(f[0].w >= s.halfW * 0.85, `the frame is ${f[0].w}px in a ${s.halfW}px column`);
      assert.equal(s.title, 'Video number 7'); assert.equal(s.poster, false, 'the poster is still there under the frame');
      assert.equal(s.external, 'Watch on YouTube', 'the way out to the source site is gone');
    } finally { a.close(); }
  });
}

test('a playlist click switches the frame to that video (no overlay, nothing downloaded or opened); the old hero joins the list; a click BEFORE any play also plays that row', { skip, timeout: 180000 }, async () => {
  let a = await boot({ width: 1440, feed: THREE });
  try {
    await realClick(a, '[data-watch-poster]');
    await realClick(a, '[data-watch-row="yt:abcdefghi05"]');
    const f = await frames(a), s = await st(a);
    assert.equal(f.length, 1, `${f.length} frames in the document: an overlay frame or a second player appeared`);
    assert.equal(idOf(f[0].src), 'abcdefghi05', 'the frame did not switch to the clicked video'); assert.equal(s.title, 'Video number 5');
    assert.deepEqual(s.rows, ['yt:abcdefghi07', 'yt:abcdefghi03'], 'the list is not the other two, newest first');
    assert.deepEqual([s.opened.length, s.fetchCalls.length], [0, 0], 'the click opened a page or downloaded something');
  } finally { a.close(); }
  a = await boot({ width: 1440, feed: THREE });
  try {
    await realClick(a, '[data-watch-row="yt:abcdefghi03"]');
    const f = await frames(a), s = await st(a);
    assert.equal(f.length, 1); assert.equal(idOf(f[0].src), 'abcdefghi03', 'a first click on a row does not play it'); assert.equal(s.title, 'Video number 3');
  } finally { a.close(); }
});

test('the video does not swap while it plays: a NEWER own video arriving through the sermons subscription leaves the frame and title alone, and joins the list', { skip, timeout: 120000 }, async () => {
  const a = await boot({ width: 1440, feed: THREE });
  try {
    await realClick(a, '[data-watch-poster]');
    await a.ev(`window.__sermonEmit(${JSON.stringify([ownVideo(28)])})`);
    await new Promise(r => setTimeout(r, 500));
    const f = await frames(a), s = await st(a);
    assert.equal(f.length, 1); assert.equal(idOf(f[0].src), 'abcdefghi07', 'the frame was swapped for the newer arrival'); assert.equal(s.title, 'Video number 7');
    assert.ok(s.rows.includes('own:sv28'), 'the newer own video is not in the list: ' + s.rows);
  } finally { a.close(); }
});

test('AUDIO then VIDEO: with a sermon really playing, a click on the hero pauses it and the frame plays; a playlist click pauses it too', { skip, timeout: 240000 }, async () => {
  for (const target of ['[data-watch-poster]', '[data-watch-row="yt:abcdefghi05"]']) {
    const a = await boot({ width: 1440, feed: THREE, sermons: [ownAudio(2)] });
    try {
      await listenAndConfirm(a, 'sa2');
      await realClick(a, target);
      await new Promise(r => setTimeout(r, 1200));   // settle, then ASSERT the audio FIRST (with no pause() the audio engine's own subscription also unmounts the frame, so the frame check would fail first)
      assert.equal((await audio(a)).playing, false, 'the sermon kept playing under the video (' + target + ')');
      const f = await frames(a); assert.equal(f.length, 1, 'no frame after clicking ' + target);
    } finally { a.close(); }
  }
});

test('VIDEO then AUDIO: with the frame mounted, playing a Listen row removes the frame; so does the desktop mini-player\'s Play button', { skip, timeout: 300000 }, async () => {
  let a = await boot({ width: 1440, feed: THREE, sermons: [ownAudio(2)] });
  try {
    await realClick(a, '[data-watch-poster]'); assert.equal((await frames(a)).length, 1);
    await realClick(a, '[data-watch-listen="sa2"] button');
    await a.waitFor(`window.__aud && window.__aud.playing`, 'the audio to play', 20000);
    assert.equal((await frames(a)).length, 0, 'the frame is still mounted while a sermon plays');
    assert.equal((await audio(a)).playing, true);
  } finally { a.close(); }
  a = await boot({ width: 1440, feed: THREE, sermons: [ownAudio(2)] });
  try {
    await listenAndConfirm(a, 'sa2');
    await realClick(a, '[data-watch-poster]');   // audio pauses, the frame mounts
    assert.equal((await frames(a)).length, 1); await new Promise(r => setTimeout(r, 1200));
    assert.equal((await audio(a)).playing, false, 'the sermon kept playing under the frame (hero click after audio)');
    await realClick(a, 'button[aria-label="Play"]');   // the persistent mini-player under the page
    await a.waitFor(`window.__aud && window.__aud.playing`, 'the mini-player Play to start the audio', 20000);
    assert.equal((await frames(a)).length, 0, 'the frame is still mounted after the mini-player started the sermon');
  } finally { a.close(); }
});

test('an own video clicked in Up next while the frame plays: the frame is gone and the overlay is asked for that sermon', { skip, timeout: 120000 }, async () => {
  const a = await boot({ width: 1440, feed: THREE, sermons: [ownVideo(2)] });
  try {
    await realClick(a, '[data-watch-poster]'); assert.equal((await frames(a)).length, 1);
    await realClick(a, '[data-watch-row="own:sv2"] button');
    await new Promise(r => setTimeout(r, 400));
    const s = await st(a);
    assert.equal((await frames(a)).length, 0, 'the inline frame kept playing behind the overlay');
    assert.equal(s.fetchCalls.length, 1, 'the own video was not handed to the overlay'); assert.equal(s.fetchCalls[0].sha256, 'ab'.repeat(32));
  } finally { a.close(); }
});

// ── the page's own CSP refuses the frame (Pages, or any host that does not admit it): poster + "Watch on <site>", never a black box ──────────────
const realCsp = async () => (await fetch(`http://127.0.0.1:${gw.port}/index.html`)).headers.get('content-security-policy');
const noFrame = csp => csp.replace(/frame-src [^;]*/, "frame-src 'self'");
test('PRE-CHECK: the page\'s HEAD answer says the frame is refused -> the poster and "Watch on YouTube" show at once, a click mounts no frame and opens nothing by itself', { skip, timeout: 120000 }, async () => {
  const a = await boot({ width: 1440, feed: THREE, csp: { head: { csp: noFrame(await realCsp()) } } });
  try {
    await a.waitFor(`document.querySelector('[data-watch-blocked]')`, 'the refused-frame note', 15000);
    await realClick(a, '[data-watch-poster]');
    const s = await st(a);
    assert.equal((await frames(a)).length, 0, 'a frame was mounted although the page refuses it'); assert.equal(s.external, 'Watch on YouTube'); assert.equal(s.poster, true);
    assert.deepEqual(s.opened, [], 'a tab was opened without the member asking');
    await realClick(a, '[data-watch-external]');
    assert.deepEqual((await st(a)).opened, ['https://youtu.be/abcdefghi07'], 'the button did not open the source site');
  } finally { a.close(); }
});
test('PRE-CHECK is only "unknown" when the HEAD fails: a 500 that carries a refusing CSP is NOT treated as blocked (a stale cached page, an offline shell)', { skip, timeout: 120000 }, async () => {
  const a = await boot({ width: 1440, feed: THREE, csp: { head: { status: 500, csp: noFrame(await realCsp()) } } });
  try {
    await new Promise(r => setTimeout(r, 1500));
    assert.equal((await st(a)).blocked, false, 'a non-2xx HEAD was read as "the frame is refused"');
    await realClick(a, '[data-watch-poster]'); assert.equal((await frames(a)).length, 1, 'the frame did not mount');
  } finally { a.close(); }
});
for (const head of [{ csp: null }, { status: 500 }]) {
  test(`VIOLATION: the HEAD ${head.status ? 'fails (500)' : 'carries no CSP'} but the document's own CSP refuses the frame -> the listener unmounts it and shows the poster + button; no tab opens by itself`, { skip, timeout: 120000 }, async () => {
    const a = await boot({ width: 1440, feed: THREE, csp: { get: { csp: noFrame(await realCsp()) }, head } });
    try {
      await new Promise(r => setTimeout(r, 1200));
      assert.equal((await st(a)).blocked, false, 'the pre-check should not know yet (it is the listener that must catch this)');
      await realClick(a, '[data-watch-poster]');
      await a.waitFor(`document.querySelector('[data-watch-blocked]')`, 'the violation to be noticed', 10000);
      const s = await st(a);
      assert.equal((await frames(a)).length, 0, 'the refused frame is still mounted: a black box'); assert.equal(s.poster, true, 'no poster after the refusal');
      assert.equal(s.external, 'Watch on YouTube'); assert.deepEqual(s.opened, [], 'a tab was opened without a click (a lost user gesture)');
    } finally { a.close(); }
  });
}
test('frameAllowedByCsp, run as shipped: comma-joined policies must ALL allow; child-src then default-src are the fallbacks; no header is unknown', { skip, timeout: 120000 }, async () => {
  const a = await boot({ width: 1440, feed: THREE });
  try {
    const H = 'https://www.youtube-nocookie.com';
    const cases = [[`frame-src 'self' ${H}`, true], [`frame-src 'self'`, false], [`default-src 'self'; frame-src 'self' ${H}, frame-src 'self'`, false],
      [`default-src 'self'; frame-src 'self' ${H}, img-src *`, true], [`child-src https:`, true], [`default-src 'self'`, false], [`default-src 'self' ${H}`, true],
      [`img-src *`, true], [`frame-src 'none'`, false], [``, null], [`frame-src 'self'; child-src ${H}`, false],
      [`frame-src 'self', frame-src 'self' ${H}`, false],
      [`frame-src ${H}/`, true], [`frame-src ${H}/embed/abc`, true], [`frame-src HTTPS://WWW.YOUTUBE-NOCOOKIE.COM`, true], [`FRAME-SRC 'self' ${H.toUpperCase()}/`, true],
      [`frame-src https://www.youtube-nocookie.com.evil.example/`, false], [`frame-src https://evil.example/www.youtube-nocookie.com`, false]];   // the allowing policy is SECOND: a parser that never splits on the comma reads it as one policy and says yes
    const out = JSON.parse(await a.ev(`JSON.stringify(${JSON.stringify(cases.map(c => c[0]))}.map(h => frameAllowedByCsp(h)))`));
    assert.deepEqual(out, cases.map(c => c[1]));
  } finally { a.close(); }
});

test('a REFUSED frame: the hero poster is a picture only (no role, no focus stop, no label) and a keyboard Enter on it opens nothing; the one control is the "Watch on YouTube" button, which a keyboard Enter does open', { skip, timeout: 120000 }, async () => {
  const a = await boot({ width: 1440, feed: THREE, csp: { head: { csp: noFrame(await realCsp()) } } });
  try {
    await a.waitFor(`document.querySelector('[data-watch-blocked]')`, 'the refused-frame note', 15000);
    const p = JSON.parse(await a.ev(`JSON.stringify((() => { const e = document.querySelector('[data-watch-poster]'); return { role: e.getAttribute('role'), tabindex: e.getAttribute('tabindex'), label: e.getAttribute('aria-label'), hidden: e.getAttribute('aria-hidden'), focusable: e.tabIndex >= 0 }; })())`));
    assert.deepEqual(p, { role: null, tabindex: null, label: null, hidden: 'true', focusable: false }, 'the blocked poster still announces an action it does not take');
    const key = async (type) => a.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await a.ev(`document.querySelector('[data-watch-poster]').focus()`);
    await key('keyDown'); await key('keyUp'); await new Promise(r => setTimeout(r, 400));
    const s = await st(a);
    assert.equal((await frames(a)).length, 0); assert.deepEqual(s.opened, [], 'Enter on the blocked poster opened something');
    await a.ev(`document.querySelector('[data-watch-external]').focus()`);
    await key('keyDown'); await key('keyUp'); await new Promise(r => setTimeout(r, 400));
    assert.deepEqual((await st(a)).opened, ['https://youtu.be/abcdefghi07'], 'a keyboard Enter on the Watch button did not open the source site');
  } finally { a.close(); }
});
