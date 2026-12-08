// SHARED BY THE desktop-library-*.test.mjs FILES. Not a test itself.
// Boots the WHOLE app (index.html off a throwaway gateway, Chromium at a real window size) as a church member, then -- AFTER the bundle has
// loaded and BEFORE the Library tab is opened -- stubs the two seams the Watch & Listen column reads: the church's YouTube feed (the
// gateway `/feed` fetch) and `Fellowship.subscribeSermons`. Google is never reached: Network.enable, THEN Network.setBlockedURLs
// (both hosts), so a test asserts on the iframe/img `src` attributes and never on loaded content.
import { openApp, churchSeed, sleep } from './desktop-space-harness.mjs';

export const BLOCKED = ['*://www.youtube-nocookie.com/*', '*://i.ytimg.com/*', '*://*.google.com/*', '*://*.googlevideo.com/*'];
export const vid = (n, extra = {}) => ({ id: 'abcdefghi' + String(n).padStart(2, '0'), ytId: 'abcdefghi' + String(n).padStart(2, '0'), title: 'Video number ' + n,
  published: new Date(Date.UTC(2026, 0, n)).toISOString(), thumb: 'https://i.ytimg.com/vi/abcdefghi' + String(n).padStart(2, '0') + '/hqdefault.jpg', ...extra });

// opts: { gw, width, feed ({channel,videos} | null = no channel), sermons ([]), keep (extra page script run before the Library opens) }
export async function bootLibrary({ gw, width = 1440, feed = null, sermons = [], pre = '' }) {
  const seed = await churchSeed(null);
  const key = Object.keys(seed).find(k => k === 'trinityone.followedChurches');
  if (feed) seed[key][0].channel = 'https://www.youtube.com/@desktoplib';
  const a = await openApp({ port: gw.port, width, seed, path: '/index.html?tab=today' });
  await a.waitFor(`document.querySelector('[data-tour="tab-library"]')`, 'the sidebar');
  await a.send('Network.enable');
  await a.send('Network.setBlockedURLs', { urls: BLOCKED });
  await a.ev(`(async () => {
    window.__feed = ${JSON.stringify(feed || { channel: null, videos: [] })}; window.__sermons = ${JSON.stringify(sermons)};
    const f = window.fetch; window.__feedCalls = 0;
    window.fetch = function (u, o) { if (String(u).includes('/feed?url=')) { window.__feedCalls++; return Promise.resolve(new Response(JSON.stringify(window.__feed), { headers: { 'content-type': 'application/json' } })); } return f.apply(this, arguments); };
    Fellowship.gatewayBase = () => location.origin;
    Fellowship.subscribeSermons = (npub, cb) => { window.__sermonCb = cb; setTimeout(() => cb(window.__sermons), 0); return () => { if (window.__sermonCb === cb) window.__sermonCb = null; }; };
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
