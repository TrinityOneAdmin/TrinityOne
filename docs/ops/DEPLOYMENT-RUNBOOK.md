# TrinityOne — Deployment runbook (the ordered steps)

The step-by-step companion to `RELEASES.md` (which holds the *policy*, the key custody, and the
trust-route detail). This file is the **order of operations** so a session stops re-deriving it.
First written 2026-11-28 after a release where the tester (Claude) rediscovered every trap below from
scratch. If you learn a new trap, add it here.

---

## 0. The three surfaces (know which you're touching)

| Surface | What it is | Serves | Updated by |
|---|---|---|---|
| **Cloudflare Pages** (`trinityone-7qp.pages.dev`) | the public PWA / web app | the browser app shell, `sw.js`, `apk-latest.json`, the APK downloads | `scripts/release.sh` (web half) → `wrangler pages deploy … --branch production` |
| **This dev box** (`:8000`, tailnet `trinityone`) | **a8's release ORIGIN** + the live Living-Word funnel | signs the server bundle + holds the fresh APKs in `relay/apks/` | `release.sh` writes the files; it builds the a8 bundle from the **`main`** git ref on demand |
| **a8** (`app.trinityone.church`, box `trinityone-master-01`) | the pilot central relay/gateway (a **separate** machine) | the member/steward app to the pilot church, `/install` | the owner clicks **"Update now"** on a8's relay panel → a8 pulls the signed bundle + member/steward APKs from this box |

`app.trinityone.church` is **a8's gateway, not Pages.** `trinityone-7qp.pages.dev` is Pages. They are
different boxes serving (briefly) different versions during a release — that is normal, not a bug.

---

## ⚠ The traps that cost a session every time

1. **CUT THE RELEASE FROM `main`, NOT `integration`.** a8 builds its bundle from the **`main`** ref
   (`RELEASE_REF` in `gateway.mjs`, default `main`). If your release-mechanics commits (sw-cache bump,
   `apk-latest.json`) land on the integration branch, `main` ships the *old* sw-cache + apk version and
   a8 deploys stale. **`git checkout main` before you run `release.sh`.** If you already committed on the
   wrong branch, `git cherry-pick` the sw-bump + apk-latest commits onto `main` (the APKs don't need
   rebuilding — `/install`/gateway changes aren't in them).
2. **`versionName` is not `0.9.x` with a small x — it's `0.9.72`+.** It lives in
   `android/app/build.gradle` (gitignored, disk-only). Read it first; bump to the next patch. Setting a
   lower number silently regresses the displayed version.
3. **`release.sh` as-shipped crashed under `set -u`** (`$DIR` undefined at the APK-sign step) and used an
   undefined `warn()`. Both fixed 2026-11-28. If you see `DIR: unbound variable`, your tree predates that.
4. **The full `npm test` gate in `release.sh` aborts on the suite's known standing-reds/flakes.** Use
   **`--skip-tests`** *after* you've confirmed the suite is green-bar-known-flakes and that
   `vendor-freshness.test.mjs` passes on its own (that's the one the gate actually protects — stale
   financial-statement bundles). Never `--skip-tests` on an unverified tree.
5. **`release.sh`'s last step is `systemctl --user restart trinity-gateway` — but that unit is INACTIVE.**
   The live `:8000` is a **hand-run** node process (the LW funnel). So the script's restart is a no-op /
   mismatch. Run **`--no-gw`** and restart `:8000` deliberately only if you actually changed gateway code
   that must go live on the funnel (it serves static files — sw/APKs — fresh without a restart; only
   `gateway.mjs` *code* changes need one). The funnel is live LW data — treat a restart with care.
6. **`release.sh` prints `live: https://trinityone.pages.dev` — that's the WRONG/stale URL.** The real
   production domain is `trinityone-7qp.pages.dev`. Verify against that, and against the per-deploy hash
   URL `wrangler` prints.
7. **The finance APK is NOT auto-pulled by a8.** `relay-update.sh` fetches only member + steward. Finance
   needs a separate **"Update the installer now"** on each box (see RELEASES.md). Skip it if finance isn't
   being rolled out this round.

---

## 1. Member + Steward release (web + APKs) — from THIS box

```sh
cd /mnt/storage/projects/TrinityOne
git checkout main                       # ← TRAP 1. Be on main.
git log --oneline -3                    # sanity: HEAD is the release you intend to ship

# TRAP 2: bump the versionName by hand (disk-only, gitignored):
#   android/app/build.gradle  →  versionName "0.9.73"   (next patch after the CURRENT value)

# confirm the keys are present (loss = unrecoverable, see RELEASES.md):
ls -s relay/release-key.pem android/app/release.keystore android/app/keystore.properties

# confirm the gate's real check passes before you bypass the gate:
node --test scripts/vendor-freshness.test.mjs      # expect 1 pass / 0 fail

scripts/release.sh --no-gw --skip-tests            # TRAPS 4 + 5
```

**Splash PNGs:** if you (re)generate them with `npx @capacitor/assets generate --android`, they come out
16-bit and ~5.9 MB. `scripts/sync-web.sh` (run by the APK build) already runs `node scripts/optimize-splash.mjs`
after `cap sync`, which re-encodes them 8-bit (~0.3 MB, same dimensions); run it by hand if you build another way.

`release.sh` then: bumps `sw.js` `trinity-shell-vNN` (+commits), bumps `versionCode` (+ writes & commits
`apk-latest.json`), builds **3 RELEASE-signed APKs** (member/steward/finance), signs `apk-manifest.json`
(R-9), copies APKs+manifest into `relay/apks/`, builds `pages-dist/` and `wrangler pages deploy … --branch
production`.

Then push + tag:

```sh
git push origin main
git tag -a v0.9.73 -m "Release 0.9.73 (versionCode NNN): <one-line what's in it>"
git push origin v0.9.73
```

Give the Mac session the exact `main` sha you tagged (it builds iOS from it).

## 2. Verify the web is actually live

```sh
# Pages production (the canonical web deploy):
curl -s https://trinityone-7qp.pages.dev/sw.js | grep -o 'trinity-shell-v[0-9]*'      # == new vNN
curl -s https://trinityone-7qp.pages.dev/apk-latest.json | grep versionName           # == new
npx wrangler pages deployment list --project-name trinityone | head   # Environment=Production, Source=main sha
```

a8 (`app.trinityone.church`) will still show the OLD version here — that's expected until step 3.

## 3. a8 "Update now" (OWNER action — user-facing)

The owner opens a8's relay control panel (`app.trinityone.church`) and clicks **"Update now"**. a8 pulls
the signed bundle (built from this box's `main`) + the member/steward APKs in one shot; pilot members then
get the in-app update banner (the new `versionCode`). This is user-facing — the owner does it and
device-verifies after. Then:

```sh
curl -s https://app.trinityone.church/sw.js | grep -o 'trinity-shell-v[0-9]*'   # == new vNN after the update
```

## 4. iOS member app → TestFlight (MAC session)

Not buildable on this box — hand off to the Mac. Essentials (full detail in the Mac-session plan):
- iOS **marketing version = the same `0.9.73`** (set in Xcode `MARKETING_VERSION`; `ios/` is regenerated
  each build so it must be set every time — it is NOT in `build.gradle`).
- **Bump `CFBundleVersion`** above the last TestFlight upload (duplicates are rejected).
- This release signs Release with **`aps-environment=production`** — so **Push must be enabled on App ID
  `com.trinityone.app`** and the App Store **dist profile regenerated with Push**, or the archive won't
  sign. TestFlight uses **production** APNs (not sandbox).
- Build from the exact `main` sha that was tagged.

## 5. (Deferred surfaces — only when in scope)

- **Relay / Suite release:** a `relay-v*` tag (CI builds the Suite installers + the GitHub Release) +
  `scripts/publish-relay-bundle.sh <tag>` on this box (signs the server bundle; the key never goes to CI)
  + the Mac signs the `.dmg` by hand (`scripts/sign-mac-suite.sh`, then `gh release upload … --clobber`).
  Upgrade shared servers first. See RELEASES.md → "Cutting a RELAY release".
- **iOS push `.p8` rollout:** the dormant push system goes live only when the APNs `.p8` is on a separate
  push-service box, `push.trinityone.church` is tunnelled (NOT the LW funnel), and
  `TRINITY_PUSH_SERVICE_URL` is set on a8. See the iOS-push rollout plan (`TrinityOne-internal/`).

---

*Cross-refs: `RELEASES.md` (policy, keys, trust routes), `reference/DEPLOY-TOPOLOGY` / memory
`deploy-topology` (origin vs a8 vs Pages), `reference/RELAY-ADMISSION.md` (never widen relay trust).*
