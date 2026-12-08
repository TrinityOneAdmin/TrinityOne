// Direct Mode background check — Commit 1 entry (bundled by build-bg.mjs into assets/directpush/bg-bundle.js).
// Runs in a WebView hosted by DirectPushWorker at https://localhost (the app's own origin). NO React, NO UI.
//
// Import order matters: fellowship.src.js is evaluated first and installs window.Fellowship; its init() waits on the
// TrinityIdentity stub that bg.html defined, and the native layer resolves it with the mnemonic it read from the
// Keystore. Nothing here publishes: the only frames this page sends are REQ / AUTH / CLOSE (see __dpWsStats).
import '../../../src/fellowship.src.js';
import { SimplePool } from 'nostr-tools/pool';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { privateKeyFromSeedWords } from 'nostr-tools/nip06';

// Build-time constant (build-bg.mjs --debug => true; default/release => false). esbuild folds `if (DP_DEBUG)` away, so a
// release bundle contains none of the debug switches or verbose reporting below.
// (DP_DEBUG is an esbuild `define`, substituted textually, so `DP_DEBUG && x` is folded away in release.)
// Release reports ONLY the two terminal stages the worker needs; nothing else leaves the page (no pub, relays, frames).
const rep = (o) => { try { if (DP_DEBUG || o.stage === 'summary' || o.stage === 'fatal') window.__dpRep(o); } catch (e) {} };
const DM_KIND = 4, GROUP_KIND = 1, WRAP_KIND = 1059;   // DMs are #p-tagged to the member; group chat is #t-tagged to the group id (Deliverable 1)
const SINCE_SLOP = 3 * 86400;            // fellowship's own overlap (SINCE_SLOP); kept equal, see summary
const lsJson = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };

// ---- pure helpers (kept free of window/localStorage so they can be lifted and run by tests) ----
// The room-visibility rule, mirrored from app/screens-chat.jsx `churchGroups`. FAILS CLOSED: anything not clearly visible is out.
function visibleGroupIds(raw, myPub, minor) {
  if (!Array.isArray(raw)) return [];
  const me = String(myPub || '').toLowerCase();
  const out = new Set();
  for (const g of raw) {
    if (!g || typeof g.id !== 'string' || !g.id) continue;
    if (g.visibility === 'invite' && !(Array.isArray(g.members) && me && g.members.some((m) => String(m || '').toLowerCase() === me))) continue;
    if (minor && g.childsafe !== true) continue;
    out.add(g.id);
  }
  return [...out];
}
// OPT-IN GATE (Deliverable 2). The member's choice lives in the app's own localStorage (same origin as this page) under
// DP_OPTIN_KEY, written by NotifSettingsScreen in app/screens-extras.jsx. Anything but the exact string '1' is OFF
// (absent = default OFF; a read that throws = OFF). Fails closed.
const DP_OPTIN_KEY = 'trinityone.directpush.optin';
function directPushOptedIn(raw) { return raw === '1'; }
const readOptIn = () => { try { return localStorage.getItem(DP_OPTIN_KEY); } catch (e) { return null; } };
// WIDGET COUNT DECISION (Deliverable 3). What the worker does to the home-screen widget's bare "N new messages" count
// after this run: set it (a real count > 0), clear it (a REAL zero, or the reader is not allowed to run: opted out, wrong
// identity, no church), or keep what is there (the run could not tell: no answer, auth/clock trouble, no admitted
// relays, a fatal error — "NO-ANSWER" is not a zero and must not blank a true count). Pure; the worker applies it.
function widgetCountAction(verdict, n) {
  const v = String(verdict || '');
  const k = Math.floor(Number(n));
  if (v === 'new-events' && k > 0) return { op: 'set', n: k };
  if (v === 'genuinely-0-new' || v === 'not-opted-in' || v === 'identity-mismatch' || v === 'no-church') return { op: 'clear' };
  return { op: 'keep' };
}
// AUTH OUTCOME (pre-merge audit 2026-11-23, B4). A relay that challenged us and then REFUSED our AUTH (OK false --
// e.g. our clock beyond its limit) still flushes its held EOSE after a grace (gateway.mjs EOSE_AUTH_GRACE_MS), so a
// run can end 'eose+auth-grace' with zero events while the gated content was never actually open to us. That must
// never read as a real zero. nostr-tools hands the AUTH's OK result to NO callback this reader is given -- the
// automatic path (AbstractRelay._onmessage 'AUTH' -> relay.auth(onauth)) swallows the promise -- but the relay
// object the pool keeps exposes it honestly: relay.authPromise settles on the relay's OK frame for OUR signed AUTH
// event (OK true -> resolved; OK false -> rejected; nostr-tools' own publishTimeout also rejects it, and a run that
// ends before any of that leaves it pending). Called from inside the signer, where authPromise is not yet assigned
// (relay.auth() is still in its synchronous half); one microtask later it is. Anything this cannot see stays
// 'sent' = unconfirmed, and an unconfirmed AUTH keeps the widget -- the failure direction is always KEEP.
function watchAuthOutcome(pool, outcomes, url) {
  if (!outcomes[url]) outcomes[url] = 'sent';
  Promise.resolve().then(() => {
    try {
      const r = pool && pool.relays && typeof pool.relays.get === 'function' ? pool.relays.get(url) : null;
      const p = r && r.authPromise;
      if (p && typeof p.then === 'function') p.then(() => { outcomes[url] = 'ok'; }, () => { outcomes[url] = 'refused'; });
    } catch (e) {}
  });
}
// THE VERDICT (B4). A zero only counts as REAL when the gated reads were really open to us: no relay refused our
// AUTH, and, if any relay challenged us, at least one confirmed it OK=true. A run with no challenge at all (an
// ungated/open relay set) is still a legitimate zero -- real zeros MUST keep clearing, that is the widget's
// staleness design. Anything else returns a verdict widgetCountAction does not know, which is a KEEP (no set, no
// clear, and the worker does not cancel the posted notification). Pure; lifted and run by tests.
function readerVerdict(fetched, newer, endedBy, authProblem, skewBad, authOutcomes) {
  const o = authOutcomes || {};
  let challenged = false, refused = false, confirmed = false;
  for (const u in o) { challenged = true; if (o[u] === 'refused') refused = true; if (o[u] === 'ok') confirmed = true; }
  if (fetched === 0 && (authProblem || skewBad)) return 'AUTH-FAILED-OR-CLOCK-SKEW (count is NOT a real zero)';
  if (fetched === 0 && endedBy !== 'eose' && endedBy !== 'eose+auth-grace') return 'NO-ANSWER (' + endedBy + ') (count is NOT a real zero)';
  if (newer > 0) return 'new-events';
  if (refused || (challenged && !confirmed)) return 'auth-unconfirmed (count is NOT a real zero)';
  return 'genuinely-0-new';
}
// THE READER'S CURSOR (B6, part 1c). The newest message-time the FOREGROUND app has persisted, across the two
// hub records AND the DM-seen marker: kind-4 DMs advance neither hub cursor (the docs hub ingests only kind
// 30078, the members hub kind 1 + member docs), so without the third record the reader re-counted — and
// re-posted — DMs the app already holds, for ever. fellowship.src.js writes trinityone.dmseen.<cp> at its DM
// ingest chokepoints; this page still only READS it. Pure; lifted and run by tests (T4).
function readerCursor(docs, mems, dmseen) {
  return Math.max((docs && docs.since) || 0, (mems && mems.since) || 0, (dmseen && dmseen.since) || 0);
}
const isBlockDoc = (e, cp, d) => !!e && e.kind === 30078 && e.pubkey === cp && ((e.tags || []).find((t) => t[0] === 'd') || [])[1] === d;
// null => unparseable doc (caller fails closed); empty Set => no blocklist / nobody blocked.
function parseBlocked(doc) {
  const out = new Set();
  if (!doc) return out;
  try {
    const o = JSON.parse(doc.content || '{}');
    for (const p of (Array.isArray(o.pubkeys) ? o.pubkeys : [])) out.add(String(p || '').toLowerCase());
    return out;
  } catch (e) { return null; }
}
// WHICH COLLECTED EVENTS COUNT (NIP-17, §3b). Pure; lifted and run by tests. `unwrap(wrapEvent)` is Fellowship._unwrapDM (it
// returns { rumor, seal } or null, and has already verified the seal signature and the seal<->rumor identity binding).
//   * A kind-1059 hides its sender from the relay, so the relay's read gate CANNOT apply a block to it. The block is applied
//     HERE, to the sender recovered from the seal. An undecryptable / forged / malformed wrap is dropped (it is not ours).
//   * Wraps that are not an incoming MESSAGE are dropped: my own self-copy (sender == me), a wrapped reaction (rumor kind 7).
//   * A wrap is re-expressed as the message it carries: pubkey = the REAL sender, created_at = the RUMOR's time (the wrap's own
//     time is randomised up to two days back, so it must never be compared with the cursor), cid = the rumor id.
//   * ONE message arrives as a kind-4 (carrying ['cid', rumorId]) AND a 1059 (rumor id): they share sender:cid and count ONCE.
//     A kind-4 without a cid keys on its own id (an old client's message has no twin).
//   * `bl` null (blocklist doc unparseable) fails CLOSED: nothing counts. Same rule the kind-4 / group path always had.
//   * AN EDIT OF A SENT DM IS NOT A NEW MESSAGE (owner 2026-12-08: an edit must not wake or ping). It rides the same two legs as a
//     message, with `ed:<cid>` in the envelope. `edit` = { body(rumorContent) -> truthy when that envelope is an edit,
//     k4: Set of kind-4 event ids already found (by the async pre-pass in __dpStart) to carry an edit }. A wrap whose rumor is
//     an edit, and a kind-4 in that set, are dropped here — so neither leg counts, whichever of the two arrives. `edit` omitted =
//     nothing is treated as an edit (the old behaviour).
// Not done: delete tombstones. A message deleted before this run still wakes the phone (the foreground app drops it on open).
function selectCountable(events, bl, unwrap, me, edit) {
  const out = []; const keys = new Set();
  const stats = { droppedBlocked: 0, wrapsUndecryptable: 0, wrapsNotAMessage: 0, deduped: 0, edits: 0 };
  const myHex = String(me || '').toLowerCase();
  for (const e of events || []) {
    if (bl === null) { stats.droppedBlocked++; continue; }
    let item = e, cid = null;
    if (e.kind === WRAP_KIND) {
      let u = null; try { u = unwrap(e); } catch (x) { u = null; }
      if (!u || !u.rumor || !u.seal) { stats.wrapsUndecryptable++; continue; }
      const r = u.rumor;
      if (r.kind !== 14 || String(r.pubkey || '').toLowerCase() === myHex) { stats.wrapsNotAMessage++; continue; }
      if (edit && edit.body) { let isEd = false; try { isEd = !!edit.body(r.content); } catch (x) { isEd = false; } if (isEd) { stats.edits++; continue; } }   // an edit: never a notification
      cid = r.id;
      item = { id: e.id, kind: WRAP_KIND, pubkey: r.pubkey, created_at: r.created_at, tags: e.tags, cid };
    } else if (e.kind === DM_KIND) {
      if (edit && edit.k4 && edit.k4.has(e.id)) { stats.edits++; continue; }   // the kind-4 leg of an edit
      cid = ((e.tags || []).find((t) => t[0] === 'cid') || [])[1] || e.id;
    }
    if (bl.has(String(item.pubkey || '').toLowerCase())) { stats.droppedBlocked++; continue; }
    if (cid) { const k = String(item.pubkey || '').toLowerCase() + ':' + cid; if (keys.has(k)) { stats.deduped++; continue; } keys.add(k); }
    out.push(item);
  }
  return { evs: out, stats };
}
window.__dpStart = async function (mnemonic, opts) {
  opts = opts || {};
  try {
    // Not opted in: finish quietly BEFORE anything connects, authenticates or notifies (no Fellowship init, no sockets).
    if (!directPushOptedIn(readOptIn())) return finish({ verdict: 'not-opted-in', newSinceCursor: 0 });
    window.__dpSetMnemonic(mnemonic);
    const F = window.Fellowship;
    await F.ready;                                          // fellowship derived its own sk/pub from the injected mnemonic
    const sk = privateKeyFromSeedWords(mnemonic);           // the same derivation, for OUR signer (nip06)
    const pub = getPublicKey(sk);
    // The remember record's own `pub` must name the account this mnemonic derives; a record that does not match is never
    // used (fails closed for a remember record naming no owner). The plaintext source has no recorded owner to check.
    // (The app's 'trinityone.nostr.pub' marker is deliberately NOT used: identity.src.js documents it can be lost or stale.)
    const markerPub = (() => { try { return localStorage.getItem('trinityone.nostr.pub') || ''; } catch (e) { return ''; } })();
    if (DP_DEBUG) rep({ stage: 'idcheck', source: opts.source, recordPubMatches: opts.recordPub === pub, markerPubMatches: markerPub === pub });
    if (opts.source === 'remember' && opts.recordPub !== pub) return finish({ verdict: 'identity-mismatch', newSinceCursor: 0 });
    if (DP_DEBUG) rep({ stage: 'keyderive', pub, fellowshipPub: F.myPubkey, match: pub === F.myPubkey });

    // ---- GATE 2: boot to the admitted relay set ----
    // PREREQUISITE (audit F-F): churchPub must be set BEFORE relaysForChurch(); app.jsx:1344 does exactly this.
    const activeId = lsJson('trinityone.activeChurch', null);
    const followed = lsJson('trinityone.followedChurches', []) || [];
    const entry = followed.find((c) => c && c.id === activeId) || null;
    const np = (entry && entry.npub) || (typeof activeId === 'string' && activeId.indexOf('npub1') === 0 ? activeId : null);
    if (!np) { rep({ stage: 'gate2', ok: false, why: 'no active church in localStorage', activeId }); return finish({ verdict: 'no-church', newSinceCursor: 0 }); }
    const cp = F.setChurch(np);
    const rfc = window.__dpRelaysForChurch;                 // the EXISTING relaysForChurch(), exposed by the build plugin
    if (typeof rfc !== 'function') { rep({ stage: 'gate2', ok: false, why: 'relaysForChurch not reachable' }); return finish({ verdict: 'gate2-fail', newSinceCursor: 0 }); }
    let set = [], warm = true;
    set = rfc(cp) || [];
    if (!set.length) {                                      // cold proof cache: let the normal prover run, never widen
      warm = false;
      try { await F.proveRelays(F.relays); } catch (e) {}
      const t0 = Date.now();
      while (Date.now() - t0 < 15000 && !(set = rfc(cp) || []).length) await new Promise((r) => setTimeout(r, 500));
    }
    // Rule-10 self-check: every address must be one the app itself would use (candidate list, church boxes, shipped pool).
    const known = new Set([...(F.relays || []), ...(F.CANONICAL_RELAYS || [])]);
    const outside = set.filter((u) => !known.has(u));
    if (DP_DEBUG) rep({ stage: 'gate2', ok: set.length > 0, churchPub: cp, warmProofCache: warm, relays: set, notInAppCandidatesOrCanonical: outside });
    if (!set.length) return finish({ verdict: 'gate2-empty', newSinceCursor: 0 });

    // ---- GATE 3: NIP-42 auth + ONE since= REQ, counted ----
    const docs = lsJson('trinityone.docshub.' + cp, {});
    const mems = lsJson('trinityone.memhub.' + cp, {});
    const dmseen = lsJson('trinityone.dmseen.' + cp, {});               // the app-side DM-seen marker (B6)
    const cursor = readerCursor(docs, mems, dmseen);                    // READ only. We never write these (Phase 3).
    const since = DP_DEBUG && opts.since && opts.since > 0 ? opts.since : cursor;   // opts.since is a debug override (compiled out of release)
    const reqSince = Math.max(0, since - SINCE_SLOP);
    let skew = null; try { skew = await F.measureRelaySkew(); } catch (e) {}

    const pool = new SimplePool();
    const stats = { authSigned: 0, closed: [] };
    const authOutcomes = {};                                // url -> 'sent' | 'ok' | 'refused' (B4; see watchAuthOutcome)
    const sign = (url) => async (authEvent) => {
      if (!F.relayVerified(url)) throw new Error('nip42: relay not admitted');   // same refusal fellowship applies
      stats.authSigned++; watchAuthOutcome(pool, authOutcomes, url); return finalizeEvent(authEvent, sk);
    };
    pool.automaticallyAuth = sign;
    const seen = new Map();
    let blockDoc = null;

    // GROUP IDS = the rooms THIS member could actually open, never the church's full directory (audit L1/F4).
    // The app caches the church's group DIRECTORY (every group, unfiltered; screens-chat.jsx writes it from
    // subscribeChurchGroups) at localStorage 'trinityone.groups.<church npub>'. Room visibility is applied at RENDER time
    // in screens-chat.jsx (`churchGroups`), so we re-apply EXACTLY that rule here, and fail closed:
    //   1. invite-only room: only if my pubkey is in its member list;
    //   2. a young person sees only rooms the church marked `childsafe` (Fellowship.assumeMinor, which answers TRUE when
    //      it cannot ask or has not heard, and for a fail-closed `catch`) -- an adults-only room is never counted.
    // Group chat events carry #t=<group id> (NOT #p=member). Missing cache => DM-only (never the full directory).
    const rawGroups = lsJson('trinityone.groups.' + np, []);
    // !! SAFEGUARDING NOTE -- minor-detection here is BEST-EFFORT. assumeMinor() runs BEFORE the main authed REQ, so
    // !! Fellowship's _relayAuthedAt is still unset and it FAILS CLOSED to minor=true (fewer rooms counted, never more).
    // !! The RELAY is the real safeguarding authority: it refuses adults-only content to a known minor no matter what
    // !! this phone asks for. Do NOT move this after any gated/authed read without re-checking that fail-closed
    // !! behaviour. Pinned by scripts/the-background-notify-filter-counts-only-rooms-the-member-can-open.test.mjs.
    let minor = true;                                       // fail closed until the engine answers
    try { minor = !!(await F.assumeMinor(np)); } catch (e) { minor = true; }
    const groupIds = visibleGroupIds(rawGroups, pub, minor);
    const dirSize = Array.isArray(rawGroups) ? rawGroups.length : 0;
    const filters = [{ kinds: [DM_KIND], '#p': [pub], since: reqSince }, { kinds: [WRAP_KIND], '#p': [pub], since: reqSince }];   // + the gift-wrapped twin of a DM (NIP-17)
    if (groupIds.length) filters.push({ kinds: [GROUP_KIND], '#t': groupIds, since: reqSince });
    else rep({ stage: 'groups', ok: false, why: 'no visible groups (no cache, none for me, or all adults-only for a minor); DM-only', dirSize, minor });
    // BLOCKED SENDERS (audit L2): the church's own signed blocklist (kind 30078, author = church key, d = blocked:<cp>;
    // same document fellowship's _withoutBlocked reads). Read on the SAME admitted/authed REQ; its event is never counted.
    // A member may read it (the relay serves it to the church's members and to a blocked reader of their own entry).
    const BLOCKED_D = 'trinityone/blocked:' + cp;
    filters.push({ kinds: [30078], authors: [cp], '#d': [BLOCKED_D] });
    let KINDS = [DM_KIND, GROUP_KIND, WRAP_KIND];
    if (DP_DEBUG) {
      // debug-build aids only (adb --es debug); compiled out of release. The relay set is never touched.
      const dbg = opts.debug || {};
      if (Array.isArray(dbg.kinds)) KINDS = dbg.kinds;
      if (dbg.noP) { filters.length = 0; filters.push({ kinds: KINDS, limit: 5, since: reqSince }); }
      else if (dbg.pTarget === 'church') filters[0]['#p'] = [cp];
      // authProbe: a gated read that draws a NIP-42 challenge; its events are NEVER counted.
      if (dbg.authProbe) filters.push({ kinds: [30078], '#d': ['safetycheck:' + cp] });
      rep({ stage: 'req', debug: dbg, filters, cursor, sinceUsed: since, skew });
    }
    // Group events are only ours if p-tagged to this church (same check subscribeGroups applies) and not our own posts.
    const counts = (e) => {
      if (KINDS.indexOf(e.kind) < 0) return false;
      if (e.kind === GROUP_KIND && !(DP_DEBUG && opts.debug && opts.debug.noP)) {
        if (e.pubkey === pub) return false;
        if (!e.tags.some((t) => t[0] === 'p' && t[1] === cp)) return false;
        if (!e.tags.some((t) => t[0] === 't' && groupIds.indexOf(t[1]) >= 0)) return false;
      }
      return true;
    };
    await new Promise((resolve) => {
      let doneFlag = false;
      const fin = (why) => { if (doneFlag) return; doneFlag = true; try { sub.close(); } catch (e) {} try { pool.close(set); } catch (e) {} stats.endedBy = why; resolve(); };
      const sub = pool.subscribeMany(set, filters, {
        maxWait: 15000,
        // if a relay answers CLOSED "auth-required:": the AUTH event names the relay (tag 'relay'); sign only for an admitted one
        onauth: async (ev) => {
          const rt = (ev.tags || []).find((t) => t[0] === 'relay');
          const url = rt && rt[1];
          if (!url || set.indexOf(url) < 0 || !F.relayVerified(url)) throw new Error('nip42: relay not admitted');
          stats.authSigned++; watchAuthOutcome(pool, authOutcomes, url); return finalizeEvent(ev, sk);
        },
        onevent(e) {
          if (isBlockDoc(e, cp, BLOCKED_D)) { if (!blockDoc || (e.created_at || 0) > (blockDoc.created_at || 0)) blockDoc = e; return; }
          if (counts(e) && !seen.has(e.id)) seen.set(e.id, e);
        },
        // An EOSE that arrives while we have just signed an AUTH can precede the relay's post-auth replay of the gated
        // events; closing at once would count a false zero. Give a replay a short window, only when auth happened.
        oneose() { if (stats.authSigned > 0) setTimeout(() => fin('eose+auth-grace'), 4000); else fin('eose'); },
        onclose(reasons) { stats.closed = (reasons || []).map((r) => String(r).slice(0, 120)); if (!doneFlag && stats.closed.length) fin('closed'); },
      });
      setTimeout(() => fin('timeout-30s'), 30000);
    });
    // Drop anything authored by a blocked sender (DMs and group chat alike). The blocklist arrives in the same stream, in any
    // order, so it is applied AFTER collection. No doc at all = nobody blocked; a doc we cannot parse fails CLOSED (count nothing).
    const bl = parseBlocked(blockDoc);
    // An edit of a DM must not wake the phone: find the kind-4 legs that carry one (the wrap legs are recognised inside selectCountable).
    const k4Edits = new Set();
    for (const e of seen.values()) { if (e.kind === DM_KIND && e.pubkey !== pub) { try { if (F._dmEditOf && await F._dmEditOf(e)) k4Edits.add(e.id); } catch (x) {} } }
    const sel = selectCountable([...seen.values()], bl, (w) => F._unwrapDM(w), pub, { body: (c) => { try { return !!F._dmUnwrap(c).edit; } catch (x) { return false; } }, k4: k4Edits });
    const evs = sel.evs; const droppedBlocked = sel.stats.droppedBlocked;
    const newer = evs.filter((e) => e.created_at > since);
    const authProblem = stats.closed.some((r) => /auth|restricted|blocked/i.test(r));
    const skewBad = typeof skew === 'number' && Math.abs(skew) > 600;
    // B4: the whole ladder lives in readerVerdict (pure, tested). A refused or unconfirmed AUTH comes out as a
    // verdict widgetCountAction keeps on, so a false zero can no longer blank a true count or cancel its notification.
    const verdict = readerVerdict(evs.length, newer.length, stats.endedBy, authProblem, skewBad, authOutcomes);
    const byKind = {}; for (const e of newer) byKind[e.kind] = (byKind[e.kind] || 0) + 1;
    return finish({ verdict, newSinceCursor: newer.length, fetchedInWindow: evs.length, byKind, endedBy: stats.endedBy,
      authSigned: stats.authSigned, authOutcomes, closedReasons: stats.closed, skew, cursor, since, reqSince, groupIds: groupIds.length, dirSize, minor, blockDocSeen: !!blockDoc, blockedCount: bl ? bl.size : -1, droppedBlocked });
  } catch (e) {
    // NEVER echo secrets: release sends only the error class; debug sends a message/stack scrubbed of the mnemonic and any 64-hex key.
    let err = String(e && e.name || 'Error');
    if (DP_DEBUG) {
      let t = String(e && e.stack || e);
      for (const w of String(mnemonic).trim().split(/\s+/)) if (w.length > 2) t = t.split(w).join('[w]');
      err = t.replace(/[0-9a-fA-F]{64}/g, '[hex]');
    }
    rep({ stage: 'fatal', err });
  }
};

function finish(o) {
  const w = window.__dpWsStats || {};
  if (DP_DEBUG) rep(Object.assign({ stage: 'summary', framesSent: w.sent, rx: (window.__dpRx || []).slice(0, 60), socketsOpened: Object.keys(w.urls || {}), widget: widgetCountAction(o.verdict, o.newSinceCursor) }, o));
  else rep({ stage: 'summary', verdict: o.verdict, newSinceCursor: o.newSinceCursor, widget: widgetCountAction(o.verdict, o.newSinceCursor) });
}
