// ON A COMPUTER THE WATCH & LISTEN HALF LEADS WITH THE NEWEST VIDEO, LISTS THE REST UNDER IT, AND NAMES EACH VIDEO'S REAL SOURCE SITE.
// Run: node --test scripts/the-desktop-watch-column-shows-the-newest-video.test.mjs
//
// PLAN-desktop-library-2026-12-08 chunk 2 (T2 poster half, T4, T5, T6, the platform-naming decision). The WHOLE app in Chromium; the church's feed and
// sermons are stubbed AFTER the bundle loads and BEFORE the Library opens (desktop-library-world.mjs); Google is blocked at the network, so every assertion
// reads an element's attribute or text and never a loaded page. Nothing matches text in app/*.jsx (rule 3): the shipped helpers are called in the page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, startGateway } from './desktop-space-harness.mjs';
import { bootLibrary, realClick, WATCH_STATE, vid, ownVideo, ownAudio } from './desktop-library-world.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null;
before(async () => { if (!CHROME) return; gw = await startGateway(); });
after(() => { try { gw && gw.stop(); } catch {} });
const FEED = (videos, ch = {}) => ({ channel: { name: 'Desktop Lib Channel', url: 'https://www.youtube.com/@desktoplib', platform: 'youtube', ...ch }, videos });
async function state(opts) { const a = await bootLibrary({ gw, ...opts }); try { return { s: JSON.parse(await a.ev(WATCH_STATE)), a }; } catch (e) { a.close(); throw e; } }

for (const w of [1280, 1440]) {
  test(`at ${w} the hero is the NEWEST video by date (not the first in the feed): a poster, no frame, filling the column, 16:9; the rest listed newest first under it`, { skip, timeout: 120000 }, async () => {
    const { s, a } = await state({ width: w, feed: FEED([vid(3), vid(7), vid(5), vid(1), vid(6)]) });
    try {
      assert.equal(s.title, 'Video number 7', 'the hero is not the newest video');
      assert.equal(s.poster, true, 'the hero should be a poster until the member asks to play');
      assert.equal(s.iframes, 0, 'a frame exists before any click');
      assert.ok(s.heroW >= s.halfW * 0.85, `the hero is ${s.heroW}px in a ${s.halfW}px column: not most of the width`);
      assert.ok(Math.abs(s.heroW / s.heroH - 16 / 9) < 0.06, `the hero is ${s.heroW} x ${s.heroH}, not 16:9`);
      assert.deepEqual(s.rows, ['yt:abcdefghi06', 'yt:abcdefghi05', 'yt:abcdefghi03', 'yt:abcdefghi01'], 'the playlist is not the other four, newest first, without the hero');
      assert.ok(s.imgs.includes(vid(7).thumb), 'the hero poster never asked for the newest video\'s own thumbnail: ' + JSON.stringify(s.imgs));
    } finally { a.close(); }
  });
}

test('empty and partial states at 1440: nothing; audio only; videos only; one video', { skip, timeout: 300000 }, async () => {
  let r = await state({ width: 1440 });   // no church channel, no sermons
  try {
    assert.equal(r.s.hero, false, 'a hero box is drawn with no video at all');
    assert.ok(/Nothing here yet/.test(r.s.text), 'the empty card is gone: ' + r.s.text.slice(0, 120));
  } finally { r.a.close(); }
  r = await state({ width: 1440, sermons: [ownAudio(2), ownAudio(4)] });
  try {
    assert.equal(r.s.hero, false, 'audio only: a hero (a video placeholder) is drawn');
    assert.deepEqual(r.s.listen.sort(), ['sa2', 'sa4'], 'audio only: the Listen rows are missing');
    assert.ok(!/Up next/.test(r.s.text), 'audio only: an Up next heading with nothing under it');
  } finally { r.a.close(); }
  r = await state({ width: 1440, feed: FEED([vid(2), vid(4)]) });
  try {
    assert.equal(r.s.title, 'Video number 4'); assert.deepEqual(r.s.rows, ['yt:abcdefghi02']);
    assert.equal(r.s.listen.length, 0, 'videos only: a Listen block is drawn'); assert.ok(!/Listen/i.test(r.s.text.replace(/Watch & Listen/g, '')), 'videos only: the word Listen appears');
  } finally { r.a.close(); }
  r = await state({ width: 1440, feed: FEED([vid(9)]) });
  try {
    assert.equal(r.s.title, 'Video number 9'); assert.deepEqual(r.s.rows, []); assert.ok(!/Up next/.test(r.s.text), 'one video: an Up next heading with no rows');
  } finally { r.a.close(); }
});

test('a hostile id, a Rumble link and a video with no date are never the hero; the dateless one sorts last; a Rumble row opens its own page and nothing is framed', { skip, timeout: 180000 }, async () => {
  const hostile = { ...vid(30), id: 'x', ytId: 'abc&autoplay=0#', title: 'Hostile id', published: new Date(Date.UTC(2026, 5, 1)).toISOString() };
  const rumble = { id: '/v5abc-some-talk.html', rumbleUrl: 'https://rumble.com/v5abc-some-talk.html', title: '', published: '', thumb: '' };
  const nodate = { ...vid(20), title: 'No date', published: '' };
  const { s, a } = await state({ width: 1440, feed: FEED([hostile, rumble, nodate, vid(2), vid(4)]) });
  try {
    assert.equal(s.title, 'Video number 4', 'the hero is not the newest VALID dated video');
    assert.deepEqual(s.rows.slice(0, 2), ['yt:abcdefghi02', 'yt:abcdefghi20'], 'the dateless video is not the oldest valid one');
    assert.ok(s.rows.some(r => r.startsWith('other:')), 'the Rumble row and the hostile row are not listed');
    assert.equal(s.iframes, 0, 'something is framed');
    assert.ok(/Video on Rumble/.test(s.text), 'the Rumble row does not say it is a Rumble video');
    await realClick(a, '[data-watch-row^="other:"]', 1);   // rows: hostile (feed order first), then the Rumble link
    const after = JSON.parse(await a.ev(WATCH_STATE));
    assert.deepEqual(after.opened, ['https://rumble.com/v5abc-some-talk.html'], 'the Rumble row did not open its own page');
    assert.equal(after.iframes, 0, 'a Rumble click framed something');
    await realClick(a, '[data-watch-row^="other:"]', 0);
    assert.deepEqual(JSON.parse(await a.ev(WATCH_STATE)).opened.length, 1, 'the hostile-id row opened a page');
    // safeYtId, run as shipped, on six inputs
    const ids = JSON.parse(await a.ev(`JSON.stringify(['dQw4w9WgXcQ', 'abc&autoplay=0#', 'short', 'dQw4w9WgXcQ&x=1', '', null].map(x => safeYtId(x)))`));
    assert.deepEqual(ids, ['dQw4w9WgXcQ', '', '', '', '', '']);
  } finally { a.close(); }
});

test('an own video newer than every YouTube video is the hero: a poster, and its click goes through playSelf (overlay gets sha256, hosts, mime, enc and the church date)', { skip, timeout: 180000 }, async () => {
  const mine = ownVideo(15, { host: undefined, hosts: undefined, hostOnly: 1 }); delete mine.hostOnly; mine.host = 'http://127.0.0.1:2'; delete mine.hosts;   // a legacy single `host`: playSelf maps it to hosts
  const { s, a } = await state({ width: 1440, feed: FEED([vid(2), vid(4)]), sermons: [mine] });
  try {
    assert.equal(s.title, 'Own video 15', 'the newer own video is not the hero'); assert.equal(s.iframes, 0);
    assert.ok(s.rows.includes('yt:abcdefghi04'), 'the YouTube videos are not listed under it');
    await realClick(a, '[data-watch-poster]');
    const calls = JSON.parse(await a.ev(`JSON.stringify(window.__fetchCalls)`));
    assert.deepEqual(calls, [{ sha256: 'ab'.repeat(32), hosts: ['http://127.0.0.1:2'], mime: 'video/mp4', enc: false }], 'the overlay was not given the sermon through playSelf');
    const over = await a.ev(`document.body.innerText`);
    assert.ok(/Own video 15/.test(over) && /15 Jan 2026|Jan 15, 2026|15\/01\/2026|01\/15\/2026/.test(over), 'the player does not show the church\'s own date for the sermon');
    assert.equal(JSON.parse(await a.ev(WATCH_STATE)).iframes, 0);
  } finally { a.close(); }
});

test('each video names ITS OWN source site: a YouTube hero says YouTube, a Rumble row says Rumble, an unknown one says the original site; the note names the real sites', { skip, timeout: 240000 }, async () => {
  const rumble = { id: '/v5abc-some-talk.html', rumbleUrl: 'https://rumble.com/v5abc-some-talk.html', title: '', published: '', thumb: '' };
  const strange = { id: 'zzz', title: '', published: '', thumb: '', url: 'https://video.example/1' };
  let r = await state({ width: 1440, feed: FEED([vid(4), rumble]) });
  try {
    assert.equal(r.s.external, 'Watch on YouTube'); assert.ok(/Video on Rumble/.test(r.s.text) && !/Video on YouTube/.test(r.s.text), 'rows: ' + r.s.text);
    assert.equal(r.s.note, 'Pictures and videos come from YouTube and Rumble');
    const helper = JSON.parse(await r.a.ev(`JSON.stringify([platformLabel({ ytId: 'dQw4w9WgXcQ' }), platformLabel({ rumbleUrl: 'https://rumble.com/v1-a.html' }), platformLabel({}), platformLabel({ rumbleUrl: 'https://evil.example/rumble.com/' }), sourceNote([{}]), sourceNote([])])`));
    assert.deepEqual(helper, ['YouTube', 'Rumble', 'the original site', 'the original site', 'Videos are shown from the site they were posted on', 'Videos are shown from the site they were posted on']);
  } finally { r.a.close(); }
  r = await state({ width: 1440, feed: FEED([rumble], { platform: 'rumble', name: 'Rumble channel' }) });
  try {
    assert.equal(r.s.hero, false, 'a Rumble-only feed has a hero: ' + r.s.text);
    assert.equal(r.s.note, 'Pictures and videos come from Rumble'); assert.ok(!/YouTube/.test(r.s.text), 'the word YouTube appears for a Rumble-only church: ' + r.s.text);
  } finally { r.a.close(); }
  r = await state({ width: 1440, feed: FEED([strange]) });
  try {
    assert.ok(/Video on the original site/.test(r.s.text), 'an unknown site is not named neutrally: ' + r.s.text); assert.equal(r.s.note, 'Videos are shown from the site they were posted on');
    assert.ok(!/YouTube|Rumble/.test(r.s.text), 'a platform is named for an item that has none');
  } finally { r.a.close(); }
});

test('the poster address is decided in ONE function: YouTube\'s image host is accepted, anything else is dropped', { skip, timeout: 120000 }, async () => {
  const { a } = await state({ width: 1440, feed: FEED([vid(4)]) });
  try {
    const out = JSON.parse(await a.ev(`JSON.stringify([videoPosterUrl({ thumb: 'https://i.ytimg.com/vi/x/hq.jpg' }), videoPosterUrl({ thumb: 'https://evil.example/i.ytimg.com/x.jpg' }), videoPosterUrl({ thumb: 'http://i.ytimg.com/x.jpg' }), videoPosterUrl({})])`));
    assert.deepEqual(out, ['https://i.ytimg.com/vi/x/hq.jpg', '', '', '']);
  } finally { a.close(); }
});

test('a TIE on the timestamp: the church\'s own video is the hero, whichever order the sources arrive in', { skip, timeout: 120000 }, async () => {
  // ownVideo(7) and vid(7) are both dated 7 Jan 2026 to the second
  const r = await state({ width: 1440, feed: FEED([vid(7), vid(3)]), sermons: [ownVideo(7)] });
  try {
    assert.equal(r.s.title, 'Own video 7', 'the YouTube video won a tie against the church\'s own'); assert.ok(r.s.rows.includes('yt:abcdefghi07'), 'the tied YouTube video is not listed: ' + r.s.rows);
  } finally { r.a.close(); }
});

test('a scheduled video (upcoming / premiere) is never the hero, even when it is the newest; it is still listed, and opens on its site', { skip, timeout: 120000 }, async () => {
  const r = await state({ width: 1440, feed: FEED([vid(9, { upcoming: true }), vid(8, { premiere: true }), vid(3)]) });
  try {
    assert.equal(r.s.title, 'Video number 3', 'a scheduled video became the hero');
    assert.ok(!r.s.rows.includes('yt:abcdefghi09') && !r.s.rows.includes('yt:abcdefghi08'), 'a scheduled video is an inline-playable row: ' + r.s.rows);
    assert.ok(/Video number 9/.test(r.s.text) && /Video number 8/.test(r.s.text), 'the scheduled videos vanished from the list');
  } finally { r.a.close(); }
});

test('a feed that lists the same video twice shows it once (one row, one key)', { skip, timeout: 120000 }, async () => {
  const r = await state({ width: 1440, feed: FEED([vid(3), vid(3), vid(5), vid(5)]) });
  try {
    assert.equal(r.s.title, 'Video number 5'); assert.deepEqual(r.s.rows, ['yt:abcdefghi03'], 'a duplicate row appeared: ' + r.s.rows);
  } finally { r.a.close(); }
});

test('the source note sits directly under the hero (before the Up next list), and with no hero it still shows at the top', { skip, timeout: 120000 }, async () => {
  let r = await state({ width: 1440, feed: FEED([vid(5), vid(3)]) });
  try {
    const o = JSON.parse(await r.a.ev(`JSON.stringify((() => { const n = document.querySelector('[data-watch-source-note]'), h = document.querySelector('[data-watch-hero]'), row = document.querySelector('[data-watch-row]');
      return { inHero: !!n && h.contains(n), beforeRows: !!n && !!(n.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING), afterButton: !!n && !!(h.querySelector('[data-watch-external]').compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) }; })())`));
    assert.deepEqual(o, { inHero: true, beforeRows: true, afterButton: true });
  } finally { r.a.close(); }
  r = await state({ width: 1440, feed: FEED([{ id: '/v5', rumbleUrl: 'https://rumble.com/v5abc-t.html', title: '', published: '', thumb: '' }], { platform: 'rumble' }) });
  try { assert.equal(r.s.note, 'Pictures and videos come from Rumble'); } finally { r.a.close(); }
});
