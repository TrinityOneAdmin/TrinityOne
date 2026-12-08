// SHARED BY THE desktop-library-*.test.mjs FILES. Not a test itself.
// Boots the WHOLE app (index.html off a throwaway gateway, Chromium at a real window size) as a church member, then -- AFTER the bundle has
// loaded and BEFORE the Library tab is opened -- stubs the two seams the Watch & Listen column reads: the church's YouTube feed (the
// gateway `/feed` fetch) and `Fellowship.subscribeSermons`. Google is never reached: Network.enable, THEN Network.setBlockedURLs
// (both hosts), so a test asserts on the iframe/img `src` attributes and never on loaded content.
import assert from 'node:assert/strict';
import { openApp, churchSeed, sleep } from './desktop-space-harness.mjs';

export const BLOCKED = ['*://www.youtube-nocookie.com/*', '*://i.ytimg.com/*', '*://*.google.com/*', '*://*.googlevideo.com/*'];
export const vid = (n, extra = {}) => ({ id: 'abcdefghi' + String(n).padStart(2, '0'), ytId: 'abcdefghi' + String(n).padStart(2, '0'), title: 'Video number ' + n,
  published: new Date(Date.UTC(2026, 0, n)).toISOString(), thumb: 'https://i.ytimg.com/vi/abcdefghi' + String(n).padStart(2, '0') + '/hqdefault.jpg', ...extra });

// opts: { gw, width, feed ({channel,videos} | null = no channel), sermons ([]), keep (extra page script run before the Library opens) }
export async function bootLibrary({ gw, width = 1440, feed = null, sermons = [], pre = '', wav = false, csp = null }) {
  const seed = await churchSeed(null);
  const key = Object.keys(seed).find(k => k === 'trinityone.followedChurches');
  if (feed) seed[key][0].channel = 'https://www.youtube.com/@desktoplib';
  const a = await openApp({ port: gw.port, width, seed, path: '/index.html?tab=today', csp });
  await a.waitFor(`document.querySelector('[data-tour="tab-library"]')`, 'the sidebar');
  await a.send('Network.enable');
  await a.send('Network.setBlockedURLs', { urls: BLOCKED });
  await a.ev(`(async () => {
    window.__feed = ${JSON.stringify(feed || { channel: null, videos: [] })}; window.__sermons = ${JSON.stringify(sermons)};
    const f = window.fetch; window.__feedCalls = 0;
    window.fetch = function (u, o) { if (String(u).includes('/feed?url=')) { window.__feedCalls++; return Promise.resolve(new Response(JSON.stringify(window.__feed), { headers: { 'content-type': 'application/json' } })); } return f.apply(this, arguments); };
    Fellowship.gatewayBase = () => location.origin;
    // several screens subscribe (Today's pinned sermon too): keep them all, and let a test deliver a new list to every one of them
    window.__sermonCbs = new Set(); window.__sermonEmit = (l) => { window.__sermons = l; [...window.__sermonCbs].forEach(c => c(l)); };
    Fellowship.subscribeSermons = (npub, cb) => { window.__sermonCbs.add(cb); setTimeout(() => cb(window.__sermons), 0); return () => { window.__sermonCbs.delete(cb); }; };
    // own-video playback seam: record what the overlay asks for; the download never completes (a pending promise), so nothing leaves the page
    window.__fetchCalls = [];
    // with wav:true an AUDIO sermon resolves to a real, decodable 30 s WAV blob (the engine plays it for real); a video stays pending
    const mkWav = () => { const n = 8000 * 30, b = new ArrayBuffer(44 + n), v = new DataView(b), w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true);
      v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
      for (let i = 0; i < n; i++) v.setUint8(44 + i, 128 + Math.round(20 * Math.sin(i / 8))); return URL.createObjectURL(new Blob([b], { type: 'audio/wav' })); };
    const WAV = ${wav ? 'true' : 'false'}; let wavUrl = null;
    Fellowship.fetchSermon = (spec, opts) => { window.__fetchCalls.push({ sha256: spec.sha256, hosts: spec.hosts, mime: spec.mime, enc: !!spec.enc });
      if (WAV && String(spec.mime || '').startsWith('audio')) return Promise.resolve(wavUrl || (wavUrl = mkWav())); return new Promise(() => {}); };
    // the audio engine's latest state, for the tests that must first PROVE audio is playing
    window.__aud = null; TrinityAudio.subscribe(s => { window.__aud = s; });
    // an external open (a "Watch on ..." button, a Rumble row) is recorded, never performed
    // every <img> the app ever adds, by its src attribute (a blocked image errors and the poster falls back, so the element is gone by the time a test looks)
    window.__imgs = []; new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType !== 1) return; [n, ...(n.querySelectorAll ? n.querySelectorAll('img') : [])].forEach(e => { if (e.tagName === 'IMG') window.__imgs.push(e.getAttribute('src')); }); }))).observe(document, { subtree: true, childList: true });
    window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; };
    ${pre}
  })()`);
  await a.ev(`document.querySelector('[data-tour="tab-library"]').click()`);
  await a.waitFor(`document.querySelector('[data-lib-heading]')`, 'the desktop Library page');
  await sleep(700);
  return a;
}
// the content column = the node that holds both halves; geometry helpers run IN the page
export const GEO = `(() => {
  const col = document.querySelector('[data-desktop-library]'), r = e => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
  const w = col.querySelector('[data-lib-half="watch"]'), l = col.querySelector('[data-lib-half="library"]');
  return { col: r(col), watch: r(w), lib: r(l), vw: innerWidth, docW: document.documentElement.scrollWidth };
})()`;

// A REAL mouse click at the centre of an element (Input.dispatchMouseEvent), so Chromium sees a user gesture and autoplay is allowed.
export async function realClick(a, selector, nth = 0) {
  const r = JSON.parse(await a.ev(`JSON.stringify((() => { const e = document.querySelectorAll(${JSON.stringify(selector)})[${nth}]; if (!e) return null; e.scrollIntoView({ block: 'center' });
    const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })())`));
  assert.ok(r, 'nothing matches ' + selector + ' [' + nth + ']');
  await a.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
  await a.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', buttons: 1, clickCount: 1 });
  await a.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(350);
}
export const WATCH_HALF = `document.querySelector('[data-lib-half="watch"]')`;
// what the Watch & Listen half shows: hero title + poster/iframe state, the rows in order, the visible text
export const WATCH_STATE = `JSON.stringify((() => { const h = ${WATCH_HALF}, q = s => [...h.querySelectorAll(s)];
  const hero = h.querySelector('[data-watch-hero]'), box = hero && hero.firstElementChild, hb = h.getBoundingClientRect(), bb = box && box.getBoundingClientRect();
  const fr = h.querySelector('iframe');
  return { hero: !!hero, title: hero ? h.querySelector('[data-watch-hero-title]').textContent : null, poster: !!h.querySelector('[data-watch-poster]'),
    iframes: document.querySelectorAll('iframe').length, frameSrc: fr ? fr.getAttribute('src') : null,
    posterImg: (() => { const i = hero && hero.querySelector('img'); return i ? i.getAttribute('src') : null; })(),
    rows: q('[data-watch-row]').map(e => e.getAttribute('data-watch-row')), listen: q('[data-watch-listen]').map(e => e.getAttribute('data-watch-listen')),
    heroW: bb ? Math.round(bb.width) : 0, heroH: bb ? Math.round(bb.height) : 0, halfW: Math.round(hb.width),
    external: (h.querySelector('[data-watch-external]') || {}).textContent || null, note: (h.querySelector('[data-watch-source-note]') || {}).textContent || null,
    blocked: !!h.querySelector('[data-watch-blocked]'), text: h.innerText, opened: window.__opened, imgs: window.__imgs, fetchCalls: window.__fetchCalls }; })())`;
// the church's own sermons (what Fellowship.subscribeSermons delivers): a video and an audio
export const ownVideo = (n, extra = {}) => ({ id: 'sv' + n, title: 'Own video ' + n, mime: 'video/mp4', size: 1048576, sha256: 'ab'.repeat(32), hosts: ['http://127.0.0.1:1'], enc: false, contentTs: Math.floor(Date.UTC(2026, 0, n) / 1000), ...extra });
export const ownAudio = (n, extra = {}) => ({ id: 'sa' + n, title: 'Own audio ' + n, mime: 'audio/mpeg', size: 2097152, sha256: 'cd'.repeat(32), hosts: ['http://127.0.0.1:1'], enc: false, contentTs: Math.floor(Date.UTC(2026, 0, n) / 1000), ...extra });
