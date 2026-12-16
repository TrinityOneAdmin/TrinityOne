// THE DECLARED LIST OF DOCUMENT TYPES. One place that says what each `d`-tag is and who may touch it.
//
// ARCHITECTURE-2026-07-29, recommendation 2. Church data is kind-30078 addressable documents keyed by their
// `d`-tag, and the d-tag STRINGS were typed out independently in three files: 49 of them appear in both
// scripts/gateway.mjs and at least one client engine, with no shared definition. A typo in one place is not a
// build error — it is a document the relay gates under one name while a client publishes under another, and
// nothing fails loudly.
//
// It also turned up five types that exist in the clients and have NO rule in the relay at all:
// checkin:, groupkey:, msgtags, sermon:, wallet:. Measured against a real gateway, all five currently behave
// acceptably — none is world-readable, and wallet: is author-only because it carries no church tag — but they
// do so by inheriting a GENERIC rule that nobody chose for them, rather than by declaration. That is an
// assurance gap, not a live hole, and this file is where it stops being invisible.
//
// ⚠ AND ONE OF THE FIVE WAS A LIVE HOLE AFTER ALL. "All five currently behave acceptably" was measured on
// ONE CHURCH. `groupkey:` was measured again on 2026-09-17 against a relay carrying two, and the generic rule
// it had inherited was `isMember` — the relay-wide union, which asks "a member of ANY church on this box".
// So a steward of THIS church who had not also joined it was REFUSED her own room's key, and a member of a
// DIFFERENT church was ACCEPTED writing it. FOUR of the five have since been given rules of their own:
// checkin: (2026-08-20), groupkey: (2026-09-17, below) and msgtags + sermon: (2026-09-22, with mediakey:,
// backup-meta:, manna- and relays — see the note above UNDECLARED for what the last four cost). Only
// wallet: still inherits a generic rule, and its note says which one and why that one was checked.
// The paragraph above is kept as written because its
// reasoning is the reason this file exists — a rule nobody chose is a rule nobody checked — and its one wrong
// word is the most useful thing on the page.
//
// WHAT THIS FILE IS NOT, YET. It does not replace the constants in gateway.mjs or the engines. Rewiring the
// authorization spine to read from here is a behaviour-changing edit to infrastructure and is deliberately a
// separate, later step. For now this is the DECLARATION, and scripts/doc-registry.test.mjs is the conformance
// check: if any source file grows, loses or misspells a d-tag relative to this list, the test says so by name.
// Value now, risk later, in that order.
//
// ── ARCHITECTURE-AUDIT-2026-07-30 A6 ─────────────────────────────────────────────────────────────────────
// This list said "all 55". It was 55 of at least 65. The conformance check read THREE files — gateway.mjs and
// the two big engines — which are the same three this file was built from, so its universe was identical to
// this one's and it could not, by construction, discover a type living anywhere else. It reported green over:
//
//     finance/account:  finance/fund:  finance/settings          app/stew-finance.jsx
//     trinityone/manna-  (a stem for 7 sub-types)                src/steward-manna.src.js
//     trinityone/highlights bookmarks notes journal prayer settings   src/mydata.src.js
//
// The MyData six are the ones that sting: they publish to every relay in the pool, and their anonymous
// readability WAS SECURITY-AUDIT-2026-07-20 C1 — "an anonymous REQ for #d=trinityone/highlights returned a
// list of every member pubkey" plus the verses each had marked. A registry whose entire premise is "the type
// nobody thought about is where the next leak comes from" had never heard of the six that proved it.
//
// The scan is now a glob over src/ and app/, so a new file is covered the day it lands. Widening it also
// turned up `trinityone/xfer`, which is NOT a document type at all (a QR payload label and a hash
// domain-separator, never published) — recorded as an explicit exception in the test, with its reason.
//
// Columns:
//   write    — who accept() lets write it:  church | leader | steward | member | recipient | mixed
//   read     — who canRead() serves it to:  public | members | church | subject | author | care-team
//   scope    — how the owning church is resolved: suffix (<prefix><churchpub>) | tag (['church',cp]) | author | none
//   gatedBy  — OPTIONAL. The relay rule that covers this type when its NAME never appears in gateway.mjs,
//              because a prefix rule or a general one catches it. The test greps gateway.mjs for this exact
//              string, so a stale or invented claim fails rather than quietly excusing the type.
// These describe what the relay ALREADY does — they were read out of accept()/canRead(), not invented here.

export const DOC_TYPES = Object.freeze({
  // ── the church's own content: church key or a rostered steward writes, members read ──────────────────
  'trinityone/group:':        { write: 'steward',   read: 'members', scope: 'tag',    note: 'a group; invite-only ones gate reads by membership' },
  'trinityone/category:':     { write: 'steward',   read: 'members', scope: 'tag',    note: 'named container for groups' },
  'trinityone/event:':        { write: 'mixed',     read: 'members', scope: 'tag',    note: 'church/steward, or a group leader the church empowered' },
  'trinityone/plan:':         { write: 'steward',   read: 'members', scope: 'tag' },
  'trinityone/devotional:':   { write: 'steward',   read: 'members', scope: 'tag' },
  'trinityone/planning:':     { write: 'steward',   read: 'members', scope: 'tag',    note: 'steward-authored planning document; optionally tagged to a group (then group-gated on read), else steward-only' },
  'trinityone/rota:':         { write: 'steward',   read: 'members', scope: 'tag',    note: 'narrowed to the serving teams / stewards when rota-settings says so' },
  'trinityone/rota-settings': { write: 'steward',   read: 'members', scope: 'author', note: 'who may FETCH rota:/runsheet: — church-signed {visibility}' },
  'trinityone/verse-prompt':  { write: 'steward',   read: 'members', scope: 'author', gatedBy: "authed === cp || stewardCan(authed, cp, 'any') || careAdmin(authed, cp)", note: 'the church’s verse prompt {ref, note, schedule}; bare d-tag, singleton per church, tombstoned with a deleted tag. Declared 2026-10-10, five days after the client feature (a2d1d12) and nine after registry enforcement (3fbc94c). Writes: the church key falls to the catch-all as before; a steward of the church named by the [church] tag holding the content capability is admitted by its own rule (2026-11-18, RETEST-vp-other — before that a helper’s prompt was refused). Reads fall to canRead’s default-deny member rule (an effective member, steward, care admin or the church; a stranger is refused), and the owning church resolves from the author or the [church] tag' },
  'trinityone/roster:':       { write: 'steward',   read: 'members', scope: 'tag' },
  'trinityone/service:':      { write: 'steward',   read: 'members', scope: 'tag' },
  'trinityone/request:':      { write: 'steward',   read: 'members', scope: 'tag' },
  'trinityone/runsheet:':     { write: 'steward',   read: 'members', scope: 'tag' },
  'trinityone/room:':         { write: 'steward',   read: 'members', scope: 'tag' },
  'trinityone/booking:':      { write: 'steward',   read: 'members', scope: 'tag' },
  'trinityone/pin:':          { write: 'mixed',     read: 'members', scope: 'tag',    note: 'pinned message in a group' },
  'trinityone/hidden:':       { write: 'mixed',     read: 'members', scope: 'tag',    note: 'moderation: a removed message' },
  'trinityone/pinsermon:':    { write: 'steward',   read: 'members', scope: 'suffix' },
  // THE SERMON ITSELF, given a rule of its own on 2026-09-22 — it was UNDECLARED until then, and the entry
  // that used to sit below has been removed because it is declared now. Measured on a live relay at
  // 6b6e66d: every member of every church on the box could write `trinityone/sermon:<id>`; at efe2dbe
  // nobody but the church key could. Both answers were accidents of a rule nobody chose.
  //
  // ⚠ IT WAS 'steward' FOR ONE DAY, WAS 'church' FROM 2026-09-22, AND IS 'steward' AGAIN AS OF 2026-09-25 —
  // AND THE READERS ARE THE WHOLE REASON, BOTH TIMES. The first version of this rule put sermon: in the same
  // accept() branch as pinsermon: and granted a CONTENT steward the write, on the argument that the relay
  // already let such a steward FEATURE a sermon while the catch-all decided whether they could PUBLISH one.
  // That argument did not survive measurement: a delegated steward's church-tagged `sermon:` ACKed and then
  // came back as ZERO rows from all three shipped readers (live gateway, 2026-09-22):
  //     0  _openSermons          src/fellowship.src.js  authors:[cp] + `if (e.pubkey !== cp) return;`
  //     0  subscribeSermons      src/steward.src.js     authors:[pub] — and on a DELEGATED console `pub` is
  //                                                     the CHURCH's pubkey while `sk` is the steward's
  //     0  subscribePinnedSermon both                   authors:[pub] + #d
  // Not on a member's phone, not on a member's Today card, and not even in the publishing steward's own
  // sermon list — while the console printed '✓ Uploaded … · members notified'. Against efe2dbe that was an
  // honesty regression: there the write was refused and publishSermon threw a real error. Owner's decision,
  // 2026-09-22: withdraw the grant rather than ACK into a void.
  //
  // OPTION A (PLAN-delegated-steward-publishing.md), BUILT 2026-09-25: all four readers now accept a
  // rostered steward's `['church', cp]`-tagged copy — `authors:[cp]` OR `'#church':[cp]`, one version kept
  // per author, and only the newest one a currently-held roster still trusts is ever shown
  // (`_absorbById`/`_forgetById`/`_churchVoice`/`_consoleDisplay`). A member app that has not yet absorbed
  // this church's `stewards:` roster does not render a steward-authored sermon at all, and a revoked
  // steward's sermon stops being shown the moment the roster says so. Proven end to end by
  // scripts/a-delegated-stewards-sermons-reach-a-member-phone.test.mjs. Not incoherent with pinsermon:
  // (below), which kept its content-steward grant throughout — the two now agree in both directions.
  'trinityone/sermon:':       { write: 'steward',   read: 'members', scope: 'tag',    note: 'a self-hosted media item (sha256 + host) — church key or a CONTENT steward. All four shipped readers accept a rostered steward\'s church-tagged copy as of 2026-09-25 (option A); before that it was church-key-only because they did not' },
  'trinityone/fund:':         { write: 'leader',    read: 'members', scope: 'tag' },
  // GIVEN A RULE OF ITS OWN ON 2026-09-22. The column said 'church' since the registry was written and the
  // relay had no branch for it, so it fell to the member catch-all — measured on a live two-church relay at
  // 6b6e66d: an ordinary member, and a steward of a CO-TENANT church, were both ACKed writing
  // `trinityone/relays`. CLAUDE.md rule 10 is why this one is not delegated to a steward at all: this
  // document is what note() reads into TRUSTED_RELAYS / PEER_URLS, i.e. WHICH OTHER RELAY BOXES this relay
  // hands a church's whole corpus to. A delegated steward must not be able to widen that.
  //
  // IT COSTS NOTHING TO REFUSE A STEWARD HERE, measured rather than assumed: note()'s own ingest has always
  // been `d === RELAYS_D && CHURCH_PUBS.has(e.pubkey)`, so a steward-authored copy was stored and never
  // honoured, and the console reads the document back with `authors:[<churchpub>]` (backupState in
  // src/steward.src.js) — so it was never read either. The shipped console signs it with a raw
  // finalizeEvent(…, sk) and NOT feChurch, so a delegated steward's copy carries no ['church'] tag at all
  // and there is no church to scope it to. Sibling of relay-net below, which is owner-only for this reason.
  'trinityone/relays':        { write: 'church',    read: 'members', scope: 'author', note: 'the church\'s trusted-relay list — OWNER-ONLY (CLAUDE.md rule 10): it decides which relay boxes exchange the full corpus' },
  // ITS TOMBSTONE SIBLING (plan A2, 2026-11-20). When a steward Removes a relay, its key is signed into this
  // [{pubkey, at}] list AND dropped from trinityone/relays, so a removed box loses full-corpus pull rights on
  // every peer. Written for EVERY church since 2026-11-22 (it used to be skipped when the church had no sync doc —
  // the default). Once it has landed, a console on that build does not put the key back by its heal, by turning
  // sync on, or by the community auto-join; a deliberate Add/Connect of the box clears it, and a console on an
  // older build does not honour it. A SEPARATE document, never a new shape for trinityone/relays
  // (pilot back-compat: old gateways keep parsing the array they know). OWNER-ONLY, same CHURCH_PUBS.has rule
  // as RELAYS_D — this says WHICH boxes lose the whole corpus, so a delegated steward is not the authority for
  // it. The relay never READS it (note() has no branch); only consoles do, over authors:[churchpub].
  'trinityone/relays-removed': { write: 'church',    read: 'members', scope: 'author', note: 'plan A2 — the church\'s relay-removal tombstones [{pubkey, at}]: a Removed box\'s key. Once landed, the console\'s heal, sync turn-on and community auto-join do not re-add that key, and it loses full-corpus sync trust. OWNER-ONLY, sibling of trinityone/relays; a deliberate Add/Connect of that address clears its key (the one un-tombstone path)' },
  // THE COMMUNITY-RELAY OPT-OUT + CHOSEN SET (plan B1, 2026-11-20). { publicAuto, publicTarget, chosen:[{pubkey,url,name}] }.
  // OWNER-ONLY, the same CHURCH_PUBS.has rule as RELAYS_D / RELAYS_REMOVED_D and for the same CLAUDE.md rule-10 reason:
  // it decides whether, and up to how many, OTHER PEOPLE'S relay boxes auto-hold this church's whole corpus, so a
  // delegated steward is not the authority for it (audit finding 13a). The relay NEVER INGESTS it (note() has no branch
  // — it only STORES and SERVES it so the console can read it back); only the console reads it, over authors:[churchpub].
  // Today's gateways already ACCEPT a church-signed copy via the kind-30078 church catch-all (re-audit finding 3); the
  // explicit branch below is the hardening doc-registry demands once the type is registered, not a behaviour change.
  'trinityone/relayprefs':    { write: 'church',    read: 'members', scope: 'author', note: 'plan B1 — the church\'s community-relay preferences { publicAuto, publicTarget, chosen:[{pubkey,url,name}] }: whether open community relays are adopted by default (opt-out), how many public boxes to aim for (default 5, 0-10), and the church-wide set adopted so the cap is per-CHURCH not per-console. OWNER-ONLY, sibling of trinityone/relays; the relay never ingests it, only consoles read it' },
  'trinityone/relay-net':     { write: 'church',    read: 'public',  scope: 'author', note: 'closed-network plan C3 — the church\'s own statement of WHICH RELAY BOXES ARE ITS NETWORK, as [{pubkey, alwaysOn, url?}]. NOT trinityone/relays, which means "cross-relay sync is on": syncEnable refuses to write that below two boxes (so a single-relay church could never author its own membership) and syncDisable writes [] to it (which would un-admit a church\'s own relay as a side effect of turning mirroring off). Add, never repurpose. The client matches on PUBKEY ONLY — `url` is an advisory hint about where the box was last seen, because a tunnelled relay changes address on every restart. READ IS PUBLIC (C4): under the client gate a phone will not publish anywhere until it has read this, so a newcomer who has scanned an invite must be able to read it BEFORE joining — the same reason joinpolicy: is public. It carries relay pubkeys and nothing about any person, and kind-10002 already publishes the same church\'s relay addresses to anyone' },
  'trinityone/network:':      { write: 'church',    read: 'members', scope: 'author', note: 'the church declares it joined a network, {joined, v, scopes}. N5c (2026-10-21, ported 2026-11-18): ALSO served to the network key it names while the join is live -- the ONE church document a network key may read; the scopes are the consent netReader enforces' },
  // THE CHAT TAG LABELS A CHURCH DEFINES (Prayer request, Testimony, …). UNDECLARED until 2026-09-22.
  // A BARE NAME, so one document per author — the member app takes the NEWEST one it is served, with no
  // author filter of its own (subscribeMessageTags in src/fellowship.src.js, newest-wins over the docs hub,
  // which subscribes to `authors:[cp]` AND `#church:[cp]`). That is what makes the catch-all's old answer a
  // real hole rather than a tidy-up: measured at 6b6e66d, an ordinary member could publish
  // `trinityone/msgtags` with a ['church'] tag and a newer timestamp, and every phone in that congregation
  // would render THEIR labels. CONTENT is the capability because these labels are what the congregation
  // sees on a message, which is the same job as posting into a broadcast channel.
  'trinityone/msgtags':       { write: 'steward',   read: 'members', scope: 'tag',    note: 'steward-defined chat tag labels; church-wide and not sensitive. Church key, its network, or a steward with CONTENT' },

  // ── the church's website (reference/DESIGN-embeddable-church-info.md, phase 1) ──────────────────────
  // Both are church-key-only and PLAINTEXT on purpose: the relay must read them to build the public feed.
  // Neither is served to an anonymous WebSocket — canRead has no rule for them, so they fall to the
  // default-deny members path like any other church document. What IS public is the HTTP route
  // /public/<npub>/calendar.ics, and only while share:.calendar is true.
  'trinityone/share:':        { write: 'church',    read: 'members', scope: 'suffix', note: 'd=share:<churchpub>, {calendar, sermons, plans, optOut:[ids], address}. The per-TYPE switches for the public feeds and the per-ITEM opt-outs. Owner-only, like voice:/stewards:, and it names its own church in the d-tag so a co-tenant church cannot write it for another' },
  'trinityone/pubevent:':     { write: 'church',    read: 'members', scope: 'author', note: 'the PLAINTEXT public copy of one event: {title, date, time, where, blurb, recur, day} — the noticeboard fields and nothing else (never a group, an image, an attendee). event: itself is sealed under the church name key so the relay cannot read it; the console writes this copy while the calendar switch is on and tombstones it on opt-out, delete or switch-off. Keyed by (author, d), so one church cannot overwrite another\'s' },
  'trinityone/pubverse:':     { write: 'church',    read: 'members', scope: 'suffix', note: 'd=pubverse:<churchpub>. The PLAINTEXT public copy of the church\'s verse prompt for members\' home-screen widgets: {ref, schedule:[{at, ref}]} — references and times only, NEVER the note. The owner console writes it while the share: document\'s versePrompt switch is on and tombstones it on switch-off or when the prompt is cleared; served at /public/<npub>/verse-prompt.json. Owner-only and self-named, like share: (reference/PLAN-phone-widget-2026-11-16.html §4b)' },

  // ── membership and joining ───────────────────────────────────────────────────────────────────────────
  'trinityone/member:':       { write: 'member',    read: 'members', scope: 'suffix', note: 'a member\'s own join document' },
  'trinityone/joinpolicy:':   { write: 'steward',   read: 'public',  scope: 'suffix', note: 'THE ONE PUBLIC DOC — a not-yet-member must read it before joining' },
  'trinityone/admitted:':     { write: 'steward',   read: 'members', scope: 'suffix' },
  'trinityone/blocked:':      { write: 'leader',    read: 'members', scope: 'suffix', note: 'owner-only: banning is not delegated' },
  'trinityone/voice:':        { write: 'church',    read: 'members', scope: 'suffix', note: 'who signs what the church sends — a display by-line only. Church-signed so it cannot be forged; readable by members because it is what they see under a notice. Deliberately NOT part of the steward roster: a name is cosmetic, a roster is authority, and a bug in one must never damage the other.' },
  'trinityone/stewards:':     { write: 'church',    read: 'members', scope: 'suffix', note: 'owner-only — this is what grants steward authority' },
  'trinityone/stewardreq:':   { write: 'member',    read: 'members', scope: 'tag',    note: 'capped: anti-flood' },
  // THE OWNER'S ANSWERS TO REQUESTS TO HELP (2026-11-12). d=stewardhandled:<churchpub>, church-signed, content NIP-44
  // SEALED to the church's own key: {cp, at:{<requester pub>: <unix seconds declined/approved/removed>}}. No rule of its own
  // in the relay, by choice: accept() admits it through the church-key arm of the catch-all, and canRead serves the church
  // its own copy (authed === e.pubkey) and the ENVELOPE to that church's effective members by the default member rule —
  // which is why the content is sealed: a member, a steward or the relay sees ciphertext, never the list of would-be
  // helpers. A stranger is refused. Writer: Steward.markStewardRequestHandled; reader: subscribeHandledStewardRequests.
  'trinityone/stewardhandled:': { write: 'church', read: 'members', scope: 'author', gatedBy: 'if (isAnyChurch) return true;', note: 'the owner’s remembered answers to helper requests; sealed to the church key, so members get ciphertext only' },
  // THE REVOKED-HELPER NOTICE (2026-11-05, helper-delegation). d=stewardrevoke:<removed helper pub>, CHURCH-SIGNED.
  // When the owner revokes a helper the relay (correctly) stops serving them the church's documents — including the
  // stewards: roster that would tell their app it was dropped — so their console kept a dead "ghost" church on screen.
  // This is a dedicated notice the removed helper can STILL read. WRITE: church key only (accept() STEWARDREVOKE_D
  // branch, before the member catch-all). READ: the SUBJECT ONLY (canRead() STEWARDREVOKE_D branch — authed===subject;
  // a church reads its own via the author's-own-event rule). scope:'author' — owningChurch resolves it by the signer
  // (church-authored, no ['church'] tag), NOT by the d-tag suffix (which is the subject, never the church). A
  // tombstone (empty content + ['deleted']) cancels it when the same helper is re-added.
  'trinityone/stewardrevoke:': { write: 'church',   read: 'subject', scope: 'author', note: 'church->removed-helper revocation notice; readable by the subject alone' },
  'trinityone/reseat:':       { write: 'steward',   read: 'members', scope: 'suffix', note: 'moves a member\'s seat onto a new key' },
  // A MEMBER'S OWN PUSH TOKEN — phase 1 of contentless iOS APNs (relay side only; no push hook, no sender yet).
  // d=pushtoken:<memberpubhex>, where the suffix is the AUTHOR's own pubkey. WRITE is an EFFECTIVE MEMBER for
  // their OWN key alone: accept() has a dedicated branch (pushtokenIdOk, a stateless mirror of arrivalIdOk, at
  // all FOUR store-writing doors) that requires suffix === author AND MEMBERS.has(author), so member A can never
  // register a token under member B's key. content = cleartext JSON {token, platform, env, ts}; deregister = empty
  // content OR a kind:5 delete. READ is the SUBJECT alone and needs no dedicated canRead branch: owningChurch()
  // resolves '' for it (no church suffix, no church tag), so canRead's default-deny refuses everyone but the
  // author (its authed === e.pubkey rule). note() records it into TOKENS_BY_PUB keyed by the author.
  'trinityone/pushtoken:':    { write: 'member',    read: 'subject', scope: 'suffix', note: 'a member\'s own iOS push token for contentless APNs — d=pushtoken:<memberpubhex>, self-bound to the author (pushtokenIdOk, mirrors arrivalIdOk); content {token,platform,env,ts}; deregister = empty content or kind:5; note() records it into TOKENS_BY_PUB' },

  // ── identity: names sealed to the congregation ───────────────────────────────────────────────────────
  'trinityone/namekey:':      { write: 'steward',   read: 'members', scope: 'suffix', note: 'the congregation name key, wrapped per member' },
  'trinityone/name:':         { write: 'member',    read: 'members', scope: 'suffix', note: 'a member\'s own name, sealed' },

  // ── safeguarding. The most sensitive rules in the product ────────────────────────────────────────────
  'trinityone/minors:':       { write: 'church',    read: 'cleared', scope: 'suffix', note: 'OWNER-ONLY write, NOT served to ordinary members. READ (pilot 2026-12-01, owner-confirmed): the church, its safeguarding stewards, care admins AND cleared adults (approvedIn — a minor is excluded), so a cleared youth worker sees which members are children in the member app\u2019s directory. guardians: below stays steward-only.' },
  'trinityone/approved:':     { write: 'church',    read: 'members', scope: 'suffix', note: 'cleared adults — a child\'s app needs this to know who is safe' },
  'trinityone/guardians:':    { write: 'church',    read: 'church',  scope: 'suffix', note: 'child->parents map, NOT served to ordinary members' },
  'trinityone/guardreq:':     { write: 'member',    read: 'subject', scope: 'tag',    note: 'the AUTHOR is the claimed parent — never trust a parent field. READ (2026-10-10, was \'members\', which let every member list parent/child pairs): the parent who wrote it, the child its d-tag names, the church and a steward with safeguarding — canRead\u2019s GUARDREQ_D branch' },
  'trinityone/guardnotice:':  { write: 'church',    read: 'subject', scope: 'tag' },
  'trinityone/clearance:':    { write: 'steward',   read: 'subject', scope: 'tag',    note: 'sealed to the member: tells them only about themselves' },
  'trinityone/nophoto:':      { write: 'steward',   read: 'members', scope: 'suffix', note: 'photo suppression — see scripts/trinity-rules.mjs' },

  // ── care / meal trains ───────────────────────────────────────────────────────────────────────────────
  'trinityone/meals-settings': { write: 'steward',  read: 'members', scope: 'author' },
  'trinityone/bible-api':     { write: 'steward',   read: 'members', scope: 'author', gatedBy: "authed === cp || stewardCan(authed, cp, 'any') || careAdmin(authed, cp)", note: 'licensed Bible translations the church offers {provider, translations[]}; CLEARTEXT, bare singleton per church. Writes: church key / content steward; reads: default-deny member rule' },
  'trinityone/bible-api-key': { write: 'steward',   read: 'members', scope: 'author', gatedBy: "authed === cp || stewardCan(authed, cp, 'any') || careAdmin(authed, cp)", note: 'the church\'s own API.Bible key {provider, key}, SEALED under the church NAME key (fellowship CHURCH_SEALED_PFXS). Bare singleton per church' },
  'trinityone/care:':         { write: 'mixed',     read: 'members', scope: 'tag',    note: 'church/steward/care-admin, or any member when openedBy=member' },
  'trinityone/careslot:':     { write: 'member',    read: 'members', scope: 'tag' },
  'trinityone/careskip:':     { write: 'recipient', read: 'members', scope: 'tag',    note: 'RECIPIENT-only, enforced by a sealed token' },
  // NETWORK CONTENT (Networks MVP N5a, 2026-10-21; ported 2026-11-18 onto the wall). Authored by a NETWORK key, never a church's and
  // never a member's; sealed ({e:<NIP-44 v2 envelope>} -- the relay refuses any plaintext field). Read is NOT the ordinary member rule:
  // canRead's netReader serves it only to a reader of a church that JOINED the network with the matching scope (netann->'announcements',
  // netevent->'events'), never to a child that church marked. netkey: is the network's ring wrapped per recipient CHURCH key; netkeyc:
  // is the church re-sealing it under its own name ring. These are the network's own documents: they give a network key NO authority
  // over a church's (the 2026-11-18 wall).
  'trinityone/netann:':       { write: 'leader',    read: 'members', scope: 'none',   gatedBy: "netReader(authed, e.pubkey, d.startsWith(NETANN_D) ? 'announcements' : 'events')", note: 'N5a network announcement, d=netann:<id>; network key only (netDocWriteOk); served by netReader to a joined church with scope announcements' },
  'trinityone/netevent:':     { write: 'leader',    read: 'members', scope: 'none',   gatedBy: "netReader(authed, e.pubkey, d.startsWith(NETANN_D) ? 'announcements' : 'events')", note: 'N5a network event, d=netevent:<id>; network key only (netDocWriteOk); served by netReader to a joined church with scope events' },
  'trinityone/netkey:':       { write: 'leader',    read: 'author',  scope: 'none',   gatedBy: 'Object.prototype.hasOwnProperty.call(_hop1, authed)', note: 'N5a hop-1 key envelope, d=netkey:<networkpub>; the network key wraps its ring to each joined church key; readable by the network and a joined church KEY that is one of its recipients (keys), never a member or steward' },
  'trinityone/netkeyc:':      { write: 'church',    read: 'members', scope: 'author', note: 'N5a hop-2 key envelope, d=netkeyc:<networkpub>; authored by a CHURCH key for a network it joined; the network ring re-sealed under the church name ring; reads through the ordinary church member rule, never the network key' },
  'trinityone/careavail:':    { write: 'member',    read: 'members', scope: 'suffix', note: 'non-minors only, on BOTH sides: a minor may not write one, and one written before they were marked is no longer served to ordinary members \u2014 only to the author, the church, its network, its stewards and care admins' },
  'trinityone/carekey:':      { write: 'steward',   read: 'members', scope: 'suffix' },
  // THE SEALED-ROOM KEY, given a rule of its own on 2026-09-17. It was UNDECLARED until then — the entry that
  // used to sit in UNDECLARED below has been removed, because it is declared now, and what it cost is written
  // here instead. With no branch in accept() it fell to the generic member catch-all, which answers the
  // relay-wide question "is this key a member of ANY church on this box" — so a steward of THIS church who
  // had not also joined it was REFUSED her own room's key, while a member of a CO-TENANT church was ACCEPTED
  // writing it. Both measured on a live relay.
  //
  // TWO DIFFERENT QUESTIONS ASK TWO DIFFERENT THINGS, and the split is the point of this entry.
  //   · WRITE (accept()) resolves the owning church from the GROUP the d-tag names — GROUP_CHURCH, then the
  //     owner the id itself spells — and NEVER from the ['church'] tag on the event. That is not because the
  //     tag is absent: since the delegated-steward fix of 2026-09-16, publishGroupKey goes through feChurch
  //     and every envelope DOES carry one. It is because the tag is written by whoever signs the envelope, so
  //     trusting it would let a steward of church A stamp church B's name on a key and have it admitted — the
  //     cross-church hole this rule was written to close. A scoped sabotage in
  //     scripts/sealing-a-room-is-its-own-job.test.mjs swaps the resolution for the tag and proves it reopens.
  //   · READ (canRead) is the opposite, and needs that same tag to exist: it attributes a kind-30078 to a
  //     church so the church and its members can be served it. Before feChurch the envelope named no church,
  //     so a delegated steward's key was stored and then served to nobody — the room rendered EMPTY, not
  //     broken. `scope: 'tag'` in the column below is the READ side.
  'trinityone/groupkey:':     { write: 'steward',   read: 'members', scope: 'tag',    gatedBy: "d.startsWith(GROUPKEY_D)", note: 'the key that makes an encrypted room readable, wrapped per member. Member-readable is correct — each member can only unwrap their own copy. WRITE is the church, a network of that church, or a steward of the church that owns the GROUP holding the sealed-rooms capability; "content" does NOT carry it, because minting a room key means holding it and so reading the room' },
  'trinityone/financekey:':   { write: 'church',    read: 'members', scope: 'suffix', note: 'owner-only mint — the church books\u2019 key, wrapped to the church and to every steward holding the finance capability' },
  'trinityone/checkinkey:':   { write: 'church',    read: 'members', scope: 'suffix', note: 'owner-only mint — the children\u2019s register key, wrapped to the church and to every steward holding the SAFEGUARDING capability. Separate from financekey: deliberately: until 2026-08-20 both the register and the ledger were sealed with one key derived from the church secret, so granting a treasurer Finance handed them every child\u2019s name, room and pickup code' },
  'trinityone/checkin:':      { write: 'mixed',     read: 'church',  scope: 'tag',    note: 'one child\u2019s presence at one session, sealed under the SAFEGUARDING key. Church or a steward holding safeguarding; NOT the member catch-all — these are addressable, so an ordinary member could otherwise overwrite a child\u2019s presence record with anything and it would vanish from the register. READ WAS \'members\' UNTIL 2026-09-09 \u2014 every member of the church received the ciphertext, and this registry said so outright. The check-in helper capability made that indefensible: a helper key is scoped to one session, and a register whose ciphertext the whole congregation already holds cannot be re-scoped by any gate afterwards. The set is now the church, its network, a steward the church EXPLICITLY ticked for safeguarding (stewardCanExplicitly — an unscoped steward is refused, owner 2026-09-12: they were never given the register key, so all they ever received was the cleartext tags), an IN-WINDOW HELPER of the session named in the record\u2019s [\'session\'] tag, the guardian the record names in a [\'p\'] tag, and \u2014 for an older young person who has an account \u2014 a guardian of that person in the church\u2019s own guardians: map (guardianOfIn, one-directional, with minorOf as a second refusal). WRITE gained that same helper. The column says \'church\' because there is no value for this set and \'members\' would now be a lie; the honest list is the sentence above. \u26a0 THIS SENTENCE WAS TRUE OF THE DESIGN AND FALSE OF THE CODE UNTIL 2026-09-11: canRead short-circuited on stewardCan(\u2026,\'any\') || careAdmin(\u2026) BEFORE reaching the check-in branch, so a Finance-only treasurer, a Groups-&-rotas volunteer and every care admin were served every record. Sealed, but [\'p\'] and [\'session\'] are cleartext and roster: turns a pubkey into a name \u2014 \u201cthis named parent had a child at church on this date\u201d, with no key. REACH, measured rather than waved at: publishCheckin wrote no [‘p’] and no [‘session’] tag until 2026-09-09, and a record naming no parent supports no inference about one — so this reaches every record written SINCE that date, not the whole history. Fixed by deciding the check-in documents BEFORE that short-circuit; see checkinReader() in scripts/gateway.mjs' },
  // \u2500\u2500 THE CHECK-IN HELPER CAPABILITY, 2026-09-09 \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
  'trinityone/checkinhelper:': { write: 'church',  read: 'church',  scope: 'author', note: 'ONE SESSION’S key, wrapped to whoever the church’s PERMISSIONS admit — d=checkinhelper:<serviceId>. RESTRUCTURED 2026-09-09 (reference/FINDING-CHECKIN-GRANTS-SHOULD-BE-PER-PERSON-2026-09-09.md): this document used to be the whole feature — it said WHO was cleared as well as carrying the key — which made clearance structurally per-service, and churches clear volunteers annually and church-wide. It is now the KEY HALF only. “Is this person cleared” moved to trinityone/checkinperm:<personPub>, and the relay requires BOTH: the envelope must name the pubkey AND a live permission must cover it, so revoking one permission ends every session at once instead of one document per Sunday. OWNER-ONLY mint, unchanged and for the unchanged reason: whoever writes this decides who may read a child’s pickup code, and a safeguarding steward being able to hand that to a third party is an escalation they do not have today. CLEARTEXT and deliberately so — {session, source, lifetime, from, until, pubs:[…], keys:{<pub>:wrapped}} — because the relay has to read the window and the pubkey list it is being asked to enforce, exactly as it reads rota-settings and roster:’s cleartext pubs. It names NO child and carries no child data. `source` IS NOW PINNED TO THE LITERAL ‘permission’ and every other value is refused: an envelope is issued from the church’s permissions and from nothing else, so a console that tried to mint the pre-restructure rota-derived shape is refused rather than quietly honoured. `lifetime` is session or day and NEVER open — the open-ended shape moved to the permission, because session keys are now issued WITHOUT A STEWARD ACTING and an open-ended one would be a standing key to the children’s register minted by machinery nobody watched. No key this product can mint outlives 26 hours. The WINDOW is enforced against the relay’s OWN clock, never the event’s created_at, and the cap travels with the declared lifetime. NOT MEMBER-READABLE, and the column said ‘members’ until 2026-09-09 because it was copied from the other key envelopes without asking what THIS one carries. Measured on a live gateway: an ordinary member correctly refused `rota:` under `rota-settings` visibility ‘stewards’ was still served this document, whose cleartext `pubs` array names everyone doing children’s work that morning — silently reversing the decision the church had just made. The honest read set is the church, its network, a steward EXPLICITLY ticked for SAFEGUARDING, and A PUBKEY THE GRANT ITSELF NAMES (who may not be a member of the congregation at all). NARROWED 2026-09-11 from “any steward, a care admin”: that grant was decided at a short-circuit running before this document’s own rule, and the cleartext `pubs` array names everyone rostered to children’s work that morning — which is the children’s-work half of exactly what a church narrowing its rota visibility said the congregation does not get to see. The envelope stays safe to hand a named helper for the usual reason — each recipient can only unwrap their own slot and the relay never sees the session key. A NAMED HELPER’S READ IS NOW TIME-BOUNDED TOO: from `until` back to `from - KEY_LEAD_SECONDS` (a fortnight), so a phone belonging to somebody cleared for the year cannot hoover up every envelope a console ran ahead and minted. Early fetch is still how a Sunday starts; a year’s worth in one REQ is what the owner paid machinery to prevent.' },
  'trinityone/checkinperm:': { write: 'church',   read: 'church',  scope: 'author', note: 'A PERSON IS CLEARED FOR CHILDREN’S CHECK-IN — d=checkinperm:<personPub>, new 2026-09-09. The owner’s DECIDED block in reference/FINDING-CHECKIN-GRANTS-SHOULD-BE-PER-PERSON-2026-09-09.md: “a permission says a person is cleared, is scoped to the person, and lasts until the church ends it — this is what a steward grants, once, matching the annual clearance the church already does”. It is an AUTHORISATION AND CARRIES NO KEY: {person, source, lifetime, from, until|null} and nothing else. That absence is deliberate and is the design the owner chose over the simpler one — a person-scoped document wrapping a longer-lived register key would have meant a lost phone exposed the whole year’s register instead of one Sunday. If anybody adds a `keys` object here, that is the collapse back to the rejected design. `person` is repeated inside the body and the relay refuses a document whose d-tag and body disagree, exactly as it does for the grant’s `session`. `source` records which question said so — rota, team, or a steward naming them by hand — and may NOT be ‘permission’, which would be circular. `lifetime` is day / dated / open, the church’s choice with the tightest as default, and the cap travels in the signed record (400 days for a dated clearance; only ‘open’ may omit an end, and revocation is then the ONLY thing that ends it). OWNER-ONLY mint, for the same reason checkinhelper: and checkinkey: are: whoever decides who may read the children’s register must be the key holder, not a delegate. NOT MEMBER-READABLE — it names the church’s cleared safeguarding team, which is precisely what a church narrowing its rota visibility said the congregation does not get to see. Read by the church, its network, a steward EXPLICITLY ticked for SAFEGUARDING, and THE PERSON IT NAMES (who already knows), and nobody else. NARROWED 2026-09-11 from “any steward, a care admin”, for the reason this line already gives one sentence up: the document IS the church’s cleared safeguarding team, one person at a time, so the people who may read it are the people who hold that job. Nothing here blocks a child being checked in: the church key and every safeguarding steward write the register with no permission at all, which is reference/DOMAIN.md’s rule that this feature supports a safeguarded church and does not enforce safeguarding.' },
  // ── A PARENT SAYS “WE ARE HERE”, 2026-09-11 ─ STEP 1 of reference/DESIGN-CHECKIN-IN-THE-MEMBER-APP-2026-09-09.md §3 ───────
  'trinityone/checkinarrival:': { write: 'member', read: 'church', scope: 'tag', note: 'AN ARRIVAL, NOT A REGISTER ROW — d=checkinarrival:<sessionId>:<authorpubhex>, authored by the PARENT, cleartext [‘session’,sid] + [‘church’,cp], content self-sealed and empty of meaning. IT EXISTS BECAUSE A PARENT MUST NEVER AUTHOR A trinityone/checkin: RECORD. In the normal case the child has no account at all (design §7, the owner: “most children getting checked in will not have a phone”), so nothing at the relay links a parent to a child — guardianOfIn is keyed on the CHILD’s pubkey and guardians: is owner-only. A parent-authored register row would therefore reduce to “any member may invent a child and a pickup code”, which is the hole F-B (90c4bf5) closed. So the parent writes THIS, and the WORKER’s phone — which holds the session key and belongs to a cleared person — turns it into the register row through the already-audited writeCheckin. Forging an arrival buys a spurious line on a worker’s screen, the same data-quality nuisance the printed room code already knowingly accepts; forging a register row buys a child. IT CARRIES NO KEY MATERIAL AND NO CHILD’S NAME: its only job is to deliver the parent’s pubkey provably, which a signature already does. WRITE is split in two halves exactly as carereq: is: a STATELESS half (the d-tag’s author suffix must equal the event’s pubkey) applied at the websocket door AND at all three ingest sites, and a WINDOW half (the named session has a live envelope and now is within [from - KEY_LEAD_SECONDS, until]) applied at the websocket door ONLY, because it consults a hydrated map and an author-authority check on /import once refused a safeguarding steward’s own archive on restore (9f17160). READ is DEFAULT-DENY with no fall-through to the ordinary member rule: the author’s own, and an in-window helper of the named session. NARROWED 2026-09-11 ABOVE THAT: the church, its network and an EXPLICITLY ticked SAFEGUARDING steward (checkinReader) — it was “its stewards and its care admins”, decided at a privileged short-circuit that ran BEFORE this branch, so a Finance-only treasurer and every care admin were served every arrival. An arrival needs no decryption to give up a household: the parent’s pubkey is in the ADDRESS and the session is a cleartext tag, so it is “this family was at the creche door this morning” read straight off the d-tag.' },
  'trinityone/careteam:':     { write: 'steward',   read: 'members', scope: 'suffix' },
  'trinityone/carereq:':      { write: 'member',    read: 'care-team', scope: 'tag',  note: 'a private ask for help — care team only, never the whole church' },
  'trinityone/carereqstatus:': { write: 'steward',  read: 'care-team', scope: 'tag' },
  'trinityone/carechat:':     { write: 'member',    read: 'care-team', scope: 'tag' },

  // ── emergency roll-call ──────────────────────────────────────────────────────────────────────────────
  'trinityone/safetycheck:':  { write: 'steward',   read: 'members', scope: 'suffix' },
  'trinityone/safe:':         { write: 'member',    read: 'subject', scope: 'suffix', note: 'encrypted to the check\'s creator' },

  // ── member replies to church content ─────────────────────────────────────────────────────────────────
  'trinityone/rsvp:':         { write: 'member',    read: 'members', scope: 'tag' },
  'trinityone/reqreply:':     { write: 'member',    read: 'members', scope: 'tag' },
  'trinityone/unavail:':      { write: 'member',    read: 'members', scope: 'suffix' },

  // ── money ────────────────────────────────────────────────────────────────────────────────────────────
  // THE CHURCH'S MEDIA-KEY ENVELOPE, given a rule of its own on 2026-09-22. It was named here from the day
  // the registry was written and accept() had no branch for it, so it fell to the member catch-all: measured
  // at 6b6e66d, an ORDINARY MEMBER could replace it, and an addressable write replaces the whole envelope,
  // whose loss makes every encrypted sermon undecryptable for everyone. (AUDIT-undeclared-doc-types-2026-09-22
  // M3 reached the same place from the other direction: flipping this column to 'member' was enough to let
  // one in, because for a type with no branch the column IS the policy.)
  //
  // THE COLUMN SAID 'steward' AND THAT WAS THE WRONG ANSWER TOO — it is 'church' now, and the reason is
  // measured rather than cautious. A delegated steward's envelope cannot work end to end, on BOTH sides:
  //   · the console wraps each member's copy with nip44(sk_signer, member) — `sk` is the STEWARD's own key in
  //     delegated mode — while the member app unwraps with nip44(sk_member, churchpub) (mediaKeyRing in
  //     src/fellowship.src.js). Those conversation keys agree only when the signer IS the church key.
  //   · that same reader filters `e.pubkey !== cp` over `authors:[cp]`, so a steward-authored envelope is
  //     never even looked at.
  // So granting a content steward this type would admit a document that no member can open and no member is
  // served — an ACK over a broken key, which is a worse lie than the refusal. The d-tag names the church
  // (`mediakey:<cp>`), so the rule scopes on the SUFFIX and a steward of church A cannot reach church B's
  // envelope by writing a ['church'] tag — the groupkey: lesson of 2026-09-17, applied by construction.
  'trinityone/mediakey:':     { write: 'church',    read: 'members', scope: 'suffix', note: 'its key set IS the member roster — gated accordingly. OWNER-ONLY WRITE: the envelope is sealed with the SIGNER\'s key, so only the church key mints one a member can open' },
  // WHEN THE CHURCH LAST EXPORTED ITS DATA, and how often it is nudged. UNDECLARED until 2026-09-22.
  // d=backup-meta:<churchpub>, so it scopes on the suffix like every other <cp>-keyed document.
  //
  // ⚠ IT WAS 'steward' (capability 'any') FOR ONE DAY, AND HAS BEEN 'church' SINCE 2026-09-22. It was
  // re-granted on 2026-09-25 (option A, phase 1) and WITHDRAWN AGAIN the same day — see the second note
  // below before granting it a third time. The grant's whole stated purpose was "every steward's overdue
  // nudge resets when any one of them takes a backup, so a church whose only delegate is its treasurer is
  // not left unable to clear its own banner". MEASURED on a live gateway, 2026-09-22: subscribeBackupMeta
  // (src/steward.src.js) filtered `authors:[pub]` + `#d`, and on a delegated console `pub` is the CHURCH's
  // pubkey while the signature is the steward's — so a steward-authored record came back as ZERO rows, to
  // every console including the one that wrote it. The grant bought the nudge-reset nothing and cost the
  // console its error: the write was ACKed, so DashBackup's "the shared backup record could not be saved"
  // sentence — added the same day, and true — stopped printing, while every other steward went on seeing
  // the church overdue. A loud failure turned into a silent success. Owner's decision, 2026-09-22: withdraw
  // the grant until the reader is fixed.
  //
  // OPTION A PHASE 1 WAS BUILT ON 2026-09-25 AND WITHDRAWN THE SAME DAY, on the owner's decision, after an
  // independent audit measured what the grant actually bought. Both halves of the reason matter, because
  // "the reader is fixed now, so re-grant it" is exactly the conclusion the paragraph above invites:
  //   1. THE STATED PURPOSE STILL CANNOT HAPPEN. A delegate cannot take a backup — the export button is
  //      owner-only (`doBackup`, app/stew-dashboard.jsx) and option A did not change that. So no delegate
  //      press can ever mean "a backup was taken", which is the only thing this document records.
  //   2. THE ONE PRESS IT DID REACH IS A HAZARD. The reminder-frequency segment passes this console's LOCAL
  //      `trinityone.lastBackupAt` (0 on a device that never exported) into setBackupMeta, whose
  //      `at: at || now()` then publishes "backed up just now"; every console takes `max(prev, at)`, so one
  //      delegate changing a dropdown clears the overdue nudge church-wide over a backup nobody took.
  //      That hazard is OLDER than the grant and is still live for the church's own console — raised with
  //      the owner 2026-09-25, not fixed here.
  // Fixing the reader was therefore necessary and not sufficient. What this document needs before it can be
  // delegated is a delegate who can actually EXPORT, and an `at` that cannot be invented by a frequency
  // change. Stays CLEARTEXT and member-readable, which tells any member how long the church has gone
  // without a backup; that was true before this rule and is not changed by it.
  'trinityone/backup-meta:':  { write: 'church',    read: 'members', scope: 'suffix', note: 'church-authored, CLEARTEXT {at, remind}. Church key or its network ONLY: a delegate cannot export at all, so a delegated write can only ever misreport WHEN the church was last backed up' },
  'finance/journal:':         { write: 'steward',   read: 'church',  scope: 'tag',    note: 'append-only, single-writer, relay is the ordering authority' },
  // ARCHITECTURE-AUDIT-2026-07-30 A6. The other three finance docs, from app/stew-finance.jsx — a file the
  // old extraction never read. gateway.mjs gates them explicitly and generically, on BOTH sides:
  //     accept():   if (d.startsWith('finance/')) { const cp = finCp(e); return !!cp && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'finance')); }
  //     canRead():  if (d.startsWith('finance/')) return authed === cp || stewardCan(authed, cp, 'finance');
  //     (2026-11-18, owner: a joined network key reads NO finance; `networkOf(authed, cp) ||` was removed from this line.)
  // so the same church-or-finance-steward rule as the journal, without the seq ordering.
  //
  // ⚠ `read: 'church'` WAS FALSE FOR THESE FOUR TYPES UNTIL 2026-09-16, and the registry existing is how it
  // was found. canRead() had no `finance/` branch at all: the books fell through to the ordinary
  // effective-member rule, and an ordinary member of the church — measured on a live relay — was served
  // every entry, the chart of accounts and the settings. Sealed, so no amount leaked; the d-tag and the
  // created_at are cleartext, so the SHAPE of the books did. The branch above is what made the column true.
  'finance/account:':         { write: 'steward',   read: 'church',  scope: 'author', gatedBy: "d.startsWith('finance/')", note: 'chart of accounts; church-encrypted, relay sees ciphertext' },
  'finance/fund:':            { write: 'steward',   read: 'church',  scope: 'author', gatedBy: "d.startsWith('finance/')", note: 'fund accounting bucket — NOT trinityone/fund:, which is a giving destination and owner-only' },
  'finance/settings':         { write: 'steward',   read: 'church',  scope: 'author', gatedBy: "d.startsWith('finance/')", note: 'finance module settings' },
  'finance/attachment:':      { write: 'steward',   read: 'church',  scope: 'suffix', gatedBy: "d.startsWith('finance/')", note: 'receipt image attached to a journal entry (entry.attachmentRefs). Same church-OR-finance-steward gate as the other finance/ docs; REPLACEABLE, no seq. Encrypted inline image, so the write rule ALSO caps the body at ~300KB (FIN_ATTACHMENT_MAX) — the only finance/ type with a size ceiling, because a thin relay must not become a blob store' },
  'finance/template:':        { write: 'steward',   read: 'church',  scope: 'suffix', gatedBy: "d.startsWith('finance/')", note: 'recurring standing-order/DD TEMPLATE (Phase 3) - console-only side doc, NOT part of the double-entry book (rebuildBook ignores it). REPLACEABLE, opaque id. Church-OR-finance-steward via the generic finance/ accept()+canRead() rules' },
  'finance/reconcile:':       { write: 'steward',   read: 'church',  scope: 'suffix', gatedBy: "d.startsWith('finance/')", note: 'bank-reconciliation match-state (Phase 3) - console-only side doc, NOT part of the book. REPLACEABLE. Church-OR-finance-steward via the generic finance/ rules' },
  // INVOICING / ACCOUNTS RECEIVABLE (Phase 5). Both are REPLACEABLE finance/ side docs (opaque id), metadata
  // only — the MONEY rides the append-only finance/journal (dr AR / cr income at issue; dr bank / cr AR at
  // settlement; a credit note is its own reversing entry), so a same-id overwrite mislabels/loses metadata but
  // CANNOT corrupt the ledger. WRITE is the GENERIC finance/ write prefix (church key OR a finance steward) for
  // BOTH; NO capability widening (CONTEXT constraint 2). The invoice's human number is a FIELD; the doc id is
  // opaque/random. finance/invoice: rides the generic finance/ READ (church / finance-steward; a network peer was served it until 2026-11-18) — it is
  // metadata, not PII. finance/contact: is DIFFERENT: it holds customer PII (hall-hirer names/addresses), so by
  // the owner's decision (2026-10-30) its READ is NARROWED exactly like finance/donor — an EXPLICIT canRead
  // branch ABOVE the generic finance/ read that DROPS networkOf (church key OR finance steward ONLY, never a
  // network peer). WRITE is UNCHANGED (the generic finance/ write prefix already covers it).
  'finance/invoice:':         { write: 'steward',   read: 'church',  scope: 'suffix', gatedBy: 'd.startsWith(FIN_INVOICE_D)', note: 'invoice / credit-note METADATA (Phase 5) - {number, contact, lines, issued, due, credit?, ref?}. Console-only side doc, NOT part of the double-entry book (rebuildBook ignores it); the money rides finance/journal. REPLACEABLE, opaque id. Status (paid/overdue/unpaid) is DERIVED from the journal + due date, never trusted from here. READ is NARROWED like finance/donor + finance/contact (owner 2026-10-30): the explicit canRead branch (d.startsWith(FIN_INVOICE_D)) DROPS networkOf because the doc embeds a customer NAME — church key OR a finance steward ONLY, never a network peer. WRITE is UNCHANGED (the generic finance/ prefix already covers it)' },
  'finance/contact:':         { write: 'steward',   read: 'church',  scope: 'suffix', gatedBy: 'd.startsWith(FIN_CONTACT_D)', note: 'customer / invoice contact (Phase 5) - {name, email?, address?}, customer PII. Console-only side doc, NOT part of the book. REPLACEABLE, opaque id. READ is NARROWED like finance/donor (owner 2026-10-30): the explicit canRead branch (d.startsWith(FIN_CONTACT_D)) DROPS networkOf — church key OR a finance steward ONLY, never a network peer. WRITE is the generic finance/ prefix. Encrypted, so the relay sees only ciphertext. Read test: finance-contact-read-rule.test.mjs' },
  'finance/budget:':          { write: 'steward',   read: 'church',  scope: 'suffix', gatedBy: "d.startsWith('finance/')", note: 'annual budget {year, lines:[{account, fund, amount}]} (Phase 7) - console-only READ OVERLAY, NOT part of the double-entry book (rebuildBook ignores t:budget) and NEVER posted to the journal. REPLACEABLE, opaque id. Church-OR-finance-steward via the generic finance/ accept()+canRead() rules — no explicit branch, no widening' },
  // BILLS / ACCOUNTS PAYABLE (Phase 6). The payable mirror of invoicing. finance/bill: is the bill METADATA
  // (REPLACEABLE, opaque id); the money rides finance/journal accrued through a reserved AP liability account
  // (dr expense/fund, cr AP at receive; dr AP, cr bank at payment). finance/billapproval: is the DUAL-CONTROL
  // approval: a SEPARATE approver-SIGNED doc whose address names the approver, and the relay BINDS that to the
  // signer (accept()'s FIN_BILLAPPROVAL_D branch refuses a write whose signer != the hex in the address — the
  // check-in-arrival pattern). Both keep church-OR-finance-steward; neither widens the Finance capability.
  'finance/bill:':            { write: 'steward',   read: 'church',  scope: 'suffix', gatedBy: 'd.startsWith(FIN_BILL_D)', note: 'bill / accounts-payable METADATA (Phase 6) - {number, supplier, lines, received, due, by?, approved?, receiveSeq}. Console-only side doc, NOT part of the double-entry book (rebuildBook ignores it); the money rides finance/journal, accrued via the reserved AP account. REPLACEABLE, opaque id. Status (paid/overdue/unpaid) is DERIVED from the journal + due date, never trusted from here; `by` is the recorder (dual-control separation anchor), `approved` is the LIGHT-mode flag. READ is NARROWED like finance/invoice + finance/contact (owner 2026-10-30): the explicit canRead branch (d.startsWith(FIN_BILL_D)) DROPS networkOf because the doc embeds a supplier NAME — church key OR a finance steward ONLY, never a network peer. WRITE is UNCHANGED (the generic finance/ prefix)' },
  'finance/billapproval:':    { write: 'steward',   read: 'church',  scope: 'suffix', gatedBy: 'd.startsWith(FIN_BILLAPPROVAL_D)', note: 'dual-control bill approval (Phase 6) - d=finance/billapproval:<billId>:<approverhex>, body {bill, ts}. A SEPARATE approver-SIGNED doc; accept()\'s FIN_BILLAPPROVAL_D branch BINDS the approver named in the address to the event SIGNER (refuses e.pubkey != that hex — the check-in-arrival house pattern), so a finance steward cannot forge an approval attributed to another. Same principal set as every finance/ write (church key OR a finance steward) PLUS the signer bind — NO widening. REPLACEABLE. READ falls to the generic finance/ rule (an attestation, not PII). Test: finance-bill-approval-rule.test.mjs' },
  // DONOR RECORDS (Phase 4b) — the single most sensitive finance doc: a donor's NAME + address + postcode +
  // giving. WRITE is finance-only, covered by the generic finance/ write prefix (accept() L~4573: church key or
  // a finance steward), exactly like the other replaceable finance docs; REPLACEABLE, no seq, OPAQUE id.
  // ⚠ READ IS NARROWER THAN THE OTHER finance/ docs, AND THAT IS THE POINT. The generic finance/ READ rule is
  // `authed === cp || stewardCan(authed, cp, 'finance')` — until 2026-11-18 it ALSO had `networkOf(authed, cp) ||` and served aggregate
  // finance (journal/accounts/funds) to a NETWORK PEER church; the owner withdrew that (HISTORY below). Donor PII must NOT reach a network peer, so canRead()
  // gives finance/donor an EXPLICIT rule ABOVE the generic one (gateway.mjs L~5438) that DROPS networkOf:
  // `authed === cp || stewardCan(authed, cp, 'finance')` — church key OR a finance steward ONLY. Never coupled
  // to members/safeguarding/care. The coarse `read: 'church'` column means "the church's own data, not
  // members'/public" — the same label the other finance docs carry; the PRECISE rule (which DROPS networkOf
  // for donor) is pinned by `gatedBy`, verified against gateway.mjs. Donor-read test: finance-donor-read-rule.test.mjs.
  'finance/donor:':           { write: 'steward',   read: 'church',  scope: 'suffix', gatedBy: 'd.startsWith(FIN_DONOR_D)', note: 'donor record {name, eligible, address?, postcode?, giftAidDeclaredAt?} for giving-by-member + the UK Gift Aid pack. Church-OR-finance-steward READ ONLY — the explicit canRead branch (d.startsWith(FIN_DONOR_D)) DROPS networkOf, unlike aggregate finance/. WRITE is the generic finance/ prefix. REPLACEABLE, opaque id. The donorId tagged on a giving journal posting is permanent + network-readable via the journal, so it is an opaque id and never a name' },
  // ── THE BENEVOLENCE MODULE, given a rule of its own on 2026-09-22 ────────────────────────────────────
  // A PREFIX, not one type: src/steward-manna.src.js builds seven d-tags from it (settings, fund:, request:,
  // vouch:, approval:, record:, testimony:) by concatenation, so none of them ever appears as a whole
  // literal. It was UNDECLARED, and at 6b6e66d it therefore fell to the member catch-all — measured: an
  // ordinary member, and a steward of a CO-TENANT church, were both ACKed writing `trinityone/manna-fund:`.
  //
  // CHURCH KEY (or its network) ONLY, AND THAT IS A CHOICE RATHER THAN CAUTION DRESSED UP. Three reasons,
  // in the order they decided it:
  //   1. The module is LOCKED for the pilot — app/stew-manna.jsx says so on the toggle itself ("Manna is
  //      locked during the pilot"), so the church key is the only author that can exercise any of it today.
  //      Church-key-only restores exactly the pre-6b6e66d behaviour for the only real author and loses
  //      nothing that works.
  //   2. ONE PREFIX RULE WOULD BE ONE GRANT OVER SEVEN SUB-TYPES OF VERY DIFFERENT SENSITIVITY. A
  //      `manna-settings` is a policy dial; a `manna-request:` NAMES A PERSON ASKING THE CHURCH FOR MONEY,
  //      and `vouch:`/`approval:`/`record:` are who spoke for them, who agreed and what was paid. Writing
  //      one rule across all seven is precisely the "a rule nobody chose" this file exists to stop, and a
  //      stem is the worst possible place to make that mistake because nothing goes red when it is wrong.
  //   3. The obvious candidate when the module ships is FINANCE — MANNA_CAP in src/steward-manna.src.js is
  //      'finance', and encSeal('finance', …) already wraps the content under the finance-capability key, so
  //      a finance steward could produce a readable document. That decision is deliberately NOT made here:
  //      it belongs to the day the module ships, with its own screens in front of it. Widening a relay rule
  //      later is one line; a grant made early over a benevolence request naming somebody in need is not
  //      recoverable.
  // ⚠ ONE THING THIS DOES NOT FIX, recorded so nobody reads the entry as complete. The d-tags are CLEARTEXT
  // while the content is sealed, so `manna-request:<id>` tells an ordinary member how many benevolence
  // requests the church is carrying. That is the same shape as the finance/ read defect found on 2026-09-16
  // and it is a READ question — canRead has no branch here either. Changing a read gate is this codebase's
  // blank-screen failure class and belongs in its own package; it is NOT closed by the write rule above.
  'trinityone/manna-':        { write: 'church',    read: 'members', scope: 'tag',    note: 'benevolence module (7 sub-types built from this stem), self-encrypted under the finance key. OWNER-ONLY WRITE while the module is locked for the pilot — see the block above for why one prefix grant was refused' },

  // ── a member's OWN data (MyData) ──────────────────────────────────────────────────────────────────────
  // A6, and the ten-missing-types finding is really about these six. They are published by src/mydata.src.js
  // to EVERY relay in the pool — signed with the member's own key, NIP-44 sealed to themselves, and carrying
  // NO church tag of any kind (`tags: [['d', SYNC[key].d]]`, nothing else).
  //
  // That last detail is what decides the read policy: with no church to resolve, the only rule in canRead
  // that can serve them is "your own event is always readable by you", and everything else falls to
  // default-DENY. The gate names them in its own comment for exactly this reason.
  //
  // THESE ARE THE TYPES WHOSE EXPOSURE WAS SECURITY-AUDIT-2026-07-20 C1: they used to publish priv:false —
  // signed, timestamped, PLAINTEXT — and an anonymous REQ for `#d=trinityone/highlights` returned a list of
  // every member pubkey with the verses each had marked. `settings` compounded it by carrying plansFollowed,
  // which binds a pubkey to a specific congregation. Both halves of that fix (encrypt here, default-deny at
  // the relay) are in place; declaring them is the third half — so the next person to touch this cannot
  // reintroduce it without something going red.
  // RE-ADDED 2026-12-15 (owner reversal of D1): the six below sync again, encrypted, same policy as chatseen.
  // REMOVED 2026-09-29: bookmarks, highlights, notes, journal, prayer, settings — the MyData module
  // (src/mydata.src.js → vendor/mydata.js) no longer ships any of these d-tag prefixes. Only
  // trinityone/chatseen survives. The C1 exposure is closed: if any of these are ever reintroduced,
  // the "undeclared types" test will catch them before they ship without a relay rule.
  // F17, 2026-07-30. Which messages this member has already read: {groupSlug: unixSeconds}. Added so the marks
  // survive a locked-boot wipe — they are deleted from the device on lock (the slugs name the church's groups)
  // and restored from here on unlock. Same shape and policy as the five above: member writes, author-only
  // reads, no church tag, NIP-44 sealed to themselves. It names GROUPS, so it is the most church-revealing of
  // the MyData set — author-only is doing real work here, not just tidiness.
  'trinityone/highlights':           { write: 'member',    read: 'author',  scope: 'none', gatedBy: 'authed === e.pubkey',   note: 'personal doc, NIP-44 self-sealed, synced across the member\'s devices (owner reversal of D1, 2026-12-15)' },
  'trinityone/bookmarks':            { write: 'member',    read: 'author',  scope: 'none', gatedBy: 'authed === e.pubkey',   note: 'personal doc, NIP-44 self-sealed, synced across the member\'s devices (owner reversal of D1, 2026-12-15)' },
  'trinityone/notes':                { write: 'member',    read: 'author',  scope: 'none', gatedBy: 'authed === e.pubkey',   note: 'personal doc, NIP-44 self-sealed, synced across the member\'s devices (owner reversal of D1, 2026-12-15)' },
  'trinityone/journal':              { write: 'member',    read: 'author',  scope: 'none', gatedBy: 'authed === e.pubkey',   note: 'personal doc, NIP-44 self-sealed, synced across the member\'s devices (owner reversal of D1, 2026-12-15)' },
  'trinityone/prayer':               { write: 'member',    read: 'author',  scope: 'none', gatedBy: 'authed === e.pubkey',   note: 'personal doc, NIP-44 self-sealed, synced across the member\'s devices (owner reversal of D1, 2026-12-15)' },
  'trinityone/settings':             { write: 'member',    read: 'author',  scope: 'none', gatedBy: 'authed === e.pubkey',   note: 'personal doc, NIP-44 self-sealed, synced across the member\'s devices (owner reversal of D1, 2026-12-15)' },
  'trinityone/devices':              { write: 'member',    read: 'author',  scope: 'none', gatedBy: 'authed === e.pubkey',   note: 'device registry — self-encrypted device list per member' },
  'trinityone/chatseen':      { write: 'member',    read: 'author',  scope: 'none', gatedBy: 'authed === e.pubkey',   note: 'F17: unread marks, keyed by group slug — restored after a locked-boot wipe' },
  'trinityone/wallet:':       { write: 'member',    read: 'author',  scope: 'none', gatedBy: 'authed === e.pubkey',   note: 'Cashu wallet: mint+proofs mirrored so a reinstall restores the balance. NIP-44 self-sealed, author-only read' },
});

// Types the CLIENTS use that the relay has no explicit rule for. They fall through to generic rules, which
// were measured on 2026-07-29 and are acceptable — but nobody chose them, and that is the point of listing
// them here. Anything ADDED to this list is a decision someone has to make on purpose.
//
// ⚠ IT WENT FROM FIVE ENTRIES TO ONE ON 2026-09-22, and what that cost is why the paragraph above stays as
// written. `efe2dbe` closed the member catch-all, and the six types that had been living on it — sermon:,
// msgtags, manna-, mediakey:, backup-meta:, relays — went from "any member of any church on the box may
// write this" straight to "only the church key may", in one commit, with one of the six named in its
// message. Measured on a live two-church relay, both directions, before anything else was changed:
//
//     actor                                       6b6e66d   efe2dbe
//     church key                                  ACK       ACK
//     steward of THIS church who ALSO joined it   ACK       NO      <<< the delegated console, silently
//     steward of ANOTHER church                   ACK       NO
//     ordinary member                             ACK       NO
//
// The middle row is the one that mattered. The normal shape of a delegated steward is somebody who is also a
// member of the church they help, and the console publishes five of the six through feChurch — which signs
// with the STEWARD'S OWN KEY. So the catch-all's closure was right about the bottom two rows and wrong about
// the middle one, and the answer was never to reopen it: it was to give the six the rules they had never
// been given. All six are declared above now, each with the authority it needs and the reason for it. The
// one entry left below is the one whose generic answer really was chosen and checked.
//
// ⚠ AND THE MIDDLE ROW IS ONLY HALF RIGHT, WHICH TOOK ONE MORE DAY AND A SECOND MEASUREMENT TO FIND.
// "Give the delegated console back what it lost" is the correct instinct and it only works where a READER
// will serve the result. Of the three grants written for a steward on 2026-09-22, exactly one — msgtags —
// is read by `#church:[cp]` and therefore reaches a congregation. `sermon:` and `backup-meta:` are read by
// `authors:[cp]`, so a steward-signed copy was stored and served to nobody, the publishing console
// included: the ACK replaced an honest error with silence. Both were withdrawn to church-key-only the same
// day (owner's decision), and their entries above carry the zero-row measurement. THE RULE THIS LEAVES
// BEHIND: a write grant is worth nothing until a reader accepts the signature it produces, so measure the
// reader before widening the door.
//
// ⚠ ONE OF THE TWO WAS RE-GRANTED 2026-09-25, READER FIRST — AND ONLY ONE. Option A in
// PLAN-delegated-steward-publishing.md taught all four sermon: readers and the one backup-meta: reader to
// accept a rostered steward's `['church', cp]` tag, keep one version per author, and show only the newest
// one a currently-held roster still trusts. `sermon:` kept that grant. `backup-meta:` did NOT: fixing its
// reader turned out to be necessary and not sufficient, because a delegate cannot export a backup in the
// first place, so no delegated write to it can ever mean what the document records (see its entry above).
// THE RULE THAT ADDS: a reader that will serve the result is the FIRST question, not the only one. The
// second is whether the press a delegate can actually reach produces a true statement.
export const UNDECLARED = Object.freeze({
});

// ── THE NAMES THE RELAY GATES BY. ARCHITECTURE-AUDIT-2026-07-30, rec 2's deferred second half ────────────
// scripts/gateway.mjs used to define all 50 of these itself, as its own `const GROUP_D = 'trinityone/group:'`
// literals. That is the defect rec 2 was written about: a typo there is not a build error — it is a document
// the relay gates under one name while a client publishes under another, and NOTHING FAILS LOUDLY.
//
// The spine now takes its vocabulary from here, through k(), which refuses anything this file has not
// declared. A mistyped or undeclared name is now a THROW AT RELAY STARTUP, before it serves a request.
//
// WHAT THIS DELIBERATELY IS NOT: accept()/canRead() keep their own rules. The write/read/scope columns above
// are a SUMMARY — the real rules carry dozens of special cases (single-writer seq on the finance journal,
// cross-church group binding, recipient-only care skips, the guardreq content-vs-signer check). Deriving
// authorization from a summary would mean rewriting the security spine out of a simplification: a far larger
// and more dangerous change than the one this fixes. NAMES here; POLICY there.
//
// The strings appear twice — once as a DOC_TYPES key, once here — and k() is what makes that safe: the second
// occurrence is CHECKED against the first at module load. Building DOC_TYPES out of these constants would
// remove the duplication, but it means rewriting 61 keys where any slip silently changes a live d-tag.
// Checked duplication now; single-occurrence is a later tidy-up that deserves its own test.
//
// ⚠ THE ONE EXCEPTION, made on purpose on 2026-09-22 (owner: option B, "do it before we push to GitHub"):
// MEMBER_WRITABLE_TYPES below IS derived from the `write` column, and accept()'s member catch-all reads it.
// It is safe where deriving a grant would not be, because it only ever NARROWS: an ordinary member reaching
// the catch-all is refused unless the d-tag matches a type this file calls member-writable, and a type absent
// from the list is refused, never granted. The per-type POLICY still lives in accept() — the suffix-equals-
// author rules, the caps, the minor checks, the church-key and network-key exemptions — and a type being on
// this list grants nothing an accept() branch has already refused. Why it exists: without it the catch-all
// admitted ANY d-tag from ANY member of any church on the box, which is how `voice:` shipped writable by
// every member and how `share:`/`pubevent:` were caught the same week. See
// scripts/relay-refuses-undeclared-member-doc-types.test.mjs, which derives the same list independently and
// writes one document of every type as a member.
const k = (s) => {
  if (!(s in DOC_TYPES) && !(s in UNDECLARED)) {
    throw new Error('trinity-doc-types: "' + s + '" is not a declared document type. Declare it here — with who '
      + 'may write it, who may read it and how its owning church resolves — before the relay gates by it.');
  }
  return s;
};

export const D = Object.freeze({
  GROUP:          k('trinityone/group:'),
  FUND:           k('trinityone/fund:'),
  MEMBER:         k('trinityone/member:'),
  PLAN:           k('trinityone/plan:'),
  DEVO:           k('trinityone/devotional:'),
  PLANNING:       k('trinityone/planning:'),
  ROTA:           k('trinityone/rota:'),
  CATEGORY:       k('trinityone/category:'),
  ROSTER:         k('trinityone/roster:'),
  SERVICE:        k('trinityone/service:'),
  EVENT:          k('trinityone/event:'),
  REQUEST:        k('trinityone/request:'),
  FIN_JOURNAL:    k('finance/journal:'),
  FIN_ATTACHMENT: k('finance/attachment:'),
  FIN_DONOR:      k('finance/donor:'),
  FIN_CONTACT:    k('finance/contact:'),
  FIN_INVOICE:    k('finance/invoice:'),
  FIN_BILL:       k('finance/bill:'),
  FIN_BILLAPPROVAL: k('finance/billapproval:'),
  ROOM:           k('trinityone/room:'),
  BOOKING:        k('trinityone/booking:'),
  RUNSHEET:       k('trinityone/runsheet:'),
  RELAYS:         k('trinityone/relays'),
  RELAYS_REMOVED: k('trinityone/relays-removed'),
  RELAYPREFS:     k('trinityone/relayprefs'),
  RELAY_NET:      k('trinityone/relay-net'),
  NETWORK:        k('trinityone/network:'),
  BLOCKED:        k('trinityone/blocked:'),
  PIN:            k('trinityone/pin:'),
  PINSERMON:      k('trinityone/pinsermon:'),
  // The five names the spine gained on 2026-09-22, when the six catch-all types were given rules of their
  // own. MEDIAKEY and RELAYS were already here — they were named and then never branched on, which is the
  // half-wiring the `voice:` note above warns about: a name in D is not a rule in accept().
  SERMON:         k('trinityone/sermon:'),
  MSGTAGS:        k('trinityone/msgtags'),
  MANNA:          k('trinityone/manna-'),
  BACKUPMETA:     k('trinityone/backup-meta:'),
  HIDE:           k('trinityone/hidden:'),
  MINORS:         k('trinityone/minors:'),
  APPROVED:       k('trinityone/approved:'),
  CLEARANCE:      k('trinityone/clearance:'),
  GUARDIANS:      k('trinityone/guardians:'),
  GUARDNOTICE:    k('trinityone/guardnotice:'),
  RSVP:           k('trinityone/rsvp:'),
  REQREPLY:       k('trinityone/reqreply:'),
  UNAVAIL:        k('trinityone/unavail:'),
  NAMEKEY:        k('trinityone/namekey:'),
  NAME:           k('trinityone/name:'),
  PUSHTOKEN:      k('trinityone/pushtoken:'),
  CAREKEY:        k('trinityone/carekey:'),
  GROUPKEY:       k('trinityone/groupkey:'),
  FINANCEKEY:     k('trinityone/financekey:'),
  CHECKINKEY:     k('trinityone/checkinkey:'),
  CHECKIN:        k('trinityone/checkin:'),
  CHECKINHELPER:  k('trinityone/checkinhelper:'),
  CHECKINPERM:    k('trinityone/checkinperm:'),
  CHECKINARRIVAL: k('trinityone/checkinarrival:'),
  GUARDREQ:       k('trinityone/guardreq:'),
  NOPHOTO:        k('trinityone/nophoto:'),
  MEDIAKEY:       k('trinityone/mediakey:'),
  JOINPOLICY:     k('trinityone/joinpolicy:'),
  SHARE:          k('trinityone/share:'),
  PUBEVENT:       k('trinityone/pubevent:'),
  PUBVERSE:       k('trinityone/pubverse:'),
  ADMITTED:       k('trinityone/admitted:'),
  RESEAT:         k('trinityone/reseat:'),
  // Who signs what the church sends — a display by-line, church-signed. Deliberately its OWN document rather
  // than a field on the roster: a name is cosmetic, a roster is authority, and a bug in one must never be able
  // to damage the other.
  VOICE:          k('trinityone/voice:'),
  STEWARDS:       k('trinityone/stewards:'),
  STEWARDREQ:     k('trinityone/stewardreq:'),
  STEWARDREVOKE:  k('trinityone/stewardrevoke:'),
  MEALS_SETTINGS: k('trinityone/meals-settings'),
  BIBLE_API:      k('trinityone/bible-api'),
  BIBLE_API_KEY:  k('trinityone/bible-api-key'),
  ROTA_SETTINGS:  k('trinityone/rota-settings'),
  VERSE_PROMPT:   k('trinityone/verse-prompt'),
  NEED:           k('trinityone/care:'),
  SLOT:           k('trinityone/careslot:'),
  SKIP:           k('trinityone/careskip:'),
  AVAIL:          k('trinityone/careavail:'),
  NETANN:         k('trinityone/netann:'),
  NETEVENT:       k('trinityone/netevent:'),
  NETKEY:         k('trinityone/netkey:'),
  NETKEYC:        k('trinityone/netkeyc:'),
  CAREREQ:        k('trinityone/carereq:'),
  CARETEAM:       k('trinityone/careteam:'),
  CAREREQSTATUS:  k('trinityone/carereqstatus:'),
  CARECHAT:       k('trinityone/carechat:'),
  SAFE:            k('trinityone/safe:'),
  SAFETY:         k('trinityone/safetycheck:'),
});

export const ALL_PREFIXES = Object.freeze([...Object.keys(DOC_TYPES), ...Object.keys(UNDECLARED)]);

// THE TYPES AN ORDINARY MEMBER MAY WRITE — the one derivation from the columns, explained above k(). Every
// declared type whose `write` is 'member', plus the wallet, which is UNDECLARED but member-authored (its own
// note says so). A prefixed name (ending in ':') matches a d-tag by prefix; a bare name matches exactly —
// that is the caller's job (memberDocTypeOk in scripts/gateway.mjs); this is only the list. Built once, here,
// so the relay never reads DOC_TYPES itself.
export const MEMBER_WRITABLE_TYPES = Object.freeze([
  ...Object.keys(DOC_TYPES).filter(p => DOC_TYPES[p].write === 'member'),
]);

// Look a d-tag up. Returns the declaration, or null for an unknown type — which is the answer that should
// make a caller stop and think rather than guess.
export function describe(dtag) {
  const d = String(dtag || '');
  for (const p of Object.keys(DOC_TYPES)) if (d === p || d.startsWith(p)) return { prefix: p, declared: true, ...DOC_TYPES[p] };
  for (const p of Object.keys(UNDECLARED)) if (d === p || d.startsWith(p)) return { prefix: p, declared: false, note: UNDECLARED[p] };
  return null;
}
