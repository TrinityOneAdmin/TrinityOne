// POINT-OF-USE half of "the steward console shows each relay's real software version" (CLAUDE.md rule 1).
// The engine test (console-reads-relay-version.test.mjs) proves relayVersions reads and type-checks /status; deleting
// the version line from the SCREEN would leave it green. So this RENDERS the real DashRelaysCard (sliced from
// app/stew-dashboard.jsx, compiled with the build's --jsx=transform) and reads the rendered tree. Nothing here
// matches text in a .jsx file (rule 3).
// Run: node --test scripts/relays-card-shows-software-version.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
const DASH = readFileSync(join(ROOT, 'app/stew-dashboard.jsx'), 'utf8');

function sliceComponent(src, anchor) {
  const start = src.indexOf(anchor);
  assert.ok(start > 0, `${anchor} is not in app/stew-dashboard.jsx — re-anchor`);
  const end = src.indexOf('\nfunction ', start + anchor.length);
  assert.ok(end > start, `no top-level function follows ${anchor} — re-anchor`);
  return src.slice(start, end);
}
function mini() {
  const states = []; const memos = []; const effDeps = []; let queued = [];
  let i = 0, mi = 0, ei = 0;
  const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, n) => Object.is(v, b[n]));
  const React = {
    useState(init) { const k = i++; if (!(k in states)) states[k] = typeof init === 'function' ? init() : init;
      return [states[k], (v) => { states[k] = typeof v === 'function' ? v(states[k]) : v; }]; },
    useMemo(f, deps) { const k = mi++; if (!memos[k] || !same(memos[k].deps, deps)) memos[k] = { deps, v: f() }; return memos[k].v; },
    useCallback(f, deps) { return React.useMemo(() => f, deps); },
    useEffect(fn, deps) { const k = ei++; if (!(k in effDeps) || !same(effDeps[k], deps)) { effDeps[k] = deps; queued.push(fn); } },
    useRef: () => ({ current: null }),
    createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }),
    Fragment: 'Fragment',
  };
  const flush = () => { const r = queued; queued = []; r.forEach(f => { try { f(); } catch (e) {} }); };
  return { React, reset: () => { i = 0; mi = 0; ei = 0; }, flush };
}
const find = (n, p, out = []) => {
  if (!n || typeof n !== 'object') return out;
  if (Array.isArray(n)) { n.forEach(c => find(c, p, out)); return out; }
  if (p(n)) out.push(n);
  (n.kids || []).forEach(c => find(c, p, out));
  return out;
};
const texts = (n, out = []) => {
  if (n == null || n === false) return out;
  if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return out; }
  if (Array.isArray(n)) { n.forEach(c => texts(c, out)); return out; }
  (n.kids || []).forEach(c => texts(c, out));
  return out;
};
const say = (n) => texts(n).join('');

async function compileComponent(anchor, name, globals) {
  const src = sliceComponent(DASH, anchor);
  const tmp = join(tmpdir(), name + '-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.jsx');
  let js;
  try {
    writeFileSync(tmp, src + `\nexport { ${name} };\n`);
    js = execFileSync(join(ROOT, 'node_modules/.bin/esbuild'), [tmp, '--jsx=transform', '--format=esm', '--log-level=error'], { encoding: 'utf8' });
  } finally { rmSync(tmp, { force: true }); }
  const key = '__ui_' + Math.random().toString(36).slice(2);
  globalThis[key] = globals;
  const pre = Object.keys(globals).map(k => `const ${k} = globalThis.${key}.${k};`).join('\n');
  const b64 = Buffer.from(pre + '\n' + js).toString('base64');
  return (await import('data:text/javascript;base64,' + b64))[name];
}

const A8 = '6a4267558c9990d0391b3472bac9735d33a5e99b5c7cb0e49bdece7ea6b770f2';
const U = (n) => 'wss://r' + n + '.example/relay';
const on = (url) => ({ url, status: 'on', ms: 20, member: true });
const ver = (n, over = {}) => ({ url: U(n), state: 'ok', version: 'a'.repeat(40), versionShort: 'aaaaaaa', builtAt: '2026-11-20T10:00:00Z', update: { available: false, latestShort: 'aaaaaaa', latestBuiltAt: null, pending: false, stalled: false }, ...over });

// `engine` lets a test drop relayVersions altogether (an older bundle).
async function relaysCard(STATUS, VERSIONS, { engine = true } = {}) {
  const { React, reset, flush } = mini();
  const Steward = {
    provenRelayPub: () => A8, classifyRelay: () => 'neutral', sharedRelayKeys: () => [A8], relayNet: async () => [],
    ownRelay: () => '', isSelfHosted: () => false, relayNameFor: () => '', canRemoveRelay: () => true, removeRelay: () => true,
    relaySyncStates: async () => [],
    ...(engine ? { relayVersions: async (onEach) => { VERSIONS.forEach(v => onEach && onEach(v)); return VERSIONS; } } : {}),
  };
  const globals = {
    React,
    window: { Steward, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => {} },
    Icon: () => null,
    writeSyncCache: () => {}, readSyncCache: () => null,
    SkPill: ({ children, tint }) => ({ type: 'span', props: { 'data-tint': tint }, kids: [children] }),
    SkCard: ({ children }) => ({ type: 'div', props: {}, kids: [children] }),
    relayRejectionActive: false, noteRelayRejection: () => {}, clearRelayRejection: () => {}, shortNpub: () => '',
    dropRefusalsNotListed: () => {},
    useRelayBackupState: () => ({ status: STATUS, backup: { boxes: 2, online: 2, syncOn: true } }),
    location: { host: 'app.trinityone.church' },
    relaysThatRefused: () => [],
    Panel: ({ children }) => ({ type: 'section', props: {}, kids: [children] }),
  };
  const Comp = await compileComponent('function DashRelaysCard()', 'DashRelaysCard', globals);
  const draw = () => { reset(); const t = Comp({}); flush(); return t; };
  draw();
  await new Promise(r => setTimeout(r, 0));
  return draw();
}
const lines = (tree) => find(tree, n => n && n.props && n.props['data-relay-version'] !== undefined);
const lineFor = (tree, n) => {
  const hits = lines(tree);
  const h = hits[n];
  assert.ok(h, 'no version line for relay ' + n + ' — the card is not showing software versions');
  return h;
};

test('up to date: shows the hash, the build date and "Up to date"', async () => {
  const tree = await relaysCard([on(U(1))], [ver(1)]);
  const l = lineFor(tree, 0);
  assert.equal(l.props['data-relay-version'], 'aaaaaaa');
  assert.equal(l.props['data-relay-update'], 'current');
  const s = say(l);
  assert.ok(s.includes('Software aaaaaaa'), s);
  assert.ok(s.includes('built 2026-11-20'), s);
  assert.ok(s.includes('Up to date'), s);
});

test('update available: names the newer build', async () => {
  const tree = await relaysCard([on(U(1))], [ver(1, { update: { available: true, latestShort: 'b1b2b3c', latestBuiltAt: null, pending: false, stalled: false } })]);
  const l = lineFor(tree, 0);
  assert.equal(l.props['data-relay-update'], 'available');
  assert.ok(say(l).includes('Update available: b1b2b3c'), say(l));
});

test('update in progress', async () => {
  const tree = await relaysCard([on(U(1))], [ver(1, { update: { available: true, latestShort: 'b1b2b3c', latestBuiltAt: null, pending: true, stalled: false } })]);
  const l = lineFor(tree, 0);
  assert.equal(l.props['data-relay-update'], 'pending');
  assert.ok(say(l).includes('Update in progress'), say(l));
});

test('update stalled outranks pending and available', async () => {
  const tree = await relaysCard([on(U(1))], [ver(1, { update: { available: true, latestShort: 'b1b2b3c', latestBuiltAt: null, pending: true, stalled: true } })]);
  const l = lineFor(tree, 0);
  assert.equal(l.props['data-relay-update'], 'stalled');
  assert.ok(say(l).includes('Update stalled'), say(l));
});

test('unreachable says "Version unknown"; no version says "Version not reported"; neither draws a hash', async () => {
  const tree = await relaysCard([on(U(1)), on(U(2))], [
    { url: U(1), state: 'unreachable', version: null, versionShort: null, builtAt: null, update: null },
    { url: U(2), state: 'noversion', version: null, versionShort: null, builtAt: null, update: null },
  ]);
  const a = lineFor(tree, 0), b = lineFor(tree, 1);
  assert.equal(a.props['data-relay-update'], 'unreachable'); assert.ok(say(a).includes('Version unknown'), say(a));
  assert.equal(b.props['data-relay-update'], 'noversion'); assert.ok(say(b).includes('Version not reported'), say(b));
  assert.ok(!say(a).includes('Software') && !say(b).includes('Software'));
});

test('a relay that cannot say whether it is current (available null) shows the version and no chip', async () => {
  const tree = await relaysCard([on(U(1))], [ver(1, { update: { available: null, latestShort: null, latestBuiltAt: null, pending: false, stalled: false } })]);
  const l = lineFor(tree, 0);
  assert.equal(l.props['data-relay-update'], undefined);
  assert.equal(say(l), 'Software aaaaaaa · built 2026-11-20');
});

test('mixed-version banner appears only when two answering relays differ', async () => {
  const mixed = await relaysCard([on(U(1)), on(U(2))], [ver(1), ver(2, { version: 'b'.repeat(40), versionShort: 'bbbbbbb' })]);
  assert.equal(find(mixed, n => n && n.props && n.props['data-relay-versions-mixed']).length, 1, 'banner missing for two different versions');
  assert.ok(say(mixed).includes('Your relays run different software versions.'));
  const same = await relaysCard([on(U(1)), on(U(2))], [ver(1), ver(2)]);
  assert.equal(find(same, n => n && n.props && n.props['data-relay-versions-mixed']).length, 0, 'banner shown for identical versions');
  const oneDead = await relaysCard([on(U(1)), on(U(2))], [ver(1), { url: U(2), state: 'unreachable', version: null, versionShort: null, builtAt: null, update: null }]);
  assert.equal(find(oneDead, n => n && n.props && n.props['data-relay-versions-mixed']).length, 0, 'an unreachable relay must not count as a different version');
});

test('there is no "Update now" control anywhere on the card', async () => {
  const tree = await relaysCard([on(U(1))], [ver(1, { update: { available: true, latestShort: 'b1b2b3c', latestBuiltAt: null, pending: false, stalled: false } })]);
  assert.ok(!/update now/i.test(say(tree)));
  const buttons = find(tree, n => n && n.type === 'button');
  assert.ok(buttons.every(b => !/update/i.test(say(b)) && !/update/i.test(String(b.props.title || ''))), 'a button mentions updating');
});

test('an engine without relayVersions degrades to no version line, and the card still renders', async () => {
  const tree = await relaysCard([on(U(1))], [], { engine: false });
  assert.equal(lines(tree).length, 0);
  assert.ok(say(tree).includes('Answering'));
});

test('hostile text is rendered as text, never as markup', async () => {
  const tree = await relaysCard([on(U(1))], [ver(1, { versionShort: '<img src=x onerror=alert(1)>' })]);
  const l = lineFor(tree, 0);
  assert.ok(say(l).includes('<img'), 'shown as literal text');
  assert.ok(find(l, n => n.type === 'img').length === 0);
});
