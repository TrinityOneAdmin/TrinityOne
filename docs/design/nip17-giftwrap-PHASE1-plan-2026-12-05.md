# NIP-17 gift-wrap DMs — Phase 1 build plan (adult↔adult, Option A)

**Branch:** `sec/tier2-nip17-giftwrap-2026-12` off main @57be7765. **Date:** 2026-12-05.
**Keeps** `docs/design/nip17-giftwrap-plan.md` (July) for the "why". **This file is the build spec.**
**Status:** audited (Opus plan-audit 2026-12-05, 11 findings folded in below), owner-approved scope
(adult↔adult only, 2026-12-05). Build in audited chunks (§8). No feature code written yet.

Line numbers verified against current main-tree files 2026-12-05.

---

## 0. Goal & scope

Remove the private **communication graph** (who-DMs-whom, when) from the relay's *stored* data for **adult↔adult
1:1 DMs**. **Any DM where either party is a minor in any governing church stays on `kind:4`** — unchanged — so
the load-bearing read-gate child-safety control (`canRead`, below) is fully preserved for minors. Group chat out
of scope. Phase 1 = **Option A** (connection-authed, stored-anonymous) + recipient-only read gate + **double-send**
legacy kind-4 for backwards compatibility. **No anonymous/Tor publish** (Option B) — see §2.

**Why the split (the central safeguarding fact):** for kind-4 the **read gate is the load-bearing** child-safety
control — `canRead` (gateway.mjs:6489) re-runs `safeguardAllows` on *every read* and refuses a minor↔uncleared-adult
DM "to EVERYONE, incl. the parties," *because* `accept()` is bypassed on `/import` and relay-to-relay sync
(gateway.mjs:3110, 3422, 3437, 4730 — a forged copy can arrive by replication and sit). Gift-wrap hides the sender
from the read gate too, so for a `1059` `canRead` cannot re-check. Enforcing child-safety only at the write gate
(the codebase's explicit "mirror; the read check is the load-bearing one", :6395) would remove the primary control
for minors. Therefore minors never use `1059`; adults do.

---

## 1. The three NIP-59 layers (what a wrapped send builds)

1. **Rumor** `kind:14` — the real message, **unsigned**.
2. **Seal** `kind:13` — rumor NIP-44-encrypted to recipient, **signed by the real sender sk**.
3. **Gift wrap** `kind:1059` — seal NIP-44-encrypted to recipient, **signed by a fresh random one-time key**,
   `p`-tagged to recipient, `created_at` randomized up to ~2 days back. Published event. A **second** wrap is
   published to the **sender themselves** (to read own sent DMs).

---

## 2. Conflicts & resolutions (C1–C5 + audit findings)

- **C1 write-gate vs anonymous sender → Option A.** Member NIP-42-auths the connection; publishes the `1059`
  (random author); relay accepts because the *connection* is member-authed. Stored data has no sender.
- **C2 read gate → recipient-only, + minor-recipient refusal.** `canRead(1059)` serves only to the authed `p`-tag
  recipient, AND refuses to serve a `1059` to a recipient who is a minor (restores a read-gate backstop for the
  recipient-is-minor case). The `canRead` 1059 branch ALONE drives the NIP-42 auth-challenge — **add no separate
  trigger list** (finding 10; the challenge at :11409 is derived from `!canRead(...)` at :11378 specifically to
  avoid a drifting second list).
- **C3 retention vs randomized `created_at`.** Cull `1059` by **received-order** (an explicit monotonic `inserted`
  column, or implicit `rowid`), not `created_at`. Client sorts the thread by the **rumor** timestamp.
- **C4 fetch cost + C3 flood (finding 8).** Recipient fetches every `1059` `#p`-tagged to them; since-cursor, lazy
  decrypt, **and a per-(sender,recipient) cap, not only per-church** — else an authed member of church X can flood
  a victim in X and evict X's oldest-received 1059s first.
- **C5 safeguarding (two-gate enforcement of the adult↔adult split).**
  - **Write gate** (`accept`, via `ws._auth`): refuse a `1059` unless the connection is member-authed AND
    **neither the authed sender NOR the `p`-tag recipient is a minor** in any governing church (both checkable via
    the relay's minors list). This is where the adult↔adult rule is enforced; it is not client-chosen.
  - **Read gate** (`canRead`): refuse to serve a `1059` to a minor recipient (above).
  - **Minors stay on kind-4** → their existing load-bearing read-gate safeguard is untouched.
  - **Residual (narrow, named):** a minor-sender→adult-recipient `1059` injected via sync/import from a
    stale/rogue relay is not caught relay-side (sender hidden; recipient is an adult). Bounded: honest clients send
    minors' DMs as kind-4, so a minor-sender `1059` is anomalous; the write gate refuses it on the honest path.
    **Secondary mitigation:** the recipient client, which sees the real sender after unwrapping, refuses to display
    a `1059` whose unwrapped sender fails `safeguardAllows` (never the sole guarantee — CLAUDE.md rule 1).
  - **Hard constraint:** no anonymous/Tor DM publish until a safeguarding-preserving design exists.
- **Client transport choice.** Members cannot read the minors list, so the client does **not** decide adult-vs-minor:
  it always double-sends (kind-4 + an attempted `1059`); the **relay** accepts the `1059` only for adult↔adult and
  silently drops it otherwise, leaving the kind-4 leg. No minors-list read on the client.

---

## 3. Relay (`scripts/gateway.mjs`, `scripts/event-store.mjs`)

**R1 — write gate.** Add an `authed` param to `accept()` (today `function accept(e)` :5380; precedent
`canRead(e, authed)` :6485); pass `ws._auth` at the sole ws caller :11237 (confirm no other callers in the commit,
rule 2). Replace `if (k===1059||k===1060) return false` (:6399) with, for `k===1059`:
  - require `authed` truthy and `isMember(authed, recipientChurch)` — use the **same `isMember` predicate the kind-4
    gate uses, NOT `effMemberOf`** (finding 4: `effMemberOf(church,church)` is false, which would break the console
    church→member wrap; `isMember` lets the church key through, mirroring kind-4);
  - `target = p-tag`; refuse if `isMinorAnywhere(authed)` OR `isMinorAnywhere(target)` (adult↔adult only);
  - refuse if `dmBlockedBetween(authed, target)`;
  - else accept. Keep `1060` blocked.
  - Note: `accept()` is bypassed on `/import` + relay sync (the C5 residual); do not claim this gate holds on disk.

**R2 — read gate.** In `canRead(e, authed)` add a `k===1059` branch before the public tail: serve only if
`authed === p-tag recipient` AND recipient is not a minor. No separate auth-challenge list (finding 10).

**R3 — church attribution.** Extend `resolveChurch` (:4483) / `isPersonDm` (:4473): a `1059` is attributed by the
**recipient only** — church = `churchesOf(dmPeer(e))` (lowest pubkey if several — note the sync consequence,
finding 11; `''` if none → not synced, acceptable for an unattributable wrap). Add `1059` to `relabelTarget`
(:4559) so `reattribute`/`relabel` (event-store.mjs :355/:372) stay correct across membership changes.

**R4 — retention.** Add received-order culling for `1059` (monotonic `inserted` column or `rowid ASC`) so a wrap
with an old randomized `created_at` is not culled before genuinely-older events; per-church budget still applies;
add the per-(sender,recipient) cap (finding 8 — but the stored event has no sender; cap per-recipient + a
rate-limit on the authed connection at write time instead).

## 3b. Notifications (findings 2 & 3 — NOT optional)

- **Background reader** `plugins/trinity-directpush/js/bg-entry.js:186` has its own `{kinds:[4],'#p':[pub]}`
  subscription (DM_KIND=4 :17) to wake the phone + count unread, and drops blocked senders at :238 by sender pubkey.
  A `1059` never matches it. Add a `{kinds:[1059],'#p':[pub]}` subscription + **NIP-44 unwrap in the background JS
  context**; unread-count works on the recipient p-tag; the sender-based blocklist drop can't run in bg (sender
  hidden) — rely on the relay read gate (`dmBlockedBetween`) to withhold blocked-pair wraps instead. During
  transition the kind-4 leg still wakes the phone; the 1059 bg path must land before the kind-4 leg is dropped.
- **Push-forward** `maybePushMessage` gateway.mjs:4251 is `kind===4` only and deep-links `?dm=<author>`. Add a
  `1059` branch: a **generic "new direct message" push with NO sender and NO sender deep-link** (the relay can't
  know the real sender). Keep kind-4 push during transition.

---

## 4. Member app (`src/fellowship.src.js`)

**M1 — `sendDM` (:6698):** build rumor(14)→seal(13)→wrap(1059) to recipient **and** a self-wrap; publish both,
**plus** the legacy kind-4 (double-send). The kind-4 leg carries a **shared correlation id tag equal to the rumor
id** so new clients dedup the two legs (finding 6 — the kind-4 event id ≠ rumor id, so there must be an explicit
shared id). Helpers: fresh one-time key per wrap; `created_at` randomizer (≤2 days); NIP-44 seal/wrap.

**M2 — offline outbox:** wrap **once** at compose, queue the finished `1059` + self-wrap + legacy kind-4, flush
**verbatim** (`_outbox` :4160, `_outboxFlush` :4737; keep stable id/created_at for echo-dedup). Fix `_mine` (:4137,
used :4746 and `outboxForPeer` :6632): a `1059` has a random author so `evt.pubkey===pub` is false — track DM-ness
+ peer on the outbox item (it already carries `peer`), don't infer ownership from `evt.pubkey`. Retry must NOT
re-wrap (new key → new id → breaks dedup). **Pre-publish auth (finding 5):** lazy-auth fires only on a withheld
READ (:11409); a publish-only socket has `ws._auth` unset → the relay refuses the `1059`. The client must complete
NIP-42 before publishing a `1059` (explicit pre-auth, or a gated read first). `_dmPlain` (:4149) still holds
plaintext for the pending bubble.

**M3 — read paths (BOTH; feed `_dmSeen`):** add `{kinds:[1059],'#p':[pub]}` + unwrap to `subscribeThread` (:6719,
filters :6794) and `subscribeDMs` (:6809, filters :6838). Unwrap NIP-44(wrap→seal) → verify seal sig →
NIP-44(seal→rumor); group by **decrypted** sender; sort by **rumor** ts; **dedup** the legacy kind-4 twin by the
shared correlation id (M1). Both still feed `_dmSeen` (:6786, :6831) / DMSEEN cursor (:3003).

**M4 — DM reactions (finding 7, MUST close):** today kind:7 reactions are authored by real keys + p-tag the peer
(:6796-6797) → re-leak the edge. Carry DM reactions as a **rumor kind inside a `1059`** (adult↔adult only, same
gate); keep reading legacy kind:7 for old history. Not optional — leaving kind:7 defeats the graph-removal goal.

**M5 — `deleteOwnDM` (:6932, finding 7):** it retracts a kind-4 via an author-gated kind-5; a `1059` is signed by a
throwaway key the sender can't reproduce, so a sent wrap can't be unsent that way. Design a self-wrap deletion
(e.g. the sender keeps a deletable self-wrap keyed to their real key, or accept that unsend only removes the local
copy + the kind-4 leg in Phase 1). Decide in chunk-4 audit; must be listed, not silently dropped.

---

## 5. Console (`src/steward.src.js`) — church↔member DM

Mirror §4 in the console's own copies (confirmed it sends+reads 1:1 DMs): `sendDM` (:13186) + its outbox
`_sOutbox`/`_sOutFlush` (M1/M2 treatment incl. pre-auth + correlation id); `subscribeDMThread` (:13208, filters
:13233) and `subscribeDMConvos` (:13248, filters :13275) add the `{kinds:[1059],'#p':[churchPub]}` sub + unwrap;
`reactDM` (:13200) → M4. The church key is a party; R1's `isMember` (not `effMemberOf`) lets it through, and
`safeguardAllows`/minor checks treat the church key as non-minor.

---

## 6. Backwards compatibility

Double-send + read-both, dedup on the shared correlation id. Old relay rejects the `1059` (:6399) but takes the
kind-4 → no DM lost; new relay takes both. Old client reads the kind-4 leg. Drop the kind-4 leg only when telemetry
shows all pilot clients are on the gift-wrap build AND the 1059 background-notification path has shipped (§3b).

---

## 7. Tests (point-of-use, rule 1)

- **Deanon sim (pass/fail bar):** a seized relay's stored `1059` set for adults reveals only p-tag recipients +
  random authors + randomized times — no sender, no graph. Must also show kind-7 reactions and the push path leak
  nothing (findings 7/2/3).
- **Safeguarding WRITE gate:** a minor's authed connection cannot publish a `1059` to anyone; nobody can publish a
  `1059` to a minor recipient; an unauthed connection cannot publish a `1059`. Adult↔adult accepted. (Real relay,
  `child-dm-needs-safeguarding-cap.test.mjs` style.)
- **Safeguarding READ gate:** `canRead` withholds a `1059` from a non-recipient AND from a minor recipient (C2).
- **Minor DMs untouched:** a minor↔uncleared-adult kind-4 is still refused on read (regression guard that the
  load-bearing gate is intact).
- **Round-trip:** A→B adult wrap decrypts for B and A (self-wrap); thread ordering by rumor ts.
- **Transition / dedup:** new↔new via double-send shows each message ONCE (correlation-id dedup); old↔new both
  readable; no DM lost.
- **Retention:** a new wrap with an old randomized `created_at` is not culled before genuinely-older; per-recipient
  cap holds; a flood doesn't evict a victim's unread wraps unboundedly.
- **Console:** church↔member adult wrap round-trips console↔member app.
- **Notifications (device, rule 6):** a gift-wrapped adult DM actually wakes the phone + increments unread + pushes
  a generic notice — only provable on-device.

---

## 8. Build order (audit every two per rule 5; builders Sonnet, auditors Opus)

1. Relay R1+R2 (adult↔adult write + recipient-only/minor read gate) + safeguarding write/read tests → Opus audit.
2. Relay R3+R4 (attribution + received-order retention + caps) + attribution/retention tests → Opus audit.
3. Member app M1+M3 (send+read, correlation-id dedup, no reactions yet) + round-trip/transition/deanon → Opus audit.
4. Member app M2 (outbox + pre-auth) + M4 (reactions) + M5 (delete) → Opus audit.
5. Relay §3b + app/bg §3b notifications → Opus audit, then device check.
6. Console §5 → Opus audit.
7. Full point-of-use suite + deanon sim; then the **device round** (the reason it's its own branch).

---

## 9. Residuals / risks (for each chunk audit)

- C5 minor-sender→adult `1059` via sync/import from a non-enforcing relay (§2) — bounded; client-side display check
  as secondary.
- Background NIP-44 unwrap on iOS/Android (§3b) — real platform work; notifications depend on it before kind-4 drop.
- Outbox wrap-once/verbatim (M2); reactions-as-rumor (M4); self-wrap delete (M5).
- Fetch cost on 2G (C4); `1060` stays blocked.
