// NIP-17 GIFT WRAP (kind 1059): CHURCH ATTRIBUTION (R3) AND RETENTION + FLOOD CAPS (R4), on a REAL relay.
//   Run: node --test scripts/nip17-giftwrap-retention.test.mjs
//
// Spec: docs/design/nip17-giftwrap-PHASE1-plan-2026-12-05.md (R3, R4, C3, findings 8 and 11).
// A wrap's author is a random one-time key, so it is filed under the church of its RECIPIENT (p-tag); it is culled in
// RECEIVED order, not by its back-dated created_at; and a sender is rate-limited / a recipient capped at write time.
//
// Each test drives scripts/gateway.mjs spawned in a fresh data dir and reads the `church` column / surviving rows from
// the relay's own SQLite file afterwards, i.e. what the relay actually stored, not what a helper says it would.
//
// Users of the shared code (rule 2): resolveChurch() (put path + reattribute + relabel); relabelTarget() and
// store.relabel() (one startup call); store.cull() (startup + every 256th put + after hydrate); cullOldForChurch
// (cull() only). Existing tests that touch them are run alongside this file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';
import { D } from './trinity-doc-types.mjs';

const P1 = 23518, P2 = 23519;
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const key = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const church = key(), churchB = key();
const A = key(), B = key(), G = key(), H = key(), Z = key();   // adults of church C
const DUAL = key();                                             // an adult in BOTH churches
const R = key(), R2 = key();                                    // adults of C who later leave / move
const X = key(), Y = key();                                     // adults of church B

const doc = (who, d, content, tags = [], at = now()) => finalizeEvent({
  kind: 30078, created_at: at, content: typeof content === 'string' ? content : JSON.stringify(content), tags: [['d', d], ['t', 'trinityone'], ...tags],
}, who.sk);
const wrap = (to, text, at = now()) => finalizeEvent({ kind: 1059, created_at: at, content: text, tags: [['p', to.pub]] }, generateSecretKey());
const dm = (from, to, text, at) => finalizeEvent({ kind: 4, created_at: at, content: text, tags: [['p', to.pub]] }, from.sk);

function relayCtl(port, env) {
  const url = `ws://127.0.0.1:${port}/relay`;
  const ctl = { port, url, dir: mkdtempSync(join(tmpdir(), 'trin-nip17r-')), proc: null, w: null };
  const conn = () => new Promise((res, rej) => { const s = new WebSocket(url, { headers: { Host: `127.0.0.1:${port}` } }); s.on('open', () => res(s)); s.on('error', rej); });
  ctl.conn = conn;
  ctl.start = async () => {
    await requireFreePort(port, 'nip17-giftwrap-retention.test.mjs');
    ctl.proc = spawn(process.execPath, ['scripts/gateway.mjs', String(port)], {
      cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore',
      env: { ...process.env, TRINITY_DATA_DIR: ctl.dir, CHURCH_NPUB: `${npubEncode(church.pub)},${npubEncode(churchB.pub)}`, ...env },
    });
    const t0 = Date.now();
    while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${port}/status`)).ok) break; } catch {} await sleep(150); }
    ctl.w = await conn();
  };
  ctl.stop = async () => { try { ctl.w && ctl.w.close(); } catch {} try { ctl.proc && ctl.proc.kill('SIGKILL'); } catch {} await sleep(400); ctl.proc = null; };
  ctl.db = (fn) => { const db = new DatabaseSync(join(ctl.dir, 'relay.sqlite')); try { return fn(db); } finally { db.close(); } };
  ctl.churchOf = (id) => ctl.db(db => { const r = db.prepare('SELECT church FROM events WHERE id = ?').get(id); return r ? r.church : undefined; });
  ctl.publish = (s, e) => new Promise((res) => {
    const on = (m) => { const a = JSON.parse(m); if (a[0] === 'OK' && a[1] === e.id) { s.off('message', on); res({ ok: a[2], why: a[3] || '' }); } };
    s.on('message', on); s.send(JSON.stringify(['EVENT', e]));
    setTimeout(() => { s.off('message', on); res({ ok: null, why: 'no answer in 8s' }); }, 8000);
  });
  ctl.authed = (who) => new Promise((res, rej) => conn().then((s) => {
    const t = setTimeout(() => rej(new Error('no AUTH within 8s')), 8000);
    s.on('message', (d) => {
      const m = JSON.parse(d);
      if (m[0] === 'AUTH') s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', url], ['challenge', m[1]]], content: '' }, who.sk)]));
      else if (m[0] === 'OK' && m[2] === true) { clearTimeout(t); res(s); }
    });
    s.send(JSON.stringify(['REQ', 'auth0', { kinds: [30078], '#d': [D.SAFETY + church.pub] }]));
  }, rej));
  ctl.must = async (p, what) => { const r = await p; assert.equal(r.ok, true, `fixture: ${what} refused (${r.why})`); };
  ctl.join = (who, ch, at) => ctl.must(ctl.publish(ctl.w, doc(who, D.MEMBER + ch.pub, { joined: now() }, [], at)), 'a member joining');
  ctl.leave = (who, ch, at) => ctl.must(ctl.publish(ctl.w, doc(who, D.MEMBER + ch.pub, '', [['deleted', '1']], at)), 'a member leaving');
  ctl.wrapAs = async (who, e) => { const s = await ctl.authed(who); try { return await ctl.publish(s, e); } finally { s.close(); } };
  ctl.wrapsFor = (who) => new Promise(async (res) => {
    const s = await conn(); const out = [];
    s.on('message', (d) => { const m = JSON.parse(d);
      if (m[0] === 'EVENT') out.push(m[2]);
      else if (m[0] === 'AUTH') s.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', url], ['challenge', m[1]]], content: '' }, who.sk)])); });
    s.send(JSON.stringify(['REQ', 'w', { kinds: [1059] }]));
    setTimeout(() => { s.close(); res(out); }, 1200);
  });
  ctl.clean = () => { try { rmSync(ctl.dir, { recursive: true, force: true }); } catch {} };
  return ctl;
}

// relay 1: attribution, relabel, flood caps (small limits so a test can reach them)
const r1 = relayCtl(P1, { RELAY_WRAP_SENDER_RATE: '12', RELAY_WRAP_PAIR_RATE: '8', RELAY_WRAP_RECIPIENT_CAP: '5' });
// relay 2: retention (per-church budget of 10, so the wrap pool is 2)
const r2 = relayCtl(P2, { RELAY_MAX_EVENTS: '10' });
let rLeaveWrap, r2LeaveWrap, dualWrap, plainWrap, d1, d2, d3, dmsB = [], dmsC = [];
const OLD = 170000;   // a wrap's created_at can be backdated ~2 days

before(async () => {
  await r1.start();
  for (const who of [A, B, G, H, Z, R, R2]) await r1.join(who, church);
  await r1.join(DUAL, church); await r1.join(DUAL, churchB);
  await r1.join(X, churchB);
  await r1.must(r1.publish(r1.w, doc(church, D.JOINPOLICY + church.pub, { approval: false })), 'join policy C');
  await r1.must(r1.publish(r1.w, doc(churchB, D.JOINPOLICY + churchB.pub, { approval: false })), 'join policy B');
  await sleep(600);
  // (a) wraps stored while everybody is where they are
  plainWrap = wrap(B, 'A to B'); await r1.must(r1.wrapAs(A, plainWrap), 'adult to adult wrap');
  dualWrap = wrap(DUAL, 'A to DUAL'); await r1.must(r1.wrapAs(A, dualWrap), 'wrap to a member of both churches');
  // (b/c) a wrap whose recipient later LEAVES church C and joins B, and one whose recipient leaves everything
  rLeaveWrap = wrap(R, 'A to R'); await r1.must(r1.wrapAs(A, rLeaveWrap), 'wrap to R');
  r2LeaveWrap = wrap(R2, 'A to R2'); await r1.must(r1.wrapAs(A, r2LeaveWrap), 'wrap to R2');
  await sleep(1100);
  await r1.leave(R, church, now()); await r1.join(R, churchB, now());
  await r1.leave(R2, church, now());
  await sleep(500);
  // relay 2: church C (A,B) and church B (X,Y)
  await r2.start();
  for (const who of [A, B]) await r2.join(who, church);
  for (const who of [X, Y]) await r2.join(who, churchB);
  await r2.must(r2.publish(r2.w, doc(church, D.JOINPOLICY + church.pub, { approval: false })), 'join policy C (r2)');
  await r2.must(r2.publish(r2.w, doc(churchB, D.JOINPOLICY + churchB.pub, { approval: false })), 'join policy B (r2)');
  await sleep(600);
  // church C: 9 DMs (recent) then 2 wraps back-dated ~2 days (older than every DM by created_at): 11 > budget 10
  for (let i = 0; i < 9; i++) { const e = dm(A, B, 'c' + i, now() - 2000 + i * 10); dmsC.push(e); await r2.must(r2.publish(r2.w, e), 'a DM in church C'); }
  d1 = wrap(B, 'C-old-1', now() - OLD); d2 = wrap(B, 'C-old-2', now() - OLD + 5);
  await r2.must(r2.wrapAs(A, d1), 'back-dated wrap 1'); await r2.must(r2.wrapAs(A, d2), 'back-dated wrap 2');
  // church B: 8 DMs + 3 wraps; the FIRST-received wrap is the NEWEST by created_at, the others are back-dated
  for (let i = 0; i < 8; i++) { const e = dm(X, Y, 'b' + i, now() - 3000 + i * 10); dmsB.push(e); await r2.must(r2.publish(r2.w, e), 'a DM in church B'); }
  d3 = [wrap(Y, 'B-first-newest', now() - 10), wrap(Y, 'B-second-old', now() - OLD), wrap(Y, 'B-third-old', now() - OLD + 50)];
  for (const e of d3) await r2.must(r2.wrapAs(X, e), 'church B wrap');
  await r2.stop(); await r2.start();   // startup runs store.cull()
});
after(async () => { await r1.stop(); await r2.stop(); r1.clean(); r2.clean(); });

// ---- R3: attribution ---------------------------------------------------------------------------------------------
test('(a) a wrap is filed under its RECIPIENT’s church (author is a random key)', () => {
  assert.equal(r1.churchOf(plainWrap.id), church.pub, 'wrap to a member of church C is not filed under C');
});

test('(a2) a recipient in TWO churches: the lowest church pubkey wins', () => {
  const want = [church.pub, churchB.pub].sort()[0];
  assert.equal(r1.churchOf(dualWrap.id), want);
  assert.notEqual(church.pub, churchB.pub);
});

test('(c) CONTROL for relabel: before any relabel, the wraps still carry the church they were stored under', () => {
  assert.equal(r1.churchOf(rLeaveWrap.id), church.pub);
  assert.equal(r1.churchOf(r2LeaveWrap.id), church.pub);
});

test('(b)(c) relabel moves a wrap when its recipient’s membership changes; a recipient in no church leaves it ""', async () => {
  await r1.stop();
  r1.db(db => db.prepare("DELETE FROM meta WHERE k = 'relabel:church-label-v1'").run());   // make the one-time startup relabel run again
  await r1.start();
  await sleep(800);
  assert.equal(r1.churchOf(rLeaveWrap.id), churchB.pub, 'a wrap to a recipient who moved to church B was not relabelled to B');
  assert.equal(r1.churchOf(r2LeaveWrap.id), '', 'a wrap to a recipient no church claims must be unattributed');
  assert.equal(r1.churchOf(plainWrap.id), church.pub, 'an unaffected wrap must keep its church');
});

test('a ["church", …] tag on a wrap is not honoured (recipient only)', async () => {
  const e = finalizeEvent({ kind: 1059, created_at: now(), content: 'tagged', tags: [['p', B.pub], ['church', churchB.pub]] }, generateSecretKey());
  await r1.must(r1.wrapAs(A, e), 'a tagged wrap');
  assert.equal(r1.churchOf(e.id), church.pub);
});

// ---- R4: retention ------------------------------------------------------------------------------------------------
test('(d) a back-dated wrap SURVIVES the cull; the genuinely-older DM goes first', () => {
  const left = r2.db(db => db.prepare('SELECT id FROM events WHERE church = ? AND structured = 0').all(church.pub).map(r => r.id));
  assert.ok(left.includes(d1.id) && left.includes(d2.id), 'a back-dated wrap was culled before older real events');
  assert.ok(!left.includes(dmsC[0].id), 'the oldest DM should have been culled to meet the budget');
  assert.equal(left.length, 10, 'the church bucket should sit exactly on its budget');
});

test('(d2) past the wrap pool, wraps go in RECEIVED order, not created_at order', () => {
  const left = new Set(r2.db(db => db.prepare('SELECT id FROM events WHERE church = ? AND structured = 0').all(churchB.pub).map(r => r.id)));
  assert.ok(!left.has(d3[0].id), 'the FIRST-received wrap should be the one evicted (it is the newest by created_at)');
  assert.ok(left.has(d3[1].id) && left.has(d3[2].id), 'the later-received, back-dated wraps must survive');
  for (const e of dmsB) assert.ok(left.has(e.id), 'real DMs must not be culled while wraps exceed their own pool');
});

// ---- R4: flood caps -----------------------------------------------------------------------------------------------
test('(e) rate limit: one authed sender cannot send more than the per-recipient and per-minute limits', async () => {
  const s = await r1.authed(G);
  try {
    let ok = 0; for (let i = 0; i < 8; i++) if ((await r1.publish(s, wrap(B, 'g' + i))).ok === true) ok++;
    assert.equal(ok, 8, 'fixture: the first 8 wraps to one recipient must go through');
    const ninth = await r1.publish(s, wrap(B, 'g8'));
    assert.notEqual(ninth.ok, true, 'a 9th wrap in a minute to ONE recipient was accepted');
    assert.match(ninth.why, /rate-limited/);
    let more = 0; for (let i = 0; i < 4; i++) if ((await r1.publish(s, wrap(Z, 'z' + i))).ok === true) more++;
    assert.equal(more, 4, 'CONTROL: another recipient must still be reachable (the per-pair limit is per recipient)');
    const over = await r1.publish(s, wrap(Z, 'z-over'));
    assert.notEqual(over.ok, true, 'the sender’s total per-minute limit was not enforced');
  } finally { s.close(); }
});

test('(f) per-recipient cap: past the cap the OLDEST-received wraps for that recipient go; other recipients are untouched', async () => {
  const before = await r1.wrapsFor(A);   // A has received nothing; just exercising the authed read path
  assert.equal(before.length, 0);
  const s = await r1.authed(H);
  const sent = [];
  try { for (let i = 0; i < 7; i++) { const e = wrap(A, 'h' + i); sent.push(e); await r1.must(r1.publish(s, e), 'a wrap under the pair limit'); } } finally { s.close(); }
  const mine = await r1.wrapsFor(A);
  assert.deepEqual(mine.map(e => e.content).sort(), ['h2', 'h3', 'h4', 'h5', 'h6'], 'recipient A must hold only the 5 newest-received wraps');
  const bs = await r1.wrapsFor(DUAL);
  assert.ok(bs.some(e => e.id === dualWrap.id), 'another recipient’s wrap was evicted by A’s flood');
});
