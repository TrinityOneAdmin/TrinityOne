// A PLANNING DOCUMENT IS READ ONLY BY ITS GROUP.
//   Run: node --test scripts/a-planning-document-is-read-only-by-its-group.test.mjs
//
// A planning document (kind 30078, d=trinityone/planning:<id>) may carry a group tag. The relay cannot open the
// sealed body, so the TAG is all a gate can stand on. This proves the relay serves it to exactly the people who
// could read a chat line in that group — it calls the SAME function (groupReadOk) the kind-1 gate calls — and
// to nobody at all when there is no group (a steward-only note).
//
// Also the regression net for the refactor that extracted groupReadOk from canRead's kind-1 branch: the chat
// gate is exercised here too, against the same real relay.
//
// A real scripts/gateway.mjs on its own port and data dir, real WebSockets, real NIP-42 auth. Content is plain
// JSON: the relay serves bytes and never reads them. Model: an-adults-only-groups-event-is-not-served-to-a-child.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { requireFreePort } from './test-ports.mjs';

const PORT = 9471;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const NET = 'trinityone';
const PLANNING_D = 'trinityone/planning:', MEMBER_D = 'trinityone/member:', GROUP_D = 'trinityone/group:';
const ROSTER_D = 'trinityone/roster:', MINORS_D = 'trinityone/minors:', STEWARDS_D = 'trinityone/stewards:';
const now = () => Math.floor(Date.now() / 1000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const K = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };

const grace = K(), stmarks = K();           // church A, and a co-tenant church B
const ap = grace.pub, bp = stmarks.pub;
const ann = K();   // ordinary adult member of A
const ted = K();   // adult member of A, on the team roster
const inv = K();   // adult member of A, named in the invite-only group
const mia = K();   // a child of A
const sam = K();   // content steward of A
const fin = K();   // finance-only steward of A
const ben = K();   // member of church B only
const gid = (tail) => ap.slice(0, 16) + '-' + tail;
const G_OPEN = gid('open'), G_SAFE = gid('safe'), G_INVITE = gid('invite'), G_TEAM = gid('team'), G_GONE = gid('gone');
const G_ORPHAN = 'homegroupthursday';   // no definition on this relay and its id names nobody

let relay, dataDir, pub;
async function waitReady(ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const r = await fetch(`http://127.0.0.1:${PORT}/status`); if (r.ok) return; } catch {} await sleep(150); } throw new Error('relay not ready'); }
const connect = () => new Promise((res, rej) => { const ws = new WebSocket(WS_URL); ws.on('open', () => res(ws)); ws.on('error', rej); });
const publish = (ws, evt) => new Promise((res) => { const on = d => { const m = JSON.parse(d); if (m[0] === 'OK' && m[1] === evt.id) { ws.off('message', on); res([m[2], m[3] || '']); } }; ws.on('message', on); ws.send(JSON.stringify(['EVENT', evt])); });
const doc = (who, d, content, tags = [], at = 0) => finalizeEvent({ kind: 30078, created_at: at || now(), tags: [['d', d], ['t', NET], ...tags], content: JSON.stringify(content) }, who.sk);
const planDoc = (who, id, body, groupId, at = 0, extra = []) => doc(who, PLANNING_D + id, body, [...(groupId ? [['t', groupId]] : []), ...extra], at);
const tombstone = (who, id, extra = []) => finalizeEvent({ kind: 30078, created_at: now(), tags: [['d', PLANNING_D + id], ['t', NET], ['deleted', '1'], ...extra], content: '' }, who.sk);
const chatLine = (who, g, text) => finalizeEvent({ kind: 1, created_at: now(), tags: [['t', NET], ['t', g], ['p', ap]], content: text }, who.sk);

function reqCollect(ws, subId, filter, authSk, window = 700) {
  return new Promise((resolve) => {
    const events = [];
    const on = (d) => { const m = JSON.parse(d);
      if (m[0] === 'EVENT' && m[1] === subId) events.push(m[2]);
      else if (m[0] === 'AUTH' && authSk) ws.send(JSON.stringify(['AUTH', finalizeEvent({ kind: 22242, created_at: now(), tags: [['relay', WS_URL], ['challenge', m[1]]], content: '' }, authSk)])); };
    ws.on('message', on); ws.send(JSON.stringify(['REQ', subId, filter]));
    setTimeout(() => { ws.off('message', on); try { ws.send(JSON.stringify(['CLOSE', subId])); } catch {} resolve(events); }, window);
  });
}
let _sub = 0;
const IDS = ['popen', 'psafe', 'pinvite', 'pteam', 'pgone', 'porphan', 'pnogroup'];
// the TITLES of the planning documents this person is served
async function planningOf(who, ids = IDS) {
  const ws = await connect();
  const evs = await reqCollect(ws, 'p' + (++_sub), { kinds: [30078], '#d': ids.map(i => PLANNING_D + i) }, who && who.sk);
  ws.close();
  const out = new Set();
  for (const e of evs) { try { const c = JSON.parse(e.content || '{}'); if (c.title) out.add(c.title); } catch {} }
  return out;
}
async function chatOf(who, g) {
  const ws = await connect();
  const evs = await reqCollect(ws, 'c' + (++_sub), { kinds: [1], '#t': [g] }, who && who.sk);
  ws.close();
  return evs.map(e => e.content);
}

before(async () => {
  await requireFreePort(PORT, 'a-planning-document-is-read-only-by-its-group.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-plan-read-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)],
    { cwd: new URL('..', import.meta.url).pathname,
      env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(ap) + ',' + npubEncode(bp), RELAY_MAX_EVENTS: '5000' },
      stdio: 'ignore' });
  await waitReady();
  pub = await connect();
  for (const who of [ann, ted, inv, mia, sam]) assert.equal((await publish(pub, doc(who, MEMBER_D + ap, { joined: now() })))[0], true, 'joined A');
  assert.equal((await publish(pub, doc(ben, MEMBER_D + bp, { joined: now() })))[0], true, 'Ben joins B');
  assert.equal((await publish(pub, doc(grace, STEWARDS_D + ap, { pubkeys: [sam.pub, fin.pub], caps: { [sam.pub]: ['content'], [fin.pub]: ['finance'] } })))[0], true, 'steward roster');
  await sleep(150);
  const g = (id, name, extra = {}, at = 0) => publish(pub, doc(grace, GROUP_D + id, { name, kind: 'open', ...extra }, [], at));
  assert.equal((await g(G_OPEN, 'Open adults room'))[0], true);
  assert.equal((await g(G_SAFE, 'Youth', { childsafe: true }))[0], true);
  assert.equal((await g(G_INVITE, 'Leaders', { visibility: 'invite', members: [inv.pub] }))[0], true);
  assert.equal((await g(G_TEAM, 'Welcome team', { kind: 'team' }))[0], true);
  assert.equal((await publish(pub, doc(grace, ROSTER_D + G_TEAM, { pubs: [ted.pub] })))[0], true, 'team roster');
  assert.equal((await g(G_GONE, 'Soon gone', {}, now() - 60))[0], true);
  await sleep(200);
  // removing a group: a tombstone at the same address (what removeGroup publishes)
  const tomb = finalizeEvent({ kind: 30078, created_at: now(), tags: [['d', GROUP_D + G_GONE], ['t', NET], ['deleted', '1']], content: '' }, grace.sk);
  assert.equal((await publish(pub, tomb))[0], true, 'group tombstone');
  assert.equal((await publish(pub, doc(grace, MINORS_D + ap, { pubkeys: [mia.pub] })))[0], true, 'minors list');
  await sleep(300);
  const P = async (id, title, groupId) => { const r = await publish(pub, planDoc(grace, id, { title, text: 'x' }, groupId)); assert.equal(r[0], true, 'church publishes ' + id + ': ' + r[1]); };
  await P('popen', 'Open plan', G_OPEN);
  await P('psafe', 'Youth plan', G_SAFE);
  await P('pinvite', 'Leaders plan', G_INVITE);
  await P('pteam', 'Team plan', G_TEAM);
  await P('pgone', 'Gone plan', G_GONE);
  await P('porphan', 'Orphan plan', G_ORPHAN);
  await P('pnogroup', 'Stewards-only note', '');
  await sleep(300);
});
after(async () => { try { pub && pub.close(); } catch {} try { relay && relay.kill('SIGKILL'); } catch {} await sleep(200); try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

test('CONTROL: the church key is served every planning document — the premise, not the fix', async () => {
  const s = await planningOf(grace);
  for (const t of ['Open plan', 'Youth plan', 'Leaders plan', 'Team plan', 'Gone plan', 'Orphan plan', 'Stewards-only note']) assert.equal(s.has(t), true, 're-anchor: the church lost "' + t + '" so nothing below is a real test');
});

test('an OPEN group’s planning document is read by any ordinary member', async () => {
  assert.equal((await planningOf(ann)).has('Open plan'), true);
});

test('an INVITE-ONLY group’s planning document is refused to a member who is not in the group, served to one who is', async () => {
  assert.equal((await planningOf(ann)).has('Leaders plan'), false, 'an outsider read an invite-only group’s planning document');
  assert.equal((await planningOf(inv)).has('Leaders plan'), true, 're-anchor: the invited member could not read it either');
});

test('a TEAM group’s planning document is read by the roster only', async () => {
  assert.equal((await planningOf(ann)).has('Team plan'), false, 'a non-team member read the team’s planning document');
  assert.equal((await planningOf(ted)).has('Team plan'), true, 're-anchor: a rostered member could not read it');
});

test('a CHILD is refused a planning document in a non-child-safe group, and served one in a child-safe group', async () => {
  const s = await planningOf(mia);
  assert.equal(s.has('Open plan'), false, 'a child read an adults-only group’s planning document');
  assert.equal(s.has('Youth plan'), true, 'the child-safe group’s planning document no longer reaches the child');
  assert.equal((await planningOf(ann)).has('Youth plan'), true, 're-anchor: an adult could not read it');
});

test('a DELETED group’s planning document is served to the church and a content steward only', async () => {
  assert.equal((await planningOf(ann)).has('Gone plan'), false, 'a member read a deleted group’s planning document');
  assert.equal((await planningOf(sam)).has('Gone plan'), true, 'a content steward lost it');
  assert.equal((await planningOf(grace)).has('Gone plan'), true, 'the church lost it');
});

test('an UNRESOLVABLE group fails closed: nobody but the church and a content steward', async () => {
  assert.equal((await planningOf(ann)).has('Orphan plan'), false);
  assert.equal((await planningOf(sam)).has('Orphan plan'), true);
});

test('a NO-GROUP document (a steward-only note) is served to the church and a content steward, to nobody else', async () => {
  assert.equal((await planningOf(grace)).has('Stewards-only note'), true);
  assert.equal((await planningOf(sam)).has('Stewards-only note'), true);
  assert.equal((await planningOf(ann)).has('Stewards-only note'), false, 'an ordinary member read a steward-only note');
  assert.equal((await planningOf(mia)).has('Stewards-only note'), false);
  assert.equal((await planningOf(ben)).has('Stewards-only note'), false);
  assert.equal((await planningOf(null)).has('Stewards-only note'), false);
});

test('a FINANCE-ONLY steward (not a member) gets the group gate, never the steward-only note or a private group’s document', async () => {
  const s = await planningOf(fin);
  for (const t of ['Stewards-only note', 'Leaders plan', 'Team plan', 'Gone plan', 'Orphan plan'])
    assert.equal(s.has(t), false, 'a finance-only steward was served "' + t + '" — content is the capability, not any steward');
});

test('a member of the OTHER church and an anonymous reader are served nothing', async () => {
  assert.equal((await planningOf(ben)).size, 0);
  assert.equal((await planningOf(null)).size, 0);
});

test('a TOMBSTONE is served ungated, so a stale card is dropped on every phone', async () => {
  const ws = await connect();
  const _r = await publish(ws, planDoc(grace, 'ptomb', { title: 'Soon deleted', text: 'x' }, G_INVITE, now() - 60));
  assert.equal(_r[0], true, _r[1]);
  await sleep(200);
  const t = await publish(ws, tombstone(grace, 'ptomb'));
  assert.equal(t[0], true, 'tombstone refused: ' + t[1]);
  ws.close();
  await sleep(250);
  const w2 = await connect();
  const evs = await reqCollect(w2, 'tomb', { kinds: [30078], '#d': [PLANNING_D + 'ptomb'] }, ann.sk);
  w2.close();
  assert.equal(evs.length >= 1, true, 'the deletion never reached an outsider to the group');
  assert.equal(evs.every(e => !e.content), true);
});

test('REGRESSION NET — the kind-1 chat gate is unchanged by the groupReadOk extraction', async () => {
  const w = await connect();
  assert.equal((await publish(w, chatLine(inv, G_INVITE, 'leaders only')))[0], true, 'the invited member posts');
  assert.equal((await publish(w, chatLine(ann, G_OPEN, 'hello open')))[0], true);
  assert.equal((await publish(w, chatLine(sam, G_SAFE, 'hello youth')))[0], true);
  w.close();
  await sleep(300);
  assert.deepEqual(await chatOf(ann, G_INVITE), [], 'an outsider read an invite-only room');
  assert.deepEqual(await chatOf(inv, G_INVITE), ['leaders only']);
  assert.deepEqual(await chatOf(ann, G_OPEN), ['hello open']);
  assert.deepEqual(await chatOf(mia, G_OPEN), [], 'a child read an adults-only room');
  assert.deepEqual(await chatOf(mia, G_SAFE), ['hello youth']);
  assert.deepEqual(await chatOf(null, G_OPEN), [], 'an anonymous reader read an open room');
  assert.deepEqual(await chatOf(ben, G_OPEN), [], 'a member of the other church read it');
});
