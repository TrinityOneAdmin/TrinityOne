// The member app's splash says what the app is: wordmark, tagline, and the sub-line "Bible".
// Run: node --test scripts/the-splash-names-the-study-bible.test.mjs
//
// Point-of-use test (CLAUDE.md rule 1): renders the REAL member page (index.html + app/*.jsx) in a real browser
// and reads the laid-out splash. Deleting the <div className="sp-sub">Bible</div> line from app/app.jsx fails it.
// Nothing here matches source text (rule 3). Skips itself when chromium is unavailable.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';

const CHROME = ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => existsSync(p));
const PORT = 8890, CDP = 9391;   // unique across scripts/*.test.mjs
const ROOT = new URL('..', import.meta.url).pathname;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let relay, dataDir;

before(async () => {
  await requireFreePort(PORT, 'the-splash-names-the-study-bible.test.mjs');
  await requireFreePort(CDP, 'the-splash-names-the-study-bible.test.mjs (Chrome debug port)');
  if (!CHROME) return;
  dataDir = mkdtempSync(join(tmpdir(), 'trin-splash-'));
  const cp = getPublicKey(generateSecretKey());   // a THROWAWAY church
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(cp), RELAY_MAX_EVENTS: '5000' },
  });
  const t0 = Date.now();
  for (;;) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {}
    if (Date.now() - t0 > 20000) throw new Error('relay not ready');
    await sleep(200);
  }
});
after(() => { try { relay && relay.kill('SIGKILL'); } catch {} try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

test('the splash shows the wordmark, the tagline and the "Bible" sub-line', { skip: !CHROME && 'no chromium' }, async () => {
  const prof = join(tmpdir(), 'trin-chr-splash-' + process.pid);
  const BLOCK_PROD = '--host-resolver-rules=MAP app.trinityone.church 127.0.0.1:9, MAP *.ts.net 127.0.0.1:9, MAP trinityone.church 127.0.0.1:9';
  const chr = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${CDP}`, '--no-sandbox', '--disable-gpu',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    BLOCK_PROD, `--user-data-dir=${prof}`, '--window-size=420,900', `http://127.0.0.1:${PORT}/index.html`], { stdio: 'ignore' });
  let ws;
  try {
    let targets = null;
    for (let i = 0; i < 40 && !targets; i++) { await sleep(400); try { targets = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); } catch {} }
    assert.ok(targets && targets.length, 'chromium never exposed a debug target');
    const page = targets.find(t => t.type === 'page') || targets[0];
    ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 5e8 });
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
    let id = 0; const pend = new Map();
    ws.on('message', (d) => { const m = JSON.parse(d); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
    const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Runtime.enable');
    const js = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true }); return r.result && r.result.result && r.result.result.value; };
    // Read the laid-out splash. Poll: the app mounts slowly, and the splash dismisses itself later.
    const read = `JSON.stringify((() => {
      const sp = document.querySelector('.to-splash'); if (!sp) return null;
      const vis = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); return r.height > 0 && r.width > 0; };
      const wm = sp.querySelector('.sp-wm'), tag = sp.querySelector('.sp-tag'), sub = sp.querySelector('.sp-sub');
      const norm = (e) => e ? (e.textContent || '').replace(/\\s+/g, ' ').trim() : null;
      return { wm: norm(wm), tag: norm(tag), sub: norm(sub), subShown: vis(sub), tagShown: vis(tag) };
    })())`;
    let seen = null; const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      const v = JSON.parse(await js(read) || 'null'); if (v) { seen = v; if (seen.wm && seen.sub) break; }
      await sleep(100);
    }
    assert.ok(seen, 'the splash (.to-splash) never appeared on the member page');
    assert.equal(seen.wm, 'TrinityOne', 'the wordmark changed: ' + JSON.stringify(seen));
    assert.equal(seen.tag, 'Read · Gather · Share', 'the tagline changed: ' + JSON.stringify(seen));
    assert.ok(seen.tagShown, 'the tagline is not laid out on screen: ' + JSON.stringify(seen));
    assert.equal(seen.sub, 'Study Bible', 'the splash has no "Study Bible" sub-line: ' + JSON.stringify(seen));
    assert.ok(seen.subShown, 'the "Bible" sub-line is not laid out on screen: ' + JSON.stringify(seen));
  } finally {
    try { ws && ws.close(); } catch {} try { chr.kill('SIGKILL'); } catch {} try { rmSync(prof, { recursive: true, force: true }); } catch {}
  }
});
