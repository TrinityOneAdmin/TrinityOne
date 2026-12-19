// TrinityOne Relay — Tauri 2 desktop shell.
//
// What it does: on launch it starts the church relay (the gateway) as a BUNDLED Node sidecar — the user needs
// no Node installed — pointed at the read-only app payload for its code and at the relay's data folder
// (TRINITY_DATA_DIR) for its data. It shows a splash window immediately, waits for the relay to bind its port,
// then navigates the window to the relay's own control panel (same-origin, so /status etc. just work). On close
// it kills the relay child so nothing lingers.
//
// ONE OWNER OF THE RELAY'S LIFE (integration of the relay storage launcher with the Suite JS auto-update,
// 2026-11-13). The launcher crate (relay-app/desktop/launcher, `launcher::run`) is the only loop that starts,
// waits for, PROVES, supervises and restarts the relay, and the only thing that decides the data folder. The
// auto-update is not a second loop: it runs inside the launcher's cycle through three hooks this file implements
// on TauriHost —
//   • before_start  — after the mover's recovery has settled the folder and before anything counts or starts it:
//                     the auto-update's own crash repair (an interrupted data restore) and the held-originals guard;
//   • spawn_relay   — the launch-time code choice and a missed-window apply (never during a move's check), all of
//                     whose relay processes come from the ONE process spawn below (TauriHost::spawn_sidecar);
//   • tick          — the timed apply, run on the launcher's own thread while it supervises a proven relay, so an
//                     apply and a move can never overlap; any relay it leaves running is handed back to the
//                     launcher, which proves who answers again before it shows the panel.
// The data folder every one of them (and every other Rust reader) uses is the launcher's resolved folder.
//
// The payload (scripts/gateway.mjs + web app + minimal node_modules) is produced by scripts/build-relay-payload.sh
// and bundled as a Tauri resource. The Node runtime is shipped as the sidecar `binaries/trinityone-relay-<triple>`
// (a renamed official node binary, placed by scripts/fetch-node-sidecar.sh in CI).
//
// The relay is told to bind LOOPBACK (RELAY_HOST=127.0.0.1) unless the operator opts into LAN access in the
// control panel (the `lan-access` marker in the data dir): the window + a local browser reach it there, and
// Windows never shows a firewall prompt (loopback needs no network permission). Everything the app does with the
// relay is logged to <app-data>/relay-launch.log so a stuck launch is diagnosable without a console.
#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use std::{thread, time::Duration};
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use trinityone_launcher as launcher;

const PORT: u16 = 8787;
// set by the window's close handler; the launcher thread reads it through TauriHost::quitting
static QUIT: AtomicBool = AtomicBool::new(false);

// The loopback-vs-network bind decision lives in its own dependency-free file so the node suite can compile and
// run its tests with plain rustc (scripts/relay-bind-setting.test.mjs). relay_env() below is its only caller.
mod bind_host;
mod native_http;

// Holds the running relay child so we can kill it on exit. CommandChild::kill consumes self, hence the Option.
struct Relay(Mutex<Option<CommandChild>>);

// Append one line to the launch log (best-effort). This is our only window into a background launch failure,
// since the packaged app has no console (windows_subsystem = "windows").
fn applog(path: &Path, msg: &str) {
    use std::io::Write;
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{msg}");
    }
}

// ── keep-awake ────────────────────────────────────────────────────────────────────────────────
// While this church's relay is PUBLIC it stops the machine going to sleep, so the congregation stays
// reachable. The relay already re-dials its tunnel AFTER a wake; this closes the window BEFORE it — a
// closed laptop lid or an idle timeout should not quietly take a church's relay offline for hours.
//
// It asks the relay itself whether it's public, over the loopback port the relay already serves. A bare
// HTTP/1.0 GET over TcpStream (the same type this file uses for its readiness probe) is all that needs:
// loopback, plain HTTP, no TLS, one request, we close the connection. Pulling in reqwest/ureq + serde
// for two localhost GETs would graft a tree of crates onto a shell that today depends only on tauri —
// so we hand-write the request and pick the booleans we need out of the body by substring, rather than
// deserialising a response the relay itself formatted.
//
// AUTH: /tunnel/state and /tailscale/state are admin-gated (adminOK) and return 401 WITHOUT a bearer
// token — and adminOK deliberately does NOT trust 127.0.0.1, because a tunnel proxies requests in from
// loopback, so "it came from localhost" proves nothing. The correct credential is the admin token the
// gateway writes to `<data_dir>/admin.json` (mode 0600) at startup: we are the same user on the same
// machine (the Suite IS the local owner), and this is exactly how the control panel bootstraps itself
// via /local-token. So we read that file and send `Authorization: Bearer <token>` — not loopback trust.
fn http_get_loopback(path: &str, token: Option<&str>) -> Option<String> {
    use std::io::{Read, Write};
    let mut stream = TcpStream::connect(("127.0.0.1", PORT)).ok()?;
    // 2–3s is plenty on loopback; a hang must not stall the 15s controller tick.
    stream.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    stream.set_write_timeout(Some(Duration::from_secs(3))).ok()?;
    let auth = match token {
        Some(t) => format!("Authorization: Bearer {t}\r\n"),
        None => String::new(),
    };
    let req = format!("GET {path} HTTP/1.0\r\nHost: 127.0.0.1\r\n{auth}Connection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).ok()?;
    let mut raw = String::new();
    stream.read_to_string(&mut raw).ok()?;
    // split off the status line + headers at the blank line; anything malformed → None (unknown).
    raw.split_once("\r\n\r\n").map(|(_, body)| body.to_string())
}

// POST to the relay on loopback (admin bearer). Same hand-written HTTP/1.0 as http_get_loopback; body = "".
fn http_post_loopback(path: &str, token: &str) -> Option<String> {
    use std::io::{Read, Write};
    let mut stream = TcpStream::connect(("127.0.0.1", PORT)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    stream.set_write_timeout(Some(Duration::from_secs(3))).ok()?;
    let req = format!(
        "POST {path} HTTP/1.0\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(req.as_bytes()).ok()?;
    let mut raw = String::new();
    stream.read_to_string(&mut raw).ok()?;
    let (head, body) = raw.split_once("\r\n\r\n")?;
    if !head.starts_with("HTTP/1.1 200") && !head.starts_with("HTTP/1.0 200") {
        return None;
    }
    Some(body.to_string())
}

// [audit be258b42 MEDIUM 6] Before stopping the relay for an update, ask it to close its quick tunnel cleanly
// (gateway.mjs POST /suite/prepare-restart): a hard kill of the relay would leave its cloudflared child running —
// orphaned, on Windows until reboot. It keeps the stay-public flag, so the restarted relay opens a tunnel again;
// a QUICK tunnel cannot keep its address across that, so the old address is returned and recorded for the panel.
// Returns "" when there was no tunnel, no token, or no answer (the apply goes ahead regardless).
fn prepare_restart(data_dir: &Path, log: &Path) -> String {
    let Some(token) = read_admin_token(data_dir) else { return String::new() };
    match http_post_loopback("/suite/prepare-restart", &token) {
        Some(body) => {
            let url = json_str_value(&body, "url").unwrap_or_default();
            applog(log, &format!("suite: relay closed its tunnel for the restart (address was {url:?})"));
            url
        }
        None => {
            applog(log, "suite: relay did not answer prepare-restart; stopping it anyway");
            String::new()
        }
    }
}

// Pull the admin bearer token out of `<data_dir>/admin.json`, read FRESH each tick: it's cheap, it
// self-heals a token rotation, and it rides out the first-launch race where the gateway may not have
// written the file yet on our first poll (we just skip that tick and try again 15s later).
fn read_admin_token(data_dir: &Path) -> Option<String> {
    let body = std::fs::read_to_string(data_dir.join("admin.json")).ok()?;
    extract_token(&body)
}

// Pure string slice, factored out so it's testable without a file: find `"token":"` (tolerating one
// space after the colon) and take up to the next `"`. Token charset is base64url (A-Za-z0-9-_), so the
// closing quote is an unambiguous terminator.
fn extract_token(body: &str) -> Option<String> {
    for open in ["\"token\":\"", "\"token\": \""] {
        if let Some(i) = body.find(open) {
            let rest = &body[i + open.len()..];
            if let Some(end) = rest.find('"') {
                if end > 0 {
                    return Some(rest[..end].to_string());
                }
            }
        }
    }
    None
}

// Coarse JSON probes — NOT a parser. We only ever need two booleans and "is this string field
// non-empty", from a response the relay itself emits, so substring matching is enough to stay
// serde-free. Tolerant of the one optional space after the colon (the only whitespace the relay varies).
fn json_bool_true(body: &str, key: &str) -> bool {
    let k = format!("\"{key}\":");
    body.contains(&format!("{k}true")) || body.contains(&format!("{k} true"))
}

fn json_str_nonempty(body: &str, key: &str) -> bool {
    // true iff the body carries `"key":"…"` whose first character after the opening quote is not the
    // closing quote — i.e. the string value has at least one character. `"url":""` → false.
    for open in [format!("\"{key}\":\""), format!("\"{key}\": \"")] {
        if let Some(i) = body.find(&open) {
            if let Some(c) = body[i + open.len()..].chars().next() {
                if c != '"' {
                    return true;
                }
            }
        }
    }
    false
}

// PURE decision — the point-of-use unit (CLAUDE.md rule 1). Kept free of I/O so the controller's actual
// policy can be exercised by `cargo test` without a relay running.
fn should_keep_awake(
    tunnel_running: bool,
    tunnel_has_url: bool,
    funnel_on: bool,
    funnel_has_url: bool,
    disabled: bool,
) -> bool {
    // The operator's off-switch wins over everything (see the marker contract on the controller thread).
    if disabled {
        return false;
    }
    // Public = a Cloudflare tunnel running with a URL, OR a Tailscale funnel on with a public URL.
    (tunnel_running && tunnel_has_url) || (funnel_on && funnel_has_url)
}

// The OS sleep inhibitor, driven by the controller thread. Held only while the relay is public and
// released the instant it isn't, so an offline relay never pins a laptop awake.
#[cfg(target_os = "windows")]
#[link(name = "kernel32")]
extern "system" {
    fn SetThreadExecutionState(es_flags: u32) -> u32;
}

// On mac/linux the inhibitor is a separate child process (caffeinate / systemd-inhibit). That child does
// NOT die when the Suite exits, so if it were owned only by the controller thread it would outlive the
// app and pin the machine awake until reboot. We therefore park it in Tauri-managed state — the same
// pattern as `Relay` — so the window's CloseRequested handler can reap it on quit too. The controller
// thread and the close handler share the one slot through an Arc. Windows needs none of this: its
// inhibitor is per-thread OS state the kernel clears automatically when the process exits.
#[cfg(any(target_os = "macos", target_os = "linux"))]
struct Inhibitor(std::sync::Arc<Mutex<Option<std::process::Child>>>);

struct KeepAwake {
    // The live inhibitor child lives in the shared, Tauri-managed slot (see Inhibitor). Windows stores
    // nothing here — its inhibitor is per-thread OS state, not a process.
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    slot: std::sync::Arc<Mutex<Option<std::process::Child>>>,
}

impl KeepAwake {
    fn new(
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        slot: std::sync::Arc<Mutex<Option<std::process::Child>>>,
    ) -> Self {
        KeepAwake {
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            slot,
        }
    }

    #[cfg(target_os = "macos")]
    fn acquire(&mut self, log: &Path) {
        let mut guard = self.slot.lock().unwrap();
        if guard.is_some() {
            return;
        }
        // -i inhibit idle system sleep, -m prevent disk sleep, -s assert system sleep while on AC power.
        match std::process::Command::new("/usr/bin/caffeinate").args(["-i", "-m", "-s"]).spawn() {
            Ok(c) => *guard = Some(c),
            Err(e) => applog(log, &format!("keep-awake: caffeinate spawn failed: {e}")),
        }
    }

    #[cfg(target_os = "linux")]
    fn acquire(&mut self, log: &Path) {
        let mut guard = self.slot.lock().unwrap();
        if guard.is_some() {
            return;
        }
        // systemd-inhibit blocks sleep+idle for as long as the command it runs (sleep infinity) lives.
        // No systemd/logind → spawn fails; log once and no-op rather than crash the shell.
        match std::process::Command::new("systemd-inhibit")
            .args([
                "--what=sleep:idle",
                "--who=TrinityOne Relay",
                "--why=Church relay is public",
                "--mode=block",
                "sleep",
                "infinity",
            ])
            .spawn()
        {
            Ok(c) => *guard = Some(c),
            Err(e) => applog(log, &format!("keep-awake: systemd-inhibit unavailable, no-op: {e}")),
        }
    }

    #[cfg(target_os = "windows")]
    fn acquire(&mut self, _log: &Path) {
        // ES_CONTINUOUS = keep this request in force until explicitly cleared; ES_SYSTEM_REQUIRED = keep
        // the system from sleeping. Per-thread state: it holds only while the thread that set it lives —
        // the controller thread never exits, so the request stands for the whole public session.
        const ES_CONTINUOUS: u32 = 0x8000_0000;
        const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
        unsafe {
            SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
        }
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    fn release(&mut self, _log: &Path) {
        if let Some(mut c) = self.slot.lock().unwrap().take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }

    #[cfg(target_os = "windows")]
    fn release(&mut self, _log: &Path) {
        // Clear the request but stay continuous-mode: lets the system resume its normal idle timers.
        const ES_CONTINUOUS: u32 = 0x8000_0000;
        unsafe {
            SetThreadExecutionState(ES_CONTINUOUS);
        }
    }
}

// ── Suite JS auto-update (P2 — the app shell's half) ────────────────────────────────────────────
// This shell is the trust root. The signed JS bundle is checked/downloaded/staged by the relay (P3,
// gateway.mjs suiteAutoUpdate) into <TRINITY_DATA_DIR>/suite/, but it is NEVER activated there. The shell
// decides what code the relay runs:
//   • EVERY LAUNCH (startup): run the activated override (suite/active) only if auto-update is ON, its retained
//     tarball (active.tgz/active.sig) verifies against the READ-ONLY payload key, its SIGNED date is newer than
//     the installed Suite's own payload, and the unpacked tree matches it (repaired from the tarball if not) —
//     and then only if it actually comes up; anything else runs the baked-in payload. An override older than
//     (or as old as) the installed payload is deleted: a newer Suite was installed by hand. [audit H3, M1]
//   • TIMED APPLY: inside the operator's window (HH:MM to HH:MM + 2 h), once per window, if a verified bundle
//     is staged, re-verify it, enforce the anti-rollback floor, stop the relay, swap active/, restart from
//     active/, health-check, and roll back to last-good (or payload) on any failure. A window missed because the
//     computer was off or asleep is applied at the next START of the Suite, before the relay is first started
//     (owner decision Q3, PLAN-suite-js-autoupdate §10). Never at any other time. [audit H1]
// The verifier and the pinned release-pubkey.pem are ALWAYS taken from the read-only payload, never from the
// (writable) override — see verify_tarball and the PAYLOAD_DIR invariant in spawn_relay.

// The launch decision for an override that is on disk. Payload = run the shipped code, leave the files;
// Active = run the override; Retire = run the shipped code AND delete the override (it can never run again).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LaunchPick {
    Payload,
    Active,
    Retire,
}

// PURE launch decision (cargo-testable). `signed` is the identity of active.tgz as verified against the
// read-only payload key (None = absent, unverifiable, or no node to verify with).
//   • nothing verifiable on disk                        → Payload (never run unverified code)
//   • its signed date is NOT after the payload's own    → Retire  (a newer — or the same — Suite was installed
//                                                                  by hand; the override is obsolete) [audit H3]
//   • auto-update switched OFF                          → Payload (switching off returns to the shipped code at
//                                                                  the next start; the files are kept so
//                                                                  switching back on resumes it) [audit H3]
//   • otherwise                                         → Active
fn launch_pick(enabled: bool, signed: Option<&SignedId>, payload_date: &str) -> LaunchPick {
    match signed {
        None => LaunchPick::Payload,
        Some(id) if !date_after(&id.date, payload_date) => LaunchPick::Retire,
        Some(_) if !enabled => LaunchPick::Payload,
        Some(_) => LaunchPick::Active,
    }
}

// Where to recover to if a freshly-applied bundle fails its health check.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RollbackTarget {
    Keep,     // health ok — keep the new active/
    LastGood, // roll back to the retained previous override
    Payload,  // no last-good — fall back to the baked-in payload
}

// PURE rollback decision (cargo-testable).
fn rollback_target(health_ok: bool, have_last_good: bool) -> RollbackTarget {
    if health_ok {
        RollbackTarget::Keep
    } else if have_last_good {
        RollbackTarget::LastGood
    } else {
        RollbackTarget::Payload
    }
}

// The post-respawn health verdict. Keep{store_degraded} means the new code is applied (store_degraded only
// changes the recorded outcome label). Rollback{quarantine} means revert; quarantine marks the sha so it is
// never auto-applied again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Keep { store_degraded: bool },
    Rollback { quarantine: bool },
}

// [AUDIT FIX #1 — MEDIUM] PURE post-respawn health decision (cargo-testable). The old gate quarantined+rolled
// back a GOOD bundle whenever /status reported ok:false, but gateway.mjs sets `ok: !STORE_DEGRADED` (L7155),
// i.e. ok:false means ONLY "the store is degraded" — a transient data-plane problem that is INDEPENDENT of
// which code version booted. So the decision is:
//   • not reachable (no /status inside the window)        → the new code never booted      → Rollback+quarantine
//   • reachable but version/sha does NOT match READY      → wrong code is answering         → Rollback+quarantine
//   • reachable, version matches, ok:true                 → healthy                          → Keep
//   • reachable, version matches, ok:false BUT solely a   → booted + identifies correctly;   → Keep (note degraded,
//     degraded STORAGE store (degraded.what=="storage")     bad code is not the cause            do NOT quarantine)
//   • reachable, version matches, ok:false for ANY OTHER  → conservative: treat as bad       → Rollback+quarantine
//     reason (no storage-degraded evidence)
// Being conservative about the storage case is deliberate: today ok:false ⟺ STORE_DEGRADED ⟺ what=="storage",
// but a future non-storage ok:false must still fail closed.
fn health_outcome(reachable: bool, version_match: bool, ok: bool, degraded_storage: bool, crashed: bool) -> Outcome {
    if !reachable {
        // [audit be258b42 M4] Never answered. Quarantine (never retry) only with evidence the CODE is bad — the
        // process exited. A process still alive but slow (a big church replaying its history, Defender scanning
        // fresh files) is rolled back for now but may be retried: a good release must not be banned for ever.
        return Outcome::Rollback { quarantine: crashed };
    }
    if !version_match {
        // The wrong code identified itself: the new bundle is genuinely bad.
        return Outcome::Rollback { quarantine: true };
    }
    if ok {
        return Outcome::Keep { store_degraded: false };
    }
    // ok:false while version matches → keep ONLY if the sole reason is a degraded store.
    if degraded_storage {
        Outcome::Keep { store_degraded: true }
    } else {
        Outcome::Rollback { quarantine: true }
    }
}

// [AUDIT FIX #2 — LOW] Char-safe short sha. The old `&r_sha[..7]` (and `&r_sha[..r_sha.len().min(7)]`) slice
// on BYTE boundaries and panic if byte index 7 lands inside a multibyte char — a malformed-but-benign sha
// could crash the controller thread. Taking chars is boundary-safe and simply yields fewer chars for shorts.
fn short_sha(s: &str) -> String {
    s.chars().take(7).collect()
}

// [AUDIT FIX #3 — LOW] After a stop-timeout (kill didn't confirm within the window) the controller must not
// kill→wait→respawn every minute against a wedged child. This PURE helper says whether the apply cooldown has
// elapsed: no cooldown set → proceed; otherwise proceed only once `now` has reached the stored retry instant.
fn cooldown_elapsed(now: Instant, retry_at: Option<Instant>) -> bool {
    match retry_at {
        None => true,
        Some(t) => now >= t,
    }
}

// How long to back off apply attempts after a stop-timeout. Long enough to stop the ~60s thrash; the church
// stays ONLINE on its current code throughout, and a later tick retries once the window elapses.
const APPLY_COOLDOWN: Duration = Duration::from_secs(3600);

// The local wall clock, as the operator set HH:MM in: minutes-of-day, today's and yesterday's dates, and the
// epoch seconds of the same instant.
#[derive(Debug, Clone, PartialEq, Eq)]
struct LocalNow {
    min: u32,
    today: String,
    yesterday: String,
    epoch: i64,
}

// How long after HH:MM an update may still be applied. [audit H1] The old rule ("any time after HH:MM today")
// installed a bundle within a minute of it arriving — mid-afternoon, Sunday morning — while the panel said
// "tonight". Two hours is enough for a computer that wakes a little late, and never reaches the working day
// from an early-morning time.
const APPLY_WINDOW_MIN: u32 = 120;

// Minutes since the most recent HH:MM (0..1439). PURE.
fn mins_into_window(now_min: u32, target_min: u32) -> u32 {
    (now_min + 1440 - target_min % 1440) % 1440
}

// The calendar day the most recent window STARTED on (a window that opened at 23:30 yesterday is still
// yesterday's at 00:15 today). Used to apply at most once per window. PURE.
fn window_day(now: &LocalNow, target_min: u32) -> &str {
    if now.min >= target_min {
        &now.today
    } else {
        &now.yesterday
    }
}

// PURE: is a running Suite inside its apply window, with nothing applied in this window yet? The
// staged-READY-present and marker-enabled gates are checked by the caller (they are I/O, not policy).
fn due(now: &LocalNow, target_min: u32, last_applied: &str) -> bool {
    mins_into_window(now.min, target_min) < APPLY_WINDOW_MIN && last_applied != window_day(now, target_min)
}

// PURE: at a START of the Suite, was the most recent window missed while an update was already waiting? True
// when the bundle was staged before that window opened and nothing was applied in it — the computer was off or
// asleep then. (A bundle that arrived after the window waits for the next one.) Owner decision Q3.
fn missed_window(now: &LocalNow, target_min: u32, staged_epoch: i64, last_applied: &str) -> bool {
    let opened = now.epoch - now.epoch.rem_euclid(60) - (mins_into_window(now.min, target_min) as i64) * 60;
    staged_epoch < opened && last_applied != window_day(now, target_min)
}

// Parse "HH:MM" (tolerating surrounding whitespace / trailing newline) to minutes-of-day.
fn parse_hhmm(s: &str) -> Option<u32> {
    let t = s.trim();
    let (h, m) = t.split_once(':')?;
    let h: u32 = h.trim().parse().ok()?;
    let m: u32 = m.trim().parse().ok()?;
    if h > 23 || m > 59 {
        return None;
    }
    Some(h * 60 + m)
}

// Days since 1970-01-01 for a proleptic-Gregorian date (Howard Hinnant's algorithm). PURE.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400; // [0, 399]
    let mp = (m + 9) % 12; // Mar=0 … Feb=11
    let doy = (153 * mp + 2) / 5 + d - 1; // [0, 365]
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy; // [0, 146096]
    era * 146097 + doe - 719468
}

// Parse an ISO-8601 / RFC-3339 instant to epoch SECONDS. PURE. Handles "YYYY-MM-DD",
// "YYYY-MM-DDThh:mm:ss", a fractional-second part (ignored), and a trailing offset ("Z", "+01:00", "-0500").
// This is the Rust twin of gateway.mjs's Date.parse use: an offset is applied so two instants compare by the
// MOMENT they name, not by their text (git %cI stamps carry offsets, so "…+01:00" vs "…Z" order the opposite
// way lexically). A datetime with no offset is read as UTC (deterministic + testable); in practice every date
// this handles — READY.date and payload version.txt's %cI — carries an offset.
fn parse_instant(s: &str) -> Option<i64> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    let (date_part, rest) = match s.find(['T', 't', ' ']) {
        Some(i) => (&s[..i], &s[i + 1..]),
        None => (s, ""),
    };
    let mut dps = date_part.split('-');
    let y: i64 = dps.next()?.trim().parse().ok()?;
    let mo: i64 = dps.next()?.parse().ok()?;
    let d: i64 = dps.next()?.parse().ok()?;
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    let days = days_from_civil(y, mo, d);
    let (mut hh, mut mi, mut ss, mut off) = (0i64, 0i64, 0i64, 0i64);
    if !rest.is_empty() {
        // The offset begins at a 'Z'/'z', or at a '+'/'-' that is not the first character of `rest`.
        let mut tz_idx = None;
        for (i, c) in rest.char_indices() {
            if c == 'Z' || c == 'z' || ((c == '+' || c == '-') && i > 0) {
                tz_idx = Some(i);
                break;
            }
        }
        let (time_str, tz_str) = match tz_idx {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, ""),
        };
        let mut tps = time_str.trim().split(':');
        hh = tps.next().and_then(|x| x.trim().parse().ok()).unwrap_or(0);
        mi = tps.next().and_then(|x| x.parse().ok()).unwrap_or(0);
        if let Some(sec) = tps.next() {
            ss = sec.split('.').next().unwrap_or("0").parse().unwrap_or(0);
        }
        let tzc = tz_str.trim();
        if !tzc.is_empty() && !tzc.eq_ignore_ascii_case("z") {
            let sign = if tzc.starts_with('-') { -1 } else { 1 };
            let digits: String = tzc[1..].chars().filter(|c| c.is_ascii_digit()).collect();
            let oh: i64 = digits.get(0..2).and_then(|x| x.parse().ok()).unwrap_or(0);
            let om: i64 = digits.get(2..4).and_then(|x| x.parse().ok()).unwrap_or(0);
            off = sign * (oh * 3600 + om * 60);
        }
    }
    Some(days * 86400 + hh * 3600 + mi * 60 + ss - off)
}

// Strictly-after by INSTANT. PURE. Mirrors gateway.mjs suiteDateAfter EXACTLY: an unparseable `a` → false
// (refuse); an unparseable/empty floor `b` → true (nothing valid to beat).
fn date_after(a: &str, b: &str) -> bool {
    match parse_instant(a) {
        None => false,
        Some(ta) => match parse_instant(b) {
            None => true,
            Some(tb) => ta > tb,
        },
    }
}

// Coarse JSON string-value read (NOT a parser) — the same house style as json_bool_true / json_str_nonempty.
// Returns the value of `"key":"…"` up to the next quote. The only values we read with it (sha, date, version,
// lastApplied, installedDate) are plain tokens with no embedded quote or escape, so this is sufficient.
fn json_str_value(body: &str, key: &str) -> Option<String> {
    for open in [format!("\"{key}\":\""), format!("\"{key}\": \"")] {
        if let Some(i) = body.find(&open) {
            return json_unescape_until_quote(&body[i + open.len()..]);
        }
    }
    None
}

// Read a JSON string body up to its closing (unescaped) quote, DECODING the escapes jstr writes (\\ \" \n \r \t)
// and \uXXXX. [audit 6f9b2ec0 M2] Returning the text still escaped made every carried-over value (a Windows path in
// restoreFailed) double its backslashes on each state write. Values with no escapes (shas, dates) are unchanged.
fn json_unescape_until_quote(rest: &str) -> Option<String> {
    let mut out = String::new();
    let mut it = rest.chars();
    while let Some(c) = it.next() {
        match c {
            '"' => return Some(out),
            '\\' => match it.next()? {
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                'u' => {
                    let hex: String = it.by_ref().take(4).collect();
                    out.push(u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32).unwrap_or('\u{fffd}'));
                }
                other => out.push(other), // \\ \" \/
            },
            _ => out.push(c),
        }
    }
    None
}

// Minimal JSON string-literal encoder for the handful of state.json values we write.
fn jstr(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            '\r' => o.push_str("\\r"),
            '\t' => o.push_str("\\t"),
            _ => o.push(c),
        }
    }
    o.push('"');
    o
}

// The bundled node sidecar, resolved next to our own executable (the same convention main.rs already uses for
// trinityone-cloudflared). Used to run the verifier and to read local wall-clock time.
fn node_sidecar_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let name = if cfg!(windows) {
        "trinityone-relay-node.exe"
    } else {
        "trinityone-relay-node"
    };
    Some(dir.join(name))
}

// The build identity read from INSIDE a verified bundle (its signed version.txt): the 40-hex git sha and the ISO
// commit date. [AUDIT be258b42 HIGH 2] This — never READY or suite-latest.json, which nobody signs — is what every
// "is this newer?", quarantine and installed-identity decision uses.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SignedId {
    sha: String,
    date: String,
}

// Read the verifier's stdout line {"sha":"…","date":"…"}. PURE. None unless both are present and well-formed.
fn parse_signed_id(stdout: &str) -> Option<SignedId> {
    let sha = json_str_value(stdout, "sha")?;
    let date = json_str_value(stdout, "date")?;
    if sha.len() != 40 || !sha.chars().all(|c| c.is_ascii_hexdigit()) || parse_instant(&date).is_none() {
        return None;
    }
    Some(SignedId { sha, date })
}

// Authoritatively verify a retained/staged tarball against the READ-ONLY payload verifier + key, and return the
// identity INSIDE the verified bytes. The verifier (scripts/verify-suite-bundle.mjs) and the pinned
// release-pubkey.pem are ALWAYS taken from `payload`, never from a (writable) override, so a tampered active/
// cannot supply its own verifier or key. Exit 0 + a well-formed identity line = good; anything else = None.
fn verify_tarball(node: &Path, payload: &Path, tgz: &Path, sig: &Path, log: &Path) -> Option<SignedId> {
    let verifier = payload.join("scripts").join("verify-suite-bundle.mjs");
    let key = payload.join("relay-app").join("release-pubkey.pem");
    match std::process::Command::new(node)
        .arg(&verifier)
        .arg(tgz)
        .arg(sig)
        .arg(&key)
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .output()
    {
        Ok(o) if o.status.success() => {
            let id = parse_signed_id(&String::from_utf8_lossy(&o.stdout));
            if id.is_none() {
                applog(log, "suite: verifier passed but printed no usable identity; refusing");
            }
            id
        }
        Ok(o) => {
            applog(log, &format!(
                "suite: verify refused {tgz:?} ({:?}): {}",
                o.status.code(),
                String::from_utf8_lossy(&o.stderr).trim()
            ));
            None
        }
        Err(e) => {
            applog(log, &format!("suite: verifier spawn failed: {e}"));
            None
        }
    }
}

// Seconds since the Unix epoch, from the system clock (no timezone needed — instants only).
fn now_epoch() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

// How far ahead of this computer's clock a signed build date may be. A release is dated by its commit, which is
// in the past; a day covers clock skew. Anything later is refused, so a bogus far-future date can never become
// the installed floor and freeze every later update (audit HIGH 2, "freeze all updates for good").
const MAX_FUTURE_SKEW_SECS: i64 = 86_400;

// The anti-rollback floor: the later of the shipped payload's own date and the recorded installed date. PURE.
fn anti_rollback_floor(payload_date: &str, installed_date: &str) -> String {
    if date_after(installed_date, payload_date) {
        installed_date.to_string()
    } else {
        payload_date.to_string()
    }
}

// PURE accept/refuse for a VERIFIED bundle, using only its signed identity. Err(reason) on refusal:
//   "sha-mismatch" — the signed sha is not the one staged as READY (what the relay said it downloaded);
//   "future-date"  — the signed date is beyond the clock-skew bound;
//   "clock-looks-wrong" — the floor is itself beyond the skew bound (this computer's clock went back);
//   "not-newer"    — the signed date is not strictly after the floor (anti-rollback / downgrade floor).
fn signed_bundle_verdict(signed: &SignedId, ready_sha: &str, floor: &str, now: i64) -> Result<(), &'static str> {
    if signed.sha != ready_sha {
        return Err("sha-mismatch");
    }
    // The floor itself beyond the skew bound: it came from a signed date that was within a day of the clock when
    // it was installed, so this computer's clock went BACK. Refuse until it is right rather than drop the floor
    // (dropping it would let an older bundle in — audit f4129a25 LOW 2; mirrors the relay's clock-looks-wrong).
    if parse_instant(floor).map(|f| f > now + MAX_FUTURE_SKEW_SECS).unwrap_or(false) {
        return Err("clock-looks-wrong");
    }
    match parse_instant(&signed.date) {
        Some(t) if t > now + MAX_FUTURE_SKEW_SECS => return Err("future-date"),
        Some(_) => {}
        None => return Err("not-newer"),
    }
    if !date_after(&signed.date, floor) {
        return Err("not-newer");
    }
    Ok(())
}

// Does the unpacked override tree match the tarball it was unpacked from? [audit M1] Only the tarball is signed;
// the folder that RUNS can be damaged afterwards (antivirus removing a file, a rename that failed mid-swap). A
// cheap identity check: its version.txt names the signed sha, and the two files every Suite bundle has exist.
fn active_tree_matches(dir: &Path, signed: &SignedId) -> bool {
    let v = std::fs::read_to_string(dir.join("version.txt")).unwrap_or_default();
    v.lines().next().map(|l| l.trim() == signed.sha).unwrap_or(false)
        && dir.join("scripts").join("gateway.mjs").is_file()
        && dir.join("release-origin").is_file()
}

// Remove the override and everything that could bring it back at a launch (active/, its retained tarball, and
// the last-good set). Used when it is obsolete (a newer Suite was installed) or would not start.
fn retire_override(suite_dir: &Path, log: &Path) {
    for d in ["active", "active.new", "last-good"] {
        let _ = std::fs::remove_dir_all(suite_dir.join(d));
    }
    for f in ["active.tgz", "active.sig", "last-good.tgz", "last-good.sig"] {
        let _ = std::fs::remove_file(suite_dir.join(f));
    }
    applog(log, "suite: override retired (active/, its tarball and last-good removed)");
}

// What the launch decided: the tree to run, and — when it is the override — its signed identity.
struct LaunchChoice {
    dir: PathBuf,
    signed: Option<SignedId>,
}

// EVERY LAUNCH: which tree the relay starts from (I/O around the pure launch_pick). Verifies active.tgz with the
// READ-ONLY payload verifier + key, compares its SIGNED date with the payload's own version.txt date, honours the
// auto-update switch (the `suite-autoupdate` marker in `data_dir`), and for an override that will run checks the
// unpacked tree against the signed identity, re-extracting it from the verified tarball if it does not match.
// Anything that fails is the baked-in payload.
fn launch_code_dir(payload: &Path, suite_dir: &Path, data_dir: &Path, node: Option<&Path>, log: &Path) -> LaunchChoice {
    let shipped = LaunchChoice { dir: payload.to_path_buf(), signed: None };
    let active_dir = suite_dir.join("active");
    let active_tgz = suite_dir.join("active.tgz");
    let active_sig = suite_dir.join("active.sig");
    if !active_tgz.exists() && !active_dir.exists() {
        applog(log, "launch: running baked-in payload (no update applied)");
        return shipped;
    }
    let signed = match node {
        Some(n) if active_tgz.exists() && active_sig.exists() => verify_tarball(n, payload, &active_tgz, &active_sig, log),
        _ => None,
    };
    let enabled = data_dir.join("suite-autoupdate").exists();
    match launch_pick(enabled, signed.as_ref(), &read_version_date(payload)) {
        LaunchPick::Payload => {
            applog(log, &format!(
                "launch: running baked-in payload ({})",
                if signed.is_none() { "override not verifiable" } else { "auto-update is off" }
            ));
            shipped
        }
        LaunchPick::Retire => {
            applog(log, "launch: the installed Suite is as new as or newer than the downloaded update; running it and retiring the update");
            retire_override(suite_dir, log);
            shipped
        }
        LaunchPick::Active => {
            let id = signed.expect("Active implies a signed identity");
            // [audit 6f9b2ec0 L-a] A build that failed its health check (quarantined) never runs again — not even
            // when it is still installed because its rollback was blocked ("stuck") and the switch is turned back on.
            let q = std::fs::read_to_string(suite_dir.join("quarantine-sha")).unwrap_or_default();
            if q.trim() == id.sha {
                applog(log, "launch: the installed update is the build that failed its check (quarantined); retiring it");
                retire_override(suite_dir, log);
                return shipped;
            }
            if !active_tree_matches(&active_dir, &id) {
                // [audit M1] Re-extract the folder from the verified tarball rather than run a damaged one.
                applog(log, "launch: suite/active does not match its signed tarball; re-extracting it");
                let fresh = suite_dir.join("active.new");
                let _ = std::fs::remove_dir_all(&fresh);
                let ok = std::fs::create_dir_all(&fresh).is_ok()
                    && untar(&active_tgz, &fresh, log)
                    && active_tree_matches(&fresh, &id)
                    && {
                        let _ = std::fs::remove_dir_all(&active_dir);
                        rename_retry(&fresh, &active_dir, log).is_ok()
                    };
                if !ok {
                    let _ = std::fs::remove_dir_all(&fresh);
                    applog(log, "launch: could not repair suite/active; running baked-in payload");
                    return shipped;
                }
            }
            applog(log, &format!("launch: running activated override (suite/active, {})", short_sha(&id.sha)));
            LaunchChoice { dir: active_dir, signed: Some(id) }
        }
    }
}

// Local wall-clock, via the bundled node (the Rust std has no timezone-aware local time and we add no crate):
// minutes-of-day, today's and yesterday's "YYYY-MM-DD" in the machine's local time — the clock the operator set
// HH:MM in — and epoch seconds. Called only once an apply is actually plausible (marker on AND a bundle staged),
// so it is not a hot path.
fn local_now(node: &Path) -> Option<LocalNow> {
    let out = std::process::Command::new(node)
        .arg("-e")
        .arg("const p=n=>String(n).padStart(2,'0');const f=d=>d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());const n=Date.now();const d=new Date(n);const y=new Date(d.getFullYear(),d.getMonth(),d.getDate()-1);process.stdout.write((d.getHours()*60+d.getMinutes())+' '+f(d)+' '+f(y)+' '+Math.floor(n/1000))")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout);
    let mut it = s.split_whitespace();
    let min: u32 = it.next()?.parse().ok()?;
    let today = it.next()?.to_string();
    let yesterday = it.next()?.to_string();
    let epoch: i64 = it.next()?.parse().ok()?;
    Some(LocalNow { min, today, yesterday, epoch })
}

// PURE env assembly for a relay launch (cargo-testable). `code_dir` is the tree the relay's cwd will be set
// to (payload OR an activated override); it is deliberately NOT what PAYLOAD_DIR points at.
//
// [P3-AUDIT — HIGH, trust root] PAYLOAD_DIR is ALWAYS the read-only `payload`, independent of `code_dir`. The
// relay resolves its verifier + pinned release-pubkey.pem from PAYLOAD_DIR || ROOT; when launching an override,
// ROOT (cwd) is the writable active/ dir, so if PAYLOAD_DIR were omitted — or set to code_dir — the override
// would silently become its own trust root. The test `override_env_payload_dir_is_payload` goes red if this
// line is weakened. The rest matches the original single-spawn site exactly.
//
// RELAY_HOST is decided HERE, from the `lan-access` marker in `data_dir` (bind_host::relay_bind_host), so every
// launch path — first start, apply respawn, rollback respawn, and the apply harness's TestHost — gets it from the
// same place. (Moved here from spawn_relay 2026-11-13, behaviour unchanged, so it can be tested.)
fn relay_env(
    _code_dir: &Path,
    payload: &Path,
    data_dir: &Path,
    cloudflared: &str,
) -> Vec<(String, String)> {
    let relay_host = bind_host::relay_bind_host(data_dir);
    vec![
        ("TRINITY_DATA_DIR".into(), data_dir.to_string_lossy().to_string()),
        // the bundled cloudflared, so the relay can start a Cloudflare quick tunnel ("go public") itself
        ("CLOUDFLARED_BIN".into(), cloudflared.to_string()),
        // BIND ADDRESS: loopback by default; 0.0.0.0 only when the operator opted into LAN access.
        ("RELAY_HOST".into(), relay_host.to_string()),
        // the Tauri window IS the control UI; don't also open a browser.
        ("RELAY_NO_OPEN".into(), "1".into()),
        // Trust root — ALWAYS the read-only payload, in BOTH launch modes. See the doc above.
        ("PAYLOAD_DIR".into(), payload.to_string_lossy().to_string()),
    ]
}

// PURE: the storage half of every relay launch's env (cargo-testable), added by the relay storage launcher. The
// launcher chose the folder, so the panel offers the storage card (suite mode) and reads the move's journal from
// storage.json; TRINITY_DATA_DIR_PINNED=1 when the launcher says the folder is pinned (launcher::should_pin), so the
// gateway never creates it and never mints a key in it. Every relay process — first start, apply, rollback — gets
// both relay_env() and this, from the one spawn (TauriHost::spawn_sidecar).
fn storage_env(storage_state: &Path, pinned: bool) -> Vec<(String, String)> {
    let mut v = vec![
        ("TRINITY_STORAGE_MODE".to_string(), "suite".to_string()),
        ("TRINITY_STORAGE_STATE".to_string(), storage_state.to_string_lossy().to_string()),
    ];
    if pinned {
        v.push(("TRINITY_DATA_DIR_PINNED".into(), "1".into()));
    }
    v
}

// The relay process is started in exactly ONE place, TauriHost::spawn_sidecar (below main's helpers). Both the
// launcher (its every start) and the auto-update orchestration (apply / rollback restarts, through RelayHost) call it.

// Is the relay port currently accepting connections?
fn port_reachable() -> bool {
    TcpStream::connect(("127.0.0.1", PORT)).is_ok()
}

// ── [audit be258b42 M4] waiting for a relay to come up: PROGRESS-based, not a fixed 45 s ─────────────────────
// A big church's relay replays its whole history before it listens, and on Windows Defender scans freshly
// unpacked files; the normal first launch already allows 2 minutes. A fixed 45 s rolled good updates back and
// quarantined them for good. Now: wait at least `base` (the same 2 minutes); after that keep waiting while the
// relay is still alive AND has printed something within `quiet` — it is working, not stuck — up to `cap`. A
// relay that EXITS is a failure at once (no point waiting). "Churches run on small pipes": progress, not clocks.
static RELAY_ACTIVITY_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

// Called by the relay's output pump for every line it prints.
fn note_relay_activity() {
    RELAY_ACTIVITY_MS.store(now_ms(), Ordering::SeqCst);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct BootTiming {
    base: Duration,
    quiet: Duration,
    cap: Duration,
    health: Duration, // after the port is up: how long /status has to report the signed build
}

const BOOT_TIMING: BootTiming = BootTiming {
    base: Duration::from_secs(120),
    quiet: Duration::from_secs(30),
    cap: Duration::from_secs(600),
    health: Duration::from_secs(60),
};

#[cfg(test)]
thread_local! {
    // The harness shortens the waits (same rule, smaller numbers) so a slow-start scenario takes seconds.
    static TEST_BOOT_TIMING: std::cell::Cell<Option<BootTiming>> = const { std::cell::Cell::new(None) };
}

fn boot_timing() -> BootTiming {
    #[cfg(test)]
    if let Some(t) = TEST_BOOT_TIMING.with(|c| c.get()) {
        return t;
    }
    BOOT_TIMING
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Boot {
    Up,     // the port accepts connections
    Exited, // the process ended before it listened — the code is bad
    Silent, // still alive but nothing came up: no port, and no output for `quiet` past `base` (or `cap` hit)
    NotStarted, // the host could not start a process at all (e.g. the node sidecar is missing) — says nothing about the code
}

// PURE: the verdict for one poll. None = keep waiting.
fn boot_verdict(port_up: bool, alive: bool, elapsed: Duration, since_output: Duration, t: BootTiming) -> Option<Boot> {
    if port_up {
        return Some(Boot::Up);
    }
    if !alive {
        return Some(Boot::Exited);
    }
    if elapsed >= t.cap || (elapsed >= t.base && since_output >= t.quiet) {
        return Some(Boot::Silent);
    }
    None
}

fn wait_boot(alive: &Arc<AtomicBool>) -> Boot {
    let t = boot_timing();
    let start = Instant::now();
    RELAY_ACTIVITY_MS.store(now_ms(), Ordering::SeqCst); // the spawn itself counts as activity
    loop {
        let since = Duration::from_millis(now_ms().saturating_sub(RELAY_ACTIVITY_MS.load(Ordering::SeqCst)));
        if let Some(v) = boot_verdict(port_reachable(), alive.load(Ordering::SeqCst), start.elapsed(), since, t) {
            return v;
        }
        thread::sleep(Duration::from_millis(250));
    }
}

// Wait until the port accepts connections (relay is up), or the timeout elapses.
#[allow(dead_code)]
fn wait_port_up(timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if port_reachable() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(250));
    }
}

// After kill(), wait for BOTH the pid to be gone (the pump cleared the alive-flag on Terminated / channel
// close) AND the port to be free. CommandChild::kill() returns before the async exit, so this guards against a
// Windows file lock on the old node and against EADDRINUSE on the restart.
fn wait_stopped(alive: &Arc<AtomicBool>, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if !alive.load(Ordering::SeqCst) && !port_reachable() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(200));
    }
}

// Unpack a .tgz into dest using the system tar (bsdtar on Windows 10 1803+, GNU/BSD tar on mac/Linux). The
// bundle is produced with a leading "./" (build-suite-js-bundle.sh) so this lands scripts/ etc. at dest root.
fn untar(tgz: &Path, dest: &Path, log: &Path) -> bool {
    match std::process::Command::new("tar")
        .arg("-xzf")
        .arg(tgz)
        .arg("-C")
        .arg(dest)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
    {
        Ok(s) if s.success() => true,
        Ok(s) => {
            applog(log, &format!("suite: tar exited {s:?}"));
            false
        }
        Err(e) => {
            applog(log, &format!("suite: tar spawn failed: {e}"));
            false
        }
    }
}

// Rename with a short retry window (Windows may briefly lock a just-released file).
fn rename_retry(from: &Path, to: &Path, log: &Path) -> std::io::Result<()> {
    let mut last = std::fs::rename(from, to);
    let mut tries = 0;
    while last.is_err() && tries < 20 {
        thread::sleep(Duration::from_millis(100));
        last = std::fs::rename(from, to);
        tries += 1;
    }
    if let Err(ref e) = last {
        applog(log, &format!("suite: rename {from:?} -> {to:?} failed: {e}"));
    }
    last
}

// Atomic file write (temp + rename), so a reader never sees a half-written state.json / quarantine-sha.
fn write_file_atomic(path: &Path, contents: &str, log: &Path) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, contents)?;
    let r = std::fs::rename(&tmp, path);
    if let Err(ref e) = r {
        applog(log, &format!("suite: finalise {path:?} failed: {e}"));
    }
    r
}

// What state.json records (GET /update reads it for the control panel). installed* is the override the Suite is
// running or will run at the next start (empty = the shipped payload); lastApplied is the window day of the last
// attempt; lastOutcome is "applied" / "applied-store-degraded" / "rolledback" / "launch-failed"; lastReason
// says why in plain words; autoOff is true when this shell switched auto-update off after a failure.
struct StateRec<'a> {
    sha: &'a str,
    version: &'a str,
    date: &'a str,
    last_applied: &'a str,
    outcome: &'a str,
    reason: &'a str,
    auto_off: bool,
    address_before: &'a str, // the quick-tunnel address before this apply restarted the relay ("" = none)
    restore_failed: &'a str, // non-empty when a rollback could not put the church's data back (why + where the copy is)
    quarantined: bool, // true only when this write follows a rollback that wrote quarantine-sha (the release is skipped from now on)
}

fn write_state(suite_dir: &Path, r: &StateRec, log: &Path) {
    // [audit a1cc6eff L4] A restore warning stays until the operator says it has been dealt with (gateway.mjs clears
    // it); later writes carry it over instead of silently dropping it.
    let kept;
    let restore_failed = if r.restore_failed.is_empty() {
        kept = std::fs::read_to_string(suite_dir.join("state.json"))
            .ok()
            .and_then(|raw| json_str_value(&raw, "restoreFailed"))
            .unwrap_or_default();
        kept.as_str()
    } else {
        r.restore_failed
    };
    let json = format!(
        "{{\"installedSha\":{},\"installedVersion\":{},\"installedDate\":{},\"lastApplied\":{},\"lastOutcome\":{},\"lastReason\":{},\"autoOff\":{},\"addressBefore\":{},\"restoreFailed\":{},\"quarantined\":{}}}\n",
        jstr(r.sha),
        jstr(r.version),
        jstr(r.date),
        jstr(r.last_applied),
        jstr(r.outcome),
        jstr(r.reason),
        if r.auto_off { "true" } else { "false" },
        jstr(r.address_before),
        jstr(restore_failed),
        if r.quarantined { "true" } else { "false" },
    );
    let _ = write_file_atomic(&suite_dir.join("state.json"), &json, log);
}

// [audit M7] After a failed update the shell switches auto-update OFF (the design note: "a rollback should
// switch it off and say so"): it removes the `suite-autoupdate` marker — the shell's only read of the setting —
// and the relay, which is restarted right after, reads the marker's absence as "off" (gateway.mjs loadSettings).
fn switch_auto_update_off(data_dir: &Path, log: &Path) {
    match std::fs::remove_file(data_dir.join("suite-autoupdate")) {
        Ok(_) => applog(log, "suite: auto-update switched OFF after a failed update"),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => applog(log, &format!("suite: could not switch auto-update off: {e}")),
    }
}

// Remove the staged bundle so a failed/consumed bundle is never reconsidered.
fn discard_staging(suite_dir: &Path) {
    let staging = suite_dir.join("staging");
    let _ = std::fs::remove_file(staging.join("READY"));
    let _ = std::fs::remove_file(staging.join("bundle.tgz"));
    let _ = std::fs::remove_file(staging.join("bundle.sig"));
}

// [audit be258b42 L9] The apply works on a SNAPSHOT of the staged pair, moved out of staging/ before it is
// verified, so the relay's hourly check cannot swap a different bundle in between the verify and the stop. When
// the apply is over, READY is removed only if it still names the sha we took (a newer bundle the relay staged
// meanwhile is kept for the next window), and the snapshot is deleted.
fn finish_snapshot(suite_dir: &Path, taken_sha: &str) {
    let ready = suite_dir.join("staging").join("READY");
    let still_ours = std::fs::read_to_string(&ready)
        .ok()
        .and_then(|r| json_str_value(&r, "sha"))
        .map(|s| s == taken_sha)
        .unwrap_or(false);
    if still_ours {
        let _ = std::fs::remove_file(&ready);
    }
    let _ = std::fs::remove_dir_all(suite_dir.join("applying"));
}

// [audit be258b42 M5] Copy the church's event store (relay.sqlite + its -wal/-shm side files) aside before an
// automatic update, while the relay is STOPPED (so the three files are consistent). Keeps the newest
// DB_BACKUPS_KEPT copies under suite/db-backup/<epoch>/. Returns the backup dir, or an error to abort the apply.
const DB_BACKUPS_KEPT: usize = 2;
const DB_FILES: [&str; 3] = ["relay.sqlite", "relay.sqlite-wal", "relay.sqlite-shm"];

fn backup_store(data_dir: &Path, suite_dir: &Path, log: &Path) -> std::io::Result<PathBuf> {
    let root = suite_dir.join("db-backup");
    // Name = epoch seconds, but always LATER than any existing backup (a clock that went back must not make the
    // new backup sort first and be pruned at once — audit 00aadeed N1).
    let newest_existing = std::fs::read_dir(&root)
        .ok()
        .map(|rd| rd.filter_map(|e| e.ok()).filter_map(|e| e.file_name().to_string_lossy().parse::<i64>().ok()).max())
        .flatten()
        .unwrap_or(i64::MIN);
    let name = now_epoch().max(newest_existing.saturating_add(1));
    let dir = root.join(name.to_string());
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir)?;
    for f in DB_FILES {
        let src = data_dir.join(f);
        if src.is_file() {
            if let Err(e) = std::fs::copy(&src, dir.join(f)) {
                let _ = std::fs::remove_dir_all(&dir);
                return Err(e);
            }
        }
    }
    // prune: keep the newest DB_BACKUPS_KEPT (names are epoch seconds)
    if let Ok(rd) = std::fs::read_dir(&root) {
        let mut names: Vec<i64> = rd
            .filter_map(|e| e.ok())
            .filter_map(|e| e.file_name().to_string_lossy().parse::<i64>().ok())
            .collect();
        names.sort_unstable();
        names.retain(|n| *n != name); // never the one just made
        // never one a live warning points to (audit a1cc6eff L4): a failed/skipped restore pins its backup with a
        // KEEP file, removed only when the operator says it has been dealt with (gateway.mjs).
        names.retain(|n| !root.join(n.to_string()).join("KEEP").exists());
        while names.len() + 1 > DB_BACKUPS_KEPT && !names.is_empty() {
            let old = names.remove(0);
            let _ = std::fs::remove_dir_all(root.join(old.to_string()));
        }
    }
    applog(log, &format!("suite: church data backed up to {dir:?}"));
    Ok(dir)
}

// Is any original store file held aside by an unfinished restore?
fn data_held_aside(data_dir: &Path) -> bool {
    store_paths(data_dir).iter().any(|l| aside_path(l).exists())
}

// The three store files and the names restore_store gives them while it works. Shared by restore_store and the
// start-up recovery (recover_interrupted_restore), so both read the same names.
fn store_paths(data_dir: &Path) -> [PathBuf; 3] {
    [data_dir.join("relay.sqlite-wal"), data_dir.join("relay.sqlite-shm"), data_dir.join("relay.sqlite")]
}
fn aside_path(live: &Path) -> PathBuf {
    PathBuf::from(format!("{}.restore-aside", live.display()))
}
fn tmp_path(live: &Path) -> PathBuf {
    PathBuf::from(format!("{}.restore-tmp", live.display()))
}

// Put the backed-up store back (relay STOPPED). [audit 5ad96e13 MEDIUM] All-or-nothing: the result is either the
// whole backup (relay.sqlite + its -wal) or the live files exactly as they were — never a mix, such as a restored
// main file with the bad update's -wal replayed onto it. Order:
//   1. copy the backup's files to *.restore-tmp            (nothing live touched yet)
//   2. move the live -wal and -shm aside, then the live main file  (each move checked; failure → put back)
//   3. bring in the backup's -wal (if it has one), then the main file LAST  (failure → undo everything)
//   4. only now delete what was set aside. The -shm is never restored: SQLite rebuilds it from the -wal.
// Ok(()) only when the restore really happened. Err(reason) otherwise: then the live store is as it was — or, if
// even putting a set-aside file back failed (retried), the reason says so and names the *.restore-aside files,
// which are LEFT IN PLACE (never deleted) for the next start's recovery and for a person (audit a1cc6eff L1).
// A crash anywhere in between is repaired at the next start by recover_interrupted_restore (audit a1cc6eff L2).
fn restore_store(data_dir: &Path, backup: &Path, log: &Path) -> Result<(), String> {
    let [wal, shm, main] = store_paths(data_dir);
    if !backup.join("relay.sqlite").is_file() {
        // Never touch the live store unless the backup really holds one (audit 00aadeed N1).
        let why = format!("the safety copy at {} has no relay.sqlite", backup.display());
        applog(log, &format!("suite: NOT restoring the church's data: {why}"));
        return Err(why);
    }
    let (tmp_main, tmp_wal) = (tmp_path(&main), tmp_path(&wal));
    let backup_has_wal = backup.join("relay.sqlite-wal").is_file();
    let cleanup_tmps = || {
        let _ = std::fs::remove_file(&tmp_main);
        let _ = std::fs::remove_file(&tmp_wal);
    };
    // 1. copies
    let copied = std::fs::copy(backup.join("relay.sqlite"), &tmp_main)
        .and_then(|_| if backup_has_wal { std::fs::copy(backup.join("relay.sqlite-wal"), &tmp_wal).map(|_| ()) } else { Ok(()) });
    if let Err(e) = copied {
        cleanup_tmps();
        let why = format!("copying the safety copy failed ({e})");
        applog(log, &format!("suite: NOT restoring the church's data: {why}; the live store is unchanged"));
        return Err(why);
    }
    // Put set-aside files back (reverse order, each with rename_retry inside restore_rename). Returns the asides
    // that could NOT be put back — those stay on disk.
    // The main file was set aside LAST, so it comes back FIRST. If IT cannot come back, the side files stay aside
    // too: putting the original -wal back next to a missing main file would make the next recovery take it for one
    // brought in from the backup and delete it (audit 55c3b306 N2).
    let put_back = |aside: &Vec<(PathBuf, PathBuf)>| -> Vec<PathBuf> {
        let mut stuck = Vec::new();
        for (live, moved) in aside.iter().rev() {
            if !stuck.is_empty() || restore_rename(moved, live, log).is_err() {
                stuck.push(moved.clone());
            }
        }
        stuck
    };
    let failed = |why: String, stuck: Vec<PathBuf>| -> String {
        if stuck.is_empty() {
            applog(log, &format!("suite: NOT restoring the church's data: {why}; the live store was put back as it was"));
            why
        } else {
            let names: Vec<String> = stuck.iter().map(|p| p.display().to_string()).collect();
            let full = format!("{why}, and putting the original back ALSO failed — the original files are kept as {}", names.join(", "));
            applog(log, &format!("suite: RESTORE FAILED and NOT undone: {full}"));
            full
        }
    };
    // 2. set the live files aside (side files first, main last); remember what moved so it can be put back
    let mut aside: Vec<(PathBuf, PathBuf)> = Vec::new();
    for live in [&wal, &shm, &main] {
        if live.exists() {
            let moved = aside_path(live);
            if let Err(e) = restore_rename(live, &moved, log) {
                let stuck = put_back(&aside);
                cleanup_tmps();
                let why = format!("could not set the live {} aside ({e})", live.file_name().unwrap_or_default().to_string_lossy());
                return Err(failed(why, stuck));
            }
            aside.push((live.to_path_buf(), moved));
        }
    }
    // 3. bring the backup in: -wal first, main LAST
    let mut placed: Vec<PathBuf> = Vec::new();
    let step = |from: &Path, to: &Path, placed: &mut Vec<PathBuf>| -> Result<(), String> {
        restore_rename(from, to, log).map_err(|e| format!("could not put {} in place ({e})", to.file_name().unwrap_or_default().to_string_lossy()))?;
        placed.push(to.to_path_buf());
        Ok(())
    };
    let brought = (if backup_has_wal { step(&tmp_wal, &wal, &mut placed) } else { Ok(()) })
        .and_then(|_| step(&tmp_main, &main, &mut placed));
    if let Err(why) = brought {
        for p in &placed {
            let _ = std::fs::remove_file(p);
        }
        let stuck = put_back(&aside);
        cleanup_tmps();
        return Err(failed(why, stuck));
    }
    // 4. done — drop what was set aside (the old -shm included: SQLite rebuilds it)
    for (_, moved) in &aside {
        let _ = std::fs::remove_file(moved);
    }
    applog(log, &format!("suite: church data restored from {backup:?}"));
    Ok(())
}

// [audit a1cc6eff L2] EVERY START, before the relay first runs: finish or undo a restore that was interrupted
// (power cut, crash) part-way through restore_store, using the same file names. The rule follows restore_store's
// order — side files are set aside before the main file, and the main file is brought in LAST:
//   • relay.sqlite.restore-aside exists AND relay.sqlite exists → the restore had completed (the backup's main
//     file is in place); only the clean-up was missed → delete the asides.             (all-restored)
//   • relay.sqlite.restore-aside exists, relay.sqlite missing    → it stopped before the backup's main file came
//     in → remove any brought-in -wal, put every aside back.                            (all-old)
//   • no main aside (it stopped while setting side files aside) → put those side files back.   (all-old)
// Temporary copies are always removed. Returns a plain-words note when it repaired anything (shown on the panel).
fn recover_interrupted_restore(data_dir: &Path, log: &Path) -> Option<String> {
    let [wal, shm, main] = store_paths(data_dir);
    let mut tmps = 0;
    for live in [&wal, &main] {
        if std::fs::remove_file(tmp_path(live)).is_ok() {
            tmps += 1;
        }
    }
    let asides: Vec<&PathBuf> = [&wal, &shm, &main].into_iter().filter(|l| aside_path(l).exists()).collect();
    if asides.is_empty() {
        return if tmps > 0 {
            applog(log, "launch: removed copies left by an interrupted data restore (the live store was never touched)");
            None
        } else {
            None
        };
    }
    let note;
    if aside_path(&main).exists() && main.exists() {
        for l in &asides {
            let _ = std::fs::remove_file(aside_path(l));
        }
        note = "a data restore was interrupted (the computer stopped) after the safety copy was already in place; it was completed at this start".to_string();
    } else {
        if aside_path(&main).exists() {
            // the backup's -wal may have been brought in already: it must not stay next to the old main file
            if !aside_path(&wal).exists() {
                let _ = std::fs::remove_file(&wal);
            }
        }
        // MAIN FIRST (audit 6f9b2ec0 L-b): once relay.sqlite is back, a crash during this recovery leaves a state the
        // next recovery reads as "only side files set aside" and finishes correctly; side files first would let the
        // next recovery mistake the just-restored original -wal for a brought-in one and delete it.
        let mut stuck = Vec::new();
        let mut order: Vec<&PathBuf> = asides.clone();
        order.sort_by_key(|l| if **l == main { 0 } else { 1 });
        for l in order {
            if !stuck.is_empty() {
                // the main file could not come back: leave every side file aside with it (audit 55c3b306 N2)
                stuck.push(aside_path(l).display().to_string());
                continue;
            }
            if l.exists() {
                let _ = std::fs::remove_file(l); // a brought-in side file; the old one replaces it
            }
            if restore_rename(&aside_path(l), l, log).is_err() {
                stuck.push(aside_path(l).display().to_string());
            }
        }
        note = if stuck.is_empty() {
            "a data restore was interrupted (the computer stopped) before it finished; the church's data was put back exactly as it was before it began".to_string()
        } else {
            format!("a data restore was interrupted and its original files could not all be put back; they are kept as {}", stuck.join(", "))
        };
    }
    applog(log, &format!("launch: {note}"));
    Some(note)
}

// The renames restore_store and its recovery make, through one function so tests can inject failures and
// crashes (audits 5ad96e13 LOW 3, a1cc6eff L1/L2). Production: rename_retry.
#[cfg(test)]
thread_local! {
    static RESTORE_RENAME_FAIL_AT: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
    static RESTORE_RENAME_COUNT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    // fail EVERY rename whose destination has this file name (e.g. "relay.sqlite": both bringing the backup's
    // main file in and putting the original back fail)
    static RESTORE_RENAME_FAIL_TO: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
    // simulate the computer stopping: panic right AFTER the Nth rename has happened
    static RESTORE_CRASH_AFTER: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
}

fn restore_rename(from: &Path, to: &Path, log: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    let n = {
        let n = RESTORE_RENAME_COUNT.with(|c| { let n = c.get(); c.set(n + 1); n });
        let name = to.file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default();
        if RESTORE_RENAME_FAIL_AT.with(|c| c.get()) == Some(n)
            || RESTORE_RENAME_FAIL_TO.with(|c| c.borrow().as_deref() == Some(name.as_str()))
        {
            return Err(std::io::Error::other("injected rename failure"));
        }
        n
    };
    let r = rename_retry(from, to, log);
    #[cfg(test)]
    if RESTORE_CRASH_AFTER.with(|c| c.get()) == Some(n) {
        panic!("simulated crash after rename #{n}");
    }
    r
}

// Health probe (I/O): poll public GET /status within the window and report the four facts health_outcome
// needs — (reachable, version_match, ok, degraded_storage). "version" must equal the SIGNED sha of the bundle we
// activated: the gateway reports BUILD.sha, which it reads from the same signed version.txt, so a match proves
// the code answering is the code we verified (audit HIGH 2 — the unsigned READY label no longer counts).
// `degraded_storage` is read from the `what` field of gateway.mjs's `degraded` object — emitted ONLY when
// STORE_DEGRADED, and then always `"storage"`; it is the only `what` key in /status.
// Returns as soon as it sees a fully-healthy state (version match + ok:true) so a clean apply is not labelled
// degraded over a transient blip; otherwise reports the best facts observed up to the deadline.
fn health_probe(signed_sha: &str, timeout: Duration) -> (bool, bool, bool, bool) {
    let deadline = Instant::now() + timeout;
    let mut reachable = false;
    let mut version_match = false;
    let mut degraded_storage = false;
    loop {
        if let Some(body) = http_get_loopback("/status", None) {
            reachable = true;
            let v_match = json_str_value(&body, "version")
                .map(|v| !signed_sha.is_empty() && v == signed_sha)
                .unwrap_or(false);
            if v_match {
                version_match = true;
                if json_bool_true(&body, "ok") {
                    // Fully healthy — the best possible verdict; stop here.
                    return (true, true, true, false);
                }
                // ok:false → is the sole reported degradation a storage one?
                degraded_storage =
                    json_str_value(&body, "what").map(|w| w == "storage").unwrap_or(false);
            }
        }
        if Instant::now() >= deadline {
            return (reachable, version_match, false, degraded_storage);
        }
        thread::sleep(Duration::from_millis(500));
    }
}


// ── Relay process host (apply seam) ─────────────────────────────────────────────────────────────
// The apply orchestration (maybe_apply / attempt_apply / spawn_and_wait / rollback_and_restart) needs exactly
// three capabilities from the shell: spawn the relay child, stop the current child, and point the control webview
// at the freshly-served app. Factoring them behind this trait lets the end-to-end apply harness drive the REAL
// orchestration against a REAL `node scripts/gateway.mjs` child with no Tauri runtime. In production the host is
// TauriHost, whose spawn is the ONE process spawn the launcher also uses (spawn_sidecar), so every relay the
// orchestration starts is one the launcher adopts and proves (launcher::Tick::Replaced). This is a pure seam: it
// moves no verify, anti-rollback, swap or health decision — those all stay in attempt_apply.
trait RelayHost {
    fn spawn_relay(&self, code_dir: &Path, payload: &Path, data_dir: &Path, log: &Path) -> Option<Arc<AtomicBool>>;
    fn stop_relay(&self);
    fn reload_webview(&self);
    /// Did the relay just spawned exit with the gateway's "refusing to start" code (78: a missing drive, a moved-out
    /// folder, a foreign key)? That is the DATA FOLDER's state, not the code's: it must never count as evidence that
    /// an update is bad (no quarantine, no retirement). Default: unknown → false (the harness's hosts).
    fn last_exit_refused(&self) -> bool {
        false
    }
}

// The payload's own build date (version.txt line 2 = git %cI), for the anti-rollback floor. Empty on an
// unstamped working tree ($Format…) — treated by date_after as "nothing to beat".
fn read_version_date(payload: &Path) -> String {
    match std::fs::read_to_string(payload.join("version.txt")) {
        Ok(s) => s.lines().nth(1).map(|x| x.trim().to_string()).unwrap_or_default(),
        Err(_) => String::new(),
    }
}

// Everything the apply/launch orchestration needs, bundled so the harness can drive the REAL functions: the relay
// host seam, the four paths, the node sidecar (verify + clock), and the clock itself (injected so a test can say
// "it is 14:00" without waiting for 14:00; production passes local_now on the node sidecar).
struct ApplyEnv<'a> {
    host: &'a dyn RelayHost,
    suite_dir: &'a Path,
    payload: &'a Path,
    data_dir: &'a Path,
    log: &'a Path,
    node: Option<&'a Path>,
    clock: &'a dyn Fn() -> Option<LocalNow>,
}

// What is running now: the code dir, the alive-flag of the current child (cleared by the pump when it exits),
// and the stop-timeout back-off.
struct RunState {
    code_dir: PathBuf,
    alive: Arc<AtomicBool>,
    cooldown_until: Option<Instant>,
}

// Spawn the relay from `dir`, record it as current, and wait (progress-based, wait_boot) for the port. Shared by
// startup, apply-start, recover and rollback.
fn spawn_and_wait(env: &ApplyEnv, st: &mut RunState, dir: &Path) -> Boot {
    st.code_dir = dir.to_path_buf();
    // [audit 55c3b306 N1] NEVER start a relay while the church's original data files are held aside by a restore
    // that could not finish or be undone: it would create a new relay.sqlite over them, and the next start's
    // recovery would read that as a finished restore and delete the originals. Every start path goes through here.
    if data_held_aside(env.data_dir) {
        applog(env.log, "suite: NOT starting the relay — the church's original data files are held aside (*.restore-aside)");
        return Boot::NotStarted;
    }
    match env.host.spawn_relay(dir, env.payload, env.data_dir, env.log) {
        Some(a) => {
            st.alive = a;
            match wait_boot(&st.alive) {
                // Exit 78 is the gateway refusing the FOLDER (a missing drive, a moved-out folder, a foreign key — the
                // relay storage launcher's refusals), whichever code is running: it says nothing about the code, so it
                // must never quarantine or retire an update. The launcher shows the refusal's own reason.
                Boot::Exited if env.host.last_exit_refused() => {
                    applog(env.log, "suite: the relay refused its data folder (exit 78); that is not the code's fault");
                    Boot::NotStarted
                }
                b => b,
            }
        }
        None => Boot::NotStarted,
    }
}

// Shared rollback-and-restart: restore active/ to last-good (or the baked-in payload), restart there, reload the
// webview, record a "rolledback" state that keeps the PREVIOUS installed identity, and switch auto-update off
// (audit M7); with `backup`, first restore the church's data from it (audit M5). ASSUMES the relay is stopped. Keeps the church ONLINE on known-good code. Does NOT write
// quarantine — the caller decides that, since a retain failure is a local-disk problem, not a bad bundle.
#[allow(clippy::too_many_arguments)]
fn rollback_and_restart(env: &ApplyEnv, st: &mut RunState, prev_state_raw: &str, day: &str, reason: &str, backup: Option<&Path>, stopped: bool, address_before: &str, quarantined: bool) {
    let suite_dir = env.suite_dir;
    // [audit M5] The new code ran against the church's data; put the pre-update copy back before anything reads it
    // — but only once the bad relay is confirmed stopped (audit 5ad96e13 LOW). A restore that does not happen, or
    // fails, is recorded (restoreFailed) and shown on the panel with where the safety copy is.
    let mut restore_failed = String::new();
    if let Some(b) = backup {
        if !stopped {
            restore_failed = format!("the update could not be stopped, so the church's data was not put back; the safety copy is at {}", b.display());
            applog(env.log, &format!("suite: NOT restoring the church's data: {restore_failed}"));
        } else if let Err(why) = restore_store(env.data_dir, b, env.log) {
            restore_failed = format!("the church's data could not be put back ({why}); the safety copy is at {}", b.display());
        }
        if !restore_failed.is_empty() {
            // pin the copy the warning names, so pruning can never delete it (audit a1cc6eff L4)
            let _ = std::fs::write(b.join("KEEP"), format!("{restore_failed}\n"));
        }
    }
    // [audit 6f9b2ec0 M1] If the restore could not even put the original files back, they are held as
    // *.restore-aside and relay.sqlite may be missing. Starting ANY relay now would create a new store over them and
    // the next start's recovery would then mistake that for a finished restore. So: start nothing, touch no code
    // files, switch auto-update off, and say what to do. The next start's recovery (before any relay runs) puts the
    // originals back from the same names.
    if data_held_aside(env.data_dir) {
        switch_auto_update_off(env.data_dir, env.log);
        let prev_sha = json_str_value(prev_state_raw, "installedSha").unwrap_or_default();
        let prev_ver = json_str_value(prev_state_raw, "installedVersion").unwrap_or_default();
        let prev_date = json_str_value(prev_state_raw, "installedDate").unwrap_or_default();
        let why = format!("{reason}; the church's data could not be put back or undone, so the relay was NOT restarted. Restart this computer: the Suite puts the original data back before it starts");
        write_state(suite_dir, &StateRec {
            sha: &prev_sha, version: &prev_ver, date: &prev_date, last_applied: day,
            outcome: "stuck", reason: &why, auto_off: true, address_before, restore_failed: &restore_failed, quarantined,
        }, env.log);
        applog(env.log, "suite: ROLLBACK HELD — original data files are set aside; no relay started until the next start's recovery");
        return;
    }
    // [audit a1cc6eff L3] The bad relay did not stop: do NOT start the shipped version on top of it (it would fail to
    // bind, or look started while the bad one keeps serving). Leave the files alone (the bad relay may hold them),
    // switch auto-update off, and say plainly what to do. The next start runs the shipped code (switch off).
    if !stopped {
        switch_auto_update_off(env.data_dir, env.log);
        let prev_sha = json_str_value(prev_state_raw, "installedSha").unwrap_or_default();
        let prev_ver = json_str_value(prev_state_raw, "installedVersion").unwrap_or_default();
        let prev_date = json_str_value(prev_state_raw, "installedDate").unwrap_or_default();
        let why = format!("{reason}, and it could not be stopped — it is still running. Restart this computer; the Suite will then start the version it came with");
        write_state(suite_dir, &StateRec {
            sha: &prev_sha, version: &prev_ver, date: &prev_date, last_applied: day,
            outcome: "stuck", reason: &why, auto_off: true, address_before, restore_failed: &restore_failed, quarantined,
        }, env.log);
        applog(env.log, "suite: ROLLBACK BLOCKED — the bad relay did not stop; nothing restarted on top of it");
        return;
    }
    let active = suite_dir.join("active");
    let last_good = suite_dir.join("last-good");
    let dir = match rollback_target(false, last_good.exists()) {
        RollbackTarget::LastGood => {
            let _ = std::fs::remove_dir_all(&active);
            let _ = rename_retry(&last_good, &active, env.log);
            let _ = std::fs::remove_file(suite_dir.join("active.tgz"));
            let _ = std::fs::remove_file(suite_dir.join("active.sig"));
            let _ = rename_retry(&suite_dir.join("last-good.tgz"), &suite_dir.join("active.tgz"), env.log);
            let _ = rename_retry(&suite_dir.join("last-good.sig"), &suite_dir.join("active.sig"), env.log);
            // If last-good could not be put back, the shipped code — never a missing folder (audit 00aadeed N3).
            if active.join("scripts").join("gateway.mjs").is_file() { active.clone() } else { env.payload.to_path_buf() }
        }
        RollbackTarget::Payload | RollbackTarget::Keep => {
            let _ = std::fs::remove_dir_all(&active);
            let _ = std::fs::remove_file(suite_dir.join("active.tgz"));
            let _ = std::fs::remove_file(suite_dir.join("active.sig"));
            env.payload.to_path_buf()
        }
    };
    switch_auto_update_off(env.data_dir, env.log);
    spawn_and_wait(env, st, &dir);
    env.host.reload_webview();
    // Keep the previous installed identity (we reverted); mark lastApplied so a bad bundle isn't retried in this
    // window, and record the rollback + why for the UI.
    let prev_sha = json_str_value(prev_state_raw, "installedSha").unwrap_or_default();
    let prev_ver = json_str_value(prev_state_raw, "installedVersion").unwrap_or_default();
    let prev_date = json_str_value(prev_state_raw, "installedDate").unwrap_or_default();
    write_state(suite_dir, &StateRec {
        sha: &prev_sha, version: &prev_ver, date: &prev_date, last_applied: day,
        outcome: "rolledback", reason, auto_off: true, address_before, restore_failed: &restore_failed, quarantined,
    }, env.log);
}

// The staged bundle, if there is one and the switch is on: (READY version label, READY sha, READY mtime epoch,
// the HH:MM target in minutes, the marker text). None = nothing to do.
fn staged_and_enabled(env: &ApplyEnv) -> Option<(String, String, i64, u32, String)> {
    let at_raw = std::fs::read_to_string(env.data_dir.join("suite-autoupdate")).ok()?; // not enabled → None
    let target_min = parse_hhmm(&at_raw).unwrap_or(180); // default 03:00, matching the relay default
    // Anything staged? (P3 may leave an unverified .tmp with no READY after a crash — we act only on READY.)
    let ready_path = env.suite_dir.join("staging").join("READY");
    let ready_raw = std::fs::read_to_string(&ready_path).ok()?;
    let staged_epoch = std::fs::metadata(&ready_path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(i64::MAX);
    let r_version = json_str_value(&ready_raw, "version").unwrap_or_default();
    let r_sha = json_str_value(&ready_raw, "sha").unwrap_or_default();
    if r_sha.is_empty() {
        applog(env.log, "suite: staged READY missing sha; discarding");
        discard_staging(env.suite_dir);
        return None;
    }
    Some((r_version, r_sha, staged_epoch, target_min, at_raw.trim().to_string()))
}

// THE CONTROLLER TICK (about once a minute while the Suite runs). Applies a staged update only INSIDE the
// operator's window and once per window [audit H1]. Called OUTSIDE the keep-awake-off / token early-continues so
// turning keep-awake off never disables auto-update.
fn maybe_apply(env: &ApplyEnv, st: &mut RunState) {
    // [AUDIT FIX #3] After a stop-timeout we back off (see attempt_apply).
    if !cooldown_elapsed(Instant::now(), st.cooldown_until) {
        return;
    }
    // Never while the church's original data is held aside by an unfinished restore (audit d1a4f921 L2b): an apply
    // would back up an empty store, prune a real backup and repoint the warning. The next start recovers first.
    if data_held_aside(env.data_dir) {
        return;
    }
    let Some((r_version, r_sha, _staged, target_min, at)) = staged_and_enabled(env) else { return };
    if env.node.is_none() {
        applog(env.log, "suite: apply gate — node sidecar not found; cannot verify/apply");
        return;
    }
    let Some(now) = (env.clock)() else { return };
    let state_raw = std::fs::read_to_string(env.suite_dir.join("state.json")).unwrap_or_default();
    let last_applied = json_str_value(&state_raw, "lastApplied").unwrap_or_default();
    if !due(&now, target_min, &last_applied) {
        return;
    }
    let day = window_day(&now, target_min).to_string();
    applog(env.log, &format!("suite: inside the apply window ({at}, now {}min); applying staged {r_version}", now.min));
    attempt_apply(env, st, &r_version, &r_sha, &state_raw, &day);
}

// EVERY START of the Suite, before the relay first runs. (1) Choose the code tree (launch_code_dir: H3 + the
// M1 tree repair). (2) If an update is waiting and its window is open now, or was missed while the computer was
// off or asleep, apply it now — the relay is not running yet, so nobody is cut off (owner decision Q3). (3)
// Start the relay if the apply did not, and when it is the override, confirm it really comes up and identifies
// as the signed build; if not, return to the shipped code, retire the override and switch auto-update off
// (audit M1 — "the relay stays down on every launch").
// (The app calls startup_with through the launcher; the apply harness calls this.)
#[cfg_attr(not(test), allow(dead_code))]
fn startup(env: &ApplyEnv) -> RunState {
    startup_with(env, true)
}

// startup() with the launch-time apply allowed or not. The launcher passes false for the start that is a data move's
// check (launcher::RelayEnv::checking): nothing may change under a moved store before the check has counted it.
fn startup_with(env: &ApplyEnv, allow_apply: bool) -> RunState {
    // [audit a1cc6eff L2] Before anything reads the church's data: repair a restore a crash interrupted, and leave a
    // note for the panel. (The launcher already ran this from before_start, before a move's begin-check, and then
    // this finds nothing to do; the apply harness calls startup() directly, so it stays here too.)
    repair_interrupted_restore(env.suite_dir, env.data_dir, env.log);
    let choice = launch_code_dir(env.payload, env.suite_dir, env.data_dir, env.node, env.log);
    let mut st = RunState {
        code_dir: choice.dir.clone(),
        alive: Arc::new(AtomicBool::new(false)), // nothing is running yet
        cooldown_until: None,
    };
    // No launch-time apply while the church's original data is held aside (audit b4e69a7c L2): it could not start a
    // relay, but it would back up an empty store, prune a real backup and repoint the warning at the empty one.
    let held = data_held_aside(env.data_dir);
    if let (true, false, Some((r_version, r_sha, staged, target_min, _)), Some(_)) = (allow_apply, held, staged_and_enabled(env), env.node) {
        if let Some(now) = (env.clock)() {
            let state_raw = std::fs::read_to_string(env.suite_dir.join("state.json")).unwrap_or_default();
            let last_applied = json_str_value(&state_raw, "lastApplied").unwrap_or_default();
            if due(&now, target_min, &last_applied) || missed_window(&now, target_min, staged, &last_applied) {
                let day = window_day(&now, target_min).to_string();
                applog(env.log, &format!("launch: an update ({r_version}) was waiting for a window this computer missed or is in; applying it before starting"));
                attempt_apply(env, &mut st, &r_version, &r_sha, &state_raw, &day);
            }
        }
    }
    if data_held_aside(env.data_dir) {
        // The church's original data is held aside — either this start's recovery could not put it back, or the
        // launch-time apply's rollback could not (audit 55c3b306 N1, both routes). Start NOTHING, and do not
        // overwrite the "stuck" record. The window shows "relay not reachable"; relay-launch.log and recovered.txt
        // say why and where the files are.
        applog(env.log, "launch: the church's original data is held aside after a failed restore; the relay is NOT started. Get help: see relay-launch.log");
        return st;
    }
    if st.alive.load(Ordering::SeqCst) {
        return st; // the apply (or its rollback) already started the relay and health-checked it
    }
    let dir = st.code_dir.clone();
    // Something already answering on the port (e.g. an orphaned relay from a crashed session) would answer the
    // health probe in the update's place; then nothing can be concluded about the update (audit 6630e30d M2).
    let port_busy = port_reachable();
    let boot = spawn_and_wait(env, &mut st, &dir);
    if let Some(id) = choice.signed.as_ref().filter(|_| dir == choice.dir) {
        if port_busy {
            applog(env.log, "launch: the relay port was already in use before the start; cannot judge the downloaded update, leaving it in place");
            return st;
        }
        let (reachable, version_match, _, _) = if boot == Boot::Up {
            health_probe(&id.sha, boot_timing().health)
        } else {
            (false, false, false, false)
        };
        if !(reachable && version_match) {
            // Only EVIDENCE that the update's code is bad retires it and switches auto-update off: its process
            // exited, or it answered as a different build. A slow or silent start (a big church, Defender) or a
            // relay that could not be started at all (no sidecar) falls back for THIS run only and keeps the
            // update and the switch — the next start tries again (audit 6630e30d MEDIUM 2).
            let proven_bad = boot == Boot::Exited || (reachable && !version_match);
            applog(env.log, &format!(
                "launch: the downloaded update did not come up (boot={boot:?} reachable={reachable} version_match={version_match}); running the shipped code{}",
                if proven_bad { " and retiring the update" } else { " this time" }
            ));
            if boot == Boot::Up {
                let _ = prepare_restart(env.data_dir, env.log);
            }
            env.host.stop_relay();
            let _ = wait_stopped(&st.alive, Duration::from_secs(20));
            let prev_raw = std::fs::read_to_string(env.suite_dir.join("state.json")).unwrap_or_default();
            let la = json_str_value(&prev_raw, "lastApplied").unwrap_or_default();
            if proven_bad {
                retire_override(env.suite_dir, env.log);
                switch_auto_update_off(env.data_dir, env.log);
                write_state(env.suite_dir, &StateRec {
                    sha: "", version: "", date: "", last_applied: &la, outcome: "launch-failed",
                    reason: "the downloaded update would not start, so the Suite went back to the version it came with",
                    auto_off: true, address_before: "", restore_failed: "", quarantined: false,
                }, env.log);
            } else {
                write_state(env.suite_dir, &StateRec {
                    sha: &json_str_value(&prev_raw, "installedSha").unwrap_or_default(),
                    version: &json_str_value(&prev_raw, "installedVersion").unwrap_or_default(),
                    date: &json_str_value(&prev_raw, "installedDate").unwrap_or_default(),
                    last_applied: &la, outcome: "launch-slow",
                    reason: "the downloaded update was too slow to start this time; it will be tried again at the next start",
                    auto_off: false, address_before: "", restore_failed: "", quarantined: false,
                }, env.log);
            }
            let payload = env.payload.to_path_buf();
            spawn_and_wait(env, &mut st, &payload);
            env.host.reload_webview();
        }
    }
    st
}

// The apply, fail-closed at every step. Any failure leaves the Suite running a known-good tree (the one it was
// already running, last-good, or the baked-in payload) and never leaves a half-applied active/. When called from
// startup nothing is running yet: the stop is then a no-op and every abort path that would "restart the current
// code" leaves that to startup.
fn attempt_apply(env: &ApplyEnv, st: &mut RunState, r_version: &str, r_sha: &str, prev_state_raw: &str, day: &str) {
    let (suite_dir, payload, log) = (env.suite_dir, env.payload, env.log);
    let node = match env.node {
        Some(n) => n,
        None => return,
    };
    // For the whole apply — snapshot, stop, backup, swap, health check, any restore — this folder carries the apply
    // marker, so neither the panel (GET /storage) nor the launcher starts a data move under it. Dropped on every return.
    // A restore of the church's data is waiting (fixes audit H-1 route 2, the LAUNCH-time and tick route): its relay's
    // next boot carries it out. No update before it — not even the snapshot. (A restore staged while the apply runs is
    // caught again at step 4c, once the relay is down.)
    if restore_pending(env.data_dir) {
        // once, not every minute of the window (fixes audit L-c); the panel says it too (GET /update heldByRestore)
        if !RESTORE_WAIT_LOGGED.swap(true, Ordering::SeqCst) {
            applog(log, "suite: APPLY deferred — a restore of the church's data is waiting; the restore goes first, the update waits");
        }
        return;
    }
    RESTORE_WAIT_LOGGED.store(false, Ordering::SeqCst);
    let _marker = ApplyMarker::hold(suite_dir, log);
    let staging = suite_dir.join("staging");
    let was_running = st.alive.load(Ordering::SeqCst);
    // Restart whatever was running before (only if something was).
    let restart_prev = |st: &mut RunState| {
        if was_running {
            let prev = if st.code_dir.join("scripts").join("gateway.mjs").is_file() { st.code_dir.clone() } else { payload.to_path_buf() };
            spawn_and_wait(env, st, &prev);
        }
    };
    let keep_prev = |outcome: &str, reason: &str| {
        write_state(suite_dir, &StateRec {
            sha: &json_str_value(prev_state_raw, "installedSha").unwrap_or_default(),
            version: &json_str_value(prev_state_raw, "installedVersion").unwrap_or_default(),
            date: &json_str_value(prev_state_raw, "installedDate").unwrap_or_default(),
            last_applied: day, outcome, reason,
            auto_off: false, address_before: "", restore_failed: "", quarantined: false,
        }, log);
    };

    // 0. [audit L9] Take the staged pair out of staging/ into suite/applying/ BEFORE verifying it.
    let applying = suite_dir.join("applying");
    let _ = std::fs::remove_dir_all(&applying);
    let a_tgz = applying.join("bundle.tgz");
    let a_sig = applying.join("bundle.sig");
    let took = std::fs::create_dir_all(&applying).is_ok()
        && rename_retry(&staging.join("bundle.tgz"), &a_tgz, log).is_ok()
        && rename_retry(&staging.join("bundle.sig"), &a_sig, log).is_ok();

    // 1. Authoritatively re-verify the snapshot (don't trust READY alone). Payload verifier + key. The identity
    //    used from here on is the one INSIDE the signed bytes (audit HIGH 2) — READY is only a hint.
    let signed = if took { verify_tarball(node, payload, &a_tgz, &a_sig, log) } else { None };
    let signed = match signed {
        Some(id) => id,
        None => {
            applog(log, "suite: APPLY aborted — staged bundle missing or failed signature verify; discarding it");
            finish_snapshot(suite_dir, r_sha);
            return;
        }
    };

    // 2. Anti-rollback, from the SIGNED identity: it must be what READY named, not dated in the future, and
    //    strictly after MAX(payload date, installed date) by INSTANT.
    let installed_date = json_str_value(prev_state_raw, "installedDate").unwrap_or_default();
    let now = now_epoch();
    let floor = anti_rollback_floor(&read_version_date(payload), &installed_date);
    if let Err(why) = signed_bundle_verdict(&signed, r_sha, &floor, now) {
        applog(log, &format!(
            "suite: APPLY aborted — {why} (signed {} {} vs READY {r_sha}, floor {floor}); discarding",
            short_sha(&signed.sha), signed.date
        ));
        finish_snapshot(suite_dir, r_sha);
        return;
    }
    let r_sha: &str = &signed.sha;
    let r_date: &str = &signed.date;

    // 3. Quarantine: a sha that already failed health is never auto-applied again.
    let q = std::fs::read_to_string(suite_dir.join("quarantine-sha")).unwrap_or_default();
    if q.trim() == r_sha {
        applog(log, "suite: APPLY aborted — staged sha is quarantined; discarding staging");
        finish_snapshot(suite_dir, r_sha);
        return;
    }

    // 4. Stop the relay and confirm it is fully down (pid gone AND port free) before touching active/. First ask
    //    it to close its tunnel cleanly (audit M6) — only if it is running.
    let address_before = if was_running { prepare_restart(env.data_dir, log) } else { String::new() };
    applog(log, "suite: stopping relay for code swap");
    env.host.stop_relay();
    if !wait_stopped(&st.alive, Duration::from_secs(20)) {
        // [AUDIT FIX #3] Back off before retrying so we don't kill→20s-wait→respawn every ~60s against a
        // wedged child. The relay never swapped, so restarting prev keeps the church online meanwhile. The
        // snapshot goes back to staging/ (unless the relay has staged another one meanwhile) for a later try.
        st.cooldown_until = Some(Instant::now() + APPLY_COOLDOWN);
        applog(log, "suite: APPLY aborted — relay did not stop cleanly; restarting current code, keeping staging; backing off apply ~1h");
        if !staging.join("bundle.tgz").exists() {
            let _ = rename_retry(&a_tgz, &staging.join("bundle.tgz"), log);
            let _ = rename_retry(&a_sig, &staging.join("bundle.sig"), log);
        }
        let _ = std::fs::remove_dir_all(&applying);
        let prev = st.code_dir.clone();
        spawn_and_wait(env, st, &prev);
        return;
    }

    // 4b. A MOVE GOES FIRST. The relay may have accepted a data move in the moment before the marker above was
    //     written (it then wrote .move-request and stopped itself). Now that it is down nothing can write one, so this
    //     check is final: if a request is there, nothing has been touched yet — put the snapshot back for a later
    //     window, record nothing, and do NOT restart the relay: the launcher carries out the move (Tick::MoveRequested).
    //     Whether or not the relay was still running when the apply began (full audit L-1: it may have stopped itself
    //     for the move in the moment between the tick's own request check and here).
    if env.data_dir.join(launcher::MOVE_REQUEST).exists() {
        applog(log, "suite: APPLY deferred — the relay asked for a data move just before it stopped; the move goes first, the update waits");
        if !staging.join("bundle.tgz").exists() {
            let _ = rename_retry(&a_tgz, &staging.join("bundle.tgz"), log);
            let _ = rename_retry(&a_sig, &staging.join("bundle.sig"), log);
        }
        let _ = std::fs::remove_dir_all(&applying);
        return;
    }
    // 4c. A RESTORE GOES FIRST (fixes audit H-1 route 2). A restore staged while the relay ran (.restore-pending)
    //     is carried out by the relay's next boot. Backing up the store now would copy the OLD store, and the update's
    //     boot would swap the restored key and church in under it — a later rollback would then put the old store back
    //     under the restored identity. Put the snapshot back, record nothing, and start the current code again: its
    //     boot carries the restore out; the update waits for a later window.
    if restore_pending(env.data_dir) {
        applog(log, "suite: APPLY deferred — a restore of the church's data is waiting; the restore goes first, the update waits");
        if !staging.join("bundle.tgz").exists() {
            let _ = rename_retry(&a_tgz, &staging.join("bundle.tgz"), log);
            let _ = rename_retry(&a_sig, &staging.join("bundle.sig"), log);
        }
        let _ = std::fs::remove_dir_all(&applying);
        // On the tick route this restarts the relay now, and its boot carries out the steward's staged restore during
        // the window, without the app being reopened (stated in the fixes audit NIT; the steward asked for the restore).
        // The launcher is told this boot carried out a restore (restore_handed_to_boot), which it cannot see itself:
        // the restore was staged after it last looked.
        if was_running {
            RESTORE_HANDED_TO_BOOT.store(true, Ordering::SeqCst);
        }
        restart_prev(st);
        return;
    }

    // 5. [audit M5] Back the church's data up while nothing is writing it. No backup → no update.
    let backup = match backup_store(env.data_dir, suite_dir, log) {
        Ok(b) => b,
        Err(e) => {
            applog(log, &format!("suite: APPLY aborted — could not back up the church's data first ({e}); restarting current"));
            keep_prev("not-applied", "this computer could not make a safety copy of the church's data first");
            finish_snapshot(suite_dir, r_sha);
            restart_prev(st);
            return;
        }
    };

    // 6. Unpack to active.new and check it IS the signed build, then promote: active -> last-good,
    //    active.new -> active. [audit L4] Every rename is checked; a failure puts things back and aborts.
    let active = suite_dir.join("active");
    let active_new = suite_dir.join("active.new");
    let last_good = suite_dir.join("last-good");
    let _ = std::fs::remove_dir_all(&active_new);
    let unpacked = std::fs::create_dir_all(&active_new).is_ok()
        && untar(&a_tgz, &active_new, log)
        && active_tree_matches(&active_new, &signed);
    if !unpacked {
        applog(log, "suite: APPLY aborted — unpack failed or the unpacked tree is not the signed build; restarting current");
        let _ = std::fs::remove_dir_all(&active_new);
        // Once per window: record the attempt so the next tick does not stop the relay again (audit 6630e30d M1).
        keep_prev("not-applied", "the update could not be unpacked on this computer");
        finish_snapshot(suite_dir, r_sha);
        restart_prev(st);
        return;
    }
    let _ = std::fs::remove_dir_all(&last_good);
    let _ = std::fs::remove_file(suite_dir.join("last-good.tgz"));
    let _ = std::fs::remove_file(suite_dir.join("last-good.sig"));
    let had_active = active.exists();
    if had_active {
        let moved = rename_retry(&active, &last_good, log).is_ok()
            && rename_retry(&suite_dir.join("active.tgz"), &suite_dir.join("last-good.tgz"), log).is_ok()
            && rename_retry(&suite_dir.join("active.sig"), &suite_dir.join("last-good.sig"), log).is_ok();
        if !moved {
            applog(log, "suite: APPLY aborted — could not set the current update aside; putting it back");
            if !active.exists() {
                let _ = rename_retry(&last_good, &active, log);
            }
            if !suite_dir.join("active.tgz").exists() {
                let _ = rename_retry(&suite_dir.join("last-good.tgz"), &suite_dir.join("active.tgz"), log);
            }
            if !suite_dir.join("active.sig").exists() {
                let _ = rename_retry(&suite_dir.join("last-good.sig"), &suite_dir.join("active.sig"), log);
            }
            let _ = std::fs::remove_dir_all(&active_new);
            keep_prev("not-applied", "this computer could not set the current version aside to install the update");
            finish_snapshot(suite_dir, r_sha);
            restart_prev(st);
            return;
        }
    }
    // Promote the new tree AND its verified tarball + signature (the pair the next start re-verifies). Any
    // failure: the relay is still stopped and the new code never ran → roll back, no data restore, no quarantine.
    let promoted = rename_retry(&active_new, &active, log).is_ok()
        && rename_retry(&a_tgz, &suite_dir.join("active.tgz"), log).is_ok()
        && rename_retry(&a_sig, &suite_dir.join("active.sig"), log).is_ok();
    if !promoted {
        applog(log, "suite: APPLY FAILED — could not put the update in place; rolling back to last-good/payload");
        let _ = std::fs::remove_dir_all(&active_new);
        rollback_and_restart(env, st, prev_state_raw, day, "this computer could not put the update in place", None, true, &address_before, false);
        finish_snapshot(suite_dir, r_sha);
        applog(log, "suite: rollback complete (promote failure)");
        return;
    }

    // 7. Start from active/ (PAYLOAD_DIR=payload via spawn_relay), reload the webview.
    applog(log, "suite: starting relay from active/ (override)");
    let boot = spawn_and_wait(env, st, &active);
    env.host.reload_webview();

    // 8. Health: probe public /status for reachability, version identity, ok, and whether an ok:false is
    //    SOLELY a degraded store; decide via the pure matrix. [AUDIT FIX #1] A good bundle that boots and
    //    identifies correctly is NOT rolled back/quarantined just because the store is transiently degraded.
    //    [audit M4] Only a relay that EXITED counts as a crash when nothing answered.
    let (reachable, version_match, ok, degraded_storage) = if boot == Boot::Up {
        health_probe(r_sha, boot_timing().health)
    } else {
        (false, false, false, false)
    };
    // NotStarted (the host could not start a process) says nothing about the code; the alive-flag then still
    // belongs to the relay just stopped, so it is not consulted (audit 00aadeed N2).
    let crashed = boot == Boot::Exited || (boot == Boot::Up && !st.alive.load(Ordering::SeqCst));
    match health_outcome(reachable, version_match, ok, degraded_storage, crashed) {
        Outcome::Keep { store_degraded } => {
            // 9. Record success and clear staging. The new code booted and identifies as what we activated.
            let outcome = if store_degraded { "applied-store-degraded" } else { "applied" };
            write_state(suite_dir, &StateRec {
                sha: r_sha, version: r_version, date: r_date, last_applied: day, outcome, reason: "", auto_off: false,
                address_before: &address_before, restore_failed: "", quarantined: false,
            }, log);
            finish_snapshot(suite_dir, r_sha);
            let short = short_sha(r_sha);
            if store_degraded {
                applog(log, &format!("suite: APPLY OK (store degraded — kept, not quarantined) — now running {r_version} ({short})"));
            } else {
                applog(log, &format!("suite: APPLY OK — now running {r_version} ({short})"));
            }
        }
        Outcome::Rollback { quarantine } => {
            applog(log, &format!(
                "suite: APPLY health check FAILED (boot={boot:?} reachable={reachable} version_match={version_match} ok={ok}) — rolling back{}",
                if quarantine { " and quarantining sha" } else { " (not quarantined: it may only have been slow)" }
            ));
            // [audit 93619117 L2] state.json says "quarantined" only if the skip list was really written
            let banned = quarantine && write_file_atomic(&suite_dir.join("quarantine-sha"), &format!("{r_sha}\n"), log).is_ok();
            if quarantine && !banned {
                applog(log, "suite: could not write quarantine-sha; the release is NOT skipped and the panel will not say it is");
            }
            // Stop the freshly-started (bad) relay — closing its tunnel cleanly first (audit 00aadeed N4) — then roll
            // back, restore the data, restart on known-good code.
            if boot == Boot::Up {
                let _ = prepare_restart(env.data_dir, log);
            }
            env.host.stop_relay();
            let stopped = wait_stopped(&st.alive, Duration::from_secs(20));
            let why = if boot == Boot::Exited {
                "the update stopped as soon as it started"
            } else if !reachable {
                "the update did not answer in time"
            } else if !version_match {
                "the update started but reported the wrong version"
            } else {
                "the update started but reported a problem"
            };
            rollback_and_restart(env, st, prev_state_raw, day, why, Some(&backup), stopped, &address_before, banned);
            finish_snapshot(suite_dir, r_sha);
            applog(log, "suite: rollback complete");
        }
    }
}

// ── the apply marker: "an update is being applied in this data folder" ──────────────────────────────────────
// Held (as suite/apply-in-progress) for the whole of attempt_apply — from taking the staged bundle to the health
// verdict and any data restore. Two readers: the gateway's GET /storage refuses a move while it exists
// (`suite-update-applying`), and the launcher refuses a move it finds (TauriHost::move_blocked). It lives inside the
// data folder, so it is always the RESOLVED folder's. A marker a crash left behind is removed at the next start
// (TauriHost::before_start) — nothing can be applying then.
const APPLY_MARKER: &str = "apply-in-progress";

struct ApplyMarker(PathBuf);

impl ApplyMarker {
    fn hold(suite_dir: &Path, log: &Path) -> ApplyMarker {
        let p = suite_dir.join(APPLY_MARKER);
        if write_file_atomic(&p, &format!("{{\"pid\":{},\"at\":{}}}\n", std::process::id(), now_epoch()), log).is_err() {
            // The apply still re-checks for a move request once the relay is down (attempt_apply step 4b), so a
            // marker that could not be written cannot let a move and an apply overlap; it only loses the early warning.
            applog(log, "suite: could not write the apply marker; the move check after the stop still applies");
        }
        ApplyMarker(p)
    }
}

impl Drop for ApplyMarker {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

// Is a data move under way according to its journal (storage.json `move.state`)? The same set as relay-move.mjs
// ACTIVE. The launcher only ticks while no move runs, so this is a second lock on the same door, not the first.
// (Pinned to relay-move.mjs's list by the_shells_active_move_states_are_relay_move_mjs_active_states — full audit N-1.)
const MOVE_ACTIVE_STATES: [&str; 7] = ["renaming", "copying", "verifying", "switching", "switched", "checking", "rolling-back"];
fn move_journal_active(config_file: &Path) -> bool {
    let v = launcher::read_state(config_file);
    v.get("move").and_then(|m| m.get("state")).and_then(|s| s.as_str()).map(|s| MOVE_ACTIVE_STATES.contains(&s)).unwrap_or(false)
}

// EVERY START, before the relay first runs: repair a data restore a crash interrupted, and leave a note for the
// panel (suite/recovered.txt; cleared when the operator acknowledges it, gateway.mjs). Shared by startup() and the
// launcher's before_start hook (which runs it earlier, before a move's begin-check counts the store); the second
// call finds nothing to do.
fn repair_interrupted_restore(suite_dir: &Path, data_dir: &Path, log: &Path) {
    // [audit a1cc6eff L2] Before anything reads the church's data.
    if let Some(note) = recover_interrupted_restore(data_dir, log) {
        let _ = write_file_atomic(&suite_dir.join("recovered.txt"), &format!("{note}\n"), log);
        // a "stuck … NOT restarted" record from before this start is now out of date (audit 55c3b306 N3)
        let prev = std::fs::read_to_string(suite_dir.join("state.json")).unwrap_or_default();
        if json_str_value(&prev, "lastOutcome").as_deref() == Some("stuck") && !data_held_aside(data_dir) {
            write_state(suite_dir, &StateRec {
                sha: &json_str_value(&prev, "installedSha").unwrap_or_default(),
                version: &json_str_value(&prev, "installedVersion").unwrap_or_default(),
                date: &json_str_value(&prev, "installedDate").unwrap_or_default(),
                last_applied: &json_str_value(&prev, "lastApplied").unwrap_or_default(),
                outcome: "recovered", reason: &note, auto_off: true, address_before: "", restore_failed: "", quarantined: false,
            }, log);
        }
    }
}

const HELD_TITLE: &str = "Your church's data needs attention";
fn held_reason(log: &Path) -> String {
    format!(
        "An update could not put your church's data back, so the original files are kept to one side and the relay was not started. Restart this computer: the Suite puts them back before it starts. If this stays, details are in {}",
        log.display()
    )
}

// ── the glue: the launcher's host, with the auto-update inside it ────────────────────────────────────────────
// SuiteHost is the launcher::Host the app runs, and the RelayHost the auto-update orchestration uses. It holds every
// decision of the integration; the only things it asks of the platform are behind `Shell` (a process, a window, the
// bundled node), so the apply harness drives the REAL SuiteHost under the REAL launcher::run with a test shell
// (apply_harness_test.rs, the "launcher" scenarios). Production's shell is TauriShell, below.
trait Shell: Sync {
    /// start `node scripts/gateway.mjs <PORT>` with cwd `code_dir` and exactly `env`; the one process spawn
    fn start(&self, code_dir: &Path, env: &[(String, String)]) -> Result<Proc, String>;
    /// kill the relay process started last, if it still runs
    fn kill_current(&self);
    /// run the bundled node on `<payload>/<args>` (the mover's CLI) and wait for it
    fn node(&self, args: &[String]) -> launcher::NodeOut;
    fn progress(&self, p: &launcher::Progress);
    fn opened(&self, data_dir: &Path);
    fn quitting(&self) -> bool;
}

/// A relay process: what the launcher reads (exit code, the stderr tail an exit-78 reason is in) and what the
/// auto-update reads (an alive-flag its clean-stop and boot waits poll).
struct Proc {
    exit: Arc<Mutex<Option<launcher::Exit>>>,
    err: Arc<Mutex<String>>,
    alive: Arc<AtomicBool>,
    kill: Arc<dyn Fn() + Send + Sync>,
}

impl launcher::RelayHandle for Proc {
    fn exit(&self) -> Option<launcher::Exit> {
        self.exit.lock().unwrap().clone()
    }
    fn stderr_tail(&self) -> String {
        self.err.lock().unwrap().clone()
    }
    fn kill(&self) {
        (self.kill)()
    }
}

struct SuiteHost<'s> {
    shell: &'s dyn Shell,
    payload: PathBuf,
    log: PathBuf,
    /// THE data folder the relay runs on right now: set by the launcher at every start (a move, a rollback), read by
    /// every Rust reader of the data folder (keep-awake's admin.json / keep-awake-off, the LAN marker via relay_env,
    /// TRINITY_DATA_DIR, and — through ApplyEnv — the auto-update's suite/, store backup, restore, held-originals
    /// guard and apply marker).
    current: Arc<Mutex<PathBuf>>,
    /// <app config dir>/storage.json (TRINITY_STORAGE_STATE, and the move journal)
    storage_state: PathBuf,
    /// the bundled node, for the auto-update's verifier
    node: Option<PathBuf>,
    /// the local clock the operator set HH:MM in (production: local_now on the bundled node)
    clock: Box<dyn Fn() -> Option<LocalNow> + Send + Sync>,
    /// how often the timed apply is considered while the relay runs (production: a minute)
    apply_every: Duration,
    /// what the launcher said about the folder at this start (launcher::should_pin)
    pinned: AtomicBool,
    /// the newest relay process started (by the launcher's start or by an apply/rollback), for the launcher to adopt
    latest: Mutex<Option<Proc>>,
    spawns: AtomicUsize,
    stops: AtomicUsize,
    /// the auto-update's view of what runs (code dir, alive-flag, stop-timeout back-off), from startup()
    run: Mutex<Option<RunState>>,
    last_apply_eval: Mutex<Option<Instant>>,
    /// owner decision (a): state.json as it was BEFORE an update that has just been applied (at a start or by a tick),
    /// until the launcher has proven the relay it put in place; `rejecting` holds it while the launcher decides
    pre_update_state: Mutex<Option<String>>,
    rejecting: Mutex<Option<String>>,
}

impl<'s> SuiteHost<'s> {
    // THE ONE PLACE A RELAY PROCESS IS STARTED (for both the launcher and the auto-update). cwd = `code_dir` (the
    // payload, or an activated update); env = relay_env (TRINITY_DATA_DIR, PAYLOAD_DIR = the read-only payload — the
    // trust root — RELAY_HOST from the folder's lan-access marker, …) + storage_env (suite mode, the journal, pinned).
    fn spawn_proc(&self, code_dir: &Path, data_dir: &Path) -> Result<Proc, String> {
        *self.current.lock().unwrap() = data_dir.to_path_buf();
        let pinned = self.pinned.load(Ordering::SeqCst);
        let env: Vec<(String, String)> = relay_env(code_dir, &self.payload, data_dir, &cloudflared_path())
            .into_iter()
            .chain(storage_env(&self.storage_state, pinned))
            .collect();
        applog(&self.log, &format!("starting the relay on {data_dir:?} from {code_dir:?} (pinned={pinned})"));
        self.shell.start(code_dir, &env)
    }

    // The auto-update's environment for the folder the launcher has the relay on.
    fn with_apply_env<R>(&self, data_dir: &Path, f: impl FnOnce(&ApplyEnv) -> R) -> R {
        let suite_dir = data_dir.join("suite");
        let env = ApplyEnv {
            host: self,
            suite_dir: &suite_dir,
            payload: &self.payload,
            data_dir,
            log: &self.log,
            node: self.node.as_deref(),
            clock: &*self.clock,
        };
        f(&env)
    }

    // Why no relay is running after the auto-update stopped one, in the panel's words.
    fn stopped_reason(&self, data_dir: &Path) -> (String, String) {
        if data_held_aside(data_dir) {
            return (HELD_TITLE.into(), held_reason(&self.log));
        }
        let st = std::fs::read_to_string(data_dir.join("suite").join("state.json")).unwrap_or_default();
        let why = json_str_value(&st, "lastReason").filter(|s| !s.is_empty()).unwrap_or_else(|| "an update stopped the relay and could not start it again".into());
        ("Your relay stopped".into(), format!("{why}. Details are in {}", self.log.display()))
    }

    // After startup()/maybe_apply(): did an update just get applied (the outcome TRANSITIONED to applied…, see
    // fresh_update_transition)?
    // Then keep the state from before it, so a failed identity proof can roll it back (owner decision (a)).
    fn note_fresh_update(&self, data_dir: &Path, before: String) {
        let after = read_suite_state(data_dir);
        *self.pre_update_state.lock().unwrap() = if fresh_update_transition(&before, &after) { Some(before) } else { None };
    }
}

// A restore the panel staged for the relay's next boot (gateway.mjs applyPendingRestore reads <data>/.restore-pending).
static RESTORE_WAIT_LOGGED: AtomicBool = AtomicBool::new(false);
static RESTORE_HANDED_TO_BOOT: AtomicBool = AtomicBool::new(false);
fn restore_pending(data_dir: &Path) -> bool {
    data_dir.join(".restore-pending").exists()
}

// LOW-3: an update was JUST applied iff the outcome TRANSITIONED to applied…: the new record says applied… and its
// installed build or apply day differs from the record before. Any other rewrite of state.json (the operator's "dealt
// with" clearing restoreFailed, a carried-over warning) is not a fresh update. PURE.
fn fresh_update_transition(before: &str, after: &str) -> bool {
    let f = |raw: &str, k: &str| json_str_value(raw, k).unwrap_or_default();
    let applied = |raw: &str| f(raw, "lastOutcome").starts_with("applied");
    applied(after)
        && (!applied(before) || f(before, "installedSha") != f(after, "installedSha") || f(before, "lastApplied") != f(after, "lastApplied"))
}

fn read_suite_state(data_dir: &Path) -> String {
    std::fs::read_to_string(data_dir.join("suite").join("state.json")).unwrap_or_default()
}

// OWNER DECISION (a), 2026-11-13: a relay that an update has just put in place and that fails the launcher's identity
// proof (a different key, or none) is a FAILED UPDATE. Through the existing rollback path: quarantine the sha (a bad
// release is never applied again), close the tunnel and stop it, then rollback_and_restart with the backup the apply
// made — the church's data is put back, the code goes back to last-good (or the shipped payload), auto-update is
// switched off and "rolledback" is recorded with the reason. `prev_state_raw` is state.json from before the apply.
fn reject_fresh_update(env: &ApplyEnv, st: &mut RunState, prev_state_raw: &str, why: &str) {
    let now_raw = std::fs::read_to_string(env.suite_dir.join("state.json")).unwrap_or_default();
    let sha = json_str_value(&now_raw, "installedSha").unwrap_or_default();
    let day = json_str_value(&now_raw, "lastApplied").unwrap_or_default();
    let address_before = json_str_value(&now_raw, "addressBefore").unwrap_or_default();
    applog(env.log, &format!("suite: FAILED UPDATE {} — {why}; rolling back and quarantining it", short_sha(&sha)));
    // [audit 93619117 L2] recorded as quarantined only if the skip list was really written
    let banned = !sha.is_empty() && write_file_atomic(&env.suite_dir.join("quarantine-sha"), &format!("{sha}\n"), env.log).is_ok();
    let _ = prepare_restart(env.data_dir, env.log);
    env.host.stop_relay();
    let stopped = wait_stopped(&st.alive, Duration::from_secs(20));
    // the backup the apply made just before it swapped the code: the newest one (names are epoch seconds)
    let backup = std::fs::read_dir(env.suite_dir.join("db-backup"))
        .ok()
        .and_then(|rd| rd.filter_map(|e| e.ok()).filter_map(|e| e.file_name().to_string_lossy().parse::<i64>().ok()).max())
        .map(|n| env.suite_dir.join("db-backup").join(n.to_string()));
    rollback_and_restart(env, st, prev_state_raw, &day, why, backup.as_deref(), stopped, &address_before, banned);
}

// The auto-update's three capabilities, on the launcher's own process.
impl<'s> RelayHost for SuiteHost<'s> {
    fn spawn_relay(&self, code_dir: &Path, _payload: &Path, data_dir: &Path, log: &Path) -> Option<Arc<AtomicBool>> {
        match self.spawn_proc(code_dir, data_dir) {
            Ok(p) => {
                let alive = p.alive.clone();
                *self.latest.lock().unwrap() = Some(p);
                self.spawns.fetch_add(1, Ordering::SeqCst);
                Some(alive)
            }
            Err(e) => {
                applog(log, &e);
                None
            }
        }
    }
    fn stop_relay(&self) {
        self.stops.fetch_add(1, Ordering::SeqCst);
        self.shell.kill_current();
    }
    // No-op: the window is pointed at the panel only by the launcher, AFTER it has proven who answers
    // (launcher::Host::opened) — never by the apply before that proof.
    fn reload_webview(&self) {}
    fn last_exit_refused(&self) -> bool {
        self.latest.lock().unwrap().as_ref().map(|p| *p.exit.lock().unwrap() == Some(launcher::Exit::Code(launcher::EXIT_REFUSED))).unwrap_or(false)
    }
}

impl<'s> launcher::Host for SuiteHost<'s> {
    fn node(&self, args: &[String]) -> launcher::NodeOut {
        self.shell.node(args)
    }

    // After the mover's recovery, before begin-check and before any spawn: the auto-update's crash repair, on the
    // folder the mover settled. Nothing is being applied at a start, so an apply marker here is a crash's leftover.
    fn before_start(&self, data_dir: &Path) -> Result<(), (String, String)> {
        let suite_dir = data_dir.join("suite");
        if std::fs::remove_file(suite_dir.join(APPLY_MARKER)).is_ok() {
            applog(&self.log, "launch: removed an apply marker left by an update that was interrupted");
        }
        repair_interrupted_restore(&suite_dir, data_dir, &self.log);
        if data_held_aside(data_dir) {
            return Err((HELD_TITLE.into(), held_reason(&self.log)));
        }
        Ok(())
    }

    // The launcher's every start. The auto-update's startup() decides the code tree (and, unless this start is a
    // move's check, applies an update whose window was missed); every process it starts is spawn_proc's. What is
    // running at the end is handed to the launcher, which waits for it and proves who answers.
    fn spawn_relay(&self, env: &launcher::RelayEnv) -> Result<Box<dyn launcher::RelayHandle>, String> {
        self.pinned.store(env.pinned, Ordering::SeqCst);
        *self.current.lock().unwrap() = env.data_dir.clone();
        *self.latest.lock().unwrap() = None;
        if env.checking {
            applog(&self.log, "launch: this start is a move's check; no update is applied before it");
        }
        let before = read_suite_state(&env.data_dir);
        let st = self.with_apply_env(&env.data_dir, |ae| startup_with(ae, !env.checking));
        self.note_fresh_update(&env.data_dir, before);
        *self.run.lock().unwrap() = Some(st);
        *self.last_apply_eval.lock().unwrap() = Some(Instant::now());
        match self.latest.lock().unwrap().take() {
            Some(p) => Ok(Box::new(p)),
            None if data_held_aside(&env.data_dir) => Err(held_reason(&self.log)),
            None => Err("the relay could not be started".into()),
        }
    }

    // About every 500 ms while the launcher supervises a proven relay. The timed apply runs here (once per
    // apply_every), on the launcher's thread: a move cannot begin while it runs, and it never begins while a move's
    // request is waiting or the journal says a move is under way.
    fn tick(&self, data_dir: &Path) -> launcher::Tick {
        {
            let mut last = self.last_apply_eval.lock().unwrap();
            if last.map(|t| t.elapsed() < self.apply_every).unwrap_or(false) {
                return launcher::Tick::None;
            }
            *last = Some(Instant::now());
        }
        if data_dir.join(launcher::MOVE_REQUEST).exists() || move_journal_active(&self.storage_state) {
            return launcher::Tick::None; // the move goes first; the relay is about to stop for it
        }
        let (spawns0, stops0) = (self.spawns.load(Ordering::SeqCst), self.stops.load(Ordering::SeqCst));
        {
            let mut run = self.run.lock().unwrap();
            let Some(st) = run.as_mut() else { return launcher::Tick::None };
            let before = read_suite_state(data_dir);
            self.with_apply_env(data_dir, |ae| maybe_apply(ae, st));
            self.note_fresh_update(data_dir, before);
        }
        if self.spawns.load(Ordering::SeqCst) != spawns0 {
            return match self.latest.lock().unwrap().take() {
                Some(p) => launcher::Tick::Replaced(Box::new(p)),
                None => {
                    let (title, reason) = self.stopped_reason(data_dir);
                    launcher::Tick::Stopped { title, reason }
                }
            };
        }
        if self.stops.load(Ordering::SeqCst) != stops0 {
            // stopped and nothing started: the relay asked for a move just before the apply stopped it (step 4b), or
            // the church's data is held aside
            if data_dir.join(launcher::MOVE_REQUEST).exists() {
                return launcher::Tick::MoveRequested;
            }
            let (title, reason) = self.stopped_reason(data_dir);
            return launcher::Tick::Stopped { title, reason };
        }
        launcher::Tick::None
    }

    fn activity(&self) -> u64 {
        // the time of the relay's last line of output, kept by the one output pump (note_relay_activity)
        RELAY_ACTIVITY_MS.load(Ordering::SeqCst)
    }

    fn fresh_update(&self) -> bool {
        let pre = self.pre_update_state.lock().unwrap().take();
        let fresh = pre.is_some();
        *self.rejecting.lock().unwrap() = pre;
        fresh
    }

    // Owner decision (a): the relay a just-applied update put in place failed the identity proof. Roll the update
    // back through the existing rollback path and record it as a bad release; hand the launcher what runs instead.
    fn reject_update(&self, data_dir: &Path, why: &str) -> launcher::Tick {
        let Some(prev) = self.rejecting.lock().unwrap().take() else { return launcher::Tick::None };
        let spawns0 = self.spawns.load(Ordering::SeqCst);
        {
            let mut run = self.run.lock().unwrap();
            let Some(st) = run.as_mut() else { return launcher::Tick::None };
            self.with_apply_env(data_dir, |ae| reject_fresh_update(ae, st, &prev, why));
        }
        if self.spawns.load(Ordering::SeqCst) != spawns0 {
            if let Some(p) = self.latest.lock().unwrap().take() {
                return launcher::Tick::Replaced(Box::new(p));
            }
        }
        let (title, reason) = self.stopped_reason(data_dir);
        launcher::Tick::Stopped { title, reason }
    }

    fn restore_handed_to_boot(&self) -> bool {
        RESTORE_HANDED_TO_BOOT.swap(false, Ordering::SeqCst)
    }

    fn move_blocked(&self, data_dir: &Path) -> Option<String> {
        if data_dir.join("suite").join(APPLY_MARKER).exists() {
            return Some("suite-update-applying".into());
        }
        if data_held_aside(data_dir) {
            return Some("suite-data-held-aside".into());
        }
        None
    }

    fn progress(&self, p: &launcher::Progress) {
        self.shell.progress(p)
    }
    fn opened(&self, data_dir: &Path) {
        applog(&self.log, &format!("relay answered on {data_dir:?}; opening its control panel"));
        self.shell.opened(data_dir)
    }
    fn log(&self, msg: &str) {
        applog(&self.log, msg);
    }
    fn quitting(&self) -> bool {
        self.shell.quitting()
    }
}

fn cloudflared_path() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join(if cfg!(windows) { "trinityone-cloudflared.exe" } else { "trinityone-cloudflared" })))
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| "cloudflared".into())
}

// ── the Tauri shell (everything that needs a window or the sidecar) ──────────────────────────────────────────
struct TauriShell {
    app: AppHandle,
    payload: PathBuf,
    log: PathBuf,
    /// the window's first URL (dist/index.html), where progress and refusals are shown
    splash: Option<tauri::Url>,
    on_splash: AtomicBool,
}

impl Shell for TauriShell {
    // One output pump feeds the launcher (exit code, stderr tail) and the auto-update (activity for its progress-based
    // boot wait, the alive-flag). The child is parked in the managed Relay slot so the window-close handler reaps
    // whichever child is current.
    fn start(&self, code_dir: &Path, env: &[(String, String)]) -> Result<Proc, String> {
        let cmd = self.app.shell().sidecar("trinityone-relay-node").map_err(|e| format!("SIDECAR RESOLVE FAILED: {e}"))?;
        let mut cmd = cmd.current_dir(code_dir.to_path_buf()).arg("scripts/gateway.mjs").arg(PORT.to_string());
        for (k, v) in env {
            cmd = cmd.env(k, v);
        }
        let (mut rx, child) = cmd.spawn().map_err(|e| format!("SPAWN FAILED: {e}"))?;
        applog(&self.log, "sidecar spawned OK");
        *self.app.state::<Relay>().0.lock().unwrap() = Some(child);
        let exit = Arc::new(Mutex::new(None));
        let err = Arc::new(Mutex::new(String::new()));
        let alive = Arc::new(AtomicBool::new(true));
        let (x2, e2, a2, lp) = (exit.clone(), err.clone(), alive.clone(), self.log.clone());
        tauri::async_runtime::spawn(async move {
            while let Some(ev) = rx.recv().await {
                match ev {
                    CommandEvent::Stdout(b) => {
                        note_relay_activity();
                        applog(&lp, &format!("[out] {}", String::from_utf8_lossy(&b).trim_end()))
                    }
                    CommandEvent::Stderr(b) => {
                        note_relay_activity();
                        let t = String::from_utf8_lossy(&b).into_owned();
                        applog(&lp, &format!("[err] {}", t.trim_end()));
                        let mut g = e2.lock().unwrap();
                        g.push_str(&t);
                        let n = g.len();
                        if n > 8000 {
                            let mut cut = n - 8000;
                            while !g.is_char_boundary(cut) {
                                cut += 1;
                            }
                            *g = g[cut..].to_string();
                        }
                    }
                    CommandEvent::Error(e) => applog(&lp, &format!("[error] {e}")),
                    CommandEvent::Terminated(t) => {
                        applog(&lp, &format!("[exit] {t:?}"));
                        *x2.lock().unwrap() = Some(t.code.map(launcher::Exit::Code).unwrap_or(launcher::Exit::Other));
                        a2.store(false, Ordering::SeqCst);
                    }
                    _ => {}
                }
            }
            // the channel closing without a Terminated is an exit all the same
            let mut g = x2.lock().unwrap();
            if g.is_none() {
                *g = Some(launcher::Exit::Other);
            }
            a2.store(false, Ordering::SeqCst);
        });
        let app = self.app.clone();
        let kill: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
            if let Some(child) = app.state::<Relay>().0.lock().unwrap().take() {
                let _ = child.kill();
            }
        });
        Ok(Proc { exit, err, alive, kill })
    }

    fn kill_current(&self) {
        if let Some(child) = self.app.state::<Relay>().0.lock().unwrap().take() {
            let _ = child.kill();
        }
    }

    fn node(&self, args: &[String]) -> launcher::NodeOut {
        let run = || -> Result<launcher::NodeOut, String> {
            let cmd = self.app.shell().sidecar("trinityone-relay-node").map_err(|e| e.to_string())?;
            let out = tauri::async_runtime::block_on(cmd.current_dir(self.payload.clone()).args(args.to_vec()).output()).map_err(|e| e.to_string())?;
            Ok(launcher::NodeOut {
                code: out.status.code().unwrap_or(-1),
                stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
            })
        };
        run().unwrap_or_else(|e| launcher::NodeOut { code: -1, stdout: String::new(), stderr: e })
    }

    fn progress(&self, p: &launcher::Progress) {
        // The window shows the splash for anything but a running relay: back to dist/index.html if the control
        // panel was showing (the relay behind it has stopped for a move or an update), else just change its text.
        let frag = launcher::splash_fragment(p);
        let Some(win) = self.app.get_webview_window("control") else { return };
        if self.on_splash.swap(true, Ordering::Relaxed) {
            let _ = win.eval(&format!("location.hash = '{}'", &frag[1..]));
        } else if let Some(mut u) = self.splash.clone() {
            u.set_fragment(Some(&frag[1..]));
            let _ = win.navigate(u);
        }
        let _ = win.show();
    }

    fn opened(&self, _data_dir: &Path) {
        // ALWAYS the launcher (home.html), first run included. It asks "What should this computer
        // do for your church?" and offers the two doors: "Run your church" (the Steward console)
        // and "Manage a relay" (the control panel).
        //
        // First run used to go straight to steward.html, so somebody installing the Suite purely to
        // run a relay for their church was walked into church setup with no way past it, and only
        // ever saw the chooser on the SECOND launch. Reported 2026-09-08.
        //
        // No mode is passed in the address, deliberately — scripts/suite-two-doors.test.mjs pins
        // that. Where the church's records live is DETECTED (_boxHostsUs asks this box's /config
        // whether it holds this church), not declared by the door you came through; declaring it is
        // what once split one congregation into two halves that could not see each other.
        // (?relayapp=1 was dropped here 2026-09-08: nothing has read it since the sticky host
        // marker was deleted — it was inert, like ?setup=1 before it.)
        // 127.0.0.1, not localhost — on Windows localhost can resolve to IPv6 ::1 while the relay listens on IPv4.
        let url = format!("http://127.0.0.1:{PORT}/relay-app/home.html");
        if let (Some(win), Ok(u)) = (self.app.get_webview_window("control"), url.parse()) {
            self.on_splash.store(false, Ordering::Relaxed);
            let _ = win.navigate(u);
            let _ = win.show();
        }
    }

    fn quitting(&self) -> bool {
        QUIT.load(Ordering::Relaxed)
    }
}

fn main() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(Relay(Mutex::new(None)));
    // mac/linux only: the shared slot for the inhibitor child, so CloseRequested can reap it (FINDING 2).
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let builder = builder.manage(Inhibitor(std::sync::Arc::new(Mutex::new(None))));
    builder
        // Native-HTTP bridge (import connectors): the first #[tauri::command] in this app. The bridge JS is
        // injected only into steward.html, which the control window reaches by an in-webview link.
        .invoke_handler(tauri::generate_handler![native_http::native_http])
        .on_page_load(|window, payload| {
            if payload.url().path().ends_with("steward.html") {
                let _ = window.eval(native_http::BRIDGE_JS);
            }
        })
        .setup(|app| {
            // THE DATA FOLDER IS DECIDED IN ONE PLACE (relay storage plan step 5, plan §2): the pointer
            // <app config dir>/storage.json, or the default <app data dir>/data when there is none (every install
            // that has never moved). `current` is what every Rust reader below follows — keep-awake's admin.json and
            // off-switch, the LAN marker, TRINITY_DATA_DIR, and the auto-update's suite/ folder, store backup and
            // restore — and the launcher updates it whenever it starts the relay on a folder (a move, a rollback).
            let config_file = app.path().app_config_dir()?.join("storage.json");
            let default_data = app.path().app_data_dir()?.join("data");
            let data_dir = launcher::resolve_data_dir(std::fs::read_to_string(&config_file).ok().as_deref(), &default_data);
            // Only the DEFAULT folder is ever created here. A folder the steward chose is never made: a missing
            // drive must refuse (the gateway's pinned guard), not become an empty folder under a mount point.
            if data_dir == default_data {
                std::fs::create_dir_all(&data_dir).ok();
            }
            let current = Arc::new(Mutex::new(data_dir.clone()));
            let log = app.path().app_data_dir()?.join("relay-launch.log");
            let _ = std::fs::remove_file(&log); // fresh log each launch

            // First-ever launch → open the guided setup wizard once; afterwards → the dashboard. (A marker file,
            // since the church identity itself lives in the webview's storage, not something Rust can see.)
            let marker = app.path().app_data_dir()?.join(".setup-shown");
            let first_run = !marker.exists();
            if first_run {
                let _ = std::fs::write(&marker, "1");
            }

            // read-only code payload (bundled resource). Pass the script RELATIVE to a working dir set to the
            // payload, so a space in the install path ("…\TrinityOne Relay\…") can't corrupt the arg.
            let payload = app.path().resource_dir()?.join("payload");
            let gateway_abs = payload.join("scripts").join("gateway.mjs");
            applog(&log, &format!("payload   = {payload:?} (exists={})", payload.exists()));
            applog(&log, &format!("gateway   = {gateway_abs:?} (exists={})", gateway_abs.exists()));
            applog(&log, &format!("data_dir  = {data_dir:?}"));
            applog(&log, &format!("pointer   = {config_file:?}"));
            applog(&log, &format!("exe       = {:?}", std::env::current_exe()));

            // The launcher: wait for a mover, recover a half-finished move, repair an interrupted update restore,
            // choose the code and start the relay (bundled node scripts/gateway.mjs <port>, cwd = payload or the
            // activated update, data → the resolved folder, bound to loopback so there's no firewall prompt), prove
            // who answered, open the control panel, apply a timed update, and carry out a move or an old-copy removal
            // the relay asks for. The lifecycle is launcher/src/lib.rs, which the headless test host drives too.
            let node = node_sidecar_path();
            let node_for_clock = node.clone();
            let shell = TauriShell {
                app: app.handle().clone(),
                payload: payload.clone(),
                log: log.clone(),
                splash: app.get_webview_window("control").and_then(|w| w.url().ok()),
                on_splash: AtomicBool::new(true),
            };
            let (payload_h, log_h, current_h, state_h) = (payload.clone(), log.clone(), current.clone(), config_file.clone());
            // up_steps 480 = ~2 min: first run on Windows can be slow (Defender scans the bundled runtime)
            let cfg = launcher::Config { config_file, default_data, port: PORT, up_steps: 480, log_path: log.clone(), mover_wait_ms: 10 * 60 * 1000, check_steps: 1200 /* 5 min without output */, check_ceiling_steps: 14400 /* 60 min without the port opening */ };
            thread::spawn(move || {
                let host = SuiteHost {
                    shell: &shell,
                    payload: payload_h,
                    log: log_h,
                    current: current_h,
                    storage_state: state_h,
                    node,
                    clock: Box::new(move || node_for_clock.as_deref().and_then(local_now)),
                    apply_every: Duration::from_secs(60),
                    pinned: AtomicBool::new(false),
                    latest: Mutex::new(None),
                    spawns: AtomicUsize::new(0),
                    stops: AtomicUsize::new(0),
                    run: Mutex::new(None),
                    last_apply_eval: Mutex::new(None),
                    pre_update_state: Mutex::new(None),
                    rejecting: Mutex::new(None),
                };
                let end = launcher::run(&host, &cfg);
                applog(&host.log, &format!("launcher ended: {end:?}"));
            });

            // keep-awake controller: every ~15s ask the relay whether it's public and hold/release the
            // OS sleep inhibitor to match. It runs for the life of the process — which is deliberate on
            // Windows, where the inhibitor is per-thread state that evaporates if its thread exits, so it
            // MUST be set and cleared from this same long-lived thread. (The auto-update apply that used to
            // ride on this thread's loop now runs on the launcher's, see TauriHost::tick.)
            //
            // AUTH: the state endpoints are admin-gated, so each tick we read the admin token the gateway
            // wrote to `<data_dir>/admin.json` and send it as a bearer (see read_admin_token / the comment
            // on http_get_loopback for why this, not loopback trust). No token readable yet (first-launch
            // race, or rotated) → we can't tell, so we defer the tick and log the fact once.
            //
            // OFF-SWITCH CONTRACT: the file `<data_dir>/keep-awake-off` is the operator's opt-out. If it
            // exists we release and never hold the inhibitor (public or not), and skip the network probes
            // entirely; its absence is the default (keep awake while public). Fix C owns writing/removing
            // that marker from the control panel — the path is the same `data_dir` the gateway uses, so
            // both sides agree on where it lives.
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            let inhibitor_slot = app.state::<Inhibitor>().0.clone();
            {
                let cur = current.clone();
                let lp = log.clone();
                thread::spawn(move || {
                    let mut ka = KeepAwake::new(
                        #[cfg(any(target_os = "macos", target_os = "linux"))]
                        inhibitor_slot,
                    );
                    let mut held = false;
                    let mut token_warned = false; // log the "no token yet" case once, not every 15s
                    loop {
                        // the folder the launcher has the relay on RIGHT NOW (it changes after a move)
                        let dd = cur.lock().unwrap().clone();
                        // Off-switch FIRST, before any network GET: release if we were holding, then idle.
                        if dd.join("keep-awake-off").exists() {
                            if held {
                                ka.release(&lp);
                                applog(&lp, "keep-awake: released (off-switch)");
                                held = false;
                            }
                            thread::sleep(Duration::from_secs(15));
                            continue;
                        }
                        // Need the admin token to read the gated state endpoints; without it, defer.
                        let token = match read_admin_token(&dd) {
                            Some(t) => {
                                token_warned = false;
                                t
                            }
                            None => {
                                if !token_warned {
                                    applog(&lp, "keep-awake: admin token not readable yet; deferring");
                                    token_warned = true;
                                }
                                thread::sleep(Duration::from_secs(15));
                                continue;
                            }
                        };
                        // Evaluate the Cloudflare tunnel first. If it's already the public path we're
                        // public — and we SKIP /tailscale/state, which spawns 1–3 tailscale CLIs per call.
                        // Only consult the funnel when the tunnel isn't carrying us. (unknown / connect /
                        // timeout → empty body → helpers read false → not public via that path.)
                        let tunnel = http_get_loopback("/tunnel/state", Some(&token)).unwrap_or_default();
                        let tunnel_running = json_bool_true(&tunnel, "running");
                        let tunnel_has_url = json_str_nonempty(&tunnel, "url");
                        let (funnel_on, funnel_has_url) = if tunnel_running && tunnel_has_url {
                            (false, false)
                        } else {
                            let funnel =
                                http_get_loopback("/tailscale/state", Some(&token)).unwrap_or_default();
                            (json_bool_true(&funnel, "funnelOn"), json_str_nonempty(&funnel, "publicUrl"))
                        };
                        // `disabled` already handled above, so pass false here; keeps should_keep_awake pure.
                        let want = should_keep_awake(
                            tunnel_running,
                            tunnel_has_url,
                            funnel_on,
                            funnel_has_url,
                            false,
                        );
                        if want != held {
                            if want {
                                ka.acquire(&lp);
                                applog(&lp, "keep-awake: HELD (public)");
                            } else {
                                ka.release(&lp);
                                applog(&lp, "keep-awake: released");
                            }
                            held = want;
                        }
                        thread::sleep(Duration::from_secs(15));
                    }
                });
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { .. } = event {
                // tell the launcher this is the app closing, not the relay failing
                QUIT.store(true, Ordering::Relaxed);
                if let Some(child) = window.state::<Relay>().0.lock().unwrap().take() {
                    let _ = child.kill();
                }
                // Reap the sleep-inhibitor child too (FINDING 2): caffeinate / systemd-inhibit is a
                // separate process that would otherwise survive the Suite and keep the machine awake
                // until reboot. Windows has no such child — its ES state is cleared by process exit.
                #[cfg(any(target_os = "macos", target_os = "linux"))]
                if let Some(mut child) = window.state::<Inhibitor>().0.lock().unwrap().take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running TrinityOne Relay");
}

// End-to-end apply harness (P5 keystone): drives the REAL maybe_apply/attempt_apply pipeline against REAL
// signed tarballs and a REAL `node scripts/gateway.mjs` child, through the RelayHost seam. See the file.
#[cfg(test)]
#[path = "apply_harness_test.rs"]
mod apply_harness_test;

// Point-of-use tests for the pure keep-awake logic (CLAUDE.md rule 1). No relay, no OS calls — these
// exercise the exact decision the controller makes and the exact substring reads it feeds it. Run with
// `cargo test` on the build machine (the Tauri toolchain is not installed on the authoring box).
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_via_tunnel_keeps_awake() {
        assert!(should_keep_awake(true, true, false, false, false));
    }

    #[test]
    fn public_via_funnel_keeps_awake() {
        assert!(should_keep_awake(false, false, true, true, false));
    }

    #[test]
    fn not_public_does_not_keep_awake() {
        assert!(!should_keep_awake(false, false, false, false, false));
        // running/on but no URL yet → not actually reachable → not public.
        assert!(!should_keep_awake(true, false, true, false, false));
    }

    #[test]
    fn disabled_overrides_everything() {
        assert!(!should_keep_awake(true, true, true, true, true));
    }

    #[test]
    fn json_bool_true_reads() {
        assert!(json_bool_true("{\"running\":true,\"url\":\"x\"}", "running"));
        assert!(json_bool_true("{\"running\": true}", "running")); // tolerant of one space
        assert!(!json_bool_true("{\"running\":false}", "running"));
        assert!(!json_bool_true("{\"funnelOn\":true}", "running")); // wrong key
    }

    #[test]
    fn json_str_nonempty_reads() {
        assert!(json_str_nonempty("{\"url\":\"https://x.trycloudflare.com\"}", "url"));
        assert!(json_str_nonempty("{\"url\": \"wss://y\"}", "url")); // tolerant of one space
        assert!(!json_str_nonempty("{\"url\":\"\"}", "url")); // empty string value → false
        assert!(!json_str_nonempty("{\"running\":true}", "url")); // key absent
    }

    #[test]
    fn extract_token_reads() {
        assert_eq!(extract_token("{\"token\":\"abc\"}"), Some("abc".to_string()));
        assert_eq!(extract_token("{\"token\": \"a-b_C9\"}"), Some("a-b_C9".to_string())); // one space + base64url
        assert_eq!(extract_token("{\"token\":\"\"}"), None); // empty token → None
        assert_eq!(extract_token("{\"other\":\"x\"}"), None); // field absent
    }

    // ── Suite auto-update (P2) pure-decision tests ──────────────────────────────────────────────

    // audit be258b42 HIGH 3: an override runs only when it verifies, is newer than the installed Suite, and the
    // switch is on; one that is not newer is retired (a newer Suite was installed by hand).
    #[test]
    fn launch_pick_runs_an_override_only_when_signed_newer_and_switched_on() {
        let pd = "2026-06-01T00:00:00Z";
        let id = |d: &str| SignedId { sha: "2".repeat(40), date: d.into() };
        assert_eq!(launch_pick(true, Some(&id("2026-10-01T00:00:00Z")), pd), LaunchPick::Active);
        assert_eq!(launch_pick(true, None, pd), LaunchPick::Payload, "unverifiable → shipped code");
        assert_eq!(launch_pick(false, None, pd), LaunchPick::Payload);
        assert_eq!(launch_pick(false, Some(&id("2026-10-01T00:00:00Z")), pd), LaunchPick::Payload, "switched off → shipped code, files kept");
        assert_eq!(launch_pick(true, Some(&id("2026-03-01T00:00:00Z")), pd), LaunchPick::Retire, "older than the installed Suite → retired");
        assert_eq!(launch_pick(true, Some(&id(pd)), pd), LaunchPick::Retire, "as old as the installed Suite → retired");
        assert_eq!(launch_pick(false, Some(&id("2026-03-01T00:00:00Z")), pd), LaunchPick::Retire, "obsolete even when switched off");
    }

    #[test]
    fn rollback_target_decides() {
        assert_eq!(rollback_target(true, true), RollbackTarget::Keep); // healthy → keep new
        assert_eq!(rollback_target(true, false), RollbackTarget::Keep);
        assert_eq!(rollback_target(false, true), RollbackTarget::LastGood); // fail + have last-good
        assert_eq!(rollback_target(false, false), RollbackTarget::Payload); // fail + none → payload
    }

    // audit be258b42 HIGH 1: apply only inside HH:MM .. HH:MM+2h, once per window.
    #[test]
    fn due_window() {
        let at = |min: u32| LocalNow { min, today: "2026-11-12".into(), yesterday: "2026-11-11".into(), epoch: 0 };
        assert!(due(&at(180), 180, ""), "03:00 with a 03:00 target");
        assert!(due(&at(181), 180, ""));
        assert!(due(&at(299), 180, ""), "04:59 is still inside 03:00–05:00");
        assert!(!due(&at(300), 180, ""), "05:00 is outside the window");
        assert!(!due(&at(120), 180, ""), "before the time");
        assert!(!due(&at(600), 180, "2026-11-11"), "10:00 is NOT due, whatever was applied before (the old bug)");
        assert!(!due(&at(840), 180, ""), "14:00 is not due");
        assert!(!due(&at(200), 180, "2026-11-12"), "already applied in this window");
        assert!(due(&at(200), 180, "2026-11-11"), "applied yesterday, today's window open");
        // A window that crosses midnight: 23:30 → 01:30. At 00:15 the window is yesterday's.
        assert!(due(&at(15), 1410, ""), "00:15 inside a 23:30 window");
        assert!(!due(&at(15), 1410, "2026-11-11"), "…but not if yesterday's window already applied");
        assert!(due(&at(1420), 1410, "2026-11-11"), "23:40 today: today's window");
        assert!(!due(&at(100), 1410, ""), "01:40 is past a 23:30 window");
        assert_eq!(window_day(&at(15), 1410), "2026-11-11");
        assert_eq!(window_day(&at(200), 180), "2026-11-12");
    }

    // Owner decision Q3: a window missed while the computer was off is applied at the next START — only if the
    // update was already waiting when that window opened.
    #[test]
    fn missed_window_at_start() {
        // now = 2026-11-12 09:00:30 local-as-UTC (epoch chosen so seconds = 30); target 03:00 → window opened 03:00.
        let nine = parse_instant("2026-11-12T09:00:30Z").unwrap();
        let now = LocalNow { min: 540, today: "2026-11-12".into(), yesterday: "2026-11-11".into(), epoch: nine };
        let staged_yesterday = parse_instant("2026-11-11T15:00:00Z").unwrap();
        let staged_after_window = parse_instant("2026-11-12T08:00:00Z").unwrap();
        assert!(missed_window(&now, 180, staged_yesterday, ""), "waiting since yesterday, off at 03:00 → apply now");
        assert!(!missed_window(&now, 180, staged_after_window, ""), "arrived after the window → wait for the next");
        assert!(!missed_window(&now, 180, staged_yesterday, "2026-11-12"), "the window already ran");
        assert!(missed_window(&now, 180, staged_yesterday, "2026-11-11"), "only an earlier window ran");
    }

    #[test]
    fn parse_hhmm_reads() {
        assert_eq!(parse_hhmm("03:00"), Some(180));
        assert_eq!(parse_hhmm("03:00\n"), Some(180)); // trailing newline (the marker's content)
        assert_eq!(parse_hhmm(" 23:59 "), Some(23 * 60 + 59));
        assert_eq!(parse_hhmm("00:00"), Some(0));
        assert_eq!(parse_hhmm("24:00"), None); // hour out of range
        assert_eq!(parse_hhmm("03:60"), None); // minute out of range
        assert_eq!(parse_hhmm("0300"), None); // no colon
    }

    #[test]
    fn date_after_orders_by_instant_not_text() {
        // Same wall-clock text, different offsets: 03:00+01:00 is EARLIER (02:00Z) than 03:00Z. A string
        // compare would call them equal; by instant the Z one is later.
        assert!(date_after("2026-11-12T03:00:00Z", "2026-11-12T03:00:00+01:00"));
        assert!(!date_after("2026-11-12T03:00:00+01:00", "2026-11-12T03:00:00Z"));
        // Across a day boundary with offsets: 2026-11-12T23:30:00-02:00 == 2026-11-13T01:30:00Z, which is
        // LATER than 2026-11-13T00:30:00Z — so the earlier-text, earlier-day string is the later instant.
        assert!(date_after("2026-11-12T23:30:00-02:00", "2026-11-13T00:30:00+00:00"));
        assert!(!date_after("2026-11-13T00:30:00+00:00", "2026-11-12T23:30:00-02:00"));
        // Equal instants expressed differently → not strictly after.
        assert!(!date_after("2026-11-12T02:00:00Z", "2026-11-12T03:00:00+01:00"));
        // Compact offset form (+0100) parses the same as +01:00.
        assert!(date_after("2026-11-12T03:00:00Z", "2026-11-12T03:00:00+0100"));
        // Mirror suiteDateAfter edge rules: bad `a` → false; bad/empty floor → true.
        assert!(!date_after("not-a-date", "2026-11-12T00:00:00Z"));
        assert!(date_after("2026-11-12T00:00:00Z", ""));
        assert!(date_after("2026-11-12T00:00:00Z", "garbage"));
    }

    #[test]
    fn parse_instant_matches_known_epochs() {
        // 1970-01-01T00:00:00Z = 0.
        assert_eq!(parse_instant("1970-01-01T00:00:00Z"), Some(0));
        // 2000-01-01T00:00:00Z = 946684800.
        assert_eq!(parse_instant("2000-01-01T00:00:00Z"), Some(946684800));
        // Offset is applied: 2000-01-01T01:00:00+01:00 is the same instant as 00:00:00Z.
        assert_eq!(parse_instant("2000-01-01T01:00:00+01:00"), Some(946684800));
        // Date-only → UTC midnight.
        assert_eq!(parse_instant("1970-01-02"), Some(86400));
        // Fractional seconds are ignored.
        assert_eq!(parse_instant("1970-01-01T00:00:01.500Z"), Some(1));
        assert_eq!(parse_instant(""), None);
    }

    #[test]
    fn json_str_value_reads() {
        let ready = "{\"version\":\"v2\",\"sha\":\"abc123\",\"date\":\"2026-11-12T03:00:00Z\"}";
        assert_eq!(json_str_value(ready, "sha"), Some("abc123".to_string()));
        assert_eq!(json_str_value(ready, "version"), Some("v2".to_string()));
        assert_eq!(json_str_value(ready, "date"), Some("2026-11-12T03:00:00Z".to_string()));
        assert_eq!(json_str_value("{\"sha\": \"spaced\"}", "sha"), Some("spaced".to_string())); // one space
        assert_eq!(json_str_value(ready, "missing"), None);
        // audit 6f9b2ec0 M2: escapes are DECODED, so a value written by jstr reads back exactly (no doubling)
        let path = r#"C:\Users\Church "A"\data"#;
        let body = format!("{{\"restoreFailed\":{}}}", jstr(path));
        assert_eq!(json_str_value(&body, "restoreFailed").as_deref(), Some(path));
        assert_eq!(json_str_value("{\"k\":\"a\\u00e9b\"}", "k").as_deref(), Some("a\u{e9}b"));
    }

    #[test]
    fn override_env_payload_dir_is_payload() {
        use std::path::Path;
        let payload = Path::new("/opt/app/payload");
        let active = Path::new("/home/u/.local/share/trinity/data/suite/active");
        let data = Path::new("/home/u/.local/share/trinity/data");
        // Launching the OVERRIDE: cwd is active/, but PAYLOAD_DIR must still point at the read-only payload —
        // never at the override — or the relay's trust root is defeated.
        let env = relay_env(active, payload, data, "/opt/app/cloudflared");
        let pd = env.iter().find(|(k, _)| k == "PAYLOAD_DIR").map(|(_, v)| v.as_str());
        assert_eq!(pd, Some("/opt/app/payload"));
        assert_ne!(pd, Some(active.to_string_lossy().as_ref())); // NOT the writable override
        // And the rest of the contract the relay depends on is carried.
        let get = |k: &str| env.iter().find(|(kk, _)| kk == k).map(|(_, v)| v.clone());
        assert_eq!(get("TRINITY_DATA_DIR").as_deref(), Some("/home/u/.local/share/trinity/data"));
        assert_eq!(get("RELAY_HOST").as_deref(), Some("127.0.0.1"));
        assert_eq!(get("RELAY_NO_OPEN").as_deref(), Some("1"));
        assert_eq!(get("CLOUDFLARED_BIN").as_deref(), Some("/opt/app/cloudflared"));
        // Launching the PAYLOAD itself: PAYLOAD_DIR == payload == cwd, still correct.
        let env2 = relay_env(payload, payload, data, "/opt/app/cloudflared");
        assert_eq!(
            env2.iter().find(|(k, _)| k == "PAYLOAD_DIR").map(|(_, v)| v.as_str()),
            Some("/opt/app/payload")
        );
    }

    // The env every relay launch gets carries the bind decision read from the REAL data dir: loopback with no
    // `lan-access` marker, all interfaces with it. Real temp dir, real marker file — so flipping or deleting the
    // marker check in bind_host, or relay_env ignoring it, turns this red.
    #[test]
    fn relay_env_binds_loopback_unless_the_lan_access_marker_exists() {
        let data = std::env::temp_dir().join(format!("trin-relay-env-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        std::fs::create_dir_all(&data).unwrap();
        let payload = Path::new("/opt/app/payload");
        let host = |env: Vec<(String, String)>| {
            env.into_iter().find(|(k, _)| k == "RELAY_HOST").map(|(_, v)| v)
        };
        assert_eq!(host(relay_env(payload, payload, &data, "cf")).as_deref(), Some("127.0.0.1"));
        std::fs::write(data.join("lan-access"), "1").unwrap();
        assert_eq!(host(relay_env(payload, payload, &data, "cf")).as_deref(), Some("0.0.0.0"));
        std::fs::remove_file(data.join("lan-access")).unwrap();
        assert_eq!(host(relay_env(payload, payload, &data, "cf")).as_deref(), Some("127.0.0.1"));
        let _ = std::fs::remove_dir_all(&data);
    }

    // [AUDIT FIX #1] The post-respawn health matrix: a good bundle that boots + identifies is kept even when
    // the store is transiently degraded; only genuine code failure (no boot, wrong version, or a NON-storage
    // ok:false) rolls back + quarantines.
    #[test]
    fn health_outcome_matrix() {
        // (reachable, version_match, ok, degraded_storage, crashed)
        assert_eq!(health_outcome(true, true, true, false, false), Outcome::Keep { store_degraded: false });
        assert_eq!(health_outcome(true, true, false, true, false), Outcome::Keep { store_degraded: true });
        assert_eq!(health_outcome(true, true, false, false, false), Outcome::Rollback { quarantine: true });
        assert_eq!(health_outcome(true, false, true, false, false), Outcome::Rollback { quarantine: true });
        assert_eq!(health_outcome(true, false, false, true, false), Outcome::Rollback { quarantine: true });
        // audit be258b42 M4: never answered → quarantine ONLY if the process exited.
        assert_eq!(health_outcome(false, false, false, false, true), Outcome::Rollback { quarantine: true });
        assert_eq!(health_outcome(false, false, false, false, false), Outcome::Rollback { quarantine: false },
            "a relay still alive but slow must not be banned for ever");
    }

    // audit be258b42 M4: the boot wait is progress-based.
    #[test]
    fn boot_verdict_waits_while_the_relay_makes_progress() {
        let t = BOOT_TIMING;
        let s = Duration::from_secs;
        assert_eq!(boot_verdict(true, true, s(1), s(0), t), Some(Boot::Up));
        assert_eq!(boot_verdict(false, false, s(1), s(0), t), Some(Boot::Exited), "an exit is a failure at once");
        assert_eq!(boot_verdict(false, true, s(45), s(45), t), None, "45 s is no longer a deadline");
        assert_eq!(boot_verdict(false, true, s(119), s(60), t), None, "the 2-minute launch allowance always applies");
        assert_eq!(boot_verdict(false, true, s(300), s(5), t), None, "still printing at 5 min → still waiting");
        assert_eq!(boot_verdict(false, true, s(130), s(31), t), Some(Boot::Silent), "silent past the allowance");
        assert_eq!(boot_verdict(false, true, s(600), s(1), t), Some(Boot::Silent), "the hard cap");
    }

    #[test]
    fn parse_signed_id_reads_only_a_wellformed_identity() {
        let sha = "a".repeat(40);
        let good = format!("{{\"sha\":\"{sha}\",\"date\":\"2026-10-01T00:00:00Z\"}}\n");
        assert_eq!(parse_signed_id(&good), Some(SignedId { sha: sha.clone(), date: "2026-10-01T00:00:00Z".into() }));
        assert_eq!(parse_signed_id(""), None, "no output (an old verifier) is not an identity");
        assert_eq!(parse_signed_id("{\"sha\":\"sha-v2\",\"date\":\"2026-10-01\"}"), None, "a non-hex sha");
        assert_eq!(parse_signed_id(&format!("{{\"sha\":\"{sha}\",\"date\":\"soon\"}}")), None, "a non-date");
    }

    #[test]
    fn signed_bundle_verdict_uses_the_signed_identity() {
        let now = parse_instant("2026-11-13T00:00:00Z").unwrap();
        let s2 = "2".repeat(40);
        let id = |d: &str| SignedId { sha: s2.clone(), date: d.into() };
        assert_eq!(signed_bundle_verdict(&id("2026-10-01T00:00:00Z"), &s2, "2026-09-01T00:00:00Z", now), Ok(()));
        assert_eq!(signed_bundle_verdict(&id("2026-10-01T00:00:00Z"), &"3".repeat(40), "2026-09-01T00:00:00Z", now), Err("sha-mismatch"));
        assert_eq!(signed_bundle_verdict(&id("2026-08-01T00:00:00Z"), &s2, "2026-09-01T00:00:00Z", now), Err("not-newer"));
        assert_eq!(signed_bundle_verdict(&id("2026-09-01T00:00:00Z"), &s2, "2026-09-01T00:00:00Z", now), Err("not-newer"), "equal is not newer");
        assert_eq!(signed_bundle_verdict(&id("2026-11-13T23:00:00Z"), &s2, "", now), Ok(()), "within a day of skew is fine");
        assert_eq!(signed_bundle_verdict(&id("2026-11-15T00:00:00Z"), &s2, "", now), Err("future-date"));
        assert_eq!(signed_bundle_verdict(&id("2099-01-01T00:00:00Z"), &s2, "", now), Err("future-date"));
    }

    #[test]
    fn anti_rollback_floor_is_the_later_date_and_a_clock_that_went_back_refuses() {
        let now = parse_instant("2026-11-13T00:00:00Z").unwrap();
        assert_eq!(anti_rollback_floor("2026-01-01T00:00:00Z", "2026-10-01T00:00:00Z"), "2026-10-01T00:00:00Z");
        assert_eq!(anti_rollback_floor("2026-06-01T00:00:00Z", "2026-03-01T00:00:00Z"), "2026-06-01T00:00:00Z");
        assert_eq!(anti_rollback_floor("2026-01-01T00:00:00Z", ""), "2026-01-01T00:00:00Z");
        // audit f4129a25 LOW 2: a floor beyond the clock (the clock went back) refuses — it is NOT dropped.
        let floor = anti_rollback_floor("2026-01-01T00:00:00Z", "2099-01-01T00:00:00Z");
        let id = SignedId { sha: "2".repeat(40), date: "2026-10-01T00:00:00Z".into() };
        assert_eq!(signed_bundle_verdict(&id, &"2".repeat(40), &floor, now), Err("clock-looks-wrong"));
    }

    #[test]
    fn short_sha_is_char_safe() {
        assert_eq!(short_sha("abcdef0123456789"), "abcdef0"); // normal: first 7 chars
        assert_eq!(short_sha("abc"), "abc"); // shorter than 7 → whole string, no panic
        assert_eq!(short_sha(""), ""); // empty → empty, no panic
        // Multibyte: a byte-slice at 7 would panic; char-take yields 7 chars safely.
        let s = "é€αβγδεζη"; // each char is 2–3 bytes, so byte 7 is mid-char
        assert_eq!(short_sha(s).chars().count(), 7);
        assert_eq!(short_sha(s), "é€αβγδε");
    }

    // [AUDIT FIX #3] Cooldown gate: no cooldown set → proceed; a future retry instant → wait; a past one →
    // proceed again.
    #[test]
    fn cooldown_gate() {
        let now = Instant::now();
        assert!(cooldown_elapsed(now, None)); // never backed off → always proceed
        assert!(!cooldown_elapsed(now, Some(now + Duration::from_secs(3600)))); // backed off, not yet elapsed
        assert!(cooldown_elapsed(now, Some(now - Duration::from_secs(1)))); // elapsed → proceed
        assert!(cooldown_elapsed(now, Some(now))); // boundary: now >= retry_at → proceed
    }

    #[test]
    fn jstr_escapes() {
        assert_eq!(jstr("abc"), "\"abc\"");
        assert_eq!(jstr("a\"b"), "\"a\\\"b\"");
        assert_eq!(jstr("a\\b"), "\"a\\\\b\"");
        // A state.json value round-trips back out through json_str_value unchanged.
        let v = "2026-11-12T03:00:00Z";
        let doc = format!("{{\"date\":{}}}", jstr(v));
        assert_eq!(json_str_value(&doc, "date"), Some(v.to_string()));
    }
}
