// LICENSED BIBLE TRANSLATIONS IN THE READER (phase 1, chunk 2) — AT THE POINT OF USE.
// Run: node --test scripts/bible-api-reader-integration.test.mjs
//
// The REAL engine.js (install harness vm) with a recording stand-in for window.BibleProviders (the network is the one faked thing), and the
// REAL ReadScreen / VersionSheet / SearchScreen from app/*.jsx drawn through the miniature React (which honours memo and effect dependency
// arrays). Nothing matches text in app/*.jsx (CLAUDE.md rule 3); what is read is the rendered tree, so deleting the feature from a screen goes red.
// The Fellowship subscription is run from its own source text with _subChurchAddr stubbed, and app.jsx's wiring through the real App().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readyPhone, usfmZip, ROOT } from './install-bible-harness.mjs';
import { loadScreen, miniReact, find, texts } from './render-jsx-screen.mjs';
import { fakeReact, appBrowser, loadApp } from './app-screens.mjs';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const plain = (x) => JSON.parse(JSON.stringify(x));
const VERSES = [{ number: 1, text: 'In the beginning God created the heavens and the earth.' }, { number: 2, text: 'The earth was formless & empty <dark>.' }];
const COPY = 'Holy Bible, New Living Translation, copyright 1996 Tyndale House Foundation.';
const CFG = { provider: 'api-bible', key: 'SECRET-KEY', translations: [{ id: 'NLT', providerBibleId: 'b-nlt', name: 'New Living Translation', default: true }, { id: 'MSG', providerBibleId: 'b-msg', name: 'The Message' }] };

// a phone with one downloaded Bible (TST) and the church's licensed list; fetchImpl answers for the provider
async function licPhone({ fetchImpl, cfg = CFG, seedLs = {}, withLocal = true } = {}) {
  const p = await readyPhone();
  for (const [k, v] of Object.entries(seedLs)) p.state.ls.set(k, v);
  if (withLocal) await p.Bible.installFromBytes(usfmZip('GEN Test Bible', 'In the beginning (local)'), 'tst.zip');
  const calls = [];
  p.win.BibleProviders = { providers: { 'api-bible': { fetchChapter: async (...a) => { calls.push(a); return fetchImpl ? fetchImpl(...a) : { verses: VERSES, copyright: COPY }; } } } };
  if (cfg) p.Bible.setLicensed(cfg);
  const local = withLocal ? plain(p.Bible.versions()).find(v => v.kind !== 'licensed').abbr : null;
  return { p, calls, Bible: p.Bible, local };
}

const Stub = n => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };
function reader(Bible, version, loc, ls = {}) {
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const win = { Bible, speechSynthesis: null, innerWidth: 360, sanitizeHtml: h => h, getSelection: () => ({ toString: () => '' }), TrinityData: { CROSSREFS: {} } };
  const globals = {
    React, window: win, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null },
    navigator: { userAgent: '', clipboard: null }, location: { search: '' },
    setTimeout, clearTimeout, setInterval, clearInterval, console, URLSearchParams, SpeechSynthesisUtterance: class {},
    Icon, cx: (...a) => a.filter(Boolean).join(' '), lsGet: (k, d) => d, lsSet: () => {},
    useTrinityAudio: () => ({ track: null, playing: false }),
    Overlay: Stub('Overlay'), ReadPlansTabs: Stub('ReadPlansTabs'), BottomSheet: Stub('BottomSheet'), useBackLayer: () => {},
    Sheet: Stub('Sheet'), Modal: Stub('Modal'), Pill: Stub('Pill'), Row: Stub('Row'), IconBtn: Stub('IconBtn'), Halo: Stub('Halo'), SectionLabel: Stub('SectionLabel'),
  };
  const { ReadScreen } = loadScreen('app/screens-read.jsx', ['ReadScreen'], globals);
  const ctx = { loc, version, setLoc() {}, toast() {}, highlights: {}, notes: {}, bookmarks: [], toggleBookmark() {}, setHighlight() {}, setNote() {},
    openShareSheet() {}, desktop: false, readScale: 1, removeTranslation() {}, addModule() {}, setVersion() {} };
  const go = () => { const tree = draw(ReadScreen, { ctx }); return { tree, said: texts(tree).join(' | '), html: find(tree, n => n.props && n.props.dangerouslySetInnerHTML).map(n => n.props.dangerouslySetInnerHTML.__html).join('\n') }; };
  return go;
}
const stateOf = (tree) => find(tree, n => n.props && n.props['data-licensed-state'] !== undefined).map(n => n.props['data-licensed-state']);

test('L1 — getVerses returns a fetched chapter SYNCHRONOUSLY from the cache, [] before it, and one fetch serves every later read', async () => {
  const { p, calls, Bible } = await licPhone();
  assert.deepEqual(plain(Bible.getVerses(1, 1, 'NLT')), [], 'a licensed chapter that is not cached must read as empty, not throw and not return a promise');
  await Bible.licensedEnsure('NLT', 1, 1);
  const rows = plain(Bible.getVerses(1, 1, 'NLT'));            // no await: the reader's contract
  assert.deepEqual(rows.map(r => r.v), [1, 2]);
  assert.equal(rows[0].text, VERSES[0].text);
  assert.equal(rows[1].html, 'The earth was formless &amp; empty &lt;dark&gt;.', 'licensed text must be html-escaped before it reaches the page');
  const n = calls.length;
  await Bible.licensedEnsure('NLT', 1, 1);
  assert.equal(calls.filter(c => c[2] === 1 && c[3] === 1).length, 1, 'a cached chapter was fetched again');
  assert.ok(calls.length >= n);
  assert.ok(p.state.ls.has('trinityone.bibleCache.NLT.1.1'), 'the cache key is not trinityone.bibleCache.{translationId}.{book}.{chapter}');
  assert.deepEqual(calls[0].slice(0, 2), ['SECRET-KEY', 'b-nlt']);
});

test('L2 — the cache expires after 24 hours: an old entry reads as a miss', async () => {
  const { p, Bible } = await licPhone();
  await Bible.licensedEnsure('NLT', 1, 1);
  const k = 'trinityone.bibleCache.NLT.1.1';
  const e = JSON.parse(p.state.ls.get(k)); e.ts = Date.now() - 25 * 3600 * 1000; p.state.ls.set(k, JSON.stringify(e));
  // the in-memory copy of this session still holds the fresh entry, so check expiry through a session that never saw it
  const q = await licPhone({ seedLs: { [k]: JSON.stringify(e) } });
  assert.deepEqual(plain(q.Bible.getVerses(1, 1, 'NLT')), [], 'a 25-hour-old chapter was served');
  const e2 = { ...e, ts: Date.now() - 3600 * 1000 };
  const r = await licPhone({ seedLs: { [k]: JSON.stringify(e2) } });
  assert.equal(r.Bible.getVerses(1, 1, 'NLT').length, 2, 'a 1-hour-old chapter was not served from the cache');
});

test('L3 — THE READER: opening a licensed chapter starts the fetch for it and for the next chapter (point of use)', async () => {
  const { calls, Bible } = await licPhone();
  Bible.setActive('NLT');
  const go = reader(Bible, 'NLT', { book: 1, chap: 1 });
  go();
  await sleep(30);
  assert.ok(calls.some(c => c[2] === 1 && c[3] === 1), 'the reader never asked for the chapter it opened');
  assert.ok(calls.some(c => c[2] === 1 && c[3] === 2), 'the next chapter was not pre-fetched');
});

test('L4 — THE READER: a cache miss draws a small loading line, then the verses and the copyright notice', async () => {
  let release; const gate = new Promise(r => { release = r; });
  const { Bible } = await licPhone({ fetchImpl: async () => { await gate; return { verses: VERSES, copyright: COPY }; } });
  Bible.setActive('NLT');
  const go = reader(Bible, 'NLT', { book: 1, chap: 1 });
  let v = go(); await sleep(10); v = go();
  assert.deepEqual(stateOf(v.tree), ['loading'], 'no loading state drawn while the chapter is in flight. Drew: ' + v.said);
  assert.doesNotMatch(v.said, /isn't in/, 'a chapter still loading was reported as missing from the Bible');
  assert.doesNotMatch(v.html, /In the beginning God/);
  release(); await sleep(30);
  v = go(); v = go();
  assert.deepEqual(stateOf(v.tree), [], 'the loading state stayed after the text arrived');
  assert.match(v.html, /In the beginning God created/, 'the fetched verses were not drawn (memo not keyed on the cache?)');
  const copy = find(v.tree, n => n.props && n.props['data-licensed-copyright'] !== undefined);
  assert.equal(copy.length, 1, 'no copyright notice under the chapter');
  assert.match(texts(copy[0]).join(' '), /Tyndale House Foundation/);
});

test('L5 — THE READER: offline says it needs a connection; a bad key says "temporarily unavailable" and NOTHING technical', async () => {
  const off = await licPhone({ fetchImpl: async () => ({ verses: [], copyright: '', error: 'network' }) });
  off.Bible.setActive('NLT');
  const g1 = reader(off.Bible, 'NLT', { book: 1, chap: 1 });
  g1(); await sleep(30); let v = g1(); v = g1();
  assert.deepEqual(stateOf(v.tree), ['offline']);
  assert.match(v.said, /This translation requires an internet connection/);
  const bad = await licPhone({ fetchImpl: async () => ({ verses: [], copyright: '', error: 'badkey', status: 403 }) });
  bad.Bible.setActive('NLT');
  const g2 = reader(bad.Bible, 'NLT', { book: 1, chap: 1 });
  g2(); await sleep(30); v = g2(); v = g2();
  assert.deepEqual(stateOf(v.tree), ['unavailable']);
  assert.match(v.said, /This translation is temporarily unavailable/);
  assert.doesNotMatch(v.said, /key|403|expired|invalid|api/i, 'the reason leaked to the member: ' + v.said);
});

test('L6 — a chapter cached earlier still reads with the network down', async () => {
  let down = false;
  const { Bible } = await licPhone({ fetchImpl: async () => (down ? { verses: [], copyright: '', error: 'network' } : { verses: VERSES, copyright: COPY }) });
  await Bible.licensedEnsure('NLT', 1, 1);
  down = true; Bible.setActive('NLT');
  const g = reader(Bible, 'NLT', { book: 1, chap: 1 });
  const v = g();
  assert.match(v.html, /In the beginning God created/);
  assert.deepEqual(stateOf(v.tree), []);
});

test('L7 — THE PICKER: licensed translations are listed in their own section, marked Online, tappable, and cannot be removed', async () => {
  const { Bible, local } = await licPhone();
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const { VersionSheet } = loadScreen('app/screens-read.jsx', ['VersionSheet'], { React, window: { Bible }, Icon, BottomSheet: ({ open, children }) => (open ? children : null) });
  const picked = [];
  const go = () => draw(VersionSheet, { open: true, onClose() {}, version: local, onPick: (a) => picked.push(a), onAdd() {}, ctx: { toast() {}, removeTranslation: async () => true } });
  go(); await sleep(30); const tree = go();
  assert.equal(find(tree, n => n.props && n.props['data-licensed-section'] !== undefined).length, 1, 'no "Licensed translations" section');
  assert.match(texts(tree).join(' | '), /Licensed translations/);
  const rows = find(tree, n => n.props && n.props['data-licensed-row'] !== undefined);
  assert.deepEqual(rows.map(r => r.props['data-licensed-row']), ['NLT', 'MSG']);
  assert.match(texts(rows[0]).join(' '), /Online/);
  assert.equal(find(rows[0], n => n.type === 'button').length, 0, 'a licensed row has a Remove button (it is not a module on this phone)');
  rows[1].props.onClick();
  assert.deepEqual(picked, ['MSG']);
  // and the downloaded Bible is NOT in the licensed section
  assert.ok(!rows.some(r => r.props['data-licensed-row'] === local));
});

test('L8 — the church default opens for a member who never picked a translation; a member who did keeps theirs', async () => {
  const fresh = await licPhone();
  assert.equal(fresh.Bible.activeVersion, 'NLT', 'the church default was not pre-selected');
  const picked = await licPhone({ seedLs: { 'trinityone.bible.translation': JSON.stringify({ url: 'modules/x.zip' }) } });
  assert.notEqual(picked.Bible.activeVersion, 'NLT', 'the church default overrode a translation the member had chosen');
  fresh.Bible.setActive('MSG');
  assert.equal(fresh.p.state.ls.get('trinityone.bible.licensedPick'), 'MSG', 'a licensed pick is not remembered');
});

test('L9 — removing the list (or leaving the church) takes the licensed translations out and falls back to a downloaded one', async () => {
  const { Bible, local } = await licPhone();
  assert.equal(Bible.activeVersion, 'NLT');
  Bible.setLicensed(null);
  assert.deepEqual(plain(Bible.versions().map(v => v.abbr)), [local]);
  assert.equal(Bible.activeVersion, local);
});

test('L10 — SEARCH never touches a licensed translation: engine returns nothing without fetching, the screen searches a downloaded one and says so', async () => {
  const { calls, Bible, local } = await licPhone();
  await Bible.licensedEnsure('NLT', 1, 1);
  const before = calls.length;
  assert.deepEqual(plain(Bible.search('beginning', 250, 'NLT')), []);
  assert.equal(calls.length, before, 'searching a licensed translation fetched chapters');
  Bible.setActive('NLT');
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const noop = () => null;
  const { SearchScreen } = loadScreen('app/screens-search.jsx', ['SearchScreen'], {
    React, window: { Bible, __lastSearch: 'beginning', sanitizeHtml: h => h }, Icon, location: { search: '' }, ScreenScroll: (p) => p.children, IconBtn: noop,
    Chip: ({ children, active }) => React.createElement('span', { 'data-chip': String(children[0] !== undefined ? children : children), 'data-on': active ? '1' : '' }, children),
    Overlay: noop, BottomSheet: noop, SectionLabel: noop, Sheet: noop, Modal: noop, document: { addEventListener() {}, removeEventListener() {} },
  });
  const tree = draw(SearchScreen, { ctx: { toast() {}, openStore() {} }, onBack() {} });
  const said = texts(tree).join(' | ');
  assert.match(said, new RegExp('Search results from ' + local + '\\. NLT is an online translation and cannot be searched\\.'));
  assert.ok(!find(tree, n => n.props && n.props['data-chip'] === 'NLT').length, 'NLT is offered as a searchable translation');
  assert.match(said, /beginning/i);
  assert.ok(find(tree, n => n.props && n.props.dangerouslySetInnerHTML && /local/.test(n.props.dangerouslySetInnerHTML.__html)).length >= 1, 'results were not taken from the downloaded translation');
});

test('L11 — the member subscription: list in the clear + sealed key, key withheld when it names another provider, null when no list', () => {
  const src = readFileSync(ROOT + 'src/fellowship.src.js', 'utf8');
  const a = src.indexOf('  subscribeChurchBibleApi(churchNpub, cb) {');
  const b = src.indexOf('  subscribeChurchRunsheets(churchNpub, cb) {');
  assert.ok(a > 0 && b > a, 'anchors moved');
  let docsCb = null, prefix = null, mapper = null;
  const window = { Fellowship: { _subChurchAddr: (np, pfx, map, cb) => { prefix = pfx; mapper = map; docsCb = cb; return () => {}; } } };
  const o = new Function('window', 'return ({' + src.slice(a, b).replace(/,\s*$/, '') + '})')(window);
  const got = []; o.subscribeChurchBibleApi('npub', x => got.push(x));
  assert.equal(prefix, 'trinityone/bible-api');
  const listDoc = { id: '', ...mapper({ provider: 'api-bible', translations: [{ id: 'NLT', providerBibleId: 'b', name: 'N', default: true }, { id: '', providerBibleId: 'x' }] }, '') };
  const keyDoc = { id: '-key', ...mapper({ provider: 'api-bible', key: 'K' }, '-key') };
  docsCb([listDoc, keyDoc]);
  assert.deepEqual(plain(got[0]), { translations: [{ id: 'NLT', providerBibleId: 'b', name: 'N', abbreviation: '', default: true, provider: 'api-bible' }], keys: { 'api-bible': 'K' } });
  docsCb([listDoc, { id: '-key', ...mapper({ provider: 'dbp', key: 'K' }, '-key') }]);
  assert.equal(got[1].keys['api-bible'] || '', '', 'a key for another provider was used');
  docsCb([listDoc, { id: '-key', _locked: true }]);
  assert.deepEqual(got[2].keys, {}, 'a locked key produced a key');
  docsCb([{ id: '-key', ...mapper({ provider: 'api-bible', key: 'K' }, '-key') }]);
  assert.equal(got[3], null, 'a key with no list produced a church config');
  docsCb([{ id: '-other', ...mapper({ x: 1 }, '-other') }]);
  assert.equal(got[4], null);
});

test('L12 — THE APP: the real App() subscribes to the church\'s licensed list and hands it to the engine; the key never enters the page', async () => {
  const r = fakeReact();
  const env = appBrowser(); const window = env.window;
  const set = [];
  window.Bible = { loaded: true, activeVersion: 'KJV', subscribe: () => () => {}, books: () => ['John'], maxChapter: () => 21, defaultLoc: () => ({ book: 'John', chap: 1 }),
    versions: () => [], installedMap: () => ({}), setLicensed: (c) => set.push(c), isLicensed: () => false };
  window.MyData = { seedIfEmpty() {}, on: () => () => {}, list: () => [], settings: { get: () => ({}) }, count: () => 0, set: () => {} };
  window.TrinityData = {};
  const App = loadApp({ React: r.React, window, expr: 'App' });
  const NPUB = 'npub1' + '0'.repeat(58);
  window.TrinityData.CHURCHES = [{ id: NPUB, npub: NPUB, name: 'Test Church' }];
  window.localStorage.setItem('trinityone.activeChurch', JSON.stringify(NPUB));
  window.localStorage.setItem('trinityone.onboarded', 'true');
  let feed = null;
  window.Fellowship = new Proxy({ myPubkey: 'dd'.repeat(32), CANONICAL_RELAYS: [], hasRelays: true, toPub: (x) => x, subscribeAmBlocked: (cb) => { cb(false, ''); return () => {}; }, isBlockedChurch: () => false,
    subscribeChurchBibleApi: (np, cb) => { feed = { np, cb }; return () => {}; } },
    { get: (t, k) => { if (k in t) return t[k]; if (k === 'then' || typeof k === 'symbol') return undefined; return () => () => {}; } });
  const written = []; const rawSet = window.localStorage.setItem.bind(window.localStorage); window.localStorage.setItem = (k, v) => { written.push(String(v)); return rawSet(k, v); };
  const draw = () => { r.reset(); const tree = App(); r.flush(); return tree; };
  draw(); await sleep(1400); draw(); draw();
  assert.ok(feed, 'app.jsx never subscribed to the church\'s licensed Bible list');
  assert.equal(feed.np, NPUB);
  feed.cb({ provider: 'api-bible', translations: [], key: 'SECRET-KEY' });
  assert.equal(set.length >= 1 && set[set.length - 1].key, 'SECRET-KEY', 'the engine was not handed the church config');
  draw();
  assert.doesNotMatch(written.join('\n'), /SECRET-KEY/, 'the API key was written to localStorage by the app');
});
