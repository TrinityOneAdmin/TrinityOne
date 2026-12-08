// CHUNK 0 SPIKE (PLAN-desktop-today-2026-12-08), kept as a guard of the INSTRUMENT the bell tests stand on: church-signed docs published to a throwaway
// gateway reach the seeded member's notification list in the REAL app. Writes succeed regardless; it is the READS that are gated (members only, NIP-42
// auth plus the app's own member doc), so when this fails the diagnosis is printed: not a member / not authed / no rows.
//   · AUTHED: the app's own Fellowship.authState() says a relay accepted its AUTH (okAt > 0, not failed).
//   · MEMBER DOC LANDED: read back from the throwaway gateway's own event store (relay.sqlite, read-only), a `trinityone/member:` event by the member.
//     (This is the server's store, not an authed REQ: the member's key lives inside the browser.)
//   · ROWS, by the seeded docs' own titles at 390px (the phone layout) and at 1280px, not by generic text.
//   · POSITIVE CONTROL in the same test: a devotional signed by a STRANGER, published to the same gateway at the same time, must NOT show while the
//     church-signed ones do, so the rows are proved to come through the church-signed, member-gated path.
// Throwaway keys, ephemeral ports, RELAY_SYNC=0 (stops the boot/periodic sync timer only; /sync-now could still sync, and there is nothing to sync from),
// chromium cannot reach production (see openApp). Run:
//   node --test scripts/the-throwaway-gateway-serves-notifications-to-the-seed-member.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CHROME, startGateway, openApp, churchSeedKeyed, publishChurchDocs } from './desktop-space-harness.mjs';

const skip = !CHROME ? 'no chromium' : false;
let gw = null, K = null, a = null;
const TITLES = [1, 2, 3].map(i => 'Spike devotional ' + i), STRAY = 'Stray devotional from a stranger';
before(async () => {
  if (!CHROME) return;
  K = await churchSeedKeyed(); gw = await startGateway({ churchNpub: K.npub });
  const { generateSecretKey } = await import('nostr-tools/pure');
  const now = Math.floor(Date.now() / 1000), body = (id, title) => ({ id, title, ref: 'John 1', type: 'txt', text: 'A short reflection', public: true });
  const acks = await publishChurchDocs(gw.port, K.sk, TITLES.map((t, i) => ({ d: 'trinityone/devotional:spike' + (i + 1), created_at: now - (i + 1) * 60, body: body('spike' + (i + 1), t) })));
  assert.deepEqual(acks.map(x => x[0]), [true, true, true], 'the relay refused the church\'s own writes: ' + JSON.stringify(acks));
  await publishChurchDocs(gw.port, generateSecretKey(), [{ d: 'trinityone/devotional:stray1', created_at: now - 30, body: body('stray1', STRAY) }]);   // accepted or refused: either way it must not show
});
after(() => { a && a.close(); gw && gw.stop(); });

const bodyText = () => a.ev(`document.body.innerText`);
async function rowsAt(width, mobile) {
  a = await openApp({ port: gw.port, width, seed: K.seed, path: '/index.html?extra=notif', mobile });
  const why = async () => JSON.stringify(await a.ev(`(() => ({ hb: Object.keys(localStorage).filter(k => k.startsWith('trinityone.hb:')).length, auth: window.Fellowship && Fellowship.authState && Fellowship.authState() }))()`));
  try { await a.waitFor(`document.body.innerText.includes('Notifications')`, 'the Notifications page', 60000); } catch (e) { assert.fail('the app never showed the Notifications page: ' + await why()); }
  try { await a.waitFor(`${JSON.stringify(TITLES)}.every(t => document.body.innerText.includes(t))`, 'the three seeded titles', 60000); }
  catch (e) { assert.fail('NO ROWS. Likely cause: reads withheld (the seeded identity is not a member yet / not NIP-42 authed). State: ' + await why() + ' text: ' + (await bodyText()).slice(0, 200)); }
  return why;
}
const memberDocs = () => { const db = new DatabaseSync(join(gw.dataDir, 'relay.sqlite'), { readOnly: true }); try { return db.prepare("select pubkey, dtag from events where dtag like 'trinityone/member:%'").all(); } finally { db.close(); } };

test('at 390px the three seeded devotionals show by title, the app is authed, the member doc landed, and a stranger-signed devotional does not show', { skip, timeout: 150000 }, async () => {
  const why = await rowsAt(390, true);
  const t = await bodyText();
  for (const title of TITLES) assert.ok(t.includes(title), 'the row for ' + title + ' is missing');
  assert.ok(!t.includes(STRAY), 'the stranger-signed devotional showed: the rows are not coming through the church-signed path');
  const auth = await a.ev(`(() => { const s = window.Fellowship && Fellowship.authState && Fellowship.authState(); return s ? { okAt: s.okAt, failed: s.failed } : null; })()`);
  assert.ok(auth && auth.okAt > 0 && !auth.failed, 'the app is not authed to the relay: ' + JSON.stringify(auth));
  const hb = await a.ev(`Object.keys(localStorage).filter(k => k.startsWith('trinityone.hb:')).length`);
  assert.ok(hb >= 1, 'the member heartbeat never stamped');
  const docs = memberDocs();
  assert.ok(docs.length >= 1 && docs.every(d => d.pubkey !== K.hex), 'no member doc by a member (not the church) is in the gateway store: ' + JSON.stringify(docs));
  console.log('spike(390): rows=3 stray=hidden authed=' + auth.okAt + ' member-docs=' + docs.length + ' ' + await why());
});

test('at 1280px (the desktop layout) the same three titles show and the stranger\'s does not', { skip, timeout: 150000 }, async () => {
  a && a.close();
  await rowsAt(1280, false);
  const t = await bodyText();
  for (const title of TITLES) assert.ok(t.includes(title), 'the row for ' + title + ' is missing at 1280');
  assert.ok(!t.includes(STRAY), 'the stranger-signed devotional showed at 1280');
});
