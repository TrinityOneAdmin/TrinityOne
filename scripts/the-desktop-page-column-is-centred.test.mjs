// ON A COMPUTER, THE PAGE COLUMN IS CENTRED, AND THE READER IS THE READER WHEN RESOURCES ARE OFF.
// Run: node --test scripts/the-desktop-page-column-is-centred.test.mjs
//
// CHUNK A of PLAN-bible-webapp-desktop-space, against the WHOLE APP (the real index.html, booted off the real gateway, in Chromium,
// at a real window size set with Emulation.setDeviceMetricsOverride mobile:false), the way scripts/app-boots.test.mjs boots it:
//   1. Library at 1920: the page column sits in the MIDDLE of the content area (left gap = right gap +-2px) and has no right border.
//      It used to be flush left with a right border, leaving a dead 700px to its right.
//   2. `features.resources === false` with ?tab=plans (readView 'plans'): there is no Plans list to show, so the Read tab must land in
//      the READER with its docked study panel, the same layout the Bible view has, not in the generic centred column.
// Seeds and gateway use throwaway keys, ephemeral ports, and chromium cannot reach production (see openApp).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { CHROME, ROOT, freePort, sleep } from './desktop-space-harness.mjs';

let relay = null, dataDir = null, PORT = 0;
before(async () => {
  if (!CHROME) return;
  PORT = await freePort();
  dataDir = mkdtempSync(join(tmpdir(), 'trin-dsc-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], { cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(getPublicKey(generateSecretKey())), RELAY_MAX_EVENTS: '5000' } });
  const t0 = Date.now();
  for (;;) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} if (Date.now() - t0 > 20000) throw new Error('gateway not ready'); await sleep(200); }
});
after(() => { try { relay && relay.kill('SIGKILL'); } catch {} try { dataDir && rmSync(dataDir, { recursive: true, force: true }); } catch {} });

const CHURCH = npubEncode(getPublicKey(generateSecretKey()));   // throwaway, never a real church
const seedFor = features => ({
  'trinityone.onboarded': true,
  'trinityone.activeChurch': CHURCH,
  'trinityone.followedChurches': [{ id: CHURCH, npub: CHURCH, name: 'Desktop Space Church', initials: 'DS', sub: 'Followed', ...(features ? { features } : {}) }],
});

// boot the app at `width` x 900 with `seed` in localStorage BEFORE any script runs, wait for `ready`, run `probe` (a function source)
async function inApp({ path, width, seed, ready, probe }) {
  const cdp = await freePort(), prof = mkdtempSync(join(tmpdir(), 'trin-dsc-chr-'));
  const chr = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${cdp}`, '--no-sandbox', '--disable-gpu',
    '--host-resolver-rules=MAP app.trinityone.church 127.0.0.1:9, MAP *.ts.net 127.0.0.1:9, MAP trinityone.church 127.0.0.1:9',
    `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
  try {
    let targets = null;
    for (let i = 0; i < 60 && !(targets && targets.length); i++) { await sleep(300); try { targets = await (await fetch(`http://127.0.0.1:${cdp}/json`)).json(); } catch {} }
    assert.ok(targets && targets.length, 'chromium never exposed a debug target');
    const ws = new WebSocket((targets.find(t => t.type === 'page') || targets[0]).webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 5e8 });
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
    let id = 0; const pend = new Map();
    ws.on('message', d => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
    const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { try { ${Object.entries(seed).map(([k, v]) => `if (localStorage.getItem(${JSON.stringify(k)}) === null) localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`).join('')} } catch (e) {} })()` });
    await send('Page.navigate', { url: `http://127.0.0.1:${PORT}${path}` });
    const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
    const t0 = Date.now(); let ok = false;
    while (Date.now() - t0 < 120000) { ok = await ev(`(() => { try { return !!(${ready}); } catch (e) { return false; } })()`); if (ok) break; await sleep(500); }
    assert.ok(ok, `the app never reached the state "${ready}" at ${width}px`);
    await sleep(1500);   // let layout and the first effects settle
    const out = await ev(`JSON.stringify((${probe})())`);
    ws.close();
    return JSON.parse(out);
  } finally { try { chr.kill('SIGKILL'); } catch {} try { rmSync(prof, { recursive: true, force: true }); } catch {} }
}

// the page column = the screen's scroller's parent (the box app.jsx gives maxWidth); the content area = ITS parent (the flex box beside the sidebar)
const COLUMN = `() => {
  const sc = document.querySelector('.trinity.desktop [data-player-room]').parentElement;
  const col = sc.parentElement, area = col.parentElement;
  const c = col.getBoundingClientRect(), a = area.getBoundingClientRect();
  return { vw: document.documentElement.clientWidth, colLeft: c.left, colRight: c.right, colW: c.width, areaLeft: a.left, areaRight: a.right,
    gapL: c.left - a.left, gapR: a.right - c.right, borderRight: getComputedStyle(col).borderRightWidth, borderLeft: getComputedStyle(col).borderLeftWidth };
}`;

// 2026-12-08 (round 4): the Library page is NOT a centred column any more. Watch & Listen sits by the sidebar and Library at the right edge, so the page
// column is the whole content area (no cap, no gap either side). These two replace the two "Library at W is centred and <= 1180" tests (-2 +2).
for (const width of [1920, 1440]) {
  test(`Library at ${width}: the page column fills the content area (no gap either side, no 1180 cap) and has no right border`, { skip: !CHROME ? 'no chromium' : false, timeout: 180000 }, async () => {
    const m = await inApp({ path: '/index.html?tab=library', width, seed: seedFor(null),
      ready: `document.querySelector('.trinity.desktop [data-player-room]') && document.body.innerText.includes('Modules')`, probe: COLUMN });
    assert.equal(m.vw, width, 'the window is not the width under test');
    assert.ok(m.gapL <= 1 && m.gapR <= 1, `gaps of ${m.gapL}px left / ${m.gapR}px right at ${width}px: the Library column is still a capped, centred column`);
    assert.ok(m.colW > 1181 - 1 || width < 1440, `the Library column is ${m.colW}px wide at ${width}px`);
    assert.equal(m.borderRight, '0px', `the column still has a ${m.borderRight} right border`);
  });
}

test('Today at 1920: the page column is centred too, and is 1180px wide (not the old 920)', { skip: !CHROME ? 'no chromium' : false, timeout: 180000 }, async () => {
  const m = await inApp({ path: '/index.html?tab=today', width: 1920, seed: seedFor(null),
    ready: `document.querySelector('.trinity.desktop [data-player-room]') && document.querySelector('[data-tour="votd"], [data-tour="happening"]')`, probe: COLUMN });
  assert.ok(Math.abs(m.gapL - m.gapR) <= 2, `Today: left gap ${m.gapL}px vs right gap ${m.gapR}px`);
  assert.ok(m.colW > 1100 && m.colW <= 1181, `Today's column is ${m.colW}px wide; it should use the 1180px cap`);
});

// resources OFF + readView 'plans': the Read tab must show the reader and its docked study panel (what the Bible view has)
const READER = `() => {
  const root = document.querySelector('.trinity.desktop');
  // the docked study panel's own root (class t1-study); its width must be the new clamp(320, 28%, 560) = 403 at 1440, flush with the right edge
  const pe = root.querySelector('.t1-study'); const pb = pe && pe.getBoundingClientRect();
  const panel = !!pe && Math.round(pb.width) === 403 && Math.round(pb.right) === document.documentElement.clientWidth;
  const reader = !!document.querySelector('[data-read-bar]');
  const sc = document.querySelector('.trinity.desktop [data-player-room]');
  return { tab: !!root, panel: !!panel, anyPanel: !!pe, reader, panelW: pb ? Math.round(pb.width) : 0,
    plansTabs: !!document.querySelector('[data-tour="plans-tabs"]'), text: document.body.innerText.slice(0, 200) };
}`;
test('with Resources OFF and the Plans view requested, the Read tab is the reader beside its 403px study panel, not a generic column', { skip: !CHROME ? 'no chromium' : false, timeout: 180000 }, async () => {
  const m = await inApp({ path: '/index.html?tab=plans', width: 1440, seed: seedFor({ resources: false }),
    ready: `document.querySelector('.trinity.desktop') && document.body.innerText.length > 200`, probe: READER });
  assert.equal(m.panel, true, `no 403px docked panel at the right edge: the reader layout is not used. Page text: ${JSON.stringify(m.text)}`);
});
// 2026-12-08 (round 4): this control pinned the OLD behaviour (Plans replaces the reader with a list in the generic column). Plans is now a floating sheet
// over a reader that stays mounted, so the control says that instead (one test replaced by one: the count does not move).
test('control: with Resources ON, ?tab=plans shows the Plans SHEET over the mounted reader and its study panel, not a generic column', { skip: !CHROME ? 'no chromium' : false, timeout: 180000 }, async () => {
  const m = await inApp({ path: '/index.html?tab=plans', width: 1440, seed: seedFor(null),
    ready: `document.querySelector('[role="dialog"][aria-label="Reading plans"]')`, probe: READER });
  assert.equal(m.anyPanel, true, 'the study panel is not mounted under the Plans sheet');
  assert.equal(m.reader, true, 'the reader toolbar is not mounted under the Plans sheet');
});
