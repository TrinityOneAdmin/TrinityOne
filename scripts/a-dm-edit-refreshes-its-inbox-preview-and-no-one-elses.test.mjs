// EDITING A DM REFRESHES ITS MESSAGES-LIST PREVIEW IN PLACE — without reordering the conversation, lighting the
// unread dot, or letting a PEER rewrite your own "You:" preview.
//   Run: node --test scripts/a-dm-edit-refreshes-its-inbox-preview-and-no-one-elses.test.mjs
//
// DEVICE/WEB 2026-12-08 (owner): the open thread folded a DM edit correctly, but the Messages-list PREVIEW card kept
// the pre-edit text. subscribeDMs dropped edits entirely (no row, no preview, no lastTs). The fix refreshes the preview
// of the EDITED message only, keyed by its cid, with the same author-match forgery guard subscribeThread.editFor has.
//
// POINT OF USE (CLAUDE.md rule 1): the REAL subscribeDMs is lifted from the shipped vendor/fellowship.js and RUN; we
// capture pool.subscribeMany's onevent and feed it real kind-4 DM legs whose bodies are built by the REAL _dmWrap and
// read by the REAL _dmUnwrap. Delete applyEditToPreview (or its author guard) and the matching assertion fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';

const BUNDLE = readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');
function lift(src, scope) {
  const proxy = new Proxy(scope, { has: (t, k) => (k in t) || !(k in globalThis), get: (t, k) => { if (k in t) return t[k]; if (k === Symbol.unscopables) return undefined; throw new ReferenceError('needs a stub for ' + String(k)); }, set: (t, k, v) => { t[k] = v; return true; } });
  return new Function('scope', `with (scope) { return ${src}; }`)(proxy);
}
const fnSrc = (anchor, name) => { const b = fnBody(BUNDLE, anchor, name); return '(' + (/^(async )?function\b/.test(b) ? b : b.replace(/^(async )?/, (m) => m + 'function ')) + ')'; };

const _dmWrap = lift(fnSrc('_dmWrap(text, replyTo, meta) {', '_dmWrap'), {});
const _dmUnwrap = lift(fnSrc('_dmUnwrap(body) {', '_dmUnwrap'), {});

const ME = 'me', flush = () => new Promise((r) => setImmediate(r));

// Lift the REAL subscribeDMs with every module dep stubbed. _dmDecrypt is identity (content IS the plaintext body),
// so the kind-4 path runs the real _dmUnwrap over real _dmWrap output. _coalesce flushes synchronously.
function inbox() {
  const cap = {};
  const scope = {
    pub: ME,
    sk: new Uint8Array(32),
    pool: { subscribeMany: (relays, filters, h) => { cap.onevent = h.onevent; return { close() {} }; } },
    _coalesce: (fn) => { const g = () => fn(); g.cancel = () => {}; return g; },
    _wrapSenderAllowed: async () => true,
    _dmDeletedHas: () => false,
    _dmDecrypt: (_sk, _peer, content) => content,
    dmReadRelays: () => ['wss://r'],
    window: { Fellowship: { _dmUnwrap, _dmWrap, _dmSeen: () => {}, _unwrapDM: () => null } },
  };
  const subscribeDMs = lift(fnSrc('subscribeDMs(onConvos) {', 'subscribeDMs'), scope);
  let rows = [];
  const unsub = subscribeDMs((r) => { rows = r; });
  // a cleartext kind-4 DM leg: author `from`, carrying the correlation cid, body built by the real _dmWrap
  const feed = ({ from, cid, pto, text, editOf }) => cap.onevent({ kind: 4, pubkey: from, created_at: cidTs(cid), tags: [['p', pto], ['cid', cid]], content: _dmWrap(text, null, editOf ? { editOf } : undefined) });
  return { feed, rows: () => rows, unsub };
}
// deterministic created_at per cid so edits (sent later) are newer than the message they name
const TS = { X: 1000, Y: 1100, Z: 1200, W: 1300 };
const cidTs = (c) => TS[c] || 1000;

test('a peer edit of their own latest message refreshes its preview in place, and does NOT bump lastTs', async () => {
  const ib = inbox();
  await ib.feed(PEERMSG());             // peer -> me: "How r ya" (cid X)
  await flush();
  let row = ib.rows().find((r) => r.peer === PEER);
  assert.equal(row.preview, 'How r ya', 'control: the original preview');
  const ts0 = row.lastTs;
  await ib.feed(PEEREDIT());            // peer edits X -> "How are you?" (cid Y, ed:X)
  await flush();
  row = ib.rows().find((r) => r.peer === PEER);
  assert.equal(row.preview, 'How are you?', 'the preview did not refresh to the edited text');
  assert.equal(row.lastTs, ts0, 'the edit bumped lastTs — it would reorder the list / light the unread dot');
});

test('an edit that arrives BEFORE its message still shows the edited text', async () => {
  const ib = inbox();
  await ib.feed(PEEREDIT());            // edit first
  await ib.feed(PEERMSG());             // then the original
  await flush();
  const row = ib.rows().find((r) => r.peer === PEER);
  assert.equal(row.preview, 'How are you?', 'a stashed edit was not applied when its message arrived');
});

test('a PEER cannot rewrite YOUR "You:" preview with a forged edit of your message', async () => {
  const ib = inbox();
  await ib.feed({ from: ME, cid: 'Z', pto: PEER2, text: 'secret' });        // me -> peer2: "You: secret" (cid Z)
  await flush();
  let row = ib.rows().find((r) => r.peer === PEER2);
  assert.equal(row.preview, 'You: secret', 'control: my own message previews with the You: prefix');
  await ib.feed({ from: PEER2, cid: 'W', pto: ME, text: 'HACKED', editOf: 'Z' });   // peer2 forges an edit of MY message Z
  await flush();
  row = ib.rows().find((r) => r.peer === PEER2);
  assert.equal(row.preview, 'You: secret', 'a FORGED peer edit rewrote the viewer\'s own preview');
});

const PEER = 'peer', PEER2 = 'peer2';
function PEERMSG() { return { from: PEER, cid: 'X', pto: ME, text: 'How r ya' }; }
function PEEREDIT() { return { from: PEER, cid: 'Y', pto: ME, text: 'How are you?', editOf: 'X' }; }
