// A PLANNING DOCUMENT IS DECLARED, AND ONLY THE CHURCH OR A CONTENT STEWARD CAN WRITE ONE.
//   Run: node --test scripts/a-planning-document-is-declared-and-steward-written.test.mjs
//
// d=trinityone/planning:<id>. Declared in the registry (scripts/trinity-doc-types.mjs) and given its place in
// accept()'s church-authored content branch. Proven against a real gateway: a member is refused, the church key
// and a content steward are admitted (with or without a group), a finance-only steward is refused, and a group
// tag that belongs to ANOTHER church is refused — a steward of A cannot park a document in B's group.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { DOC_TYPES, D } from './trinity-doc-types.mjs';
import { requireFreePort } from './test-ports.mjs';

const PORT = 9472;
const WS_URL = `ws://127.0.0.1:${PORT}/relay`;
const NET = 'trinityone';
const PLANNING_D = 'trinityone/planning:', MEMBER_D = 'trinityone/member:', GROUP_D = 'trinityone/group:', STEWARDS_D = 'trinityone/stewards:';
const now = () => Math.floor(Date.now() / 1000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const K = () => { const sk = generateSecretKey(); return { sk, pub: getPublicKey(sk) }; };
const grace = K(), stmarks = K();
const ap = grace.pub, bp = stmarks.pub;
const ann = K(), sam = K(), fin = K(), bob = K();   // member of A; content steward of A; finance steward of A; content steward of B
const A_GROUP = ap.slice(0, 16) + '-room', B_GROUP = bp.slice(0, 16) + '-room';

let relay, dataDir, pub;
async function waitReady(ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const r = await fetch(`http://127.0.0.1:${PORT}/status`); if (r.ok) return; } catch {} await sleep(150); } throw new Error('relay not ready'); }
const connect = () => new Promise((res, rej) => { const ws = new WebSocket(WS_URL); ws.on('open', () => res(ws)); ws.on('error', rej); });
const publish = (ws, evt) => new Promise((res) => { const on = d => { const m = JSON.parse(d); if (m[0] === 'OK' && m[1] === evt.id) { ws.off('message', on); res([m[2], m[3] || '']); } }; ws.on('message', on); ws.send(JSON.stringify(['EVENT', evt])); });
const doc = (who, d, content, tags = []) => finalizeEvent({ kind: 30078, created_at: now(), tags: [['d', d], ['t', NET], ...tags], content: JSON.stringify(content) }, who.sk);
// exactly the shape publishPlanningDoc signs: the d-tag, ['t', NET], ['t', groupId] only when scoped, and a steward's ['church', cp] (feChurch)
const plan = (who, id, groupId, churchTag) => doc(who, PLANNING_D + id, { e: 'sealed' }, [...(groupId ? [['t', groupId]] : []), ...(churchTag ? [['church', churchTag]] : [])]);

before(async () => {
  await requireFreePort(PORT, 'a-planning-document-is-declared-and-steward-written.test.mjs');
  dataDir = mkdtempSync(join(tmpdir(), 'trin-plan-write-'));
  relay = spawn(process.execPath, ['scripts/gateway.mjs', String(PORT)],
    { cwd: new URL('..', import.meta.url).pathname,
      env: { ...process.env, TRINITY_DATA_DIR: dataDir, CHURCH_NPUB: npubEncode(ap) + ',' + npubEncode(bp), RELAY_MAX_EVENTS: '5000' },
      stdio: 'ignore' });
  await waitReady();
  pub = await connect();
  for (const who of [ann, sam, fin]) assert.equal((await publish(pub, doc(who, MEMBER_D + ap, { joined: now() })))[0], true, 'joined A');
  assert.equal((await publish(pub, doc(grace, STEWARDS_D + ap, { pubkeys: [sam.pub, fin.pub], caps: { [sam.pub]: ['content'], [fin.pub]: ['finance'] } })))[0], true);
  assert.equal((await publish(pub, doc(stmarks, STEWARDS_D + bp, { pubkeys: [bob.pub], caps: { [bob.pub]: ['content'] } })))[0], true);
  await sleep(150);
  assert.equal((await publish(pub, doc(grace, GROUP_D + A_GROUP, { name: 'A room', kind: 'open' })))[0], true);
  assert.equal((await publish(pub, doc(stmarks, GROUP_D + B_GROUP, { name: 'B room', kind: 'open' })))[0], true);
  await sleep(250);
});
after(async () => { try { pub && pub.close(); } catch {} try { relay && relay.kill('SIGKILL'); } catch {} await sleep(200); try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

test('the planning type is declared: steward-written, member-read, scoped by tag, and exported as D.PLANNING', () => {
  assert.deepEqual({ write: DOC_TYPES['trinityone/planning:'].write, read: DOC_TYPES['trinityone/planning:'].read, scope: DOC_TYPES['trinityone/planning:'].scope },
    { write: 'steward', read: 'members', scope: 'tag' });
  assert.equal(D.PLANNING, PLANNING_D);
});

test('a MEMBER cannot publish a planning document, in a group or out of one', async () => {
  const a = await publish(pub, plan(ann, 'm1', A_GROUP));
  const b = await publish(pub, plan(ann, 'm2', ''));
  assert.equal(a[0], false, 'a member published a planning document into a group');
  assert.equal(b[0], false, 'a member published a steward-only note');
});

test('the CHURCH KEY is admitted, with a group and without one', async () => {
  assert.equal((await publish(pub, plan(grace, 'c1', A_GROUP)))[0], true);
  assert.equal((await publish(pub, plan(grace, 'c2', '')))[0], true);
});

test('a CONTENT steward of the named church is admitted, with a group and without one', async () => {
  const a = await publish(pub, plan(sam, 's1', A_GROUP, ap));
  const b = await publish(pub, plan(sam, 's2', '', ap));
  assert.equal(a[0], true, 'a content steward was refused: ' + a[1]);
  assert.equal(b[0], true, 'a content steward was refused a steward-only note: ' + b[1]);
});

test('a FINANCE-ONLY steward is refused', async () => {
  assert.equal((await publish(pub, plan(fin, 'f1', A_GROUP, ap)))[0], false, 'a finance-only steward published a planning document');
});

test('a steward who names NO church is refused', async () => {
  assert.equal((await publish(pub, plan(sam, 'n1', A_GROUP, '')))[0], false);
});

test('a group tag that belongs to ANOTHER church is refused — for a steward and for a church key', async () => {
  const viaSteward = await publish(pub, plan(sam, 'x1', B_GROUP, ap));
  const viaChurch = await publish(pub, plan(grace, 'x2', B_GROUP));
  const control = await publish(pub, plan(stmarks, 'x3', B_GROUP));
  assert.equal(control[0], true, 're-anchor: church B could not tag its own group, so the two refusals prove nothing: ' + control[1]);
  assert.equal(viaSteward[0], false, 'a steward of A parked a document in B’s group');
  assert.equal(viaChurch[0], false, 'church A parked a document in B’s group');
});

test('a steward of ANOTHER church naming ITS OWN church cannot write into A’s group', async () => {
  assert.equal((await publish(pub, plan(bob, 'y1', A_GROUP, bp)))[0], false, 'a steward of B wrote into A’s group');
});
