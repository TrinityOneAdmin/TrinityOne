// SHARED BY THE DESKTOP-SPACE TESTS (the-desktop-*.test.mjs, the-phone-*-did-not-move.test.mjs).
// Not a test itself. Everything here drives the REAL screens from app/*.jsx: they are compiled with the build's own esbuild,
// rendered through the miniature React in scripts/render-jsx-screen.mjs, serialised to HTML, dressed in index.html's OWN
// <style> blocks and laid out by a real Chromium, so every number a test reads is a getBoundingClientRect() of the shipped
// screen. Nothing matches text in app/*.jsx (CLAUDE.md rule 3).
//
// Chromium and the static server both use EPHEMERAL ports (no fixed port to collide with a concurrent suite).
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as tcpServer } from 'node:net';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, normalize, relative } from 'node:path';
import { WebSocket } from 'ws';
import { loadScreen, miniReact } from './render-jsx-screen.mjs';

export const ROOT = new URL('../', import.meta.url).pathname;
export const CHROME = [process.env.TRIN_CHROME, '/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean).find(p => existsSync(p));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const BASE_SHA = '1de16e6f';   // the commit this branch was cut from: the phone guards compare against ITS copy of each screen

export function freePort() {
  return new Promise((res, rej) => { const s = tcpServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
}

// ── the tree -> HTML ────────────────────────────────────────────────────────────────────────────────────────
const UNITLESS = new Set(['opacity', 'zIndex', 'fontWeight', 'lineHeight', 'flex', 'flexGrow', 'flexShrink',
  'order', 'zoom', 'aspectRatio', 'strokeWidth', 'strokeDashoffset', 'strokeDasharray', 'fillOpacity', 'strokeOpacity']);
const SVG_ATTR = { strokeWidth: 'stroke-width', strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin',
  strokeDasharray: 'stroke-dasharray', strokeDashoffset: 'stroke-dashoffset', strokeOpacity: 'stroke-opacity',
  fillOpacity: 'fill-opacity', clipPath: 'clip-path', viewBox: 'viewBox', className: 'class', htmlFor: 'for' };
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'area', 'base', 'col', 'embed', 'track', 'wbr']);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const kebab = k => (k.startsWith('Webkit') ? '-webkit-' + k.slice(6) : k).replace(/[A-Z]/g, c => '-' + c.toLowerCase()).replace(/^-webkit--/, '-webkit-');
const cssOf = style => Object.entries(style || {})
  .filter(([, v]) => v != null && v !== false && v !== '')
  .map(([k, v]) => `${kebab(k)}:${typeof v === 'number' && !UNITLESS.has(k) ? v + 'px' : v}`).join(';');

export function serialize(node) {
  const out = [];
  (function walk(n) {
    if (n == null || n === false || n === true) return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (typeof n === 'string' || typeof n === 'number') { out.push(esc(n)); return; }
    if (typeof n !== 'object') return;
    if (typeof n.type === 'function' || n.type === 'Fragment') { (n.kids || []).forEach(walk); return; }
    const tag = String(n.type);
    const attrs = [];
    let inner = null;
    for (const [k, v] of Object.entries(n.props || {})) {
      if (k.startsWith('aria-') && typeof v === 'boolean') { attrs.push(`${k}="${v}"`); continue; }
      if (k === 'children' || k === 'key' || k === 'ref' || v == null || v === false || typeof v === 'function') continue;
      if (k === 'style') { const s = cssOf(v); if (s) attrs.push(`style="${esc(s)}"`); continue; }
      if (k === 'dangerouslySetInnerHTML') { inner = v.__html; continue; }
      attrs.push(`${SVG_ATTR[k] || (/^[a-z-]+$/.test(k) ? k : kebab(k))}="${esc(v === true ? '' : v)}"`);
    }
    out.push(`<${tag} ${attrs.join(' ')}>`);
    if (inner != null) out.push(inner); else (n.kids || []).forEach(walk);
    if (!VOID.has(tag)) out.push(`</${tag}>`);
  })(node);
  return out.join('');
}

export function pageCss() {
  return [...readFileSync(join(ROOT, 'index.html'), 'utf8').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
}

// THE SCREEN AT THE BASE COMMIT: `git show <sha>:<path>` written next to nothing in the tree (a temp dir) and handed to loadScreen
// by a path relative to ROOT. Never read from the working tree: the guard would then compare the branch with itself.
const baseDir = mkdtempSync(join(tmpdir(), 'trin-base-'));
// `sha` (default BASE_SHA, so every existing caller keeps its base) is IN THE TEMP FILENAME: two shas for the same file used to land on
// the same path, the second overwriting the first, so a guard asking for 1de16e6f could silently compare against 7e89ffc6 (or the reverse).
export function baseScreenPath(relPath, sha = BASE_SHA) {
  const f = join(baseDir, sha + '__' + relPath.replace(/[\\/]/g, '__'));
  writeFileSync(f, execFileSync('git', ['show', `${sha}:${relPath}`], { cwd: ROOT, maxBuffer: 1 << 26 }));
  // the compiled file lives outside ROOT, so give loadScreen a ROOT-relative path; esbuild resolves nothing from it (classic script)
  return relative(ROOT, f);
}
export function cleanupBase() { try { rmSync(baseDir, { recursive: true, force: true }); } catch {} }

const Stub = n => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };

// ── the real TodayScreen ─────────────────────────────────────────────────────────────────────────────────────
// `file` is 'app/screens-today.jsx' (the branch) or baseScreenPath(...) (the base). `desktop` is what the app shell puts on ctx.
// `safety` seeds an OPEN safety check (so SafetyBanner renders), `rota` leaves the rota feature on (What's happening renders).
export function mountToday({ file = 'app/screens-today.jsx', desktop, width = 390, safety = false, church = true, votdOff = false, resources = true, features = null, care = true, audioFeed = '', bookmarks = null, readHistory = null, recentShare = null } = {}) {
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const { ChurchBadge } = loadScreen('app/screens-church.jsx', ['ChurchBadge'],
    { React, window: {}, safeCssColor: (c, d) => d, safeImgUrl: () => '' });
  const date = new Date('2026-09-30T09:00:00Z');
  const store = new Map();
  if (votdOff) store.set('trinityone.votd-off', '1');
  const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: k => { store.delete(k); } };
  const win = {
    addEventListener() {}, removeEventListener() {}, innerWidth: width, localStorage,
    Fellowship: { subscribeCareRequests: () => () => {}, cancelCareRequest() {}, childCareAudience: async () => [],
      // calls back synchronously with one open check, so SafetyBanner has something to draw
      subscribeSafetyCheck: (cb) => { cb(safety ? { id: 'chk1', title: 'Are you safe?', message: 'Please tell us you are safe.', ts: 1, createdAt: 1 } : null); return () => {}; } },
    ChurchBadge,
    TrinityData: { NOTIFICATIONS: [], PLANS: [{ id: 'p1', name: 'Plan', title: 'Plan', days: [{ d: 1, ref: 'John 1' }] }],
      VOTD_POOL: [{ ref: 'John 3:16', text: 'For God so loved the world.' }] },
    Bible: { parseRef: () => null, loaded: false, books: () => [], getVerses: () => [], maxChapter: () => 1,
      activeVersion: 'WEB', refLabel: () => '', defaultLoc: () => ({ book: 43, chap: 1 }) },
  };
  // `bookmarks` (default null = none, exactly as before): saved verses as the app stores them, by CANONICAL DOTTED KEY
  // ({ id:'43.3.16', ref:'43.3.16', ts }). The Bible stub then becomes a LOADED one that can read John 3 (and, like the real
  // engine, cannot parse a dotted key), and window.verseRefLabel turns a key into its label as screens-read.jsx does.
  if (bookmarks) {
    win.Bible = { parseRef: () => null, loaded: true, books: () => [43], activeVersion: 'WEB', defaultLoc: () => ({ book: 43, chap: 1 }), maxChapter: () => 1,
      getVerses: (b, c) => (b === 43 && c === 3 ? [{ v: 16, text: 'For God so loved the world that he gave his only begotten Son.' }, { v: 17, text: 'For God sent not his Son into the world to condemn the world.' }] : []),
      refLabel: (loc, v) => (loc.book === 43 ? 'John ' + loc.chap + ':' + v : 'Book ' + loc.book + ' ' + loc.chap + ':' + v) };
    win.verseRefLabel = (ref) => { const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(ref)); return m ? win.Bible.refLabel({ book: +m[1], chap: +m[2] }, +m[3]) : ref; };
  }
  // `readHistory` (default null = none, exactly as before): earlier reading places as app.jsx stores them ({ book, chap }, newest
  // first) under trinityone.readHistory.<version>; the Bible stub then needs the book names TodayScreen prints.
  if (readHistory) {
    win.Bible = { ...win.Bible, bookName: b => (b === 43 ? 'John' : ''), bookAbbr: b => (b === 43 ? 'Jn' : '') };
  }
  // `recentShare` (default null = none, exactly as before): the descriptor the Recently shared card draws from; the renderer is a
  // canvas-less stub that never answers, so the card shows its text fallback (no network, no canvas in node).
  if (recentShare) win.shareCardRenderFromDescriptor = () => new Promise(() => {});
  const doc = { addEventListener() {}, removeEventListener() {}, querySelector: () => null };
  // a section label that DRAWS its text, so a card can be told from its heading by what is on the page
  const SectionLabel = ({ children }) => React.createElement('div', { style: { fontSize: 12, height: 16, marginBottom: 8 } }, children);
  const globals = {
    React, window: win, localStorage, document: doc,
    navigator: { userAgent: '' }, location: { search: '', hostname: 'x' },
    setTimeout, clearTimeout, setInterval, clearInterval, console, Icon, ChurchBadge,
    lsGet: (k, d) => (k === 'trinityone.streak' ? { count: 7, last: date.toISOString().slice(0, 10) } : (readHistory && k === 'trinityone.readHistory.WEB') ? readHistory : d),
    lsSet: () => {},
    cx: (...a) => a.filter(Boolean).join(' '),
    safeCssColor: (c, d) => c || d,
    SectionLabel, Halo: Stub('Halo'), Sheet: Stub('Sheet'), IconBtn: Stub('IconBtn'),
    useTrinityAudio: () => ({ track: null, playing: false }),
    todayISO: () => date.toISOString().slice(0, 10),
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [date])); } static now() { return date.getTime(); } },
    fetch: async () => ({ ok: false, json: async () => ({}) }),
  };
  const { useBackLayer } = loadScreen('app/ui.jsx', ['useBackLayer'], { React, window: {}, Icon, document: { addEventListener() {}, removeEventListener() {} } });
  globals.useBackLayer = useBackLayer;
  const { TodayScreen } = loadScreen(file, ['TodayScreen'], globals);
  const ctx = {
    church: church ? { name: 'St Bartholomew', initials: 'SB', npub: 'np1', ...(audioFeed ? { audioFeed } : {}), features: features || (resources ? undefined : { resources: false }) } : null,
    care: { settings: { enabled: care } },
    openChurchSwitcher() {}, openSearch() {}, openNotifications() {}, dark: false, toggleDark() {}, openListen() {},
    toast() {}, netUnread: 0, openServing() {}, planProgress: { p1: [1] }, plans: [], bookmarks: [], notes: {}, highlights: {},
    bookmarkItems: bookmarks || [], gotoRef() {}, openReader() {},
  };
  if (recentShare) ctx.myData = { settings: { get: (k, d) => (k === 'recentShare' ? recentShare : d) } };
  if (readHistory) ctx.loc = { book: 43, chap: 3 };
  if (desktop !== undefined) ctx.desktop = desktop;
  const M = { ctx, store, tree: null, redraw() { M.tree = draw(TodayScreen, { ctx }); return M.tree; } };
  M.redraw(); M.redraw();   // the second draw shows what the mount effects (the safety subscription) set
  return M;
}

// ── the real LibraryHome ─────────────────────────────────────────────────────────────────────────────────────
export function mountLibrary({ file = 'app/screens-library.jsx', desktop, width = 390 } = {}) {
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const win = { addEventListener() {}, removeEventListener() {}, innerWidth: width, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  new Function('window', execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [join(ROOT, 'app/data.jsx'), '--jsx=transform', '--log-level=error'], { encoding: 'utf8', maxBuffer: 1 << 26 }))(win);
  win.MyData = { count: () => 3 };
  win.Bible = { installedMap: () => ({}), versions: () => [] };
  const SectionLabel = ({ children }) => React.createElement('div', { style: { fontSize: 12, height: 16, marginBottom: 8 } }, children);
  const globals = {
    React, window: win, document: { addEventListener() {}, removeEventListener() {} }, localStorage: win.localStorage,
    navigator: { userAgent: '' }, location: { search: '', hostname: 'x' },
    setTimeout, clearTimeout, setInterval, clearInterval, console, Icon, SectionLabel,
    cx: (...a) => a.filter(Boolean).join(' '),
    safeCssColor: (c, d) => c || d, safeImgUrl: () => '',
  };
  const { LibraryHome } = loadScreen(file, ['LibraryHome'], globals);
  const ctx = { journalEntries: [], openCollection() {}, openStore() {}, openModule() {}, openAudioBibles() {}, newJournal() {} };
  if (desktop !== undefined) ctx.desktop = desktop;
  return { ctx, tree: draw(LibraryHome, { ctx }) };
}

// ── a Chromium with an ephemeral debug port, serving ONE html string plus the repo's own files (fonts) ──────────
export async function openBrowser() {
  if (!CHROME) return null;
  const cdp = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'trin-dsk-chr-'));
  let current = '';
  const srv = createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/page.html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(current); }
    const f = join(ROOT, normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(ROOT) || !existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': { '.css': 'text/css', '.woff2': 'font/woff2' }[extname(f)] || 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const chr = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${cdp}`, '--no-sandbox', '--disable-gpu',
    '--host-resolver-rules=MAP app.trinityone.church 127.0.0.1:9, MAP *.ts.net 127.0.0.1:9, MAP trinityone.church 127.0.0.1:9',
    `--user-data-dir=${join(dir, 'prof')}`, 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 60 && !(targets && targets.length); i++) { await sleep(300); try { targets = await (await fetch(`http://127.0.0.1:${cdp}/json`)).json(); } catch {} }
  if (!(targets && targets.length)) throw new Error('chromium never exposed a debug target');
  const page = targets.find(t => t.type === 'page') || targets[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 5e8 });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  let id = 0; const pend = new Map();
  ws.on('message', d => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  const B = {
    send, cdp,
    // lay `html` out at `width` px (mobile:false for a computer, true for a phone) and evaluate `fn` there
    async measure(html, { width, height = 900, mobile = false }, fn) {
      current = html;
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      await send('Page.navigate', { url: `http://127.0.0.1:${srv.address().port}/page.html` });
      await sleep(400);
      await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => 1)', awaitPromise: true });
      const r = await send('Runtime.evaluate', { expression: `JSON.stringify((${fn})())`, returnByValue: true });
      if (r.result.exceptionDetails) throw new Error('probe threw: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
      return JSON.parse(r.result.result.value);
    },
    close() { try { ws.close(); } catch {} try { chr.kill('SIGKILL'); } catch {} try { srv.close(); } catch {} try { rmSync(dir, { recursive: true, force: true }); } catch {} },
  };
  return B;
}

// the document a screen is laid out in: index.html's own CSS, the app's fonts, the `.trinity` root (with `.desktop` on a computer) and the
// column the shell gives it (desktop: centred, capped at `maxWidth`; phone: the full width)
export function pageFor(tree, { desktop, maxWidth = 1180, wrap = false, flushLeft = false } = {}) {
  // `wrap`: the screen is a bare Fragment (LibraryHome) that the app puts inside ScreenScroll, so give it the same scroller
  const body = wrap ? `<div class="no-scrollbar" style="position:absolute;inset:0;overflow-y:auto;padding:8px 18px 96px">${serialize(tree)}</div>` : serialize(tree);
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="stylesheet" href="/vendor/fonts/fonts.css">
<style>${pageCss()}
html,body{margin:0;padding:0} *{animation:none!important}
#app{position:relative;width:100%;height:100vh;overflow:hidden}
#col{position:relative;height:100%;${desktop ? `width:100%;max-width:${maxWidth}px;margin:${flushLeft ? '0' : '0 auto'}` : ''}}
#col>div.no-scrollbar{position:absolute;inset:0;overflow-y:auto;overflow-x:hidden}</style>
<div id="app" class="trinity${desktop ? ' desktop' : ''}"><div id="col">${body}</div></div>`;
}

// ── the WHOLE app (chunk C): a throwaway gateway + a Chromium window of a given size, ephemeral ports ─────────────────────
// startGateway() -> { port, stop() }.  openApp({ port, width, seed, path }) -> { ev, send, setSize, reload, close }.
// `seed` is written into localStorage BEFORE any script runs (only where the key is still unset, so a reload keeps the member's own choice).
export async function startGateway({ churchNpub } = {}) {
  const { generateSecretKey, getPublicKey } = await import('nostr-tools/pure');
  const { npubEncode } = await import('nostr-tools/nip19');
  const port = await freePort();
  const dataDir = mkdtempSync(join(tmpdir(), 'trin-dsg-'));
  const relay = spawn(process.execPath, ['scripts/gateway.mjs', String(port)], { cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: churchNpub || npubEncode(getPublicKey(generateSecretKey())), RELAY_MAX_EVENTS: '5000', RELAY_SYNC: '0' } });
  const t0 = Date.now();
  for (;;) { try { if ((await fetch(`http://127.0.0.1:${port}/status`)).ok) break; } catch {} if (Date.now() - t0 > 20000) throw new Error('gateway not ready'); await sleep(200); }
  return { port, dataDir, stop() { try { relay.kill('SIGKILL'); } catch {} try { rmSync(dataDir, { recursive: true, force: true }); } catch {} } };
}
// `override`: { '/app/screens-read.jsx': '<source text>' } answers those requests from the given text instead of the gateway (used to run the app
// with the BASE commit's copy of a screen: the phone guard)
// `csp` (optional, default off: every other caller is byte-unchanged): { get, head } each { status?, csp? } rewrites the response to the app PAGE (/index.html),
// separately for the document GET and for a HEAD of it. `csp: string` sets the Content-Security-Policy header, `csp: null` strips it, no `csp` key leaves it;
// `status` forces the status code. The real answer is fetched from the gateway by this process and handed to the page, so the page's CSP is the served one
// except for what the test changed (used to prove the frame-refused fallback of the desktop Watch & Listen column).
export async function openApp({ port, width = 1440, height = 900, seed = {}, path = '/index.html', mobile = false, override = null, csp = null }) {
  const cdp = await freePort(), prof = mkdtempSync(join(tmpdir(), 'trin-dsa-chr-'));
  const chr = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${cdp}`, '--no-sandbox', '--disable-gpu',
    '--host-resolver-rules=MAP app.trinityone.church 127.0.0.1:9, MAP *.ts.net 127.0.0.1:9, MAP trinityone.church 127.0.0.1:9',
    `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 60 && !(targets && targets.length); i++) { await sleep(300); try { targets = await (await fetch(`http://127.0.0.1:${cdp}/json`)).json(); } catch {} }
  if (!(targets && targets.length)) throw new Error('chromium never exposed a debug target');
  const ws = new WebSocket((targets.find(t => t.type === 'page') || targets[0]).webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 5e8 });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  let id = 0; const pend = new Map();
  ws.on('message', d => {
    const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Fetch.requestPaused' && csp && new URL(m.params.request.url).pathname === '/index.html') {
      (async () => {
        const req = m.params.request, spec = req.method === 'HEAD' ? csp.head : csp.get;
        if (!spec) { ws.send(JSON.stringify({ id: ++id, method: 'Fetch.continueRequest', params: { requestId: m.params.requestId } })); return; }
        const r = await fetch(req.url, { method: req.method === 'HEAD' ? 'HEAD' : 'GET' });
        const drop = new Set(['content-encoding', 'content-length', 'transfer-encoding', ...('csp' in spec ? ['content-security-policy'] : [])]);
        const headers = [...r.headers].filter(([k]) => !drop.has(k.toLowerCase())).map(([name, value]) => ({ name, value }));
        if (spec.csp) headers.push({ name: 'Content-Security-Policy', value: spec.csp });
        const body = req.method === 'HEAD' ? '' : Buffer.from(await r.arrayBuffer()).toString('base64');
        ws.send(JSON.stringify({ id: ++id, method: 'Fetch.fulfillRequest', params: { requestId: m.params.requestId, responseCode: spec.status || r.status, responseHeaders: headers, body } }));
      })();
      return;
    }
    if (m.method === 'Fetch.requestPaused' && override) {
      const u = new URL(m.params.request.url); const body = override[u.pathname];
      if (body != null) ws.send(JSON.stringify({ id: ++id, method: 'Fetch.fulfillRequest', params: { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }, { name: 'cache-control', value: 'no-store' }], body: Buffer.from(body).toString('base64') } }));
      else ws.send(JSON.stringify({ id: ++id, method: 'Fetch.continueRequest', params: { requestId: m.params.requestId } }));
    }
  });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  { const patterns = [...(override ? Object.keys(override).map(p => ({ urlPattern: '*' + p + '*' })) : []), ...(csp ? [{ urlPattern: '*/index.html*' }] : [])]; if (patterns.length) await send('Fetch.enable', { patterns }); }
  const setSize = (w, h = height) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  await setSize(width);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { try { ${Object.entries(seed).map(([k, v]) => `if (localStorage.getItem(${JSON.stringify(k)}) === null) localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`).join('')} } catch (e) {} })()` });
  await send('Page.navigate', { url: `http://127.0.0.1:${port}${path}` });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result && r.result.exceptionDetails) throw new Error('page threw: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result && r.result.result ? r.result.result.value : undefined; };
  const waitFor = async (cond, what, ms = 120000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { let ok = false; try { ok = await ev(`(() => { try { return !!(${cond}); } catch (e) { return false; } })()`); } catch {} if (ok) return; await sleep(400); } throw new Error('never reached: ' + what); };
  return { ev, send, setSize, waitFor,
    async reload() { await send('Page.reload', {}); await sleep(800); },
    close() { try { ws.close(); } catch {} try { chr.kill('SIGKILL'); } catch {} try { rmSync(prof, { recursive: true, force: true }); } catch {} } };
}
// a church seed that makes the app boot straight into the member shell (a throwaway church key, never a real one)
export async function churchSeed(features) { return (await churchSeedKeyed(features)).seed; }
// The same seed, plus the throwaway church's SECRET key (generated here, never a real church's), so a test can sign church docs with it
// and publish them to its own throwaway gateway: { seed, sk (Uint8Array), npub, hex }.
export async function churchSeedKeyed(features, extra) {
  const { generateSecretKey, getPublicKey } = await import('nostr-tools/pure');
  const { npubEncode } = await import('nostr-tools/nip19');
  const sk = generateSecretKey(), hex = getPublicKey(sk), CH = npubEncode(hex);
  return { sk, hex, npub: CH, seed: { 'trinityone.onboarded': true, 'trinityone.activeChurch': CH,
    'trinityone.followedChurches': [{ id: CH, npub: CH, name: 'Desktop Space Church', initials: 'DS', sub: 'Followed', ...(features ? { features } : {}), ...(extra || {}) }] } };
}
// Publish church-signed kind-30078 docs to a throwaway gateway the way the console does (publishDevotional: d-tag + ['t','trinityone'], JSON body).
// docs: [{ d: 'trinityone/devotional:x1', body: {...}, created_at? }]. Resolves with the relay's OK answers [[ok, message], ...]. Writes only; READS are
// gated to members by the relay (trinity-doc-types.mjs read:'members'), so seeing them in the app needs the member doc to have landed.
export async function publishChurchDocs(port, sk, docs) {
  const { finalizeEvent } = await import('nostr-tools/pure');
  const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`, { perMessageDeflate: false });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const out = [];
  for (const d of docs) {
    const ev = finalizeEvent({ kind: 30078, created_at: d.created_at || Math.floor(Date.now() / 1000), tags: [['d', d.d], ['t', 'trinityone']], content: JSON.stringify(d.body) }, sk);
    out.push(await new Promise(res => {
      const on = m => { const a = JSON.parse(m); if (a[0] === 'OK' && a[1] === ev.id) { ws.off('message', on); res([a[2], a[3] || '']); } };
      ws.on('message', on); ws.send(JSON.stringify(['EVENT', ev]));
      setTimeout(() => res([false, 'no OK within 8s']), 8000);
    }));
  }
  ws.close();
  return out;
}
// a tiny USFM Bible (John 1 with 51 verses, one footnote on v1 and one long on v2) that Bible.installFromBytes accepts
export const JOHN_USFM = (abbr = 'TST') => ['\\id JHN ' + abbr + ' Test Bible', '\\c 1',
  ...Array.from({ length: 51 }, (_, i) => `\\v ${i + 1} Verse ${i + 1} of the test chapter, with enough words in it to take a line or two of the reading column when it is laid out.` + (i === 0 ? '\\f + \\ft A short note.\\f*' : ''))].join('\n') + '\n';
