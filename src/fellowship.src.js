// fellowship.src.js — TrinityOne chat transport over Nostr (bundled → vendor/fellowship.js)
//
// MVP transport: signed kind-1 events grouped by a 't' tag (the spec's tag-based model,
// §5.2). Points at the local dev relay by default; swap window.Fellowship.relays for a
// hosted NIP-29 relay later (the app only ever talks to window.Fellowship).
import { SimplePool } from 'nostr-tools/pool';
// The SAME normaliser the pool keys its connection map by. Comparing raw URLs against that map is why a
// perfectly healthy socket could read as unreachable — see relaysHealthy().
import { normalizeURL } from 'nostr-tools/utils';
import { _absorbById, _forgetById, _seedFromCache, _reduceAll, _tombstoneTargets } from './church-doc-store.src.js';
// Ask a relay to PROVE it holds the pubkey it advertises, instead of believing the string it prints.
// Shared with the console so both surfaces answer that question the same way. See src/relay-identity.src.js.
import { verifyRelayIdentity, verifyRelayIdentityDetailed } from './relay-identity.src.js';
// …and then decide whether the key it proved is one this church's network contains. Shared with the console
// for the same reason: two surfaces that disagree about who is in the network is worse than either answer.
// …and C4's gate, which is what actually keeps this church's data off a relay that cannot prove itself.
import { RELAY_NET_D, CANONICAL_RELAY_PUBS, parseRelayNet, isNetworkRelay as _isNetworkRelay, createRelayGate } from './relay-net.src.js';
import { finalizeEvent, getPublicKey, generateSecretKey as _genSk, verifyEvent as _verifyEvt, getEventHash as _evtHash } from 'nostr-tools/pure';
import { encrypt as nip44e, decrypt as nip44d, getConversationKey as nip44ck } from 'nostr-tools/nip44';
// (after the nip44 import on purpose: bundle order follows import order, and the tests that lift a module out of the bundle end their slice at the next `// src/` marker)
import { NETANN_D, NETEVENT_D, NETKEYC_D, openPost as openNetPost, openHop2 as openNetHop2, netEventFields } from './network-seal.src.js';
import { privateKeyFromSeedWords } from 'nostr-tools/nip06';
// Licensed-Bible providers (window.BibleProviders) — the reader's engine fetches licensed chapters through them; the member app has no other loader for it.
import './bible-providers.src.js';
import { decode as nip19decode, npubEncode } from 'nostr-tools/nip19';
import { encrypt as nip04encrypt, decrypt as nip04decrypt } from 'nostr-tools/nip04';
// Rules the console has to agree with, written once. See scripts/trinity-rules.mjs — the two copies of photo
// suppression had already drifted apart on case handling. ARCHITECTURE-2026-07-29.
import { pubSet, suppressPhotoAv, isPhotoSuppressed } from '../scripts/trinity-rules.mjs';
import { careThreadAttention } from '../scripts/care-thread-attention.mjs';   // which care requests' threads need a steward's eyes
// THE SAME PARSERS THE RELAY AND THE CONSOLE USE, not a fourth copy of the rules. What a malformed grant or a
// malformed helper copy MEANS is a safeguarding decision, and three implementations of it are three chances to
// disagree — which is the whole reason scripts/checkin-role-source.mjs exists (see its header). `helperKeyFor`
// and `readCheckinHelperCopy` had NO product caller anywhere in src/ or app/ before this; their only in-repo
// caller was a test, which CLAUDE.md rule 1 says is not a feature.
import { readHelperGrant, helperKeyFor, readCheckinHelperCopy, checkinSessionOf,
         readCheckinPermission, permissionAdmits, roomCode, roomCodesCollide,
         checkinGuardianPubs, checkinGuardianCopies,
         readCheckinGuardianCopy, MAX_SESSION_SECONDS,
         lifetimeWindow, DEFAULT_HELPER_LIFETIME } from '../scripts/checkin-role-source.mjs';

// DM crypto (Finding 5): SEND with NIP-44 (modern, authenticated, versioned padding) — NIP-04 is deprecated
// (malleable, no MAC in older impls, no padding). DECRYPT tries NIP-44 first, then falls back to NIP-04 so
// pre-upgrade DMs AND messages from a peer who hasn't updated yet still open during the transition. (The
// ENVELOPE metadata is handled server-side by the deanon Finding-1 read-gate; NIP-17 gift-wrap is the roadmap
// fix that hides it end-to-end.) nip44 encrypt/decrypt are sync (conversation-key based); nip04decrypt is async.
const _dmEncrypt = (sk, peerPub, text) => nip44e(text, nip44ck(sk, peerPub));
const _dmDecrypt = async (sk, peerPub, ct) => { try { return nip44d(ct, nip44ck(sk, peerPub)); } catch { return await nip04decrypt(sk, peerPub, ct); } };

// NIP-59 BUILDERS — the same three steps as nostr-tools/nip59 (createRumor / createSeal / createWrap), composed here
// from the nip44 + pure primitives this file already imports. nip59.js is NOT imported on purpose: it is
// self-contained and drags a SECOND bundled copy of nip44 and pure into vendor/fellowship.js, which makes esbuild
// rename the names the existing lifted-bundle tests hard-code (`encrypt`, `finalizeEvent2` ...) — measured: it broke
// scripts/a-shared-verse-arrives-as-a-card.test.mjs. scripts/nip17-giftwrap-client.test.mjs proves these interoperate
// with the reference (nip59.unwrapEvent opens our wraps; our _unwrapDM opens nip59's). Seal and wrap times are
// randomised up to 2 days back (hides send time); the RUMOR keeps the real time.
const _W2D = 2 * 24 * 60 * 60;
const _wrapNow = () => Math.round(Date.now() / 1e3 - Math.random() * _W2D);
function _nip59Rumor(ev, mySk) { const r = { created_at: Math.round(Date.now() / 1e3), content: '', tags: [], ...ev, pubkey: getPublicKey(mySk) }; r.id = _evtHash(r); return r; }
function _nip59Seal(rumor, mySk, toPub) { return finalizeEvent({ kind: 13, content: nip44e(JSON.stringify(rumor), nip44ck(mySk, toPub)), created_at: _wrapNow(), tags: [] }, mySk); }
function _nip59Wrap(seal, toPub) { const k = _genSk(); return finalizeEvent({ kind: 1059, content: nip44e(JSON.stringify(seal), nip44ck(k, toPub)), created_at: _wrapNow(), tags: [['p', toPub]] }, k); }

// NIP-17 GIFT-WRAPPED DMs (kind 1059) — the metadata-hiding twin of a kind-4 DM. A wrap is signed by a random
// one-time key and p-tagged to the recipient only; inside it is a seal (kind 13, signed by the REAL sender) and
// inside that a rumor (kind 14, unsigned) carrying the _dmWrap body. The kind-4 leg stays the delivery guarantee;
// the two legs share ONE correlation id: the rumor id, carried on the kind-4 as ['cid', <rumorId>] so a reader
// that receives both renders one.
//
// _unwrapDM IS THE ONLY WAY A WRAP BECOMES A MESSAGE. nostr-tools' unwrapEvent does NOT verify the seal's
// signature and does NOT bind the seal's key to the rumor's author, so a forged wrap could name anybody as the
// sender. All five checks below must hold, else the wrap is treated exactly like an undecryptable DM (null, no
// throw): seal signature valid; seal.kind 13; rumor.kind 14 (or 7, a wrapped reaction); seal.pubkey === rumor.pubkey (the identity binding);
// rumor.id === hash(rumor). Callers: subscribeThread, subscribeDMs (and the steward console's copy later).
function _unwrapDM(mySk, wrap) {
  try {
    if (!wrap || wrap.kind !== 1059 || !_verifyEvt(wrap)) return null;
    const seal = JSON.parse(nip44d(wrap.content, nip44ck(mySk, wrap.pubkey)));
    if (!seal || seal.kind !== 13 || !_verifyEvt(seal)) return null;
    const rumor = JSON.parse(nip44d(seal.content, nip44ck(mySk, seal.pubkey)));
    if (!rumor || (rumor.kind !== 14 && rumor.kind !== 7) || rumor.pubkey !== seal.pubkey) return null;   // 14 = a message, 7 = a reaction carried inside the wrap (NIP-25); anything else is not ours
    if (typeof rumor.content !== 'string' || typeof rumor.created_at !== 'number' || !Array.isArray(rumor.tags)) return null;
    if (typeof rumor.id !== 'string' || _evtHash(rumor) !== rumor.id) return null;
    return { rumor, seal };
  } catch (e) { return null; }
}

// a church is identified by its npub (or hex pubkey) -- resolve to a 32-byte hex pubkey
function toPub(npubOrHex) {
  if (!npubOrHex) return null;
  if (/^[0-9a-f]{64}$/i.test(npubOrHex)) return npubOrHex.toLowerCase();
  try { const d = nip19decode(npubOrHex); return d.type === 'npub' ? d.data : null; } catch { return null; }
}
// A member's own "I belong to this church" doc — d=member:<churchpub>. MODULE scope on purpose: it was
// declared only as a local inside _memHubOpen, while recoverIdentity() (the 12-word restore) also referenced
// it — so restore threw `ReferenceError: MEMBER_D is not defined` inside the relay's event handler, which
// nostr-tools logs and swallows. The restore returned the member's NAME (the kind-0 branch returns before
// this line) and ZERO churches, every time, on a device that had the doc in hand. Confirmed on the OPPO
// against the live relay, 2026-07-26.
const MEMBER_D = 'trinityone/member:';
const GROUP_D = 'trinityone/group:';
const CATEGORY_D = 'trinityone/category:';   // church-signed named container that groups belong to (e.g. "Lifegroups")
const GROUPKEY_D = 'trinityone/groupkey:';   // church-signed envelope: the group key wrapped to each member
const GUARDNOTICE_D = 'trinityone/guardnotice:';   // church->parent notice of a steward-made guardian link, p-tagged + NIP-44-encrypted to the parent
const SERMON_D = 'trinityone/sermon:';   // Phase 5 Tier 2: a church-signed self-hosted media item — references a content-addressed blob by sha256 + host(s)
const MEDIAKEY_D = 'trinityone/mediakey:';   // Tier 2 encryption: per-church AES-GCM media key, wrapped (NIP-44) to each member
const NAMEKEY_D = 'trinityone/namekey:';     // per-church NAME key, wrapped per member — opens sealed member names
const NAME_D = 'trinityone/name:';           // a member's own name, sealed to their congregation's name key
const CAREKEY_D = 'trinityone/carekey:';     // per-church CARE key, wrapped (NIP-44) to each member — seals the identifying half of a care need
const PINSERMON_D = 'trinityone/pinsermon:';   // the church's currently-featured sermon → Today card + notification
async function _sha256hex(u8) { const d = await crypto.subtle.digest('SHA-256', u8); return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join(''); }
// Meal trains / Care module (optional, per church). meals-settings is church-signed; care: needs come from
// church/steward/care-team admins; careslot: are member offers to help; careskip: is RECIPIENT-only.
const MEALS_SETTINGS_D = 'trinityone/meals-settings';
// Who the church lets FETCH its rota — 'church' (default, every member), 'team' (the people on its serving
// rosters) or 'stewards'. The relay enforces it; this read exists so the app can stop offering a screen the
// relay will refuse to fill, and say which of the two kinds of empty it is showing.
const ROTA_SETTINGS_D = 'trinityone/rota-settings';
// steward-defined chat message tags (Testimony, Praise, …) — one church-signed doc alongside the built-in
// "Prayer request". Validated against fixed allowlists on read so a forged doc can't inject CSS/icons.
const MSGTAGS_D = 'trinityone/msgtags';
// ── CHILDREN'S CHECK-IN, THE WORKER'S SIDE. Slice 3 of reference/SCOPE-CHECKIN-SURFACES-2026-09-09.md ────
// THREE DOCUMENTS, AND THE MEMBER APP HAD NEVER READ ANY OF THEM. Declared in scripts/trinity-doc-types.mjs,
// which is the one authority for these names; repeated here as literals beside their forty siblings, exactly
// as the console does, and scripts/doc-registry.test.mjs is what keeps the copies honest.
//
//   • checkinperm:<myPub> — AM I CLEARED, and until when. Cleartext, church-signed, CARRIES NO KEY. The relay
//     serves it to the church, its stewards, a care admin and THE PERSON IT NAMES (gateway.mjs, canRead's
//     CHECKINPERM_D rule) — so this is the one document that lets a worker's own phone say "you are cleared
//     until the 4th" rather than guessing from whether anything opened.
//   • checkinhelper:<sessionId> — ONE SESSION'S KEY, wrapped per recipient. The only place a session key
//     exists. The relay serves it to a named helper only while their clearance is live and only inside the
//     session's window (plus a fortnight's lead), so a phone that holds none is the ORDINARY state, not a
//     fault.
//   • checkin:<id> — one child at one session. `content` is sealed to the church's SAFEGUARDING RING and a
//     worker holds no ring key and must not try; the worker's copy rides in a ['ck', …] tag sealed under the
//     session key, marked ['enc','2'].
const CHECKINPERM_D = 'trinityone/checkinperm:';
const CHECKINHELPER_D = 'trinityone/checkinhelper:';
const CHECKIN_D = 'trinityone/checkin:';
// A PARENT SAYS "WE ARE HERE" -- d=checkinarrival:<sid>:<authorpubhex>, authored by the PARENT, and NEVER a
// register row. A parent never authors a `checkin:`: the child normally has no account, so nothing at the
// relay links a parent to a child and a parent-authored row would reduce to "any member may invent a child
// and a pickup code" (the hole F-B closed). The WORKER's phone turns an arrival into a row, through
// writeCheckin. NOTE `checkinarrival:` is NOT a suffix of `checkin:` -- the colon makes them disjoint, so
// every startsWith(CHECKIN_D) in this file is untouched by it.
const CHECKINARRIVAL_D = 'trinityone/checkinarrival:';
// ── THE SESSION KEYS THIS PHONE HOLDS, for the WRITER as well as the reader ───────────────────────────────
// slice B of reference/SCOPE-CHECKIN-MEMBER-ACTIONS-2026-09-11.md. subscribeCheckinRegister already unwraps
// each session key from MY OWN envelope slot; before this, that key lived only inside the reader's closure and
// nothing could WRITE with it. A worker checking a child in seals the record's ['ck'] copy under this key —
// and NOTHING ELSE, because she holds no safeguarding ring key and must not seal `content` (KNOT 1 of the
// scope doc: the ring reads her ck copy through the session key it holds as an envelope keeper).
//
// KEYED BY CHURCH, THEN SESSION. Session ids can collide between churches (the console keeps _ckSessionKeys
// and clears it on church switch for exactly this reason); keying by cp isolates them, and a withdrawal or a
// church switch clears only that church's submap. It is fed by the ONE subscription the Kids screen runs and
// read by writeCheckin; the raw key never crosses into React state, only into a signed, sealed event.
// HOW FAR BACK — AND FORWARD — A PARENT'S OWN SCREEN LOOKS. See subscribeMyChildrenCheckins for why this is
// load-bearing rather than tidiness: A GUARDIAN IS NEVER SERVED A TOMBSTONE, so a record with no release to
// fold onto it would say a child is in a room for ever.
//
// ⚠ IT IS MAX_SESSION_SECONDS, NOT A ROUND NUMBER SOMEBODY LIKED. 16 hours was the first figure here and an
// audit measured what it cost: `HELPER_LIFETIMES.day.max`, `PERMISSION_LIFETIMES.day.max` and
// MAX_SESSION_SECONDS are all 26 hours, precisely so a church can run "a morning and an afternoon, or an
// all-day event" off one session. At 16 hours a lock-in or a residential lost the parent's row WHILE THE
// CHILD WAS STILL IN THE ROOM and the worker's key was still live — and the release, when it came, then had
// no row to fold onto. The parent's view must not expire before the session that produced it can.
const MYKIDS_WINDOW = MAX_SESSION_SECONDS;
// TODAY, IN THE ROOM THE CHILD IS STANDING IN — never the UTC day. src/steward.src.js has stamped records
// with a local `_todayISO()` since it was written. This phone was the odd one out: it stamped
// `new Date().toISOString().slice(0, 10)`, so a worker checking a child in on a Sunday MORNING in Auckland
// wrote the previous day's date — the 2026-07-24 kids-roll bug, back in the one writer that post-dates the
// guard. Caught by scripts/calendar-day.test.mjs, which scans this file for exactly that idiom.
//
// ⚠ CORRECTED 2026-09-11: this said the stamped date was what the CONSOLE'S REGISTER FILTERS ON
// (`recs.filter(r => r.date === today)` in app/stew-dashboard.jsx), and therefore that an Auckland morning
// stamped as Saturday put the child on no register at all. IT NO LONGER SELECTS ON IT. The desk shows who is
// still in the room — not checked out, and inside one MAX_SESSION_SECONDS window of the record's own `ts`,
// the same length and the same field MYKIDS_WINDOW applies above. So a mis-stamped day now costs a wrong DAY
// LABEL on the row rather than the whole row. Still worth getting right: the console prints this field beside
// the arrival time whenever it is not the viewer's own day, so a wrong one tells a worker at a door that a
// child arrived yesterday when they walked in this morning. It also decides, on that screen alone, whether a
// child is offered for check-in again — a row from ANOTHER day never withholds one, because nothing may
// block a child at the door.
//
// ⚠ AND THE TWO SIDES ARE NOT IDENTICAL, which the first version of this note claimed. The desk adds ONE
// bound this reader deliberately does not have: a record is live there only if the sealed body's `in` is
// ALSO inside the window (a conjunction, so it can only ever REMOVE a row). It has to, because
// `Steward.migrateCheckinKeys()` re-publishes every legacy record through encPublish with a fresh
// `created_at` and runs automatically when an owner opens the console — which hands every never-released
// record in a church's history a `ts` of that minute.
//
// THIS READER HAS NO SUCH BOUND. That is STRUCTURALLY OPEN AND HAS ZERO INSTANCES IN THE CURRENT CORPUS,
// and the first version of this note overclaimed it as "a parent's screen can show a three-week-old
// check-in as live" — corrected 2026-09-12 after the re-audit measured the reachability:
//
//   migrateCheckinKeys() re-publishes ONLY records that fail to open with the safeguarding ring and DO open
//   with the legacy church self-key — i.e. records written before the capability split (7d698ad,
//   2026-08-20). `guardians` did not enter the check-in body until 3a61f01 (2026-09-10), three weeks later.
//   So every record the migration can touch carries no guardians, mints no ['p'] tag and no ['gk'] copy,
//   and openRec below returns 'not-mine' — the row is dropped before `fresh` is ever consulted, and it
//   cannot reach askAtDesk either (that branch also requires r.mine).
//
// So the hole is real and currently unreachable. IT BECOMES REACHABLE AT THE NEXT KEY MIGRATION, whenever
// one re-publishes records that DO carry guardians — which is why this stays written down. Closing it means
// overturning a deliberate, test-locked decision ("A RECORD PUBLISHED THIS MINUTE WAS HIDDEN because the
// body it carried disagreed with the clock"), which is a decision about what a parent at a door is shown
// rather than a tidy-up.
// ONE CALLER: writeCheckin. Mirrors steward.src.js:_todayISO deliberately — the two bundles must agree on
// what day it is or a record written on a phone and a record written at the desk sort differently.
const _todayISO = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const _ckMemberKeys = new Map();                 // cp -> Map(sid -> 32 bytes of hex)
const _ckMemKeySet = (cp, sid, k) => { let m = _ckMemberKeys.get(cp); if (!m) { m = new Map(); _ckMemberKeys.set(cp, m); } m.set(sid, k); };
const _ckMemKeyDel = (cp, sid) => { const m = _ckMemberKeys.get(cp); if (m) m.delete(sid); };
const _ckMemKeyClear = (cp) => { const m = _ckMemberKeys.get(cp); if (m) m.clear(); };
const _ckMemKeyGet = (cp, sid) => { const m = _ckMemberKeys.get(cp); return (m && m.get(sid)) || ''; };
const MSGTAG_ICONS = ['pray', 'sparkle', 'heart', 'flame', 'hand', 'gift', 'music'];
const MSGTAG_ACCENTS = ['gold', 'sage', 'clay', 'sky', 'plum', 'teal'];
// 'prayer' is NOT reserved — it's the default tag, editable/removable like any other. Only the built-in
// message CARD kinds are off-limits (they render as their own bubbles, not as flags).
const MSGTAG_RESERVED = ['verse', 'devotional', 'note', 'poll'];
const PRAYER_DEFAULT = { id: 'prayer', label: 'Prayer request', icon: 'pray', accent: 'gold' };
function _msgTagSlug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24); }
function _sanitizeMsgTags(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [], seen = new Set();
  for (const t of arr) {
    if (!t || typeof t !== 'object') continue;
    const label = String(t.label || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!label) continue;
    const id = _msgTagSlug(t.id || label);
    if (!id || MSGTAG_RESERVED.includes(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label, icon: MSGTAG_ICONS.includes(t.icon) ? t.icon : 'sparkle', accent: MSGTAG_ACCENTS.includes(t.accent) ? t.accent : 'clay' });
    if (out.length >= 6) break;
  }
  return out;
}
const CARE_D = 'trinityone/care:';        // a care need — d=care:<id>
const ROSTER_PFX = 'trinityone/roster:';  // a team roster (people); the meals-admin one names the care-team admins (M2)
const CARESLOT_D = 'trinityone/careslot:';// a member's offer for one (need,date) — d=careslot:<careId>:<iso>
const CAREREQ_D = 'trinityone/carereq:';  // a member's private "ask for help" request, sealed to the care team — d=carereq:<id>
const CARETEAM_D = 'trinityone/careteam:';// church-published roster of care-team recipient pubkeys — d=careteam:<churchpub>
const CAREREQSTATUS_D = 'trinityone/carereqstatus:';// the care team's resolution of a request (approved/declined/handled) — d=carereqstatus:<id>
const CARECHAT_D = 'trinityone/carechat:'; // a message in a request's shared care-team↔asker thread — d=carechat:<reqId>:<msgId>
const CARESKIP_D = 'trinityone/careskip:';// recipient marks a day they don't need help — d=careskip:<careId>:<iso>
const CAREAVAIL_D = 'trinityone/careavail:';// a member's "I'm here to help" availability — d=careavail:<churchpub> (one per member per church)
const SAFETY_D = 'trinityone/safetycheck:';// the church's active safety check ("are you safe?") — d=safetycheck:<churchpub>
const SAFE_D = 'trinityone/safe:';         // a member's response — d=safe:<churchpub>, content NIP-44-encrypted to the check's creator
// safeguarding v2: a parent's local record of the child accounts they set up (no secrets — just the link)
const FAMILY_KEY = 'trinityone.family';
// ── HOW A PARENT'S PHONE KNOWS ITS CHILDREN (owner, 2026-10-01; reference/DOMAIN.md) ────────────────────────
// Every guardian notice the church sends carries, sealed to this parent, the parent's COMPLETE current list of
// linked children in that church (`children`; src/steward.src.js _sendGuardNotice). The newest notice from a
// church is the whole truth about that church's links, and _applyGuardianList makes this phone's links for
// that church exactly that list. Alongside it the phone shows its OWN still-pending requests — a child it set
// up that no steward has confirmed yet — read back from its guardreq: documents by _rebuildFamily.
//
// THE PHONE NEVER RE-PUBLISHES ITS OWN REQUEST TO RESTORE A LINK. b7624a8 did, and the re-audit measured what
// it cost: the request is plain {child, parent}, readable by every member, so it published which accounts are
// children — the thing a steward link was built never to leak; it replaced another parent's genuinely pending
// request in the console (which keys requests by child); and with two relays a stale link notice re-published
// it in the same second a newer removal retracted it, a tie the relay settles by id — the child came back on
// a REMOVED parent's phone 5 runs in 12. A guardreq: is published live only by createChildAccount, when the
// parent genuinely asks, and is only ever retracted after that (_retractGuardReq).
//
// Nothing about a removal is kept on the phone (owner, 2026-10-01): a seized locked phone must not list
// children. A notice from an OLDER console carries no `children` and is applied the old way: one child added,
// or one removed.
//
// The LEGACY key was written by builds before 4f08ca4 (children the church had unlinked, so the rebuild would
// not resurrect them from the parent's own requests). Nothing writes it now. While it exists the rebuild skips
// and retracts those children; once a whole-list notice has been applied it is redundant, and it is deleted as
// soon as every retraction it still asks for has been accepted.
const FAMILY_REMOVED_KEY = 'trinityone.family.removed';   // LEGACY — read and cleared; never written
const _unlinkedNow = new Set();     // children removed this session: the rebuild must not re-add them as pending
const _retractedNow = new Set();    // …and whose request this session has already retracted on the relay
const _ownReqAt = new Map();        // child -> created_at of this parent's newest LIVE request seen this session
const _noticeSeen = new Map();      // "<church>|<parent>" -> { created_at, id } of the newest notice applied
// …AND IT SURVIVES A RESTART (audit of 4d7ca23, E4). In memory only, a cold boot with the up-to-date relay
// unreachable applied whatever OLDER notice the reachable relay still held — a child the church had since
// unlinked was back on the parent's phone. So the newest applied notice's created_at + id per (church, parent)
// is persisted, and an older notice is ignored on a cold boot too. It holds no child, no name, nothing about a
// link — a church key, this parent's own key, a time and an event id (owner, 2026-10-01: it reveals no child).
// Kept through the PIN lock on purpose (clearCommunityCache's KEEP list): wiped, the guarantee would end at
// the first lock.
const NOTICE_SEEN_KEY = 'trinityone.guardnoticeSeen';
function _noticeSeenGet(key) {
  if (_noticeSeen.has(key)) return _noticeSeen.get(key);
  try {
    const all = JSON.parse(localStorage.getItem(NOTICE_SEEN_KEY) || '{}') || {};
    const v = all[key];
    if (v && typeof v === 'object') { _noticeSeen.set(key, v); return v; }
  } catch (e) {}
  return null;
}
function _noticeSeenSet(key, v) {
  _noticeSeen.set(key, v);
  try {
    const all = JSON.parse(localStorage.getItem(NOTICE_SEEN_KEY) || '{}') || {};
    all[key] = v;
    localStorage.setItem(NOTICE_SEEN_KEY, JSON.stringify(all));
  } catch (e) {}
}
// Churches whose family this session KNOWS — set only by a whole-list notice applied, or by a rebuild that got a
// GENUINE answer (see _rebuildFamily); cleared by the PIN lock. Until then an empty family is "not known yet".
const _familyAnswered = new Set();
// WHAT THE PERSISTED STAMP MEANS FOR THE REST OF THE SESSION (audit of b4ac50d, NEW-1 / NEW-2). The stamp says
// "a notice this new exists" — so until a notice at least that new has been APPLIED this session, this phone
// does not know the church's current answer: the relay holding it is unreachable, and the one it can reach
// holds an older notice the stamp (rightly) refuses. Two things follow, and both are decided here:
//   · the family is NOT answered for that church (familyAnswered) — the sheet says "checking"/"couldn't
//     reach", never "No children linked … make one below" to a parent the church has linked;
//   · a request of the parent's own that is OLDER than the stamped notice is HELD, not shown as pending. Was
//     the church's newest notice a decision on it? Only that notice can say — its `closed` names every
//     declined or removed request of this parent's, its `children` every link — and this phone cannot read
//     it. Shown, a declined request comes back as "Waiting for steward to confirm" from a relay that missed
//     the withdrawal. NOT "older than the notice means closed or superseded": a request nobody has decided
//     yet is older than any unrelated notice that followed it, and the notice simply does not name it. So
//     the rule is to wait: once a notice at least as new as the stamp is applied, a held request it names
//     as closed is withdrawn, one it lists is already linked, and any other is shown pending. A request
//     NEWER than the stamp cannot have been decided by it and is shown at once.
const _noticeApplied = new Set();   // "<church>|<parent>" whose stamped (or a newer) notice was applied this session
const _heldReqs = new Map();        // church -> Map(child -> newest live request) held back until that happens
const _rebuildAnswered = new Set(); // churches whose rebuild got a genuine answer this session (see _maybeRebuildFamily)
// The PIN lock forgets all of this along with the family itself (clearCommunityCache).
function _forgetFamilySession() { _familyAnswered.clear(); _noticeApplied.clear(); _heldReqs.clear(); _rebuildAnswered.clear(); }
function _stampUnapplied(cp) { const key = cp + '|' + pub; return !!_noticeSeenGet(key) && !_noticeApplied.has(key); }
// Release the requests held for church `cp` once its current notice has been applied: one it names as removed or
// closed has already gone through _applyGuardianList's withdrawal (it is in _unlinkedNow); one it lists is
// linked; any other is a genuinely pending request and is shown as one.
function _releaseHeld(cp, skip) {
  const held = _heldReqs.get(cp); if (!held) return;
  _heldReqs.delete(cp);
  for (const [child, e] of held) {
    if ((skip && skip.has(child)) || _unlinkedNow.has(child)) continue;
    if (_loadChildren().some(c => c && c.child === child)) continue;
    _saveChildLink({ child, name: '', churchPub: cp, ts: e.created_at || 0 });
  }
}
// NIP-01's order for two copies of one replaceable document, the order the relay's store keeps
// (scripts/event-store.mjs): newer created_at wins; on a tie the LOWEST id wins.
function _newerDoc(a, b) {
  const at = a.created_at || 0, bt = b.created_at || 0;
  return at > bt || (at === bt && String(a.id || '') < String(b.id || ''));
}
// A retracted guardian request: the `deleted` tag _retractGuardReq writes, or empty content — the console's
// subscribeGuardianRequests reads either as "gone", and the rebuild must agree with it.
const _isRetractedReq = (e) => (e.tags || []).some(t => t[0] === 'deleted') || !e.content;
const _hex64 = (x) => (/^[0-9a-f]{64}$/i.test(String(x || '')) ? String(x).toLowerCase() : '');
function _loadChildren() { try { return JSON.parse(localStorage.getItem(FAMILY_KEY) || '[]') || []; } catch { return []; } }
function _loadRemovedChildren() { try { return JSON.parse(localStorage.getItem(FAMILY_REMOVED_KEY) || '[]') || []; } catch { return []; } }
function _saveChildLink(link) {
  const list = _loadChildren().filter(c => c && c.child !== link.child); list.push(link);
  try { localStorage.setItem(FAMILY_KEY, JSON.stringify(list)); } catch {}
}
function _removeChildLink(childPub) {
  const list = _loadChildren().filter(c => c && c.child !== childPub);
  try { localStorage.setItem(FAMILY_KEY, JSON.stringify(list)); } catch {}
  _unlinkedNow.add(childPub);
}
// The Family sheet listens for this: a notice applied, or a rebuild finished, changes what it should show.
function _familyChanged(cp) { try { window.dispatchEvent(new CustomEvent('trinity-family-changed', { detail: { church: cp } })); } catch (e) {} }
// RETRACT THIS PARENT'S OWN guardian-link request for a child: the same d-tag, `deleted`, empty content — the
// shape leaveMembership uses for member:, and the shape both readers honour (_rebuildFamily skips it; the
// console's subscribeGuardianRequests drops a deleted or empty request). p-tagged to the church so the
// console's `#p` subscription sees it. The relay's guardreq: rule accepts it (empty content parses as `{}`).
// STAMPED STRICTLY LATER than any request of this parent's for the child that this phone knows of (`knownAt`,
// and every live copy the rebuild has seen) — this phone's own clock signed those too, and nothing on this
// phone re-publishes a request afterwards, so no live copy can tie with or post-date the retraction.
// Returns true once a relay accepted it.
async function _retractGuardReq(childPub, cp, knownAt) {
  if (!sk || !childPub || !cp) return false;
  if (_retractedNow.has(childPub)) return true;
  const created_at = Math.max(Math.floor(Date.now() / 1000), (_ownReqAt.get(childPub) || 0) + 1, (Number(knownAt) || 0) + 1);
  const evt = finalizeEvent({ kind: 30078, created_at,
    tags: [['d', 'trinityone/guardreq:' + childPub], ['t', NET], ['p', cp], ['deleted', '1']], content: '' }, sk);
  try { await _publishAny(publishSetFor(cp), evt); _retractedNow.add(childPub); return true; }
  catch (e) { console.warn('[fellowship] guardian request retraction failed — retried by the rebuild or the next notice', e); return false; }
}
// A REQUEST OF OUR OWN IS KNOWN to exist for this child: a local entry this phone set up itself (not a steward
// link), or a live copy the rebuild has seen. Only then is there anything of ours on the relay to retract —
// retracting where there is none would write a needless document for every steward-linked child.
const _ownRequestKnown = (entry, child) => !!(entry && !entry.viaSteward) || _ownReqAt.has(child);
// APPLY A WHOLE-LIST NOTICE from church `cp`: this phone's links for that church become exactly `dec.children`.
//   · a listed child is linked (added if this phone did not know it; a steward link if it never asked for it);
//   · a child this phone held as LINKED and the list no longer names is gone, and so is any child the notice
//     names as removed (`removed`, `removedAll`) or whose request from this parent the church has CLOSED
//     (`closed`: declined, or the link removed) — so a removal this phone never saw (its slot overwritten by a
//     later notice while the phone was locked) cannot come back as "Waiting for steward to confirm";
//   · a request of the parent's own that no steward has acted on yet is not in either list and stays, pending;
//   · another church's children are untouched.
// Children of ours whose link was taken away have their request retracted where one is known (and the rebuild
// retracts any it finds later — they are in _unlinkedNow). A key the church has re-seated is not listed.
function _applyGuardianList(cp, dec, e) {
  const listed = new Set((dec.children || []).map(_hex64).filter(c => c && c !== pub && !_superseded(cp, c)));
  const named = new Set([dec.removed, ...(Array.isArray(dec.removedAll) ? dec.removedAll : []), ...(Array.isArray(dec.closed) ? dec.closed : [])]
    .map(_hex64).filter(c => c && !listed.has(c)));
  const keep = [], gone = [];
  for (const c of _loadChildren()) {
    if (!c || c.churchPub !== cp) { keep.push(c); continue; }
    if (listed.has(c.child)) { keep.push({ ...c, linked: true }); continue; }
    if (c.viaSteward || c.linked || named.has(c.child)) { gone.push(c); continue; }
    keep.push(c);
  }
  for (const child of listed) {
    if (keep.some(c => c && c.churchPub === cp && c.child === child)) continue;
    keep.push({ child, name: (dec.child === child && dec.name) || '', churchPub: cp, ts: e.created_at || 0, viaSteward: true, linked: true });
  }
  try { localStorage.setItem(FAMILY_KEY, JSON.stringify(keep)); } catch {}
  for (const child of listed) _unlinkedNow.delete(child);
  const goneBy = new Map(gone.map(c => [c.child, c]));
  for (const child of new Set([...goneBy.keys(), ...named])) {
    _unlinkedNow.add(child);
    const entry = goneBy.get(child);
    if (_ownRequestKnown(entry, child)) _retractGuardReq(child, cp, entry && entry.ts);
  }
  // THE LEGACY LIST IS REDUNDANT once a whole list has been applied. Each entry the list does not name is
  // treated as removed; the key goes once every retraction asked for here has been accepted.
  const legacy = _loadRemovedChildren();
  if (legacy.length) {
    const outs = [];
    for (const child of legacy.map(_hex64).filter(Boolean)) {
      if (listed.has(child)) continue;
      _unlinkedNow.add(child);
      if (_ownReqAt.has(child)) outs.push(_retractGuardReq(child, cp));
    }
    Promise.all(outs).then(oks => { if (oks.every(Boolean)) { try { localStorage.removeItem(FAMILY_REMOVED_KEY); } catch (x) {} } }).catch(() => {});
  }
  _releaseHeld(cp, listed);
  _familyAnswered.add(cp);
  _familyChanged(cp);
}
// THE REBUILD, ONCE PER CONNECTION THAT ANSWERED (audit of b4ac50d, item 2). The docs hub runs it at its EOSE,
// once per connection (`hub.familyRebuilt`, re-armed by reconnectAll). After an OFFLINE start that EOSE is
// nostr-tools giving up on a dead socket, the rebuild gets no genuine answer — and the flag was spent on it, so
// coming back online (refetchChurchDocs reopens the hub; its EOSE fires again) did not redo it, and the Family
// sheet said "Couldn't reach your church" for the rest of the session while online. The flag now stays set
// only when the rebuild got a genuine answer (_rebuildAnswered); otherwise the next hub EOSE tries again.
function _maybeRebuildFamily(hub) {
  if (!sk || hub.familyRebuilt) return;
  hub.familyRebuilt = true;
  let p;
  try { p = _rebuildFamily(hub.cp); } catch (err) { hub.familyRebuilt = false; _featureFailed('family rebuild', '', err); return; }
  Promise.resolve(p).then(() => { if (!_rebuildAnswered.has(hub.cp)) hub.familyRebuilt = false; }, () => { hub.familyRebuilt = false; });
}
// REBUILD THE FAMILY LIST FROM THE RELAY. trinityone.family is written when a child account is created and
// read straight back — nothing ever rebuilt it. It is also in the locked-boot wipe list, so restoring an
// identity cleared it and a parent's children simply vanished from their phone. AUDIT-2026-07-28.
//
// What it rebuilds now (2026-10-01) is the parent's OWN still-pending requests: the linked children come from
// the church's newest whole-list notice (_applyGuardianList), which subscribeGuardianNotices applies the moment
// it arrives — the rebuild does not hold those up. Read from the parent's own guardreq documents, which a
// member may always read back. Merge only, never remove.
//
// ONE COPY PER CHILD, THE NEWEST (audit of 4f08ca4, finding 3): a relay that missed a retraction still serves
// the old live request, so the copies are collected and only the newest per d-tag is acted on, by the relay's
// own order (_newerDoc). A stale live copy behind a newer retraction means some relay missed it, so the
// retraction itself — the same signed event — is sent again. Only this parent's own documents count.
function _rebuildFamily(churchNpub) {
  const cp = toPub(churchNpub) || churchNpub;
  if (!pub || !cp) return Promise.resolve(0);
  return new Promise((resolve) => {
    let added = 0, done = false, sawOwn = false;
    const newest = new Map();     // child -> newest copy of guardreq:<child>
    const sawLive = new Set();    // children for which SOME live copy arrived
    const finish = (eosed) => {
      if (done) return; done = true; try { sub.close(); } catch (e) {}
      const legacy = _loadRemovedChildren().map(_hex64);
      for (const [child, e] of newest) {
        if (_isRetractedReq(e)) {
          if (sawLive.has(child)) _publishAny(relaysForChurch(cp), e).catch(() => {});
          continue;
        }
        _ownReqAt.set(child, Math.max(_ownReqAt.get(child) || 0, e.created_at || 0));
        // A child the church has re-seated onto a new key is the same child: this request names the OLD key, and
        // adding it back would show the child twice (the new key arrives with the church's notice). Sim item 30.
        if (_superseded(cp, child)) continue;
        // Removed this session, or by an older build: skip it, and retract the request that is still live.
        if (_unlinkedNow.has(child) || legacy.includes(child)) { _retractGuardReq(child, cp, e.created_at); continue; }
        if (_loadChildren().some(c => c && c.child === child)) continue;
        // older than the church's newest notice, whose content this phone cannot read yet: hold it (see _heldReqs)
        const stamp = _stampUnapplied(cp) ? _noticeSeenGet(cp + '|' + pub) : null;
        if (stamp && (e.created_at || 0) <= (stamp.created_at || 0)) {
          if (!_heldReqs.has(cp)) _heldReqs.set(cp, new Map());
          _heldReqs.get(cp).set(child, e);
          continue;
        }
        _saveChildLink({ child, name: '', churchPub: cp, ts: e.created_at || 0 });
        added++;
      }
      // A GENUINE ANSWER, OR NONE (audit of 4d7ca23, E7). This used to mark the family known whenever the
      // subscription finished — and nostr-tools finishes it for a relay that refused the connection (in a few
      // milliseconds) and for one that never answered (after ~4.4 s), so an offline phone told a parent "No
      // children linked … you can make one below". It counts only if the subscription reached EOSE AND served
      // at least one of this parent's OWN documents: those are served only over a socket authenticated as this
      // parent (canRead's own-event rule), and every member has a member: document, so a relay that sent one
      // answered for real. A timeout, a dead relay or an EOSE that served nothing proves nothing.
      if (eosed && sawOwn) { _familyAnswered.add(cp); _rebuildAnswered.add(cp); }
      _familyChanged(cp);
      resolve(added);
    };
    const sub = pool.subscribeMany(relaysForChurch(cp), [{ kinds: [30078], authors: [pub] }], {
      onevent(e) {
        if (!e || e.pubkey !== pub) return;
        sawOwn = true;
        const d = _dtag(e);
        if (!d.startsWith('trinityone/guardreq:')) return;
        const child = _hex64(d.slice('trinityone/guardreq:'.length));
        if (!child) return;
        if (!_isRetractedReq(e)) sawLive.add(child);
        const prev = newest.get(child);
        if (!prev || _newerDoc(e, prev)) newest.set(child, e);
      },
      oneose: () => finish(true),
    });
    setTimeout(() => finish(false), 9000);
  });
}
// SECURITY-AUDIT-2026-07-06 H5: cache group keys per CHURCH, not by bare group-id. Group ids are the
// low-entropy, attacker-guessable `grp<Date.now()>`; a member also joined to an attacker-run church could
// otherwise publish a church-signed `groupkey:<victimGroupId>` that clobbers the real church's cached key
// for the same id (→ DoS the encrypted group, or seal the victim's next post under the attacker's key and
// read the plaintext). Keying by `<churchPub>|<gid>` isolates each church's key space so ids can't collide.
// "<cp>|<groupId>" -> KEY RING [current, ...superseded], each Uint8Array(32), unwrapped from that church's
// envelope for me. A ring, not one key — rotation must never orphan history (see _ingestGroupKey).
const _gkeys = {};
const _gkeyTs = {};  // "<cp>|<groupId>" -> newest envelope created_at accepted (stale-drop for replayed rotations)
const _gkKey = (cp, gid) => (cp || '') + '|' + gid;
// Coalesce a subscription's emit. The universal pattern here is `onevent → byId.set(...) → emit()`, where
// emit rebuilds and re-sorts the WHOLE collection and fires a React setState — so replaying a backfill of n
// events costs O(n² log n) and n renders. Deferring to the end of the tick makes it one rebuild per batch,
// which is what the UI actually needs. (audit 2026-07-24)
// Coalesce repeated emits into one per tick. AUDIT 2026-07-25 (HIGH): this had NO cancel, so an emit queued by
// an arriving event still fired a macrotask AFTER its subscription was torn down. In the chat-unread effect that
// late emit opened a fresh `subscribeGroups` REQ that nothing would ever close — one leaked subscription per
// church switch, marching straight at the relay's 64-per-connection cap, which is the known cause of member
// names going blank. Elsewhere it painted the OLD church's groups/needs under the NEW church's header.
// The returned function carries .cancel(); every caller must call it from its unsubscribe path.
function _coalesce(fn) {
  let t = null;
  const run = function () { if (t) return; t = setTimeout(() => { t = null; try { fn(); } catch (e) { console.error('[fellowship] emit failed', e); } }, 0); };
  run.cancel = () => { if (t) { clearTimeout(t); t = null; } };
  return run;
}
// PERF (AUDIT-2026-07-24): share ONE relay subscription between callers that want the same stream. Several
// streams were opened twice because two screens each wanted them — sermons (Watch + Extras), the safety check
// and care requests (two panels each on Today). Each duplicate is a second REQ on the socket and a second full
// download of the same events, which costs a member on a metered/thin connection real money and counts against
// the relay's 64-subscriptions-per-connection cap (the cap that blanked member names once before).
//
// Late joiners get the last value immediately, so a second screen paints from memory instead of re-fetching.
// The underlying subscription closes only when the LAST caller unsubscribes, so nothing leaks.
const _sharedSubs = new Map();   // key -> { cbs:Map(token->cb), last, closer }
function _shared(key, open) {
  let e = _sharedSubs.get(key);
  if (!e) {
    // cbs is a Map keyed by a unique token, NOT a Set of functions: two screens can legitimately pass the SAME
    // callback reference (a stable setState identity), and a Set would silently collapse them — the first
    // unsubscribe would then drop cbs to 0 and close the stream under a screen still mounted. AUDIT 2026-07-25.
    e = { cbs: new Map(), last: undefined, closer: null, seq: 0 };
    _sharedSubs.set(key, e);
    // If open() throws, drop the key instead of leaving a poisoned entry (closer null, cbs empty) that every
    // later caller would join — a permanent silent-empty for the rest of the session.
    try {
      e.closer = open((v) => { e.last = v; for (const cb of [...e.cbs.values()]) { try { cb(v); } catch (err) { console.error(err); } } });
    } catch (err) { _sharedSubs.delete(key); throw err; }
  }
  return (cb) => {
    const token = ++e.seq;
    e.cbs.set(token, cb);
    if (e.last !== undefined) { try { cb(e.last); } catch (err) {} }   // paint immediately from the shared buffer
    let off = false;
    return () => {
      if (off) return; off = true;
      e.cbs.delete(token);
      // delete only if this key still maps to OUR entry: reconnectAll() clears the registry, so a stale
      // handle running its cleanup afterwards would otherwise evict a NEW, live stream belonging to someone else.
      if (!e.cbs.size) { if (_sharedSubs.get(key) === e) _sharedSubs.delete(key); const c = e.closer; e.closer = null; if (c) { try { c(); } catch (err) {} } }
    };
  };
}
const _hex = (u) => Array.from(u).map(b => b.toString(16).padStart(2, '0')).join('');
const _unhex = (h) => new Uint8Array((String(h).match(/.{1,2}/g) || []).map(x => parseInt(x, 16)));
// unwrap my entry from a key envelope and cache the group key (NIP-44, church<->me conversation key).
// SECURITY (audit 2026-07-06 #4): the envelope is church-signed, so accept it ONLY from the church key or a
// current roster steward. The unwrap uses the conversation key with the AUTHOR, so an attacker-signed
// envelope (arriving on a shared/second-church relay whose write-gate we don't control) would otherwise
// decrypt fine and let the attacker SUBSTITUTE or DELETE the group key. cp is the owning church pubkey.
function _ingestGroupKey(cp, e) {
  const d = (e.tags.find(t => t[0] === 'd') || [])[1] || ''; if (!d.startsWith(GROUPKEY_D)) return;
  if (e.pubkey !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(e.pubkey))) return;   // untrusted author
  const gid = d.slice(GROUPKEY_D.length);
  const k = _gkKey(cp, gid);
  const ts = e.created_at || 0;
  if (ts > Math.floor(Date.now() / 1000) + FUTURE_SKEW) return;   // SECURITY-AUDIT-2026-07-06 H5: a far-future envelope must not wedge future rotations via the stale-drop below
  if (ts < (_gkeyTs[k] || 0)) return;   // a lagging relay replaying an OLDER envelope can't resurrect a rotated-out key
  _gkeyTs[k] = ts;
  try {
    const env = JSON.parse(e.content || '{}');
    const mine = env.keys && pub && env.keys[pub];
    // KEY RING. Rotation used to REPLACE the single key, and _decEvt drops any message it cannot open — so the
    // moment a steward blocked someone, every earlier message in that group became unreadable on every phone,
    // permanently and silently. The care key already carried a ring for exactly this reason; the group key did
    // not, and I shipped a block()-rotates-every-group change on top of that gap. AUDIT-2026-07-27.
    // The envelope now wraps a JSON array, current key first. An older console wraps a bare hex string — accept
    // both, or updating the member app before the console would blank every encrypted group in the church.
    // The console seals the ring under `rings` and the CURRENT key alone under `keys`, so an app that predates
    // the ring still finds the bare hex it expects. Prefer the ring; fall back to whatever `keys` holds.
    const mineRing = env.rings && pub && env.rings[pub];
    if ((mineRing || mine) && sk) {
      const open = (ct) => nip44d(ct, nip44ck(sk, e.pubkey));
      const asRing = (plain) => {
        try { const p = JSON.parse(plain); if (Array.isArray(p)) { const r = p.filter(x => typeof x === 'string' && /^[0-9a-f]+$/i.test(x)); if (r.length) return r; } } catch (x) {}
        return /^[0-9a-f]+$/i.test(plain || '') ? [plain] : null;
      };
      let ring = null;
      if (mineRing) { try { ring = asRing(open(mineRing)); } catch (x) {} }
      if (!ring && mine) { try { ring = asRing(open(mine)); } catch (x) {} }
      if (ring && ring.length) _gkeys[k] = ring.map(_unhex);
    } else if (!mine && !mineRing) delete _gkeys[k];   // dropped from the group entirely → lose every key, current and old
  } catch {}
}
// ── care key (SECURITY-AUDIT-2026-07-20 H3) ───────────────────────────────────────────────────────
// One symmetric key per church, wrapped to each member with NIP-44, church-signed. It seals the identifying
// half of a care need (who it's for, the free-text notes, the recipient, dietary needs) so the relay
// operator, a seized archive and anyone who leaves can't read it — while the clear half (type, dates) still
// renders for everyone, so members can see help is needed and volunteer.
// Author discipline mirrors _ingestGroupKey exactly: the church key or one of its CURRENT rostered stewards
// only, a future-skew clamp, and a monotonic stale-drop so a lagging relay can't replay an older envelope
// over a newer one. `rev` is carried and respected now so rotation can be switched on later without a
// wire-format change; nothing rotates yet.
const _carekeys = {};    // churchPub -> Uint8Array(32)
const _carekeyRev = {};  // churchPub -> envelope revision seen
const _carekeyTs = {};   // churchPub -> newest envelope created_at accepted
function _ingestCareKey(cp, e) {
  if (e.pubkey !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(e.pubkey))) return;   // untrusted author
  const ts = e.created_at || 0;
  if (ts > Math.floor(Date.now() / 1000) + FUTURE_SKEW) return;
  if (ts < (_carekeyTs[cp] || 0)) return;
  _carekeyTs[cp] = ts;
  try {
    const env = JSON.parse(e.content || '{}');
    if ((env.rev || 1) < (_carekeyRev[cp] || 0)) return;   // never step backwards to an older key generation
    _carekeyRev[cp] = env.rev || 1;
    const mine = env.keys && pub && env.keys[pub];
    // KEY RING (audit 2026-07-24): the church rotates its care key when someone is removed, and the envelope
    // carries the current key followed by the superseded ones so a need sealed before the rotation still
    // opens. A wrapped value is a JSON array now; older envelopes hold a bare hex string — accept both.
    if (mine && sk) {
      const plain = nip44d(mine, nip44ck(sk, e.pubkey));
      let ring = null; try { const p = JSON.parse(plain); if (Array.isArray(p)) ring = p.filter(k => typeof k === 'string' && k); } catch (x) {}
      _carekeys[cp] = (ring && ring.length ? ring : [plain]).map(_unhex);
    }
    else if (!mine) delete _carekeys[cp];   // no longer keyed (removed from the church) → lose the key
  } catch {}
}
// open the sealed half of a care need; null when we hold no key (the UI shows "details hidden")
function _careOpen(cp, ct) {
  const ring = _carekeys[cp];
  if (!ring || !ring.length) return null;
  for (const key of ring) { try { return JSON.parse(nip44d(ct, key)); } catch (e) {} }   // newest first; older keys open pre-rotation needs
  return null;
}
// seal a care need's identifying half with the church care key (care-admins approving a request into a need);
// null when this device holds no care key, so the caller can refuse rather than publish PII in the clear.
function _careSeal(cp, obj) {
  const ring = _carekeys[cp];
  if (!ring || !ring.length) return null;
  try { return nip44e(JSON.stringify(obj), ring[0]); } catch { return null; }   // always seal with the CURRENT key
}
// Seal a body to an explicit set of PUBKEYS (asymmetric): one-off content key, NIP-44-wrapped to each recipient
// (incl. ourselves so we can read it back), body encrypted under that key. Used for the ask-for-help request +
// its shared thread — the sender is outside the church care-key audience, so it must wrap per-recipient.
function _sealToPubs(recips, bodyObj) {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const keyHex = _hex(keyBytes);
  let enc; try { enc = nip44e(JSON.stringify(bodyObj), keyBytes); } catch (e) { return null; }
  const keys = {};
  for (const p of [...new Set((recips || []).filter(Boolean))]) { try { keys[p] = nip44e(keyHex, nip44ck(sk, p)); } catch (e) {} }
  return { keys, enc };
}
// Reverse of _sealToPubs: unwrap our copy of the content key (conv-key with the AUTHOR) → decrypt the body.
// Returns null if we're not a recipient (a non-audience "garbage" doc) — callers use that to filter it out.
function _openSealed(o, authorPub) {
  try { const mine = o && o.keys && o.keys[pub]; if (!mine) return null; const kh = nip44d(mine, nip44ck(sk, authorPub)); return JSON.parse(nip44d(o.enc, _unhex(kh))); } catch (e) { return null; }
}
// Fetch the church's published care-team recipient roster (careteam:<cp> → [pubkeys]).
// Who may open a safety-check reply, and did we actually resolve the audience the check promised?
//
// `group` NULL means we could not establish an answer — the care-team query failed, or the stewards document
// has not arrived yet. That is NOT the same as a church with nobody on that team, and the difference matters:
// the audience is what the steward chose when they started the check, and a member replying "I need help" is
// told it reached those people. Sealing narrower and reporting success is the one failure this feature cannot
// afford, so the caller is handed `narrowed` and must say so rather than swallow it.
//
// The church key is unconditional. A reply only one volunteer's phone can open is a reply that disappears
// with that phone, and this is the feature where that phone is most likely to be lost — so a failed lookup
// degrades the reach rather than losing the disclosure.
function _safeReaders(cp, by, group) {
  const readers = [cp];
  if (Array.isArray(group)) readers.push(...group);
  if (by) readers.push(by);
  const clean = [...new Set(readers.map(x => String(x || '').toLowerCase()).filter(x => /^[0-9a-f]{64}$/.test(x)))];
  return { readers: clean, narrowed: !Array.isArray(group) };
}
// WHICH STEWARDS THE CHURCH HAS GIVEN A CAPABILITY TO. Read from the OWNER-SIGNED stewards document only,
// and mirroring the relay's own compatibility rule: a roster entry with no capabilities recorded is a FULL
// steward (`stewardCan`: `if (!caps) return true`). Diverging from that would under-trust every church whose
// roster predates capabilities. Two callers: _fetchCareTeam (below) and _fetchChildCareAudience.
async function _fetchStewardsWithCap(cp, cap) {
  try {
    const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], '#d': ['trinityone/stewards:' + cp] }]);
    let best = null;
    for (const e of (evs || [])) {
      if (e.pubkey !== cp) continue;                 // OWNER-ONLY: a steward cannot enrol themselves
      if (!best || e.created_at > best.created_at) best = e;
    }
    if (!best) return [];
    const o = JSON.parse(best.content);
    const pks = Array.isArray(o.pubkeys) ? o.pubkeys.filter(Boolean) : [];
    const caps = (o.caps && typeof o.caps === 'object') ? o.caps : null;
    const want = String(cap || '').toLowerCase();
    return pks.filter(pk => {
      if (!caps) return true;
      const c = caps[pk];
      if (!Array.isArray(c)) return true;
      return c.some(x => String(x || '').toLowerCase() === want);
    }).map(x => String(x).toLowerCase());
    // A ROSTER WE COULD NOT READ IS NOT A CHURCH WITH NO STEWARDS. Returning [] narrows the allowed set to
    // the church key alone on a transient read failure; callers treat null as "unknown". Audit 2026-09-04.
  } catch (e) { return null; }
}
async function _fetchCareTeam(cp) {
  try {
    const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], '#d': [CARETEAM_D + cp] }]);
    // TRUST THE DOCUMENT ONLY FROM AN AUTHOR THE RELAY WOULD ACCEPT. Audit 2026-09-02 #19 (backlog HIGH S1).
    //
    // This took the NEWEST careteam: document from ANY author. The relay refuses a stranger's write, so on a
    // healthy relay that is academic — but this is a client-side read over whatever a relay hands back, and
    // the whole point of the closed-network work is that a relay may not be one of ours. A newer document
    // from a stranger key decided who a care request seals to, which is who can read a member's private
    // request for help.
    //
    // The rule mirrors the relay's: the church key itself, or a steward the church has given `care` to.
    const careStewards = await _fetchStewardsWithCap(cp, 'care');
    // A ROSTER WE COULD NOT READ IS NOT A CHURCH WITH NO STEWARDS — do not narrow on a guess.
    if (careStewards === null) return null;
    const allowed = new Set([String(cp).toLowerCase(), ...careStewards]);
    let best = null, refused = 0;
    for (const e of (evs || [])) {
      if (!allowed.has(String(e.pubkey || '').toLowerCase())) { refused++; continue; }
      if (!best || e.created_at > best.created_at) best = e;
    }
    if (best) { const o = JSON.parse(best.content); if (Array.isArray(o.pubs)) return o.pubs.filter(Boolean); }
    // DOCUMENTS EXISTED AND WE REFUSED THEM ALL — that is "unknown", never "this church has nobody".
    // Found by the pre-merge audit, 2026-09-04. A careteam: written by a steward whose `care` capability was
    // later removed is rightly not trusted, but answering [] then states as a FACT that the church has no
    // care team: adult requests would seal to the church key alone while the relay still serves the team.
    if (refused) return null;
    } catch (e) { return null; }   // could not READ the roster — not the same as a church with nobody on it
    // NO DOCUMENT FOUND. That is a real answer only if we were genuinely connected when we asked. querySync
    // RESOLVES with an empty list on a relay that is unreachable, still connecting, or has not answered the
    // auth challenge — so silence is indistinguishable from "this church has named nobody" unless we check.
    // _relayAuthedAt is 0 until the relay proves who we are and is reset on every disconnect, which is the
    // same rule subscribeSafeguard states for the safeguarding lists: an empty answer from an
    // unauthenticated or unreachable relay looks exactly like a real one.
    if (!_relayAuthedAt) return null;
    return [];
}
// WHO MAY HELP A CHILD. The church's cleared-adults list (its DBS / vetting list), plus a steward the church
// gave the safeguarding job to, plus the church's own console — which stays in because the office must be a
// child's route of last resort. This is the SAME audience the relay serves a child's request to, and that is
// not a coincidence: sealing narrower than the relay serves is how Anne came to be signed up to drive Edith
// to hospital and unable to read the address (see publishCareRequest). Sealing WIDER would be worse — it
// would hand a child's disclosure, in openable form, to someone the church has not cleared.
//
// Returns null when the answer could not be ESTABLISHED, [] when the church genuinely has nobody. The caller
// must treat those differently: one is "try again", the other is "this church has not set this up yet".
async function _fetchChildCareAudience(cp) {
  let approved = null, roster = null;
  try {
    const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], '#d': [APPROVED_D + cp, 'trinityone/stewards:' + cp] }]);
    let bestA = null, bestS = null;
    for (const e of (evs || [])) {
      if (e.pubkey !== cp) continue;                                   // both are OWNER-ONLY documents
      const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
      if (d === APPROVED_D + cp) { if (!bestA || e.created_at > bestA.created_at) bestA = e; }
      else if (d === 'trinityone/stewards:' + cp) { if (!bestS || e.created_at > bestS.created_at) bestS = e; }
    }
    if (bestA) { try { const o = JSON.parse(bestA.content); if (Array.isArray(o.pubkeys)) approved = o.pubkeys.filter(Boolean); } catch (e) {} }
    if (bestS) {
      try {
        const o = JSON.parse(bestS.content);
        const pks = Array.isArray(o.pubkeys) ? o.pubkeys.filter(Boolean) : [];
        const caps = (o.caps && typeof o.caps === 'object') ? o.caps : null;
        // No capabilities recorded for a steward means a FULL steward, which is the relay's own compatibility
        // rule (stewardCan: `if (!caps) return true`). Mirroring it here keeps the two answers identical for a
        // church whose roster predates capabilities; diverging would under-seal to a steward the relay serves.
        roster = pks.filter(pk => {
          if (!caps) return true;
          const c = caps[pk];
          if (!Array.isArray(c)) return true;
          return c.some(x => String(x || '').toLowerCase() === 'safeguarding');
        });
      } catch (e) {}
    }
  } catch (e) { return null; }
  // NOTHING FOUND is a real answer only if we were genuinely connected when we asked — querySync resolves
  // empty on a relay that is unreachable, still connecting, or has not answered the auth challenge.
  if (approved === null && roster === null && !_relayAuthedAt) return null;
  return [...new Set([...(approved || []), ...(roster || [])].filter(Boolean))];
}
// WHAT DOES THIS CHURCH SAY ABOUT *ME*? Asked of the document that actually answers it, rather than inferred
// from a different one.
//
// The subscription (subscribeChurchSafeguard) delivers this member's own sealed `clearance:<pub>` and sets
// `_sgSelf`. Until it arrives, `_sgMine().known` is false — which is "we have not heard", not "not a child".
// The one place that could not afford to guess was inferring instead: an EMPTY cleared-adults list was read
// as "this church does not use safeguarding", when all it means is that nobody is cleared. Those are not the
// same sentence, and a church can easily be the second without being the first.
//
// The relay serves `clearance:<subj>` to the subject themselves (gateway.mjs, the CLEARANCE_D branch of
// canRead: `if (authed && authed === subj) return true`), so this is a question this member can always ask
// about themselves, on any relay their church uses. Asking it costs one round trip in a case that only
// arises before the subscription has delivered; inferring costs a young person their disclosure.
//
// THREE ANSWERS, and the third is not the second — the same shape used everywhere else here:
//   null            — could not establish: unreachable, unauthenticated, a record we cannot open, or a record
//                     whose AUTHOR we cannot vouch for. "There is something here and I cannot verify it" is
//                     never an absence; reading it as one is the defect audited out of here on 2026-08-31.
//   { found:false } — we asked, authenticated, and this church has published no record about this member
//   { found:true }  — the church's own word, with `minor` as it says it
//
// The future bound and the same-second tiebreak are the SAME rules subscribeChurchSafeguard and the console
// (`_beatsDoc` in src/steward.src.js) apply. Two programs that must agree cannot run different rulebooks — a
// member's phone applying a clearance the console cannot see is how the worst defect of the 2026-08-27 round
// happened. AUTHORSHIP is deliberately NOT identical to the subscription's: that one trusts any steward on
// `_churchRoster` regardless of capability, while this trusts the church key or a steward holding the
// SAFEGUARDING capability, which is exactly what gateway.mjs's CLEARANCE_D write gate accepts. The
// subscription is the wider of the two; this one matches the relay, and is fetched rather than waited for.
async function _fetchMyClearance(cp) {
  const me = _mePub();
  if (!cp || !me || !sk) return null;
  const dtag = CLEARANCE_D + me;
  const stag = 'trinityone/stewards:' + cp;
  // FETCH THE AUTHORITY, DO NOT WAIT FOR IT. Who may write a clearance used to be read out of `_churchRoster`,
  // which is filled only by _absorbRoster from the `stewards:` document arriving on _onChurchDocs — THE SAME
  // STREAM that delivers `clearance:` and sets _sgSelf. This function is only ever reached because that stream
  // has not delivered yet, so in exactly the window it exists for the roster is characteristically EMPTY, and
  // a clearance written by a delegated safeguarding steward — who is who marks a child in practice — was
  // discarded as untrusted. Audited 2026-08-31 by execution: with the roster unarrived, a marked child's
  // request was published (`toChildAudience:false`) and both uncleared care-rota members decrypted it. The
  // same run with the roster populated correctly refused. One document's arrival was the only difference.
  //
  // So ask for the roster in the SAME round trip, exactly as _fetchChildCareAudience does for the same pair of
  // documents. One querySync, one filter, no dependence on a subscription that has not arrived.
  let evs = null;
  try { evs = await pool.querySync(churchRelays(), [{ kinds: [30078], '#d': [dtag, stag] }]); }
  catch (e) { return null; }
  let bestS = null;
  const mine = [];
  for (const e of (evs || [])) {
    const d = ((e.tags.find(t => t[0] === 'd') || [])[1] || '');
    if (d === stag) { if (e.pubkey === cp && (!bestS || (e.created_at || 0) > (bestS.created_at || 0))) bestS = e; }   // OWNER-ONLY document
    else if (d === dtag) mine.push(e);
  }
  // WHO THE RELAY WOULD HAVE ACCEPTED IT FROM, and nobody else. gateway.mjs's CLEARANCE_D write gate is
  // `e.pubkey === ncp || stewardCan(e.pubkey, ncp, 'safeguarding')`, and stewardCan's `if (!caps) return true`
  // makes a steward with no recorded capabilities a FULL steward — the compatibility rule for a roster that
  // predates capabilities. Mirrored here, as _fetchChildCareAudience already mirrors it: diverging downward
  // would under-trust a steward the relay accepts, and diverging upward would believe one it refuses.
  // `writers` stays null when the roster could not be read at all, which is not the same as an empty roster.
  let writers = null;
  if (bestS) {
    try {
      const o = JSON.parse(bestS.content);
      const pks = Array.isArray(o.pubkeys) ? o.pubkeys.filter(Boolean) : [];
      const caps = (o.caps && typeof o.caps === 'object') ? o.caps : null;
      writers = new Set(pks.filter(pk => {
        if (!caps) return true;
        const c = caps[pk];
        if (!Array.isArray(c)) return true;
        return c.some(x => String(x || '').toLowerCase() === 'safeguarding');
      }));
    } catch (e) { writers = null; }
  }
  let best = null, unverified = false;
  for (const e of mine) {
    // AUTHORISED WRITERS ONLY — the church key, or one of its CURRENT stewards who holds the safeguarding job,
    // which is who marks a child in practice. Anyone may sign an event at any d-tag; without this a stranger
    // could publish "not a minor" at a child's clearance tag and have it believed.
    if (e.pubkey !== cp && !(writers && writers.has(e.pubkey))) { unverified = true; continue; }
    const ts = e.created_at || 0;
    if (ts > Math.floor(Date.now() / 1000) + 600) continue;   // no future-dated clearance; 600s, as both other readers use
    if (!best) { best = e; continue; }
    const bts = best.created_at || 0;
    if (ts < bts) continue;
    if (ts === bts && !(String(e.id || '') > String(best.id || ''))) continue;   // same second: higher id wins, not last-arrived
    best = e;
  }
  if (best) {
    // A RECORD WE CANNOT OPEN IS NOT AN ABSENCE. It is sealed to us by its author, so a failure here means
    // something is wrong with the key or the content, and the honest answer is "could not establish".
    try { const o = JSON.parse(nip44d(best.content, nip44ck(sk, best.pubkey))); return { found: true, minor: !!(o && o.minor) }; }
    catch (x) { return null; }
  }
  // A RECORD WHOSE AUTHOR WE CANNOT VOUCH FOR IS NOT AN ABSENCE EITHER, and this is the half that shipped
  // wrong. There IS a document at this member's clearance tag; all we failed at is establishing who wrote it.
  // Reporting {found:false} sends the caller on to "has this church cleared anyone?", and in a church that has
  // cleared nobody that reads as "safeguarding is not in use here" and a child is treated as an adult. The
  // three answers of this function are the point: null is "could not establish", and this is that.
  if (unverified) return null;
  // NOTHING FOUND is a real answer only if we were genuinely connected when we asked — querySync resolves
  // empty on a relay that is unreachable, still connecting, or that has not answered the auth challenge.
  if (!_relayAuthedAt) return null;
  return { found: false };
}
// WHO A REPLY REACHES IS DECIDED BY THE REQUEST, NOT BY WHOEVER IS TYPING.
//
// sendCareChat used to seal every message to the care rota. For an adult's request that is right by accident;
// for a young person's it is wrong twice over. Measured on a phone against the live relay, 2026-08-27: a
// cleared youth worker who is not also on the care rota messaged a child, the child read it and replied, and
// her reply was sealed to the rota — so the relay served him the event, he held no key, and subscribeCareChat
// dropped it as though it had never been said. The child answers and nobody comes. The same seal also wrapped
// her words, in openable form, for the very group the feature exists to keep out.
//
// The branch cannot key off the sender: publishCareRequest asks `_sgSelf.isMinor`, which is the ASKER's own
// status, and here the sender is usually the adult. So do not detect a child at all. `_sealToPubs` writes
// `{ keys: { pubkey: wrapped }, enc }` and the request's envelope has the identical shape, so the recipient
// list is sitting in the event in clear. Reuse it: a reply reaches exactly whoever the request reached, by
// construction, for adult and child threads alike, and it keeps following if the request's audience rules
// ever change again.
//
// DELIBERATELY NOT WIDENED: an adult cleared AFTER the request was made is not in that list and will not see
// the thread. Adding them would broaden a child's disclosure without the church having chosen to, and that is
// not this function's call to make. Owner asked, 2026-08-27; left narrow on purpose.
//
// AND ONLY THE ASKER'S OWN COPY COUNTS. The first version of this took the newest event at that d-tag with no
// author check, and the relay's write gate lets an ordinary member publish a `carereq:` at somebody else's
// d-tag — proven by audit, 2026-08-27: a member published at a child's request id and it was accepted. A
// hostile member who learns the id could then plant a newer request whose key list contains only themselves,
// and a steward answering from the console (which reads every request, so always receives the forgery) would
// seal their reply away from the child and from the cleared adult. That is the same "child answers and nobody
// comes" failure this function exists to prevent, re-opened from the other end. Nothing legitimately publishes
// a request on somebody else's behalf, so the asker is the only author whose copy may decide the audience.
// NEVER WRAP A KEY TO SOMEONE THIS CHURCH BLOCKED (owner, 2026-10-02: "Block means NO private access of any
// kind"). Measured with the shipped sealing code against a real relay (verify-six): after the church blocked a
// care-team member, a member's NEW ask for help was still sealed to them — careteam: still named them — and a
// child's to a blocked youth-cleared adult, because the cleared list had no block filter. The relay now refuses
// to SERVE them anything; this stops the phone handing them a key in the first place, for a relay that is
// older, or a copy that reaches them some other way.
//
// Read from the church's OWN blocklist (owner-only document, so only the church key's copy is believed). A list
// we could not read leaves the audience as it was: the relay is the gate, and refusing to send a request for
// help because one extra read failed would be the larger harm. The church key and the sender are never removed.
// Callers: publishCareRequest (the audience it seals to), sendCareChat (a reply's audience) and childCareAudience
// (what the "ask for help" screen asks before offering a child a form). Not the safety-check reply: the relay
// refuses to serve a safe: answer to a blocked reader, and that path is not changed here.
const BLOCKED_DOC = 'trinityone/blocked:';
async function _withoutBlocked(cp, list) {
  if (!Array.isArray(list) || !list.length || !cp) return list;
  let blocked = null;
  try {
    const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], authors: [cp], '#d': [BLOCKED_DOC + cp] }]);
    let best = null;
    // THE CHURCH'S OWN blocked: DOCUMENT AND NOTHING ELSE — a relay that answers with other church documents (an
    // older or a hostile one) must not get its `pubkeys` read as a blocklist and drop real readers.
    for (const e of (evs || [])) { if (e.pubkey !== cp || ((e.tags || []).find(t => t[0] === 'd') || [])[1] !== BLOCKED_DOC + cp) continue; if (!best || (e.created_at || 0) > (best.created_at || 0)) best = e; }
    blocked = new Set();
    if (best) { const o = JSON.parse(best.content || '{}'); for (const p of (Array.isArray(o.pubkeys) ? o.pubkeys : [])) blocked.add(String(p || '').toLowerCase()); }
  } catch (e) { blocked = null; }
  if (!blocked || !blocked.size) return list;
  const keep = new Set([String(cp).toLowerCase(), String(pub || '').toLowerCase()]);
  return list.filter(p => { const k = String(p || '').toLowerCase(); return keep.has(k) || !blocked.has(k); });
}
// NIP-17 BLOCKED-SENDER CHECK FOR A GIFT WRAP. A kind-1059 hides its sender from the relay, so the relay's read gate (which
// withholds a blocked pair's kind-4s) CANNOT withhold a wrap: the only place the real sender is known is HERE, after
// _unwrapDM has recovered it from the seal. This is the church's own blocklist (same document the kind-4 path is gated by on
// the relay, same one _withoutBlocked reads). It closes the sync / import bypass of the write gate: a wrap that reached the
// relay by any path other than an authed publish is dropped at the reader. Callers: subscribeThread.deliverWrap and
// subscribeDMs.handleWrap. A message from myself is never dropped. FAILS CLOSED when a blocklist exists but cannot be
// parsed or read (throws); no church selected / no blocklist document = nobody is blocked. Cached for 60s so a thread of wraps
// is one read, not one per wrap; a block therefore takes up to a minute to bite on an already-open screen (the write gate and
// the relay's kind-4 gate act at once).
let _blkCache = null;   // { cp, at, set }
async function _blockedSenderSet(cp) {
  if (_blkCache && _blkCache.cp === cp && Date.now() - _blkCache.at < 60000) return _blkCache.set;
  let set = null;
  try {
    const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], authors: [cp], '#d': [BLOCKED_DOC + cp] }]);
    let best = null;
    for (const e of (evs || [])) { if (e.pubkey !== cp || ((e.tags || []).find(t => t[0] === 'd') || [])[1] !== BLOCKED_DOC + cp) continue; if (!best || (e.created_at || 0) > (best.created_at || 0)) best = e; }
    set = new Set();
    if (best) { const o = JSON.parse(best.content || '{}'); for (const p of (Array.isArray(o.pubkeys) ? o.pubkeys : [])) set.add(String(p || '').toLowerCase()); }
  } catch (e) { set = null; }
  if (set) _blkCache = { cp, at: Date.now(), set };
  return set;
}
async function _wrapSenderAllowed(senderHex) {
  const s = String(senderHex || '').toLowerCase();
  if (!s || s === String(pub || '').toLowerCase()) return true;
  const cp = window.Fellowship.churchPub;
  if (!cp) return true;
  const set = await _blockedSenderSet(cp);
  return !!set && !set.has(s);
}
async function _fetchCareThreadAudience(cp, reqId, requesterPub) {
  if (!cp || !reqId || !requesterPub) return null;
  try {
    const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], '#d': [CAREREQ_D + reqId] }]);
    let best = null;
    for (const e of (evs || [])) {
      if (e.pubkey !== requesterPub) continue;                        // a forgery, or somebody else's thread
      if (!best || e.created_at > best.created_at) best = e;
    }
    if (!best) return null;
    const o = JSON.parse(best.content || '{}');
    const list = (o && o.keys && typeof o.keys === 'object') ? Object.keys(o.keys).filter(Boolean) : null;
    if (!list || !list.length) return null;
    const mode = ((best.tags || []).find(t => t[0] === 'aud') || [])[1] || '';
    return { pubs: list, team: mode === 'team' };     // absent tag → narrow, the safe default
  } catch (e) { return null; }
}
// Which write wins when two authors publish one church document — see src/church-doc-store.src.js.
// transparently decrypt an encrypted group message → event with plaintext content; null if it's
// encrypted and I don't hold the key (so the UI simply never sees it).
function _decEvt(cp, e) {
  if (!e.tags || !e.tags.some(t => t[0] === 'enc')) return e;
  const gid = (e.tags.find(t => t[0] === 't' && t[1] !== NET) || [])[1];
  const ring = gid && _gkeys[_gkKey(cp, gid)];   // SECURITY-AUDIT-2026-07-06 H5: this church's keys for this gid, not a collided one
  if (!ring || !ring.length) return null;
  // Current key first, then each superseded one: a message sealed before the last rotation must still open.
  // Returning null DROPS the message at both call sites, so a missing key reads as "this was never said".
  // A MEMBER-SHARED CARD IN A SEALED ROOM (share-chat-cards 2026-11-17). publishMessage seals the
  // ['card','1',json] tag's json under the SAME room key as the body and marks it ['card','1',<ciphertext>,'enc'],
  // because a kind-1's tags are public: a verse or commentary in clear tags would tell a seized relay what a sealed
  // room was reading. It opens here with the key that opened the body; a tag that will not open is DROPPED, so the
  // screen shows the body text (exactly what a build without cards shows). Every other tag passes through.
  // Inline, not a helper: tests lift this function alone, and a missing helper inside the try would drop EVERY
  // sealed message as unreadable.
  for (const key of ring) {
    let content;
    try { content = nip44d(e.content, key); } catch (x) { continue; }
    let tags = e.tags;
    if (tags.some(t => t && t[0] === 'card' && t[3] === 'enc')) {
      tags = tags.flatMap(t => { if (!(t && t[0] === 'card' && t[3] === 'enc')) return [t]; try { return [['card', t[1], nip44d(t[2], key)]]; } catch (x) { return []; } });
    }
    return { ...e, content, tags };
  }
  return null;
}
// The fields a MEMBER-shared card may carry (verse / commentary), each a capped string. Anything else is dropped,
// and a card with no text is no card. Kept in step with chatShareCard in app/screens-chat.jsx, which re-checks
// every received card before drawing it; _dmWrap/_dmUnwrap carry their own inline copy so a test can lift them.
function _chatCardClean(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x) || (x.type !== 'verse' && x.type !== 'commentary')) return null;
  const o = { type: x.type };
  for (const [k, n] of [['ref', 120], ['text', 4000], ['version', 40], ['source', 120], ['credit', 1000]]) {
    // bidi EMBEDDING/OVERRIDE/ISOLATE controls (U+202A-E, U+2066-9) and zero-width space / word-joiner / BOM-type
    // characters are stripped so a card cannot reorder or hide what it shows. The direction MARKS (LRM/RLM/ALM,
    // U+200E/F, U+061C) and ZWNJ/ZWJ are KEPT: Hebrew and Arabic Bible and commentary text uses them. Kept in step
    // with chatShareCard (app/screens-chat.jsx) and _dmWrap/_dmUnwrap
    const v = typeof x[k] === 'string' ? x[k].replace(/[\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, '') : '';
    if (v && v.length <= n) o[k] = v;
  }
  return o.text ? o : null;
}

const NET = 'trinityone';                       // network-wide tag

// ── EDITING A SENT MESSAGE ───────────────────────────────────────────────────────────────────────────────────────────
// KIND_EDIT = 1971: the AUTHOR rewrites their own already-sent GROUP chat line, in place. A regular, stored kind outside
// [0,1,4,5,7,1059,30078] and outside the [1,5] an older build subscribes to, so an old client never fetches it and keeps
// showing the original (no second bubble). Tags: ['e', origId], ['t', NET], ['t', groupId], ['p', churchPub] (+ ['enc','1']
// in a sealed room); content = the new text. Must equal KIND_EDIT in scripts/gateway.mjs and src/steward.src.js.
// A DIRECT-MESSAGE edit is not a new kind: it is an ordinary DM whose v:1 envelope carries `ed:<origCid>` (see _dmWrap).
//
// THE READ SIDE IS TWO STEPS, written INLINE in subscribeThread (editFold / editFor) because tests lift that function alone
// and a module-level helper would be a missing name there (the same rule as _decEvt); the renderer (chatFoldEdit /
// chatApplyEditTo in app/screens-chat.jsx) and the steward console carry their own copies of the same two steps:
//   fold   STASH the newest edit per origId. NO author test here: the edit may arrive BEFORE the message it edits, when the
//          target's author is not yet known. The stash carries the edit's author.
//   for    at APPLY time (the target is in hand) return the winning edit whose author IS the target's author; an edit by
//          anybody else is the forgery and is ignored.
// Newest wins; ties break on the larger event id, so any arrival order gives the same text.
const KIND_EDIT = 1971;

// ── scheduled release (steward drip): a doc with a future `publishAt` (unix sec) is withheld from
// members until that time. The relay has no "publish later", so the gate is client-side: hide future
// items, and arm a one-shot timer to re-emit the moment the soonest one becomes due (so an open app
// reveals it on time, no reload). Items with no publishAt (or one already past) are always visible.
function scheduleVisible(list) {
  const nowS = Math.floor(Date.now() / 1000);
  return list.filter(m => !m.draft && (!m.publishAt || m.publishAt <= nowS));
}
// (Relay-restart recovery lives at the APP level: app.jsx's connTick tears down and re-creates every
// church subscription on resume/online/heartbeat. The shared hubs below make that cheap — a re-open
// reuses the in-memory buffer + a persisted `since` cursor instead of re-streaming the whole corpus.)
function scheduleNextReveal(list, timer, emit) {
  if (timer) { clearTimeout(timer); timer = null; }
  const nowMs = Date.now();
  let soonest = Infinity;
  for (const m of list) { const t = (m.publishAt || 0) * 1000; if (t > nowMs && t < soonest) soonest = t; }
  if (soonest === Infinity) return null;
  return setTimeout(emit, Math.min(soonest - nowMs + 250, 2147483647));   // cap at setTimeout's max delay
}
// Relays are configurable + persisted, so pointing at a hosted wss:// relay is a settings
// change, not a code change. Default = a relay on the SAME host the app is served from, port
// 7447. That makes self-hosting on one machine work for both this device (localhost) and phones
// on the LAN (they open http://<machine-ip>:8000 -> relay at ws://<machine-ip>:7447) with no
// hardcoded IP. Production points this at the church's wss:// relay via the in-app Relays setting.
// The unified gateway (scripts/gateway.mjs) serves the app AND the relay at /relay on ONE origin,
// so the relay is reachable wherever the app is -- localhost, the LAN IP, or a public tunnel --
// with no hardcoded host and over a single tunnel. ws on http, wss on https (a tunnel).
const _loc = (typeof location !== 'undefined') ? location : null;
const RELAY_BASE = _loc && _loc.host ? _loc.host : '127.0.0.1:8090';
// No built-in default relay: a member has NO relay until they join a church, at which point the
// church's relay is added from its invite (?relay=…). Relays are church-managed, not user-managed —
// the in-app list is read-only. (The web build served from a church's own gateway is the one
// exception: it can derive its relay from its origin, since it's literally served by that church.)
const _native = !!(typeof window !== 'undefined' && window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
// A static CDN host (GitHub Pages / Cloudflare Pages / Netlify) is NOT a church gateway — it serves no
// relay on its origin. Treat it like native: start blank, and let the relay arrive only with the
// invite when a church is joined. Only a real self-hosted gateway derives its relay from its origin.
const _staticHost = !!(_loc && _loc.host && /\.(github\.io|pages\.dev|netlify\.app)$/i.test(_loc.host));
const _originRelay = (!_native && !_staticHost && _loc && _loc.host) ? (((_loc.protocol === 'https:') ? 'wss://' : 'ws://') + RELAY_BASE + '/relay') : null;
const DEFAULT_RELAYS = _originRelay ? [_originRelay] : [];   // native / static host = blank until a church is joined
// The TrinityOne shared-relay pool — relays we operate that every church can use out of the box.
// Members fan out across all of them (publish + read), so the church stays reachable if any one is
// down. Also the fallback when a church is joined by bare npub (no relay in the link) and we have none
// yet (e.g. the CDN-hosted app), so its name + groups resolve. Add a host's wss URL here once it joins
// the pool — these relays don't sync to each other, so clients write to all of them.
// ⚠ COMPILE-TIME TEST-RELAY OVERRIDE (live-sim isolation, "option B"). A build made with
// TRINITY_TEST_RELAY=wss://… (esbuild --define:__TEST_RELAY__, see scripts/build-fellowship.sh) makes the WHOLE
// shared canonical pool that ONE relay — so EVERY consumer (the export window.Fellowship.CANONICAL_RELAYS, the
// follow path app/app.jsx:~1105 which addRelay()s F.CANONICAL_RELAYS, churchRelaysRaw, and each
// `CANONICAL_RELAYS.includes` shared-pool check) routes to the isolated test relay and NOT app.trinityone.church.
// In every normal/Release build __TEST_RELAY__ is "" so this is byte-for-byte the old value. ADMISSION IS
// UNTOUCHED: _netRelays / churchRelays() still require the relay to PROVE its identity key, and the pin list
// (CANONICAL_RELAY_PUBS) is not edited — an unpinned test relay is admitted the ordinary way (it proves our key,
// root 2), never as a pinned canonical. The `'wss://app.trinityone.church/relay'` literal stays inline so the
// is-this-relay-one-of-ours pin guardian still reads the shipped canonical URL. `typeof` guards the define so a
// test that evaluates this with __TEST_RELAY__ absent keeps the production path.
// ⚠ RELAY SESSION: review against reference/RELAY-ADMISSION.md before merge.
// (History, now in git: a dead ts.net path to the same box was removed 2026-11-10 (D0); dev-box 2026-06-25; NAS 2026-06-17.)
// The regex lives in its own statement so the CANONICAL_RELAYS line stays a clean, regex-free literal the
// is-this-relay-one-of-ours pin guardian can parse (it reads the quoted canonical URL out of that statement).
const _TEST_RELAY_OVERRIDE = (typeof __TEST_RELAY__ !== 'undefined' && /^wss:\/\//i.test(__TEST_RELAY__)) ? __TEST_RELAY__ : '';
const CANONICAL_RELAYS = _TEST_RELAY_OVERRIDE ? [_TEST_RELAY_OVERRIDE] : ['wss://app.trinityone.church/relay'];   // a8 / master-01 via Cloudflare — primary (own domain, pinned)
const CANONICAL_RELAY = CANONICAL_RELAYS[0];   // back-compat: the primary shared relay
// Church content (members, groups, plans, devotionals) must stay reachable on the church's SHARED relays
// even when the member also runs a private/home relay — otherwise a relay split (groups on one relay,
// member-joins on another) makes a screen load partial/empty. So we read church docs from the union of
// the member's own relays + the canonical pool, fanning the query across all of them.
// THE CANDIDATE LIST — every address this church might use, guards intact and never empty. It is what the
// background verifier works from, what the Relays sheet shows, and what the membership document is READ over
// (see churchRelayNet): a reader built on the FILTERED list could never learn about the box that would admit
// itself, which is the §6-bis deadlock one level down from enrolment. Nothing publishes over this.
// (The test-relay override now lives in the CANONICAL_RELAYS const above, so this stays the original one-liner —
// it, and every other consumer of CANONICAL_RELAYS, picks up the isolated pool automatically.)
function churchRelaysRaw() { return [...new Set([...(window.Fellowship.relays || []), ...CANONICAL_RELAYS])]; }
// THE PUBLISH SET — the same list with the C4 gate applied, AFTER the never-empty guards above. May be
// empty, and when it is, every caller takes the failure it already had: a chat message, DM or join queues in
// the outbox; a care request comes back not-sent. See src/relay-net.src.js for why the order is this way
// round and why nothing here builds a queue.
function churchRelays() {
  // NOT ANOTHER CHURCH'S BOX (PR #7 audit, H-3): the active church's reads and writes skip a box another
  // church's signed document put on this phone. See _otherChurchesNetDocRows.
  const foreign = _otherChurchesNetDocRows(window.Fellowship.churchPub);
  return _netRelays(churchRelaysRaw().filter(u => !foreign.has(u)));
}
// THE BOXES ON THIS PHONE THAT BELONG TO A DIFFERENT CHURCH (PR #7 audit, finding H-3).
//
// The candidate list (window.Fellowship.relays) is ONE list for every church a member follows. When church A's
// signed relay-net document added A's own box, that box was then used for church B too: B's reads went to it,
// and B's writes — which A's box refuses, and records for ever in its rejected.log as "this member's key wrote
// trinityone/member:<B>". A seizure of A's box then told whoever held it which OTHER churches A's members
// belong to.
//
// This answers "which candidates must church `cp` not use": every address adoptChurchNetDocAddresses recorded
// for ANOTHER church (trinityone.relays.netdoc, written there — the same key string), unless this church also
// claims it — its own record (a box both churches sign: mutual hosting), its invite/kind-10002 boxes
// (churchboxes / _churchRelays, READ only, never written), or the shared pool. Addresses the member typed are
// never recorded, so they are never excluded. With no record at all, or no church, the answer is empty and
// every list is exactly what it was before.
//
// This deliberately leaves churchRelaysRaw() — the UNGATED bootstrap read (RELAY-ADMISSION trap 3) — alone.
function _otherChurchesNetDocRows(cp) {
  const out = new Set();
  if (!cp) return out;
  try {
    const rec = JSON.parse(localStorage.getItem('trinityone.relays.netdoc') || '{}') || {};
    const mine = (rec[cp] && rec[cp].rows) || {};
    let boxes = []; try { boxes = _loadChurchBoxes(cp) || []; } catch (e) { boxes = []; }
    const live = _churchRelays.get(cp);
    for (const c of Object.keys(rec)) {
      if (c === cp || !rec[c] || !rec[c].rows || typeof rec[c].rows !== 'object') continue;
      for (const u of Object.keys(rec[c].rows)) {
        if (mine[u] || boxes.includes(u) || (live && live.has && live.has(u)) || CANONICAL_RELAYS.includes(u)) continue;
        out.add(u);
      }
    }
  } catch (e) {}
  return out;
}
// THE CHURCH'S OWN LIST, GATED - narrower than churchRelays() on purpose, for traffic that must go only to
// the relays THIS church is on. churchRelays() unions CANONICAL_RELAYS in, which is right for church content;
// it is wrong for a member's personal unread marks (owner, DOMAIN.md 2026-10-13: "Marks should only go to the
// relays the church is on"). The gate records the canonical roots under scope '' and admits them for ANY church,
// so a church that deliberately removed a shipped address would otherwise have it dialled again. Admission is
// unchanged (_netRelays); only the candidate set is smaller. Never wider than churchRelays().
function churchOwnProvedRelays() { return _netRelays([...new Set(window.Fellowship.relays || [])]); }

// ── IS THIS RELAY ONE OF OURS? (closed-network plan C3 — the predicate; C4's gate consumes it below) ───
//
// The serving origin, for the same-origin root. '' when the page was NOT served by anything that could be a
// relay, and both cases are already decided a few lines above for the relay list itself: a Capacitor APK,
// where location.host is the literal string "localhost" and the page came out of the app bundle rather than
// off a network; and a static CDN host, which serves no relay on its origin. Passing '' can only refuse, so
// an unknown origin is fail-closed. Reusing _native/_staticHost rather than re-deriving them keeps the two
// answers to "could this origin be our relay?" from drifting apart.
function _adoptionOrigin() {
  if (_native || _staticHost || !_loc || !_loc.host) return '';
  return _loc.protocol + '//' + _loc.host;
}
// This church's own signed membership entries, cached briefly.
//
// IN MEMORY AND SHORT-LIVED ON PURPOSE. §5's persisted verified-set — the thing that lets a boot with no
// network still know what it knew yesterday — belongs to the gate that would otherwise re-decide under time
// pressure (plan C4). Nothing here decides anything yet, so persisting a membership answer now would ship a
// cache with no reader and a stale-data question nobody has to answer.
const _relayNetCache = new Map();   // cp -> { at, entries, docAt } (docAt: the signed document's created_at, 0 if none came back)
const RELAY_NET_TTL_MS = 60000;
async function churchRelayNet(cp, opts) {
  if (!cp) return [];
  const c = _relayNetCache.get(cp);
  if (c && !(opts && opts.fresh) && (Date.now() - c.at) < RELAY_NET_TTL_MS) return c.entries;
  let entries = [];
  try {
    // RAW, NOT THE PUBLISH SET. This read is what ADMITS a relay, so it must not be routed through the gate
    // it feeds — a church's own box would be excluded, therefore never asked for the document that names it,
    // therefore excluded for ever. Same rule and same reason as the console's enrolment census (plan §6-bis).
    const evs = await pool.querySync(churchRelaysRaw(), [{ kinds: [30078], authors: [cp], '#d': [RELAY_NET_D] }]);
    // NEWEST WINS, AND ONLY THE CHURCH'S OWN SIGNATURE COUNTS. The author filter is in the REQ, but a relay
    // is not obliged to honour a filter and this document decides who the church's data may reach — so the
    // author is re-checked here rather than assumed from what came back.
    let best = null;
    for (const e of (evs || [])) {
      if (!e || e.pubkey !== cp) continue;
      // A TIE IN created_at GOES TO THE LOWEST id, as the servers decide it (NIP-01), so two phones that were
      // answered in a different order still settle on the same list (G3 3.3).
      if (!best || (e.created_at || 0) > (best.created_at || 0)
        || ((e.created_at || 0) === (best.created_at || 0) && String(e.id || '') < String(best.id || ''))) best = e;
    }
    entries = best ? parseRelayNet(best.content) : [];
    // `docAt`: the signed document's own created_at, 0 when no relay returned one. It is what separates
    // "the church signed an EMPTY list" from "nobody answered" — the first may revoke a box, the second
    // never does (adoptChurchNetDocAddresses).
    _relayNetCache.set(cp, { at: Date.now(), entries, docAt: best ? (best.created_at || 0) : 0 });
  } catch {
    // Unreachable is NOT "the church has no relays". Return the last answer if we have one and leave the
    // cache alone so the next call retries, rather than caching an empty list over a real membership.
    return c ? c.entries : [];
  }
  return entries;
}
// The predicate itself. See src/relay-net.src.js for the three roots and why none of them is us.
function isNetworkRelay(cp, url) {
  return _isNetworkRelay(cp, url, {
    verify: verifyRelayIdentity,
    netEntries: churchRelayNet,
    origin: _adoptionOrigin(),
    pins: CANONICAL_RELAY_PUBS,
  });
}

// ── STEP 1 (MEMBER SIDE): KEEP THE ADDRESSES THE CHURCH HAS ALREADY SIGNED ───────────────────────────────
//
// PLAN-relay-address-gossip-2026-10-22 §4, the member half of step 1 — the mirror of the console's
// adoptNetDocAddresses (src/steward.src.js, commit b759bfa4). Measured 2026-10-22 on two phones: a steward
// typed the church's own relay into one console; a member who had ALREADY followed that church never learned
// it. `churchRelayNet` already reads the church's signed relay-net document (d = trinityone/relay-net) and
// carries each box's pubkey + url — but it was read for the admission gate's `netEntries` dep alone: the KEY
// was used to admit and the ADDRESS was thrown away. This keeps the address, so an existing member's phone
// can dial a box the church added after the member joined, without anyone re-following or re-typing anything.
//
// FIVE THINGS THIS DELIBERATELY DOES NOT DO (each is a known failure mode — see the console commit):
//
//  · IT DOES NOT WRITE `_churchRelays`. That map is relaysForChurch's list of the church's adopted OWN relays,
//    and `_applyChurchList` revokes anything in it that is not in the newest kind-10002 list — which a
//    doc-discovered address never is — so putting one there produces a remove/re-add loop with a pool.close
//    on every churn (the Phase 3 audit's finding). This writes ONLY window.Fellowship.relays, via addRelay.
//  · IT DOES NOT WRITE `_saveChurchBoxes` / trinityone.churchboxes either — it stays a candidate-only mirror
//    of the console, which writes only its own extra-relays store. The invite path (adoptInviteRelays) does
//    write churchboxes; this one does not, on purpose.
//  · IT DOES NOT GATE THE BOOTSTRAP READ. churchRelayNet still reads over churchRelaysRaw() (unfiltered) —
//    RELAY-ADMISSION trap 3: the proof a box is ours is a document read from a box not yet proved, so gating
//    that read deadlocks the bootstrap. This only ever ADDS candidates to the list that read already sees.
//  · IT DOES NOT DROP THE SHARED POOL. CANONICAL_RELAYS/DEFAULT_RELAYS are skipped here and appended
//    unconditionally elsewhere (churchRelaysRaw), so a church is never isolated from the shared relays
//    (owner decision 2026-10-23). Nothing here touches relaysForChurch / publishSetFor / churchRelaysRaw.
//  · IT DOES NOT MATCH ON THE URL. Admission is the KEY the box proves at the address dialled
//    (RELAY-ADMISSION trap 2). The entry's url is only a hint about where to look; the entry's pubkey is
//    checked against what the box proves, and then the member admission predicate decides.
//
// THE DIALLING FORM — copied verbatim from the console's _netDocDialUrl (b759bfa4), because the document's
// `url` arrives in the same four shapes here. scripts/gateway.mjs destroys any upgrade whose path is not
// exactly /relay, so an origin with no path connects to nothing; every entry is reduced to its origin and
// given the one path the relay answers at, the scheme carried through (http→ws, https→wss), and anything
// with a leftover path, query, fragment or userinfo dropped rather than guessed at.
function _netDocDialUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  if (!/^wss?:\/\//i.test(s)) return '';
  s = s.replace(/\/+$/, '').replace(/\/relay$/i, '').replace(/\/+$/, '');
  if (!/^wss?:\/\/[^/\s?#@]+$/i.test(s)) return '';
  return s + '/relay';
}
// IS THIS ADDRESS ALREADY A CANDIDATE, UNDER ANY SPELLING THIS PHONE USES? addRelay refuses only an exact
// string repeat of something already in window.Fellowship.relays, so the normalisations that disagree at the
// edges are checked here too. The console uses relayAddrKey (scheme-blind) AND normalizeURL; grepped at this
// commit, `relayAddrKey` is NOT imported in src/fellowship.src.js (it lives in relay-net.src.js and is not
// re-exported here) while `normalizeURL` IS (from nostr-tools/utils). So this uses the fallback the brief
// names: exact-string compare, normalizeURL compare, and a compare of the _netDocDialUrl-canonical form —
// which collapses a trailing slash, a bare slash and a /relay suffix, and is scheme-sensitive. Compared
// against churchRelaysRaw() (window.Fellowship.relays ∪ CANONICAL_RELAYS) so neither a shared-pool spelling
// nor a typed address gets a second row.
function _alreadyAMemberCandidate(u) {
  const n = (x) => { try { return normalizeURL(x); } catch (e) { return ''; } };
  const d = (x) => { try { return _netDocDialUrl(x); } catch (e) { return ''; } };
  const vn = n(u), vd = d(u);
  let list = []; try { list = churchRelaysRaw(); } catch (e) { list = []; }
  for (const r of list) {
    if (!r) continue;
    if (r === u) return true;
    if (vn && n(r) === vn) return true;
    if (vd && d(r) === vd) return true;
  }
  return false;
}
// HOW FAR THIS PATH MAY GROW THE MEMBER CANDIDATE STORE. Chosen here, 2026-10-22 — NOT copied from a
// pre-existing constant: the plan cited a `CHURCH_BOXES_MAX = 8` and there is no such bound in this tree
// (_saveChurchBoxes is uncapped). The console chose 8 for the same reason; this matches it so the two sides
// churn the same way. It bounds window.Fellowship.relays AS A WHOLE, so a box behind a free tunnel — a new
// provable address on every restart — cannot grow the list for ever at one dial per dead address per read.
const MEMBER_NETDOC_ADOPT_MAX = 8;
// Module-level re-entrancy guard. setChurch is on the launch/foreground/unlock/online/resume/90s-beat effect
// (app.jsx, keyed [activeChurch, churches, connTick]), so this fires-and-is-never-awaited repeatedly; the
// guard + churchRelayNet's 60s cache + the _alreadyAMemberCandidate short-circuit keep repeated ticks cheap.
let _adoptingNetDoc = false;
// THE MERGE. Fire-and-forget from setChurch (see there); never awaited, so a slow or dead box cannot delay a
// church switch, and it is safe to run twice because every step is idempotent.
// TAKE A REVOKED ADDRESS OFF THIS PHONE (adoptChurchNetDocAddresses, PR #7 audit H-2) — but never one that
// something else still needs: the shared pool, another church's doc-adopted box, any church's invite or
// kind-10002 boxes. The same refusals as _maybeDropRelay, plus the doc records of the other churches. Kept out
// of adoptChurchNetDocAddresses so that function still never so much as names _churchRelays or churchboxes
// (its tests assert it does not write them; this only reads them).
function _dropRevokedNetDocRows(cp, gone, rec) {
  let boxes = {}; try { boxes = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || '{}') || {}; } catch (e) { boxes = {}; }
  const stillNeeded = (u) => {
    if (CANONICAL_RELAYS.includes(u) || DEFAULT_RELAYS.includes(u)) return true;
    for (const c of Object.keys(rec || {})) { if (c !== cp && rec[c] && rec[c].rows && rec[c].rows[u]) return true; }
    for (const c of Object.keys(boxes)) { if (Array.isArray(boxes[c]) && boxes[c].includes(u)) return true; }
    for (const [, m] of _churchRelays) { if (m && m.has && m.has(u)) return true; }
    return false;
  };
  // THE GATE FORGETS THIS CHURCH'S PROOF OF EVERY ADDRESS IT REVOKED (G3 3.2), including one another church still
  // signs and which therefore stays on the phone: forgetScope removes only THIS church's scope, so the other
  // church keeps its own proof.
  for (const u of (gone || [])) { try { _gate.forgetScope(u, cp); } catch (e) {} }
  const drop = (gone || []).filter(u => !stillNeeded(u));
  if (!drop.length) return [];
  const now = window.Fellowship.relays || [];
  if (now.some(u => drop.includes(u))) window.Fellowship.setRelays(now.filter(u => !drop.includes(u)));
  try { pool.close(drop); } catch (e) {}
  return drop;
}
// A NEW MEMBER'S JOIN CAN LEAVE BEFORE THE CHURCH'S OWN BOX IS KNOWN (PR #8-14 audit, H-1 timing). The follow flow
// calls announceMembership as soon as the invite proof lands; adoptChurchNetDocAddresses is fire-and-forget from
// setChurch and finishes LATER, and publishSetFor only includes the church's signed box once adoption has filled
// _relayNetCache and the gate has proved the key. So the join went to [invite box, shared], succeeded there, and
// nothing ever retried: the church's own box held no join until the next heartbeat or the next write.
//
// So: when adoption leaves publishSetFor(cp) holding a box it did not hold when adoption started, send the
// membership again. THE SIGNAL FOR "ALREADY ANNOUNCED" IS _joinSentFor(cp), not the heartbeat key
// (`trinityone.hb:<npub>` is keyed by church, not identity, and is wiped on every lock — see _joinSentFor), and
// not a flag of our own: _joinSent is set in exactly one place, after a relay ACCEPTED this identity's announce
// for this church, which only the follow flow does after checkChurch said 'church' (the M-9 rule: a non-church
// npub must never get a membership doc), and leaveMembership clears it. Nothing here announces for a church
// that has not already been announced for.
//
// At most once per box per launch (_memberResent), never awaited, never blocks the first join (it runs after
// adoption, which is itself fire-and-forget), and it writes nothing of its own: not _churchRelays, not
// churchboxes. A box that makes the set no wider is not a reason to send anything.
const _memberResent = new Set();   // cp|url -> membership already re-sent for this box THIS launch
async function _resendMembershipToNewBoxes(cp, before) {
  try {
    if (!cp || window.Fellowship.churchPub !== cp) return;
    if (!_joinSentFor(cp)) return;
    // THE GATE MUST HAVE PROVED THE BOX BEFORE publishSetFor WILL NAME IT. adoption's own proof is private to it
    // (it goes through the member predicate with a one-off verify), so the gate learns the box only when its own
    // background proof lands — later than this line. Wait for that proof here (this whole function is
    // fire-and-forget, so nothing the member does waits on it); admission is unchanged, this only asks sooner.
    try { await _gate.refresh(window.Fellowship.relays || [], cp); } catch (e) {}
    if (window.Fellowship.churchPub !== cp) return;
    // …AND ASK AGAIN AFTER THE WAIT. The first _joinSentFor above was read BEFORE the await. leaveMembership
    // publishes its tombstone and clears _joinSent without touching churchPub, so a Leave tapped while the gate
    // refresh was in flight passed the churchPub check and announceMembership then published a fresh join NEWER
    // than the tombstone: a leaver re-joined. Nothing awaits between this line and announceMembership's signing.
    if (!_joinSentFor(cp)) return;
    const after = publishSetFor(cp);
    if (!after.length) return;
    const gained = after.filter(u => !before.includes(u) && !_memberResent.has(cp + '|' + u));
    if (!gained.length) return;
    for (const u of gained) _memberResent.add(cp + '|' + u);
    const p = window.Fellowship.announceMembership(cp);
    if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}
// THE OTHER HALF OF THE SAME WINDOW (measured on a phone 2026-10-26, from the relays' own stores): the join was
// published at 19:33:32 to [invite box, shared]; the church's own box was proved and adopted at ~19:33:35 (the
// member's name doc published then DID reach it, and it refused it: "not a member"); and
// _resendMembershipToNewBoxes, run at the end of that adoption, read _joinSentFor(cp) while the join's ack was
// still in flight, saw false and returned. Nothing re-sent, so the church's box held no join until a relaunch.
// So announceMembership also looks, at the moment it marks the join sent, at what the church's set has become
// SINCE the set it published to. Synchronous (publishSetFor only names boxes the gate has already proved, so there
// is nothing to wait for), fire-and-forget, shares _memberResent with the path above so a box is sent to at most
// once per launch by either, and re-checks the leaving state at send time.
// A Leave that landed WHILE the join was in flight clears _joinSent, and then the late ack marks it sent again, so
// _joinSentFor alone cannot tell a leaver from a member: _leaveGen counts leaves, and a changed count means "left".
var _leaveGen = {};   // cp -> number of leaveMembership tombstones published for it this launch
function _resendJoinToBoxesGainedInFlight(cp, sentTo, gen) {
  try {
    if (!cp || window.Fellowship.churchPub !== cp) return;
    if ((_leaveGen[cp] || 0) !== gen) return;   // left while the join was in flight: never re-join someone
    if (!_joinSentFor(cp)) return;   // left (or never sent): never re-join someone
    const after = publishSetFor(cp);
    if (!after.length) return;
    const gained = after.filter(u => !sentTo.includes(u) && !_memberResent.has(cp + '|' + u));
    if (!gained.length) return;
    for (const u of gained) _memberResent.add(cp + '|' + u);
    const p = window.Fellowship.announceMembership(cp);
    if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}
// A SECOND PASS, ASKED FOR WHEN THE CANDIDATE SET GROWS (first-session bug, measured on a phone 2026-10-26).
// On the follow tick the invite relay is not yet in the list, so the first read asks only the shared relays,
// finds no document, and churchRelayNet caches that empty answer (docAt 0) for a minute — and nothing asked
// again once the invite relay was proved, so the church's own box was not adopted until the next launch.
// `opts.again` (set by adoptInviteRelays when it admits an address) drops a cached answer that held NO
// document — never one that held a real document, whose read did not depend on the missing relay — and, if a
// pass is already running, queues exactly one follow-up for that church instead of being skipped.
const _netDocAgain = new Set();
async function adoptChurchNetDocAddresses(cp, opts) {
  if (!cp) return [];
  const again = !!(opts && opts.again);
  if (_adoptingNetDoc) { if (again) _netDocAgain.add(cp); return []; }
  _adoptingNetDoc = true;
  if (again) { const c0 = _relayNetCache.get(cp); if (c0 && !c0.docAt) _relayNetCache.delete(cp); }
  // WHAT THIS PATH ADDED, AND FOR WHICH CHURCH AND KEY — so a box the church later TAKES OUT of its signed
  // document can be taken off this phone again (PR #7 audit, finding H-2). Without it the address stayed in
  // window.Fellowship.relays for ever: re-admitted under the `software` root, still sent this member's writes,
  // AUTH and IP long after the steward pressed Remove and was told it was gone.
  //
  // `trinityone.relays.netdoc` = { [churchPub]: { hw: <newest document created_at seen>, rows: { [url]: <key> } } }.
  // ONLY ADDRESSES THIS FUNCTION ADDED are recorded, so revocation can never take away a relay the member
  // typed, an invite relay, or the shared pool. NOT IN ANY BACKUP: app/backup.jsx exports members by an
  // allowlist (MEMBER_PREFIXES), and `trinityone.relays` is deliberately absent from it — the same reason the
  // candidate list and the gate's verified set stay out (closed-network plan C5): routing is rebuilt from the
  // church's own signed document, never from a file.
  const NETDOC_KEY = 'trinityone.relays.netdoc';
  const readRec = () => { try { const o = JSON.parse(localStorage.getItem(NETDOC_KEY) || '{}'); return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {}; } catch (e) { return {}; } };
  const writeRec = (o) => { try { localStorage.setItem(NETDOC_KEY, JSON.stringify(o)); } catch (e) {} };
  let before = [];
  try { before = publishSetFor(cp); } catch (e) { before = []; }
  try {
    let entries;
    try { entries = await churchRelayNet(cp); } catch (e) { return []; }
    if (window.Fellowship.churchPub !== cp) return [];   // the church switched while we read
    // THE REVOCATION, before anything is added. Only on a document that was REALLY READ (docAt > 0 — a relay
    // returned the church's signed event): "nobody answered" is never "the church removed its box". And only
    // on a document at least as new as the newest this phone has acted on (`hw`), so a relay serving an
    // older copy cannot put back a box the church has since removed — the rollback the audit's hardening
    // note names.
    const cached = _relayNetCache.get(cp);
    const docAt = (cached && cached.docAt) || 0;
    if (docAt > 0) {
      const rec = readRec();
      const mine = (rec[cp] && typeof rec[cp] === 'object') ? rec[cp] : { hw: 0, rows: {} };
      if (!mine.rows || typeof mine.rows !== 'object') mine.rows = {};
      if (docAt < (Number(mine.hw) || 0)) return [];      // an older copy than one already acted on: ignore it whole
      mine.hw = docAt;
      // MATCHED ON THE KEY (RELAY-ADMISSION trap 2): a row goes when the KEY it was adopted for is no longer
      // signed. A box that merely moved address keeps its key and is not revoked here.
      const signedKeys = new Set((entries || []).map(e => String((e && e.pubkey) || '').toLowerCase()).filter(Boolean));
      const gone = Object.keys(mine.rows).filter(u => !signedKeys.has(String(mine.rows[u] || '').toLowerCase()));
      for (const u of gone) delete mine.rows[u];
      rec[cp] = mine;
      writeRec(rec);
      if (gone.length) _dropRevokedNetDocRows(cp, gone, rec);
    }
    const added = [];
    // OWN-FIRST ORDERING IS EMERGENT, NOT AN EXPLICIT SORT. This loop adopts `entries` in document order and stops
    // at MEMBER_NETDOC_ADOPT_MAX, so WHICH boxes fill a phone's 8 slots depends entirely on that order. Today the
    // church's OWN box lands first because the console signs it (enrolRelayNet) before the background B2 auto-join
    // pass APPENDS community boxes — relay-net is built own-then-community, so a phone keeps its own box. Nothing
    // here enforces that: a future writer that PREPENDED a community key to the relay-net document would make a
    // phone fill its cap community-first and could push the church's own box past slot 8. If that ever matters,
    // sort own-first HERE rather than relying on the document's accidental order.
    let _syncDirCache = null;
    for (const e of (entries || [])) {
      let u = _netDocDialUrl(e && e.url);
      if (!u) continue;
      // NO CLEARTEXT. Every other route a phone learns a box by refuses anything but wss:// (adoptInviteRelays,
      // resolveRelayName, kind-10002 `r` tags); a console served over plain http signs a ws:// origin, and dialling
      // it would send AUTH and church traffic unencrypted across the parish wifi (PR #7 audit, M-4). Loopback is
      // the one exception: it never leaves the device.
      if (/^ws:/i.test(u) && !/^ws:\/\/(127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost|\[::1\])(:\d+)?\/relay$/i.test(u)) continue;
      // The shared pool is added unconditionally by churchRelaysRaw; a second spelling of it only buys a dial.
      if (CANONICAL_RELAYS.includes(u) || DEFAULT_RELAYS.includes(u)) continue;
      // A BOX TWO CHURCHES BOTH SIGN (mutual hosting — DOMAIN: churches host each other). It is already on this
      // phone because ANOTHER church's document put it there, and is recorded under that church only — so
      // _otherChurchesNetDocRows would keep it out of THIS church's read and publish sets. Claim it for this
      // church too: prove the key this church signed, record it, add nothing to the list (it is already there).
      let claimOnly = false;
      try {
        const r0 = readRec();
        const elsewhere = Object.keys(r0).some(c => c !== cp && r0[c] && r0[c].rows && r0[c].rows[u]);
        const mineAlready = !!(r0[cp] && r0[cp].rows && r0[cp].rows[u]);
        claimOnly = elsewhere && !mineAlready && _alreadyAMemberCandidate(u);
      } catch (err) { claimOnly = false; }
      // THE SAME BOX AT A NEW ADDRESS (PR #7 audit, M-1). A box behind a free tunnel comes back on a new address
      // every restart, and the church re-signs the SAME key there. Each old address this path recorded for this
      // church under that key is REPLACED, not kept beside it: kept, they filled the cap after about five
      // restarts (so the box's live address was never adopted again) and were dialled on every publish and read.
      // So a replacement is not held back by the cap — it does not grow the list — and the old rows go once the
      // new address has proved the key (below). Matched on the KEY, never the URL (RELAY-ADMISSION trap 2).
      const wantKey = String((e && e.pubkey) || '').toLowerCase();
      let moved = [];
      try {
        const r1 = readRec();
        const rows = (r1[cp] && r1[cp].rows) || {};
        moved = Object.keys(rows).filter(x => x !== u && String(rows[x] || '').toLowerCase() === wantKey);
      } catch (err) { moved = []; }
      if (!claimOnly && !moved.length && (window.Fellowship.relays || []).length >= MEMBER_NETDOC_ADOPT_MAX) break;
      if (!claimOnly && _alreadyAMemberCandidate(u)) continue;
      // THE BOX AT THAT ADDRESS MUST PROVE THE KEY THE ENTRY NAMES (RELAY-ADMISSION trap 2). Without this a
      // recycled tunnel hostname answering with a DIFFERENT key would be adopted. verifyRelayIdentityDetailed
      // tells "unreachable" apart from "answered, not ours"; the proof is reused one line down so the address
      // is proved and admitted in ONE round trip (the invite-path idiom, adoptInviteRelays).
      let detail;
      try { detail = await verifyRelayIdentityDetailed(u); } catch (err) { detail = { proof: null, reached: false }; }
      let proof = detail && detail.proof;
      if (!proof && !detail.reached) {
        let resolvedUrl = null;
        if (e.name) {
          try {
            const resolved = await window.Fellowship.resolveRelayName(e.name);
            if (resolved && resolved.url && resolved.url !== u) resolvedUrl = resolved.url;
          } catch (err) {}
        }
        if (!resolvedUrl) {
          try {
            const dir = _loadRelayDir();
            const wantKey = String((e && e.pubkey) || '').toLowerCase();
            for (const [, rec] of Object.entries(dir.byHandle || {})) {
              if (String(rec.pub || '').toLowerCase() === wantKey && rec.url && rec.url !== u) { resolvedUrl = rec.url; break; }
            }
          } catch (err) {}
        }
        if (!resolvedUrl) {
          try {
            const wantKey = String((e && e.pubkey) || '').toLowerCase();
            if (!_syncDirCache) {
              for (const cu of CANONICAL_RELAYS) {
                const base = cu.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/relay\/?$/i, '');
                const ctrl2 = new AbortController();
                const to2 = setTimeout(() => { try { ctrl2.abort(); } catch (e2) {} }, 8000);
                try {
                  const r2 = await fetch(base + '/relay-names/sync?since=0', { cache: 'no-store', signal: ctrl2.signal });
                  clearTimeout(to2);
                  if (r2 && r2.ok) { _syncDirCache = await r2.json(); break; }
                } catch (e2) { clearTimeout(to2); }
              }
              if (!_syncDirCache) _syncDirCache = { records: [] };
            }
            for (const ev of (Array.isArray(_syncDirCache.records) ? _syncDirCache.records : [])) {
              const rec = _verifyDirRecord(ev);
              if (!rec || rec.pub !== wantKey) continue;
              if (rec.url && rec.url !== u) {
                resolvedUrl = rec.url;
                if (rec.handle && !e.name) e.name = rec.handle;
                break;
              }
            }
          } catch (err) {}
        }
        if (resolvedUrl) {
          const normalized = _netDocDialUrl(resolvedUrl);
          if (normalized) {
            moved.push(u);
            u = normalized;
            try { detail = await verifyRelayIdentityDetailed(u); } catch (err2) { detail = { proof: null, reached: false }; }
            proof = detail && detail.proof;
          }
        }
      }
      if (!proof) continue;
      if (String(proof.relayPub || '').toLowerCase() !== String((e && e.pubkey) || '').toLowerCase()) continue;
      // ADMIT via the member predicate, reusing the proof. Same roots as every other add route.
      const ok = await _isNetworkRelay(cp, u, {
        verify: async () => proof,
        netEntries: churchRelayNet,
        origin: _adoptionOrigin(),
        pins: CANONICAL_RELAY_PUBS,
      });
      if (!ok) continue;
      if (window.Fellowship.churchPub !== cp) break;       // switched while proving
      if (!claimOnly) {
        if (_alreadyAMemberCandidate(u)) continue;         // added while we waited
        try { window.Fellowship.addRelay(u); added.push(u); } catch (err) {}
      }
      // RECORD IT, for the revocation above: this church, the key it proved. Re-read, because the proofs above
      // took round trips and another pass may have written.
      try {
        const rec = readRec();
        const mine = (rec[cp] && typeof rec[cp] === 'object') ? rec[cp] : { hw: docAt, rows: {} };
        if (!mine.rows || typeof mine.rows !== 'object') mine.rows = {};
        mine.rows[u] = String(proof.relayPub || '').toLowerCase();
        for (const x of moved) delete mine.rows[x];
        rec[cp] = mine;
        writeRec(rec);
        if (e.name && _relayHandle(e.name)) {
          try { const ns = JSON.parse(localStorage.getItem('trinityone.relaynames') || '{}'); ns[cp] = _relayHandle(e.name); localStorage.setItem('trinityone.relaynames', JSON.stringify(ns)); } catch (err) {}
        }
        // …and off the phone, unless something else still needs the old address (_dropRevokedNetDocRows refuses
        // the shared pool, another church's row, and any church's invite or kind-10002 box). The gate forgets
        // what was dropped, so a dead address is not kept as "proved" for the rest of its 30 days.
        if (moved.length) for (const x of _dropRevokedNetDocRows(cp, moved, rec)) { try { _gate.forget(x); } catch (err) {} }
      } catch (err) {}
    }
    _resendMembershipToNewBoxes(cp, before).catch(() => {});   // not awaited: adoption's caller never waits on a send
    return added;
  } finally {
    _adoptingNetDoc = false;
    // every church queued while this pass ran, once each (a different church's follow-up must not linger)
    const _queued = [..._netDocAgain]; _netDocAgain.clear();
    for (const q of _queued) { try { const _q = adoptChurchNetDocAddresses(q, { again: true }); if (_q && _q.catch) _q.catch(() => {}); } catch (e) {} }
  }
}

// ── C4: THE GATE, one per surface ───────────────────────────────────────────────────────────────────────
//
// The persisted verified set and the synchronous filter over it. Created once, here, because a second gate
// would hold a second cache and the two would disagree about the same relay. Everything about how it decides
// — the cache, the ordering against the never-empty guards, why an unknown URL is scheduled rather than
// awaited — is in src/relay-net.src.js; this is only the wiring.
const _gate = createRelayGate({
  store: (typeof localStorage !== 'undefined') ? localStorage : null,
  verify: verifyRelayIdentity,
  netEntries: churchRelayNet,
  origin: _adoptionOrigin(),
  pins: CANONICAL_RELAY_PUBS,
  // TWO EVENTS, AND EACH HAS A JOB.
  //
  // `trinity-relays-verified` repaints the Relays sheet: it reads the gate to say which addresses are
  // carrying this church's traffic and which are not, and a relay that quietly stops being used is exactly
  // the invisible divergence this work exists to end.
  //
  // `trinity-relay-returned` is the app's existing ADVISORY re-subscribe signal — coalesced through the
  // scheduler, deliberately not the mandatory `trinity-reconnect` teardown. Without it a cold boot would
  // subscribe over an empty publish set, paint nothing, and stay that way until the 90-second beat came
  // round, even though the gate had admitted the church's relays a second later. A relay becoming usable is
  // precisely what that event means.
  onChange: () => {
    try { window.dispatchEvent(new CustomEvent('trinity-relays-verified')); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent('trinity-relay-returned', { detail: { url: '' } })); } catch (e) {}
  },
});
// THE ONE PLACE A LIST BECOMES A PUBLISH SET. `cp` omitted means "this is the member's own traffic, not a
// particular church's" — a DM, a profile lookup — and then any church this device has proved a relay for
// counts. It never widens to an unverified relay; it only declines to insist WHICH signature vouched.
function _netRelays(list, cp) {
  try { return _gate.admit(list, cp === undefined ? window.Fellowship.churchPub : cp); } catch (e) { return []; }
}
// A publish that had candidates and no verified relay among them is NOT the same failure as having no relay
// configured at all, and the member has to be told the true one. The prefix is stable and is what
// publishCareRequest and the outbox key off; it is also classed as an OUTAGE below, because the message
// never reached a relay and must not burn a retry.
const NO_NETWORK_RELAY = 'no-network-relay';
const isNoNetworkRelay = (e) => String((e && e.message) || e || '').startsWith(NO_NETWORK_RELAY);

// RESTORE FOLD — turns the raw event stream of "everything this key ever wrote" into { churches, name }.
// Split out of recoverIdentity() so it can be tested against the SHIPPED bundle without a relay: the whole
// 12-word restore hangs on this handful of lines, and the bug that broke it for good (an undeclared MEMBER_D
// throwing inside the relay's swallowed event handler) was invisible to every test we had.
// A member may belong to MANY churches; each one is a separate member:<churchpub> doc, so they simply
// accumulate. Networks-of-churches need nothing here — a network is published by the CHURCH, so it comes
// back on its own once the church is followed again.
function _restoreFold() {
  const seen = new Map();   // cp -> { at, left } from the NEWEST member: doc seen for that church
  let name = '', nameAt = 0;
  return {
    add(e) {
      if (!e) return;
      if (e.kind === 0) {
        if ((e.created_at || 0) < nameAt) return;   // an older profile must not overwrite a newer one
        nameAt = e.created_at || 0;
        try { name = (JSON.parse(e.content) || {}).name || name; } catch (x) {}
        return;
      }
      if (!Array.isArray(e.tags)) return;   // _dtag would throw; one malformed event must not cost a church
      const d = _dtag(e);
      // the member's OWN sealed name — the only place their name still exists on the network after Stage 2
      if (d.startsWith(NAME_D)) {
        if ((e.created_at || 0) < nameAt || !sk) return;
        const ct = _nameCipher(e.content, 'm');
        if (!ct) return;
        try { const o = JSON.parse(nip44d(ct, nip44ck(sk, pub))); if (o && typeof o.name === 'string' && o.name) { name = o.name.slice(0, 40); nameAt = e.created_at || 0; } } catch (x) {}
        return;
      }
      if (!d.startsWith(MEMBER_D)) return;
      const cp = d.slice(MEMBER_D.length);
      if (!cp) return;
      // "I left this church" is written by leaveMembership() as a ['deleted','1'] TAG with EMPTY content —
      // not a {left:true} body. The old check parsed the content for a `left` field that nothing has ever
      // written, and JSON.parse('') throws on '' anyway, so a deliberately-left church came back on restore.
      let leftBody = false;
      try { leftBody = !!(JSON.parse(e.content) || {}).left; } catch (x) {}
      const left = (e.tags || []).some(t => t[0] === 'deleted' && t[1] === '1') || leftBody;
      // NEWEST WINS, decided at the end — not "a leave deletes on sight". Relays deliver in no particular
      // order, so an OLD leave arriving after a NEWER rejoin used to erase a church the member is in today.
      const at = e.created_at || 0;
      const prev = seen.get(cp);
      if (!prev || at >= prev.at) seen.set(cp, { at, left });
    },
    result() {
      const churches = [...seen.entries()].filter(([, v]) => !v.left).sort((a, b) => b[1].at - a[1].at).map(([cp]) => cp);
      return { churches, name };   // newest-joined first — the app makes churches[0] the active one
    },
  };
}
// FEDERATION Phase 4 — decentralise the default. Track the enforcing relays each church declares as its OWN
// (from its NIP-65 list, non-canonical), so we can read a self-hosted church WITHOUT the shared a8 fallback.
const _churchRelays = new Map();   // cp -> Map(wssUrl -> relayPub|null): the church's adopted OWN relays. Only the KEYS are ever read (keys()/has()/size, and values() to reach the inner maps); the per-url relayPub is recorded but NO reader consults it (re-audit finding 8 — the old comment claimed "distinct non-null values = distinct relay BOXES", a dedup-by-identity count that nothing computes).
const _churchList   = new Map();   // cp -> { at, want:Set(url) }: the newest ACCEPTED church-signed relay-list, held in memory; drives (re)adoption + revocation.
const _applying     = new Set();   // cp currently inside _applyChurchList — coalesces re-entrant churn (addRelay itself fires 'trinity-relays').
const LISTHW_KEY = 'trinityone.relaylist.hw';   // persisted {cp: created_at} high-water — blocks a replayed OLDER list from downgrading or resurrecting a burned relay (R2 anti-replay).
function _loadHW(cp) { try { const v = JSON.parse(localStorage.getItem(LISTHW_KEY) || '{}')[cp]; return (typeof v === 'number' && isFinite(v)) ? v : 0; } catch { return 0; } }   // type-guarded: garbage → 0 (safe newest-wins-from-scratch)
function _saveHW(cp, at) { try { const m = JSON.parse(localStorage.getItem(LISTHW_KEY) || '{}'); if (typeof m[cp] !== 'number' || at > m[cp]) { m[cp] = at; localStorage.setItem(LISTHW_KEY, JSON.stringify(m)); } } catch {} }
const CHURCH_BOXES_KEY = 'trinityone.churchboxes';
// ONE RELAY, ONE QUESTION, AND WHETHER IT REALLY ANSWERED. pool.querySync cannot say: a relay that never
// connects, or never replies, resolves exactly like one that replied with nothing (the library fakes an EOSE on
// a timer and on a closed socket). Here the library's own EOSE timer is set past ours, so `answered` is true
// only when the relay sent a genuine EOSE. Only just past: the library's close() does not cancel that timer,
// so it outlives every check that timed out, and a long one kept a test process alive for 80s. It fires into
// a finished check and does nothing. Used by checkChurch, which must not say "not found" over a relay that
// was never heard from.
function _askOneRelay(url, filter, ms) {
  return new Promise((resolve) => {
    const events = []; let done = false, sub = null;
    const finish = (answered) => { if (done) return; done = true; clearTimeout(timer); try { sub && sub.close(); } catch (e) {} resolve({ url, answered, events }); };
    const timer = setTimeout(() => finish(false), ms);
    Promise.resolve().then(() => pool.ensureRelay(url, { connectionTimeout: ms })).then((relay) => {
      if (done) return;
      sub = relay.subscribe([filter], {
        eoseTimeout: ms + 2000,
        onevent: (e) => { events.push(e); },
        oneose: () => finish(true),
        onclose: () => finish(false),
      });
    }).catch(() => finish(false));
  });
}
function _loadChurchBoxes(cp) { try { const m = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || '{}'); return Array.isArray(m[cp]) ? m[cp] : []; } catch { return []; } }
function _saveChurchBoxes(cp, urls) { try { const m = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || '{}'); m[cp] = [...new Set(urls.filter(Boolean))]; localStorage.setItem(CHURCH_BOXES_KEY, JSON.stringify(m)); } catch {} }
function _dropChurchBoxes(cp) { try { const m = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || '{}'); delete m[cp]; localStorage.setItem(CHURCH_BOXES_KEY, JSON.stringify(m)); } catch {} }
// R2 revoke: the church dropped `url` from its newest list → stop using it. Remove from the live pool only when safe:
// never the shared canonical pool, never the origin/invite bootstrap relay, never a relay another church still lists.
function _maybeDropRelay(url, exceptCp) {
  if (CANONICAL_RELAYS.includes(url) || DEFAULT_RELAYS.includes(url)) return;
  for (const [c, m] of _churchRelays) { if (c !== exceptCp && m.has(url)) return; }   // still in use by another church
  try { window.Fellowship.removeRelay(url); } catch {}
  try { pool.close([url]); } catch {}
}
// ── C2 (plan item C): member revocation survives a RESTART, and dead rows retire ─────────────────────────
// Two small reads of PERSISTED routing state, shared by the restart-burn baseline (_applyChurchList) and the
// two-strike retire pass (_retireDeadRows). Both read the persisted records on disk, NEVER churchRelayNet's
// 60s in-memory cache — which is empty at the cold-boot moment the baseline runs (re-audit finding 4).
//
// A row the NEWEST relay-net record NAMES (by url) is live routing, not a stale leftover — never burn/retire it.
// `trinityone.relays.netdoc` = { [cp]: { hw, rows: { [url]: <proved key> } } }; checked across ALL churches so a
// box two congregations both host (DOMAIN: churches host each other) is protected whichever one recorded it.
function _netdocNamesUrl(url) {
  try {
    const rec = JSON.parse(localStorage.getItem('trinityone.relays.netdoc') || '{}') || {};
    for (const c of Object.keys(rec)) { const rows = rec[c] && rec[c].rows; if (rows && Object.prototype.hasOwnProperty.call(rows, url)) return true; }
  } catch (e) {}
  return false;
}
// A row ANOTHER church still lists in its persisted boxes is not this church's to retire. (The in-memory
// equivalent lives in _maybeDropRelay; this is the cold-boot half, before other churches have been applied.)
function _otherChurchPersistsBox(url, exceptCp) {
  try {
    const m = JSON.parse(localStorage.getItem(CHURCH_BOXES_KEY) || '{}') || {};
    for (const c of Object.keys(m)) { if (c !== exceptCp && Array.isArray(m[c]) && m[c].includes(url)) return true; }
  } catch (e) {}
  return false;
}
const _burnBaselineDone = new Set();   // cp whose one-shot restart burn baseline has been consumed THIS launch
// R2 core: (re)apply a church's newest accepted list — adopt its enforcing relays, revoke the ones it dropped.
// Idempotent + re-drivable (called on reconnect churn), so a transient NIP-11 probe timeout does NOT strand a
// self-hosted member — the next churn re-adopts. RACE-SAFE: every async step re-checks the list is still the newest
// (`.at === at`), so a stale pass can never resurrect a relay a newer list burned (#2). Never revokes/persists for a
// pass that got superseded mid-flight.
async function _applyChurchList(cp) {
  if (_applying.has(cp)) return; _applying.add(cp);
  try {
    const cur = _churchList.get(cp); if (!cur) return;
    const at = cur.at, want = cur.want;
    await Promise.all([...want].map(async (u) => {
      let info = null; try { info = await _relayInfo(u); } catch {}
      if ((_churchList.get(cp) || {}).at !== at) return;      // a newer list arrived mid-probe → abandon this stale pass
      if (!info || info.enforces !== true) return;            // capability gate (fail-closed); unreachable → retried on next churn
      if (!_churchRelays.has(cp)) _churchRelays.set(cp, new Map());
      _churchRelays.get(cp).set(u, info.relayPub || null);    // the key is what's read; the relayPub value has no reader (see _churchRelays decl)
      if (!(window.Fellowship.relays || []).includes(u)) window.Fellowship.addRelay(u);
    }));
    if ((_churchList.get(cp) || {}).at !== at) return;        // superseded during adoption → don't revoke or persist
    const own = _churchRelays.get(cp);
    if (own) for (const u of [...own.keys()]) { if (!want.has(u)) { own.delete(u); _maybeDropRelay(u, cp); } }   // burn the IN-MEMORY omitted relays
    // RESTART-SURVIVING BURN (audit finding 14, HIGH). The in-memory burn above cannot see a row the church
    // removed while this phone was OFF: _churchRelays is in-memory, so after a cold start the dropped row was
    // never in `own` and was never burned, and persisted churchboxes kept it for ever. So on the FIRST
    // _applyChurchList for this church after boot, build a ONE-SHOT baseline from the PERSISTED churchboxes and
    // burn any the church's newest list no longer wants.
    //  · CRITICAL (re-audit finding 1, HIGH): the baseline is a LOCAL set consumed only here — it is NEVER
    //    written into _churchRelays. That map's size>0 is _reResolveRelayName's "boxes already working" test;
    //    seeding it with dead rows would permanently disable the tunnel-move name re-resolution — the existing
    //    healer for exactly the self-hosting churn population this whole feature serves.
    //  · Guards on the burn: still wanted by the newest 10002 (an unreachable-but-wanted box is briefly down,
    //    never dropped); named by the newest PERSISTED relay-net record (re-audit finding 4); listed by another
    //    church (persisted or, inside _maybeDropRelay, in memory); canonical/default (inside _maybeDropRelay).
    //  · Residual, named: a church that has NEVER published a 10002 has no _churchList entry, so the early
    //    `if (!cur) return` means it burns nothing here — C1 makes every console list-change publish one, so
    //    this drains for any church whose console comes up once.
    if (!_burnBaselineDone.has(cp)) {
      _burnBaselineDone.add(cp);
      const baseline = _loadChurchBoxes(cp);
      const live = _churchRelays.get(cp);
      const kept = baseline.filter((u) => {
        if (live && live.has(u)) return true;                  // re-adopted this boot — the live map owns it
        if (want.has(u) || _netdocNamesUrl(u) || _otherChurchPersistsBox(u, cp)) return true;   // protected: keep
        _maybeDropRelay(u, cp);                                // genuine removal the phone slept through: off the pool
        return false;
      });
      const out = new Set(kept);
      if (live) for (const u of live.keys()) out.add(u);
      if (out.size) _saveChurchBoxes(cp, [...out]);            // persist what survived + what this boot adopted
      else if (baseline.length) _dropChurchBoxes(cp);         // had rows, all burned → clear them from disk; a church that never had any keeps NO key (don't write {})
    } else if (own && own.size) {
      _saveChurchBoxes(cp, [...own.keys()]);
    }
    _saveHW(cp, at);
  } finally { _applying.delete(cp); }
}
// PROACTIVE RELAY-ADDRESS REFRESH (Option B, audited 2026-12-10). A church's stable relay NAME (written from an
// invite into trinityone.relaynames) is followed to the relay's CURRENT address whenever the relay set churns,
// whether or not one of the church's boxes happens to be up — so a churned SECONDARY box is followed while the
// primary answers. This used to be gated on "every own box is unreachable" (M-7a) because the lookup was a
// per-handle GET /relay-names/resolve/<handle>, which tells the directory operator which church this device
// belongs to. The lookup is now LOCAL: the phone pulls the WHOLE directory slice with GET /relay-names/sync
// (the same request for every member, no handle on the wire) and resolves its own handles on the device.
//
//   • ONE pull host: CANONICAL_RELAYS only. A relay the phone merely auto-adopted proves "it runs our software"
//     (RELAY-ADMISSION), not that it speaks for a church, so it must not be a source of church addresses.
//   • Every record is VERIFIED on-device (_verifyEvt: id + schnorr signature; kind 27235; handle + wss relay
//     tags; not future-dated) before it is read. `pub` from a record is never used as proof of anything.
//   • Only the phone's OWN handles are KEPT (trinityone.relaydir). The rest of the directory is resolved-and-
//     discarded, so a seized phone does not hold every church's relay address book.
//   • Adoption is UNCHANGED: isNetworkRelay(cp, url) below, the same proof as the invite path.
//   • trinityone.relaydir is routing state: it is absent from MEMBER_PREFIXES, so a member backup never carries it.
const RELAYDIR_KEY = 'trinityone.relaydir';
const RELAYDIR_MAX_BYTES = 4 * 1024 * 1024;   // refuse a response bigger than this (never parsed, cursor not advanced)
const RELAYDIR_MAX_RECORDS = 5000;            // matches the relay's own slice(0, 5000)
const RELAYDIR_MIN_GAP_MS = 30000;            // between pull STARTS — coalesces a churn storm; a transfer is never cut off by it
const ADOPT_PROBE_CAP = 2;                    // concurrent adoption proofs — progress-based, like RETIRE_PROBE_CAP
let _refreshingDir = null;                    // the in-flight pull (global: N churches share ONE pull, not N)
let _relayDirLastPull = 0;
let _adoptProbing = 0;
const _relayHandle = (n) => String(n || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
function _ownRelayHandles() {
  const out = new Set();
  try { const ns = JSON.parse(localStorage.getItem('trinityone.relaynames') || '{}'); for (const k of Object.keys(ns || {})) { const h = _relayHandle(ns[k]); if (h) out.add(h); } } catch {}
  return out;
}
function _loadRelayDir() {
  try { const j = JSON.parse(localStorage.getItem(RELAYDIR_KEY) || '{}'); return { since: Number(j.since) || 0, covered: Array.isArray(j.covered) ? j.covered : [], byHandle: (j.byHandle && typeof j.byHandle === 'object') ? j.byHandle : {} }; } catch { return { since: 0, covered: [], byHandle: {} }; }
}
// A signed directory claim, checked on the device. Returns {handle,url,pub,at} or null.
function _verifyDirRecord(ev) {
  try {
    if (!ev || ev.kind !== 27235 || typeof ev.sig !== 'string' || !_verifyEvt(ev)) return null;
    if ((ev.created_at || 0) > Math.floor(Date.now() / 1000) + 300) return null;
    const tag = (n) => ((ev.tags || []).find(t => Array.isArray(t) && t[0] === n) || [])[1];
    const handle = _relayHandle(tag('handle'));
    const url = String(tag('relay') || '');
    if (!handle || !/^wss:\/\/.+/i.test(url)) return null;
    return { handle, url, pub: ev.pubkey, at: ev.created_at || 0 };
  } catch { return null; }
}
async function refreshRelayDirectory(force) {
  if (_refreshingDir) return _refreshingDir;
  if (!force && Date.now() - _relayDirLastPull < RELAYDIR_MIN_GAP_MS) return;
  const own = _ownRelayHandles();
  if (!own.size) return;
  _relayDirLastPull = Date.now();
  _refreshingDir = (async () => {
    const dir = _loadRelayDir();
    // A handle this phone has never pulled for (a church joined after the cursor moved) needs the whole slice.
    const since = [...own].every(h => dir.covered.includes(h)) ? dir.since : 0;
    for (const u of CANONICAL_RELAYS) {
      const base = u.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/relay\/?$/i, '');
      try {
        const ctrl = new AbortController();
        const to = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 8000);
        const r = await Promise.race([
          fetch(base + '/relay-names/sync?since=' + encodeURIComponent(String(since)), { cache: 'no-store', signal: ctrl.signal }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8500)),
        ]);
        clearTimeout(to);
        if (!r || !r.ok) continue;
        const text = await r.text();
        if (typeof text !== 'string' || text.length > RELAYDIR_MAX_BYTES) continue;
        const j = JSON.parse(text);
        const recs = Array.isArray(j && j.records) ? j.records.slice(0, RELAYDIR_MAX_RECORDS) : [];
        let maxAt = since;
        const nowSec = Math.floor(Date.now() / 1000);
        for (const ev of recs) {
          // Cheap filter BEFORE the schnorr check, so a phone verifies a handful of records, not the directory.
          // The cursor moves on the record's claimed time, clamped to now: it is only a "have I seen up to here"
          // marker and is never used as proof of anything.
          const claimedAt = ev && Number(ev.created_at);
          if (claimedAt > maxAt && claimedAt <= nowSec) maxAt = claimedAt;
          const h = _relayHandle(((ev && Array.isArray(ev.tags) ? ev.tags : []).find(t => Array.isArray(t) && t[0] === 'handle') || [])[1]);
          if (!own.has(h)) continue;                             // resolve-and-discard: only OUR handles are kept
          const rec = _verifyDirRecord(ev);
          if (!rec || !own.has(rec.handle)) continue;
          const cur = dir.byHandle[rec.handle];
          if (!cur || rec.at >= (cur.at || 0)) dir.byHandle[rec.handle] = { url: rec.url, pub: rec.pub, at: rec.at };   // latest-wins
        }
        for (const h of Object.keys(dir.byHandle)) if (!own.has(h)) delete dir.byHandle[h];
        dir.since = maxAt;
        dir.covered = [...own];
        try { localStorage.setItem(RELAYDIR_KEY, JSON.stringify(dir)); } catch {}
        return;
      } catch (e) {}
    }
  })().finally(() => { _refreshingDir = null; });
  return _refreshingDir;
}
const _resolving = new Set();
async function _reResolveRelayName(cp) {
  if (_resolving.has(cp)) return;
  // Look up the stored relay name for this church.
  let relayName;
  try { const ns = JSON.parse(localStorage.getItem('trinityone.relaynames') || '{}'); relayName = ns[cp]; } catch {}
  const handle = _relayHandle(relayName);
  if (!handle) return;
  _resolving.add(cp);
  try {
    // The lookup is LOCAL (see the block above), so it is safe to run while the church's boxes are up.
    try { await refreshRelayDirectory(); } catch (e) {}
    const hit = _loadRelayDir().byHandle[handle];
    if (!hit || !hit.url) return;
    // Is this a new address we don't already have?
    if ((window.Fellowship.relays || []).includes(hit.url)) return;
    if (_adoptProbing >= ADOPT_PROBE_CAP) return;   // the next churn/beat retries
    // Adopt through the same isNetworkRelay proof as the invite path.
    let ok = false;
    _adoptProbing++;
    try { ok = await isNetworkRelay(cp, hit.url); } catch (e) {} finally { _adoptProbing--; }
    if (ok) {
      if (!(window.Fellowship.relays || []).includes(hit.url)) window.Fellowship.setRelays([...(window.Fellowship.relays || []), hit.url]);
    }
  } finally { _resolving.delete(cp); }
}
// WIDEN TO BACKGROUND CHURCHES (owner 2026-12-10). The re-resolve above is otherwise driven only for the
// ACTIVE church (subscribeChurchRelays' onchurn, armed by the app for churchPub only — see _watchChurchRelays,
// which is single-church ON PURPOSE to avoid N kind-10002 pool subscriptions). A phone with more than one church
// must follow a churned SECONDARY for churches it is NOT currently viewing too. This drives the re-resolve for
// EVERY church that has a stored relay name, on the same churn signal — and crucially does NOT open a
// subscription per church: _reResolveRelayName only triggers refreshRelayDirectory (globally debounced +
// in-flight-coalesced: N churches share ONE directory pull) and a proof-gated, ADOPT_PROBE_CAP-bounded adopt.
// Admission is UNCHANGED (isNetworkRelay still proves the relay's identity key — RULE 10).
function _reResolveAllRelayNames() {
  let ns = {}; try { ns = JSON.parse(localStorage.getItem('trinityone.relaynames') || '{}'); } catch {}
  for (const cp of Object.keys(ns || {})) { try { _reResolveRelayName(cp); } catch (e) {} }
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('trinity-relays', _reResolveAllRelayNames);
}
// ── C2: TWO-STRIKE RETIREMENT OF DEAD ROWS (plan item C, audit finding 16) ───────────────────────────────
// The restart burn above drains a row the church REMOVED (gone from its newest 10002). This drains a row that
// no church vouches for at all: a non-canonical address that keeps ANSWERING but has no signed tie to any
// church on this phone — the standing invite/auto-find backlog the member list bloats with.
//
// WHAT RETIRES A ROW, AND WHAT MUST NOT. A non-canonical row that is REACHED twice CONSECUTIVELY
// (verifyRelayIdentityDetailed().reached === true) and either proves NO key, or proves a key with NO SIGNED
// association on this phone, is dropped.
//   · UNREACHABLE NEVER COUNTS — a briefly-down box answers no HTTP, scores no strike, and its running count
//     is RESET. This is the core "never drop a box that's only briefly down" requirement.
//   · SIGNED ASSOCIATION (the only thing that keeps an answering row) = a key the persisted relay-net record
//     proved (trinityone.relays.netdoc, across all churches), OR the church's newest kind-10002 want-set (by
//     url), OR a canonical pin key. NIP-11 `relayPub` is NEVER an association — it is an unauthenticated string,
//     not proof (RELAY-ADMISSION rule 10). This pass READS these records; it adds no gate to any admission or
//     bootstrap path, and never widens the set.
//   · Invite rows (churchboxes) are NOT blanket-exempt — they are the main stale source. They are protected only
//     while the newest 10002/netdoc names them, or until two answered-no-association strikes.
// CADENCE (2G rule: progress-based, never a new wall-clock timer): piggybacks the existing background verifier
// beat — setChurch, on the app's [activeChurch, churches, connTick] effect (launch/foreground/unlock/online/
// resume/90s) — and probes at most RETIRE_PROBE_CAP addresses per beat.
// Residual, named: a row whose box answers and proves the church's key, while that church's relay-net doc stays
// UNREADABLE for two beats, has no association yet and can be struck — but adoption (adoptInviteRelays /
// adoptChurchNetDocAddresses) re-adds it the moment the doc is read, so it is self-healing, never permanent.
const DEAD_STRIKES_KEY = 'trinityone.relays.deadstrikes';   // { [url]: consecutive answered-no-association strikes }. ROUTING state, NOT in a member backup — it rides the same exclusion as trinityone.relays.netdoc (absent from app/backup.jsx MEMBER_PREFIXES): a forged strike would retire a live box one answer early (the ROUTING_KEYS reasoning).
const RETIRE_STRIKES = 2;          // two CONSECUTIVE answered-no-association passes retire a row (audit finding 16)
const RETIRE_PROBE_CAP = 3;        // addresses probed per beat — progress-based, never a wall-clock timer
const _retiring = new Set();       // cp currently inside _retireDeadRows
function _loadStrikes() { try { const m = JSON.parse(localStorage.getItem(DEAD_STRIKES_KEY) || '{}'); return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {}; } catch (e) { return {}; } }
function _saveStrikes(m) { try { localStorage.setItem(DEAD_STRIKES_KEY, JSON.stringify(m)); } catch (e) {} }
// Does this url's PROVED key have a SIGNED association on this phone? Never NIP-11 relayPub (not proof — rule 10).
function _signedAssociation(cp, url, key) {
  const k = String(key || '').toLowerCase();
  if (!k) return false;
  try { const cur = _churchList.get(cp); if (cur && cur.want && cur.want.has(url)) return true; } catch (e) {}   // the church's newest 10002 names this url
  try { for (const v of Object.values(CANONICAL_RELAY_PUBS || {})) { const arr = Array.isArray(v) ? v : [v]; if (arr.some(x => String(x).toLowerCase() === k)) return true; } } catch (e) {}   // a shipped canonical key
  try {
    const rec = JSON.parse(localStorage.getItem('trinityone.relays.netdoc') || '{}') || {};
    for (const c of Object.keys(rec)) { const rows = rec[c] && rec[c].rows; if (rows) for (const u of Object.keys(rows)) if (String(rows[u] || '').toLowerCase() === k) return true; }   // a key the persisted relay-net record proved
  } catch (e) {}
  return false;
}
async function _retireDeadRows(cp) {
  if (!cp || _retiring.has(cp)) return;
  _retiring.add(cp);
  try {
    const list = (window.Fellowship.relays || []).filter(u => u && /^wss:\/\//i.test(u) && !CANONICAL_RELAYS.includes(u) && !DEFAULT_RELAYS.includes(u));
    if (!list.length) return;
    const strikes = _loadStrikes();
    let probed = 0, changed = false;
    const reset = (u) => { if (strikes[u]) { delete strikes[u]; changed = true; } };
    for (const u of list) {
      if (probed >= RETIRE_PROBE_CAP) break;
      if (_netdocNamesUrl(u) || _otherChurchPersistsBox(u, null)) { reset(u); continue; }   // a row a church's record names, or another church lists: never retire
      let detail; try { detail = await verifyRelayIdentityDetailed(u); } catch (e) { detail = { proof: null, reached: false }; }
      probed++;
      if (window.Fellowship.churchPub !== cp) break;            // church switched mid-probe
      if (!detail || !detail.reached) { reset(u); continue; }   // UNREACHABLE never counts — briefly-down protection
      const proof = detail.proof;
      if (proof && _signedAssociation(cp, u, proof.relayPub)) { reset(u); continue; }   // answered WITH a signed association: keep, reset
      strikes[u] = (Number(strikes[u]) || 0) + 1; changed = true;   // answered, no key OR a key with no signed association → strike
      if (strikes[u] >= RETIRE_STRIKES) {
        delete strikes[u];
        _maybeDropRelay(u, cp);                                 // off the live pool (canonical / in-memory-other-church guarded inside)
        try { const boxes = _loadChurchBoxes(cp); if (boxes.includes(u)) _saveChurchBoxes(cp, boxes.filter(x => x !== u)); } catch (e) {}
        try { _gate.forget(u); } catch (e) {}                   // and forget the stale proof, so it is not "already checked" for 30 days
      }
    }
    if (changed) _saveStrikes(strikes);
  } finally { _retiring.delete(cp); }
}
// ── THE CHURCH'S SIGNED RELAY LIST IS READ ON EVERY LAUNCH, NOT ONLY WHEN SOMEBODY FOLLOWS ──────────────
//
// MEASURED 2026-10-22, two phones against live relays: a relay typed into one steward console never reached
// a second console of the SAME church — five reads over 3.5 minutes, including a reload and a PIN unlock.
// Church DATA propagated fine over the shared relay in the same window; it is specifically ADDRESSES that
// did not move. The member half of that is here. `subscribeChurchRelays` reads the church's signed kind-10002
// list and adopts the relays it declares, and it had exactly ONE caller — app/app.jsx's followChurch, the
// moment somebody follows a church. So on an ordinary launch the read never ran at all: `_churchRelays`
// stayed empty, `_reResolveRelayName` was never driven, and every existing member of an established church
// never learned about a box added after they joined. (PLAN-relay-address-gossip-2026-10-22 §4 step 2.)
//
// WHAT DRIVES IT NOW — and it is deliberately NOT a new signal. `setChurch` below, which the member app
// already calls from one effect keyed on [activeChurch, churches, connTick]. connTick is the app's single
// reconnect scheduler, and foregrounding, `online`, the native resume, a PIN unlock's `trinity-reconnect`,
// the advisory `trinity-relay-returned` and the 90-second beat ALL bump it. So church-active, focus/resume
// and relay-returned arrive here through the debounce and jitter the app already has. A second set of
// listeners and a second 90-second timer in this file would be a second schedule that can run out of step
// with that one, and app.jsx's own note explains why the two reconnect signals are deliberately not merged.
//
// WHY A COOLDOWN IS NOT OPTIONAL. Each call to `subscribeChurchRelays` opens a pool subscription AND installs
// a `trinity-relays` listener, and returns the one function that undoes both. That effect's `churches` dep is
// memoised on the STORED church list, which is rewritten whenever a church's kind-0 profile merges in, so
// setChurch legitimately fires several times during one launch. Calling the read per signal without the
// teardown leaks one subscription and one listener each time — strictly worse than the bug being fixed.
//
// SO: at most ONE live read, for the church that is active, and the previous one is CLOSED before the next is
// opened. A re-open for the SAME church is rate-limited; a church SWITCH is not, because the member is
// looking at a different congregation whose list this device may never have read.
//
// THIS WRITES NOTHING ITSELF. Everything it can change to a relay list, it changes through the existing
// `subscribeChurchRelays` -> `_applyChurchList`, unaltered: the same church-signature check, the same
// newest-wins high-water, the same NIP-11 capability gate, the same revocation. What is new is only HOW OFTEN
// that runs. Re-reading does not make it revoke more: an equal-timestamp re-application yields the identical
// `want` set, so nothing is dropped and `_maybeDropRelay`/`pool.close` are not reached (see the re-read test
// in scripts/a-member-learns-a-relay-added-after-they-followed.test.mjs, which counts both).
// TWO FLOORS, because "is this read still working?" cannot be answered in the first seconds of one.
//   · REREAD: a HEALTHY read is not re-opened inside this window. Foregrounding, `online`, a PIN unlock and
//     a relay returning all arrive through app.jsx's one scheduler, so this is the real rate limit on them.
//   · SETTLE: NO re-open inside this window, healthy or not. A read whose socket has not finished opening
//     reads as unhealthy, and the launch tick arrives while exactly that is true — without this floor the
//     first second of every launch would open and close a read per tick. Long enough for a loopback or a
//     tunnel to connect; short enough that a PIN unlock's own tick, which lands a few seconds in, is not
//     swallowed and left holding the sockets reconnectAll() has just closed.
const CHURCHLIST_REREAD_MS = 20000;
const CHURCHLIST_SETTLE_MS = 3000;
let _crWatch = null;      // { cp, stop, over } — the one live read, or null
let _crLast = 0;          // monotonic ms at which it was opened
let _crOpening = false;   // re-entrancy guard: adoption fires `trinity-relays`, and the gate's onChange fires `trinity-relay-returned`
// A MONOTONIC CLOCK, for the reason app.jsx's auth retry uses one: the faults this code sits next to include a
// wrong wall clock, and a clock corrected BACKWARDS makes a Date.now() difference negative, which would
// suppress the re-read for exactly as long as the original skew — the one window it is needed.
function _crMono() { try { return performance.now(); } catch (e) { return Date.now(); } }
function _stopChurchRelaysWatch() {
  const w = _crWatch; _crWatch = null;
  if (w) { try { w.stop(); } catch (e) {} }
}
function _watchChurchRelays(cp) {
  if (_crOpening) return _crWatch;                       // a signal raised by our own adoption: the open in flight covers it
  if (!cp) { _stopChurchRelaysWatch(); return null; }    // no active church (the app passes null when it clears the scope)
  const same = !!_crWatch && _crWatch.cp === cp;
  if (same && _crWatch.over > 0) {
    const age = _crMono() - _crLast;
    if (age < CHURCHLIST_SETTLE_MS) return _crWatch;                   // too young to judge
    if (age < CHURCHLIST_REREAD_MS && _crHealthy()) return _crWatch;   // working, and recent
  }
  _crOpening = true;
  try {
    _stopChurchRelaysWatch();
    let stop = null;
    try { stop = window.Fellowship.subscribeChurchRelays(cp); } catch (e) {}
    // WHAT THIS READ WENT OVER, because an empty answer and an unasked question are not the same thing.
    let over = 0; try { over = churchRelays().length; } catch (e) {}
    _crWatch = { cp, stop: (typeof stop === 'function') ? stop : () => {}, over };
    _crLast = _crMono();
  } finally { _crOpening = false; }
  return _crWatch;
}
// TWO CASES THE RE-READ COOLDOWN MUST NOT SWALLOW, and they are the two that matter on a real phone.
//
//   • A READ THAT WENT OVER NOTHING (`over === 0`). On a cold boot the gate has proved nothing yet, so
//     churchRelays() is empty and the subscription reaches no relay at all. The next signal — which is what
//     the gate's own onChange fires the moment it admits one — must be allowed to open a read that can
//     answer. This cannot feed itself: a read over an empty set contacts nothing, so it raises no signal.
//   • A READ WHOSE SOCKETS ARE GONE. A PIN unlock runs reconnectAll(), which closes every socket and with it
//     every subscription this read owns, and the unlock's own tick arrives within a second or two of launch.
//     A flat cooldown would swallow precisely that signal and leave the member on a dead read until the
//     90-second beat. `relaysHealthy()` is the same question that beat already asks — one live socket among
//     the publish set — so asking it here cannot drift away from the app's own definition of a dead link.
//
// Unreachable or throwing is treated as NOT healthy, so the fallback is to re-read. The whole cost of being
// wrong that way is one REQ for one kind on one author.
function _crHealthy() { try { return window.Fellowship.relaysHealthy() === true; } catch (e) { return false; } }
// relaysForChurch(cp): the read set for ONE church: the phone's relay list (minus other churches' boxes), the
// church's own adopted boxes, and ALWAYS the shared pool (CANONICAL_RELAYS). Owner decision 2026-10-26 (audit
// D-2, consistent with 2026-10-23 "never isolate a church"): this used to DROP the shared pool once a church had
// >=2 distinct boxes of its own, so a church whose two boxes both went quiet read over nothing. Adding a box can
// only ever widen this set now.
function relaysForChurch(cp) {
  const own = cp && _churchRelays.get(cp);   // Map(url -> relayPub|null)
  // NOT ANOTHER CHURCH'S BOX (PR #7 audit, H-3): see _otherChurchesNetDocRows.
  const foreign = _otherChurchesNetDocRows(cp);
  const global = (window.Fellowship.relays || []).filter(u => !foreign.has(u));
  const ownUrls = own ? [...own.keys()] : [];
  // C4: the gate runs LAST, on the assembled list: it decides which candidates proved themselves, and nothing
  // here removes a candidate first. `cp` is passed through, because a relay admitted by ANOTHER church's
  // signature is not admitted for this one. CANONICAL_RELAYS is unconditional (owner 2026-10-26).
  return _netRelays([...new Set([...global, ...ownUrls, ...CANONICAL_RELAYS])], cp);
}
// THE PUBLISH SET FOR ONE CHURCH.
//
// THE BOXES THE CHURCH HAS SIGNED ARE ALWAYS IN IT. A member who followed with an invite link has
// `trinityone.churchboxes[cp]` = the link's relay (adoptInviteRelays), and the branch below used to send every
// church write — membership, posts, reactions, RSVPs, care — to that list plus the shared pool, and nowhere
// else. A box the church added LATER reaches this phone only through the church's signed relay-net document
// (adoptChurchNetDocAddresses), which writes window.Fellowship.relays and deliberately never churchboxes or
// _churchRelays. So that box was proved, connected, in the read set — and sent nothing. Measured 2026-10-24
// with two real relays: publishSetFor = [S, shared], relaysForChurch = [shared, S, T]; the member's join
// landed on S and never on T, and T then refused the member's DMs as "not a member". On the device test of
// PR #7 the church's own box held 0 of the member's events, which is this.
//
// MATCHED ON THE KEY, NEVER THE URL (RELAY-ADMISSION trap 2). A candidate is added only when the gate has an
// admitted proof for it AND that proved key is one this church's own signed document names. The document is
// read from the cache churchRelayNet keeps (synchronous here, never a new read); with no cached document
// nothing is added, which is exactly the old behaviour. Nothing is written: not _churchRelays, not
// churchboxes, not the candidate list — and the shared pool is still appended below, because adding a box can
// only ever widen this set. The shared pool is appended whatever the number of boxes, so this cannot drop
// CANONICAL_RELAYS (owner decision 2026-10-23: a church is never isolated).
//
// Scoped to THIS church's document, so another church's box sitting in the global candidate list is not
// pulled into this church's writes by this line.
function publishSetFor(cp) {
  const live = cp && _churchRelays.get(cp) ? [..._churchRelays.get(cp).keys()] : [];
  const persisted = live.length ? live : _loadChurchBoxes(cp);
  if (!persisted.length) return relaysForChurch(cp);
  // THE SHARED POOL IS ALWAYS IN THE SET (owner 2026-10-26, audit D-2). It used to be dropped at >=2 distinct
  // boxes of the church's own; a church whose boxes both went quiet then published to nothing it could reach.
  const canonical = CANONICAL_RELAYS;
  const signed = [];
  try {
    const doc = cp && _relayNetCache.get(cp);
    const keys = new Set(((doc && doc.entries) || []).map(e => String((e && e.pubkey) || '').toLowerCase()).filter(Boolean));
    if (keys.size) {
      for (const u of (window.Fellowship.relays || [])) {
        if (!u || persisted.includes(u)) continue;
        const k = _gate.provedKey(u, cp);
        if (k && keys.has(k)) signed.push(u);
      }
    }
  } catch (e) {}
  return _netRelays([...new Set([...persisted, ...signed, ...canonical])], cp);
}
// IS THIS RELAY ADDRESS ONE THAT ONLY WORKS ON SOMEBODY'S OWN NETWORK? (member invite, PLAN-member-invite-open-
// church-2026-11-17, audit amendment M3.) A join link TRAVELS: it is scanned or forwarded to a phone on another
// network, where loopback is that phone itself and a LAN/CGNAT/link-local address is nobody or a stranger. So an
// invite never names one; the caller falls back to the shared pool. Unparseable → private (fail closed).
// Not handled, and noted in the plan: a tailnet-only *.ts.net name looks exactly like a public Funnel one.
function _inviteHostIsPrivate(url) {
  let h = '';
  try { h = new URL(String(url || '')).hostname.toLowerCase(); } catch (e) { return true; }
  h = h.replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.endsWith('.local') || h.endsWith('.lan') || h === 'home.arpa' || h.endsWith('.home.arpa') || h.endsWith('.internal')) return true;
  if (h.includes(':')) {
    // IPv6: loopback / unspecified, fc00::/7 (unique local), fe80::/10 (link local), and every IPv4-mapped
    // form (the URL parser rewrites ::ffff:127.0.0.1 to hex, so refuse the whole prefix rather than decode it).
    if (h === '::1' || h === '::') return true;
    if (/^f[cd][0-9a-f]{0,2}:/.test(h)) return true;
    if (/^fe[89a-f][0-9a-f]?:/.test(h)) return true;              // fe80::/10 link local, fec0::/10 site local
    if (h.startsWith('::ffff:')) return true;
    if (/^::[0-9a-f]{1,4}(:[0-9a-f]{1,4})?$/.test(h)) return true;  // ::/96 IPv4-compatible (::127.0.0.1 → ::7f00:1)
    if (h.startsWith('64:ff9b:')) return true;                     // NAT64 64:ff9b::/96 (and the local-use /48)
    return false;
  }
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) {
    const a = +m[1], b = +m[2];
    return a === 127 || a === 0 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || a >= 224;   // 224/4 multicast, 240/4 + broadcast
  }
  if (!h.includes('.')) return true;   // a dotless name resolves only on the network that named it
  return false;
}
// THE READ SET FOR A CHURCH'S GROUP TRAFFIC (owner 2026-10-26: a church's box gets only that church's traffic).
//
// A group id belongs to the church whose group list it came from, and every group read here already drops
// events not p-tagged to the church it was opened for (the `cp` check in each onevent) - so the church that
// OWNS the groups of a subscription is the church the subscription is scoped to: window.Fellowship.churchPub
// for the member screens, the explicit churchNpub for subscribeGroupEvents. These used to read over the whole
// candidate list (window.Fellowship.relays), which holds every box ANY followed church signed, so church B's
// group REQs (group ids, the member's pubkey) reached church A's box.
//
// Church unknown (no active church, or one that does not decode): the SHARED POOL ONLY. Never the whole list,
// which is the leak, and never empty, because CANONICAL_RELAYS is always in it.
function groupReadRelays(cp) {
  if (!cp) return _netRelays([...CANONICAL_RELAYS]);
  return relaysForChurch(cp);
}
// THE CHURCHES THIS MEMBER BELONGS TO (owner 2026-10-26, personal traffic). Read from the same place the member
// app's church list is persisted: trinityone.followedChurches (npub-id entries, written by app.jsx from the
// churches the member followed/joined), plus the active church. A network entry is not a church and is skipped.
// Hex pubkeys, de-duplicated; empty when the member has none.
function memberChurchPubs() {
  const out = new Set();
  try {
    const l = JSON.parse(localStorage.getItem('trinityone.followedChurches') || '[]') || [];
    for (const f of l) { if (!f || !f.id || f.kind === 'network') continue; const h = toPub(f.id); if (h) out.add(h); }
  } catch (e) {}
  try { if (window.Fellowship.churchPub) out.add(window.Fellowship.churchPub); } catch (e) {}
  return [...out];
}
// WHERE A MEMBER'S PROFILE (kind 0) IS PUBLISHED: the union, over every church the member belongs to, of that
// church's publishSetFor (shared pool + that church's own boxes, never another church's doc-adopted box). With
// no church: the shared pool only. Never empty (CANONICAL_RELAYS is in every publishSetFor).
function profilePublishRelays() {
  const set = new Set();
  for (const cp of memberChurchPubs()) { try { for (const u of publishSetFor(cp)) set.add(u); } catch (e) {} }
  if (!set.size) for (const u of _netRelays([...CANONICAL_RELAYS])) set.add(u);
  return [...set];
}
// WHERE A PRIVATE MESSAGE GOES (owner 2026-10-26, personal traffic): the SHARED servers plus the own box of a
// church BOTH people belong to - never a box of a church only one of them is in. Sarah (A+B) to Tom (A only):
// A's box, never B's. No shared church known: the shared pool only, which is today's worst case, never empty.
//
// HOW THE PHONE KNOWS THE PEER BELONGS TO C, with no new network read: the member hub for C (_memHub), the same
// roster the People directory and the member count use - distinct people who joined (member:<C>) or posted to C.
// _memHub only seeds from the on-device cache (memhub / legacy roster cache), so this is synchronous and local.
// A peer the hub has not seen is treated as NOT a member of C, which fails toward the shared pool (the safe way).
// A message to a CHURCH account (peer == C's key, for a church the member follows) counts as "both belong to C".
function _peerInChurch(cp, peer) {
  if (!peer) return false;
  if (peer === cp) return true;
  try {
    const m = _memHub(cp).byPub.get(peer);
    return _isMember(m) && !_superseded(cp, peer);
  } catch (e) { return false; }
}
function dmSendRelays(peer) {
  const set = new Set();
  for (const cp of memberChurchPubs()) {
    if (!_peerInChurch(cp, peer)) continue;
    try { for (const u of publishSetFor(cp)) set.add(u); } catch (e) {}
  }
  if (!set.size) for (const u of _netRelays([...CANONICAL_RELAYS])) set.add(u);
  return [...set];
}
// WHERE INCOMING PRIVATE MESSAGES ARE READ: a fellow member may have sent via ANY church's box we both are on, so
// the union of every church I belong to's read set (relaysForChurch always includes the shared pool). Messages
// sent before this change went to the whole list, shared pool included, so they stay readable from it.
function dmReadRelays() {
  const set = new Set();
  for (const cp of memberChurchPubs()) { try { for (const u of relaysForChurch(cp)) set.add(u); } catch (e) {} }
  if (!set.size) for (const u of _netRelays([...CANONICAL_RELAYS])) set.add(u);
  return [...set];
}
const RELAYS_KEY = 'trinityone.relays';
// THE CANDIDATE LIST ON DISK, AND IT IS NOT FILTERED HERE — the C4 gate runs after this, not before it.
//
// The plan's first draft asked for the filter at this line. Its own §5-bis amendment overrides that, and the
// order matters in both directions: the guard below refuses to return an empty list and falls back to the
// canonical pool, so a filter placed BEFORE it would hand the guard an empty list and the guard would refill
// it with relays nobody had proved — the gate re-admitting exactly what it had just refused. Filtering the
// candidate list would also throw away a relay a device is holding and could still prove in a moment, which
// is the churn a phone on a thin link lives in.
//
// So this stays the candidate list: never empty, shown in the Relays sheet, re-proved in the background. The
// publish set is churchRelays()/relaysForChurch()/_publishAny, and it is allowed to be empty.
function loadRelays() {
  try { const r = JSON.parse(localStorage.getItem(RELAYS_KEY) || 'null'); if (Array.isArray(r) && r.length) return r; } catch {}
  // NEVER leave the relay list empty: a native install has no origin/persisted relay, and an empty list
  // means every publish (name, membership, chat, DMs) silently goes nowhere — the user can read but never
  // be seen. Fall back to the shared canonical pool so the app always has somewhere to publish + read.
  return (DEFAULT_RELAYS.length ? DEFAULT_RELAYS : CANONICAL_RELAYS).slice();
}
// NO AUTO-GENERATED PSEUDONYM. 2026-07-30, owner's call.
//
// This used to be `HANDLE_POOL = ['Cedar','River','Sparrow',…]` and every unnamed key was displayed as
// "Anonymous River" — a name nobody chose, that looked deliberate. Two things wrong with it in a CHURCH:
// it removed any reason to set a real name (the default already looked like one), and it made anonymity the
// product's default posture rather than an option someone takes. TrinityOne's direction is real names
// encouraged, anonymity available and explicit.
//
// What replaces it is NOT a blank. A blank is the silent-failure class: a chat row with no author reads as
// broken, not as unnamed. Unnamed people are shown as "Member" — honest, obviously not a chosen name — and
// they stay TELLABLE APART by their avatar, which is already deterministic per pubkey (AV_SYMBOLS + COLORS,
// hashed off the key). So the distinguishability the pseudonym provided is kept; only the fake name goes.
//
// displayFor() now also returns `named`, so a caller can ask "has this person chosen a name?" instead of
// inferring it from `name === handle` — which was the old idiom and only worked while the fallback WAS a name.
const UNNAMED = 'Member';
const COLORS = ['#5E8C6A', '#C2913A', '#C25A38', '#5360D6', '#1F9488', '#C24B7A'];

function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
function profile(pub) {
  const h = hashStr(pub || '');
  return { pubkey: pub, handle: '', color: COLORS[(h >>> 8) % COLORS.length] };
}

const pool = new SimplePool();

// AN EMPTY RELAY LIST MUST ANSWER, NOT HANG (closed-network plan C4).
//
// Until the gate landed, no list handed to the pool could be empty: loadRelays() refuses to return `[]` and
// the console appends the canonical pool unconditionally. The PUBLISH SET is allowed to be empty — that is
// what fail-closed means — so `pool.querySync([])` and `pool.subscribeMany([], …)` are now reachable, and
// measured against nostr-tools 2.x they never settle: querySync's promise stays pending for ever and no
// `oneose` is ever delivered. Every screen that waits for one would spin with no error anywhere, which is
// this codebase's worst failure class (memory: silent-blank-app-bugs).
//
// So an empty list answers the way an UNREACHABLE one already does. That is not an invention: a relay whose
// socket closes counts towards SimplePool's EOSE, so "we asked and got nothing" is the answer every reader
// here is already written to survive — and the careful ones (_oneComplete, _newestByD, _fetchMyClearance)
// separate it from "the church has nothing" by other means, which this does not disturb. Not answering at
// all would be a NEW state that nothing in the app has ever had to handle.
const _poolSubMany = pool.subscribeMany.bind(pool);
pool.subscribeMany = (urls, filters, handlers) => {
  const u = (Array.isArray(urls) ? urls : []).filter(Boolean);
  if (u.length) return _poolSubMany(u, filters, handlers);
  try { setTimeout(() => { try { if (handlers && handlers.oneose) handlers.oneose(); } catch (e) {} }, 0); } catch (e) {}
  return { close() {} };
};
const _poolQuerySync = pool.querySync.bind(pool);
pool.querySync = (urls, filter, opts) => {
  const u = (Array.isArray(urls) ? urls : []).filter(Boolean);
  return u.length ? _poolQuerySync(u, filter, opts) : Promise.resolve([]);
};
// EVERY RELAY THE POOL OPENS STARTS PATIENT. The loop in _publishAny can only raise the give-up on a relay
// object that already exists, and the pool creates that object INSIDE the publish it is about to make — so
// the first send to each relay, and the first after every reconnectAll() (which deletes them), ran at the
// library's 4.4s and recorded a false silence on any slow link. That is the busiest moment there is, right
// after a recovery, and it seeded the next count. Raising it as each relay is born covers what the loop
// cannot reach; the loop stays as the belt to this braces, in case a library change renames this method.
// …AND EVERY SOCKET IT OPENS IS NOTICED HERE, whichever path opened it (see _relayUp below). This is the one
// door every pool path goes through — subscribe, publish, querySync, _askOneRelay — so it is where a socket
// coming back after an outage can be seen at all; the library's own success hook fires on its subscribe path
// only. A dial that FAILS is recorded here too, so the next socket that does come up is known to be a return.
try {
  const _ensure = pool.ensureRelay.bind(pool);
  pool.ensureRelay = function (url, params) {
    return Promise.resolve(_ensure(url, params)).then((r) => {
      try { if (r && r.publishTimeout < 11000) r.publishTimeout = 11000; } catch (e) {}
      try { _relayUp(url, r); } catch (e) {}
      try { _watchRelayClose(url, r); } catch (e) {}   // …and noticed again if it DROPS — see _scheduleRedial
      return r;
    }, (err) => { _relayFailed(url); throw err; });
  };
} catch (e) {}

// NOTICE WHEN A SOCKET COMES BACK — because nothing in this file ever did, and every recovery path depended
// on somebody else noticing first.
//
// When a relay socket drops (a phone backgrounded, a screen off, a signal blip, a relay restart) nostr-tools
// reconnects it, but it does NOT re-issue the REQs that were open on the old one. So the socket is healthy and
// the subscriptions are dead — and relaysHealthy(), which reads the pool's live connection state, correctly
// answers `true` for the rest of the session. The app's 90-second safety net skips on exactly that answer, so
// nothing recovers: a room left open goes quiet under someone who is sitting still reading it, and the group
// list stops reporting new messages, with no error anywhere. Measured 2026-08-16 against relay.sqlite — relay
// holds 7 messages, screen says 4, and one published a minute later never arrives either.
//
// The steward console solved this months ago (src/steward.src.js, `_subbedOn`); the member app never got it.
//
// ITS OWN EVENT, not `trinity-reconnect`. That one means "reconnectAll() has already torn everything down and
// only you can rebuild it" — mandatory, never debounced. This is the opposite: nothing was torn down, and it
// arrives once per relay, so a flapping link would force a full teardown and re-subscribe per relay per flap.
// app.jsx puts this on the advisory path. Mirrors the console's `steward-relay-returned`.
//
// KEYED ON THE RELAY INSTANCE, not the url. nostr-tools calls this from its subscribe path on EVERY
// subscription, not only on a new socket — so comparing urls would fire on every ordinary read and re-subscribe
// the whole app in a loop. A real reconnect creates a new AbstractRelay; that is the only thing worth reacting
// to. (The console's AUDIT-9 note records what the url-keyed version cost: 8 full-roster re-seals against 1.)
//
// AND "FIRST SIGHT" IS NOT ALWAYS A FIRST CONNECT. Device round 2026-10-01 (Oppo): a parent launched in
// airplane mode, unlocked, opened Children's accounts ("Couldn't reach your church just now") and switched the
// radio back on. It stayed on that for 5 min 40 s, relaysHealthy() true and relayReady() false throughout.
// Reproduced in a headless browser against a real gateway: every subscription the app made while offline had
// failed and closed; the FIRST socket to come back was opened by the outbox's retry of the unlock's queued
// join announce — a publish, which never calls the library's success hook — and this handler treated it as
// "first sight" anyway. So nothing re-subscribed, the relay (which challenges only a gated REQ) never asked us
// to authenticate, and the 90-second beat skipped on relaysHealthy() for ever. So: a socket that comes up
// after a FAILED dial to that relay is a return, and so is a new instance, whichever path opened it. A socket
// on a boot that never failed is still first sight — the subscriptions that opened it are the live ones.
const _liveRelay = new Map();   // normalizeURL(url) -> the AbstractRelay last seen connected there
const _relayDown = new Set();   // normalizeURL(url) whose last dial failed and which has not come back since
function _relayKey(url) { try { return normalizeURL(url); } catch (e) { return String(url || ''); } }
function _relayFailed(url) { try { _relayDown.add(_relayKey(url)); } catch (e) {} }
function _relayUp(url, live) {
  if (!live) return;                         // can close between ensureRelay resolving and this callback
  const key = _relayKey(url);
  const prev = _liveRelay.get(key);
  _liveRelay.set(key, live);
  const wasDown = _relayDown.delete(key);
  if (prev === live) return;                 // the same socket we already knew
  if (prev === undefined && !wasDown) return;   // first sight on a connection that never failed
  window.dispatchEvent(new CustomEvent('trinity-relay-returned', { detail: { url } }));
}
pool.onRelayConnectionSuccess = (url) => {
  try { _relayUp(url, pool.relays.get(url)); } catch (e) {}
};
pool.onRelayConnectionFailure = (url) => { _relayFailed(url); };

// A RELAY THAT DROPS UNDER US IS DIALLED AGAIN — because with two relays, nothing else ever did.
// Sim 2026-10-02, item 18: "phones stop getting church updates after a relay restart".
//
// nostr-tools does not reconnect a socket that closes (enableReconnect is off, and turning it on is the broader
// change that also has to replay REQs and re-answer NIP-42). The pool simply forgets the relay, and its
// subscriptions are closed. Redialling therefore happened only when SOMETHING ELSE next asked the pool for that
// address — a new subscription, a publish. Nothing asks for no reason, so:
//   • one relay: relaysHealthy() goes false, the 90-second beat re-subscribes, and it recovers (slowly);
//   • TWO or more, one of which restarts: relaysHealthy() stays TRUE ("one live socket is enough to work"), the
//     beat skips for ever, and the restarted relay is never spoken to again. Everything this phone reads
//     through it — services, rotas, requests — stops until the app is restarted. Reproduced in a headless
//     browser against two real gateways: after the restart a published service never arrived in 108 seconds.
//
// WHAT THIS DOES. When a socket that WAS connected closes and WE did not close it, wait, then ask the pool for
// that address again. Success runs through the ensureRelay wrapper above, so `_relayUp` sees a new instance and
// fires `trinity-relay-returned` — the app's existing, debounced, jittered re-subscribe signal. This adds no new
// recovery logic; it makes the existing one reachable.
//
// WHAT IT DELIBERATELY DOES NOT DO.
//   • Dial an address it never connected to, or one the relay gate no longer admits (`_netRelays`): re-dialling
//     is not a way to widen which relays a church talks to (CLAUDE.md rule 10). Only an address this pool had
//     already reached, and still passes the gate.
//   • Redial a socket WE closed. reconnectAll() and _maybeDropRelay() close on purpose; they are marked first.
//   • Hammer. 5s, 15s, 45s, 2min, 5min — each plus up to 5s of jitter, because a relay restart drops EVERY phone
//     in the congregation at the same instant and a fixed delay would bring them all back in the same second.
//     After the last attempt it stops; foregrounding the app re-subscribes and dials as it always did.
//   • Run while the app is in the background (the foreground path covers that), or while a dial is already
//     pending for that address.
const _REDIAL_MS = [5000, 15000, 45000, 120000, 300000];
const _redialState = new Map();     // normalizeURL(url) -> { n: attempts made, timer }
const _closedByUs = new WeakSet();  // relay objects WE closed on purpose
try {
  const _close = pool.close.bind(pool);
  pool.close = function (urls) {
    try { for (const u of (urls || [])) { const r = pool.relays.get(_relayKey(u)); if (r) _closedByUs.add(r); } } catch (e) {}
    return _close(urls);
  };
} catch (e) {}
const _REDIAL_STABLE_MS = 60000;   // a connection that lasted this long was a real one: its eventual drop starts the count afresh
function _watchRelayClose(url, r) {
  if (!r || r._t1Watched) return;
  r._t1Watched = true;
  r._t1At = Date.now();
  const prev = r.onclose;
  r.onclose = function () {
    try { if (typeof prev === 'function') prev.apply(this, arguments); } catch (e) {}
    try {
      if (_closedByUs.has(r)) return;
      // A socket that connects and drops again at once (a box crash-looping, a refusal that closes) must NOT earn
      // a fresh set of attempts each time it connects, or this becomes a re-subscribe every few seconds for ever.
      // The count is therefore only forgotten once a connection has proved itself by staying up.
      if (Date.now() - (r._t1At || 0) >= _REDIAL_STABLE_MS) _redialState.delete(_relayKey(url));
      _scheduleRedial(url);
    } catch (e) {}
  };
}
function _scheduleRedial(url) {
  const key = _relayKey(url);
  let st = _redialState.get(key);
  if (!st) { st = { n: 0, timer: null }; _redialState.set(key, st); }
  if (st.timer) return;   // one pending at a time
  if (st.n >= _REDIAL_MS.length) {   // gives up rather than hammer: the address may be dead for good, so look up the relay's CURRENT one
    _redialState.delete(key);
    _bridgeToReResolve(url);
    return;
  }
  const delay = _REDIAL_MS[st.n] + Math.floor(Math.random() * 5000);
  st.timer = setTimeout(() => { st.timer = null; _redialNow(url, key, st); }, delay);
}
async function _redialNow(url, key, st) {
  try {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { _redialState.delete(key); return; }   // backgrounded: coming back re-subscribes and dials
    if (!_netRelays([url]).length) { _redialState.delete(key); return; }                                                // not (or no longer) one of ours
    const there = pool.relays.get(key);
    if (there && there.connected) { _redialState.delete(key); return; }                                                  // something else already brought it back
    st.n++;
    await pool.ensureRelay(url);   // success: _relayUp fires trinity-relay-returned and _watchRelayClose re-arms
  } catch (e) { _scheduleRedial(url); }
}

// Redial exhausted for an address: hand over to the directory re-resolve (proof-gated adoption via isNetworkRelay, RULE 10).
// Calls _reResolveAllRelayNames directly; it does NOT dispatch trinity-relays.
function _bridgeToReResolve(url) {
  if (CANONICAL_RELAYS.includes(url)) return;   // canonical relays are fixed addresses, never re-resolved by relay-name handle
  let ns = {};
  try { ns = JSON.parse(localStorage.getItem('trinityone.relaynames') || '{}'); } catch {}
  for (const cp of Object.keys(ns)) {
    if (_relayHandle(ns[cp])) { _reResolveAllRelayNames(); return; }
  }
}

let sk = null, pub = null;
// Do we answer a relay's NIP-42 challenge? ALWAYS — this is deliberately hardcoded true.
//
// It began (SECURITY-AUDIT-2026-07-06 M3) as "true only once we know we belong to an invite-only group", on
// the reasoning that proving your key to the relay is a privacy cost worth paying only for gated content.
// AUDIT-III (2026-07-13) inverted that: the roster, care records and safeguarding lists were world-readable to
// anonymous clients, and closing THAT meant almost everything a member reads is now gated — so a member who
// declines the challenge simply sees an empty church. The privacy argument also barely held: a joined member
// has already published a signed member: doc over the same socket, so the relay knows them regardless.
//
// DO NOT narrow this back to invite-only groups. Re-introducing the condition re-opens the roster leak.
// (The RELAY still challenges lazily — only when a gated read is withheld — which is the perf design and is
// unrelated to this flag. The comment that used to sit here described the old, narrowed behaviour and
// contradicted the line below it; that is exactly how a fixed leak gets un-fixed. Corrected 2026-07-26.)
let _needAuth = true;
// A SECOND DECISION IN THE SAME SECOND MUST BEAT THE FIRST, AND `created_at` IS WHOLE SECONDS.
// Audit 2026-09-04.
//
// pin/unpin and hide/unhide are pairs that write the SAME replaceable document, so "undo" is just a second
// write to it. NIP-01 breaks a created_at tie by keeping the LOWEST event id — a hash, i.e. a coin toss — so
// Undo pressed within a second of the action it undoes was refused about half the time, measured over 200
// trials. What a leader sees is a message that will not come back, or a pin that will not clear, with no
// error: the relay accepted the event and simply kept the older copy.
//
// The console has had this since it was written (`_monotonic` in src/steward.src.js, applied inside
// _publishSigned). This is the same rule for the member app, and it is kept deliberately narrow — only the
// writes a person (or a launch) can genuinely repeat inside a second.
// CALLERS (rule 2, grepped 2026-10-03; care writers added 2026-10-16): the four moderation writes (pinPost,
// unpin, hideMessage, unhideMessage), and since sim item 19 setEventRsvp, announceMembership (the join AND its
// heartbeat) and leaveMembership; and since 2026-10-16 the six care writers — fillCareSlot, clearCareSlot,
// markCareSkip, clearCareSkip, setCareAvail, clearCareAvail — after the owner hit the same-second refusal on a
// care meal-note (they were listed below as the unstamped gap until then). Other toggles that write one fixed
// d-tag (serving replies, unavailability) have the same exposure and are NOT stamped here (noticed 2026-10-03).
//
// The +600s bound is OURS, not the relay's — the relay refuses past +900s (event-store.mjs) and the console
// uses 600 in `_monotonic`. Two programs that must agree keep the tighter number; 700 undos in one second
// would otherwise stamp a document nothing will accept, and a rare tie is the better failure.
const _lastStampF = new Map();
function _monotonicF(tmpl) {
  const d = ((tmpl.tags || []).find(t => t[0] === 'd') || [])[1] || ('kind:' + tmpl.kind);
  const nowS = Math.floor(Date.now() / 1000);
  const want = tmpl.created_at || nowS;
  const last = _lastStampF.get(d) || 0;
  let at = want > last ? want : last + 1;
  if (at > nowS + 600) at = want;
  _lastStampF.set(d, at);
  return at === tmpl.created_at ? tmpl : { ...tmpl, created_at: at };
}

// NIP-42: when a relay challenges, prove our pubkey by signing the auth event with our key — so the relay serves
// us our church's PRIVATE docs (the member roster, safeguarding lists, media key, Care module, invite groups).
// SECURITY-AUDIT-2026-07-13: this was `false` (auth only in the guardian flow), which meant an ordinary member
// never authenticated — and because the relay can't then tell a member from an anonymous attacker, it served the
// membership roster + care PII to the whole internet (the arrest-list leak). Those docs are now NIP-42-gated on the
// relay, so a member MUST authenticate to read them. Auth is still LAZY — the pool signs only when a relay actually
// challenges (i.e. only when we REQ gated content), so pure public browsing sends no auth. The privacy trade is
// small and mostly illusory: a member who has JOINED already publishes a signed member: doc over this same
// connection, so the relay already knows their pubkey; auth only additionally exposes a pure lurker. For an
// underground church, not leaking the roster to anonymous clients outweighs a joined member proving they're a
// member to their own church's relay. (Child safety was always enforced server-side regardless of this flag.)
// AUDIT-2026-07-28 F12. When did we last prove who we are to a relay? 0 = never on this connection.
// Needed because an EOSE IS NOT EVIDENCE OF ABSENCE. The comment directly below spells out that the church
// docs hub fetches and EOSEs BEFORE the auth round-trip finishes on a fresh boot — so "the relay answered and
// had no name key" and "the relay would not tell us, because we had not proved we are a member" are the same
// bytes. syncSealedNames treated that as "this church has no key" and republished an ADMITTED member's name
// sealed to the church key alone, making them Anonymous to their entire congregation. Reproduced by running
// the shipped function: ring empty + EOSE seen + unauthenticated -> 1 publish.
//
// A timestamp rather than a boolean, deliberately: `hub.eosed` is set once and NEVER reset, including across
// the post-auth refetch, so a boolean would still be satisfied by the pre-auth EOSE. The question that
// actually matters is whether the relay answered us AFTER it knew who we were.
let _relayAuthedAt = 0;
// …AND WHEN DID A RELAY ACTUALLY ACCEPT ONE? `_relayAuthedAt` above is stamped when we SIGN the auth event,
// which is not the same claim and never was: the relay can still refuse it (a clock outside its window, a
// blocked key) or the socket can die before the answer comes back. The fourth audit of the 2026-09-04 branch
// caught a safeguarding guard resting on the weaker signal and reading "we know who the children are" over
// an answer the relay had never gated.
//
// A SECOND signal rather than a stricter version of the first, deliberately. Four gates read `_relayAuthedAt`
// and every one of them fails CLOSED — tightening it would make them refuse in more cases, and a read gate
// that wrongly refuses is this codebase's worst failure class (a screen that is simply blank, with nothing to
// say why). So the existing four keep the optimistic signal and its documented limits; anything that wants
// "the relay agreed" asks for it explicitly. Reset with it in reconnectAll: a new connection has proved
// nothing yet.
let _relayAuthOkAt = 0;
const _relayAuth = new Map();    // url -> { okAt, failedAt, reason } — per relay, see authState()
let _relaySkewSec = 0;           // this device's clock minus the relay's, seconds; 0 = unknown/never measured
let _skewMeasuredAt = 0;
// Observe the relay's OK for our AUTH without waiting on it here. nostr-tools resolves `relay.authPromise`
// from that OK — and it can only resolve AFTER this signer returns the event, so awaiting it inside the
// signer would deadlock the auth we are trying to complete. Hand it to a microtask instead.
// The pool keys its map by normalizeURL(); a raw .get() misses silently (three prior occurrences).
function _noteAuthAccepted(url) {
  Promise.resolve().then(() => {
    let r = null;
    try { r = pool.relays.get(normalizeURL(url)); } catch (e) {}
    const p = r && r.authPromise;
    if (!p || typeof p.then !== 'function') return;
    // RECORD THE REFUSAL, do not just decline to record the acceptance. This used to be `() => {}`, so a
    // rejected AUTH was indistinguishable from one still in flight — and the consequence was measured on a
    // phone on 2026-09-04: with the clock 15 minutes out the relay refuses the AUTH (its window is 600s),
    // the socket STAYS OPEN, `relaysHealthy()` keeps reporting true, and every gated read returns empty. The
    // member is then shown "Waiting to be let in" though the church admitted them weeks ago.
    //
    // It does not self-heal, and that is the half nobody had measured: nostr-tools caches `relay.authPromise`,
    // so once it has settled the client NEVER SIGNS AGAIN on that socket. Correcting the clock changes
    // nothing; new subscriptions ride the same poisoned connection. I soaked it for eleven minutes at zero
    // drift across eleven polls and it never recovered; only closing the socket did.
    // PER RELAY. These were two module scalars, so with one relay accepting and another refusing the answer
    // depended on which settled LAST — a member of two churches, banned by one, saw the ban's relay decide
    // for both, or not, by arrival order. Keyed by url, and `failed` below means "no relay will have us".
    const key = normalizeURL(url);
    p.then(() => { _relayAuthOkAt = Date.now(); _relayAuth.set(key, { okAt: Date.now(), failedAt: 0, reason: '' }); },
           (err) => { _relayAuth.set(key, { okAt: 0, failedAt: Date.now(), reason: String((err && err.message) || err || 'refused').slice(0, 120) }); });
  });
}
// WHAT THE RELAY ACTUALLY SAID, so a screen can stop guessing. `failed` means the relay REFUSED our proof —
// not that we are offline (the socket is up) and not that the church has not admitted us (it may have).
// Deliberately NOT wired into the four gates that read `_relayAuthedAt`: they fail closed, and a read gate
// that wrongly refuses is this codebase's worst failure class. This is for telling a person what happened.
function authState() {
  let okAt = 0, failedAt = 0, reason = '';
  for (const v of _relayAuth.values()) {
    if (v.okAt > okAt) okAt = v.okAt;
    if (v.failedAt > failedAt) { failedAt = v.failedAt; reason = v.reason; }
  }
  // `failed` = SOMETHING refused us and NOTHING has accepted us. One refusing relay beside a working one is
  // not a failure the member should be told about, and must never tear down the connection that works.
  return { okAt, failedAt, reason, failed: !!failedAt && !okAt, skewSec: _relaySkewSec, skewAt: _skewMeasuredAt };
}
// THE RELAY CANNOT TELL US WHY, so we have to find out. gateway.mjs:5382 makes "your clock is outside the
// window" and "this church has BLOCKED you" one condition with one else-branch — byte-identical refusals,
// socket left open in both cases. Proved against the real gateway 2026-09-05.
//
// That matters because the two want opposite handling. A wrong clock is fixed by re-challenging, and stops
// as soon as the clock is right. A ban is permanent, and re-challenging it every ninety seconds turns every
// blocked phone into a standing load on the relay that removed them — while telling them their clock is
// wrong and that their posts will send once it reconnects, neither of which is true.
//
// The measured skew is the only honest discriminator we have. Half the relay's window (600s) is the
// threshold: comfortably outside normal drift, comfortably inside "this clock cannot authenticate".
const CLOCK_FAULT_SEC = 300;
function clockLooksWrong() { return !!_skewMeasuredAt && Math.abs(_relaySkewSec) >= CLOCK_FAULT_SEC; }
// Best-effort measurement of THIS DEVICE's clock against the relay's, so the app can name the cause instead
// of implying one. The HTTP `Date` header is not CORS-safelisted, so a phone cannot read it cross-origin;
// the relay reports its own seconds in /status instead. An older relay has no `now`, and then we say nothing
// about clocks rather than guessing. Never throws, never blocks anything.
async function measureRelaySkew(preferUrl) {
  // NOT relays[0]. That is the first relay this phone ever added — whichever church it belonged to — and a
  // box there could hand back any `now` it liked, which was then rendered to the member as fact. Prefer the
  // relay that actually refused us, then the church's own gated set, and only then the raw list.
  // TRY EVERY CANDIDATE, not just the first. The first version asked ONE relay and gave up if it could not
  // answer — and `now` is new, so ANY relay on an older build returns nothing. Measured on the Oppo
  // 2026-09-05: the skew stayed 0 for three minutes with the clock a quarter-hour out, because the relay the
  // resolution happened to pick was on build 7a292ca. Passing the url by hand returned 900 immediately.
  // The consequence was not cosmetic: no measurement means clockLooksWrong() stays false, which means the
  // recovery never fires — the fix silently did nothing for the case it exists for.
  const cands = [];
  const add = (u) => { const v = String(u || ''); if (v && !cands.includes(v)) cands.push(v); };
  add(preferUrl);
  for (const [k, v] of _relayAuth) if (v.failedAt && !v.okAt) add(k);   // the ones that actually refused us
  try { (churchRelays() || []).forEach(add); } catch (e) {}
  (window.Fellowship.relays || []).forEach(add);
  for (const url of cands) {
    const base = String(url).replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:').replace(/\/relay\/?$/i, '');
    if (!/^https?:\/\/.+/i.test(base)) continue;
    try {
      const r = await fetch(base + '/status', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      if (!r.ok) continue;
      const j = await r.json();
      if (!j || typeof j.now !== 'number') continue;   // that relay is too old to say — ask the next
      _relaySkewSec = Math.round(Date.now() / 1000 - j.now);
      _skewMeasuredAt = Date.now();
      return _relaySkewSec;
    } catch (e) { /* unreachable or not JSON — try the next */ }
  }
  return 0;   // nobody could tell us: say nothing about clocks rather than guess
}
let _sgSelf = { cp: '', me: '', isMinor: false, known: false };
// ONE PHONE IS NOT ONE PERSON. The remembered safeguarding answer is keyed by church AND member, and the
// in-memory copy carries the member it belongs to, for the same reason ADMITTED_OK_LS is keyed `cp|pub`
// (see _noteAdmitted). The rule is about IDENTITY, not about how an identity arrived: keyed by church alone,
// this answered about a DEVICE, and a device is not a person. Any second account on it inherited the first
// one's answer — a 12-word restore or reseat, an adopted steward seed, a phone passed on, the family flow.
//
// The family flow is the loudest route, not the only one: createChildAccount mints and reveals a child's
// twelve words on the PARENT's phone and ends by handing the phone over, so the child's first Community tab
// painted the parent's cached room list — by name, including rooms the church marked adults-only — and read
// the parent's remembered "not a child". A young person who joins on their own device from an invite link
// never touches that flow and was always right; nothing here keys off the family sheet, only off the key.
//
// WHAT INVALIDATES A REMEMBERED ANSWER when the church's view of a person changes — a steward marking an
// EXISTING member as a minor, or clearing them — is that member's own sealed clearance arriving. It sets
// `known`, and the branch below rewrites the stored value from it, so the church's word always outranks the
// remembered one. ChatScreen re-asks on exactly that transition (its effect lists `clearanceKnown` and
// `isMinor` among its dependencies), so the rewrite lands in the session the steward made the change, not
// the one after. Until that document reaches the phone the old answer stands — on a thin link that can be
// the whole session, and on a phone that never reconnects it is for ever. That window is the price of the
// cache existing and it is deliberate: expiring the answer instead would gate every ordinary adult in every
// safeguarding church whose phone had been offline a while, which is the larger harm the three-answer rule
// below exists to avoid. What the window exposes is the room NAME — the relay withholds an adults-only
// group's MESSAGES from a minor whatever this phone believes.
const SG_ASSUME_KEY = 'trinityone.sgassume.';   // + churchPubHex|memberPubHex -> '1' | '0'
// WHO IS ASKING? Same expression, same order, as subscribeChurchSafeguard's own `me` — the two must agree or
// the answer would be filed under one identity and looked up under another. Empty until deriveFromIdentity
// runs (a keyless or PIN-locked boot), and every caller below treats empty as "cannot attribute".
const _mePub = () => (window.Fellowship && window.Fellowship.myPubkey) || pub || '';
// MY OWN answer for THIS church, or null. Both halves must match. Church, because a member of two
// congregations gets a different answer in each — that gap is already recorded at publishCareRequest. Member,
// because of the paragraph above; a `_sgSelf` left in a module variable by whoever used the phone last is not
// evidence about whoever is holding it now.
function _sgMine(cp) {
  const me = _mePub();
  return (cp && me && _sgSelf.cp === cp && _sgSelf.me === me) ? _sgSelf : null;
}
// MUST THIS APP TREAT ME AS POSSIBLY A CHILD? Three answers, and the third is not the second — the same
// shape publishCareRequest uses, and for the same reason. `clearanceKnown` alone is NOT a usable gate: it is
// set only by this member's OWN sealed clearance, and a church that has never used safeguarding publishes
// none for anybody, so in that church it never becomes true. Gating on its absence would hide every
// adults-only room from every member of such a church for ever, with no message — a silent blank screen,
// which is worse than the disclosure being prevented.
//
// So ask the second question with a real answer: does this church clear anyone at all?
//   null  — could not ask (offline, unauthenticated): assume, rather than guess
//   []    — this church clears nobody, so there is no child audience to get wrong: do not gate
//   [..]  — safeguarding is in use here and we have not heard about this member: assume
async function _assumeMinor(cp) {
  if (!cp) return false;
  const me = _mePub();
  // No member pubkey yet means we cannot say WHOSE answer a stored one is, so we neither read nor write one
  // and fall through to asking the church. That direction is safe: an unanswerable relay returns null below,
  // which assumes. The alternative — a key with an empty member half — is the shared answer this fixes.
  const slot = me ? SG_ASSUME_KEY + cp + '|' + me : '';
  const mine = _sgMine(cp);
  if (mine && mine.known) {
    // Remember it HERE, where it is also read. The write used to live back in the subscription, which meant
    // a test could only assert that the line existed — and a line can be present and unreachable. Reading
    // and writing in one function is what makes "is the answer remembered?" an executable question.
    const v = mine.isMinor ? '1' : '0';
    // …and only when this device may hold church data at all, which every other cache writer here asks
    // (_mayCache) and this one did not. A locked boot wipes the caches and then repopulates them; see the
    // note at _mayCache for why a wipe that keeps writing is theatre.
    if (slot && _mayCache()) {
      try { if (localStorage.getItem(slot) !== v) localStorage.setItem(slot, v); } catch (e) {}
      // The church-only key this replaced can never match again, so it cannot give a wrong answer — but it
      // still names a congregation on the device, and nothing else would ever remove it outside a PIN lock.
      // Dropped here rather than in a migration pass, and deliberately NOT read first: its value is exactly
      // the unattributed answer this change exists to stop trusting.
      try { localStorage.removeItem(SG_ASSUME_KEY + cp); } catch (e) {}
    }
    return !!mine.isMinor;                                             // the church has told us outright
  }
  if (slot) { try { const v = localStorage.getItem(slot); if (v === '0') return false; if (v === '1') return true; } catch (e) {} }
  const audience = await _fetchChildCareAudience(cp);
  if (audience === null) return true;
  return audience.length > 0;
}
// HAS THIS CHURCH MARKED ME A CHILD? -- 'marked' | 'unmarked' | 'unknown' (Networks member step 1; audits of 590fa968 and 131b7e4f).
// Not _assumeMinor: that answers "true" for three different things -- marked, could-not-ask, and "this church uses safeguarding and has not
// cleared me" (an assume-a-child POLICY). Network content follows the owner's 2026-10-21 rule instead: trust the church's markings, an
// unmarked member is an adult and is served (the relay's netReader does the same, by minorOf). And the answer must be about THIS MEMBER:
// the church's list of who it clears (_fetchChildCareAudience) says nothing about whether I am marked, so it is never consulted here --
// a marked child whose own clearance had not arrived yet read as 'unmarked' through it (audit of 131b7e4f, F1).
//   my own sealed clearance has arrived (the subscription)   -> marked / unmarked, as it says
//   a remembered answer for (church, me)                     -> marked / unmarked (written only from that clearance, by _assumeMinor)
//   my clearance record, FETCHED (_fetchMyClearance):
//       { found:true }   -> as the record says
//       { found:false }  -> unmarked: authenticated, and this church has published no marking about me
//       null / a throw   -> unknown, and the caller shows nothing
// Callers: Fellowship.minorStanding (app/app.jsx's network child gate only).
async function _minorStanding(cp) {
  if (!cp) return 'unknown';
  const me = _mePub();
  if (!me) return 'unknown';
  const mine = _sgMine(cp);
  if (mine && mine.known) return mine.isMinor ? 'marked' : 'unmarked';
  try { const v = localStorage.getItem(SG_ASSUME_KEY + cp + '|' + me); if (v === '1') return 'marked'; if (v === '0') return 'unmarked'; } catch (e) {}
  const rec = await _fetchMyClearance(cp);
  if (!rec) return 'unknown';
  if (rec.found === true) return rec.minor ? 'marked' : 'unmarked';
  if (rec.found === false) return 'unmarked';
  return 'unknown';
}
// MAY THIS PERSON OPEN A PUBLIC NEED? Module scope, not a method, so publishCareNeed reaches the real rule
// rather than whatever `window.Fellowship` happens to be — and so a test that lifts the publisher lifts this
// with it instead of stubbing the one decision that matters.
async function _careNeedRefusal(cp) {
  const mine = _sgMine(cp);   // MY answer for THIS church — not the last person to hold this phone (see _sgMine)
  if (mine && mine.isMinor) return 'minor-cannot-open';
  const sure = !!(mine && (mine.isMinor || mine.known));
  if (!sure) {
    // Exactly the second question publishCareRequest asks, and for the same reason: a church that has never
    // used safeguarding has cleared nobody, and refusing on that alone would block every ordinary adult.
    const audience = await _fetchChildCareAudience(cp);
    if (audience === null) return 'unknown-clearance';   // could not even ask
    if (audience.length) return 'unknown-clearance';     // safeguarding is in use here — do not guess
  }
  return '';
}   // what MY OWN sealed clearance says about me — see subscribeChurchSafeguard
pool.automaticallyAuth = (url) => async (authEvent) => {
  if (!_needAuth) throw new Error('nip42: auth declined — no gated resource for this member');
  if (!_gate.admits(url)) throw new Error('nip42: relay not admitted');
  if (!sk) { try { await window.Fellowship.ready; } catch {} }
  if (!sk) throw new Error('no key');
  _relayAuthedAt = Date.now();
  _armAuthRefetch();   // once we auth, re-fetch the gated docs that were withheld before we proved membership
  _noteAuthAccepted(url);   // …and stamp the STRONGER signal only if the relay says yes
  return finalizeEvent(authEvent, sk);
};
// A member's church docs (groups, care, roster, chat tags) are NIP-42-gated, and auth is LAZY — it only
// happens once a gated REQ draws a challenge. On a fresh member's first boot the church-docs hub fetches and
// EOSEs BEFORE that auth round-trip finishes, so the relay withholds the gated docs and nothing re-fetches —
// the member sees an empty-looking church until a background+resume. Fix: the first time we sign an auth on a
// (re)connection, force ONE re-fetch a moment later, when the socket is authenticated. Debounced + armed once
// per connect (reconnectAll re-arms), so it never loops (a re-fetch on an already-authed socket draws no new
// challenge). Belt-and-braces with the existing resume re-fetch, which stays as the backstop on slow links.
let _authRefetchArmed = false, _authRefetchT = null;
function _armAuthRefetch() {
  if (_authRefetchArmed) return;
  _authRefetchArmed = true;
  if (_authRefetchT) clearTimeout(_authRefetchT);
  _authRefetchT = setTimeout(() => {
    _authRefetchT = null;
    try { refetchChurchDocs(); } catch (e) {}
    // F12: syncSealedNames now refuses to act on a pre-auth answer, and it is only triggered by setProfile or
    // by a name key arriving — neither of which happens for a member awaiting approval, whose church has no
    // key for them BY DESIGN. Without this re-run, requiring auth would re-create the bug it replaced: a
    // pending member showing on the steward's console as "Anon", which is the one screen where their name is
    // how you decide whether to admit them. Fires after the refetch's own EOSE has had time to land.
    setTimeout(() => { try { window.Fellowship.syncSealedNames(); } catch (e) {} }, 2500);
  }, 1300);
}
// FEDERATION Phase 2 — enforcement probe. Before ADOPTING a relay a church declares in its signed NIP-65
// list, confirm the relay actually applies TrinityOne's membership/safeguarding policy by reading its
// NIP-11 doc and checking `trinityone.enforces`. This is a CAPABILITY check, not the trust anchor — the
// trust anchor is that the relay came from the church's own SIGNED kind:10002 (a bad relay can't inject
// itself; a lying relay only gets in if the church itself put it there). Fail-closed: unreachable or
// unverified → not adopted, so a gated read never lands on a relay that would serve it to anyone.
//
// AND IT IS NOT THE NETWORK-MEMBERSHIP GATE — said here because it is the closest thing in this file to one
// and it has been mistaken for one before (see _probeRelayEnforces in the console, and AUDIT-2026-07-27).
// `trinityone.enforces` is a relay REPORTING ON ITSELF over an unauthenticated GET; the field is simply
// "does this box hold at least one church". A host can print it. What it does honestly is FILTER CANDIDATES:
// it keeps the client from adopting a relay that would not apply the rules even though the church named it.
// Whether a relay is one of ours is isNetworkRelay() above — the C2 possession proof plus the church's own
// signature — and that predicate is not consulted anywhere yet (plan C4). This probe is unchanged by it.
const _relayInfoCache = new Map();   // wssUrl -> Promise<trinityone-block|null>, cached so we probe each relay once
function _relayInfo(wssUrl) {
  if (_relayInfoCache.has(wssUrl)) return _relayInfoCache.get(wssUrl);
  const p = (async () => {
    try {
      const httpUrl = String(wssUrl).replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/+$/, '');
      // Hard timeout via Promise.race — CapacitorHttp (native iOS/Android) patches fetch and may IGNORE the
      // AbortController signal, so the race is what actually bounds a hung probe on-device (web honours both).
      const ctrl = new AbortController(); const to = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 6000);
      const info = await Promise.race([
        (async () => { const res = await fetch(httpUrl, { headers: { Accept: 'application/nostr+json' }, signal: ctrl.signal }); return res.ok ? res.json() : null; })(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('relay-info timeout')), 6500)),
      ]);
      clearTimeout(to);
      return (info && info.trinityone) ? { ...info.trinityone, name: info.name || '' } : null;
    } catch { return null; }   // fail-closed: unreachable/unparseable/timeout = no capability info
  })();
  // M-7c: don't cache failed probes — a transient NIP-11 timeout must not strand a self-hosted member.
  // The #3 recovery re-drive in subscribeChurchRelays re-reads this cache on every churn, so a cached
  // null means "never probe again". Clearing on null lets the next churn retry.
  p.then(v => { if (!v) _relayInfoCache.delete(wssUrl); });
  _relayInfoCache.set(wssUrl, p);
  return p;
}
// NIP-42 auth is best-effort: public church reads are NOT auth-gated, so a slow/failed auth handshake
// (e.g. "auth timed out" over a tunnel) must never surface as an uncaught error or block anything.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (e) => {
    const m = e && e.reason && (e.reason.message || String(e.reason));
    if (m && /auth[\s-]?(timed out|required|failed)|no key/i.test(m)) e.preventDefault();
  });
}

// kind-0 profile metadata cache (pubkey -> {name, picture, about, nip05}). Persisted to localStorage so
// names/handles show INSTANTLY on the next load (chat, the People directory) instead of resolving fresh.
const profiles = {};
const pendingProfiles = new Set();
// A MEMBER'S BIO (kind-0 `about`) COMES FROM OTHER PEOPLE'S EVENTS, so it is checked on the way in: a string or
// nothing, never more than 160 characters (the cap the profile screen enforces). Anything else -> ''. It is
// rendered as text only. A cut that would split an emoji's surrogate pair drops the stranded half.
const ABOUT_MAX = 160;
function _profileAbout(v) {
  if (typeof v !== 'string') return '';
  return v.length > ABOUT_MAX ? v.slice(0, ABOUT_MAX).replace(/[\uD800-\uDBFF]$/, '') : v;
}
// A MEMBER'S PINNED VERSE ({ ref, text, version }) also comes from other people's events, so it is checked on the way
// in: an object whose three fields are strings, ref 1-80, text 1-500 (cut, never leaving half an emoji), version <= 40.
// Anything else -> null. Rendered as text only. (setProfile and _recoverOwnProfile carry the same rule INLINE, for
// the lifted-harness reason given in _recoverOwnProfile.)
function _profilePin(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (typeof v.ref !== 'string' || typeof v.text !== 'string' || typeof v.version !== 'string') return null;
  if (!v.ref || v.ref.length > 80 || !v.text || v.version.length > 40) return null;
  return { ref: v.ref, text: v.text.slice(0, 500).replace(/[\uD800-\uDBFF]$/, ''), version: v.version };
}
// P4: coalesce per-message profile lookups into ONE kind-0 sub. Firing a separate sub per unknown chat author
// (as a 200-message backfill does) can approach the relay's 64-sub-per-connection cap — the "names blank" failure.
const _profQueue = new Set();
let _profTimer = null;
function _flushProfiles() {
  _profTimer = null;
  const authors = [..._profQueue]; _profQueue.clear();
  if (!authors.length) return;
  // Gated like every other socket: asking a stranger's relay for a list of members' names tells it who is
  // in this church, which is the read half of the same leak (plan §5 — reads and writes get one rule).
  const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [0], authors }], {
    onevent(e) {
      try {
        const m = JSON.parse(e.content);
        // MERGE, don't replace. Since Stage 2 a member's kind-0 carries no name, and this assignment used to
        // overwrite the whole entry — so a profile arriving after _openSealedName had resolved someone would
        // wipe the name back out and they would flip to "Anonymous" mid-session. Keep any name we have already
        // opened unless this event actually carries one (a church's own kind-0 still does, deliberately).
        const had = profiles[e.pubkey] || {};
        profiles[e.pubkey] = { ...had, name: m.name || m.display_name || had.name || '', picture: m.picture || '', about: _profileAbout(m.about), pinnedVerse: _profilePin(m.pinnedVerse), k0: true, nip05: m.nip05 || '', hidden: !!m.hidden, av: m.av || undefined };
        _k0Seen.add(e.pubkey);
        _recoverOwnProfile(e);   // our OWN kind-0 also refills what a locked boot wiped (picture, avatar, about)
        saveProfiles();
        window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: { pubkey: e.pubkey } }));
      } catch {}
    },
    // Mark on EOSE too: a member who has published no kind-0 at all must not be re-asked for ever.
    oneose() { authors.forEach(pk => { pendingProfiles.delete(pk); _k0Seen.add(pk); }); try { sub.close(); } catch {} },
  });
}
const PROFILE_KEY = 'trinityone.profile';   // own display name (public; ok in localStorage)
// The Sundays this member has told a church they are away, mirrored per church so the "When are you away?"
// sheet can show them back. Written only after the church has accepted the document — see setUnavailable.
const UNAVAIL_MIRROR = 'trinityone.unavail.';
// the last kind-0 body this session actually published, and for which key — see the idempotence guard in
// setProfile(). Session-scoped on purpose: a reload is allowed to re-announce, a retry loop is not.
let _profilePubFor = '', _profilePubBody = '';
const PROFILES_KEY = 'trinityone.profiles'; // cache of OTHER people's resolved profiles
// Pubkeys we have actually ASKED the relay about, and got an answer for (event or EOSE). Distinct from
// "is there an entry in profiles", because _openSealedName creates an entry holding ONLY a name — so
// gating the fetch on the entry meant anyone whose name arrived by the sealed route never had their
// kind-0 fetched, and kind-0 is where the AVATAR lives. Reported 2026-07-28: display pictures missing in
// chat while showing correctly in the steward console, which resolves profiles by another path.
const _k0Seen = new Set();
const _nameHubOpened = new Set();
function _ensureCrossChurchNames(pubkeys) {
  const active = (window.Fellowship && window.Fellowship.churchPub) || '';
  const unnamed = pubkeys.filter(pk => pk && !(profiles[pk] && profiles[pk].name) && pk !== pub);
  if (!unnamed.length) return;
  for (const cp of memberChurchPubs()) {
    if (cp === active || _nameHubOpened.has(cp)) continue;
    _nameHubOpened.add(cp);
    const stop = _onChurchDocs(cp, {
      want: [NAME_D],
      onevent(e, d) {
        if (d !== NAME_D + cp) return; _recoverOwnName(cp, e); _openSealedName(cp, e.pubkey, e.content);
      },
      oneose() {
        try { window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: { pubkey: null } })); } catch (x) {}
        stop();
      }
    });
  }
}
try { const c = JSON.parse(localStorage.getItem(PROFILES_KEY) || '{}'); if (c && typeof c === 'object') Object.assign(profiles, c); } catch {}
// DO NOT WRITE THE CHURCH TO DISK WHEN THERE IS NO KEY ON THIS PHONE.
// AUDIT-2026-07-29, found on a device. The locked-boot wipe now runs, and the caches came straight back: a
// locked app still subscribes to the church's PUBLIC documents, and every hub re-persisted itself moments
// later. Measured on the Pixel — 24 identifying keys before, wipe runs and removes 11, and 9 are rewritten
// within seconds of the same boot. Wiping while still writing is theatre.
//
// `sk` is the honest signal: no signing key means locked, or keyless, and in neither case should this device
// be recording which congregation it belongs to. Caching resumes the moment the key is derived. (Reading the
// caches is untouched — a member who unlocks still gets their instant paint.)
const _mayCache = () => !!sk;
let _profSaveT = null;
// NAMES ALWAYS, PHOTOS IF THEY FIT — and never fail silently.
//
// Avatars are stored INSIDE the profile as a data: URI (deliberately: a remote image URL would beacon every
// member's IP to whoever hosts it). At the app's own 256px WebP that is roughly 9 KB each, so a church of
// ~500 puts this cache over the browser's ~5 MB limit for the whole origin.
//
// The old write was `try { setItem(...) } catch {}`. Over the limit that throws, the catch swallows it, and
// NOTHING is persisted — not the photos, not the names. Every launch then refetches every member's profile
// over the network. That is the worst outcome for exactly the churches this product is for: a thin, paid
// pipe, and the app is quietly re-downloading megabytes on every open, for ever, with no error anywhere.
//
// So shed the expendable part rather than losing everything. Names, handles and "about" are tiny and are what
// make the roster readable offline; photos are decoration. If the full write fails we drop the photos and
// write again, and say so once — a cache that silently stopped working is the thing that hid this.
function _writeProfiles(obj) {
  try { localStorage.setItem(PROFILES_KEY, JSON.stringify(obj)); return true; } catch (e) { return false; }
}
let _profShedWarned = false;
function saveProfiles() {
  if (!_mayCache()) return;
  if (_profSaveT) return;
  _profSaveT = setTimeout(() => {
    _profSaveT = null;
    if (_writeProfiles(profiles)) return;
    const lean = {};
    for (const k of Object.keys(profiles)) { const v = profiles[k] || {}; lean[k] = { ...v, picture: '' }; }
    if (_writeProfiles(lean)) {
      if (!_profShedWarned) { _profShedWarned = true; console.warn('[fellowship] profile cache full — keeping names, dropping cached photos'); }
      return;
    }
    // Still too big without photos: this church has more members than the browser will hold at all. Keep the
    // names we can and drop the rest rather than persisting nothing — a partial roster beats a cold start.
    const keys = Object.keys(lean);
    for (let keep = Math.floor(keys.length / 2); keep >= 50; keep = Math.floor(keep / 2)) {
      const cut = {};
      for (const k of keys.slice(-keep)) cut[k] = lean[k];
      if (_writeProfiles(cut)) { console.warn('[fellowship] profile cache full — kept the ' + keep + ' most recent names only'); return; }
    }
    console.warn('[fellowship] profile cache could not be written at all — names will be refetched every launch');
  }, 800);
}

// cache the resolved church member roster + count per church, so the People list and the member count
// render INSTANTLY from the last-known state on app load (and offline / slow relay), then refresh live.
const MEMBERS_KEY = 'trinityone.members.';        // + churchPubHex -> JSON array of member objects
const MEMBERCOUNT_KEY = 'trinityone.membercount.'; // + churchPubHex -> number
function loadMembersCache(cp) { try { const a = JSON.parse(localStorage.getItem(MEMBERS_KEY + cp) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
function saveMembersCache(cp, list) { if (!_mayCache()) return; try { localStorage.setItem(MEMBERS_KEY + cp, JSON.stringify(list.slice(0, 500))); } catch {} }
function loadCountCache(cp) { const n = parseInt(localStorage.getItem(MEMBERCOUNT_KEY + cp) || '', 10); return Number.isFinite(n) ? n : null; }
function saveCountCache(cp, n) { if (!_mayCache()) return; try { localStorage.setItem(MEMBERCOUNT_KEY + cp, String(n)); } catch {} }
// generic per-church doc cache (groups / plans / devotionals): paint the last-known set instantly on
// load, then refresh live. `prefix` namespaces the kind of doc.
// The active church's cached group documents, by id. The group subscription keeps its map inside a closure,
// so this reads the same cache that paints the group list — good enough for the two questions asked of it
// (is this room meant to be encrypted, and should the label say so), and it fails to `null` rather than
// guessing. Unknown is deliberately treated as "not encrypted": that way an absent cache never blocks a
// member from sending, and never claims a protection either.
// DOES THIS ROOM REQUIRE ENCRYPTION? Its own function because it is a security decision, and a security
// decision buried in the middle of a 40-line send is one nobody can test — which is exactly what happened:
// the first version of this check lived inline and the whole suite stayed green when it was replaced with
// `false`.
//
// FAIL CLOSED, AND ASK MORE THAN ONE SOURCE. It used to read only _groupDoc(), which reads a localStorage
// cache and answers null on a miss — and a miss was treated as "not encrypted", so the send went out in
// clear. A miss is not exotic: a swallowed QuotaExceededError on write, caching switched off, an empty list
// persisted after the roster filter, or the church-switch race all produce one. That left the original
// defect — plaintext under an "End-to-end encrypted" caption — alive in precisely the messy conditions it
// was most likely to occur in.
//
// So the CALLER's knowledge wins when it has any. The room screen is rendering `group.encrypted` from the
// live subscription at the moment the member presses send; it always knew the answer and simply was not
// asked. The cache stays as the fallback for callers that do not know. Either saying "encrypted" is enough.
//
// `hint === false` deliberately does NOT override a cache that says encrypted: a caller being wrong in that
// direction publishes cleartext, and this function exists to make that impossible to do by accident.
function _wantsEncrypted(groupId, hint) {
  if (hint === true) return true;
  const g = _groupDoc(groupId);
  return !!(g && g.encrypted);
}
function _groupDoc(gid) {
  try {
    const cp = window.Fellowship.churchPub;
    if (!cp || !gid) return null;
    return loadDocCache('groups', cp).find(g => g && g.id === gid) || null;
  } catch (e) { return null; }
}
function loadDocCache(prefix, cp) { try { const a = JSON.parse(localStorage.getItem('trinityone.' + prefix + '.' + cp) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
function saveDocCache(prefix, cp, list) { if (!_mayCache()) return; try { localStorage.setItem('trinityone.' + prefix + '.' + cp, JSON.stringify(list.slice(0, 300))); } catch {} }

// ── client-side roster trust (security M2) ──────────────────────────────────────────────────────────
// The church's "voice" = the church key + its CURRENT signed roster. We verify this in the apps (not just
// trust the relay), so a forged ['church',cp]-tagged doc relayed from a rogue/permissive relay — or a
// revoked steward's old content — is dropped on display.
const _churchRoster = new Map();   // cp -> Set(steward pubkeys), from the church-key-signed stewards: doc
const _groupLeaders = new Map();   // groupId -> Set(empowered member pubkeys), from TRUSTED group defs only
// groupId -> 'stewards' | 'leaders' | 'everyone' — the church's choice of who may create an event here.
// Absent means 'leaders', which is what this app did before the setting existed. Read from the same TRUSTED
// group definition as the leaders list, so a forged group doc cannot widen it.
const _groupPolicy = new Map();
const _fireTrust = () => { try { window.dispatchEvent(new CustomEvent('trinity-church-trust')); } catch {} };   // re-evaluate dependent reads when trust changes
// returns true (and updates the roster) if this event IS the church's signed steward roster
// WHO IS SPEAKING WHEN THE CHURCH SPEAKS. cp -> { self:{name,office}, public:{ pub -> {name,office} } }.
// Round 6: a vicar's notices to her whole congregation were signed "Member", because nothing ever connected
// the church's key to a human name. Grace called a noticeboard "where the vicar's letter is signed by nobody"
// the thing that cost her trust; Luke could not find "anyone labelled leader or steward" to ask about music.
// The names ride the church-signed steward roster — the church key is the only author trusted for it (the
// check above), so a forged name is not possible, and the relay passes unknown keys through untouched, which
// is why this is backwards compatible with churches whose roster predates it.
const APPROVED_D = 'trinityone/approved:';   // the church's cleared-adults list — who may be near children
const CLEARANCE_D = 'trinityone/clearance:';  // ONE member's own safeguarding status, NIP-44 sealed to them by the church
const VOICE_D = 'trinityone/voice:';
const _churchVoices = new Map();
function _absorbRoster(cp, d, e) {
  if (d !== 'trinityone/stewards:' + cp || e.pubkey !== cp) return false;   // only trust it from the CHURCH key
  let pks = []; try { pks = (JSON.parse(e.content).pubkeys) || []; } catch {}
  _churchRoster.set(cp, new Set(pks));
  _fireTrust();
  return true;
}
// The by-line arrives in its OWN church-signed document, not the roster. Keeping them apart is deliberate:
// a name is cosmetic, a roster is authority, and one should never be able to damage the other. Same author
// check — only the church key may say who speaks for the church.
function _absorbVoice(cp, d, e) {
  if (d !== VOICE_D + cp || e.pubkey !== cp) return false;
  // SEALED SINCE 2026-09-05 under the church name key, which every member holds. _openChurchDoc returns the
  // inner object for a sealed document and the object itself for a cleartext one, so documents written
  // before that date keep working unchanged. A document we cannot open yet leaves the by-line absent, and an
  // absent by-line is handled everywhere already — the member is named the ordinary way.
  try {
    const c = _openChurchDoc(cp, e.content);
    if (c) _churchVoices.set(cp, { self: c.self || null, public: c.public || {} });
  } catch {}
  _fireTrust();
  return true;
}
// The by-line for a church-authored message: the church's own key signs as the church and is signed by
// whoever runs the console; a delegated steward signs as themselves, and is named only if the church chose to
// show them. Returns null for an ordinary member, who is named the ordinary way.
function churchVoiceFor(pubkey) {
  const pk = String(pubkey || '').toLowerCase();
  for (const [cp, v] of _churchVoices) {
    if (!v) continue;
    if (String(cp).toLowerCase() === pk) return { isChurch: true, ...(v.self || {}) };
    const named = v.public && (v.public[pubkey] || v.public[pk]);
    if (named && named.name) return { isChurch: false, ...named };
  }
  return null;
}
// is a stored church-content doc from a trusted voice? (`_by` = author; missing on legacy cache = trust it)
function _churchVoice(cp, doc) { const by = doc && doc._by; return by === undefined || by === cp || !!(_churchRoster.get(cp) && _churchRoster.get(cp).has(by)); }
// record a group's empowered leaders — only from a TRUSTED group def (church key or current roster steward)
function _noteGroupLeaders(cp, id, content, author) {
  if (author !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(author))) return;
  _groupLeaders.set(id, new Set(Array.isArray(content && content.leaders) ? content.leaders : []));
  const p = String((content && content.eventPolicy) || '');
  if (p === 'stewards' || p === 'leaders' || p === 'everyone') _groupPolicy.set(id, p); else _groupPolicy.delete(id);
  _fireTrust();
}
// Is a group EVENT trustworthy? Authored by the church, by a current roster steward, or by a member the
// church empowered for that group — where "empowered" now depends on the tier the church chose:
//
//   'stewards'  the leaders list confers nothing for events; only the church and its stewards above.
//   'leaders'   (default, and the historical behaviour) the named leaders of that group.
//   'everyone'  any member — the church has said this group organises itself.
//
// THIS MUST TRACK THE RELAY'S RULE (gateway.mjs, the EVENT_D branch of accept). If the client is stricter,
// the relay accepts an event that every member's app then hides — published, stored, invisible, and no error
// anywhere. That is the silent-blank failure this codebase treats as its worst, so the two rules are written
// to be read side by side.
//
// The client is deliberately NOT the safeguarding boundary: the minor and cleared-adult checks live on the
// relay, where a modified or outdated build cannot skip them. This is display trust, not a permission.
function _groupEventTrusted(cp, gid, by) {
  if (by === undefined || by === cp) return true;
  if (_churchRoster.get(cp) && _churchRoster.get(cp).has(by)) return true;
  if (!gid) return false;
  const policy = _groupPolicy.get(gid) || 'leaders';
  if (policy === 'stewards') return false;
  if (_groupLeaders.get(gid) && _groupLeaders.get(gid).has(by)) return true;
  return policy === 'everyone';
}

// PER-OCCURRENCE EXCEPTIONS on a repeating event (calendar-pilot-2026-11-05, items 2+4): the member-side twin of
// src/steward.src.js _evExceptions. Keyed by an occurrence's canonical ISO date -> { skip:true } (a one-week
// break) or { date:'<newIso>' } (that week moved), re-validated and sorted on the way through so expandEvents
// (app/recur.jsx, shared by app/app.jsx ctx.churchEvents) honours it and a hand-edited doc stays bounded. A
// whole-church series is where this is reached — group events do not recur member-side — but the field is
// carried on every event reader for a clean round-trip (CLAUDE.md rule 2).
function _evExceptions(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {};
  const out = {};
  const keys = Object.keys(x).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  for (const k of keys) {
    const v = x[k];
    if (!v || typeof v !== 'object') continue;
    if (v.skip === true) out[k] = { skip: true };
    else if (typeof v.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.date)) out[k] = { date: v.date };
    if (Object.keys(out).length >= 200) break;
  }
  return out;
}

// ── shared per-church subscription hubs (efficiency fix E2) ─────────────────────────────────────────
// Every church-docs reader used to open its OWN relay subscription carrying the byte-identical broad
// filter (ALL of the church's kind-30078 docs), then discriminate client-side by d-tag prefix — so
// opening the church screen re-streamed the whole doc corpus ~9+ times over, and every reconnect
// (connTick fires every 90s while foregrounded) re-downloaded it all again. Now ONE subscription per
// church feeds an in-memory bus; each feature registers a d-prefix handler and gets (a) a synchronous
// replay of the buffered corpus (cache-first paint preserved), then (b) live events.
//
// The buffer keeps the latest event per (author, d-tag) — exactly the addressable-event identity — and
// is persisted to localStorage together with a `since` cursor (running max created_at). A re-open only
// asks the relay for events newer than the cursor minus a clock-skew slop; everything older replays
// from the buffer, INCLUDING the in-memory-only docs a naive cursor would silently lose (the steward
// roster for _churchVoice, group-key envelopes, safeguarding lists, meals settings). Deletions are
// tombstone docs with a fresh created_at, so they still arrive through the cursor and clear items via
// each feature's existing delete path. Safety valves: a full (no-since) sync runs at most once a day —
// so anything a cursor could conceivably miss (severe author clock skew, an event withheld before
// NIP-42 auth completed) self-heals within 24h — and a buffer too big to persist drops the cursor
// entirely (next session = full sync, today's behaviour).
const SINCE_SLOP = 3 * 86400;      // re-fetch this much history behind the cursor (author clock skew)
const FUTURE_SKEW = 900;           // never advance the cursor past now+15min (a bad clock would wedge it)
const FULL_SYNC_S = 86400;         // at most one full (no-since) catch-all sync per day
const HUB_SAVE_CAP = 3000000;      // don't persist a buffer bigger than ~3MB — drop the cursor instead
const DOCSHUB_KEY = 'trinityone.docshub.';   // + churchPubHex -> { since, fullAt, events }
const MEMHUB_KEY = 'trinityone.memhub.';     // + churchPubHex -> { since, fullAt, members }
const DMSEEN_KEY = 'trinityone.dmseen.';     // + churchPubHex -> { since } — kind-4 DMs advance NEITHER hub cursor
                                             // (docs hub ingests only kind 30078; mem hub kind 1 + member docs), so the
                                             // background reader (plugins/trinity-directpush bg-entry.js readerCursor)
                                             // reads this third record too. Written ONLY by _dmSeenNote below (the
                                             // foreground DM ingest chokepoints); purged with the hubs on lock.
// SAVED-HUB VERSION 2 (`v: 2` in both saves, read in both loaders, _docsHub and _memHub). A hub saved WITHOUT it
// (every phone before 2026-11-18) loads with fullAt = 0, so its next open is one full fetch: phones left with a
// stamped-but-never-received daily full (the cancelled-fetch bug, see _hubEosed) get their older documents on first
// launch instead of within 24 h. Written on every save, so it costs one full per church per phone, once (a downgrade
// then re-upgrade costs one more). The old fields are unchanged.
// A LITERAL, not a module constant, on purpose: tests lift _memHub/_docsHub out of the bundle by name, and a new
// top-level name inside them throws inside the loader's try — the saved hub is silently dropped and those tests then
// fail for a reason that has nothing to do with what they test (measured: three DM-routing files on 2026-11-18).
const _dtag = (e) => (e.tags.find(t => t[0] === 'd') || [])[1] || '';
const _slimEvt = (e) => ({ id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: e.tags, content: e.content });   // drop sig — the relay already verified it
const _hubCursor = (hub, e) => { const t = e.created_at || 0; if (t > hub.since && t <= Math.floor(Date.now() / 1000) + FUTURE_SKEW) { hub.since = t; hub.dirty = true; } };
// Two more reasons to ask for everything, besides "no cursor" and "a day since the last full":
//  - fullAt in the FUTURE is impossible: a clock once set ahead left it there, and now − fullAt stays negative, so
//    the phone would never full-sync again until real time caught up. Treated as never. (Not shown to have happened
//    on a device; it is one comparison and downloads nothing unless the value is impossible.)
//  - B: the last full was answered BEFORE we authenticated (hub.fullPreAuth, see _hubEosed) and we have since signed
//    an AUTH. The relay withheld the gated corpus from that answer, so it was not a full sync of what we may read.
//    AT MOST ONCE PER HUB PER SESSION (build audit V2): fullPreAuth clears only once a relay's ACCEPTANCE is recorded,
//    and when it never is (a refused AUTH; a nostr-tools quirk that can lose the accepted relay from pool.relays)
//    every open was a full download. `refullDone` is set when such a full has actually been ANSWERED (see _hubEosed),
//    not when it is sent, so a refull that gets cancelled is still retried. The cap limits data only: fullPreAuth is
//    untouched, so an incremental answer still never stamps eosedAt (fail-closed for F12).
const _hubSince = (hub) => {
  const nowS = Math.floor(Date.now() / 1000);
  if ((hub.fullAt || 0) > nowS + FUTURE_SKEW) hub.fullAt = 0;
  hub.pendingRefull = !!(hub.fullPreAuth && _relayAuthedAt && !hub.refullDone);
  hub.pendingFull = !hub.since || (nowS - (hub.fullAt || 0)) > FULL_SYNC_S || hub.pendingRefull;
  return hub.pendingFull ? 0 : Math.max(0, hub.since - SINCE_SLOP);
};
// PERF (audit 2026-07-24): the member hub carries BOTH the church's docs and its kind-1 chatter, and the daily
// full re-sync therefore re-downloaded the entire chat history — the relay cap is 5,000 events, ~1.5 MB raw,
// several minutes on 2G — every 24h, on every member's phone. Every one of those messages is then discarded
// except `msgs++`/lastTs for the People directory. The docs still get their periodic full sync (they're small,
// replaceable, and a missed update matters); kind-1 only ever needs the incremental window.
const _hubSinceKind1 = (hub) => Math.max(0, (hub.since || 0) - SINCE_SLOP);
// F12: record WHEN the relay answered, not merely that it did — an EOSE from before we authenticated has to
// be distinguishable from one after, and `eosed` is set once and never reset (including across the post-auth
// refetch), so a boolean cannot tell them apart.
//
// `full` is whether THE SUB THAT ANSWERED was the full fetch, captured when that sub was opened. It used to read
// hub.pendingFull here, which is the HUB's flag and belongs to whichever sub opened last. nostr-tools reports a
// sub we cancel as answered (its close counts as EOSE) and runs that close only after the replacement has opened,
// so the cancelled sub consumed the replacement's "this is the full fetch" and stamped fullAt before anything had
// arrived; the next refetch was then incremental and the older documents never came for a day (Oppo, 2026-11-18;
// reference/INVESTIGATION-oppo-devotional-missing-2026-11-18.md). Callers never reach here for a sub they cancelled.
//
// …AND "EVERY RELAY CLOSED" IS NOT A FULL SYNC (A2). nostr-tools fires oneose once every relay has settled, and a
// relay settles by answering (EOSE), by its own EOSE timer, or by CLOSING — a refused connection, a CLOSED from the
// relay, a dropped socket. One relay answering beside one that is down still counts (the relays are replicas). If
// EVERY relay ended by closing, nobody answered, and stamping fullAt would put off the daily full sync for a day
// over an offline boot. `unanswered()` tells; it can only be asked one microtask later, because nostr-tools calls
// the sub's onclose synchronously AFTER the oneose that the last close triggered. Only the fullAt stamp waits;
// eosed / eosedAt and the handlers stay synchronous. `save` persists the stamp (the caller's saveSoon).
//
// B: A FULL ANSWERED BEFORE SIGN-IN IS NOT THE FULL CORPUS. A gated relay holds its EOSE for 2.5 s waiting for our
// AUTH, then answers with the public documents only. On a slow link — and on every PIN-locked boot, where the hubs
// open keyless — that answer is a live EOSE of the full sub, so it stamped fullAt; every later open was incremental
// and the older gated documents (the name key, the list of children) never came. Worse, the next incremental
// answer AFTER auth stamped eosedAt past the auth, which syncSealedNames and minorsKnown read as "the relay answered
// us knowing who we are" — over a buffer that lacks those documents. So:
//  - when a full is stamped, remember whether a relay had ACCEPTED our auth by then (_relayAuthOkAt — the stronger
//    signal; a refused AUTH still sets _relayAuthedAt). Only a full answered after that clears fullPreAuth.
//  - _hubSince asks for everything again once we have signed an AUTH (the post-auth refetch) — see there.
//  - while fullPreAuth stands, an INCREMENTAL answer sets eosed but NOT eosedAt: it is not evidence of anything.
// In memory only, deliberately: at most one extra full per hub per session, and only on this path.
const _hubEosed = (hub, full, unanswered, save, refull) => {
  hub.eosed = true;
  if (full || !hub.fullPreAuth) hub.eosedAt = Date.now();
  if (!full) return;
  Promise.resolve().then(() => {
    if (unanswered && unanswered()) return;
    if (refull) hub.refullDone = true;   // B's one post-sign-in full has been answered — see _hubSince
    hub.fullAt = Math.floor(Date.now() / 1000); hub.dirty = true;
    hub.fullPreAuth = !(_relayAuthOkAt && Date.now() >= _relayAuthOkAt);
    if (save) save(hub);
  });
};

// ── docs hub: the church's kind-30078 corpus (groups, plans, devotionals, serving, care, …) ──
// APPROVAL RECOVERY. A church with approval on withholds its whole corpus from a member until a steward
// admits them — the relay's read gate is `member AND (not gated OR admitted)`. Approval flips that answer on
// the RELAY, but the member's app already has its subscriptions open and has already been told (by an empty
// EOSE) that there is nothing there. Nothing re-ran them, so an approved member sat looking at an empty
// church — no groups, no care, no roster — until something else happened to force a reconnect.
// Observed on a real device 2026-07-26: after approval, subscribeChurchGroups returned 0; re-announcing
// membership by hand took it to 1 immediately and the hub went from 14 docs to 30.
// The admitted list IS delivered to the member, so use it: the first time we see ourselves on it, re-announce
// (so the relay definitely holds our member doc) and re-fetch. Once per church per device, via a persisted
// flag, so a healthy launch does not churn.
// RE-SEAT: the church's word that a member who lost their 12 words is back on a NEW key. We use it only to
// stop showing the dead OLD key — the church would otherwise have two of the same person on its roster, and
// count them twice. Trusted from the church key or a CURRENT roster steward only: the relay enforces the same
// rule on write, and this is the client-side half, so a hostile relay cannot inject a re-seat either.
const RESEAT_D = 'trinityone/reseat:';
const _reseatOld = new Map();   // cp -> Set(old pubkey hex) superseded by a newer key
const _reseatAt = new Map();    // cp -> created_at of the newest doc we accepted (newest wins)
// CONGREGATION NAME KEY. The church wraps a copy for each member; a member's display name for that church is
// sealed under it, so the relay and any mirror hold ciphertext instead of a named roster. A RING, like the
// group and care keys, so rotating on removal never hides the names already published. AUDIT-2026-07-27.
const _nameKeys = new Map();    // cp -> [Uint8Array(32)], current first
const _nameKeyTs = new Map();   // cp -> created_at of the newest envelope accepted
const _sealedNames = new Map(); // "<cp>|<pubkey>" -> plaintext name, once opened
// cp -> "<name>|<the key it was sealed under>". The key half matters: this was keyed on the NAME alone, so
// after any rotation the re-seal that exists specifically to heal a rotation looked up "Maria", found "Maria",
// and skipped — leaving that member's name sealed under a key nobody holds any more, until the next app start.
// AUDIT-2026-07-27.
const _sealedMine = new Map();
function _ingestNameKey(cp, e) {
  if (e.pubkey !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(e.pubkey))) return;
  if ((e.created_at || 0) < (_nameKeyTs.get(cp) || 0)) return;
  // DO NOT bump the newest-wins cursor before we know we can use this envelope. Without a signing key yet — a
  // boot race, a PIN unlock, a fresh join mid-session — the pass below bails, and having already moved the
  // cursor forward meant the SAME envelope was refused as stale when the key arrived and it was replayed.
  // The keys never loaded and every name in the church stayed blank for the session. AUDIT-2026-07-27.
  if (!sk) return;
  try {
    const env = JSON.parse(e.content || '{}');
    const mine = env.keys && pub && env.keys[pub];
    // NOT BEING IN AN ENVELOPE IS NOT REVOCATION. The console republishes this on roster ticks, and the roster
    // arrives in pieces, so an early envelope legitimately omits members who simply had not loaded yet.
    // Deleting on sight meant half a congregation went anonymous until a fuller envelope happened along. The
    // console now only ever grows the recipient list (except on a block, which is a genuine removal), and this
    // side keeps what it holds: a key we already have opens names we can already read, and the block rotates
    // the ring so nothing sealed AFTER it is readable to the removed member anyway.
    if (!mine) return;
    const r = JSON.parse(nip44d(mine, nip44ck(sk, e.pubkey)));
    if (!Array.isArray(r)) return;
    _nameKeyTs.set(cp, e.created_at || 0);
    _nameKeys.set(cp, r.filter(x => typeof x === 'string' && /^[0-9a-f]+$/i.test(x)).map(_unhexF));
  } catch (x) { return; }
  for (const fn of [..._nameKeyListeners]) { try { fn(cp); } catch (x) {} }
}
// WHO NEEDS TO KNOW WHEN A CHURCH NAME KEY LANDS, beyond the church-docs hub (which _replayChurchCalendar serves).
// Serving requests and my own replies to them are sealed under this key but are NOT hub documents — they are
// p-tagged to me, or written by me — so the hub replay never reached them and a request that arrived before
// the key stayed locked for the whole session (audit 2026-09-30, findings 7 and 13). A reader that could not
// open something keeps the raw event and re-reads it from here. Called on every usable envelope, not only the
// first, because a rotation can be what makes an older document open.
const _nameKeyListeners = new Set();
function _onNameKey(fn) { _nameKeyListeners.add(fn); return () => _nameKeyListeners.delete(fn); }
const _unhexF = (h) => new Uint8Array((String(h).match(/.{1,2}/g) || []).map(x => parseInt(x, 16)));
// Re-open every sealed name we have already buffered for a church. A name key that arrives (or becomes usable)
// AFTER the name documents is the normal case on a warm start, and without this the ciphertext just sits there.
// A short, stable fingerprint of the CURRENT key for a church, so the re-seal cache can tell "same name, same
// key" from "same name, key rotated underneath us".
function _ringId(cp) {
  const k = (_nameKeys.get(cp) || [])[0];
  return k ? [...k.slice(0, 6)].map(b => b.toString(16).padStart(2, '0')).join('') : '';
}
// GET YOUR OWN NAME BACK. A locked boot calls clearCommunityCache, which wipes every `trinityone.profile*`
// key — deliberate forensic hygiene, and the member's own name is identifying, so it goes with the rest.
// Before Stage 2 that was invisible: the name lived in the public kind-0 and came straight back on the next
// profile fetch. It is not there any more, so ONE lock left a member permanently "Anonymous" — to themselves
// and to their whole congregation — and, because syncSealedNames needs the name in memory to re-seal it,
// their sealed copy would never refresh either, so a key rotation would erase them from the church for good.
// The copy sealed to their OWN key exists for exactly this; it was only being read during a 12-word restore.
// Readable by nobody else, so restoring from it costs the locked phone nothing. AUDIT-2026-07-28.
function _recoverOwnName(cp, e) {
  if (!sk || !pub || !e || e.pubkey !== pub) return false;
  if (((window.Fellowship.myProfile || {}).name || '').trim()) return false;   // we already know who we are
  const ct = _nameCipher(e.content, 'm');
  if (!ct) return false;
  try {
    const o = JSON.parse(nip44d(ct, nip44ck(sk, pub)));
    const nm = (o && typeof o.name === 'string') ? o.name.slice(0, 40).trim() : '';
    if (!nm) return false;
    const p2 = { ...(window.Fellowship.myProfile || {}), name: nm };
    window.Fellowship.myProfile = p2;
    profiles[pub] = { ...(profiles[pub] || {}), name: nm };
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p2)); } catch (x) {}
    try { saveProfiles(); } catch (x) {}
    try { window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: { pubkey: pub } })); } catch (x) {}
    return true;
  } catch (x) { return false; }
}
// AND GET YOUR FACE BACK. The locked-boot wipe takes the whole stored profile — name, about, picture and
// avatar. _recoverOwnName restores the NAME from the sealed copy, and left the rest behind, so a member's
// photo vanished on the next locked boot and only came back if they noticed and re-added it. Reported
// 2026-07-28 ("Testi Bob's picture has gone"), after I had fixed exactly half of this the same afternoon.
// Unlike the name, these ARE published — kind-0 carries picture and av deliberately — so they can simply be
// read back from our own profile. Never overwrite something we already hold: a member who set a new photo
// before the old event arrives must not have it undone. AUDIT-2026-07-28.
function _recoverOwnProfile(e) {
  if (!pub || !e || e.pubkey !== pub) return false;
  let m = null; try { m = JSON.parse(e.content || '{}'); } catch (x) { return false; }
  if (!m || typeof m !== 'object') return false;
  const cur = window.Fellowship.myProfile || {};
  const next = { ...cur };
  let changed = false;
  // `hidden` is the member's opt-out from the church directory. It IS published (wire.hidden), so it was
  // always recoverable — it simply was not recovered, so a locked boot silently made a member who had opted
  // OUT visible again, and the Settings toggle then agreed with the wrong answer. AUDIT-2026-07-28.
  if (cur.hidden === undefined && m.hidden !== undefined) { next.hidden = !!m.hidden; changed = true; }
  for (const k of ['about', 'picture']) {
    // the bio is capped like everyone else's: our own event is still read off a relay. Same rule as
    // _profileAbout, written inline ON PURPOSE - six test harnesses lift this function (and setProfile) with a
    // fixed set of globals, and a new helper dependency is a ReferenceError in every one of them.
    const v = (k === 'about' && typeof m[k] === 'string') ? m[k].slice(0, 160).replace(/[\uD800-\uDBFF]$/, '') : m[k];
    if (!cur[k] && typeof v === 'string' && v) { next[k] = v; changed = true; }
  }
  if (!cur.av && m.av && typeof m.av === 'object') { next.av = m.av; changed = true; }
  // the pinned verse: same shape rule as _profilePin, inline for the same reason as the bio above.
  if (!cur.pinnedVerse && m.pinnedVerse && typeof m.pinnedVerse === 'object' && !Array.isArray(m.pinnedVerse)) {
    const pv = m.pinnedVerse;
    if (typeof pv.ref === 'string' && typeof pv.text === 'string' && typeof pv.version === 'string' && pv.ref && pv.ref.length <= 80 && pv.text && pv.version.length <= 40) {
      next.pinnedVerse = { ref: pv.ref, text: pv.text.slice(0, 500).replace(/[\uD800-\uDBFF]$/, ''), version: pv.version }; changed = true;
    }
  }
  if (!changed) return false;
  window.Fellowship.myProfile = next;
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(next)); } catch (x) {}
  try { window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: { pubkey: pub } })); } catch (x) {}
  return true;
}
function _replaySealedNames(cp, hub) {
  if (!hub || !hub.buf || !(_nameKeys.get(cp) || []).length) return;
  let n = 0;
  for (const e of hub.buf.values()) { if (_dtag(e) === NAME_D + cp) { _recoverOwnName(cp, e); if (_openSealedName(cp, e.pubkey, e.content)) n++; } }
  if (n) { try { window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: { pubkey: null } })); } catch (x) {} }
}
// open a member's sealed name; tries every key so a rotation never hides an older one
// Build the { c, m } name document. Extracted so a test can drive the REAL thing: written inline, the test had
// to build its own copy of the payload, and it then passed happily with the self-recovery copy deleted from the
// shipped code — the exact mirror-test failure this repo keeps repeating. AUDIT-2026-07-27.
//   c — for the congregation, sealed under the church's name key. Before admission there is no such key (and a
//       pending member must not be handed one: it would open the whole roster), so it is sealed to the CHURCH,
//       which is the only party that needs to read it in order to approve them.
//   m — for the member themselves. Stage 2 took the name out of kind-0, and kind-0 was where a member restoring
//       from their 12 words on a new phone got their name back. Reading the congregation copy cannot work at
//       restore time: it needs the name key, which needs membership, which is the thing still in flight.
// Open a church calendar document (event / service / room / booking / rota). These are sealed under the
// church's NAME key — see the note on _sealChurchDoc in steward.src.js and reference/PLAN-2026-08-15-CLEARTEXT.md.
// Cleartext first, because every one written before that shipped is plain JSON, then every key in the ring so
// a rotation never hides the church's own history.
//
// Returns null when it is sealed and this member holds no key for it. The caller MUST render that as a locked
// state, never as nothing: an empty calendar is indistinguishable from a church with nothing on, which is the
// silent-blank failure this project treats as its worst.
// Every d-prefix the church seals under its NAME key (steward.src.js `_sealChurchDoc`). Kept as one list
// because the name key arriving late has to re-open ALL of them, not just the one someone remembered.
// Cross-checked against the publish sites: service / room / booking / rota / event / runsheet / roster.
const CHURCH_SEALED_PFXS = ['trinityone/event:', 'trinityone/service:', 'trinityone/runsheet:',
  'trinityone/rota:', 'trinityone/roster:', 'trinityone/room:', 'trinityone/booking:',
  // careavail: is member-authored rather than church-authored, but it is sealed under the same church name
  // key and therefore has the same late-key problem — without this, "Ready to help" stays empty for a newly
  // admitted member until they restart the app.
  'trinityone/careavail:',
  // netkeyc: is the CHURCH's hop-2 re-seal of a joined network's ring (Networks N5b, ported 2026-11-18), sealed under this same name key.
  // Without this a member whose name key lands AFTER the document stays on "locked" until the app restarts.
  'trinityone/netkeyc:',
  // planning: is sealed under the same name key (steward.src.js publishPlanningDoc) — a late key must re-open it too.
  'trinityone/planning:',
  // bible-api-key: the church's licensed-Bible API key (steward.src.js publishBibleApi), sealed under this same name key. The
  // translation LIST (trinityone/bible-api) is cleartext and deliberately NOT here. A late name key must re-open the key too.
  'trinityone/bible-api-key'];

// Re-open every sealed CALENDAR document already buffered for a church, once its name key is usable.
//
// THE DEFECT (measured 2026-08-17, live app on the funnel relay). A member is admitted; the console
// re-issues the name key to include them; their calendar stays locked until the app is RESTARTED. Cause:
// _subChurchAddr stores `{ _locked: true }` and throws the ciphertext away, so when the key lands there is
// nothing left to retry — and nothing was asking it to retry in the first place. Measured: three events
// `_locked: true` before a reload, all three open afterwards.
//
// Why it matters more than it looks: this is the FIRST thing a new member sees. They join, they are let in,
// and the church's calendar is empty or padlocked — at the exact moment they are deciding whether this thing
// works. Nobody will think to force-close the app, and a restart is not a step we should be relying on.
//
// The names path already solved this (_replaySealedNames), and so did the care key, which replays its needs
// through onevent for exactly this reason. The calendar was simply never given the same treatment, because
// the name key is thought of as "the key for names" — it seals the calendar too.
// …AND THE SAME FOR RE-SEATS, which was missed when the vouched name was sealed (2026-09-05).
//
// _noteReseat opens the sealed name ONCE, when the document arrives, and returns with nothing if the church
// name key is not held yet. On the phone that matters most — a brand-new install, because the whole re-seat
// route exists for somebody who lost their 12 words — the reseat document ALWAYS arrives before the key: the
// console publishes the vouch before setAdmitted, and the new key only becomes a name-key recipient once the
// console's enrolment effect re-runs after admission echoes back. So the member sat as "Anonymous …2222" for
// ever, on the one path whose entire purpose is giving them their name back, and which a child's guardian
// link hangs off (AUDIT-2026-07-26 CRITICAL 3).
//
// `reseat:` is deliberately NOT in CHURCH_SEALED_PFXS: those are addressable documents replayed through
// _subChurchAddr, and this one is handled by _noteReseat directly. Hence its own replay.
function _replayReseats(cp, hub) {
  try { for (const e of hub.buf.values()) { if (_dtag(e) === RESEAT_D + cp) _noteReseat(cp, e); } } catch (err) {}
}
function _replayChurchCalendar(cp, hub) {
  if (!hub || !hub.buf || !(_nameKeys.get(cp) || []).length) return;
  // Nothing registered yet — the hub-hydration path runs before any feature subscribes, and _onChurchDocs
  // replays the buffer to each handler as it registers (by which point the key is in hand). Returning here
  // keeps "every name-key ingest re-opens the calendar" true everywhere without walking the corpus for free.
  if (!hub.handlers || !hub.handlers.size) return;
  for (const e2 of hub.buf.values()) {
    const d2 = _dtag(e2);
    if (!CHURCH_SEALED_PFXS.some(p => d2.startsWith(p))) continue;
    for (const h of [...hub.handlers]) {
      try { h.onevent(e2, d2); } catch (err) { _featureFailed('name-key calendar replay', d2, err); }
    }
  }
}

// Seal a MEMBER-authored document under the church name key, in the shape _openChurchDoc reads back: { e }.
// The console has its own _sealChurchDoc for church-authored calendar documents; this is the member side,
// added when careavail: turned out to be sitting on the relay in clear text (2026-08-18) while its sibling
// carereq: was properly sealed. Falls back to cleartext when no key is held yet — which is exactly the old
// behaviour, so a member who has not yet received the key is no worse off than before.
function _sealChurchDocMember(cp, obj) {
  const body = JSON.stringify(obj);
  const k = (_nameKeys.get(cp) || [])[0];
  if (!k) return body;
  try { return JSON.stringify({ e: nip44e(body, k) }); } catch (e) { return body; }
}

function _openChurchDoc(cp, content) {
  let o;
  try { o = JSON.parse(content); } catch (e) { return null; }
  if (!o || typeof o.e !== 'string') return o;           // written before the calendar was sealed
  for (const k of (_nameKeys.get(cp) || [])) { try { return JSON.parse(nip44d(o.e, k)); } catch (e) {} }
  return null;
}

function _sealNameDoc(cp, nm, congKey) {
  if (!sk || !cp) return '';
  const body = JSON.stringify({ name: nm });
  let c = '', m = '';
  try { c = congKey ? nip44e(body, congKey) : nip44e(body, nip44ck(sk, cp)); } catch (e) { return ''; }
  try { m = nip44e(body, nip44ck(sk, pub)); } catch (e) {}
  return JSON.stringify({ c, m });
}
// The document holds { c, m }: `c` is the copy for the congregation (or, before admission, for the church),
// `m` is the author's own recovery copy. A bare string is the pre-Stage-2 shape and is treated as `c`.
function _nameCipher(content, which) {
  const raw = String(content || '');
  if (!raw.startsWith('{')) return which === 'c' ? raw : '';
  try { const o = JSON.parse(raw); return (o && typeof o[which] === 'string') ? o[which] : ''; } catch (x) { return ''; }
}
function _openSealedName(cp, author, content) {
  const ct = _nameCipher(content, 'c');
  if (!ct) return '';
  for (const k of (_nameKeys.get(cp) || [])) {
    try { const o = JSON.parse(nip44d(ct, k)); if (o && typeof o.name === 'string') {
      const nm = o.name.slice(0, 40);
      _sealedNames.set(cp + '|' + author, nm);
      if (!profiles[author]) profiles[author] = {};
      profiles[author].name = nm;                       // so every existing screen resolves it unchanged
      try { saveProfiles(); } catch (x) {}               // and survives a reload, like every other resolved name
      return nm;
    } } catch (x) {}
  }
  return '';
}
const _reseatNamed = new Set();   // cp|pub we have already adopted a vouched name for, this session
// A CHILD THE CHURCH HAS RE-SEATED STOPS BEING SHOWN, WHICHEVER ARRIVED FIRST. _applyGuardianList drops a superseded key
// from a notice it applies, but only if the re-seat document has ALREADY arrived. The console sends the parent's
// notice (which still names the child's OLD key beside the new one) a moment before it publishes the re-seat, and a
// cold boot replays them oldest-first, so the notice routinely lands first: the Family sheet then showed the same child
// twice, and nothing ever looked at the list again when the re-seat turned up. Called from _noteReseat; removes only
// this church's entries for a superseded key, and says so (trinity-family-changed) so an open sheet redraws.
// Sim item 30, 2026-10-02.
function _dropSupersededChildren(cp, olds) {
  if (!olds || !olds.size) return;
  const all = _loadChildren();
  const keep = all.filter(c => !(c && c.churchPub === cp && olds.has(String(c.child || '').toLowerCase())));
  if (keep.length === all.length) return;
  try { localStorage.setItem(FAMILY_KEY, JSON.stringify(keep)); } catch {}
  _familyChanged(cp);
}
function _noteReseat(cp, e) {
  if (e.pubkey !== cp && !(_churchRoster.get(cp) && _churchRoster.get(cp).has(e.pubkey))) return;
  if ((e.created_at || 0) < (_reseatAt.get(cp) || 0)) return;
  _reseatAt.set(cp, e.created_at || 0);
  const s = new Set();
  let mine = '', minePic = '', mineAbout = '', minePin = null, mineAv = null;
  try {
    for (const p of ((JSON.parse(e.content) || {}).pairs || [])) {
      if (!p || !p.old || !p.new || p.old === p.new) continue;
      s.add(String(p.old).toLowerCase());
      // `n` is the sealed name (2026-09-05); `name` is the cleartext form still on relays. Prefer the sealed
      // one, fall back to the plain one. If neither opens, `mine` stays empty and the member keeps whatever
      // name they already had — the re-seat itself (the key change) still applies, because that is what the
      // relay follows and it was never sealed.
      if (pub && String(p.new).toLowerCase() === pub) {
        let nm = '';
        if (typeof p.n === 'string' && p.n) { const o = _openChurchDoc(cp, JSON.stringify({ e: p.n })); if (o && o.name) nm = o.name; }
        if (!nm) nm = p.name || '';
        mine = String(nm).replace(/\s+/g, ' ').trim().slice(0, 40);
        if (p.picture) minePic = String(p.picture).trim();
        if (p.about) mineAbout = _profileAbout(p.about);
        if (p.pinnedVerse) minePin = _profilePin(p.pinnedVerse);
        if (p.av && typeof p.av === 'object' && p.av.kind) mineAv = p.av;
      }
    }
  } catch (x) {}
  _reseatOld.set(cp, s);
  _dropSupersededChildren(cp, s);   // a parent's list that was built before this document arrived (sim item 30)
  // THE NAME COMES BACK. A member re-seated by their church arrives on a key with no kind-0 at all — they never
  // passed through the name step, because the whole route exists for people who cannot get back in on their
  // own. So take the name the church vouched for and publish it as our OWN profile: after this the name is
  // genuinely ours, everywhere, exactly as if we had typed it. Three screens promised this and none of them
  // delivered it. AUDIT-2026-07-26 CRITICAL 3.
  //
  // Guards, in order of how badly each would hurt: never overwrite a name the member already has (theirs wins,
  // always — this is a bootstrap, not an override); once per key per session; and only after the transport has
  // a signing key, or setProfile would publish as nobody. The publish itself is idempotent (see setProfile),
  // so a redelivered doc costs nothing.
  if ((!mine && !minePic && !mineAbout && !minePin && !mineAv) || !pub) return;
  const key = cp + '|' + pub;
  if (_reseatNamed.has(key)) return;
  _reseatNamed.add(key);
  setTimeout(() => {
    const have = ((window.Fellowship.myProfile || profiles[pub] || {}).name || '').trim();
    if (have) return;                                  // they have named themselves — leave them alone
    const prof = {};
    if (mine) prof.name = mine;
    if (minePic) prof.picture = minePic;
    if (mineAbout) prof.about = mineAbout;
    if (minePin) prof.pinnedVerse = minePin;
    if (mineAv) prof.av = mineAv;
    try { window.Fellowship.setProfile(prof); } catch (x) {}
  }, 0);   // deferred: we are inside the docs hub's onevent, where a throw is logged and swallowed
}
function _superseded(cp, pubHex) { const s = _reseatOld.get(cp); return !!(s && s.has(pubHex)); }
const ADMITTED_D = 'trinityone/admitted:';
const ADMITTED_OK_LS = 'trinityone.admitted.';
const _admittedDone = new Set();   // cp|pub -> recovery already run THIS SESSION (see below)
function _noteAdmitted(cp, content) {
  if (!pub) return;
  let list = [];
  try { const c = JSON.parse(content) || {}; list = Array.isArray(c.pubkeys) ? c.pubkeys : []; } catch (e) { return; }
  if (!list.includes(pub)) return;
  // The one-shot must be IN MEMORY, not just persisted. With only the localStorage flag, a setItem that throws
  // (quota — this app persists up to 3MB of docs-hub per church — or private mode) left `already` false forever,
  // so every redelivery of the admitted doc re-fired the recovery, and the recovery's own refetch re-delivered
  // that same doc. Self-feeding: measured 67-161 announceMembership publishes and as many hub teardowns in a
  // few seconds, after which the hub was dead and the church stayed empty for the session, with no error and
  // relaysHealthy() still true. AUDIT 2026-07-26.
  //
  // Keyed by cp|pub, not cp: a second identity on the same device (new identity, 12-word restore, an adopted
  // steward seed) was suppressed by the FIRST member's flag and never recovered — and so was the same member
  // after a revoke and re-admit.
  const key = cp + '|' + pub;
  if (_admittedDone.has(key)) return;
  let already = false;
  try { already = localStorage.getItem(ADMITTED_OK_LS + key) === '1'; } catch (e) {}
  if (already) { _admittedDone.add(key); return; }
  _admittedDone.add(key);   // claim it BEFORE the async work, so a storage failure cannot cause a storm
  // deferred: we are inside the hub's onevent, and refetchChurchDocs tears the hub's subscription down
  setTimeout(() => {
    // A CURSORED refetch is useless here, and this is the whole bug the first version of this shipped with.
    // The relay withheld the church's corpus while we were unadmitted, so the documents we are missing are as
    // OLD as the church — groups created at setup, a member approved the following Sunday. But _hubCursor has
    // already advanced hub.since to the admitted doc's created_at (i.e. now) before we get here, so a normal
    // refetch asks only for the last SINCE_SLOP (3 days) and returns nothing. Proven in audit 2026-07-26:
    // with docs aged 10 days the member stayed at 0 groups through approval AND a restart; with docs aged 0
    // days the same code produced 3 groups. My device test happened to use a church with fresh docs, which is
    // exactly why it looked fixed. So this one fetch must be a FULL sync — of BOTH hubs: the members hub is gated
    // the same way, and members who joined more than 3 days before the admission were missing for a day
    // (an-open-church-joiner-gets-the-older-documents.test.mjs O3b, 2026-11-19). _refullChurchHubs, below.
    // _admittedDone was claimed above, BEFORE this call, so it fires exactly once — which meant that on a
    // PIN-locked boot (the hub is open, this doc can land, there is no key) the announce returned nothing and
    // was never retried. Now a keyless announce records a join intent bound to the locked identity and the
    // unlock keeps it (JOININTENT_KEY); the one-shot claim is safe to leave as it is. 2026-09-06.
    try { window.Fellowship.announceMembership(cp); } catch (e) {}
    try { _refullChurchHubs(cp); } catch (e) {}
    // AND PUSH OUR OWN DATA UP. accept() refuses a member's personal documents — journal, prayers, notes,
    // highlights, bookmarks — until they are effectively a member, so everything written while waiting for
    // approval was refused and never retried. MyData only re-publishes on its startup kick, so the gap lasted
    // until the app was next restarted, which measured at "indefinitely" for anyone who simply kept using it.
    // Verified live 2026-08-18: entry written while pending, admitted, then three minutes of polling with the
    // app already showing itself as admitted — still absent from the relay; a reload published all five docs
    // at once. Nothing was lost (the device copy is authoritative) but until that restart the ONLY copy was on
    // the phone, with the app implying it was backed up. This is the moment the refusal stops being true, so
    // it is the moment to retry. MyData listens for this exactly as it listens for an identity change.
    try { window.dispatchEvent(new CustomEvent('trinity-admitted', { detail: { church: cp } })); } catch (e) {}
    // Mark it done only AFTER the work has been dispatched. The first version set the flag up front, so a
    // failure here (offline, hub gone) consumed the one-shot forever and no restart could heal it.
    try { localStorage.setItem(ADMITTED_OK_LS + key, '1'); } catch (e) {}
  }, 0);
}
const _docsHubs = new Map();   // churchPubHex -> hub (kept warm for the app's lifetime; sub closes at 0 refs)
// PERF (AUDIT-2026-07-24): replaying the docs hub was O(handlers x corpus). Every _onChurchDocs registration
// copied the WHOLE buffer, sorted it, and dispatched all of it to a handler that then discarded everything not
// matching its own d-prefix — and the member app registers ~17 handlers, re-run on every reconnect. Index the
// buffer by doc TYPE (the segment after 'trinityone/') so a handler that declares `want` replays only its own
// slice. Handlers without `want` still get the full replay, so this is additive and nothing breaks by omission.
function _dkeyOf(d) {
  const s0 = String(d || '');
  if (s0.lastIndexOf('trinityone/', 0) !== 0) return '';
  const rest = s0.slice(11), c = rest.indexOf(':');
  return c === -1 ? rest : rest.slice(0, c);
}
function _hubBufSet(hub, key, e) {
  hub.buf.set(key, e);
  const dk = _dkeyOf(_dtag(e));
  let sl = hub.idx.get(dk);
  if (!sl) { sl = new Map(); hub.idx.set(dk, sl); }
  sl.set(key, e);
}
// DROP A SLICE OF THE CACHE — by document type, for every author — and forget it on disk in the same breath.
// Written for a check-in worker whose clearance the church withdrew (owner's decision 2026-09-11, device finding
// D3): the relay refuses her everything from that moment, but this cache had the session envelope and the
// register and replayed them, names and pickup codes included, through a resume and a cold start. Deleting from
// `buf` alone would leave the `idx` slice replaying them; deleting from memory alone would leave the disk copy
// for the next boot. Both, then save NOW rather than in 800 ms, so a force-stop cannot keep them.
function _hubDropSlices(cp, prefixes) {
  const hub = _docsHubs.get(cp);
  if (!hub || !hub.buf) return 0;
  let n = 0;
  for (const [key, e] of [...hub.buf.entries()]) {
    const d = _dtag(e);
    if (!prefixes.some(p => d.startsWith(p))) continue;
    hub.buf.delete(key);
    const sl = hub.idx.get(_dkeyOf(d)); if (sl) sl.delete(key);
    n++;
  }
  if (n) { hub.dirty = true; _docsHubSaveNow(hub); }
  return n;
}
// ── B6 CLEAR-ON-SEEN (PLAN-FIX-B6, part 1a) ──────────────────────────────────────────────────────────────
// The home-screen widget's bare "N new messages" count is computed by the background reader against
// max(docshub.since, memhub.since, dmseen.since) for the ACTIVE church (bg-entry.js readerCursor). So the
// moment the FOREGROUND app persists a cursor that advances that max past its value at launch (or at the
// last clear), the count is spent by the reader's own definition — the app HOLDS the messages, whether or
// not the member has read every thread (deliberate; owner's complaint was the count outliving the read).
// Called from the THREE persist paths, each BEFORE its localStorage write lands, so the first call can seed
// the launch baseline from the still-untouched persisted records: _docsHubSaveNow, _memHubSaveNow, and the
// DM-seen debounce in _dmSeenNote. Native only (the same plugin guard as screens-extras dpWidgetCountClear);
// web builds and the background reader's WebView have no Capacitor bridge and this is a no-op there.
// WidgetStore.clearMessageCount also cancels the reader's status-bar notification (part 1b), so a clear from
// here removes both at once. Throttled: >= 10s between bridge calls, so a save storm cannot spam it.
const _WSEEN_GAP_MS = 10000;
const _wSeenSt = new Map();   // churchPubHex -> { base: cursor at launch/last clear, clearedAt: ms }
const _wSeenRead = (k) => { try { return ((JSON.parse(localStorage.getItem(k) || 'null') || {}).since) || 0; } catch (e) { return 0; } };
function _widgetSeen(cp, since) {
  try {
    const P = typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins;
    const W = P && P.TrinityWidget;
    if (!W || typeof W.clearMessageCount !== 'function') return;                      // native only
    if (!cp || !window.Fellowship || window.Fellowship.churchPub !== cp) return;      // the count is the ACTIVE church's
    const persisted = Math.max(_wSeenRead(DOCSHUB_KEY + cp), _wSeenRead(MEMHUB_KEY + cp), _wSeenRead(DMSEEN_KEY + cp));
    let st = _wSeenSt.get(cp);
    if (!st) { st = { base: persisted, clearedAt: 0 }; _wSeenSt.set(cp, st); }        // seeded pre-write: the launch cursor
    const cand = Math.max(persisted, since || 0);
    if (!(cand > st.base)) return;                                                    // nothing newer than launch/last clear
    const now = Date.now();
    if (now - st.clearedAt < _WSEEN_GAP_MS) return;                                   // throttle; a later save re-tries
    st.clearedAt = now; st.base = cand;
    try { Promise.resolve(W.clearMessageCount()).catch(() => {}); } catch (e) {}
  } catch (e) {}
}
// ── B6 THE DM-SEEN MARKER (PLAN-FIX-B6, part 1c) ─────────────────────────────────────────────────────────
// Kind-4 DMs advance NEITHER hub cursor, so without this record a DM-only count could never clear on seen
// AND any clear was resurrected at the next 15-minute poll (the reader re-counts the same DMs). Written at
// the foreground DM ingest chokepoints — subscribeThread's deliver (incoming only) and subscribeDMs' handle
// (incoming only); those two subscriptions have ONE caller each (DMThread in app/screens-chat.jsx and the
// inbox wiring in app/app.jsx). Same discipline as _hubCursor: monotonic, never past now+FUTURE_SKEW; the
// persist is debounced like the hubs' saveSoon; _mayCache() gates it exactly like the hub saves so a locked
// session never recreates the record the lock purge removed. The background reader only READS this key.
const _dmSeenSt = new Map();   // churchPubHex -> { since, t }
function _dmSeenNote(e) {
  try {
    if (!_mayCache()) return;
    const cp = typeof window !== 'undefined' && window.Fellowship && window.Fellowship.churchPub;
    if (!cp) return;
    const t = (e && e.created_at) || 0;
    let st = _dmSeenSt.get(cp);
    if (!st) { st = { since: _wSeenRead(DMSEEN_KEY + cp), t: null }; _dmSeenSt.set(cp, st); }
    if (!(t > st.since) || t > Math.floor(Date.now() / 1000) + FUTURE_SKEW) return;   // monotonic + skew clamp, as _hubCursor
    st.since = t;
    if (!st.t) st.t = setTimeout(() => {
      st.t = null;
      if (!_mayCache()) return;
      _widgetSeen(cp, st.since);                                                      // pre-write, like the hub saves
      try { localStorage.setItem(DMSEEN_KEY + cp, JSON.stringify({ since: st.since })); } catch (e2) {}
    }, 800);
  } catch (e) {}
}
function _docsHubSaveNow(hub) {
  if (!_mayCache()) return;
  if (hub.saveT) { clearTimeout(hub.saveT); hub.saveT = null; }
  if (!hub.dirty) return;
  hub.dirty = false;
  const key = DOCSHUB_KEY + hub.cp;
  try {
    const s = JSON.stringify({ v: 2, since: hub.since, fullAt: hub.fullAt, events: [...hub.buf.values()] });
    if (s.length > HUB_SAVE_CAP) { localStorage.removeItem(key); return; }   // too big to trust a cursor over
    _widgetSeen(hub.cp, hub.since);   // B6 clear-on-seen — BEFORE the write lands (see _widgetSeen); never on the cap path above
    localStorage.setItem(key, s);
  } catch { try { localStorage.removeItem(key); } catch {} }
}
function _docsHubSaveSoon(hub) { if (!hub.saveT && hub.dirty) hub.saveT = setTimeout(() => { hub.saveT = null; _docsHubSaveNow(hub); }, 800); }
function _docsHub(cp) {
  let hub = _docsHubs.get(cp);
  if (hub) return hub;
  hub = { cp, handlers: new Set(), refs: 0, eosed: false, buf: new Map(), idx: new Map(), since: 0, fullAt: 0, pendingFull: false, dirty: false, saveT: null, closer: null };
  _docsHubs.set(cp, hub);
  try {
    const raw = JSON.parse(localStorage.getItem(DOCSHUB_KEY + cp) || 'null');
    if (raw && Array.isArray(raw.events)) {
      hub.since = raw.since || 0; hub.fullAt = (raw.v || 0) >= 2 ? (raw.fullAt || 0) : 0;   // saved-hub version 2, see MEMHUB_KEY
      for (const e of raw.events) { if (e && e.pubkey && Array.isArray(e.tags)) _hubBufSet(hub, e.pubkey + '|' + _dtag(e), e); }
    }
  } catch {}
  // absorb hub-level docs from the persisted corpus BEFORE any feature registers: the steward roster
  // (so _churchVoice trusts steward-authored docs immediately) and group-key envelopes (so encrypted
  // groups decrypt) — both are in-memory only, and the since-cursor means they won't re-arrive.
  for (const e of hub.buf.values()) { const dt = _dtag(e); _absorbRoster(cp, dt, e); _absorbVoice(cp, dt, e); }   // absorb the full roster FIRST so the group-key author check can trust roster stewards regardless of buffer order
  for (const e of hub.buf.values()) { const d0 = _dtag(e); if (d0.startsWith(GROUPKEY_D)) _ingestGroupKey(cp, e); else if (d0 === CAREKEY_D + cp) _ingestCareKey(cp, e); }
  for (const e of hub.buf.values()) { if (_dtag(e) === ADMITTED_D + cp) _noteAdmitted(cp, e.content); }   // approved while the app was closed

  for (const e of hub.buf.values()) { if (_dtag(e) === 'trinityone/namekey:' + cp) _ingestNameKey(cp, e); } _replayChurchCalendar(cp, hub);
  // Voice is sealed too, and _absorbVoice ran above this line — before the key existed. Re-absorb now.
  for (const e of hub.buf.values()) { if (_dtag(e) === VOICE_D + cp) _absorbVoice(cp, _dtag(e), e); }   // the key FIRST (no handlers yet, so the replay is a no-op — it holds the invariant)
  // …THEN the re-seats. This pair used to run the other way round, so on a cold boot the vouched name was
  // opened before the key that opens it and was lost — the comment above already said "the key FIRST".
  _replayReseats(cp, hub);   // re-seats recorded while the app was closed — the same helper every other key-arrival path uses
  for (const e of hub.buf.values()) { const d0 = _dtag(e); if (d0 === 'trinityone/name:' + cp) { _recoverOwnName(cp, e); _openSealedName(cp, e.pubkey, e.content); } }
  return hub;
}
function _docsHubOpen(hub) {
  if (hub.closer) return;
  const cp = hub.cp;
  const since = _hubSince(hub);
  // COMPLETION BELONGS TO THIS SUB. Captured here, per sub: whether it is the full fetch, and a way to tell, when
  // its oneose fires, that we have since cancelled or replaced it. A cancelled sub's "EOSE" is nostr-tools reporting
  // our own close, not the relay answering, so it says nothing at hub level (see _hubEosed).
  const full = !!hub.pendingFull;
  const refull = !!hub.pendingRefull;   // B's capped post-sign-in full (see _hubSince)
  const gen = hub.gen = (hub.gen || 0) + 1;
  let dead = false;
  const filters = [{ kinds: [30078], authors: [cp], '#t': [NET] }, { kinds: [30078], '#church': [cp], '#t': [NET] }];
  if (since) for (const f of filters) f.since = since;
  // A2: did every relay end by closing? An EMPTY list is "asked nobody" from the start: the pool wrapper answers it
  // with a synthetic oneose and never calls onclose (audit F2). The wrapper itself is left alone — it has many callers.
  const urls = relaysForChurch(cp);
  let allClosed = !(Array.isArray(urls) ? urls : []).filter(Boolean).length;
  const sub = pool.subscribeMany(urls, filters, {   // Phase 4: this church's relays (the shared pool is always included)
    onclose() { allClosed = true; },
    onevent(e) {
      const d = _dtag(e);
      const key = e.pubkey + '|' + d;
      const prev = hub.buf.get(key);
      // stale-drop: everything on this hub is ADDRESSABLE (newest created_at per author+d wins). A
      // lagging relay (e.g. one that missed a tombstone) can re-serve an older version inside the
      // since-slop window — never let it overwrite the newer state we already hold/replayed. Equal
      // timestamps still re-deliver (idempotent for every handler), like the old multi-relay behaviour.
      if (prev && (e.created_at || 0) < (prev.created_at || 0)) return;
      _hubBufSet(hub, key, _slimEvt(e)); hub.dirty = true;
      _hubCursor(hub, e);
      _docsHubSaveSoon(hub);
      if (d === 'trinityone/namekey:' + cp) {
        _ingestNameKey(cp, e);
        // A church may publish its key long after we joined, or rotate it. Seal our name here the moment we
        // can, so a member never has to notice that a key arrived — deferred out of the relay's event handler,
        // where a throw is swallowed and would leave us silently nameless in that church.
        setTimeout(() => { try { window.Fellowship.syncSealedNames([cp]); } catch (x) {} }, 0);
        // the key may arrive AFTER names we could not open — retry them, or the roster stays anonymous
        for (const e2 of hub.buf.values()) { if (_dtag(e2) === 'trinityone/name:' + cp) _openSealedName(cp, e2.pubkey, e2.content); }
        // …and the CALENDAR, which is sealed under this same key. Without this a newly admitted member's
        // events/services/rotas stay padlocked until they restart the app — see _replayChurchCalendar.
        _replayChurchCalendar(cp, hub);
        // …AND THE RE-SEATS. This is the path the reseat replay was written for and the one it missed: a new
        // phone gets the vouched name doc first, then the console re-publishes the envelope with the new key
        // as a recipient and it lands HERE, live. The first fix wired the cold boot and two replay paths and
        // not this one, so the name came back only on the next restart. Four call sites, three wired.
        _replayReseats(cp, hub);
        // …and the by-line, sealed under the same key (192da7a). Cold boot absorbs voice BEFORE the key, so
        // without this a church's "Rev. — Vicar" by-line stays absent for the whole session.
        for (const e2 of hub.buf.values()) { if (_dtag(e2) === VOICE_D + cp) _absorbVoice(cp, _dtag(e2), e2); }
        try { window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: { pubkey: null } })); } catch (x) {}
      } else if (d === 'trinityone/name:' + cp) {
        _recoverOwnName(cp, e);   // our own doc carries the copy that restores us after a locked boot
        if (_openSealedName(cp, e.pubkey, e.content)) { try { window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: { pubkey: e.pubkey } })); } catch (x) {} }
      }
      if (_absorbVoice(cp, d, e)) { /* who speaks for the church — cosmetic, never authority */ }
      if (_absorbRoster(cp, d, e)) {
        // SECURITY-AUDIT-2026-07-06 L7 (availability): a steward-authored group-key envelope that arrived on the
        // LIVE path BEFORE this roster was rejected by _ingestGroupKey (author not yet trusted) and — unlike the
        // boot path — was never retried, so the encrypted group stayed blank until the next app start. Now that
        // the roster establishes trust, re-ingest the buffered envelopes (mirrors the boot-replay loop).
        // The name key needs this too, and for exactly the L7 reason: _ingestNameKey requires the author to
        // be the church or a CURRENT roster steward, so an envelope that arrives before the roster does is
        // dropped and never retried. AUDIT-2026-07-27.
        for (const e2 of hub.buf.values()) { const d2 = _dtag(e2); if (d2.startsWith(GROUPKEY_D)) _ingestGroupKey(cp, e2); else if (d2 === CAREKEY_D + cp) _ingestCareKey(cp, e2); else if (d2 === NAMEKEY_D + cp) { _ingestNameKey(cp, e2); _replaySealedNames(cp, hub); _replayChurchCalendar(cp, hub); _replayReseats(cp, hub); } }
        for (const h of [...hub.handlers]) { try { h.onroster && h.onroster(); } catch (err) { _featureFailed('steward-roster refresh', d, err); } } return;
      }
      if (d === ADMITTED_D + cp) _noteAdmitted(cp, e.content);   // just approved? re-announce + re-fetch once
      if (d === RESEAT_D + cp) _noteReseat(cp, e);          // a member came back on a new key — stop showing the old one
      if (d.startsWith(GROUPKEY_D)) { _ingestGroupKey(cp, e); return; }
      // The care key can arrive AFTER the needs it unlocks. subscribeCareNeeds decodes each need AT INGEST
      // and its onroster() only re-filters those already-decoded entries — so a card rendered "details
      // hidden" before the key landed stayed sealed for the session. Replay the buffered CARE_D need events
      // through onevent so they re-parse WITH the key now present (mirrors the L7 group-key replay above).
      if (d === CAREKEY_D + cp) {
        _ingestCareKey(cp, e);
        for (const e2 of hub.buf.values()) { const d2 = _dtag(e2); if (d2.startsWith(CARE_D)) { for (const h of [...hub.handlers]) { try { h.onevent(e2, d2); } catch (err) { _featureFailed('care-key replay', d2, err); } } } }
        for (const h of [...hub.handlers]) { try { h.onroster && h.onroster(); } catch (err) { _featureFailed('roster refresh', d, err); } }
        return;
      }
      for (const h of [...hub.handlers]) { try { h.onevent(e, d); } catch (err) { _featureFailed('live update', d, err); } }
    },
    oneose() {
      if (dead || hub.gen !== gen) return;   // a sub we cancelled or replaced: not an answer (no eosed, no fullAt, no handlers)
      _hubEosed(hub, full, () => allClosed, _docsHubSaveSoon, refull); _docsHubSaveSoon(hub);
      // F11: rebuild the parent's children HERE. This fires on a socket that has just answered us, and only
      // once we hold a signing key — so it survives the unlock reconnect that used to kill it, and it works
      // at a cold boot, where the old call site ran before any hub existed. Once per hub per connection;
      // reconnectAll clears the flag so a fresh authenticated socket tries again.
      _maybeRebuildFamily(hub);
      for (const h of [...hub.handlers]) { try { h.oneose && h.oneose(); } catch (err) { _featureFailed('load complete', '', err); } }
    },
  });
  hub.closer = () => { dead = true; try { sub.close(); } catch {} };   // `dead` FIRST: nostr-tools runs the close later
}
// ── THE MEMBER APP'S FAILURE CHANNEL. ARCHITECTURE-AUDIT-2026-07-30 A2 ───────────────────────────────────
// The console has three ways to say "that did not work" (steward-write-blocked ×4, steward-publish-error,
// steward-publish-ok) wired to a banner. The member app had NONE: all five events it dispatched were
// data-update notifications, so of the three programs the one running on twenty people's phones was the only
// one that could not report a failure at all.
//
// That is the architectural root of this project's worst failure class — looks normal, shows nothing. A throw
// inside a handler below was caught, logged to a console THAT DOES NOT EXIST ON A PHONE, and the loop carried
// on. The feature then yielded an empty result rather than a broken one, so it read as "this church has no
// groups" instead of "this code threw". Exactly how the member-restore bug survived for its entire life, and
// the same shape is on record against family rebuild and the blank-names failure.
//
// Deliberately small: one funnel, still logging exactly as before, plus a bounded in-memory ring (readable on
// a device with no console via window.Fellowship.recentFailures()) and one event any surface can listen to.
// It changes no control flow — a handler that throws is still isolated and the others still run.
const _FAILURES = [];
function _featureFailed(where, dtag, err) {
  try { console.error('[trinityone] ' + where + ' failed on ' + (dtag || '(no d-tag)'), err); } catch (e) {}
  const rec = {
    at: Date.now(), where, doc: String(dtag || ''),
    message: (err && (err.message || String(err))) || 'unknown error',
  };
  try { _FAILURES.push(rec); while (_FAILURES.length > 50) _FAILURES.shift(); } catch (e) {}
  // Never let the reporter become the fault: a listener that throws must not break the handler loop.
  try { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('trinity-feature-failed', { detail: rec })); } catch (e) {}
}

// register a feature on a church's shared docs bus. h = { onevent(e, d), onroster?(), oneose?() }.
// Replays the buffered corpus synchronously, then delivers live events. Sticky-EOSE stays in each
// handler: oneose fires on the relay's EOSE (and immediately on a late registration if the initial
// load already completed) — handlers keep their own "emit empty only after EOSE" guards.
function _onChurchDocs(cp, h) {
  const hub = _docsHub(cp);
  hub.refs++; hub.handlers.add(h);
  _docsHubOpen(hub);
  // h.want = the d-prefixes this handler actually consumes. Replay only those slices instead of the whole
  // corpus; a handler that declares nothing still gets everything (see _hubBufSet).
  let pool0;
  if (Array.isArray(h.want) && h.want.length) {
    const keys = new Set(h.want.map(_dkeyOf));
    pool0 = [];
    for (const k of keys) { const sl = hub.idx.get(k); if (sl) for (const e of sl.values()) pool0.push(e); }
  } else pool0 = [...hub.buf.values()];
  const replay = pool0.sort((a, b) => (a.created_at || 0) - (b.created_at || 0));   // oldest first, so the newest version of a doc wins
  for (const e of replay) {
    const d = _dtag(e);
    if (d === 'trinityone/stewards:' + cp || d.startsWith(GROUPKEY_D)) continue;   // hub-level docs, already absorbed
    try { h.onevent(e, d); } catch (err) { _featureFailed('initial replay', d, err); }
  }
  if (hub.eosed && h.oneose) { try { h.oneose(); } catch (err) { _featureFailed('load complete', '', err); } }
  let off = false;
  return () => {
    if (off) return; off = true;
    if (h.emit && h.emit.cancel) h.emit.cancel();   // kill a queued emit so it cannot fire after teardown
    hub.handlers.delete(h);
    // at 0 refs close the relay sub and flush; the hub object (buffer + cursor) stays warm in memory,
    // so the app-level reconnect (connTick tears everything down, then re-registers) re-opens with the
    // cursor instead of re-parsing disk or re-streaming the corpus.
    if (--hub.refs <= 0) { hub.refs = 0; const close = hub.closer; hub.closer = null; if (close) close(); _docsHubSaveNow(hub); }
  };
}
// Force every OPEN church-doc hub to re-run its since-cursor fetch, independent of ref-counting. The
// connTick reopen only fires when EVERY feature using a hub tears down at once — which isn't true while the
// chat/care screens hold persistent subs — so a steward's change (chat tags, groups, care) could sit unseen
// until a full app restart. Called on app RESUME (not on a timer): it closes each hub's live sub and reopens
// it with a fresh _hubSince() fetch (incremental, 3-day slop), delivering any updates to the existing handlers.
function refetchChurchDocs() {
  for (const hub of _docsHubs.values()) {
    if (!hub.closer) continue;                 // only hubs currently open
    const c = hub.closer; hub.closer = null; try { c(); } catch (e) {}
    _docsHubOpen(hub);
  }
}
// THE RELAY NOW COUNTS US: ask this church's two hubs for everything, once. Until this moment the relay withheld
// every gated document from us, so the hub's last "full" fetch was a full fetch of the PUBLIC documents only — and
// stamped as today's (fullAt), so for 24 hours every later fetch asked only for the last 3 days and the church's
// older plans, devotionals and members never came. Two moments make it true, and they are the only callers:
//  - an approval church admits us (_noteAdmitted);
//  - in an open church, a relay accepts this identity's member: doc for the first time (announceMembership,
//    `!wasSent`). The relay adds us to its member list before it sends that OK (gateway.mjs note() runs before
//    the OK), but it never re-runs a subscription that is already open, so we must ask again. Sim E2-F1,
//    2026-11-19: an open-church joiner missed every document older than 3 days for a day, however often they
//    restarted; an-open-church-joiner-gets-the-older-documents.test.mjs.
// What it touches, exactly: fullAt (to 0) and dirty, saved AT ONCE, so a kill before the answer still re-fulls on
// the next boot; then, for a hub that is open, the ordinary close + reopen (_hubSince/_*HubOpen set pendingFull,
// pendingRefull, gen and closer as on every reopen). NOT `since`: the members hub's kind-1 half reads it
// (_hubSinceKind1) and must never re-pull the chat history. NOT eosed / eosedAt / fullPreAuth / refullDone: only
// the reopened sub's own live answer may stamp those (_hubEosed), so no safety gate can pass sooner. It goes
// through fullAt rather than B's pendingRefull, so B's once-per-session cap can neither block it nor be spent by
// it; when B is owed too, the same reopen carries both. `.get`, never _docsHub(cp)/_memHub(cp): creating a hub
// runs its loaders (including _noteAdmitted), and a hub that is not in memory has nothing open to refetch.
function _refullChurchHubs(cp) {
  const pairs = [[_docsHubs.get(cp), _docsHubSaveNow, _docsHubOpen], [_memHubs.get(cp), _memHubSaveNow, _memHubOpen]];
  for (const [hub, saveNow, open] of pairs) {
    if (!hub) continue;
    hub.fullAt = 0; hub.dirty = true; saveNow(hub);
    if (hub.closer) { const c = hub.closer; hub.closer = null; try { c(); } catch (e) {} open(hub); }
  }
}

// ── members hub: kind-1 chatter + member:<church> joins — ONE sub feeds both the People directory
// and the member count (they used to fetch the whole chat corpus twice, in parallel). msgs counts can
// over-count across cursor overlaps/full re-syncs; they're only ever used as "has posted" + lastTs.
const _memHubs = new Map();   // churchPubHex -> hub
function _memHubSaveNow(hub) {
  if (!_mayCache()) return;
  if (hub.saveT) { clearTimeout(hub.saveT); hub.saveT = null; }
  if (!hub.dirty) return;
  hub.dirty = false;
  const key = MEMHUB_KEY + hub.cp;
  try {
    const s = JSON.stringify({ v: 3, since: hub.since, fullAt: hub.fullAt, members: [...hub.byPub.values()].slice(0, 500) });
    if (s.length > HUB_SAVE_CAP) { localStorage.removeItem(key); return; }
    _widgetSeen(hub.cp, hub.since);   // B6 clear-on-seen — BEFORE the write lands (see _widgetSeen); never on the cap path above
    localStorage.setItem(key, s);
  } catch { try { localStorage.removeItem(key); } catch {} }
}
function _memHubSaveSoon(hub) { if (!hub.saveT && hub.dirty) hub.saveT = setTimeout(() => { hub.saveT = null; _memHubSaveNow(hub); }, 800); }
// A person is someone with a member doc (joined) or genuine kind-1 chat. lastTs is set ONLY by kind-1, so
// `msgs > 0` alone is not proof: older builds counted every non-chat event (steward requests, finance docs)
// into msgs, and those entries were persisted. Used by the roster, the count and _peerInChurch.
function _isMember(m) { return !!(m && (m.joined || (m.msgs > 0 && m.lastTs > 0))); }
// Cleans an entry restored from either on-device cache. `resetJoined` (memhub v<3, and the legacy cache which has
// no version) zeroes `joined` so the forced full docs sync re-derives it from the real member docs / tombstones.
function _memHubClean(m, resetJoined) {
  if (m.msgs > 0 && !m.lastTs) m.msgs = 0;
  if (resetJoined) m.joined = 0;
  return m;
}
function _memHub(cp) {
  let hub = _memHubs.get(cp);
  if (hub) return hub;
  hub = { cp, byPub: new Map(), listeners: new Set(), refs: 0, eosed: false, since: 0, fullAt: 0, pendingFull: false, dirty: false, saveT: null, closer: null };
  _memHubs.set(cp, hub);
  let seeded = false;
  try {
    const raw = JSON.parse(localStorage.getItem(MEMHUB_KEY + cp) || 'null');
    if (raw && Array.isArray(raw.members)) { hub.since = raw.since || 0; const stale = (raw.v || 0) < 3; hub.fullAt = !stale && (raw.v || 0) >= 2 ? (raw.fullAt || 0) : 0; for (const m of raw.members) { if (m && m.pubkey) { _memHubClean(m, stale); if (_isMember(m)) hub.byPub.set(m.pubkey, m); } } seeded = true; }
  } catch {}
  if (!seeded) { for (const m of loadMembersCache(cp)) { if (m && m.pubkey) hub.byPub.set(m.pubkey, _memHubClean(m, true)); } }   // legacy roster cache: instant paint, no cursor (first sync is full)
  return hub;
}
function _memHubOpen(hub) {
  if (hub.closer) return;
  const cp = hub.cp;
  const since = _hubSince(hub);
  // completion belongs to this sub — the same rule, and the same reason, as _docsHubOpen
  const full = !!hub.pendingFull;
  const refull = !!hub.pendingRefull;   // B's capped post-sign-in full (see _hubSince)
  const gen = hub.gen = (hub.gen || 0) + 1;
  let dead = false;
  const filters = [{ kinds: [1], '#p': [cp] }, { kinds: [30078], '#p': [cp] }];
  // The docs half takes the ordinary cursor (with its periodic full re-sync). The kind-1 half NEVER full-syncs:
  // re-pulling the church's whole chat history to recompute a member count is megabytes over 2G, daily, for a
  // number. Incremental only — see _hubSinceKind1.
  if (since) filters[1].since = since;
  const k1since = _hubSinceKind1(hub);
  if (k1since) filters[0].since = k1since;
  const urls = relaysForChurch(cp);   // A2, as _docsHubOpen: an empty list is "asked nobody"
  let allClosed = !(Array.isArray(urls) ? urls : []).filter(Boolean).length;
  const sub = pool.subscribeMany(urls, filters, {   // Phase 4: this church's relays (the shared pool is always included)
    onclose() { allClosed = true; },
    onevent(e) {
      _hubCursor(hub, e);
      if (e.pubkey === cp) { _memHubSaveSoon(hub); return; }
      // seed name/nip05 from the persisted profile cache so known members render instantly
      const m = hub.byPub.get(e.pubkey) || { pubkey: e.pubkey, npub: npubEncode(e.pubkey), name: (profiles[e.pubkey] || {}).name || '', nip05: (profiles[e.pubkey] || {}).nip05 || '', picture: (profiles[e.pubkey] || {}).picture || '', hidden: !!(profiles[e.pubkey] || {}).hidden, joined: 0, lastTs: 0, msgs: 0 };
      if (e.kind === 30078) {
        const d = _dtag(e);
        if (d.indexOf(MEMBER_D) !== 0) { _memHubSaveSoon(hub); return; }
        const left = e.tags.some(t => t[0] === 'deleted') || !e.content;
        if (left) m.joined = 0; else { let j = e.created_at; try { j = JSON.parse(e.content).joined || e.created_at; } catch {} m.joined = j; }
      } else { m.msgs++; if (e.created_at > m.lastTs) m.lastTs = e.created_at; }
      hub.byPub.set(e.pubkey, m); hub.dirty = true;
      _memHubSaveSoon(hub);
      for (const l of [...hub.listeners]) { try { l.onchange && l.onchange(e.pubkey); } catch (err) { console.error(err); } }
    },
    oneose() {
      if (dead || hub.gen !== gen) return;   // a sub we cancelled or replaced: not an answer
      _hubEosed(hub, full, () => allClosed, _memHubSaveSoon, refull); _memHubSaveSoon(hub);
      for (const l of [...hub.listeners]) { try { l.oneose && l.oneose(); } catch (err) { console.error(err); } }
    },
  });
  hub.closer = () => { dead = true; try { sub.close(); } catch {} };   // `dead` FIRST: nostr-tools runs the close later
}
function _onChurchMembers(cp, l) {
  const hub = _memHub(cp);
  hub.refs++; hub.listeners.add(l);
  _memHubOpen(hub);
  if (hub.eosed && l.oneose) { try { l.oneose(); } catch (err) { console.error(err); } }   // late registrant: initial load already done
  let off = false;
  return () => {
    if (off) return; off = true;
    hub.listeners.delete(l);
    if (--hub.refs <= 0) { hub.refs = 0; const close = hub.closer; hub.closer = null; if (close) close(); _memHubSaveNow(hub); }
  };
}

const AV_SYMBOLS = ['halo', 'dove', 'fish', 'flame', 'vine', 'wheat', 'anchor', 'crook', 'chalice', 'olive', 'mountain', 'well', 'star'];
// church-signed photo-suppression: pubkeys whose uploaded photo a steward has reset. Populated by
// subscribeChurchSafeguard (owner-only). The member can't be forced to change their key, but this
// church's clients won't *show* the photo — they fall back to the member's symbol/initial.
let _noPhoto = new Set();
// A CHURCH THAT SAYS "NO MEMBER PHOTOS" MEANS IT — ONE RULE, BOTH DOORS.
//
// The relay refuses a kind-0 carrying a photograph once a church switches member photos off. That gate was
// right and the client did not know about it, which broke two things at once:
//
//   publishing — setProfile carries the PREVIOUS photo forward into every kind-0 it writes, so after the
//     switch a name change, an "about" edit, or the hide-me-from-the-directory toggle all still carried the
//     now-forbidden photo. The relay refused the whole event; the app toasted "Profile saved", kept the
//     change on the phone and told nobody. Margaret changes her surname, her phone shows the new one for
//     ever and the church shows the old one for ever.
//
//   rendering — turning the switch off stopped NEW photos and uncovered none of the old ones. Every
//     photograph already on the relay carried on being shown to everyone, under a console that said
//     "colour, initial or symbol only".
//
// So: a photo this church forbids is not carried into what we publish, and is not rendered. Strictest wins
// across churches, exactly as the relay does it — belonging to one church that allows photos does not undo
// another church's decision.
const _photosOffChurches = new Set();
const _churchNames = new Map();   // church hex pubkey (lower) -> its kind-0 name; read by displayFor()
function _notePhotoPolicy(churchPub, content) {
  // the church's own name, for displayFor(): a church that never set a by-line has no voice document, and its
  // key must still read as the church, not as "Member" (sim 2026-10-02 #51)
  try { const nm = content && String(content.name || content.display_name || '').trim(); if (nm) _churchNames.set(String(churchPub).toLowerCase(), nm); } catch (e) {}
  const f = content && content.features;
  const off = !!(f && f.memberPhotos === false);
  const had = _photosOffChurches.has(churchPub);
  if (off) _photosOffChurches.add(churchPub); else _photosOffChurches.delete(churchPub);
  // a steward flipping the switch must repaint the avatars that are already on screen
  if (had !== off) { try { window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: {} })); } catch (e) {} }
}
function _churchPhotosOff() { return _photosOffChurches.size > 0; }
// HAS A STEWARD RESET **MY** PHOTOGRAPH? The per-account half of the same door. The relay now refuses a
// kind-0 carrying a photograph from anyone on this church's `nophoto:` list, so — exactly as with the
// church-wide switch above — carrying the old photo forward would make every LATER edit unpublishable: the
// relay refuses the whole event, so the "about" line and the hide-me-from-the-directory toggle, which travel
// in that same kind-0, are lost while the app says it saved. (The display NAME is sealed separately since
// Stage 2 and survives a refusal — do not describe this as losing a name change; it is not.) The photo
// control is already hidden for a reset member (app/identity.jsx), so this is not about choosing a new
// photo; it is about not losing everything else in the event.
function _myPhotoReset() { return !!pub && isPhotoSuppressed(pub, _noPhoto); }
function _stripPhoto(pubkey, av) {
  if (!av || av.kind !== 'photo') return av;
  return { kind: 'symbol', color: av.color, symbol: av.symbol || AV_SYMBOLS[hashStr(pubkey || '') % AV_SYMBOLS.length] };
}
function _avSuppressPhoto(pubkey, av) {
  if (_churchPhotosOff()) av = _stripPhoto(pubkey, av);
  // The rule itself now lives in scripts/trinity-rules.mjs so the console cannot disagree with it. The symbol
  // table stays here because it is this app's, not a shared rule.
  return suppressPhotoAv(pubkey, av, _noPhoto, (pk) => AV_SYMBOLS[hashStr(pk || '') % AV_SYMBOLS.length]);
}
// resolved display = kind-0 name/avatar if known, else a deterministic anonymous handle + symbol
function displayFor(pubkey) {
  const base = profile(pubkey);
  const p = profiles[pubkey];
  const av = _avSuppressPhoto(pubkey, (p && p.av) || { kind: 'symbol', color: base.color, symbol: AV_SYMBOLS[hashStr(pubkey || '') % AV_SYMBOLS.length] });
  // `named` is the honest question — "has this person chosen a name?" — and it must not be inferred from
  // `name === handle`, which is what callers used to do and which only held while the fallback was itself a
  // name. handle/name stay populated (never blank: an author-less chat row reads as broken, not as unnamed).
  // A CHURCH IS NOT AN UNNAMED MEMBER. Before this, a notice from the church key fell through to "Member"
  // because the church publishes its profile on a different subscription that never reaches this map. The
  // church's name is the honest answer, and the person who wrote it goes underneath (`office`).
  let voice = churchVoiceFor(pubkey);
  // ...AND A CHURCH THAT HAS NEVER WRITTEN A BY-LINE IS STILL THE CHURCH. `voice` above exists only once the owner
  // has saved "Your name as a steward"; until then the church's own key fell through to "Member" (sim round
  // 2026-10-02 #51). The church key is known by its own kind-0 profile (subscribeChurchProfile feeds
  // `_churchNames`), so name it from that. A delegated steward with no chosen name and no by-line is likewise
  // known to be a steward - the church-signed roster says so, and members can read it - so say that rather
  // than calling them a member. Both are cosmetic; neither grants anything.
  if (!voice && pubkey && pubkey !== pub) {   // never relabel the reader's own key
    const pk = String(pubkey).toLowerCase();
    if (_churchNames.has(pk) || String((window.Fellowship && window.Fellowship.churchPub) || '').toLowerCase() === pk) voice = { isChurch: true, churchName: _churchNames.get(pk) || '' };
    else { for (const set of _churchRoster.values()) { if (set && set.has(pubkey)) { voice = { isChurch: false, stewardFallback: true }; break; } } }
  }
  const chosen = (p && p.name) || (voice && voice.isChurch && (voice.churchName || '')) || (voice && voice.name) || '';
  const handle = chosen || (voice && voice.isChurch ? 'Your church' : (voice && voice.stewardFallback ? 'A church steward' : UNNAMED));
  return { pubkey, handle, name: handle, named: !!chosen, color: av.color || base.color, av, picture: p && p.picture, nip05: (p && p.nip05) || '',
    // the member's one-line bio ('' when none). Re-checked here because a cached entry may predate the cap.
    about: _profileAbout(p && p.about),
    // the member's pinned verse ({ ref, text, version }) or null; validated again here like `about`.
    pinnedVerse: _profilePin(p && p.pinnedVerse),
    // true only when this record came from a kind-0 EVENT (k0), so '' above means "they cleared it" and not "we have not heard yet".
    // The record is replaced by setProfile and init (which copy myProfile) and those carry no k0, so a bio just saved here reads as unknown.
    aboutKnown: !!(p && p.k0),
    // who signed it, for the second line of the by-line — "St Bride's Church · Rev Ada, Vicar"
    signedBy: (voice && voice.name) ? voice.name : '', signedRole: (voice && voice.office) ? voice.office : '', isChurch: !!(voice && voice.isChurch) };
}

async function deriveFromIdentity() {
  const wasKeyless = !sk;
  const mnemonic = window.TrinityIdentity ? await window.TrinityIdentity.exportMnemonic() : null;
  if (!mnemonic) throw new Error('no identity available to sign with');
  const prevPub = pub;
  sk = privateKeyFromSeedWords(mnemonic);
  pub = getPublicKey(sk);
  window.Fellowship.myPubkey = pub;
  // THE PHONE CHANGED HANDS. This is the ONE choke point every identity change goes through — regenerate,
  // importMnemonic (and so unlockWithMnemonic and confirmTransfer, which both call it), removePin, unlock,
  // and init — because they all end in identity.src.js's apply(), which fires 'trinity-identity', and this
  // function is what that listener runs. So the safeguarding answer held for the PREVIOUS member is dropped
  // here. _sgMine already refuses to hand it to the new one, and this is the belt to that braces: a reader
  // added later that reaches for _sgSelf directly still starts from "we have not heard", which assumes.
  if (prevPub && prevPub !== pub) _sgSelf = { cp: '', me: '', isMinor: false, known: false };
  // SECURITY-AUDIT-2026-07-06 M3 (guardian fix): a member who set up a child account is a GUARDIAN and must be
  // able to read the church-signed guardians: doc — how they learn the steward CONFIRMED the parent↔child link.
  // That read is safeguarding-gated (needs NIP-42 auth), so a guardian legitimately needs to authenticate even
  // if they're in no invite-only group. Without this, M3's decline left the confirmation stuck as "pending".
  if (_loadChildren().length) _needAuth = true;
  // group-key envelopes can replay from the persisted docs buffer BEFORE the signing key exists —
  // re-unwrap them now that sk/pub are known, so invite-group decryption never needs a reload.
  // Ask for our OWN kind-0 when the stored profile is missing what a locked boot wiped. Without this the
  // refill above depends on luck — our pubkey only reaches requestProfiles when we happen to appear in a
  // roster or authored a visible message. AUDIT-2026-07-28.
  try {
    const mine = window.Fellowship.myProfile || {};
    if (pub && (!mine.av && !mine.picture)) window.Fellowship.requestProfiles([pub]);
  } catch (e) {}
  // …and the children. NOT rebuilt here any more. AUDIT-2026-07-28 F11: this loop was inert on every path.
  // At a cold boot _docsHubs is still EMPTY (hubs open once the app knows its church, which is after this
  // runs), so it iterated nothing. On unlock the hubs do exist — and sixteen lines below, reconnectAll()
  // calls pool.close() on every relay socket, which is exactly what _rebuildFamily's subscription is riding,
  // so its REQ died before EOSE. The rebuild now hangs off each hub's own EOSE instead (see _docsHubOpen),
  // where the socket demonstrably works and the signing key demonstrably exists.
  // …and the name key. Left out of both recovery hooks, it was the one key with no way back: the docs hub uses
  // a persisted since-cursor, and a name key is published once at church setup, so it does not re-arrive. On any
  // launch where the hub cache was warm and the signing key derived a moment late, the ring stayed empty for the
  // whole session and every member showed as anonymous. AUDIT-2026-07-27.
  for (const hub of _docsHubs.values()) { for (const e of hub.buf.values()) { const d = _dtag(e); if (d.startsWith(GROUPKEY_D)) _ingestGroupKey(hub.cp, e); else if (d === CAREKEY_D + hub.cp) _ingestCareKey(hub.cp, e); else if (d === NAMEKEY_D + hub.cp) { _ingestNameKey(hub.cp, e); _replaySealedNames(hub.cp, hub); _replayChurchCalendar(hub.cp, hub); _replayReseats(hub.cp, hub); } } }
  for (const cp of memberChurchPubs()) { if (!_docsHubs.has(cp)) _docsHub(cp); }
  // signal that the signing key is now ready, so listeners (e.g. the app's serving subscriptions,
  // which bail when myPubkey is null) re-run with a valid pubkey instead of needing a restart.
  try { window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: { pubkey: pub } })); } catch {}
  // keyless→keyed: any church-doc socket opened BEFORE the key existed (a fresh join creates the identity
  // mid-session; a boot race opens hubs before this derive finishes) ran NIP-42 auth as NOBODY and got only
  // PUBLIC docs — so the member sees an empty church (no groups/care/roster) until a background+resume.
  // Reopening a sub on that socket won't re-challenge; only a NEW socket does. So if we just gained the key
  // and hubs are already open, force authenticated reconnections. Covers fresh-join, boot race, AND unlock.
  // Debounced: unlock fires BOTH 'trinity-identity' and 'trinity-identity-lock', and on native (async key read)
  // the two can each capture wasKeyless=true before either sets sk — guard so we reconnect at most once per window.
  if (wasKeyless && sk && !_reconnectGuard) { for (const hub of _docsHubs.values()) { if (hub.closer) { _reconnectGuard = true; setTimeout(() => { _reconnectGuard = false; }, 1500); try { reconnectAll(); } catch (e) {} break; } } }
  // …and keep the promise a locked phone made: any join asked for without a key, for THIS identity, is
  // announced now (a mismatched one is refused here, never carried on). See JOININTENT_KEY.
  try { _consumeJoinIntents(); } catch (e) {}
}
let _reconnectGuard = false;
async function init() {
  if (window.TrinityIdentity && window.TrinityIdentity.ready) await window.TrinityIdentity.ready;
  await deriveFromIdentity();
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) { const p = JSON.parse(raw); profiles[pub] = p; window.Fellowship.myProfile = p; }
  } catch {}
}
// keep the signing key in step with identity regeneration / restore (deriveFromIdentity self-heals the
// keyless→keyed reconnection, so a fresh join / restore re-auths its already-open sockets automatically)
// Sequence for locally-minted event ids. Date.now() is identical across ids minted in one tick, so
// uniqueness rested on the random tail alone — 36^4 for the member app, 36^5 for the console. Measured:
// negligible at the scale these are actually used (0.004% for a dozen ids in one tick), but 2.6% for a
// 300-id batch, and these are REPLACEABLE docs, so a collision silently DELETES the earlier event. A counter
// removes the possibility rather than shrinking it. Same fix as _wizMeetingId, whose test drew 5000 ids and
// was failing the release gate one run in five. AUDIT-2026-07-29 S5.
let _evtSeq = 0;

window.addEventListener('trinity-identity', () => { deriveFromIdentity().catch(() => {}); });

// UNLOCK RECOVERY (PIN feature): on a PIN-locked boot the signing key does not exist yet, so any relay
// sockets opened while locked ran NIP-42 auth as NOBODY (automaticallyAuth threw 'no key') and the relay
// served only PUBLIC docs — the member appeared stuck "waiting for approval" with no groups/care, because
// the admitted list + the whole church corpus are member-gated. Deriving the key later doesn't help: the
// already-open sockets never re-challenge. So when the identity unlocks, derive the key THEN force fresh,
// authenticated reconnections. Only fires on a real keyless→keyed transition, so a no-PIN boot never churns.
function reconnectAll() {
  _authRefetchArmed = false;   // a new connection will auth again → re-arm the post-auth re-fetch
  _relayAuthedAt = 0;          // F12: and it has proved nothing yet, so no gated read is authoritative until it does
  _relayAuthOkAt = 0;          // …and neither has any relay agreed on this connection
  _relayAuth.clear();          // a fresh socket has neither been accepted nor refused
  // The SKEW is deliberately kept. It measures this DEVICE's clock against the relay's, and reconnecting
  // does not change either — clearing it made the card flicker between "your clock is about 15 minutes
  // ahead" and the generic wording on every retry, roughly every ninety seconds. Measured on the Oppo,
  // 2026-09-05. It is re-measured on the next retry anyway, so a genuinely stale value cannot persist.
  // drop every church-doc hub's live sub so it re-opens fresh (buffer + cursor stay warm in memory)
  for (const hub of _docsHubs.values()) { hub.familyRebuilt = false; const c = hub.closer; hub.closer = null; if (c) { try { c(); } catch (e) {} } }   // F11: re-arm the family rebuild for the new socket
  // Shared subscriptions ride the same sockets, so they die with them. Drop the registry too, or the next
  // subscriber joins a dead entry and is handed a stale `last` instead of a fresh REQ — which is what made
  // Watch's "taking a while — Retry" button do nothing while another screen held the same stream.
  for (const [k, e] of [..._sharedSubs]) { const c = e.closer; e.closer = null; if (c) { try { c(); } catch (err) {} } _sharedSubs.delete(k); }
  // close the underlying relay sockets so the reopened subs run a NEW NIP-42 challenge with the key present
  const urls = new Set([...(window.Fellowship.relays || []), ...CANONICAL_RELAYS]);
  for (const m of _churchRelays.values()) for (const u of m.keys()) urls.add(u);
  for (const u of urls) { try { pool.close([u]); } catch (e) {} }
  // nudge the app to re-run its serving subscriptions (connTick) → fresh, authenticated sockets
  try { window.dispatchEvent(new CustomEvent('trinity-reconnect')); } catch (e) {}
}
// THE SAME EVENT FIRES ON UNLOCK. The PIN screen (app/identity.jsx) sends 'trinity-identity-lock' after a
// SUCCESSFUL unlock, to make the app re-read its lock state — so this handler must look at the lock rather
// than assume one. Clearing the key unconditionally left a member who had just unlocked signed in on screen
// and unable to send anything until a restart, whenever that event landed after the key had loaded (measured
// 2026-09-30 in a real browser by delaying it; on the phone the key read is slower, which is exactly that
// order). Both senders set TrinityIdentity.locked BEFORE they dispatch: lock() / applyLocked() to true, the
// unlock path to false. So: locked -> forget the key and reconnect; unlocked -> re-derive, as before a34a5bd.
window.addEventListener('trinity-identity-lock', () => {
  const ID = window.TrinityIdentity;
  if (!(ID && ID.locked)) { deriveFromIdentity().catch(() => {}); return; }
  sk = null;
  pub = null;
  window.Fellowship.myPubkey = null;
  reconnectAll();
});

// ── OUTBOX (UX-AUDIT-2026-07-20 E1) ───────────────────────────────────────────────────────────────
// A message that couldn't be sent used to be gone: the composer cleared, the transport logged a warning,
// and nothing appeared. On the intermittent connections this product is built for that is the failure that
// costs the most trust, because nobody reports it — they just stop trusting the app with anything that
// matters.
//
// The event is SIGNED ONCE at compose time and the signed event is what we store. A retry republishes it
// verbatim, so it keeps its original id and created_at: the relay's echo dedupes against the optimistic
// bubble by id for free, and the message keeps the timestamp of when the member actually wrote it, not
// when the signal came back. Persisted, so closing the app doesn't lose it.
const OUTBOX_KEY = 'trinityone.outbox';
const OUTBOX_FAILED_KEY = 'trinityone.outbox.failed';   // gave-up messages, persisted (see below)
const OUTBOX_MAX = 200;            // a bounded queue — see _outboxFull: a NEW send is refused when it is full
// The plaintext of a queued private message, IN MEMORY ONLY, keyed by event id. Never persisted.
// The queued item itself carries only NIP-04 ciphertext (see the note in sendDM), which is right for a phone
// that may be seized — but it means a "waiting to send" bubble would have nothing readable to show, and round
// 6 proved what that looks like: a queued group message rendered as a wall of base64 and stayed that way all
// evening, which a member reads as corruption rather than as waiting. So the words live here for as long as
// the app is open, and die with a reload. A member who reloads sees the bubble still waiting, without its
// text — the message is not lost, and nothing readable was ever written to disk.
const _dmPlain = new Map();
// A DM's STABLE identity is its cid (the rumor id, shared by the kind-4 leg and the 1059 legs). What a screen holds is
// whichever leg rendered first: the rumor id when the wrap won, the kind-4 event id when the kind-4 won. This maps ANY
// of a message's ids to { cid, kind4Id } so reactDM can target the cid and deleteOwnDM can find the kind-4 to retract.
// Filled by sendDM and by every thread/inbox read. In memory only (bounded; oldest dropped).
const _dmIndex = new Map();
function _dmIdxNote(cid, kind4Id) {
  if (!cid) return null;
  const cur = _dmIndex.get(cid) || { cid, kind4Id: null };
  if (kind4Id) cur.kind4Id = kind4Id;
  _dmIndex.set(cid, cur); if (cur.kind4Id) _dmIndex.set(cur.kind4Id, cur);
  if (_dmIndex.size > 6000) { let n = 0; for (const k of _dmIndex.keys()) { _dmIndex.delete(k); if (++n >= 1000) break; } }
  return cur;
}
// DELETED DMs, PERSISTED, keyed by cid (per identity). WHY IT EXISTS: a sender's own SELF-WRAP (kind 1059) lives on the
// relay and cannot be retracted (it is signed by a throwaway key the sender cannot reproduce, so the relay will not
// take a kind-5 against it). Without this, deleting a DM would resurrect it from the self-wrap on the next load.
// Both legs of a message are filtered by this set, on every read path (subscribeThread, subscribeDMs).
const DM_DELETED_KEY = 'trinityone.dm.deleted';
const DM_DELETED_MAX = 3000;
let _dmDeleted = null, _dmDeletedFor = null;
function _dmDeletedSet() {
  if (_dmDeleted && _dmDeletedFor === pub) return _dmDeleted;
  let a = []; try { a = JSON.parse(localStorage.getItem(DM_DELETED_KEY + ':' + pub) || '[]') || []; } catch (e) { a = []; }
  _dmDeleted = new Set(Array.isArray(a) ? a.filter(x => typeof x === 'string') : []); _dmDeletedFor = pub; return _dmDeleted;
}
function _dmDeletedHas() { const s = _dmDeletedSet(); for (const id of arguments) if (id && s.has(id)) return true; return false; }
function _dmDeletedAdd() {
  const s = _dmDeletedSet(); for (const id of arguments) if (id) s.add(id);
  while (s.size > DM_DELETED_MAX) s.delete(s.values().next().value);
  try { localStorage.setItem(DM_DELETED_KEY + ':' + pub, JSON.stringify([...s])); } catch (e) {}
}
let _outbox = [];
let _outboxFailed = [];   // gave up on these — surfaced to the member rather than discarded
const _outboxSubs = new Set();
function _outboxLoad() {
  try { _outbox = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]') || []; } catch (e) { _outbox = []; }
  try { _outboxFailed = JSON.parse(localStorage.getItem(OUTBOX_FAILED_KEY) || '[]') || []; } catch (e) { _outboxFailed = []; }
}
// NOTHING IS SLICED OFF ON SAVE (stress batch 3, 6b, 2026-10-27). This wrote `_outbox.slice(-OUTBOX_MAX)`, so
// past 200 the OLDEST queued messages were dropped from disk with no failed-bin entry and no notice, while the
// in-memory queue went on growing unbounded. The bound is now enforced at the one moment the member can still be
// told — when a new message is QUEUED (_outboxFull) — and the words go back to the composer. The gave-up bin
// lost its `.slice(-50)` / `shift()` for the same reason: it is the place a refused message goes INSTEAD of
// being discarded, so capping it silently discarded the 51st.
// Returns whether the QUEUE reached storage (G2 audit F2): the leaving mark lives only in a queued `leave:` entry,
// so a Leave whose entry could not be saved must say so rather than pretend it survives a restart.
function _outboxSave() {
  let saved = true;
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(_outbox)); } catch (e) { saved = false; }
  // The gave-up bin is persisted too. It was memory-only, so a member's refused message — the whole reason
  // this bin exists instead of a silent discard — was itself silently lost on app close, before they could
  // see it, copy it out, or requeue it.
  try { localStorage.setItem(OUTBOX_FAILED_KEY, JSON.stringify(_outboxFailed)); } catch (e) {}
  for (const fn of [..._outboxSubs]) { try { fn(_outbox); } catch (e) {} }
  return saved;
}
// THIS IDENTITY'S, OR PARKED (G2 audit F3). The queue is not per identity: a restore or a second account on the
// phone inherits it. An entry is signed, so its pubkey says whose it is; the flush sends only the current
// identity's, and everything that reads "is a Leave waiting" asks about the current identity only. Another
// identity's entries stay where they are, unsent, until that identity is back.
// A GIFT-WRAP LEG (o.wrap) is signed by a ONE-TIME random key, so its evt.pubkey says nothing about whose it is — that
// is the point of a wrap. It carries the real `owner` (the identity that composed it) instead. Without this a wrap leg
// was "another identity's, parked" for ever and never sent. Only a wrap leg may be claimed by `owner`; every other
// item is still known by its signature, and another identity's wrap legs (owner !== pub) stay parked exactly as
// another identity's kind-4 does.
function _mine(o) { return !!(o && o.evt && pub && (o.evt.pubkey === pub || (o.wrap === true && o.owner === pub))); }
// Is the queue full for a NEW message? Only the member's own words count: a join, a leave and a profile edit are
// one entry per church (or per person) — each REPLACES the older one of its kind — so they can never pile up,
// and refusing a Leave or a join because chat filled the queue would be the wrong thing to refuse.
// Only THIS identity's entries count (owner 2026-10-27): another identity's parked entries are not this person's queue.
function _outboxFull() {
  let n = 0;
  // A pushtoken is one entry per device and REPLACES the older one of its kind (like a join/leave/profile), so it
  // can never pile up and must not count toward the member's chat-queue limit — nor let a stuck token refuse chat.
  // A gift-wrap leg is the SECOND and THIRD copy of a message whose kind-4 leg is already counted: one message = one entry.
  for (const o of _outbox) if (o && !o.join && !o.leave && !o.profile && !o.pushtoken && !o.wrap && _mine(o)) n++;
  return n >= OUTBOX_MAX;
}
// THE "DIDN'T SEND" BIN IS CAPPED AT 500, VISIBLY (owner 2026-10-27). Nothing is ever evicted from it. From 450 the
// threads show "You have N unsent items — send or discard some"; at 500 a NEW message is refused at the composer,
// the same way a full queue refuses one, so the words go back to the member instead of into a bin that is full.
// (A message already queued that fails later still goes in — it is never dropped — so the bin can pass 500 by at
// most what was queued when it filled.)
const FAILED_MAX = 500, FAILED_WARN = 450;
// Counted: this identity's messages that have a thread to be sent again or discarded from (a group post, a DM).
// A failed join or profile edit has no Discard button anywhere, so counting it toward a cap the member is told to
// clear by discarding would be a limit they cannot act on.
function _failedCount() { let n = 0; for (const o of _outboxFailed) if (_mine(o) && (o.groupId || o.peer)) n++; return n; }
function _failedFull() { return _failedCount() >= FAILED_MAX; }
// Wrap legs are left out (mirrors _outboxFull / _outboxMineMsgCount): this feeds the retry back-off, and a wrap leg the
// relay holds for ever (e.g. a peer with no NIP-42 yet) would otherwise inflate it and slow every OTHER queued item.
function _outboxMineCount() { let n = 0; for (const o of _outbox) if (_mine(o) && !o.wrap) n++; return n; }
// What the member is told is waiting: one per message, so the wrap legs (copies of a message already counted) are left out.
// An EDIT (edit:true) is not a message waiting to send — it rewrites one already sent — so it is not counted here; _outboxFull still counts it toward the queue bound.
function _outboxMineMsgCount() { let n = 0; for (const o of _outbox) if (_mine(o) && !o.wrap && !o.edit) n++; return n; }
// THE CHURCH A QUEUED ITEM BELONGS TO, so its relays are worked out when it is SENT, not when it was queued
// (stress batch 3, 1a/2a/3). A join or leave names it; a group post queued by this build carries `cp`; one queued
// by an older build carries only its frozen `relays`, and its church is read back from the event's first `p` tag
// (publishMessage puts the church tag BEFORE any reply tag) — but only when that is a church this member
// follows, so a reply's author can never be mistaken for a church. A DM belongs to no church ('').
function _itemChurch(o) {
  if (!o) return '';
  if (o.leave) return o.leave;
  if (o.join) return o.join;
  if (o.peer && !o.groupId) return '';
  if (o.cp) return o.cp;
  if (o.groupId && o.evt && Array.isArray(o.evt.tags)) {
    const t = o.evt.tags.find(t => Array.isArray(t) && t[0] === 'p');
    if (t && typeof t[1] === 'string') { try { if (memberChurchPubs().includes(t[1])) return t[1]; } catch (e) {} }
  }
  return '';
}
// ── LEAVING ─────────────────────────────────────────────────────────────────────────────────────────────────
// A Leave is a queued `leave:` entry in the outbox until the tombstone is delivered — THAT is the persisted
// "leaving" mark (no storage key of its own), so an offline Leave survives a restart and nothing re-joins the
// member in between. Once delivered, `_left` keeps the mark for the rest of this launch, for an announce that
// was already on its way. Bound to the identity that signed it (cp + pub). Cleared ONLY by an explicit re-follow
// (clearLeaving, called by followChurch before it announces). Owner decisions 2026-10-27.
const _left = new Set();   // cp|pub -> this identity's tombstone for cp was delivered this launch
function _leavingFor(cp) {
  if (!cp) return false;
  if (pub && _left.has(cp + '|' + pub)) return true;
  return _outbox.some(o => o && o.leave === cp && o.evt && (!pub || o.evt.pubkey === pub));
}
// THE ONE GUARD every membership announce passes through (announceMembership and the outbox's re-send of a
// queued join). See the list of callers at announceMembership.
function _announceBlocked(cp) { return _leavingFor(cp); }
// Take this church's queued join(s) off the queue — a newer join replaces them, a Leave removes them.
function _outboxDropJoins(cp) { const n = _outbox.length; _outbox = _outbox.filter(o => !(o && o.join === cp && _mine(o))); return _outbox.length !== n; }   // this identity's only
// Take this device's queued pushtoken action off the queue. pushtoken:<pub> is ONE replaceable doc, so a newer
// register (or a deregister) is the whole truth — an older queued copy could only ever be refused as "a newer
// version is already stored", or, worse, land AFTER the newer one and undo it. Keyed on the SIGNER (this phone's
// pub), like _mine, so another identity's queued token on a shared device is left alone.
function _outboxDropPushTokens(p) { const n = _outbox.length; _outbox = _outbox.filter(o => !(o && o.pushtoken && o.evt && o.evt.pubkey === p)); return _outbox.length !== n; }
_outboxLoad();

// ── blocked-member detection ─────────────────────────────────────────────────────────────────────────────
// When a relay refuses a publish with "blocked", confirm by reading the church's blocked document.
// If this member's pubkey is on the list, set _amBlocked so the app can show a clear message.
let _amBlocked = false;
let _amBlockedChecking = false;
const _blockedSubs = new Set();
let _blockedCp = '';   // the church (hex) whose blocklist confirmed it — the one the app must drop
function _notifyBlocked() { for (const fn of [..._blockedSubs]) { try { fn(_amBlocked, _blockedCp); } catch (e) {} } }
// RE-FOLLOW-LOOP GUARD. After a CONFIRMED block the app drops the church and returns to "follow a church". With nothing
// remembered, the same identity key could follow it again at once, be refused, be re-confirmed, and bounce between
// onboarding and the block for ever. So the church is kept in a small local map {churchHex: blockedAtMs} under
// trinityone.blockedchurches, and followChurch (app.jsx) refuses a church that is in it. It is NOT a security control
// (the relay is — it refuses a blocked reader everything private) and it survives _forgetChurch, whose sweep only
// removes keys containing the church id. It does NOT expire: it is cleared the moment the member DELIBERATELY
// re-follows the church (manual retry — _forgetBlockedChurch, called from followChurch in app.jsx), so a member
// a church later unblocks is back in with one tap, while a programmatic/automatic re-follow stays refused.
const BLOCKED_CHURCHES_KEY = 'trinityone.blockedchurches';
function _blockedChurchMap() {
  try { const o = JSON.parse(localStorage.getItem(BLOCKED_CHURCHES_KEY) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { return {}; }
}
function _noteBlockedChurch(cp) {
  try { const m = _blockedChurchMap(); m[String(cp).toLowerCase()] = Date.now(); localStorage.setItem(BLOCKED_CHURCHES_KEY, JSON.stringify(m)); } catch (e) {}
}
function _isBlockedChurch(npubOrHex) {
  const cp = toPub(npubOrHex); if (!cp) return false;
  return !!Number(_blockedChurchMap()[String(cp).toLowerCase()] || 0);   // recorded == blocked; no expiry (manual retry clears it)
}
function _forgetBlockedChurch(npubOrHex) {
  const cp = (toPub(npubOrHex) || String(npubOrHex || '')).toLowerCase();
  try { const m = _blockedChurchMap(); delete m[cp]; localStorage.setItem(BLOCKED_CHURCHES_KEY, JSON.stringify(m)); } catch (e) {}
}
async function _checkIfBlocked() {
  if (_amBlocked || _amBlockedChecking || !pub) return;
  _amBlockedChecking = true;
  try {
    const cp = window.Fellowship.churchPub;
    if (!cp) { _amBlockedChecking = false; return; }
    const evs = await pool.querySync(churchRelays(), [{ kinds: [30078], authors: [cp], '#d': ['trinityone/blocked:' + cp] }]);
    let best = null;
    for (const e of (evs || [])) {
      if (e.pubkey !== cp) continue;
      if (((e.tags || []).find(function(t) { return t[0] === 'd'; }) || [])[1] !== 'trinityone/blocked:' + cp) continue;
      if (!best || (e.created_at || 0) > (best.created_at || 0)) best = e;
    }
    if (!best) { _amBlockedChecking = false; return; }
    var o = JSON.parse(best.content || '{}');
    var list = Array.isArray(o.pubkeys) ? o.pubkeys : [];
    var myKey = String(pub || '').toLowerCase();
    if (list.some(function(p) { return String(p || '').toLowerCase() === myKey; })) {
      // ONLY HERE — a church-key-signed list that literally names this member's own key — never on the bare
      // "blocked:" refusal text (other relay messages start that way, e.g. "blocked: please update the app").
      _amBlocked = true;
      _blockedCp = cp;
      _noteBlockedChurch(cp);   // before the notify, so the app cannot re-follow in the same tick
      _notifyBlocked();
    }
  } catch (e) {}
  _amBlockedChecking = false;
}
let _flushing = false;
// A JOIN THAT LANDED IS A FACT, NOT THE ABSENCE OF A QUEUE ENTRY. Device pass 2026-09-06 (AUTH-DIAGNOSIS.md):
// a PIN-locked phone opened a follow link, announceMembership returned before queueing anything (no key),
// and the pending screen — which read "sent" from `!joinQueued && !joinFailed` — told the person their
// request had been sent. Nothing had. An empty queue is what you get when a join landed AND when a join
// was never attempted; the two were indistinguishable, and the screen chose the reassuring one.
//
// So "sent" is recorded POSITIVELY, at the one place it is known: when the relay accepted the announce.
// Keyed by church INSIDE the value, under an id-free key name, deliberately — the locked-boot wipe (the
// community-cache clear, below) removes any trinityone.* key whose NAME carries a church or member id
// (hb:<npub> goes on every lock, which is why hb cannot serve as this evidence on a PIN phone), and the
// value names no more than followedChurches, which is KEPT, already does. The stamp carries the pubkey that sent it, and reads false for any other
// identity on this device — a restore or a fresh identity must not inherit "sent" from the previous one.
const JOINSENT_KEY = 'trinityone.joinsent';   // { [churchPub]: { id, at, pub } }
let _joinSent = {};
function _joinSentLoad() {
  try { _joinSent = JSON.parse(localStorage.getItem(JOINSENT_KEY) || '{}'); } catch (e) { _joinSent = {}; }
  if (!_joinSent || typeof _joinSent !== 'object' || Array.isArray(_joinSent)) _joinSent = {};
}
function _joinSentSave() {
  try { localStorage.setItem(JOINSENT_KEY, JSON.stringify(_joinSent)); } catch (e) {}
  // the screens compute their copy at render; tell the app something it renders from has changed
  try { window.dispatchEvent(new CustomEvent('trinity-join-state')); } catch (e) {}
}
function _markJoinSent(cp, evt) { _joinSent[cp] = { id: evt.id, at: evt.created_at, pub: evt.pubkey }; _joinSentSave(); }
function _clearJoinSent(cp) { if (_joinSent[cp]) { delete _joinSent[cp]; _joinSentSave(); } }
// Has THIS identity's announce for this church been accepted by a relay? No other evidence is admitted:
// the app's 12-hour heartbeat mark (`trinityone.hb:<npub>`) looked usable, but it is keyed by church, not
// by identity, so a restore would inherit "sent" from the previous person — the hole this stamp exists to
// close. A member pending from before this stamp existed reads "not sent yet" until their next announce
// (the heartbeat, or Check again) lands, which is honest and costs one tap.
function _joinSentFor(cp) {
  const s = _joinSent[cp];
  return !!(s && s.pub && pub && s.pub === pub);
}
_joinSentLoad();
// A JOIN ASKED FOR WITH NO KEY IS AN INTENT, NOT AN EVENT — and it does not go in the outbox. The outbox
// holds finalized, signed events; nine readers dereference `o.evt.id`. A locked phone cannot sign, so what it
// can record is only "this person wants to join this church", and that lives here, beside the outbox.
//
// BOUND TO AN IDENTITY AT QUEUE TIME. TrinityIdentity.lockedNpub() answers who this device's locked identity
// is without the PIN (the encrypted blob carries its own owner). The intent records that pubkey as `forPub`,
// and _consumeJoinIntents acts on it ONLY when the key that arrives is that pubkey. Without this, a join
// queued under one identity would be signed by whoever unlocked next — a restore, a re-seat, a fresh
// identity — which is wrong in a way nobody on either end would notice.
//
// Consumed in deriveFromIdentity's keyed branch: the intent calls announceMembership again, which now has a
// key and takes the ordinary queue-first path, so from there on it is a signed outbox entry like any other.
// Id-free key name, like joinsent, for the same reason; the value names the church followedChurches already
// names and the pubkey the locked blob already carries.
const JOININTENT_KEY = 'trinityone.joinintent';   // [{ cp, forPub, at }]
let _joinIntents = [];
function _joinIntentLoad() {
  try { _joinIntents = JSON.parse(localStorage.getItem(JOININTENT_KEY) || '[]'); } catch (e) { _joinIntents = []; }
  if (!Array.isArray(_joinIntents)) _joinIntents = [];
  _joinIntents = _joinIntents.filter(i => i && typeof i.cp === 'string' && typeof i.forPub === 'string');
}
function _joinIntentSave() {
  try { localStorage.setItem(JOININTENT_KEY, JSON.stringify(_joinIntents)); } catch (e) {}
  try { window.dispatchEvent(new CustomEvent('trinity-join-state')); } catch (e) {}
}
// who this device's locked identity is, as hex — '' when there is no locked identity to promise for
function _lockedPubHex() {
  try { const n = window.TrinityIdentity && window.TrinityIdentity.lockedNpub && window.TrinityIdentity.lockedNpub(); return (n && toPub(n)) || ''; } catch (e) { return ''; }
}
function _queueJoinIntent(cp) {
  const forPub = _lockedPubHex();
  if (!forPub) return false;   // no identity on this device can ever sign it: nothing to promise
  if (!_joinIntents.some(i => i.cp === cp && i.forPub === forPub)) { _joinIntents.push({ cp, forPub, at: Math.floor(Date.now() / 1000) }); _joinIntentSave(); }
  return true;
}
function _dropJoinIntent(cp) {
  const n = _joinIntents.length;
  _joinIntents = _joinIntents.filter(i => i.cp !== cp);
  if (_joinIntents.length !== n) _joinIntentSave();
}
// The key has arrived. Act on the intents that were made for THIS identity; refuse — and drop — every other.
// Cleared before acting either way: a refused intent must never be carried forward to the next key.
function _consumeJoinIntents() {
  if (!sk || !pub || !_joinIntents.length) return;
  const mine = _joinIntents.filter(i => i.forPub === pub), theirs = _joinIntents.filter(i => i.forPub !== pub);
  _joinIntents = []; _joinIntentSave();
  for (const i of theirs) {
    try { console.warn('[fellowship] refusing a queued join made for a different identity', i.cp.slice(0, 8), i.forPub.slice(0, 8)); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent('trinity-join-intent-refused', { detail: { cp: i.cp, forPub: i.forPub } })); } catch (e) {}
  }
  for (const i of mine) { try { Promise.resolve(window.Fellowship.announceMembership(i.cp)).catch(() => {}); } catch (e) {} }
}
_joinIntentLoad();
// One attempt at one relay set, bounded in time. Offline publishes do NOT fail fast — a socket that never
// opens leaves Promise.any pending indefinitely — so without this the composer would sit on "sending" for
// minutes and a flush would never finish. Verified on-device in airplane mode.
const PUBLISH_TIMEOUT_MS = 12000;
// nostr-tools RESOLVES rather than rejects when a relay cannot be reached — it fulfils with a STRING like
// "connection failure: connection timed out" (measured: 3ms to a dead port, 3s to a black hole). So the app's
// pattern, `try { await _publishAny(...); return true } catch { return false }`, reported SUCCESS
// with the radio off, at 29 call sites. markSafe told a member they were marked safe and persisted the ack so
// they were never asked again — its own comment calls that the worst failure this feature can have. A care
// request said "your church family knows you asked for help". And the outbox marked the event delivered and
// dropped it, so the one mechanism built for being offline never ran when offline. AUDIT 2026-07-26.
//
// This is a drop-in for `_publishAny(a, b)` that REJECTS unless at least one relay genuinely
// accepted, so every existing try/catch keeps its meaning instead of 29 call sites needing new logic.
const _PUB_FAILED = /^(connection failure|error|blocked|invalid|restricted|rate-limited|auth-required)/i;
// THE RELAY ACTUALLY ANSWERED "NO" — a strict subset of _PUB_FAILED, and the difference decides what a member
// is told. These are NIP-01's OK=false reasons: a box read the event and refused it. `connection failure` is
// deliberately NOT here — the socket never opened, so nobody refused anything and nobody accepted anything.
// Neither is a rejected promise: that is the vendored library giving up waiting, never a relay's verdict.
//
// WHY THIS EXISTS. Measured on the Pixel, 2026-09-11 (F1, reference/DEVICE-VERIFICATION-two-phone-2026-09-11
// .md): writeArrival reported `{ok:false}` TWICE on writes that had SUCCEEDED. _publishAny throws whenever no
// relay acknowledged inside WEDGE_ACK_MS, and every caller flattened that into "failed" — so a slow ack over
// the Funnel, or a socket that closed after the event was already on the wire, read as a refusal. A parent
// would be told their arrival did not send, walk to the desk and say so, while the arrival was sitting on the
// relay and about to appear on the worker's screen. A wrong failure message is worse than no message: it
// sends a person to undo something that already worked.
const _PUB_REFUSED = /^(error|blocked|invalid|restricted|rate-limited|auth-required)/i;
// ── a socket that hears but will not speak ───────────────────────────────────────────────────────────────
// SIMULATION ROUND 6: six phones in a congregation of twenty reached a moment after which nothing they
// published ever arrived, while everything sent TO them kept arriving. Measured on the relay's own store —
// one member's last document landed at 19:45:31 while others' kept storing until 19:56:04. Their messages are
// safe now (they queue), but they still would not have been DELIVERED until the app was restarted, because
// nothing ever hangs up on a socket that has stopped accepting writes: it never fires a close event, so
// relaysHealthy() truthfully reports it live and the whole safety net stays disarmed.
//
// THE SIGNAL IS SILENCE, NOT FAILURE. The first version of this counted every failed send, and that was wrong
// in a way an audit caught the same day: a relay that ANSWERS "rate-limited", "blocked" or "error: storage
// unavailable" is a relay whose uplink demonstrably works — bytes went up and came back. Counting a refusal
// as evidence of a dead pipe meant a relay with a full disk, or a congregation locked out by a config change,
// would have every phone tearing down and rebuilding every subscription every five minutes, on exactly the
// thin pipe this is meant to protect. So the three outcomes are told apart: ACCEPTED and SPOKE both prove the
// uplink and reset the count; only SILENCE — the acknowledgement that never came — counts against a relay.
//
// AND THE OPPOSITE MISTAKE WOULD STILL BE WORSE THAN THE BUG. A church on a genuinely thin pipe must never be
// hung up on for merely being slow. Five fences: an acknowledgement inside WEDGE_ACK_MS counts as success;
// three silences must span at least a minute of real time; ONE recovery every five minutes across the whole
// pool, because the remedy is global even though the evidence is per relay; nothing fires while the page is
// hidden, because a backgrounded WebView defers everything and would manufacture silences out of nothing; and
// a relay the pool does not report as connected is ordinary offline, which the existing beat already handles.
//
// GIVE A SLOW RELAY TIME TO SAY YES. The vendored library waits 4.4s for an acknowledgement and then reports
// failure — but a late OK is not a refusal, and the event has usually been stored by then. The console raised
// this for its own publishes after simulation round 6 showed a vicar a red "Couldn't save" over three groups
// that saved perfectly well; the member app was left at 4.4s, so a church whose relay answers in six seconds
// has EVERY publish recorded as failed, retried from the outbox, and — before this — read as a stalled
// uplink. 11s, deliberately just under PUBLISH_TIMEOUT_MS (12s): the inner timeout must settle first, or the
// outer bound wins the race and no per-relay outcome is ever recorded at all.
const _wedge = new Map();   // normalised relay url -> { silences, firstAt }
const WEDGE_SILENCES = 3, WEDGE_WINDOW_MS = 60000, WEDGE_COOLDOWN_MS = 300000, WEDGE_ACK_MS = 11000;
let _wedgeLastRecovery = 0;   // GLOBAL: reconnectAll() rebuilds every socket, so two relays stalling together
                              // must not trigger two teardowns. The pilot's default set is two addresses to
                              // ONE box, so that is the LIKELIEST stall, not an exotic one.
// The pool keys its connection map by normalizeURL(); the relay list is stored exactly as it was typed,
// scanned or published. `wss://church.example/relay/` therefore misses the map entirely and reads as
// undefined. relaysHealthy() carries a long comment about this exact trap — and the first version of this
// function, twenty lines away, looked the URL up raw and so was SILENTLY DEAD for every church that typed a
// trailing slash or a bare hostname. Ask both ways, exactly as relaysHealthy does.
function _poolSaysConnected(url) {
  try {
    const st = pool.listConnectionStatus();
    if (st.get(url) === true) return true;
    try { return st.get(normalizeURL(url)) === true; } catch (e) { return false; }
  } catch (e) { return false; }
}
function _wedgeKey(url) { try { return normalizeURL(url); } catch (e) { return url; } }
// outcome: 'ok' (relay accepted) | 'spoke' (relay answered, refusing) | 'silent' (no answer came)
function _noteSendResult(url, outcome) {
  const now2 = Date.now();
  const key = _wedgeKey(url);
  let w = _wedge.get(key);
  if (outcome !== 'silent') { if (w) { w.silences = 0; w.firstAt = 0; } return; }
  if (!_poolSaysConnected(url)) return;                                   // not connected = ordinary offline
  try { if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; } catch (e) {}
  if (!w) { w = { silences: 0, firstAt: 0 }; _wedge.set(key, w); }
  if (!w.silences) w.firstAt = now2;
  w.silences += 1;
  if (w.silences < WEDGE_SILENCES || (now2 - w.firstAt) < WEDGE_WINDOW_MS) return;
  if (now2 - _wedgeLastRecovery < WEDGE_COOLDOWN_MS) return;
  _wedgeLastRecovery = now2;
  for (const v of _wedge.values()) { v.silences = 0; v.firstAt = 0; }     // the remedy is global; so is the reset
  // reconnectAll(), not a targeted close: it is the only path that clears the shared-subscription registry,
  // and without that a re-subscriber joins a dead entry and the screen stays frozen — a trap this codebase
  // has already paid for once.
  try { console.warn('[fellowship] uplink stalled on ' + url + ' — reconnecting'); } catch (e) {}
  try { reconnectAll(); } catch (e) {}
}
// SILENCE, as the vendored library reports it: a publish whose acknowledgement never arrived. Everything else
// with a reason attached is the relay talking. `connection failure` is neither — the socket never opened, and
// _poolSaysConnected already declines to treat that as a stall.
const _PUB_SILENT = /(timed out|timeout)/i;
function _classify(r) {
  if (r.status === 'fulfilled') {
    const v = String(r.value == null ? '' : r.value);
    return _PUB_FAILED.test(v) ? (_PUB_SILENT.test(v) ? 'silent' : 'spoke') : 'ok';
  }
  const why = String((r.reason && r.reason.message) || r.reason || '');
  return _PUB_SILENT.test(why) ? 'silent' : 'spoke';
}
// TWO SPELLINGS OF ONE RELAY ARE ONE RELAY. The pool rejects the second with "duplicate url" — a rejection
// with no timeout in it, so _classify reads it as the relay TALKING, and 'spoke' resets the very count the
// real entry just raised. A church whose published relay list carries `…/relay` and `…/relay/` (nothing in
// this app normalises those lists — addRelay appends raw, churchRelays() unions raw strings) would therefore
// have the stall detector permanently blind for exactly the relay it matters for, with nothing to show for
// it. Collapse them here, keeping the first spelling, so each real relay is asked once and judged once.
function _dedupeRelays(list) {
  const seen = new Set(), out = [];
  for (const u of (Array.isArray(list) ? list : [])) {
    const k = _wedgeKey(u);
    if (seen.has(k)) continue;
    seen.add(k); out.push(u);
  }
  return out;
}
function _publishAny(relays, evt) {
  const candidates = _dedupeRelays(relays);
  // THE LAST LINE OF THE GATE (plan C4). Every write in this file goes through here whatever list it was
  // handed, so a future caller that assembles its own list cannot walk round the filter. It runs on the
  // ASSEMBLED list, after whatever guards produced it, and it may legitimately come back empty — at which
  // point this rejects with a message the caller can tell apart from "no relay is configured", rather than
  // opening a socket to a machine nobody could prove.
  const targets = _netRelays(candidates);
  // AN EMPTY PUBLISH SET IS NOT AN EMPTY CHURCH, and the difference is the whole of the honesty half of this
  // item. `candidates` may ALREADY be empty when churchRelays() gated it a layer up, so asking "did I just
  // empty it?" is not the question — the question is whether this device has anywhere it could publish in
  // principle, which is the candidate list, which keeps its never-empty guard. If it does, then something
  // could have been sent and was not, and the caller must be able to say so in its own words.
  if (!targets.length && (candidates.length || churchRelaysRaw().length)) {
    // `unsent` — SEE THE NOTE ON err.refused BELOW. This path opens no socket at all, so it is not "we could
    // not confirm it": it is "it did not leave this phone", and a caller that softens it would tell a worker
    // a child may be registered when the admission gate (rule 10) refused to publish anywhere.
    const e0 = new Error(NO_NETWORK_RELAY + ': none of this church\'s relays could be proved to be ours');
    e0.unsent = true;
    return Promise.reject(e0);
  }
  // …AND LOOK THE RELAY UP THE WAY THE POOL FILES IT. pool.relays is keyed by the normalised address, exactly
  // like the connection map. The first version of this line used the raw one — the same trap fixed twenty
  // lines above, missed here — so for a church that typed `wss://church.example` (which normalises to a
  // trailing slash), or any other natural spelling, the raise never landed: every publish kept the library's
  // 4.4s give-up, a relay answering in six seconds was recorded as silence, and the detector — now working —
  // would hang up on a perfectly healthy relay every five minutes for ever. Worse than the bug it treats.
  try { for (const u of targets) { const r = pool.relays && pool.relays.get(_wedgeKey(u)); if (r && r.publishTimeout < WEDGE_ACK_MS) r.publishTimeout = WEDGE_ACK_MS; } } catch (e) {}
  return Promise.allSettled(pool.publish(targets, evt)).then((rs) => {
    // PER RELAY, NOT PER PUBLISH. pool.publish returns one promise per relay in the order given, and
    // allSettled preserves it. The first version judged the whole set at once, so a church running its own
    // relay alongside the shared fallback had the fallback's success reset the wedged relay's count for ever:
    // everything quietly landed on one relay only, the redundancy was halved, and nothing said so.
    let good = false;
    rs.forEach((r, i) => {
      const out = _classify(r);
      if (out === 'ok') good = true;
      if (targets[i]) { try { _noteSendResult(targets[i], out); } catch (e) {} }
    });
    if (!good) {
      // ⚠ A RELAY THAT SPOKE OUTRANKS ONE THAT COULD NOT BE DIALLED. This took the first FULFILLED value,
      // and nostr-tools resolves an unopenable socket with `connection failure: …` while REJECTING a real
      // `OK:false` — so on any publish set where one address was down, `connection failure` won and the
      // relay's own words were thrown away. Order-independent and ordinary rather than exotic: a church's
      // set is its own relay plus the canonical ones, so one being down is a normal Sunday.
      // WHAT IT COST: the parent's card names the clock only for `auth-required`, which is the one refusal a
      // skewed clock produces — so with a second address down, a member whose phone is measurably out was
      // told "we can't tell why" and sent to the desk over the one cause they could have fixed themselves.
      // Found by the audit of the refusal fix, 2026-09-14.
      const _spoke = (r) => (r.status === 'fulfilled'
        ? String(r.value == null ? '' : r.value)
        : String((r.reason && r.reason.message) || r.reason || ''));
      const _said = (r) => _spoke(r) && !/^connection failure/i.test(_spoke(r));
      const why = (rs.find(_said) ? _spoke(rs.find(_said)) : '')
        || (rs.find(r => r.status === 'fulfilled') || {}).value
        || ((rs.find(r => r.status === 'rejected') || {}).reason || {}).message || 'no relay accepted this';
      const err = new Error(String(why));
      // ADDITIVE, AND DELIBERATELY SO. Every existing caller reads `.message` or ignores the error entirely
      // (33 call sites of _publishAny, 10 of _publishBounded, checked), so attaching a property changes
      // nothing for any of them. A caller that wants to tell "the relay said no" from "nobody answered" can
      // now ask, instead of guessing from a string that was never designed to be parsed.
      //
      // `refused` IS TRUE ONLY IF SOME BOX READ THIS EVENT AND SAID NO — a settled answer, worth telling a
      // member about. False means we do not know: every relay timed out, closed, or was never reached, and
      // THE EVENT MAY WELL HAVE LANDED. On the pilot's own default of two addresses to one box, the mixed
      // case is ordinary rather than exotic, so this asks "did ANY relay refuse", never "what did the first
      // one say" — the trap the old single `why` string fell into.
      // ⚠ THIS READ THE WRONG HALF OF THE RESULT AND WAS DEAD FOR EVERY REAL REFUSAL. Audit, 2026-09-14.
      // It asked only `status === 'fulfilled'`. nostr-tools settles a publish the other way round:
      //     OK:true  → ep.resolve(reason)          (node_modules/nostr-tools … AbstractRelay, "OK" case)
      //     OK:false → ep.reject(new Error(reason))
      // so a relay that READ the event and said no arrives REJECTED, and `refused` was false for every
      // refusal this product can actually produce — `blocked: not a member or not permitted for this group`,
      // `error: relay storage unavailable — nothing was saved`, `invalid: signature failed`, and the
      // rate-limit refusals of the production relay image. The only way to make it fire was OK:TRUE carrying
      // a refusal-shaped reason, which is a protocol contradiction.
      //
      // The consequence was the exact inversion the three writers exist to prevent: a settled refusal was
      // reported as "we couldn't confirm it — it may well have saved", so a child could be waved into a room
      // over a record the relay had explicitly rejected. The file already SAID this, twenty lines down, where
      // isPermanentRefusal is introduced: "nostr-tools surfaces it as a rejection whose message carries that
      // reason". The code here disagreed with that sentence and the sentence was right.
      //
      // WHY NOT isPermanentRefusal: _PERMANENT is /^(blocked|invalid|restricted)/ and answers a different
      // question — "is retrying pointless?". `rate-limited` and `auth-required` are worth retrying and are
      // still a box reading the event and saying no. The screen needs "did anybody settle this", which is
      // _PUB_REFUSED, applied to whichever half of the result actually carries the relay's words.
      const _saidAny = (r) => String(r.status === 'rejected'
        ? ((r.reason && r.reason.message) || r.reason || '')
        : (r.value == null ? '' : r.value));
      // STILL "did ANY relay refuse", never "what did the first one say" — on the pilot's own default of two
      // addresses to one box the mixed case is ordinary. A fulfilled value is checked too: pool.publish
      // resolves connection failures as strings, and `connection failure` is deliberately NOT in this
      // vocabulary, so it cannot be mistaken for an answer.
      err.refused = rs.some(r => _PUB_REFUSED.test(_saidAny(r)));
      if (rs.some(function(r) { return /^blocked/i.test(_saidAny(r)); })) _checkIfBlocked();
      // NOTHING LEFT THE DEVICE. Distinct from `refused` (a box said no) and from neither (nobody answered
      // in time), because all three want different words on a worker's screen.
      //
      // THREE PATHS REACH NO SOCKET, NOT TWO, and the third is by far the commonest: the relay could not be
      // REACHED. `pool.publish` resolves those as the string `connection failure: …` (thrown by ensureRelay,
      // so the socket never opened and nothing was written to any wire), and `connection failure` is
      // deliberately absent from _PUB_REFUSED — so neither flag was set and a children's worker in a hall
      // with no signal was told "we couldn't confirm that reached your church — it may well have." It
      // definitively did not, these three writers have no retry queue, and the register will never show the
      // child. Found by the audit of this fix, 2026-09-14; the first version of it named two paths.
      //
      // ⚠ EVERY TARGET, NOT ANY. With two addresses where one refused to connect and the other simply never
      // answered, the honest answer is still `unconfirmed` — the silent one may well have taken it. `unsent`
      // is only true when NOTHING could have been sent anywhere.
      const _unreachable = (r) => r.status === 'fulfilled' && /^connection failure/i.test(String(r.value == null ? '' : r.value));
      if (!targets.length || (rs.length && rs.every(_unreachable))) err.unsent = true;
      throw err;
    }
    return true;
  });
}
// ── WHAT DO WE TELL THE PERSON HOLDING THE PHONE? ────────────────────────────────────────────────────────
// FOUR outcomes, not two, and the difference between them is a child at a door.
//   ok           the relay acknowledged it — handled by the caller, never reaches here
//   'not-sent'   nothing left this device: no relay could be proved ours, or the list was empty. SETTLED.
//   'refused'    a box read it and said no. SETTLED, and never to be softened — softening it would wave a
//                child into a room over a record the relay explicitly rejected.
//   'unconfirmed' nobody answered inside WEDGE_ACK_MS. NOT a verdict: the event is signed, on the wire, and
//                often lands a moment later. Telling a worker "nothing was written" here is what sent her to
//                check a child in twice. Device finding F1, measured on a Pixel 2026-09-11.
//
// ONE FUNCTION, because there are three sibling writers and the last round of this fix reached only one of
// them — and then the one it reached was wrong in the other direction for a month.
// CALLERS (rule 2, complete, re-grepped 2026-09-16): writeArrival, writeCheckin, releaseCheckin,
// markSafe, `sent()` inside createChildAccount, publishCareRequest and publishCareNeed. The first three
// were the whole list when this was written; bcf1b67 added markSafe and createChildAccount and did not
// update it here, which is the same rule broken on the same shared function it was reaching into. The last
// two joined on 2026-09-16 — a family asking for help was told "check your connection" over a send the
// relay had taken, and tapped Send again. Any new writer that reports an outcome to a member
// should use it — and add itself to this line.
function _pubReason(e) {
  if (e && e.unsent) return 'not-sent';
  if (e && e.refused) return 'refused';
  return 'unconfirmed';
}
// NIP-17 send half. Two wraps (peer + a self-copy so the sender's other devices read their sent messages), ONE
// rumor, each wrap its own fresh key — built once in sendDM and queued as `wrap` legs in the outbox (see _mine). The relay refuses a 1059 from a socket that has not completed NIP-42, and
// lazy auth only fires on a read it withholds — so we OPEN the 1059 inbox subscription (the relay now challenges
// any unauthed REQ naming kind 1059, even on an empty inbox) and wait, BOUNDED, for a relay to accept our AUTH.
// No auth in time => the leg is HELD in the outbox (the flush asks again); the kind-4 already carries the message.
const WRAP_AUTH_WAIT_MS = 4000;
async function _awaitWrapAuth(relays) {
  _needAuth = true;   // the auth signer declines when we think we hold nothing gated; a wrap is a reason to sign in
  const ok = () => relays.some(u => { const st = _relayAuth.get(_relayKey(u)); return !!(st && st.okAt); });
  if (ok()) return true;
  let sub = null;
  try { sub = pool.subscribeMany(relays, [{ kinds: [1059], '#p': [pub], limit: 1 }], { onevent() {}, oneose() {} }); } catch (e) {}
  const t0 = Date.now();
  while (!ok() && Date.now() - t0 < WRAP_AUTH_WAIT_MS) await new Promise(r => setTimeout(r, 100));
  try { sub && sub.close(); } catch (e) {}
  return ok();
}
function _publishBounded(relays, evt) {
  return Promise.race([
    _publishAny(relays, evt),
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), PUBLISH_TIMEOUT_MS)),
  ]);
}
// A relay REFUSING a message is not the same as being unable to reach one, and conflating them is a bug:
// a message the relay will never accept (not a member of that group, blocked, malformed) would otherwise be
// retried forever, every 45 seconds, for the life of the install. Nostr signals refusal as OK=false with a
// reason; nostr-tools surfaces it as a rejection whose message carries that reason. Treat the known refusal
// prefixes as permanent, everything else as "try again later".
// PERMANENT = the relay will never accept this message, so retrying is pointless (not a member, blocked,
// malformed). NOT rate-limited: per NIP-01 that means "retry later" — the canonical TRANSIENT refusal — and
// it is exactly what a reconnect-flush of several queued messages trips. Dropping a member's words because
// the relay asked them to slow down is the wrong call. `error:` is dropped too: it's an unstructured
// catch-all, and an ambiguous error should keep the message (MAX_TRIES is the backstop), not bin it.
const _PERMANENT = /^(blocked|invalid|restricted)/i;
const isPermanentRefusal = (e) => _PERMANENT.test(String((e && e.message) || e || ''));
const isRateLimited = (e) => /^rate-limited/i.test(String((e && e.message) || e || ''));
// A connection-level failure (timeout, no relay reachable) means the message NEVER reached a relay — an
// OUTAGE, not a refusal. It must not count toward the give-up backstop: otherwise a message queued while
// offline is dropped after MAX_TRIES ticks (~37 min at 45s, NOT "a day" as the old comment claimed —
// off by ~40×) even though no relay ever saw it. Only a genuine relay refusal burns a try.
const _CONNECTION = /timeout|network|websocket|failed to (fetch|connect)|connection|econn|enotfound|socket|offline|unreachable/i;
const isConnectionFailure = (e) => _CONNECTION.test(String((e && e.message) || e || ''));
const MAX_TRIES = 50;   // 50 genuine relay REFUSALS (outages don't count) — a backstop so an unanticipated
                        // non-permanent refusal shape isn't retried forever, not a wall-clock limit.
// Try to deliver everything queued. Safe to call often — it no-ops while already running.
// WHERE A QUEUED ITEM IS RETRIED — WORKED OUT NOW, NOT WHEN IT WAS QUEUED. Never the whole candidate list. A DM is
// re-derived from its peer. Anything that belongs to a church (a join, a leave, a group post — see _itemChurch) goes
// to that church's publish set AS IT IS NOW, the same function the live send uses: a group post used to carry the
// set frozen at queue time, so a box the church ADDED while the phone was offline never got it, a box it REMOVED
// still did (an owner-rule break: a church's box receives only that church's traffic), and a box that MOVED got
// the dead address (stress batch 3, 1a/2a/3). A queued profile goes where a live one does. Only an old entry whose
// church cannot be named falls back to its stored list (which _publishAny still re-gates); anything else with no
// list gets the shared pool only.
function _outboxRelays(item) {
  if (item.peer && !item.groupId) return dmSendRelays(item.peer);
  if (item.profile) { try { return profilePublishRelays(); } catch (e) {} }
  const cp = _itemChurch(item);
  if (cp) { try { return publishSetFor(cp); } catch (e) {} }
  if (item.relays && item.relays.length) return item.relays;
  return _netRelays([...CANONICAL_RELAYS]);
}
// THE CHURCH HAS BOXES THIS PHONE HAS NOT PROVED YET. Re-deriving at send time has one new way to go wrong: the
// flush that runs 3s after a socket comes back can run before the gate has proved the church's own box, so
// publishSetFor(cp) is the shared servers alone — the post lands there, is taken off the queue as delivered, and
// the church's box never gets it. So when the church has boxes of its own (persisted) and the set names none of
// them, ask the gate once for this church (as _resendMembershipToNewBoxes does), and if it still has not proved one,
// HOLD the item as an outage: no try burned, still queued. Held for at most HOLD_UNPROVED_S from the first hold —
// a box that never comes back must not keep the member's words off the shared servers for ever; after that it
// goes where a live send would go right now. `asked` is per flush pass, so the gate is asked once per church.
const HOLD_UNPROVED_S = 600;
async function _heldForUnprovedBoxes(item, cp, asked) {
  const persisted = (_churchRelays.get(cp) ? [..._churchRelays.get(cp).keys()] : []).concat(_loadChurchBoxes(cp));
  const own = persisted.filter(u => u && !CANONICAL_RELAYS.includes(u));
  if (!own.length) return false;
  const hasOwn = () => { try { return publishSetFor(cp).some(u => !CANONICAL_RELAYS.includes(u)); } catch (e) { return false; } };
  if (hasOwn()) { if (item.heldSince) delete item.heldSince; return false; }
  if (!asked.has(cp)) { asked.add(cp); try { await _gate.refresh(window.Fellowship.relays || [], cp); } catch (e) {} }
  if (hasOwn()) { if (item.heldSince) delete item.heldSince; return false; }
  const nowS = Math.floor(Date.now() / 1000);
  if (!item.heldSince) { item.heldSince = nowS; _outboxSave(); }
  return nowS - item.heldSince < HOLD_UNPROVED_S;
}
// The tombstone landed: the member has left. Only now does the church go from this phone (owner 2026-10-27: an
// offline Leave keeps the church, marked leaving, until this point — _forgetChurch drops the church's boxes, so
// running it at queue time would have left the queued tombstone nowhere to go but the shared servers).
function _leaveDelivered(cp, evt) {
  if (evt && evt.pubkey) _left.add(cp + '|' + evt.pubkey);
  try { localStorage.removeItem('trinityone.joinedAt:' + cp); } catch (e) {}
  _forgetChurch(cp);
  try { window.dispatchEvent(new CustomEvent('trinity-left', { detail: { cp } })); } catch (e) {}
}
// `only` (optional) limits a pass to the items it accepts — leaveMembership uses it to send one church's queued
// posts ahead of its tombstone. ORDER: every leave goes LAST in the pass, and a church's leave is not attempted
// while any other item of that church is still queued: what the member said before leaving reaches the church
// before the church is told they have gone (owner 2026-10-27).
async function _outboxFlush(only) {
  if (_flushing || !_outbox.length || !sk) return;
  _flushing = true;
  try {
    const pass = [..._outbox].filter(o => o && o.evt && (!only || only(o)));
    const asked = new Set();
    const wrapAuthed = new Map();   // relay set -> did NIP-42 establish this pass (asked once per set)
    // Order: ordinary items, then gift-wrap legs (they wait on auth and must never hold a member's words up), then Leaves last.
    for (const item of [...pass.filter(o => !o.leave && !o.wrap), ...pass.filter(o => o.wrap && !o.leave), ...pass.filter(o => o.leave)]) {
      if (!_outbox.includes(item)) continue;   // taken off the queue since the pass began (a Leave, a re-follow)
      if (!_mine(item)) continue;              // another identity's: parked, never sent under this one (F3)
      // PATH 10 of the leave race: a join queued before the Leave is never re-sent after it.
      if (item.join && _announceBlocked(item.join)) { _outbox = _outbox.filter(o => o !== item); _outboxSave(); continue; }
      const icp = _itemChurch(item);
      if (item.leave && _outbox.some(o => o !== item && !o.leave && _mine(o) && _itemChurch(o) === item.leave)) continue;   // another identity's parked items never hold this Leave
      if (icp && !item.peer && await _heldForUnprovedBoxes(item, icp, asked)) continue;
      if (item.wrap) {
        // The relay refuses a 1059 from a socket that has not completed NIP-42. No auth this pass => HOLD the leg: still
        // queued, no try burned, not marked permanent; the next tick / reconnect flush asks again.
        const rl = _outboxRelays(item), k = rl.join('|');
        if (!wrapAuthed.has(k)) wrapAuthed.set(k, await _awaitWrapAuth(rl));
        if (!wrapAuthed.get(k)) continue;
      }
      try {
        await _publishBounded(_outboxRelays(item), item.evt);
        // ONE OWNER OF A DELIVERY (G2 audit F1). leaveMembership may be sending this same tombstone, and a re-follow
        // may have withdrawn it while it was on the wire. Whoever still finds it queued at delivery takes it off
        // and runs _leaveDelivered; anyone else does nothing.
        const owned = _outbox.some(o => o.evt.id === item.evt.id);
        _outbox = _outbox.filter(o => o.evt.id !== item.evt.id);
        _dmPlain.delete(item.evt.id);   // delivered by RETRY — the first-attempt path clears its own; this one was leaking for the session
        _outboxSave();
        if (item.leave && owned) _leaveDelivered(item.leave, item.evt);
        if (item.join) { const _cp = item.join; setTimeout(() => { const hub = _docsHubs.get(_cp); if (hub && hub.closer) { const c = hub.closer; hub.closer = null; try { c(); } catch {} _docsHubOpen(hub); } }, 500); }
      } catch (e) {
        const errs = (e && e.errors) ? e.errors : [e];               // AggregateError from Promise.any
        const permanent = errs.length && errs.every(isPermanentRefusal);
        // A GATE REFUSAL IS AN OUTAGE TOO. Nothing reached a relay, so it must not count toward MAX_TRIES —
        // otherwise a member whose church relay has not proved itself yet loses their words after ~37 minutes
        // of retries against a set that was empty the whole time.
        // A wrap leg refused for want of auth is the same kind of non-event: nothing was judged, nothing is burned.
        const outage = errs.length && errs.every(e => isConnectionFailure(e) || isNoNetworkRelay(e) || (item.wrap && /^auth-required/i.test(String((e && e.message) || e || ''))));   // never reached a relay → don't burn a try
        const rateLimited = errs.some(isRateLimited);
        if (!outage) item.tries = (item.tries || 0) + 1;
        item.lastTry = Math.floor(Date.now() / 1000);
        item.lastError = String((errs[0] && errs[0].message) || '').slice(0, 120);
        if (permanent && !item.wrap && errs.some(function(e) { return /^blocked/i.test(String((e && e.message) || '')); })) _checkIfBlocked();
        if (permanent || item.tries >= MAX_TRIES) {
          item.failed = true; item.permanent = !!permanent;
          _outbox = _outbox.filter(o => o.evt.id !== item.evt.id);
          if (item.wrap) {
            // A GIFT-WRAP LEG GIVES UP SILENTLY. It is a second copy of words the kind-4 leg already carries (and
            // that leg has its own delivery, retry and "didn't send" handling), so a refused wrap is neither a
            // message to copy out nor an error to show: it is dropped, and nothing about the message changes.
          } else if (item.leave) {
            // A REFUSED LEAVE is not a message to copy out: it has no thread to show in. The leaving mark goes
            // with it (the mark IS the queued entry), the church stays, and the app says so.
            try { window.dispatchEvent(new CustomEvent('trinity-leave-refused', { detail: { cp: item.leave } })); } catch (x) {}
          } else {
            // Give up, but do NOT silently bin the member's words — mark it so the thread can show it was
            // refused and offer to discard or copy it out.
            _outboxFailed.push(item);
          }
        }
        _outboxSave();
        // The relay said "slow down". Bursting the rest of the queue would just trip it again and burn a
        // try on every remaining item. Stop this pass and let the 45s tick resume it, spaced out.
        if (rateLimited) break;
      }
      // Gentle pacing between sends so a reconnect-flush of several queued messages doesn't itself burst
      // into the rate limit above.
      if (_outbox.length > 1) await new Promise(r => setTimeout(r, 150));
    }
  } finally { _flushing = false; }
}
if (typeof window !== 'undefined') {
  // …and when a socket comes BACK, which after a stall is the moment everything queued can finally go. Delayed
  // so the new connection has authenticated first; _flushing serialises it against the tick.
  window.addEventListener('trinity-relay-returned', () => { setTimeout(() => { _outboxFlush(); }, 3000); });
  window.addEventListener('online', () => { _outboxFlush(); });   // NB: navigator.onLine lies on native, but the EVENT still fires on a real transition
  window.addEventListener('trinity-relay-returned', () => { setTimeout(_retryInvitePending, 5000); });
  window.addEventListener('online', () => { setTimeout(_retryInvitePending, 3000); });
  window.addEventListener('focus', () => { setTimeout(_retryInvitePending, 2000); });
  // Backoff (audit 2026-07-24): this fired every 45s forever. A member in a low-coverage area with a queued
  // message woke the radio every 45 seconds for hours — continuous battery drain for exactly the audience least
  // able to charge. Back off on repeated failure (45s → 15min cap) and reset the moment anything succeeds or the
  // device comes back online / to the foreground (those listeners already exist above).
  let _obFails = 0, _obTimer = null;
  const _obDelay = () => Math.min(900000, 45000 * Math.pow(2, Math.min(_obFails, 5)));
  window.__trinityOutboxOk = () => { _obFails = 0; };
  const _obTick = async () => {
    const before = _outboxMineCount();   // this identity's: another's parked entries never drain, and must not hold the back-off up
    try { await _outboxFlush(); } catch (e) {}
    const after = _outboxMineCount();
    if (after > 0 && after >= before) _obFails++; else _obFails = 0;   // nothing drained → back off
    _obTimer = setTimeout(_obTick, _obDelay());
  };
  _obTimer = setTimeout(_obTick, 45000);
}

// ════════ THE PARENT'S OWN CHILDREN, KEPT ON THE PARENT'S OWN PHONE ═══════════════════════════════════════
// §3b of reference/PLAN-CHECKIN-NO-TYPING-2026-09-11.md, the ACCEPTED design. The insight that collapses the
// whole feature: if the QR carries the children's names OPTICALLY, the names never travel through the relay
// at all. So there is no `checkinkids:` document, no session keypair, no envelope change, NO NEW RELAY GATE
// and no new sealing. One screen on each side, and everything below this line is local to one phone.
//
// ⚠ KEYED BY CHURCH **AND MEMBER**, NEVER BY PHONE. Exactly the shape SG_ASSUME_KEY was fixed into on
// 2026-09-11 (scripts/one-phone-two-members-safeguarding.test.mjs), and for exactly the same reason: one
// phone is not one person. A 12-word restore, a reseat, an adopted steward seed or a phone passed on all put
// a SECOND account on a device that already answered this question — and "Milo and Ivy" is a far worse thing
// to inherit than a cached room list. A member half in the key means the next person starts blank.
//
// ⚠ THIS PARAGRAPH USED TO SAY THE OPPOSITE, AND A PHONE SETTLED IT. It read: a locked boot wipes these
// "ON PURPOSE … the correct outcome and not an oversight: the cost is that a member who PIN-locks re-types
// two names … Recorded here so nobody 'fixes' it by exempting the prefix."
// The premise was wrong about the cost. MEASURED ON A PIXEL, 2026-09-12: a locked boot destroyed a parent's
// children's names INTERMITTENTLY AND PERMANENTLY — not "re-types two names" but "opens the app on Sunday
// morning to an empty card and cannot tell whether they ever entered them". No test could have found it;
// the phone did. `bf25f49` exempted the prefix, which is exactly what this paragraph forbade, and the
// exemption is right.
//
// WHY IT IS RIGHT, AND WHAT WAS ACTUALLY TRADED. The threat this wipe exists for is a SEIZED, LOCKED phone.
// These two keys hold a handful of children's FIRST NAMES, typed by the parent, about their own family —
// which is the one category of data on this device the owner explicitly ruled on (owner, 2026-09-12: "I
// think the names being on the phone is fine. A parent will likely have much more personal information on
// the phone anyway"). Set against that: a parent at a children's door with an empty card and no idea why.
// KEEP_PREFIX in clearCommunityCache is the exemption; scripts/locked-boot-wipe.test.mjs pins it.
//
// ⚠ AND THE IDENTIFIER RULE STILL APPLIES TO EVERYTHING ELSE. clearCommunityCache takes any `trinityone.*`
// key whose NAME carries a 64-hex pubkey, which both of these do by construction — so they are wiped unless
// something exempts them. Do not read this note as "the wipe is optional"; read it as "these three prefixes,
// and nothing else, were argued for one at a time."
const BRINGKIDS_KEY = 'trinityone.bringkids.';   // + churchPubHex + '|' + memberPubHex -> '1' | '0'
const MYKIDNAMES_KEY = 'trinityone.mykidnames.'; // + churchPubHex + '|' + memberPubHex -> JSON string[]
const ARRIVEDAT_KEY = 'trinityone.arrivedat.';   // + churchPubHex + '|' + memberPubHex -> {session, ok, reason, at}
// A family, not a school register. The cap exists so a malformed or hostile QR cannot hand a screen five
// hundred rows to paint, and it is applied on BOTH sides — when the parent saves and when the worker parses.
const MYKIDS_MAX = 12;
const MYKID_NAME_MAX = 40;

// THE ONE NOTIFICATION, and it never leaves the phone. The parent's settings sheet and the "We're here" card
// on Today are two different React trees reading the same localStorage, so without this a member could tick
// the box and find the card still absent until the next cold start — the silent-blank shape this codebase
// keeps paying for. Same idiom as `trinity-profiles` and `trinity-identity`.
function _kidsChanged() {
  try { window.dispatchEvent(new Event('trinity-mykids')); } catch (e) {}
}
// WHOSE SLOT. Empty when either half is unknown, and every caller treats empty as "cannot attribute" and
// neither reads nor writes — the same rule _sgMine follows, for the same reason.
function _kidSlot(prefix, cp) {
  const me = _mePub();
  return (cp && me) ? prefix + cp + '|' + me : '';
}
// THE ONE NORMALISER, used when the parent saves AND when the worker parses a QR. Two copies would drift and
// the drift would be invisible: the worker would paint something the parent could never have typed.
//
// EVERY ENTRY THAT IS NOT A STRING IS DROPPED, and that is the load-bearing line rather than tidiness. React
// throws on an object rendered as a child, and the app root is the only error boundary above the worker's
// screen — so `c: [{}]` in a photographed QR would blank the WHOLE APP at a children's door. It is refused
// here, quietly, and the worker types the name as she did yesterday.
//
// AND THE OTHER HALF OF THE SAME LINE: EVERY INVISIBLE CHARACTER GOES. Dropping non-strings stops React
// throwing; this stops the confirmation sentence LYING, which is worse because nothing looks wrong.
//   · U+202A-U+202E and U+2066-U+2069 are bidi overrides and isolates, and U+200E/U+200F the marks. A
//     right-to-left override inside a scanned name REORDERS THE DISPLAY of "Milo → Sarah Henderson?" — the
//     single mitigation this whole design rests on — while the string a test reads is unchanged.
//   · C0/C1 controls and U+00AD render as nothing at all.
//   · U+200B is a zero-width SPACE: it lets two names that are pixel-identical on screen be different
//     strings in a safeguarding record, which is exactly how a register stops being a register.
// ⚠ U+200C AND U+200D ARE DELIBERATELY KEPT. The zero-width non-joiner and joiner are ORDINARY LETTERS'
// WORK in Persian, Arabic and the Indic scripts — "می‌روم" needs one — and this product puts the
// persecuted church and the developing world first. Corrupting a real child's name to close a homograph
// trick that the worker's own eyes already guard would be the wrong trade, made against the exact audience
// the rest of this file exists for.
// JS `\s` already covers NBSP, U+2000-200A, U+202F, U+205F, U+3000 and U+FEFF, so the collapse below takes
// those; the class here is only what `\s` does NOT reach.
function _kidNames(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const n = raw.replace(/[\u0000-\u001F\u007F-\u009F\u00AD\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
      .replace(/\s+/g, ' ').trim().slice(0, MYKID_NAME_MAX);
    if (!n) continue;
    if (out.some(x => x.toLowerCase() === n.toLowerCase())) continue;   // "Milo" twice is a slip, not two children
    out.push(n);
    if (out.length >= MYKIDS_MAX) break;
  }
  return out;
}
// WHICH SESSION IS A PARENT ARRIVING AT, RIGHT NOW — computed ON THE PARENT'S OWN PHONE from documents they
// already receive. A session id IS a service id (checkinSessionOf / the console's issuer both say so), and
// every member is already served every `trinityone/service:` — so nothing new is published to make this work.
//
// `lifetimeWindow` is the SAME FUNCTION the console uses to mint the session key and the relay uses to admit
// the arrival. Importing it rather than re-deriving "45 minutes before, three hours after" is what stops the
// parent's button appearing at a minute the relay would refuse.
//
// ⚠ BUT IT IS THE SAME ARITHMETIC ONLY BECAUSE OF SOMETHING THIS FUNCTION DOES NOT READ, and that is worth
// stating rather than leaving as an assumption. This hardcodes DEFAULT_HELPER_LIFETIME and passes NO opts,
// so the two agree exactly as long as the console's `issueCheckinSessionKeys` also mints with the default
// lifetime and no `before`/`after` margins — which its single caller does today. A church that ever gets a
// setting for either would break the agreement here first, and the symptom is the mild one: the button is
// offered for a window the relay has narrowed, the arrival is refused, and the card says so and points at
// the desk. The fix, when that setting exists, is to read the church's stored lifetime here rather than to
// widen this. Nothing about it silently admits anything: the relay is the gate either way.
//
// TWO SERVICES IN ONE DAY: the LATEST-STARTING window that contains `now` wins. Under the `day` lifetime both
// a 09:00 and an 11:00 service run to local midnight, so after 11:00 both windows contain now and a
// first-match would send an 11 o'clock family to the 9 o'clock room.
//
// Returns { session, name, from, until } or null. Null is the ordinary answer on six days out of seven.
function arrivalSessionNow(services, nowSec) {
  const now = Number.isFinite(nowSec) ? Math.floor(nowSec) : Math.floor(Date.now() / 1000);
  let best = null;
  for (const s of (Array.isArray(services) ? services : [])) {
    if (!s || !s.id) continue;
    const w = lifetimeWindow(DEFAULT_HELPER_LIFETIME, s);
    if (!w) continue;                                     // no date we can place -> no window -> no button
    if (now < w.from || w.until == null || now > w.until) continue;
    if (!best || w.from > best.from) best = { session: String(s.id), name: String(s.name || ''), from: w.from, until: w.until };
  }
  return best;
}
// THE QR PAYLOAD. `{ v:1, g:<parentpubhex>, c:[names] }` — NO KEY MATERIAL AND NO SECRET, by construction:
// `g` is a public key and the names are what the worker would otherwise be typing. A photograph of this buys
// what standing behind the parent at the desk already buys.
function buildArrivalQR(myPub, names) {
  if (!/^[0-9a-f]{64}$/.test(String(myPub || ''))) return '';
  const c = _kidNames(names);
  // A SQUARE WITH NO CHILDREN IN IT IS NOT A CHECK-IN CODE. parseArrivalQR refuses an empty `c` at the other
  // end, so building one would only ever put a picture on a parent's screen that the worker's phone reports
  // as "not a check-in code" — a dead end at a door. '' instead, and the screen offers the desk.
  if (!c.length) return '';
  return JSON.stringify({ v: 1, g: String(myPub), c });
}
// …AND READING ONE BACK, WHICH IS THE HOSTILE DIRECTION. Everything this returns came off a camera pointed at
// something a stranger may have made, so this is DEFAULT-DENY and it NEVER THROWS: the worker's screen is a
// leaf under the app root and a throw there is a blank app at a children's door.
//
// ⚠ IT RETURNS NO PARENT NAME AND CANNOT BE MADE TO. `g` is a pubkey the WORKER'S SCREEN then looks up among
// the SIGNED ARRIVALS for her own session; the name she confirms against is rendered from that arrival and
// never from this payload. That one rule is the whole reason a forged or photographed QR is safe, so any
// extra field here — a name, a guardian, a session, a key — is DISCARDED rather than carried through.
function parseArrivalQR(text) {
  if (typeof text !== 'string' || text.length > 4096) return null;   // a camera can hand back a novel
  let o;
  try { o = JSON.parse(text); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (o.v !== 1) return null;                                        // an unknown version is refused, never guessed at
  if (!/^[0-9a-f]{64}$/.test(String(o.g || ''))) return null;
  if (!Array.isArray(o.c)) return null;                              // `c` missing or an object is not "no children"
  const c = _kidNames(o.c);
  if (!c.length) return null;                                        // nothing to fill in is not a match
  return { g: String(o.g), c };                                      // …and NOTHING ELSE off the payload
}

function _forgetChurch(cp) {
  const dHub = _docsHubs.get(cp);
  if (dHub) { if (dHub.closer) { try { dHub.closer(); } catch {} } if (dHub.saveT) clearTimeout(dHub.saveT); _docsHubs.delete(cp); }
  const mHub = _memHubs.get(cp);
  if (mHub) { if (mHub.closer) { try { mHub.closer(); } catch {} } if (mHub.saveT) clearTimeout(mHub.saveT); _memHubs.delete(cp); }
  _nameKeys.delete(cp); _nameKeyTs.delete(cp);
  _churchRoster.delete(cp); _churchRelays.delete(cp); _churchList.delete(cp); _dropChurchBoxes(cp);
  _applying.delete(cp); _relayNetCache.delete(cp);
  // THE BOXES ONLY THIS CHURCH PUT ON THE PHONE GO WITH IT (G3 3.1). adoptChurchNetDocAddresses added them to the
  // shared candidate list and recorded them under this church in trinityone.relays.netdoc; left there, a box
  // nobody on this phone signs any more stayed in every remaining church's read set. Only addresses that have a
  // record are pruned (a hand-added or shared relay has none), and _dropRevokedNetDocRows keeps any that the
  // shared pool, another church's record or any church's invite/kind-10002 box still needs.
  try {
    const rec = JSON.parse(localStorage.getItem('trinityone.relays.netdoc') || '{}') || {};
    if (rec[cp]) {
      const rows = Object.keys((rec[cp] && rec[cp].rows) || {});
      delete rec[cp];
      localStorage.setItem('trinityone.relays.netdoc', JSON.stringify(rec));
      if (rows.length) _dropRevokedNetDocRows(cp, rows, rec);
    }
  } catch (e) {}
  _reseatOld.delete(cp); _reseatAt.delete(cp); _ckMemberKeys.delete(cp);
  _churchVoices.delete(cp);
  delete _carekeys[cp]; delete _carekeyRev[cp]; delete _carekeyTs[cp];
  for (const k of _sealedNames.keys()) { if (k.startsWith(cp + '|')) _sealedNames.delete(k); }
  for (const k of _sealedMine.keys()) { if (k.startsWith(cp + '|')) _sealedMine.delete(k); }
  for (const k of Object.keys(_gkeys)) { if (k.startsWith(cp + '|')) { delete _gkeys[k]; delete _gkeyTs[k]; } }
  const KEEP_PREFIX = ['trinityone.bringkids.', 'trinityone.mykidnames.', 'trinityone.arrivedat.'];
  try {
    const npub = npubEncode(cp);
    const kill = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('trinityone.')) continue;
      if (KEEP_PREFIX.some(p => k.startsWith(p))) continue;
      if (k.includes(cp) || k.includes(npub)) kill.push(k);
    }
    kill.forEach(k => { try { localStorage.removeItem(k); } catch {} });
  } catch (e) {}
}

// ── invite-pending: retry unreachable relays from an invite ────────────────────────────────────────────────
const _INVITE_PENDING_KEY = 'trinityone.invitepending';
const _INVITE_PENDING_EXPIRY = 7 * 24 * 60 * 60 * 1000;
const _INVITE_PENDING_MIN_GAP = 60 * 1000;
function _getInvitePending() { try { return JSON.parse(localStorage.getItem(_INVITE_PENDING_KEY) || '[]'); } catch { return []; } }
function _storeInvitePending(cp, url) {
  const list = _getInvitePending().filter(p => !(p.cp === cp && p.url === url));
  list.push({ cp, url, firstAt: Date.now(), lastTry: Date.now() });
  try { localStorage.setItem(_INVITE_PENDING_KEY, JSON.stringify(list)); } catch {}
}
function _clearInvitePending(cp, url) {
  const list = _getInvitePending().filter(p => !(p.cp === cp && p.url === url));
  try { if (list.length) localStorage.setItem(_INVITE_PENDING_KEY, JSON.stringify(list)); else localStorage.removeItem(_INVITE_PENDING_KEY); } catch {}
}
let _retryPendingRunning = false;
async function _retryInvitePending() {
  if (_retryPendingRunning) return;
  _retryPendingRunning = true;
  try {
    const list = _getInvitePending();
    if (!list.length) return;
    const now = Date.now();
    const kept = [];
    for (const p of list) {
      if (now - p.firstAt > _INVITE_PENDING_EXPIRY) continue;
      if (now - (p.lastTry || 0) < _INVITE_PENDING_MIN_GAP) { kept.push(p); continue; }
      let ok = false;
      try { ok = await isNetworkRelay(p.cp, p.url); } catch { ok = false; }
      if (ok) {
        if (!(window.Fellowship.relays || []).includes(p.url)) window.Fellowship.setRelays([...(window.Fellowship.relays || []), p.url]);
        // The candidate set just grew (a follower on a flaky link): read the church's relay-net document again, fresh.
        try { const _p = adoptChurchNetDocAddresses(p.cp, { again: true }); if (_p && _p.catch) _p.catch(() => {}); } catch (e) {}
        try { window.dispatchEvent(new CustomEvent('trinity-relay-returned', { detail: { url: p.url } })); } catch {}
      } else { p.lastTry = now; kept.push(p); }
    }
    try { if (kept.length) localStorage.setItem(_INVITE_PENDING_KEY, JSON.stringify(kept)); else localStorage.removeItem(_INVITE_PENDING_KEY); } catch {}
  } finally { _retryPendingRunning = false; }
}

window.Fellowship = {
  relays: loadRelays(),
  // What the relay said about OUR proof, and how far this device's clock is from the relay's. A screen that
  // would otherwise tell a member they are "waiting to be let in" can ask instead whether we were ever able
  // to check. See authState(); measureRelaySkew() is best-effort and returns 0 when it cannot tell.
  authState, measureRelaySkew, clockLooksWrong,
  // Force fresh, authenticated sockets. Already used on the keyless->keyed transition; exposed because it is
  // ALSO the only way out of a refused AUTH — nostr-tools caches relay.authPromise, so nothing re-signs on a
  // socket that has already been refused, and correcting the clock alone changes nothing.
  reconnectAll,
  // C2. Proof of possession for a relay's advertised identity key — see src/relay-identity.src.js.
  // CONSUMED BY THE C4 GATE, which is what makes it more than a diagnostic: the gate proves every candidate
  // address through this before that address can receive anything. Still exposed so a device session can ask
  // a real relay the question by hand. `relayPub` from /status or NIP-11 remains an unproven claim; this is
  // the provable form.
  verifyRelayIdentity,
  // C3. "Is this relay one of ours?" — the C2 proof, which is what admits it. The canonical pin, the app's
  // own serving origin and this church's signed trinityone/relay-net document are still computed and still
  // reported as `root`, but they are diagnostics now, not a second gate (RELAY-ADMISSION.md, 2026-09-02). C4
  // consumes it: the answer, cached, IS the publish set — see _netRelays and the gate above.
  isNetworkRelay,
  // The church's own membership entries, [{pubkey, alwaysOn, url}]. Exposed for the same reason: so a device
  // session can read what the church actually signed, rather than inferring it from behaviour.
  churchRelayNet,
  // The GATED relay set (candidates minus anything that has not proved it runs our software). Exposed so the
  // separate mydata bundle can publish over the proved set instead of the raw `relays` list (rule 10).
  churchRelays,
  // Same gate, church's OWN configured list only (no shipped canonical addresses). Used by the mydata bundle.
  churchOwnProvedRelays,
  // A2. What has silently failed this session, newest last, capped at 50. A phone has no console, so without
  // this a swallowed throw leaves no trace anywhere a device session can reach — which is why "the feature
  // returns empty" has repeatedly been indistinguishable from "this church has nothing yet".
  recentFailures: () => _FAILURES.slice(),
  amBlocked() { return _amBlocked; },
  subscribeAmBlocked(fn) { _blockedSubs.add(fn); fn(_amBlocked, _blockedCp); return function() { _blockedSubs.delete(fn); }; },
  // The app calls this once it has dropped the church and shown "follow a church", so the NEXT church can be checked.
  ackAmBlocked() { _amBlocked = false; _blockedCp = ''; _notifyBlocked(); },
  isBlockedChurch(npubOrHex) { return _isBlockedChurch(npubOrHex); },
  // Is this author the ACTIVE church's own key, or a steward on its church-key-signed roster? The chat screen asks
  // before drawing a card type only the church may post (a finance statement), so a member cannot dress a message
  // up as an official statement. Read-only; grants nothing.
  isChurchVoice(pubkey) {
    const cp = window.Fellowship.churchPub;
    if (!pubkey || !cp) return false;
    return pubkey === cp || !!(_churchRoster.get(cp) && _churchRoster.get(cp).has(pubkey));
  },
  forgetBlockedChurch(npubOrHex) { return _forgetBlockedChurch(npubOrHex); },
  refetchChurchDocs,   // force church-doc hubs to re-fetch on app resume (updates without a full restart)
  CANONICAL_RELAY,
  CANONICAL_RELAYS,
  toPub,   // validate/normalise an npub-or-hex → 64-hex (or null on a bad bech32 checksum); used by the UI to reject a mistyped church code
  // The member app's 90s reconnect tick only re-subscribes when this is FALSE — so a healthy socket never
  // triggers the full re-REQ storm (perf #2). Mirrors the steward console.
  // "Is there a live socket?" — and it has to MEAN that. The first version asked the opposite question ("is any
  // relay explicitly reported as down?") and answered `true` for a relay that had never been dialled at all,
  // because pool.listConnectionStatus() only contains relays it has opened, so `st.get(url)` was `undefined`.
  // It also returned `true` on exception. Every caller reads it as "we're connected, go ahead", so on a phone
  // with no connection whatsoever it green-lit the restore-recovery loop (AUDIT-2026-07-26 CRITICAL 4) and
  // suppressed the 90s reconnect beat — the two places that exist to recover exactly that state.
  // Now: at least one of the relays we want must actually be connected.
  relaysHealthy() {
    try {
      const st = pool.listConnectionStatus();
      const want = churchRelays();
      // C4: AN EMPTY PUBLISH SET IS NOT HEALTH. `want` is now the gated set, and answering `true` for an
      // empty one would be the exact shape recorded in memory:chat-subs-die-on-reconnect — a healthy answer
      // is what DISABLES the 90-second safety net, so a church whose relays have not proved themselves would
      // sit quietly forever with nothing recovering it. No candidates at all is still nothing to be
      // unhealthy about (a member who has not joined a church yet); candidates with none proved is not.
      if (!want.length) return !churchRelaysRaw().length;
      // COMPARE NORMALISED URLS. The pool keys this map by normalizeURL(), which strips a trailing slash,
      // collapses a doubled slash and lowercases the scheme; the relay list is stored exactly as it was
      // typed, scanned or published. So `wss://church.example/relay/` — a perfectly ordinary thing for
      // someone to enter, and reachable from the QR path, the relay directory and the "add a relay" box —
      // missed the map entirely and read as `undefined`, i.e. not connected.
      //
      // That was harmless while nothing important asked. Then relayReady() started answering from this, and
      // it became a PERMANENT "Can't reach your church" over a live socket, on precisely the self-hosted and
      // LAN-only churches that type their own relay in — plus a full re-subscribe storm every 90 seconds,
      // for ever, because the reconnect tick reads the same answer. The bug this branch set out to fix,
      // reintroduced from the other side.
      for (const url of want) {
        if (st.get(url) === true) return true;                        // one live socket is enough to work
        try { if (st.get(normalizeURL(url)) === true) return true; } catch (e) {}
      }
      return false;
    } catch (e) { return false; }
  },

  myPubkey: null,
  myProfile: null,
  churchPub: null,        // hex pubkey of the active church; messages are tagged ['p', churchPub]
  ready: null,
  // IS THE CHURCH REACHABLE RIGHT NOW?
  //
  // The comment that used to sit here said _relayAuthedAt is "reset to 0 on every disconnect", and that was
  // simply not true: it is set once when the relay proves who we are, and the ONLY thing that clears it is
  // reconnectAll() on a PIN unlock. So after one successful authentication this answered "reachable" for the
  // rest of the page's life. Confirmed on a real phone (2026-08-12): with wifi AND mobile data switched off,
  // an empty room still invited the member to "Say hello". The wrong comment is most of why it went unnoticed
  // — it described the behaviour the name promises rather than the behaviour the code has.
  //
  // "Ever authenticated" is still the right question for the correctness gates that read _relayAuthedAt
  // directly (an empty answer from an unauthenticated relay must never be mistaken for "the church has none"),
  // so those are deliberately left alone. This one is the UI's question, which is a different question, and it
  // needs BOTH: we have proved who we are, AND there is a socket alive to prove it to. relaysHealthy() already
  // answers the second half properly — it was hardened for exactly this class of lie (AUDIT-2026-07-26).
  relayReady() { return !!_relayAuthedAt && window.Fellowship.relaysHealthy(); },
  // WHAT WILL ACTUALLY HAPPEN TO MY NEXT MESSAGE IN THIS ROOM — the one question the encryption label should
  // be answering, and did not. The label read the room's `encrypted` setting, which is what the STEWARD asked
  // for; whether a message is really sealed depends on whether THIS member holds the room's key. Those came
  // apart in exactly the direction that matters: "End-to-end encrypted" over a message about to be sent in
  // clear. Both now read this, so the label cannot promise what the send will not do.
  //   'sealed'  — a key is held; the next message is encrypted (whatever the room's setting says)
  //   'nokey'   — the room is meant to be encrypted and this member has no key; sending is refused
  //   'clear'   — an ordinary church room: the relay can read it
  groupEncState(groupId) {
    try {
      const gkey = (_gkeys[_gkKey(window.Fellowship.churchPub, groupId)] || [])[0];
      if (gkey) return 'sealed';
      const gdoc = _groupDoc(groupId);
      return (gdoc && gdoc.encrypted) ? 'nokey' : 'clear';
    } catch (e) { return 'clear'; }
  },
  profile,
  displayFor,
  // http(s) base of the church's gateway (derived from its relay) — for the /feed video proxy
  gatewayBase() {
    const r = (window.Fellowship.relays || [])[0] || '';
    try { const u = new URL(r); return (u.protocol === 'wss:' ? 'https:' : 'http:') + '//' + u.host; } catch { return ''; }
  },
  // Phase 5 Tier 2: this church's SELF-HOSTED media items (sermons) — church-signed docs referencing a
  // content-addressed blob by sha256 + host(s). Read via the church's OWN relays (Phase 4-aware).
  // Shared: Watch and Extras both want this list — one REQ, one download, both screens fed. See _shared().
  subscribeSermons(churchNpub, onSermons) {
    const cp0 = toPub(churchNpub); if (!cp0) { onSermons([]); return () => {}; }
    return _shared('sermons|' + cp0, (emit) => window.Fellowship._openSermons(cp0, emit))(onSermons);
  },
  // OPTION A, PHASE 2 (2026-09-25): widened from `authors:[cp]` + an in-handler `e.pubkey !== cp` refusal to
  // the SAME shape as subscribeChurchGroups/subscribeChurchCategories (further DOWN this file, ~1,400 lines
  // below — NOT "just above", which is what this said until 2026-09-25) — the shared church-docs
  // hub (`_onChurchDocs`, filters `authors:[cp]` OR `'#church':[cp]`), one version per author
  // (`versions`/`_absorbById`/`_forgetById`, src/church-doc-store.src.js) and `_churchVoice` deciding which
  // author's copy of a given sermon id is ever shown. `_churchVoice` is fail-CLOSED on an unknown roster: a
  // steward-authored sermon does not render until the hub has actually absorbed this church's `stewards:`
  // roster (`_absorbRoster`, which every hub with ANY handler open receives automatically, since it shares
  // the same `authors:[cp]` filter) — a sermon rendered before that is a sermon rendered on no authority at
  // all (`cached-paints-before-authority-arrives`). `onroster()` re-derives every winner the moment the
  // roster changes, so a revoked steward's sermon stops being the one shown (promoting the church's own
  // copy, if there is one) without waiting for a new event.
  //
  // ONE FIELD WAS DOING TWO JOBS, AND `contentTs` IS THE SECOND ONE (2026-09-25, later the same day). The
  // note here used to end "re-saving a sermon's title now moves it back to the top of the list, which it did
  // not before … every OTHER content type here already works this way", and treated that as a cosmetic
  // side effect. It is not, because a sermon is the one content type that carries a date a PERSON chose:
  //   · `ts` is the STORE's ordering key. It must stay the event's `created_at` — `_pickWinner`,
  //     `_absorbById` and `_forgetById` (src/church-doc-store.src.js) compare it to decide which of two
  //     authors' copies is shown and whether a tombstone is newer than the edit it withdraws. Back-date it
  //     and a forward-dated copy beats the church's own, and a stale tombstone un-deletes a sermon.
  //   · `contentTs` is WHEN IT WAS PREACHED — the `ts` the console wrote into the document's own content.
  //     That is what the screens show and order by.
  // MEASURED before this fix, driving the shipped bundles against a real relay: a sermon published on 31 Jul
  // and retitled on 25 Sep was read back by a member's app as 25 Sep, in the Watch & Listen row, the video
  // player header and the Listen tab's episode date, and it jumped above a sermon preached seven weeks later.
  // The relay's copy of the ORIGINAL date survives one edit and is destroyed by the second (the console
  // spreads the row it is showing back into publishSermon, and by then that row's `ts` is edit 1's clock).
  // It falls back to `created_at` so a document with no `ts` of its own reads exactly as it did before.
  _openSermons(churchNpub, onSermons) {
    const cp = toPub(churchNpub); if (!cp) { onSermons([]); return () => {}; }
    const byId = new Map();
    const versions = new Map();   // id -> Map(author -> their copy); see src/church-doc-store.src.js
    const _trust = (rec) => _churchVoice(cp, rec);   // the church key, or a steward still on its signed roster
    let eosed = false;   // sticky: hold last-known until the relay's EOSE — don't blank on a transient/roster-lagged empty
    // A TOMBSTONE THAT ARRIVES BEFORE THE ROSTER IS HELD, NOT DROPPED — AND HELD INERT. (M3, 2026-09-26.)
    // The delete branch below is `if (trusted) forget(); return;`, so a withdrawal signed by a steward this
    // phone has not yet been able to confirm was thrown away and never revisited: `onroster()` re-reduces
    // the versions it HOLDS (`_reduceAll`), and a discarded tombstone is not one of them. Measured against
    // the shipped bundle, driving `_openSermons` through the member harness:
    //     roster → sermon → delete                     = cleared         (the order that worked)
    //     church's sermon → steward's delete → roster   = STILL ON SCREEN
    //     steward's sermon → delete → roster            = BACK on screen once the roster vouched for her
    // Both failing orders clear themselves on the next app start — `_docsHub()` absorbs the roster out of the
    // persisted buffer BEFORE any handler registers, so the replay sees the delete with authority in hand —
    // which is why this reads as "a sermon the church removed hung around until I closed the app".
    //
    // WHAT IS REMEMBERED IS A NOTE, NOT A WITHDRAWAL, and that distinction is the whole safety of it. The
    // note lives here, in a Map of its own, and is never handed to the store: `_pickWinner`,
    // `_reduceVersions`, `_absorbById` and `_forgetById` cannot see it, so it hides nothing, outranks
    // nothing and cannot be mistaken for a `_tomb` record. A stranger — a plain member, or somebody from
    // another church — therefore cannot suppress a sermon by getting a delete in first, not even for the
    // instant before the roster lands (`cached-paints-before-authority-arrives`, in the direction that
    // HIDES a church's content). Nothing is hidden until the church's signed roster has vouched for the
    // author, and if the roster never arrives — offline, unauthenticated — nothing is hidden at all.
    //
    // ONLY WHILE THE ROSTER IS UNKNOWN, and the roster gets exactly one chance to answer. Once
    // `_churchRoster` holds an entry for this church the question has been decided and a refusal is final:
    // notes are cleared on the first `onroster()` whether they were honoured or not, so a person the church
    // adds as a steward LATER, for unrelated reasons, does not thereby acquire the authority to have
    // deleted something back when they had none. A church's own `for: '*'` (4a9141c) never comes through
    // here at all — `_churchVoice` trusts `by === cp` with no roster — so that withdrawal is unchanged.
    //
    // Capped, because the only thing that can reach this path is a relay serving deletes we would refuse:
    // past the cap we simply stop taking notes, which is today's behaviour and leaves the sermon VISIBLE.
    // In-memory, closure-local, nothing serialises it — it dies with the subscription.
    const pending = new Map();   // id + '|' + author -> an unvouched delete, waiting for the roster to rule on it
    const PEND_CAP = 500;
    // SORTED BY THE PREACHING DATE, NOT THE EVENT TIME — see `contentTs` above. Editing a title must not
    // move a sermon; a list of sermons is in the order they were given.
    const emit = _coalesce(() => { const v = [...byId.values()].filter(s => _churchVoice(cp, s)); if (!eosed && !v.length) return; onSermons(v.sort((a, b) => (b.contentTs || 0) - (a.contentTs || 0))); });
    return _onChurchDocs(cp, {
      emit,   // so the hub can cancel a queued emit when this handler tears down
      want: [SERMON_D],   // replay only this slice of the hub (see _hubBufSet)
      onevent(e, d) {
        if (!d.startsWith(SERMON_D)) return;
        const id = d.slice(SERMON_D.length);
        // A DELETE IS A WRITE, honoured only from an author who could have written the doc — see the same
        // note on subscribeChurchGroups above; identical shape, identical reason (AUDIT-2026-07-24).
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) {
          if (_churchVoice(cp, { _by: e.pubkey })) { _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: cp, targets: _tombstoneTargets(e) }); emit(); return; }
          // Unvouched. If the roster is simply not here yet, take a note (see `pending` above); if it IS
          // here, it has already said no and there is nothing to wait for.
          if (!_churchRoster.has(cp) && pending.size < PEND_CAP) pending.set(id + '|' + e.pubkey, { id, by: e.pubkey, ts: e.created_at, targets: _tombstoneTargets(e) });
          return;
        }
        try { const s = JSON.parse(e.content); if (s && s.sha256) { _absorbById(versions, byId, id, { ...s, id, at: e.created_at, ts: e.created_at, contentTs: Number(s.ts) || e.created_at, _by: e.pubkey }, _trust); emit(); } } catch {}
      },
      // a revocation must promote the church's copy, not just hide theirs — and the roster rules, once, on
      // every delete that arrived before it (M3). Honoured or refused, the note goes either way.
      // The `_churchVoice` below is defence in depth and is meant to stay: MEASURED (sabotage row S3,
      // 2026-09-26) that removing it alone changes nothing a screen can see, because `_forgetById` asks the
      // same question again — an unvouched author's delete binds only their own copy, and a copy of theirs
      // can never be the one on show. It is the gate every other delete in this file goes through, so a
      // reader arriving here does not have to reconstruct that argument to know this is safe.
      //
      // ...AND ONLY WHEN IT REALLY IS THE ROSTER. `onroster()` CURRENTLY MEANS TWO DIFFERENT EVENTS, and
      // that is the whole of this bug. `_docsHubOpen` fires this same fan-out from two branches: the one
      // that absorbs the church-signed `stewards:` document (`_absorbRoster`, which sets `_churchRoster`
      // first), and the one that ingests the church CARE KEY (`d === CAREKEY_D + cp`), which sets nothing.
      // The notes above are cleared unconditionally and get exactly one chance, so a care key arriving
      // between a tombstone and the roster consumed that chance and the delete was thrown away — putting
      // back, on an entirely ordinary path, the bug `5ff5819` had just fixed. MEASURED on the shipped
      // bundle, driving `_openSermons`, every callback shown:
      //     church sermon → steward delete → roster                  [["Sunday"],[]]            cleared
      //     church sermon → steward delete → CARE KEY → roster       [["Sunday"],["Sunday"]]    STILL LISTED
      //     steward sermon → her own delete → CARE KEY → roster      [[],["Sunday"]]            BACK on screen
      // Both relay orderings are ordinary: the two documents are church-signed, share the hub's filters and
      // arrive in whatever order a multi-relay pool produces.
      //
      // The guard is the roster's own arrival, not a flag: until `_churchRoster` holds an entry for this
      // church nothing has ruled on anything, so there is nothing to consume. The safeguarding direction is
      // unchanged and measured — a stranger's early delete still hides nothing, before or after the roster.
      // Skipping `_reduceAll`/`emit()` on the care-key path is deliberate and harmless: sermons are not
      // sealed under the care key, and `_reduceAll` with an unchanged roster is a no-op.
      //
      // THE FOLLOW-UP IS TO RENAME THE OTHER ONE. One callback meaning two events is how this happened and
      // is how it will happen again; the care-key fan-out wants its own hook so `onroster()` can mean the
      // roster and nothing else. Deliberately NOT done here — it reaches every `onroster()` in this file
      // plus `subscribeCareNeeds`, whose care-key replay exists for a measured reason of its own.
      onroster() { if (!_churchRoster.has(cp)) return; for (const p of pending.values()) if (_churchVoice(cp, { _by: p.by })) _forgetById(versions, byId, p.id, p.by, p.ts, _trust, { churchPub: cp, targets: p.targets }); pending.clear(); _reduceAll(versions, byId, _trust); emit(); },
      // EOSE ALWAYS EMITS HERE, EVEN EMPTY — and that is the one place this reader must NOT copy
      // subscribeChurchGroups/subscribeChurchCategories, which guard the same line with `if (byId.size)`.
      // Two differences make the guard wrong here, both measured 2026-09-25:
      //   1. THE CALLER GATES A WHOLE TAB ON THE FIRST CALLBACK. app/screens-watch.jsx holds `sermonsReady`
      //      false until onSermons fires (U8: tell "still loading" apart from "genuinely none"), and renders
      //      the channel feed behind the same gate. Never calling back leaves Watch & Listen spinning, then
      //      claiming "Can't reach {church} right now — check your connection" over a relay that answered
      //      perfectly, with a Try again that loops. A church with NO sermons is the normal case in the
      //      pilot, so that was most churches. The groups/categories readers gate no such flag.
      //   2. THERE IS NO CACHE TO PROTECT. The sticky guard exists so a reconnect's EOSE-before-events
      //      cannot blank a list already painted from localStorage (`_seedFromCache`). This reader seeds
      //      from no cache — byId is only ever filled by live/replayed events — so an empty byId at EOSE
      //      means "this church has no sermons", never "the cache has not been overwritten yet".
      // `emit`'s own `!eosed && !v.length` guard still suppresses every PRE-EOSE empty, so the empty state
      // cannot flash on a slow relay. Restores what this reader did before option A (`oneose() { emit(); }`).
      oneose() { eosed = true; emit(); },
    });
  },
  // the church's currently-featured/pinned sermon (or null) — drives a Today card + a notification. Widened
  // the same way and for the same reason as _openSermons above; one constant store id ('pinned') because
  // this is a single per-church document, not a list, so `_absorbById`'s per-author versioning picks the
  // newest TRUSTED pin rather than whichever author's copy the relay happens to answer with first.
  subscribePinnedSermon(churchNpub, onPinned) {
    const cp = toPub(churchNpub); if (!cp) { onPinned(null); return () => {}; }
    const id = 'pinned';
    const versions = new Map();   // id -> Map(author -> their copy); see src/church-doc-store.src.js
    const byId = new Map();
    const _trust = (rec) => _churchVoice(cp, rec);
    const emit = () => { const rec = byId.get(id); onPinned(rec && rec.sha256 ? rec : null); };
    return _onChurchDocs(cp, {
      emit,
      want: [PINSERMON_D],
      onevent(e, d) {
        if (d !== PINSERMON_D + cp) return;
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { if (_churchVoice(cp, { _by: e.pubkey })) { _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: cp, targets: _tombstoneTargets(e) }); emit(); } return; }
        try { const p = JSON.parse(e.content); _absorbById(versions, byId, id, { ...p, at: e.created_at, ts: e.created_at, _by: e.pubkey }, _trust); emit(); } catch {}
      },
      onroster() { _reduceAll(versions, byId, _trust); emit(); },
      oneose() { emit(); },
    });
  },
  // fetch a member-gated blob: sign a NIP-98 proof bound to the URL, download it, VERIFY the sha256 (content-
  // addressing = tamper-evident), optionally decrypt, and return an object URL the <audio>/<video> can play.
  async fetchBlob(url, opts) {
    opts = opts || {};
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    // native (CapacitorHttp) mangles a binary response body → ask for base64 text and decode it; web streams raw bytes
    const native = !!(typeof window !== 'undefined' && window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    const furl = native ? (url + (url.indexOf('?') >= 0 ? '&' : '?') + 'b64=1') : url;   // pathname (what the NIP-98 gate checks) is unchanged by the query
    const auth = finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', furl], ['method', 'GET']], content: '' }, sk);
    const res = await fetch(furl, { headers: { Authorization: 'Nostr ' + btoa(JSON.stringify(auth)) }, signal: opts.signal });
    if (!res.ok) throw new Error('media ' + res.status);
    const onp = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    let bytes;
    if (native) {
      // CapacitorHttp returns the whole body at once — no incremental progress. Report total only (size hint).
      const b = atob(await res.text()); bytes = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) bytes[i] = b.charCodeAt(i);
      if (onp) onp(bytes.length, bytes.length);
    } else if (onp && res.body && typeof res.body.getReader === 'function') {
      // web: stream the body so we can report download progress as bytes arrive
      const total = Number(res.headers.get('content-length') || 0) || Number(opts.total || 0);
      const reader = res.body.getReader(); const chunks = []; let loaded = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); loaded += value.length; onp(loaded, total); }
      bytes = new Uint8Array(loaded); let off = 0; for (const c of chunks) { bytes.set(c, off); off += c.length; }
    } else { bytes = new Uint8Array(await res.arrayBuffer()); }
    if (opts.expectSha) { const got = await _sha256hex(bytes); if (got !== opts.expectSha) throw new Error('media integrity failed'); }
    if (typeof opts.decrypt === 'function') bytes = await opts.decrypt(bytes);   // Tier 2 encryption hook (async-capable)
    return URL.createObjectURL(new Blob([bytes], { type: opts.mime || res.headers.get('content-type') || 'application/octet-stream' }));
  },
  // BACKUP/redundancy: fetch a sermon by trying each of its hosts in turn (primary → mirrors → cloud), so one
  // host being down/offline never loses the media. Content-addressed, so every host serves the identical bytes.
  async fetchSermon(s, opts) {
    const hosts = (s.hosts && s.hosts.length) ? s.hosts : (s.host ? [s.host] : []);
    if (!hosts.length || !s.sha256) throw new Error('sermon has no host');
    let lastErr;
    for (const h of hosts) {
      try { return await window.Fellowship.fetchBlob(String(h).replace(/\/+$/, '') + '/blob/' + s.sha256, { expectSha: s.sha256, mime: (opts && opts.mime) || s.mime || 'audio/mpeg', decrypt: opts && opts.decrypt, onProgress: opts && opts.onProgress, signal: opts && opts.signal, total: opts && opts.total }); }
      catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('all hosts failed');
  },
  // Tier 2 encryption: fetch this church's media key (wrapped to me), unwrap it, and return an AES-GCM decryptor
  // (strips the 12-byte IV). Returns null if there's no key for me — so the UI can say "encrypted, no key yet".
  async mediaDecryptor(churchNpub) {
    const cp = toPub(churchNpub); if (!cp) return null;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk) return null;
    // KEY RING: the church rotates its media key when a member is removed, so the envelope carries the current
    // key followed by the superseded ones — a sermon encrypted before the rotation must still play. A wrapped
    // value is a JSON array now; older envelopes hold a bare hex string, so accept both.
    let ring = [];
    try {
      const evs = await pool.querySync(relaysForChurch(cp), [{ kinds: [30078], authors: [cp], '#d': [MEDIAKEY_D + cp] }]);
      for (const e of (evs || [])) { if (e.pubkey !== cp) continue; try { const o = JSON.parse(e.content); const mine = o.keys && o.keys[pub]; if (mine) { const plain = nip44d(mine, nip44ck(sk, cp)); let r = null; try { const q = JSON.parse(plain); if (Array.isArray(q)) r = q.filter(k => typeof k === 'string' && k); } catch (e2) {} ring = (r && r.length) ? r : [plain]; } } catch {} }
    } catch {}
    if (!ring.length) return null;
    const keys = [];
    for (const kh of ring) { try { keys.push(await crypto.subtle.importKey('raw', _unhex(kh), 'AES-GCM', false, ['decrypt'])); } catch (e) {} }
    if (!keys.length) return null;
    // Try each key oldest-attempt-last: AES-GCM authenticates, so the wrong key throws rather than returning
    // garbage — which is exactly what makes "try them all" safe here.
    return async (bytes) => {
      const iv = bytes.slice(0, 12), ct = bytes.slice(12);
      let lastErr = null;
      for (const key of keys) { try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)); } catch (e) { lastErr = e; } }
      throw lastErr || new Error('media: no usable key');
    };
  },

  // resolve a church reference → npub. A bare npub / invite link returns as-is; a NIP-05 "nice name"
  // ("@yourchurch" or "name@host") is looked up via the relay's /.well-known/nostr.json
  // (served by the gateway). A bare @name is resolved against the shared relay pool (first match wins).
  async resolveChurch(input) {
    const raw = String(input || '').trim();
    const m = raw.match(/npub1[0-9a-z]{20,}/);
    if (m) return m[0];
    const nm = raw.replace(/^@/, '');
    if (!/^[a-z0-9._-]{2,}(@[a-z0-9.-]+)?$/i.test(nm)) return null;
    let name, hosts;
    if (nm.includes('@')) { const [n, h] = nm.split('@'); name = n.toLowerCase(); hosts = [h]; }
    else {
      name = nm.toLowerCase();
      const urls = [...new Set([...(window.Fellowship.CANONICAL_RELAYS || []), ...(window.Fellowship.relays || [])])];
      hosts = urls.map(u => { try { return new URL(u).host; } catch { return null; } }).filter(Boolean);
    }
    for (const host of hosts) {
      try {
        const r = await fetch('https://' + host + '/.well-known/nostr.json?name=' + encodeURIComponent(name), { mode: 'cors' });
        if (!r.ok) continue;
        const j = await r.json();
        const names = (j && j.names) || {};
        const hex = names[name] || names[Object.keys(names).find(k => k.toLowerCase() === name) || ''];
        if (hex && /^[0-9a-f]{64}$/i.test(hex)) { try { return npubEncode(hex); } catch { return null; } }
      } catch (e) {}
    }
    return null;
  },

  // scope outgoing messages to a church (so its steward can see who's participating). The member
  // app calls this with the active church's npub whenever it changes; null clears the scope.
  // Switching church re-asks the gate, because membership is per church: a relay admitted by the signature of
  // the congregation we just left is not admitted for this one, and the answer for the new church is not in
  // the cache yet.
  setChurch(npubOrHex) {
    window.Fellowship.churchPub = toPub(npubOrHex);
    try { _gate.refresh(churchRelaysRaw(), window.Fellowship.churchPub); } catch (e) {}
    // THE CHURCH IS ACTIVE, SO READ THE LIST IT SIGNED. Until this line the kind-10002 read had one caller —
    // the moment somebody follows a church — so an existing member never learned about a box the church added
    // afterwards. See _watchChurchRelays above for what drives this, why there is at most one live read, and
    // why the re-open is rate-limited. Nothing waits on it and nothing here can throw into the caller: a
    // church whose box cannot be reached keeps exactly the relays this device already had.
    try { _watchChurchRelays(window.Fellowship.churchPub); } catch (e) {}
    // AND KEEP THE ADDRESSES OUT OF THE CHURCH'S SIGNED relay-net DOCUMENT, not just the keys (relay address
    // gossip, step 1; see adoptChurchNetDocAddresses above). The mirror of the console's own tick. Without it
    // a member who followed before the church added a box never learns that box — measured on two phones,
    // 2026-10-22. Fire-and-forget, like the _watchChurchRelays read above and the gate refresh: setChurch is
    // synchronous and on the unlock path, so a slow or gone box must cost the member nothing, and the guard +
    // 60s cache make every later tick a no-op. Rides the existing [activeChurch, churches, connTick] effect.
    try { const _p = adoptChurchNetDocAddresses(window.Fellowship.churchPub); if (_p && _p.catch) _p.catch(() => {}); } catch (e) {}
    // C2: RETIRE DEAD ROWS ON THE SAME BEAT. The background verifier beat is exactly this effect; retirement
    // piggybacks it rather than starting a second schedule (no new wall-clock timer — the 2G rule). It probes
    // at most a few addresses per beat, never counts an unreachable box, and drops only a row that keeps
    // answering with no signed tie to any church on this phone. Fire-and-forget, re-entrancy-guarded, after
    // adoption so a box just re-adopted this beat is never a strike.
    try { const _r = _retireDeadRows(window.Fellowship.churchPub); if (_r && _r.catch) _r.catch(() => {}); } catch (e) {}
    return window.Fellowship.churchPub;
  },
  // C4, for the Relays sheet: is this address carrying this church's traffic? A relay the gate has not
  // proved is still IN the list and still retried — it is simply not published to, and the sheet says so
  // rather than the address quietly ceasing to matter.
  relayVerified(url) { try { return _gate.admits(url, window.Fellowship.churchPub); } catch (e) { return false; } },
  // C3, audit finding 17: PER-URL VERIFIED DETAIL, so the Relays sheet can group one row per BOX rather than
  // one per address — a self-hosting box reached by several addresses (a tunnel name plus a LAN address, say)
  // proves ONE key, and the sheet dedupes on that key, not the URL. `relayVerified` is a boolean and cannot
  // answer "which of these two rows are the same machine".
  //
  // STRICTLY READ-ONLY (CLAUDE.md rule 10). It reads the gate's CACHE only — `_gate.admits` and
  // `_gate.provedKey` are the two cache-only getters on the gate (admit()/refresh() are the ones that schedule
  // or await a proof; neither is called here). It opens no socket, writes no store, mutates no map, and never
  // touches an admission/read/bootstrap path. `key` is the pubkey the gate has an ADMITTED proof for — never
  // an unauthenticated `relayPub` from /status or NIP-11, which the gate does not store as a proof.
  relayDetail(url) {
    const cp = window.Fellowship.churchPub;
    let verified = false, key = '';
    try { verified = _gate.admits(url, cp); } catch (e) {}
    try { key = _gate.provedKey(url, cp) || ''; } catch (e) {}
    return { verified: !!verified, key };
  },
  // PROVE THESE ADDRESSES NOW, AND WAIT FOR THE ANSWER. Audit 2026-09-02 #10.
  //
  // `relayVerified` above only reports what the gate ALREADY knows; it starts nothing. So a caller that had
  // just added a relay and immediately read over the gated set saw nothing from it — the proof had not been
  // asked for yet. That is the "my church runs its own relay" recovery: it adds the address, reads, finds
  // no church, and tells the member "No church found" while the relay it was handed is sitting there
  // unproved. On a slow link all three of its passes can land inside that window.
  //
  // Returns the subset that proved. Never throws: a recovery screen must not die because a relay was down.
  proveRelays(urls) {
    try { return Promise.resolve(_gate.refresh(urls || [], window.Fellowship.churchPub)).catch(() => []); }
    catch (e) { return Promise.resolve([]); }
  },

  forgetChurch(npubOrHex) { const cp = toPub(npubOrHex); if (cp) _forgetChurch(cp); },

  // Community-PIN forensic hygiene: wipe the cached community CONTENT a locked phone should not be holding —
  // profiles, member rosters, group/category lists, doc + member hubs, chat-seen markers, family links, the
  // serving/rota caches and the care module's cached needs, slots, skips and settings. Called on lock and at
  // a locked boot. Bible/study/reading caches are deliberately untouched — the app must still work as an
  // offline Bible reader.
  //
  // AUDIT-2026-07-28 F8. This comment used to claim it wiped "every localStorage cache that would reveal
  // church membership", and that was not true in two ways. `trinityone.serv.*` (events, rotas, rosters,
  // RSVPs, replies, runsheets) and `trinityone.care.*` (needs, slots, skips — pastoral, sometimes medical)
  // survived it, each with the church's npub in the key NAME. Those are now wiped: every one of them
  // re-fetches from the relay after unlock, so nothing is lost by dropping them.
  //
  // WHAT DELIBERATELY REMAINS, stated plainly rather than claimed away: `trinityone.followedChurches` and
  // `trinityone.activeChurch`. They name the congregation, and a locked phone still gives that away. They are
  // kept because NOTHING rebuilds them on unlock — only a 12-word restore reconstructs the church list from
  // member: documents — so wiping them would strand a member with no way back into their own church. That is
  // a real limit on the hygiene claim, not an oversight, and ARCHITECTURE.md already says the PIN "is not
  // plausible deniability" for exactly this reason. Encrypting them at rest under the PIN is the fix that
  // would close it properly; it is not this change.
  clearCommunityCache() {
    // A HAND-MAINTAINED LIST IS WHAT FAILED. Dumping localStorage off a real locked phone (Pixel,
    // 2026-07-29) found ELEVEN more caches naming the congregation that no version of this list covered:
    // admitted.<church>|<member>, categories.<church>, devos.<church>, plans.<church>, joinstate.<npub>,
    // msgtags.<npub>, chatTabSeen.<npub>, approvedToast.<npub>, hb:<npub>, backedup.<npub>. Every feature
    // added since this function was written brought a new one, and nobody edited the list — the same shape
    // as the relay's served-file denylist, which leaked for the same reason.
    //
    // So the rule is now a PROPERTY: any trinityone.* key whose NAME carries a church or member identifier
    // goes, whether or not anyone remembered it, plus the prefixes for the caches that carry no id in the
    // name. A cache added tomorrow is covered by construction.
    const PREFIXES = ['trinityone.profile', 'trinityone.members.', 'trinityone.membercount.',
      'trinityone.docshub.', 'trinityone.memhub.', 'trinityone.dmseen.', 'trinityone.groups.', 'trinityone.cats.',
      'trinityone.chatSeen', 'trinityone.family', 'trinityone.serv.', 'trinityone.care.'];
    const IDENTIFIER = /(npub1[02-9ac-hj-np-z]{20,}|[0-9a-f]{64})/i;   // an npub or a hex pubkey in the KEY
    // Kept on purpose. followedChurches/activeChurch: nothing rebuilds them on unlock, so wiping strands the
    // member outside their own church (see the note above). outbox: unsent messages the member wrote — losing
    // them is data loss, not hygiene. mydata/notes/journal/highlights: the member's OWN writing, not the
    // church's. The Bible, reader and settings caches keep the offline reader working, which is the whole
    // point of the lock screen.
    // joinsent: the fact that a relay accepted this identity's join. Wiping it would make every locked boot
    // tell a pending member their request was never sent. Its key names nobody; its value names only the
    // church followedChurches (kept) already names, plus this device's own pubkey. joinintent: a join asked
    // for while locked, bound to the locked identity — it exists precisely to survive this boot, and wiping
    // it here is the bug it fixes. Both as literals, not JOINSENT_KEY/JOININTENT_KEY: two tests lift this
    // function alone into a scope of their own. And these notes sit ABOVE the literal, not inside it:
    // esbuild keeps comments inside an array literal, and name-key-integrity slices a fixed window of the
    // bundle from this function's first mention — prose inside the Set pushed `_k0Seen.clear()` out of it.
    // guardnoticeSeen (2026-10-01): the newest guardian notice applied per (church, parent) — a time and an event
    // id, no child. Wiped, a cold boot after the lock would apply an OLDER notice from a relay that missed the
    // newest, and put back a child the church had unlinked (see NOTICE_SEEN_KEY).
    const KEEP = new Set(['trinityone.followedChurches', 'trinityone.activeChurch',
      'trinityone.outbox', 'trinityone.outbox.failed', 'trinityone.nostr.mnemonic.enc',
      'trinityone.joinsent', 'trinityone.joinintent', 'trinityone.guardnoticeSeen']);
    // backedup.<own npub> names the MEMBER, not the congregation, and their own key is on this device
    // anyway. Wiping it makes the app re-nag for a seed backup after every lock, which is a real cost for
    // no forensic gain.
    // ALWAYS WIPED, whatever the rules below would say. F17's fix (2026-07-30) syncs the unread marks through
    // the mydata namespace so an unlock can restore them from the relay — but that namespace is deliberately
    // wipe-EXEMPT, and this map is keyed by group SLUG ('prayer', 'youth'), while this same wipe clears the
    // cached group documents. Leaving it would hand a seized locked phone the church's group names, which is
    // exactly what this function exists to prevent.
    //
    // It needs its own set rather than a condition bolted onto the chain below, for two reasons I got wrong on
    // the first attempt: a `k !== …` clause makes a key EXEMPT (the opposite of wiping it), and even inverted
    // it would never fire, because this key matches no PREFIX and carries no pubkey for IDENTIFIER to find.
    // MyData.startSync restores it, and its anti-clobber guard only republishes when a local copy exists — so
    // wiping here cannot destroy the backup. Declared as trinityone/chatseen in scripts/trinity-doc-types.mjs.
    const FORCE_WIPE = new Set(['trinityone.mydata:data/chatseen']);
    // ⚠ A PARENT'S OWN CHILDREN'S NAMES ARE KEPT. Owner's decision, 2026-09-14, after a device run measured
    // them being wiped: "I think the names being on the phone is fine. A parent will likely have much more
    // personal information on the phone anyway."
    //
    // THEY MEET BOTH REASONS THE KEEP LIST ABOVE ALREADY GIVES, which is why this is consistent with the
    // design rather than a hole in it:
    //   · they are THE MEMBER'S OWN WRITING, not the church's — a parent typed their own children's first
    //     names, exactly like mydata/notes/journal/highlights, which are kept for that reason;
    //   · NOTHING REBUILDS THEM ON UNLOCK. §3b's whole design is that these never leave the phone — the
    //     church is never told a member brings children — so there is no document to restore them from.
    //     Wiping them is permanent data loss, which the outbox note above already names as "not hygiene".
    //
    // WHAT IT COSTS, STATED HONESTLY: a seized LOCKED phone now yields "this member brings children to this
    // church, named X and Y". The church is named by `followedChurches`, which is already kept.
    //
    // MEASURED ON A PIXEL, 2026-09-14: the wipe is a RACE — `lockNow()` is `hasPin() && !myPubkey`, and
    // identity resolves two awaits away — so these names survived one restart and were destroyed by the next
    // two. A parent cannot learn a rule from that, and when they are gone the check-in card does not render
    // at all: no error, no prompt, just a parent at a door with nothing to tap.
    //
    // `arrivedat` goes with them deliberately: it is the outcome of the last "we're here" tap, it is useless
    // without the names beside it, and losing it re-offers a button over an arrival already on the worker's
    // screen.
    //
    // `joinedAt:<church>` (2026-10-01): the date this phone first joined the church. announceMembership reads it
    // to send `{ joined, seen, hb: 1 }` — a heartbeat from a member who has been there all along. Wiped, the
    // next announce after a lock sent `{ joined: <now> }` with no `hb` — the steward console's activity feed
    // reads a missing `hb` as "A new member joined" — and re-dated the member's join to the moment they typed
    // their PIN. Nothing rebuilds the original date. It names a church the KEPT
    // followedChurches already names, plus a timestamp. leaveMembership still removes it when they leave.
    const KEEP_PREFIX = ['trinityone.bringkids.', 'trinityone.mykidnames.', 'trinityone.arrivedat.',
      'trinityone.joinedAt:'];
    const doomed = (k) => !!k && k.startsWith('trinityone.') && !KEEP.has(k)
      && !KEEP_PREFIX.some(p => k.startsWith(p)) && (FORCE_WIPE.has(k) || (
      !k.startsWith('trinityone.mydata:') && !k.startsWith('trinityone.backedup.')
      // approvedToast.<church> is the "we already told you you were accepted" marker. Wiping it makes the
      // app re-announce the member's acceptance on the next unlock — reported on a real phone, 2026-07-29,
      // immediately after the property-based wipe went in. It names a church the KEPT followedChurches
      // already names, so retaining it reveals nothing new and stops a confusing repeat.
      && !k.startsWith('trinityone.approvedToast.')
      && (PREFIXES.some(p => k.startsWith(p)) || IDENTIFIER.test(k))));
    try {
      const kill = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (doomed(k)) kill.push(k); }
      kill.forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
      // drop in-memory caches too, so nothing repaints from RAM before the next fetch
      for (const k of Object.keys(profiles)) delete profiles[k];
      // AND the "have we asked the relay" set. Gating the fetch on _k0Seen instead of "is there an entry in
      // profiles" fixed the refetch churn — and quietly removed the self-healing the old gate had by
      // accident, because THIS function empties profiles. Without clearing it, a mid-session PIN lock left
      // every member permanently unfetchable: no kind-0 ever arrives again, so every face goes blank until
      // the app restarts. Worse, our own profile is filtered out too, so _recoverOwnProfile never runs, and
      // the next edit republishes a kind-0 with an EMPTY picture — destroying the member's photo on the
      // relay. Found by an adversarial review of my own work, 2026-07-28.
      _k0Seen.clear();
      _nameHubOpened.clear();
      // …and what this session knew about the family: the list it showed is gone, so until the church answers
      // again the Family sheet must say "checking", not "no children linked — make one below".
      _forgetFamilySession();
      window.Fellowship.myProfile = null;
    } catch (e) { console.warn('[fellowship] clearCommunityCache failed', e); }
  },

  // NIP-98-style signed proof that we control this key, bound to a URL/endpoint — so a push
  // subscription can't be registered under another member's pubkey. Returns a signed event or null.
  async signAuth(url) {
    if (!sk) { try { await window.Fellowship.ready; } catch { return null; } }
    if (!sk) return null;
    return finalizeEvent({
      kind: 27235, created_at: Math.floor(Date.now() / 1000),
      tags: [['u', String(url || '')], ['method', 'POST']], content: '',
    }, sk);
  },

  // announce membership of a church (a signed, addressable presence event) so the steward can see
  // people who joined even if they never post. Idempotent (addressable, d=member:<churchPub>).
  // This makes the member's pseudonymous npub visible as a member of this church.
  //
  // ── A LEAVE IN FLIGHT IS NEVER UNDONE BY AN ANNOUNCE (G2, 2026-10-27). Every membership announce on this phone
  // comes through here, so the guard is ONE check (_announceBlocked), not one per caller. The callers:
  //   app/app.jsx followChurch — confirmed church, after 3 "unknown" answers, and the no-checkChurch fallback
  //     (each calls clearLeaving FIRST: an explicit follow is the one thing that ends a leave);
  //   app/app.jsx heartbeat beat(); app/app.jsx retryConnection;
  //   _resendMembershipToNewBoxes; _resendJoinToBoxesGainedInFlight; the admitted-doc recovery; _consumeJoinIntents.
  // …and the one path that sends a join WITHOUT coming here: _outboxFlush re-sending a queued join, which checks
  // the same guard. The leave generation is read BEFORE signing and compared again before "sent" is recorded, so
  // an announce whose ack lands after a Leave was signed neither marks the join sent nor re-sends it.
  async announceMembership(npubOrHex) {
    const cp = toPub(npubOrHex); if (!cp) return;
    if (_announceBlocked(cp)) return null;
    if (!sk) { try { await window.Fellowship.ready; } catch { /* fall through: still keyless */ } }
    if (_announceBlocked(cp)) return null;   // again: the await above is the only one before signing
    const gen = _leaveGen[cp] || 0;
    // NO KEY: RECORD THE INTENT, RETURN NOTHING. This used to be a bare `return`, before the queue below —
    // so a PIN-locked phone that opened a follow link queued nothing, sent nothing, retried nothing, and its
    // screen said "sent" (device pass 2026-09-06). The intent is bound to the locked identity and consumed
    // when its key arrives (see JOININTENT_KEY). The return stays falsy on purpose: the heartbeat stamps its
    // 12-hour mark only on a truthy result, and an intent is not a landed announce.
    if (!sk) { _queueJoinIntent(cp); return; }
    const now = Math.floor(Date.now() / 1000);
    const jk = 'trinityone.joinedAt:' + cp;
    let firstJoined = 0; try { firstJoined = Number(localStorage.getItem(jk)) || 0; } catch {}
    const content = firstJoined > 0 ? { joined: firstJoined, seen: now, hb: 1 } : { joined: now };
    if (!firstJoined) { try { localStorage.setItem(jk, String(now)); } catch {} }
    // THE JOIN AND THE HEARTBEAT ARE TWO WRITES TO ONE DOCUMENT, and a launch fires both inside the same
    // second (sim 2026-10-02, item 19: "could not be sent" over a join the relay held). Stamped plainly the
    // pair tie on `created_at`, the relay keeps the lower id and refuses the other as "a newer version is
    // already stored", and a refusal is permanent — the join was marked failed. See _monotonicF.
    const evt = finalizeEvent(_monotonicF({
      kind: 30078, created_at: now,
      tags: [['d', 'trinityone/member:' + cp], ['t', NET], ['p', cp]],
      content: JSON.stringify(content),
    }), sk);
    // QUEUE FIRST, THEN ATTEMPT — the same rule as a group message (see the E1 note on _outbox.push). This
    // used to be a bare _publishAny with a console.warn on failure: no retry, no persistence, nothing on
    // screen. And this single event is the ONLY thing that makes a member visible to a steward — the pending
    // list is `members.filter(m => !admitted.has(m.pubkey))`, so if it never lands the church cannot see that
    // anyone asked. It fires on first launch, on the thin pipe this product is built for, while the screen
    // says "Your request to join X has been sent … there's nothing to do in the meantime."
    //
    // A chat message got 50 persisted retries across restarts and a visible "Waiting to send". Joining the
    // church got a line in the console log. UX audit 2026-08-04.
    const dup = _outbox.some(o => o && o.evt && o.evt.id === evt.id);
    if (!dup) {
      // ONE QUEUED JOIN PER CHURCH: this newer one replaces any older one (2.3). They are the same document, so
      // the older could only ever be refused as "a newer version is already stored" — or, worse, land on a box
      // after the newer one and be counted a failed join.
      _outboxDropJoins(cp);
      // A JOIN QUEUES WITH NO RELAY LIST, DELIBERATELY. Audit 2026-09-02 #21.
      //
      // Snapshotting the list here froze the set the retry would use — and a join is the one moment the list
      // is CHANGING, because adopting the invite's relay happens alongside it. So the snapshot could be the
      // pre-adoption list, and the flush would go on retrying against relays that were never this church's
      // while the one that was sat unused. `_outboxFlush` already reads
      // `item.relays.length ? item.relays : window.Fellowship.relays`, so an empty list means "whatever the
      // live list is when this actually goes" — which for a join is the only sane answer.
      _outbox.push({ evt, groupId: null, join: cp, at: Math.floor(Date.now() / 1000), tries: 0, relays: [] });
      _outboxSave();
    }
    let ok = false;
    try {
      const sentTo = publishSetFor(cp).slice();   // the set THIS publish goes to, for the in-flight check below
      await _publishAny(sentTo, evt);
      // LEFT WHILE THIS WAS IN FLIGHT (the stale-"sent" variant): the tombstone was signed after this join, so it
      // is the newer document and wins at every relay that has both. Do not record "sent" over it, do not re-send.
      if ((_leaveGen[cp] || 0) !== gen || _announceBlocked(cp)) {
        _outbox = _outbox.filter(o => o.evt.id !== evt.id); _outboxSave();
        return null;
      }
      ok = true;
      // FIRST ACCEPTANCE FOR THIS CHURCH AND THIS IDENTITY? Read immediately before the mark, with no await between,
      // so two announces in flight cannot both see it. joinsent is kept through a PIN lock and cleared only by a
      // Leave, so this is true once per join: never for the heartbeat, "Check again" or a box re-send.
      const wasSent = _joinSentFor(cp);
      _markJoinSent(cp, evt);   // the one place "sent" is a fact — see JOINSENT_KEY
      _resendJoinToBoxesGainedInFlight(cp, sentTo, gen);   // not awaited; see its note
      // DEQUEUE ON SUCCESS — the other half of "queue first, then attempt", and it was missing. sendMessage
      // does exactly this the moment its publish resolves; this function did not, so the entry sat in the
      // outbox for ever after a publish that WORKED. joinQueued() reads that queue, so the pending screen
      // told every successfully-joined member "still waiting to send — nobody at the church can see the
      // request". Queueing first protects the failure path; forgetting to dequeue broke the happy one.
      _outbox = _outbox.filter(o => o.evt.id !== evt.id);
      _outboxSave();
      // REJOIN: the docs hub may have opened before this event landed, so the
      // relay withheld gated docs (admitted:, groups) because we were not yet
      // effective. Re-open the hub now that the relay holds our member doc.
      // 2026-11-19: and it must ask for EVERYTHING, on both hubs. Reopened with the cursor it asked only for the last
      // 3 days, because the hub had just stamped the relay's thin answer (given before it counted us) as today's
      // full fetch — so in an open church, where no admitted: doc ever triggers _noteAdmitted, the older documents
      // stayed missing for a day. `!wasSent`, not `!firstJoined`: joinedAt is written BEFORE the publish, so a join
      // whose first publish failed, or a restore to another identity, never counted as first.
      if (!wasSent) { const _cp = cp; setTimeout(() => { try { _refullChurchHubs(_cp); } catch (e) {} }, 500); }
    }
    catch (e) { console.warn('[fellowship] membership publish failed — queued for retry', e); }
    return ok ? evt : null;
  },
  // leave a church: tombstone the membership event (they vanish from the steward's list unless they
  // have posted). Wired for when an unfollow action exists.
  //
  // ── "YOU'RE STILL A MEMBER THERE" WAS FALSE IN THE ONE DIRECTION THAT MATTERS. 2026-09-15, chunk 2. ────
  // This returned `evt | null` and leaveChurch turned the null into "Couldn't tell your church you've left —
  // you're still a member there." `_publishAny` throws when nobody acknowledged inside WEDGE_ACK_MS as well
  // as when a relay refused, and in the first case the tombstone is signed, on the wire, and may already have
  // been honoured: the church has dropped them and the app tells them it has not. A member who wanted to leave
  // a church — sometimes for reasons that are the whole point of an unfollow button — is told they are still
  // in it. NOW: `{ ok, reason }` from the shared `_pubReason`, and the caller says "we couldn't confirm".
  //
  // ⚠ EVERY RETURN IS AN OBJECT NOW, INCLUDING THE TWO THAT WERE BARE `return;`. leaveChurch read `if (!told)`
  // and an object is always truthy, so a half-converted caller would drop the church from the phone over a
  // tombstone nobody accepted — the exact optimism audit #6 removed. Its one caller now reads `told.ok`, and
  // a-reply-that-did-not-send-is-not-a-reply.test.mjs fails if a failure ever comes back with `ok` true.
  // The locked-with-an-unsent-intent path still answers `local: true` alongside `ok: true` (nothing is at the
  // church to tombstone, so the unfollow is allowed through) — join-while-locked.test.mjs pins that.
  //
  // NO RETRY: the tombstone is a replaceable doc at a fixed d-tag, so leaving twice is a no-op — but the
  // person decides. See the note above the moderation writers for why there is no shared retry helper.
  async leaveMembership(npubOrHex) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(npubOrHex); if (!cp) return { ok: false, reason: 'not-sent' };
    if (!sk) {
      // Locked: nothing can be tombstoned. But if all this device ever held for this church was an unsent
      // intent, there is nothing at the church to leave — drop the promise and let the unfollow go through.
      if (!_joinSent[cp] && _joinIntents.some(i => i.cp === cp)) { _dropJoinIntent(cp); return { ok: true, local: true }; }
      return { ok: false, reason: 'not-sent' };
    }
    // Same document as the join and the heartbeat, so leaving within a second of either must still win.
    const evt = finalizeEvent(_monotonicF({
      kind: 30078, created_at: Math.floor(Date.now() / 1000),
      tags: [['d', 'trinityone/member:' + cp], ['t', NET], ['p', cp], ['deleted', '1']], content: '',
    }), sk);
    // ── THE LEAVE IS QUEUED BEFORE IT IS SENT, AND THE QUEUED ENTRY IS THE "LEAVING" MARK (G2, 2026-10-27). ──
    // The generation is bumped HERE, when the tombstone is signed — it used to be bumped only after the publish
    // resolved, so a join announced during that await signed a NEWER document than the tombstone and re-joined
    // the leaver. From this line every announce for this church is refused (_announceBlocked), a queued join for
    // it is removed (it would only re-join them), and "sent" is cleared so the next follow starts from "not yet
    // asked". A queued group post for this church is NOT removed: it is sent FIRST, then the tombstone.
    _leaveGen[cp] = (_leaveGen[cp] || 0) + 1;
    _outboxDropJoins(cp);
    _outbox = _outbox.filter(o => !(o && o.leave === cp && _mine(o)));   // this identity's only: another's queued Leave is theirs
    _outboxFailed = _outboxFailed.filter(o => !(o && o.join === cp && _mine(o)));
    _outbox.push({ evt, groupId: null, leave: cp, at: Math.floor(Date.now() / 1000), tries: 0, relays: [] });
    const saved = _outboxSave();   // false: storage refused it — the Leave would not survive a restart (F2)
    _clearJoinSent(cp);   // they are leaving: the next follow starts from "not yet asked", not from "sent"
    _dropJoinIntent(cp);  // …and no promise to join them survives the leaving
    // What they said before leaving goes first (owner 2026-10-27). Wait out a pass already running — it took its
    // list before this Leave was queued — then send this church's other queued items.
    for (let i = 0; _flushing && i < 400; i++) await new Promise(r => setTimeout(r, 50));
    try { await _outboxFlush(o => o !== null && !o.leave && _mine(o) && _itemChurch(o) === cp); } catch (e) {}
    // Whoever delivers the tombstone first owns the delivery (F1): a flush that ran while we waited may already
    // have sent it — then this Leave is DONE, not "not sent" — and a re-follow may have withdrawn it.
    const deliveredElsewhere = () => _left.has(cp + '|' + evt.pubkey);
    const entry = _outbox.find(o => o && o.leave === cp && o.evt.id === evt.id);
    if (!entry) return deliveredElsewhere() ? { ok: true, evt } : { ok: false, reason: 'not-sent' };   // else: a re-follow took it back
    // Still something of theirs for this church waiting (no signal): the Leave waits behind it.
    if (_outbox.some(o => o && !o.leave && _mine(o) && _itemChurch(o) === cp)) return { ok: false, queued: true, reason: 'not-sent', ...(saved ? {} : { unsaved: true }) };
    // A SEND THAT LANDED NOWHERE MUST NOT COME BACK LOOKING LIKE ONE THAT DID. Audit 2026-09-02 #6.
    // _publishAny THROWS when no relay accepted (and resolves true otherwise). A refusal (a relay read it and said
    // no) ends the Leave: the entry goes, so does the mark, and the church stays. Anything else — no signal, no
    // ack in time — leaves it QUEUED: the outbox delivers it when there is signal and only THEN is the church
    // dropped from this phone (see _leaveDelivered). The screen says "Leaving…" meanwhile, never "you've left".
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) {
      if (deliveredElsewhere()) return { ok: true, evt };   // the flush got it there while this attempt failed
      const errs = (e && e.errors) ? e.errors : [e];
      const why = _pubReason(e);
      if (why === 'refused' || (errs.length && errs.every(isPermanentRefusal))) {
        _outbox = _outbox.filter(o => o.evt.id !== evt.id); _outboxSave();
        return { ok: false, reason: 'refused' };
      }
      entry.lastTry = Math.floor(Date.now() / 1000); entry.lastError = String((errs[0] && errs[0].message) || '').slice(0, 120);
      const saved2 = _outboxSave();
      return { ok: false, queued: true, reason: why, ...(saved2 ? {} : { unsaved: true }) };
    }
    const owned = _outbox.some(o => o.evt.id === evt.id);
    _outbox = _outbox.filter(o => o.evt.id !== evt.id); _outboxSave();
    if (owned) _leaveDelivered(cp, evt);
    else if (!deliveredElsewhere()) return { ok: false, reason: 'not-sent' };   // withdrawn by a re-follow while on the wire: they stay
    return { ok: true, evt };
  },

  // live count of a church's members — matches the steward's rule: distinct people (not the church)
  // who posted (kind-1) or explicitly joined (member:<church>), minus those who left without posting.
  subscribeChurchMemberCount(churchNpub, cb) {
    const cp = toPub(churchNpub); if (!cp) { cb(0); return () => {}; }
    const cached = loadCountCache(cp);
    if (cached != null) cb(cached);   // show the last-known count instantly on load
    const hub = _memHub(cp);   // shared with subscribeChurchMembers — the kind-1 corpus is fetched ONCE
    // _superseded: a member who lost their words and was re-seated onto a new key must count ONCE, not twice
    const tally = () => { let n = 0; for (const v of hub.byPub.values()) if (v.pubkey !== cp && _isMember(v) && !_superseded(cp, v.pubkey) && (v.name || (profiles[v.pubkey] || {}).name || v.msgs > 0)) n++; saveCountCache(cp, n); cb(n); };
    const profTally = () => tally();
    window.addEventListener('trinity-profiles', profTally);
    const off = _onChurchMembers(cp, { onchange: tally, oneose: tally });
    if (hub.byPub.size) tally();   // derive instantly from the cached/buffered roster, refined live
    return () => { window.removeEventListener('trinity-profiles', profTally); off(); };
  },

  // the church's people, for a member-facing directory: distinct folks (not the church) who joined
  // (member:<church>) or posted (kind-1 p-tagged), with their kind-0 profile resolved. Same rule the
  // steward uses. Blocked members are withheld by the relay. The UI filters out the current user.
  subscribeChurchMembers(churchNpub, onMembers) {
    const cp = toPub(churchNpub); if (!cp) { onMembers([]); return () => {}; }
    const hub = _memHub(cp);   // shared kind-1 + member-doc corpus (also feeds the member count)
    // ONE kept-open kind-0 subscription resolves ALL members' names at once. A sub-per-member blew past
    // the relay's 64-subscription-per-connection cap (members + chat + a sub each = the later name fetches
    // got 'rate-limited' and dropped — the cause of blank names). Batched = a single sub regardless of size.
    let profSub = null; const profAuthors = new Set(); let profTimer = null; let lastProfCount = 0;
    // a member who opted out (kind-0 `hidden`) is withheld from the directory the others see
    const emit = (done) => {
      // _superseded drops the dead key of a member who was re-seated onto a new one, so the directory shows
      // the person once. Their new key is an ordinary member and appears on its own merits.
      const visible = [...hub.byPub.values()].filter(m => m.pubkey !== cp && !m.hidden && _isMember(m) && !_superseded(cp, m.pubkey) && (m.name || (profiles[m.pubkey] || {}).name || m.msgs > 0)).sort((a, b) => (b.lastTs || b.joined || 0) - (a.lastTs || a.joined || 0));
      if (!hub.eosed && !done && !visible.length) return;   // sticky: hold last-known until EOSE
      saveMembersCache(cp, [...hub.byPub.values()]);   // keep the legacy cache warm for next launch
      onMembers(visible, !!done);
    };
    // Per-event arrivals coalesce; see the onchange/oneose handlers below for why EOSE does not.
    const emitSoon = _coalesce(() => emit(false));
    const profChanged = () => emitSoon();
    window.addEventListener('trinity-profiles', profChanged);
    // (re)open the single profile sub for every still-unnamed member. churchRelays() — NOT
    // window.Fellowship.relays, which is empty on a native install. Kept open so a slow relay isn't cut off.
    const refreshProfiles = () => {
      profTimer = null;
      // "resolved" means we have ASKED, not "we got a name". Since Stage 2 no member's kind-0 carries a name,
      // so filtering on the name meant every member of the church qualified on every pass, for ever. The same
      // defect as requestProfiles/_flushProfiles — this is the member hub's own copy of that logic, and it is
      // the path the roster actually uses. AUDIT-2026-07-27.
      // ASK ABOUT EVERYONE, NOT ONLY THE UNKNOWN. This filtered to `!(pk in profiles)`, so once a member's
      // profile had arrived the hub never asked about them again. A kind-0 is REPLACEABLE, so a later change
      // is delivered only to a subscription still asking — and nobody who already knew you was. The field
      // that matters is `hidden`: a member who took themselves out of the church directory reached strangers
      // and nobody who had already seen them, which is exactly the wrong way round. Every other kind-0 field
      // (avatar, about) staled the same way.
      //
      // Obi, session 3, who found it without being able to prove it: "I could not verify from my own phone
      // that hiding from the directory actually hides me from anyone else." Measured: the relay held
      // "hidden":true on his kind-0 while another member's app still showed him after a full reload.
      // Halime (round 10) is who this is for — her family does not know she attends church.
      //
      // NOT a periodic refetch: clearCommunityCache's note above records that gating on "have we asked"
      // replaced an "is there an entry" gate precisely to stop refetch churn. This is one WIDER LIVE
      // subscription instead — the sub is already kept open, so replaceable updates arrive for free — and it
      // is re-opened only when the roster actually GREW, so a settled church never re-subscribes at all.
      const authors = [...profAuthors];
      if (!authors.length) return;
      if (profSub && authors.length === lastProfCount) return;
      lastProfCount = authors.length;
      try { profSub && profSub.close(); } catch {}   // replace the old one — never accumulate subscriptions
      profSub = pool.subscribeMany(churchRelays(), [{ kinds: [0], authors }], {
        // MERGE, and never let an empty name win. A kind-0 carries no name since Stage 2, and this overwrote
        // the whole cached entry AND the roster row — so a profile arriving after _openSealedName had resolved
        // someone flipped them straight back to Anonymous. Worse than the sibling in _flushProfiles, because
        // this is the roster the member app actually renders.
        onevent(e) { try { const meta = JSON.parse(e.content); const had = profiles[e.pubkey] || {}; const nm = meta.name || meta.display_name || had.name || ''; profiles[e.pubkey] = { ...had, name: nm, picture: meta.picture || '', about: _profileAbout(meta.about), pinnedVerse: _profilePin(meta.pinnedVerse), k0: true, nip05: meta.nip05 || '', hidden: !!meta.hidden, av: meta.av || undefined }; saveProfiles(); const m = hub.byPub.get(e.pubkey); if (m) { if (nm) m.name = nm; m.picture = profiles[e.pubkey].picture; m.nip05 = profiles[e.pubkey].nip05; m.hidden = !!meta.hidden; hub.dirty = true; _memHubSaveSoon(hub); } emit(); } catch {} },
        oneose() {},
      });
    };
    const ensureProfile = (pk) => {
      // ONLY skip people we are ALREADY subscribed for. The `(pk in profiles)` half meant a member whose
      // profile had been restored from localStorage on boot never entered profAuthors at all — so widening
      // the subscription above would have covered nobody who mattered, since that is exactly the state a
      // returning member's app is in. Two halves of one defect; fixing either alone changes nothing.
      if (profAuthors.has(pk)) return;
      profAuthors.add(pk);
      if (!profTimer) profTimer = setTimeout(refreshProfiles, 300);   // debounce the burst of arriving members
    };
    const off = _onChurchMembers(cp, {
      // AUDIT-2026-07-31 P8. This ran the WHOLE emit per incoming event: spread the roster Map, filter, sort,
      // JSON.stringify it into localStorage, and setState — for every member arriving during a load. The
      // console's identical path was fixed on 2026-07-18 with a comment naming the cost, and _coalesce has sat
      // 1,700 lines above in this same file all along, used by a dozen of this function's siblings.
      //
      // EOSE is deliberately NOT coalesced. It carries `done`, which is how a screen knows the initial load
      // finished — delaying or dropping it leaves a spinner up. _coalesce ignores arguments, so wrapping emit
      // wholesale would have silently turned every `emit(true)` into `emit(undefined)`: the roster would arrive
      // and the screen would still be waiting for it.
      onchange(pk) { ensureProfile(pk); emitSoon(); },
      oneose() { emitSoon.cancel(); emit(true); },   // initial load complete — immediate, and drops a stale pending emit
    });
    // the since-cursor means long-known members won't re-arrive as events — resolve names for the
    // cached/buffered roster too, not just live arrivals
    for (const pk of hub.byPub.keys()) ensureProfile(pk);
    if (hub.byPub.size) emit(false);   // paint the cached roster immediately, before the relay answers
    return () => { emitSoon.cancel(); window.removeEventListener('trinity-profiles', profChanged); off(); if (profTimer) clearTimeout(profTimer); try { profSub && profSub.close(); } catch {} };
  },

  // relay configuration (persisted) — accepts ws:// or wss:// URLs
  setRelays(urls) {
    const list = [...new Set((urls || []).map(u => (u || '').trim()).filter(u => /^wss?:\/\//i.test(u)))];
    window.Fellowship.relays = list.length ? list : (DEFAULT_RELAYS.length ? DEFAULT_RELAYS : CANONICAL_RELAYS).slice();
    try { localStorage.setItem(RELAYS_KEY, JSON.stringify(window.Fellowship.relays)); } catch {}
    window.dispatchEvent(new CustomEvent('trinity-relays', { detail: window.Fellowship.relays }));
    // THE CANDIDATE LIST IS NOT FILTERED HERE, on purpose (plan §5-bis): the never-empty guard above is what
    // keeps a device with something to retry, and filtering before it would let the guard re-insert relays
    // nobody proved. What changing the list DOES do is start proving the new entries, so the publish set
    // catches up in the background instead of on the next person's send.
    try { _gate.refresh(window.Fellowship.relays, window.Fellowship.churchPub); } catch (e) {}
    return window.Fellowship.relays;
  },
  addRelay(url) { return window.Fellowship.setRelays([...window.Fellowship.relays, url]); },

  // ── C5: AN ADDRESS THAT ARRIVES IN AN INVITE IS A CANDIDATE, NEVER AN INSTRUCTION ──────────────────────
  //
  // WHAT THIS STOPS. Somebody scans a code at the church door and their phone starts publishing their DMs
  // and their child's care request to a machine of the code's choosing — and nothing on screen changes.
  // Until this, `?relay=` was adopted on sight: a wss:// scheme check (L5) and nothing else, so any QR could
  // put a relay into a member's set before they had followed anything at all.
  //
  // WHAT "VERIFY" MEANS HERE is the C3 predicate and nothing new: the C2 possession proof at the address we
  // dialled, and the PUBKEY it proved vouched by one of the three roots — the canonical pin, the page's own
  // serving origin, or this church's own signed relay-net document. The invite says WHERE TO ASK. The
  // church's signature says WHO COUNTS. A hint costs nothing; an instruction is what this removes.
  //
  // WHY IT LIVES HERE AND NOT IN app/app.jsx. Those files ship unbundled, so a `false && ` in front of a
  // condition leaves every word of it in place and any text-matching test still passes (CLAUDE.md rule 3).
  // The decision belongs where a test can lift it and run it against a real relay; the screen keeps only the
  // call.
  //
  // AND THE REFUSAL IS LEGIBLE. `trinity-relay-refused` carries the addresses that were turned away, so a
  // printed slip naming a box the church has not enrolled reads as "that relay isn't in this church's
  // network yet" at the moment it is scanned, rather than as a member discovering weeks later that their
  // messages went nowhere. Backwards compatibility (plan C5): enrol the pilot churches' relays BEFORE this
  // ships, or every printed invite naming one stops working.
  //
  // → { added: [url], refused: [url], pending: [url] }
  async adoptInviteRelays(npubOrHex, raw) {
    const out = { added: [], refused: [], pending: [] };
    const cp = toPub(npubOrHex);
    if (!cp) return out;
    const s = String(raw || '');
    // ?relay= — the address printed on the slip. L5 (SECURITY-AUDIT-2026-07-06) still applies FIRST: a
    // crafted invite carrying ?relay=ws://attacker would put the congregation's whole traffic in the open
    // for a network MITM, and refusing cleartext before we even ask costs one regex.
    let inviteUrl = '';
    const rm = s.match(/[?&]relay=([^&\s]+)/);
    if (rm) { try { const u = decodeURIComponent(rm[1]); if (/^wss:\/\//i.test(u)) inviteUrl = u; } catch (e) {} }
    const take = async (url) => {
      if (!url) return false;
      // NOT CHANGED TO `_gate.refresh`, DELIBERATELY — see the note in the batch 9 commit.
      //
      // The audit (#21) is right that this proves the address once here and the next publish proves it
      // again: two /relay-identity round trips for one adoption, on the slowest link a member ever has.
      // `_gate.refresh` would do both in one, and it decides with the SAME deps (verify, netEntries,
      // origin, pins), so it is not a weakening. It was tried and reverted anyway.
      //
      // Why: an-invite-cannot-choose-your-relay.test.mjs guards this exact line by name — a slice that
      // stopped containing it "would leave every assertion below passing over nothing at all", and those
      // assertions are the ones that stop a crafted join link choosing a member's relay. Re-anchoring the
      // most security-critical test in the repo, and re-injecting the gate into its lift, to save one
      // round trip on a join is a bad trade. If this is ever done, do it as its own change with that test
      // rewritten first and audited on its own.
      //
      // verifyRelayIdentityDetailed tells "unreachable" apart from "answered, not ours" — the one bit
      // adoptInviteRelays lacked. The proof is passed straight to _isNetworkRelay so the address is
      // proved and admitted in ONE round trip, not two.
      let detail;
      try { detail = await verifyRelayIdentityDetailed(url); } catch (e) { detail = { proof: null, reached: false }; }
      if (detail.proof) {
        const ok = await _isNetworkRelay(cp, url, {
          verify: async () => detail.proof,
          netEntries: churchRelayNet,
          origin: _adoptionOrigin(),
          pins: CANONICAL_RELAY_PUBS,
        });
        if (ok) {
          if (!(window.Fellowship.relays || []).includes(url)) window.Fellowship.setRelays([...(window.Fellowship.relays || []), url]);
          _saveChurchBoxes(cp, [..._loadChurchBoxes(cp), url]);
          out.added.push(url);
          _clearInvitePending(cp, url);
          // The candidate set just grew: read the church's relay-net document again, fresh, so its own box is
          // adopted this session. Fire-and-forget; the follow flow never waits on it.
          try { const _p = adoptChurchNetDocAddresses(cp, { again: true }); if (_p && _p.catch) _p.catch(() => {}); } catch (e) {}
          return true;
        }
        out.refused.push(url);
        return false;
      }
      if (!detail.reached) {
        _storeInvitePending(cp, url);
        out.pending.push(url);
        return false;
      }
      out.refused.push(url);
      return false;
    };
    const got = await take(inviteUrl);
    // ?relayname= — the relay's STABLE directory name, because a self-hosted box behind a free tunnel gets a
    // new address on every restart and a printed slip's ?relay= goes dead. That is the ONLY thing the name
    // is for, so it is resolved only when the printed address did not work out — which is also what keeps
    // AUDIT-2026-07-29 S3 closed, below.
    //
    // THE INVITE'S OWN HOST IS NO LONGER THE RESOLVER (plan C5). It used to be asked first, on the argument
    // that ?relay= was added unverified two lines above so preferring it as a resolver "granted it nothing
    // it did not already have". C4 inverted that argument — an unproved address is now trusted with nothing
    // — and an invite that chooses both the question AND the answer is a redirect rather than a hint.
    //
    // S3 IS STILL CLOSED, and this is the line that keeps it closed. The finding was that a member of a
    // SELF-HOSTED congregation, joining from a printed slip, told the central host that this device exists,
    // that it is joining now, and which relay it is looking for — at the most sensitive moment there is.
    // Resolving only when the slip's own address did not work leaves that request unmade in exactly the case
    // S3 is about (the church's box is up at the printed address). When the address IS dead the old code
    // fell through to the shared directory too, so nothing was traded away for the line that went.
    if (got) {
      // M-7a: persist the relay name even on the fast path — the ?relay= address worked NOW, but a tunnel
      // restart will kill it. The name is what survives, and the member engine re-resolves it on dead boxes.
      const nm0 = s.match(/[?&]relayname=([^&\s]+)/);
      if (nm0) { try { const ns = JSON.parse(localStorage.getItem('trinityone.relaynames') || '{}'); ns[cp] = decodeURIComponent(nm0[1]); localStorage.setItem('trinityone.relaynames', JSON.stringify(ns)); } catch {} }
      return out;
    }
    const nm = s.match(/[?&]relayname=([^&\s]+)/);
    if (nm) {
      const relayName = decodeURIComponent(nm[1]);
      let hit = null;
      try { hit = await window.Fellowship.resolveRelayName(relayName); } catch (e) { hit = null; }
      // resolveRelayName already refuses anything that is not wss:// — a directory record is a stranger's
      // string, and this is the second half of L5.
      if (hit && hit.url) await take(hit.url);
      // M-7a: persist the relay name for this church so the member engine can re-resolve when the tunnel
      // address dies. The key name deliberately holds no id, so a PIN lock does not wipe it.
      try { const ns = JSON.parse(localStorage.getItem('trinityone.relaynames') || '{}'); ns[cp] = relayName; localStorage.setItem('trinityone.relaynames', JSON.stringify(ns)); } catch {}
    }
    if (out.refused.length) {
      try { window.dispatchEvent(new CustomEvent('trinity-relay-refused', { detail: { cp, urls: out.refused.slice() } })); } catch (e) {}
    }
    if (out.pending.length) {
      try { window.dispatchEvent(new CustomEvent('trinity-relay-pending', { detail: { cp, urls: out.pending.slice() } })); } catch (e) {}
    }
    return out;
  },
  removeRelay(url) { return window.Fellowship.setRelays(window.Fellowship.relays.filter(r => r !== url)); },

  // Resolve a church's memorable relay NAME to the relay's CURRENT wss:// url, via the shared directory.
  //
  // This is the way back for a member whose church runs its OWN relay: a fresh install only knows the shared
  // relays, so their 12 words restore the identity and find no church — through no fault of the words. A name
  // is stable across restarts where a tunnel URL is not, which is the whole reason the directory exists.
  //
  // L5: only ever adopt a wss:// url. A cleartext ws:// would put the whole church's fellowship traffic in the
  // open, and this input comes from a stranger's directory entry.
  //
  // C5 — WHO GATES THE ANSWER, AND WHY THE TWO CALLERS DIFFER. This returns a candidate; it does not admit
  // one. Its callers:
  //   • adoptInviteRelays() above, which verifies before adopting. That is the invite path C5 closes.
  //   • app/identity.jsx's "my church runs its own relay" box — the ONLY route back for a member with no old
  //     phone and nobody nearby to show them a QR. It is NOT verified, deliberately, and the reason is
  //     structural rather than an omission: at that moment this device follows no church, so there is no
  //     church signature to check against and the gate could only ever refuse. Gating it would delete the
  //     recovery route rather than harden it. What bounds the risk is C4: the address lands in the CANDIDATE
  //     list, and the publish set still admits nothing that has not proved itself, so a wrong answer here
  //     costs a wasted socket and no church data at all. The console's equivalent (connect-by-name) IS
  //     gated, because a console always knows which church it is.
  async resolveRelayName(name) {
    const h = String(name || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!h) return null;
    for (const u of CANONICAL_RELAYS) {
      const base = u.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/relay\/?$/i, '');
      try {
        // Promise.race, not just an AbortController: CapacitorHttp patches fetch on native and may ignore the
        // signal, so the race is what actually bounds a hung lookup on a phone.
        const ctrl = new AbortController();
        const to = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 6000);
        const r = await Promise.race([
          fetch(base + '/relay-names/resolve/' + encodeURIComponent(h), { cache: 'no-store', signal: ctrl.signal }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6500)),
        ]);
        clearTimeout(to);
        if (!r || !r.ok) continue;
        const j = await r.json();
        if (j && typeof j.url === 'string' && /^wss:\/\//i.test(j.url)) return { handle: h, url: j.url, pub: j.pub || '' };
      } catch (e) {}
    }
    return null;
  },

  // RESTORE: find what this identity already IS, from the relay.
  //
  // Until now nothing ever asked the relay for the member's OWN documents — the only authors:[pub] queries in
  // this file are DMs and the wallet. So even after re-deriving the right key from the 12 words, a member came
  // back with no churches and no name, because both were only ever kept in this device's localStorage. The data
  // was always published (announceMembership writes member:<cp>, publishProfile writes kind-0); nobody read it.
  //
  // Returns { churches: [hexpub], name } — churches are the ones this key has announced membership of, newest
  // first. Read-only: the caller decides what to do with them.
  toNpub(hex) { try { return npubEncode(hex); } catch (e) { return hex; } },   // hex -> npub, for the restore flow
  // UNVERIFIED (2026-07-26): the church half of this is NOT proven end-to-end. Driving it against a real relay
  // recovered the NAME (kind-0 is public) but zero churches, because a member's own kind-30078 docs are
  // read-gated — canRead grants them via `authed === e.pubkey`, i.e. only over a NIP-42-authenticated socket.
  // The harness read anonymously. In the app the key exists by this point (importMnemonic ran first) so the
  // pool should answer the challenge and the docs should arrive — but "should" is exactly the word that has
  // been wrong repeatedly today. Verify on a device with a real church before relying on it. If it turns out
  // the socket is not authenticated here, the fix is to force an auth round-trip before this read.
  async recoverIdentity(ms) {
    if (!sk) { try { await window.Fellowship.ready; } catch (e) {} }
    const me = pub;
    if (!me) return { churches: [], name: '' };
    const fold = _restoreFold();
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; try { sub.close(); } catch (e) {} resolve(); };
      const sub = pool.subscribeMany(churchRelays(), [
        { kinds: [30078], authors: [me] },   // every doc this key has written; we filter for member:<cp> below
        { kinds: [0], authors: [me] },       // the display name
      ], { onevent: fold.add, oneose: finish });
      setTimeout(finish, Math.max(2000, ms || 9000));   // a thin pipe must still finish, just with less
    });
    return fold.result();
  },

  // The one above is a single pass, and on a cold connection that is not enough — CONFIRMED on device: the
  // member's NAME came back (kind-0 is public) while their churches did not, because their own member: docs
  // are gated and the relay only serves them over a NIP-42-authenticated socket. Auth here is LAZY: the relay
  // challenges when a gated read is withheld, pool.automaticallyAuth signs it, and _armAuthRefetch re-runs the
  // church-doc subscriptions — but nothing re-runs a one-off query like ours, so the first pass is answered
  // with an empty EOSE and we conclude the member belongs to nothing.
  //
  // So: ask again. The second pass rides the connection the first pass just caused to authenticate. This is
  // why a restored member could see a message notification arrive from a church the app insisted they were not
  // in — the relay knew, the app had simply asked before it had proved who it was.
  async recoverIdentityRetry(tries, gap) {
    const n = Math.max(1, tries || 3);
    let best = { churches: [], name: '' };
    for (let i = 0; i < n; i++) {
      let r = { churches: [], name: '' };
      try { r = await window.Fellowship.recoverIdentity(i === 0 ? 7000 : 5000); } catch (e) {}
      if (r.name && !best.name) best.name = r.name;
      if (r.churches.length) { best.churches = r.churches; break; }   // gated docs arrived → done
      if (i < n - 1) await new Promise(res => setTimeout(res, gap || 2500));
    }
    return best;
  },

  // Seal MY display name for one church under its congregation key. This is what replaces putting the name in
  // a public profile: the relay stores ciphertext, and only people the church wrapped a key for can read it.
  // Silently does nothing when the church has not published a key yet (an older church, or before setup
  // finishes) — the caller still writes kind-0, so the name is never simply lost. AUDIT-2026-07-27.
  async publishSealedName(churchNpub, name) {
    const cp = toPub(churchNpub); if (!cp) return null;
    if (!sk) { try { await window.Fellowship.ready; } catch (e) {} }
    const ring = _nameKeys.get(cp) || [];
    if (!sk) return null;
    const nm = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const payload = _sealNameDoc(cp, nm, ring[0]);
    if (!payload) return null;
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000),
      tags: [['d', 'trinityone/name:' + cp], ['t', NET], ['church', cp]], content: payload }, sk);
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { return null; }
    _sealedNames.set(cp + '|' + pub, nm);
    _sealedMine.set(cp, nm + '|' + _ringId(cp));
    return evt;
  },
  // ONE NAME, FANNED OUT. A member belongs to one or more churches, and their name is theirs — not a different
  // name per church they have to remember to keep in step. The wire still carries a SEPARATE sealed copy per
  // church, deliberately: church A cannot read church B's copy, so two churches (or two mirror operators)
  // cannot match the same person up by comparing name ciphertext. One shared blob would hand them exactly that.
  // So the split stays on the wire and disappears in the app — set your name once, and it is re-sealed
  // everywhere you belong, including churches you join later and churches whose key arrives later.
  async syncSealedNames(churchNpubs) {
    const nm = ((window.Fellowship.myProfile || {}).name || '').trim();
    if (!nm) return 0;
    // EVERY church we are connected to, not just the ones that have handed us a congregation key. A member
    // awaiting approval has no such key BY DESIGN — giving them one would open the whole roster before they
    // are admitted — so keying the list on _nameKeys skipped exactly the people whose names a steward needs
    // most: the ones asking to join. publishSealedName already handles this, sealing to the CHURCH key
    // instead, and that fallback was unreachable because this caller never let it run.
    // Reported 2026-07-28: a phone joined as "Testi Bob" and showed on the console as Anon. Confirmed
    // against the relay — 19 members had a join document and only 18 had a name.
    const list = (churchNpubs && churchNpubs.length) ? churchNpubs : [...new Set([..._nameKeys.keys(), ..._docsHubs.keys()])];
    let n = 0;
    for (const c of list) {
      const cp = toPub(c) || c;
      if (!cp) continue;
      // A MISSING RING IS NOT THE SAME AS BEING PENDING. Dropping the old ring check let a pending member
      // publish (right), and also let an ADMITTED member republish while the ring was transiently empty —
      // a locked boot, or a warm buffer where the key had not been ingested yet. That fell through to the
      // church-key branch and replaced their good congregation-sealed name with one only the owner can read,
      // making them Anonymous to their whole congregation. Wait until the church's docs hub has actually
      // answered before concluding we have no key. AUDIT-2026-07-28.
      const ring = _nameKeys.get(cp) || [];
      if (!ring.length) {
        const hub = _docsHubs.get(cp);
        // AUDIT-2026-07-28 F12. `hub.eosed` alone is NOT evidence the church has no name key. The namekey
        // document is served only to an authenticated reader, and this hub routinely EOSEs BEFORE the NIP-42
        // round-trip lands on a fresh boot — the comment on pool.automaticallyAuth says so explicitly. So an
        // unauthenticated read and a genuinely keyless church are byte-identical, and taking the church-key
        // branch on that made an ADMITTED member Anonymous to their whole congregation. Exactly the rule the
        // same commit applied correctly to the clearance back-fill, three functions away, and not here.
        // eosedAt vs _relayAuthedAt, not booleans: hub.eosed is set once and never reset, so it survives the
        // post-auth refetch and a boolean would still be satisfied by the stale pre-auth answer.
        if (!hub || !hub.eosedAt || !_relayAuthedAt || hub.eosedAt < _relayAuthedAt) continue;
      }
      const stamp = nm + '|' + _ringId(cp);
      if (_sealedMine.get(cp) === stamp) continue;              // same name AND same key — nothing to redo
      try { if (await window.Fellowship.publishSealedName(cp, nm)) { _sealedMine.set(cp, stamp); n++; } } catch (e) {}
    }
    return n;
  },
  // Has this church published a name key we hold a copy of? NO UI CALLS THIS YET — the comment here used to
  // claim "the UI uses it to explain why a name is public", which was never true. Left in place because Stage 2
  // (dropping the cleartext name from kind-0) needs exactly this to tell a member whether their name is sealed
  // or still public, but until that screen exists this is an unused accessor and should be described as one.
  sealedNamesReady(churchNpub) { const cp = toPub(churchNpub); return !!(cp && (_nameKeys.get(cp) || []).length); },
  // publish this user's kind-0 profile (display name etc.) and cache it
  async setProfile(meta) {
    if (!sk) await window.Fellowship.ready;
    // NEVER PUBLISH OVER A PROFILE WE HAVE NOT READ. kind-0 is REPLACEABLE, and `prev` is our local cache —
    // empty on a restored or wiped phone. So a name-only patch (which is exactly what every restore does)
    // computed picture:'' and about:'' and published that over the member's real profile, destroying their
    // photo and clearing their directory opt-out on the relay. The 12-word restore used to be safe from this
    // only by accident: it called a function that did not exist, threw, and never reached here — fixing that
    // ReferenceError opened this.
    //
    // AUDIT-2026-07-28 F1. The first version of this guard DID NOT REFUSE. It waited six seconds and then
    // fell through and published the blank patch anyway — a wait that reads as protection and is not one,
    // and on the connections this product is built for, "the wait elapsed" is the ordinary path, not the
    // edge case. It was also skipped entirely once a name was known, because it required `profiles[pub]` to
    // be EMPTY: _recoverOwnName writes a name-only entry, so after a restore — the exact case it was written
    // for — the guard was false and the blank publish went straight out with no wait at all.
    //
    // Gate on the one fact that matters: has the relay ANSWERED about our own kind-0? _k0Seen is set both by
    // a kind-0 arriving and by EOSE, so "there is no profile yet" is an answer — which is what lets a
    // brand-new member through. (The console's publishProfile refused that case for a while and churches were
    // created nameless; this is the same mistake seen from the other side.)
    let known = !pub || _k0Seen.has(pub);
    if (!known) {
      try {
        window.Fellowship.requestProfiles([pub]);
        const t0 = Date.now();
        while (!_k0Seen.has(pub) && Date.now() - t0 < 6000) await new Promise(r => setTimeout(r, 150));
      } catch (e) {}
      known = _k0Seen.has(pub);
    }
    const prev = profiles[pub] || {};
    const p = {
      name: (meta.name != null ? meta.name : (prev.name || '')).trim(),
      // missing `about` keeps the stored one, '' clears it; either way capped to 160 - _profileAbout's rule,
      // inline for the reason given in _recoverOwnProfile
      about: (meta.about != null ? meta.about : (prev.about || '')).trim().slice(0, 160).replace(/[\uD800-\uDBFF]$/, ''),
      picture: (meta.picture != null ? meta.picture : (prev.picture || '')).trim(),
    };
    if (meta.av || prev.av) p.av = meta.av || prev.av;   // chosen symbol/monogram avatar
    // PINNED VERSE: undefined keeps the previous one, null clears it, anything malformed is treated as null.
    // The shape rule is _profilePin's, written inline ON PURPOSE (lifted harnesses, see _recoverOwnProfile).
    {
      const raw = meta.pinnedVerse !== undefined ? meta.pinnedVerse : prev.pinnedVerse;
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && typeof raw.ref === 'string' && typeof raw.text === 'string' && typeof raw.version === 'string'
          && raw.ref && raw.ref.length <= 80 && raw.text && raw.version.length <= 40) {
        p.pinnedVerse = { ref: raw.ref, text: raw.text.slice(0, 500).replace(/[\uD800-\uDBFF]$/, ''), version: raw.version };
      }
    }
    // THE PUBLISH DOOR (see _churchPhotosOff above). Carrying the old photo forward is what made every later
    // edit unpublishable once a church switched member photos off — the relay refused the whole event, so the
    // name change or the directory opt-out that the member actually came here to make never landed either.
    // Drop the photo instead: the church has said it does not want one, and a saved name beats a saved photo
    // that is refused. The member's symbol/initial takes its place, which is what they would have been shown.
    if (_churchPhotosOff() || _myPhotoReset()) { p.picture = ''; if (p.av) p.av = _stripPhoto(pub, p.av); }
    const hidden = (meta.hidden != null ? meta.hidden : prev.hidden);   // opt out of the member directory
    if (hidden) p.hidden = true;
    // NO AUTO-CLAIMED HANDLE FOR A MEMBER. This used to derive <name>@<relay-host> from the display name and
    // store it IN THE PROFILE, which meant the member's name travelled in a second field — so encrypting the
    // name would have protected one copy while publishing another, and the relay's /.well-known lookup turned
    // that handle into a name→identity oracle for anyone who could guess it. A church still claims a handle
    // (steward.src.js); a MEMBER does not need one, and it is the wrong thing to give a congregation whose
    // safety depends on not being enumerable. An existing handle is carried forward rather than stripped, so
    // nobody's verified name silently disappears — Stage 2 tombstones those deliberately. AUDIT-2026-07-27.
    // STAGE 2. A member's NAME no longer travels in kind-0. Stage 1 sealed it to the congregation and left the
    // cleartext copy sitting next to it, so the relay still held a named roster and the gate was only about who
    // was allowed to read it — one misconfigured relay, one mirror, one seized disk and the congregation is a
    // list of names again. The name now lives ONLY in the per-church sealed `name:` document and in this
    // device's own storage. Everything on screen still resolves it, because _openSealedName writes the opened
    // name into the same profiles map every screen already reads.
    // The carried-forward nip05 goes with it: a handle is <name>@<host>, so keeping it would publish the name
    // in a second field and make the whole exercise pointless. AUDIT-2026-07-27.
    // IDEMPOTENCE. This used to build a fresh kind-0 with a new created_at and publish it on EVERY call, with no
    // comparison against what it had already sent — so any caller that ran on a timer became a broadcast station.
    // Measured: 12 profile republishes a minute from the restore-recovery loop, each one delivered to every
    // member of the church on their batched {kinds:[0],authors:[…]} subscription, and to the steward console.
    // AUDIT-2026-07-26 CRITICAL 4. Re-sending an identical profile tells nobody anything, so it is now a no-op;
    // any real edit differs and still goes out. Scoped to this session (and only recorded after a publish that
    // did not throw), so a relay that lost the doc is still re-served on the next launch or the next real edit.
    // What we PUBLISH is deliberately narrower than what we keep. `p` stays whole for this device (and for the
    // seal); the wire copy carries no name and no handle.
    const wire = { about: p.about, picture: p.picture };
    if (p.av) wire.av = p.av;
    if (p.hidden) wire.hidden = true;
    if (p.pinnedVerse) wire.pinnedVerse = p.pinnedVerse;   // NEVER `name` here (Stage 2)
    const body = JSON.stringify(wire);
    // AN IDENTICAL WIRE COPY IS A REASON NOT TO PUBLISH. IT IS NOT A REASON TO DROP THE SAVE.
    // Audit 2026-09-04, and it was wrong in two ways at once.
    //
    // Since Stage 2 the NAME does not travel in kind-0 — `wire` is about/picture/av/hidden only. So an
    // ordinary name change leaves `body` byte-identical, and this `return null` fired BEFORE the local write,
    // `syncSealedNames()` and localStorage below. Two consequences, both silent: the member's SECOND name
    // edit in a session was dropped entirely — never stored, never re-sealed, never sent to the church — and
    // the screen, which reads this return, said "Couldn't save your profile — your church still sees the old
    // name" about the one edit that had nothing to publish and had lost nothing.
    //
    // Skip the PUBLISH, keep everything else.
    const wireUnchanged = (_profilePubFor === pub && _profilePubBody === body);
    // REFUSE THE WIRE COPY — not the whole call. Since Stage 2 the NAME does not travel in kind-0 at all: it
    // goes out sealed, through syncSealedNames below. So refusing outright to protect kind-0 would leave a
    // member on a slow link unable to tell their congregation what they are called, which is the one thing
    // they set — a worse failure than the one being fixed, and aimed at exactly the same people. Everything
    // local still happens; only the replaceable publish is withheld.
    let evt = null, sent = false, lost = false, queued = false;   // `lost` = a field that TRAVELS did not reach the relay; `queued` = it is in the outbox, waiting for signal
    if (wireUnchanged) {
      // nothing on the wire changed, so there is nothing to publish and nothing to lose; the name half below
      // still runs, and still re-seals.
    } else if (known) {
      evt = finalizeEvent({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: body }, sk);
      sent = true;
      // A NEWER EDIT REPLACES AN OLDER QUEUED ONE (G2 2.5). Same replaceable document; the older could only be
      // refused as stale, burning tries, or land after this one somewhere and undo it.
      { const n0 = _outbox.length; _outbox = _outbox.filter(o => !(o && o.profile && o.evt && o.evt.pubkey === pub)); if (_outbox.length !== n0) _outboxSave(); }
      try { await _publishAny(profilePublishRelays(), evt); }
      catch (e) {
        sent = false; lost = true; console.warn('[fellowship] profile publish failed', e);
        // NO SIGNAL IS NOT A REFUSAL: QUEUE IT (G2 2.5, owner 2026-10-27). The note below ("nothing retries")
        // was true when it was written; now the edit goes in the outbox and the flush sends it to the same set
        // a live save uses (profilePublishRelays, worked out at send time). A relay that READ it and said no is
        // still a refusal — retrying reproduces it — so that one is not queued and keeps its sentence.
        // NOT a gate refusal either: "none of your church's relays could be proved" is a configuration problem a
        // steward fixes, not signal, so it keeps its own sentence below rather than a promise to send later.
        // So only the two outcomes signal fixes are queued: nobody answered in time, or no socket opened at all.
        if (_pubReason(e) === 'unconfirmed' || (e && e.unsent && isConnectionFailure(e) && !isNoNetworkRelay(e))) {
          _outbox.push({ evt, groupId: null, profile: true, at: Math.floor(Date.now() / 1000), tries: 0, relays: [] });
          _outboxSave();
          queued = true; lost = false;
          // SAID HERE, ONCE, as the failure sentence is (the callers stay quiet on `queued`). On the directory switch
          // — a privacy control — the state they are actually in comes first, until it lands.
          {   // ANY queued edit says so (F5) — something that travels changed, or nothing would have been published
            try { if (window.trinityToast) window.trinityToast(meta && meta.hidden === true
              ? 'Waiting for signal — you’re still listed in the directory until this reaches your church.'
              : meta && meta.hidden === false
              ? 'Waiting for signal — you’re still hidden from the directory until this reaches your church.'
              : 'Waiting for signal — your profile change will reach your church when this phone has signal.'); } catch (x) {}
          }
        } else
        // SAY SO. The withheld branch below already tells the member, and this one — the publish we DID
        // attempt and that no relay accepted — said nothing at all, while the change was still written to
        // this device. So the switch sat in its new position and the church went on seeing the old profile.
        // `hidden` is the one that matters: it is a privacy control, and a member told they are hidden from
        // the directory while still being listed has been misled about something they chose deliberately.
        if (['about', 'picture', 'av', 'hidden'].some(k => meta && meta[k] != null) || (meta && meta.pinnedVerse !== undefined)) {
          // WHICH WAY THE SWITCH WAS MOVED DECIDES THE SENTENCE, and this branched on `meta.hidden != null`.
          // `false != null` is TRUE, and `hidden: false` is exactly what DirectoryToggle.flip sends when a
          // member asks to be listed again — so a member who tapped "show me in the directory", and whose
          // publish was then refused, was told "you are still listed in the directory for now". They are not.
          // The church still holds the OLD kind-0, the one carrying `hidden: true`, so they are still HIDDEN:
          // the precise state they had just asked to leave, reported to them as its opposite. Wrong in the one
          // direction that matters, on the one control here that is a privacy choice. AUDIT-2026-08-30.
          let why = 'Couldn’t save your profile details — this phone can’t reach your church’s relay right now.';
          // ⚠ NEITHER SENTENCE PROMISES A LATER SAVE ANY MORE. Both used to end by telling the member it would
          // save once they were back online. Nothing retries: no queue entry, no listener, and reconnecting
          // changes nothing — measured, one publish attempt before and one after. The change only ever reaches
          // the church BY ACCIDENT, if the member later edits their profile again and the unsent `hidden`
          // rides out with that edit, because `_profilePubBody` is recorded only after a publish that did not
          // throw. So the reassurance did the opposite of its job: this is the one PRIVACY control here, the
          // member had just been told the true state ("you are still listed"), and was then told to stop
          // worrying about it. Tell them to try again — the only thing that actually works.
          // Owner's decision, 2026-09-15. If a retry is ever built, the reassurance comes back WITH it.
          // ⚠ WHAT TO DO ABOUT IT DEPENDS ON WHY IT FAILED, and the answer is already in `e`. The first version of
          // this fix replaced "It will save when you’re back online" (a promise nothing keeps) with "Try again
          // when you have a signal" — which is itself false for two of the three outcomes `_publishAny`
          // produces, and the review of that fix caught it:
          //   · not-sent   — nothing left this phone: no relay could be PROVED to be ours. The signal may be
          //                  perfect. reference/RELAY-ADMISSION.md forbids softening this one; it is a
          //                  configuration problem and only a steward can fix it.
          //   · refused    — a relay READ the event and said no. A better signal reproduces it for ever.
          //   · unconfirmed— nobody answered in time. This is the one a signal actually fixes.
          // `_pubReason(e)` is the classifier ten sibling writers already use; this branch was discarding the
          // error object entirely. The state half of the sentence is unchanged and still comes first, because
          // on a privacy control the member's first question is which way round they currently are.
          const _why = _pubReason(e);
          const _advice = _why === 'not-sent'
            ? 'It didn’t leave this phone — none of your church’s relays could be confirmed. Ask a steward.'
            : _why === 'refused'
            ? 'Your church’s relay refused it, so trying again won’t help. Ask a steward.'
            : 'Try again when you have a signal.';
          if (meta && meta.hidden === true) why = 'Couldn’t save that — you are still listed in the directory. ' + _advice;
          else if (meta && meta.hidden === false) why = 'Couldn’t save that — you are still hidden from the directory. ' + _advice;
          else why = 'Couldn’t save your profile details. ' + _advice;
          try { if (window.trinityToast) window.trinityToast(why); } catch (x) {}
        }
      }
    } else {
      // A silent refusal is the console's publishProfile bug in a new place: the sheet closes, the change
      // never reached the network, and nothing said so. Only speak up about a field that actually travels in
      // kind-0 — a name-only save has lost nothing, so saying "not saved" about it would be a lie.
      console.warn('[fellowship] profile publish withheld — our own kind-0 has not arrived, publishing now would blank it');
      if (['about', 'picture', 'av', 'hidden'].some(k => meta && meta[k] != null) || (meta && meta.pinnedVerse !== undefined)) {
        lost = true;
        try { if (window.trinityToast) window.trinityToast('Your photo and profile details aren’t saved yet — this phone is still connecting to your church’s relay. Try again in a moment.'); } catch (x) {}
      }
    }
    if (sent) { _profilePubFor = pub; _profilePubBody = body; }
    profiles[pub] = p; window.Fellowship.myProfile = p;
    // the name changed → re-seal it in every church we belong to, so the copies can never drift apart
    if (p.name) setTimeout(() => { try { window.Fellowship.syncSealedNames(); } catch (x) {} }, 0);
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch {}
    window.dispatchEvent(new CustomEvent('trinity-profiles', { detail: { pubkey: pub } }));
    // WHAT THE SCREEN IS ASKING IS "DID MY CHANGE SAVE?", and this used to answer with the event object — set
    // the moment we DECIDED to publish, never cleared when the publish was refused. So "Profile saved"
    // appeared over a kind-0 no relay accepted, which is precisely the failure the caller's own comment says
    // it was fixed to stop. Answer the question actually asked: truthy unless something that travels was
    // lost. A name-only edit is a success — the name goes out sealed, through syncSealedNames above.
    if (lost) return null;
    if (queued) return { queued: true, evt };   // NOT "saved": the caller says it is waiting to send
    return evt || true;
  },

  // fetch kind-0 for pubkeys we haven't resolved yet; fires 'trinity-profiles' on arrival
  requestProfiles(pubkeys) {
    _ensureCrossChurchNames(pubkeys);
    // Refetch only what we have NEVER resolved. This used to refetch anything cached without a name, which was
    // reasonable while names lived in kind-0 — but since Stage 2 no member's kind-0 has one, so every member of
    // the church qualified in every 250 ms batch window, for ever: a permanent re-subscribe churn that would
    // look like a network problem and never be traced back to here. A member who later picks a name republishes
    // their sealed `name:` doc, which arrives on the docs hub, so nothing depends on re-asking. AUDIT-2026-07-27.
    const need = [...new Set(pubkeys)].filter(pk => pk && !pendingProfiles.has(pk) && !_k0Seen.has(pk));
    if (!need.length) return;
    need.forEach(pk => { pendingProfiles.add(pk); _profQueue.add(pk); });
    if (!_profTimer) _profTimer = setTimeout(_flushProfiles, 250);   // fixed window (don't reset) so a steady stream still flushes promptly
  },

  // publish a message to a group (kind 1, tagged with the network + group ids)
  async publishMessage(groupId, content, extraTags = [], opts = {}) {
    if (!sk) await window.Fellowship.ready;
    const cp = window.Fellowship.churchPub;
    const churchTag = cp ? [['p', cp]] : [];
    let body = content, encTag = [];
    const gkey = (_gkeys[_gkKey(window.Fellowship.churchPub, groupId)] || [])[0];   // encrypted group → seal under THIS church's CURRENT key, i.e. ring[0] (H5)
    // NEVER SEND IN CLEAR TO A ROOM THAT SAYS IT IS ENCRYPTED.
    //
    // This used to be `if (gkey) { …encrypt… }` and nothing else: the send consulted only whether THIS member
    // happened to hold a key, and never the room's own setting. So a member who did not have the key — newly
    // admitted and the envelope not yet arrived, skipped by the console's per-member sealing, or left behind
    // by a rotation that failed silently — typed into a room labelled "End-to-end encrypted" and the words
    // went to the relay in plain text. Reading fails safe in that state (an undecryptable message is simply
    // not shown); writing failed open, which is the wrong way round, and the member had no way to know.
    //
    // Refusing is not the pleasant option, but the alternative is publishing something the member believed
    // was protected, and no later fix can un-publish it. The words are handed back to the composer rather
    // than queued: a queued copy would go out in clear on the next flush, which is the same leak, delayed.
    // opts.encrypted is what the CALLER knows — the room screen has it from the live subscription. See
    // _wantsEncrypted: the cache alone answered "no" whenever it had no answer at all.
    const wantsEnc = _wantsEncrypted(groupId, opts.encrypted);
    if (wantsEnc && !gkey) return { _refused: 'nokey' };
    // LEAVING THIS CHURCH: nothing new is posted to it while the Leave waits for signal (owner 2026-10-27).
    if (cp && _leavingFor(cp)) return { _refused: 'leaving' };
    // THE QUEUE IS FULL: refuse THIS message, now, while the words are still in the composer — never drop an
    // older one to make room (stress batch 3, 6b). The caller hands the words back.
    if (_outboxFull()) return { _refused: 'queue-full' };
    if (_failedFull()) return { _refused: 'failed-full' };   // the didn't-send bin is full: refuse the new one, never evict
    if (gkey) {
      try { body = nip44e(content, gkey); encTag = [['enc', '1']]; }
      catch (e) {
        // The seal threw. Before, this was swallowed and the loop fell through to sending `content` as-is.
        if (wantsEnc) return { _refused: 'sealfailed' };
      }
    }
    // opts.card (share-chat-cards 2026-11-17): a member-shared verse/commentary rides as a ['card','1',json] tag —
    // the same rich-message shape the church's finance statements use — with `content` still the plain words, so
    // a build without cards and the steward console read the text. In a SEALED room the json is sealed under the
    // same key as the body (see _openCardTags); if that seal fails in a room that wants encryption, nothing is sent.
    let cardTags = [];
    const card = opts.card ? _chatCardClean(opts.card) : null;
    if (card) {
      const js = JSON.stringify(card);
      if (encTag.length) {
        try { cardTags = [['card', '1', nip44e(js, gkey), 'enc']]; }
        catch (e) { if (wantsEnc) return { _refused: 'sealfailed' }; }
      } else cardTags = [['card', '1', js]];
    }
    const evt = finalizeEvent({
      kind: 1, created_at: Math.floor(Date.now() / 1000),
      tags: [['t', NET], ['t', groupId], ...churchTag, ...encTag, ...extraTags, ...cardTags], content: body,
    }, sk);
    // UX-AUDIT-2026-07-20 E1: this swallowed the failure to a console.warn and returned the event anyway, so
    // the UI could not tell a delivered message from a lost one — the composer cleared, no bubble appeared,
    // and a prayer request typed on a bad connection was simply gone with no error. Reading is genuinely
    // offline-first; writing was not. `_delivered` lets the caller keep the member's words when we couldn't
    // send them. (A persisted outbox with retry is the fuller fix; this closes the silent-loss hole.)
    // E1: queue FIRST, then attempt delivery. If the attempt fails the message stays queued and is retried
    // on the next reconnect, online event or tick — so it eventually arrives instead of being lost. The UI
    // renders queued items as pending bubbles (outboxFor), and the relay's echo removes them by id.
    const msgRelays = publishSetFor(cp);
    // INTENT, NOT A SNAPSHOT: the church is stored and the flush works the relays out when it sends (see
    // _outboxRelays). `relays` stays in the shape, empty, for anything that reads it.
    _outbox.push({ evt, groupId, cp: cp || '', at: Math.floor(Date.now() / 1000), tries: 0, relays: [] });
    _outboxSave();
    try {
      // _publishBounded, not raw Promise.any: a socket that never opens leaves Promise.any pending forever,
      // so offline the await never settled — `_delivered` was never set false and the "No signal, we'll send
      // it when you're back" toast never fired in exactly the offline case it's for. Bounded → the signal
      // always arrives within 12s; the message is already queued above, so the 45s flush is the retry path.
      await _publishBounded(msgRelays, evt);
      evt._delivered = true;
      _outbox = _outbox.filter(o => o.evt.id !== evt.id); _outboxSave();
    } catch (e) {
      console.warn('[fellowship] publish failed — queued for retry', e);
      evt._delivered = false;   // still queued; the composer no longer needs to hand the words back
    }
    return evt;
  },
  // EDIT one of MY OWN already-sent group messages, in place (KIND_EDIT — see the EDITING block beside NET). Text only. It never
  // creates a bubble: readers fold it onto the message named by ['e', origId], newest edit wins, and only if the edit's author
  // is the message's author. Sealed under the room's CURRENT key exactly as publishMessage seals (so an edit in an encrypted
  // room is ciphertext on the relay); refused, never sent in clear, when the room wants encryption and this phone has no key.
  // opts.encrypted = what the screen knows (as publishMessage); opts.privateRoom (invite-only/team) is accepted now that the
  // relay's KIND_EDIT read gate serves these only to members (owner 2026-12-08 enabled edit in private/team rooms; the
  // pre-2026-07-29-relay R2 leak cannot occur on the current fleet). An edit in an UNSEALED private room goes out in clear,
  // exactly as that room's own messages already do. Queued first (edit:true: never drawn as a pending bubble).
  async editMessage(groupId, origId, newText, opts = {}) {
    if (!sk) await window.Fellowship.ready;
    const text = typeof newText === 'string' ? newText.trim() : '';
    if (!groupId || !origId || !text) return { _refused: 'empty' };
    const cp = window.Fellowship.churchPub;
    const churchTag = cp ? [['p', cp]] : [];
    const gkey = (_gkeys[_gkKey(cp, groupId)] || [])[0];
    const wantsEnc = _wantsEncrypted(groupId, opts.encrypted);
    if (wantsEnc && !gkey) return { _refused: 'nokey' };
    if (cp && _leavingFor(cp)) return { _refused: 'leaving' };
    if (_outboxFull()) return { _refused: 'queue-full' };
    if (_failedFull()) return { _refused: 'failed-full' };
    let body = text, encTag = [];
    if (gkey) {
      try { body = nip44e(text, gkey); encTag = [['enc', '1']]; }
      catch (e) { if (wantsEnc || opts.privateRoom) return { _refused: 'sealfailed' }; }
    }
    const evt = finalizeEvent({
      kind: KIND_EDIT, created_at: Math.floor(Date.now() / 1000),
      tags: [['e', origId], ['t', NET], ['t', groupId], ...churchTag, ...encTag], content: body,
    }, sk);
    _outbox.push({ evt, groupId, cp: cp || '', edit: true, at: Math.floor(Date.now() / 1000), tries: 0, relays: [] });
    _outboxSave();
    try {
      await _publishBounded(publishSetFor(cp), evt);
      evt._delivered = true;
      _outbox = _outbox.filter(o => o.evt.id !== evt.id); _outboxSave();
    } catch (e) {
      console.warn('[fellowship] edit publish failed — queued for retry', e);
      evt._delivered = false;
    }
    return evt;
  },
  // the queue, for the UI: pending messages for one group (oldest first), and a change subscription
  // Is this church's join announce still waiting to send? The pending screen used to say "has been sent" in
  // the past tense with the publish result discarded, which is the one claim it could not make.
  joinQueued(npubOrHex) { const cp = toPub(npubOrHex); return !!(cp && _outbox.some(o => o && o.join === cp && _mine(o))); },   // this identity's (owner 2026-10-27)
  // Is this identity leaving this church — a Leave queued and not yet delivered, or delivered this launch?
  leaving(npubOrHex) { const cp = toPub(npubOrHex); return !!(cp && _leavingFor(cp)); },
  // Is the Leave still WAITING to be sent (the "Leaving…" row)? Narrower than leaving(): once delivered it is false.
  leaveQueued(npubOrHex) { const cp = toPub(npubOrHex); return !!(cp && _outbox.some(o => o && o.leave === cp && _mine(o))); },
  // AN EXPLICIT RE-FOLLOW ENDS A LEAVE — the only thing that does (owner 2026-10-27). followChurch calls this
  // before it announces. A queued tombstone is withdrawn (they have changed their mind before it went), and the
  // delivered-this-launch mark is lifted so the announce that follows is let through.
  clearLeaving(npubOrHex) {
    const cp = toPub(npubOrHex); if (!cp) return false;
    const had = _leavingFor(cp);
    if (pub) _left.delete(cp + '|' + pub);
    const n = _outbox.length;
    _outbox = _outbox.filter(o => !(o && o.leave === cp && _mine(o)));   // only this identity's Leave
    if (_outbox.length !== n) _outboxSave();
    return had;
  },
  // …and whether we GAVE UP on it. _outboxFlush moves a permanently-refused item out of _outbox and into
  // _outboxFailed, so joinQueued alone reads false in that case and the screen falls through to "has been
  // sent — a steward usually lets people in within a day." Nothing is retrying and that day never comes.
  // Three states, three answers: queued (trying), failed (stopped), neither (it landed).
  joinFailed(npubOrHex) { const cp = toPub(npubOrHex); return !!(cp && _outboxFailed.some(o => o && o.join === cp && _mine(o))); },
  // …and whether a relay has ACCEPTED this identity's announce for this church — the positive fact the pending
  // screen must have before it says "sent". Neither of the two above answers that: an empty queue is also what
  // a join that was never attempted looks like. See JOINSENT_KEY.
  joinSent(npubOrHex) { const cp = toPub(npubOrHex); return !!(cp && _joinSentFor(cp)); },
  // …and whether a join was asked for while this phone could not sign — a promise waiting on the PIN. Not the
  // same as joinQueued: nothing is in the outbox yet, and nothing will be until the right key arrives.
  joinIntent(npubOrHex) { const cp = toPub(npubOrHex); return !!(cp && _joinIntents.some(i => i.cp === cp)); },
  // Try a refused join again, at the member's request — the announce is the only thing that makes them
  // visible, so "we stopped trying" must come with a way to start again.
  //
  // DISCARD the old event and re-announce, rather than requeue it (which is what `requeue` does for a chat
  // message, where the member's actual words must be preserved). Two reasons this one is different:
  //   - the announce is addressable (d=member:<cp>) and carries no content worth keeping, so a fresh event
  //     is strictly better than the stale one;
  //   - a replaceable event with an old created_at can legitimately be refused as older than what the relay
  //     already holds — retrying the stale bytes is the one thing that reliably fails again.
  // Requeuing it also leaves a second, doomed entry alongside the fresh announce: it fails, lands back in
  // _outboxFailed, and joinFailed() goes true again on a join that actually succeeded.
  retryJoin(npubOrHex) {
    const cp = toPub(npubOrHex); if (!cp) return false;
    const had = _outboxFailed.some(o => o && o.join === cp && _mine(o));
    if (!had) return false;
    _outboxFailed = _outboxFailed.filter(o => !(o && o.join === cp && _mine(o)));
    _outbox = _outbox.filter(o => !(o && o.join === cp && _mine(o)));   // no stale duplicate racing the fresh one
    _outboxSave();
    return true;
  },
  outboxFor(groupId) { return [
    ..._outbox.filter(o => o.groupId === groupId && !o.edit && _mine(o)).map(o => ({ ...o.evt, _pending: true, _tries: o.tries || 0 })),
    ..._outboxFailed.filter(o => o.groupId === groupId && !o.edit && _mine(o)).map(o => ({ ...o.evt, _failed: true, _reason: o.lastError || '' })),
  ]; },   // an EDIT (edit:true) is never drawn as its own pending bubble: it rewrites an existing one
  // The DM thread's equivalent of outboxFor(groupId). A private conversation is keyed by the PEER, not by a
  // group id, so without this the queue exists and the member still stares at an empty thread — the same
  // silence with extra steps. Same shape as outboxFor so the screen can share one rendering path.
  outboxForPeer(peerPub) { const p = toPub(peerPub) || peerPub; return [
    ..._outbox.filter(o => o.peer === p && !o.wrap && !o.edit && _mine(o)).map(o => ({ ...o.evt, _pending: true, _tries: o.tries || 0 })),
    ..._outboxFailed.filter(o => o.peer === p && !o.edit && _mine(o)).map(o => ({ ...o.evt, _failed: true, _reason: o.lastError || '', _permanent: !!o.permanent })),
  ]; },
  dmPlaintextOf(id) { return _dmPlain.get(id) || ''; },
  outboxCount() { return _outboxMineMsgCount(); },   // this identity's (another's parked entries are not theirs to wait on)
  // the didn't-send bin, for the threads' notice: this identity's count, and where the notice starts / the cap is
  failedCount() { return _failedCount(); }, failedWarnAt() { return FAILED_WARN; }, failedMax() { return FAILED_MAX; },
  onOutbox(fn) { _outboxSubs.add(fn); return () => _outboxSubs.delete(fn); },
  flushOutbox() { return _outboxFlush(); },
  // give up on one queued message (the member chose to discard it)
  dropQueued(id) { _outbox = _outbox.filter(o => o.evt.id !== id && o.twin !== id);   // a discarded message takes its gift-wrap legs with it
    _outboxFailed = _outboxFailed.filter(o => o.evt.id !== id); _dmPlain.delete(id); _outboxSave(); },
  // retry something we gave up on, at the member's request
  requeue(id) { const f = _outboxFailed.find(o => o.evt.id === id); if (!f) return false; _outboxFailed = _outboxFailed.filter(o => o.evt.id !== id); f.tries = 0; f.failed = false; _outbox.push(f); _outboxSave(); _outboxFlush(); return true; },

  // ── direct messages (1:1, encrypted) ──
  // NIP-04 encrypted kind-4: the content is private to the two parties; the relay sees only that two
  // pubkeys are talking (full metadata privacy = NIP-17, a later/Stage-6 upgrade). Peer = a hex pubkey.
  // A DM THAT QUOTES ANOTHER DM. The reply reference goes INSIDE the ciphertext, not into an `e` tag the way
  // group messages do it. A kind-4's tags are public, so a NIP-10 reply tag would publish "these two
  // ciphertexts are part of one exchange" to anyone holding the relay — real metadata about a private
  // conversation, in a product whose threat model is a seized relay. Encrypted, it costs nothing.
  //
  // Backward compatible in BOTH directions: every DM ever sent is a bare string, so a body that does not
  // parse as an envelope is simply the message; and an older build receiving an envelope shows the JSON
  // rather than losing the words. Hence `t` carries the full text and nothing is stored only in the wrapper.
  // `meta` (church event messages, 2026-10-14) ADDS two optional fields to the same v:1 envelope: `nr:1` =
  // "announcement, no replies" and `ev` = the event id it is about. Additive only: an older build reads `t`
  // and ignores the rest; a body with neither a reply nor meta is still the bare string.
  // `meta.card` (share-chat-cards 2026-11-17) ADDS `cd`: a member-shared verse/commentary card, inside the
  // ciphertext like everything else here. Additive in the same way: `t` still carries the full words, so an older
  // build and the steward console's own unwrap show the text. The cleaner is inline (same reason as the care
  // offer) and is kept in step with _chatCardClean above.
  // B6: the DM-seen marker writer (see _dmSeenNote), reachable from subscribeThread/subscribeDMs the same
  // way _dmUnwrap is — through window.Fellowship. Tests lift those two subscriptions out of the bundle with
  // a hand-stubbed window.Fellowship, and a bare module-name call inside them would throw there (the same
  // trap the MEMHUB_KEY literal note records), so the call sites guard on the property existing.
  _dmSeen: _dmSeenNote,
  _dmWrap(text, replyTo, meta) {
    const hasR = !!(replyTo && replyTo.id);
    const nr = !!(meta && meta.noReply), ev = meta && meta.eventId ? String(meta.eventId).slice(0, 64) : '';
    const cx = meta && meta.careOffer;   // care offer: self-contained here (no helper) so a test can lift this function alone
    const co = cx && cx.needId && /^\d{4}-\d{2}-\d{2}$/.test(String(cx.isoDate || '')) ? { n: String(cx.needId).slice(0, 64), d: String(cx.isoDate) } : null;
    const kx = meta && meta.card;
    const ed = meta && meta.editOf ? String(meta.editOf).slice(0, 64) : '';   // an EDIT of the DM whose cid this is: `t` is the NEW text
    let cd = null;
    if (kx && typeof kx === 'object' && !Array.isArray(kx) && (kx.type === 'verse' || kx.type === 'commentary')) {
      cd = { type: kx.type };
      for (const [k, n] of [['ref', 120], ['text', 4000], ['version', 40], ['source', 120], ['credit', 1000]]) { const v = typeof kx[k] === 'string' ? kx[k].replace(/[\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, '') : ''; if (v && v.length <= n) cd[k] = v; }   // bidi/zero-width stripped, as _chatCardClean
      if (!cd.text) cd = null;
    }
    if (!hasR && !nr && !ev && !co && !cd && !ed) return text;
    try {
      const o = { v: 1, t: String(text) };
      if (ed) o.ed = ed;
      if (hasR) o.r = String(replyTo.id).slice(0, 64);
      if (nr) o.nr = 1;
      if (ev) o.ev = ev;
      if (co) o.co = co;
      if (cd) o.cd = cd;
      return JSON.stringify(o);
    } catch (e) { return text; }
  },
  _dmUnwrap(body) {
    if (typeof body !== 'string' || body[0] !== '{') return { text: body, replyTo: null, noReply: false, eventId: null, careOffer: null };
    try {
      const o = JSON.parse(body);
      if (o && o.v === 1 && typeof o.t === 'string') {
        const kx = o.cd;
        let card = null;
        if (kx && typeof kx === 'object' && !Array.isArray(kx) && (kx.type === 'verse' || kx.type === 'commentary')) {
          card = { type: kx.type };
          for (const [k, n] of [['ref', 120], ['text', 4000], ['version', 40], ['source', 120], ['credit', 1000]]) { const v = typeof kx[k] === 'string' ? kx[k].replace(/[\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, '') : ''; if (v && v.length <= n) card[k] = v; }   // bidi/zero-width stripped, as _chatCardClean
          if (!card.text) card = null;
        }
        return { text: o.t, replyTo: o.r || null, noReply: o.nr === 1, eventId: o.ev || null, careOffer: o.co && o.co.n && /^\d{4}-\d{2}-\d{2}$/.test(String(o.co.d || '')) ? { needId: String(o.co.n).slice(0, 64), isoDate: String(o.co.d) } : null, ...(card ? { card } : {}), ...(typeof o.ed === 'string' && o.ed ? { edit: o.ed.slice(0, 64) } : {}) };
      }
    } catch (e) {}
    return { text: body, replyTo: null, noReply: false, eventId: null, careOffer: null };
  },
  _unwrapDM(wrap) { return _unwrapDM(sk, wrap); },
  // Is this kind-4 (from another member) an EDIT of an earlier DM? -> the cid it edits, else null. For the background notification reader, which
  // must not wake the phone for an edit (owner 2026-12-08). Decrypts with this identity's key; never throws.
  async _dmEditOf(e) { try { return window.Fellowship._dmUnwrap(await _dmDecrypt(sk, e.pubkey, e.content)).edit || null; } catch (err) { return null; } },
  async sendDM(peerPub, content, replyTo, meta) {
    if (!sk) await window.Fellowship.ready;
    if (_outboxFull()) return { _refused: 'queue-full' };   // see publishMessage: refuse the new one, never drop an old one
    if (_failedFull()) return { _refused: 'failed-full' };
    const body = window.Fellowship._dmWrap(content, replyTo, meta);
    let ciphertext; try { ciphertext = _dmEncrypt(sk, peerPub, body); } catch (e) { console.warn('[fellowship] DM encrypt failed', e); return null; }
    const _ts = Math.floor(Date.now() / 1000);
    // The rumor is built FIRST so its id can ride the kind-4 as the correlation id (['cid', rumorId]). Its p-tag is
    // INSIDE the encryption (it is how the sender's own self-copy knows which thread it belongs to); the wrap's
    // outer p-tag is the recipient only.
    const rumor = _nip59Rumor({ kind: 14, created_at: _ts, tags: [['p', peerPub]], content: body }, sk);
    const evt = finalizeEvent({ kind: 4, created_at: _ts, tags: [['p', peerPub], ['cid', rumor.id]], content: ciphertext }, sk);
    // QUEUE FIRST, THEN ATTEMPT — the same rule as a group message (see the E1 note on the other
    // _outbox.push), and it took until simulation round 6 to apply it here. A DM had no queue at all: the
    // caller cleared the composer, this function computed _delivered, and NOBODY READ IT. Six phones in a
    // congregation of twenty hit a socket that could hear but not speak, and every private message they wrote
    // simply ceased to exist — five letters from one member, including a condolence note to a man four months
    // widowed; four from a 16-year-old to her own father. None of them was told. That state shipped on
    // 10 June 2026, the day direct messages were built, and a commit on 20 July titled "stop losing messages"
    // claimed in its own text to have fixed sendDM while touching only the group composer.
    //
    // WHAT MAKES THIS SAFE ON A SEIZED PHONE, which is the reason it was not done casually: the queued
    // content is ALREADY the NIP-04 ciphertext, encrypted to the pair. Nothing is written to disk that was not
    // going to be written to a relay, and the plaintext never leaves memory. The sender can still read their
    // own pending message because the conversation key is symmetric, so a "waiting to send" bubble can show
    // the real words without ever persisting them.
    _outbox.push({ evt, groupId: null, peer: peerPub, ...(meta && meta.editOf ? { edit: true } : {}), at: Math.floor(Date.now() / 1000), tries: 0, relays: dmSendRelays(peerPub) });   // edit:true — an edit is never drawn as its own pending bubble
    // THE GIFT-WRAP LEGS ARE QUEUED WITH IT — built ONCE here (a retry republishes these exact events: a re-wrap would
    // be a new id and a new key, and break the sender's own dedup) and persisted in the same save as the kind-4, so a
    // message composed offline keeps all three legs across a restart. They are flagged `wrap` (not counted, not drawn,
    // not "didn't send" if refused) and carry the real `owner`, since a wrap's author is a random key. Building them
    // can never harm the kind-4 above: any failure here just means no wraps, and the kind-4 carries the message.
    try {
      for (const r of (peerPub === pub ? [pub] : [peerPub, pub])) {
        const w = _nip59Wrap(_nip59Seal(rumor, sk, r), r);
        _outbox.push({ evt: w, groupId: null, peer: peerPub, wrap: true, ...(meta && meta.editOf ? { edit: true } : {}), owner: pub, twin: evt.id, at: Math.floor(Date.now() / 1000), tries: 0, relays: dmSendRelays(peerPub) });
      }
    } catch (e) { console.warn('[fellowship] gift-wrap build failed (kind-4 unaffected)', e); }
    _dmIdxNote(rumor.id, evt.id);
    _dmPlain.set(evt.id, content);
    _outboxSave();
    try { await _publishBounded(dmSendRelays(peerPub), evt); evt._delivered = true; _outbox = _outbox.filter(o => o.evt.id !== evt.id); _dmPlain.delete(evt.id); _outboxSave(); }   // bounded so offline sets _delivered=false within 12s, not never
    catch (e) {
      console.warn('[fellowship] DM publish failed', e);
      evt._delivered = false;   // E1: same as publishMessage — the caller must be able to tell
      // A REFUSAL IS NOT AN OUTAGE, and the difference is the whole message. The relay refuses a DM between a
      // child and an adult who is not cleared to work with youth — permanently, by policy — and the caller
      // showed "No signal — we'll send it as soon as you're back online." It will never be sent. An adult
      // messaging a teenager was told their words were queued, and a young person's message to an uncleared
      // adult vanished the same way. Simulation round 3, 2026-08-19: "all sent successfully", zero on the wire.
      // The machinery to tell these apart has been here all along (isPermanentRefusal / isConnectionFailure);
      // this path simply threw the reason away.
      if (isPermanentRefusal(e)) {
        evt._refused = String((e && e.message) || e || '').trim();
        // AND MOVE IT OUT OF THE QUEUE NOW (sim A2 #12). The item used to stay in _outbox until the 45-second flush
        // tick re-tried it, so for that long the thread drew a message the relay had ALREADY REFUSED as "Waiting
        // to send" — a promise the app knew was false. It is the same move _outboxFlush makes for a permanent
        // refusal (failed + permanent, into _outboxFailed), made here at the moment we learn it. _dmPlain keeps
        // the words readable. _outboxSave tells the thread. A transient failure (timeout, auth-required,
        // rate-limited) is NOT matched by isPermanentRefusal and stays queued as "Waiting to send".
        const item = _outbox.find(o => o.evt.id === evt.id);
        if (item) {
          item.failed = true; item.permanent = true; item.lastError = evt._refused.slice(0, 120);
          _outbox = _outbox.filter(o => o.evt.id !== evt.id);
          _outboxFailed.push(item);   // never shifted off silently — see _outboxSave
          _outboxSave();
        }
      }
    }
    // Send the gift-wrap legs now (kind-4 has had its attempt; this never delays or alters it). Not awaited by the caller;
    // `evt._wraps` resolves when this pass ends, for callers/tests that want to know. If a flush is already running
    // this no-ops and the legs go on the next tick / reconnect flush — they are queued, not lost.
    Object.defineProperty(evt, '_wraps', { value: _outboxFlush(o => o.wrap && o.twin === evt.id).catch(() => {}), enumerable: false });
    return evt;
  },
  // EDIT one of MY OWN already-sent DMs, in place. NOT a new transport: an ordinary DM through the UNCHANGED sendDM (so it
  // double-sends a cleartext kind-4 + two NIP-17 wraps, dedups on its own new ['cid'], goes through the same safeguarding gates
  // — a minor's edit can no more enter a gift-wrap than the original could — and survives offline in the same outbox), whose
  // v:1 envelope carries `ed:<cid of the message edited>` and whose `t` is the NEW text. Readers fold it onto the original
  // bubble instead of drawing one. msgId is whatever the screen holds (rumor id or kind-4 id), resolved through _dmIndex.
  async editDM(peerPub, msgId, newText) {
    const text = typeof newText === 'string' ? newText.trim() : '';
    if (!peerPub || !msgId || !text) return { _refused: 'empty' };
    const ix = _dmIndex.get(msgId) || null;
    const cid = (ix && ix.cid) || msgId;
    return window.Fellowship.sendDM(peerPub, text, null, { editOf: cid });
  },
  // a 1:1 thread with one peer; onMsg({ id, mine, content, ts, pubkey, reactions, myReaction }).
  // kind-7 reactions on either side are folded in and re-emitted against their target message.
  subscribeThread(peerPub, onMsg, onEose) {
    if (!pub) return () => {};
    const seen = new Set();
    const msgs = new Map();          // id -> message
    const alias = new Map();         // ANY id of a message (rendered id, cid, kind-4 id) -> the message
    const rx = new Map();            // target id AS WRITTEN -> Map(reactorPub -> { e: emoji ('' = retracted), t: time })
    const k4ByCid = new Map();       // cid -> the kind-4 twin's event id (recorded the moment a kind-4 is seen, before it is decrypted)
    // A reaction names its target by cid (a wrapped reaction) or by kind-4 id / rendered id (a legacy bare kind-7). A
    // message is reachable by all of its ids, so a reaction lands on it whichever leg rendered it, and whichever
    // arrived first. Per reactor the NEWEST wins across ids (a retraction is a reaction with e = '').
    const keysOf = (m) => [m.id, m.cid, m.kind4Id, m.cid && k4ByCid.get(m.cid)].filter(Boolean);
    // EDITS: stashed by the cid of the message they edit, WITHOUT an author test (the edit can arrive before its message);
    // the forgery guard runs in push() below, once the message — and so its author — is in hand. See editFold / editFor in this function.
    const edits = new Map();
    const editFold = (origId, ed) => {   // STASH: newest per origId, no author test (see the EDITING block above KIND_EDIT's use)
      if (!origId || !ed || typeof ed.text !== 'string' || !ed.author) return false;
      const prev = edits.get(origId);
      if (prev && (prev.ts > ed.ts || (prev.ts === ed.ts && prev.id >= ed.id))) return false;
      edits.set(origId, { text: ed.text, ts: ed.ts, id: ed.id, author: ed.author });
      return true;
    };
    const editFor = (keys, authorPub) => {   // APPLY: the forgery guard — only the message's own author may rewrite it
      let best = null;
      for (const k of keys) {
        const ed = edits.get(k);
        if (!ed || ed.author !== authorPub) continue;
        if (!best || ed.ts > best.ts || (ed.ts === best.ts && ed.id > best.id)) best = ed;
      }
      return best;
    };
    const push = (m0) => {
      if (_dmDeletedHas(m0.cid, m0.id, m0.kind4Id)) return;   // deleted here: neither leg may be drawn again (a reaction must not resurrect it, and nor may an edit)
      // APPLY a stashed edit — EVERY message emission passes through here, so a message that arrives AFTER its edit still folds.
      const ed = editFor(keysOf(m0), m0.pubkey);
      const m = ed ? { ...m0, content: ed.text, edited: true } : m0;
      const per = new Map();
      for (const k of keysOf(m)) { const r = rx.get(k); if (r) for (const [who, v] of r) { const c = per.get(who); if (!c || v.t >= c.t) per.set(who, v); } }
      const reactions = [...per.values()].map(v => v.e).filter(Boolean); const mine = per.get(pub);
      try { onMsg({ ...m, reactions, myReaction: mine ? mine.e || '' : '' }); } catch (err) {}
    };
    const cids = new Set();          // sender:cid — the kind-4 and the 1059 of ONE message share it; render the first to arrive
    const foldEdit = (origId, ed) => {   // an edit is never a bubble: stash it, then re-emit the message it names if that message is here
      if (!origId || _dmDeletedHas(origId)) return;
      if (editFold(origId, ed)) { const msg = alias.get(origId); if (msg) push(msg); }
    };
    const foldRx = (tid, who, emoji, t) => {
      let m = rx.get(tid); if (!m) { m = new Map(); rx.set(tid, m); }
      const cur = m.get(who); if (!cur || t >= cur.t) m.set(who, { e: (emoji === '-' || emoji === '') ? '' : emoji, t });
      const msg = alias.get(tid); if (msg) push(msg);
    };
    const deliverWrap = async (e) => {
      if (seen.has(e.id)) return; seen.add(e.id);
      const u = window.Fellowship._unwrapDM ? window.Fellowship._unwrapDM(e) : null;
      if (!u) return;   // undecryptable, forged or malformed: exactly like a DM we cannot read — nothing drawn
      const r = u.rumor, to = (r.tags.find(t => t[0] === 'p') || [])[1];
      if (!((r.pubkey === peerPub && to === pub) || (r.pubkey === pub && to === peerPub))) return;   // someone else's thread: the wrap hid the sender, so scope it HERE
      if (!(await _wrapSenderAllowed(r.pubkey))) return;   // the sender is blocked: the relay could not see it was theirs, so the reader refuses it
      const k = r.pubkey + ':' + r.id; if (cids.has(k)) return; cids.add(k);
      if (r.kind === 7) {   // a reaction carried inside the wrap (the real reactor is r.pubkey, bound to the seal by _unwrapDM)
        const tid = (r.tags.find(t => t[0] === 'e') || [])[1]; if (tid) foldRx(tid, r.pubkey, r.content, r.created_at);
        return;
      }
      if (_dmDeletedHas(r.id)) return;   // deleted here: the self-wrap persists on the relay and must not bring it back
      const mine = r.pubkey === pub;
      const un = window.Fellowship._dmUnwrap(r.content);
      if (un.edit) { foldEdit(un.edit, { text: un.text, ts: r.created_at, id: r.id, author: r.pubkey }); return; }   // an edit: no bubble, and it does not count as something new to read
      if (!mine && window.Fellowship._dmSeen) window.Fellowship._dmSeen({ created_at: r.created_at });   // cursor advances on the REAL time, not the wrap's randomised one
      const idx = _dmIdxNote(r.id, null);
      const m = { id: r.id, cid: r.id, kind4Id: idx.kind4Id || k4ByCid.get(r.id) || null, mine, content: un.text, replyTo: un.replyTo, noReply: !!un.noReply, eventId: un.eventId || null, careOffer: un.careOffer || null, card: un.card || null, ts: r.created_at, pubkey: r.pubkey };
      msgs.set(m.id, m); for (const x of keysOf(m)) alias.set(x, m); push(m);
    };
    const deliver = async (e) => {
      if (seen.has(e.id)) return; seen.add(e.id);
      const mine = e.pubkey === pub;
      const cid = (e.tags.find(t => t[0] === 'cid') || [])[1];
      if (cid) { _dmIdxNote(cid, e.id); k4ByCid.set(cid, e.id); } else _dmIdxNote(e.id, e.id);
      if (_dmDeletedHas(cid, e.id)) return;   // deleted here (the kind-4 itself is normally tombstoned by the relay too)
      if (cid) {
        const k = e.pubkey + ':' + cid;
        if (cids.has(k)) {   // the other leg rendered it first: it still learns its kind-4 twin, so a reaction that names the kind-4 id lands
          const ex = alias.get(cid); if (ex && !ex.kind4Id) { ex.kind4Id = e.id; alias.set(e.id, ex); if (rx.has(e.id)) push(ex); }
          return;
        }
        cids.add(k);
      }
      let content = ''; try { content = await _dmDecrypt(sk, peerPub, e.content); } catch (err) { content = '🔒 (could not decrypt)'; }
      const un = window.Fellowship._dmUnwrap(content);
      if (un.edit) { foldEdit(un.edit, { text: un.text, ts: e.created_at, id: cid || e.id, author: e.pubkey }); return; }   // an edit: no bubble (and no unread-marker advance)
      if (!mine && window.Fellowship._dmSeen) window.Fellowship._dmSeen(e);   // B6: an incoming DM the foreground app now holds advances the DM-seen marker
      const m = { id: e.id, cid: cid || e.id, kind4Id: e.id, mine, content: un.text, replyTo: un.replyTo, noReply: !!un.noReply, eventId: un.eventId || null, careOffer: un.careOffer || null, card: un.card || null, ts: e.created_at, pubkey: e.pubkey };
      msgs.set(e.id, m); for (const x of keysOf(m)) alias.set(x, m); push(m);
    };
    // a LEGACY bare kind-7 (old history, old clients, the steward console): the reactor is its author, the target is its ['e']
    const deliverRx = (e) => {
      const tid = (e.tags.find(t => t[0] === 'e') || [])[1]; if (!tid) return;
      foldRx(tid, e.pubkey, e.content, e.created_at);
    };
    // Gated: a DM subscription names both people to whatever answers it.
    const sub = pool.subscribeMany(dmReadRelays(), [
      { kinds: [4], authors: [pub], '#p': [peerPub] },   // sent by me to peer
      { kinds: [4], authors: [peerPub], '#p': [pub] },   // sent by peer to me
      { kinds: [7], authors: [pub], '#p': [peerPub] },   // my reactions to their DMs (legacy bare kind-7)
      { kinds: [7], authors: [peerPub], '#p': [pub] },   // their reactions to my DMs (legacy bare kind-7)
      { kinds: [1059], '#p': [pub] },                    // gift wraps to me (their messages AND my own self-copies, AND wrapped reactions); the sender is hidden, so scoped after unwrap
    ], { onevent(e) { if (e.kind === 7) deliverRx(e); else if (e.kind === 1059) deliverWrap(e); else deliver(e); }, oneose() { try { if (onEose) onEose(); } catch {} } });
    return () => { try { sub.close(); } catch {} };
  },
  // react to a DM from a peer. A REACTION IS DOUBLE-SENT, exactly like a message (kind-4 <-> kind-7, 1059 <-> wrapped kind-7):
  //   1. the BARE kind-7 (NIP-25, ['e', <kind-4 id if known else cid>], ['p', peer]) is the DELIVERY leg: best-effort, as it
  //      always was; it is the only leg a minor<->adult pair can use (the relay refuses their wraps) and the only one an old
  //      client reads;
  //   2. a kind-7 RUMOR ['e', <cid>] sealed and wrapped to the peer AND to myself (so my other device sees it) is the PRIVACY
  //      leg, queued as durable outbox wrap legs exactly like a message's (wrap-once, verbatim retry, pre-auth, silent).
  // WHY THE BARE LEG COSTS NO PRIVACY IN PHASE 1: every message already double-sends a cleartext kind-4, so each thread's
  // A<->B edge is already on the relay; a reaction only ever targets a message in an existing thread, so a bare kind-7 exposes
  // no edge the kind-4 does not. kind-7 retires in the SAME later phase as kind-4. The reader folds both legs into ONE
  // reaction (same reactor pubkey, newest wins per reactor). emoji '' or '-' retracts.
  // msgId is whatever the screen holds (rumor id or kind-4 id): it is resolved through _dmIndex; an id with no known cid
  // (an old kind-4 with no cid tag) is used as written. The steward console's own reactDM is a separate function and still
  // sends only the bare form, which this client reads.
  async reactDM(peerPub, msgId, emoji) {
    if (!sk) await window.Fellowship.ready;
    if (!peerPub || !msgId) return null;
    const ix = _dmIndex.get(msgId) || null;
    const target = (ix && ix.cid) || msgId;
    const peer = toPub(peerPub) || peerPub;
    const ts = Math.floor(Date.now() / 1000);
    const rumor = _nip59Rumor({ kind: 7, created_at: ts, tags: [['e', target], ['p', peer], ['k', '14']], content: emoji || '-' }, sk);
    try {
      for (const r of (peer === pub ? [pub] : [peer, pub])) {
        const w = _nip59Wrap(_nip59Seal(rumor, sk, r), r);
        _outbox.push({ evt: w, groupId: null, peer, wrap: true, owner: pub, twin: rumor.id, at: ts, tries: 0, relays: dmSendRelays(peer) });
      }
      _outboxSave();
    } catch (e) { console.warn('[fellowship] reactDM wrap build failed (the bare kind-7 below still goes)', e); }
    const evt = finalizeEvent({ kind: 7, created_at: ts, tags: [['e', (ix && ix.kind4Id) || target], ['p', peer], ['t', NET], ['k', '4']], content: emoji || '-' }, sk);
    try { await _publishAny(dmSendRelays(peer), evt); } catch (e) { console.warn('[fellowship] reactDM failed', e); }
    try { await _outboxFlush(o => o.wrap && o.twin === rumor.id); } catch (e) { console.warn('[fellowship] reactDM wraps failed', e); }
    return evt;
  },
  // inbox: every DM involving me, grouped by peer; onConvos([{ peer, lastTs, preview }]). Unsub fn.
  subscribeDMs(onConvos) {
    if (!pub) { onConvos([]); return () => {}; }
    const byPeer = new Map();
    // An edit REFRESHES the preview of the message it names and nothing else — never lastTs, so the row does not
    // reorder and the unread dot (keyed off the "You:" prefix + lastTs in app.jsx) does not light. Forgery guard as
    // subscribeThread.editFor: only the message's OWN author may rewrite it, so a peer cannot rewrite your "You:" preview.
    const dmEdit = new Map();   // target cid -> { text, ts, author }; newest ts wins
    const stashEdit = (cid, text, ts, author) => {
      if (!cid || _dmDeletedHas(cid)) return;
      const prev = dmEdit.get(cid);
      if (prev && prev.ts >= ts) return;
      dmEdit.set(cid, { text, ts, author });
    };
    const applyEditToPreview = (peer) => {
      const row = byPeer.get(peer); if (!row || !row.cid) return false;
      const ed = dmEdit.get(row.cid); if (!ed || ed.author !== row.author) return false;   // self-only: a forged edit is ignored
      const np = (row.author === pub ? 'You: ' : '') + ed.text;
      if (row.preview === np) return false;
      row.preview = np; return true;
    };
    const emit = _coalesce(() => onConvos([...byPeer.values()].sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0))));
    const handleWrap = async (e) => {
      const u = window.Fellowship._unwrapDM ? window.Fellowship._unwrapDM(e) : null;
      if (!u) return;
      const r = u.rumor, to = (r.tags.find(t => t[0] === 'p') || [])[1];
      if (r.kind !== 14) return;   // a wrapped reaction is not a message: it must not become an inbox row or a preview
      if (!(r.pubkey === pub ? !!to : to === pub)) return;   // not between me and somebody
      if (!(await _wrapSenderAllowed(r.pubkey))) return;   // the sender is blocked (the relay could not tell): no inbox row, no cursor advance
      if (_dmDeletedHas(r.id)) return;   // deleted here: the self-wrap persists on the relay
      let _un = null; try { _un = window.Fellowship._dmUnwrap(r.content); } catch (err) {}
      if (_un && _un.edit) {   // an EDIT: never a new row or lastTs bump; only REFRESH the preview if it names this peer's latest message (self-only)
        stashEdit(_un.edit, _un.text, r.created_at, r.pubkey);
        const ep = r.pubkey === pub ? to : r.pubkey;
        if (applyEditToPreview(ep)) emit();
        return;
      }
      if (r.pubkey !== pub && window.Fellowship._dmSeen) window.Fellowship._dmSeen({ created_at: r.created_at });
      const peer = r.pubkey === pub ? to : r.pubkey;
      const prev = byPeer.get(peer);
      if (prev && prev.lastTs >= r.created_at) return;
      let preview = ''; try { preview = window.Fellowship._dmUnwrap(r.content).text; } catch (err) { preview = '🔒'; }
      byPeer.set(peer, { peer, lastTs: r.created_at, preview: (r.pubkey === pub ? 'You: ' : '') + preview, author: r.pubkey, cid: r.id });
      applyEditToPreview(peer);   // an edit that arrived before its message
      emit();
    };
    const handle = async (e) => {
      if (e.kind === 1059) return handleWrap(e);
      if (e.pubkey !== pub && window.Fellowship._dmSeen) window.Fellowship._dmSeen(e);   // B6: an incoming DM the foreground app now holds advances the DM-seen marker
      const peer = e.pubkey === pub ? (e.tags.find(t => t[0] === 'p') || [])[1] : e.pubkey;
      if (!peer) return;
      if (_dmDeletedHas((e.tags.find(t => t[0] === 'cid') || [])[1], e.id)) return;   // deleted here
      const prev = byPeer.get(peer);
      if (prev && prev.lastTs >= e.created_at) return;
      let preview = '', _isEdit = false, _editTgt = null; try { const _un = window.Fellowship._dmUnwrap(await _dmDecrypt(sk, peer, e.content)); preview = _un.text; _isEdit = !!_un.edit; _editTgt = _un.edit || null; } catch (err) { preview = '🔒'; }
      if (_isEdit) {   // an EDIT: never a new row or lastTs bump; only REFRESH the preview if it names this peer's latest message (self-only)
        stashEdit(_editTgt, preview, e.created_at, e.pubkey);
        if (applyEditToPreview(peer)) emit();
        return;
      }
      const cid = (e.tags.find(t => t[0] === 'cid') || [])[1];
      byPeer.set(peer, { peer, lastTs: e.created_at, preview: (e.pubkey === pub ? 'You: ' : '') + preview, author: e.pubkey, cid });
      applyEditToPreview(peer);   // an edit that arrived before its message
      emit();
    };
    const sub = pool.subscribeMany(dmReadRelays(), [
      // PERF-AUDIT-2026-07-20 HIGH-4: these carried NO limit, so the relay shipped up to its 5000-event
      // default cap of DM envelopes on EVERY app open, just to render an inbox preview.
      //
      // The limit is a deliberate TRADE, not a free win, so it is set generously. The inbox is one row per
      // peer built by aggregating messages client-side — a filter can't express "newest per peer" — and
      // there is NO persisted inbox cache, so any conversation whose latest message falls outside the
      // window silently vanishes from the list, with no search to find it again. 1000 bounds the
      // pathological case (a 5x cut) while leaving realistic congregation-sized inboxes untouched; a
      // member would need >1000 DM events before a quiet conversation could drop off.
      // The proper fix is a persisted inbox (peer -> {lastTs, preview}) plus a `since` cursor, which would
      // make this near-zero on a returning launch. Not attempted here: without the cache first, a cursor
      // turns "slow" into "messages missing", which is the worse failure for a church.
      { kinds: [4], authors: [pub], limit: 1000 }, { kinds: [4], '#p': [pub], limit: 1000 },
      { kinds: [1059], '#p': [pub], limit: 1000 },   // gift wraps to me (incl. my own self-copies); grouped by the DECRYPTED sender
    ], { onevent: handle, oneose() { emit(); } });
    return () => { emit.cancel(); try { sub.close(); } catch {} };   // cancel the queued emit: it would otherwise fire a tick after teardown
  },

  // live connection status of each configured relay (throwaway WS probe)
  async relayStatus() {
    return Promise.all(window.Fellowship.relays.map(url => new Promise(res => {
      let done = false;
      const finish = (status) => { if (done) return; done = true; try { ws.close(); } catch {} res({ url, status }); };
      let ws;
      try { ws = new WebSocket(url); } catch { return res({ url, status: 'off' }); }
      const t = setTimeout(() => finish('off'), 2500);
      ws.onopen = () => { clearTimeout(t); finish('on'); };
      ws.onerror = () => { clearTimeout(t); finish('off'); };
    })));
  },

  // watch several groups at once (for the group-list previews/unread); onEvent(groupId, e).
  // Scoped to the active church (read live so church switches don't miss events): churches that
  // happen to share a group id (e.g. "prayer") don't cross-contaminate each other's chat.
  subscribeGroups(groupIds, onEvent) {
    const set = new Set(groupIds);
    const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [1], '#t': groupIds, limit: 500 }], {
      onevent(e) {
        const cp = window.Fellowship.churchPub;
        if (cp && !e.tags.some(t => t[0] === 'p' && t[1] === cp)) return;
        const gid = (e.tags.find(t => t[0] === 't' && set.has(t[1])) || [])[1];
        if (gid) { const dec = _decEvt(cp, e); if (!dec) return; try { onEvent(gid, dec); } catch (err) { console.error(err); } }
      },
      oneose() {},
    });
    return () => { try { sub.close(); } catch {} };
  },

  // react to a message (NIP-25 kind 7). content = emoji, or '-' to retract.
  async react(groupId, targetId, targetPubkey, content) {
    if (!sk) await window.Fellowship.ready;
    const cp = window.Fellowship.churchPub;
    const evt = finalizeEvent({
      kind: 7, created_at: Math.floor(Date.now() / 1000),
      tags: [['e', targetId], ['p', targetPubkey || ''], ['t', NET], ['t', groupId]], content,
    }, sk);
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { console.warn('[fellowship] react failed', e); }
    return evt;
  },

  // live reactions in a group; onReaction({ targetId, pubkey, content, ts })
  subscribeReactions(groupId, onReaction) {
    const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [7], '#t': [groupId], limit: 400 }], {
      onevent(e) {
        const targetId = (e.tags.find(t => t[0] === 'e') || [])[1];
        if (targetId) { try { onReaction({ targetId, pubkey: e.pubkey, content: e.content, ts: e.created_at }); } catch (err) { console.error(err); } }
      },
      oneose() {},
    });
    return () => { try { sub.close(); } catch {} };
  },

  // live subscription to a group's messages; returns an unsubscribe fn
  subscribeGroup(groupId, onEvent, onEose) {
    const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [1, 5, KIND_EDIT], '#t': [groupId], limit: 200 }], {
      onevent(e) {
        // belt-and-suspenders: only deliver events actually tagged for this group
        if (!e.tags.some(t => t[0] === 't' && t[1] === groupId)) return;
        // and only this church's messages (when scoped) — avoids cross-church group-id collisions
        const cp = window.Fellowship.churchPub;
        if (cp && !e.tags.some(t => t[0] === 'p' && t[1] === cp)) return;
        if (e.kind === 5) { try { onEvent(e); } catch (err) { console.error(err); } return; }   // NIP-09 deletion — pass through raw (no content to decrypt)
        const dec = _decEvt(cp, e); if (!dec) return;   // encrypted + I'm not a member (no key) → don't show
        try { onEvent(dec); } catch (err) { console.error(err); }
      },
      oneose() { try { if (onEose) onEose(); } catch {} },
    });
    return () => { try { sub.close(); } catch {} };
  },
  // NIP-09: retract one of MY OWN messages. The relay verifies self-authorship before deleting, and echoes
  // the kind-5 so every open client drops it live. Tagged to the group so it rides the group subscription.
  async deleteOwnMessage(groupId, msgId) {
    if (!sk) await window.Fellowship.ready;
    const cp = window.Fellowship.churchPub;
    const churchTag = cp ? [['p', cp]] : [];
    const evt = finalizeEvent({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [['e', msgId], ['t', NET], ['t', groupId], ...churchTag], content: '' }, sk);
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { console.warn('[fellowship] deleteOwnMessage failed', e); return null; }
    return evt;
  },
  // NIP-09 for a 1:1 DM — retract one of MY OWN kind-4 messages. A SIBLING of deleteOwnMessage, not an overload:
  // a DM has no group, its deletion must reach the same boxes the DM went to (dmSendRelays(peer), not the group
  // publish set), and it carries ['p', peerPub] rather than a group/church tag. The relay verifies self-authorship
  // (applyDeletion checks the stored row) and tombstones the sender's own copy, so this is DURABLE FOR THE
  // SENDER — a fresh thread subscription will not re-serve it. It is only BEST-EFFORT for the recipient: they
  // already received and decrypted the message, and the DM thread/inbox subscriptions request kinds [4]/[7],
  // not kind-5, so no open client reflects it live. The UI wording therefore promises "for you", never "for
  // everyone" (unlike the group room, where subscribeGroup honours the kind-5). Recipient-side honour is a v2.
  //
  // GIFT-WRAP ERA (M5), HONESTLY. The same DM also exists as 1059 wraps (the sender's SELF-WRAP and the recipient's). A wrap is
  // signed by a throwaway key nobody can reproduce, so the relay will not accept a kind-5 against it. What "delete" does:
  //   1. retracts the kind-4 twin with a kind-5 (as before), now also carrying ['cid', <cid>] for a future recipient-honour v2;
  //   2. records the cid in a PERSISTED local tombstone set (DM_DELETED_KEY), which every read path filters BOTH legs by —
  //      so the self-wrap on the relay does not bring the message back on reload.
  // What it does NOT do: remove either 1059 from the relay. The sender's self-wrap and the recipient's wrap PERSIST there
  // until retention culls them, and the recipient's wrap is not retracted — exactly as the recipient's kind-4 copy never
  // was. "Delete" remains "for you", never "for everyone". msgId is whatever the screen holds (rumor id or kind-4 id).
  async deleteOwnDM(peerPub, msgId) {
    if (!sk) await window.Fellowship.ready;
    const peer = toPub(peerPub) || peerPub;
    const ix = _dmIndex.get(msgId) || null;
    const cid = (ix && ix.cid) || msgId;
    const k4 = ix ? ix.kind4Id : msgId;   // no index entry: the id is taken as the kind-4's (the pre-wrap meaning); if only a 1059 was ever seen, there is no kind-4 to retract
    _dmDeletedAdd(cid, msgId, k4);   // the local hide comes FIRST and never depends on the relay
    if (!k4) return null;
    const evt = finalizeEvent({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [['e', k4], ['t', NET], ['p', peer], ['cid', cid]], content: '' }, sk);
    try { await _publishAny(dmSendRelays(peer), evt); } catch (e) { console.warn('[fellowship] deleteOwnDM failed', e); return null; }
    return evt;
  },

  // ── moderation: pinned message + removed (hidden) messages (read-only on the member side) ──
  // Pin/hide docs are kind-30078 written by the church (steward) OR a group's leaders. The relay only
  // accepts them from the church/network or that group's leaders, so anything that arrives is trustworthy;
  // we still scope to the active church (authored by it, or p-tagged to it) to avoid cross-church bleed.
  // the current pin for a group → cb({ msgId, text, by, ts }) or cb(null) when unpinned. Unsub fn.
  subscribeGroupPin(groupId, cb) {
    if (!groupId) { cb(null); return () => {}; }
    const PIN_D = 'trinityone/pin:'; let latest = 0;
    const sub = pool.subscribeMany(groupReadRelays(window.Fellowship.churchPub), [{ kinds: [30078], '#d': [PIN_D + groupId] }], {
      onevent(e) {
        const cp = window.Fellowship.churchPub;
        // SECURITY-AUDIT-2026-07-06 M1: a pinned message is authoritative church UI, so only the church, a
        // current roster steward, or an empowered leader OF THIS GROUP may set it — NOT anyone who merely
        // p-tags the church (a hostile relay could otherwise serve a member-forged pin/phishing notice).
        if (cp && !_groupEventTrusted(cp, groupId, e.pubkey)) return;
        if (e.created_at < latest) return; latest = e.created_at;
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { cb(null); return; }
        try { cb(JSON.parse(e.content)); } catch { cb(null); }
      },
      oneose() {},
    });
    return () => { try { sub.close(); } catch {} };
  },
  // the set of removed message ids for the active church → cb(Set<msgId>) on change. Unsub fn.
  // PERF (audit 2026-07-24): this asked for `{kinds:[30078], '#p':[cp]}` — EVERY member-authored doc in the
  // church (joins, RSVPs, serving replies, unavailability, pins) with no limit and no cursor — to learn which
  // message ids a steward had hidden, and it runs on every chat-room open. In an established church that is
  // thousands of docs, megabytes over a 2G link, per room, per open. hideMessage() tags the group it belongs
  // to, and this only ever runs inside one room, so ask for that group's docs instead.
  // Caveat: a legacy hide published before the ['t',gid] tag existed is no longer matched — hiding is rare and
  // re-hiding is one tap, which is a fair trade for not re-downloading the church on every room open.
  subscribeHidden(groupId, cb) {
    const cp = window.Fellowship.churchPub;
    if (!cp || !groupId) { cb(new Set()); return () => {}; }
    // NEWEST DECISION WINS, BY ITS OWN TIMESTAMP — see the same note on the console's subscribeHidden.
    // Two stewards moderating the same message are two addressable documents under two authors, and taking
    // whichever ARRIVED last made "un-hide" depend on which relay answered first.
    const HIDE_D = 'trinityone/hidden:'; const hidden = new Map();   // msgId -> { at, hidden }
    const emit = _coalesce(() => cb(new Set([...hidden.entries()].filter(([, v]) => v && v.hidden).map(([id]) => id))));
    const sub = pool.subscribeMany(groupReadRelays(cp), [{ kinds: [30078], '#t': [groupId] }], {
      onevent(e) {
        const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
        if (!d.startsWith(HIDE_D)) return;
        // SECURITY-AUDIT-2026-07-06 M1: hiding (censoring) a message is a moderation act — accept it only from
        // the church, a roster steward, or an empowered leader of the tagged group; not any p-tagging member.
        // hideMessage() tags the group id (['t',gid]); if absent (legacy) _groupEventTrusted falls back to church/steward.
        const gid = (e.tags.find(t => t[0] === 't' && t[1] !== NET) || [])[1];
        if (!_groupEventTrusted(cp, gid, e.pubkey)) return;
        const _mid = d.slice(HIDE_D.length), _at = Number(e.created_at) || 0, _prev = hidden.get(_mid);
        if (_prev && _prev.at > _at) return;   // an older decision cannot undo a newer one
        hidden.set(_mid, { at: _at, hidden: !(e.tags.some(t => t[0] === 'deleted') || !e.content) });
        emit();
      },
      oneose() { emit(); },
    });
    return () => { emit.cancel(); try { sub.close(); } catch {} };   // cancel the queued emit: it would otherwise fire a tick after teardown
  },
  // ── moderation actions a GROUP LEADER may take (signed by me, scoped to the group, p-tagged to the
  // church). The relay only accepts these from the group's leaders (or the church), like group events. ──
  //
  // _publishBounded, NOT _publishAny — every one of these four is a UI path with a leader waiting on it.
  // _publishAny raises each relay's give-up to WEDGE_ACK_MS (11s) and then waits on all of them, so a silent
  // relay left the room's "Removing…" line spinning for eleven seconds with the abusive post still on screen.
  // Bounded settles at PUBLISH_TIMEOUT_MS (12s) at worst and, far more importantly, CANNOT sit longer than
  // that if a socket never settles at all. A timeout is a failure and must read as one — but see the note
  // below on WHICH failure, because that used to be flattened and the room said the wrong thing about it.
  // Callers (CLAUDE.md rule 2 — complete list): app/screens-chat.jsx doPin / doUnpin / doRemove. The console's
  // pin/unpin/hide are window.Steward's own implementations in src/steward.src.js and do not come through
  // here. unhideMessage has no caller in app/ at all (app/stew-dashboard.jsx calls window.Steward's); it is
  // changed with its three siblings so the next one written does not inherit the unbounded wait.
  //
  // ── AND THEY MUST NOT ASSERT A STATE THEY CANNOT KNOW. 2026-09-15, chunk 2. ────────────────────────────
  // All four returned `evt | null`, and the room turned that single `null` into a sentence about the world:
  // "Couldn't remove that — IT'S STILL VISIBLE TO THE GROUP." `_publishBounded` rejects when a relay refused
  // AND when nobody answered in time, and the second is not a verdict — the tombstone is signed, on the wire,
  // and usually lands a moment later. So a leader who has just hidden an abusive post is told it is still up.
  // He leaves it up, or removes it a second time. (Removing twice is harmless — see below — but being lied to
  // at that moment is not.)
  // NOW: `{ ok: true, evt }` or `{ ok: false, reason }`, reason from the shared `_pubReason`.
  //
  // ⚠ AN OBJECT, AND EVERY CALLER CHANGED IN THE SAME COMMIT. `_moderated` branched on `evt ? done : failed`,
  // so ANY truthy failure value — an object OR a string like 'unconfirmed' — would take the SUCCESS arm and
  // toast "Message removed" over a post that is still there. That is worse than the bug. The object forces
  // the caller to change, and moderation-does-not-assert-what-it-cannot-know.test.mjs fails if one truth-tests
  // it. (Same trap, same remedy as markSafe in chunk 1.)
  //
  // ⚠ AND NO RETRY. All four write one REPLACEABLE doc at a fixed d-tag, so a second attempt is a no-op — but
  // a shared "retry on unconfirmed" helper around every writer in this file would be wrong: four writers here
  // are NOT idempotent, and setEventRsvp is a toggle whose retry reverses the member's own answer. `_pubReason`
  // is the shared piece; the SENTENCE stays with each writer, because what to say depends on what the document
  // means. The person decides whether to act again; the wording now lets them.
  async pinPost(churchNpub, groupId, msg) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !groupId || !msg || !msg.id) return { ok: false, reason: 'not-sent' };
    // A FINANCE CARD pins as a SHORT summary, not its full plain-text statement body (the banner showed the
    // whole "…Total income…BALANCE SHEET…" dump). Only a well-formed finance card is summarised; any other
    // message (or a garbage/absent card) keeps its text exactly as before. Newly-pinned cards only — re-pin an
    // old one to fix it; stored pins are not migrated.
    const _pc = msg.card;
    const pinText = (_pc && _pc.type === 'finance')
      ? [typeof _pc.title === 'string' ? _pc.title.trim() : '', 'Financial statement', typeof _pc.periodLabel === 'string' ? _pc.periodLabel.trim() : ''].filter(Boolean).join(' · ')
      : (_pc && _pc.type === 'planning' && typeof _pc.title === 'string' && _pc.title.trim())   // a PLANNING card pins as its TITLE, never the full document
        ? 'Planning · ' + _pc.title.trim().slice(0, 120)
        : (msg.text || '');
    const content = JSON.stringify({ msgId: msg.id, text: pinText, by: msg.pubkey || msg.by || '', ts: msg._ts || msg.ts || Math.floor(Date.now() / 1000) });
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'trinityone/pin:' + groupId], ['t', NET], ['t', groupId], ['p', cp]], content }), sk);
    try { await _publishBounded(publishSetFor(cp), evt); }
    catch (e) { console.warn('[fellowship] pinPost failed', e); return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  async unpin(churchNpub, groupId) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !groupId) return { ok: false, reason: 'not-sent' };
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'trinityone/pin:' + groupId], ['t', NET], ['t', groupId], ['p', cp], ['deleted', '1']], content: '' }), sk);
    try { await _publishBounded(publishSetFor(cp), evt); }
    catch (e) { console.warn('[fellowship] unpin failed', e); return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  async hideMessage(churchNpub, groupId, msgId) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !msgId) return { ok: false, reason: 'not-sent' };
    const tags = [['d', 'trinityone/hidden:' + msgId], ['t', NET], ['p', cp]];
    if (groupId) tags.push(['t', groupId]);
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content: JSON.stringify({ groupId: groupId || '' }) }), sk);
    try { await _publishBounded(publishSetFor(cp), evt); }
    catch (e) { console.warn('[fellowship] hideMessage failed', e); return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  async unhideMessage(churchNpub, groupId, msgId) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !msgId) return { ok: false, reason: 'not-sent' };
    const tags = [['d', 'trinityone/hidden:' + msgId], ['t', NET], ['p', cp], ['deleted', '1']];
    if (groupId) tags.push(['t', groupId]);
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content: '' }), sk);
    try { await _publishBounded(publishSetFor(cp), evt); }
    catch (e) { console.warn('[fellowship] unhideMessage failed', e); return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },

  // ── PUSH-NOTIFICATION DEVICE TOKEN (iOS/APNs; the "Prompt alerts" tier only). See reference/SCOPE-notifications.md §15.
  // The member signs a REPLACEABLE kind-30078 doc that binds their own pubkey -> APNs device token. The relay-side
  // registry (Linux) verifies the signature and that the author is the <pub> in the d-suffix, then the push hook at
  // ingest (gateway.mjs) looks the token up and sends a CONTENTLESS "New message" push. An APNs token is a routing
  // handle, not a secret, so the content is cleartext — nothing here encrypts and nothing reads the member's key.
  //
  // PUSH-ONLY, BY OWNER DECISION (2026-11-25): only the Prompt-alerts tier calls this. The On-device polling tier never
  // does — it must not, because registering a token is unrelated to (and must not arm) the lock-readable "Stay open 30
  // days" Keychain path that polling needs and push exists to remove. Keep the two code paths apart.
  //
  // CALLERS: publishPushToken — screens-extras.jsx dpSetTier() 'push' branch + the apnsToken listener (1 logical site).
  //          deletePushToken  — screens-extras.jsx dpSetTier() leaving-'push' branch (1 site).
  //          _buildPushTokenEvent — publishPushToken (here) + scripts/the-push-token-doc-binds-the-members-own-pubkey.test.mjs (lifted).
  // MULTI-CHURCH NOTE: queued to the outbox and retried to the ACTIVE church's publish set (publishSetFor(churchPub),
  // re-derived at send time); a member who follows several churches registers on the active one's relay. Per-church
  // fan-out is a later concern (iOS pilot is single-church).
  _buildPushTokenEvent({ pub, token, env, ts }) {
    const t = ts || Math.floor(Date.now() / 1000);
    return { kind: 30078, created_at: t,
      tags: [['d', 'trinityone/pushtoken:' + pub], ['t', NET], ['p', pub]],
      content: JSON.stringify({ token: String(token || '').toLowerCase(), platform: 'ios', env: env === 'sandbox' ? 'sandbox' : 'production', ts: t }) };
  },
  // QUEUE FIRST, THEN ATTEMPT — the same rule as announceMembership and a group message. This WAS a bare one-shot
  // `_publishBounded(churchRelays(), evt)` with a console.warn on failure: no retry, no persistence, nothing on
  // screen. That is the exact silent-failure the join path was fixed out of (UX audit 2026-08-04): a member who
  // enables Prompt alerts right after joining hits a COLD gate cache (the church's own box is not proved yet, or
  // the socket is still coming up), the one send is refused as an outage, and the token is LOST — so the relay
  // never learns where to push and the member gets no notifications, with no error anywhere. The outbox retries
  // across reconnects and restarts (trinity-relay-returned / online / the 45s tick) and re-derives the relay set
  // at send time via publishSetFor(cp), so a box the church proves LATER still gets the token. The item carries
  // `cp` (the active church) so _itemChurch routes it exactly where announceMembership's join goes.
  // RETRY-PATH USERS (rule 2): _outbox / _outboxSave / _outboxFlush / _itemChurch / _outboxRelays(→publishSetFor)
  // / _outboxFull / _outboxDropPushTokens — a pushtoken item is just a church item to all of them (cp set, no
  // groupId/peer/join/leave), so none needed a pushtoken branch except the one-per-device replace rules above.
  async publishPushToken(token, env) {
    if (!sk) await window.Fellowship.ready;
    const tok = String(token || '').toLowerCase();
    if (!/^[0-9a-f]{8,}$/.test(tok)) return { ok: false, reason: 'bad-token' };   // APNs tokens are hex; refuse anything else before it reaches the relay
    const evt = finalizeEvent(_monotonicF(window.Fellowship._buildPushTokenEvent({ pub, token: tok, env })), sk);
    _outboxDropPushTokens(pub);   // one queued pushtoken action per device; this newer one replaces any older
    _outbox.push({ evt, groupId: null, pushtoken: true, cp: window.Fellowship.churchPub || '', at: Math.floor(Date.now() / 1000), tries: 0, relays: [] });
    _outboxSave();
    try { await _outboxFlush(o => o && o.evt && o.evt.id === evt.id); } catch (e) {}
    const delivered = !_outbox.some(o => o && o.evt && o.evt.id === evt.id);   // flushed off the queue → it landed now
    return { ok: true, evt, delivered };   // ok: durably QUEUED (retry guarantees delivery), not "landed this instant"
  },
  async deletePushToken() {
    if (!sk) await window.Fellowship.ready;
    // Deregister: a replaceable copy with empty content + a `deleted` tag. The registry drops the token on either.
    // Same retried path as the register: a one-shot deregister that is refused (cold gate / offline) would leave a
    // LIVE token in the registry — the member turned push OFF but keeps being pushed. Dropping any queued register
    // first also stops a token we are deregistering from racing out ahead of this delete.
    _outboxDropPushTokens(pub);
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'trinityone/pushtoken:' + pub], ['t', NET], ['p', pub], ['deleted', '1']], content: '' }), sk);
    _outbox.push({ evt, groupId: null, pushtoken: true, cp: window.Fellowship.churchPub || '', at: Math.floor(Date.now() / 1000), tries: 0, relays: [] });
    _outboxSave();
    try { await _outboxFlush(o => o && o.evt && o.evt.id === evt.id); } catch (e) {}
    const delivered = !_outbox.some(o => o && o.evt && o.evt.id === evt.id);
    return { ok: true, evt, delivered };
  },

  // ── read a church's published GROUP definitions (kind 30078, by the steward console) ──
  // onGroups([{id,name,kind,sub}]) fires on change; returns an unsubscribe fn.
  subscribeChurchGroups(churchNpub, onGroups) {
    const pubk = toPub(churchNpub);
    if (!pubk) { onGroups([]); return () => {}; }
    const byId = new Map();
    const versions = new Map();   // id -> Map(author -> their copy); see src/church-doc-store.src.js
    const _trust = (rec) => _churchVoice(pubk, rec);   // the church key, or a steward still on its signed roster
    _seedFromCache(versions, byId, loadDocCache('groups', pubk), _trust);   // paint cached instantly — and seed the store, or a delete finds nothing to withdraw
    // honour the steward's chosen order; client-roster-trust filters out forged/revoked authors (M2)
    let eosed = false;   // sticky: hold last-known until the relay's EOSE — don't blank on a transient/roster-lagged empty
    const emit = _coalesce(() => { const v = [...byId.values()].filter(g => _churchVoice(pubk, g)); if (!eosed && !v.length) return; saveDocCache('groups', pubk, v); onGroups(v.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || (a.ts || 0) - (b.ts || 0))); });
    if (byId.size) emit();   // paint cached groups before the shared hub replays/answers
    return _onChurchDocs(pubk, {
      emit,   // so the hub can cancel a queued emit when this handler tears down
      want: [GROUP_D],   // replay only this slice of the hub (see _hubBufSet)
      onevent(e, d) {   // (the hub absorbs the steward roster + group-key envelopes centrally)
        if (!d.startsWith(GROUP_D)) return;
        const id = d.slice(GROUP_D.length);
        // AUDIT-2026-07-24 (groups): A tombstone is only honoured from an author who could have written the doc in the first place. kind-30078 is per-author, so a stranger's delete never replaces the original on the relay — but keying purely on the d-tag meant honouring it here HID the real one from this member, and the blanked list was then persisted to localStorage. Fixed for care needs in b15c146; same everywhere.
        // A DELETE IS A WRITE. It was keyed purely on the id, so a steward tidying away their own duplicate
        // removed the copy somebody else had published too — the round-9 disaster, reproduced by the cleanup.
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { if (_churchVoice(pubk, { _by: e.pubkey })) { _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) }); emit(); } return; }
        try {
          const c = JSON.parse(e.content); _absorbById(versions, byId, id, { id, ...c, ts: e.created_at, _by: e.pubkey }, _trust); _noteGroupLeaders(pubk, id, c, e.pubkey);
          // SECURITY-AUDIT-2026-07-06 M3: we belong to an invite-only group → we legitimately need NIP-42 auth to
          // read it, so enable it. (Membership is checked against MY pubkey so an invite group I'm NOT in — whose
          // public def I can still see — does not opt me into deanonymising auth.)
          if (!_needAuth && pub && c.visibility === 'invite' && Array.isArray(c.members) && c.members.some(p => toPub(p) === pub)) _needAuth = true;
          emit();
        } catch {}
      },
      onroster() { _reduceAll(versions, byId, _trust); emit(); },   // a revocation must promote the church's copy, not just hide theirs   // the church-signed steward roster arrived/changed — re-filter
      oneose() { eosed = true; if (byId.size) emit(); },   // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
    });
  },

  // ── read the church's group categories (named containers, kind-30078) ──
  // onCats([{ id, name, order, ts }]) sorted by the steward's order. Members section the group list by these.
  subscribeChurchCategories(churchNpub, onCats) {
    const pubk = toPub(churchNpub);
    if (!pubk) { onCats([]); return () => {}; }
    const byId = new Map();
    const versions = new Map();   // id -> Map(author -> their copy); see src/church-doc-store.src.js
    const _trust = (rec) => _churchVoice(pubk, rec);   // the church key, or a steward still on its signed roster
    _seedFromCache(versions, byId, loadDocCache('categories', pubk), _trust);   // paint cached instantly — and seed the store, or a delete finds nothing to withdraw
    let eosed = false;   // sticky: hold last-known until EOSE
    const emit = _coalesce(() => { const v = [...byId.values()].filter(c => _churchVoice(pubk, c)); if (!eosed && !v.length) return; saveDocCache('categories', pubk, v); onCats(v.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || (a.ts || 0) - (b.ts || 0))); });
    if (byId.size) emit();   // paint cached categories before the shared hub replays/answers
    return _onChurchDocs(pubk, {
      emit,   // so the hub can cancel a queued emit when this handler tears down
      want: [CATEGORY_D],   // replay only this slice of the hub (see _hubBufSet)
      onevent(e, d) {
        if (!d.startsWith(CATEGORY_D)) return;
        const id = d.slice(CATEGORY_D.length);
        // AUDIT-2026-07-24 (categories): A tombstone is only honoured from an author who could have written the doc in the first place. kind-30078 is per-author, so a stranger's delete never replaces the original on the relay — but keying purely on the d-tag meant honouring it here HID the real one from this member, and the blanked list was then persisted to localStorage. Fixed for care needs in b15c146; same everywhere.
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { if (_churchVoice(pubk, { _by: e.pubkey })) { _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) }); emit(); } return; }
        try { const c = JSON.parse(e.content); _absorbById(versions, byId, id, { id, ...c, ts: e.created_at, _by: e.pubkey }, _trust); emit(); } catch {}
      },
      onroster() { _reduceAll(versions, byId, _trust); emit(); },   // a revocation must promote the church's copy, not just hide theirs   // re-filter once the steward roster lands (steward-authored categories)
      oneose() { eosed = true; if (byId.size) emit(); },   // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
    });
  },

  // ── safeguarding: read the church's minors + approved-adults lists (kind-30078) ──
  // onLists({ minors:[…], approved:[…], isMinor:bool }) — isMinor reflects THIS member's pubkey. The
  // member app uses it to show a child only child-safe groups and to hide/disable disallowed DMs. The
  // real enforcement is on the relay (gateway accept/canRead); this is the client-side experience.
  subscribeChurchSafeguard(churchNpub, onLists) {
    const pubk = toPub(churchNpub);
    if (!pubk) { _noPhoto = new Set(); onLists({ minors: [], approved: [], guardians: {}, nophoto: [], isMinor: false }); return () => {}; }
    let minors = [], approved = [], guardians = {}, nophoto = [];   // guardians: { childPub: [parentPub, …] }
    const me = window.Fellowship.myPubkey || pub;
    const _sgTs = { minors: 0, approved: 0, guardians: 0, nophoto: 0 };   // newest-wins, one clock per document
    // MY OWN CLEARANCE (AUDIT-2026-07-27). The relay no longer serves `minors:` to ordinary members — it was a
    // cleartext list of a congregation's children, and joining an open-join church is one self-signed publish.
    // So `minors` arrives EMPTY for everyone except stewards, and `isMinor` can no longer be derived from it.
    // The church seals each member a `clearance:<pub>` doc instead, saying only what that member needs to know
    // about themselves. Fall back to the list when we do have it (stewards, and older churches that have not
    // published clearances yet), so this degrades rather than breaks.
    let clr = null;   // { minor, cleared } from my own sealed doc, or null if none has arrived
    let _clrTs = 0, _clrId = '';   // …and which event won, for the same-second tiebreak below
    // DO WE YET KNOW WHO THE CHILDREN ARE? An empty `minors` answers "no" to "is this from a child?" exactly
    // as confidently as a loaded one does, and the member app's care-request triage believed it — see the
    // note on `fromChild` in app/screens-today.jsx. The console was given this on 2026-09-03 and this side,
    // which runs the SAME triage for a care admin on their phone, was not.
    //
    // `sawMinors` alone is not enough and this is the trap the console hit first: a church that has never
    // marked a child never publishes the document, so waiting for it would hold every request in the
    // confidential queue for ever in exactly those churches — the feature silently switched off. So a second
    // question: did the hub's EOSE arrive AFTER we proved who we are? Timestamps, not booleans, for the
    // reason spelled out at `_relayAuthedAt`: an EOSE arrives before the auth round trip completes on a cold
    // boot, and a boolean would be satisfied by that pre-auth EOSE.
    //
    // `_relayAuthOkAt`, NOT `_relayAuthedAt`. The fourth audit of this branch caught the first version resting
    // on the weaker one: `_relayAuthedAt` is stamped when the phone SIGNS the auth event, so on a thin link —
    // or when the relay REFUSES it, which is exactly what a skewed clock or a blocked key produces — an EOSE
    // could land after the stamp and this read `true` over an answer the relay had never gated. The stronger
    // signal is set only when a relay answers OK to our AUTH. Kept as a SECOND signal rather than tightening
    // the first, because four gates read that one and every one of them fails closed; see `_relayAuthOkAt`.
    //
    // Even so, say what this is worth: it is a screen-level courtesy. What actually keeps a young person's
    // request away from the wrong reader is the relay's own read gate (gateway.mjs canRead), which withholds
    // it from an unauthenticated socket whatever this phone believes.
    //
    // The hub's OWN eosedAt, not Date.now() at the moment we are called: a late-registering handler has its
    // `oneose()` invoked synchronously against a REPLAYED buffer (see _onChurchDocs), and stamping the wall
    // clock there would read a pre-auth answer as a post-auth one every time the app re-registers — the 1.2s
    // lazy load, a connection tick, a church switch. `syncSealedNames` asks the identical question this way.
    let sawMinors = false;
    const _sgHub = _docsHub(pubk);
    const emit = () => {
      _noPhoto = pubSet(nophoto);   // normalised on the way in — see scripts/trinity-rules.mjs
      const isMinor = clr ? !!clr.minor : !!(me && minors.includes(me));
      const cleared = clr ? !!clr.cleared : !!(me && approved.includes(me));
      // MY OWN confirmed parents, from MY OWN sealed clearance — church-signed, NIP-44'd to me, and the only
      // source a child can safely trust. The church's `guardians:` map is steward-only, so on a child's device
      // it is permanently {} and canDMPeer's `linked` was permanently false: a child could not message their
      // own parent, and the refusal sent them to "church leaders" instead of their family. UX audit
      // 2026-08-04. Falls back to the church map for a STEWARD, who legitimately holds it.
      const myGuardians = clr && Array.isArray(clr.guardians) ? clr.guardians.slice()
        : (me && guardians && Array.isArray(guardians[me]) ? guardians[me].slice() : []);
      // THE ENGINE NEEDS THIS TOO, NOT JUST THE SCREEN. publishCareRequest has to seal a child's request to a
      // narrower audience than an adult's, and a screen is not a boundary — if the decision lived only in the
      // UI, an older build, a modified one, or a new caller would send a child's disclosure to the whole care
      // rota and nothing would notice. `known` distinguishes "this church says they are not a child" from
      // "their clearance has not reached this phone yet", which must never be treated the same.
      // `me` rides along because this is a MEMBER's answer, not a device's: one phone can hold two accounts
      // in a session (a 12-word restore, an adopted steward seed, or the child account minted on a parent's
      // phone by createChildAccount before the phone is handed over). Every reader goes through _sgMine.
      _sgSelf = { cp: pubk, me: me || '', isMinor, known: !!clr };
      const minorsKnown = sawMinors || !!(_sgHub && _sgHub.eosedAt && _relayAuthOkAt && _sgHub.eosedAt >= _relayAuthOkAt);
      onLists({ minors, approved, guardians, myGuardians, nophoto, isMinor, cleared, clearanceKnown: !!clr, minorsKnown, photoBlocked: !!(me && nophoto.includes(me)) });
    };
    return _onChurchDocs(pubk, {
      onevent(e, d) {
        // safeguarding lists are OWNER-ONLY — only ever trust the church key (M2/safeguarding). A member's own
        // sealed clearance may also come from a CURRENT roster steward, which is who marks a child in practice.
        if (e.pubkey !== pubk && !(_churchRoster.get(pubk) && _churchRoster.get(pubk).has(e.pubkey))) return;
        // …AND THE PHOTO-SUPPRESSION LIST, which a delegated steward with Safeguarding is offered the button
        // for and the relay accepts from them (accept()'s NOPHOTO_D branch: the church key or a steward with
        // 'safeguarding'). This line admitted ONLY the sealed clearance, so every phone in the congregation
        // ignored a steward's copy of `nophoto:` — the relay refused the suppressed member's NEW photograph
        // while the one already published went on rendering in Chat, Groups, Today and the family view, with
        // nothing to say it had. The other three (minors/approved/guardians) stay owner-only, because the
        // relay refuses a steward's write of those outright, so a steward-signed copy could only ever be a
        // forgery. This is not a widening of trust: the line above still requires a CURRENT roster steward.
        if (e.pubkey !== pubk && !(d || '').startsWith('trinityone/clearance:') && d !== 'trinityone/nophoto:' + pubk) return;
        // NEWEST-WINS (audit 2026-07-24). These are single replaceable documents read from EVERY relay at once,
        // and each assignment took whichever copy ARRIVED last. With two relays that is a race: a lagging relay
        // answering second reinstates an older list — and for safeguarding that means a child stops being
        // treated as a child in this app, or a cleared adult loses clearance. The console has had this guard
        // (with a note on exactly why safeguarding is the worst place to let a stale copy win); the member side
        // never got it. One timestamp PER DOCUMENT, so a fresh minors list can't suppress a current approved one.
        const _ts = e.created_at || 0;
        // NO FUTURE-DATED SAFEGUARDING DOCUMENT, and the bound must be the SAME ONE THE CONSOLE USES (600s,
        // `_CLOCK_SKEW` in src/steward.src.js). This side had no bound at all while the console rejected past
        // +600s and the relay accepted to +900s — so in that band a clearance existed that this app APPLIED
        // and the church's console could not see. AUDIT-8 measured the consequence: a steward's phone running
        // 11 minutes fast wrote "not a minor" for a child, this app obeyed it, and the owner's console
        // reported `skipped=1, failed=0` with no banner for the whole skew window. Newest-wins also makes a
        // far-future copy permanent: it pins `_clrTs` where no honest correction can ever reach it.
        // Two programs that must agree cannot run different rulebooks.
        // NARROWED to the clearance branch. Applying it to every safeguarding document meant a member's phone
        // more than ten minutes SLOW — commonplace on a cheap Android with no NTP — silently rejected fresh
        // `nophoto:` and `guardians:` docs too, so avatars across Chat/Groups/Today and the whole family view
        // went stale with no banner and no way to tell. Those carry no pinning hazard; the clearance does,
        // because newest-wins means a far-future copy can never be corrected. This bound is measured against
        // the MEMBER's clock, which is the one thing here nobody controls, so it is kept as narrow as the
        // hazard. AUDIT-9. The remaining clock question — that this drops rather than clamps, and that a slow
        // phone therefore fails OPEN to "adult" — is tracked; it needs the same treatment on both sides at
        // once, because console and member disagreeing is how the worst defect of the last round happened.
        if (d === 'trinityone/minors:' + pubk) { if (_ts < _sgTs.minors) return; _sgTs.minors = _ts; sawMinors = true; try { minors = (JSON.parse(e.content).pubkeys) || []; } catch { minors = []; } emit(); }
        else if (d === APPROVED_D + pubk) { if (_ts < _sgTs.approved) return; _sgTs.approved = _ts; try { approved = (JSON.parse(e.content).pubkeys) || []; } catch { approved = []; } emit(); }
        else if (d === 'trinityone/guardians:' + pubk) { if (_ts < _sgTs.guardians) return; _sgTs.guardians = _ts; try { guardians = (JSON.parse(e.content).links) || {}; } catch { guardians = {}; } emit(); }
        else if (d === 'trinityone/nophoto:' + pubk) { if (_ts < _sgTs.nophoto) return; _sgTs.nophoto = _ts; try { nophoto = (JSON.parse(e.content).pubkeys) || []; } catch { nophoto = []; } emit(); }
        else if (me && d === 'trinityone/clearance:' + me) {
          // NO FUTURE-DATED CLEARANCE, with the SAME bound the console uses (600s, `_CLOCK_SKEW` in
          // src/steward.src.js). This side had none while the console rejected past +600s and the relay
          // accepted to +900s — so in that band a clearance existed that this app APPLIED and the church's
          // console could not see. Measured: a steward's phone 11 minutes fast wrote "not a minor" for a
          // child, this app obeyed it, and the owner's console reported skipped=1, failed=0, no banner, for
          // the whole skew window. Newest-wins also makes a far-future copy permanent: it pins `_clrTs` where
          // no honest correction can reach it. Two programs that must agree cannot run different rulebooks.
          if (_ts > Math.floor(Date.now() / 1000) + 600) return;
          // SAME SECOND: the higher event id wins, NOT whichever arrived last. `created_at` is whole seconds,
          // so two authorised writers colliding in one is ordinary; and a compelled relay may reorder what it
          // serves, so "last one in" hands the decision to the adversary. Measured before this: the same two
          // copies delivered one way made the child read "adult" and the other way "child". The console
          // applies the identical rule (`_beatsDoc` in src/steward.src.js) — they must stay in step, because
          // one side seeing a copy the other cannot is how the worst defect of the previous round happened.
          if (_ts < _clrTs) return;
          if (_ts === _clrTs && !(String(e.id || '') > _clrId)) return;
          _clrTs = _ts; _clrId = String(e.id || '');
          try { clr = JSON.parse(nip44d(e.content, nip44ck(sk, e.pubkey))); } catch (x) { return; }   // sealed to me by the church
          emit();
        }
      },
      oneose() { emit(); },
    });
  },

  // safeguarding v2: receive the church's GUARDIAN NOTICES — church-signed, NIP-44-encrypted, p-tagged to this
  // parent, one replaceable slot per (church, parent). From a current console every notice carries the parent's
  // whole list of linked children in that church, and _applyGuardianList makes this phone match it exactly (owner,
  // 2026-10-01). From an older console it names one child linked (`child`) or removed (`removed`), applied the
  // old way. Either way _needAuth flips so the parent authenticates to read the church's confirmation.
  subscribeGuardianNotices() {
    if (!pub) return () => {};
    const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], '#d': [GUARDNOTICE_D + pub] }], {
      onevent(e) {
        if (!sk) return;
        const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
        if (d !== GUARDNOTICE_D + pub) return;
        let dec; try { dec = JSON.parse(nip44d(e.content, nip44ck(sk, e.pubkey))); } catch { return; }
        if (!dec || typeof dec !== 'object') return;
        // The author IS the church: the relay takes guardnotice: from a church key only (gateway.mjs accept()).
        const cp = e.pubkey;
        // ONLY THE NEWEST NOTICE COUNTS, PER CHURCH (audit of 4f08ca4 finding 9; re-audit finding 4). Each church
        // has its own slot for this parent, and a second relay can hand over an OLDER copy after a newer one has
        // been applied — so an older copy than one already applied from THAT church this session is ignored, by
        // the relay's own order (_newerDoc). Another church's notice is a different slot and is never compared.
        // The SAME copy again (every re-subscribe re-delivers it) is applied again: that is how a retraction
        // that failed, or a family wiped by a mid-session lock, is put right.
        const key = cp + '|' + pub;
        const prevN = _noticeSeenGet(key);
        if (prevN && prevN.id !== e.id && _newerDoc(prevN, e)) return;
        _noticeSeenSet(key, { created_at: e.created_at || 0, id: String(e.id || '') });
        _noticeApplied.add(key);   // at least as new as the stamp, by the check above
        if (Array.isArray(dec.children)) {
          _applyGuardianList(cp, dec, e);
          if (dec.children.length) _needAuth = true;
          return;
        }
        // ── AN OLDER CONSOLE: no list. ──
        // A REMOVAL. Drop it locally, and retract this parent's own request for the child on the relay where one
        // is known (owner, 2026-10-01) — dropping it locally alone did not survive a PIN lock: the rebuild
        // re-added the child from the request still there. Nothing about the removal is kept on the phone.
        if (dec.removed) {
          const child = _hex64(dec.removed); if (!child) return;
          const entry = _loadChildren().find(c => c && c.child === child);
          _removeChildLink(child);
          if (_ownRequestKnown(entry, child)) _retractGuardReq(child, cp, entry && entry.ts);
          _releaseHeld(cp);   // an older console names no list: every other held request is shown pending, as before
          try { window.dispatchEvent(new CustomEvent('trinity-guardian-removed', { detail: { child } })); } catch (x) {}
          _familyChanged(cp);
          return;
        }
        if (!dec.child || dec.child === pub) return;
        const ex = _loadChildren().find(c => c && c.child === dec.child);
        if (ex && ex.viaSteward) return;   // already recorded as a steward-initiated link — no-op
        // viaSteward: the steward INITIATED this link, so it's already done — the notice IS the confirmation. The
        // parent's UI shows it as linked, not "waiting for the steward to confirm". Also UPDATES an older link that
        // predates this flag (so parents linked before the fix heal on the next notice, without a re-link).
        _saveChildLink({ child: dec.child, name: dec.name || (ex && ex.name) || '', churchPub: cp, ts: (ex && ex.ts) || e.created_at || Math.floor(Date.now() / 1000), viaSteward: true });
        _unlinkedNow.delete(dec.child);
        _releaseHeld(cp);
        _needAuth = true;   // now a guardian → authenticate to read the church's confirmation
        try { window.dispatchEvent(new CustomEvent('trinity-guardian-added', { detail: { child: dec.child } })); } catch (x) {}
        _familyChanged(cp);
      },
      oneose() {},
    });
    return () => { try { sub.close(); } catch {} };
  },
  // HAS THIS CHURCH ANSWERED "WHO ARE MY CHILDREN" YET, THIS SESSION? True once a whole-list notice from it has
  // been applied or the rebuild of this parent's own requests got a genuine answer — and true at once with no
  // key, when neither can ever happen. The Family sheet uses it to say "checking" instead of "no children
  // linked … you can make one below", which invited a second account for a child whose link simply had not
  // arrived yet. NOT answered while a stamped notice exists that this session has not applied (NEW-1, see
  // _noticeApplied): the rebuild answering for the parent's own requests says nothing about the links.
  familyAnswered(churchNpub) {
    if (!sk) return true;
    const cp = toPub(churchNpub) || churchNpub;
    return !!cp && _familyAnswered.has(cp) && !_stampUnapplied(cp);
  },

  // ── safeguarding v2: a parent creates a child account they own (sets the child up in the church and asks
  // the steward to confirm the link). Returns { childPub, mnemonic, npub, name, published, ok } so the UI can
  // show the child's recovery words + a one-scan login QR (handoff to the child's device).
  // The mnemonic is NOT persisted (paper stays foundational) — the parent saves it at creation.
  // `opts.mnemonic` — the child's key, OWNED BY THE CALLER so that a retry finishes the same child's account
  // instead of minting a second one. Omit it and a fresh key is minted here, as it always was. ──
  async createChildAccount(churchNpub, childName, opts) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !sk) throw new Error('Join a church first.');
    // A MARKED CHILD DOES NOT SET UP OTHER CHILDREN'S ACCOUNTS (sim A2 #10). The screen hides the row; this is
    // the backstop for a build that shows it anyway. It fails OPEN on purpose: only a CONFIRMED answer for THIS
    // member in THIS church refuses (_sgMine is null for anyone else, and for a cold start), so a parent whose
    // clearance has not arrived yet is not locked out. Nothing is minted or published before this line.
    const _me = _sgMine(cp);
    if (_me && _me.isMinor) throw new Error('A young person’s account can’t set up another account.');
    const name = String(childName || '').trim(); if (!name) throw new Error('Enter the child’s name.');
    // THE KEY COMES FROM THE CALLER, so "try again" finishes THIS child rather than starting another. It was
    // minted here, and the UI's only retry was to call this function again: one child, TWO accounts, two
    // guardian requests for a steward to judge, and the first account permanently unrecoverable — its sealed
    // name can only ever be signed by a key the parent was never shown. Every document below is REPLACEABLE
    // (a kind 0, or a kind-30078 with a fixed d-tag), so re-running with the same key overwrites rather than
    // duplicates — that is what makes a retry safe. AUDIT-2026-08-29.
    // Still mints one when the caller has none: an older caller, or a UI that could not reach the key minter.
    const mnemonic = (opts && opts.mnemonic) || window.TrinityIdentity.makeInvite().mnemonic;   // vetted key minter
    const childSk = privateKeyFromSeedWords(mnemonic);
    const childPub = getPublicKey(childSk);
    const ts = Math.floor(Date.now() / 1000);
    // The child's kind-0 profile. NO auto-claimed handle — this mirrored publishProfile, and it is the most
    // sensitive instance of that bug: it published a CHILD's name as a guessable lookup handle on the church's
    // relay, so anyone could ask "is there a <child's name> here?" and be handed their identity. The parent
    // path was fixed in the same pass; this is the sibling call site it would have been easy to miss.
    // AUDIT-2026-07-27.
    // STAGE 2, and this is the instance that matters most: a CHILD's name in a world-shaped cleartext profile.
    // It is sealed like any other member's now. The child has no congregation key yet (the church wraps one for
    // them once the roster picks them up), so this first copy is sealed to the CHURCH key — the same path a
    // member awaiting approval uses — and is re-sealed to the congregation key when one arrives.
    const childProfile = {};
    const k0 = finalizeEvent(_monotonicF({ kind: 0, created_at: ts, tags: [], content: JSON.stringify(childProfile) }), childSk);
    let childNameDoc = null;
    try {
      const body = JSON.stringify({ name });
      const ct = nip44e(body, nip44ck(childSk, cp));            // the church's copy, so a steward sees who this is
      const own = nip44e(body, nip44ck(childSk, childPub));     // the child's own recovery copy, same shape as everyone's
      childNameDoc = finalizeEvent(_monotonicF({ kind: 30078, created_at: ts, tags: [['d', 'trinityone/name:' + cp], ['t', NET], ['church', cp]], content: JSON.stringify({ c: ct, m: own }) }), childSk);
    } catch (e) {}
    const join = finalizeEvent(_monotonicF({ kind: 30078, created_at: ts, tags: [['d', 'trinityone/member:' + cp], ['t', NET], ['p', cp]], content: JSON.stringify({ joined: ts }) }), childSk);
    // the parent's guardian-link REQUEST (signed by the parent) — the steward confirms it
    // NO NAMES IN THE REQUEST. This carried the child's name AND the parent's, in cleartext, in a document any
    // effective member of the church could read — a worse leak than the kind-0 it sat beside, and it survived
    // Stage 1 untouched. Nothing needed them: the console records them as `claimed…` and the card deliberately
    // renders the name IT resolved from the roster instead, precisely because a requester-supplied name is
    // forgeable (SECURITY-AUDIT-2026-07-20 C1). So they are simply gone. AUDIT-2026-07-27.
    // THE CHILD'S OWN ACKNOWLEDGEMENT, embedded in the request as `ack` and NEVER published on its own (SIGNUP-SAFEGUARDING-GAPS gap 1,
    // the app half of the relay's guardAckOk in scripts/gateway.mjs). Signed with the CHILD'S key, which only this phone holds, so
    // nobody can forge it for somebody else: it says "I am the child of THIS parent at THIS church". A relay that verifies it treats
    // the child as a minor from the moment the request lands, instead of only after a steward presses Confirm. THE SHAPE IS A
    // CONTRACT with the relay — kind 30078, pubkey = the child, d = 'trinityone/guardreq:ack:<churchpub>' (built from the guardreq
    // prefix so it is NOT a new document type), a ['p', parentpub] tag, content {parent, church} — and the request must carry a
    // ['p', churchpub] tag naming a registered church. A drift here is SILENT (the relay just ignores a bad ack), so
    // scripts/a-parent-minted-child-is-a-minor-on-a-real-relay.test.mjs publishes this function's own output to a real gateway.
    // INTENTIONALLY not _monotonicF: the ack is embedded in req.content and never published as its own document, so it has no tie to lose.
    const ack = finalizeEvent({ kind: 30078, created_at: ts, tags: [['d', 'trinityone/guardreq:ack:' + cp], ['p', pub]], content: JSON.stringify({ parent: pub, church: cp }) }, childSk);
    const req = finalizeEvent(_monotonicF({ kind: 30078, created_at: ts, tags: [['d', 'trinityone/guardreq:' + childPub], ['t', NET], ['p', cp], ['p', childPub]], content: JSON.stringify({ child: childPub, parent: pub, ack }) }), sk);
    // PUBLISH FIRST, REVEAL SECOND. This used to console.warn each failure and return the twelve words
    // regardless. On a bad link a parent wrote them down, set up the child's phone, and there was no join
    // document, no sealed name and nothing for the steward — the row said "Waiting for steward to confirm"
    // for ever and nothing retried. The words are shown once and stored nowhere, so "it looked like it
    // worked" IS the failure. AUDIT-2026-08-29.
    // ⚠ `sent` STAYS BOOLEAN AND THE REASON RIDES ALONGSIDE, which is not fastidiousness. `ok` below is
    // `!!(published.join && published.name && published.req)`, so if this returned a truthy STRING for an
    // unacknowledged publish, all three would be truthy and the whole call would report SUCCESS over three
    // documents nobody confirmed. The reason goes in a parallel map instead; every existing contract holds.
    const why = { join: '', k0: '', name: '', req: '' };
    const sent = async (e, key) => { if (!e) return false; try { await _publishAny(publishSetFor(cp), e); return true; } catch (err) { console.warn('[fellowship] child publish failed', err); if (key) why[key] = _pubReason(err); return false; } };
    const published = { join: false, k0: false, name: false, req: false };
    // A GATE, NOT A BATCH. The other three used to go out whatever became of the join. The join is what makes
    // the child a member, and the relay will not accept a name document from a pubkey it does not already know
    // is a member — so on a failed join the name was guaranteed to be refused, while the kind-0 and the
    // guardian request still landed for a pubkey that belongs to no church. The screen meanwhile told the
    // parent "nothing has been set up yet". AUDIT-2026-08-29.
    published.join = await sent(join, 'join');
    if (published.join) {
      // the empty kind-0 has no ordering constraint of its own, so it rides alongside the name rather than
      // costing a fourth round trip — _publishAny has no timeout and a parent is watching "Setting up…".
      const both = await Promise.all([sent(k0, 'k0'), sent(childNameDoc, 'name')]);
      published.k0 = both[0]; published.name = both[1];
      // AND THE REQUEST ONLY ONCE THE STEWARD CAN READ IT. The console deliberately will not resolve a
      // requester-supplied name (it is forgeable — SECURITY-AUDIT-2026-07-20 C1), so a request that arrives
      // without the sealed name asks a real person to approve a bare npub. It is also the one document
      // _rebuildFamily reads back on the next launch, so sending it over a failed name is exactly what
      // resurrects a blank-named "Waiting for steward to confirm" row for a setup that never finished.
      if (published.name) published.req = await sent(req, 'req');
    }
    // WHAT "CREATED" MEANS: all three of join, name and request. The join makes the child a member; the sealed
    // name is what the steward reads when confirming the link; the REQUEST is the only thing that ever asks
    // them to. `ok` left the request out, so a parent whose request alone failed was told it had worked and
    // the row read "Waiting for steward to confirm" for ever — nothing re-sends it, and this function is the
    // only publisher of a LIVE `guardreq:` in the codebase (_retractGuardReq writes only its retraction). It is also the likeliest of the four to fail: it alone is
    // signed by the PARENT's key, so it alone counts against the parent's per-member document cap. The kind-0
    // is an empty profile by design (AUDIT-2026-07-27) and costs nothing if it is late, so it is not counted.
    const ok = !!(published.join && published.name && published.req);
    // Only remember a link there is something to remember. Saving it regardless left a ghost row reading
    // "Waiting for steward to confirm" for an account no relay had ever heard of.
    if (ok) _saveChildLink({ child: childPub, name, churchPub: cp, ts });
    _needAuth = true;   // M3: now a guardian — must NIP-42-auth to read the church's confirmation of this link (connTick reconnects with auth)
    // The mnemonic comes back even when ok is false, ON PURPOSE: it is how the caller retries the SAME child.
    // `why` — WHICH KIND OF FAILURE, per document. The screen needs it for one branch in particular:
    // see the note on the `!p.join` arm in app/identity.jsx. Empty string where nothing failed.
    return { childPub, mnemonic, npub: npubEncode(childPub), name, published, why, ok };
  },
  // the children this parent has set up (local record; no secrets) — [{ child, name, churchPub, ts }]
  myChildren(churchNpub) {
    // F11: a REBUILT link carries no name. The guardian request stopped carrying the child's name in the
    // clear (AUDIT-2026-07-27, correctly — it was readable by the whole church), so the rebuild has nothing
    // to store and the family screen rendered a blank row. The parent is a member of the same church, so
    // the child's sealed name resolves through exactly the same map every other member's does; fall back to
    // the deterministic handle when it has not arrived yet, rather than showing nothing.
    const list = _loadChildren().map(c => (c && !c.name && c.child) ? { ...c, name: (displayFor(c.child) || {}).name || '' } : c);
    if (!churchNpub) return list;
    const cp = toPub(churchNpub); return cp ? list.filter(c => c.churchPub === cp) : list;
  },

  // ── joining: read whether a church gates joining behind steward approval, and where I stand ──
  // onState({ approval, isAdmitted, isPending }). isPending = the church requires approval and I'm not
  // on its admitted list yet (the relay withholds my posting until the steward approves me).
  subscribeChurchJoin(churchNpub, onState) {
    const pubk = toPub(churchNpub);
    if (!pubk) { onState({ approval: false, isAdmitted: true, isPending: false }); return () => {}; }
    // `approval` is NOT held as a variable any more: it is computed when it is READ (_approval below), from every author's
    // newest joinpolicy copy and the roster AS IT IS NOW. It used to be decided at ARRIVAL, which dropped a steward's newer
    // copy that beat the roster here and never looked at it again — so a phone that took church(approval:true) then a newer
    // steward(false) and THEN the roster ended on `true` (SIGNUP-SAFEGUARDING-GAPS gap 4, reproduced on the shipped bundle).
    // THE ADMITTED LIST IS A UNION OF EVERY AUTHOR'S NEWEST COPY, NOT WHICHEVER DOCUMENT ARRIVED LAST. `admitted:` is
    // one replaceable document PER AUTHOR (the church, and each steward who approves people), the relay's gate
    // unions them (scripts/gateway.mjs rebuildAdmitted), and so does the console (subscribeAdmitted). This kept one
    // `admitted` variable and overwrote it on every arrival, so a steward's approval followed by ANY later copy from
    // the church (which does not carry the steward's names) left the approved member on "Waiting for approval" on a
    // phone the relay was already treating as admitted. Sim item 22, 2026-10-02.
    // Each author's own newer list replaces their own older one (a name they drop is really dropped from their copy);
    // trust is applied when the union is READ, so a copy that arrived before the steward roster did is counted as soon
    // as the roster arrives (onroster -> emit) instead of being thrown away, and a steward later revoked stops counting.
    const admittedByAuthor = new Map();   // author pubkey -> { at, pubkeys }
    // EVERY COPY THE CHURCH'S RELAYS SERVE COUNTS — NOT ONLY THE CURRENT ROSTER'S (item D; owner 2026-09-16 "approved
    // members must always survive a steward leaving"). This used to skip any author not on the CURRENT roster, so the
    // moment a phone took a roster without the delegate who approved this member, isAdmitted went false and Chat said
    // "You're no longer in this church" — for nothing the member did. The relay now serves an `admitted:` copy only
    // from the church, a current steward, or a steward it accepted the copy from while they were one (gateway.mjs
    // ADMITTED_RECEIPTS), which is exactly the set it honours itself; our relays are the only ones admitted
    // (CLAUDE.md §10). And this answer is only ever about `me`: a forged copy could change what this phone shows
    // about its own membership, never what the relay lets it read or write. Only Block removes someone.
    const _admittedUnion = () => {
      const all = new Set();
      for (const v of admittedByAuthor.values()) for (const pk of v.pubkeys) if (pk) all.add(pk);
      return all;
    };
    const me = window.Fellowship.myPubkey || pub;
    // CARRY WHETHER WE WERE ABLE TO ASK. `admitted` is a GATED read: if the relay refused our NIP-42 proof it
    // comes back empty, which is indistinguishable from "the church has not admitted you". The screen that
    // renders this then tells an admitted member their request is still waiting. Emit the raw signal and let
    // the app decide what to say — this file must not own that copy.
    // ── openKnown: "this church is KNOWN to let people join without approval" (PLAN-member-invite-open-church
    // 2026-11-17, audit amendment H1). It is a SEPARATE answer from `approval`, on purpose. `approval` above is the
    // newest TRUSTED copy (since 2026-11-19, plan R-M1; it was last-arrival-wins) and drops a steward's copy that arrives
    // before the roster; it drives the pending/removed screens. `openKnown` gates something a member can DO
    // (share the church's join link from the community menu), so it is default-deny and order-independent:
    //   · each author's NEWEST joinpolicy copy is kept, whoever they are (like admittedByAuthor) — a copy that
    //     arrives before the roster is not thrown away;
    //   · the newest copy OVERALL wins, whoever signed it (a same-second tie goes to the lowest id, as the relays
    //     decide), and trust is decided when it is READ, on every emit: the church key, or a steward on the
    //     CURRENT roster;
    //   · open only if that newest copy is TRUSTED and is a live document whose approval is false. A newer copy
    //     from a key we cannot (yet, or any longer) trust makes the answer UNKNOWN, i.e. not open — it does not
    //     fall back to an older trusted "open" (audit of 928e87c9). Default-deny: a stranger's copy can at worst
    //     hide this button, never show it. No document, a deletion, an empty or unparseable body, or
    //     approval:true → false. "We never heard" is never "open".
    const policyByAuthor = new Map();   // author pubkey -> { at, id, open, approval }
    const _openKnown = () => {
      const roster = _churchRoster.get(pubk);
      let win = null;
      let winBy = '';
      for (const [author, v] of policyByAuthor) {
        if (!win || v.at > win.at || (v.at === win.at && String(v.id) < String(win.id))) { win = v; winBy = author; }
      }
      if (!win) return false;
      if (winBy !== pubk && !(roster && roster.has(winBy))) return false;   // newest copy is untrusted → unknown
      return !!win.open;
    };
    // WHAT THE PHONE SHOWS FOR "does joining need approval?" — the NEWEST copy among the authors we trust RIGHT NOW (the church key,
    // or a steward on the current roster), whoever signed it; a same-second tie goes to the lower event id, as the relays decide. An
    // author who is not (or is no longer) trusted pins NOTHING (the removed-helper void rule, Fable audit LOW). A tombstone, an
    // empty or an unparseable body reads `false`, and so does having no trusted copy at all — the existing default; this is a
    // DISPLAY value (the relay enforces approval whatever this phone shows). `approval` is stored separately from `open` because
    // `open` is "approval === false" and so cannot tell approval:true from a deleted or unparseable copy.
    const _approval = () => {
      const roster = _churchRoster.get(pubk);
      let win = null;
      for (const [author, v] of policyByAuthor) {
        if (author !== pubk && !(roster && roster.has(author))) continue;
        if (!win || v.at > win.at || (v.at === win.at && String(v.id) < String(win.id))) win = v;
      }
      return win ? !!win.approval : false;
    };
    const emit = () => { const isAdmitted = !!(me && _admittedUnion().has(me)); const approval = _approval();
      onState({ approval, isAdmitted, isPending: approval && !isAdmitted, authFailed: authState().failed, openKnown: _openKnown() }); };
    return _onChurchDocs(pubk, {
      onevent(e, d) {
        if (d === 'trinityone/admitted:' + pubk) {
          const prev = admittedByAuthor.get(e.pubkey);
          if (prev && e.created_at < prev.at) return;   // this author's own older list
          let list = []; try { list = (JSON.parse(e.content).pubkeys) || []; } catch { list = []; }
          admittedByAuthor.set(e.pubkey, { at: e.created_at, pubkeys: Array.isArray(list) ? list : [] });
          emit(); return;   // who counts is decided in _admittedUnion, when it is read
        }
        // The per-author record for BOTH `approval` and `openKnown`: kept whoever signed it, and who counts is decided when
        // each is READ (_approval / _openKnown), never at arrival.
        if (d === 'trinityone/joinpolicy:' + pubk) {
          const prev = policyByAuthor.get(e.pubkey);
          const at = e.created_at || 0, id = String(e.id || '');
          if (!prev || at > prev.at || (at === prev.at && id < prev.id)) {
            let open = false, approval = false;
            if (!e.tags.some(t => t[0] === 'deleted') && e.content) { try { const j = JSON.parse(e.content); open = !!(j && typeof j === 'object' && j.approval === false); approval = !!(j && typeof j === 'object' && j.approval); } catch { open = false; approval = false; } }
            policyByAuthor.set(e.pubkey, { at, id, open, approval });
          }
          // Recorded BEFORE any trust check, whoever signed it: who counts is decided when it is READ (_approval, _openKnown), on
          // every emit, so a copy that arrived before the roster is counted the moment the roster arrives (onroster -> emit).
          emit(); return;
        }
      },
      onroster() { emit(); },
      oneose() { emit(); },
    });
  },

  // ── WHERE A HOME-SCREEN WIDGET MAY FETCH THIS CHURCH'S PUBLIC VERSE PROMPT (reference/PLAN-phone-widget-
  // 2026-11-16.html §4b; CLAUDE.md rule 10, reference/RELAY-ADMISSION.md) ──
  // ONLY relays this church's read set ADMITTED: relaysForChurch(cp), which is the candidate list AFTER the
  // admission gate (_netRelays -> _gate.admit). This adds no candidate and never reads churchRelaysRaw() (the
  // deliberately UNGATED bootstrap list), so it cannot widen which machines a church talks to. wss:// only —
  // turned into the https:// origin the relay serves /public/ on (the console's _webFeedBase does the same).
  // An empty list (nothing proved yet) is an honest answer: the caller writes no address.
  widgetFeedBases(churchNpub) {
    const cp = toPub(churchNpub);
    if (!cp) return null;
    let list = [];
    try { list = relaysForChurch(cp) || []; } catch (e) { list = []; }
    const bases = [...new Set(list.map(u => String(u || '')).filter(u => /^wss:\/\//i.test(u))
      .map(u => u.replace(/^wss:/i, 'https:').replace(/\/relay\/?$/i, '').replace(/\/+$/, '')))];
    return { npub: npubEncode(cp), bases };
  },

  // ── WHICH RELAY A MEMBER'S INVITE LINK NAMES (PLAN-member-invite-open-church-2026-11-17, amendments M1-M3;
  // CLAUDE.md rule 10, reference/RELAY-ADMISSION.md) ──
  // For a self-hosted church the link must name the church's OWN box, as the console's Steward.joinUrl() does,
  // not the shared pool. A link's &relay= is only a HINT on the receiving phone (it must pass admission there),
  // but what this phone puts in it is still chosen as narrowly as publishSetFor chooses a box to write to:
  //   · candidates are relaysForChurch(cp) — the set AFTER this phone's admission gate — and nothing else;
  //   · a candidate counts only if the key it PROVED (_gate.provedKey) is named in this church's own signed
  //     relay-net document, read from the cache churchRelayNet keeps, and only a document really read
  //     (docAt > 0). Matched on the key, never the URL (RELAY-ADMISSION trap 2);
  //   · never a shipped/canonical relay (address or key), wss:// only, never a private/LAN host;
  //   · several → alwaysOn first, then URL order, so two members of one church share the same link.
  // `relayname` comes from the MATCHED SIGNED entry, never from trinityone.relaynames (link-planted, unverified),
  // and only when an own box was chosen. No match, or a cold cache → the shared relay with no name: exactly the
  // link this app always made. Adds no candidate, reads nothing new, writes nothing.
  inviteRelayFor(churchNpub) {
    const fallback = { relay: CANONICAL_RELAY, relayname: '' };
    const cp = toPub(churchNpub);
    if (!cp) return fallback;
    try {
      const doc = _relayNetCache.get(cp);
      if (!doc || !(doc.docAt > 0)) return fallback;
      const byKey = new Map();
      for (const e of (doc.entries || [])) { const k = String((e && e.pubkey) || '').toLowerCase(); if (k && !byKey.has(k)) byKey.set(k, e); }
      if (!byKey.size) return fallback;
      const key = (u) => { try { return normalizeURL(u); } catch (e) { return String(u || ''); } };
      const shippedUrls = new Set([...CANONICAL_RELAYS, ...Object.keys(CANONICAL_RELAY_PUBS || {})].map(key));
      const shippedKeys = new Set(Object.values(CANONICAL_RELAY_PUBS || {}).flat().map(k => String(k || '').toLowerCase()));
      const picks = [];
      for (const u of (relaysForChurch(cp) || [])) {
        if (typeof u !== 'string' || !/^wss:\/\//i.test(u)) continue;
        if (shippedUrls.has(key(u)) || _inviteHostIsPrivate(u)) continue;
        const k = _gate.provedKey(u, cp);
        if (!k || shippedKeys.has(k)) continue;
        const entry = byKey.get(k);
        if (entry) picks.push({ u, entry });
      }
      if (!picks.length) return fallback;
      picks.sort((a, b) => ((b.entry.alwaysOn !== false) - (a.entry.alwaysOn !== false)) || (a.u < b.u ? -1 : a.u > b.u ? 1 : 0));
      const best = picks[0];
      const nm = (typeof best.entry.name === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(best.entry.name)) ? best.entry.name : '';
      return { relay: best.u, relayname: nm };
    } catch (e) { return fallback; }
  },

  // ── read the reading plans a church shares (kind-30078, d=plan:) ──
  subscribeChurchVersePrompt(churchNpub, cb) {
    const pubk = toPub(churchNpub);
    if (!pubk) { cb(null); return () => {}; }
    let current = null, newest = null;   // newest: { ts, id } of the newest copy seen, live or withdrawn
    const _trust = (e) => _churchVoice(pubk, { _by: e.pubkey });
    const stop = _onChurchDocs(pubk, {
      want: ['trinityone/verse-prompt'],
      onevent(e, d) {
        if (d !== 'trinityone/verse-prompt') return;
        if (!_trust(e)) return;
        // NEWEST WINS, TOMBSTONES INCLUDED (plan PLAN-removed-steward-fixes-F1-F4 §0b R-M1). A withdrawal cleared the prompt
        // whatever its date, and once cleared an OLDER live copy came back. Every copy — live or withdrawn — is now compared
        // with the newest seen; on an exact same-second tie the RELAY keeps the lowest event id, so do the same.
        if (newest && (newest.ts > e.created_at || (newest.ts === e.created_at && String(newest.id || '') <= String(e.id || '')))) return;
        newest = { ts: e.created_at, id: e.id };
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { if (current) { current = null; cb(null); } return; }
        try { const j = JSON.parse(e.content); current = { ref: j.ref || '', note: j.note || '', schedule: Array.isArray(j.schedule) ? j.schedule : (j.showAt ? [{ at: j.showAt, ref: j.ref || '', note: j.note || '' }] : []), ts: e.created_at, id: e.id }; cb(current); } catch {}
      },
      oneose() { cb(current); },
    });
    return stop;
  },

  subscribeChurchPlans(churchNpub, onPlans) {
    const pubk = toPub(churchNpub);
    if (!pubk) { onPlans([]); return () => {}; }
    const PLAN_D = 'trinityone/plan:';
    const byId = new Map();
    const versions = new Map();   // id -> Map(author -> their copy); see src/church-doc-store.src.js
    const _trust = (rec) => _churchVoice(pubk, rec);   // the church key, or a steward still on its signed roster
    _seedFromCache(versions, byId, loadDocCache('plans', pubk), _trust);   // paint cached instantly — and seed the store
    let timer = null;   // re-emit when the next scheduled item is due (drip release)
    let eosed = false;   // sticky: hold last-known until EOSE
    const emit = () => {
      const all = [...byId.values()].filter(x => _churchVoice(pubk, x));   // roster-trust (M2)
      if (!eosed && !all.length) return;
      saveDocCache('plans', pubk, all);
      onPlans(scheduleVisible(all).sort((a, b) => (a.created || a.ts || 0) - (b.created || b.ts || 0)));
      timer = scheduleNextReveal(all, timer, emit);
    };
    if (byId.size) emit();   // paint cached plans before the shared hub replays/answers
    const stop = _onChurchDocs(pubk, {
      want: [PLAN_D],   // replay only this slice of the hub (see _hubBufSet)
      onevent(e, d) {
        if (!d.startsWith(PLAN_D)) return;
        const id = d.slice(PLAN_D.length);
        // AUDIT-2026-07-24 (plans): A tombstone is only honoured from an author who could have written the doc in the first place. kind-30078 is per-author, so a stranger's delete never replaces the original on the relay — but keying purely on the d-tag meant honouring it here HID the real one from this member, and the blanked list was then persisted to localStorage. Fixed for care needs in b15c146; same everywhere.
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { if (_churchVoice(pubk, { _by: e.pubkey })) { _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) }); emit(); } return; }
        try { _absorbById(versions, byId, id, { id, ...JSON.parse(e.content), ts: e.created_at, _by: e.pubkey }, _trust); emit(); } catch {}
      },
      onroster() { _reduceAll(versions, byId, _trust); emit(); },   // a revocation must promote the church's copy, not just hide theirs
      oneose() { eosed = true; if (byId.size) emit(); },   // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
    });
    return () => { stop(); if (timer) clearTimeout(timer); };
  },

  // ── read the devotionals a church shares (kind-30078, d=devotional:) — full content for rendering ──
  subscribeChurchDevotionals(churchNpub, onDevos) {
    const pubk = toPub(churchNpub);
    if (!pubk) { onDevos([]); return () => {}; }
    const DEVO_D = 'trinityone/devotional:';
    const byId = new Map();
    const versions = new Map();   // id -> Map(author -> their copy); see src/church-doc-store.src.js
    const _trust = (rec) => _churchVoice(pubk, rec);   // the church key, or a steward still on its signed roster
    _seedFromCache(versions, byId, loadDocCache('devos', pubk), _trust);   // paint cached instantly — and seed the store
    // honour the steward's explicit order (lower = first); unordered devotionals fall back to newest-first
    const ord = d => (typeof d.order === 'number' ? d.order : Infinity);
    let timer = null;   // re-emit when the next scheduled devotional is due (drip release)
    let eosed = false;   // sticky: hold last-known until EOSE
    const emit = () => {
      const all = [...byId.values()].filter(x => _churchVoice(pubk, x));   // roster-trust (M2)
      if (!eosed && !all.length) return;
      saveDocCache('devos', pubk, all);
      onDevos(scheduleVisible(all).sort((a, b) => ord(a) - ord(b) || (b.ts || 0) - (a.ts || 0)));
      timer = scheduleNextReveal(all, timer, emit);
    };
    if (byId.size) emit();   // paint cached devotionals before the shared hub replays/answers
    const stop = _onChurchDocs(pubk, {
      want: [DEVO_D],   // replay only this slice of the hub (see _hubBufSet)
      onevent(e, d) {
        if (!d.startsWith(DEVO_D)) return;
        const id = d.slice(DEVO_D.length);
        // AUDIT-2026-07-24 (devotionals): A tombstone is only honoured from an author who could have written the doc in the first place. kind-30078 is per-author, so a stranger's delete never replaces the original on the relay — but keying purely on the d-tag meant honouring it here HID the real one from this member, and the blanked list was then persisted to localStorage. Fixed for care needs in b15c146; same everywhere.
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { if (_churchVoice(pubk, { _by: e.pubkey })) { _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) }); emit(); } return; }
        try { _absorbById(versions, byId, id, { id, ...JSON.parse(e.content), ts: e.created_at, _by: e.pubkey }, _trust); emit(); } catch {}
      },
      onroster() { _reduceAll(versions, byId, _trust); emit(); },   // a revocation must promote the church's copy, not just hide theirs
      oneose() { eosed = true; if (byId.size) emit(); },   // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
    });
    return () => { stop(); if (timer) clearTimeout(timer); };
  },

  // ── generic reader for the church's own addressable docs with a given d-prefix ──
  _subChurchAddr(churchNpub, prefix, map, onItems) {
    const pubk = toPub(churchNpub);
    if (!pubk) { onItems([]); return () => {}; }
    const byId = new Map();
    const versions = new Map();   // id -> Map(author -> their copy). See _absorbById: a delete must be able to
                                  // put the OTHER author's rota back rather than leaving the Sunday blank.
    const _trust = (rec) => _churchVoice(pubk, rec);   // the church key, or a steward still on its signed roster
    let eosed = false;   // sticky: hold last-known until EOSE
    const emit = _coalesce(() => { const v = [...byId.values()].filter(x => _churchVoice(pubk, x)).sort((a, b) => (b.ts || 0) - (a.ts || 0)); if (!eosed && !v.length) return; onItems(v); });   // roster-trust (M2)
    return _onChurchDocs(pubk, {
      emit,   // so the hub can cancel a queued emit when this handler tears down
      want: [prefix],   // replay only this slice of the hub (see _hubBufSet)
      onevent(e, d) {
        if (!d.startsWith(prefix)) return;
        const id = d.slice(prefix.length);
        // AUDIT-2026-07-24 (services/rotas/rosters/rooms): A tombstone is only honoured from an author who could have written the doc in the first place. kind-30078 is per-author, so a stranger's delete never replaces the original on the relay — but keying purely on the d-tag meant honouring it here HID the real one from this member, and the blanked list was then persisted to localStorage. Fixed for care needs in b15c146; same everywhere.
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { if (_churchVoice(pubk, { _by: e.pubkey })) { _forgetById(versions, byId, id, e.pubkey, e.created_at, _trust, { churchPub: pubk, targets: _tombstoneTargets(e) }); emit(); } return; }
        try {
          const c = _openChurchDoc(pubk, e.content);
          // sealed, and this member has no key for it yet — keep it in the list as LOCKED so the screen can
          // say so. Dropping it here is what would turn "your key hasn't arrived" into "nothing is on".
          if (c === null) { _absorbById(versions, byId, id, { id, _locked: true, ts: e.created_at, _by: e.pubkey }, _trust); emit(); return; }
          _absorbById(versions, byId, id, { id, ...map(c, id), ts: e.created_at, _by: e.pubkey }, _trust); emit();
        } catch {}
      },
      onroster() { _reduceAll(versions, byId, _trust); emit(); },   // a revocation must promote the church's copy, not just hide theirs
      oneose() { eosed = true; if (byId.size) emit(); },   // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
    });
  },
  // ── serving: services, per-service rotas, rosters, events the church publishes ──
  // ── PLANNING DOCUMENTS of ONE group (2026-11-30): the master documents behind the planning cards in that group's chat ──
  // Read through _subChurchAddr (which opens the sealed body under the church name key, honours a tombstone only from a church
  // voice, and keeps every copy through _churchVoice trust), then narrowed to THIS group. A document with no group (a steward-only
  // note) or another group's is never returned; a draft is held back from members. The relay gates the same documents on read
  // (canRead PLANNING_D), so this is the second wall, not the first.
  // CALLERS (rule 2): none in app/ yet — the chat card (PlanningCard) carries its own text; this is the engine for a reader that
  // wants the live document. Tested by a-planning-document-engine-roundtrip.
  subscribeGroupPlanningDocs(churchNpub, groupId, onDocs) {
    if (!groupId) { onDocs([]); return () => {}; }
    return window.Fellowship._subChurchAddr(churchNpub, 'trinityone/planning:',
      (c, id) => ({ id, groupId: c.groupId || '', title: c.title || '', subtitle: c.subtitle || '', text: c.text || '', draft: !!c.draft, created: c.created || 0 }),
      (docs) => onDocs(docs.filter(d => !d._locked && d.groupId === groupId && !d.draft).sort((a, b) => (b.created || b.ts || 0) - (a.created || a.ts || 0))));
  },
  subscribeChurchServices(churchNpub, cb) { return window.Fellowship._subChurchAddr(churchNpub, 'trinityone/service:', (c, id) => ({ id, date: c.date, time: c.time, name: c.name, calendarHidden: !!c.calendarHidden, eventId: c.eventId || '' }), cb); },
  // The church's LICENSED Bible config (steward.src.js publishBibleApi): the cleartext list 'trinityone/bible-api' and the name-key-sealed
  // 'trinityone/bible-api-key'. cb({ provider, translations:[{id,providerBibleId,name,abbreviation?,default?}], key }) or cb(null) when the church
  // has no list. `key` is '' until the sealed key opens (name key not here yet) or when it names a different provider than the list. The caller
  // hands the key to Bible.setLicensed and must NOT put it in UI state. CALLERS (rule 2): app/app.jsx (one effect) only.
  subscribeChurchBibleApi(churchNpub, cb) {
    return window.Fellowship._subChurchAddr(churchNpub, 'trinityone/bible-api',
      (c, id) => {
        if (id === '') return { translations: Array.isArray(c.translations) ? c.translations : [], provider: c.provider || '' };
        if (id === '-key') return { keys: (c.keys && typeof c.keys === 'object') ? c.keys : (c.provider && c.key ? { [c.provider]: c.key } : {}) };
        return { _other: true };
      },
      (docs) => {
        const list = docs.find(d => d.id === '' && !d._locked && !d._other);
        if (!list) { cb(null); return; }
        const kd = docs.find(d => d.id === '-key' && !d._locked && !d._other);
        const keysMap = (kd && kd.keys) ? kd.keys : {};
        const tr = list.translations.filter(t => t && typeof t.id === 'string' && t.id && typeof t.providerBibleId === 'string' && t.providerBibleId)
          .map(t => ({ id: t.id, providerBibleId: t.providerBibleId, name: String(t.name || t.id), abbreviation: t.abbreviation ? String(t.abbreviation) : '', default: !!t.default, provider: String(t.provider || list.provider || '') }));
        cb({ translations: tr, keys: keysMap });
      });
  },
  subscribeChurchRunsheets(churchNpub, cb) { return window.Fellowship._subChurchAddr(churchNpub, 'trinityone/runsheet:', (c, id) => ({ service: id, items: Array.isArray(c.items) ? c.items : [] }), cb); },
  subscribeChurchRotas(churchNpub, cb) { return window.Fellowship._subChurchAddr(churchNpub, 'trinityone/rota:', (c, id) => ({ service: id, published: !!c.published, assign: c.assign || {} }), cb); },
  // UNION of both lines: rosters keep `pods` (console pod-filter feature, from integration); events take the
  // calendar branch's richer mapper — imgPos/imgZoom (focal-point + zoom) and exceptions (move/skip one occurrence).
  subscribeChurchRosters(churchNpub, cb) { return window.Fellowship._subChurchAddr(churchNpub, 'trinityone/roster:', (c, id) => ({ team: id, roles: c.roles || [], people: c.people || [], pods: c.pods || [], hidden: !!c.hidden }), cb); },
  subscribeChurchEvents(churchNpub, cb) { return window.Fellowship._subChurchAddr(churchNpub, 'trinityone/event:', (c) => ({ date: c.date, time: c.time, title: c.title, where: c.where, blurb: c.blurb, accent: c.accent, image: c.image || '', imgPos: (c.imgPos && typeof c.imgPos === 'object') ? c.imgPos : null, imgZoom: (typeof c.imgZoom === 'number' && c.imgZoom > 1) ? c.imgZoom : 1, groupId: c.groupId || '', recur: c.recur || '', day: c.day, nth: c.nth || null, exceptions: _evExceptions(c.exceptions), noRsvp: !!c.noRsvp, serviceId: c.serviceId || '', until: c.until || '' }), cb); },

  // ── Meal trains / Care module (member side) ──
  // Read the church's Care config so the member app knows whether to show the Care card (and, for
  // 'team' visibility, that the church chose to keep needs to the care team). Church-signed → church-voice.
  subscribeMealsSettings(churchNpub, cb) {
    const pubk = toPub(churchNpub);
    const OFF = { enabled: false, visibility: 'all', openedBy: 'steward', adminGroupId: '' };
    if (!pubk) { cb({ ...OFF }); return () => {}; }
    let best = { ts: 0, doc: { ...OFF } };
    return _onChurchDocs(pubk, {
      want: [MEALS_SETTINGS_D],   // replay only this slice of the hub (see _hubBufSet)
      onevent(e, d) {
        if (d !== MEALS_SETTINGS_D) return;   // the relay write-gates settings to the church/stewards (accept policy), so trust what it serves here — don't drop it on a not-yet-loaded roster, which hid the whole Care module from members
        if ((e.created_at || 0) <= best.ts) return;
        try { const c = JSON.parse(e.content || '{}'); best = { ts: e.created_at || 0, doc: { enabled: !!c.enabled, visibility: c.visibility === 'team' ? 'team' : 'all', openedBy: c.openedBy === 'member' ? 'member' : 'steward', adminGroupId: String(c.adminGroupId || '') } }; cb({ ...best.doc }); } catch {}
      },
      oneose() { if (best.ts) cb({ ...best.doc }); },   // sticky: only emit on EOSE if we actually received settings — don't flip the card off on a reconnect's empty
    });
  },
  // ── Rota visibility (member side) ──
  // The church's choice of who may see the rota. Church-signed, and the RELAY is what enforces it — this
  // subscription only lets the app avoid offering a screen the relay will refuse to fill, and tell "your
  // church keeps this to the teams" apart from "nothing is published yet".
  //
  // Defaults to 'church' and stays there unless a document says otherwise, which matters twice over: every
  // church that existed before this setting has no such document and must not lose its rota, and a relay
  // that simply never serves the settings doc must not be able to blank the screen by silence.
  subscribeRotaSettings(churchNpub, cb) {
    const pubk = toPub(churchNpub);
    const OPEN = { visibility: 'church' };
    if (!pubk) { cb({ ...OPEN }); return () => {}; }
    let best = { ts: 0, doc: { ...OPEN } };
    return _onChurchDocs(pubk, {
      want: [ROTA_SETTINGS_D],
      onevent(e, d) {
        if (d !== ROTA_SETTINGS_D) return;   // relay write-gates this to the church/stewards, as with meals-settings
        if ((e.created_at || 0) <= best.ts) return;
        try {
          const v = String((JSON.parse(e.content || '{}') || {}).visibility || '');
          // Unknown values read as the OPEN setting, matching the relay's own fallback. The two must agree:
          // if the app hid the tab on a value the relay still serves, the rota would be invisible for a
          // reason no one could see.
          best = { ts: e.created_at || 0, doc: { visibility: (v === 'team' || v === 'stewards') ? v : 'church' } };
          cb({ ...best.doc });
        } catch {}
      },
      oneose() { if (best.ts) cb({ ...best.doc }); },
    });
  },
  // The church's steward-defined chat message tags (Testimony, Praise, …). cb([{ id, label, icon, accent }]).
  // Newest-wins; the relay write-gates the doc to the church/stewards, so trust what it serves. Sanitized on
  // read (allowlisted icon/accent, reserved ids dropped) so a hostile relay/forged doc can't inject anything.
  // cb(tags) with the church's configured tags, or cb(null) when the church has NO tags doc — the caller
  // then falls back to the built-in default (Prayer request), so a church that never touched tags still has it.
  subscribeMessageTags(churchNpub, cb) {
    const pubk = toPub(churchNpub);
    if (!pubk) { cb(null); return () => {}; }
    let bestTs = 0;
    return _onChurchDocs(pubk, {
      onevent(e, d) {
        if (d !== MSGTAGS_D || (e.created_at || 0) <= bestTs) return;
        bestTs = e.created_at || 0;
        let tags = []; try { tags = _sanitizeMsgTags(JSON.parse(e.content || '{}').tags); } catch {}
        cb(tags);
      },
      oneose() { if (!bestTs) cb(null); },   // no doc → signal "use the default", never leave the caller hanging
    });
  },
  // ── THE CHILDREN'S REGISTER, FOR SOMEBODY THE CHURCH HAS CLEARED TO WORK THE DOOR ──────────────────────
  // Slice 3 of reference/SCOPE-CHECKIN-SURFACES-2026-09-09.md, read half only. THE FIRST PRODUCT CALLER of
  // helperKeyFor and readCheckinHelperCopy: the whole chain existed and nothing in src/ or app/ consulted it.
  //
  // WHAT THIS IS NOT. It is not a gate. The relay serves a check-in record to a worker only when BOTH hold —
  // they are named in that session's envelope AND their clearance is live (gateway.mjs, canRead's CHECKIN_D
  // and CHECKINHELPER_D rules, and checkinPermitted() between them) — and both are enforced on the box. This
  // subscription cannot widen that and must not pretend to narrow it: everything below decides what a screen
  // can HONESTLY SAY about what arrived, and nothing below decides who may read anything.
  //
  // AND IT MUST NOT BLOCK. reference/DOMAIN.md, "Check-in supports a safeguarded church; it does not enforce
  // safeguarding": a lapsed clearance, a rota gap, a ratio outside policy — none may stop a child being
  // checked in. This is a read view, so the discipline is narrower and still real: it never refuses to show
  // what it can open, it never hides a register because a clearance has since lapsed, and it never reports an
  // absence as a fault.
  //
  // ── ROUTE BY THE RECORD'S OWN SESSION TAG, NEVER BY "ANY KEY I HOLD" ───────────────────────────────────
  // The red-team pass of 2026-09-10 found that exact fallback leaks a MORNING register to an EVENING helper:
  // trying each held key in turn opens whatever it happens to fit. So `checkinSessionOf(e.tags)` decides which
  // key is reached for — the cleartext tag, because the answer is needed before anything can be opened, and it
  // is the same tag the relay keys its own read rule on, so the box and the phone agree by construction — and
  // when we hold no key for THAT session nothing is tried at all.
  //
  // ── FOUR THINGS A WORKER'S PHONE CAN HONESTLY BE IN, AND THEY LOOK NOTHING ALIKE ───────────────────────
  // "Refused" and "served but unreadable" are different failures (both scope docs say so, in those words), so
  // the emitted shape distinguishes them rather than collapsing them into an empty list:
  //
  //   cleared:false, keys 0        — the church has not cleared this person. Nothing is served and nothing is
  //                                  shown; the screen does not exist. This is the state a parent persona
  //                                  hunted for on 2026-09-10 and correctly found nothing of.
  //   cleared:true,  keys 0        — cleared, and NO SESSION KEY HAS BEEN ISSUED. Nothing is wrong. Today this
  //                                  is the commonest state of all: `issueCheckinSessionKeys` runs only while
  //                                  an OWNER console is open, so a church whose console never opens has
  //                                  cleared helpers with no keys, for any Sunday, ever.
  //   foreign > 0                  — records arrived whose session tag names a session this phone holds NO key
  //                                  for. Counted, never opened, never listed. It is the honest form of "a key
  //                                  held, but this session is not one of them".
  //   unreadable > 0               — a record in a session we DO hold the key for whose ['ck'] copy is absent
  //                                  or will not open. Served ciphertext that will not open: the register is
  //                                  not empty and this phone cannot show it. Every record written before the
  //                                  double-lock landed, and every record written by a console that held no
  //                                  session key, is in this state — publishCheckin OMITS the copy rather than
  //                                  refusing to write, because nothing may block a check-in.
  //
  // ── WHY THE RAW EVENTS ARE KEPT AND RE-TRIED ───────────────────────────────────────────────────────────
  // The records and the envelopes RACE, and on a cold start the records usually win: the hub replays its
  // persisted corpus oldest-first before any envelope can be unwrapped. A reader that decided once, at arrival,
  // would report a whole register as unreadable for ever. So each record is remembered with its tags and
  // re-tried the moment a key for ITS session lands — which is the console's holding pen, whose one measured
  // defect (it stored only { content, ts } and lost the tags, so a retry could never find the ck copy) this
  // deliberately does not repeat. Re-tried per session, so a key arriving is O(that session), not O(corpus).
  //
  // ── WHAT THIS DOES NOT DO, on purpose ──────────────────────────────────────────────────────────────────
  //   • IT DOES NOT FILTER BY AUTHOR, and that is a known unfixed relay defect rather than a choice made here.
  //     Red-team F1 (2026-09-10): accept()'s CHECKIN_D helper clause binds a helper's write to the ['session']
  //     tag the WRITER chooses and never to the record the d-tag addresses, so a helper cleared for one Sunday
  //     can rewrite any record on any date — including its pickup code. Filtering to `_churchVoice` here would
  //     NOT fix it (it would hide legitimate helper-written records the relay permits) and would give the
  //     screen a boundary it must not claim to be. `_by` is carried on every row so the fix, when it comes,
  //     has somewhere to land. Newest-wins per address, as the console's own register does.
  //   • IT MAKES NO CLAIM FROM THE ABSENCE OF A TOMBSTONE. `removeCheckin` publishes a tombstone with no tags
  //     at all, so canRead's CHECKIN_D branch finds no ['session'] and no ['p'] and refuses it: a worker is
  //     never served the deletion of a record they can read. A tombstone from an author whose ordinary records
  //     we already trust is honoured if one ever arrives; "no tombstone" is not evidence a child is present.
  //   • THE LIVENESS BOOLEANS ARE COMPUTED AT EMIT TIME and do not re-fire on the clock alone, exactly as the
  //     console's do. The raw window travels with them so a screen can be honest about what it is reading.
  subscribeCheckinRegister(churchNpub, cb) {
    const pubk = toPub(churchNpub);
    const EMPTY = { cleared: false, lapsed: false, notYet: false, withdrawn: false, from: null, until: null, lifetime: '', sessions: [], keysHeld: 0, unreadable: 0, foreign: 0, settled: false };
    if (!pubk) { cb({ ...EMPTY }); return () => {}; }
    const me = String(pub || '').toLowerCase();
    if (!me || !sk) { cb({ ...EMPTY }); return () => {}; }
    let perm = null;                 // my own clearance, or null — readCheckinPermission's verdict, never a guess
    let permTomb = false;            // the newest clearance document for me was a WITHDRAWAL (not merely unreadable)
    let permTs = 0;
    let purged = false;              // a withdrawal emptied this phone; the next clearance must refetch in full
    const grants = new Map();        // sessionId -> { grant, ts } (the parsed envelope; window + pubs)
    const keys = new Map();          // sessionId -> 32 bytes of hex, unwrapped from MY OWN slot
    const recs = new Map();          // record id (the d-tag suffix) -> { sid, tags, ts, by }
    // ARRIVALS, keyed sid|pub. A parent announcing themselves at the room door -- design section 3. The body
    // is the parent's OWN self-seal and this phone will never open it, which is the design and not a
    // limitation: the document's whole job is to deliver the author's pubkey provably, and the signature the
    // relay checked has already done that. So everything below is read from CLEARTEXT -- the address, the
    // session tag, and created_at.
    const arrivals = new Map();      // sid + '|' + pub -> { pub, at }
    const rows = new Map();          // record id -> the opened row, once
    let eosed = false;

    // ── ONE RECORD, ONE VERDICT ──────────────────────────────────────────────────────────────────────────
    // Returns 'ok' | 'foreign' | 'unreadable'. The ONLY place a session key is chosen, and it is chosen by the
    // record's own session tag. `readCheckinHelperCopy` refuses a key that is not 32 bytes of hex, so the ''
    // that helperKeyFor returns for "my turn is not on" is never handed to a cipher.
    const openRec = (id, r) => {
      if (!r.sid) return 'unreadable';              // a record with no session tag: served, and unroutable
      const keyHex = keys.get(r.sid) || '';
      if (!keyHex) return 'foreign';                // not ours to open, and NOT tried against any other key
      const obj = readCheckinHelperCopy(r.tags, keyHex, (ct, k) => nip44d(ct, _unhex(k)));
      if (!obj) return 'unreadable';
      // THE SAME `id` THE ADDRESS CARRIES, not the sealed body's. The console's own register keys on the body
      // (`byId.set(id, { id, ...obj, ts })`) and the piece-1 notes record what that costs: a body whose id
      // disagrees with its address FORKS the record — the same child present on one row and collected on
      // another. Spread first, then overwrite, so a forked body cannot name a second address here.
      // THE FIELDS THE SCREEN PAINTS ARE TYPED HERE, NOT TRUSTED. readCheckinHelperCopy vouches for "a JSON
      // object", no more; a helper in her window writes records too (F-B), and a body with
      // `childName: {…}` or `out: {…}` reached KidsRow as a JSX child on 2026-09-11's red team — which React
      // refuses by throwing, and the only boundary above that row is the app root: one hostile record blanks
      // the whole member app over a register with children in it. Strings stay strings, numbers become
      // strings where a name or code is expected, everything else is "not in this copy".
      const _str = (v) => (typeof v === 'string' ? v : (typeof v === 'number' && Number.isFinite(v) ? String(v) : ''));
      const _when = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && /^\d{1,12}$/.test(v) ? Number(v) : undefined));
      rows.set(id, { ...obj, id, session: r.sid, ts: r.ts, _by: r.by,
        childName: _str(obj.childName), code: _str(obj.code), in: _when(obj.in), out: _when(obj.out),
        // slice C: a RELEASE record carries `rel` (the check-in it collects) and `manual` (by hand, no code).
        // Typed here for the same reason as the rest — a hostile body must not reach a row as an object.
        rel: _str(obj.rel), manual: obj.manual === true,
        // STEP 2: the guardians this record names, normalised by the SAME shared function the writers seal
        // by, so the checkout the worker writes from this row can carry the parent's ['p'] tag and their
        // ['gk'] copy. Typed here with everything else — a sealed body is a helper's to write (F-B), so
        // `guardians: {…}` must reach neither a tag nor a cipher.
        guardians: checkinGuardianPubs(obj) });
      return 'ok';
    };

    const emit = _coalesce(() => {
      const at = Math.floor(Date.now() / 1000);
      const live = permissionAdmits(perm, at);
      let unreadable = 0, foreign = 0;
      const bySession = new Map();
      // slice C / KNOT 2: a checkout is a SEPARATE document (a helper cannot rewrite the church's record —
      // F-B), carrying a cleartext ['rel', <checkinId>] tag. Folded onto the check-in row it names, and ONLY
      // when the release's own session matches the check-in's — both cleartext, so a release scoped to one
      // session can never mark a child collected in another (the F1 shape, one level up). Keyed by
      // session|checkinId so the match is structural.
      const releaseByRel = new Map();
      for (const [id, r] of recs) {
        // ── AND THIS IS THE RETRY ────────────────────────────────────────────────────────────────────────
        // The records and the envelopes RACE, and on a cold start the records win: the hub replays its
        // persisted corpus oldest-first, before any envelope can be unwrapped. Re-opening here — rather than
        // deciding once at arrival — is what makes a key landing late still open everything already on the
        // phone, which on a cold start is every record there is. `rows` is the memo, so each record is opened
        // at most once and a big corpus does not re-decrypt on every emit.
        const state = rows.has(id) ? 'ok' : openRec(id, r);
        if (state === 'foreign') { foreign++; continue; }
        if (state === 'unreadable') { unreadable++; continue; }
        const row = rows.get(id);
        // A RELEASE, routed by its CLEARTEXT rel tag (no key needed to tell it from a child) — folded, never
        // rendered as its own row, so it can never appear as a phantom child.
        const relId = (r.tags.find(t => t[0] === 'rel') || [])[1] || '';
        if (relId) {
          const key = r.sid + '|' + relId;
          const prev = releaseByRel.get(key);
          if (!prev || (row.ts || 0) >= (prev.ts || 0)) releaseByRel.set(key, { out: row.out, manual: row.manual, by: row._by, ts: row.ts });
          continue;
        }
        if (!bySession.has(r.sid)) bySession.set(r.sid, []);
        bySession.get(r.sid).push(row);
      }
      // EVERY SESSION THIS PHONE HOLDS A KEY FOR, whether or not a child has been checked in yet — because
      // "nobody is here yet" and "you hold no key for this room" are different things a worker needs told
      // apart, and a session that only appeared once it had rows could never say the first.
      // THE ROOM CODE, derived from the session id and NOTHING SECRET (slice A / roomCode), so a worker can
      // read it to a parent or match it to the printed sheet. `clash` is over the sessions THIS PHONE holds a
      // key for — the handful a church runs at once — so a screen can widen a collision rather than confirm
      // the wrong session back. It carries no authority: it names the session, it does not admit anyone.
      const heldSids = [...keys.keys()];
      const clash = roomCodesCollide(heldSids);
      const sessions = heldSids.map((sid) => {
        const g = grants.get(sid);
        // WHO HAS ALREADY BEEN CHECKED IN AGAINST THIS ARRIVAL. Counted from the record's CLEARTEXT ['p']
        // tag, so it needs no key and holds for a record this phone cannot open. A family is NOT dropped
        // from the queue once one child is in: a parent with two children checks both in from one arrival,
        // and a queue that emptied itself after the first would make the second look like a mistake. The
        // screen says how many, and the worker decides.
        const checkedFor = new Map();
        for (const [, r] of recs) {
          if (r.sid !== sid) continue;
          if ((r.tags.find(t => t[0] === 'rel') || [])[1]) continue;      // a release is not a child's row
          for (const t of r.tags) if (t[0] === 'p' && t[1]) checkedFor.set(String(t[1]).toLowerCase(), (checkedFor.get(String(t[1]).toLowerCase()) || 0) + 1);
        }
        return {
          session: sid,
          roomCode: roomCode(sid),
          roomClash: clash.has(sid),
          // THE ARRIVALS QUEUE. `name` is resolved from the same `profiles` map every other screen in this
          // app resolves a pubkey through, and is '' when this phone has not opened that member's sealed
          // name yet -- which the screen must say honestly rather than paper over, because the name is what
          // the worker confirms the child-to-parent pairing against.
          arrivals: [...arrivals.values()].filter(a => a.session === sid).map(a => ({
            pub: a.pub,
            name: String(((profiles[a.pub] || {}).name) || ''),
            at: a.at,
            checkedIn: checkedFor.get(a.pub) || 0,
          })).sort((x, y) => (x.at || 0) - (y.at || 0)),
          from: g ? g.grant.from : null,
          until: g ? g.grant.until : null,
          helpers: g ? g.grant.pubs.length : 0,
          // FOLD A RELEASE ONTO ITS CHILD ROW — a new object, never mutating the `rows` memo. A collected
          // child keeps their row (so the register stays a legible record of who was in the room) and gains
          // `out` / `manual` / `releasedBy`.
          //
          // ⚠ A RELEASE DOCUMENT IS A COLLECTION, so `out` is truthy whatever its body says: the release's
          // own time when usable, else whatever the record carried, else the RELEASE EVENT'S created_at.
          // This was `rel.out != null ? rel.out : r0.out`, which on a release carrying `out: 0`, `false` or
          // no `out` fell back to `null` and painted a RELEASED CHILD AS STILL IN THE ROOM. Corrected
          // 2026-09-12 at all three folds at once (this one, subscribeMyChildrenCheckins below, and
          // subscribeCheckins in src/steward.src.js) so the worker's register, the parent's screen and the
          // console cannot disagree about whether a child has left.
          rows: (bySession.get(sid) || []).map((r0) => {
            const rel = releaseByRel.get(sid + '|' + r0.id);
            return rel ? { ...r0, out: (rel.out || r0.out || rel.ts), manual: !!rel.manual, releasedBy: rel.by } : r0;
          }).sort((a, b) => String(a.childName || '').localeCompare(String(b.childName || '')) || (a.ts || 0) - (b.ts || 0)),
        };
      }).sort((a, b) => (a.from || 0) - (b.from || 0));
      cb({
        cleared: live,
        // A CLEARANCE THAT EXISTS AND IS NOT LIVE, told apart from one that was never granted — AND ENDED TOLD
        // APART FROM NOT STARTED YET. DOMAIN.md: say a key has expired, do not lock somebody out of a room
        // mid-session, so a phone still holding a key goes on showing the register and says plainly that the
        // clearance has ended.
        //
        // ⚠ THE THIRD STATE IS NOT DECORATION. The console shipped this as a BINARY on 2026-09-10 —
        // `{r.live ? runsTo(r) : 'Ended ' + fmtD(r.until)}` — and a churchwarden sim clearing a helper for
        // NEXT SUNDAY, which is the likeliest thing a warden ever does, was told four times over that the
        // clearance had already ENDED. A window entirely in the future is not live and has not ended.
        lapsed: !!perm && !live && perm.until != null && at > perm.until,
        notYet: !!perm && !live && Number.isFinite(perm.from) && at < perm.from,
        // WITHDRAWN, TOLD APART FROM NEVER CLEARED. Measured on the Oppo, 2026-09-11 (device finding D3): the
        // church withdrew a helper's clearance, the relay refused her everything from that moment — and the
        // phone, which had the register already, went on showing it through a resume AND a cold start with
        // no line saying anything had changed. The tombstone DID arrive (perm went to null); the screen just
        // had no word for it. A TOMBSTONE for me is a withdrawal; nothing else is — not the cold-start race
        // where nothing has arrived yet, and not a clearance body this parser refuses (the 2026-09-11 audit
        // showed relay/app version skew would otherwise read as "your church withdrew your clearance").
        withdrawn: !perm && permTomb,
        from: perm ? perm.from : null,
        until: perm ? (perm.until == null ? null : perm.until) : null,
        lifetime: perm ? String(perm.lifetime || '') : '',
        sessions, keysHeld: keys.size, unreadable, foreign, settled: eosed,
      });
    });

    // A NAME ARRIVING LATE MUST REACH THE SCREEN. An arrival carries a PUBKEY; the name comes from the
    // church's sealed `name:` documents, which land on this same hub and fire `trinity-profiles` when they
    // open. Without this the queue keeps whatever name it had at the moment the arrival arrived -- on a cold
    // start, none -- and the worker confirms a pairing against a truncated key. The re-emit is the coalesced
    // one, so a burst of names costs one render.
    const onNames = () => { try { emit(); } catch (err) {} };
    try { window.addEventListener('trinity-profiles', onNames); } catch (err) {}

    const offDocs = _onChurchDocs(pubk, {
      emit,   // so the hub can cancel a queued emit when this handler tears down
      want: [CHECKINPERM_D, CHECKINHELPER_D, CHECKIN_D, CHECKINARRIVAL_D],   // replay only these four slices (see _hubBufSet)
      onevent(e, d) {
        // ── MY OWN CLEARANCE ──────────────────────────────────────────────────────────────────────────────
        // The relay serves exactly one of these to an ordinary member: their own. The suffix is checked anyway,
        // because a phone must not report somebody else's clearance as its own if a box ever serves one.
        if (d.startsWith(CHECKINPERM_D)) {
          if (String(d.slice(CHECKINPERM_D.length) || '').toLowerCase() !== me) return;
          // THE AUTHOR IS NOT CHECKED HERE, and the line that did is gone on purpose. It read
          //     if (e.pubkey !== pubk) return;   // church-key-only, as the relay's own write rule is
          // and the relay's write rule has not been church-key-only since 2026-09-10: a steward the church
          // ticked for safeguarding clears people from her own console (checkinPermGrantor in
          // scripts/gateway.mjs), the relay serves that clearance to the person, and mints and serves the
          // keys and records that follow. The red team of 2026-09-11 measured both halves: the relay handing
          // a steward-cleared helper everything, and this reader answering `cleared:false` — which, before
          // a key arrives, is NO KIDS TAB AT ALL for the commonest way a church clears somebody.
          // The relay is the boundary: canRead serves a member exactly one of these, their own, and accept()
          // refuses any author who is not the church or its safeguarding steward. A phone cannot judge a
          // steward's authority (it holds no roster) and must not pretend to; what it can do is report what
          // its church's relay admitted. The worst a rogue relay buys here is a "cleared" line — the envelope
          // is owner-minted from the permissions the relay itself enforces.
          if ((e.created_at || 0) < permTs) return;  // newest wins, mirroring the relay's guard
          permTs = e.created_at || 0;
          // A WITHDRAWAL IS A TOMBSTONE, and it must land as "no clearance" rather than be ignored.
          if (e.tags.some(t => t[0] === 'deleted') || !e.content) {
            perm = null; permTomb = true;
            // A WITHDRAWAL EMPTIES THIS PHONE. Owner's decision 2026-09-11 (device finding D3): the relay refuses a
            // withdrawn worker everything from that moment, and what this phone already held — the envelope, the
            // names, the pickup codes — must go with it, from memory and from the cache the next boot replays. The
            // lost-phone trade in the scope doc is about phones the church cannot reach; this one it can.
            grants.clear(); keys.clear(); _ckMemKeyClear(pubk); recs.clear(); rows.clear(); arrivals.clear();
            // ⚠ CHECKINARRIVAL_D BY NAME. `startsWith(CHECKIN_D)` does NOT match an arrival -- the colon
            // makes the two prefixes disjoint -- so omitting it here would leave a withdrawn worker's phone
            // replaying the list of which families were at church, from disk, through a cold start. That is
            // the same omission device finding D3 punished for the register itself.
            _hubDropSlices(pubk, [CHECKINHELPER_D, CHECKIN_D, CHECKINARRIVAL_D]);
            purged = true;
            emit(); return;
          }
          permTomb = false;
          perm = readCheckinPermission(e.content);   // null for anything it cannot vouch for — never "no limits"
          // RE-CLEARED AFTER A PURGE: the documents the relay will serve again are OLDER than the hub's cursor, so
          // a cursored refetch would return none of them — the same trap the admission path records above.
          // Reset the cursor and refetch once, deferred, because this runs inside the hub's own onevent.
          if (perm && purged) {
            purged = false;
            setTimeout(() => { const hub = _docsHubs.get(pubk); if (hub) { hub.since = 0; hub.fullAt = 0; } try { refetchChurchDocs(); } catch (err) {} }, 0);
          }
          emit(); return;
        }
        // ── ONE SESSION'S KEY ─────────────────────────────────────────────────────────────────────────────
        if (d.startsWith(CHECKINHELPER_D)) {
          const sid = d.slice(CHECKINHELPER_D.length);
          if (!sid || e.pubkey !== pubk) return;     // owner-only mint; the relay refuses any other author
          const held = grants.get(sid);
          if (held && (held.ts || 0) > (e.created_at || 0)) return;
          // A STOOD-DOWN SESSION'S KEY IS FORGOTTEN. revokeCheckinHelpers destroys the envelope, which was the
          // one place that key existed, so after this nobody opens that session's copies — the church included.
          if (e.tags.some(t => t[0] === 'deleted') || !e.content) { grants.delete(sid); keys.delete(sid); _ckMemKeyDel(pubk, sid); emit(); return; }
          const grant = readHelperGrant(e.content);
          if (!grant || grant.session !== sid) return;   // the relay refuses a document whose d-tag and body disagree, so they agree
          grants.set(sid, { grant, ts: e.created_at || 0 });
          // MY OWN SLOT, unwrapped with my own secret and the CHURCH's pubkey — NIP-44's conversation key is
          // symmetric, so this derives the same key the church used to wrap it. helperKeyFor answers '' for
          // "my turn is not on" and "I am not a helper": both are ordinary answers, not faults, and both mean
          // this phone holds no key for this session and opens nothing in it.
          const at = Math.floor(Date.now() / 1000);
          let k = '';
          try { k = helperKeyFor(grant, me, at, (ct) => nip44d(ct, nip44ck(sk, e.pubkey))); } catch (err) { k = ''; }
          // NO SEPARATE RETRY PASS. There was one, and the sabotage matrix proved it was dead code: deleting
          // the call left every test green, because the emit loop below re-opens each record it has not
          // opened yet, every time. One place decides, and it is the place a test can reach.
          if (k) { keys.set(sid, k); _ckMemKeySet(pubk, sid, k); } else { keys.delete(sid); _ckMemKeyDel(pubk, sid); }
          emit(); return;
        }
        // ── A PARENT AT THE ROOM DOOR ─────────────────────────────────────────────────────────────────────
        // PLACED BEFORE THE REGISTER BRANCH so the ordering reads the way the two prefixes actually relate:
        // they are DISJOINT (`checkin:` vs `checkina…`), so neither branch can swallow the other whichever
        // way round they sit. Said out loud because it is the kind of thing a later edit assumes wrongly.
        if (d.startsWith(CHECKINARRIVAL_D)) {
          // THE ADDRESS IS `<sid>:<authorpubhex>` AND THE AUTHOR IS TAKEN FROM IT, then checked against the
          // signature. The relay refuses any other shape (arrivalIdOk, at all four doors) -- but a phone that
          // trusted its relay to have done so would show a family's name beside somebody else's key on a
          // hostile or out-of-date box, and the name is what the worker confirms the pairing against.
          const rest = d.slice(CHECKINARRIVAL_D.length);
          const cut = rest.lastIndexOf(':');
          const sid = cut > 0 ? rest.slice(0, cut) : '';
          const who = cut > 0 ? rest.slice(cut + 1).toLowerCase() : '';
          if (!sid || !/^[0-9a-f]{64}$/.test(who) || who !== String(e.pubkey || '').toLowerCase()) return;
          // AND THE CLEARTEXT TAG MUST AGREE WITH THE ADDRESS, for the same reason the relay requires it: the
          // tag is what a reader routes by and the address is what the store keys on, and an arrival that
          // could live at one session's address while rendering on another session's screen is the F1 shape.
          if (checkinSessionOf(e.tags) !== sid) return;
          const key = sid + '|' + who;
          const held = arrivals.get(key);
          if (held && (held.ts || 0) > (e.created_at || 0)) return;      // newest wins per address
          // "WE ARE NOT COMING AFTER ALL" -- a tombstone at the family's own address, which the relay admits
          // from that family and from nobody else. Honoured unconditionally BECAUSE of that: unlike a check-in
          // tombstone there is no author question left to ask, the address names the only person who may
          // write it, and the check two lines up has already tied the address to the signature.
          if (e.tags.some(t => t[0] === 'deleted') || !e.content) { arrivals.delete(key); emit(); return; }
          arrivals.set(key, { pub: who, session: sid, at: e.created_at || 0, ts: e.created_at || 0 });
          emit(); return;
        }
        // ── A CHILD'S PRESENCE AT A SESSION ───────────────────────────────────────────────────────────────
        if (d.startsWith(CHECKIN_D)) {
          const id = d.slice(CHECKIN_D.length);
          if (!id) return;
          const held = recs.get(id);
          if (held && (held.ts || 0) > (e.created_at || 0)) return;   // newest wins per address
          if (e.tags.some(t => t[0] === 'deleted') || !e.content) {
            // Honoured only from an author whose ordinary records this reader would already trust — the church
            // or a steward still on its signed roster. A helper cannot tombstone even their own record
            // (encRemove emits no ['session'] tag, so accept()'s CHECKIN_D branch refuses it), and honouring a
            // stranger's tombstone would hide a child who is in the room.
            if (_churchVoice(pubk, { _by: e.pubkey })) { recs.delete(id); rows.delete(id); emit(); }
            return;
          }
          rows.delete(id);   // a newer version must be re-opened, never inherit the old body
          recs.set(id, { sid: checkinSessionOf(e.tags), tags: e.tags, ts: e.created_at || 0, by: e.pubkey });
          openRec(id, recs.get(id));
          emit(); return;
        }
      },
      onroster() { emit(); },   // a roster arriving changes which tombstones are honoured
      // NOT STICKY, and this one is deliberately unlike its siblings. Elsewhere an EOSE with nothing to show
      // is swallowed so a reconnect cannot blank a card. Here the empty answer IS the answer a worker needs —
      // "you are cleared and no key has reached this phone" is the state to report, and holding it back would
      // leave the screen on a loading state that never resolves.
      oneose() { eosed = true; emit(); },
    });
    return () => { try { window.removeEventListener('trinity-profiles', onNames); } catch (err) {} offDocs(); };
  },

  // ── WHAT THIS PHONE'S OWNER HAS TOLD IT ABOUT THEIR OWN FAMILY ───────────────────────────────────────────
  // §3b. All of it is localStorage and NOTHING HERE PUBLISHES: no relay call, no event, no document, no
  // outbox entry. The church is never told that a member brings children, and never told their names. That
  // is not a nicety — it is why this slice needs no new read gate, no new prefix and no new sealing, and it
  // is asserted on the TRANSPORT (a publishing proxy that throws) rather than by reading a screen.
  //
  // The five below are the whole surface. `arrivalSessionNow` and `parseArrivalQR` are the pure module
  // functions above, exposed by reference so the worker's screen and the parent's screen read ONE definition
  // of the payload — two would drift, and the drift would show as a name the parent could not have typed.
  arrivalSessionNow, parseArrivalQR,

  // DOES THIS MEMBER BRING CHILDREN TO THIS CHURCH? Default NO, so a congregation that has nothing to do
  // with children's work is offered nothing — the "no dead ends" finding from the parent persona of
  // 2026-09-10, which found the ABSENCE of check-in correct.
  bringsChildren(churchNpub) {
    const slot = _kidSlot(BRINGKIDS_KEY, toPub(churchNpub));
    if (!slot) return false;
    try { return localStorage.getItem(slot) === '1'; } catch (e) { return false; }
  },
  setBringsChildren(churchNpub, on) {
    const slot = _kidSlot(BRINGKIDS_KEY, toPub(churchNpub));
    // `_mayCache()` is `!!sk`: a PIN-locked boot keeps PUB_KEY on purpose, so _mePub() can answer while the
    // app is locked. Writing then would put a children's answer back on disk moments after the locked-boot
    // wipe removed it — "wiping while still writing is theatre", the note at _mayCache, verbatim.
    if (!slot || !_mayCache()) return false;
    try { localStorage.setItem(slot, on ? '1' : '0'); } catch (e) { return false; }
    _kidsChanged();
    return !!on;
  },
  // ── DID I ALREADY SAY WE ARE HERE? ──────────────────────────────────────────────────────────────────────
  // The outcome of the LAST arrival this phone wrote, so that leaving the Today screen does not throw it
  // away. It was React state alone, which meant: tap "We're here", look at any other tab, come back — and
  // the square was gone and the button offered again over an arrival ALREADY ON THE WORKER'S SCREEN. Tap
  // again on a flaky socket and the card says "that was turned away, take them to the desk" about a
  // check-in the worker is looking at. `app.jsx` renders one screen at a time, so leaving Today unmounts
  // everything it was remembering. The fold was fixed on 2026-09-12; this is the same harm through the tab
  // and through an app restart.
  //
  // ⚠ THIS IS A MIRROR, NOT THE STATE ITSELF, AND THE DIFFERENCE IS A DOOR. The first design deleted the
  // React state and read from here instead — which means a storage that is full or refused leaves the
  // parent with NO SQUARE AT THE MOMENT OF THE TAP, not merely after a tab switch. This origin is already
  // documented shedding avatars at the browser's ~5MB limit for a church of ~500, which is exactly the
  // church that has a children's ministry. So the card keeps its own state and this is written alongside:
  // if it fails, nothing is worse than before it existed.
  //
  // ⚠ ONE RECORD PER (church, member), OVERWRITTEN BY THE NEXT SESSION. Not a key per session — that grows
  // without bound against the same 5MB, and a parent needs exactly one answer: "the last thing I said, and
  // which service I said it for". The reader hands back the session so the caller can refuse a stale one,
  // the same rule `landed` and `inARoom` both apply.
  //
  // `_kidSlot` is the same per-member slot `bringsChildren` and `myChildNames` use. A church-only key would
  // hand one member's landed arrival to the next identity on a shared phone.
  arrivalOutcome(churchNpub) {
    const slot = _kidSlot(ARRIVEDAT_KEY, toPub(churchNpub));
    if (!slot) return null;
    try {
      const o = JSON.parse(localStorage.getItem(slot) || 'null');
      if (!o || typeof o !== 'object' || typeof o.session !== 'string' || !o.session) return null;
      return { session: o.session, ok: !!o.ok, reason: String(o.reason || ''), at: Number(o.at) || 0 };
    } catch (e) { return null; }
  },
  setArrivalOutcome(churchNpub, session, res) {
    const slot = _kidSlot(ARRIVEDAT_KEY, toPub(churchNpub));
    const sid = String(session || '');
    // `_mayCache()` for the same reason setBringsChildren has it — and here it costs nothing at all:
    // `writeArrival` refuses with `no-identity` on a locked phone, so there is never an outcome to lose.
    if (!slot || !sid || !_mayCache()) return false;
    try {
      localStorage.setItem(slot, JSON.stringify({
        session: sid, ok: !!(res && res.ok), reason: String((res && res.reason) || ''), at: Math.floor(Date.now() / 1000),
      }));
    } catch (e) { return false; }   // quota, private mode, site data blocked — the card keeps its own state
    return true;
  },
  // THE NAMES. Returned normalised, so a caller can never be handed something it could not render.
  myChildNames(churchNpub) {
    const slot = _kidSlot(MYKIDNAMES_KEY, toPub(churchNpub));
    if (!slot) return [];
    try { return _kidNames(JSON.parse(localStorage.getItem(slot) || '[]')); } catch (e) { return []; }
  },
  setMyChildNames(churchNpub, names) {
    const slot = _kidSlot(MYKIDNAMES_KEY, toPub(churchNpub));
    const clean = _kidNames(names);
    if (!slot || !_mayCache()) return clean;
    try { localStorage.setItem(slot, JSON.stringify(clean)); } catch (e) {}
    _kidsChanged();
    return clean;
  },
  // THE QR ITSELF — built from this phone's own pubkey and this phone's own list. '' when there is nothing to
  // show (no key, no names), and the screen then offers the desk instead of a square that means nothing.
  arrivalQR(churchNpub) {
    return buildArrivalQR(_mePub(), window.Fellowship.myChildNames(churchNpub));
  },

  // ── A PARENT SAYS "WE ARE HERE" ──────────────────────────────────────────────────────────────────────────
  // STEP 1 of the parent surface. reference/DESIGN-CHECKIN-IN-THE-MEMBER-APP-2026-09-09.md section 3: a
  // parent announces themselves at the door of the children's room, and the WORKER turns that into the
  // register row.
  //
  // WHY THIS IS NOT A CHECK-IN, and the whole reason the document exists. Design section 7, the owner: "most
  // children getting checked in will not have a phone." So in the ordinary case nothing at the relay links a
  // parent to a child -- `guardianOfIn` is keyed on the CHILD's pubkey, and `guardians:` is owner-only and is
  // never served to an ordinary member. A parent-authored `checkin:` row would therefore have had no
  // authority to be checked against and would have reduced to "ANY MEMBER MAY INVENT A CHILD AND A PICKUP
  // CODE" -- the hole F-B (90c4bf5) closed. Forging an arrival buys a spurious line on a worker's screen, the
  // same data-quality nuisance the printed room code already knowingly accepts. Forging a register row buys a
  // child.
  //
  // IT CARRIES NO KEY MATERIAL AND NO CHILD'S NAME. The body is sealed to the author's OWN key -- non-empty
  // (an empty content is the tombstone convention; see writeCheckin's sentinel for what that cost once) and
  // opaque to every reader including the worker, who never opens it and does not need to. The document's only
  // job is to deliver the parent's pubkey provably, and the signature has already done that. The worker types
  // the child's name at the desk exactly as she does today.
  //
  // ⚠ IT HAS A PRODUCT CALLER FROM 2026-09-12, AND UNTIL THEN IT HAD NONE. `ctx.checkinArrive` in
  // app/app.jsx, called by WereHereSection in app/screens-today.jsx — §3b of
  // reference/PLAN-CHECKIN-NO-TYPING-2026-09-11.md. The comment that stood here said "NOTHING IN app/ CALLS
  // THIS YET" and named the reason: reading a record back needed a guardian-sealed copy that did not exist.
  // That copy shipped, and §3b then removed the rest of the obstacle by carrying the children's names
  // OPTICALLY, in a QR, so nothing new has to be published or sealed for the parent's surface to exist.
  // Corrected rather than deleted, so the next reader learns the constraint moved and when.
  // The screen is scripts/a-parent-shows-a-code-instead-of-typing.test.mjs.
  //
  // IT FAILS LOUD, NEVER OPTIMISTICALLY (design section 8). _publishAny THROWS unless a relay accepted the
  // write, so a refusal (not a member, a closed session, somebody else's address) and a mid-service outage
  // both land here as { ok:false } -- the parent is told to see the desk rather than believing they are
  // expected in a room that has never heard of them.
  //
  // Returns { ok:true, id } or { ok:false, reason }.
  async writeArrival(churchNpub, rec) {
    const cp = toPub(churchNpub);
    if (!cp || !sk || !pub) return { ok: false, reason: 'no-identity' };
    // A MARKED CHILD DOES NOT ANNOUNCE ARRIVAL (owner, 2026-09-30; sim A2 #11). The screen no longer offers the
    // button (arrivalBlockedForMinor in app/screens-today.jsx); this is the backstop for a build that does, and
    // the relay refuses too. Fails OPEN: only a CONFIRMED answer for THIS member in THIS church refuses, so a
    // parent whose clearance has not arrived is never stopped at the door. Nothing is sealed or published first.
    const _me = _sgMine(cp);
    if (_me && _me.isMinor) return { ok: false, reason: 'minor' };
    const sid = String((rec || {}).session || '').trim();
    if (!sid) return { ok: false, reason: 'no-session' };
    // THE ADDRESS NAMES ME. The relay enforces this at all four doors (arrivalIdOk); composing it from `pub`
    // here means the shipped writer can never be the thing that violates it.
    const d = CHECKINARRIVAL_D + sid + ':' + pub;
    let body;
    try { body = nip44e(JSON.stringify({ at: Math.floor(Date.now() / 1000) }), nip44ck(sk, pub)); }
    catch (e) { return { ok: false, reason: 'seal-failed' }; }
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000),
      tags: [['d', d], ['t', NET], ['church', cp], ['session', sid]], content: body }, sk);
    // THREE ANSWERS, NOT TWO — and the third is the one this writer got wrong on a real phone. See _PUB_REFUSED
    // for the measurement. `refused` means a relay read the arrival and said no: settled, tell them plainly.
    // Anything else means NOBODY ANSWERED, which is not the same as "it did not send" — the event is signed and
    // on the wire and may already be on the worker's screen. A parent must not be sent to the desk to report a
    // failure that did not happen, so the caller gets a distinct reason and the screen says "we could not
    // confirm", never "that did not send".
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) {
      return { ok: false, reason: _pubReason(e),
               message: String((e && e.message) || e), id: d };
    }
    return { ok: true, id: d };
  },

  // ── A WORKER CHECKS A CHILD IN, FROM HER OWN PHONE ───────────────────────────────────────────────────────
  // slice B of reference/SCOPE-CHECKIN-MEMBER-ACTIONS-2026-09-11.md. The write half of slice 3: a cleared,
  // in-window worker adds a named child to the register. §7 of the design: most children have no phone, so the
  // child is NAMED here (typed at the desk) and has no account.
  //
  // KNOT 1 — ONLY THE ['ck'] COPY. She holds the SESSION key (unwrapped from her envelope slot, kept in
  // _ckMemberKeys by the reader) and NOT the safeguarding ring key, so she seals ONLY the ck copy and leaves
  // `content` empty. The safeguarding ring still reads her record: the ring stewards are KEEPERS of this
  // session's envelope, so they hold the session key and open her ck copy through it (the console's
  // encSubscribe falls back to it, gateway serves it). She writes no ring copy because she cannot make one.
  //
  // THE ['p'] GUARDIAN TAG COMES FROM A SIGNED ARRIVAL, OR IT DOES NOT COME AT ALL. 2026-09-11, step 1 of the
  // parent surface. The console names guardians from the church's guardian map; a WORKER's phone does not hold
  // that map and must not gain it (the relay withholds minors:/guardians: from ordinary members, on purpose).
  // So this writer NEVER GUESSES A GUARDIAN. `rec.guardian` is only ever the pubkey the WORKER CONFIRMED off an
  // arrival on her screen — a document the relay admitted only from that pubkey's own address, so the link
  // between the tag and the person is a signature and not an inference. Absent or malformed, the record is
  // written with no guardian link at all, exactly as it was before today: DOMAIN.md and design §10, nothing in
  // this feature blocks a child reaching the room, and "the family has no app" is the ordinary Sunday.
  //
  // WHAT THE TAG BUYS AND WHAT IT DOES NOT. canRead's CHECKIN_D branch serves a p-tagged pubkey the record, so
  // the named guardian is handed CIPHERTEXT they cannot open — there is no guardian-sealed copy, which is
  // STEP 2 and deliberately not built here (a `gk` written with no reader is an engine nobody consults). That
  // delivery is not new: a console-written record has carried p-tags since the feature shipped.
  //
  // IT FAILS LOUD, NEVER OPTIMISTICALLY (design §8). No session key held → her turn is not on, or no envelope
  // has reached this phone: she is not a writer the relay would admit, so this returns { ok:false } at once
  // rather than pretending. And _publishAny THROWS unless a relay actually accepted the write — a relay
  // refusal (not a helper, out of window) and a mid-session outage both land here as { ok:false }, so the
  // screen tells her it did not work and to see the desk, rather than showing a child as checked in when the
  // room does not. This is NOT "blocking a check-in": a worker with a live key is never refused by us; a
  // phone with no key has no cryptographic means to write a readable record in the first place.
  //
  // Returns { ok:true, id } or { ok:false, reason }.
  async writeCheckin(churchNpub, rec) {
    const cp = toPub(churchNpub);
    if (!cp || !sk || !pub) return { ok: false, reason: 'no-identity' };
    const o = rec || {};
    const sid = String(o.session || '').trim();
    if (!sid) return { ok: false, reason: 'no-session' };            // a record with no session cannot be opened by a helper — and the door needs one
    const keyHex = _ckMemKeyGet(cp, sid);
    if (!/^[0-9a-f]{64}$/.test(keyHex)) return { ok: false, reason: 'no-key' };   // fail LOUD: turn not on / no envelope on this phone
    const childName = String(o.childName || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!childName) return { ok: false, reason: 'no-name' };
    // ONE PUBKEY, IN ONE SPELLING, OR NONE. A 64-hex string and nothing else: an npub, a name, an object or a
    // list would each reach the tag as something the relay's read gate cannot match and readers would show as
    // a guardian who is not one. Silently dropped rather than refused, because a record with no guardian link
    // is a complete record and refusing the check-in would block a child over a display detail.
    // ⚠ `typeof === 'string'` FIRST, and it is not belt-and-braces. JS stringifies a ONE-ELEMENT ARRAY to its
    // element, so `String(['<64 hex>'])` is 64 hex characters and a bare String()+regex admitted a LIST where
    // a pubkey belongs. Caught by the malformed-input test below, 2026-09-11. A list is the shape this writer
    // must never accept — the console names guardians from the church's map, this phone has no map, and one
    // signed arrival names exactly one person.
    const guardian = (typeof o.guardian === 'string' && /^[0-9a-f]{64}$/.test(o.guardian.toLowerCase())) ? o.guardian.toLowerCase() : '';
    const id = 'ci' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    // THE SAME BODY SHAPE THE CONSOLE'S publishCheckin WRITES, so one reader opens both. `guardians: []` —
    // this writer holds no guardian map (see the note above). `out: null` — a check-in is not a checkout;
    // release is its own document (slice C / KNOT 2).
    const body = {
      id, child: '', childName,
      date: String(o.date || '') || _todayISO(),
      in: Math.floor(Date.now() / 1000), out: null,
      code: String(o.code || '').trim(), room: String(o.room || '').trim(),
      note: String(o.note || '').trim(), session: sid, guardians: guardian ? [guardian] : [],
    };
    // THE PARENT'S OWN COPY — STEP 2 of the parent surface. One ['gk'] per guardian named in the body,
    // which on this writer is EXACTLY the one pubkey a signed arrival delivered and never a guess (see the
    // note above on why this phone holds no guardian map). Sealed under nip44ck(mySk, guardianPub), which
    // the parent's phone re-derives as nip44ck(theirSk, e.pubkey) — the conversation key is symmetric.
    // Derived from `body`, so it carries the same child name, pickup code and times the worker sees.
    //
    // IT IS NOT INSIDE THE try BELOW: checkinGuardianCopies swallows a per-guardian failure and answers []
    // rather than throwing, because a parent's copy failing must cost that parent their copy and never cost
    // the CHILD their check-in (reference/DOMAIN.md, design §10). A record with no gk is a complete record.
    const gks = checkinGuardianCopies(body, (plain, gp) => nip44e(plain, nip44ck(sk, gp)));
    let ck, sentinel;
    try {
      ck = nip44e(JSON.stringify(body), _unhex(keyHex));
      // ⚠ content MUST NOT BE EMPTY. An empty `content` is the TOMBSTONE convention: checkinTombstone() in the
      // relay (`!e.content`) refuses it as a deletion (F-D: a helper writes records, never removes them), and
      // subscribeCheckinRegister treats it as a withdrawal of the record. A worker holds no ring key, so she
      // cannot write the ring's copy that fills `content` for a console record — she seals a NON-EMPTY
      // sentinel under the SESSION key instead. It is opaque to the ring (encOpen tries the ring key, throws,
      // and falls back to the ['ck'] copy) and no reader ever surfaces it: it exists only so the record is a
      // record and not a tombstone. KNOT 1 of the scope doc.
      sentinel = nip44e(JSON.stringify({ enc: 2 }), _unhex(keyHex));
    } catch (e) { return { ok: false, reason: 'seal-failed' }; }
    // CLEARTEXT TAGS, matching _encCleartextTags in the console so the relay's read gate and both readers key
    // on the same strings. A ['p'] ONLY when a signed arrival supplied it. content is the non-empty sentinel
    // above, never the ring's copy.
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000),
      tags: [['d', CHECKIN_D + id], ['t', NET], ['church', cp], ['session', sid], ['enc', '2'],
             // EXACTLY THE ONE PUBKEY THE SIGNED ARRIVAL DELIVERED, and never a second. A list here would be a
             // guess about a family, and a guess is what this writer has no map to make.
             ...(guardian ? [['p', guardian]] : []), ['ck', ck], ...gks],
      content: sentinel }, sk);
    // ⚠ THREE ANSWERS, NOT TWO. `_publishAny` throws when NOBODY ANSWERED inside WEDGE_ACK_MS as well as when
    // a relay REFUSED, and flattening both to one answer is what put "That did not save — see the desk.
    // Nothing was written." on a worker's screen over a check-in that had landed. She retries, which mints a
    // fresh record id, and the parent's phone then shows the child TWICE. ⚠ CORRECTED 2026-09-14 by the audit
    // of this fix: `code` is deliberately NOT regenerated on a retry, so both rows carry the SAME code and
    // either one matches at collection — the first telling of this said "two pickup codes, one of which
    // fails the match", which the code contradicts. The real harm is the other way round: collect one row and
    // the OTHER still shows the child as present, on the parent's card and on the worker's register, for the
    // rest of the window, with nothing prompting anyone to notice. Audit finding 2026-09-14.
    // `writeArrival` has answered these three ways since device finding F1 (2026-09-11) — the fix went into
    // one of three sibling writers. `err.refused` is set by `_publishAny` from _PUB_REFUSED.
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) { return { ok: false, reason: _pubReason(e), message: String((e && e.message) || e) }; }
    return { ok: true, id };
  },

  // ── A WORKER RELEASES A CHILD — CHECKOUT AND MANUAL RELEASE ───────────────────────────────────────────────
  // slice C / KNOT 2 of reference/SCOPE-CHECKIN-MEMBER-ACTIONS-2026-09-11.md. A checkout must NOT rewrite the
  // check-in record: F-B refuses a helper writing at an address the church already holds one at, and a child
  // checked in by the console lives at a church-held address. So a release is its OWN document — a fresh
  // `checkin:<newId>` carrying a cleartext ['rel', <checkinId>] tag — authored by the helper, admitted by the
  // SAME already-audited CHECKIN_D helper gate (fresh address → F-B and F1 both pass), and folded onto the
  // check-in row by the reader when their SESSION tags match.
  //
  // THE CODE MATCH HAPPENS ON THE SCREEN, NOT HERE. The relay holds no keys, so it cannot compare a code; the
  // worker's phone holds the record's ck copy and compares `rec.code` there (KidsRow), and a failed match is
  // LOUD and writes nothing (§6 rule 5). This function is the WRITE that follows a match, or a MANUAL release
  // (`manual:true`) for a dead phone / a grandparent — recorded distinctly so a register that omits it is not
  // incomplete, NOT because we suspect the helper (§7 / §10).
  //
  // Returns { ok:true, id } or { ok:false, reason }.
  async releaseCheckin(churchNpub, rec) {
    const cp = toPub(churchNpub);
    if (!cp || !sk || !pub) return { ok: false, reason: 'no-identity' };
    const o = rec || {};
    const sid = String(o.session || '').trim();
    const rel = String(o.rel || '').trim();
    if (!sid) return { ok: false, reason: 'no-session' };
    if (!rel) return { ok: false, reason: 'no-rel' };                // a release must name the check-in it collects
    const keyHex = _ckMemKeyGet(cp, sid);
    if (!/^[0-9a-f]{64}$/.test(keyHex)) return { ok: false, reason: 'no-key' };   // fail LOUD, same as writeCheckin
    const id = 'cr' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    // THE GUARDIANS OF THE CHILD BEING CHECKED OUT, carried through from the check-in row the worker is
    // releasing — normalised by the SAME shared function the tags and the seal use, so a hostile sealed body
    // (`guardians: [{...}]`, `guardians: 'npub1…'`) reaches neither a tag nor a cipher. §7 of the design:
    // a manual release must be "visible to the guardian afterwards", and the scope doc's KNOT 2 names this
    // ['p'] tag for exactly that.
    //
    // ⚠ WITHOUT THIS A PARENT'S SCREEN SHOWS A CHILD PRESENT FOR EVER. A guardian is never served a
    // tombstone, and a worker's checkout is a SEPARATE document rather than an edit of the check-in (F-B), so
    // "collected" can only reach a parent as a release THEY can read. That is the known consequence the scope
    // doc says to carry, and this is where it is paid for.
    const gpubs = checkinGuardianPubs(o);
    const body = { id, rel, session: sid, out: Math.floor(Date.now() / 1000), manual: o.manual === true, by: pub, guardians: gpubs };
    // One copy per guardian, same derivation as writeCheckin's. Outside the try for the same reason: a
    // parent's copy failing must never be the thing that stops a child being signed out of a room.
    const gks = checkinGuardianCopies(body, (plain, gp) => nip44e(plain, nip44ck(sk, gp)));
    let ck, sentinel;
    try {
      ck = nip44e(JSON.stringify(body), _unhex(keyHex));
      sentinel = nip44e(JSON.stringify({ enc: 2 }), _unhex(keyHex));   // non-empty, or the relay reads it as a tombstone (see writeCheckin)
    } catch (e) { return { ok: false, reason: 'seal-failed' }; }
    // A ['rel'] tag routes the reader's fold; ['p'] is what makes canRead's CHECKIN_D branch serve this
    // release to the parent it names (that branch is UNCHANGED — it has always served a p-tagged pubkey);
    // content is the sentinel, NOT a ring copy.
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000),
      tags: [['d', CHECKIN_D + id], ['t', NET], ['church', cp], ['session', sid], ['rel', rel], ['enc', '2'],
             ...gpubs.map(h => ['p', h]), ['ck', ck], ...gks],
      content: sentinel }, sk);
    // ⚠ THREE ANSWERS, NOT TWO. `_publishAny` throws when NOBODY ANSWERED inside WEDGE_ACK_MS as well as when
    // a relay REFUSED, and flattening both to one answer is what put "That did not save — see the desk.
    // Nothing was written." on a worker's screen over a check-in that had landed. She retries, which mints a
    // fresh record id, and the parent's phone then shows the child TWICE. ⚠ CORRECTED 2026-09-14 by the audit
    // of this fix: `code` is deliberately NOT regenerated on a retry, so both rows carry the SAME code and
    // either one matches at collection — the first telling of this said "two pickup codes, one of which
    // fails the match", which the code contradicts. The real harm is the other way round: collect one row and
    // the OTHER still shows the child as present, on the parent's card and on the worker's register, for the
    // rest of the window, with nothing prompting anyone to notice. Audit finding 2026-09-14.
    // `writeArrival` has answered these three ways since device finding F1 (2026-09-11) — the fix went into
    // one of three sibling writers. `err.refused` is set by `_publishAny` from _PUB_REFUSED.
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) { return { ok: false, reason: _pubReason(e), message: String((e && e.message) || e) }; }
    return { ok: true, id };
  },

  // ── MY OWN CHILDREN, AT TODAY'S SESSION — THE PARENT'S SIDE ────────────────────────────────────────────
  // STEP 2 of the parent surface. reference/DESIGN-CHECKIN-IN-THE-MEMBER-APP-2026-09-09.md §2 ("parents get
  // check-in for their own children only, with no new key at all") and §4 ("the parent shows the code from
  // their phone; the worker checks it matches"). The owner's constraint, in his words: *"parents don't have
  // any records surfaced to them… the code must still be shown as we designed."*
  //
  // ── WHAT THIS IS, AND THE FOUR THINGS IT IS NOT ────────────────────────────────────────────────────────
  // It is ONE thing: the children a parent's own key can prove are theirs, with the pickup code the worker
  // will ask for. It is NOT a register — there is no list of the room, no other family, no roll, and nothing
  // here can widen into one, because the only records it ever renders are the ones a ciphertext SEALED TO
  // THIS PHONE'S OWN KEY opened. It is NOT a gate: the relay decided who is served what long before this ran
  // (canRead's CHECKIN_D branch, unchanged, serves a ['p']-tagged guardian). It is NOT a writer: a parent
  // never authors a `checkin:` record (that is what `writeArrival` exists for) and there is deliberately NO
  // release control anywhere on this path — a parent checking their own child out would route straight round
  // the pickup code, which is the one thing the code is for. And it is NOT a claim about absence: see the
  // tombstone note below.
  //
  // ── TWO CONDITIONS, BOTH REQUIRED, AND THE SECOND IS THE CRYPTOGRAPHIC ONE ─────────────────────────────
  //   1. the record ['p']-tags ME — read from the CLEARTEXT tag, so it costs no key and it is the same field
  //      the relay's own read rule keys on; and
  //   2. one of its ['gk'] copies opens with MY OWN secret against the record's AUTHOR.
  // The p-tag makes the phone agree with the box about which records are about my family, so a record reaching
  // me down canRead's OTHER two routes — an in-window helper of the session, or a `guardianOfIn` parent of a
  // pubkey the record names — is never rendered here as one of mine. The gk is the cryptographic half: only a
  // ciphertext sealed to my key opens at all.
  //
  // ⚠ AND HERE IS WHAT THE CONJUNCTION DOES NOT BUY, corrected 2026-09-11 after an audit refuted the claim
  // that stood here. It said requiring the p-tag defeated a hostile in-window helper (red-team F1), on the
  // reasoning that "she has to name me there too". SHE CAN: she writes both fields. A helper the relay admits
  // under accept()'s CHECKIN_D branch can write a record at a fresh address, ['p']-tag any member, and seal a
  // ['gk'] to them — and that member's phone renders a child who does not exist, with a code that releases
  // nobody.
  //
  // THIS READER DOES NOT FILTER BY AUTHOR, and that is the SAME known relay defect subscribeCheckinRegister
  // records above, not a new one and not a choice made here. Filtering to `_churchVoice` would hide every
  // WORKER-WRITTEN record — which is the ordinary path, since a worker's phone is what turns an arrival into
  // a row — and this phone cannot tell a cleared helper from any other member, because it holds no envelope
  // and no roster. `_by` is carried on every row so the fix, when the relay gets one, has somewhere to land.
  //
  // WHAT IT IS WORTH, stated rather than glossed: forging one buys a spurious line on a parent's screen —
  // the same data-quality nuisance the printed room code and the arrival queue already knowingly accept. It
  // does not buy a child: the code is compared at the door against the WORKER's copy of the register, and a
  // child who was never checked in has no row there. And a false "collected" needs the release's ['session']
  // tag to equal the check-in's, which means an in-window helper OF THAT SESSION — who can check that child
  // out for real, so it is not an escalation.
  //
  // ── EVERY `gk`, NOT THE FIRST ──────────────────────────────────────────────────────────────────────────
  // `readCheckinGuardianCopy` iterates. A child with two parents carries two copies, and taking the first
  // hands the mother's ciphertext to the father: she reads the code and he reads nothing, which looks exactly
  // like "the app is broken for me". The rule and its contrast with the ['ck'] reader are written up in
  // scripts/checkin-role-source.mjs.
  //
  // ── "COLLECTED" ARRIVES AS A DOCUMENT, NEVER AS AN ABSENCE ─────────────────────────────────────────────
  // A guardian is never served a tombstone (`removeCheckin` publishes no tags at all, so canRead finds no
  // ['session'] and no ['p'] and refuses it). So a parent's screen CANNOT learn "collected" from a record
  // going away, and must learn it from a RELEASE it can read — its own gk copy on the release document,
  // routed by the release's cleartext ['rel'] tag and folded only when the two SESSION tags agree (the same
  // structural guard the worker's register applies, so a release scoped to one session can never mark a
  // child collected in another). A console checkout is different and needs no fold: it rewrites the record
  // itself with `out` set, and the parent's copy of the rewrite carries it.
  //
  // ── AND A WINDOW, WHICH IS LOAD-BEARING RATHER THAN TIDINESS ───────────────────────────────────────────
  // Because no tombstone ever arrives, a record with nothing to fold onto it would sit on a parent's screen
  // saying a child is in a room, for ever — three Sundays later included. So only TODAY'S records are shown.
  //
  // ⚠ ONE MEASURE, AND IT IS THE EVENT'S OWN created_at — NEVER THE SEALED BODY'S `in`. Corrected 2026-09-11
  // after an audit measured two faults in reading `in`:
  //   • IT IS UNBOUNDED IN THE FUTURE. A body carrying `in: now + 400 days` sat on a parent's screen at +0,
  //     +30, +200 and +399 days. The one thing between a stale record and "a child is in a room for ever" was
  //     itself a field a helper writes.
  //   • AND IT SILENTLY EMPTIED THE SCREEN. A record published NOW whose body said `in` was 17 hours ago —
  //     an ordinary console clock drift — vanished entirely, with `askAtDesk` at 0: indistinguishable from
  //     "no children here", which is the exact conflation the three states below exist to prevent.
  // `created_at` is the timestamp every reader in this app already routes by (newest-wins, the hub's cursor),
  // it is present whether or not the copy opened — so the shown and the counted branches now use the SAME
  // measure, which they did not — and it is the one thing about a record this reader was already trusting.
  //
  // AND IT IS SYMMETRIC. A record dated in the FUTURE is shown for one window from now and then ages out,
  // rather than for ever. It hides nothing a parent needs: the code they need is today's.
  //
  // ── AND THE STATE THAT HAS NO COPY AT ALL ──────────────────────────────────────────────────────────────
  // A walk-up at the desk, a dead phone, a record written before this shipped, a console that could not seal
  // — all produce a record that names me and that I cannot open. That is `askAtDesk`, counted separately and
  // never conflated with an empty screen: "served and unreadable" and "no children here" are different
  // things, and the screen has words for the first. It is emitted from the first event onward rather than
  // waiting for EOSE, because a parent standing at a door must not be shown a spinner that never resolves.
  //
  // cb({ children, askAtDesk, settled }).
  subscribeMyChildrenCheckins(churchNpub, cb) {
    const pubk = toPub(churchNpub);
    const EMPTY = { children: [], askAtDesk: 0, settled: false };
    if (!pubk) { cb({ ...EMPTY }); return () => {}; }
    const me = String(pub || '').toLowerCase();
    if (!me || !sk) { cb({ ...EMPTY }); return () => {}; }
    const recs = new Map();     // record id (the d-tag suffix) -> { sid, rel, tags, ts, by, mine }
    const rows = new Map();     // record id -> the opened body, once
    let eosed = false;

    // ONE RECORD, ONE VERDICT: 'ok' | 'not-mine' | 'sealed-to-someone-else'. The ONLY place this phone's own
    // key is used, and it is only reached for a record whose CLEARTEXT ['p'] tag already names me.
    const openRec = (id, r) => {
      if (!r.mine) return 'not-mine';
      let obj = null;
      try { obj = readCheckinGuardianCopy(r.tags, (ct) => nip44d(ct, nip44ck(sk, r.by))); } catch (err) { obj = null; }
      if (!obj) return 'sealed-to-someone-else';
      // THE FIELDS THE SCREEN PAINTS ARE TYPED HERE, NOT TRUSTED — the same discipline the worker's register
      // carries and for the same measured reason: a body with `childName: {…}` reached a row as a JSX child
      // on 2026-09-11's red team, React refuses an object child by throwing, and the only boundary above a
      // Today card is the app root. One hostile record would blank the whole member app.
      const _str = (v) => (typeof v === 'string' ? v : (typeof v === 'number' && Number.isFinite(v) ? String(v) : ''));
      const _when = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && /^\d{1,12}$/.test(v) ? Number(v) : undefined));
      // `_by` IS CARRIED AND NOT USED, exactly as subscribeCheckinRegister carries it and for the same
      // reason: this reader does not filter by author (see the note above on what that costs and why a
      // client-side filter would hide the ordinary worker-written record), so the author travels with the
      // row and the fix has somewhere to land the day the relay gets one.
      rows.set(id, { id, session: r.sid, ts: r.ts, _by: r.by,
        childName: _str(obj.childName), code: _str(obj.code), in: _when(obj.in), out: _when(obj.out),
        rel: _str(obj.rel), manual: obj.manual === true });
      return 'ok';
    };

    const emit = _coalesce(() => {
      const at = Math.floor(Date.now() / 1000);
      // ONE MEASURE FOR BOTH BRANCHES, off the event's own created_at, and symmetric — see the note above
      // for the two faults reading the sealed body's `in` had. `row` is still taken so a caller cannot
      // reintroduce the split by passing it.
      //
      // ⚠ OPEN, 2026-09-12, and recorded here because both sides' comments insist these two screens use ONE
      // rule and right now they do not. The CONSOLE's register was given two corrections this reader has
      // not had:
      //   1. a COLLECTED row ages from the COLLECTION, not from the arrival. On the worker-release path the
      //      release is a separate document, so a row's own created_at is the ARRIVAL — which means a
      //      lock-in collected at 25.5 hours loses the parent's collected row minutes after the child
      //      actually left. subscribeCheckins now carries the release's own `ts` for exactly this; the fold
      //      below carries `out`/`manual` and not that.
      //   2. the sealed body's clock as a second UPPER bound, which is what makes a re-stamped record safe.
      // Neither is applied here. (2) is deliberate and test-locked — see the note above. (1) is not a
      // decision, it is a gap.
      const fresh = (r, _row) => Math.abs(at - (r.ts || 0)) <= MYKIDS_WINDOW;
      let askAtDesk = 0;
      const kids = [];
      // Keyed session|checkinId, structurally, so a release admitted under one session can never fold onto
      // another session's row.
      const releaseByRel = new Map();
      for (const [id, r] of recs) {
        // THE RETRY. Records and the app's own readiness race on a cold start, and re-opening here — rather
        // than deciding once at arrival — costs one decryption per record thanks to the `rows` memo.
        const state = rows.has(id) ? 'ok' : openRec(id, r);
        if (state === 'not-mine') continue;          // not a record about my family; never counted, never shown
        if (state === 'sealed-to-someone-else') {
          // A RELEASE I CANNOT OPEN IS NOT A MISSING PICKUP CODE. Routed by its cleartext ['rel'] tag, which
          // needs no key: counting it would tell a parent to ask for a code for a child already collected.
          if (!r.rel && fresh(r, null)) askAtDesk++;
          continue;
        }
        const row = rows.get(id);
        if (!fresh(r, row)) continue;
        if (r.rel) {
          const k = r.sid + '|' + r.rel;
          const prev = releaseByRel.get(k);
          if (!prev || (row.ts || 0) >= (prev.ts || 0)) releaseByRel.set(k, row);
          continue;                                   // a release is never a child's row
        }
        kids.push(row);
      }
      cb({
        children: kids.map((r0) => {
          const rel = releaseByRel.get(r0.session + '|' + r0.id);
          // A RELEASE IS A COLLECTION — see the note at the sibling fold above for the `out: 0` case this
          // replaced, and for why the release event's own created_at is the last resort rather than null.
          return rel ? { ...r0, out: (rel.out || r0.out || rel.ts), manual: !!rel.manual } : r0;
        }).sort((a, b) => String(a.childName || '').localeCompare(String(b.childName || '')) || (a.ts || 0) - (b.ts || 0)),
        askAtDesk,
        settled: eosed,
      });
    });

    return _onChurchDocs(pubk, {
      emit,   // so the hub can cancel a queued emit when this handler tears down
      want: [CHECKIN_D],   // replay only this slice (see _hubBufSet)
      onevent(e, d) {
        // ⚠ `checkinarrival:` IS NOT MATCHED HERE and does not need excluding — the colon makes the two
        // prefixes disjoint (`checkin:` vs `checkina…`), the same fact subscribeCheckinRegister records.
        if (!d.startsWith(CHECKIN_D)) return;
        const id = d.slice(CHECKIN_D.length);
        if (!id) return;
        const held = recs.get(id);
        if (held && (held.ts || 0) > (e.created_at || 0)) return;      // newest wins per address
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) {
          // Honoured only from an author whose ordinary records this reader would already trust. In practice
          // a guardian is never SERVED a tombstone at all (canRead's CHECKIN_D branch finds no ['session']
          // and no ['p'] on one and refuses it), so this is belt and braces — and it must stay strict:
          // honouring a stranger's tombstone would erase a parent's own child's pickup code from their
          // screen while the child is in the room.
          if (_churchVoice(pubk, { _by: e.pubkey })) { recs.delete(id); rows.delete(id); emit(); }
          return;
        }
        rows.delete(id);   // a newer version must be re-opened, never inherit the old body
        recs.set(id, {
          sid: checkinSessionOf(e.tags),
          // BOTH ROUTING FACTS COME FROM CLEARTEXT TAGS THE RELAY ITSELF ENFORCES ON, never from a sealed
          // body a helper wrote — so a release cannot claim a session it was not admitted under, and a
          // record cannot claim a guardian the relay did not serve it to.
          rel: ((e.tags.find(t => t[0] === 'rel') || [])[1] || ''),
          mine: e.tags.some(t => t[0] === 'p' && String(t[1] || '').toLowerCase() === me),
          tags: e.tags, ts: e.created_at || 0, by: e.pubkey,
        });
        emit();
      },
      onroster() { emit(); },   // a roster arriving changes which tombstones are honoured
      // NOT STICKY, like the worker's register and unlike most cards in this app: the empty answer IS an
      // answer here, and holding it back would leave a parent at a door on a state that never resolves.
      oneose() { eosed = true; emit(); },
    });
  },

  // Open care needs. Authored by the church, a steward, or a care-team admin — all relay-enforced, so a
  // need present on the church's relay was written by an authorised pubkey. cb([{ id, displayLabel, type,
  // startDate, endDate, recipient, notes, ts }]).
  subscribeCareNeeds(churchNpub, cb) {
    const pubk = toPub(churchNpub);
    if (!pubk) { cb([]); return () => {}; }
    const byId = new Map();                 // careId -> need (carries _by = author, for the trust filter)
    const versions = new Map();   // careId -> Map(author -> their copy); see src/church-doc-store.src.js
    let _trust = () => true;   // widened to careTrusted below, once it exists — see the note there
    // OWNER DECISION, 2026-08-27: care needs follow the same rule as rotas. A meal train, a lift or a
    // visit can be edited by the church, a care steward, a care-team admin — and by any member where the
    // church opens needs to members. Last arrival won, so two people tidying one meal train could leave
    // one volunteer reading Tuesday and another Thursday, with different dietary notes, for the same
    // family. A rota mix-up means somebody does not turn up; a dietary note mix-up is a nut allergy.
    const rosterPeople = new Map();         // teamId -> Set(pubkey), from church-signed rosters only
    let openedBy = 'steward', adminGroupId = '', eosed = false;
    // NEWEST TRUSTED COPY OF EACH, NOT THE LAST TO ARRIVE (plan PLAN-removed-steward-fixes-F1-F4 §0b R-M1, found by its
    // Step 0 reader sweep): a removed helper's setting is carried dated one second after theirs (owner answer k), so a later
    // change by someone else can arrive FIRST. Same tie rule as the relay: same second, the lower event id.
    const _newestAt = new Map();   // 'meals' | 'roster:<team>' -> { at, id }
    // VOID (Fable audit LOW): an entry whose author is no longer the church or a roster steward pins nothing
    const _isNewest = (k, e) => { const p = _newestAt.get(k), at = e.created_at || 0, id = String(e.id || '');
      if (p && p.id !== id && _churchVoice(pubk, { _by: p.by }) && (at < p.at || (at === p.at && !(id < p.id)))) return false; _newestAt.set(k, { at, id, by: e.pubkey }); return true; };
    // SECURITY-AUDIT-2026-07-06 M2: a care need renders under the church banner (recipient / notes / label),
    // so DON'T trust any doc merely ['church']-tagged — an ordinary member (or a hostile relay) could forge a
    // phishing "need". Mirror the relay's gate: accept only from the church/steward (_churchVoice), a care-team
    // admin (a person on the church-signed meals-admin roster), or ANY member when the church's meals-settings
    // opens needs to members (openedBy==='member'). meals-settings + the admin roster are themselves accepted
    // only when church-voiced, so a forged settings/roster can't widen the trust. Author-filter at emit time
    // (with re-emit as settings/roster arrive) so ordering never hides a legitimate need.
    const careTrusted = (by) => _churchVoice(pubk, { _by: by }) || openedBy === 'member' || (!!adminGroupId && !!rosterPeople.get(adminGroupId) && rosterPeople.get(adminGroupId).has(by));
    // THE STORE MUST TRUST EVERYONE THE SCREEN TRUSTS, OR IT THROWS THE NEED AWAY BEFORE THE SCREEN SEES IT.
    // Migrating this reader, I handed the store `_churchVoice` — which knows only the church key and its
    // steward roster — while `careTrusted` right above knows three kinds of author: those, a care-team ADMIN,
    // and any member at all when the church opens needs to members. _pickWinner discards what the predicate
    // rejects and _reduceVersions then DELETES the id, so the wider filter at emit never got its turn. Measured
    // by an audit: a care-team admin's meal train never appeared on any phone, ever — and their correction to a
    // church-created need ("Thursday, severe nut allergy") was discarded while every phone kept showing
    // "Tuesday, no nuts". That is the exact scenario the migration was justified by, inverted by the migration.
    // Care-team admin is the ordinary operating role for meal trains, so this was the pilot case.
    _trust = (rec) => careTrusted(rec && rec._by);
    // DELETION is stricter than authorship: a church that opens needs to ANY member must not thereby let any
    // member retract someone ELSE's need. (kind-30078 is per-author, so a stranger's tombstone never replaces
    // the original on the relay — but the client keyed purely on the d-tag, so honouring it hid the need from
    // everyone: a silent griefing/censorship vector.) Only the church/steward, a care-team admin, or the need's
    // OWN author may retract it. Tracked as a set per id so it works whichever order the events arrive in.
    const tombs = new Map();   // careId -> Set(pubkeys that published a deletion)
    const careDelOk = (by, need) => _churchVoice(pubk, { _by: by })
      || (!!adminGroupId && !!rosterPeople.get(adminGroupId) && rosterPeople.get(adminGroupId).has(by))
      || (!!need && need._by === by);
    const retracted = (id, need) => { const s = tombs.get(id); if (!s) return false; for (const by of s) { if (careDelOk(by, need)) return true; } return false; };
    const emit = _coalesce(() => { const v = [...byId.entries()].filter(([id, n]) => careTrusted(n._by) && !retracted(id, n)).map(([, n]) => n).sort((a, b) => (a.startDate || '').localeCompare(b.startDate || '') || (a.ts || 0) - (b.ts || 0)); if (!eosed && !v.length) return; cb(v); });
    return _onChurchDocs(pubk, {
      emit,   // so the hub can cancel a queued emit when this handler tears down
      onevent(e, d) {
        // capture the church-signed meals config + admin-team roster so care authors can be verified
        // THESE TWO DOCUMENTS ARE THE TRUST LIST ITSELF, so they must RE-CHOOSE, not merely re-emit.
        // careTrusted answers from `openedBy` (may members open needs?) and the care-team roster — and both
        // arrive in this same stream. A replay runs oldest-first, so a need created on Monday is judged before
        // a roster edited on Wednesday has landed: rejected, and the store DELETES what it rejects. Re-emitting
        // afterwards cannot resurrect it. An audit reproduced the exact scenario this reader was migrated to
        // prevent — the admin's "Thursday, severe nut allergy" sitting unused while every phone showed
        // "Tuesday, no nuts" — with the fix installed. The comment below still promised "so ordering never
        // hides a legitimate need"; that promise was true before the migration and false after it.
        if (d === MEALS_SETTINGS_D) { if (_churchVoice(pubk, { _by: e.pubkey }) && _isNewest('meals', e)) { try { const c = JSON.parse(e.content || '{}'); openedBy = c.openedBy === 'member' ? 'member' : 'steward'; adminGroupId = String(c.adminGroupId || ''); } catch {} _reduceAll(versions, byId, _trust); emit(); } return; }
        if (d.startsWith(ROSTER_PFX)) { if (_churchVoice(pubk, { _by: e.pubkey }) && _isNewest('roster:' + d.slice(ROSTER_PFX.length), e)) { const team = d.slice(ROSTER_PFX.length); const set = new Set(); try { (JSON.parse(e.content || '{}').people || []).forEach(p => { const h = toPub(p && p.pub); if (h) set.add(h); }); } catch {} rosterPeople.set(team, set); _reduceAll(versions, byId, _trust); emit(); } return; }
        if (!d.startsWith(CARE_D)) return;
        const id = d.slice(CARE_D.length);
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { const s = tombs.get(id) || new Set(); s.add(e.pubkey); tombs.set(id, s); emit(); return; }
        // H3: needs published on/after 2026-07-20 seal the identifying half under the church care key.
        // Merge the opened half over the clear one; a v1 cleartext doc still reads as-is so a church
        // mid-pilot doesn't lose its open needs. `_sealed` marks one we couldn't open (not yet keyed) so
        // the UI says "details hidden" rather than rendering a nameless card. skipEnc is carried through —
        // only the recipient can decrypt it, and it is what lets them mark a day they don't need help.
        try {
          const c = JSON.parse(e.content);
          let s2 = null, sealed = false;
          if (c.enc) { s2 = _careOpen(pubk, c.enc); sealed = !s2; }
          const f = s2 ? { ...c, ...s2 } : c;
          _absorbById(versions, byId, id, { id, _by: e.pubkey, _sealed: sealed, _skipEnc: c.skipEnc || '', displayLabel: f.displayLabel || '', type: f.type || 'meals', types: Array.isArray(f.types) && f.types.length ? f.types : [f.type || 'meals'], startDate: f.startDate || '', endDate: f.endDate || '', recipient: (f.recipient || '').toLowerCase(), notes: f.notes || '', dietary: Array.isArray(f.dietary) ? f.dietary : [], dates: Array.isArray(f.dates) ? f.dates : [], meals: Array.isArray(f.meals) ? f.meals : [], dayMeals: (f.dayMeals && typeof f.dayMeals === 'object') ? f.dayMeals : {}, slotTimes: (f.slotTimes && typeof f.slotTimes === 'object') ? f.slotTimes : {}, ts: e.created_at }, _trust); emit();
        } catch {}
      },
      onroster() { _reduceAll(versions, byId, _trust); emit(); },   // a revocation must promote the church's copy, not just hide theirs
      oneose() { eosed = true; if (byId.size) emit(); },   // sticky: never blank live needs on a reconnect's EOSE-before-events; genuine closes come via the delete path
    });
  },
  // member offers to help (careslot:) + recipient skip-days (careskip:) — both member-signed, church-tagged.
  // Keyed needId|iso|pubkey so each member's fill for a (need,date) is one entry. No church-voice filter:
  // these are members' own events, not church content.
  _subCareTagged(churchNpub, prefix, map, cb) {
    const pubk = toPub(churchNpub);
    if (!pubk) { cb([]); return () => {}; }
    const byKey = new Map();
    let eosed = false;   // sticky: same as needs — don't blank on a transient empty before EOSE
    const emit = _coalesce(() => { const v = [...byKey.values()]; if (!eosed && !v.length) return; cb(v); });
    // the shared hub's union filter is a superset of the old '#church'-only one; the d-prefix guard
    // below keeps the delivered set identical (careslot:/careskip: docs are always church-tagged)
    return _onChurchDocs(pubk, {
      emit,   // so the hub can cancel a queued emit when this handler tears down
      want: [prefix],   // replay only this slice of the hub (see _hubBufSet)
      onevent(e, d) {
        if (!d.startsWith(prefix)) return;
        const rest = d.slice(prefix.length).split(':');
        const needId = rest[0] || '', isoDate = rest[1] || '', meal = rest[2] || '';
        if (!needId || !isoDate) return;
        // meal is part of the identity so a day's Lunch and Dinner are separate entries; '' is the legacy
        // whole-day slot (and every careskip:, which has no meal).
        const key = needId + '|' + isoDate + '|' + meal + '|' + e.pubkey;
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { byKey.delete(key); emit(); return; }
        try { byKey.set(key, { needId, isoDate, meal, pubkey: e.pubkey, ts: e.created_at, ...map(JSON.parse(e.content || '{}')) }); emit(); } catch {}
      },
      oneose() { eosed = true; if (byKey.size) emit(); },   // sticky: don't blank slots/skips on a reconnect's empty EOSE; genuine clears come via the delete path
    });
  },
  subscribeCareSlots(churchNpub, cb) { return window.Fellowship._subCareTagged(churchNpub, CARESLOT_D, (o) => ({ note: String(o.note || '').trim() }), cb); },
  subscribeCareSkips(churchNpub, cb) { return window.Fellowship._subCareTagged(churchNpub, CARESKIP_D, (o) => ({ reason: String(o.reason || '').trim() }), cb); },
  // sign up to bring a meal / give a ride on one date of a need (idempotent per member+need+date).
  // ── "Ask for help": a member opens a private care REQUEST, sealed to the care team (never the whole church).
  // Fetch the church's care-team roster (careteam:<cp> — recipient pubkeys), wrap a one-off content key to each
  // recipient + to ourselves (so we can read our own status back), and publish a member-signed carereq:<id>.
  // The relay read-gates it to the care team; the content is NIP-44-sealed on top. Returns { id, ...body } | null.
  // CAN A CHILD IN THIS CHURCH REACH ANYONE AT ALL? Returns null when we could not find out (offline, not yet
  // authenticated), [] when the church has genuinely cleared nobody, and the list otherwise. The screen asks
  // this BEFORE offering a child a form, because the alternative — a form, a send, a thank-you, and no reader
  // — is the worst outcome this feature has. It is not a permission check: publishCareRequest asks again for
  // itself, since a screen is not a boundary.
  async childCareAudience(churchNpub) {
    const cp = toPub(churchNpub) || window.Fellowship.churchPub;
    if (!cp) return null;
    // the same people publishCareRequest will seal to — so a blocked cleared adult is not counted as someone
    // the child can reach (_withoutBlocked)
    const aud = await _fetchChildCareAudience(cp);
    return Array.isArray(aud) ? _withoutBlocked(cp, aud) : aud;
  },
  async publishCareRequest(fields) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp) return null;
    // WHO THIS REACHES MUST BE ESTABLISHED, NOT ASSUMED. This used to run its own inline roster query and
    // swallow the failure — `catch (e) {}` left the list empty and the request published anyway, sealed to
    // the church key and the asker alone, while the sheet above it promised "This goes privately to your
    // care team" and the toast afterwards said "Sent to your care team".
    //
    // querySync RESOLVES EMPTY on a relay that is unreachable, still connecting, or that has not yet
    // answered the auth challenge, so a cold start is indistinguishable from a church that has named
    // nobody. _fetchCareTeam is the careful form of the same question and has been in this file since the
    // safety-check work: null = the audience could not be established, [] = the church genuinely has nobody
    // on the team, a list = these people. The rule it was written for is stated at _safeReaders and applies
    // here word for word — sealing narrower and reporting success is the one failure this feature cannot
    // afford.
    //
    // Found by simulation, 2026-08-19 (R3-7): two care-team members watched requests arrive that they could
    // not open, under a label blaming their own device for not being "on the care team's key list" — the one
    // list they WERE on. The seal is per-recipient and it is chosen HERE, on the asker's phone, at send
    // time; nothing later can widen it. In the church's own terms: Anne signed up to drive Edith to hospital
    // and could not see the address, the time, or the phone number.
    // A CHILD'S REQUEST DOES NOT GO TO THE CARE ROTA. A care-team seat is a willingness to cook a meal or give
    // a lift; it is not a vetting check. So for a child the audience is the church's cleared-adults list, a
    // steward given the safeguarding job, and the church's own console — the same people the relay will serve
    // it to, and the same people already allowed to message that child privately.
    //
    // The screen refuses to offer the form when that audience is empty, but this must hold on its own: a
    // screen is not a boundary, and this is the one message in the product where sending it to the wrong
    // people is the harm itself. `_sgSelf.known` is the difference between "the church says they are not a
    // child" and "we have not heard yet" — and we do not guess. Refusing costs a child one retry; guessing
    // wrong hands their words to someone the church declined to clear.
    // WHAT DOES THIS CHURCH SAY THIS PERSON IS? Three answers, and the third is not the second.
    //
    //   • a child      — seal to the cleared people, or refuse
    //   • an adult     — the ordinary care team, exactly as before
    //   • WE HAVE NOT HEARD — and the first version of this treated that as "adult". It guarded only the case
    //     where the cache already named THIS church, so a member of two congregations, or anyone in the moment
    //     after switching church, walked straight past it and had their request sealed to the whole care rota.
    //     The commit said "IT NEVER GUESSES"; it guessed, in the one place a guess costs the most.
    //     …and the same holds for the member. `_sgSelf` is one module variable on a device that can carry
    //     more than one account, so it is matched against the CURRENT signing key too (see _sgMine).
    const mine = _sgMine(cp);
    let childish = !!(mine && mine.isMinor);
    const sure = !!(mine && (mine.isMinor || mine.known));
    let audience = null;
    if (!sure) {
      // ASK THE DOCUMENT THAT ANSWERS THE QUESTION, rather than inferring from a different one.
      //
      // THE INFERENCE THAT WAS HERE, AND WHY IT WAS WRONG. This asked "does this church have anyone cleared?"
      // and read an EMPTY answer as "safeguarding is not in use here, so there is no child audience to get
      // wrong". An empty cleared-adults list is not evidence that safeguarding is unused. It is evidence that
      // nobody is cleared — an ordinary state for a church that has marked its children and not yet vetted
      // anybody, and one it can sit in indefinitely. In it, a young person whose own clearance had not
      // reached this phone was treated as an adult and their request sealed to the whole care rota.
      // Reproduced 2026-08-31 by running this function: the request was openable by two uncleared care-rota
      // members, and the screen said "Sent to your care team".
      //
      // AND THE OLD REASON FOR CALLING IT SAFE WAS WRONG TOO, which is how it survived review. It said "the
      // relay is the backstop either way — it refuses to serve a child's request to an uncleared reader
      // whatever this phone sealed". That is true of ONE relay. `_publishAny(churchRelays(), evt)` below
      // sends to every relay the church uses, and the refusal depends on that relay holding the church's
      // `minors:` document. Measured with two real gateways carrying identical churches and rosters: the one
      // WITH `minors:` refused an uncleared care steward; the one WITHOUT served him the event — and he holds
      // a key to it, because this phone wrapped one for him. The seal is the only thing that travels with the
      // message. It has to be right on its own.
      //
      // So: fetch this member's own `clearance:<pub>`. The relay serves it to them, it is the church's own
      // word about this person, and it is the exact document the subscription is waiting for. Nothing here
      // widens: the refusals are the ones that were already here, and a church that has published no record
      // about this member at all still falls through to the second question below — refusing on the absence
      // of a document that a church which has never used safeguarding never publishes would lock every
      // ordinary adult in every such church out of asking for help, which is the larger harm.
      const clr = await _fetchMyClearance(cp);
      if (clr === null) return { error: 'unknown-clearance' };          // could not even ask
      if (clr.found) { childish = !!clr.minor; }
      else {
        audience = await _fetchChildCareAudience(cp);
        if (audience === null) return { error: 'unknown-clearance' };   // could not even ask
        if (audience.length) return { error: 'unknown-clearance' };     // this church uses safeguarding — do not guess
      }
    }
    const team0 = childish ? (audience !== null ? audience : await _fetchChildCareAudience(cp)) : await _fetchCareTeam(cp);
    // …MINUS ANYONE THIS CHURCH BLOCKED, before the emptiness check below: a child whose only cleared adult has
    // been blocked has nobody to reach, and is told so rather than sealed to the person the church removed.
    const team = Array.isArray(team0) ? await _withoutBlocked(cp, team0) : team0;
    if (childish && team === null) return { error: 'unknown-audience' };   // could not establish — never a wide fallback
    if (childish && (!team || !team.length)) return { error: 'no-one-cleared' };
    const pubs = Array.isArray(team) ? team.filter(Boolean) : [];
    // always seal to the church key (the owner can always triage) + ourselves; plus the audience above.
    const recips = [...new Set([cp, pub, ...pubs].filter(Boolean))];
    // ONE SITUATION IS ONE REQUEST. Verity needed a lift to the hospital and someone to do her shop; the form
    // held a single kind, so tapping Rides then Errands kept only Errands and she sent two requests for one
    // afternoon. The care team triaged them as two people in need.
    //
    // `types` is the truth. `type` stays, and stays FIRST, because it is what every existing reader keys off —
    // the row label, the icon, the need the care team opens — including builds already on phones that have
    // never heard of `types`. Dropping it would show an older app "other" for a request whose note it can read.
    const types = (Array.isArray(fields.types) ? fields.types : [fields.type])
      .map(t => String(t || '').trim()).filter(Boolean);
    const uniq = [...new Set(types)];
    const body = {
      v: 1, type: uniq[0] || 'other', types: uniq.length ? uniq : ['other'],
      forSelf: fields.forSelf !== false, forName: String(fields.forName || '').trim(),
      when: String(fields.when || '').trim(), urgency: String(fields.urgency || '').trim(),
      note: String(fields.note || '').trim(), by: pub, at: Math.floor(Date.now() / 1000),
    };
    const keyBytes = crypto.getRandomValues(new Uint8Array(32));
    const keyHex = _hex(keyBytes);
    let enc; try { enc = nip44e(JSON.stringify(body), keyBytes); } catch (e) { return null; }
    const keys = {};
    for (const p of recips) { try { keys[p] = nip44e(keyHex, nip44ck(sk, p)); } catch (e) {} }
    // THE ID SAYS WHOSE REQUEST THIS IS. Addressable events are per (author, kind, d-tag), so two members can
    // both hold a copy at one id and every reader has to choose between them — they choose newest-wins. That
    // let a member publish a newer copy at somebody else's request id, become "the asker" in the steward's
    // triage list, and redirect the reply away from the person who actually asked. Guarding it with a map of
    // who-claimed-what only worked on the door that map was checked at; import and relay-to-relay sync store
    // events without passing it.
    //
    // So make the id prove its own owner, the way `group:` and `roster:` ids already do
    // (`ID_OWNER_RE = /^([0-9a-f]{8,64})-/` in scripts/gateway.mjs). `<asker>-<random>` can be checked by
    // anyone, at any door, on any relay, after any restart, with nothing remembered — a forged request stops
    // being something to catch and becomes something you cannot construct.
    //
    // No new disclosure: the event is SIGNED by the asker, so their key was always on it.
    // There is no fallback: the relay REFUSES an id that names nobody, and answers with "please update the
    // app to ask for help" so a member on an older build is told what to do rather than to check their wifi.
    // The fallback existed briefly and had to go — it was consulted at only one of the four doors into the
    // relay, which preserved the exact bypass this id is here to close.
    //
    // ⚠ THE TAIL IS THE CALLER'S, AND THAT IS THE WHOLE OF THIS FIX. It used to be minted here, fresh, on
    // every call — so a Send the relay TOOK but did not acknowledge in time (the app says "couldn't send")
    // became a SECOND REQUEST when the family tapped Send again. Measured against a live gateway
    // 2026-09-16: two taps, two d-tags, and a care team looking at two families' worth of need where there
    // was one. `fillCareSlot` under identical staging stored ONE, because its id is derived from something
    // stable — every other writer in this file keys off something stable and this one did not.
    //
    // The sheet mints one draft tail when it OPENS and keeps it until the ask is confirmed or the sheet is
    // deliberately closed (see AskForHelpForm in app/screens-today.jsx), so a retry writes to the SAME
    // addressable id and REPLACES: two writes at one id leave one document. Closing and reopening mints a
    // new tail, so a family who genuinely needs to ask twice still can, even with identical words.
    //
    // SHAPE UNCHANGED, so nothing already on a relay is affected: 16 hex characters after the asker's
    // 16-character prefix, exactly as before. `carereqIdOk` in scripts/gateway.mjs only ever reads the part
    // BEFORE the first `-` (ID_OWNER_RE = /^([0-9a-f]{8,64})-/) and leaves the tail unconstrained, so this
    // changes only how the tail is CHOSEN. Anything that is not plain lowercase hex of the right length is
    // ignored and a random tail minted, so a caller cannot reshape the id from outside.
    //
    // ⚠ NEVER DERIVE IT FROM WHAT THEY WROTE. The d-tag travels in the CLEAR on the relay even though the
    // body is sealed, so an id hashed from a short note plus a known member key is guessable — it would let
    // a relay operator confirm what somebody asked for help ABOUT. Random, or nothing.
    const draft = String(fields.draftId || '').toLowerCase();
    const id = pub.slice(0, 16) + '-' + (/^[0-9a-f]{8,32}$/.test(draft) ? draft : _hex(crypto.getRandomValues(new Uint8Array(8))));
    // WHICH RULE PICKED THIS AUDIENCE, said out loud. A reply reuses the request's recipient list, which is
    // right for a young person — but for an ordinary adult it froze the care rota as it stood that day, so a
    // care member who joined afterwards could no longer read new replies on a live thread. "Any care member
    // can pick up the thread" is the point of the adult flow. It cannot be inferred: a cleared adult may also
    // sit on the care rota, so "does the audience overlap the rota?" would widen a CHILD's thread to the rota.
    // So the asker says so. A new tag, never a repurposed one — the relay rehydrates all history on update.
    // Requests written before this simply lack the tag and stay narrow, which is the safe direction.
    // The tag carries no more than the relay already knows: it holds the minors list itself, and only the
    // sealed audience is ever served this event.
    const evt = finalizeEvent({ kind: 30078, created_at: body.at, tags: [['d', CAREREQ_D + id], ['t', NET], ['t', 'carereq'], ['church', cp], ['aud', childish ? 'cleared' : 'team']], content: JSON.stringify({ keys, enc }) }, sk);
    // KEEP THE RELAY'S REASON when it is one the member can act on. _publishAny throws with the relay's own
    // message; swallowing it turned "your app is too old" into "check your connection", which sends somebody
    // asking for help off to look at their wifi. Everything else still returns null, so no existing caller
    // changes behaviour.
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) {
      console.warn('[fellowship] care request publish failed', e);
      if (/update the app/i.test(String((e && e.message) || ''))) return { error: 'stale-app' };
      // THE ONE MESSAGE IN THIS PRODUCT WHERE "SENT" MUST NEVER BE SAID OVER A SEND THAT DID NOT HAPPEN. The
      // caller already treats null as not-sent, but "check your connection" is the wrong sentence when the
      // connection is fine and the church simply has no relay we could prove: it sends somebody asking for
      // help to look at their wifi. Its own reason, so the screen can say the true thing and point them at a
      // person instead. (memory: fix-the-control-not-the-label — six controls have toasted success over a
      // send that never happened; this is the reason a seventh is not being added here.)
      if (isNoNetworkRelay(e)) return { error: 'no-network-relay' };
      // NO SIGNAL — every relay was unreachable, nothing left the phone. NOT queued, deliberately (G2, owner
      // 2026-10-27): offline the audience cannot be established (_fetchCareTeam answers null), so the sealed copy
      // would freeze a narrowed or stale audience, and re-sealing later would mean keeping the plaintext on disk.
      // So the answer is plain and the words stay on the sheet.
      if (e && e.unsent && isConnectionFailure(e)) return { error: 'no-signal' };
      // ⚠ THREE ANSWERS, NOT TWO, AND THIS RETURNED `null` FOR ALL OF THEM. `null` is rendered by the sheet
      // as "Couldn't send — check your connection and try again", which is a false sentence over the
      // commonest of the three: `unconfirmed` means nobody answered inside WEDGE_ACK_MS, and the event is
      // signed, on the wire, and often already stored. Saying "it failed, try again" there is what put a
      // second request in front of the care team. `_pubReason` is the classifier ten sibling writers
      // already use (see its CALLERS line); this branch was the last big writer discarding it.
      //
      // ADDITIVE for the ONE caller: AskForHelpForm.submit already reads `ok.error` and renders
      // CARE_SEND_REFUSAL[ok.error], so a reason it knows the words for is an improvement and a reason it
      // does not falls back to the same generic sentence `null` produced. Nothing else calls this.
      return { error: _pubReason(e) };
    }
    // The caller must be able to tell the member the truth about who has this. `narrowed` = we could not
    // establish the team, so only the church leader holds a key to it; teamCount 0 with narrowed false = the
    // church has genuinely named nobody. Either way "Sent to your care team" is not a true sentence.
    // …and WHO it went to, which for a child is not the care team. Saying "Sent to your care team" to a young
    // person is both wrong and unsettling: it names a group of people they did not choose to tell.
    return { id, ...body, teamCount: pubs.length, narrowed: !Array.isArray(team), toChildAudience: childish };
  },
  // Subscribe to care requests. A member receives their OWN (the relay serves the author); the care team gets
  // all. cb(list) with [{ id, from, at, sealed, ...body }] newest-first; entries we can decrypt carry the body.
  // The care team gets ALL requests (they can decrypt — they're on the roster); a member gets only their own.
  // We merge the care team's resolution (carereqstatus:) so a resolved request drops out of the open queue and
  // the asker sees "approved"/"handled". cb(list) newest-first; each carries { status:'open'|'approved'|
  // 'declined'|'handled', needId, sealed, ...body }.
  // Shared: Today opens this twice (the care-team list and the asker's own requests, filtered differently
  // from the SAME stream) — one REQ, both fed. See _shared().
  // `churchNpub` is optional and should be passed by any caller that knows which church it is rendering.
  // AUDIT 2026-07-25: these read `Fellowship.churchPub`, which an effect in <App> sets. React runs CHILD passive
  // effects before the parent's, so on a church switch the Today panels re-subscribed while the global still
  // held the PREVIOUS church — and since their dep had already changed, they never re-ran. The panels then
  // watched the old church for the rest of the session. Passing the church removes the ordering dependency.
  subscribeCareRequests(cb, churchNpub) {
    const cp0 = (churchNpub && toPub(churchNpub)) || window.Fellowship.churchPub; if (!cp0) return () => {};
    return _shared('carereq|' + cp0, (emit) => window.Fellowship._openCareRequests(emit, cp0))(cb);
  },
  _openCareRequests(cb, forChurch) {
    const cp = forChurch || window.Fellowship.churchPub; if (!cp) return () => {};
    const byId = new Map();        // id -> request
    const statusById = new Map();  // id -> { status, needId, _ts }
    const tomb = new Map();        // id -> withdrawal ts — so a lagging relay re-serving the older carereq can't resurrect it
    // THE THREAD, AS FAR AS ATTENTION GOES: reqId -> msgId -> { from, at } for every message this phone can OPEN.
    // Sim item 24, the care-team PHONE's half (the console's was 2249380). A request left this phone's list the
    // moment "Set up help" (or Close) wrote its status, and took its only Message button with it, so a person who
    // kept writing was heard by nobody. Each request is now emitted with `newMessage` — true when it was set up
    // or closed and the ASKER has written since, with no team reply after that — decided by careThreadAttention,
    // the one place that rule lives. Only a message this phone can decrypt counts, exactly as subscribeCareChat
    // shows only those: a stranger's event at somebody's d-tag cannot make a request look unanswered or answered.
    // Stamped by the EVENT's created_at, the same clock the status document carries, so the two compare.
    const chat = new Map();
    const emit = () => { try { cb([...byId.values()].map(r => {
      const s = statusById.get(r.id) || {}; const status = s.status || 'open';
      let askerAt = 0, teamAt = 0;
      for (const m of (chat.get(r.id) || new Map()).values()) { if (m.from === r.from) askerAt = Math.max(askerAt, m.at); else teamAt = Math.max(teamAt, m.at); }
      const att = careThreadAttention({ status, statusTs: s._ts || 0, askerAt, teamAt });
      return { ...r, status, needId: s.needId || '', newMessage: att.returned };
    }).sort((a, b) => (b.at || 0) - (a.at || 0))); } catch (e) {} };
    const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], '#t': ['carereq', 'carereqstatus'], '#church': [cp] }, { kinds: [30078], '#t': ['carechat'], '#church': [cp] }], {
      onevent(e) {
        const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
        if (d.startsWith(CARECHAT_D)) {
          const rest = d.slice(CARECHAT_D.length), at = rest.lastIndexOf(':'); if (at < 1) return;
          const rid = rest.slice(0, at), mid = rest.slice(at + 1);
          let b = null; try { b = _openSealed(JSON.parse(e.content), e.pubkey); } catch (x) {}
          if (!b || !b.text) return;   // undecryptable (non-audience) or empty → not ours to count
          let m = chat.get(rid); if (!m) { m = new Map(); chat.set(rid, m); }
          if (m.has(mid)) return;
          m.set(mid, { from: e.pubkey, at: e.created_at || 0 });
          if (byId.has(rid)) emit();   // a thread whose request has not arrived yet is counted when it does
          return;
        }
        if (d.startsWith(CAREREQSTATUS_D)) {
          const id = d.slice(CAREREQSTATUS_D.length);
          const prev = statusById.get(id); if (prev && prev._ts >= e.created_at) return;
          try { const s = JSON.parse(e.content || '{}'); statusById.set(id, { status: String(s.status || 'handled'), needId: String(s.needId || ''), _ts: e.created_at }); emit(); } catch (e2) {}
          return;
        }
        if (!d.startsWith(CAREREQ_D)) return;
        const id = d.slice(CAREREQ_D.length);
        if (e.tags.some(t => t[0] === 'deleted')) { tomb.set(id, Math.max(tomb.get(id) || 0, e.created_at)); byId.delete(id); emit(); return; }
        if ((tomb.get(id) || 0) >= e.created_at) return;   // withdrawn — never resurrect a copy at/older than the withdrawal
        const prev = byId.get(id); if (prev && prev._ts >= e.created_at) return;
        let body = null, recipients = 0;
        // HOW MANY PEOPLE CAN ACTUALLY OPEN THIS. The envelope names them, so the asker's own app can tell
        // them the truth rather than the intention: a request sealed only to the church key and themselves
        // reached one person, however the screen that sent it was worded. Counted, not assumed.
        try { const o = JSON.parse(e.content); recipients = Object.keys(o.keys || {}).length; const mine = o.keys && o.keys[pub]; if (mine) { const kh = nip44d(mine, nip44ck(sk, e.pubkey)); body = JSON.parse(nip44d(o.enc, _unhex(kh))); } } catch (e2) {}
        byId.set(id, { id, from: e.pubkey, at: (body && body.at) || e.created_at, _ts: e.created_at, sealed: !body, recipients, ...(body || {}) });
        emit();
      },
      oneose() { emit(); },
    });
    return () => { try { sub.close(); } catch {} };
  },
  // Member withdraws their own pending request.
  async cancelCareRequest(id) {
    const cp = window.Fellowship.churchPub;
    if (!sk || !cp || !id) return null;
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', CAREREQ_D + id], ['t', NET], ['t', 'carereq'], ['church', cp], ['deleted', '1']], content: '' }, sk);
    // A WITHDRAWAL THAT LANDED NOWHERE IS NOT A WITHDRAWAL. The request stays open on the care team's screen
    // and the member is told it is gone — so they neither expect help nor ask again. Same shape as the
    // serving reply and the RSVP; found in the 2026-09-04 sweep of every publish whose failure was swallowed.
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { console.warn('[fellowship] cancel request publish failed', e); return null; }
    return evt;
  },
  // ── care-team actions (careAdmin/steward): resolve a request, or approve it INTO a care need ──
  async setCareRequestStatus(reqId, requesterPub, opts) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp || !reqId) return null;
    const o = opts || {};
    const tags = [['d', CAREREQSTATUS_D + reqId], ['t', NET], ['t', 'carereqstatus'], ['church', cp]];
    if (requesterPub) tags.push(['p', requesterPub]);   // so the asker can read their resolution
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content: JSON.stringify({ status: String(o.status || 'handled'), needId: String(o.needId || ''), by: pub, at: Math.floor(Date.now() / 1000) }) }, sk);
    // …and neither is closing somebody's request. The asker reads this doc to learn what happened to them:
    // if it never lands they sit on "your care team will be in touch" for ever, and the team sees the request
    // still open and may work it twice.
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { console.warn('[fellowship] care request status publish failed', e); return null; }
    return evt;
  },
  async declineCareRequest(req) {
    if (!req || !req.id) return null;
    return window.Fellowship.setCareRequestStatus(req.id, req.from, { status: 'declined' });
  },
  // Approve a request INTO a care need. fields: { dates:[iso…], notes }. The identifying half (who it's for +
  // notes) is sealed with the church care key — requires this device to hold it (a care-admin does).
  async approveCareRequest(req, fields) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp || !req) return null;
    if (!_carekeys[cp]) throw new Error('This church’s care key hasn’t reached this device yet — open the church once so it syncs, then approve.');
    const f = fields || {};
    const dates = [...new Set((Array.isArray(f.dates) ? f.dates : []).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)))].sort();
    const who = req.forSelf ? (((profiles[req.from] || {}).name) || 'A member') : (req.forName || 'A member');
    const enc = _careSeal(cp, { displayLabel: who, recipient: req.forSelf ? req.from : '', notes: String(f.notes != null ? f.notes : (req.note || '')).trim(), dietary: [] });
    if (!enc) throw new Error('Couldn’t seal the need — care key missing.');
    const id = 'care' + _hex(crypto.getRandomValues(new Uint8Array(6)));
    const body = { id, type: req.type || 'other', dates, startDate: dates[0] || '', endDate: dates[dates.length - 1] || '', meals: (req.type === 'meals' ? ['dinner'] : []), dayMeals: {}, enc };
    const tags = [['d', CARE_D + id], ['t', NET], ['church', cp], ['enc', 'care1']];
    const recip = req.forSelf ? req.from : '';
    if (recip) { try { const secret = _hex(crypto.getRandomValues(new Uint8Array(32))); const skipTo = nip44e(JSON.stringify({ s: secret }), nip44ck(sk, recip)); if (skipTo) { body.skipEnc = skipTo; for (const day of dates) { const tokDay = await _sha256hex(new TextEncoder().encode(secret + ':' + day)); tags.push(['skiphash', day, await _sha256hex(new TextEncoder().encode(tokDay))]); } } } catch (e) { console.warn('[fellowship] skip token failed', e); } }
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content: JSON.stringify(body) }, sk);
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { console.warn('[fellowship] approve→need publish failed', e); return null; }
    const st = await window.Fellowship.setCareRequestStatus(req.id, req.from, { status: 'approved', needId: id });
    return { id, stillOpen: !st };
  },
  // MAY THIS PERSON OPEN A PUBLIC NEED? One rule, asked at two doors — the engine below, and the sheet that
  // fronts it. The sheet used to restate it as `!ctx.safeguard.isMinor`, and that is not the same question:
  // `isMinor` has no cache, defaults to false, and its subscription waits on a 1.2s timer plus a relay
  // round-trip, while the `openedBy` setting beside it is restored from localStorage instantly. So on every
  // cold start there was a window in which a CHILD was shown "Everyone at your church will see this" over a
  // button reading "Open this need". Nothing leaked — this engine and the relay both refuse — but a child
  // working up to a disclosure was told, on the one screen where it matters, that the congregation would
  // read it. Asking here instead means the screen cannot drift from the rule again.
  //
  // Returns '' when a need may be opened, or the reason it may not — see _careNeedRefusal at module scope.
  // What the sheet asks before it promises anything. Starts from the same guard, so there is no second copy.
  // What a screen asks before it shows a child a room the church marked adults-only. The relay withholds a
  // group's MESSAGES from a minor, but not the group DEFINITION — so the names are the client's to hide.
  async assumeMinor(churchNpub) {
    const cp = toPub(churchNpub) || window.Fellowship.churchPub;
    try { return await _assumeMinor(cp); } catch (e) { return true; }
  },
  // 'marked' | 'unmarked' | 'unknown' -- see _minorStanding. A failure is 'unknown', never an answer.
  async minorStanding(churchNpub) {
    const cp = toPub(churchNpub);
    if (!cp) return 'unknown';
    try { return await _minorStanding(cp); } catch (e) { return 'unknown'; }
  },
  async canOpenCareNeed() {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch (e) {} }
    if (!sk || !cp) return false;
    try { return (await _careNeedRefusal(cp)) === ''; } catch (e) { return false; }
  },
  // ── a member opens a need themselves, when the church has said they may ──────────────────────────────
  // The church setting is `openedBy: 'member'`. Everything behind this was already built — the relay accepts
  // a non-minor member's care: write when the church allows it, and the care key reaches every member for
  // exactly this purpose ("so every member can open a need and volunteer", stew-dashboard) — but no control
  // ever called it, so choosing "member" changed nothing anybody could see. SWEEP DEFECT 1.
  //
  // A NEED IS PUBLIC AND A REQUEST IS NOT. That is the whole difference from publishCareRequest above, and
  // it is why the safeguarding test here is the same one, read the same way, and NEVER the screen's opinion:
  // a screen is not a boundary. A child must never open a need — the relay says so too ("children never open
  // needs") — and "we have not heard whether they are a child" is not "adult". Both refuse, and the caller
  // falls back to sending a private request, which is the behaviour that already existed.
  //
  // The id carries no owner prefix on purpose. `idOwnerOk` reads `<hex>-` as "this church owns it", so an
  // asker-prefixed id — the shape carereq: uses — would be refused here, where the author is a member and
  // the named church is the church. Same mint as the care team's, so both routes produce one kind of need.
  async publishCareNeed(fields) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch (e) {} }
    if (!sk || !cp || !fields) return null;
    const refusal = await _careNeedRefusal(cp);
    if (refusal) return { error: refusal };
    if (!_carekeys[cp]) return { error: 'no-care-key' };
    const types = (Array.isArray(fields.types) ? fields.types : [fields.type]).map(t => String(t || '').trim()).filter(Boolean);
    const uniq = [...new Set(types)];
    const type = uniq[0] || 'other';
    const forSelf = fields.forSelf !== false;
    const who = forSelf ? (((profiles[pub] || {}).name) || 'A member') : (String(fields.forName || '').trim() || 'A member');
    const dates = [...new Set((Array.isArray(fields.dates) ? fields.dates : []).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)))].sort();
    if (!dates.length) return { error: 'no-dates' };
    // ASK AND KEEP MUST AGREE. The sheet reveals "Which meals?" and "Anything they can't eat?" whenever
    // Meals is among the kinds picked (screens-today.jsx), but this kept them only when `type` — which is
    // uniq[0], the kind tapped FIRST — was 'meals'. So tapping Rides then Meals silently discarded a
    // declared nut allergy while the member watched themselves enter it. Measured against the shipped
    // bundle, 2026-08-29. One situation is one need, so the presence of the kind is what decides.
    const wantsMeals = uniq.includes('meals');
    const meals = wantsMeals
      ? ((Array.isArray(fields.meals) && fields.meals.length) ? fields.meals.filter(Boolean) : ['dinner'])
      : [];
    const enc = _careSeal(cp, {
      displayLabel: who,
      recipient: forSelf ? pub : '',
      notes: String(fields.note != null ? fields.note : '').trim(),
      dietary: wantsMeals && Array.isArray(fields.dietary) ? fields.dietary.filter(Boolean) : [],
    });
    if (!enc) return { error: 'no-care-key' };
    const id = 'care' + _hex(crypto.getRandomValues(new Uint8Array(6)));
    const body = { id, type, types: uniq.length ? uniq : [type], dates, startDate: dates[0] || '', endDate: dates[dates.length - 1] || '', meals, dayMeals: {}, enc, by: pub, openedByMember: true };
    const tags = [['d', CARE_D + id], ['t', NET], ['church', cp], ['enc', 'care1']];
    if (forSelf) { try { const secret = _hex(crypto.getRandomValues(new Uint8Array(32))); const skipTo = nip44e(JSON.stringify({ s: secret }), nip44ck(sk, pub)); if (skipTo) { body.skipEnc = skipTo; for (const day of dates) { const tokDay = await _sha256hex(new TextEncoder().encode(secret + ':' + day)); tags.push(['skiphash', day, await _sha256hex(new TextEncoder().encode(tokDay))]); } } } catch (e) { console.warn('[fellowship] skip token failed', e); } }
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content: JSON.stringify(body) }, sk);
    // ⚠ A NEED IS PUBLIC, SO "WE COULD NOT CONFIRM IT" MUST NOT READ AS "IT DID NOT HAPPEN". This returned
    // `null` for every failure, and the sheet falls back to a PRIVATE care request on a falsy answer — so a
    // publish the relay took but did not acknowledge in time gave one tap a PUBLIC need on the relay AND a
    // private request AND a success toast. The family asked once, privately, and got a public notice too.
    // Measured 2026-09-16. That is a privacy failure, not untidiness.
    //
    // Same three answers as every other writer, through the same `_pubReason` (see its CALLERS line). The
    // caller falls through to the private request only on the two SETTLED answers — `refused` (a box read
    // it and said no) and `not-sent` (nothing left the device) — and never on `unconfirmed`.
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) { console.warn('[fellowship] member need publish failed', e); return { error: _pubReason(e) }; }
    return { id, need: true };
  },
  // The person a need is FOR closes it themselves ("I'm sorted, thanks"). Dignity: someone who asked for help
  // shouldn't have to wait for a steward to stop the church organising around them. The relay's care: gate
  // means this only lands when the church allows member-opened needs OR they're a steward/care-admin; when it
  // can't, the caller falls back to telling them to ask the care team. Only ever for a need about THEM.
  async closeMyCareNeed(need) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp || !need || !need.id) return false;
    if ((need.recipient || '').toLowerCase() !== (pub || '').toLowerCase()) return false;   // only your own
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', CARE_D + need.id], ['t', NET], ['church', cp], ['deleted', '1']], content: '' }, sk);
    // ⚠ WHICH FAILURE IT WAS DECIDES WHAT THE SCREEN MAY SAY, and this returned a bare `false` for all of
    // them. The button's one message — "your church keeps that with the care team, message them and they'll
    // close it" — is only true for a REFUSAL (the relay's care: gate, when the church does not allow members
    // to close their own needs). Said over a close nobody had acknowledged, it sends somebody who has just
    // told the church they are sorted to go and ask the care team to do a thing already done.
    // `{ ok, reason }` now. Fixed d-tag (`care:<need.id>` + deleted), so pressing again is safe.
    // The `!!r || true` it replaces was always `true` — _publishAny resolves `true` or throws.
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) { return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  // ── shared care-team↔asker thread for a request (the "Message" action). Sealed to the care team + the asker
  // (+ the church + ourselves), so any care member can join in and the asker can reply. ──
  async sendCareChat(reqId, requesterPub, text, opts) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    const body = String(text || '').trim();
    const reaction = opts && opts.reaction ? String(opts.reaction) : '';
    const replyTo = opts && opts.replyTo ? String(opts.replyTo) : '';
    if (!sk || !cp || !reqId || (!body && !reaction)) return null;
    // See _fetchCareThreadAudience. NO FALLBACK TO THE CARE TEAM: falling back is the bug this replaces, and
    // a silent wide seal on a child's thread is worse than a send that visibly fails.
    const audience = await _fetchCareThreadAudience(cp, reqId, requesterPub);
    if (!audience) return null;
    // An ADULT's thread also reaches whoever is on the care rota NOW, so somebody who joined the team after
    // the request was opened can still pick it up. A young person's does not, and must not: their audience is
    // the adults the church cleared, and widening it to the rota is the whole defect this file was written
    // for. Only the request's own `aud` tag may authorise the widening.
    const extra = audience.team ? ((await _fetchCareTeam(cp)) || []) : [];
    // The request's own recipients may include someone the church has since BLOCKED — never wrap them a reply.
    const toPubs = await _withoutBlocked(cp, [...audience.pubs, ...extra]);
    const msgId = _hex(crypto.getRandomValues(new Uint8Array(6)));
    const tags = [['d', CARECHAT_D + reqId + ':' + msgId], ['t', NET], ['t', 'carechat'], ['church', cp]];
    if (requesterPub) tags.push(['p', requesterPub]);
    const tmpl = _monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content: '' });
    const payload = { by: pub, at: tmpl.created_at };
    if (body) payload.text = body;
    if (reaction) payload.reaction = reaction;
    if (replyTo) payload.replyTo = replyTo;
    const sealed = _sealToPubs([...toPubs, cp, pub], payload);
    if (!sealed) return null;
    const evt = finalizeEvent({ ...tmpl, content: JSON.stringify(sealed) }, sk);
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { return null; }
    return { id: msgId };
  },
  subscribeCareChat(reqId, cb) {
    const cp = window.Fellowship.churchPub; if (!cp || !reqId) return () => {};
    const prefix = CARECHAT_D + reqId + ':';
    const byId = new Map();
    const emit = _coalesce(() => { try { cb([...byId.values()].sort((a, b) => (a.at || 0) - (b.at || 0))); } catch (e) {} });
    const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], '#t': ['carechat'], '#church': [cp] }], {
      onevent(e) {
        const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
        if (!d.startsWith(prefix)) return;
        const id = d.slice(prefix.length);
        if (byId.has(id)) return;
        let body = null; try { body = _openSealed(JSON.parse(e.content), e.pubkey); } catch (e2) {}
        if (!body || (!body.text && !body.reaction)) return;
        const entry = { id, from: e.pubkey, mine: e.pubkey === pub, at: body.at || e.created_at };
        if (body.text) entry.text = String(body.text);
        if (body.reaction) entry.reaction = String(body.reaction);
        if (body.replyTo) entry.replyTo = String(body.replyTo);
        byId.set(id, entry);
        emit();
      },
      oneose() { emit(); },
    });
    return () => { emit.cancel(); try { sub.close(); } catch {} };   // cancel the queued emit: it would otherwise fire a tick after teardown
  },
  async fillCareSlot(careId, iso, note, meal) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp || !careId || !iso) return null;
    // A MARKED CHILD DOES NOT SIGN UP TO HELP WITH SOMEBODY ELSE'S NEED (owner, 2026-10-02; sim A2 #8). The screen
    // no longer offers it; this is the backstop for a build that does. Fails OPEN: only a CONFIRMED answer for THIS
    // member in THIS church refuses (_sgMine is null for anyone else and on a cold start). clearCareSlot is left
    // alone on purpose - a child who holds a slot must always be able to stand down. There is no relay half yet
    // (an owner decision), so a modified build can still write one straight at the relay.
    const _me = _sgMine(cp);
    if (_me && _me.isMinor) return { ok: false, reason: 'minor' };
    // PER-MEAL SLOTS (owner 2026-10-16). A meals need splits each day into its meals; the meal rides in the
    // d-tag so Lunch and Dinner are two distinct replaceable docs that never overwrite each other. ADDITIVE:
    // an empty meal is the legacy whole-day slot, so every slot written before this keeps meaning "the day".
    const _meal = String(meal || '').trim();
    const _slotD = CARESLOT_D + careId + ':' + iso + (_meal ? ':' + _meal : '');
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', _slotD], ['t', NET], ['church', cp]], content: JSON.stringify({ careId, isoDate: iso, meal: _meal, note: String(note || '').trim() }) }), sk);
    // SIGNING UP TO BRING A MEAL IS A PROMISE TO A FAMILY. If it lands nowhere the slot still reads empty to
    // everyone else — worst case nobody comes, and the one person who thought they had it never finds out.
    //
    // …AND "NOBODY ANSWERED" IS NOT "IT DID NOT GO". `return null` collapsed three different outcomes into
    // one, and the screen then said "you're NOT signed up" over a sign-up that had very probably landed —
    // which sends a second cook to the same Tuesday, or makes the first one withdraw. The d-tag is fixed
    // (`careslot:<careId>:<iso>`), so pressing the button again REPLACES the same document and can never
    // double anything: the honest sentence is safe to act on. Same `{ ok, reason }` as setEventRsvp.
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) { console.warn('[fellowship] care slot publish failed', e); return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  async clearCareSlot(careId, iso, meal) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp || !careId || !iso) return null;
    const _meal = String(meal || '').trim();
    const _slotD = CARESLOT_D + careId + ':' + iso + (_meal ? ':' + _meal : '');
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', _slotD], ['t', NET], ['church', cp], ['deleted', '1']], content: '' }), sk);
    // …and standing DOWN from one matters just as much: a person who believes they withdrew, and did not, is
    // still the only name against that day. Same three outcomes, same fixed d-tag, so the same safe retry.
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) { console.warn('[fellowship] clear care slot publish failed', e); return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  // SAFETY CHECK — subscribe to the church's active emergency roll-call. cb(check) with the newest OPEN check
  // {id, message, by, at}, or cb(null) when there's none / it was closed. The relay only serves it to
  // authenticated members (roster-gated), so an outsider never learns the church declared an emergency.
  // Shared: Today renders the safety check in two places — one REQ, both fed. See _shared().
  subscribeSafetyCheck(cb, churchNpub) {   // see subscribeCareRequests: pass the church, don't rely on the global
    const cp0 = (churchNpub && toPub(churchNpub)) || window.Fellowship.churchPub; if (!cp0) return () => {};
    return _shared('safety|' + cp0, (emit) => window.Fellowship._openSafetyCheck(emit, cp0))(cb);
  },
  _openSafetyCheck(cb, forChurch) {
    const cp = forChurch || window.Fellowship.churchPub; if (!cp) return () => {};
    let best = null;
    const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], '#d': [SAFETY_D + cp] }], {
      onevent(e) {
        try {
          const o = JSON.parse(e.content || '{}');
          if (best && e.created_at < best.createdAt) return;                 // keep the newest check only
          // SECURITY: the creator we encrypt our response to is the event's SIGNER (e.pubkey) — which the relay's
          // accept() already proved is the church / a steward / a care-admin — NEVER a self-declared content field
          // (a spoofed `by` would redirect every member's safe/in-danger status to an attacker's key).
          // `audience` MUST travel to the caller: markSafe seals the reply to the readers the steward chose, and
          // it reads that off this object. It was omitted here when the setting shipped, so every reply fell
          // back to 'stewards' and the steward's "care team only" choice was silently ignored — the same shape
          // of bug as the guardians map: the value is computed, and never reaches its consumer. 2026-08-05.
          best = { id: o.id || e.id, message: String(o.message || ''), by: e.pubkey, at: o.at || e.created_at, audience: o.audience === 'care' ? 'care' : 'stewards', open: o.open !== false, createdAt: e.created_at };
          cb(best.open ? { id: best.id, message: best.message, by: best.by, at: best.at, audience: best.audience } : null);
        } catch {}
      },
    });
    return () => { try { sub.close(); } catch {} };
  },
  // mark yourself SAFE or NEEDING HELP for `check`. The response body is NIP-44-encrypted to the check's
  // CREATOR (check.by) — only they can read who's safe / in danger; not the relay, not other members.
  async markSafe(check, status, note) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp || !check || !check.by) return { ok: false, narrowed: false, reason: 'not-sent' };
    const body = JSON.stringify({ status: status === 'help' ? 'help' : 'safe', note: String(note || '').trim().slice(0, 240), at: Math.floor(Date.now() / 1000), checkId: check.id });
    // Seal to EVERY reader the steward chose, plus the church key — always. NIP-44 is one-to-one, so a
    // multi-reader doc carries one ciphertext per recipient, keyed by their pubkey. v1 (a bare string sealed to
    // check.by alone) is still written for nobody, but is still READ by the console, so checks already running
    // when this shipped keep working.
    //
    // The church key is unconditional: a reply that only one volunteer's phone can open is a reply that
    // disappears with that phone, and this is the feature where that phone is most likely to be lost.
    const aud = (check.audience === 'care') ? 'care' : 'stewards';
    // Resolve the audience the steward chose, keeping "could not read it" separate from "this church has
    // nobody on that team". The old code wrapped both in one swallowing catch, so a failure sealed the reply
    // to the church key and the initiator and still reported delivery. The stewards branch did not even
    // throw: _churchRoster.get() is simply undefined until the stewards document arrives.
    let group = null;
    try {
      if (aud === 'care') group = await _fetchCareTeam(cp);   // null on a failed read, [] if there is no team
      else { const st = _churchRoster.get(cp); group = st ? [...st] : null; }   // undefined = not arrived yet
    } catch (e) { group = null; }
    // One retry for the stewards case: that roster arrives on a live subscription, so "not yet" is usually
    // a race with the boot rather than a real failure, and re-reading it a beat later fixes the common case
    // instead of merely reporting it.
    if (group === null && aud !== 'care') {
      await new Promise(r => setTimeout(r, 1200));
      try { const st = _churchRoster.get(cp); group = st ? [...st] : null; } catch (e) {}
    }
    const picked = _safeReaders(cp, check.by, group);
    let readers = picked.readers;
    const to = {};
    for (const r of readers) { try { to[r] = _dmEncrypt(sk, r, body); } catch (e) {} }
    if (!Object.keys(to).length) return { ok: false, narrowed: false, reason: 'no-readers' };
    const ct = JSON.stringify({ v: 2, to });
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', SAFE_D + cp], ['t', NET], ['church', cp], ['p', check.by]], content: ct }, sk);
    // Return TRUE only on a real relay ACK. The member's "you're safe" confirmation must reflect DELIVERY —
    // a false "help is coming" when the send actually failed (offline / dead relay, the target environment) is
    // the worst failure this feature can have. Promise.any resolves iff ≥1 relay accepted the event.
    // Truthy on delivery, as before — but 'narrow' rather than true when we could not resolve the audience
    // the check promised. Truthy keeps every existing caller working; the extra state lets the screen tell
    // the member their reply reached their church leader and not yet the team it was addressed to, which
    // is the difference between a degraded send and the silent one this replaces.
    // ⚠ FOUR ANSWERS, AND THE RETURN SHAPE CHANGED — READ THIS BEFORE ADDING A CALLER.
    // This used to answer `false | true | 'narrow'`, and every failure was the same `false`. A safety
    // roll-call is the worst screen in the app to be wrong on: `_publishAny` throws when a relay REFUSED and
    // when NOBODY ANSWERED inside WEDGE_ACK_MS, so a member who tapped "I need help" over a slow relay was
    // told "Couldn't send — try again" while their church already had it. The same defect as the check-in
    // writers (device finding F1); this is the safety surface getting the same treatment.
    //
    // ⚠ IT IS AN OBJECT, NOT A TRUTHY STRING, AND THAT IS DELIBERATE. Both callers branch on `if (ok)`, so
    // ANY truthy failure value — an object OR a string like 'unconfirmed' — makes a failure take the SUCCESS
    // arm: safetyAck fires and the member is recorded as having answered when nothing was confirmed. That is
    // strictly worse than the bug being fixed. An object forces every caller to be updated, and
    // scripts/a-safety-reply-tells-the-truth.test.mjs fails if a caller truth-tests it instead.
    // CALLERS (rule 2, complete): app/screens-today.jsx — SafetyDock.respond and SafetyBanner.respond.
    // (⚠ this said `SafetyCard`, which does not exist in this codebase — grep returned only the comment
    //  itself. Second time in three commits that a shipped rule-2 list named a function nobody can
    //  grep; a list that cannot be checked is not a list. Corrected 2026-09-15.) Nothing
    // in src/steward.src.js calls this; the console only READS safety replies.
    try { await _publishAny(publishSetFor(cp), evt); return { ok: true, narrowed: !!picked.narrowed, reason: '' }; }
    catch (e) { console.warn('[fellowship] markSafe publish failed', e); return { ok: false, narrowed: false, reason: _pubReason(e) }; }
  },
  // the RECIPIENT marks a day they don't need help (relay rejects this from anyone but the recipient).
  // H3: "I don't need help that day" is RECIPIENT-ONLY, and the relay enforces it — but it can no longer
  // see who the recipient is, because that field is now sealed. So the need carries an opaque
  // sha256(token) tag, and the token itself is encrypted to the recipient ALONE (not under the church-wide
  // care key). Presenting the token proves you are the recipient without telling the relay who that is.
  // `skipEnc` comes from the need (subscribeCareNeeds carries it through as _skipEnc).
  async markCareSkip(careId, iso, reason, skipEnc, needAuthor) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp || !careId || !iso) return null;
    const tags = [['d', CARESKIP_D + careId + ':' + iso], ['t', NET], ['church', cp]];
    let signingKey = sk;
    if (skipEnc) { try {
      const authorPub = needAuthor || cp;
      const o = JSON.parse(nip44d(skipEnc, nip44ck(sk, authorPub)));
      if (o && o.s) {
        tags.push(['skiptok', await _sha256hex(new TextEncoder().encode(o.s + ':' + iso))]);
        signingKey = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('careskip-signer:' + o.s + ':' + iso)));
      }
      else if (o && o.tok) tags.push(['skiptok', String(o.tok)]);
    } catch (e) {} }
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content: JSON.stringify({ careId, isoDate: iso, reason: String(reason || '').trim() }) }), signingKey);
    try { await _publishBounded(publishSetFor(cp), evt); evt._delivered = true; }
    catch (e) { console.warn('[fellowship] care skip publish failed', e); evt._delivered = false; }
    return evt;
  },
  async clearCareSkip(careId, iso, skipEnc, needAuthor) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp || !careId || !iso) return null;
    const tags = [['d', CARESKIP_D + careId + ':' + iso], ['t', NET], ['church', cp], ['deleted', '1']];
    let signingKey = sk;
    if (skipEnc) { try {
      const authorPub = needAuthor || cp;
      const o = JSON.parse(nip44d(skipEnc, nip44ck(sk, authorPub)));
      if (o && o.s) {
        tags.push(['skiptok', await _sha256hex(new TextEncoder().encode(o.s + ':' + iso))]);
        signingKey = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('careskip-signer:' + o.s + ':' + iso)));
      }
      else if (o && o.tok) tags.push(['skiptok', String(o.tok)]);
    } catch (e) {} }
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content: '' }), signingKey);
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) { console.warn('[fellowship] clear care skip publish failed', e); return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  // ── "I'm here to help" availability — a member signals they're willing to help, so people who need
  // something are encouraged to ask. One replaceable doc per member per church (keyed by the member's own
  // pubkey), church-readable. Minors are excluded at the relay (being listed would invite contact).
  subscribeCareAvail(churchNpub, cb) {
    const pubk = toPub(churchNpub);
    if (!pubk) { cb([]); return () => {}; }
    const dtag = CAREAVAIL_D + pubk;
    const byPub = new Map();
    let eosed = false;   // sticky: don't blank on a transient empty before EOSE
    const emit = () => { const v = [...byPub.values()]; if (!eosed && !v.length) return; cb(v); };
    return _onChurchDocs(pubk, {
      onevent(e, d) {
        if (d !== dtag) return;
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { byPub.delete(e.pubkey); emit(); return; }
        try {
          // _openChurchDoc, not JSON.parse: this document is sealed under the church name key now, and
          // cleartext ones written before that still open (it tries plain JSON first). null means it is
          // sealed with a key we do not hold yet — LEAVE the person as they are rather than deleting them,
          // and let the name-key replay re-deliver this event once the key lands.
          const o = _openChurchDoc(pubk, e.content || '{}');
          if (o === null) return;
          if (!o.available) { byPub.delete(e.pubkey); emit(); return; }
          byPub.set(e.pubkey, { pubkey: e.pubkey, tags: Array.isArray(o.tags) ? o.tags : [], note: String(o.note || '').trim(), dates: (() => { const d = o.dates; const f = String(d && d.from || ''), t = String(d && d.to || ''), re = /^\d{4}-\d{2}-\d{2}$/; return re.test(f) && re.test(t) && f <= t ? { from: f, to: t } : null; })(), ts: e.created_at });
          emit();
        } catch {}
      },
      oneose() { eosed = true; if (byPub.size) emit(); },   // sticky: don't blank the "ready to help" list on a reconnect's empty EOSE
    });
  },
  // publish (or refresh) my availability. tags = short list like ['meals','lifts','visits','prayer','childcare'].
  async setCareAvail(tags, note, dates) {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp) return null;
    if (!(_nameKeys.get(cp) || [])[0]) return { ok: false, reason: 'no-key' };
    const clean = Array.isArray(tags) ? tags.map(t => String(t || '').trim()).filter(Boolean).slice(0, 8) : [];
    // "when I'm free": written ONLY when it is a real window (both ends YYYY-MM-DD, from <= to); otherwise the doc is exactly what it always was
    const availDates = (() => { const f = String(dates && dates.from || ''), t = String(dates && dates.to || ''), re = /^\d{4}-\d{2}-\d{2}$/; return re.test(f) && re.test(t) && f <= t ? { from: f, to: t } : null; })();
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', CAREAVAIL_D + cp], ['t', NET], ['church', cp]], content: _sealChurchDocMember(cp, Object.assign({ available: true, tags: clean, note: String(note || '').trim().slice(0, 240) }, availDates ? { dates: availDates } : {})) }), sk);
    // A SEND THAT LANDED NOWHERE IS NOT A LISTING. The same shape batch 7 fixed for the serving reply, the
    // RSVP and leaving a church — this pair was not in the plan's list, so batch 15's screen fix ("Couldn't
    // list you") could never fire: the engine handed back the event whatever happened. Found by the
    // pre-merge audit, 2026-09-04.
    // …AND NOR IS AN UNANSWERED ONE A FAILURE. 2026-09-16: `null` meant all three at once, so "Couldn't list
    // you — the church hasn't been told" was said over a listing that had very probably landed. The member
    // then either gives up on offering, or offers again out of band to a church that already has them.
    // Fixed d-tag (`careavail:<churchPub>`), so saving again replaces the same document.
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) { console.warn('[fellowship] care avail publish failed', e); return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  async clearCareAvail() {
    const cp = window.Fellowship.churchPub;
    if (!sk) { try { await window.Fellowship.ready; } catch {} }
    if (!sk || !cp) return null;
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', CAREAVAIL_D + cp], ['t', NET], ['church', cp], ['deleted', '1']], content: '' }), sk);
    // …and coming OFF the list must not be claimed either: a member who thinks they withdrew, and did not,
    // is still being counted on. Same three outcomes, same fixed d-tag, so the same safe retry.
    try { await _publishAny(publishSetFor(cp), evt); }
    catch (e) { return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  // events posted by a GROUP'S leaders (members the church empowered) — authored by the member, scoped to
  // a group. Client-verified (M2): we only show events from the church, a current roster steward, or an
  // empowered leader of that group (per the trusted group def). onEvents([{ id, ...fields, byMember }]).
  subscribeGroupEvents(churchNpub, groupIds, onEvents) {
    const cp = toPub(churchNpub); const groups = (groupIds || []).filter(Boolean);
    if (!cp || !groups.length) { onEvents([]); return () => {}; }
    const byId = new Map();
    const versions = new Map();   // eventId -> Map(author -> their copy); see src/church-doc-store.src.js
    // A GROUP EVENT HAS MORE AUTHORS THAN ANYTHING ELSE HERE — the church, any delegated steward, and
    // empowered members of the group itself, who publish from their own phones (see addGroupEvent below).
    // So two people writing up the same Friday meeting is likelier than for a rota, and it behaved worse:
    // there was no timestamp comparison at all, so an OLDER copy replayed on a reconnect overwrote a newer
    // one, and a delete keyed on the id alone blanked the meeting for the whole group. The church calendar
    // (store-backed since d6e9a5c) kept its copy — so one screen said the meeting was on and another said
    // it was gone, in the same app.
    const _gidOf = (e) => (e.tags.find(t => t[0] === 't' && t[1] !== NET) || [])[1];
    // JUDGE EACH COPY BY ITS OWN GROUP, NOT BY WHICHEVER ONE HAPPENED TO ARRIVE. The first version built this
    // predicate per incoming event and closed over THAT event's group tag, then used it to judge every other
    // copy in the map — so with copies carrying different group tags, arrival order could pick different
    // winners on different phones, which is the one guarantee this store exists to give.
    const _evTrust = (rec) => _groupEventTrusted(cp, rec && rec._gid, rec && rec._by);
    let eosed = false;   // sticky: hold last-known until EOSE
    const emit = () => { const v = [...byId.values()].filter(x => _groupEventTrusted(cp, x._gid, x._by)).sort((a, b) => (a.date || '').localeCompare(b.date || '')); if (!eosed && !v.length) return; onEvents(v); };
    // RE-CHOOSE, DO NOT MERELY RE-FILTER. Every hub-backed reader learned this one commit ago and this
    // standalone subscription did not: filtering at emit drops a revoked steward's winning copy and leaves
    // the church's copy unpromoted in the store, so the meeting blanks for the whole group — the very bug
    // de6e05a was written to fix, alive here. It also strands events absorbed before the roster arrived.
    const onTrust = () => { _reduceAll(versions, byId, _evTrust); emit(); };
    window.addEventListener('trinity-church-trust', onTrust);
    const sub = pool.subscribeMany(groupReadRelays(cp), [{ kinds: [30078], '#t': groups }], {
      onevent(e) {
        const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
        if (!d.startsWith('trinityone/event:')) return;
        const gid = (e.tags.find(t => t[0] === 't' && groups.includes(t[1])) || [])[1] || '';
        const id = d.slice('trinityone/event:'.length);
        // AUDIT-2026-07-24 (group events): A tombstone is only honoured from an author who could have written the doc in the first place. kind-30078 is per-author, so a stranger's delete never replaces the original on the relay — but keying purely on the d-tag meant honouring it here HID the real one from this member, and the blanked list was then persisted to localStorage. Fixed for care needs in b15c146; same everywhere.
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { if (_groupEventTrusted(cp, _gidOf(e), e.pubkey)) { _forgetById(versions, byId, id, e.pubkey, e.created_at, _evTrust, { churchPub: cp, targets: _tombstoneTargets(e) }); emit(); } return; }
        try { const c = JSON.parse(e.content); _absorbById(versions, byId, id, { id, date: c.date, time: c.time, title: c.title, where: c.where, blurb: c.blurb, accent: c.accent, image: c.image || '', imgPos: (c.imgPos && typeof c.imgPos === 'object') ? c.imgPos : null, imgZoom: (typeof c.imgZoom === 'number' && c.imgZoom > 1) ? c.imgZoom : 1, groupId: c.groupId || '', exceptions: _evExceptions(c.exceptions), noRsvp: !!c.noRsvp, until: c.until || '', byMember: e.pubkey !== cp, ts: e.created_at, _by: e.pubkey, _gid: gid }, _evTrust); emit(); } catch {}
      },
      oneose() { eosed = true; if (byId.size) emit(); },   // sticky: don't blank cards on a reconnect's EOSE-before-events; genuine removals come via the delete path
    });
    return () => { window.removeEventListener('trinity-church-trust', onTrust); try { sub.close(); } catch {} };
  },
  // MAY I ADD AN EVENT TO THIS GROUP? Asked by the UI so the button appears exactly where the write would be
  // accepted. Deliberately one function rather than a rule re-typed in a screen: a chat room offering a button
  // the relay will refuse is worse than no button, because the member writes the whole thing before finding out.
  //
  // It answers the AUTHORITY question only. The relay additionally refuses a minor outright, and — in a
  // child-safe group — anyone not on the church's cleared-adults list. Those lists are church-key-only and are
  // NOT published to members (a member app cannot be told who the children are), so this cannot pre-empt them
  // and must not pretend to: see the caller, which states the safeguarding rule in the failure message.
  canAddGroupEvent(churchNpub, group) {
    const cp = toPub(churchNpub);
    if (!cp || !group || !group.id || !pub) return false;
    // The member app re-maps its group list and re-cases this ('broadcast' -> 'Broadcast'), so accept either
    // rather than silently failing open on a channel that is the church's own voice.
    if (String(group.kind || '').toLowerCase() === 'broadcast') return false;
    if (pub === cp) return true;
    if (_churchRoster.get(cp) && _churchRoster.get(cp).has(pub)) return true;   // a steward
    const policy = (['stewards', 'leaders', 'everyone'].includes(group.eventPolicy) ? group.eventPolicy : 'leaders');
    if (policy === 'stewards') return false;
    if (Array.isArray(group.leaders) && group.leaders.includes(pub)) return true;
    if (policy !== 'everyone') return false;
    // 'everyone' in an invite-only group still means everyone IN it
    // …and it turns `members` into a COUNT, carrying the real allowlist as `memberPubs`. Read whichever is
    // actually an array; a number here must never be treated as "no allowlist, let them in".
    if (group.visibility === 'invite' || group.invite) {
      const allow = Array.isArray(group.memberPubs) ? group.memberPubs : (Array.isArray(group.members) ? group.members : null);
      return !!allow && allow.some(p => toPub(p) === pub);
    }
    return true;
  },
  // a group leader posts an event for their group: signed by ME, scoped to the group, p-tagged to the church.
  async publishGroupEvent(churchNpub, groupId, ev) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !groupId) return null;
    const id = ev.id || ('evt' + Date.now().toString(36) + (++_evtSeq).toString(36) + Math.random().toString(36).slice(2, 6));
    // imgPos/imgZoom: cover focal point + zoom (see app/recur.jsx eventImgStyle); carried so a member-published
    // group event frames its image the same everywhere it is read. A missing value is centre/scale-1 (unchanged look).
    const content = JSON.stringify({ date: ev.date || '', time: ev.time || '', title: ev.title || 'Event', where: ev.where || '', blurb: ev.blurb || '', accent: ev.accent || 'var(--clay)', image: ev.image || '', imgPub: String(ev.imgPub || ''), imgPos: (ev.imgPos && typeof ev.imgPos === 'object') ? { x: +ev.imgPos.x || 0, y: +ev.imgPos.y || 0 } : null, imgZoom: (typeof ev.imgZoom === 'number' && ev.imgZoom > 1) ? ev.imgZoom : 1, groupId, exceptions: _evExceptions(ev.exceptions), noRsvp: !!ev.noRsvp, until: ev.until || '', recur: ev.recur || '', day: ev.date ? new Date(ev.date + 'T12:00').getDay() : 0, nth: ev.recur === 'monthly' ? (new Date(ev.date + 'T12:00').getDate() >= 29 ? -1 : Math.ceil(new Date(ev.date + 'T12:00').getDate() / 7)) : null });
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'trinityone/event:' + id], ['t', NET], ['t', groupId], ['p', cp]], content }, sk);
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { console.warn('[fellowship] publishGroupEvent failed', e); return null; }
    return { id, ...JSON.parse(content) };
  },
  // the wider networks/groups-of-churches this church belongs to (it publishes network:<networkPub>)
  subscribeChurchNetworks(churchNpub, cb) { return window.Fellowship._subChurchAddr(churchNpub, 'trinityone/network:', (c, id) => ({ networkPub: id, npub: (() => { try { return npubEncode(id); } catch { return ''; } })() }), cb); },
  // a network's broadcast announcements (kind-1 authored by the network, tagged net-announce); newest first
  subscribeNetworkAnnouncements(networkNpub, onPosts) {
    const pubk = toPub(networkNpub);
    if (!pubk) { onPosts([]); return () => {}; }
    const byId = new Map();
    const emit = () => onPosts([...byId.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)));
    const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [1], authors: [pubk], '#t': ['net-announce'] }], {
      onevent(e) { byId.set(e.id, { id: e.id, text: e.content, ts: e.created_at, networkPub: pubk }); emit(); },
      oneose() { emit(); },
    });
    return () => { try { sub.close(); } catch {} };
  },
  // ── a network's announcements + events, SEALED (Networks N5b, 365dff7a; ported 2026-11-18). The cleartext reader above is refused by every
  // walled relay; since member step 1 (2026-11-19) the member app reads only this, and the one above has no caller in app/.
  //   REQ authors:[network], kind 30078, t=trinityone -- the d-prefix (netann: / netevent:) is filtered here, because a relay filter matches
  //   `#d` exactly. The relay serves these to a member of a church that JOINED the network with the matching scope, and never to that
  //   church's marked children (netReader, scripts/gateway.mjs). The ring that opens them arrives as the CHURCH's hop-2 document
  //   (netkeyc:<network>, church-authored, sealed under the church name key) through the church-docs hub. Until it has, cb gets state
  //   'locked' -- never an error, never an empty list dressed up as "nothing posted".
  // cb({ state: 'locked' | 'ready', announcements: [{id, text, ts, networkPub}], events: [{id, ...event fields, ts, networkPub}], unreadable })
  // Callers (rule 2): app/app.jsx's network-content effect (behind NETWORKS_ENABLED, and only once the member is cleared as not a child).
  subscribeNetworkContent(networkNpub, churchNpub, cb) {
    const np = toPub(networkNpub), cp = toPub(churchNpub);
    if (!np || !cp) { try { cb({ state: 'locked', announcements: [], events: [], unreadable: 0 }); } catch {} return () => {}; }
    const raw = new Map();   // d -> the newest event for it
    const dead = new Map();  // d -> created_at of the newest tombstone seen: an OLDER live copy arriving later (another relay) must not bring a deleted post back
    let ring = null, ringAt = 0, eosed = false;
    const emit = _coalesce(() => {
      const announcements = [], events = []; let unreadable = 0;
      if (ring) {
        for (const [d, e] of raw) {
          const body = openNetPost(e.content, ring);
          if (!body) { unreadable++; continue; }
          if (d.startsWith(NETEVENT_D)) events.push({ id: d.slice(NETEVENT_D.length), ...netEventFields(body), ts: e.created_at, networkPub: np });
          else announcements.push({ id: d.slice(NETANN_D.length), text: String(body.text || ''), ts: e.created_at, networkPub: np });
        }
      }
      announcements.sort((a, b) => (b.ts || 0) - (a.ts || 0));
      events.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      // sticky: until the relay has answered, do not tell the screen "locked" about a ring that is simply on its way
      if (!ring && !eosed) return;
      try { cb({ state: ring ? 'ready' : 'locked', announcements, events, unreadable }); } catch (err) { _featureFailed('network content', np, err); }
    });
    // HOP-2: the church's re-seal of the network ring. Church key only (the relay refuses any other author for netkeyc:), newest wins.
    const stopKey = _onChurchDocs(cp, {
      emit,
      want: [NETKEYC_D],
      onevent(e, d) {
        if (d !== NETKEYC_D + np || e.pubkey !== cp) return;
        if ((e.created_at || 0) < ringAt) return;
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { ringAt = e.created_at || 0; ring = null; emit(); return; }
        const r = openNetHop2(e.content, _nameKeys.get(cp) || []);
        if (!r) return;   // sealed under a name key this phone does not hold YET: the hub replays it when the key lands (CHURCH_SEALED_PFXS)
        ringAt = e.created_at || 0; ring = r; emit();
      },
      oneose() { eosed = true; emit(); },
    });
    const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], authors: [np], '#t': [NET] }], {
      onevent(e) {
        const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
        if (e.pubkey !== np || (!d.startsWith(NETANN_D) && !d.startsWith(NETEVENT_D))) return;
        const prev = raw.get(d);
        if (prev && ((prev.created_at || 0) > (e.created_at || 0) || ((prev.created_at || 0) === (e.created_at || 0) && prev.id < e.id))) return;
        if ((dead.get(d) || -1) >= (e.created_at || 0)) return;   // deleted at or after this copy was written (B1 audit). RESIDUAL: a re-post in the SAME second as its deletion is hidden (a tie goes to the deletion)
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { raw.delete(d); dead.set(d, Math.max(dead.get(d) || 0, e.created_at || 0)); } else raw.set(d, e);
        emit();
      },
      oneose() { eosed = true; emit(); },
    });
    return () => { try { emit.cancel(); } catch {} try { stopKey(); } catch {} try { sub.close(); } catch {} };
  },

  // ── serving requests the church p-tagged to ME ("can you serve?") ──
  subscribeMyServingRequests(onReqs) {
    const me = window.Fellowship.myPubkey;
    if (!me) { onReqs([]); return () => {}; }
    const REQUEST_D = 'trinityone/request:';
    const byId = new Map();
    const lockedRaw = new Map();   // id -> the event we could not open yet, re-read when the name key lands
    const emit = () => onReqs([...byId.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)));
    const handlers = {
      onevent(e) {
        const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
        if (!d.startsWith(REQUEST_D)) return;
        const id = d.slice(REQUEST_D.length);
        // AUDIT-2026-07-24 (my serving requests): A tombstone is only honoured from an author who could have written the doc in the first place. kind-30078 is per-author, so a stranger's delete never replaces the original on the relay — but keying purely on the d-tag meant honouring it here HID the real one from this member, and the blanked list was then persisted to localStorage. Fixed for care needs in b15c146; same everywhere.
        if (e.tags.some(t => t[0] === 'deleted') || !e.content) { if (e.pubkey === (window.Fellowship.churchPub || '')) { byId.delete(id); emit(); } return; }
        // C-4: sealed under the church name key. The key is the CHURCH's, not the author's — a delegated
        // steward signs with their own key and feChurch stamps ['church', cp], so read the tag first and
        // fall back to the author for the ordinary case where the church itself signed.
        const cp = (e.tags.find(t => t[0] === 'church') || [])[1] || e.pubkey;
        const c = _openChurchDoc(cp, e.content);
        // A request this phone cannot open yet must show as LOCKED, never as nothing: dropping it silently
        // is how a member never learns their church asked them to serve. The raw event is kept and re-read
        // when the church's name key lands (_onNameKey), and the locked row is replaced by the real one.
        // …while it can still open: this phone holds NO key for that church yet, or the request is NEWER than the
        // envelope its keys came from (it may be sealed under a key still on its way). No newer than a key it
        // holds and still shut: sealed under a key the church has since trimmed — `_unreadable`, never pending
        // (audit of d86fbac, #1; the newer-key case, audit of 660f063, #1). Kept in lockedRaw either way.
        if (c === null) { lockedRaw.set(id, e); const waiting = !(_nameKeys.get(cp) || []).length || (e.created_at || 0) > (_nameKeyTs.get(cp) || 0); byId.set(id, { id, church: cp, ...(waiting ? { _locked: true } : { _unreadable: true }), ts: e.created_at }); emit(); return; }
        lockedRaw.delete(id);
        byId.set(id, { id, church: cp, ...c, ts: e.created_at }); emit();
      },
      oneose() { if (byId.size) emit(); },   // sticky: don't blank the "you're serving" card on a reconnect's empty EOSE
    };
    const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], '#p': [me], '#t': [NET] }], handlers);
    const stopKey = _onNameKey(() => { for (const e of [...lockedRaw.values()]) handlers.onevent(e); });
    return () => { try { sub.close(); } catch {} stopKey(); };
  },
  // member -> church: reply to a serving request (accept/decline/swap) — p-tagged to the church
  async respondToServingRequest(churchNpub, requestId, verdict, swapTo, slot) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !sk) return;
    // C-4: sealed under the church name key, like careavail: beside it. _sealChurchDocMember falls back to
    // cleartext when this phone holds no key yet — deliberately, and unchanged here: a member who cannot
    // seal must still be able to say "I can't make it", and that answer read by the relay is a far smaller
    // matter than the request it answers. The console opens both shapes.
    // A SWAP ASK NAMES ITS TEAMMATE, AND CARRIES WHAT IS BEING ASKED (owner, 2026-10-02: "the member's app asks
    // the named teammate directly"). The reply already said `swapTo`, but only the church ever read it, so the
    // sheet's "They'll get a friendly ask" was a promise to nobody (sim item 25). Now, for a swap that names a
    // LINKED teammate, (a) the slot's team/role/date ride inside the sealed content, so the teammate's phone can
    // say what is being asked without a second lookup, and (b) the event is also p-tagged to the teammate, which is
    // all it takes for their phone to receive it: they already subscribe to documents p-tagged to them, and the
    // relay serves a member the documents of their own church (reqreply: is `read: 'members'`).
    //
    // WHAT THE TEAMMATE'S PHONE MAY TRUST FROM THIS: the AUTHOR (signed) and nothing else. Every field of `slot`
    // is the asker's own text, so the reader clips it and shows it as plain text, and a swap only ever happens
    // when the CHURCH confirms it from the rota it holds (see DashRota).
    // ADDITIVE ON PURPOSE: an old console reads `{ request, v, swapTo }` exactly as before and ignores `slot`.
    const swapHex = verdict === 'swap' ? (toPub(swapTo) || '') : '';
    const body = { request: requestId, v: verdict, swapTo: swapTo || '' };
    if (swapHex && slot && typeof slot === 'object') {
      body.slot = {};
      for (const f of ['serviceId', 'teamId', 'roleId', 'teamName', 'role', 'date', 'time', 'service']) {
        if (typeof slot[f] === 'string') body.slot[f] = slot[f].slice(0, 80);
      }
    }
    const content = _sealChurchDocMember(cp, body);
    const replyTags = [['d', 'trinityone/reqreply:' + requestId], ['t', NET], ['p', cp]];
    if (swapHex && swapHex !== cp && swapHex !== window.Fellowship.myPubkey) replyTags.push(['p', swapHex]);
    // MONOTONIC PER DOCUMENT, as setEventRsvp's. A member who taps "I'll serve" and then "Can't make it" (or the
    // reverse) inside one second writes the same d-tag twice with the same created_at, and the relay keeps
    // whichever event id sorts lower — so the church could be left holding the answer the member took back.
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: replyTags, content }), sk);
    // A SEND THAT LANDED NOWHERE MUST NOT COME BACK LOOKING LIKE ONE THAT DID. Audit 2026-09-02 #6.
    // _publishAny THROWS when no relay accepted (and resolves true otherwise), and this swallowed that and
    // returned the event anyway — so every caller read a total failure as a success and said so on screen.
    //
    // …AND THEN IT TOLD THE MEMBER THE OPPOSITE LIE. 2026-09-16. `null` meant all three failures at once, so
    // "you're still shown as not having replied" was said over a reply nobody had merely ACKNOWLEDGED — and
    // the member, believing the church never heard, arranges cover for a Sunday they are already down for.
    // `{ ok, reason }` now, reason from the shared `_pubReason`, like setEventRsvp beside it.
    //
    // ⚠ WHY "ANSWER AGAIN" IS SAFE HERE AND IS NOT SAFE FOR AN RSVP. This is not a toggle: the verdict
    // arrives already decided and goes to the fixed d-tag `reqreply:<requestId>`, so pressing the same
    // button again writes the same document with the same answer. It cannot reverse itself the way
    // setEventRsvp's caller can.
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  // ── THE TEAMMATE'S HALF OF A SWAP (owner, 2026-10-02) ───────────────────────────────────────────────────
  // The asker's reply (respondToServingRequest, verdict 'swap') now reaches the named teammate's phone, and this
  // is how the teammate answers it. The answer is one more member-authored doc under the SAME prefix the relay
  // already admits from members — `reqreply:swapans~<askerRequestId>` — so it needs no new document type and no
  // relay change: it is p-tagged to the church (so the console reads it, which is what lets a steward confirm the
  // swap with one tap) and to the asker (so their phone can say "Colin said yes").
  //
  // THE ANSWER CONFIRMS NOTHING BY ITSELF. It is a member saying "yes, I'd cover that"; the rota changes only when
  // a steward confirms from the rota the church holds, and the console checks the answer's AUTHOR is the person
  // the asker named. One document per (teammate, request), at a fixed d-tag, so answering again replaces it.
  async answerSwapAsk(churchNpub, ask, yes) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !sk) return { ok: false, reason: 'not-sent' };
    const to = toPub(ask && ask.from) || '';
    const rid = ask && typeof ask.id === 'string' ? ask.id.slice(0, 100) : '';
    if (!to || !rid) return { ok: false, reason: 'not-sent' };
    const content = _sealChurchDocMember(cp, { request: rid, v: yes ? 'swapyes' : 'swapno', for: to });
    const tags = [['d', 'trinityone/reqreply:swapans~' + rid], ['t', NET], ['p', cp]];
    if (to !== cp) tags.push(['p', to]);
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags, content }), sk);
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  // Swap asks addressed to ME, and answers to MY asks. onTraffic({ asks: [{ id, from, church, slot, ts }],
  // answers: { <myRequestId>: { <authorPubkey>: { by, yes, ts } } } }).
  //
  // ANSWERS ARE KEPT PER AUTHOR, NOT PER REQUEST. Any member can write a `swapans~` document for any request, so a
  // map keyed by request alone let one stranger's forged answer overwrite the real teammate's — and the asker's
  // screen, which only trusts the person it named, would then have shown neither. Held per author, a forgery sits
  // beside the real answer and the reader picks the one that counts.
  //
  // WHAT MAKES A DOC AN ASK: authored by someone else, `reqreply:<id>`, opens under the church's name key, says
  // `v: 'swap'` and names ME in `swapTo`. WHAT MAKES ONE AN ANSWER: `reqreply:swapans~<id>`, says swapyes/swapno
  // and names ME in `for`. Everything else under that prefix (the church's other members' accepts and declines,
  // which this phone is also served) is ignored, never shown.
  //
  // KNOWN LIMIT, stated: if the asker later changes their reply (accepts, declines, or asks someone else), the new
  // document no longer p-tags this teammate, so THIS live subscription never sees it and the ask stays on the
  // teammate's screen until the app next restarts. It is harmless — the console confirms a swap only while the
  // asker's CURRENT reply still names this teammate — but it can show one stale card.
  subscribeSwapTraffic(onTraffic) {
    const me = window.Fellowship.myPubkey;
    if (!me) { onTraffic({ asks: [], answers: {} }); return () => {}; }
    const RR = 'trinityone/reqreply:', ANS = 'swapans~';
    const asks = new Map();       // author|requestId -> ask
    const answers = new Map();    // my requestId -> { author -> answer }
    const lockedRaw = new Map();  // event id -> an event we could not open yet; re-read when the name key lands
    const clip = (v) => (typeof v === 'string' ? v.slice(0, 80) : '');
    const emit = () => onTraffic({
      asks: [...asks.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)),
      answers: Object.fromEntries([...answers].map(([rid, byAuthor]) => [rid, { ...byAuthor }])),
    });
    const handlers = {
      onevent(e) {
        const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
        if (!d.startsWith(RR) || e.pubkey === me || !e.content) return;
        const rest = d.slice(RR.length);
        // the church is the p-tag that is not me (an ask carries exactly [church, teammate])
        const cp = (e.tags.filter(t => t[0] === 'p').map(t => t[1]).find(x => x && x !== me)) || '';
        if (!cp) return;
        const o = _openChurchDoc(cp, e.content);
        if (o === null) { lockedRaw.set(e.id, e); return; }
        lockedRaw.delete(e.id);
        if (rest.startsWith(ANS)) {
          const rid = rest.slice(ANS.length);
          if (!rid || toPub(o.for) !== me || (o.v !== 'swapyes' && o.v !== 'swapno')) return;
          const byAuthor = answers.get(rid) || {};
          const prev = byAuthor[e.pubkey];
          if (prev && prev.ts >= e.created_at) return;
          byAuthor[e.pubkey] = { id: rid, by: e.pubkey, yes: o.v === 'swapyes', ts: e.created_at };
          answers.set(rid, byAuthor);
          emit(); return;
        }
        if (!rest || o.v !== 'swap' || toPub(o.swapTo) !== me) return;
        const key = e.pubkey + '|' + rest;
        const prev = asks.get(key);
        if (prev && prev.ts >= e.created_at) return;
        const sl = (o.slot && typeof o.slot === 'object') ? o.slot : {};
        asks.set(key, { id: rest, from: e.pubkey, church: cp, ts: e.created_at,
          slot: { serviceId: clip(sl.serviceId), teamId: clip(sl.teamId), roleId: clip(sl.roleId), teamName: clip(sl.teamName),
                  role: clip(sl.role), date: clip(sl.date), time: clip(sl.time), service: clip(sl.service) } });
        emit();
      },
      oneose() { emit(); },
    };
    const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], '#p': [me], '#t': [NET] }], handlers);
    const stopKey = _onNameKey(() => { for (const e of [...lockedRaw.values()]) handlers.onevent(e); });
    return () => { try { sub.close(); } catch {} stopKey(); };
  },
  // my replies to serving requests (own reqreply docs) -> { requestId: verdict }
  subscribeMyReqReplies(onReplies) {
    const me = window.Fellowship.myPubkey;
    if (!me) { onReplies({}); return () => {}; }
    const RR = 'trinityone/reqreply:'; const byReq = {};
    // WHO EACH OF MY SWAP ASKS NAMED, handed to the caller as an optional SECOND argument, so every existing
    // one-argument consumer is unchanged. The member's own screen needs it to say "asked Colin" and to look up
    // Colin's answer.
    const swapTo = {};
    const lockedRaw = new Map();
    const handlers = {
      // C-4: my own replies are sealed under the church name key now. The church is the ['p'] tag — these
      // are MY documents addressed to it. _openChurchDoc opens the cleartext ones written before C-4 too.
      // A reply I cannot open yet is recorded as 'locked', never dropped: I DID answer, and dropping it put the
      // request back in front of me as unanswered (audit 2026-09-30, finding 13). Re-read when the key lands.
      onevent(e) { const d = (e.tags.find(t => t[0] === 'd') || [])[1] || ''; if (!d.startsWith(RR)) return; const id = d.slice(RR.length); try { const cp = (e.tags.find(t => t[0] === 'p') || [])[1] || ''; const o = _openChurchDoc(cp, e.content); if (o) { lockedRaw.delete(id); byReq[id] = o.v; if (o.v === 'swap' && o.swapTo) swapTo[id] = o.swapTo; else delete swapTo[id]; } else { lockedRaw.set(id, e); if (!byReq[id]) byReq[id] = 'locked'; } onReplies({ ...byReq }, { swapTo: { ...swapTo } }); } catch {} },
      oneose() { onReplies({ ...byReq }, { swapTo: { ...swapTo } }); },
    };
    const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], authors: [me], '#t': [NET] }], handlers);
    const stopKey = _onNameKey(() => { for (const e of [...lockedRaw.values()]) handlers.onevent(e); });
    return () => { try { sub.close(); } catch {} stopKey(); };
  },
  // member RSVP to a calendar event — one addressable doc per (member,event), p-tagged to church
  //
  // ── THIS WRITER IS IDEMPOTENT. ITS CALLER'S TOGGLE IS NOT. 2026-09-15, chunk 2. ───────────────────────
  // The verdict arrives already decided and goes to a fixed d-tag (`rsvp:<eventId>`), so writing it twice is
  // a no-op. What was dishonest was the answer: `evt | null`, and `_publishAny` throws when nobody answered
  // inside WEDGE_ACK_MS as well as when a relay refused. So a member who tapped "Going" over a slow relay was
  // told the church had not been told, while it had. Then — the part that costs her her answer — the
  // subscription echoed the RSVP back, ctx.setRsvp's `myRsvps[eventId] === verdict` became true, and tapping
  // the same button to make sure computed a WITHDRAWAL. Two taps meaning "yes" leave her marked not going.
  // NOW: `{ ok, evt, reason }` from the shared `_pubReason`, so the caller can both say the true thing AND
  // remember what it last tried — see setRsvp in app/app.jsx, which is where the toggle actually lives.
  //
  // ⚠ NO RETRY HERE, AND NEVER. A retry of a TOGGLE is not the same action twice: `setRsvp` recomputes the
  // verdict from state a failure may have desynced, so an automatic second attempt can publish the opposite
  // of what the member asked for. The person taps again if they want to; the wording now tells them what that
  // tap will do. (An object, not a truthy string, for the reason in the moderation note above: the one caller
  // read `if (!sent)` and any truthy failure would have taken the success arm.)
  async setEventRsvp(churchNpub, eventId, verdict) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !sk) return { ok: false, reason: 'not-sent' };
    const content = JSON.stringify({ event: eventId, v: verdict });
    // MONOTONIC PER DOCUMENT (owner, 2026-10-02: "same-second writes should use monotonic timestamps"). This is
    // an addressable doc at a fixed d-tag and `created_at` is whole seconds, so a second write inside the same
    // second TIES, and the relay breaks the tie by keeping the LOWEST event id — a coin toss. Going then Not
    // going in one second therefore kept the older answer about half the time, and the relay still ACKed the
    // newer one. _monotonicF only ever breaks a tie (see its note, and undo-beats-the-thing-it-undoes.test.mjs).
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'trinityone/rsvp:' + eventId], ['t', NET], ['p', cp]], content }), sk);
    // A SEND THAT LANDED NOWHERE MUST NOT COME BACK LOOKING LIKE ONE THAT DID. Audit 2026-09-02 #6.
    // _publishAny THROWS when no relay accepted (and resolves true otherwise), and this swallowed that and
    // returned the event anyway — so every caller read a total failure as a success and said so on screen.
    try { await _publishAny(publishSetFor(cp), evt); } catch (e) { return { ok: false, reason: _pubReason(e) }; }
    return { ok: true, evt };
  },
  subscribeMyRsvps(onRsvps) {
    const me = window.Fellowship.myPubkey;
    if (!me) { onRsvps({}); return () => {}; }
    const RSVP_D = 'trinityone/rsvp:'; const byEvent = {};
    const sub = pool.subscribeMany(_netRelays(window.Fellowship.relays), [{ kinds: [30078], authors: [me], '#t': [NET] }], {
      onevent(e) { const d = (e.tags.find(t => t[0] === 'd') || [])[1] || ''; if (!d.startsWith(RSVP_D)) return; try { byEvent[d.slice(RSVP_D.length)] = JSON.parse(e.content).v; onRsvps({ ...byEvent }); } catch {} },
      oneose() { onRsvps({ ...byEvent }); },
    });
    return () => { try { sub.close(); } catch {} };
  },
  // member sets the Sundays they're unavailable (own addressable doc, p-tagged to church)
  //
  // THIS THROWS ON FAILURE, DELIBERATELY. It used to end `catch {}`, so a refusal was indistinguishable from
  // a save: three members marked themselves away while still pending approval, the relay correctly refused
  // all three, and the app closed the sheet with a success toast. Two of them lost the dates entirely and
  // will be rota'd onto days they refused. The caller must now handle the outcome — see UnavailSheet.
  //
  // _publishBounded, not _publishAny: this is a UI path and a silent relay must not leave the member holding
  // an open sheet for ever.
  async setUnavailable(churchNpub, dates) {
    if (!sk) await window.Fellowship.ready;
    const cp = toPub(churchNpub); if (!cp || !sk) throw new Error('not ready');
    const me = window.Fellowship.myPubkey;
    const list = Array.isArray(dates) ? dates : [];
    const content = JSON.stringify({ dates: list });
    // MONOTONIC PER DOCUMENT — ticking a Sunday, saving, and un-ticking it again inside a second writes this
    // fixed d-tag twice with one created_at; see setEventRsvp.
    const evt = finalizeEvent(_monotonicF({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'trinityone/unavail:' + me], ['t', NET], ['p', cp]], content }), sk);
    // ⚠ IT STILL THROWS — but the caller must be able to tell "nothing left this phone" from "nobody
    // answered in time", because the honest sentence is opposite in the two cases. `_publishBounded` rejects
    // with a bare `Error('timeout')` on the race, which carries neither flag, so `_pubReason` reads it as
    // `unconfirmed` — which is exactly right: the event is signed and on the wire and often lands a moment
    // later. Attached rather than returned, so every existing `catch` keeps working unchanged. 2026-09-16.
    try { await _publishBounded(publishSetFor(cp), evt); }
    catch (e) { try { e.reason = _pubReason(e); } catch (x) {} throw e; }
    // Mirror only AFTER the church has it, so the sheet can never show dates the rota does not know about.
    try { localStorage.setItem(UNAVAIL_MIRROR + cp, JSON.stringify(list)); } catch (e) {}
    return evt;
  },
  // What this member has already said — so the sheet can SHOW it and let them untick it. The document is
  // addressable and each save replaces the whole array, so without this a member adding one date silently
  // deleted every date they gave before, and could never cancel one.
  getUnavailable(churchNpub) {
    const cp = toPub(churchNpub); if (!cp) return [];
    try { const v = JSON.parse(localStorage.getItem(UNAVAIL_MIRROR + cp) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  },
  // ── ASK THE CHURCH WHAT IT ALREADY HOLDS ──────────────────────────────────────────────────────────────
  // The local mirror was the ONLY copy this screen ever read, and that made an ordinary wipe destroy the
  // church's record too: the mirror goes, the sheet opens blank, the member ticks one new Sunday, and each
  // save REPLACES the whole array — so the two Sundays they had already given are deleted from the rota,
  // by them, while adding a third. Nobody is told. Measured by audit 2026-09-14.
  //
  // The document is addressable at the MEMBER'S OWN key and signed by them, so their phone can simply fetch
  // it. The mirror is a cache from here on, not the truth.
  //
  // ⚠ IT ANSWERS `{ dates, complete }`, AND `complete` IS THE WHOLE POINT. A read that nobody answered must
  // never be reported as "you have told them nothing" — that is exactly the shape that armed the relay
  // doc-wipe (B0 in reference/PLAN-ENROLMENT-GAP-2026-09-02.md: "a failed read reports a COMPLETED read of
  // an EMPTY church"), and here it would arm the same replace-with-nothing. A caller that cannot see
  // `complete: true` must refuse to save a replacement.
  //
  // `maxWait` for the reason `_newestByD` carries it: nostr-tools arms its OWN eose timer and calls
  // `oneose` when it expires whether or not a relay answered, so without this a silent socket would report
  // a completed read of an empty document — the very thing this function exists to distinguish.
  readUnavailable(churchNpub, ms = 6000) {
    const cp = toPub(churchNpub);
    const me = window.Fellowship.myPubkey;
    if (!cp || !me) return Promise.resolve({ dates: [], complete: false });
    return new Promise((resolve) => {
      let best = null, complete = false, done = false;
      const finish = () => {
        if (done) return; done = true;
        try { sub.close(); } catch (e) {}
        let dates = [];
        if (best) { try { const o = JSON.parse(best.content || '{}'); dates = Array.isArray(o.dates) ? o.dates.filter(d => typeof d === 'string') : []; } catch (e) { dates = []; } }
        // The mirror is refreshed ONLY from an answered read, so a failed one cannot quietly overwrite it.
        if (complete) { try { localStorage.setItem(UNAVAIL_MIRROR + cp, JSON.stringify(dates)); } catch (e) {} }
        resolve({ dates, complete });
      };
      const sub = pool.subscribeMany(relaysForChurch(cp), [{ kinds: [30078], authors: [me], '#d': ['trinityone/unavail:' + me] }], {
        onevent(e) { if (!best || (e.created_at || 0) > (best.created_at || 0)) best = e; },
        oneose() { complete = true; finish(); },
        maxWait: ms + 5000,
      });
      setTimeout(finish, ms);
    });
  },

  // ── read a church's kind-0 profile (name etc.) -- used when following a church by npub ──
  // FEDERATION Phase 2 — read a church's signed NIP-65 relay-list (kind 10002) and ADOPT the relays it
  // declares, so a member follows relay moves/additions without ever needing a fresh invite link. Only the
  // church's OWN signed list is honoured (e.pubkey === cp), and a relay is adopted ONLY if its NIP-11
  // advertises trinityone.enforces (guardrail: never route gated content to a non-enforcing relay).
  // Additive + fail-closed: adoption only ever GROWS the read union with verified relays; a bad/unreachable
  // one is skipped. Content is signature-verified regardless of which relay served it, so this can't forge.
  subscribeChurchRelays(churchNpub) {
    const cp = toPub(churchNpub); if (!cp) return () => {};
    const sub = pool.subscribeMany(churchRelays(), [{ kinds: [10002], authors: [cp] }], {
      onevent(e) {
        if (e.pubkey !== cp) return;   // only the church's OWN signed relay-list is authoritative
        // R2 newest-wins. Reject FUTURE-dated lists so a clock-skewed/replayed far-future list can never pin the
        // high-water and lock out real updates (#6). Ignore STRICTLY-older lists (anti-downgrade/replay); an equal
        // timestamp re-applies the CURRENT list, which is what makes adoption survive a restart (the persisted
        // high-water gates NEW lists, not re-application of the current one — #3).
        const at = e.created_at || 0;
        if (at > Math.floor(Date.now() / 1000) + 600) return;
        const seen = _churchList.has(cp) ? _churchList.get(cp).at : _loadHW(cp);
        if (at < seen) return;
        const want = new Set((e.tags || []).filter(t => t[0] === 'r' && /^wss:\/\//i.test(t[1] || '') && !CANONICAL_RELAYS.includes(t[1])).map(t => t[1]));
        _churchList.set(cp, { at, want });
        _applyChurchList(cp);   // async, idempotent, race-safe, re-drivable
      },
      oneose() {},
    });
    // #3 recovery: a transient NIP-11 probe timeout (routine on 2G — the target network) must not strand a
    // self-hosted member. Re-drive the current list whenever the relay set churns (reconnect); _applyChurchList is a
    // cheap no-op once fully adopted (relay info is cached).
    const onchurn = () => { if (_churchList.has(cp)) _applyChurchList(cp); _reResolveRelayName(cp); };
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('trinity-relays', onchurn);
    return () => { try { if (typeof window !== 'undefined') window.removeEventListener('trinity-relays', onchurn); } catch {} try { sub.close(); } catch {} };
  },
  // FEDERATION Phase 3b — discover relays that have OFFERED to host new churches. Probe a seed set (any
  // configured discovery relays + the canonical pool + relays we already use), read each one's NIP-11, and
  // return only those advertising trinityone.enforces && open && !full. Reachability + the enforces/open
  // flags are all verified here, so a caller only ever sees live, enforcing, accepting relays. Ranked:
  // region match first (nearest), then lightest load. A church with no discovery seed just gets [] (safe).
  // C5 NOTE, so the next reader does not think this path was missed. The console's discoverRelayOffers is
  // gated on membership because its offers feed Auto-find, which ADOPTS what it picks. This one is adopted by
  // nothing: re-grepped at this commit, no screen in app/ and no other engine function calls it or
  // pickRelays() below — they are API surface with no consumer, so an offer here reaches no relay list. If
  // anything ever adopts from it, it needs the same gate the console's has, and a test that counts events on
  // the box rather than picks in the client.
  async discoverRelayOffers(opts) {
    const region = opts && opts.region;
    const seed = [...new Set([...(window.Fellowship.discoverySeed || []), ...(window.Fellowship.CANONICAL_RELAYS || []), ...(window.Fellowship.relays || [])])];
    const probed = await Promise.all(seed.map(async (url) => {
      const t = await _relayInfo(url);
      if (t && t.enforces === true && t.open === true && !t.full) {
        return { url, operator: t.operator || '', region: t.region || '', churches: t.churches || 0, name: t.name || '' };
      }
      return null;
    }));
    const offers = probed.filter(Boolean);
    offers.sort((a, b) => {
      if (region) { const ra = a.region === region ? 0 : 1, rb = b.region === region ? 0 : 1; if (ra !== rb) return ra - rb; }
      return (a.churches || 0) - (b.churches || 0);   // prefer the lighter-loaded relay
    });
    return offers;
  },
  // Auto-pick N relays (default 2 = primary + backup) from ranked offers, preferring DIFFERENT operators so a
  // backup is real redundancy (one operator down ≠ church down). Backfills same-operator only if nothing else.
  pickRelays(offers, n) {
    n = n || 2; const picked = [], ops = new Set();
    for (const o of (offers || [])) { if (picked.length >= n) break; if (o.operator && ops.has(o.operator)) continue; picked.push(o); if (o.operator) ops.add(o.operator); }
    if (picked.length < n) for (const o of (offers || [])) { if (picked.length >= n) break; if (!picked.includes(o)) picked.push(o); }
    return picked;
  },
  // M-9: is this code a CHURCH, before we announce membership to it? Returns 'church' | 'not-found' | 'unknown'.
  //
  // REWRITTEN 2026-09-30 (audit 2026-09-30, finding 4). The first version asked for ANY kind-0 or kind-30078
  // authored by the code — and every member has both (their profile, and their own member:<church> doc), so
  // it passed a steward's personal code or a friend's, the very case it was named after. And querySync never
  // throws: an unreachable relay resolves empty, so a dead link said "not found", against the owner's rule.
  //
  // THE SIGNAL: the church's join policy, `trinityone/joinpolicy:<cp>`. It is the one church document a
  // not-yet-member may read (canRead serves it to anyone), every church publishes one at setup and every
  // console boot repairs a missing one, and a TrinityOne relay ACCEPTS it only for a church it hosts
  // (gateway accept(): leaderOf/stewardCan on the d-tag's church). So a member's key can never have one.
  // That guarantee holds only on our relay software, which is why the question goes ONLY to relays that are
  // proved — never wider than the old ungated read (CLAUDE.md rule 10). PROVED WITHOUT RECORDING: a relay the
  // gate already admits for this church (_gate.admits, read-only), or one that passes isNetworkRelay now — the
  // same proof the gate and adoptInviteRelays use, which writes nothing. It used _gate.refresh(list, cp), and the
  // gate then kept ONE church label per address, so checking church X re-labelled a shared relay away from a church
  // the member already follows, dropping it there until the next re-proof (audit of 9862cdd, finding 4). The gate
  // keeps one label per church now (2026-10-24), and this stays read-only anyway: checking a church the member
  // may never join should leave nothing behind.
  //
  // THE ANSWER: 'church' if any proved relay returns that document; 'not-found' only if EVERY proved relay
  // really answered (a genuine end-of-results, not the library's timer) and the invite's own relay is not
  // still pending; otherwise 'unknown', which the app retries and never shows as "not found".
  // Owner decision 2026-09-03: never say "not found" just because a relay didn't answer.
  async checkChurch(npubOrHex) {
    const cp = toPub(npubOrHex); if (!cp) return 'not-found';
    const candidates = [...new Set([...churchRelaysRaw(), ..._loadChurchBoxes(cp)].filter(Boolean))];
    const proved = await Promise.all(candidates.map(async (u) => {
      try { if (_gate.admits(u, cp)) return u; } catch (e) {}
      try { return (await isNetworkRelay(cp, u)) ? u : null; } catch (e) { return null; }
    }));
    const relays = proved.filter(Boolean);
    if (!relays.length) return 'unknown';
    const d = 'trinityone/joinpolicy:' + cp;
    const answers = await Promise.all(relays.map(u => _askOneRelay(u, { kinds: [30078], '#d': [d] }, 8000)));
    const isPolicy = (e) => !!e && e.kind === 30078 && (e.tags || []).some(t => t[0] === 'd' && t[1] === d)
      && (e.pubkey === cp || (e.tags || []).some(t => t[0] === 'church' && t[1] === cp));
    if (answers.some(a => a.events.some(isPolicy))) return 'church';
    if (_getInvitePending().some(p => p.cp === cp)) return 'unknown';   // the church's own box has not answered yet
    return answers.every(a => a.answered) ? 'not-found' : 'unknown';
  },

  // A NETWORK'S PUBLIC PROFILE (kind-0) for the member app's Network tab title (Networks member step 1, 2026-11-19). Hands the RAW newest event
  // to cb -- the app decides what it may use (app/app.jsx netProfileOf: signed by the network key, short_name capped). Read over the same two
  // gated sets the member already reads a network from: the shared pool (as subscribeChurchProfile did for a network) and the member's relays
  // (as subscribeNetworkContent does). An event from any other author is dropped here as well.
  // Callers (rule 2): app/app.jsx's network-profile effect only.
  subscribeNetworkProfile(networkNpub, cb) {
    const np = toPub(networkNpub);
    if (!np) return () => {};
    let latest = -1;
    const relays = [...new Set([...groupReadRelays(np), ..._netRelays(window.Fellowship.relays)])];
    const sub = pool.subscribeMany(relays, [{ kinds: [0], authors: [np] }], {
      onevent(e) { if (!e || e.pubkey !== np || (e.created_at || 0) <= latest) return; latest = e.created_at || 0; try { cb({ kind: e.kind, pubkey: e.pubkey, created_at: e.created_at, content: e.content }); } catch {} },
      oneose() {},
    });
    return () => { try { sub.close(); } catch {} };
  },
  subscribeChurchProfile(churchNpub, onProfile) {
    const pubk = toPub(churchNpub);
    if (!pubk) { onProfile(null); return () => {}; }
    let latest = 0;
    const sub = pool.subscribeMany(groupReadRelays(pubk), [{ kinds: [0], authors: [pubk] }], {
      // This is the one place the church's OWN doc is read, so it is where its photo decision is learned.
      // Everything else asks _churchPhotosOff() rather than keeping a second copy of the answer.
      onevent(e) { if (e.created_at < latest) return; latest = e.created_at; try { const c = JSON.parse(e.content); _notePhotoPolicy(pubk, c); onProfile(c); } catch {} },
      oneose() {},
    });
    return () => { try { sub.close(); } catch {} };
  },

  // ── self-encryption (NIP-44 to one's own key): for encrypting on-device secrets at rest, e.g. the
  // wallet's bearer ecash in localStorage. Synchronous; returns null if the key isn't loaded yet. ──
  encryptSelf(str) { try { return (sk && pub) ? nip44e(String(str), nip44ck(sk, pub)) : null; } catch { return null; } },
  decryptSelf(ct) { try { return (sk && pub) ? nip44d(String(ct), nip44ck(sk, pub)) : null; } catch { return null; } },

  // ── Wallet backup (NIP-60-aligned): one replaceable doc, encrypted to the member's OWN key ──
  // The in-app Cashu wallet (mint + proofs) is mirrored here so a reinstall restores the balance
  // from the same identity + relays — the wallet IS the Nostr identity. d = 'trinityone/wallet:<suffix>'.
  // Always written over churchRelays() so it lands on the canonical relays (master-01) for recovery.
  async publishWalletBackup(suffix, obj) {
    if (!sk || !pub) return null;
    let content; try { content = nip44e(JSON.stringify(obj), nip44ck(sk, pub)); } catch (e) { return null; }
    const evt = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'trinityone/wallet:' + suffix], ['t', NET]], content }, sk);
    try { await _publishAny(churchRelays(), evt); } catch (e) { console.warn('[fellowship] wallet backup failed', e); }
    return evt;
  },
  subscribeWalletBackup(suffix, onDoc) {
    if (!pub) { onDoc(null); return () => {}; }
    let latest = 0;
    const sub = pool.subscribeMany(churchRelays(), [{ kinds: [30078], authors: [pub], '#d': ['trinityone/wallet:' + suffix] }], {
      onevent(e) { if (e.created_at < latest) return; latest = e.created_at; try { onDoc(JSON.parse(nip44d(e.content, nip44ck(sk, pub)))); } catch {} },
      oneose() {},
    });
    return () => { try { sub.close(); } catch {} };
  },
};
window.Fellowship.ready = init().catch(e => console.error('[fellowship] init failed', e));
// PROVE THE LIST WE BOOTED WITH, once, without blocking the boot. admit() would schedule these anyway on
// first use, but that first use is somebody pressing send — and a publish set that is empty only because the
// proof had not been asked for yet is the avoidable half of fail-closed. Fire-and-forget: nothing waits on
// it, and a device with no network simply keeps whatever it knew yesterday.
try { setTimeout(() => { try { _gate.refresh(churchRelaysRaw(), window.Fellowship.churchPub); } catch (e) {} }, 0); } catch (e) {}
