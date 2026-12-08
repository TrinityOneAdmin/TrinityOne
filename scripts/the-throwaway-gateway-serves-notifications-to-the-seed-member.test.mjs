// CHUNK 0 SPIKE (PLAN-desktop-today-2026-12-08), kept as a guard of the INSTRUMENT the bell tests stand on: church-signed docs published to a throwaway
// gateway reach the seeded member's notification list in the REAL app. Writes succeed regardless; it is the READS that are gated (members only, NIP-42
// auth plus the app's own member doc), so when this fails the diagnosis is printed: not a member / not authed / no rows.
// Throwaway keys, ephemeral ports, RELAY_SYNC=0 (see startGateway); chromium cannot reach production (see openApp). Run:
//   node --test scripts/the-throwaway-gateway-serves-notifications-to-the-seed-member.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, startGateway, openApp, churchSeedKeyed, publishChurchDocs } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, K = null, a = null;
before(async () => { if (!CHROME) return; K = await churchSeedKeyed(); gw = await startGateway({ churchNpub: K.npub }); });
after(() => { a && a.close(); gw && gw.stop(); });

test('three church-signed devotionals appear as three rows in the seeded member\'s Notifications page', { skip, timeout: 150000 }, async () => {
  const now = Math.floor(Date.now() / 1000);
  const acks = await publishChurchDocs(gw.port, K.sk, [1, 2, 3].map(i => ({ d: 'trinityone/devotional:spike' + i, created_at: now - i * 60,
    body: { id: 'spike' + i, title: 'Spike devotional ' + i, ref: 'John 1', type: 'txt', text: 'A short reflection ' + i, public: true } })));
  assert.deepEqual(acks.map(x => x[0]), [true, true, true], 'the relay refused the church\'s own writes: ' + JSON.stringify(acks));
  a = await openApp({ port: gw.port, width: 1280, seed: K.seed, path: '/index.html?extra=notif' });
  const why = async () => JSON.stringify(await a.ev(`(() => ({ hb: Object.keys(localStorage).filter(k => k.startsWith('trinityone.hb:')), net: location.href, rows: (document.body.innerText.match(/Shared a devotional/g) || []).length }))()`));
  try { await a.waitFor(`document.body.innerText.includes('Notifications')`, 'the Notifications page', 60000); } catch (e) { assert.fail('the app never showed the Notifications page: ' + await why()); }
  try { await a.waitFor(`(document.body.innerText.match(/Shared a devotional/g) || []).length === 3`, 'three devotional rows', 60000); }
  catch (e) { assert.fail('NO ROWS. Likely cause: reads withheld (the seeded identity is not a member yet / not NIP-42 authed). State: ' + await why()); }
  const hb = await a.ev(`Object.keys(localStorage).filter(k => k.startsWith('trinityone.hb:')).length`);
  assert.ok(hb >= 1, 'rows appeared but the member heartbeat never stamped: the member doc did not land, so what showed was not read through the member gate');
  console.log('spike: rows=3 heartbeat-stamps=' + hb);
});

// THE INSTRUMENT CHECK: the same docs signed by a key that is NOT the church must not appear, so the rows above prove the church-signed path and not
// some other source of "Shared a devotional" text.
test('the same devotionals signed by a stranger\'s key produce no rows', { skip, timeout: 150000 }, async () => {
  const K2 = await churchSeedKeyed(), gw2 = await startGateway({ churchNpub: K2.npub }), { generateSecretKey } = await import('nostr-tools/pure');
  let b = null;
  try {
    const now = Math.floor(Date.now() / 1000);
    const acks = await publishChurchDocs(gw2.port, generateSecretKey(), [1, 2].map(i => ({ d: 'trinityone/devotional:stray' + i, created_at: now - i * 60,
      body: { id: 'stray' + i, title: 'Stray ' + i, ref: 'John 1', type: 'txt', text: 'x', public: true } })));
    void acks;   // whether the relay refuses the write or the app refuses the author, no row may show
    b = await openApp({ port: gw2.port, width: 1280, seed: K2.seed, path: '/index.html?extra=notif' });
    await b.waitFor(`document.body.innerText.includes('Notifications')`, 'the Notifications page', 60000);
    await new Promise(r => setTimeout(r, 8000));
    assert.equal(await b.ev(`(document.body.innerText.match(/Shared a devotional/g) || []).length`), 0, 'a stranger-signed devotional became a notification row');
  } finally { b && b.close(); gw2.stop(); }
});
