// AN EDIT OF A SENT GROUP MESSAGE (KIND_EDIT 1971) IS GATED BY THE RELAY EXACTLY LIKE THE LINE IT EDITS — AND CANNOT REWRITE
// SOMEBODY ELSE'S.   Run: node --test scripts/an-edit-of-a-chat-line-is-gated-like-the-line-itself.test.mjs
//
// Point of use is a REAL relay (scripts/gateway.mjs, fresh data dir, spoken to over NIP-01/42 as a phone does), started by this
// test, so it is always newer than gateway.mjs (CLAUDE.md rule 10 tail). Every refusal has a CONTROL accepted on the same relay,
// so a relay that refuses everything — or accepts everything — fails.
//   accept():  a KIND_EDIT passes the kind-1 group WRITE gate (open / invite-only) AND names exactly one target that, if the relay
//              holds it, is the editor's own.
//   canRead(): a KIND_EDIT is served by the kind-1 group READ gate — an invite-only room's edit is NOT served to a church member
//              who is not in the room, nor to a stranger, nor anonymously (no fail-open for an unknown kind).
//   #8 (minor gate): a DM edit is an ordinary kind-4 + kind-1059 (editDM -> the unchanged sendDM); those legs meet the same
//              safeguarding gates as any DM — a minor's wrap is refused, and a minor's kind-4 to an uncleared adult is refused.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';

const PORT = 23641;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const KIND_EDIT = 1971;
const NET = 'trinityone';
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const key = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const church = key();
const A = key(), B = key(), N = key();   // A and B in the invite-only room; N a church member NOT in it
const M = key(), AD = key();             // M a young person; AD an adult nobody has cleared
const S = key();                          // a stranger
const MEMBER_D = 'trinityone/member:', GROUP_D = 'trinityone/group:', JOIN_D = 'trinityone/joinpolicy:', MINORS_D = 'trinityone/minors:';
const OPEN = 'openroom', INV = 'inviteroom';
let relay, dataDir;

const doc = (who, d, content) => finalizeEvent({ kind: 30078, created_at: now(), tags: [['d', d], ['t', NET]], content: JSON.stringify(content) }, who.sk);
const chat = (who, gid, text) => finalizeEvent({ kind: 1, created_at: now(), tags: [['t', NET], ['t', gid], ['p', church.pub]], content: text }, who.sk);
const edit = (who, gid, targetId, text, extraE = []) => finalizeEvent({ kind: KIND_EDIT, created_at: now(), tags: [...(targetId ? [['e', targetId]] : []), ...extraE.map(x => ['e', x]), ['t', NET], ['t', gid], ['p', church.pub]], content: text }, who.sk);
const conn = () => new Promise((res, rej) => { const s = new WebSocket(WS_URL, { headers: { Host: `127.0.0.1:${PORT}` } }); s.on('open', () => res(s)); s.on('error', rej); });
const publish = (s, e) => new Promise((res) => {
  const on = (m) => { const a = JSON.parse(m); if (a[0] === 'OK' && a[1] === e.id) { s.off('message', on); res({ ok: a[2], why: a[3] || '' }); } };
  s.on('message', on); s.send(JSON.stringify(['EVENT', e]));
  setTimeout(() => { s.off('message', on); res({ ok: null, why: 'no answer in 8s' }); }, 8000);
});
const authSig = (who, ch) => finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', WS_URL], ['challenge', ch]], content: '' }, who.sk);
const authed = (who) => new Promise((res, rej) => conn().then((s) => {
  const t = setTimeout(() => rej(new Error('no AUTH challenge / OK within 8s')), 8000);
  s.on('message', (d) => { const m = JSON.parse(d); if (m[0] === 'AUTH') s.send(JSON.stringify(['AUTH', authSig(who, m[1])])); else if (m[0] === 'OK' && m[2] === true) { clearTimeout(t); res(s); } });
  s.send(JSON.stringify(['REQ', 'auth0', { kinds: [30078], '#d': ['trinityone/safetycheck:' + church.pub] }]));
}, rej));
const pubAs = async (who, e) => { const s = await authed(who); try { return await publish(s, e); } finally { s.close(); } };
const must = async (p, what) => { const r = await p; assert.equal(r.ok, true, `fixture: ${what} was refused (${r.why})`); return r; };
function req(s, sub, filter, who, ms = 900) {
  return new Promise((res) => {
    const out = [];
    const on = (d) => { const m = JSON.parse(d); if (m[0] === 'EVENT' && m[1] === sub) out.push(m[2]); else if (m[0] === 'AUTH' && who) s.send(JSON.stringify(['AUTH', authSig(who, m[1])])); };
    s.on('message', on); s.send(JSON.stringify(['REQ', sub, filter]));
    setTimeout(() => { s.off('message', on); res(out); }, ms);
  });
}
const readAs = async (who, filter) => { const s = await conn(); try { return await req(s, 's' + Math.random().toString(36).slice(2, 6), filter, who); } finally { s.close(); } };

before(async () => {
  await requireFreePort(PORT, 'an-edit-of-a-chat-line-is-gated-like-the-line-itself.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-edit-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)], {
    cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore',
    env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(church.pub) },
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) { try { if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) break; } catch {} await sleep(150); }
  const w = await conn();
  try {
    for (const who of [A, B, N, M, AD]) await must(publish(w, doc(who, MEMBER_D + church.pub, { joined: now() })), 'a member joining');
    await must(publish(w, doc(church, JOIN_D + church.pub, { approval: false })), 'the join policy');
    await must(publish(w, doc(church, MINORS_D + church.pub, { pubkeys: [M.pub] })), 'the minors list');
    await must(publish(w, doc(church, GROUP_D + OPEN, { name: 'Open room', kind: 'open', childsafe: true })), 'the open room');
    await must(publish(w, doc(church, GROUP_D + INV, { name: 'Invite room', kind: 'open', visibility: 'invite', members: [A.pub, B.pub] })), 'the invite-only room');
  } finally { w.close(); }
  await sleep(700);
});
after(async () => {
  try { relay && relay.kill('SIGKILL'); } catch {}
  await sleep(200);
  try { dataDir && rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

// ---- WRITE: authorship --------------------------------------------------------------------------------------
test('(a) CONTROL: the AUTHOR may edit their own line; and a member may edit a line of THEIRS the relay never saw', async () => {
  const line = chat(A, OPEN, 'meet at 10'); await must(pubAs(A, line), 'A posting a line');
  assert.equal((await pubAs(A, edit(A, OPEN, line.id, 'meet at 11'))).ok, true, 'the author could not edit their own line');
  assert.equal((await pubAs(A, edit(A, OPEN, 'f'.repeat(64), 'x'))).ok, true, 'an edit naming a line this relay never held must still pass the group gate (the client re-checks authorship)');
});

test('(b) FORGERY: an edit of ANOTHER member\'s line is REFUSED by the relay (the author check lives in accept)', async () => {
  const line = chat(A, OPEN, 'the original words'); await must(pubAs(A, line), 'A posting a line');
  const r = await pubAs(B, edit(B, OPEN, line.id, 'words A never wrote'));
  assert.notEqual(r.ok, true, 'B REWROTE A\'S MESSAGE — an edit by a non-author of a stored line was accepted');
  const stored = await readAs(A, { kinds: [KIND_EDIT], authors: [B.pub] });
  assert.equal(stored.length, 0, 'the forged edit was stored (and would be served to the room)');
});

test('(c) an edit must name EXACTLY ONE target', async () => {
  const l1 = chat(A, OPEN, 'one'); const l2 = chat(A, OPEN, 'two'); await must(pubAs(A, l1), 'l1'); await must(pubAs(A, l2), 'l2');
  assert.notEqual((await pubAs(A, edit(A, OPEN, null, 'no target'))).ok, true, 'an edit with no target was accepted');
  assert.notEqual((await pubAs(A, edit(A, OPEN, l1.id, 'two targets', [l2.id]))).ok, true, 'an edit naming two targets was accepted');
});

// ---- WRITE: the kind-1 group gate ---------------------------------------------------------------------------
test('(d) an edit into an INVITE-ONLY room: a member of the room may; a church member outside it may not; a stranger may not', async () => {
  const line = chat(A, INV, 'private words'); await must(pubAs(A, line), 'A posting into the invite-only room');
  assert.equal((await pubAs(A, edit(A, INV, line.id, 'private words, corrected'))).ok, true, 'control: a room member could not edit');
  const out = chat(N, INV, 'x');
  assert.notEqual((await pubAs(N, out)).ok, true, 're-anchor: a non-member posted a LINE into the invite room, so the edit comparison below proves nothing');
  assert.notEqual((await pubAs(N, edit(N, INV, 'e'.repeat(64), 'sneaking in'))).ok, true, 'a church member NOT in the invite-only room wrote an edit into it');
  assert.notEqual((await pubAs(S, edit(S, INV, 'e'.repeat(64), 'sneaking in'))).ok, true, 'a stranger wrote an edit into the invite-only room');
});

// ---- READ: the kind-1 group gate ----------------------------------------------------------------------------
test('(e) canRead: an INVITE-ONLY room\'s edit is served to the room, NOT to a church member outside it, a stranger, or anonymous', async () => {
  const line = chat(A, INV, 'secret plan'); await must(pubAs(A, line), 'A posting');
  const ed = edit(A, INV, line.id, 'secret plan v2'); await must(pubAs(A, ed), 'A editing');
  await sleep(300);
  const f = { kinds: [KIND_EDIT], '#t': [INV] };
  assert.ok((await readAs(B, f)).some(e => e.id === ed.id), 'CONTROL: a member of the room was not served the edit — the denials below would be vacuous');
  assert.ok(!(await readAs(N, f)).some(e => e.id === ed.id), 'a church member outside the invite-only room was SERVED the edit text');
  assert.ok(!(await readAs(S, f)).some(e => e.id === ed.id), 'a stranger was served the invite-only room\'s edit text');
  assert.ok(!(await readAs(null, f)).some(e => e.id === ed.id), 'an anonymous reader was served the invite-only room\'s edit text (the read gate FAILED OPEN for an unknown kind)');
});

test('(f) canRead: an OPEN room\'s edit is served to a church member, not to an anonymous reader', async () => {
  const line = chat(A, OPEN, 'open words'); await must(pubAs(A, line), 'A posting');
  const ed = edit(A, OPEN, line.id, 'open words v2'); await must(pubAs(A, ed), 'A editing');
  await sleep(300);
  const f = { kinds: [KIND_EDIT], '#t': [OPEN] };
  assert.ok((await readAs(N, f)).some(e => e.id === ed.id), 'CONTROL: a church member was not served an open room\'s edit');
  assert.ok(!(await readAs(null, f)).some(e => e.id === ed.id), 'an anonymous reader was served an open room\'s edit');
});

// ---- #8 the minor gate: a DM edit is an ordinary DM, and meets the DM gates ---------------------------------
const wrap = (to, text) => finalizeEvent({ kind: 1059, created_at: now() - 5, content: text, tags: [['p', to.pub]] }, generateSecretKey());
const k4 = (who, to, text, cid) => finalizeEvent({ kind: 4, created_at: now(), content: text, tags: [['p', to.pub], ['cid', cid || 'c'.repeat(64)]] }, who.sk);
test('(g) #8 a young person\'s DM EDIT cannot enter a gift wrap, and its kind-4 leg to an uncleared adult is refused; the adult pair control passes', async () => {
  assert.equal((await pubAs(A, wrap(B, 'adult edit, wrapped'))).ok, true, 'CONTROL: an adult pair\'s edit wrap was refused');
  assert.equal((await pubAs(A, k4(A, B, 'adult edit, kind-4'))).ok, true, 'CONTROL: an adult pair\'s edit kind-4 was refused');
  assert.notEqual((await pubAs(M, wrap(A, 'minor edit, wrapped'))).ok, true, 'A MINOR\'S EDIT ENTERED GIFT-WRAP (bypassing the kind-4 safeguarding read gate)');
  assert.notEqual((await pubAs(M, k4(M, AD, 'minor edit to an uncleared adult'))).ok, true, 'a minor\'s edit kind-4 reached an UNCLEARED adult');
  assert.notEqual((await pubAs(AD, k4(AD, M, 'uncleared adult edit to a minor'))).ok, true, 'an uncleared adult\'s edit kind-4 reached a minor');
});
