// DNS REBINDING: fetchText pins the validated IP so a second DNS resolution cannot redirect to a private address.
//   Run: node --test scripts/dns-rebinding-pinned-ip.test.mjs
//
// TOCTOU attack: assertPublicUrl resolves DNS and validates the IP is public. If fetchText then re-resolved DNS
// independently, an attacker who controls a DNS server could return a public IP on the first lookup and a private one on
// the second. The fix: _pinnedFetch pins the validated IP via a custom `lookup` callback, so the connection goes to the IP
// that was validated, never to a re-resolved one.
//
// v0.9.79 audit P5: the previous version pinned to 127.0.0.1 with URL host `localhost`, which Node resolves to 127.0.0.1
// anyway, so both functional assertions passed with the pin DELETED; only a text grep (`src.includes('lookup:')`) noticed.
// That grep is gone. Now: server A listens on 127.0.0.1 and server B on 127.0.0.2, SAME port. The URL host is `localhost`,
// which un-pinned resolution reaches at A (127.0.0.1) and can never reach B. Pinning to 127.0.0.2 must therefore land on B.
// Delete the pin and the first test fails.
//
// Users (CLAUDE.md rule 2): _pinnedFetch is called by fetchText only (gateway.mjs); fetchText by resolveYouTube x4,
// resolveRSS and the /link-preview handler; assertPublicUrl by fetchText and the /link-preview handler x2. No production code
// changes here.
//
// Test count (rule 8): 2 -> 3. The two old tests are REPLACED on purpose (the second was the text grep); +1 net.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'http';
import { readFileSync } from 'fs';
import { join } from 'path';
import { request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';

const ROOT = new URL('../', import.meta.url).pathname;
const gwLines = readFileSync(join(ROOT, 'scripts/gateway.mjs'), 'utf8').split('\n');

function sliceFunc(anchor) {
  const start = gwLines.findIndex(l => l.startsWith(anchor) || l.trimStart().startsWith(anchor));
  assert.ok(start !== -1, 'could not find: ' + anchor);
  let depth = 0;
  for (let i = start; i < gwLines.length; i++) {
    for (const c of gwLines[i]) { if (c === '{') depth++; if (c === '}') depth--; }
    if (depth === 0) return gwLines.slice(start, i + 1).join('\n');
  }
  throw new Error('unbalanced braces from: ' + anchor);
}

const MAX_PROXY_BYTES = 512 * 1024;
// The REAL _pinnedFetch, executed.
const _pinnedFetch = new Function('httpRequest', 'httpsRequest', 'MAX_PROXY_BYTES',
  sliceFunc('function _pinnedFetch(') + '\nreturn _pinnedFetch;'
)(httpRequest, httpsRequest, MAX_PROXY_BYTES);

const listen = (srv, port, host) => new Promise((res, rej) => { srv.once('error', rej); srv.listen(port, host, () => res(srv.address().port)); });

describe('DNS rebinding: _pinnedFetch connects to the pinned IP, not to what the name resolves to', () => {
  let serverA, serverB, port, seenA, seenB, skip = '';
  before(async () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      seenA = []; seenB = [];
      serverA = createServer((req, res) => { seenA.push(req.headers.host); res.writeHead(200); res.end('SERVER-A'); });
      serverB = createServer((req, res) => { seenB.push(req.headers.host); res.writeHead(200); res.end('SERVER-B'); });
      try {
        port = await listen(serverA, 0, '127.0.0.1');
        try { await listen(serverB, port, '127.0.0.2'); return; }
        catch (e) {
          serverA.close();
          if (e && e.code === 'EADDRNOTAVAIL') { skip = '127.0.0.2 is not a loopback address on this OS'; return; }
          if (!e || e.code !== 'EADDRINUSE') throw e;   // port taken on .2: try another
        }
      } catch (e) { if (!e || e.code !== 'EADDRINUSE') throw e; }
    }
    throw new Error('could not bind 127.0.0.1 and 127.0.0.2 on one port');
  });
  // Node's default agent keeps sockets alive keyed by NAME:port, so a socket pinned to B in one test would be silently reused by
  // the next (observed). Drop every kept-alive connection so each test dials afresh and the pin is what is being tested.
  beforeEach(async () => {
    for (const s of [serverA, serverB]) { try { s && s.closeAllConnections(); } catch {} }
    await new Promise(r => setTimeout(r, 30));
    seenA.length = 0; seenB.length = 0;
  });
  after(() => { try { serverA && serverA.close(); } catch {} try { serverB && serverB.close(); } catch {} });

  it('pinned to 127.0.0.2, a request for http://localhost:PORT reaches server B (the pin decides, not DNS)', async (t) => {
    if (skip) return t.skip(skip);
    const r = await _pinnedFetch(new URL(`http://localhost:${port}/`), '127.0.0.2', 4);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'SERVER-B', 'the connection went where the NAME resolves, not to the validated/pinned IP');
    assert.equal(seenA.length, 0, 'server A (what DNS resolves to) was contacted');
    assert.deepEqual(seenB, [`localhost:${port}`], 'the Host header must stay the original name; only the address is pinned');
  });

  it('pinned to 127.0.0.1, the same URL reaches server A and never B', async (t) => {
    if (skip) return t.skip(skip);
    const r = await _pinnedFetch(new URL(`http://localhost:${port}/`), '127.0.0.1', 4);
    assert.equal(await r.text(), 'SERVER-A');
    assert.equal(seenB.length, 0, 'server B was contacted although the pin said 127.0.0.1');
  });

  it('an unreachable pin fails the request instead of falling back to DNS', async (t) => {
    if (skip) return t.skip(skip);
    // 127.0.0.9 has no listener; if the pin were ignored, `localhost` would resolve to server A and this would succeed.
    await assert.rejects(() => _pinnedFetch(new URL(`http://localhost:${port}/`), '127.0.0.9', 4));
    assert.equal(seenA.length + seenB.length, 0, 'a request still reached a server');
  });
});
