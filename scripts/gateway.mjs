// gateway.mjs -- TrinityOne unified self-host gateway.
// ONE node process, ONE port: serves the static web app AND the Nostr relay (at /relay), so the
// whole thing needs exactly ONE public tunnel and the app derives its relay from its own origin
// (ws[s]://<host>/relay). This is the engine the church Relay app wraps. NIP-01 + disk persistence.
//
//   node scripts/gateway.mjs [port]        default port 8090
import { createServer } from 'http';
import { request as httpsRequest } from 'https';
import { request as httpRequest } from 'http';
import { WebSocketServer } from 'ws';
import { readFileSync, writeFileSync, appendFileSync, renameSync, statSync, lstatSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, unlinkSync, rmSync, statfsSync, accessSync, openSync, fsyncSync, closeSync, constants as fsConstants } from 'fs';
import { Transform } from 'stream';
import { gzipSync } from 'node:zlib';
import { extname, normalize, join, sep, basename, relative, isAbsolute } from 'path';
import { networkInterfaces, totalmem, homedir } from 'os';
import { readdir as readdirP, lstat as lstatP, realpath as realpathP, statfs as statfsP, readFile as readFileP } from 'fs/promises';
import { fileURLToPath } from 'url';
import { lookup as dnsLookup } from 'dns/promises';
import { decode as nip19decode, npubEncode } from 'nostr-tools/nip19';
import { openStore, matchFilter } from './event-store.mjs';
import { createTunnelWatchdog } from './relay-selfheal.mjs';
// Relay storage plan step 3: the panel API reuses the mover's OWN checks (audit B: same realpath/symlink/classify path).
import { LEAF as STORAGE_LEAF, ACTIVE as MOVE_ACTIVE, classifyTarget, mountFor, systemMountsAsync, pathHasSymlink, isTombstoneOnly, relayLockHeld, samePath, blockDeviceIsUsbOrRemovable, nodeCanMove } from './relay-move.mjs';   // SPEC §3: self-healing tunnel watchdog (silent edge-death → kill+respawn+reclaim)
// The names this relay gates by, from the ONE declared list (ARCHITECTURE-AUDIT-2026-07-30, rec 2's deferred
// half). These 50 strings used to be typed out below; a typo was not a build error but a document gated under
// one name and published under another, failing silently. D.* is checked against the registry at module load,
// so an undeclared name throws before this relay serves a request. POLICY stays in accept()/canRead().
import { D, MEMBER_WRITABLE_TYPES } from './trinity-doc-types.mjs';   // NAMES, plus the one NARROWING list (see memberDocTypeOk)
import { buildCalendar, publicEventFields, PUB_IMG_MAX } from './public-calendar.mjs';   // the church's PUBLIC calendar feed (pure: no I/O, no policy)
import { buildWidgetScript } from './public-widget.mjs';   // the embeddable calendar widget (pure: same script for every church)
import { buildVersePage } from './public-verse.mjs';       // standalone verse page for public sharing (pure: no I/O, no store)
import { buildSermonFeed, publicSermonFields, buildPlansFeed, publicPlanFields, buildDevosFeed, publicDevoFields, publicVersePromptFields, buildVersePromptFeed } from './public-media.mjs';   // the church's PUBLIC sermon podcast feed (pure: no I/O, no policy)
// WHO MAY HOLD THE CHECK-IN HELPER KEY is asked in ONE place, and this is not it — see the file's own header.
// The relay imports three things and derives nothing: the parser (so a grant means the same to the box that
// stores it and the console that mints it), and the declared-source test (so a grant cannot claim a
// provenance nobody implemented). readHelperGrant applies the WINDOW CAP itself, which is why the cap is not
// re-checked here: one parser, one rule, both paths.
//
// SINCE 2026-09-09 IT IMPORTS THE PERMISSION PARSER TOO, and the same rule applies to it: this box parses, it
// does not decide. `isPermissionSource` is the declared-provenance test for a permission (a permission may not
// cite 'permission' as its own source); `KEY_LEAD_SECONDS` is how far ahead a named helper may fetch a session
// key, and it lives beside the lifetimes rather than as a number typed into this file.
import { readHelperGrant, readCheckinPermission, isDeclaredSource, isPermissionSource,
         KEY_LEAD_SECONDS } from './checkin-role-source.mjs';
import { verifyEvent, generateSecretKey, getPublicKey, finalizeEvent } from 'nostr-tools/pure';
import webpush from 'web-push';
import { randomBytes, timingSafeEqual, createHash, createPublicKey, verify as cryptoVerify } from 'crypto';
import { spawn, spawnSync } from 'child_process';

// A church's relay must NOT die from a background hiccup (a dropped cloudflared pipe, a stray rejected fetch).
// On Node 22 an unhandled rejection/exception exits the process by default — which would kill the relay AND the
// control panel it serves. Log and keep serving instead; a genuinely fatal state will surface elsewhere.
process.on('unhandledRejection', (e) => { try { console.error('[unhandledRejection]', (e && e.stack) || e); } catch {} });
process.on('uncaughtException', (e) => { try { console.error('[uncaughtException]', (e && e.stack) || e); } catch {} });

const ROOT = fileURLToPath(new URL('..', import.meta.url));   // project dir (fileURLToPath is correct on Windows; the bare .pathname yields "/C:/…")
// The ONE directory the relay writes to (event db, keys, church.json, blobs, push subs, apks…). Defaults to
// ROOT/relay so a git-checkout relay is byte-for-byte unchanged. The packaged desktop app sets TRINITY_DATA_DIR
// to a writable per-user location (OS app-data dir) so the app payload itself can stay READ-ONLY inside the
// installed bundle — the app ships its code read-only and keeps its data separately, the platform-native way.
const DATA_DIR = process.env.TRINITY_DATA_DIR || join(ROOT, 'relay');
// ── DATA-DIR GUARD (relay storage plan step 1, risk R1) ────────────────────────────────────────────────
// A missing folder used to be created here unconditionally, and relay-key.json / admin.json below are minted
// when absent — so an unplugged drive, a changed Windows drive letter, or a folder the data was moved out of
// brought the relay up EMPTY with a NEW identity: a stranger to every church that trusts it (rule 10), and on
// Linux a fresh folder planted under the mount point, hidden when the drive comes back.
//   * MOVED-TO in the folder  -> refuse, ALWAYS (an older/unpinned launcher must never start on a moved-out copy:
//                                it holds the same identity key as the copy now in use).
//   * TRINITY_DATA_DIR_PINNED=1 (set by a launcher that chose the folder; nothing sets it yet):
//       folder missing -> refuse, never create;  no usable relay-key.json -> refuse, never mint;
//       stamp present but naming a different key -> refuse.
//   * not pinned (every box today): exactly today's behaviour — a missing folder is created and a missing key is
//     minted — plus a one-time `.trinity-data-dir` stamp {relayPub} written once the key exists.
// Refusal exits with DATA_DIR_REFUSED (78, EX_CONFIG) after a plain-English line a volunteer can act on.
const DATA_DIR_PINNED = /^(1|true|yes|on)$/i.test(process.env.TRINITY_DATA_DIR_PINNED || '');
const DATA_DIR_STAMP = join(DATA_DIR, '.trinity-data-dir');
const DATA_DIR_MOVED = join(DATA_DIR, 'MOVED-TO');
const DATA_DIR_REFUSED = 78;
function refuseDataDir(why, todo) {
  console.error('');
  console.error('  ✖ RELAY NOT STARTED: ' + why);
  console.error('    data folder: ' + DATA_DIR);
  if (todo) console.error('    ' + todo);
  console.error('    (refusing rather than starting an empty relay with a new identity — exit ' + DATA_DIR_REFUSED + ')');
  console.error('');
  process.exit(DATA_DIR_REFUSED);
}
function readJsonOrNull(p) { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } }
function relayKeyPubOnDisk() { const k = readJsonOrNull(join(DATA_DIR, 'relay-key.json')); return (k && k.sk && k.pub) ? String(k.pub) : ''; }
function stampPubOnDisk() { const s = readJsonOrNull(DATA_DIR_STAMP); return (s && typeof s.relayPub === 'string') ? s.relayPub : ''; }
function writeDataDirStamp(pub) {
  const tmp = DATA_DIR_STAMP + '.tmp-' + process.pid;
  try { writeFileSync(tmp, JSON.stringify({ relayPub: pub, stampedAt: new Date().toISOString() }) + '\n'); renameSync(tmp, DATA_DIR_STAMP); }
  catch (e) { try { rmSync(tmp, { force: true }); } catch {} console.error('  could not write .trinity-data-dir stamp:', (e && e.message) || e); }
}
function refuseIfMovedOut() {
  if (!existsSync(DATA_DIR_MOVED)) return;
  let note = ''; try { note = readFileSync(DATA_DIR_MOVED, 'utf8').replace(/[^\x20-\x7e -￿]+/g, ' ').trim().slice(0, 400); } catch {}
  refuseDataDir('this relay\'s data was moved somewhere else. ' + (note || '(the MOVED-TO note is unreadable)'),
    'Start the relay on the folder it moved to. This old copy must not run: it has the same identity as the new one.');
}
if (!existsSync(DATA_DIR)) {
  if (DATA_DIR_PINNED) refuseDataDir('the relay\'s data folder is missing (is its drive unplugged, or did its drive letter change?).',
    'Reconnect the drive that holds it, then start the relay again. Nothing has been created or changed.');
  try { mkdirSync(DATA_DIR, { recursive: true }); } catch {}
}
refuseIfMovedOut();
// Temp files this guard writes (relay-key.json.tmp-<pid>, .trinity-data-dir.tmp-<pid>) are left behind only by a
// process killed mid-write. A key temp holds a complete secret key: delete any whose writer is gone (audit C C6).
// They are also excluded from backups. Only these two exact patterns, only with a dead pid.
const DATA_DIR_TEMP_RE = /^(relay-key\.json|\.trinity-data-dir)\.tmp-(\d+)$/;
try {
  for (const n of readdirSync(DATA_DIR)) {
    const m = DATA_DIR_TEMP_RE.exec(n); if (!m) continue;
    // Our OWN pid on a temp written before this process started is a previous boot's (a container gateway is often
    // pid 1 every time — audit D N-1): dead. Judged by the file's mtime against this process's start.
    const pid = Number(m[2]); let alive = false;
    if (pid === process.pid) { try { alive = statSync(join(DATA_DIR, n)).mtimeMs >= Date.now() - process.uptime() * 1000 - 1000; } catch {} }
    else { try { process.kill(pid, 0); alive = true; } catch (e) { alive = !!(e && e.code === 'EPERM'); } }
    if (!alive) { try { rmSync(join(DATA_DIR, n), { force: true }); } catch {} }
  }
} catch {}
// A COMPLETELY EMPTY folder is a fresh one: a launcher that pins on the very first run (and has just created the
// folder) must be able to start. R1 stays closed: an unplugged drive cannot produce an existing <mount>/<leaf>,
// and a folder with ANY file in it but no key is still refused. Measured before anything below writes into it.
// Leftover temp files from a first boot killed while writing the key or stamp (below) do not count, nor does the
// clutter an OS file browser drops into any folder it opens (audit C C9). NOT ._* AppleDouble files: a lone
// ._relay.sqlite on exFAT is what a deleted relay leaves behind, so it must not read as "fresh" (audit D N-3).
const OS_CLUTTER = new Set(['.DS_Store', '.localized', 'Thumbs.db', 'ehthumbs.db', 'desktop.ini', '.directory', '.Spotlight-V100', '.Trashes', '.fseventsd', '.TemporaryItems']);
let DATA_DIR_WAS_EMPTY = false; try { DATA_DIR_WAS_EMPTY = readdirSync(DATA_DIR).every(n => DATA_DIR_TEMP_RE.test(n) || OS_CLUTTER.has(n) || (n.startsWith('._') && OS_CLUTTER.has(n.slice(2)))); } catch {}   // ._.DS_Store yes, ._relay.sqlite no (audit E E-1)
// Called again after a staged restore is applied (below), when relay-key.json may have changed.
function checkDataDirIdentity() {
  refuseIfMovedOut();
  const keyPub = relayKeyPubOnDisk(), stampPub = stampPubOnDisk(), hasStamp = existsSync(DATA_DIR_STAMP);
  if (DATA_DIR_PINNED) {
    if (!keyPub && DATA_DIR_WAS_EMPTY) {
      // Audit B N5: the identity is the FIRST thing written into a fresh pinned folder — before .relay-lock,
      // admin.json or the database — so a first boot killed part-way never leaves a folder that has files but no
      // key (which every later pinned boot would refuse). Written to a temp name, fsynced, renamed, and the folder
      // fsynced (audit C C5), so after a kill or a power cut it is whole or absent — as far as the filesystem honours
      // fsync (exFAT/FAT journal nothing, so this narrows the window rather than closing it there).
      console.log('  data folder is new and empty: creating this relay\'s identity (pinned)');
      const sk = generateSecretKey(), pub = getPublicKey(sk);
      const kf = join(DATA_DIR, 'relay-key.json'), tmp = kf + '.tmp-' + process.pid;
      try {
        const fd = openSync(tmp, 'w', 0o600);
        try { writeFileSync(fd, JSON.stringify({ sk: Buffer.from(sk).toString('hex'), pub })); fsyncSync(fd); } finally { closeSync(fd); }
        renameSync(tmp, kf);
        try { const dfd = openSync(DATA_DIR, 'r'); try { fsyncSync(dfd); } finally { closeSync(dfd); } } catch {}   // Windows cannot open a directory
      }
      catch (e) { try { rmSync(tmp, { force: true }); } catch {} refuseDataDir('could not write the relay identity into the new data folder: ' + ((e && e.code) || e), 'Check the drive is writable, then start the relay again.'); }
      writeDataDirStamp(pub);
      return;
    }
    if (!keyPub) refuseDataDir('the data folder has no usable relay identity key (relay-key.json).',
      'This is not the relay\'s data folder, or it is incomplete. Point the relay at the folder that holds its data.');
    if (hasStamp && stampPub !== keyPub) refuseDataDir('the data folder belongs to a different relay (its .trinity-data-dir names ' + (stampPub || 'nothing readable') + ', its key is ' + keyPub + ').',
      'Point the relay at its own data folder.');
  } else if (hasStamp && keyPub && stampPub !== keyPub) {
    console.error('  WARNING: .trinity-data-dir names relay ' + (stampPub || '(unreadable)') + ' but relay-key.json is ' + keyPub + ' — re-stamping (not pinned, so starting as before).');
    writeDataDirStamp(keyPub); return;
  }
  if (keyPub && !hasStamp) writeDataDirStamp(keyPub);   // one-time adoption of an existing folder
}
// A staged restore must contain NO symlinks: a symlink named e.g. `relay.sqlite` would let the store, once it's
// swapped in, write THROUGH the link to an arbitrary path (an arbitrary-file-write primitive). Reject the whole
// restore if any entry (at any depth) is a symlink. (tar as a non-root user already blocks `..` traversal and
// device nodes; this closes the remaining symlink vector.)
function stagingHasSymlink(p) {
  let st; try { st = lstatSync(p); } catch { return false; }
  if (st.isSymbolicLink()) return true;
  if (st.isDirectory()) { for (const c of readdirSync(p)) if (stagingHasSymlink(join(p, c))) return true; }
  return false;
}
// Restore-on-boot: /relay-restore stages an uploaded backup under .restore-pending/. Apply it BEFORE anything
// reads the data dir (the DB, keys, church.json all load at module init below), then clear the staging. This is
// how "restore this relay / move it to a new machine" takes effect — the operator restarts and the box comes up
// as the backed-up relay. Runs first so a half-applied restore can't leave a mixed old/new data dir.
(function applyPendingRestore() {
  const staging = join(DATA_DIR, '.restore-pending');
  if (!existsSync(staging)) return;
  try {
    if (stagingHasSymlink(staging)) { console.error('  restore-on-boot REFUSED: backup contains a symlink'); rmSync(staging, { recursive: true, force: true }); return; }
    // DATA-DIR GUARD: a restored relay-key.json is a deliberate identity change, so the folder's old stamp goes
    // with it (re-stamped from the restored key below) unless the backup carries its own. A backup never imports
    // a MOVED-TO tombstone — that would make the restored relay refuse to start.
    // A staged stamp is imported ONLY together with a staged key it matches; otherwise it is a foreign stamp
    // (a hand-made tar, a stamp without its key) and would make a pinned relay refuse after a "successful" restore.
    const staged = readdirSync(staging);
    let sk = null, ss = null;
    try { const k = JSON.parse(readFileSync(join(staging, 'relay-key.json'), 'utf8')); if (k && k.sk && k.pub) sk = String(k.pub); } catch {}
    try { const t = JSON.parse(readFileSync(join(staging, '.trinity-data-dir'), 'utf8')); if (t && typeof t.relayPub === 'string') ss = t.relayPub; } catch {}
    const importStamp = !!(sk && ss && sk === ss);
    if (staged.includes('relay-key.json') && !importStamp) { try { rmSync(DATA_DIR_STAMP, { force: true }); } catch {} }
    for (const name of staged) {
      if (name === 'MOVED-TO') { console.error('  restore-on-boot: skipped a MOVED-TO note in the backup'); continue; }
      if (/^\.(move-request|remove-old-request)(\.tmp-\d+)?$/.test(name)) { console.error('  restore-on-boot: skipped a ' + name + ' in the backup (a request to another box\'s launcher)'); continue; }
      if (name === '.trinity-data-dir' && !importStamp) { console.error('  restore-on-boot: skipped a .trinity-data-dir that does not match the backup\'s key'); continue; }
      const dst = join(DATA_DIR, name);
      try { rmSync(dst, { recursive: true, force: true }); } catch {}
      renameSync(join(staging, name), dst);
    }
    console.log('  restored relay data from a backup (.restore-pending applied)');
  } catch (e) { console.error('  restore-on-boot failed:', (e && e.message) || e); }
  try { rmSync(staging, { recursive: true, force: true }); } catch {}
})();
checkDataDirIdentity();
// A "this folder is in use" note for scripts/relay-move.mjs, which must never copy or rename a folder a live relay
// is writing to (audit A #10: "the port I was told is closed" is not proof). It is advisory: the mover checks the
// pid is alive and is a gateway started no later than this note (command line + start time, on every OS). Removed on
// a normal exit and on SIGTERM/SIGINT; a SIGKILL or a crash leaves it, so a stale note is normal — a dead pid means
// free. The gateway itself never reads it. Excluded from backups and from a move's copy.
const DATA_DIR_LOCK = join(DATA_DIR, '.relay-lock');
try { writeFileSync(DATA_DIR_LOCK, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }) + '\n'); } catch {}
function releaseDataDirLock() { try { const l = JSON.parse(readFileSync(DATA_DIR_LOCK, 'utf8')); if (l && l.pid === process.pid) unlinkSync(DATA_DIR_LOCK); } catch {} }
process.on('exit', releaseDataDirLock);   // a normal exit; the SIGTERM/SIGINT handler below calls it too (it re-raises, so 'exit' never fires)
const PORT = Number(process.argv[2] || process.env.PORT || 8090);
const DB = process.env.RELAY_DB || join(DATA_DIR,'relay-db.json');                 // legacy JSON store (migrated from, once)
// SHA-256 of the release signing certificate (android/app/keystore.properties -> release.keystore, alias
// trinityone). Public by design — see /.well-known/assetlinks.json below. Override per-deployment if a church
// ships its own signed build.
const ANDROID_CERT_SHA256 = process.env.ANDROID_CERT_SHA256 || '9A:51:21:F0:9D:60:6B:83:E7:0F:19:22:06:CD:C6:17:05:2A:49:41:79:97:B8:24:C6:BB:97:97:AD:8C:A6:00';
const SQLITE_DB = process.env.RELAY_SQLITE || join(DATA_DIR,'relay.sqlite');       // durable event store
const MAX_EVENTS = parseInt(process.env.RELAY_MAX_EVENTS, 10) || 200000;  // ephemeral budget; owner raised from 20k on 2026-09-29
// Set when the store refuses a write, cleared when one succeeds. /status reports ok:false while it is set, so
// an ordinary health check catches a relay that is up, listening, and losing everything it is sent.
let STORE_DEGRADED = null;
// FEDERATION Phase 3a — relay OFFER (opt-in): an operator willing to host OTHER churches sets RELAY_OPEN=1,
// so this relay advertises itself (in its NIP-11 doc) as accepting new churches. Default OFF: a private/home
// relay never offers itself, so discovery/auto-pick can't surface it (FEDERATION-PLAN risk #4). operator =
// the operator's npub (who a church is trusting + can contact); region = a hint for nearest-relay preference.
const OFFER_OPEN = /^(1|true|yes|on)$/i.test(process.env.RELAY_OPEN || '');
const OFFER_OPERATOR = (process.env.RELAY_OPERATOR || '').trim();
const OFFER_REGION = (process.env.RELAY_REGION || '').trim();
const OFFER_CAP = parseInt(process.env.RELAY_CHURCH_CAP, 10) || 0;   // 0 = no declared cap
const NONMEMBER_KIND0_CAP = 1000;   // cap stored profiles from non-members (L2: prevent unbounded growth)
const STEWARDREQ_CAP = 50;          // cap pending steward-requests per church from strangers (audit L1: anti-flood)
// C3: ONE cap for how many churches a relay holds, used by BOTH the dashboard's full-replace save and
// the self-registration path. They used to be 50 and 200 — so self-registration could reach a state the
// dashboard could not save without silently deleting 150 congregations.
const CHURCH_REPLACE_CAP = 200;
const MEMBER_DOC_CAP = 500;         // M1: cap distinct addressable (30078) docs per member — one member can't disk-exhaust the relay with novel d-tags
const MEMBER_DOC_CAP_STEMS = Object.freeze([
  'trinityone/rsvp:', 'trinityone/reqreply:', 'trinityone/carechat:', 'trinityone/carereq:',
  'trinityone/guardreq:', 'trinityone/unavail:', 'trinityone/wallet:',
]);
// relay feature toggles — what this box serves besides the Nostr relay itself (owner request). Defaults
// preserve current behaviour (all on); edited via the token-gated /settings endpoint + the control dashboard.
const SETTINGS_FILE = join(DATA_DIR,'relay-settings.json');
// mediaCap/churchCap: operator storage limits in BYTES (0 = unlimited), settable from the control panel — for a
// public relay hosting several churches. The effective cap is the setting if non-zero, else the env fallback.
// keepApkCurrent: refresh the APKs this box hands out whenever the update source has different ones.
// DEFAULT OFF on purpose — see the "KEEPING IT CURRENT WITHOUT A HUMAN" note below. A church on a metered
// or thin pipe must not be given two 40 MB downloads it never asked for; it gets the warning instead.
// autoUpdate / autoUpdateAt: the Suite JS auto-update toggle (opt-in, DEFAULT OFF) and the local "HH:MM" time
// the Rust app shell applies a staged bundle at. Only a PACKAGED Suite box acts on them (see suiteAutoUpdate +
// the `suite-autoupdate` marker the /settings handler maintains for the shell). A server-install relay ignores
// them entirely — its software comes from relay-update.sh, not this path.
const SETTINGS = { serveApp: true, serveModules: true, serveAudio: true, appUrl: '', mediaCap: 0, churchCap: 0, inviteOnly: false, offerHosting: false, mediaRequiresHost: false, lanAccess: false, keepApkCurrent: false, keepRelayCurrent: false, showChurchNames: false, keepAwake: true, autoUpdate: false, autoUpdateAt: '03:00' };
function loadSettings() {
  try {
    const s = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
    if (s && typeof s === 'object') {
      SETTINGS.serveApp = s.serveApp !== false; SETTINGS.serveModules = s.serveModules !== false;
      SETTINGS.serveAudio = s.serveAudio !== false; SETTINGS.appUrl = typeof s.appUrl === 'string' ? s.appUrl.slice(0, 200) : '';
      SETTINGS.mediaCap = Math.max(0, parseInt(s.mediaCap, 10) || 0); SETTINGS.churchCap = Math.max(0, parseInt(s.churchCap, 10) || 0);
      SETTINGS.inviteOnly = s.inviteOnly === true;
      SETTINGS.offerHosting = s.offerHosting === true;
      SETTINGS.keepApkCurrent = s.keepApkCurrent === true;
      SETTINGS.keepRelayCurrent = s.keepRelayCurrent === true;
      SETTINGS.showChurchNames = s.showChurchNames === true;
      SETTINGS.mediaRequiresHost = s.mediaRequiresHost === true;
      // Desktop app only: may devices on this wifi reach the relay directly? OFF by default. The desktop
      // launcher reads the `lan-access` marker below at start-up to decide RELAY_HOST, so a change needs a
      // restart — the control panel says so. AUDIT-2026-07-27: the launcher used to leave RELAY_HOST unset,
      // so it silently took the server default of 0.0.0.0 while two comments claimed it bound loopback.
      SETTINGS.lanAccess = s.lanAccess === true;
      // Keep-awake: hold an OS sleep-inhibitor while this box is public so the church stays reachable. ON by
      // default (owner decision) — only an explicit false disables it. The Tauri Rust controller does not read
      // this SETTINGS value; it reads the `keep-awake-off` marker the /settings handler maintains (see below).
      SETTINGS.keepAwake = s.keepAwake !== false;
      // Suite JS auto-update: opt-in, default OFF; the apply time is a validated "HH:MM" (default 03:00). One
      // coercion, shared with POST /settings, lifted + run by scripts/suite-autoupdate-settings.test.mjs.
      coerceSuiteAutoUpdate(s, SETTINGS);
      reconcileSuiteAutoUpdate(SETTINGS, suiteMarkerOn());
    }
  } catch {}
}
// SUITE-AUTOUPDATE-SETTINGS-BEGIN — lifted & run by scripts/suite-autoupdate-settings.test.mjs (CLAUDE.md rule 1/3)
// Coerce the two Suite-auto-update settings into `out` from a parsed settings object OR a POST body `s`.
// Opt-in: autoUpdate is true ONLY for an explicit boolean true. autoUpdateAt must be a valid 24h "HH:MM"; a
// missing/invalid value leaves the existing value (or the 03:00 default) in place rather than corrupting it.
function coerceHHMM(v) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(v == null ? '' : v).trim());
  return m ? m[0] : '';
}
function coerceSuiteAutoUpdate(s, out) {
  if (s && 'autoUpdate' in s) out.autoUpdate = s.autoUpdate === true;
  else if (out.autoUpdate === undefined) out.autoUpdate = false;
  if (s && 'autoUpdateAt' in s) { const v = coerceHHMM(s.autoUpdateAt); if (v) out.autoUpdateAt = v; }
  if (!out.autoUpdateAt) out.autoUpdateAt = '03:00';
  return out;
}
// The `suite-autoupdate` marker is what the Rust shell acts on, and the shell REMOVES it when it switches
// auto-update off after a failed update (audit be258b42 MEDIUM 7). So a saved autoUpdate:true with no marker
// means "switched off by the shell": the relay must show and behave as OFF, not re-enable it silently.
function reconcileSuiteAutoUpdate(out, markerExists) {
  if (out.autoUpdate === true && !markerExists) out.autoUpdate = false;
  return out;
}
// SUITE-AUTOUPDATE-SETTINGS-END
// Media-hosting policy for a SHARED/community relay: sermon media (audio/video, or any large blob) may only be
// uploaded by a church GRANTED media hosting here (MEDIA_HOSTS — a self-hoster, or one the operator vouches for).
// A church can be provisioned for conversations + text resources (those are Nostr events, never blobs, so this
// never touches them) WITHOUT the media grant — it just can't host sermons, and is told to run its own relay.
// OFF by default (RELAY_MEDIA_REQUIRES_HOST, or the console setting) so a private single-church relay is
// unaffected; flip it on for the community relay (and grant media to the churches that self-host).
const MEDIA_HOST_ENV = /^(1|true|yes|on)$/i.test(process.env.RELAY_MEDIA_REQUIRES_HOST || '');
const mediaRequiresHost = () => SETTINGS.mediaRequiresHost === true || MEDIA_HOST_ENV;
const GUEST_ASSET_MAX = 4 * 1048576;   // a guest church may still upload a small NON-sermon asset (e.g. an image) up to this — the size backstop catches a big blob mislabeled to dodge the audio/video check
const effMediaCap = () => SETTINGS.mediaCap || MEDIA_CAP;      // total media-storage cap (bytes), setting overrides env
const effChurchCap = () => SETTINGS.churchCap || CHURCH_MEDIA_CAP;   // per-church media-storage cap (bytes)
// Is the shell's auto-update marker in place? (A FILE: the shell reads it with read_to_string.)
function suiteMarkerOn() { try { return statSync(join(DATA_DIR, 'suite-autoupdate')).isFile(); } catch { return false; } }
function saveSettings() { try { const tmp = SETTINGS_FILE + '.tmp'; writeFileSync(tmp, JSON.stringify(SETTINGS, null, 2) + '\n'); renameSync(tmp, SETTINGS_FILE); } catch {} }
loadSettings();

// ── WHERE THIS BOX GETS THINGS FROM ──────────────────────────────────────────────────────────────────────
// The update source: the host this box pulls the member/steward installers from (fetchApksFromOrigin), and —
// on a server installed before 2026-09-21 (no relay/code-source file) — the host relay-update.sh pulls a
// signed code bundle from.
// Blank on the release host itself.
//
// It lives in ONE file, DATA_DIR/origin, and there are three writers:
//   • relay-app/install.sh writes --origin (default https://app.trinityone.church) at install time — since
//     2026-09-21 its --src is the CODE source, a different file (see codeSource below);
//   • a packaged Suite SEEDS it on first boot from ROOT/release-origin, which scripts/build-relay-payload.sh
//     stamps into the payload beside version.txt. Measured 2026-09-19 on the owner's Ubuntu box: a Suite
//     install had no origin at all, so its panel said "this box hands out nothing yet" and pressing the
//     button answered "✗ this relay has no origin to fetch from" — the file simply had no writer on that
//     route. The seed is the SAME host install.sh defaults to, because it is the host every member phone
//     already checks for updates (app/update-check.jsx) and the one the console links members to. The seed
//     is copied ONLY when the file does not exist: an operator who clears it (an empty file) stays cleared.
//   • the operator, from the control panel, through POST /settings {origin} — admin-gated, same trust as
//     install.sh's --origin, since it decides where the installers members download come from.
//
// LIVE, NOT A BOOT-TIME CONSTANT. Every reader below consults the `let` on each call, so a change from the
// panel takes effect at once and the panel can say "in use now" rather than "restart the relay".
//
// A GIT CHECKOUT SEEDS NOTHING. Only a payload carries release-origin (relay-app/desktop is export-ignored,
// so it never reaches a bundle.tgz either), which is what keeps every test-spawned gateway from dialling the
// production host, and keeps the release host's own checkout from acquiring an origin.
const ORIGIN_FILE = join(DATA_DIR, 'origin');
const RELEASE_ORIGIN_SEED = join(ROOT, 'release-origin');
// True when this code tree is a Suite payload. A payload's code is read-only inside the installed app and
// no trinityone-update.path unit exists there, so "Update now" (relay-update.sh) can never run on it — the
// Suite's software updates when a newer Suite is installed (/suite-update, home.js). The panel reads this
// and shows that sentence instead of a button that would queue a flag nothing consumes.
const PACKAGED = existsSync(RELEASE_ORIGIN_SEED);
// WHERE THE TRUST ROOT LIVES when this relay is running as an auto-update OVERRIDE. The Rust app shell launches
// an activated override from DATA_DIR/suite/active and passes PAYLOAD_DIR pointing at the read-only, OS-signed
// payload. The pinned release key + the verifier are read from THERE, never from the (writable) override tree,
// so a tampered override cannot supply its own key or verifier. Unset on a normal payload/checkout launch, in
// which case ROOT (this tree) is the payload and already holds both files.
const PAYLOAD_DIR = (process.env.PAYLOAD_DIR || '').trim();
// '' for blank, the normalised origin for a valid one, null for something that is not an http(s) origin.
// Only scheme + host[:port] survive: the readers append fixed paths, and credentials or a path in here would
// be silently prepended to every fetch.
function cleanOrigin(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  if (s.length > 200) return null;
  let u; try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) return null;
  return u.origin;
}
function readOriginFile() { try { return readFileSync(ORIGIN_FILE, 'utf8').trim(); } catch { return ''; } }
function writeOriginFile(v) { const tmp = ORIGIN_FILE + '.tmp'; writeFileSync(tmp, v + '\n'); renameSync(tmp, ORIGIN_FILE); }
let ORIGIN = readOriginFile();
if (!existsSync(ORIGIN_FILE) && PACKAGED) {
  let seed = ''; try { seed = cleanOrigin(readFileSync(RELEASE_ORIGIN_SEED, 'utf8')) || ''; } catch {}
  if (seed) { try { writeOriginFile(seed); ORIGIN = seed; console.log('[origin] first run of a packaged relay — update source set to ' + seed); } catch (e) { console.error('[origin] could not seed the update source:', (e && e.message) || e); } }
}
// WHERE THE CODE COMES FROM — a second file, DATA_DIR/code-source, and a second question (2026-09-21).
// ORIGIN above is where the INSTALLERS come from. A server box's own software now comes from a GitHub release
// (relay-app/install.sh's default --src, the owner's decision after the audit found the guide pointing every
// church at a8 for a bundle a8 does not serve), and GitHub carries no APKs, so the two cannot be one address.
// relay-app/install.sh writes both; scripts/relay-update.sh reads this one for the bundle and ORIGIN for the
// APKs; GET /update reads it to say whether a newer build is out, and POST /update to decide whether there is
// anywhere to pull from. Absent (a box installed before it existed, e.g. a8), the origin serves as the code
// source too — exactly what those boxes did before. No panel setter: it is an install-time choice.
const CODE_SOURCE_FILE = join(DATA_DIR, 'code-source');
function codeSource() { try { return readFileSync(CODE_SOURCE_FILE, 'utf8').trim(); } catch { return ''; } }
// The same two shapes relay-app/install.sh's release_bundle_base tells apart, by the address alone: a GitHub
// release holds bundle.tgz / bundle.sig / bundle.json flat under …/releases/latest/download or
// …/releases/download/<tag>; a TrinityOne relay serves them under /relay-app/. Pinned equal to the shell copy
// by scripts/a-server-box-takes-its-code-from-a-release.test.mjs, which runs both over the same inputs.
function releaseBundleBase(src) {
  const s = String(src || '').replace(/\/$/, '');
  if (/\/releases\/latest\/download$/.test(s) || /\/releases\/download\/.+$/.test(s)) return s;
  return s + '/relay-app';
}
// What is the NEWEST build at this box's code source? Shared by GET /update (token-gated) and the public GET
// /status `update` block. /status is unauthenticated, so the answer is cached (10 min; 1 min after a failed
// lookup) and concurrent callers share one in-flight fetch: a stranger hammering /status cannot make this box
// fetch anything more than about once a minute. `fresh` (the operator's own /update) skips the cache but
// refreshes it. Never rejects; resolves { version, versionShort, builtAt, tag? } or null.
const LATEST_TTL_MS = 10 * 60 * 1000, LATEST_FAIL_TTL_MS = 60 * 1000;
let _latestCache = null, _latestInflight = null;
async function _lookupLatest() {
  let latest = null;
  // Ask the CODE SOURCE what is newest — the same address relay-update.sh will pull from, so "a new
  // build is available" and "Update now" can never name two different things. A GitHub release
  // answers with bundle.json (written by scripts/publish-relay-bundle.sh beside the bundle); a
  // TrinityOne relay with /status. A box with no code-source file asks its origin, as it always did.
  const codeSrc = codeSource() || ORIGIN;
  const base = codeSrc ? releaseBundleBase(codeSrc) : '';
  if (codeSrc && base !== codeSrc + '/relay-app') {
    try {
      const r = await fetch(base + '/bundle.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      const j = await r.json();
      // Typed field by field: bundle.json is an unsigned description from a source the operator chose, and
      // the panel calls .slice on builtAt — a number there threw inside loadUpdate and left the card blank.
      if (j && typeof j.sha === 'string' && /^[0-9a-f]{40}$/.test(j.sha)) latest = { version: j.sha, versionShort: j.sha.slice(0, 7), builtAt: typeof j.builtAt === 'string' ? j.builtAt.slice(0, 40) : '', tag: typeof j.tag === 'string' ? j.tag.slice(0, 60) : '' };
    } catch {}
  } else if (codeSrc) {
    try {
      const r = await fetch(codeSrc.replace(/\/+$/, '') + '/status', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      const s = await r.json();
      // Prefer what the origin would actually SERVE (its release ref) over the version of the
      // process it happens to be running. Since the bundle is built from RELEASE_REF rather than
      // the release host's checkout, those diverge — and comparing against the running process
      // told relays a build was 'available' that was in fact OLDER than the one they had.
      if (s && s.releases && s.releases.sha) latest = { version: s.releases.sha, versionShort: s.releases.short || s.releases.sha.slice(0, 7), builtAt: s.releases.builtAt || '' };
      else if (s && s.version) latest = { version: s.version, versionShort: s.versionShort, builtAt: s.builtAt };
    } catch {}
  }
  return latest;
}
function checkLatest(opts) {
  const now = Date.now();
  const fresh = !!(opts && opts.fresh);
  if (!fresh && _latestCache && now - _latestCache.at < (_latestCache.v ? LATEST_TTL_MS : LATEST_FAIL_TTL_MS)) return Promise.resolve(_latestCache.v);
  if (_latestInflight) return _latestInflight;
  _latestInflight = _lookupLatest().catch(() => null).then((v) => { _latestCache = { at: Date.now(), v }; _latestInflight = null; return v; });
  return _latestInflight;
}
// The operator's setter. Returns { ok, origin } or { error } with a sentence for the panel.
function setOrigin(raw) {
  const v = cleanOrigin(raw);
  if (v === null) return { error: 'that is not a web address this box can fetch from — it needs to look like https://example.org' };
  try { writeOriginFile(v); } catch (e) { return { error: 'could not save the update source: ' + String((e && e.message) || e) }; }
  ORIGIN = v;
  return { ok: true, origin: v };
}
// build version — `git archive` stamps version.txt via export-subst when the bundle is built; on a git
// working tree the $Format placeholders stay literal, so fall back to git. Reported in /status so the
// control dashboard can tell an installed relay whether a newer build is available.
const BUILD = (() => {
  let sha = '', date = '';
  try { const [a, b] = readFileSync(join(ROOT, 'version.txt'), 'utf8').split('\n'); sha = (a || '').trim(); date = (b || '').trim(); } catch {}
  if (!sha || sha.startsWith('$Format')) {
    try { sha = spawnSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(); } catch {}
    try { date = spawnSync('git', ['-C', ROOT, 'show', '-s', '--format=%cI', 'HEAD'], { encoding: 'utf8' }).stdout.trim(); } catch {}
  }
  let relayVersion = '';
  try { const t = spawnSync('git', ['-C', ROOT, 'describe', '--tags', '--match', 'relay-v*', '--abbrev=0', 'HEAD'], { encoding: 'utf8' }); if (t.status === 0 && t.stdout.trim()) relayVersion = t.stdout.trim().replace(/^relay-v/, ''); } catch {}
  return { sha, short: sha.slice(0, 7), date, relayVersion };
})();

// ── THE INSTALLER THIS BOX HANDS OUT ─────────────────────────────────────────────────────────────────────
// A church's own box IS its app store. `POST /relay-app/fetch-apk` pulls the member + steward APKs from the
// update ORIGIN into relay/apks/, and this gateway serves them at /trinityone.apk and /trinityone-steward.apk
// (and /trinityone-finance.apk once the update source offers it — see APK_OPTIONAL).
// That is the whole offline / restricted-network story: a hall full of phones installed over local wifi, no
// Play store, nobody spending mobile data.
//
// WHY THE BOOKKEEPING BELOW EXISTS, AND WHY IT IS NOT DECORATION.
// `scripts/relay-update.sh` unpacks a new build with `--exclude='relay/*'`, and the APKs live in relay/apks/.
// So a relay's CODE updates and its INSTALLER never does — the file only moves when a human presses a button.
// Measured on a8, 2026-09-09: the box offered versionCode 206 dated 2026-09-07 while 207 had been built on
// 09-08, and nothing on the box, in the operator's panel, or on the download page said so. An installer that
// ages invisibly and then lands on phones is worse than no installer at all, so a box must be able to say
// which build it is handing out and whether the origin has moved past it.
//
// TWO FACTS, AND THE BYTES ARE THE LOAD-BEARING HALF. apk-latest.json is a hand-committed DESCRIPTION of a
// build: on the very day this was written the repo's own copy said 206 while 207 existed, so a check that
// trusted it would have reported "up to date" over exactly the fault it exists to catch. The verdict is
// therefore decided by comparing the SIZE OF THE FILE THE ORIGIN WOULD ACTUALLY SERVE against the size of the
// file this box holds. The version names are what an operator reads; they are never what decides.
const APK_NAMES = ['trinityone.apk', 'trinityone-steward.apk', 'trinityone-finance.apk'];
const APK_TITLES = { 'trinityone.apk': 'TrinityOne', 'trinityone-steward.apk': 'TrinityOne Steward', 'trinityone-finance.apk': 'TrinityOne Finance' };
const APK_BLURBS = {
  'trinityone.apk': 'The app for everyone at the church — Scripture, prayer, groups, care and the church calendar.',
  'trinityone-steward.apk': 'For the people who run the church. It installs alongside the member app rather than replacing it.',
  'trinityone-finance.apk': 'For a church’s treasurer or finance helper — the church books and nothing else. It installs alongside the other apps.',
};
// THE IPHONE APP, DURING THE PILOT, COMES THROUGH APPLE'S TESTFLIGHT. An iPhone cannot install an .apk, so
// /install shows these instead. Public TestFlight links, already handed to pilot churches. Read only by
// installPageHtml.
const IOS_TESTFLIGHT = {
  member: 'https://testflight.apple.com/join/u5CZnMp9',
  steward: 'https://testflight.apple.com/join/whHSMBEZ',
  testflight: 'https://apps.apple.com/app/testflight/id899247664',
};
// OPTIONAL INSTALLERS: offered only when the update source really offers them (T1Finance, audit F10, 2026-11-17).
// The finance app arrived after boxes, origins and signed manifests already existed that know nothing of it, and a
// gateway that lists it can ship before (or without) the release that first signs it. So for an optional name,
// "the signed manifest does not list it" or "the origin has no such file" means NOT OFFERED: it is left out of what
// a fetch reports and out of the operator's status, it is never downloaded unverified past a manifest that omits
// it, it never makes the box read as "behind", and the member + steward installers are fetched and served exactly
// as before. The member and steward names stay REQUIRED: a manifest that omits one of them is still refused.
const APK_OPTIONAL = new Set(['trinityone-finance.apk']);
const APK_MIN_BYTES = 1000000;   // below this an origin's answer is not an installer (a 404 page, an index.html fallback)
const APK_DIR = join(DATA_DIR, 'apks');
const APK_HELD = join(APK_DIR, 'held.json');
const APK_DAY = 86400000;

// What is ON DISK right now, with whatever this box recorded about it when it arrived.
function heldApks() {
  let rec = {}; try { rec = JSON.parse(readFileSync(APK_HELD, 'utf8')) || {}; } catch {}
  const stamps = (rec && rec.files) || {};
  return APK_NAMES.map((name) => {
    let st = null; try { st = statSync(join(APK_DIR, name)); } catch {}
    if (!st || !st.isFile()) return { name, present: false };
    const f = stamps[name] || {};
    // A STAMP ONLY COUNTS IF IT DESCRIBES THE BYTES THAT ARE THERE. An APK dropped in by hand (scp, a USB
    // stick between churches) over a fetched one leaves the old record sitting beside a file it is not
    // about — and a version number attached to the wrong bytes is worse than no version number at all.
    const stamped = f.bytes === st.size;
    return {
      name, present: true, bytes: st.size,
      sha256: stamped ? String(f.sha256 || '') : '',
      versionName: stamped ? String(f.versionName || '') : '',
      versionCode: stamped ? (+f.versionCode || 0) : 0,
      builtOn: stamped ? String(f.date || '') : '',
      at: (stamped && f.at) ? f.at : st.mtimeMs,   // when this box got the file
      stamped,
      verified: stamped ? !!f.verified : false,
    };
  });
}

// What the update source is offering, asked of the source itself. HEAD, so this costs a few hundred bytes
// rather than 80 MB — cheap enough to run on a timer, which is the point.
async function originApkFacts() {
  const facts = { origin: ORIGIN, latest: null, sizes: {}, reachable: false };
  if (!ORIGIN) return facts;
  const base = ORIGIN.replace(/\/+$/, '');
  try {
    const r = await fetch(base + '/apk-latest.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const j = await r.json();
      if (j && (j.versionCode || j.versionName)) facts.latest = { versionCode: +j.versionCode || 0, versionName: String(j.versionName || ''), date: String(j.date || '') };
    }
  } catch {}
  // An optional installer the signed manifest does not list is not on offer, whatever the origin answers for its
  // name — otherwise a box would read itself as "behind" on a file it must refuse, and the automatic refresh would
  // re-download the other two every six hours for ever. (A few hundred bytes; only asked when an optional name exists.)
  let signed = null;
  if (APK_OPTIONAL.size) { try { signed = await fetchSignedApkManifest(base); } catch {} }
  for (const name of APK_NAMES) {
    if (APK_OPTIONAL.has(name) && signed && (signed.error || !(signed.manifest && signed.manifest[name]))) continue;
    try {
      const r = await fetch(base + '/' + name, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const len = +(r.headers.get('content-length') || 0);
      if (APK_OPTIONAL.has(name) && len < APK_MIN_BYTES) continue;
      if (r.ok && len > 0) { facts.sizes[name] = len; facts.reachable = true; }
    } catch {}
  }
  return facts;
}

// Does the origin hold DIFFERENT bytes from the ones we hand out? Only ever true when the origin actually
// answered for that file — an unreachable source must never be reported as "you are behind", and must never
// trigger a download.
function apkIsStale(held, facts) {
  const originBytes = (facts && facts.sizes && facts.sizes[held.name]) || 0;
  if (!originBytes) return false;
  return !held.present || held.bytes !== originBytes;
}

// The sentence an operator reads. `state` is for code; `say` is for a volunteer with a borrowed laptop.
function apkVerdict(held, facts) {
  const originBytes = (facts && facts.sizes && facts.sizes[held.name]) || 0;
  const ageDays = held.present ? Math.max(0, Math.floor((Date.now() - held.at) / APK_DAY)) : 0;
  const offering = (facts && facts.latest && facts.latest.versionName) ? ' (' + facts.latest.versionName + ')' : '';
  if (!held.present) {
    return originBytes
      ? { state: 'missing', ageDays: 0, say: 'This box does not hand this one out yet' + offering + '.' }
      : { state: 'unknown', ageDays: 0, say: 'This box does not hold this one, and the update source did not offer one either.' };
  }
  if (originBytes && originBytes !== held.bytes) return { state: 'behind', ageDays, say: 'BEHIND — the update source is offering a different build' + offering + ' from the one this box hands out.' };
  if (originBytes) return { state: 'current', ageDays, say: 'Up to date — the same build the update source is offering.' };
  return { state: 'unknown', ageDays, say: ORIGIN ? 'Could not reach the update source, so this could not be checked just now.' : 'This box has no update source to compare against.' };
}

// The release public key, used to verify APK manifests (R-9). Same key the bundle signature uses.
let _releasePubKey = null;
try { _releasePubKey = createPublicKey(readFileSync(process.env.RELEASE_PUBKEY_PATH || join(ROOT, 'relay-app', 'release-pubkey.pem'))); } catch {}
async function fetchSignedApkManifest(base) {
  if (!_releasePubKey) return null;
  try {
    const [mRes, sRes] = await Promise.all([
      fetch(base + '/apk-manifest.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) }),
      fetch(base + '/apk-manifest.sig', { cache: 'no-store', signal: AbortSignal.timeout(6000) }),
    ]);
    if (!mRes.ok || !sRes.ok) return null;
    const manifestBuf = Buffer.from(await mRes.arrayBuffer());
    const sigBuf = Buffer.from(await sRes.arrayBuffer());
    if (!cryptoVerify(null, manifestBuf, _releasePubKey, sigBuf)) return { error: 'the update source signed these installers with a key this box does not trust' };
    const manifest = JSON.parse(manifestBuf.toString('utf8'));
    if (!manifest || typeof manifest !== 'object') return null;
    return { manifest };
  } catch { return null; }
}
// Pull both APKs from the origin AND record what was pulled. Shared by the operator's button and the
// automatic refresh below, so the two can never disagree about what landed on disk.
async function fetchApksFromOrigin(auto = false) {
  if (!ORIGIN) return { error: 'this box was never told where to get things from — set an update source in the control panel' };
  const base = ORIGIN.replace(/\/+$/, '');
  try { mkdirSync(APK_DIR, { recursive: true }); } catch {}
  let latest = null;
  try { const r = await fetch(base + '/apk-latest.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) }); if (r.ok) latest = await r.json(); } catch {}
  const signed = await fetchSignedApkManifest(base);
  if (signed && signed.error) return { error: signed.error };
  const manifest = signed && signed.manifest;
  let rec = {}; try { rec = JSON.parse(readFileSync(APK_HELD, 'utf8')) || {}; } catch {}
  const stamps = (rec && rec.files) || {};
  const files = {};
  for (const f of APK_NAMES) {
    // An optional installer a signed manifest does not list is NOT OFFERED: skipped before any download, absent from
    // the result (the operator's panel prints every entry it gets as a success or a failure), stamp left alone.
    if (APK_OPTIONAL.has(f) && manifest && !manifest[f]) continue;
    // With NO signed manifest, an optional name the origin has no real file for is likewise not offered. But once a
    // signed manifest LISTS it, the release says it exists: an origin that then 404s or sends too little is a FAILURE,
    // reported like a member/steward one (audit A4) — while the other installers are still fetched.
    const unlistedOptional = APK_OPTIONAL.has(f) && !(manifest && manifest[f]);
    try {
      const r = await fetch(base + '/' + f, { signal: AbortSignal.timeout(900000) });
      if (!r.ok) { if (unlistedOptional) continue; throw new Error('HTTP ' + r.status); }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < APK_MIN_BYTES) { if (unlistedOptional) continue; throw new Error('too small (' + buf.length + ' bytes) — origin may not have it'); }
      const sha = createHash('sha256').update(buf).digest('hex');
      if (manifest) {
        if (!manifest[f]) throw new Error('the signed manifest does not list ' + f + ' — refusing (the manifest must name every APK this box serves)');
        if (manifest[f].sha256 !== sha) throw new Error('the downloaded file does not match the signed manifest — refusing (expected ' + manifest[f].sha256.slice(0, 12) + '…, got ' + sha.slice(0, 12) + '…)');
      }
      const tmp = join(APK_DIR, f + '.tmp'); writeFileSync(tmp, buf); renameSync(tmp, join(APK_DIR, f));
      files[f] = { ok: true, bytes: buf.length, verified: !!manifest };
      const ver = manifest && manifest[f] ? manifest[f] : latest;
      stamps[f] = {
        bytes: buf.length, sha256: sha, at: Date.now(),
        versionCode: +(ver && ver.versionCode) || 0,
        versionName: String((ver && ver.versionName) || ''),
        date: String((ver && ver.date) || ''),
        verified: !!manifest,
      };
    } catch (e) { files[f] = { ok: false, error: String((e && e.message) || e) }; }
  }
  const rec2 = { origin: ORIGIN, at: Date.now(), files: stamps };
  if (auto) rec2.autoAt = Date.now();
  else if (rec.autoAt) rec2.autoAt = rec.autoAt;
  try { const tmp = APK_HELD + '.tmp'; writeFileSync(tmp, JSON.stringify(rec2, null, 2) + '\n'); renameSync(tmp, APK_HELD); } catch {}
  return { origin: ORIGIN, files };
}

// KEEPING IT CURRENT WITHOUT A HUMAN — off by default, and deliberately so.
// This product's first audience is a church on a thin or metered pipe, and two 40 MB downloads nobody asked
// for is the wrong thing to do to them. So the operator opts in. When they have, the CHECK is a HEAD (a few
// hundred bytes) and the DOWNLOAD happens only when the sizes genuinely differ. This is the standing answer
// to relay-update.sh never touching relay/: with it on, a code update no longer leaves the installer behind.
let _apkAutoBusy = false;
async function apkAutoRefresh(why, force = false) {
  if (_apkAutoBusy || !SETTINGS.keepApkCurrent || !ORIGIN) return false;
  // A FLOOR ON HOW OFTEN THIS CAN SPEND SOMEBODY'S BANDWIDTH, and it is written to disk rather than kept
  // in memory so that a box restarting in a loop cannot re-download on every boot. It also bounds the one
  // way this could otherwise cycle: if an origin ever reported a Content-Length that does not match the
  // bytes it then sends, the box would read itself as permanently behind and re-fetch on every check.
  // `force` is the operator turning the setting on — an explicit act, which should not be made to wait.
  if (!force) {
    let last = 0; try { last = +(JSON.parse(readFileSync(APK_HELD, 'utf8')).autoAt) || 0; } catch {}
    if (last && Date.now() - last < 6 * 3600 * 1000) return false;
  }
  _apkAutoBusy = true;
  try {
    const facts = await originApkFacts();
    if (!facts.reachable) return false;
    if (!heldApks().some((h) => apkIsStale(h, facts))) return false;
    console.log('[apk] the installer this box hands out is behind its update source (' + why + ') — refreshing');
    const r = await fetchApksFromOrigin(true);
    console.log('[apk] refreshed:', JSON.stringify(r.files || r));
    return true;
  } catch (e) { console.error('[apk] automatic refresh failed:', (e && e.message) || e); return false; }
  finally { _apkAutoBusy = false; }
}

let _relayAutoBusy = false;
async function relayAutoUpdate(why) {
  if (_relayAutoBusy || !SETTINGS.keepRelayCurrent || PACKAGED) return false;
  if (existsSync(UPDATE_FLAG)) return false;
  const src = codeSource() || ORIGIN;
  if (!src) return false;
  _relayAutoBusy = true;
  try {
    const base = releaseBundleBase(src);
    let latest = null;
    if (base !== src + '/relay-app') {
      try { const r = await fetch(base + '/bundle.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) }); const j = await r.json(); if (j && typeof j.sha === 'string' && /^[0-9a-f]{40}$/.test(j.sha)) latest = j.sha; } catch {}
    } else {
      try { const r = await fetch(src.replace(/\/+$/, '') + '/status', { cache: 'no-store', signal: AbortSignal.timeout(6000) }); const s = await r.json(); if (s && s.releases && s.releases.sha) latest = s.releases.sha; else if (s && s.version) latest = s.version; } catch {}
    }
    if (!latest || latest === BUILD.sha) return false;
    console.log('[relay] auto-update: newer build available (' + why + ') — requesting update');
    writeFileSync(UPDATE_FLAG, 'auto\n');
    return true;
  } catch (e) { console.error('[relay] auto-update check failed:', (e && e.message) || e); return false; }
  finally { _relayAutoBusy = false; }
}
setInterval(() => { if (SETTINGS.keepRelayCurrent) relayAutoUpdate('periodic check').catch(() => {}); }, 3600 * 1000);

// ── SUITE JS AUTO-UPDATE (P3): CHECK + DOWNLOAD + STAGE. Does NOT apply — the Rust app shell does (P2). ──────
// This is the PACKAGED-Suite counterpart to relayAutoUpdate (which stays OFF for packaged boxes). It is gated on
// PACKAGED && SETTINGS.autoUpdate, polls for a newer SIGNED JS bundle, downloads it into DATA_DIR/suite/staging,
// pre-verifies the detached Ed25519 signature over the EXACT tarball bytes, enforces anti-rollback by date, and
// writes staging/READY for the shell to act on at the operator's chosen time. It never swaps or restarts code.
//
// INTEGRITY = THE SIGNATURE OVER THE BYTES, NEVER manifest.sha256 (that hash is advisory and will not match the
// host-rebuilt tgz — gating on it would reject every valid release). `sha`(git) is used only for newness and
// `date` only for anti-rollback. Verification runs the shared verifier (scripts/verify-suite-bundle.mjs) with
// the pinned read-only key, so the stage-time and apply-time checks are one implementation.
//
// SUITE-AUTOUPDATE-BEGIN — lifted & run by scripts/suite-autoupdate-stage.test.mjs (CLAUDE.md rule 1/3)
function suiteUpdateBase() {
  // Where to fetch suite-latest.json + the bundle from. SUITE_UPDATE_BASE lets a test redirect this to a
  // localhost fixture so no test ever touches the network (the relay-bundle-publish network trap).
  const o = String(process.env.SUITE_UPDATE_BASE || '').trim().replace(/\/+$/, '');
  if (o) return o;
  return 'https://github.com/TrinityOneAdmin/TrinityOne/releases/latest/download';
}
// [AUDIT FIX #4 — date] Strictly-after by INSTANT, not by lexicographic string. git %cI stamps carry a
// timezone offset, so two instants can order the opposite way as strings ("…+01:00" vs "…Z"). Date.parse →
// epoch ms. An unparseable remote date is treated as NOT after (refuse); an unparseable/empty floor as
// "remote is after" (there is nothing valid to beat).
function suiteDateAfter(a, b) {
  const ta = Date.parse(a);
  if (!Number.isFinite(ta)) return false;
  const tb = Date.parse(b);
  if (!Number.isFinite(tb)) return true;
  return ta > tb;
}
// [AUDIT FIX #2 — DoS] Hard ceilings on the download. A controlled suite-latest.json must never make the relay
// buffer more than a JS bundle could ever be: ws + nostr-tools + web-push are pure JS (a few MB today), so
// 100 MiB is generous headroom and still caps OOM on a phone-class box. The detached Ed25519 signature is a
// few hundred bytes → 64 KiB is ample.
const SUITE_BUNDLE_MAX_BYTES = 100 * 1024 * 1024;
const SUITE_SIG_MAX_BYTES = 64 * 1024;
// A release is dated by its commit, which is in the past; one day covers clock skew. A signed date later than
// that is refused (mirrors MAX_FUTURE_SKEW_SECS in the Rust shell).
const SUITE_MAX_FUTURE_MS = 24 * 3600 * 1000;
// Read a fetch body under a hard ceiling: refuse on an over-cap Content-Length, AND abort mid-stream if the
// streamed bytes exceed the cap even when Content-Length lied or was absent — never buffer an unbounded body.
async function suiteReadCapped(resp, maxBytes, label) {
  const clen = Number(resp.headers.get('content-length'));
  if (Number.isFinite(clen) && clen > maxBytes) throw new Error(label + ' content-length ' + clen + ' > cap ' + maxBytes);
  if (!resp.body) { const b = Buffer.from(await resp.arrayBuffer()); if (b.length > maxBytes) throw new Error(label + ' ' + b.length + ' > cap ' + maxBytes); return b; }
  const reader = resp.body.getReader();
  const chunks = []; let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) { try { await reader.cancel(); } catch {} throw new Error(label + ' exceeded cap (' + total + ' > ' + maxBytes + ')'); }
      chunks.push(Buffer.from(value));
    }
  } finally { try { reader.releaseLock(); } catch {} }
  return Buffer.concat(chunks, total);
}
// Pure decision: is the remote bundle NEWER than what this box runs? sha (git) is not orderable, so "newer"
// means a different valid sha; `date` (ISO) carries the ordering and gives anti-rollback at the pre-download
// gate. Same sha → no-op; older/equal date (by INSTANT) → refused.
function suiteIsNewer(remote, mine) {
  if (!remote || typeof remote.sha !== 'string' || !/^[0-9a-f]{40}$/.test(remote.sha)) return false;
  if (typeof remote.date !== 'string' || !remote.date) return false;
  if (remote.sha === (mine && mine.sha)) return false;
  const md = (mine && mine.date) || '';
  if (!suiteDateAfter(remote.date, md)) return false;
  return true;
}
let _suiteAutoBusy = false;
// [AUDIT be258b42 MEDIUM 2] Refusals that the SAME release will give again (its signature, its kind, its signed
// identity) are remembered in suite/check.json, and that sha is not downloaded again for this long. Churches run
// on small pipes: without this, a bad release cost a full bundle download every hour until the next release.
const SUITE_KNOWN_BAD_MS = 6 * 3600 * 1000;
const SUITE_HARD_REFUSALS = ['bad-signature', 'not-a-suite-bundle', 'sha-mismatch', 'future-date', 'anti-rollback'];
// opts carries everything so the function can be lifted and driven in a test with no module globals:
//   { packaged, settings, dataDir, build, base, verifier, pubkey, node, now }
// Every run that gets past the gate records its outcome in DATA_DIR/suite/check.json {at, ok, reason, sha} —
// the control panel shows it (audit MEDIUM 7: "the panel never says why nothing happened").
async function suiteAutoUpdate(why, opts = {}) {
  // GATE: only a packaged Suite box with the toggle on ever runs. Checked before any network/disk touch so a
  // non-packaged box (every server install, every test-spawned gateway) is provably inert.
  if (!opts.packaged || (opts.settings || {}).autoUpdate !== true) return { ok: false, skipped: 'disabled' };
  if (_suiteAutoBusy) return { ok: false, skipped: 'busy' };
  _suiteAutoBusy = true;
  let r;
  try { r = await suiteAutoUpdateRun(opts); }
  catch (e) { r = { ok: false, reason: 'error', error: String((e && e.message) || e) }; }
  finally { _suiteAutoBusy = false; }
  // A known-bad skip leaves check.json exactly as it is: rewriting its time on every hourly skip would push the
  // back-off forward for ever, and the release would never be retried (audit f4129a25 MEDIUM 1).
  if (r && r.skipped === 'known-bad') return r;
  try {
    const suiteDir = join(opts.dataDir, 'suite');
    mkdirSync(suiteDir, { recursive: true });
    const rec = { at: new Date(opts.now || Date.now()).toISOString(), ok: !!r.ok, reason: r.reason || (r.staged ? 'staged' : ''), sha: r.sha || '' };
    writeFileSync(join(suiteDir, 'check.json.tmp'), JSON.stringify(rec) + '\n'); renameSync(join(suiteDir, 'check.json.tmp'), join(suiteDir, 'check.json'));
  } catch {}
  return r;
}
async function suiteAutoUpdateRun(opts) {
  const dataDir  = opts.dataDir;
  const build    = opts.build || {};
  const base     = opts.base;
  const verifier = opts.verifier;
  const pubkey   = opts.pubkey;
  const node     = opts.node || process.execPath;
  const vTimeout = opts.verifyTimeoutMs || 15000;
  const suiteDir = join(dataDir, 'suite');
  const staging  = join(suiteDir, 'staging');
  const stTgz    = join(staging, 'bundle.tgz');
  const stSig    = join(staging, 'bundle.sig');
  const stReady  = join(staging, 'READY');
  const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
  {
    // 1. fetch the manifest
    let remote = null;
    try {
      const r = await fetch(base + '/suite-latest.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      if (r.ok) remote = await r.json();
    } catch {}
    if (!remote || typeof remote !== 'object') return { ok: false, reason: 'no-manifest' };
    // 2. newer than mine (sha differs AND date strictly newer)?
    if (!suiteIsNewer(remote, build)) return { ok: false, reason: 'not-newer' };
    const rsha = remote.sha;
    // 2b. [AUDIT be258b42 MEDIUM 2] Nothing to fetch if this exact release is already staged and waiting for the
    //     apply time, was marked bad by a failed install (quarantine-sha — never auto-applied again), or was
    //     refused for a reason it will give again within SUITE_KNOWN_BAD_MS. Checked BEFORE any download.
    const q = (() => { try { return readFileSync(join(suiteDir, 'quarantine-sha'), 'utf8').trim(); } catch { return ''; } })();
    if (q && q === rsha) return { ok: false, reason: 'quarantined', sha: rsha };
    const staged = readJson(stReady);
    if (staged && staged.sha === rsha && existsSync(stTgz) && existsSync(stSig)) return { ok: true, staged: true, already: true, reason: 'already-staged', sha: rsha };
    const last = readJson(join(suiteDir, 'check.json'));
    const nowMs0 = opts.now || Date.now();
    if (last && last.sha === rsha && SUITE_HARD_REFUSALS.includes(last.reason) && nowMs0 - Date.parse(last.at) < SUITE_KNOWN_BAD_MS) {
      return { ok: false, reason: last.reason, sha: rsha, skipped: 'known-bad' };
    }
    // 3. [AUDIT FIX #1 — SSRF] Pin BOTH downloads to the SAME origin the manifest was fetched from. A
    // controlled/MITM'd suite-latest.json must not be able to aim the relay's fetch at an arbitrary (e.g.
    // internal) host — that would be a probe primitive. `url`/`sig`, when present, must share scheme+host+port
    // with `base`; when absent they are constructed from `base`. Either mismatch → refuse, fetch nothing.
    let baseOrigin;
    try { baseOrigin = new URL(base).origin; } catch { return { ok: false, reason: 'bad-base' }; }
    const pinUrl = (v, fallbackPath) => {
      if (typeof v !== 'string' || !v) return base + fallbackPath;     // absent → build from the pinned base
      if (!/^https?:\/\//i.test(v)) return null;
      let o; try { o = new URL(v).origin; } catch { return null; }
      return o === baseOrigin ? v : null;                               // foreign origin → refuse
    };
    const tgzUrl = pinUrl(remote.url, '/suite-js-bundle.tgz');
    const sigUrl = pinUrl(remote.sig, '/suite-js-bundle.sig');   // [L3] the name publish-relay-bundle.sh uploads
    if (tgzUrl === null || sigUrl === null) return { ok: false, reason: 'url-origin-mismatch', sha: rsha };
    // 4. [AUDIT FIX #3 — update-DoS] download tgz + sig to staging/.tmp and VERIFY THERE; nothing is promoted
    // over a previously-good staged bundle until the NEW bytes pass signature + anti-rollback. A forged
    // newer-dated manifest with bad bytes therefore cannot wipe a good staged bundle. Downloads are size-capped
    // ([AUDIT FIX #2 — DoS]) so a lying/huge Content-Length or body cannot OOM the box.
    const tmp = join(staging, '.tmp');
    const cleanTmp = () => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} };
    cleanTmp();
    mkdirSync(tmp, { recursive: true });
    const maxTgz = opts.maxBundleBytes || SUITE_BUNDLE_MAX_BYTES;   // test hook; defaults used in production
    const maxSig = opts.maxSigBytes || SUITE_SIG_MAX_BYTES;
    const tmpTgz = join(tmp, 'bundle.tgz'), tmpSig = join(tmp, 'bundle.sig');
    // [AUDIT be258b42 MEDIUM 2] The few-hundred-byte signature FIRST: a release whose .sig is not up yet costs
    // one tiny request, not a full bundle download, every hour.
    try {
      const sr = await fetch(sigUrl, { cache: 'no-store', signal: AbortSignal.timeout(60000) });
      if (!sr.ok) { cleanTmp(); return { ok: false, reason: 'signature-missing', sha: rsha, error: 'HTTP ' + sr.status + ' for the signature' }; }
      const sigBuf = await suiteReadCapped(sr, maxSig, 'signature');
      const tr = await fetch(tgzUrl, { cache: 'no-store', signal: AbortSignal.timeout(900000) });
      if (!tr.ok) throw new Error('HTTP ' + tr.status + ' for the bundle');
      const tgzBuf = await suiteReadCapped(tr, maxTgz, 'bundle');
      if (tgzBuf.length < 512) throw new Error('bundle too small (' + tgzBuf.length + ' bytes)');
      writeFileSync(tmpTgz, tgzBuf); writeFileSync(tmpSig, sigBuf);
    } catch (e) {
      cleanTmp();
      const msg = String((e && e.message) || e);
      const reason = /\bcap\b|content-length/i.test(msg) ? 'too-large' : 'download-failed';
      return { ok: false, reason, error: msg, sha: rsha };
    }
    // 5. pre-verify the detached Ed25519 signature over the EXACT .tmp bytes, with the shared verifier + key. On
    //    success the verifier prints the build identity read from version.txt INSIDE those signed bytes.
    const vr = spawnSync(node, [verifier, tmpTgz, tmpSig, pubkey], { timeout: vTimeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (!vr || vr.status !== 0) { cleanTmp(); return { ok: false, reason: vr && vr.status === 7 ? 'not-a-suite-bundle' : 'bad-signature', status: vr && vr.status, sha: rsha }; }
    let signed = null;
    try { signed = JSON.parse(String(vr.stdout || '').trim()); } catch {}
    if (!signed || typeof signed.sha !== 'string' || typeof signed.date !== 'string') { cleanTmp(); return { ok: false, reason: 'bad-signature', error: 'verifier gave no identity', sha: rsha }; }
    // 6. [AUDIT be258b42 HIGH 2] Every ordering decision uses the SIGNED identity, never the manifest (which
    //    nobody signs): the signed sha must be the one the manifest named; the signed date must not be in the
    //    future (a bogus far-future date would otherwise become the floor and freeze every later update); and it
    //    must be strictly after MAX(my build date, a sane recorded installed date), compared by INSTANT.
    if (signed.sha !== remote.sha) { cleanTmp(); return { ok: false, reason: 'sha-mismatch', sha: rsha }; }
    const nowMs = opts.now || Date.now();
    if (!(Date.parse(signed.date) <= nowMs + SUITE_MAX_FUTURE_MS)) { cleanTmp(); return { ok: false, reason: 'future-date', sha: rsha }; }
    let floor = (build && build.date) || '';
    const st = readJson(join(suiteDir, 'state.json'));
    const inst = st && typeof st.installedDate === 'string' ? st.installedDate : '';
    // installedDate only ever comes from a signed date that was within a day of the clock when it was installed;
    // one that is now beyond that means this computer's clock went BACK. Refuse until it is right rather than
    // drop the floor (dropping it would let an older bundle in — audit f4129a25 LOW 2).
    if (inst && !(Date.parse(inst) <= nowMs + SUITE_MAX_FUTURE_MS)) { cleanTmp(); return { ok: false, reason: 'clock-looks-wrong', sha: rsha }; }
    if (inst && suiteDateAfter(inst, floor)) floor = inst;
    if (!suiteDateAfter(signed.date, floor)) { cleanTmp(); return { ok: false, reason: 'anti-rollback', sha: rsha }; }
    // 7. PROMOTE the verified .tmp bytes and write READY (does NOT apply — the shell reads this at the chosen
    //    time). Only now is a pre-existing good bundle replaced; READY is cleared first so it never points at a
    //    mix, then rewritten atomically. sha/date are the SIGNED ones; `version` is only a display label.
    try { rmSync(stReady, { force: true }); } catch {}
    renameSync(tmpTgz, stTgz); renameSync(tmpSig, stSig);
    cleanTmp();
    const ready = { version: String(remote.version || signed.sha), sha: signed.sha, date: signed.date };
    const tmpReady = stReady + '.tmp';
    writeFileSync(tmpReady, JSON.stringify(ready) + '\n'); renameSync(tmpReady, stReady);
    return { ok: true, staged: true, ready, sha: signed.sha };
  }
}
// SUITE-AUTOUPDATE-END
// The module-level defaults handed to suiteAutoUpdate from the real call sites (the test passes its own opts).
// The verifier + key are read from the read-only PAYLOAD_DIR when running as an override, else from this tree.
function suiteAutoUpdateDefaults() {
  const payload = PAYLOAD_DIR || ROOT;
  return {
    packaged: PACKAGED, settings: SETTINGS, dataDir: DATA_DIR, build: BUILD, base: suiteUpdateBase(),
    verifier: join(payload, 'scripts', 'verify-suite-bundle.mjs'),
    pubkey: process.env.RELEASE_PUBKEY_PATH || join(payload, 'relay-app', 'release-pubkey.pem'),
  };
}
// SUITE AUTO-UPDATE STATUS for the control panel (GET /update `suite`). Everything the panel needs to say
// truthfully what will happen and what did (audit be258b42 H1/H3/M7/L1):
//   enabled  — the switch AS THE SHELL SEES IT (setting AND marker; the shell removes the marker after a failure)
//   at       — the CURRENT setting (L1: not a time saved at the last install), windowEnd — at + 2 h
//   running  — 'update' when this relay runs a downloaded override (cwd ≠ PAYLOAD_DIR), else 'shipped';
//              runningVersion/shippedVersion — short shas of each
//   installed*/lastApplied/lastOutcome/lastReason/autoOff — what the shell recorded in suite/state.json
//   staged   — the verified bundle waiting for the window;  check — the relay's last check (suite/check.json)
function suiteUpdateStatus() {
  const suiteDir = join(DATA_DIR, 'suite');
  const rj = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) || null; } catch { return null; } };
  const st = rj(join(suiteDir, 'state.json')) || {};
  const ready = rj(join(suiteDir, 'staging', 'READY'));
  const check = rj(join(suiteDir, 'check.json'));
  const at = SETTINGS.autoUpdateAt || '03:00';
  const [h, m] = at.split(':').map(Number);
  const endMin = ((h * 60 + m) + 120) % 1440;
  const windowEnd = String(Math.floor(endMin / 60)).padStart(2, '0') + ':' + String(endMin % 60).padStart(2, '0');
  const np = (x) => normalize(x).replace(/[\\/]+$/, '');
  const runningUpdate = !!PAYLOAD_DIR && np(PAYLOAD_DIR) !== np(ROOT);
  let shippedVersion = BUILD.short;
  if (runningUpdate) { try { shippedVersion = readFileSync(join(PAYLOAD_DIR, 'version.txt'), 'utf8').split('\n')[0].trim().slice(0, 7); } catch { shippedVersion = ''; } }
  return {
    enabled: SETTINGS.autoUpdate === true && suiteMarkerOn(),
    at, windowEnd,
    running: runningUpdate ? 'update' : 'shipped', runningVersion: BUILD.short, shippedVersion,
    installedVersion: st.installedVersion || st.installedSha || '', installedDate: st.installedDate || '',
    lastApplied: st.lastApplied || '', lastOutcome: st.lastOutcome || '', lastReason: st.lastReason || '', autoOff: st.autoOff === true,
    // true only when the shell's rollback wrote quarantine-sha (the release is skipped from now on); an older shell writes no field
    quarantined: st.quarantined === true,
    restoreFailed: typeof st.restoreFailed === 'string' ? st.restoreFailed : '',   // audit 5ad96e13: a rollback that could not put the data back
    recovered: (() => { try { return readFileSync(join(suiteDir, 'recovered.txt'), 'utf8').trim(); } catch { return ''; } })(),   // audit a1cc6eff L2: a restore a crash interrupted was repaired at start-up
    staged: ready && typeof ready === 'object' ? { version: ready.version || '', sha: ready.sha || '', date: ready.date || '' } : null,
    // the shell holds a staged update back while a restore waits for the relay's next boot (storage fixes audit L-c)
    heldByRestore: !!ready && existsSync(join(DATA_DIR, '.restore-pending')),
    check: check && typeof check === 'object' ? { at: check.at || '', ok: !!check.ok, reason: check.reason || '' } : null,
    // [audit M6] the quick-tunnel address before the last update vs now (a quick tunnel cannot keep its address
    // across a relay restart); the panel says when it changed.
    addressChanged: (st.addressBefore && CF_URL && st.addressBefore !== CF_URL) ? { from: st.addressBefore, to: CF_URL } : null,
  };
}
// The operator says the Attention line has been dealt with (audit a1cc6eff L4): drop restoreFailed from the shell's
// state.json, the start-up recovery note, and the KEEP pins on backups, so normal pruning resumes. This is the ONLY
// thing that clears them — the shell carries restoreFailed over on every later write.
function suiteAttentionDone() {
  const suiteDir = join(DATA_DIR, 'suite');
  try {
    const f = join(suiteDir, 'state.json');
    const st = JSON.parse(readFileSync(f, 'utf8'));
    if (st && st.restoreFailed) { delete st.restoreFailed; writeFileSync(f + '.ack', JSON.stringify(st) + '\n'); renameSync(f + '.ack', f); }
  } catch {}
  try { rmSync(join(suiteDir, 'recovered.txt'), { force: true }); } catch {}
  try { for (const d of readdirSync(join(suiteDir, 'db-backup'))) { try { rmSync(join(suiteDir, 'db-backup', d, 'KEEP'), { force: true }); } catch {} } } catch {}
}
// Hourly check (mirrors the relayAutoUpdate setInterval precedent above) + fire on enable (POST /settings).
setInterval(() => { if (PACKAGED && SETTINGS.autoUpdate) suiteAutoUpdate('periodic check', suiteAutoUpdateDefaults()).catch(() => {}); }, 3600 * 1000);

// The absolute address to send a member to. SETTINGS.appUrl is what the operator has TOLD this box it is
// reachable at (behind a tunnel the Host header can be anything); fall back to the host the asker used.
//
// A LOOPBACK ASKER GETS THE ADDRESS THIS BOX OPENED FOR ITSELF. The Suite's own window reaches the relay at
// 127.0.0.1, so the Host header there names an address that works on no other machine — and until 2026-09-21
// that is what the panel printed under "Give people this", tunnel or no tunnel (measured: the quick tunnel
// up, /relay-app/apk-status still said http://127.0.0.1:<port>/install, and the QR encoded the same). The
// tunnel this box opened (CF_URL) or the Tailscale Funnel the panel last saw is the address a member can
// actually reach, so those win over a loopback Host. A LAN Host is left alone on purpose: a phone that
// reached /install over the hall wifi is exactly the member this feature exists for, and sending it round
// through a tunnel would spend the mobile data the card promises to save.
function installBase(req) {
  const conf = String(SETTINGS.appUrl || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(conf)) return conf;
  const host = String((req && req.headers && req.headers.host) || '').split(',')[0].trim();
  if (!host) return '';
  const m6 = host.match(/^\[([^\]]*)\]/);   // "[::1]:8787" → "::1"; a bare "::1" (two colons or more) carries no port
  const hn = (m6 ? m6[1] : host.split(':').length > 2 ? host : host.replace(/:\d+$/, '')).toLowerCase();
  if (hn === 'localhost' || hn === '::1' || hn === '0.0.0.0' || /^127\./.test(hn)) {
    if (CF_URL) return CF_URL;
    if (_tsCache && _tsCache.funnelOn && _tsCache.publicUrl) return _tsCache.publicUrl;
  }
  const fwd = String((req && req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  const proto = fwd || ((req && req.socket && req.socket.encrypted) ? 'https' : 'http');
  return proto + '://' + host;
}

// A QR of a string, as SVG. Loaded lazily and never fatally: a relay that cannot find the module still
// serves its install page, just without the code on it. qrcode-generator is a declared runtime dependency
// (the same tier as ws and nostr-tools), so this is belt-and-braces, not an expected path.
// Memoised, because /install and /apks/qr.svg are UNAUTHENTICATED and a church may point a hall full of
// phones at them within a minute of each other. A box answers from at most a handful of addresses, so the
// cache is a few entries; the cap is there so a flood of forged Host headers cannot grow it without bound.
let _qrGen = null, _qrTried = false;
const _qrCache = new Map();
async function qrSvgTag(text) {
  const key = String(text || '');
  if (_qrCache.has(key)) return _qrCache.get(key);
  if (!_qrTried) { _qrTried = true; try { _qrGen = (await import('qrcode-generator')).default; } catch { _qrGen = null; } }
  if (!_qrGen) return '';
  let out = '';
  try { const q = _qrGen(0, 'M'); q.addData(key); q.make(); out = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch { out = ''; }
  if (_qrCache.size > 64) _qrCache.clear();
  _qrCache.set(key, out);
  return out;
}

// ── THE PAGE A CHURCH SHARES ─────────────────────────────────────────────────────────────────────────────
// Served at /install (and /apks) with NO admin token: members are not operators, and the point of the whole
// feature is that a church can put this link or its QR in front of anyone.
//
// NOT TO BE CONFUSED WITH apks.html, which is a DIFFERENT page and is not this one. That file is generated
// by scripts/build-apk-index.sh from the *.apk files in a DEV BOX's repo root, and .gitignore:24 excludes it
// as "internal dev-box APK index — not for public deploy". A relay is deployed from `git archive`, so
// apks.html has never existed on one and a member sent to it gets a 404. This page is rendered from what the
// box actually holds in relay/apks/ and therefore exists wherever the APKs do.
//
// IT SAYS HOW OLD THE FILE IS. That is the member-facing half of the staleness requirement, and it is
// answered from local facts only — no outbound request per visitor, so this page cannot be used to make the
// box hammer its origin, and it still works with the update source unreachable or gone.
//
// NO INLINE SCRIPT AND NO on*= HANDLERS. The strict CSP this gateway serves is script-src 'self', so an
// inline handler here would be silently dead. Everything on the page is markup: <details> does the
// disclosure, <a href> does the download.
const INSTALL_ESC = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const INSTALL_MB = (b) => (b >= 1048576 ? (b / 1048576).toFixed(0) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
function installAgeLine(ageDays) {
  if (ageDays <= 0) return 'Added to this box today.';
  if (ageDays === 1) return 'Added to this box yesterday.';
  return 'Added to this box ' + ageDays + ' days ago.';
}
function installPageHtml({ held, base, qr, ios = false, android = false }) {
  const url = (base || '') + '/install';
  // ONE OBVIOUS DOWNLOAD. Members kept installing the steward build because the two cards looked equal, so
  // when the member app is here the steward card goes behind a closed <details> below the steps. A box
  // holding ONLY the steward build shows it as a normal card — hiding it would leave nothing to download.
  const present = held.filter((h) => h.present);
  // The finance app is a helper tool too (a treasurer's, not a member's), so it is tucked the same way.
  const HELPER_APKS = ['trinityone-steward.apk', 'trinityone-finance.apk'];
  const tuckHelpers = present.some((h) => h.name === 'trinityone.apk');
  const card = (h, quiet) => {
    const ageDays = Math.max(0, Math.floor((Date.now() - h.at) / APK_DAY));
    // Describe the consequence, do not nag and do not prescribe. A member cannot fix this; the sentence
    // exists so they can ask the person who can, rather than installing something old without knowing.
    const old = ageDays >= 30
      ? '<p class="warn">This copy is over a month old. It will still work — but whoever looks after this machine can refresh it so you get the newest version.</p>'
      : '';
    const ver = h.versionName ? 'Version ' + INSTALL_ESC(h.versionName) + (h.versionCode ? ' (build ' + h.versionCode + ')' : '') : 'Version not recorded — this copy was put here by hand rather than fetched.';
    const sha = h.sha256
      ? '<details class="sha"><summary>Check the file is the real one</summary><p>After downloading, run <code>sha256sum ' + INSTALL_ESC(h.name) + '</code> on a computer. It must print exactly this:</p><div class="hash">' + INSTALL_ESC(h.sha256) + '</div></details>'
      : '';
    return '<section class="card">'
      + '<h2>' + INSTALL_ESC(APK_TITLES[h.name] || h.name) + '</h2>'
      + '<p class="blurb">' + INSTALL_ESC(APK_BLURBS[h.name] || '') + '</p>'
      + '<p class="facts">' + ver + ' · ' + INSTALL_MB(h.bytes) + (h.builtOn ? ' · built ' + INSTALL_ESC(h.builtOn) : '') + '<br>' + installAgeLine(ageDays) + '</p>'
      + old
      + '<a class="dl' + (quiet ? ' quiet' : '') + '" href="/' + INSTALL_ESC(h.name) + '">Download and install</a>'
      + sha
      + '</section>';
  };
  const cards = present.filter((h) => !(tuckHelpers && HELPER_APKS.includes(h.name))).map((h) => card(h, false)).join('\n');
  const tucked = tuckHelpers ? HELPER_APKS.map((n) => present.find((h) => h.name === n)).filter(Boolean) : [];
  const empty = '<section class="card"><h2>Nothing to install yet</h2><p class="blurb">This machine is not holding a copy of the app right now. Whoever looks after it can add one from the relay control panel — “Let members install the app from this box”.</p></section>';
  const E = INSTALL_ESC;
  // The three iPhone steps. On an iPhone they ARE the page; everywhere else they sit behind a closed chevron.
  // THE 12 WORDS COME BEFORE THE CHURCH. On first open the app's setup asks the member to "Back up your 12
  // words" (app/identity.jsx), and a skip there is easy; the words are the only way back into the account,
  // so the page says so first and marks the step. Afterwards they live under Recovery phrase in the app.
  const backupStep = '<li class="key"><b>Open TrinityOne and write down your 12 words.</b> Keep them somewhere safe — they are the only way back into your account.</li>';
  const iphoneSteps = '<ol class="isteps">'
    + '<li>Get <b>TestFlight</b> from the App Store.<br><a class="dl quiet" href="' + E(IOS_TESTFLIGHT.testflight) + '">Get TestFlight</a></li>'
    + '<li>Tap <b>Get TrinityOne</b>, then tap <b>Install</b> in TestFlight.<br><a class="dl" href="' + E(IOS_TESTFLIGHT.member) + '">Get TrinityOne</a></li>'
    + backupStep
    + '<li>Then scan your church’s joining code.</li>'
    + '</ol>'
    + '<p class="note">TestFlight copies stop working after 90 days. When a newer version is ready, TestFlight offers it as an update.</p>';
  const stewardIphone = '<div class="inner"><p class="blurb">' + (ios ? '' : 'On iPhone: ') + 'TrinityOne Steward comes through TestFlight too.</p>'
    + '<a class="dl quiet" href="' + E(IOS_TESTFLIGHT.steward) + '">Get TrinityOne Steward' + (ios ? '' : ' for iPhone') + '</a></div>';
  const androidSteps = '<ol class="steps">'
    + '<li>Tap <b>Download and install</b> above.</li>'
    + '<li>Android will ask whether to allow installing apps from your browser. Say yes — it only applies to this one file.</li>'
    + '<li>Open the downloaded file and tap <b>Install</b>.</li>'
    + backupStep
    + '<li>Then scan your church’s join code or open its invite link.</li>'
    + '</ol>';
  const fold = (cls, title, inside) => '<details class="fold ' + cls + '"><summary>' + title + '</summary>' + inside + '</details>';
  // On an iPhone every .apk is behind the "Android phones" chevron, so the leaders chevron holds only the
  // steward's TestFlight link. Elsewhere it holds the tucked steward .apk (if any) and that link.
  // An Android visitor is not shown the steward's iPhone link (owner, 2026-11-18): no iPhone content on Android.
  const leadersBody = (!ios ? tucked.map((h) => card(h, true)).join('\n') : '') + (android ? '' : stewardIphone);
  const leaders = leadersBody ? fold('leaders', 'For church leaders', leadersBody) : '';
  const main = ios
    ? '<section class="card"><h2>TrinityOne for iPhone</h2><p class="blurb">' + E(APK_BLURBS['trinityone.apk']) + '</p>' + iphoneSteps + '</section>'
      + leaders
      + (present.length ? fold('android', 'Android phones', present.map((h) => card(h, HELPER_APKS.includes(h.name))).join('\n') + androidSteps) : '')
    // An Android phone gets no iPhone section at all. Anyone else (a desktop, or an iPad reporting a Mac
    // User-Agent) gets it closed, ABOVE the leaders chevron.
    : (cards || empty) + androidSteps
      + (android ? '' : fold('iphone', 'iPhone or iPad', '<div class="inner">' + iphoneSteps + '</div>'))
      + leaders;
  const lede = ios
    ? 'During the pilot, the iPhone app comes through Apple’s TestFlight app. You will need an internet connection to install it.'
    // iPadOS Safari sends a Mac User-Agent, so an iPad gets THIS page: the wifi-only promise is scoped to
    // Android, and an iPad is pointed at the chevron that is for it.
    : 'Android phones: these files come straight from your church’s own machine — no app store and no mobile data needed.'
      + (android ? '' : ' On an iPhone or iPad? See “iPhone or iPad” below.');
  return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
    + '<title>Install TrinityOne</title><style>'
    + ':root{--ink:#221C16;--ink2:#6B6052;--ink3:#A89E8E;--surface:#FFFDF8;--line:rgba(34,28,22,.12);--clay:#C25A38;--clay-deep:#9C4327;--gold:#C8962E}'
    + '*{box-sizing:border-box}'
    + 'body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:radial-gradient(120% 80% at 50% 0%,#F7EFDF,#E4DBC9);min-height:100vh;padding:26px 16px 56px;line-height:1.5}'
    + '.wrap{max-width:620px;margin:0 auto}'
    + 'h1{font-size:25px;margin:0 0 4px;letter-spacing:-.4px}'
    + '.lede{color:var(--ink2);margin:0 0 20px;font-size:14.5px}'
    + '.card{background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:18px;margin:0 0 14px;box-shadow:0 8px 20px rgba(34,28,16,.06)}'
    + '.card h2{font-size:17.5px;margin:0 0 6px}'
    + '.blurb{margin:0 0 10px;font-size:14px;color:var(--ink2)}'
    + '.facts{margin:0 0 12px;font-size:12.5px;color:var(--ink3);font-weight:600}'
    + '.warn{margin:0 0 12px;font-size:13px;color:var(--clay-deep);background:rgba(194,90,56,.09);border:1px solid rgba(194,90,56,.22);border-radius:12px;padding:10px 12px}'
    + '.dl{display:inline-block;background:var(--clay);color:#fff;font-weight:700;font-size:15px;padding:11px 20px;border-radius:999px;text-decoration:none}'
    + '.dl.quiet{background:transparent;color:var(--clay-deep);border:1.5px solid var(--clay);padding:9.5px 18.5px}'
    + '.fold{background:var(--surface);border:1px solid var(--line);border-radius:18px;margin:0 0 14px}'
    + '.fold>summary{list-style:none;cursor:pointer;padding:14px 18px;font-size:14.5px;font-weight:600;color:var(--ink2);display:flex;align-items:center;justify-content:space-between;gap:12px}'
    + '.fold>summary::-webkit-details-marker{display:none}'
    + '.fold>summary::after{content:"";flex:none;width:8px;height:8px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);margin:-4px 4px 0 0;transition:transform .15s}'
    + '.fold[open]>summary::after{transform:rotate(-135deg);margin-top:4px}'
    + '.fold>.card{background:none;border:0;border-radius:0;box-shadow:none;margin:0;padding:0 18px 18px}'
    + '.fold>.card+.card,.fold>.card+.inner{border-top:1px solid var(--line);padding-top:16px}'
    + '.fold>.inner{padding:0 18px 18px}.fold>.steps{background:none;border:0;margin:0;padding:0 18px 18px 34px}'
    + '.isteps{margin:6px 0 10px;padding-left:20px;font-size:14.5px}.isteps li{margin-bottom:14px}.isteps .dl{margin-top:8px}'
    + '.note{margin:0;font-size:12.5px;color:var(--ink3)}'
    + 'li.key{background:rgba(200,150,46,.14);border:1px solid rgba(200,150,46,.45);border-radius:10px;padding:8px 10px;color:var(--ink)}'
    + '@media (prefers-reduced-motion:reduce){.fold>summary::after{transition:none}}'
    + '.sha{margin-top:12px;font-size:12.5px;color:var(--ink2)}'
    + '.sha summary{cursor:pointer;color:var(--clay);font-weight:700}'
    + '.sha p{margin:8px 0 6px}'
    + '.hash{font-family:ui-monospace,monospace;font-size:11px;word-break:break-all;background:rgba(34,28,22,.05);border:1px solid var(--line);border-radius:8px;padding:8px;user-select:all}'
    + '.steps{background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:18px 18px 18px 34px;margin:0 0 14px;font-size:14px;color:var(--ink2)}'
    + '.steps li{margin-bottom:7px}'
    + '.share{background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:18px;text-align:center}'
    + '.share h2{font-size:16px;margin:0 0 8px}'
    + '.share svg{width:180px;height:180px;background:#fff;border-radius:12px;padding:8px}'
    + '.share .u{font-family:ui-monospace,monospace;font-size:12.5px;word-break:break-all;color:var(--ink2);margin-top:10px;user-select:all}'
    + 'footer{text-align:center;color:var(--ink3);font-size:12px;margin-top:22px}'
    + '@media (prefers-color-scheme:dark){body{background:#17130F;color:#F1EADD}'
    + '.card,.steps,.share,.fold{background:#221C16;border-color:rgba(255,255,255,.1)}'
    + '.fold>.card+.card,.fold>.card+.inner{border-color:rgba(255,255,255,.1)}.fold>.steps{background:none}.note{color:#8E8474}'
    + 'li.key{color:#F1EADD;background:rgba(200,150,46,.16)}'
    + '.fold>summary{color:#BDB2A2}.dl.quiet{color:#E7906F;border-color:#E7906F}'
    + '.blurb,.steps,.share .u{color:#BDB2A2}.facts{color:#8E8474}.hash{background:rgba(255,255,255,.05);border-color:rgba(255,255,255,.1)}}'
    + '</style></head><body><div class="wrap">'
    + '<h1>Install TrinityOne</h1>'
    + '<p class="lede">' + lede + '</p>'
    + main
    + '<div class="share"><h2>Pass this on</h2>'
    + (qr ? '<div role="img" aria-label="QR code linking to this install page">' + qr + '</div>' : '')
    + '<div class="u">' + INSTALL_ESC(url) + '</div></div>'
    + '<footer>Served by your church’s own TrinityOne box.</footer>'
    + '</div></body></html>\n';
}
const UPDATE_FLAG = join(DATA_DIR,'.update-request');   // the relay can only write under relay/; a root path-unit watches this and runs the update
// FEDERATION Phase 5 Tier 2 — self-hosted media (Blossom-style content-addressed blobs). A church stores its
// OWN audio/video here (no YouTube), addressed by its SHA-256. Upload is church/steward-signed (kind 24242);
// download is member-gated (NIP-98 kind 27235). Blobs live under relay/ (the one dir the relay may write).
const BLOB_DIR = join(DATA_DIR,'blobs');
try { mkdirSync(BLOB_DIR, { recursive: true }); } catch {}
const MAX_BLOB = parseInt(process.env.RELAY_MAX_BLOB, 10) || 200 * 1024 * 1024;   // 200 MB/blob cap (sermons: audio small, video low-bitrate)
const MAX_IMPORT = parseInt(process.env.RELAY_MAX_IMPORT, 10) || 256 * 1024 * 1024;   // restore/clone: cap the events JSONL body (blobs come separately via PUT /blob)
const _blobRe = /^[0-9a-f]{64}$/;
function _blobOwner(sha) { try { return readFileSync(join(BLOB_DIR, sha + '.church'), 'utf8').trim(); } catch { return ''; } }
// R-4: multi-owner reference counting. A blob may be uploaded by several churches (same unencrypted file).
// The `.owners` sidecar holds a JSON array of church pubkeys. `.church` is kept as the FIRST/primary owner
// for backwards compatibility (boot scan, sync, accounting). _blobOwners returns the full set.
function _blobOwners(sha) {
  try { const raw = readFileSync(join(BLOB_DIR, sha + '.owners'), 'utf8'); const arr = JSON.parse(raw); if (Array.isArray(arr)) return new Set(arr); } catch {}
  // fallback: no .owners file yet (pre-R-4 blobs) — derive from .church
  const primary = _blobOwner(sha); return primary ? new Set([primary]) : new Set();
}
// WHEN EACH CHURCH GOT ITS HOLD ON A FILE: `<sha>.since` = {cp: ms}, mirrored in _blobSince. A deletion wins only
// over a hold OLDER than it, and a hold wins over an older deletion — on every relay, because /sync-media carries
// both times. Without it a deletion record lived for ever: a church that removed a sermon by mistake and uploaded
// it again had the new copy erased by the next sync with a partner that still held the old deletion (audit of
// d6a85e9, 2026-09-30, finding 1). Times are the relay clocks'; a hold with no recorded time counts as 0, so a
// file from before this change behaves exactly as it did.
const _blobSince = new Map();   // cp + ':' + sha -> ms
function _readSince(sha) { try { const o = JSON.parse(readFileSync(join(BLOB_DIR, sha + '.since'), 'utf8')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
function _sinceOf(sha, cp) { return _blobSince.get(cp + ':' + sha) || 0; }
function _addBlobOwner(sha, cp, at = Date.now()) {
  const owners = _blobOwners(sha); owners.add(cp);
  writeFileSync(join(BLOB_DIR, sha + '.owners'), JSON.stringify([...owners]));
  const since = _readSince(sha); since[cp] = Math.max(since[cp] || 0, at || 0);
  try { writeFileSync(join(BLOB_DIR, sha + '.since'), JSON.stringify(since)); } catch {}
  _blobSince.set(cp + ':' + sha, since[cp]);
}
function _removeBlobOwner(sha, cp) {
  const owners = _blobOwners(sha); owners.delete(cp);
  _blobSince.delete(cp + ':' + sha);
  const since = _readSince(sha); if (cp in since) { delete since[cp]; try { if (owners.size) writeFileSync(join(BLOB_DIR, sha + '.since'), JSON.stringify(since)); } catch {} }
  if (!owners.size) { try { unlinkSync(join(BLOB_DIR, sha + '.since')); } catch {} }
  if (owners.size) {
    writeFileSync(join(BLOB_DIR, sha + '.owners'), JSON.stringify([...owners]));
    // update .church primary if the removed church was the primary
    const primary = _blobOwner(sha);
    if (primary === cp) writeFileSync(join(BLOB_DIR, sha + '.church'), [...owners][0]);
  } else {
    try { unlinkSync(join(BLOB_DIR, sha + '.owners')); } catch {}
  }
  return owners.size;
}
// Operator storage controls (public/shared relays): a relay operator can DISABLE media hosting entirely, or
// cap total / per-church media bytes, so many churches sharing one node can't exhaust its disk. (Docs/events
// are already bounded by MEMBER_DOC_CAP + ephemeral retention; this is the equivalent for blobs.)
const MEDIA_OFF = /^(1|true|yes|on)$/i.test(process.env.RELAY_MEDIA_OFF || '');   // relay stays a relay, refuses all /blob uploads
const MEDIA_CAP = parseInt(process.env.RELAY_MEDIA_CAP, 10) || 0;                 // global media byte cap (0 = unlimited)
const CHURCH_MEDIA_CAP = parseInt(process.env.RELAY_CHURCH_MEDIA_CAP, 10) || 0;   // per-church media byte cap (0 = unlimited)
const _mediaBytesByChurch = new Map(); let _mediaBytesTotal = 0;   // usage, scanned from disk at boot + updated on upload
// P7b: in-memory blob index (church -> Map<sha,size>), so /sync-media + /replication-status don't do a
// readdir + readFileSync(.church) + statSync per blob on every request. Built by the same boot scan below,
// then kept live on upload + media-sync pull (blobs are never pruned, so the index only grows). _indexBlob()
// records one blob everywhere; call it whenever a blob lands on disk with a known owner.
const _blobsByChurch = new Map();   // cp -> Map<sha, size>
function _indexBlob(cp, sha, size) { if (!cp) return; let m = _blobsByChurch.get(cp); if (!m) { m = new Map(); _blobsByChurch.set(cp, m); } m.set(sha, size); }
// PER-CHURCH USAGE IS EVERY BLOB THAT CHURCH OWNS, at full size — a co-owner is billed and listed exactly
// like the church that uploaded first. Audit 2026-09-30 findings 8 and 9: a dedup upload was neither billed nor
// indexed, so the co-owner's file was missing from /export-media, /sync-media and the purge count, and a
// dedup-then-delete subtracted bytes that had never been added (zeroing the church's usage under its cap).
// _billBlob / _unbillBlob key on the index, so a church is charged once per sha and refunded only what it paid.
function _billBlob(cp, sha, size) { if (!cp) return; const m = _blobsByChurch.get(cp); if (m && m.has(sha)) return; _mediaBytesByChurch.set(cp, (_mediaBytesByChurch.get(cp) || 0) + size); _indexBlob(cp, sha, size); }
function _unbillBlob(cp, sha) { const m = _blobsByChurch.get(cp); if (!m || !m.has(sha)) return; const sz = m.get(sha); m.delete(sha); _mediaBytesByChurch.set(cp, Math.max(0, (_mediaBytesByChurch.get(cp) || 0) - sz)); }
// Release ONE church's hold on a blob: the only way a blob leaves this relay. The file, its sidecars and the
// relay-wide byte count go only when no church still owns it. Callers: DELETE /blob, the partner-sync delete
// pass, and the church purge — all three used to unlink on their own terms, and two of them destroyed a
// co-owning church's media (audit 2026-09-30 findings 2 and 3). The caller decides whether to tombstone.
function _releaseBlob(sha, cp) {
  _unbillBlob(cp, sha);
  const file = join(BLOB_DIR, sha); let sz = 0; try { sz = statSync(file).size; } catch {}
  const remaining = _removeBlobOwner(sha, cp);
  if (remaining) return { remaining, freed: 0 };
  try { unlinkSync(file); } catch {} try { unlinkSync(file + '.church'); } catch {} try { unlinkSync(file + '.type'); } catch {}
  if (sz) _mediaBytesTotal = Math.max(0, _mediaBytesTotal - sz);
  return { remaining: 0, freed: sz };
}
function _churchBlobList(cp) { const m = _blobsByChurch.get(cp); if (!m) return []; const out = []; for (const [sha, size] of m) out.push({ sha, size }); return out; }
// A CHURCH'S DELETION IS RECORDED PER CHURCH: `<sha>.deleted.<cp>`. The older marker, `<sha>.deleted` holding one
// church's key, is one per FILE — so when two churches shared a file and one deleted it, no marker could be written
// (the other church still owned it), and the deleting church's partner relays kept serving it to its members.
// Audit of 19e8e10, 2026-09-30. The old marker is still written when the last owner goes and still READ, as that
// church's marker, so a relay's existing markers keep working and a downgrade loses nothing.
// Readers: _churchDeletedBlobs (the /sync-media `deleted` list), _deletedAt (the sync pull's skip and the sync
// delete pass). Writers: DELETE /blob, the sync delete pass. Cleared (_clearDeleted): PUT /blob by that church, and a sync that takes a NEWER hold from a peer.
// Each marker holds WHEN the church deleted it ({cp, at}); see _blobSince. A marker written before times existed
// (plain cp text, or the legacy per-file `<sha>.deleted`) reads as at = 0.
function _markDeleted(sha, cp, at = Date.now()) {
  if (!cp) return; const prev = _deletedAt(sha, cp); if (prev >= (at || 0)) return;
  try { writeFileSync(join(BLOB_DIR, sha + '.deleted.' + cp), JSON.stringify({ cp, at: at || 0 })); } catch {}
}
function _clearDeleted(sha, cp) {
  try { unlinkSync(join(BLOB_DIR, sha + '.deleted.' + cp)); } catch {}
  try { if (readFileSync(join(BLOB_DIR, sha + '.deleted'), 'utf8').trim() === cp) unlinkSync(join(BLOB_DIR, sha + '.deleted')); } catch {}
}
function _markerAt(txt) { try { const o = JSON.parse(txt); if (o && typeof o === 'object') return +o.at || 0; } catch {} return 0; }
// -1 = this church has no deletion recorded here; otherwise when it deleted (0 = before times were kept).
function _deletedAt(sha, cp) {
  try { return _markerAt(readFileSync(join(BLOB_DIR, sha + '.deleted.' + cp), 'utf8')); } catch {}
  try { if (readFileSync(join(BLOB_DIR, sha + '.deleted'), 'utf8').trim() === cp) return 0; } catch {}
  return -1;
}
function _churchDeletedBlobs(cp) {   // -> [{ sha, at }]
  const out = new Map(); const tail = '.deleted.' + cp;
  try { for (const f of readdirSync(BLOB_DIR)) {
    if (f.endsWith(tail)) { const sha = f.slice(0, -tail.length); let at = 0; try { at = _markerAt(readFileSync(join(BLOB_DIR, f), 'utf8')); } catch {} out.set(sha, Math.max(out.get(sha) ?? 0, at)); continue; }
    if (!f.endsWith('.deleted')) continue;
    try { if (readFileSync(join(BLOB_DIR, f), 'utf8').trim() === cp) { const sha = f.slice(0, -8); if (!out.has(sha)) out.set(sha, 0); } } catch {}
  } } catch {}
  return [...out].map(([sha, at]) => ({ sha, at }));
}
// P7: tally media usage AFTER the relay starts listening (was a synchronous statSync-per-blob walk blocking boot
// on a media-heavy box). SET the totals from the disk scan (authoritative) rather than accumulate, so any upload
// that lands during the brief window isn't double-counted — the scan already sees it on disk.
setTimeout(() => { try { let total = 0; const by = new Map(); const idx = new Map(); for (const f of readdirSync(BLOB_DIR)) { if (f.endsWith('.tmp')) { try { unlinkSync(join(BLOB_DIR, f)); } catch {} continue; }   /* orphaned upload/replication temp: at boot none is in flight, so any *.tmp is dead — sweep it */ if (!/^[0-9a-f]{64}$/.test(f)) continue; let sz; try { sz = statSync(join(BLOB_DIR, f)).size; } catch { continue; } total += sz; const _since = _readSince(f); for (const o of _blobOwners(f)) { if (_since[o]) _blobSince.set(o + ':' + f, _since[o]); by.set(o, (by.get(o) || 0) + sz); let m = idx.get(o); if (!m) { m = new Map(); idx.set(o, m); } m.set(f, sz); } }   /* every owner, not just the .church primary — see _billBlob */ _mediaBytesTotal = total; _mediaBytesByChurch.clear(); for (const [k, v] of by) _mediaBytesByChurch.set(k, v); _blobsByChurch.clear(); for (const [k, v] of idx) _blobsByChurch.set(k, v); } catch {} }, 0);
// Streaming base64 for the native (CapacitorHttp) blob path — encode/decode in aligned chunks so a big blob never
// sits fully in RAM (a 200 MB video buffered + base64'd would cost ~450 MB). Each whole 3-byte group → 4 b64 chars
// independently, so concatenating the chunks equals base64(file); only the final partial group is padded. Decode
// strips whitespace and aligns to 4 chars. base64 length of N bytes = ceil(N/3)*4.
class B64Encode extends Transform {
  constructor() { super(); this._rem = null; }
  _transform(chunk, _e, cb) { const buf = this._rem ? Buffer.concat([this._rem, chunk]) : chunk; const usable = buf.length - (buf.length % 3); if (usable > 0) this.push(buf.subarray(0, usable).toString('base64')); this._rem = usable < buf.length ? Buffer.from(buf.subarray(usable)) : null; cb(); }
  _flush(cb) { if (this._rem && this._rem.length) this.push(this._rem.toString('base64')); cb(); }
}
class B64Decode extends Transform {
  constructor() { super(); this._rem = ''; }
  _transform(chunk, _e, cb) { const s = this._rem + chunk.toString('latin1').replace(/\s+/g, ''); const usable = s.length - (s.length % 4); if (usable > 0) this.push(Buffer.from(s.slice(0, usable), 'base64')); this._rem = s.slice(usable); cb(); }
  _flush(cb) { if (this._rem) this.push(Buffer.from(this._rem, 'base64')); cb(); }
}
// blob auth: a signed, time-bounded kind-24242 event by the CHURCH key, or a steward of a named church.
// action defaults to 'upload'; pass 'delete' for the DELETE route (same signer classes).
function _blobUploader(req, action) {
  const m = /^Nostr\s+(.+)$/i.exec(req.headers['authorization'] || ''); if (!m) return null;
  let ev; try { ev = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')); } catch { return null; }
  if (!ev || ev.kind !== 24242 || !verifyEvent(ev)) return null;
  const tag = (k) => (ev.tags.find(t => t[0] === k) || [])[1];
  if (tag('t') !== (action || 'upload')) return null;
  const exp = parseInt(tag('expiration') || '0', 10); if (!exp || exp < Math.floor(Date.now() / 1000)) return null;   // must expire (anti-replay)
  const cp = tag('church');
  // a steward THIS CHURCH HAS BLOCKED uploads and deletes nothing (sim finding 1: block is no private access of any kind)
  if (cp && stewardCan(ev.pubkey, cp, 'any') && !blockedBy(ev.pubkey, cp)) return { church: cp, want: (tag('x') || '').toLowerCase() };
  if (CHURCH_PUBS.has(ev.pubkey)) return { church: ev.pubkey, want: (tag('x') || '').toLowerCase() };
  return null;
}
// download gate: a fresh NIP-98 (kind 27235) proof, bound to THIS url, signed by a member of the owning church.
function _blobMember(req, ownerCp, host, path) {
  // Same reasoning as accept()'s twin: an unconfigured box has no church whose media this could be, so there
  // is nobody it can legitimately serve. No media can exist before a church does, so nothing legitimate is
  // refused by closing this.
  if (!CHURCH_PUBS.size) return false;  // unconfigured relay → serves nobody (it holds nobody's media)
  if (!ownerCp) return false;           // configured relay but this blob has no recorded owner → fail CLOSED (don't world-serve media on a missing/legacy sidecar); backfill the sidecar to restore access
  const m = /^Nostr\s+(.+)$/i.exec(req.headers['authorization'] || ''); if (!m) return false;
  let ev; try { ev = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')); } catch { return false; }
  if (!ev || ev.kind !== 27235 || !verifyEvent(ev)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - (ev.created_at || 0)) > 300) return false;   // fresh (±5 min)
  const uTag = (ev.tags.find(t => t[0] === 'u') || [])[1] || '';
  try { const uu = new URL(uTag); if (uu.host !== host || uu.pathname !== path) return false; } catch { return false; }   // bound to this relay+path (anti-replay)
  const p = ev.pubkey;
  // SECURITY-AUDIT: gate to an EFFECTIVE member of the owning church — mirror rebuildMembers()/H1, not the raw
  // MEMBER_DOCS join set (which still holds blocked + unapproved-pending pubkeys). Otherwise a BANNED member, or
  // a stranger who self-joined an approval-gated church but was never admitted, keeps downloading members-only media.
  const md = MEMBER_DOCS.get(ownerCp);
  const gated = REQUIRE_APPROVAL.has(ownerCp), admitted = ADMITTED_BY.get(ownerCp);
  const effectiveMember = !!(md && md.has(p)) && !blockedBy(p, ownerCp) && (!gated || !!(admitted && admitted.has(p)));
  // …and a steward the church has BLOCKED is not one for this purpose (sim finding 1) — effectiveMember already says the same of members
  return p === ownerCp || (stewardCan(p, ownerCp, 'any') && !blockedBy(p, ownerCp)) || effectiveMember;   // church / steward / effective member of the OWNING church
}

// backup export gate: a fresh NIP-98 (kind 27235) proof bound to THIS url, signed by the church key OR one of
// its stewards. Returns the authorised church pubkey (cp) or null — only they may pull a church's full corpus.
// CLOCK VISIBILITY (owner 2026-10-27: make clock failures visible, correct nothing). _exportAuth / _syncAuth refuse a
// proof outside +-300 s with the SAME bare 401 as every other refusal, so a box whose clock (or whose peer's) is 6 min
// out looked healthy for ever. The reason is named ONLY when the signature already verified and the time window is the
// first failing check after it — so it says nothing about whether the key is trusted — and the body is one fixed
// string for every caller. `clockSuspect` is a latched timestamp, refreshed at most once a minute, logged once an hour.
const _TIME_REFUSAL = 'unauthorized: the proof\u2019s timestamp is outside the allowed window - the clock on one of the two machines may be wrong';
const CLOCK_SUSPECT_TTL = Math.max(1, parseInt(process.env.RELAY_CLOCK_SUSPECT_TTL_SEC || '3600', 10) || 3600);   // env only so a test can watch it expire
let _clockSuspectAt = 0, _clockSuspectLogged = 0;
function _noteTimeRefusal(req) {
  try { req._authWhy = 'time'; } catch {}
  const t = Math.floor(Date.now() / 1000);
  // LATCHED PER WINDOW: an unauthenticated caller can raise this with one old-dated self-signed proof, so a refusal inside
  // the window does NOT extend it - it expires CLOCK_SUSPECT_TTL after the refusal that raised it, and only a refusal after
  // that raises it again. A real skew re-raises it within minutes; a stranger has to come back every window.
  if (t - _clockSuspectAt >= CLOCK_SUSPECT_TTL) _clockSuspectAt = t;
  if (t - _clockSuspectLogged >= 3600) { _clockSuspectLogged = t; console.log('[clock] refused a relay proof for its timestamp - this box or the asking one has a wrong clock'); }
}
function _unauthBody(req, dflt) { return req && req._authWhy === 'time' ? _TIME_REFUSAL : dflt; }
// The asking side: a peer answered 401. Recorded per peer (the peers are OUR configured ones, so the map is bounded),
// logged once an hour per peer, and reported through _lastSync. Peer addresses are shown only to an admin (see /status).
const _peerRefused = new Map();   // peerBase -> { at, logged }
let _passRefused = 0;
// PER-CHURCH SYNC RESULT (plan 2026-11-14, sync-failure display). The box-wide _passRefused / _lastSync.ok above stay as
// they were (/status is byte-identical); on top of them each church gets its own three-way result per pass, keyed by the
// CHURCH (never by the partner), so one church's bad partner cannot redden another church that shares that partner.
//   _churchPass  : cp -> { refused, reason, reached } for the pass in progress, written at the call sites below
//   _churchSync  : cp -> { state, reason, at, lastReachedAt, running, refusedPasses } as of the last finished pass
// Served ONLY by the signed GET /sync-status. No peer address or key is ever stored in it.
const _churchPass = new Map();
const _churchSync = new Map();
const _TIME_PHRASE = 'timestamp is outside the allowed window';   // the stable part of _TIME_REFUSAL (that string has a curly apostrophe)
async function _notePeer401(cp, peerBase, r) {
  if (!r || r.status !== 401) return;
  const t = Math.floor(Date.now() / 1000);
  const k = String(peerBase);
  const e = _peerRefused.get(k) || { at: 0, logged: 0 };
  e.at = t; _passRefused++;
  if (t - e.logged >= 3600) { e.logged = t; console.log('[sync] ' + k + ' refused our proof (401) - its trust list or a clock may be wrong'); }
  _peerRefused.set(k, e);
  // WHY: read the 401 body, only on a 401, capped at ~1 KB. Anything unreadable, long or different stays 'trust'.
  let reason = 'trust';
  try { const body = await readCapped(r, 1024); if (String(body).includes(_TIME_PHRASE)) reason = 'time'; } catch {}
  const p = _churchPass.get(cp);
  if (p) { p.reason = (p.refused && p.reason === 'trust') ? 'trust' : reason; p.refused = true; }
}
function _exportAuth(req, host, path) {
  const m = /^Nostr\s+(.+)$/i.exec(req.headers['authorization'] || ''); if (!m) return null;
  let ev; try { ev = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')); } catch { return null; }
  if (!ev || ev.kind !== 27235 || !verifyEvent(ev)) return null;
  if (Math.abs(Math.floor(Date.now() / 1000) - (ev.created_at || 0)) > 300) { _noteTimeRefusal(req); return null; }   // fresh (±5 min, anti-replay)
  const uTag = (ev.tags.find(t => t[0] === 'u') || [])[1] || '';
  try { const uu = new URL(uTag); if (uu.host !== host || uu.pathname !== path) return null; } catch { return null; }
  const cp = (ev.tags.find(t => t[0] === 'church') || [])[1] || (CHURCH_PUBS.has(ev.pubkey) ? ev.pubkey : '');
  // OWNER-ONLY. /export streams the church's ENTIRE corpus — every message, every member document, and the
  // safeguarding lists in cleartext. It was reachable by any steward holding any one capability, so a
  // content-scoped rota helper could take the lot, including minors: and guardians:. Whatever else a
  // capability grants, it does not grant the whole church.
  return cp && ev.pubkey === cp ? cp : null;
}
// resync gate: a fresh NIP-98 proof bound to /sync, signed by a relay the church TRUSTS (its pubkey is in the
// church-signed trusted-relays doc) — or by the church key itself. Only they receive the FULL corpus (incl.
// safeguarding-gated cleartext), because a trusted relay re-enforces canRead() when it serves members. Returns cp.
//
// ── NO STEWARD BRANCH. RED TEAM 2026-09-10, F2 ────────────────────────────────────────────────────────────
// This ended `|| stewardCan(ev.pubkey, cp, 'any')` until 2026-09-10, and that was the SAME LEAK _exportAuth
// was narrowed to close, left open on the neighbouring route. Measured on a live relay, as a steward the
// church had ticked for FINANCE ONLY: `/export` → 401, and `/sync?church=<cp>&since=0` → 200 with the whole
// corpus, `minors:` and `guardians:` both in the stream in cleartext. Over the WEBSOCKET the same steward is
// correctly served 0 for both. Control: an ordinary member → 401 on both.
//
// THE JUSTIFICATION ON THIS ROUTE IS TRUE OF A RELAY AND NOT OF A STEWARD. "A trusted relay re-enforces
// canRead() when it serves members" is why a full-corpus stream is safe to hand a peer BOX: the corpus lands
// behind another copy of the same read gate. A steward's phone is an endpoint, not a gate — nothing
// re-enforces anything once the stream arrives — so the two branches were never the same argument, and the
// comment covering both hid that.
//
// WHO ACTUALLY NEEDS /sync, established by enumerating the callers rather than assuming (CLAUDE.md rule 2).
// The six routes this gate fronts have exactly three callers between them, and NONE is a steward tool:
//   • syncChurchFromPeer()      → GET /sync                                     — relay-to-relay, relayProof()
//   • reconcileChurchWithPeer() → GET /sync-digest, /sync-ids, POST /sync-events — relay-to-relay, relayProof()
//   • syncMediaFromPeer()       → GET /sync-media, GET /sync-blob/<sha>          — relay-to-relay, relayProof()
// All three sign with RELAY_SK and are admitted by the TRUSTED_RELAYS branch. The only other caller in the
// tree is scripts/relay-network-harness.mjs corpus(), which signs with the CHURCH KEY and says so on itself
// ("_syncAuth accepts ev.pubkey === cp"). No app screen, no console screen and no steward tool fetches any of
// them — `/sync-now`, which the relay control panel does call, is a different route behind the admin Bearer
// token and is untouched. So the steward branch had no user to lose.
//
// THE CHURCH KEY STAYS, for the reason /export keeps it: the church is entitled to its own corpus, it is what
// the restore/clone path is built on, and it is what the convergence tests measure a box's contents with.
//
// SIX ROUTES, ONE GATE, so this narrowing lands on all of them at once: /sync, /sync-media, /sync-blob/<sha>,
// /sync-digest, /sync-ids and /sync-events. They differ only in what they stream — the whole corpus, a media
// manifest, one blob, a bucket digest, a bucket's ids, and a set of events by id — and every one of them is a
// slice of the same church corpus, so none of them wants a looser gate than the corpus itself.
function _syncAuth(req, host, path) {
  const m = /^Nostr\s+(.+)$/i.exec(req.headers['authorization'] || ''); if (!m) return null;
  let ev; try { ev = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')); } catch { return null; }
  if (!ev || ev.kind !== 27235 || !verifyEvent(ev)) return null;
  if (Math.abs(Math.floor(Date.now() / 1000) - (ev.created_at || 0)) > 300) { _noteTimeRefusal(req); return null; }
  const uTag = (ev.tags.find(t => t[0] === 'u') || [])[1] || '';
  try { const uu = new URL(uTag); if (uu.host !== host || uu.pathname !== path) return null; } catch { return null; }
  const cp = (ev.tags.find(t => t[0] === 'church') || [])[1] || '';
  if (!cp) return null;
  const trusted = TRUSTED_RELAYS.get(cp);
  if (trusted && trusted.has(ev.pubkey)) return cp;              // a relay the church authorised -> full corpus
  if (ev.pubkey === cp) return cp;                               // and the church's own key, as on /export
  return null;
}

// /sync-status gate: a fresh NIP-98 proof (+-300 s, bound to this host and path) by the church key, or by a steward of the
// church named in its `church` tag. Returns cp or null. Deliberately does NOT call _noteTimeRefusal: an unauthenticated
// caller must not be able to raise the box's clockSuspect through this route, and the refusal must not say why.
function _syncStatusAuth(req, host, path) {
  const m = /^Nostr\s+(.+)$/i.exec(req.headers['authorization'] || ''); if (!m) return null;
  let ev; try { ev = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')); } catch { return null; }
  if (!ev || ev.kind !== 27235 || !verifyEvent(ev)) return null;
  if (Math.abs(Math.floor(Date.now() / 1000) - (ev.created_at || 0)) > 300) return null;
  const uTag = (ev.tags.find(t => t[0] === 'u') || [])[1] || '';
  try { const uu = new URL(uTag); if (uu.host !== host || uu.pathname !== path) return null; } catch { return null; }
  const cp = (ev.tags.find(t => t[0] === 'church') || [])[1] || '';
  if (!cp || !CHURCH_PUBS.has(cp)) return null;
  if (ev.pubkey === cp) return cp;
  if (stewardCan(ev.pubkey, cp, 'any') && !blockedBy(ev.pubkey, cp)) return cp;
  return null;
}

// ---- signed self-update bundle ----------------------------------------------------------------
// Security: the self-update downloads /relay-app/bundle.tgz and applies it. To stop a compromised
// origin/DNS/TLS pushing a malicious bundle, the release host SIGNS the bundle with an Ed25519
// release secret (relay/release-key.pem — gitignored, release host only) and serves a detached
// signature at /relay-app/bundle.sig. Every relay verifies that signature against the BAKED-IN
// public key (relay-app/release-pubkey.pem, committed) before applying — see scripts/relay-update.sh.
//
// CRITICAL byte-identity: `git archive HEAD` is not byte-deterministic across invocations (gzip mtime
// etc.), so we MUST sign the exact bytes we serve. We generate the bundle ONCE, cache it keyed by the
// current HEAD sha, and serve the cached bytes for /bundle.tgz and a detached signature over those same
// bytes for /bundle.sig. Regenerated only when HEAD changes. We sign the raw bundle bytes (openssl
// pkeyutl -rawin), NOT a client-supplied hash — no signing oracle.
const RELEASE_KEY = join(DATA_DIR,'release-key.pem');    // release SECRET (gitignored; release host only)
const BUNDLE_CACHE_DIR = join(DATA_DIR,'.bundle-cache'); // per-HEAD cached bundle + signature (gitignored)
// Build (or reuse) the cached, signed bundle for the current HEAD. Returns { tgz, sig } absolute paths,
// or null if we can't (e.g. no release key on a non-release box — then we just serve the unsigned tgz
// as before, and signed verification only kicks in once a key is present). Cheap on the hot path: if the
// files for this sha already exist, we return immediately without spawning anything.
function ensureSignedBundle() {
  // Key the cache by the RELEASE REF's commit — so a new commit on that ref auto-invalidates the cache and the
  // next pull rebuilds (no manual `rm relay/.bundle-cache/*`), while an unrelated branch checked out here does
  // NOT become a release.
  //
  // RELEASE-2026-07-20 C1 (CRITICAL): this used to resolve the live `git rev-parse HEAD`. Whatever commit this
  // box happened to have checked out when a relay clicked "Update now" was tarred, signed with the real release
  // key, and installed fleet-wide — no branch check, no ancestry check, and `relay-update.sh` verifies only the
  // signature and the commit DATE. That is exactly how a8 came to run 8086caa, a WIP commit from the parked
  // push branch that predates every 2026-07-20 security fix, with no way for the operator to tell. Worse, the
  // date-only anti-rollback means a parked branch whose HEAD is newer than main can make it IMPOSSIBLE to
  // update to main: the relay refuses it as a downgrade and reports nothing.
  // Override with RELEASE_REF only when you genuinely mean to ship something else (e.g. a release-* tag).
  const RELEASE_REF = process.env.RELEASE_REF || 'main';
  let sha = null;
  try { const g = spawnSync('git', ['-C', ROOT, 'rev-parse', '--verify', '--quiet', RELEASE_REF + '^{commit}'], { encoding: 'utf8' }); if (g.status === 0 && g.stdout && g.stdout.trim()) sha = g.stdout.trim(); } catch {}
  if (!sha) {
    // No release ref (a self-host clone with no `main`, a detached CI checkout). Fall back to the sha stamped
    // into version.txt by git-archive — never to a live HEAD, which is the failure mode above.
    sha = BUILD.sha && !BUILD.sha.startsWith('$Format') ? BUILD.sha : null;
    if (!sha) { console.error('[relay] no release ref (' + RELEASE_REF + ') and no stamped build sha — refusing to serve a bundle'); return null; }
  }
  // KEEP THE LAST FEW, NOT ALL OF THEM. Each cached bundle is ~26 MB and nothing ever removed one, so the
  // directory grew by one entry per commit that anything fetched a bundle for. Harmless on a host that cuts a
  // release now and then; this box is the DEV machine AND the release origin, so `main` moves dozens of times
  // a week and every move that a8 (or a test, or a verification) fetched left another 26 MB behind. Measured
  // 2026-08-16: 74 entries, 1.9 GB.
  //
  // Older entries are still worth keeping briefly: a relay part-way through an update may re-fetch the sha it
  // started with, and an operator rolling back wants the previous one to still verify. Four is comfortably
  // more than either needs.
  //
  // Note this only ever affects release hosts — a church relay has no release key and returns above without
  // building anything, so it accumulates nothing.
  try {
    const keep = 4;
    const entries = readdirSync(BUNDLE_CACHE_DIR)
      .filter(f => f.endsWith('.tgz'))
      .map(f => ({ f, t: statSync(join(BUNDLE_CACHE_DIR, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const e of entries.slice(keep)) {
      try { unlinkSync(join(BUNDLE_CACHE_DIR, e.f)); } catch (x) {}
      try { unlinkSync(join(BUNDLE_CACHE_DIR, e.f + '.sig')); } catch (x) {}
    }
  } catch (e) {}
  const tgz = join(BUNDLE_CACHE_DIR, sha + '.tgz');
  const sig = join(BUNDLE_CACHE_DIR, sha + '.tgz.sig');
  if (existsSync(tgz)) return { tgz, sig: existsSync(sig) ? sig : null, sha };
  if (!existsSync(RELEASE_KEY)) return null;   // not a release host — no signed bundle to serve
  try {
    mkdirSync(BUNDLE_CACHE_DIR, { recursive: true });
    const tmp = tgz + '.tmp.' + process.pid;
    // C1: DEFAULT to the PRE-TRANSPILED (Babel-free) web bundle — it halves the first-load payload every
    // self-host serves (654 kB gz vs 1339 kB; ~1.7 min vs 3.6 min on 2G) AND lets the strict, eval-free CSP
    // turn on. The JSX→JS transpile needs esbuild, which the release host has (devDep) but a8/self-hosts don't,
    // so it happens HERE and the plain-JS result ships inside the signed bundle (D1). Opt out with
    // STRICT_WEB_BUNDLE=0. Falls back to a plain `git archive` if esbuild is absent or the strict build fails,
    // so a bundle is always produced (and, if raw, the gateway auto-detects it and keeps the lax CSP).
    const strictWanted = process.env.STRICT_WEB_BUNDLE !== '0' && existsSync(join(ROOT, 'node_modules', '.bin', 'esbuild'));
    let strictOK = false;
    if (strictWanted) {
      const bs = spawnSync('bash', [join(ROOT, 'scripts', 'build-strict-tgz.sh'), tmp, sha], { maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'ignore', 'inherit'] });   // C1: build the RELEASE ref's commit, not the checkout
      strictOK = bs.status === 0 && existsSync(tmp);
    }
    if (!strictOK) {
      // SILENT-DOWNGRADE GUARD: if we WANTED the strict build but it failed, the fallback ships the raw Babel bundle,
      // which flips every self-host's CSP back to lax (unsafe-eval) with no other signal. Make it LOUD so a release
      // isn't cut with a silently-degraded security posture (the sha-frozen bundle would carry it fleet-wide).
      if (strictWanted) console.error('\n[31m✗✗ STRICT WEB BUNDLE FAILED — falling back to the RAW Babel bundle. Served CSP will be LAX (unsafe-eval) for every relay pulling this bundle. Fix build-strict-tgz.sh + clear relay/.bundle-cache before releasing.[0m\n');
      const ar = spawnSync('git', ['-C', ROOT, 'archive', '--format=tar.gz', sha], { maxBuffer: 512 * 1024 * 1024 });   // C1: the release ref's commit, never the checkout
      if (ar.status !== 0 || !ar.stdout || !ar.stdout.length) return null;
      writeFileSync(tmp, ar.stdout);
    }
    // detached Ed25519 signature over the EXACT cached bytes.
    const sigTmp = sig + '.tmp.' + process.pid;
    const sg = spawnSync('openssl', ['pkeyutl', '-sign', '-inkey', RELEASE_KEY, '-rawin', '-in', tmp, '-out', sigTmp]);
    if (sg.status !== 0) return null;
    renameSync(tmp, tgz);                          // publish bytes + sig atomically-ish
    renameSync(sigTmp, sig);
    return { tgz, sig, sha };
  } catch { return null; }
}

// ---- write policy (enabled only when the church key is configured) ----
// Set the church via env CHURCH_NPUB or relay/church.json {"npub":"npub1…"}. When set, the relay
// enforces: only the church key defines groups/funds and posts to BROADCAST groups; only joined
// members (or the church) may post messages / reactions / DMs / their own data. Unset = open (dev).
const NET = 'trinityone';
const GROUP_D = D.GROUP, FUND_D = D.FUND, MEMBER_D = D.MEMBER, PLAN_D = D.PLAN, DEVO_D = D.DEVO, ROTA_D = D.ROTA, PLANNING_D = D.PLANNING;
const CATEGORY_D = D.CATEGORY;   // steward-editable named container for groups (SECURITY-AUDIT-2026-06-24 M1)
const ROSTER_D = D.ROSTER, SERVICE_D = D.SERVICE, EVENT_D = D.EVENT, REQUEST_D = D.REQUEST;
// CAPABILITIES THIS RELAY ADVERTISES (additive; /status and NIP-11 `trinityone.capabilities`). A client that wants to put a church
// into a network later can refuse a relay that lacks the marker: 'network-wall-1' means a joined network key is refused a church's
// children/guardians/check-in/child-care/care/finance/room-keys and has no write authority over church content (2026-11-18).
// It is an UNAUTHENTICATED CLAIM like relayPub next to it: it can ask a client to be careful, never to trust. A missing marker must
// BLOCK a join; its presence must never admit a relay (RELAY-ADMISSION rule 10 is unchanged).
const RELAY_CAPABILITIES = ['network-wall-1'];
const FIN_JOURNAL_D = D.FIN_JOURNAL;   // church-book double-entry journal entry — d=finance/journal:<seq>, ["church",<cp>], single-writer & append-only
// DONOR RECORD — d=finance/donor:<id>, a REPLACEABLE finance/ doc holding a donor's NAME + address + postcode +
// giving (Phase 4b). WRITE is covered by the generic finance/ write prefix below (church key or a finance
// steward). READ, however, is NARROWER than the other finance/ docs: canRead() gives it an EXPLICIT branch
// ABOVE the generic finance/ read so networkOf is DROPPED — donor PII must never reach a network-peer church,
// only the church key or a finance steward. See the read branch for the full note.
const FIN_DONOR_D = D.FIN_DONOR;
// CONTACT RECORD — d=finance/contact:<id>, a REPLACEABLE finance/ doc holding CUSTOMER PII (a hall-hirer's name
// + email + address). WRITE is the generic finance/ write prefix (church key or a finance steward). READ, by
// the owner's decision (2026-10-30), is NARROWED exactly like finance/donor: canRead() gives it an EXPLICIT
// branch ABOVE the generic finance/ read that DROPS networkOf — contact PII must never reach a network-peer
// church, only the church key or a finance steward. See the read branch for the full note.
const FIN_CONTACT_D = D.FIN_CONTACT;
// INVOICE (Phase 5) + BILL (Phase 6) METADATA. Both embed a PARTY NAME (a hall-hirer / a supplier), so by the
// owner's decision (2026-10-30) their READ is narrowed EXACTLY like finance/donor + finance/contact: an explicit
// canRead branch ABOVE the generic finance/ read that DROPS networkOf (church key OR a finance steward only,
// never a network peer). WRITE is UNCHANGED — the generic finance/ write prefix already covers both.
const FIN_INVOICE_D = D.FIN_INVOICE;
const FIN_BILL_D = D.FIN_BILL;
// DUAL-CONTROL BILL APPROVAL — d=finance/billapproval:<billId>:<approverhex> (Phase 6). The APPROVER's pubkey is
// embedded in the address and the write rule binds it to the event SIGNER (refuses e.pubkey != that hex), so a
// finance steward cannot forge an approval attributed to another — the check-in-arrival house pattern
// (arrivalIdOk), applied to the payables approval. REPLACEABLE, no seq. The authority to approve is UNCHANGED
// from every other finance/ doc (church key OR a finance steward); this branch ADDS the signer==approver bind
// and widens NOTHING. READ is NARROWED (owner's decision 2026-11-07): canRead() gives it an EXPLICIT branch
// ABOVE the generic finance/ read that DROPS networkOf, like donor/contact/invoice/bill — the approver↔bill
// pubkey linkage must not reach a network-peer church (church key OR a finance steward only). See that branch.
const FIN_BILLAPPROVAL_D = D.FIN_BILLAPPROVAL;
// Receipt image attached to a journal entry — d=finance/attachment:<id>, a REPLACEABLE finance/ doc (same
// church-OR-finance-steward gate as settings/account/fund). It carries an inline ENCRYPTED image, so unlike
// the other finance/ docs it needs a size ceiling enforced HERE and not only in the client: a thin relay must
// not be a blob store. The client shrinks to ~200KB; this caps the encrypted body (base64 ≈ its char length)
// with headroom, well under the generic 1 MB WS frame limit that is the only other backstop.
const FIN_ATTACHMENT_D = D.FIN_ATTACHMENT;
const FIN_ATTACHMENT_MAX = parseInt(process.env.RELAY_FIN_ATTACHMENT_MAX, 10) || 300 * 1024;   // ~300KB encrypted body cap
const ROOM_D = D.ROOM, BOOKING_D = D.BOOKING;   // shared room calendar (church-only writes)
const RUNSHEET_D = D.RUNSHEET;   // a service's order-of-service + song setlist — d=runsheet:<serviceId> (church/steward)
const RELAYS_D = D.RELAYS;   // the church's trusted-relays list (resync): d=trinityone/relays, church-signed, content=[{pubkey,url}]
// ITS TOMBSTONE SIBLING (plan A2): d=trinityone/relays-removed, church-signed, content=[{pubkey,at}]. The console
// writes it when a steward Removes a relay and reads it back to prune/never-re-add that key; the RELAY NEVER
// INGESTS it (note() has no branch below — it only has to STORE and SERVE it so another console's heal can read
// it). Owner-only at the door, the same CHURCH_PUBS.has rule as RELAYS_D, for the same CLAUDE.md rule-10 reason:
// it decides which boxes LOSE the whole corpus, so a delegated steward is not the authority for it.
const RELAYS_REMOVED_D = D.RELAYS_REMOVED;
// THE COMMUNITY-RELAY OPT-OUT + CHOSEN SET (plan B1): d=trinityone/relayprefs, church-signed,
// content={publicAuto, publicTarget, chosen:[{pubkey,url,name}]}. The console reads it to decide whether to
// auto-adopt open community relays; the RELAY NEVER INGESTS it (note() has no branch below — it only STORES and
// SERVES it). Owner-only at the door, the same CHURCH_PUBS.has rule as RELAYS_D / RELAYS_REMOVED_D, for the same
// CLAUDE.md rule-10 reason: it decides whether OTHER PEOPLE'S boxes auto-hold the whole corpus, so a delegated
// steward is not the authority for it. Today's gateways already accept it via the kind-30078 church catch-all;
// this explicit branch is the hardening the doc-registry demands once the type is registered.
const RELAYPREFS_D = D.RELAYPREFS;
// The church's own statement of which relay BOXES are its network — d=trinityone/relay-net, church-signed,
// content=[{pubkey, alwaysOn, url?}]. A DIFFERENT DOCUMENT from RELAYS_D above and deliberately so: that one
// means "cross-relay sync is on", refuses to be written below two boxes and is emptied to turn mirroring
// off, none of which is true of membership. This relay does not ingest relay-net (it is a CLIENT-side
// membership statement; the server-side pairing check stays on RELAYS_D — plan C6). All it does here is
// gate the write, so a member of some church on this box cannot author one.
const RELAY_NET_D = D.RELAY_NET;
const NETWORK_D = D.NETWORK;   // the church declares it belongs to a network (the network's pubkey)
// NETWORK CONTENT (Networks MVP N5a, 2026-10-21; ported onto the 2026-11-18 wall). Four prefixes that are the NETWORK's OWN documents,
// never a church's: netann/netevent are the content (network-authored, sealed {e}), netkey: the network's hop-1 key envelope
// (network-authored, one per network), netkeyc: the hop-2 re-seal (CHURCH-authored). Nothing here gives a network key any authority over a
// church's own documents -- the wall (a joined network key is a stranger to the church) is untouched; these are separate doors.
const NETANN_D = D.NETANN, NETEVENT_D = D.NETEVENT, NETKEY_D = D.NETKEY, NETKEYC_D = D.NETKEYC;
// STARTUP LITERAL GUARD. If the registry's spelling and the relay's ever drift, the relay would gate one name while a client wrote another --
// the failure the registry exists to prevent -- so it refuses to START. (It also keeps the literals in the source for doc-registry.test.mjs.)
for (const [lit, got] of [['trinityone/netann:', NETANN_D], ['trinityone/netevent:', NETEVENT_D], ['trinityone/netkey:', NETKEY_D], ['trinityone/netkeyc:', NETKEYC_D]]) {
  if (lit !== got) throw new Error('gateway: the network document registry names drifted: ' + lit + ' vs ' + got);
}
const NETCONTENT_CAP = 300;          // distinct netann+netevent documents per network key (tombstones count -- addressable rows are replaced, not culled)
const NETCONTENT_MAX_BYTES = 16384;  // one sealed announcement / event
const NETKEY_MAX_BYTES = 262144;     // the hop-1 envelope carries one wrapped ring per joined church
const NETKEY_MAX_RECIPIENTS = 500;
const NETDOC_TAGS_MAX_BYTES = 256;   // d (<= ~82 bytes) + t + deleted; anything near this is not a tag the client writes
const BLOCKED_D = D.BLOCKED;   // a church's blocklist (banned member pubkeys) — d=blocked:<churchpub>
const PIN_D = D.PIN;           // a group's pinned message — d=pin:<groupId> (one per group)
const PINSERMON_D = D.PINSERMON; // the church's currently-featured/pinned sermon — d=pinsermon:<churchpub> (one per church) → member Today card + notification
const SERMON_D = D.SERMON;     // the sermon itself — d=sermon:<id>, ["church",<cp>]; church key or a CONTENT steward — see the content-doc branch below for the 2026-09-22 withdrawal / 2026-09-25 re-grant history
const MSGTAGS_D = D.MSGTAGS;   // the church's chat tag labels — d=trinityone/msgtags, a BARE name (one doc per author); church/network/CONTENT steward
const MANNA_D = D.MANNA;       // the benevolence module's stem — d=trinityone/manna-<sub>, seven sub-types by concatenation; OWNER-ONLY while the module is locked for the pilot (see the registry entry for the three reasons)
const BACKUPMETA_D = D.BACKUPMETA; // when the church last exported its data — d=backup-meta:<churchpub>, cleartext {at, remind}; CHURCH KEY OR ITS NETWORK ONLY — granted to a steward twice (2026-09-22, 2026-09-25) and withdrawn within the day both times; see the accept() branch below
const HIDE_D = D.HIDE;       // a removed/hidden message — d=hidden:<msgId> (one per message)
const MINORS_D = D.MINORS;     // safeguarding: a church's list of minor (child) pubkeys — d=minors:<churchpub>
const APPROVED_D = D.APPROVED; // safeguarding: adults cleared to contact youth (mirrors the church's DBS/cleared list) — d=approved:<churchpub>
// SAFEGUARDING v3 (AUDIT-2026-07-27): a member's OWN clearance, NIP-44 sealed to them — d=clearance:<memberpub>,
// church-tagged. It exists so a member can learn whether THEY are a minor / cleared without the church having to
// publish a cleartext list of its children to every member. The relay still reads minors:/approved:/guardians:
// itself to enforce safeguarding; what changed is that ordinary members can no longer READ the minors list.
const CLEARANCE_D = D.CLEARANCE;
const GUARDIANS_D = D.GUARDIANS; // safeguarding v2: church-signed child→parents map — d=guardians:<churchpub>; a guardian may always DM their own child
const GUARDNOTICE_D = D.GUARDNOTICE; // safeguarding v2: church->parent notice of a steward-made guardian link — d=guardnotice:<parentpub>, p-tagged + NIP-44-encrypted to the parent (child link never in cleartext)
// member-authored replies to church content — the member signs them and ['p']-tags the church
const RSVP_D = D.RSVP;           // a member's RSVP to an event — d=rsvp:<eventId>
const REQREPLY_D = D.REQREPLY;   // a member's accept/decline/swap on a serving request — d=reqreply:<requestId>
const UNAVAIL_D = D.UNAVAIL;     // a member's unavailable dates for the rota — d=unavail:<memberpub>
// CONGREGATION NAME KEY (2026-07-27). A member's display name is the thing that turns a pubkey into a person,
// and it was published in the clear — so a mirror operator, and the relay itself, held a named roster. The
// church now mints a key, wraps a copy for each member (exactly like carekey:/mediakey:), and members publish
// their name for that church encrypted under it. The relay stores ciphertext it cannot read.
const NAMEKEY_D = D.NAMEKEY;     // per-church name key envelope, wrapped per member — church/steward-signed
const NAME_D = D.NAME;           // a MEMBER's own display name for one church, sealed under that key
const CAREKEY_D = D.CAREKEY;     // per-church CARE key, wrapped per member (mirrors mediakey:) — sensitive care fields are sealed under it
const GROUPKEY_D = D.GROUPKEY;   // ONE ENCRYPTED ROOM's key, wrapped per member — d=groupkey:<groupId>. WRITE is scoped to the church that owns the GROUP, never to the ['church'] tag — the envelope DOES carry one since 2026-09-16 (feChurch), and that tag is exactly what a cross-church forgery would set.
const FINANCEKEY_D = D.FINANCEKEY;   // the church books' key, wrapped to the church + every finance-capable steward
const CHECKIN_D = D.CHECKIN;         // one child's presence at one session — d=checkin:<id>, sealed under the safeguarding key
const CHECKINHELPER_D = D.CHECKINHELPER; // ONE SESSION'S key, wrapped to whoever the church's PERMISSIONS admit — d=checkinhelper:<serviceId>. Cleartext window + pubkey list, because the relay has to read what it enforces; names no child. Owner-only mint, like CHECKINKEY_D and for the same reason.
const CHECKINPERM_D = D.CHECKINPERM;   // A PERSON IS CLEARED for children's check-in — d=checkinperm:<personPub>. Owner-only, cleartext, and CARRIES NO KEY. The half of the old grant that says WHO, split out 2026-09-09 so a church can clear its volunteers once a year as it actually does, rather than once a service.
const CHECKINARRIVAL_D = D.CHECKINARRIVAL; // A PARENT SAYS “WE ARE HERE” — d=checkinarrival:<sid>:<authorpubhex>, authored by the parent. NOT a register row and never convertible into one: a parent never authors a trinityone/checkin:. See arrivalIdOk for the whole reason.
const PUSHTOKEN_D = D.PUSHTOKEN; // A MEMBER'S OWN iOS push token — d=pushtoken:<memberpubhex>, the suffix IS the author. Self-bound by pushtokenIdOk (a stateless mirror of arrivalIdOk) at all four store doors, so member A cannot register under member B's key; recorded into TOKENS_BY_PUB by note(). Phase 1: registry + admission only, no sender yet.
const CHECKINKEY_D = D.CHECKINKEY;   // the children's register key, wrapped to the church + every safeguarding-capable steward. Separate from FINANCEKEY_D on purpose: they shared one derived key until 2026-08-20, so a treasurer could read every child's name, room and pickup code.
const GUARDREQ_D = D.GUARDREQ;   // safeguarding v2: a PARENT's guardian-link request — d=guardreq:<childpub>, p-tagged to the church. SECURITY-AUDIT-2026-07-20 C1: the author IS the claimed parent (enforced in accept()); the console must never trust a `parent` field in the content.
const NOPHOTO_D = D.NOPHOTO;     // moderation: members whose uploaded photo is suppressed — d=nophoto:<churchpub> (owner/steward only)
const MEDIAKEY_D = D.MEDIAKEY;   // Tier-2 media key wrapped per-member — its object keys ARE the member roster, so gate reads to effective members (else it's a world-readable membership list)
// EVERY KEY-ENVELOPE D-TAG THE RELAY SERVES, in one list — what a REQ naming one of them is challenged for (the
// REQ handler's `wantsKeyD`). Built from the same constants canRead / accept branch on, one per envelope: the
// per-church name, care and media keys, one encrypted room's key, and the two capability keys (finance, and the
// children's register). NOT checkinhelper: — that is a per-session grant to a named helper, not a church's key.
// scripts/relay-challenges-a-key-read.test.mjs derives the same set from the doc registry (every D.*KEY) and
// fails when a key-envelope type is added there and not here.
const KEY_ENVELOPE_D = [NAMEKEY_D, CAREKEY_D, MEDIAKEY_D, GROUPKEY_D, FINANCEKEY_D, CHECKINKEY_D, NETKEY_D, NETKEYC_D];   // N5a: both network envelopes are auth-gated reads
// (a parent's guardian-link REQUEST is d=trinityone/guardreq:<childpub>, authored by the parent — member-writable; READ only by that parent, the child, the church and its safeguarding stewards — canRead's GUARDREQ_D branch, 2026-10-10)
const JOINPOLICY_D = D.JOINPOLICY; // church-signed join policy — d=joinpolicy:<churchpub>, content {approval:bool}; ON = members need steward approval to post
const ADMITTED_D = D.ADMITTED;   // church-signed allowlist of approved members — d=admitted:<churchpub> (only meaningful when approval is ON)
// THE CHURCH'S WEBSITE (reference/DESIGN-embeddable-church-info.md, phase 1). Both church-key-only and plaintext:
// this relay must READ them to build /public/<npub>/calendar.ics, which is the one thing it serves without auth.
const SHARE_D = D.SHARE;         // d=share:<churchpub>, {calendar:bool, optOut:[eventIds], address:'own'} — the switches and the per-item opt-outs
const PUBEVENT_D = D.PUBEVENT;   // d=pubevent:<eventId> — the plaintext public copy of one event; event: itself is sealed and unreadable here
const PUBVERSE_D = D.PUBVERSE;   // d=pubverse:<churchpub> — the plaintext public copy of the church's verse prompt (refs + times, never the note), for members' home-screen widgets
// RE-SEAT: a member lost their 12 words, so their old key is gone forever and they came back on a NEW one.
// The church vouches that the two are the same person — d=reseat:<churchpub>, content {pairs:[{old,new,at}]}.
// Nothing here recovers the old key (nobody has it); it only moves a member's SEAT — their name, their place
// on the roster — onto the new key, so the church doesn't end up with two of the same person and the member
// doesn't come back as a stranger. Old DMs and sealed care records stay unreadable, which is correct.
// Church key or a CURRENT steward may write it (see accept()): an unlisted d-tag falls to the generic member
// rule, and "any member may rewrite it" here would mean any member could seize another member's identity.
const RESEAT_D = D.RESEAT;
const VOICE_D = D.VOICE;      // the by-line under a church notice — d=voice:<churchpub>, church-signed. Cosmetic, never authority.
const STEWARDS_D = D.STEWARDS;   // church-signed steward roster — d=stewards:<churchpub>, content {pubkeys:[…]}; delegates day-to-day church powers to those keys (revocable: owner re-signs without them). Owner-only to edit. See STEWARD-ROSTER-DESIGN.md.
const STEWARDREQ_D = D.STEWARDREQ; // a would-be steward's REQUEST to a church — d=stewardreq:<churchpub>, authored by the requester (openly writable, like a join). The owner reviews + approves it into the roster (owner-only).
// REVOKED-HELPER NOTICE (2026-11-05, helper-delegation) — d=stewardrevoke:<removed helper pub>, CHURCH-SIGNED. When the
// owner revokes a helper the relay stops serving them the church's docs (including the stewards: roster that would tell
// them), so this is a dedicated notice the removed helper can STILL read. PREFIX-DISTINCT from STEWARDS_D
// ('trinityone/stewards:') and STEWARDREQ_D ('trinityone/stewardreq:') — no existing startsWith branch catches it, so it
// is gated by its OWN branch in BOTH accept() (church-key write only, before the member catch-all) and canRead()
// (served to the SUBJECT alone). Declared in scripts/trinity-doc-types.mjs.
const STEWARDREVOKE_D = D.STEWARDREVOKE;
// Meal trains / practical-care module (optional, per-church). care: needs are church/steward/care-team-admin authored;
// careslot: are member-signed offers to help; careskip: are RECIPIENT-only ("I don't need help that day"). See SPINE.md + src/steward-meals.src.js.
// NOTE: 'trinityone/care:' is NOT a prefix of careslot:/careskip: — the colon makes them distinct, so startsWith() is unambiguous.
const MEALS_SETTINGS_D = D.MEALS_SETTINGS; // church-signed config — {enabled, visibility, openedBy, adminGroupId} (single doc, no suffix)
const VERSE_PROMPT_D = D.VERSE_PROMPT;    // the church's verse prompt {ref, note, schedule} — BARE d-tag, one per AUTHOR (kind 30078 is replaceable per pubkey+d), church named by the ['church'] tag on a steward's copy
const ROTA_SETTINGS_D = D.ROTA_SETTINGS;  // church-signed config — {visibility} deciding who may FETCH rota:/runsheet: (single doc, no suffix)
const NEED_D = D.NEED;        // a care need — d=care:<id> (church / steward / care-team admin; or any member when openedBy='member')
const SLOT_D = D.SLOT;    // a member's fill for one (need,date) — d=careslot:<careId>:<iso> (member-signed, addressable per author)
const SKIP_D = D.SKIP;    // recipient marks a day they don't need help — d=careskip:<careId>:<iso> (RECIPIENT-only)
const AVAIL_D = D.AVAIL;  // a member's "I'm here to help" availability — d=careavail:<churchpub> (member-signed, one per member per church; non-minors only)
const CAREREQ_D = D.CAREREQ;  // a member's private "ask for help" request — d=carereq:<id>, ['church',cp]; member-signed, content sealed to the care team. Read-gated to care-team ONLY (like SAFE_D), never the whole church. The care team approves it into a NEED_D or opens a chat.
const CARETEAM_D = D.CARETEAM; // church/steward-signed roster of care-team recipient pubkeys — d=careteam:<churchpub>, content {pubs:[hex,…]}. Public-ish (pubkeys only, no secrets) so a member can seal a carereq: to exactly the care team.
const CAREREQSTATUS_D = D.CAREREQSTATUS; // the care team's resolution of a request — d=carereqstatus:<id>, ['church',cp], ['p',requester]. Care-admin/steward/church-authored; read by the care team AND the p-tagged requester (so they see "approved"/"handled"). Clears the queue + tells the asker.
const CARECHAT_D = D.CARECHAT; // a message in a request's shared care-team↔asker thread — d=carechat:<reqId>:<msgId>, ['church',cp], ['p',requester]. Content sealed to the care team + the asker; read-gated to the care team + the p-tagged asker (+ the author). Member-writable so the asker can reply; the per-member doc cap + client-side decryptability filtering bound spam.
// SAFETY CHECK ("mark as safe" — emergency roll-call after a raid/disaster). A check is one active doc per
// church (church/steward/care-team authored); each member replies with their OWN response doc, whose content
// is NIP-44-encrypted to the check's CREATOR (p-tagged) so even a seized relay can't read who's safe / in danger.
const SAFETY_D = D.SAFETY;  // d=safetycheck:<churchpub> — the active check; gated to members (roster-style)
const SAFE_D   = D.SAFE;         // d=safe:<churchpub> — a member's response; read only by self + the check creator + church/stewards
function toHexPub(s) { if (!s) return null; s = String(s).trim(); if (/^[0-9a-f]{64}$/i.test(s)) return s.toLowerCase(); try { const d = nip19decode(s); return d.type === 'npub' ? d.data : null; } catch { return null; } }
// the relay can host MULTIPLE churches — each manages its own data, scoped by author. Configure via
// CHURCH_NPUB (comma-separated) or relay/church.json ({npub} | {npubs:[…]} | {churches:[{npub}…]}).
const CHURCH_PUBS = new Set();
// A CHURCH IS SHOWN TO ITS OPERATOR BY A PETNAME DERIVED FROM ITS KEY, NEVER BY A NAME IT SUPPLIED.
// Owner's decision 2026-09-04: "I don't even think church names on relays should be that easily
// identifiable.....why have them at all? Do we need them?"
//
// The name did no protocol work — nothing gates, routes or renders on it. It existed for one reason
// (RELAY-AUDIT-2026-07-20 H4): an operator facing rows of bare npubs cannot tell which church to remove,
// and removing the wrong one de-provisions a real congregation. A petname serves that need exactly, needs
// nothing from the church, and is stable across restarts because it is a pure function of the key.
//
// SAY WHAT THIS DOES NOT BUY, because it would be easy to overclaim: the church's name is ALSO in its
// kind-0 profile, in cleartext, and that is public BY DESIGN — a joiner must see which church a code
// belongs to before joining. Measured on a live relay 2026-09-05. So this does NOT stop a seized box
// yielding church names. What it does: removes one plaintext copy, stops the operator's config being a
// compact index of exactly which congregations the box serves, and removes the church-supplied name that
// a church could otherwise rename on somebody else's relay — the question that started this.
// THESE MUST BE DECLARED ABOVE churchPetName, NOT beside relayPetSlug 480 lines further down. `const` is
// hoisted but not initialised, so a call before that line throws a temporal-dead-zone ReferenceError — and
// the startup path that stamps church.json wraps its work in `try {} catch {}`, so the throw was SILENT:
// the relay came up knowing its church, wrote nothing to disk, and /relay-backup then tarred a data dir
// with no church in it. Restore that archive and the box refuses every write while reporting itself
// healthy. Caught by scripts/relay-durability.test.mjs, not by reading.
const _PET_ADJ = ['quiet', 'bright', 'gentle', 'steady', 'faithful', 'humble', 'joyful', 'kind', 'patient', 'bold', 'gracious', 'calm', 'glad', 'warm', 'true', 'sure'];
const _PET_NOUN = ['olive', 'cedar', 'dove', 'anchor', 'lamp', 'vine', 'shepherd', 'harbor', 'beacon', 'reed', 'sparrow', 'willow', 'spring', 'haven', 'ember', 'brook'];
function churchPetName(hex) {
  const h = String(hex || '');
  if (!/^[0-9a-f]{64}$/i.test(h)) return '';
  let x = 0; for (let i = 0; i < h.length; i++) x = (x * 31 + h.charCodeAt(i)) >>> 0;
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
  // FOUR DIGITS, not two. The relay's own slug uses 10-90 because it is a directory HANDLE people type;
  // this label is only ever read, so it can afford the entropy. 16x16x90 = 23,040 buckets collides for ~20%
  // of relays at 100 churches and 97% at 400 (measured by the audit); 16x16x9000 = 2.3M brings 400 churches
  // to about 3%. A collision is cosmetic — nothing routes or gates on the label and the npub is shown beside
  // it — but two identical rows are exactly the confusion this label exists to prevent.
  return cap(_PET_ADJ[x % 16]) + ' ' + cap(_PET_NOUN[(x >>> 4) % 16]) + ' ' + (1000 + (x >>> 9) % 9000);
}
function churchLabel(hex) {
  if (SETTINGS.showChurchNames) { const n = displayName(hex); if (n) return n; }
  return churchPetName(hex);
}
// hex pub -> { by: 'operator' | 'self', at: unix-seconds } — PROVENANCE. Nothing recorded how a church came
// to be on a relay, so an operator faced with rows they never added had no way to tell which were theirs,
// when the others arrived, or which were safe to remove. That is the state that made a bulk delete look
// attractive, and a bulk delete is what silently de-provisioned real congregations. Persisted in church.json.
const CHURCH_META = new Map();
// Churches GRANTED media hosting on this relay (a self-hoster, or one the operator vouches for). A church can be
// provisioned for conversations + text resources WITHOUT this grant. Only consulted when mediaRequiresHost() is on
// (the community-relay policy) — see the blob PUT gate. Grant via church.json ({churches:[{npub,media:true}]} or a
// top-level {media:true}) or the RELAY_MEDIA_CHURCHES env (comma-separated npubs).
const MEDIA_HOSTS = new Set();
const addChurch = (s, name, media, meta) => { const h = toHexPub(s); if (h) { CHURCH_PUBS.add(h); if (media) MEDIA_HOSTS.add(h);
  if (meta && (meta.by || meta.at)) CHURCH_META.set(h, { by: meta.by === 'self' ? 'self' : 'operator', at: meta.at | 0 }); } };
const CHURCH_FILE = join(DATA_DIR,'church.json');
// (re)load the write policy from env + church.json — called at startup and after a browser config save
function loadChurches() {
  CHURCH_PUBS.clear(); MEDIA_HOSTS.clear(); CHURCH_META.clear();
  // RELAY-AUDIT-2026-07-20 C2: CHURCH_NPUB used to be re-applied on EVERY reload, including the one that
  // runs immediately after the operator saves the church list. So a church supplied by env could never be
  // removed from the dashboard: the save wrote church.json without it, loadChurches() put it straight back,
  // and (because the save response echoed the REQUEST) the UI reported success. It also silently wiped that
  // church's display name, since the name only lived in church.json — which is one reason this box's
  // church.json holds 41 churches, 37 of them nameless.
  // The env var is now a SEED, migrated ONCE onto disk. Deliberately not a hard cut-over: a box configured
  // purely by CHURCH_NPUB that also happens to have a church.json (self-registration writes one) would
  // otherwise lose its real church on the next restart, locking out a live congregation. So on the first
  // load after this change we fold env into church.json and stamp `envMigrated`; from then on church.json
  // is the single source of truth and the dashboard governs.
  let envPending = [];
  try { const j = JSON.parse(readFileSync(CHURCH_FILE, 'utf8')); if (!j || !j.envMigrated) envPending = (process.env.CHURCH_NPUB || '').split(','); }
  catch { envPending = (process.env.CHURCH_NPUB || '').split(','); }
  envPending.forEach(s => addChurch(s));
  (process.env.RELAY_MEDIA_CHURCHES || '').split(',').map(s => s.trim()).filter(Boolean).forEach(s => { const h = toHexPub(s); if (h) MEDIA_HOSTS.add(h); });
  try {
    const cj = JSON.parse(readFileSync(CHURCH_FILE, 'utf8'));
    if (cj) { if (cj.npub) addChurch(cj.npub, cj.name, cj.media === true); (cj.npubs || []).forEach(s => addChurch(s)); (cj.churches || []).forEach(c => addChurch(c && (c.npub || c), c && c.name, !!(c && c.media === true), c && { by: c.by, at: c.at })); }
    // ONE-TIME CLEARING OF NAMES AN OLDER BUILD STORED, written through persistChurches — the SAME canonical
    // writer the rest of the file uses — and never by mapping the rows we just read.
    //
    // The first version mapped `cj.churches` and stamped `envMigrated`, and an audit reproduced three faults
    // in that, one of them silent data loss:
    //   · a CHURCH_NPUB-seeded church is in CHURCH_PUBS but NOT in cj.churches, so the rewrite dropped it —
    //     and stamping envMigrated then stopped the env var being folded in again, so on the second boot the
    //     congregation was simply gone and every write of theirs refused;
    //   · `{...c}` over a STRING row (a documented shape) spread it into {"0":"n","1":"p",…}, which the next
    //     boot could not read, dropping that church too;
    //   · the top-level `{npub, name}` shape was never cleared at all.
    // Writing from CHURCH_PUBS + CHURCH_META fixes all three, because that is the state every shape has
    // already been folded into by the lines above.
    const staleRow = cj && Array.isArray(cj.churches) && cj.churches.some(c => c && typeof c.name === 'string' && c.name);
    const staleTop = !!(cj && typeof cj.name === 'string' && cj.name);
    if ((staleRow || staleTop) && CHURCH_PUBS.size) {
      const n = (staleRow ? cj.churches.filter(c => c && c.name).length : 0) + (staleTop ? 1 : 0);
      persistChurches();
      console.log('[relay] cleared ' + n + ' stored church name(s) from church.json — the operator label is now derived from the key');
    }
  } catch {}
}
loadChurches();
// WRITE THE SEED TO DISK, ONCE. CHURCH_NPUB is a seed migrated into church.json — but the migration only ran
// when something else happened to save. A relay set up the way RELAY-SETUP.md documents (env var, never
// touched the dashboard) therefore had NO church.json at all, and /relay-backup tars the data dir — so the
// archive could not contain what was never written.
//
// Restore that archive onto a new box without remembering to set the variable again and the relay comes up
// not knowing which church it serves: it REFUSES EVERY WRITE (accept() returns false while CHURCH_PUBS is
// empty — see the note there), and the congregation cannot read its own membership documents either, because
// note() returns early when CHURCH_PUBS is empty. It reports itself perfectly healthy throughout. Measured:
// 14 documents before, 10 after, all three member: docs and the care slot invisible.
//
// CORRECTED 2026-09-02. This used to say the write policy was OFF and the box was "an open relay — anyone on
// the internet may write", which was true when it was written and is now the reverse of the code: an
// unconfigured box accepts nobody's data. The symptom changed from silently wrong to loudly broken; the
// reason to stamp the church here did not.
//
// Stamping it here means the very next backup carries the church. Idempotent: persistChurches() writes
// envMigrated, and loadChurches() stops folding the env var in once it sees that stamp. AUDIT 2026-08-02.
try {
  if (CHURCH_PUBS.size) {
    let stamped = false;
    try { stamped = !!JSON.parse(readFileSync(CHURCH_FILE, 'utf8')).envMigrated; } catch { stamped = false; }
    if (!stamped) { persistChurches(); console.log('  church registration written to church.json (so a backup can carry it)'); }
  }
} catch (e) {}
// admin token — gates the browser config endpoint (/config), which changes the write policy. Generated
// once and stored 0600. Loopback requests (you're on the box) are trusted; LAN/tunnel must present it.
const ADMIN_FILE = join(DATA_DIR,'admin.json');
let ADMIN_TOKEN = '';
try { ADMIN_TOKEN = JSON.parse(readFileSync(ADMIN_FILE, 'utf8')).token || ''; } catch {}
if (!ADMIN_TOKEN) { ADMIN_TOKEN = randomBytes(24).toString('base64url'); try { writeFileSync(ADMIN_FILE, JSON.stringify({ token: ADMIN_TOKEN }), { mode: 0o600 }); } catch {} }
// One-time backup-download tickets. A plain <a download> navigation can't send an Authorization header, so
// the backup URL used to carry ?token=<ADMIN_TOKEN> — putting the relay's secret into browser history, logs
// and referrers (and tripping Brave's "insecure download" heuristic). A ticket is single-use + 60s-lived, so
// the download URL is inert the moment it's used or expires.
const BACKUP_TICKETS = new Map();   // ticket -> expiry ms
function mintBackupTicket() {
  const now = Date.now();
  for (const [k, exp] of BACKUP_TICKETS) if (exp < now) BACKUP_TICKETS.delete(k);   // sweep expired
  const t = randomBytes(24).toString('base64url');
  BACKUP_TICKETS.set(t, now + 60000);
  return t;
}
function consumeBackupTicket(t) {
  if (!t) return false;
  const exp = BACKUP_TICKETS.get(t);
  if (exp === undefined) return false;
  BACKUP_TICKETS.delete(t);   // one-time, even if expired
  return exp >= Date.now();
}
// Relay identity (for resync): this relay's own Nostr keypair. It proves WHICH relay is asking when it pulls a
// peer for a church's full corpus — a church authorises specific relay pubkeys as its trusted infrastructure
// (see TRUSTED_RELAYS), the same church key that gatekeeps writes. Generated once, stored 0600 (gitignored).
const RELAY_KEY_FILE = join(DATA_DIR,'relay-key.json');
let RELAY_SK = null, RELAY_PUB = '';
try { const k = JSON.parse(readFileSync(RELAY_KEY_FILE, 'utf8')); if (k && k.sk && k.pub) { RELAY_SK = Uint8Array.from(Buffer.from(k.sk, 'hex')); RELAY_PUB = k.pub; } } catch {}
if (!RELAY_SK || !RELAY_PUB) { RELAY_SK = generateSecretKey(); RELAY_PUB = getPublicKey(RELAY_SK); try { writeFileSync(RELAY_KEY_FILE, JSON.stringify({ sk: Buffer.from(RELAY_SK).toString('hex'), pub: RELAY_PUB }), { mode: 0o600 }); } catch {} }
// DATA-DIR GUARD: a fresh folder gets its .trinity-data-dir stamp once its key exists. A pinned folder reaches a
// mint only if it was completely empty at start-up (checkDataDirIdentity refuses any other pinned folder without a key).
if (!existsSync(DATA_DIR_STAMP) && relayKeyPubOnDisk() === RELAY_PUB) writeDataDirStamp(RELAY_PUB);
// a relay-signed NIP-98 (kind-27235) proof bound to url+method+church — how this relay authenticates to a peer's /sync.
function relayProof(url, method, cp) { return 'Nostr ' + Buffer.from(JSON.stringify(finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', url], ['method', method], ['church', cp]], content: '' }, RELAY_SK))).toString('base64'); }
// this relay's OWN claim (control panel → claim a memorable name in a directory): kind-27235 signed by RELAY_SK,
// binding handle+relay-url (+offer when hosting). The SIGNED event is the gossip record — self-verifying, so any
// relay can store + re-share it without trusting the sender. relayNameClaimEvent returns the event; the *Auth
// header form wraps it for the direct POST.
function relayNameClaimEvent(handle, url, offer) {
  const tags = [['u', 'relay-names/claim'], ['method', 'POST'], ['handle', handle], ['relay', url]];
  if (offer && typeof offer === 'object') tags.push(['offer', JSON.stringify(offer)]);
  return finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags, content: '' }, RELAY_SK);
}
function relayNameClaim(handle, url, offer) { return 'Nostr ' + Buffer.from(JSON.stringify(relayNameClaimEvent(handle, url, offer))).toString('base64'); }
// ── C2: PROVING the key, instead of merely stating it ──────────────────────────────────────────────────
// /status and the NIP-11 document both publish RELAY_PUB. NEITHER IS EVIDENCE. They are bare
// strings over an unauthenticated GET, so anyone can copy this box's /status onto their own host and be
// believed to be this box — and every gate built on "which relay is this?" is decoration until that stops.
//
// This is the proof. The caller supplies a fresh 128-bit nonce; the answer is a kind-27235 event signed by
// RELAY_SK binding that nonce, this relay's own public URL and the time. The same shape and the same key as
// relayProof()/relayNameClaimEvent() above — nothing new is invented here, it is exposed to clients.
// A host that only copied /status cannot answer, because answering needs the secret key. A host that once
// CAPTURED a valid answer cannot re-use it, because the nonce inside it is not the one the next caller asked.
//
// THE ADDRESSES THIS BOX ANSWERS AT, and the reason this is not the Host header any more.
//
// A host that FORWARDS /relay-identity to a real relay used to pass the proof straight back: it learned no
// key and forged nothing, yet the corpus and every member's IP landed on a box running a reverse proxy
// rather than our software. That is the whole "only TrinityOne software talks to TrinityOne software" rule
// defeated by nginx. The client half of the fix compares the address it dialled against the one signed here
// (relay-identity.src.js); this half is what makes that comparison mean anything, because a `Host` header is
// chosen by whoever is in front of us — a forwarder can simply send our own name.
//
// SO: a box declares the addresses it answers at, signs the DIALLED one only when it is one of them, and
// refuses otherwise. Refusing rather than falling back is the point — a relay that signs a host it cannot
// vouch for is the forwarding hole verbatim.
//
// FULL wss:// URLs, INCLUDING THE PATH. Clients dial `wss://host/relay`; a bare `proto://host` can never
// compare equal to that under normalizeURL, and "fixing" that by comparing host-only would re-admit a
// forwarder sitting on another port or path of a legitimate host. Declare what a client actually dials.
//
// NEVER SEEDED FROM `relay/origin`. That file is this box's UPDATE origin — the master a satellite pulls
// code from (scripts/relay-update.sh, "no update origin is configured for this relay"). Seeding from it
// would make every satellite declare and sign its MASTER's address, fleet-wide.
//
// MORE THAN ONE ENTRY IS NORMAL: our own shared box is reached at a Cloudflare name and a Tailscale name and
// is one machine. Loopback is added automatically so the Suite's first run and the test harness — which
// learns its port at spawn and cannot declare it in advance — are not asked to configure anything.
const RELAY_ADDRESSES_FILE = join(DATA_DIR, 'relay-addresses.json');
// A BOX ALREADY KNOWS ITS OWN PUBLIC ADDRESS, so do not make an operator type it.
//
// This is the half that was missing when §1 landed, and the audit was right that it would have been a
// fleet-wide silent outage: nothing anywhere created relay-addresses.json, so every relay would have refused
// every non-loopback caller while `/status` on localhost stayed green and the update reported success.
//
// The relay already computes its own public URL to claim its directory handle — the Cloudflare quick tunnel
// it spawned, the Tailscale funnel, or RELAY_PUBLIC_URL. That is the same fact the address declaration
// needs, so it is taken from there and the file becomes the escape hatch for the unusual case rather than
// the mechanism. Nothing to configure on the Suite, on a8, or in a test.
//
// TAILSCALE IS ASYNC AND THIS IS NOT: `tsState()` does I/O, and this runs inside a request. So it is
// refreshed in the background and read from a cache here. A miss costs a refusal at that address until the
// first refresh lands, never a wrong answer.
let _tsPublicWss = '';
async function _refreshPublicAddress() {
  try { const st = await tsState(); _tsPublicWss = String((st && st.relayWss) || '').trim(); } catch {}
  // Say what this box declares as soon as the answer can be honest — see logDeclaredAddresses. It dedupes on
  // the public set, so the refresh timer below is silent until something genuinely moves.
  try { logDeclaredAddresses(); } catch (e) {}
}
// THE FIRST REFRESH IS THE ONE THE STARTUP LINE WAITS FOR. A Tailscale funnel box learns its public address
// from an external command that takes seconds; printing "no public address declared" before that answer
// arrives would be a false alarm on exactly the deployment the warning exists to protect.
const _firstPublicRefresh = _refreshPublicAddress();
setInterval(_refreshPublicAddress, 5 * 60 * 1000).unref?.();

function _declaredAddresses() {
  let list = [];
  try {
    const raw = JSON.parse(readFileSync(RELAY_ADDRESSES_FILE, 'utf8'));
    if (Array.isArray(raw)) list = raw;
    else if (raw && Array.isArray(raw.addresses)) list = raw.addresses;
  } catch {}
  const out = [];
  for (const u of list) { const s = String(u || '').trim(); if (s) out.push(s); }
  // The addresses this box reaches the world by, from the same source its directory claim uses.
  for (const u of [cfPublicWss(), _tsPublicWss, String(process.env.RELAY_PUBLIC_URL || '').trim()]) {
    const v = String(u || '').trim();
    if (!v) continue;
    out.push(v);
    // A public address is normally published WITH the /relay path and dialled that way; accept the bare
    // origin too, because a caller that dials the root is asking the same box the same question.
    out.push(v.replace(/\/relay\/?$/i, ''));
  }
  // Loopback, always: the console that a Suite box serves dials its own port before anything is configured.
  for (const a of AUTO_LOOPBACK_ADDRESSES) out.push(a);
  // THE ADDRESSES THIS BOX ANSWERS TO ON THE LOCAL NETWORK, when the operator has opted into LAN access.
  for (const a of _lanAddresses()) out.push(a);
  return out;
}
// ── "Let phones on this wifi connect directly" ────────────────────────────────────────────────────────────
// The Suite's LAN toggle makes the relay LISTEN on the network (RELAY_HOST=0.0.0.0, set by main.rs from the
// `lan-access` marker). Nothing declared a LAN address, so the relay then answered HTTP 421
// "this relay does not declare the address you dialled" to every phone on that wifi — and the websocket
// still connected, so the ungated reads kept painting while every gated read and every publish failed.
// Partial, not an outage, which is this codebase's worst failure class. Measured by audit 2026-09-14:
//     Host: 192.168.1.50:28911  ->  421 undeclared-address
//
// ⚠ DECLARING AN ADDRESS OPENS NOTHING. The socket is already listening — the toggle did that. This only
// stops the relay lying about where it can be reached. Owner's decision, 2026-09-14: simple, "so long as
// it's secure".
//
// ⚠ PRIVATE RANGES ONLY, AND THAT IS THE SECURITY OF IT. A Suite installed on a rented server has a PUBLIC
// address; declaring that would advertise a publicly reachable relay nobody asked for, from a toggle whose
// words are "phones on this wifi". So: RFC1918 and link-local v4, unique-local and link-local v6, and
// nothing else. A box that wants a public address has three deliberate ways to say so already
// (relay-addresses.json, the Cloudflare tunnel, RELAY_PUBLIC_URL) and they are untouched.
//
// ⚠ COMPUTED PER CALL, NOT AT START-UP, so a new address from the router takes effect with no restart:
// _declaredAddresses() is already read fresh on every request, and this is a local syscall with no network
// cost. `_lanCache` exists only so a burst of requests does not re-enumerate interfaces; 30s is well inside
// a DHCP lease change.
//
// ⚠ ONLY WHEN THE OPERATOR ASKED. Gated on the same `lan-access` marker main.rs reads, so a relay that was
// never opted in declares nothing new — and a server (which sets no RELAY_HOST and binds 0.0.0.0 by
// default) is not silently given LAN declarations it never wanted.
const LAN_TTL_MS = 30000;
let _lanCache = { at: 0, list: [] };
function _lanIsPrivate(a) {
  if (!a || a.internal) return false;
  const ip = String(a.address || '');
  if (a.family === 'IPv4' || a.family === 4) {
    const p = ip.split('.').map(Number);
    if (p.length !== 4 || p.some(n => !Number.isFinite(n))) return false;
    if (p[0] === 10) return true;                               // 10/8
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;   // 172.16/12
    if (p[0] === 192 && p[1] === 168) return true;               // 192.168/16
    if (p[0] === 169 && p[1] === 254) return true;               // 169.254/16 link-local
    return false;
  }
  const v6 = ip.toLowerCase();
  if (/^f[cd]/.test(v6)) return true;                            // fc00::/7 unique-local
  if (/^fe[89ab]/.test(v6)) return true;                         // fe80::/10 link-local
  return false;
}
function _lanAddresses() {
  // The marker is what the panel writes and main.rs reads. No marker, no LAN declarations.
  let opted = false;
  try { opted = existsSync(join(DATA_DIR, 'lan-access')); } catch { opted = false; }
  if (!opted) return [];
  const now = Date.now();
  if (now - _lanCache.at < LAN_TTL_MS) return _lanCache.list;
  const out = [];
  try {
    const ifaces = networkInterfaces();
    for (const name of Object.keys(ifaces || {})) {
      for (const a of (ifaces[name] || [])) {
        if (!_lanIsPrivate(a)) continue;
        // A v6 literal is dialled in brackets, and a link-local one carries a %scope the caller will not
        // have typed — strip it, or the declared string can never match what a phone dials.
        const host = (a.family === 'IPv4' || a.family === 4)
          ? a.address
          : '[' + String(a.address).replace(/%.*$/, '') + ']';
        out.push('ws://' + host + ':' + PORT + '/relay');
        out.push('ws://' + host + ':' + PORT);
      }
    }
  } catch {}
  _lanCache = { at: now, list: out };
  return out;
}
// The loopback entries this box adds FOR ITSELF, listed once so that "did anybody actually declare a public
// address, or is this just the automatic list?" is answerable by comparison rather than by guessing from the
// shape of a hostname.
//
// DELIBERATELY NOT "is this IP in 127.0.0.0/8". That question has a different answer from the one that
// matters. What matters is whether a HUMAN OR A TUNNEL put an address here: an operator who writes
// `ws://127.0.0.2:8000/relay` into relay-addresses.json meant it, and it answers, so it should be probed like
// any other declaration. An address nobody chose — the two forms of each of these three hosts — is the one
// that cannot tell you anything about whether members can reach this box.
const AUTO_LOOPBACK_ADDRESSES = ['127.0.0.1', 'localhost', '[::1]'].flatMap(
  (h) => ['ws://' + h + ':' + PORT + '/relay', 'ws://' + h + ':' + PORT]);
// Compare the way the client's pool does: normalizeURL() strips a trailing slash, drops :80/:443, lowercases
// and maps http/https onto ws/wss. A raw string compare that differs only by a trailing slash misses
// SILENTLY, and three occurrences of exactly that trap are already recorded in this codebase.
// MUST NORMALISE IDENTICALLY TO relayAddrKey IN src/relay-identity.src.js. The two sides compare the same
// address and a difference between them is not a mismatch anyone can see — it is a correct relay silently
// refused. Measured 2026-09-02: keeping the scheme here while the client dropped it failed 8 legitimate
// cases in an-invite-cannot-choose-your-relay.test.mjs, because an invite must carry wss:// while a
// loopback declaration is ws://.
//
// SCHEME IS EXCLUDED, HOST/PORT/PATH ARE NOT. The same box is legitimately reached wss:// through a tunnel
// that terminates TLS and ws:// on the loopback behind it. Host, port and path are the boundary — keeping
// the PATH is what stops a proxy on another path of a legitimate host inheriting its identity. Refusing
// cleartext ws:// is a separate rule on the dialled URL, not smuggled into an equality test.
function _addrKey(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  s = s.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  try {
    const p = new URL(s);
    const port = (p.port === '80' && p.protocol === 'ws:') || (p.port === '443' && p.protocol === 'wss:') ? '' : p.port;
    const path = p.pathname.replace(/\/+$/, '');
    return p.hostname.toLowerCase() + (port ? ':' + port : '') + path;
  } catch { return s.toLowerCase().replace(/^wss?:\/\//, '').replace(/\/+$/, ''); }
}
// ── DID ANYBODY DECLARE A PUBLIC ADDRESS, AND DID THEY MEAN NOT TO? ────────────────────────────────────
//
// AUDIT 2026-09-02. The refusal above is correct and the operational half around it was not. `/status` on
// loopback stayed green, the update script reported "relay healthy", and a box behind a NAMED cloudflared
// tunnel — which is what our own shared relay runs — declared loopback and nothing else, because
// cfPublicWss() can only ever recognise a *quick* tunnel's trycloudflare.com URL. Every member 421ed, every
// check green. Silent success is what let that hide, so this box now says what it declares, out loud, and
// the update refuses to pass a box that cannot say it meant it.
//
// LOOPBACK-ONLY IS A LEGITIMATE DEPLOYMENT. A church running the desktop Suite on one machine, or a relay on
// a LAN with no public road at all, is a real and supported thing. It is indistinguishable AT STARTUP from a
// public relay nobody configured — the distinguishing evidence only arrives when somebody dials a public
// Host, which may be days later. So this warns and serves; the hard failure lives in relay-update.sh, where
// it is recoverable, and where an operator is present.
const _loopbackKeys = new Set(AUTO_LOOPBACK_ADDRESSES.map(_addrKey));
// The addresses somebody actually chose for this box — the declared set minus the automatic loopback list.
function _publicDeclaredAddresses() {
  const seen = new Set(), out = [];
  for (const u of _declaredAddresses()) {
    const k = _addrKey(u);
    if (!k || _loopbackKeys.has(k) || seen.has(k)) continue;
    seen.add(k); out.push(u);
  }
  return out;
}
// "I am a LAN box and I mean it." Env var for a service unit, file flag for a box configured by hand; either
// is enough. Present → silence. Absent, with no public address → the next UPDATE fails, which is the only
// place this can be a hard stop without bricking the console an operator would use to fix it.
function _loopbackOnlyOptIn() {
  if (/^(1|true|yes|on)$/i.test(String(process.env.RELAY_LOOPBACK_ONLY || '').trim())) return true;
  try { const raw = JSON.parse(readFileSync(RELAY_ADDRESSES_FILE, 'utf8')); if (raw && raw.loopbackOnly === true) return true; } catch {}
  return false;
}
// SAY IT AT STARTUP, EVERY TIME, AND SAY IT AGAIN WHEN IT CHANGES. Tailscale is async and a quick tunnel may
// open minutes after boot, so the first line a box prints can be honestly loopback-only and stop being true
// later; printing only once would replace a silent wrong answer with a stale one.
let _lastDeclaredLine = null;
function logDeclaredAddresses(why) {
  const pub = _publicDeclaredAddresses();
  const line = pub.join(' ');
  if (_lastDeclaredLine === line) return;      // nothing changed — do not fill an operator's journal
  _lastDeclaredLine = line;
  try {
    console.log(`[relay] declares ${pub.length + AUTO_LOOPBACK_ADDRESSES.length} address(es)` + (why ? ` (${why})` : '') +
      `\n  public: ${pub.length ? pub.join(', ') : '(none)'}` +
      `\n  loopback: ${AUTO_LOOPBACK_ADDRESSES.join(', ')}`);
    if (!pub.length && !_loopbackOnlyOptIn()) {
      // The consequence, not the configuration. An operator reading a journal at 11pm needs to know what
      // BREAKS, and "relay-addresses.json not found" does not say that anyone is cut off.
      console.error('[relay] ⚠ NO PUBLIC ADDRESS DECLARED — this relay will refuse every member who is not on this machine.' +
        '\n  They will be told it does not declare the address they dialled (HTTP 421), while this box goes on reporting itself healthy.' +
        `\n  Fix: set RELAY_PUBLIC_URL=wss://your.host/relay in the service environment, or list the addresses in ${RELAY_ADDRESSES_FILE}.` +
        '\n  If this really is a loopback/LAN-only relay, say so with RELAY_LOOPBACK_ONLY=1 (or {"loopbackOnly":true} in that file) — otherwise its next update will fail.');
    }
  } catch (e) {}
}
// The dialled address, as a full ws(s):// URL with the path the client used, or '' if this box does not
// declare it. '' means REFUSE — never sign.
function relayIdentityUrl(req, want4) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const host = String(req.headers['host'] || '').trim();
  if (!host) return '';
  const declared = _declaredAddresses();
  // MATCH ON HOST+PORT+PATH; SIGN WITH THE SCHEME THE CALLER USED.
  //
  // The security boundary is the host, port and path — those are what a forwarder cannot fake, because it
  // would have to be declared here to be signed at all. The SCHEME is not a boundary and must not be one: the
  // same box is legitimately dialled `wss://` through a tunnel that terminates TLS and `ws://` on the loopback
  // that the tunnel forwards to, and an invite is REQUIRED to carry wss://. Signing a fixed scheme therefore
  // refuses a correct relay for a cosmetic difference — measured: it failed 8 real cases in
  // an-invite-cannot-choose-your-relay.test.mjs, every one of them a legitimate box.
  //
  // A forwarder asserting `x-forwarded-proto` gains nothing: it can choose which scheme we echo, never which
  // host we will sign, and the client compares the whole thing against the address it dialled.
  const want = host.toLowerCase();
  const scheme = (proto === 'https' || proto === 'wss') ? 'wss:' : 'ws:';
  // `for=` IS THE PATH BINDING, and it exists because this request cannot otherwise see one. The caller
  // dials a SOCKET at `wss://host/relay`; the identity request that arrives here is a different HTTP request
  // to `/relay-identity`, carrying no trace of the socket path. Without the caller naming it, a relay can
  // only ever bind host+port — and a forwarder on another PATH of a legitimate host would inherit that
  // relay's identity, which is the quiet half of the forwarding hole.
  //
  // So the caller states the address it is about to trust, and this box signs it ONLY if it is one of the
  // addresses it declares. Declared is still the boundary; `for` only chooses among declared entries and can
  // never introduce one. A caller that omits it (an older client) gets the host match, which is what this
  // did before and is strictly no worse.
  // `for` IS NOT CHECKED AGAINST THE ARRIVING Host, DELIBERATELY. It selects among addresses this box has
  // already declared and can never introduce one, and the caller's own comparison is what binds the answer
  // to what it dialled — so a forwarder asking for a declared address gets a proof naming THAT address,
  // which is not the address the client dialled, and is refused. Requiring the two to agree would instead
  // break every legitimate deployment whose proxy rewrites Host to an internal name, which is common.
  if (want4) {
    const wantKey = _addrKey(want4);
    for (const d of declared) if (_addrKey(d) === wantKey) {
      // The declared entry parsed cleanly when we keyed it; parse THAT rather than the caller's string, and
      // fail closed if it somehow does not — a malformed `for` must never reach `new URL` unguarded and
      // turn a refusal into a 500.
      return scheme + '//' + _addrKey(d);
    }
    return '';   // named an address this box does not declare → refuse, never fall back to the host match
  }
  for (const d of declared) {
    const k = _addrKey(d);
    if (!k) continue;
    const kHost = k.split('/')[0];
    if (kHost !== want) continue;
    return scheme + '//' + k;
  }
  return '';
}
function relayIdentityEvent(nonce, url) {
  return finalizeEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000),
    tags: [['u', 'relay-identity'], ['method', 'GET'], ['nonce', nonce], ['relay', url]], content: '' }, RELAY_SK);
}
// ── Relay name directory (Phase 2): a memorable handle a steward can TYPE to connect a church to a relay,
// instead of a wss:// URL. Any gateway can serve a directory; in practice relays register with the shared
// community host and consoles resolve there. A claim is SIGNED by the relay's own identity key, so a handle is
// owned by the first relay pubkey to take it and only that key can re-point it. Resolution is public.
const RELAY_NAMES_FILE = join(DATA_DIR, 'relay-names.json');
let RELAY_NAMES = {};
try { RELAY_NAMES = JSON.parse(readFileSync(RELAY_NAMES_FILE, 'utf8')) || {}; } catch {}
function saveRelayNames() { try { const tmp = RELAY_NAMES_FILE + '.tmp'; writeFileSync(tmp, JSON.stringify(RELAY_NAMES, null, 2) + '\n'); renameSync(tmp, RELAY_NAMES_FILE); } catch {} }
// pub → handle reverse index (one handle per relay key) so applyClaimRecord is O(1), not an O(n) scan per record.
const _handleByPub = new Map();
const _lastAtByPub = new Map();   // pubkey -> highest created_at ever accepted from it (monotonic; defeats replaying a released handle's old claim)
const RELAY_NAMES_CAP = 20000;    // hard cap on directory size — a flood of valid claims can't grow the map/disk without bound
for (const [h, r] of Object.entries(RELAY_NAMES)) if (r && r.pub) { _handleByPub.set(r.pub, h); if ((r.at || 0) > (_lastAtByPub.get(r.pub) || 0)) _lastAtByPub.set(r.pub, r.at || 0); }
// Debounce the whole-file directory write: a gossip merge of many records does ONE write, not one per record.
let _relayNamesDirty = false;
function scheduleSaveRelayNames() { if (_relayNamesDirty) return; _relayNamesDirty = true; setTimeout(() => { _relayNamesDirty = false; saveRelayNames(); }, 1000); }
const _handleRe = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;   // 3–32 chars, lowercase alnum + inner hyphens
// verify a claim: Authorization 'Nostr <base64 kind-27235 event>' signed by a relay key, tags bind handle+relay.
// Verify a directory record (signed claim event) on its own merits — no request context needed, so the SAME
// check works for a direct POST and for a record gossiped in from a peer. maxAgeSec bounds freshness (strict for
// a live claim = anti-replay; generous/absent for gossip, where latest-wins by created_at prevents rollback).
function verifyClaimEvent(ev, maxAgeSec) {
  try {
    if (!ev || ev.kind !== 27235 || !verifyEvent(ev)) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    // SECURITY-2026-07-13: reject FUTURE-dated claims on EVERY path (incl. gossip merge, which passes maxAgeSec=0).
    // applyClaimRecord is latest-wins by created_at, so a year-3000 claim would be permanently unbeatable — it locks
    // a handle forever and stops the real relay re-pointing its own name. 5-min skew tolerance.
    if ((ev.created_at || 0) > nowSec + 300) return null;
    if (maxAgeSec && Math.abs(nowSec - (ev.created_at || 0)) > maxAgeSec) return null;
    const tag = (n) => (ev.tags.find(t => Array.isArray(t) && t[0] === n) || [])[1];
    const handle = String(tag('handle') || '').toLowerCase();
    const url = String(tag('relay') || '');
    if (!_handleRe.test(handle) || !/^wss?:\/\/.+/i.test(url)) return null;
    let offer; try { const o = tag('offer'); if (o) { const p = JSON.parse(o); offer = { open: !!p.open, churches: (p.churches | 0), region: String(p.region || '').slice(0, 40), operator: String(p.operator || '').slice(0, 64) }; } } catch {}
    return { handle, url, pub: ev.pubkey, at: ev.created_at || 0, offer, ev };
  } catch { return null; }
}
// header form of the above (direct POST): parse Authorization: Nostr <b64 event>, verify, require it bind THIS
// handle+url. Returns the claiming relay pubkey or null. Kept so the existing /relay-names/claim path is intact.
function _verifyRelayClaim(req, handle, relayUrl) {
  const h = req.headers['authorization'] || '';
  if (!/^Nostr /i.test(h)) return null;
  let ev; try { ev = JSON.parse(Buffer.from(h.slice(6), 'base64').toString('utf8')); } catch { return null; }
  const rec = verifyClaimEvent(ev, 120);
  if (!rec || rec.handle !== String(handle).toLowerCase() || rec.url !== relayUrl) return null;
  return ev;   // the verified signed event (caller merges it via applyClaimRecord)
}
// Merge a verified record into the local directory, LATEST-WINS per relay key. Old/replayed claims can't roll a
// name back, and a name stays owned by its first key — so the mirror converges no matter what order records
// arrive. Returns true if it changed the table.
function applyClaimRecord(rec) {
  if (!rec || !rec.handle) return false;
  // SECURITY-2026-07-13: per-key MONOTONIC created_at. The old guards only compared against the record stored under
  // the SAME handle, so replaying a relay's OLD (already-released) handle claim hit an EMPTY slot, passed both guards,
  // and DELETED the key's current handle (rolling it back + freeing the new name for a squatter). Require every record
  // to be strictly newer than anything we've accepted from this key, whatever handle it names — releasing is now
  // monotonic and a replayed old claim is rejected.
  if ((_lastAtByPub.get(rec.pub) || 0) >= rec.at) return false;
  const existing = RELAY_NAMES[rec.handle];
  if (existing && existing.pub !== rec.pub) return false;             // name owned by another key — first-claim-wins
  const prev = _handleByPub.get(rec.pub);                             // this key's previous handle — release it (one handle per relay)
  if (prev && prev !== rec.handle) delete RELAY_NAMES[prev];
  RELAY_NAMES[rec.handle] = { url: rec.url, pub: rec.pub, at: rec.at, ...(rec.offer ? { offer: rec.offer } : {}), ev: rec.ev };
  _handleByPub.set(rec.pub, rec.handle);
  _lastAtByPub.set(rec.pub, rec.at);
  // DoS: bound the directory. If a flood pushed us over the cap, evict the oldest entries (by claim time) — a relay
  // that still cares re-claims on its next gossip tick (fresh created_at), so eviction is self-healing.
  const keys = Object.keys(RELAY_NAMES);
  if (keys.length > RELAY_NAMES_CAP) {
    keys.sort((a, b) => (RELAY_NAMES[a].at || 0) - (RELAY_NAMES[b].at || 0));
    for (let i = 0; i < keys.length - RELAY_NAMES_CAP; i++) { const h = keys[i]; const pub = RELAY_NAMES[h] && RELAY_NAMES[h].pub; delete RELAY_NAMES[h]; if (pub && _handleByPub.get(pub) === h) _handleByPub.delete(pub); }
  }
  scheduleSaveRelayNames();
  return true;
}
// Where THIS relay registers its name + where consoles resolve names. Defaults to the shared community host;
// a church can self-host a directory by pointing RELAY_DIRECTORY at its own gateway.
const DIRECTORY = (process.env.RELAY_DIRECTORY || 'https://app.trinityone.church').replace(/\/+$/, '');
// Directory peers this relay mirrors with — the shared hosts plus any RELAY_DIRECTORY_PEERS override. Each relay
// pulls every peer's records and merges them, so the whole name/offer directory lives on ALL of them, not one.
const DIRECTORY_PEERS = [...new Set([
  DIRECTORY, 'https://app.trinityone.church',   // ts.net peer removed 2026-11-10 (D0): retired/dead Tailscale path to the same box
  ...(process.env.RELAY_DIRECTORY_PEERS || '').split(',').map(s => s.trim()).filter(Boolean),
].map(u => u.replace(/\/+$/, '')))];
const MYNAME_FILE = join(DATA_DIR, 'relay-myname.json');
let MY_RELAY_NAME = ''; try { MY_RELAY_NAME = JSON.parse(readFileSync(MYNAME_FILE, 'utf8')).handle || ''; } catch {}
// ── Cloudflare quick tunnel (desktop "go public", no account): spawn cloudflared, capture its trycloudflare.com
// URL, and re-point the relay's directory name at it — so members connect by a stable NAME even though the
// quick-tunnel URL changes on each start. CLOUDFLARED_BIN is set by the desktop app to its bundled binary.
const CLOUDFLARED_BIN = process.env.CLOUDFLARED_BIN || 'cloudflared';
const TUNNEL_FLAG = join(DATA_DIR, 'tunnel-on');   // presence = "stay public": re-open the tunnel on every boot
const CF_LOG_FILE = join(DATA_DIR, 'cloudflared.log');   // full transcript of the last tunnel attempt (for diagnosing)
let CF_CHILD = null, CF_URL = '', CF_TAIL = [], CF_STARTING = null;   // CF_TAIL: ring buffer of log lines; CF_STARTING: in-flight start promise (dedupes concurrent starts)
function cfLog(s) { const line = String(s); for (const ln of line.split(/\r?\n/)) { if (ln.trim()) CF_TAIL.push(ln.trim()); } while (CF_TAIL.length > 40) CF_TAIL.shift(); try { appendFileSync(CF_LOG_FILE, line); } catch {} }
// Turn cloudflared's own log tail into a human hint about WHY the tunnel didn't hold. VPNs block the QUIC (UDP)
// path; a firewall / antivirus can block cloudflared's outbound entirely (it prints the URL, then can't keep the
// connection and exits "no more connections active"). Missing binary is a build problem.
function cfErrorHint() {
  const t = CF_TAIL.join('\n');
  if (/no more connections active|failed to (dial|connect)|context deadline|timeout|refused|unreachable|ERR /i.test(t))
    return 'the tunnel couldn’t stay connected. A VPN, firewall, or antivirus is likely blocking cloudflared — allow it through your firewall (or turn your VPN off) and click again.';
  return 'couldn’t reach Cloudflare — a VPN or firewall may be blocking it. Try turning your VPN off and click again.';
}
function cfPublicWss() { return CF_URL ? CF_URL.replace(/^https/i, 'wss') + '/relay' : ''; }
// What this relay tells the directory about hosting: `open` = actually accepting new churches now (operator
// opted in to offer, not invite-only, under cap). The directory lists open relays so another church's Auto-find
// can DISCOVER this relay without knowing its name. churches/region/operator are load + contact hints.
function offerMeta() {
  const full = !!(OFFER_CAP && CHURCH_PUBS.size >= OFFER_CAP);
  const open = (OFFER_OPEN || SETTINGS.offerHosting) && !SETTINGS.inviteOnly && !full;
  return { open, churches: CHURCH_PUBS.size, ...(OFFER_REGION ? { region: OFFER_REGION } : {}), ...(OFFER_OPERATOR ? { operator: OFFER_OPERATOR } : {}) };
}
async function reclaimRelayName() {   // re-point the claimed name at the current public URL (needs both) + refresh the offer
  if (!MY_RELAY_NAME || !CF_URL) return;
  const wss = cfPublicWss();
  const auth = relayNameClaim(MY_RELAY_NAME, wss, offerMeta());   // one signed claim (carries the offer); post to every directory peer
  await Promise.allSettled(DIRECTORY_PEERS.map(peer => fetch(peer + '/relay-names/claim', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': auth }, body: JSON.stringify({ handle: MY_RELAY_NAME, url: wss }), signal: AbortSignal.timeout(8000) }).catch(() => {})));
}
// Gossip pull: fetch every directory peer's signed records and merge them, so this relay mirrors the whole
// name/offer directory. Runs shortly after boot and on a timer. Records are self-verifying + latest-wins, so
// pulling from anyone is safe and order-independent.
const _gossipSince = {};   // per-peer high-water (max verified created_at seen) → pull only newer records next time
async function gossipDirectory() {
  for (const peer of DIRECTORY_PEERS) {
    try {
      const r = await fetch(peer + '/relay-names/sync?since=' + (_gossipSince[peer] || 0), { signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const j = await r.json();
      for (const ev of (j.records || []).slice(0, 5000)) {
        const rec = verifyClaimEvent(ev, 0);
        if (rec) { applyClaimRecord(rec); if (rec.at > (_gossipSince[peer] || 0)) _gossipSince[peer] = rec.at; }
      }
    } catch {}
  }
}
try { setTimeout(() => { gossipDirectory().catch(() => {}); }, 10000); setInterval(() => { gossipDirectory().catch(() => {}); }, 120000); } catch {}
// the relay's pet-name as a directory handle slug (matches the client's stewardNameFor, lower-cased + hyphens),
// so going public can auto-claim a memorable name with zero steps — e.g. "Quiet Dove 45" -> "quiet-dove-45".
function relayPetSlug() { const h = RELAY_PUB; if (!/^[0-9a-f]{64}$/i.test(h)) return ''; let x = 0; for (let i = 0; i < h.length; i++) x = (x * 31 + h.charCodeAt(i)) >>> 0; return _PET_ADJ[x % 16] + '-' + _PET_NOUN[(x >>> 4) % 16] + '-' + (10 + (x >>> 9) % 90); }
function startCloudflared() {
  if (CF_CHILD && CF_URL) return Promise.resolve({ ok: true, url: CF_URL });   // already public — don't spawn again
  if (CF_STARTING) return CF_STARTING;   // a start is already in flight (e.g. boot auto-reopen) — join it, never spawn a 2nd tunnel
  CF_STARTING = new Promise((resolve) => {
    const settle = (r) => { CF_STARTING = null; resolve(r); };
    try { writeFileSync(CF_LOG_FILE, ''); } catch {}    // fresh transcript per attempt
    CF_TAIL = [];
    // Let cloudflared auto-pick its transport (default): it prechecks connectivity and uses QUIC where it can,
    // falling back to HTTP/2 over ordinary HTTPS where UDP is blocked (e.g. behind a VPN). --edge-ip-version auto
    // lets it try IPv4 and IPv6 edges.
    let child; try { child = spawn(CLOUDFLARED_BIN, ['tunnel', '--no-autoupdate', '--edge-ip-version', 'auto', '--url', 'http://localhost:' + PORT], { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { settle({ ok: false, error: 'cloudflared isn’t bundled with this build — reinstall the latest Suite.' }); return; }
    CF_CHILD = child;
    let done = false, url = '', registered = false;
    // Success is NOT "the URL string appeared" — cloudflared prints the trycloudflare URL up front, BEFORE the
    // edge connection is up. If the connection then fails the child exits and the tunnel is dead. So we only
    // declare victory once we see a "Registered tunnel connection" line AND we have the URL.
    const finishOk = () => {
      if (done) return; done = true; CF_URL = url;
      try { writeFileSync(TUNNEL_FLAG, '1'); } catch {}
      if (!MY_RELAY_NAME) { MY_RELAY_NAME = relayPetSlug(); try { writeFileSync(MYNAME_FILE, JSON.stringify({ handle: MY_RELAY_NAME }) + '\n'); } catch {} }
      reclaimRelayName();
      try { logDeclaredAddresses('quick tunnel opened'); } catch (e) {}   // the declared set just gained a public road
      settle({ ok: true, url: CF_URL });
    };
    const onData = (d) => {
      const s = String(d); cfLog(s);
      const m = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i); if (m) url = m[0];
      if (/Registered tunnel connection|Connection [0-9a-f-]+ registered/i.test(s)) registered = true;
      if (url && registered) finishOk();
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    // A dead pipe on Windows emits 'error' on the stdio stream itself; with no listener Node throws and takes the
    // WHOLE relay down. Swallow those — they're never fatal to the relay.
    child.stdout.on('error', () => {}); child.stderr.on('error', () => {});
    // Only clear shared state if it's OUR child that died — a stale/duplicate tunnel exiting must not wipe a live one.
    child.on('exit', () => { if (CF_CHILD === child) { CF_CHILD = null; CF_URL = ''; } if (!done) { done = true; settle({ ok: false, error: cfErrorHint() }); } });
    child.on('error', (e) => { if (CF_CHILD === child) CF_CHILD = null; if (!done) { done = true; settle({ ok: false, error: String((e && e.message) || e) }); } });
    setTimeout(() => { if (!done) { done = true; try { if (child) child.kill(); } catch {} if (CF_CHILD === child) CF_CHILD = null; settle({ ok: false, error: cfErrorHint() }); } }, 30000);
  });
  return CF_STARTING;
}
// ── Self-healing tunnel watchdog (SPEC §3). A quick tunnel can die AT THE EDGE (its trycloudflare name
// goes NXDOMAIN, or Cloudflare answers 530/1033 "origin unreachable") while the local cloudflared child
// stays alive, so the box advertises a dead address for ever. The watchdog probes OUR OWN current public
// url FROM THE OUTSIDE (never loopback — loopback passes while the edge is dead), and on N consecutive
// failures heals: kill the dead child FIRST, respawn (only a fresh process mints a new url), reclaim OUR
// name. The real decision lives in ./relay-selfheal.mjs (dependency-injected so it is testable without a
// tunnel or the network); this wires the real side-effects.
//
// (1) External edge probe of our own url. A response that routes to our origin = reachable; a Cloudflare
//     edge error (530/1033/1016) = origin/tunnel dead; a DNS/connection failure throws = dead.
async function probeOwnPublicUrl(url) {
  try {
    const r = await fetch(url.replace(/\/+$/, '') + '/status', { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (r.status === 530 || r.status === 1033 || r.status === 1016) return { ok: false, status: r.status };   // edge up, origin tunnel dead (transient within the N-window)
    return { ok: true, status: r.status };   // any ordinary response proves the edge routed to us
  } catch { return { ok: false, status: 0 }; }
}
// (3) Known-good control probe: distinguishes "my tunnel is dead" from "my uplink/internet is down /
//     box asleep". If BOTH our url and a canonical url fail, the uplink is down and we must NOT restart.
//     Any response (even a 404) proves DNS+TLS+uplink work; two endpoints so one being down isn't mistaken
//     for our own uplink being down.
async function controlUrlReachable() {
  for (const u of [DIRECTORY + '/status', 'https://www.cloudflare.com/cdn-cgi/trace']) {
    try { await fetch(u, { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(8000) }); return true; } catch {}
  }
  return false;
}
// (4) Heal teardown — mirrors /tunnel/down EXCEPT it must NOT unlink TUNNEL_FLAG: we are healing, the box
//     stays public. Without this kill-first, startCloudflared() short-circuits on CF_CHILD && CF_URL and
//     returns the DEAD url, re-claiming the DEAD address.
function tunnelTeardownForHeal() { try { if (CF_CHILD) CF_CHILD.kill(); } catch {} CF_CHILD = null; CF_URL = ''; }
const tunnelWatchdog = createTunnelWatchdog({
  getState: () => ({ child: CF_CHILD, url: CF_URL, startInFlight: !!CF_STARTING }),   // (5) startInFlight = the CF_STARTING lock
  wantPublic: () => { try { return existsSync(TUNNEL_FLAG); } catch { return false; } },   // §2: stay-public flag → ensure a tunnel on boot
  probe: probeOwnPublicUrl,
  controlProbe: controlUrlReachable,
  teardown: tunnelTeardownForHeal,
  start: startCloudflared,            // re-enters the CF_STARTING lock; only a fresh process mints a new url
  reclaim: reclaimRelayName,          // RULE 10: re-points OUR name only (MY_RELAY_NAME at CF_URL); dials no other relay
  log: (m) => { try { console.log(m); } catch {} },
}, { intervalMs: Number(process.env.RELAY_SELFHEAL_INTERVAL_MS) || 60_000 });
// Open a URL in the host's default browser. The relay runs locally in the desktop Suite, so it can do what the
// sandboxed webview can't (the webview has no Tauri IPC + target="_blank" is a no-op there). Fire-and-forget.
function openExternal(url) {
  try {
    const p = process.platform;
    // Windows: rundll32 FileProtocolHandler with an arg array — NEVER `cmd /c start`, which re-parses its command
    // line so metacharacters in the URL could inject commands. macOS/Linux openers already take an arg array.
    const c = p === 'win32' ? spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' })
      : p === 'darwin' ? spawn('open', [url], { detached: true, stdio: 'ignore' })
      : spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    c.on('error', () => {}); c.unref(); return true;
  } catch { return false; }
}
// Resolve a bare command name against PATH to an executable regular file, WITHOUT running anything. Needed by
// openLinuxPowerSettings(): spawn reports a missing binary only on an async 'error' event, so we cannot tell
// from spawn alone whether a candidate launched — we must check the binary exists+is executable FIRST, then
// return a definite ok/unsupported to the UI. A command containing '/' is taken as a literal path.
// OPEN-SLEEP-LINUX-BEGIN — lifted & run by scripts/open-sleep-settings-linux.test.mjs (CLAUDE.md rule 1/3)
function whichExec(cmd) {
  try {
    if (cmd.includes('/')) { accessSync(cmd, fsConstants.X_OK); return cmd; }
    const dirs = String(process.env.PATH || '').split(':').filter(Boolean);
    for (const d of dirs) {
      const full = join(d, cmd);
      try { accessSync(full, fsConstants.X_OK); return full; } catch {}
    }
  } catch {}
  return null;
}
// Open the Linux desktop's power/sleep settings panel. There is NO cross-desktop URL scheme (xdg-open can't do
// it), so we launch the running desktop's own settings binary. We prefer the panel for $XDG_CURRENT_DESKTOP,
// then fall through a generic list across GNOME / KDE / XFCE / Cinnamon / MATE / LXQt, spawning the FIRST whose
// binary actually resolves on PATH. Returns true if one was launched, false if none are installed (UI then
// shows a text hint). The spawn mirrors openExternal: detached, stdio ignored, unref'd, errors swallowed.
function linuxPowerSettingsCandidates(desk) {
  const d = String(desk || '').toLowerCase();
  const gnome = ['gnome-control-center', ['power']];
  const kde = [['systemsettings', ['kcm_powerdevilprofilesconfig']], ['systemsettings5', ['kcm_powerdevilprofilesconfig']], ['kcmshell5', ['powerdevilprofilesconfig']]];
  const xfce = ['xfce4-power-manager-settings', []];
  const cinnamon = ['cinnamon-settings', ['power']];
  const mate = ['mate-power-preferences', []];
  const lxqt = ['lxqt-config-powermanagement', []];
  const preferred = [];
  if (d.includes('gnome') || d.includes('unity') || d.includes('ubuntu')) preferred.push(gnome);
  if (d.includes('kde') || d.includes('plasma')) preferred.push(...kde);
  if (d.includes('xfce')) preferred.push(xfce);
  if (d.includes('cinnamon')) preferred.push(cinnamon);
  if (d.includes('mate')) preferred.push(mate);
  if (d.includes('lxqt')) preferred.push(lxqt);
  const generic = [gnome, ...kde, xfce, cinnamon, mate, lxqt];
  return [...preferred, ...generic];
}
function openLinuxPowerSettings() {
  const candidates = linuxPowerSettingsCandidates(process.env.XDG_CURRENT_DESKTOP || process.env.DESKTOP_SESSION);
  for (const [cmd, args] of candidates) {
    const bin = whichExec(cmd);
    if (!bin) continue;
    try {
      const c = spawn(bin, args, { detached: true, stdio: 'ignore' });
      c.on('error', () => {}); c.unref();
      return true;
    } catch {}
  }
  return false;
}
// OPEN-SLEEP-LINUX-END
// HEADER-ONLY by default (audit 2026-07-24). Every admin route used to accept the relay's master secret as
// ?token=, and these relays sit behind a Cloudflare tunnel — so the token landed in edge logs, proxy logs and
// browser history for /config, /settings, /stats, /update, /relay-restore, /sync-now. The one place a bare URL
// is genuinely needed is the backup DOWNLOAD (an <a download> can't set a header), and that already has
// one-time tickets; it passes allowQuery so an API caller keeps working.
function reqToken(req, allowQuery) { const h = req.headers['authorization'] || ''; const m = /^Bearer\s+(.+)$/i.exec(h); if (m) return m[1].trim(); if (!allowQuery) return ''; try { return new URL(req.url, 'http://x').searchParams.get('token') || ''; } catch { return ''; } }
// Always require the admin token. Do NOT trust loopback: the relay runs behind the Tailscale Funnel /
// cloudflared, which proxy from 127.0.0.1, so a public request is indistinguishable from a local one.
function adminOK(req, allowQuery) { const t = reqToken(req, allowQuery); if (!t || !ADMIN_TOKEN) return false; const a = Buffer.from(t), b = Buffer.from(ADMIN_TOKEN); return a.length === b.length && timingSafeEqual(a, b); }
// A LINE PER REFUSED WRITE. The store records everything the relay ACCEPTED, which answers "did this
// publish?" — and that is how most claims about this system get checked. Nothing recorded what it REFUSED,
// which is the more useful half when something is wrong: a client whose write is rejected usually looks
// like a client that succeeded, because the form closes either way.
//
// Written after watching a churchwarden spend an afternoon building a rota, a lunch, a hall booking and a
// notice, every one of them silently discarded — and after two days of findings that could only be confirmed
// by reading the sqlite by hand. One append-only line per refusal turns "I saved it and it vanished" from an
// argument into a lookup.
//
// Deliberately small: who, what kind, which church, why, when. No content — a rejection log that copies the
// event body would put refused messages in the clear on the relay's disk, which is precisely what the rest
// of this file works to avoid.
const REJECT_LOG = join(DATA_DIR, 'rejected.log');
const REJECT_LOG_MAX = 5 * 1024 * 1024;
let _rejectLogSize = -1;
function rejectLog(evt, ws, why) {
  try {
    const d = ((evt.tags || []).find(t => t[0] === 'd') || [])[1] || '';
    const line = JSON.stringify({
      at: new Date().toISOString(),
      by: String(evt.pubkey || '').slice(0, 16),
      authed: String((ws && ws._auth) || '').slice(0, 16) || null,
      kind: evt.kind,
      d: d.slice(0, 60),
      why,
    }) + '\n';
    if (_rejectLogSize < 0) { try { _rejectLogSize = statSync(REJECT_LOG).size; } catch { _rejectLogSize = 0; } }
    if (_rejectLogSize >= REJECT_LOG_MAX) { try { renameSync(REJECT_LOG, REJECT_LOG + '.1'); } catch {} _rejectLogSize = 0; }
    appendFileSync(REJECT_LOG, line);
    _rejectLogSize += line.length;
  } catch (e) { /* logging must never break the relay */ }
}
const STARTED_AT = Date.now();
let _wsBytesIn = 0, _wsBytesOut = 0;
const MEMBERS = new Set();     // EFFECTIVE members (write-allowed): self-joined, minus blocked, minus unapproved (when a church gates joining). Rebuilt by rebuildMembers().
const MEMBER_DOCS = new Map(); // churchpub -> Set(pubkeys who published a member: doc — i.e. asked to join / joined)
const TRUSTED_RELAYS = new Map(); // churchpub -> Set(relay pubkeys the church authorised as trusted infra — may pull the FULL corpus)
const TOKENS_BY_PUB = new Map();  // AUTHOR pubkey -> { token, platform, env, ts } — a member's iOS push token (phase 1 of contentless APNs). Keyed by e.pubkey (the author), NEVER the d-suffix, though pushtokenIdOk has already proved them equal on any stored event. Derived by note()/notePushtoken, so it REBUILDS from the store on every sync/replay/boot, exactly like TRUSTED_RELAYS; nothing reads it yet (the sender is a later phase).
const PEER_URLS = new Map();      // churchpub -> Map(relay URL -> that relay's pubkey), from the same church-signed doc; the pubkey lets syncAllChurches skip our OWN entry by identity key
const SYNC_CURSOR_FILE = join(DATA_DIR,'sync-cursors.json');   // { "<cp>@<peerUrl>": lastCreatedAt } — resumable, idempotent
let SYNC_CURSORS = {}; try { SYNC_CURSORS = JSON.parse(readFileSync(SYNC_CURSOR_FILE, 'utf8')) || {}; } catch {}
let _cursorsDirty = false;   // written once per sync pass, atomically (tmp+rename) — see saveCursors()
function saveCursors() { if (!_cursorsDirty) return; _cursorsDirty = false; try { const tmp = SYNC_CURSOR_FILE + '.tmp'; writeFileSync(tmp, JSON.stringify(SYNC_CURSORS)); renameSync(tmp, SYNC_CURSOR_FILE); } catch {} }
const SYNC_PAGE = Math.max(1, parseInt(process.env.RELAY_SYNC_PAGE, 10) || 10000);          // events per /sync page we ASK for
const SYNC_PAGE_MAX = 50000;                                                                  // …and the most a server will hand out per page
const SYNC_SAVE_EVERY = Math.max(1, parseInt(process.env.RELAY_SYNC_SAVE_EVERY, 10) || 2000); // lines between mid-pass cursor saves
const SYNC_OVERLAP = 600;   // re-pull a 10-min window before the cursor each time, so an event that arrived out-of-order isn't missed
const GROUP_CHURCH = new Map();  // groupId -> owning church/network pubkey — per-church retention attribution for chat
// A member pubkey -> the SET of churches they belong to. This was a single-valued map, last write wins, and
// a member of two churches is ordinary — someone who moves, or serves at a plant, or has family in another
// congregation. With one slot, whichever member: doc the store rehydrated last won, and the kind-0 read gate
// then denied that person's NAME to everyone in the other church: their messages rendered as "Anonymous
// …a1b2c3" forever, in chat and in the directory, and each phone re-requested the missing profile in every
// 250 ms batch window for the life of the session. Leaving one church also deleted the mapping for the other.
// AUDIT-2026-07-27.
const MEMBER_CHURCHES = new Map();
const memberIn = (m, cp) => !!cp && !!(MEMBER_CHURCHES.get(m) || EMPTY_SET).has(cp);
const churchesOf = (m) => [...(MEMBER_CHURCHES.get(m) || EMPTY_SET)];
const anyChurchOf = (m) => churchesOf(m)[0] || '';
const EMPTY_SET = new Set();
const REQUIRE_APPROVAL = new Set(); // churchpubs whose joins need steward approval (default: open join)
const ADMITTED_BY = new Map();      // churchpub -> Set(approved member pubkeys) (only used when that church requires approval)
// …AND WHO SAID SO. The allowlist is an ADDRESSABLE document, so this relay keeps one copy PER AUTHOR at the
// one address `admitted:<churchpub>` — the church's own, plus one for every delegated steward that has ever
// approved anybody. ADMITTED_BY used to be overwritten by whichever of those replayed LAST, which on a boot
// rehydrate is decided by created_at order and nothing else. Two people admitting on the same morning, and
// the earlier one's decision simply was not in the map.
//
// So note() is a MAP-KEEPER here, exactly as it is for check-in clearances: it records that THIS author said
// THIS, and ADMITTED_BY is the derived union. Newest-per-author (addressable storage already guarantees it)
// so a name an author drops is really dropped from their copy; union across authors so nobody's approval is
// discarded because somebody else's was more recent.
//
// CLAUDE.md rule 2 — EVERY READER OF ADMITTED_BY, and none of them changes: rebuildMembers(), effMember(),
// canRead()'s kind-30078 tail, the kind-4 gate's `effectiveMember`, the blob gate, and the pending-join
// branch. They all ask `admitted.has(pk)`, which is what the union answers; only how the Set is built moves.
// ADMITTED_SRC has exactly one writer (note()'s ADMITTED_D branch) and one reader (rebuildAdmitted()).
const ADMITTED_SRC = new Map();     // churchpub -> Map(author pubkey -> Set(pubkeys they approved))
// AN APPROVAL IS THE CHURCH'S ONCE THIS RELAY ACCEPTED IT FROM A STEWARD (item D; owner 2026-09-16 "approved members
// must always survive a steward leaving", 2026-10-13 "co-steward approvals should always be saved under the Church's
// own key" and "what happens inside the church shouldn't be dependent on the church console being open").
// A delegate signs with their own key and only the owner console holds the church's, so the church-state property is
// recorded HERE: when this relay takes in a steward's `admitted:` copy, it writes down that exact event id. note() (and
// so every restart) and canRead() then honour THAT copy — and only that one — after its author leaves the roster.
// NO BACKDATING: created_at is never consulted. A removed delegate's new copy is refused by accept() and, arriving by
// any other route, finds them no longer a steward — so it gets no receipt, whatever it is dated.
// WHERE IT IS WRITTEN: in note()'s ADMITTED_D branch, so EVERY route that stores a copy receipts it on the same rule —
// the live EVENT path, relay-to-relay sync and reconcile (a box that was down when the approval was made), /import,
// and hydrate at boot (which is also the migration: a copy already on disk before receipts existed, from an author
// who is STILL a steward, gets one, so removing them later does not stop it being served). The rule is the same on
// every route: the author is a current steward of that church at the moment this relay takes the copy in. That adds
// no trust — the relay already serves and honours exactly those copies — and a non-steward's copy, however it
// arrived, never gets one. Not carried by /export -> /import: the importing box re-derives receipts by the same
// rule, so a copy whose author has already left by then is not receipted there.
// WRITER: _receiptAdmitted (note()). READERS: _admittedReceipted (note()'s ADMITTED_D ingest, canRead).
const ADMITTED_RECEIPTS_FILE = join(DATA_DIR, 'admitted-receipts.json');
let ADMITTED_RECEIPTS = {};   // churchpub -> { author pubkey -> event id of the copy accepted from them as a steward }
try { const o = JSON.parse(readFileSync(ADMITTED_RECEIPTS_FILE, 'utf8')); if (o && typeof o === 'object' && !Array.isArray(o)) ADMITTED_RECEIPTS = o; else console.error('[relay] admitted-receipts.json is not an object — starting with no approval receipts'); }
catch (x) { if (!x || x.code !== 'ENOENT') console.error('[relay] could not read admitted-receipts.json — starting with no approval receipts:', x && x.message); }
function _admittedReceipted(cp, e) { const m = ADMITTED_RECEIPTS[cp]; return !!(m && typeof m === 'object' && e && m[e.pubkey] === e.id); }
function _receiptAdmitted(e) {
  const d = ((e.tags || []).find(t => t[0] === 'd') || [])[1] || '';
  if (e.kind !== 30078 || !d.startsWith(ADMITTED_D)) return;
  const cp = d.slice(ADMITTED_D.length);
  if (!CHURCH_PUBS.has(cp) || e.pubkey === cp || !stewardCan(e.pubkey, cp, 'any')) return;
  const m = (ADMITTED_RECEIPTS[cp] && typeof ADMITTED_RECEIPTS[cp] === 'object') ? ADMITTED_RECEIPTS[cp] : (ADMITTED_RECEIPTS[cp] = {});
  if (m[e.pubkey] === e.id) return;
  m[e.pubkey] = e.id;
  try { const tmp = ADMITTED_RECEIPTS_FILE + '.tmp'; writeFileSync(tmp, JSON.stringify(ADMITTED_RECEIPTS)); renameSync(tmp, ADMITTED_RECEIPTS_FILE); }
  catch (x) { console.error('[relay] could not save an approval receipt — this approval will not survive a restart if its steward leaves:', x && x.message); }
}
function rebuildAdmitted(cp) {
  const per = ADMITTED_SRC.get(cp);
  const out = new Set();
  if (per) for (const set of per.values()) for (const pk of set) out.add(pk);
  ADMITTED_BY.set(cp, out);
}
const JOIN_NOTIFIED = new Set();    // "pubkey:churchpub" we've already alerted the steward about (join or request) — dedupe push spam
const BROADCAST = new Set();   // group ids the church marked broadcast
// Networks a church joined — allowed to publish church-style content for THAT church.
// SECURITY-AUDIT-2026-07-20 C4: this used to be a single process-global Set. A church publishing
// `network:<pubkey>` inserted that key for EVERY church on the relay, so one tenant (or anyone who
// self-registered a church via /config) could mint a key with leader authority over every other
// congregation — read their roster, safeguarding lists and care needs, and inject church-style
// content into them. Authority is now scoped to the churches that actually declared it; NETWORKS
// is kept only as a cheap "is this pubkey a network anywhere" union for church-agnostic call sites.
const NETWORKS_BY = new Map(); // churchpub -> Set(network pubkeys that church joined)
// N5a: the consent record in each church's join doc. churchpub -> Map(networkpub -> scopes array | null). `null` (a legacy
// {joined:true} doc, or one with no usable `scopes`) is the NARROWEST: that church's people receive no network content at all.
// Filled by note() beside NETWORKS_BY, cleared with it (clearDerivedMaps) and rebuilt by the same hydration pre-pass.
// READ ONLY BY netReader. It grants nothing on a church's own documents.
const NETWORK_SCOPES_BY = new Map();
const NETWORKS = new Set();    // union of the above — NEVER use to authorise access to a specific church
function rebuildNetworks() { NETWORKS.clear(); for (const s of NETWORKS_BY.values()) for (const p of s) NETWORKS.add(p); }
// the ONLY correct network check when a church is in scope: is `pub` a network THIS church joined?
const networkOf = (pub, cp) => { const s = cp && NETWORKS_BY.get(cp); return !!(s && s.has(pub)); };
const GROUP_LEADERS = new Map(); // groupId -> Set(pubkey) — members a leader empowered to post events for that group
// groupId -> 'stewards' | 'leaders' | 'everyone'. WHO MAY CREATE AN EVENT IN THIS GROUP.
// Absent means 'leaders', which is exactly what this relay did before the setting existed: the named leaders
// could post, and a group naming nobody was stewards-only for free. So an existing church's behaviour is
// unchanged until it chooses otherwise.
const GROUP_EVENTPOLICY = new Map();
const GROUP_LEADER_BY = new Map(); // groupId -> { by, cp } — who authored the leader grant (M2: void it if they're later revoked)
const STEWARDS_BY = new Map();   // churchpub -> Set(steward pubkeys) from the owner-signed stewards: roster (delegated, revocable authority)
// Meal trains / care module state (rebuilt from stored events by note()):
const ROSTER_PEOPLE = new Map();     // teamId(groupId) -> Set(pubkey) — people LINKED on a team roster; the care-team's members live here
const ROSTER_PODS = new Map();       // teamId(groupId) -> Map(podId -> Set(pubkey)) — pod membership from the roster's cleartext podPubs (push scoping)
const ROSTER_BY = new Map();          // teamId(groupId) -> { by, cp } — who authored the roster (M2: void the care-admin grant if they're later revoked)
const FIN_SEEN = new Map();           // churchpub -> Set(journal seqs stored for that book, ANY author) — FINANCE_SEQ is its contiguous prefix
const FINANCE_SEQ = new Map();        // churchpub -> last accepted finance-journal seq — the relay is the ordering authority; the next write must be seq+1 (single-writer, no gaps/forks/edits)
const MEALS_ADMIN_GROUP = new Map(); // churchpub -> care-team groupId (its roster people may open/manage care needs)
const MEALS_OPEN_MEMBER = new Set(); // churchpubs whose meals-settings allow ANY member to open their own care need (openedBy='member')
// churchpub -> { v, ts }: who may FETCH this church's rota:/runsheet:, and WHEN that was said. Absent (the
// default, and every church that existed before this) means 'church' — every member, exactly as before.
//
// THE TIMESTAMP IS NOT DECORATION. An addressable document is keyed by (kind, AUTHOR, d-tag), so the church's
// own rota-settings and each steward's are DIFFERENT documents and all of them persist — while they all
// resolve to the same church here. Without a newest-wins guard the winner is simply whoever was applied last:
// a stale doc replayed on a rehydrate, or arriving late from a peer sync, silently reinstates a setting the
// church already changed. Same shape as the newest-wins guards elsewhere in this file. (MEALS_ADMIN_GROUP has
// the same defect and is NOT fixed here — flagged, out of scope for this change.)
const ROTA_VIS = new Map();
// ⚠ THIS DEPENDS ON `roster:` STAYING CLEARTEXT, and something wants to seal it. ROSTER_PEOPLE is filled by
// parsing `JSON.parse(e.content).people` in note(); `roster:` is the last calendar-ish document still written
// in plaintext, and scripts/church-docs-are-sealed.test.mjs carries it as an explicit deferred `todo` because
// sealing it blinds careAdmin(). Whoever seals it will ALSO make this function return false for everyone,
// turning 'team' into 'nobody' — a rota that vanishes for the people it was narrowed to. Both grants have to
// move to the pubkey-only `careteam:`-style document together. Same note sits on publishRoster().
//
// Is `pub` on ANY of this church's team rosters? The rota itself is SEALED under the church name key, so the
// relay cannot read who is assigned to what and cannot gate on the assignment. The roster is the nearest
// thing it can see, and it is the right unit anyway: "the people who serve" is what a steward means by
// keeping the rota to the teams. Mirrors careAdmin()'s use of ROSTER_BY/ROSTER_PEOPLE, including grantorOk —
// a roster published by a since-revoked steward must not keep granting reads.
// ── THE CHECK-IN HELPER CAPABILITY ────────────────────────────────────────────────────────────────────────
// cp -> Map(sessionId -> { from, until, lifetime, pubs:Set, ts }). One church-signed grant per session: these
// pubkeys, this window, and nothing else. reference/DESIGN-CHECKIN-IN-THE-MEMBER-APP-2026-09-09.md §7.
//
// WHY THE RELAY HOLDS A LIST RATHER THAN ASKING THE ROTA. `rota:<serviceId>` is sealed under the church name
// key, so this box cannot read `assign` and cannot see who is on which slot — the same wall onAnyRoster is
// built against, twenty lines above. The console (which holds the church key) derives the eligible set and
// publishes it in the clear; this map is what the relay can enforce, and scripts/checkin-role-source.mjs is
// the one place that decides how the set was derived.
//
// KEYED BY CHURCH FIRST, and that is not tidiness. A serviceId is a relay-GLOBAL namespace, exactly like
// group:/roster:/care: ids were before idOwnerOk() — so on a shared box two congregations can hold a grant for
// the same session id. Keying by (cp, sessionId) with cp taken from the AUTHOR, who must be the church itself,
// means a co-tenant's grant can never answer for this church's session. There is no namedChurch() fallback
// here on purpose: this document is owner-only, so the author IS the church, and accepting a ['church'] tag
// would reintroduce exactly the shape AUDIT-2026-07-24 CRITICAL-2 closed.
const CHECKIN_HELPERS = new Map();
// cp -> Map(personPub -> { from, until, ts }) — WHO THIS CHURCH HAS CLEARED for children's check-in.
//
// Keyed by church first for the same reason CHECKIN_HELPERS is, and with the same absence of a namedChurch()
// fallback: this document is owner-only, so the AUTHOR is the church, and honouring a ['church'] tag would
// reintroduce the shape AUDIT-2026-07-24 CRITICAL-2 closed. A co-tenant on a shared box cannot clear anybody
// for this congregation.
//
// It holds NO KEY MATERIAL and never will. A permission is an authorisation; the key lives in the session
// envelope. That separation is the owner's decision of 2026-09-09 and the reason a lost helper phone exposes
// the Sundays it held rather than the year.
const CHECKIN_PERMITS = new Map();
// ── THE D-TAG SUFFIX, PARSED IN ONE PLACE FOR BOTH DOORS ──────────────────────────────────────────────────
//
// accept() and note() are two doors into the maps above, and until 2026-09-10 THEY DISAGREED ABOUT WHAT A
// SUFFIX MAY LOOK LIKE. accept() pinned a clearance's suffix to lowercase 64-hex and bounded a session id at
// 128 characters of [A-Za-z0-9._:-]; note() LOWERCASED the clearance suffix and bounded the session id not at
// all. So `checkinperm:<UPPERCASE-HEX>`, a session id containing `..`, and a 300-character session id were
// each refused on the websocket AND INSTALLED through /import and peer replication — measured one document at
// a time on a fresh relay, and they survived a restart.
//
// WHY IT MATTERED, since both doors require CHURCH_PUBS.has(e.pubkey) and this was never a member or operator
// escalation. Two spellings of one suffix are two addressable documents writing one map entry, which is what
// accept()'s own rule says it exists to prevent. Measured symptoms of the uppercase clearance: the church saw
// it in its list; THE PERSON IT NAMED COULD NOT READ THEIR OWN CLEARANCE, because canRead() pins the same
// lowercase form, so their "your clearance ends on the 4th" screen was blank while this relay treated them as
// cleared; and the document outlived the revoke, because the tombstone a console writes is lowercase.
//
// It also falsified the claim written on the ingest itself — "the SAME PARSER the write gate uses so a
// document cannot mean one thing at the door and another on disk". The WINDOW half of that was true (both
// doors call readHelperGrant / readCheckinPermission and both were verified). The D-TAG half was not.
//
// CALLERS — every one, per CLAUDE.md rule 2, and there are four:
//   • accept()  CHECKINPERM_D and CHECKINHELPER_D — the websocket door
//   • note()    CHECKINPERM_D and CHECKINHELPER_D — the ingest, reached by the boot rehydrate, by /import, and
//     by BOTH relay-to-relay sync paths (the cursor pull and negentropy), which call note(e) directly
// canRead() keeps its own inline 64-hex pin on the clearance suffix rather than calling this: a read gate must
// be able to refuse without a map having been populated first, and that pin is measured against the same rule.
//
// RETURNS '' FOR ANYTHING ELSE, and every caller treats '' as "not a document of this kind" — installs
// nothing, serves nothing, removes nothing.
const checkinPermWho = (d) => {
  const who = String(d.slice(CHECKINPERM_D.length) || '');
  return /^[0-9a-f]{64}$/.test(who) ? who : '';
};
// A session id is a console-minted opaque token joined to service:<id>. Bounded and charset-checked so it
// cannot smuggle a path, a huge key, or something that reads as another d-tag.
const checkinHelperSid = (d) => {
  const sid = String(d.slice(CHECKINHELPER_D.length) || '');
  return (sid.length > 0 && sid.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(sid)) ? sid : '';
};
// Is `pub` a check-in helper for this church's session, RIGHT NOW?
//
// THE CLOCK IS THE SERVER'S, ALWAYS, and never the event's created_at. That is the whole enforcement: a helper
// whose turn ended last Sunday can set created_at to any value they like, so a write gate that trusted it
// would let last week's volunteer back into this week's register by editing one integer. The window is
// compared against wall-clock time at the moment of the request, for reads and writes alike, and this function
// takes no time argument so no caller can hand it a friendlier one. (The boundary itself is unit-tested
// against grantAdmits() in checkin-role-source.mjs, where the time IS a parameter and can be driven exactly.)
//
// A GRANT THAT HAS NOT OPENED YET GRANTS NOTHING, which is what makes minting next month's rota safe.
const checkinHelperOf = (pub, cp, sessionId) => {
  if (!pub || !cp || !sessionId) return false;
  const byS = CHECKIN_HELPERS.get(cp);
  const g = byS && byS.get(String(sessionId));
  if (!g) return false;
  const t = Math.floor(Date.now() / 1000);
  if (t < g.from) return false;
  // NO SESSION KEY IS OPEN-ENDED ANY MORE. This read `if (g.until != null && …)` because HELPER_LIFETIMES once
  // carried an `open` shape; the open-ended choice moved to the PERMISSION on 2026-09-09, and readHelperGrant
  // now refuses a grant with no end under every lifetime. The null test is KEPT rather than deleted so that a
  // document written by an older console, replayed through a rehydrate, cannot reach this line as an unbounded
  // one — belt over the braces, and it costs a comparison.
  if (g.until == null || t > g.until) return false;
  if (!g.pubs.has(pub)) return false;
  // AND THE PERMISSION. THE CONJUNCTION IS THE RESTRUCTURE, and it is what makes "cleared until the church
  // ends it" a single act rather than a hunt through one document per Sunday.
  //
  // Session keys are now ISSUED WITHOUT A STEWARD ACTING, ahead of time, for every service the console can
  // see. If the envelope alone admitted, revoking a person's clearance on Tuesday would leave every envelope
  // already minted for the next month still admitting them, and a steward would have to find and revoke each
  // one — which is precisely the per-service chore the owner asked to be rid of.
  //
  // IT CAN ONLY EVER NARROW. A permission admits nobody the envelope does not already name; it is a second
  // refusal, never a second route in. So this line cannot widen what a helper key opens, which is the one
  // property no change to this feature may touch.
  return checkinPermitted(pub, cp);
};
// ── THE CHURCH-LEVEL HALF OF EVERY CHECK-IN READ ──────────────────────────────────────────────────────────
//
// WHO GETS THE CHILDREN'S REGISTER *BECAUSE OF WHO THEY ARE*, as opposed to because a particular record
// names them. It exists so that one answer is given to all four check-in documents, and — the point of the
// change that introduced it — so that answer is given BEFORE canRead's general
// `stewardCan(authed, cp, 'any') || careAdmin(authed, cp)` short-circuit rather than after it.
//
// THE DEFECT IT CLOSES, recorded here because the shape is easy to re-introduce. That short-circuit runs
// first, so every branch below it was unreachable for anyone it admitted: a treasurer ticked for Finance
// alone, a volunteer ticked for Groups & rotas alone, and any care-team admin were each served EVERY
// `trinityone/checkin:` and `trinityone/checkinarrival:` the church has ever written. They cannot open one —
// the body is sealed to the safeguarding ring, the ['ck'] copy to a session key and the ['gk'] copy to a
// parent — but the CLEARTEXT TAGS carry ['p',<guardian pubkey>] and ['session',<sessionId>], `roster:` maps
// a pubkey to a name and a session maps to a dated service. So "this named parent had a child at church on
// this date" was derivable with no key at all. The console's own copy told churches the opposite: records
// open to "you, anyone you have given Safeguarding to, a cleared helper holding that session's key, and the
// child's own guardians".
//
// HOW FAR BACK, stated exactly rather than as "the whole history", which is what this said until it was
// measured. `publishCheckin` wrote exactly [['d'],['t'],['enc','1']] until 2026-09-09 — no ['session'], no
// ['p'] (the scope note quoted at the head of
// scripts/a-check-in-record-the-relay-will-share.test.mjs). A record naming no parent supports no inference
// about a parent, so the reach is records written SINCE 2026-09-09 — which is every record any church will
// write from now on, and the reason this is worth closing rather than a reason it is small.
//
// `stewardCanExplicitly(…, 'safeguarding')` AND NOT `stewardCan(…)`. THIS IS THE WHOLE POINT OF THE RULE,
// so it is written out rather than left to the reader.
//
// THE TWO GATES DISAGREED WITH EACH OTHER, and that disagreement WAS the leak.
//   • THE KEY GATE has always been strict: `_capAllows` returns `!spec.explicit`, and `CAP_KEYS.checkin` is
//     `explicit: true` (src/steward.src.js). So a steward with no capability list is NEVER wrapped into
//     `checkinkey:` and never could open one record. The console says so in as many words —
//     "Safeguarding has to be given on purpose — it isn't included in 'everything'".
//   • THE READ GATE was loose: stewardCan()'s compatibility branch is `if (!caps) return true`, so the relay
//     SERVED that same steward every record and every arrival.
// What they received was ciphertext they could not open — and the tags are CLEARTEXT, so the whole
// "this named parent had a child at church on this date" inference was theirs for every record written
// since 2026-09-09. The strict predicate makes the read gate tell the truth the key gate already tells.
//
// AND THIS IS THE ORDINARY CHURCH, NOT A LEGACY ONE, which is what makes it worth the change:
// src/steward.src.js publishes `{ pubkeys: [...] }` with NO `caps` key at all unless somebody opens the
// capability editor. At the relay that is INDISTINGUISHABLE from a roster whose caps map omits one person
// (the STEWARDS_D branch builds an empty Map either way, so `byPub.get(pub)` is undefined in both), so the
// compat branch was firing for the common shape, not the rare one.
//
// NOTHING FUNCTIONAL IS LOST. Nobody loses a document they could ever have opened. The church key holder
// keeps all four documents. WHAT CHANGES FOR A REAL PERSON, stated plainly: a delegated safeguarding
// steward in a church that never opened the capability editor stops being served the register until the
// owner ticks Safeguarding for them — which that owner already has to do before they can open a single
// record, so it moves a failure from "the screen is mysteriously empty" to "you have not been given this".
//
// THE MIGRATION COST WAS PRICED AND IS ZERO. Owner, 2026-09-12, asked about churches appointed before
// capabilities: "There are no live churches. This isn't an issue I dont think. U need to remember that we
// are pre pilot still." An earlier version of this comment argued the opposite at length (that the strict
// form would be "an availability failure dressed as a security improvement") and chose stewardCan() on that
// ground. It was reasoning about a migration that does not exist. reference/DOMAIN.md now carries the
// standing rule: do not price migrations until the pilot starts.
//
// THE ONE HONEST ASYMMETRY, named rather than smoothed over: accept()'s CHECKIN_D WRITE gate still asks
// stewardCan(…, 'safeguarding'), so an unscoped steward may WRITE a record and may not read it back. That
// is not this gate being wrong — it is the same disagreement one document over, in the write direction,
// and closing it is a separate change with its own scope. Recorded so the next reader does not "fix" the
// read rule back to match it.
//
// networkOf() IS REMOVED (Phase 2, 2026-10-20, owner-approved). It USED to be kept here, on the ground
// that a network key is a second church-level key the church granted over its own data (the "churches
// host one another" mechanism, reference/DOMAIN.md). The owner's safeguarding decision overrides that for
// the children's register specifically: a network is a group of OTHER churches, and this register carries
// attendance BY DATE and pickup codes for named children. No other church gets that, host or not. The
// church itself (authed === cp) and an EXPLICITLY safeguarding-ticked steward still read it, so nothing a
// single congregation legitimately needs is lost. It was per-church scoped (C4), never the relay-wide
// NETWORKS union, so only the one shared cross-church key is affected.
//
// ⚠ A SECOND REASON WAS WRITTEN HERE AND IS DELETED RATHER THAN SOFTENED, because it proves too much. It
// said: "it is already a reader of `minors:` and `guardians:`, so withholding the register from it would
// protect nothing it does not already hold." careAdmin() is a reader of those two documents ON THE SAME LINE
// of the same rule, and careAdmin() is REMOVED here — so that argument, taken seriously, would keep the care
// admin too. It is also false on its own terms: the register carries attendance BY DATE and pickup codes,
// and the family map carries neither. The church-level-key reason above is the whole reason.
//
// AND careAdmin() IS GONE, which is the other half of the narrowing. A care-team seat is a willingness to
// cook a meal or give a lift; the same sentence is already written twice in canRead's CAREREQ_D and
// CARECHAT_D branches, where a care seat was found not to be a vetting check.
//
// CALLERS — every one, per CLAUDE.md rule 2. There is exactly ONE: the combined dispatch guard in canRead's
// kind-30078 section, which tests all four prefixes in a single `if` and calls this once. (An earlier version
// of this note listed FOUR callers, one per branch — that described a shape the code never had, and a rule-2
// list that is wrong is worse than none. The four DOCUMENTS it decides are CHECKIN_D, CHECKINARRIVAL_D,
// CHECKINPERM_D and CHECKINHELPER_D; the one CALL SITE is the guard above them.)
// Nothing else calls it, and nothing outside canRead may: it is a READ grant and says nothing about writes.
const checkinReader = (authed, cp) => !!authed && !!cp &&
  (authed === cp || stewardCanExplicitly(authed, cp, 'safeguarding'));
// ── IS THIS SESSION OPEN TO AN ARRIVAL RIGHT NOW? ─────────────────────────────────────────────────────────
//
// The WINDOW half of the arrival rule (the stateless half is arrivalIdOk, far below beside carereqIdOk).
// A parent is not a helper, so this is deliberately NOT checkinHelperOf: it asks only that the session the
// address names is a REAL session of this church that is open now — a live envelope in CHECKIN_HELPERS, and
// the clock inside [from - KEY_LEAD_SECONDS, until]. It never asks whether the writer is in `pubs`, because
// the writer is a parent and will never be, and it never asks for a permission, because a parent is not
// cleared for anything.
//
// THE SAME LEAD AS canRead's CHECKINHELPER_D FETCH, and for a related reason rather than a copied one: the
// envelope is minted ahead of time by machinery, so `from` is a service's start and not the moment a family
// walks in. A church that runs a 9 a.m. session does not want the door to open at 8:59.
//
// THE CLOCK IS THE SERVER'S, ALWAYS, never the event's created_at — same rule as checkinHelperOf, same
// reason: created_at is the writer's to choose, so a window compared against it is no window at all.
//
// ⚠ IT CONSULTS A HYDRATED MAP, SO IT MUST NEVER RUN ON INGEST. CHECKIN_HELPERS is filled by note(), and
// /import puts every line BEFORE hydrateMaps() has read the archive it is importing — so on a restore this
// would answer "no such session" for every session in the box and refuse a church its own arrivals. That is
// exactly the mistake b0ba242 made with stewardCan() and 9f17160 reverted, and the finance journal lost in
// 2026-08 by the same shape. WEBSOCKET DOOR ONLY. The stateless half is what holds at all four doors.
//
// CALLERS — every one, per CLAUDE.md rule 2, and there is ONE: accept()'s CHECKINARRIVAL_D branch.
const checkinArrivalWindowOpen = (cp, sessionId) => {
  if (!cp || !sessionId) return false;
  const byS = CHECKIN_HELPERS.get(cp);
  const g = byS && byS.get(String(sessionId));
  if (!g) return false;                                  // no envelope: this church is not running that session
  const t = Math.floor(Date.now() / 1000);
  if (t < g.from - KEY_LEAD_SECONDS) return false;
  if (g.until == null || t > g.until) return false;      // a closed session takes no more arrivals
  return true;
};
// IS `pub` CLEARED BY THIS CHURCH FOR CHILDREN'S CHECK-IN, RIGHT NOW?
//
// THE CLOCK IS THE SERVER'S, as it is for the grant window and for the same reason: created_at is the writer's
// to choose. This takes no time argument so no caller can hand it a friendlier one. The boundary itself is
// unit-tested against permissionAdmits() in checkin-role-source.mjs, where the time IS a parameter.
//
// A PERMISSION THAT HAS NOT OPENED YET CLEARS NOBODY — granting a January clearance in December is an ordinary
// thing for a church to do and must be safe. `until === null` is the church choosing "until a steward ends
// it"; legal here and refused for a session key, because this document carries no key material. Its safety is
// revocation, which is immediate: the ingest drops the record the moment the tombstone lands.
//
// ── ONE MODEL, THREE FINDINGS — RED TEAM 2026-09-10, F3/F4/F5. Rewritten 2026-09-10. ─────────────────────
//
// THE QUESTION THIS FUNCTION NOW ASKS: *who* authorised this clearance, and *when* is that question asked?
// Until today it was asked ONCE, at ingest, and the answer was thrown away — CHECKIN_PERMITS stored no author.
// hydrateMaps() wipes and replays, so "asked at ingest" really meant "re-asked on every boot, against a
// roster that has moved on". Three defects fell out of that, and they are the same defect:
//
//   F3 — a withdrawn clearance CAME BACK when the steward who withdrew it was de-capped. Measured across a
//        restart on one database: cleared → withdrawn (0) → steward de-capped, still 0 → RESTART → cleared
//        again (1), session key served, register served, writes accepted. A safeguarding lead being re-scoped
//        quietly reinstated every clearance they had ever withdrawn.
//   F4 — the mirror: a clearance GRANTED by a steward kept admitting after that steward was de-capped, with
//        no restart, and then evaporated at the next one. The unsafe direction was live immediately and the
//        availability failure landed later, as a volunteer refused at the desk while the console still listed
//        them cleared. `grantorOk`'s own comment states the rule that broke.
//   F5 — a +899s clearance made the church's own withdrawal accepted at the door and silently NOT enforced,
//        while the steward's own withdrawal was refused by the store as `have-newer`. NEITHER AUTHOR COULD
//        WITHDRAW, for up to fifteen minutes, with nothing retrying.
//
// THE MODEL, in one sentence: **a version is remembered WITH ITS AUTHOR; a CLEARANCE counts only while its
// author still holds the authority to have written it, asked at USE time; a WITHDRAWAL counts for ever from
// the moment a door admitted it, and is never re-litigated.**
//
// WHY THE ASYMMETRY IS THE WHOLE POINT, and not a convenience. Authorisation exists to decide who may WIDEN
// access to a children's register. A clearance widens, so it must keep answering for itself: de-cap its
// author and it stops granting, immediately, with no restart (F4). A withdrawal NARROWS — it can never admit
// anybody — so keeping it in force needs no continuing authority at all. Requiring one is precisely how
// removing a lead's capability turned into re-granting the clearances they had withdrawn (F3). The authority
// test on a withdrawal happens at the door, once, when it is written — accept()'s CHECKINPERM_D branch — and
// nothing asks it again afterwards.
//
// EVERY AUTHOR'S VERSION PARTICIPATES, which is the F5 half that lives here. Two authors means two
// addressable slots, so the store cannot refuse a stale copy and cannot help: both live in the corpus for
// ever and every device re-derives the answer. The old code kept ONE entry per person and compared
// `held.ts` ACROSS authors, so one author's stamp silently overwrote the other's version and a withdrawal
// could be lost with nothing left to fall back to. Now every author gets their own slot, newest-wins runs
// WITHIN a slot (which is what keeps a withdrawal order-independent — see note()), and the answer across
// slots is a fold over the whole set. A withdrawal WINS A TIE, because the fail-safe direction of a
// children's register is "refused".
//
// AND THE STAMPS ARE MADE COMPARABLE AT THE DOOR rather than trusted here: checkinPermFutureOk() refuses a
// CLEARANCE dated more than CHECKINPERM_MAX_FUTURE ahead of this relay's clock, and never refuses a
// withdrawal. Without that, cross-author ordering is decided by whichever device has the fastest clock.
//
// ⚠ WHAT THIS DOES NOT DO, said plainly because the obvious reading of "total" would be wrong and a false
// claim in the permanent record is worse than the bug it hides. Across authors the LATER STAMP STILL WINS —
// a withdrawal does not beat a clearance stamped after it. It must not: the re-grant that lifts a withdrawal
// is a clearance with a later stamp, and it is routinely written by the OTHER author (a lead re-clearing
// somebody the church withdrew, or the reverse). checkin-permission-mint-widening.test.mjs asserts that by
// name — "…AND A NEWER GRANT AFTER A WITHDRAWAL STILL CLEARS THEM — the withdrawal is not permanent" — and a
// withdrawal that outranked every later clearance would make a person unclearable across authors for ever.
//
// SO A RESIDUE OF F5 SURVIVES, bounded by CHECKINPERM_MAX_FUTURE: within that window a clearance published
// BEFORE a withdrawal, by a device that far fast, still carries the later stamp and still wins. The relay
// cannot tell it from an honest re-grant, because the two produce the identical set of signed documents.
// What changed is the size and the shape. 900s → 120s. It now needs two devices whose clocks disagree acting
// inside that window. THE OTHER AUTHOR'S WITHDRAWAL ALWAYS LANDS AT THE DOOR — it is a different addressable
// slot, so the store has no older copy of it to answer have-newer against, which is the half of "neither
// author can withdraw" that is fully closed. The WITHDRAWING AUTHOR'S OWN is still refused by the store for
// as long as their own future-stamped clearance outranks it, which is now at most 120s rather than 900s, and
// that refusal is VISIBLE (the console gets OK:false and names the person). Any later act by either author
// settles the whole thing. It is measured, not reasoned — see the fixture of "PER-AUTHOR
// SLOTS — a de-capped steward's LATER clearance…" in checkin-clearance-authorisation.test.mjs, which is that
// exact relay state, and the comment there says why closing it costs more than it buys.
//
// ORDER-INDEPENDENT BY CONSTRUCTION. The result is a fold over a set with no ordering — nothing about the
// sequence in which the versions arrived, or the order hydrateMaps() replays them in, can change it.
const checkinPermitted = (pub, cp) => {
  if (!pub || !cp) return false;
  // A CHILD IS NEVER A CLEARED WORKER. The console offered a marked child in "Clear someone" on 2026-09-11
  // (device finding D4), and nothing on this box would have refused the clearance, the envelope slot, or the
  // register that followed. `minors:` is the church's own cleartext list and it is already here for the
  // child-safety gates, so this is one lookup on the same conjunction every door consults — and it holds for
  // a clearance already on disk, which the door refusal below cannot reach.
  if ((MINORS_BY.get(cp) || EMPTY_SET).has(pub)) return false;
  const byP = CHECKIN_PERMITS.get(cp);
  const vers = byP && byP.get(pub);
  if (!vers || !vers.size) return false;
  let win = null;
  for (const [by, pm] of vers) {
    // A CLEARANCE ANSWERS FOR ITS AUTHOR, NOW (F4). A withdrawal does not, and must not (F3).
    if (!pm.revoked && !checkinPermAuthorLive(by, cp)) continue;
    const ts = pm.ts || 0, wts = win ? (win.ts || 0) : -1;
    if (ts > wts || (ts === wts && pm.revoked)) win = pm;   // a withdrawal wins a tie — fail closed
  }
  if (!win || win.revoked) return false;
  const t = Math.floor(Date.now() / 1000);
  if (t < win.from) return false;
  if (win.until != null && t > win.until) return false;
  return true;
};
// THE USE-TIME HALF OF checkinPermGrantor, and deliberately the SAME QUESTION spelled the same way: the
// church itself, or a steward this church EXPLICITLY ticked for safeguarding. checkinPermGrantor asks it of an
// EVENT at the doors; this asks it of a REMEMBERED AUTHOR every time a clearance is relied on, which is the
// shape grantorOk() has had for delegated group-leader and care-team grants since M2 ("revoking a steward
// immediately drops the grants they created — no re-derivation pass, the check just runs at use-time").
//
// CHURCH_PUBS IS ASKED AGAIN, not assumed. clearDerivedMaps() does not own CHURCH_PUBS — loadChurches() does —
// so a de-provisioned church's clearances must stop granting here as well, on the same use-time axis.
const checkinPermAuthorLive = (by, cp) =>
  !!(by && cp && (by === cp ? CHURCH_PUBS.has(cp) : stewardCanExplicitly(by, cp, 'safeguarding')));
// HOW FAR AHEAD OF THIS RELAY'S CLOCK A CLEARANCE MAY BE DATED — RED TEAM F5.
//
// scripts/event-store.mjs accepts a created_at up to +900s, which is right for a chat message and wrong for
// the document that decides who may work a children's desk: created_at is this document's ORDERING KEY across
// two authors, so +900s of it is fifteen minutes in which a fast device's clearance outranks every honest
// withdrawal either author can sign. Measured: the church's withdrawal accepted and silently dropped, the
// steward's own refused by the store as have-newer — neither author able to withdraw.
//
// 120s, not 0, and not 900 — AND IT IS THE WHOLE OF THIS PROTECTION, not half of it. Zero would refuse an
// ordinary NTP-synced phone that happens to be two seconds fast; 900 is the hole. Two minutes covers real
// drift between a handset and a Raspberry Pi. Do NOT read the per-author slots in checkinPermitted() as a
// second protection that covers what this one lets through: across authors the later stamp still wins, so
// this constant IS the bound on how long a stale clearance can outrank a withdrawal. The paragraph on
// checkinPermitted() sets out why that cannot be closed without breaking the cross-author re-grant.
//
// IT REFUSES, RATHER THAN CLAMPING. A clamp would have to be computed at ingest and remembered, and the one
// place that could remember it — the map — is wiped and replayed on every boot, so `min(created_at, now)`
// re-evaluates to created_at after a restart and the poison comes back. A refusal is durable because the
// document never reaches disk, and it is VISIBLE: the console gets OK:false, exactly as the CHECKINPERM_D
// rule in accept() already prefers ("a clearance that silently did not save is a volunteer who turns up next
// month and finds an empty room with nothing to look at").
//
// A WITHDRAWAL IS NEVER REFUSED FOR THIS. Refusing one is the unsafe direction, and a future-dated withdrawal
// can only ever refuse somebody early. Same asymmetry as checkinPermitted().
const CHECKINPERM_MAX_FUTURE = 120;
// CALLERS — every one, per CLAUDE.md rule 2, and there are four, which is BOTH DOORS:
//   • accept()                     — the websocket door, the CHECKINPERM_D branch
//   • the /import loop             — beside carereqIdOk and checkinSessionOkOnIngest, which are there for
//     exactly this reason. /import does store.put with NO accept() pass.
//   • syncChurchFromPeer()         — the cursor pull, relay-to-relay
//   • reconcileChurchWithPeer()    — the negentropy walk, relay-to-relay
// It is deliberately NOT called from note(): note() runs AFTER store.put(), so a refusal there would leave
// the poisoned stamp on disk to be replayed by the next hydrateMaps() with `now` moved past it. It also
// consults NO MAP — only the clock — so it cannot refuse a restore for want of a hydrate, which is the trap
// checkinSessionOkOnIngest's own comment records (an accept() pass on /import once deleted a church's whole
// finance journal).
const checkinPermFutureOk = (e, d) => {
  if (!e || e.kind !== 30078 || !String(d || '').startsWith(CHECKINPERM_D)) return true;
  if ((e.tags || []).some(t => t[0] === 'deleted') || !e.content) return true;   // a withdrawal is never refused
  return (e.created_at || 0) <= Math.floor(Date.now() / 1000) + CHECKINPERM_MAX_FUTURE;
};
// ── WHICH SESSION DOES THE RECORD AT THIS ADDRESS ACTUALLY BELONG TO? ─────────────────────────────────────
//
// RED TEAM 2026-09-10, F1 — a child-safety defect, and the reason this function exists. accept()'s check-in
// branch bound a helper's write to the ['session'] tag ON THE INCOMING EVENT, which is a tag THE WRITER
// CHOOSES, and never asked which session the record at that d-tag belongs to. So a helper cleared and
// in-window for session S1 was correctly refused every READ of a session-S2 record and was nonetheless
// ACCEPTED PUBLISHING AT THAT S2 RECORD'S OWN ADDRESS, by putting ['session', S1] on her event. Measured on a
// live relay: `ada OVERWRITES r2 — session S2, tagged S1` → accepted.
//
// WHAT IT COST, and it is not a read leak. Addressable events are per AUTHOR (replKey is pubkey:kind:d-tag —
// see event-store.mjs), so the forgery does not replace the church's row in the store; it sits BESIDE it, and
// both are served. The console's register keys `byId` on the d-tag SUFFIX and take() is newest-wins, so the
// newer forgery is the row that renders. Before the `ck` tag a helper held no ring key, so a forged `content`
// was garbage that parked in the holding pen for ever — inert. The helper's copy makes it bite: the forger
// seals her own body under the session key she legitimately holds, tags the event S1, and
// _encOpenSealedCopy looks the key up BY THE TAG SHE WROTE. `rec.code` is the pickup code and CheckoutModal
// releases a child on `code.trim() === String(rec.code)`, so a volunteer cleared for one Sunday morning could
// set ANY child's pickup code to a value of her choosing, on any record from any date, and write or clear
// `out` ("collected by…"). The register renders one row per address with no author, so there is nothing on
// screen to notice.
//
// THE RULE: a helper may CREATE a record in a session they hold, and may only UPDATE an address whose records
// AS THIS RELAY ALREADY HOLDS THEM name that same session. Create is the whole feature — a rota volunteer
// checking a child in at the desk — so an address this box holds nothing at is admitted, and that is not a
// hole: a new address is a new record, and the session it names is one the author was entitled to.
//
// ANY DISAGREEMENT REFUSES, rather than "the newest record's session wins" or "the church's copy wins". A
// record is one child at one session; its session is part of its identity and no honest writer ever changes
// it. publishCheckin() mints a fresh id per record and migrateCheckinKeys() RE-PUBLISHES an existing body, so
// both of `trinityone/checkin:`'s two writers re-derive the tag from the same unchanged body
// (src/steward.src.js, _encCleartextTags — "ONE SESSION, and the service's own id"). So two sessions at one
// address is never a state an honest corpus reaches, and treating it as a refusal means a forgery ALREADY on
// disk locks its own address down rather than becoming the thing that answers for it.
//
// A RECORD WITH NO SESSION TAG MAKES NO CLAIM and is skipped, in both directions. Publishing one is legal and
// deliberate — "a church with no service document for today is an ordinary Sunday, not an error", and nothing
// in this feature may stand between a child and the desk — and such a record cannot be opened by a helper at
// all, because _encOpenSealedCopy needs the tag to find a key. So it is not something to refuse a write over,
// and it is not something a conflict can be measured against. (A helper cannot exploit the skip: the helper
// clause requires a non-empty `sid` before this is ever reached, and has since 2026-09-09.)
//
// SCOPED TO THE CHURCH, resolved the same way accept() resolves it, because a d-tag suffix is a relay-GLOBAL
// namespace: on a shared box two congregations can hold `checkin:r1`. A co-tenant's record must not be able to
// refuse this church's write (a denial of service on a children's desk), and must not be able to answer for
// which session this church's address belongs to.
//
// CALLERS — every one, per CLAUDE.md rule 2, and there are four, which is BOTH DOORS:
//   • accept()                     — the websocket door, the CHECKIN_D branch's helper clause
//   • the /import loop             — beside carereqIdOk, which is there for exactly this reason ("A CARE
//     REQUEST'S ID NAMES ITS ASKER, AND THAT HOLDS AT EVERY DOOR"). /import does store.put with NO accept()
//     pass, deliberately and for measured reasons, so a rule that must hold on disk has to be stated here too.
//   • syncChurchFromPeer()         — the cursor pull, relay-to-relay
//   • reconcileChurchWithPeer()    — the negentropy walk, relay-to-relay
// It is NOT called from note(). note() has no CHECKIN_D branch and populates no map from a check-in record —
// it is a map-keeper, and by the time it runs store.put() has already happened. The three ingest sites above
// are where an event is refused BEFORE the store, which is exactly where carereqIdOk sits at the same three.
//
// ⚠ THE INGEST DOOR EXEMPTS THE CHURCH KEY, and that is not laziness. An accept() pass was added to /import on
// 2026-08-20 and reverted the same day because it deleted a church's entire finance journal on a legitimate
// restore: a write-time admission gate cannot answer a question about an archive. This check consults NO MAP
// for the author — only CHURCH_PUBS, which /import populates before its loop — so it cannot refuse a restore
// for want of a hydrate. Never refusing the church's own copy is the second half of that: on a restore the
// church's genuine record must land whatever else the archive happens to carry.
const checkinSessionConflict = (d, cp, sid) => {
  if (!d || !cp || !sid) return false;
  for (const x of store.query({ kinds: [30078], '#d': [d], limit: 200 })) {
    const xcp = namedChurch(x) || (CHURCH_PUBS.has(x.pubkey) ? x.pubkey : '');
    if (xcp !== cp) continue;
    const s = ((x.tags || []).find(t => t[0] === 'session') || [])[1] || '';
    if (s && s !== sid) return true;
  }
  return false;
};
// The ingest half of the rule above, in the shape carereqIdOk has: given an event about to be put in the
// store, may it sit at the address it names? True for everything that is not a check-in record, for a record
// naming no session, and for the church's own copy. False only for a NON-church author whose record would join
// an address this box already holds a DIFFERENT session at.
// A HELPER NEVER TOMBSTONES A RECORD — not even one in her own session. Red team 2026-09-11, F-D: a
// hand-crafted `deleted` event carrying her session tag passed the session test (nothing about it
// disagreed with the stored session) and was STORED, on a tip whose own notes said a helper cannot
// tombstone. Both readers happened to ignore a non-church tombstone, so no child vanished — but a relay
// gate that is looser than the written invariant is one reader change from hiding a present child. The
// church and a safeguarding steward keep the tombstone (removeCheckin); a helper's record write must carry
// a body. Applied at the WEBSOCKET DOOR ONLY — the first version applied it on ingest too, through
// stewardCan(), and the independent audit of that commit measured what the contract comment above already
// says: /import puts every line before hydrateMaps() runs, so the roster inside the archive had not been
// read when the steward's tombstone was judged, it was refused as a helper's, and a child a safeguarding
// steward had removed came back as present on every restore. The ingest doors are the church key's own
// archive and peers that ran this same door; a helper cannot reach them.
const checkinTombstone = (e) => !!(e && ((e.tags || []).some(t => t[0] === 'deleted') || !e.content));
// Does this church — its own key, or a steward it ticked for safeguarding — already hold a record at this
// address? Websocket door only (see checkinTombstone's note on why a roster read must not run on ingest).
const checkinChurchHolds = (d, cp) => {
  if (!d || !cp) return false;
  for (const x of store.query({ kinds: [30078], '#d': [d], limit: 200 })) {
    if (x.pubkey === cp || stewardCan(x.pubkey, cp, 'safeguarding')) return true;
  }
  return false;
};
// …AND DOES A COLLEAGUE ALREADY HOLD IT? The sibling above closes an address the CHURCH holds; this closes
// one another HELPER holds. Measured 2026-09-16: Ada checked a child in with one pickup code, Dana published
// at the SAME address with another, the relay took it, the safeguarding lead was served both, and the console
// renders newest-wins with no author — so the desk releases the child on Dana's code and nothing on any
// screen says the record changed hands. The invariant written beside checkinChurchHolds already said "a
// helper may CREATE records and update her own"; only half of it was enforced.
//
// ⚠ SCOPED TO THIS CHURCH, like checkinSessionConflict. Check-in ids are a relay-GLOBAL namespace on a shared
// box, so counting a CO-TENANT's record here would hand any other church a way to close addresses in this
// church's register — a denial of service dressed up as a safeguard.
//
// ⚠ THIS IS ABOUT ONE ADDRESS, NOT ABOUT ONE CHILD, and the distinction is the whole safety of it. Owner,
// 2026-09-16: "One worker needs to be able to sign in, and another needs to be able to sign out, thats how
// teams work." Exactly so — and collection already writes its OWN record (releaseCheckin mints a `cr…` id and
// names the check-in it collects in a ['rel'] tag), so a colleague signing a child out never writes where the
// first helper wrote and never meets this rule. Anything that ever tempts a future reader to widen this to
// "the helper who created it owns the child" fails an ordinary Sunday. See reference/DOMAIN.md.
//
// Websocket door only — see checkinTombstone's note. An archive from any box running today can legitimately
// carry two helper records at one address; an ingest-side version would silently drop one on every restore,
// and a DIFFERENT one each time, because /import's order is arbitrary.
const checkinOtherHelperHolds = (d, cp, who) => {
  if (!d || !cp || !who) return false;
  for (const x of store.query({ kinds: [30078], '#d': [d], limit: 200 })) {
    const xcp = namedChurch(x) || (CHURCH_PUBS.has(x.pubkey) ? x.pubkey : '');
    if (xcp !== cp) continue;          // a co-tenant's record can never close this church's desk
    if (x.pubkey !== who) return true; // somebody other than the writer already holds this address
  }
  return false;
};
const checkinSessionOkOnIngest = (e, d) => {
  if (!e || e.kind !== 30078 || !String(d || '').startsWith(CHECKIN_D)) return true;
  if (CHURCH_PUBS.has(e.pubkey)) return true;
  const cp = namedChurch(e) || '';
  if (!cp) return true;                       // ownership unproven — owningChurch()/canRead() deny it anyway
  const sid = ((e.tags || []).find(t => t[0] === 'session') || [])[1] || '';
  if (!sid) return true;
  return !checkinSessionConflict(d, cp, sid);
};
const onAnyRoster = (pub, cp) => {
  if (!pub || !cp) return false;
  for (const [id, src] of ROSTER_BY) {
    if (!src || src.cp !== cp || !grantorOk(src)) continue;
    const ppl = ROSTER_PEOPLE.get(id);
    if (ppl && ppl.has(pub)) return true;
  }
  return false;
};
// careId -> sha256 of the need's SKIP TOKEN. The recipient of a care need may mark a day "I don't need help",
// and only they may do it — but once the need's `recipient` field is sealed (H3), the relay can no longer
// see who that is, and gating on a cleartext pubkey would mean publishing "who in this congregation is
// vulnerable" to the relay operator and into every archive.
// So the need carries an opaque `['skiphash', sha256(token)]` tag in the clear, and the token itself is
// encrypted TO THE RECIPIENT ALONE (not under the church-wide care key, which every member holds). To skip a
// day the recipient presents the token; the relay hashes it and compares. It enforces recipient-only writes
// without ever learning who the recipient is — and cannot brute-force it, because the token is random rather
// than derived from an identity.
const CARE_SKIPHASH = new Map();     // careId -> hex sha256 of that need's skip token
const CARE_RECIPIENT = new Map();    // careId -> recipient pubkey — LEGACY (v1 cleartext needs) only
// AUDIT-2026-07-30 S2/S2b: careId -> the church that first opened that need. `care:<id>` is a relay-GLOBAL id,
// exactly like `group:<id>` and `roster:<id>` were before AUDIT-2026-07-24 gave them idOwnerOk() — and the two
// maps above are keyed by the BARE id, so the last church to write one owned the entry. This is what a slot fill
// and a skip are scoped against; it mirrors GROUP_CHURCH.
const CARE_CHURCH = new Map();       // careId -> owning church pubkey
// is `pub` a current steward of church `cp`? (empty/no roster => false => behaviour identical to pre-roster)
// WHAT A DELEGATED STEWARD MAY DO, not merely whether they are one.
//
// The roster has always been a flat list and this check has always been binary: you are a steward of this
// church or you are not, and a steward could do everything a steward can do. A church with four elders who
// want the treasurer on Finance and nobody else — the ordinary ask — had no way to express it, and hiding
// the buttons would have been theatre, because the delegate could do the hidden thing from any other client.
//
// So the roster may now carry `caps: { "<pubkey>": ["finance", …] }` alongside `pubkeys`, and every place
// that used to ask stewardOf() now names the capability it needs. `any` means "acts for this church at all"
// — used by the structural checks that only resolve WHICH church an author belongs to, where the real
// authority test happens further down.
//
// COMPATIBILITY IS THE LOAD-BEARING PART. A roster with no `caps` at all, or a steward absent from it, keeps
// every power they have today. Anything else would silently strip working churches of their delegates the
// moment their relay updated — an availability failure dressed as a security improvement. An EXPLICIT empty
// list is the way to say "nothing": `caps: {"<pub>": []}`.
const STEWARD_CAPS = new Map();   // cp -> Map(steward pubkey -> Set(capability)); absent = every capability
const stewardCan = (pub, cp, cap) => {
  const s = STEWARDS_BY.get(cp);
  if (!(cp && s && s.has(pub))) return false;
  const byPub = STEWARD_CAPS.get(cp);
  const caps = byPub && byPub.get(pub);
  if (!caps) return true;                       // no capabilities recorded for them → full steward (compat)
  return cap === 'any' ? caps.size > 0 : caps.has(cap);
};
// THE SAME QUESTION, WITH THE COMPATIBILITY BRANCH REFUSED — and it is refused on purpose.
//
// stewardCan() answers `!caps` as "full steward (compat)": a steward appointed before capabilities existed
// keeps everything, so that upgrading this relay cannot strip a working delegate. That is right for the
// fourteen rules that share it and WRONG for a capability that has to be given deliberately.
//
// The console has said exactly this since 2026-08-20, in capNeedsExplicitGrant and the padlock beside it:
// "the children's register has to be given on purpose — it isn't included in everything", because before
// that date NO delegate could open a check-in record at all, so inheriting it on upgrade would hand every
// steward a church has ever appointed the name, room and pickup code of every child, with nobody asked.
//
// This is the relay agreeing with that, for the one write it now admits from a steward: clearing a person
// for children's check-in. An UNSCOPED steward is refused here and is not refused by stewardCan().
const stewardCanExplicitly = (pub, cp, cap) => {
  const s = STEWARDS_BY.get(cp);
  if (!(cp && s && s.has(pub))) return false;
  const byPub = STEWARD_CAPS.get(cp);
  const caps = byPub && byPub.get(pub);
  return !!(caps && caps.has(cap));
};
// WHO MAY CLEAR A PERSON FOR CHILDREN'S CHECK-IN — the church itself, or a steward it EXPLICITLY ticked for
// safeguarding.
//
// CALLERS — every one, per CLAUDE.md rule 2, and there is now exactly ONE: accept()'s CHECKINPERM_D branch.
// It was TWO until 2026-09-10 (accept() and note()'s CHECKINPERM_D branch, "so the websocket and the ingest
// cannot disagree about who authored a clearance"), and the second one was RED TEAM F3: note() runs on every
// boot rehydrate, so asking it there meant re-asking it for ever, against a roster that has moved on, and a
// withdrawing steward being re-scoped DROPPED HER TOMBSTONE and re-granted the clearance she had withdrawn.
// The question is now asked where it has a true answer — at the door, when the document is written — and
// re-asked of a CLEARANCE at use time by checkinPermAuthorLive(), which is the same question against the
// remembered author. See the model note on checkinPermitted(), and the paragraph in note()'s CHECKINPERM_D
// branch that states exactly what that does and does not close.
//
// NOTHING TRUSTS A ['church'] TAG ON ITS OWN. `namedChurch(e)` only returns a CONFIGURED church, and the
// steward test then requires the author to be on THAT church's signed roster — so a co-tenant church's
// steward, who is on their own roster and not ours, resolves to '' here.
const checkinPermGrantor = (e) => {
  if (CHURCH_PUBS.has(e.pubkey)) return e.pubkey;
  const cp = namedChurch(e);
  return stewardCanExplicitly(e.pubkey, cp, 'safeguarding') ? cp : '';
};
// M2: a delegated leader/care-admin grant is only honoured while the steward who authored it is STILL a
// steward (or the church/network key). So revoking a steward immediately drops the group-leader and
// care-team grants they created — no re-derivation pass, the check just runs at use-time.
// REVIEW-2026-07-20 B3: `CHURCH_PUBS.has(src.by)` / `NETWORKS.has(src.by)` were unscoped, so a grant authored
// by ANY church or ANY network key counted as a valid grantor for ANY church — which feeds careAdmin() below
// and thus cross-tenant care-PII reads. Scoped to the church the grant is actually for.
const grantorOk = (src) => !!(src && (src.by === src.cp || stewardCan(src.by, src.cp, 'any')));
// is `pub` on the care-team of church `cp`? (a member of the roster of cp's configured care-team group)
// AUDIT-2026-07-24 CRITICAL-2: team ids are a relay-GLOBAL namespace, and this never checked that the roster
// it resolved actually BELONGS to cp. A co-tenant church published roster:<cp's team id> listing itself,
// satisfying grantorOk with its own {by:B, cp:B} — and careAdmin() is a read grant for cp's carereq:, safe:,
// safeguarding lists and (via the default-deny branch) every kind-30078 doc of that church. Require the
// roster's own recorded church to be cp; ownership is additionally pinned at write time in note().
// A CHILD IS NEVER ON THE CARE TEAM (owner, 2026-10-10), WHATEVER THE ROSTER SAYS. The roster is written with the
// same member picker every team uses, and that picker rightly offers children (a youth band is a team), so a
// child can land on the care team's roster by one ordinary click. Until this check, that click handed them
// adults' asks for help, the children list, parent links, other members' clearances and every church document
// careAdmin() grants below. Asked per church (minorOf, never the relay-wide union): only a person's own church
// says they are a child. It can only REFUSE — an adult's grant is unchanged.
// Phase 2 (2026-10-20, owner-approved): THE NETWORK KEY IS NEVER A CARE ADMIN. careAdmin() stays a reader of
// minors:/guardians: and the care docs on purpose (a real care admin must read them) — but two networkOf paths
// let the shared cross-church key BECOME one and walk back in through this door: it could be listed on the
// care-team roster, and it could AUTHOR that roster (grantorOk/idOwnerOk USED TO admit networkOf; N1 removed it from both). Both are closed
// here, not in grantorOk — which also feeds group-leader HOSTING grants the owner is keeping. So: a network
// key is refused outright (|| networkOf(pub,cp)), AND a roster authored by a network key confers care-admin to
// nobody (the grantor must be the church itself or an 'any'-steward, never the network key). A church- or
// steward-authored roster is unchanged, so every legitimate care admin still passes.
// DEFENCE IN DEPTH: grantorOk() no longer admits networkOf (N1), so a roster authored by a network key is already refused twice over (the N1 ROSTER_D gate in note(), and grantorOk); this inline grantor clause (church or 'any' steward only) is a further lock and is not independently tested.
const careAdmin = (pub, cp) => { if (minorOf(pub, cp) || networkOf(pub, cp)) return false; const g = cp && MEALS_ADMIN_GROUP.get(cp); const src = g && ROSTER_BY.get(g); const ppl = g && ROSTER_PEOPLE.get(g); return !!(ppl && ppl.has(pub) && src && src.cp === cp && (src.by === src.cp || stewardCan(src.by, src.cp, 'any'))); };
// FIRST-WRITER OWNERSHIP for relay-global id namespaces (group:<id>, roster:<id>). Nothing in the d-tag binds
// an id to the church that created it, so any configured church key could republish another church's id and
// take it over — flipping an invite-only group to public (its whole history then served to anonymous REQs) or
// installing itself on a care-team roster. Once an id is known, only its owning church (or that church's
// network/steward) may rewrite it. Mirrors the pattern EVENT_D/PIN_D/HIDE_D already use via GROUP_CHURCH.
// AN ID THAT NAMES ITS OWNER MAY ONLY BE CLAIMED BY THAT OWNER.
//
// The client namespaces group / roster / care ids with the owning church's pubkey prefix
// (`94a53b5b-announce`), and until now nothing here checked that the prefix matched the signer. So on a relay
// that had never received the real definition, `idOwnerOk` fell to first-writer-wins and ANY co-tenant church
// could publish `<someone-else's-prefix>-announce` and become its owner — then mark the room child-safe, flip
// invite-only to open, or install itself as that team's care-admin. That does not merely fail to block a
// rule; it hands a congregation's room to another church.
//
// Which relay lacks which definition is not hypothetical: the console publishes group definitions with
// `publish()` (Promise.any — resolves on the FIRST relay to accept) while members' apps fan their traffic to
// every configured relay. The two paths routinely diverge.
//
// Deliberately NOT authorisation on its own. Eight hex characters is 32 bits and can be ground out on a GPU,
// so a determined attacker could mint a key whose pubkey shares a victim's prefix. It is a REFUSAL rule: it
// can only ever deny a claim, never grant one, and the owner still has to satisfy the ordinary church /
// network / steward check below. New ids carry 16 characters (64 bits), which is not grindable; 8 is accepted
// for the ids already in the field.
const ID_OWNER_RE = /^([0-9a-f]{8,64})-/;
function idNamesOwner(id) {
  const m = ID_OWNER_RE.exec(String(id || ''));
  if (!m) return '';                             // no embedded owner — nothing to check
  for (const cp of CHURCH_PUBS) if (cp.startsWith(m[1])) return cp;
  return '';                                     // names a church this relay does not carry — not our business
}
// A CARE REQUEST ID NAMES ITS ASKER — `<askerpubprefix>-<random>`, checked with nothing remembered.
//
// ONE RULE, NOT TWO. This began as a map of who-claimed-which-id, and when the id check was added the map
// stayed on as a fallback for ids minted before it. That fallback was not free: the map was only ever
// consulted in accept(), so a request with no owner prefix had protection at ONE door out of four — the very
// bypass the id check exists to close, preserved inside the thing that replaced it. An id that names nobody is
// now refused outright. Decided with the owner, 2026-08-28: this lands before the pilot, so no member is
// running an app old enough to mint one.
//
// The first attempt was a map of who-claimed-which-id, and it only ever guarded accept(). accept() is the live
// write door; /import and relay-to-relay sync call store.put() directly and never reach it, so a forged copy
// could arrive by replication and sit beside the real one — and every reader picks newest-wins. This check has
// no such gap because it holds no state: it is a property of the event, true at every door, on every relay,
// after every restart, and for any entry point added later.
//
// An id with no owner prefix is REFUSED, not waved through. See the note above on why the fallback had to go.
function carereqIdOk(e, d) {
  if (!d.startsWith(CAREREQ_D)) return true;
  const m = ID_OWNER_RE.exec(d.slice(CAREREQ_D.length));
  if (!m) return false;                                  // ONE RULE: an id that names nobody names nobody
  return String(e.pubkey || '').startsWith(m[1]);        // the id names them, so only they may write here
}
// -- AN ARRIVAL'S ADDRESS NAMES ITS AUTHOR, AND THAT HOLDS AT EVERY DOOR ----------------------------------
//
// THE STATELESS HALF of the arrival rule, in the shape carereqIdOk has and for the identical reason: a rule
// that must hold on disk cannot live only in accept(). The import loop and the two relay-to-relay paths call
// store.put() directly and never reach accept(), so a forged arrival could arrive by replication and sit
// beside the honest one -- and every reader is newest-wins. This check holds NO STATE and consults NO MAP: it
// is a property of the event, true at every door, on every relay, after every restart, and for any entry
// point added later. Read carereqIdOk's own comment for the measurement that made this the house shape.
//
// AND THAT MAP-FREEDOM IS NOT TIDINESS, IT IS THE RESTORE. The other half of this rule -- is the session open
// -- reads CHECKIN_HELPERS, which the import loop has not hydrated when it runs, so it stays at the websocket
// door (see checkinArrivalWindowOpen). This half is what an archive and a peer sync get, and it can be given
// to them precisely because it asks the event about itself.
//
// WHAT IT BUYS: a member may write an arrival at their OWN address and at nobody else's. That is the whole
// authority an arrival carries -- "this pubkey, which the church knows, says it is here" -- so binding the
// address to the signer is binding the document to its only claim.
//
// THE SUFFIX IS `<sessionId>:<authorpubhex>`, split from the RIGHT, because a session id may legally contain
// a colon (checkinHelperSid admits `[A-Za-z0-9._:-]`). An address that names nobody is REFUSED outright, not
// waved through -- carereqIdOk's "ONE RULE, NOT TWO": a fallback for unprefixed ids is the very bypass the
// check exists to close, preserved inside the thing that replaced it.
//
// IT IS INERT FOR EVERY OTHER DOCUMENT, and in particular it can never fire on a `trinityone/checkin:` --
// the two prefixes are disjoint (`checkin:` vs `checkina...`), so no register row is ever judged by this rule
// and no arrival is ever judged by the register's.
//
// CALLERS -- every one, per CLAUDE.md rule 2, and there are four, which is BOTH DOORS:
//   * accept()                     -- the websocket door, the CHECKINARRIVAL_D branch
//   * the import loop              -- beside carereqIdOk and checkinSessionOkOnIngest
//   * syncChurchFromPeer()         -- the cursor pull, relay-to-relay
//   * reconcileChurchWithPeer()    -- the negentropy walk, relay-to-relay
// BOUNDED AND SPLIT AT A FIXED POSITION, which is the house discipline (ID_OWNER_RE anchors at the start with
// a bounded quantifier; checkinHelperSid caps a session id at 128 characters and checks its charset). The
// first version of this read `/^(.+):([0-9a-f]{64})$/`, and a LEADING `.+` is the one shape that scans: for a
// non-matching d-tag the engine retries the 64-character tail at every split point, so a megabyte d-tag —
// which the advertised 1 MB message cap permits — is 64M character comparisons at a door that runs before
// anything else. Nothing here needs a search: the author half is a FIXED 64 hex at the END, so the colon's
// position is arithmetic. Self-audit of 7285dc1, 2026-09-11.
//
// THE CAP is the 128-character session id checkinHelperSid admits, plus the colon and the 64 hex, plus slack.
// An address longer than that names a session no envelope can exist for, so refusing it costs nothing.
const ARRIVAL_ADDR_MAX = 200;
function arrivalAddrOf(d) {
  const rest = String(d || '').slice(CHECKINARRIVAL_D.length);
  if (!rest || rest.length > ARRIVAL_ADDR_MAX) return null;
  const cut = rest.length - 65;                          // ':' + 64 hex, at the end and nowhere else
  if (cut <= 0 || rest[cut] !== ':') return null;        // cut <= 0 also refuses an address with an EMPTY session id
  const who = rest.slice(cut + 1);
  // ONE SPELLING, lower case, as every other pubkey rule on this box. ⚠ NO TEST REDDENS THIS LINE, and that is
  // stated rather than papered over (CLAUDE.md rule 4). The sabotage matrix of 2026-09-11 measured it: delete
  // it and all 20 tests stay green, because every REACHABLE caller then refuses the same address one step
  // later by comparison — arrivalIdOk compares `who` to e.pubkey and arrivalAuthor's result is compared to
  // `authed`, and both of those are always 64 lower-case hex, so an upper-case or junk tail simply fails to
  // equal them. It is kept as the parser's CONTRACT rather than as a live refusal: `arrivalSid` has no such
  // comparison behind it, so a future caller that trusted a sid parsed out of a junk address would have no
  // second line of defence. Do not read it as a gate, and do not delete it as dead.
  if (!/^[0-9a-f]{64}$/.test(who)) return null;
  return { sid: rest.slice(0, cut), who };
}
function arrivalIdOk(e, d) {
  if (!e || e.kind !== 30078 || !String(d || '').startsWith(CHECKINARRIVAL_D)) return true;
  const a = arrivalAddrOf(d);
  if (!a) return false;                                  // ONE RULE: an address that names nobody names nobody
  return String(e.pubkey || '').toLowerCase() === a.who; // the address names them, so only they may write here
}
// -- A PUSH TOKEN'S ADDRESS NAMES ITS AUTHOR, AND THAT HOLDS AT EVERY DOOR ---------------------------------
//
// THE STATELESS HALF of the pushtoken rule, in the exact shape arrivalIdOk has and for the identical reason:
// the generic kind-30078 member catch-all (memberDocTypeOk) binds a d-tag to a member but NOT the d-suffix to
// the author, so without this member A could register an iOS push token under member B's key — d=pushtoken:<B>
// signed by A — and a future sender would then wake A's phone for B, or silence B by overwriting their token.
// This check holds NO STATE and consults NO MAP: it is a property of the event, true at every door, on every
// relay, after every restart, so it is applied at the websocket door AND at all three ingest sites that call
// store.put() with no accept() pass (the /import loop, syncChurchFromPeer, reconcileChurchWithPeer) — exactly
// where arrivalIdOk and carereqIdOk sit, for exactly the same reason. The suffix is a BARE 64-hex pubkey (no
// sessionId, unlike an arrival), so there is nothing to split: slice it, validate it, require it to equal the
// signer. An address that names nobody is REFUSED outright, not waved through — carereqIdOk's "ONE RULE". It is
// inert for every other document (the prefix guard returns true). The relay-wide MEMBERS.has() membership check
// is accept()'s ALONE (it consults a hydrated map), mirroring how churchWriter stays out of arrivalIdOk.
function pushtokenIdOk(e, d) {
  if (!e || e.kind !== 30078 || !String(d || '').startsWith(PUSHTOKEN_D)) return true;
  const who = String(d).slice(PUSHTOKEN_D.length);
  if (!/^[0-9a-f]{64}$/.test(who)) return false;         // ONE RULE: an address that names nobody names nobody
  return String(e.pubkey || '').toLowerCase() === who;   // the address names them, so only they may write here
}
// The session an arrival's ADDRESS names -- the identity half of `<sessionId>:<authorpubhex>`. Read from the
// address rather than from the ['session'] tag, because the address is what the store keys on and the tag is
// one more thing a writer chooses; accept() then requires the tag to AGREE, so the cleartext tag every reader
// routes by cannot name a session other than the one the record lives at (the F1 shape, refused by shape).
const arrivalSid = (d) => { const a = arrivalAddrOf(d); return a ? a.sid : ''; };
// The pubkey an arrival's ADDRESS names. Only ever equal to e.pubkey on a stored event (arrivalIdOk), so
// canRead can answer "is this yours" from the d-tag alone.
const arrivalAuthor = (d) => { const a = arrivalAddrOf(d); return a ? a.who : ''; };
function idOwnerOk(owner, e, id) {
  const cp = namedChurch(e) || e.pubkey;
  if (!owner) {
    const named = idNamesOwner(id);
    if (!named) return true;                     // unknown id, no embedded owner → first writer takes it
    // the id says whose it is; only that church, its network or its stewards may claim it
    return cp === named || stewardCan(e.pubkey, named, 'any');
  }
  return cp === owner || stewardCan(e.pubkey, owner, 'any');
}
// the church a steward-authored CONTENT event acts for: its ["church", <cp>] tag, validated to a configured church.
const namedChurch = (e) => { const t = (e.tags || []).find(t => t[0] === 'church'); const h = t && (toHexPub(t[1]) || t[1]); return h && CHURCH_PUBS.has(h) ? h : ''; };
// The church a CHAT LINE names with a `['p', <churchpub>]` tag, when this relay carries it; '' when none does. The member
// app tags every group message this way. It is an author-supplied clue, so it is only ever used to NARROW a read
// (see canRead's kind-1 branch), and is never an authorization grant by itself.
const messageNamedChurch = (e) => { for (const t of (e.tags || [])) { if (t[0] !== 'p' || !t[1]) continue; const h = toHexPub(t[1]) || t[1]; if (CHURCH_PUBS.has(h)) return h; } return ''; };
// Resolve the church a kind-30078 doc BELONGS to, for the default-deny read gate (C1). Four shapes exist
// in the corpus, in decreasing order of trustworthiness:
//   1. `<prefix><churchpub>` — the d-tag names it outright (member:/minors:/stewards:/careavail:/safetycheck:…);
//   2. the church key authored it (the ordinary case for church content);
//   3. a steward authored it and named the church in ['church',<cp>] (validated to a configured church);
//   4. a member authored a reply and p-tagged the church (rsvp:/reqreply:/unavail:/guardreq:/stewardreq:).
// Returns '' when ownership can't be proven — the caller MUST treat that as deny, not as public.
const CP_SUFFIXED_D = [MEMBER_D, ADMITTED_D, RESEAT_D, STEWARDS_D, STEWARDREQ_D, BLOCKED_D, MINORS_D, APPROVED_D,
  GUARDIANS_D, MEDIAKEY_D, CAREKEY_D, FINANCEKEY_D, CHECKINKEY_D, NAMEKEY_D, CARETEAM_D, AVAIL_D, SAFETY_D, NOPHOTO_D, JOINPOLICY_D, SHARE_D];
// Doc types an ORDINARY MEMBER legitimately authors while church-tagging them. Their authority comes from
// authorship, not from delegated church authority, so the revoked-steward roster check in canRead() must
// not be applied to them (REVIEW-2026-07-20 B1 — it silently hid every care sign-up from the church).
// CLAUDE.md rule 2 -- EVERY USER OF THIS LIST, and there is exactly one: canRead's `memberWritable`, which
// exempts these from the REVOKED-STEWARD RETRACTION. Nothing else reads it; accept() does not. An arrival
// joins it for the reason the comment above gives: it is a member's own document, authorised by
// authorship, and without the exemption the retraction would refuse to serve a parent's own arrival to
// the worker it is addressed to (the author is neither the church nor a steward). Sibling of CAREREQ_D.
const MEMBER_WRITABLE_D = [SLOT_D, SKIP_D, AVAIL_D, SAFE_D, RSVP_D, REQREPLY_D, UNAVAIL_D, GUARDREQ_D, STEWARDREQ_D, MEMBER_D, CAREREQ_D, NAME_D, CHECKINARRIVAL_D];
// MAY AN ORDINARY MEMBER WRITE A DOCUMENT OF THIS TYPE AT ALL? Asked by accept()'s kind-30078 catch-all and
// nowhere else (CLAUDE.md rule 2: ONE caller, plus the OK-frame reason in the EVENT handler, which only names
// the refusal it already made). NOT the list above: that one answers a READ question (which member-authored
// documents escape the revoked-steward retraction) and carries `careskip:`, which is recipient-only on write.
// This one is the registry's own derivation — every type declared `write: 'member'`, plus the wallet — and it
// is the ONE place the relay lets the registry's columns narrow a decision, for the reason written above k()
// in scripts/trinity-doc-types.mjs: it can only ever refuse. A prefixed name matches by prefix, a bare name
// (the MyData six and chatseen) exactly, so `trinityone/notesX` is not `trinityone/notes`. Stateless — it
// consults no map — but applied at the WEBSOCKET DOOR ONLY: an archive or a peer on a newer version may carry
// a member type this build has never heard of, and refusing it on /import or on sync would lose a member's
// document on restore (accept-is-not-a-retention-rule). Measured before it existed: a member of any church on
// the box could store kind 30078 under ANY d-tag the relay had no rule for — which is how `voice:` shipped
// writable by every member. scripts/relay-refuses-undeclared-member-doc-types.test.mjs.
function memberDocTypeOk(d) {
  const s = String(d || '');
  for (const p of MEMBER_WRITABLE_TYPES) {
    if (p.endsWith(':') ? s.startsWith(p) : s === p) return true;
  }
  return false;
}
// DOES THE RELAY GATE ANYTHING BY THIS NAME? For the OK-frame REASON only, never for a decision: the EVENT
// handler says "undeclared document type" when a member's refused d-tag matches nothing in D and is not a
// finance/ document. A declared type a member may not write (group:, voice:, …) keeps the generic reason.
const GATED_D = Object.freeze(Object.values(D));
function relayGatesType(d) {
  const s = String(d || '');
  if (s.startsWith('finance/')) return true;
  // A STEM COUNTS AS A PREFIX HERE, AND DELIBERATELY DOES NOT IN memberDocTypeOk ABOVE. `trinityone/manna-`
  // is one declared name standing for seven d-tags built from it by concatenation, so an exact-match-only
  // rule made the relay say "this relay has no rule for it" about a document it had just refused under
  // MANNA_D's own branch — measured on a live gateway, 2026-09-22. This function decides NO access; it only
  // chooses which sentence the OK frame carries, so widening it is a diagnostic fix and nothing more.
  // memberDocTypeOk stays exact for a bare name because widening it there would GRANT: `trinityone/notesX`
  // must not be `trinityone/notes`, and nothing on the member-writable list is a stem today.
  for (const p of GATED_D) {
    if (p.endsWith(':') || p.endsWith('-') ? s.startsWith(p) : s === p) return true;
  }
  return false;
}
function owningChurch(e, d) {
  const suf = CP_SUFFIXED_D.find(p => d.startsWith(p));
  if (suf) { const h = toHexPub(d.slice(suf.length)) || ''; if (h && CHURCH_PUBS.has(h)) return h; }
  if (CHURCH_PUBS.has(e.pubkey)) return e.pubkey;
  const named = namedChurch(e); if (named) return named;
  for (const t of (e.tags || [])) {           // member-authored reply → the church it is addressed to
    if (t[0] !== 'p') continue;
    const h = toHexPub(t[1]) || t[1];
    if (h && CHURCH_PUBS.has(h)) return h;
  }
  return '';
}
// finance docs are authored EITHER by the church key itself (encPublish — self-encrypted, no ['church'] tag)
// OR by a steward naming the church in a ['church'] tag. Resolve the owning church for the finance gates from both.
const finCp = (e) => namedChurch(e) || (CHURCH_PUBS.has(e.pubkey) ? e.pubkey : '');
// Split a dual-control bill-approval address finance/billapproval:<billId>:<approverhex> into its two halves,
// the SAME way arrivalAddrOf splits a check-in arrival: the author pubkey is a FIXED 64 hex at the END, so the
// colon's position is arithmetic (no leading-`.+` scan, which is the megabyte-d-tag DoS arrivalAddrOf guards
// against). Returns { bill, who } or null. The accept() branch then requires e.pubkey === who, binding the
// approver named in the address to the signer. Cap mirrors ARRIVAL_ADDR_MAX; an opaque bill id is short.
const BILLAPPROVAL_ADDR_MAX = 200;
function billApprovalAddrOf(d) {
  const rest = String(d || '').slice(FIN_BILLAPPROVAL_D.length);
  if (!rest || rest.length > BILLAPPROVAL_ADDR_MAX) return null;
  const cut = rest.length - 65;                          // ':' + 64 hex, at the end and nowhere else
  if (cut <= 0 || rest[cut] !== ':') return null;        // cut <= 0 also refuses an address with an EMPTY bill id
  const who = rest.slice(cut + 1);
  if (!/^[0-9a-f]{64}$/.test(who)) return null;          // one spelling, lower-case, as every other pubkey rule
  return { bill: rest.slice(0, cut), who };
}
const BLOCKED_BY = new Map();    // churchpub -> Set(blocked member pubkeys); BLOCKED is the union for fast checks
// ⚠ THERE IS NO RELAY-WIDE `BLOCKED` SET ANY MORE, AND THAT IS THE FIX. It existed as the union of every
// church's list, and eleven gates consulted it, so one church's ban silenced its subject across every
// congregation on the box. It is DELETED rather than left unused so that reaching for it is a
// ReferenceError at startup instead of a silent cross-church grant — the same discipline the `isLeader`
// removal used a few hundred lines down ("a site that forgets is a ReferenceError at startup rather than a
// silent grant"). Ask `blockedBy(pub, cp)` below, which needs a church and therefore cannot be got wrong
// by accident.
function rebuildBlocked() { rebuildMembers(); }
// ⚠ IS `pub` BANNED BY CHURCH `cp` — WHICH IS THE ONLY CHURCH ENTITLED TO AN OPINION ABOUT THEM.
//
// A ban is a judgement a church makes about its OWN people. `BLOCKED` is every church's list merged, so a
// gate that consults the union lets any co-tenant church on the same box silence a named person everywhere
// on it — including inside a church that has never heard of the dispute. This box hosts many churches at
// once (relay/church.json carries nine today), so that is the ordinary case and not an exotic one.
//
// MEASURED before the fix, 2026-09-15, on a clean two-church relay: a member of church B who had never
// touched church A could write to B; church A published a blocklist naming them; B refused their next write
// with "blocked: not a member or not permitted for this group"; church A cleared its list and B accepted
// them again. Three steps, one victim, two unrelated churches.
//
// THIS IS THE SAME DEFECT AND THE SAME FIX AS `minorOf` (AUDIT-2026-07-30 S3), whose note says it in almost
// these words about MINORS. Blocks were left on the union when minors were scoped. Do not re-merge them.
//
// ⚠ AND THE OPPOSITE FAILURE IS AS BAD: a ban that stops biting is a church unable to remove someone from
// its own rooms. Every change below keeps the refusal — it only asks the RIGHT church's list. The test file
// carries a case for each direction, and a fix that satisfies only one of them is not the fix.
function blockedBy(pub, cp) {
  const s = cp && BLOCKED_BY.get(cp);
  return !!(s && s.has(pub));
}
// effective membership = everyone who published a member: doc, minus the blocked, minus (for a church that
// requires approval) anyone the steward hasn't admitted yet. A pending member's doc is stored (so the steward
// sees the request) but grants no posting rights until they're on that church's admitted list.
function rebuildMembers() {
  MEMBERS.clear();
  for (const [cp, set] of MEMBER_DOCS) {
    const gated = REQUIRE_APPROVAL.has(cp), admitted = ADMITTED_BY.get(cp);
    for (const pk of set) {
      if (blockedBy(pk, cp)) continue;
      if (gated && !(admitted && admitted.has(pk))) continue;   // awaiting approval
      MEMBERS.add(pk);
    }
  }
}
// safeguarding: per-church lists of minors and of adults cleared to contact youth (unions for fast checks)
const MINORS_BY = new Map();   // churchpub -> Set(minor pubkeys)
const MINORS = new Set();
function rebuildMinors() { MINORS.clear(); for (const s of MINORS_BY.values()) for (const p of s) MINORS.add(p); }
// Which churches ALLOW a child to publish a photograph (features.childPhotos on the church's own kind-0).
// DEFAULT-DENY: a church absent from this set does not allow it. That is the safe direction — but it is only
// SAFE, not correct, if the set is actually populated: an empty set silently refuses photos for a church that
// deliberately allows them. hydrateMaps() therefore replays kind 0 explicitly. It did not, originally, and
// this comment claimed it did; the claim was never checked and an audit disproved it with a restart probe.
const CHILD_PHOTOS_OK = new Set();
// Churches that have switched member photos OFF entirely (features.memberPhotos === false). The PARENT of the
// children's switch above, and until now it had exactly the bug the child one had before 2026-08-28: it lived
// only in the client, so a church that had turned photos off still had them accepted and served. Measured on
// the live relay: with the switch off, an adult's photograph was stored without complaint.
// Note the polarity — member photos are ON by default and a church opts OUT, so this records the churches
// that said no, whereas CHILD_PHOTOS_OK records the ones that said yes.
const MEMBER_PHOTOS_OFF = new Set();
// A steward's per-member "reset this person's photo" — d=nophoto:<churchpub>, content {"pubkeys":[…]}.
// The THIRD photo control, and until now the only one with no relay half at all: `nophoto:` was consulted
// here solely to decide who may WRITE the list, never to decide what may be published. So the reset was a
// display convention of the current app build — measured 2026-08-31 against a real gateway, a suppressed
// ADULT and a suppressed CHILD each re-published a kind-0 carrying a photograph, both were accepted, and
// both were then served to another member. Any older build, any modified build and every other Nostr client
// showed the photograph the church had reset.
// Kept DELIBERATELY separate from childPhotoBlocked: with church-wide child photos off (the default) a child
// is already covered by that rule and the console back-fills every minor into this list, so the child case
// looks fine while the adult case — which is what this control is mostly used for — never worked.
const NOPHOTO_BY = new Map();   // churchpub -> Set(member pubkeys whose photo this church has reset)


const APPROVED_BY = new Map(); // churchpub -> Set(approved-adult pubkeys)
const APPROVED = new Set();
function rebuildApproved() { APPROVED.clear(); for (const s of APPROVED_BY.values()) for (const p of s) APPROVED.add(p); }
// safeguarding v2: parent↔child links (a guardian may always DM their own child, even if not cleared for youth generally)
const GUARDIANS_BY = new Map(); // churchpub -> Map(childPub -> Set(parentPubs))
const GUARDIANS = new Map();    // childPub -> Set(parentPubs) (union across churches)
function rebuildGuardians() { GUARDIANS.clear(); for (const m of GUARDIANS_BY.values()) for (const [c, ps] of m) { let s = GUARDIANS.get(c); if (!s) { s = new Set(); GUARDIANS.set(c, s); } for (const p of ps) s.add(p); } }
// ── PENDING CHILDREN, AND THE ONE SET EVERY MINOR GATE READS (SIGNUP-SAFEGUARDING-GAPS gap 1A; owner rulings D1, D6) ──
// `MINORS_BY` (churchpub -> Set) is what minorOf() and ~20 raw gates read. It used to be exactly the church-signed
// `minors:` list, so a child existed for the relay only AFTER a human wrote it. It is now the EFFECTIVE set, rebuilt per
// church by rebuildEffectiveMinors():
//     explicit `minors:`  ∪  PENDING children
// where C is PENDING in church cp iff some parent P has
//     ( a VALID-ACK guardreq (C,P) naming cp   OR   `guardians:<cp>` links C to P )
//     AND C is not in `minors:` AND the pair "C|P" is not `closed` AND C is not cleared (`approved:`), a steward, or a church.
// Both signals are unforgeable: the ack is signed by the CHILD'S OWN key (verified at fold time in note(), so live,
// /import, sync and hydrate all verify it), and `guardians:` is church-signed and owner-only. There is deliberately NO
// "not linked" exclusion: Confirm writes guardians: and THEN minors: as two relay writes, and a steward-initiated link
// (linkParent) does the same, so a linked-but-unmarked child must stay gated until `minors:` lands or the pair is closed.
// PER CHURCH, never the relay-wide union (AUDIT-2026-07-30 S3, minorOf's comment): an entry lives in the set of the church
// the ack/link names, and a co-tenant church cannot put anyone in another church's set. DESIGNED BEHAVIOUR (owner D1): the
// union reaches the DM and care gates too, so a parent cannot DM their own pending child until the link is confirmed.
const MINORS_EXPLICIT_BY = new Map();   // churchpub -> Set(pubkeys) — the church-signed minors: list ONLY
const PENDING_REQ_BY = new Map();       // churchpub -> Map(childPub -> Set(parentPub)) — guardreqs carrying a valid child-key ack
const GUARDIANS_CLOSED_BY = new Map();  // churchpub -> Set("childPub|parentPub") — declined / unlinked pairs, from guardians:.closed
function rebuildEffectiveMinors(cp) {
  if (!cp) return;
  const explicit = MINORS_EXPLICIT_BY.get(cp) || EMPTY_SET, closed = GUARDIANS_CLOSED_BY.get(cp) || EMPTY_SET, approved = APPROVED_BY.get(cp) || EMPTY_SET;
  const out = new Set(explicit);
  const cand = new Map();   // child -> Set(parents) that vouch for them, from either signal
  const add = (c, p) => { let t = cand.get(c); if (!t) { t = new Set(); cand.set(c, t); } t.add(p); };
  const reqs = PENDING_REQ_BY.get(cp); if (reqs) for (const [c, ps] of reqs) for (const p of ps) add(c, p);
  const links = GUARDIANS_BY.get(cp); if (links) for (const [c, ps] of links) for (const p of ps) add(c, p);   // THIS church's map, never the relay-wide GUARDIANS union
  for (const [c, ps] of cand) {
    if (explicit.has(c) || approved.has(c) || c === cp || CHURCH_PUBS.has(c) || stewardCan(c, cp, 'any')) continue;
    for (const p of ps) if (!closed.has(c + '|' + p)) { out.add(c); break; }
  }
  MINORS_BY.set(cp, out);
  if (!_hydrating) rebuildMinors();
}
// The ack's d-tag. DELIBERATELY BUILT FROM THE GUARDREQ PREFIX, not a new `trinityone/…:` name: the ack is a detached event
// that is NEVER stored or published on its own, so it must not become a registered document type (doc-registry.test.mjs
// refuses a literal the registry has not declared, and declaring it write:'member' would tell the registry members may
// publish one). Were one ever published standalone it would read as a guardreq naming the "child" `ack:<cp>`, which is not
// 64-hex, so accept()'s GUARDREQ_D branch refuses it at the door and note() ignores it.
const GUARDACK_D = GUARDREQ_D + 'ack:';
// Is this guardreq's ack GENUINE for church cp? The ack is a detached event the CHILD'S key signed: kind 30078, d =
// GUARDACK_D + <cp> (= the guardreq prefix + 'ack:'), a ['p', parent] tag naming the guardreq's author, content {parent, church}. Anything else
// (absent, malformed, signed by another key, naming another parent or church) is simply not an ack — the guardreq is
// stored and ignored, never refused, so older apps keep working.
function guardAckOk(e, child, cp) {
  let c; try { c = JSON.parse(e.content || ''); } catch { return false; }
  const a = c && typeof c === 'object' ? c.ack : null;
  if (!a || typeof a !== 'object' || a.kind !== 30078 || a.pubkey !== child) return false;
  try { if (!verifyEvent(a)) return false; } catch { return false; }
  const tags = Array.isArray(a.tags) ? a.tags : [];
  const dT = tags.find(t => t[0] === 'd'), pT = tags.find(t => t[0] === 'p');
  if (!dT || dT[1] !== GUARDACK_D + cp) return false;
  if (!pT || (toHexPub(pT[1]) || pT[1]) !== e.pubkey) return false;
  let ac; try { ac = JSON.parse(a.content || ''); } catch { return false; }
  return !!ac && (toHexPub(ac.church) || ac.church) === cp && (toHexPub(ac.parent) || ac.parent) === e.pubkey;
}
// Fold ONE guardreq document into PENDING_REQ_BY. Called from note(), so every route that stores an event runs it.
function foldGuardReq(e, d, removed) {
  const child = toHexPub(d.slice(GUARDREQ_D.length)) || '';
  if (!child || child === e.pubkey) return;
  const touched = new Set();
  for (const [cp, m] of PENDING_REQ_BY) { const ps = m.get(child); if (ps && ps.delete(e.pubkey)) { if (!ps.size) m.delete(child); touched.add(cp); } }   // the doc is replaceable: the newest copy decides
  if (!removed) {
    for (const t of (e.tags || [])) {
      if (t[0] !== 'p' || !t[1]) continue;
      const cp = toHexPub(t[1]) || t[1];
      if (!CHURCH_PUBS.has(cp) || !guardAckOk(e, child, cp)) continue;
      let m = PENDING_REQ_BY.get(cp); if (!m) { m = new Map(); PENDING_REQ_BY.set(cp, m); }
      let ps = m.get(child); if (!ps) { ps = new Set(); m.set(child, ps); }
      ps.add(e.pubkey); touched.add(cp);
    }
  }
  if (!_hydrating) for (const cp of touched) rebuildEffectiveMinors(cp);
}
function guardianLinked(a, b) { const ga = GUARDIANS.get(a); if (ga && ga.has(b)) return true; const gb = GUARDIANS.get(b); return !!(gb && gb.has(a)); }
// ── per-church safeguarding (SECURITY-AUDIT-2026-07-20 C2, CRITICAL) ───────────────────────────────
// MINORS / APPROVED / GUARDIANS are relay-wide UNIONS of every church's list, and the DM gate consulted
// the unions. Because /config self-registration is open by default, anyone could stand up a "church" on
// the shared relay and publish `approved:<their own key>` — becoming a cleared adult for EVERY minor of
// EVERY church on the box. A congregation's DBS list was only as strong as the laxest tenant.
// The gate is now evaluated per-church, over churches the CHILD ACTUALLY JOINED. That is what defeats the
// attack: membership is self-asserted (a `member:` doc signed by the member), so a hostile church can list
// whoever it likes in its own minors doc but cannot make that child one of its members — it is excluded
// from the evaluation entirely, and so can neither grant clearance nor withhold it.
// A CHILD IS NEVER A CLEARED WORKER, whatever is stored. Being on a church's minors list BEATS being on its
// cleared list, and the two cannot both count for the same person.
//
// Rev. Miriam, doing safeguarding on her console for the first time (long sim session 2): every member's
// button reads the same words, "Clear for youth", with nothing on it naming the row. Her press landed on the
// wrong one and cleared Ivy, aged six, whom she had marked as a child two minutes earlier. One tap, no
// confirmation, no objection. Both documents then held Ivy:
//     trinityone/minors:<cp>    {"pubkeys":["04c43921…"]}
//     trinityone/approved:<cp>  {"pubkeys":["04c43921…", …]}
//
// The contradiction was harmless only by luck: the kind-4 gate checks BOTH directions, so a cleared child
// still could not reach another child because the SENDER was a minor. The danger arrives when the steward
// CORRECTS the mistake — unmark the child and the stale clearance is all that remains, and a six-year-old
// becomes an adult this relay treats as cleared to privately message children. Fixing one error activated a
// worse one, which is the worst shape a safeguarding bug can have.
//
// Enforced HERE rather than in the console because a console is a client: it can be old, modified, or simply
// wrong, and this is the one boundary that has to hold anyway. Cleaning up the stored list is still worth
// doing, but it is not what makes the rule true.
const approvedIn = (pub, cp) => {
  if (minorOf(pub, cp)) return false;
  const s = APPROVED_BY.get(cp); return !!(s && s.has(pub));
};
// WHO MAY SEE A CHILD'S REQUEST FOR HELP — the church's cleared-adults list, a steward given the safeguarding
// job, and the church's own console. Deliberately its own predicate rather than safeguardAllows(), for two
// reasons that both matter:
//
//   1. IT GRANTS, IT DOES NOT MERELY PERMIT. The first version of this gate ran safeguardAllows() as a veto in
//      front of the ordinary care-team rule, which meant a reader had to be cleared AND hold a care role. So
//      the very people the child's phone encrypts to — a cleared youth worker, the safeguarding steward —
//      held a key to a message the relay would never hand them, and the request sat unread until somebody
//      opened the church console. A child who wrote "I don't want to go home tonight" could wait a week.
//
//   2. NO GUARDIANS. safeguardAllows() lets a linked parent through, and for a private message that is the
//      whole point — a parent reaching their own child. A request for help is the opposite case: a child may
//      be asking BECAUSE of something at home, and a confidential route that the family can read is not a
//      confidential route. This is the one place the two questions genuinely differ.
//
// Scoped to ONE church, like every safeguarding rule here. Whether someone is a child is a judgement only
// their own church makes, and a request names the church it was made in.
const childCareReader = (other, cp) => other === cp || approvedIn(other, cp) || stewardCan(other, cp, 'safeguarding');
const guardianLinkedIn = (a, b, cp) => { const m = GUARDIANS_BY.get(cp); if (!m) return false; const ga = m.get(a); if (ga && ga.has(b)) return true; const gb = m.get(b); return !!(gb && gb.has(a)); };
// THE SAME QUESTION, ASKED IN ONE DIRECTION: is `guardian` recorded as a PARENT OF `child`, in this church's
// own map? GUARDIANS_BY is childPub -> Set(parentPubs), so this is simply the map read the way it is written.
//
// guardianLinkedIn() above matches EITHER way round, and that is right wherever one side is already known to
// be a child — safeguardAllows() has established `minorPub` is a minor before it asks. It is wrong wherever
// the side being matched is an arbitrary pubkey out of a document, because "linked to" then quietly includes
// SIBLING: two children of one parent are each linked to that parent, so a symmetric test plus a
// "the reader is not a minor" guard admits any child of the family the church has not marked as a minor.
//
// Measured on this branch, 2026-09-09: a second child of the same parent, present in `guardians:` and NOT in
// `minors:` — a teenager who has aged out, or a church that keeps one list up to date and not the other — was
// served their sibling's check-in record. Metadata only (that it exists, its d-tag, the session, the
// timestamp, the parent's pubkey; the body stays sealed under the session key) and within one family, so it
// is not a cleartext leak; it is a gate whose entire strength had drifted onto minorOf(), which stops working
// the moment a church's two safeguarding lists differ. reference/DOMAIN.md: churches maintain one list and
// not the other, routinely.
const guardianOfIn = (child, guardian, cp) => { const m = GUARDIANS_BY.get(cp); const g = m && m.get(child); return !!(g && g.has(guardian)); };
// The churches whose safeguarding policy governs `pub`: ONLY churches that both list them as a minor AND
// that they have actually joined.
//
// REVIEW-2026-07-20 B4: an earlier version fell back to "every church that lists them" when the joined set
// was empty, meaning to cover a child whose account was just created. That fallback re-opened the exact
// cross-tenant hole this function exists to close — it fires for anyone listed ONLY by a church they have
// not joined, i.e. precisely the hostile-tenant case. A self-registered church could name any adult in its
// own minors doc and thereby govern them: severing them from every peer DM (a targeted denial-of-contact
// against, say, a persecuted-church member) while, via the `other === cp` clause below, remaining the only
// party still able to message them — a grooming primitive wearing safeguarding's clothes.
// The fallback was also unnecessary: fellowship.src.js publishes `member:<cp>` with the child's own key at
// account creation, so a legitimately linked child HAS joined. No join, no governance.
function minorGoverningChurches(pub) {
  const out = [];
  for (const [cp, s] of MINORS_BY) { if (!s.has(pub)) continue; const md = MEMBER_DOCS.get(cp); if (md && md.has(pub)) out.push(cp); }
  return out;
}
// May `other` exchange DMs with `minorPub`? Clearance must come from EVERY church that governs the child —
// so one church's lax list can never override another's. Returns true when the child is a minor nowhere.
// Does this profile carry a photograph? Both shapes: av.kind==='photo' is what identity-avatar.jsx renders,
// and a bare `picture` is what any other Nostr client would show. Block both — the point is that no viewer
// anywhere ends up with a child's photograph, not that one renderer happens to ignore one field.
function _profileHasPhoto(content) {
  try {
    const c = JSON.parse(content || '{}');
    if (c && c.av && c.av.kind === 'photo' && c.av.photo) return true;
    return !!(c && typeof c.picture === 'string' && c.picture.trim());
  } catch { return false; }
}
// A CHILD'S PHOTOGRAPH IS NOT A UI PREFERENCE. If ANY church that governs this person as a minor has not
// switched children's photos on, the photo does not land. Scoped exactly like safeguardAllows: a church may
// only make this judgement about its own children.
function childPhotoBlocked(pub) {
  const cps = minorGoverningChurches(pub);
  if (!cps.length) return false;
  for (const cp of cps) if (!CHILD_PHOTOS_OK.has(cp)) return true;
  return false;
}
// A CHURCH THAT SWITCHED PHOTOS OFF MEANT IT. If ANY church this person belongs to has turned member photos
// off, their photograph does not land — the same shape as childPhotoBlocked, and deliberately the same
// direction of travel: the strictest church a member belongs to decides, because the alternative is that
// joining a second church quietly undoes the first one's decision.
function memberPhotoBlocked(pub) {
  for (const cp of churchesOf(pub)) if (MEMBER_PHOTOS_OFF.has(cp)) return true;
  return false;
}
// A STEWARD'S RESET OF ONE PERSON'S PHOTOGRAPH. Scoped exactly like memberPhotoBlocked — over the churches
// this person actually belongs to, so a church they have never joined cannot suppress them, and the
// strictest church they HAVE joined decides. Independent of childPhotoBlocked on purpose: this one is the
// only thing standing between a suppressed adult and re-publishing the photograph the church removed.
function photoSuppressed(pub) {
  for (const cp of churchesOf(pub)) { const s = NOPHOTO_BY.get(cp); if (s && s.has(pub)) return true; }
  return false;
}
function safeguardAllows(minorPub, other) {
  const cps = minorGoverningChurches(minorPub);
  if (!cps.length) return true;
  for (const cp of cps) {
    // ⚠ A PERSON THIS CHURCH HAS BANNED HAS NO STANDING IN IT — not as a cleared worker, not as a steward,
    // not as a linked guardian. A ban does NOT rewrite `approved:<cp>`, so the clearance list outlives it,
    // and every escape below is a `continue` that would hand a banned adult a private route to a child.
    //
    // This is placed here rather than left to the membership gate because the membership gate cannot carry
    // it any more. Before blocklists were scoped per church, kind-4 was refused at `if (!isMember)` — the
    // relay-wide member set excluded anyone on ANY church's list, so a banned worker was not a member of
    // ANYWHERE and their DMs died there. Now that membership is per church (correctly: A's ban must not
    // remove someone from B), a worker banned by A but belonging to B is still a member, and `approved:<A>`
    // still names them. MEASURED by the audit of this commit: their DMs to A's children were accepted,
    // where at 32d101d they were refused. The control — a worker who belongs to A alone — was refused
    // either way, which is exactly why a single-church fixture would not have caught it.
    if (blockedBy(other, cp)) return false;
    // A CHILD IS NEVER A GUARDIAN, whatever the guardians: map says. The map is written by the console, which
    // refuses to LINK a child as a parent but never re-checked a link that already existed: mark a linked adult
    // as a young person afterwards and the link stayed, and because guardianLinkedIn matches in EITHER direction
    // it short-circuited this refusal — a direct-message route between two people the same church had marked
    // as children, which is the exact thing this gate exists to prevent. Found in sim round 3 (D2); owner's
    // decision 2026-09-06 (reference/DOMAIN.md): a person the church marks as a child is never a valid guardian.
    // Evaluated HERE, per church, at decision time — so it holds whichever document was written first, holds
    // over every map already stored (the relay rehydrates all history on update), and holds against an older or
    // modified console. The guardians: write itself is NOT refused for naming a child: one bad entry would then
    // block every legitimate link in the same document. Same shape as approvedIn, where a child is never a
    // cleared worker. guardianLinkedIn is left as it is so its name stays true.
    if (approvedIn(other, cp) || (guardianLinkedIn(minorPub, other, cp) && !minorOf(other, cp))) continue;
    // THE SAFEGUARDING ROLE, NOT MERELY SOME ROLE. This read `stewardCan(other, cp, 'any')` until 2026-08-26,
    // so a delegated steward holding ANY single capability could privately message any child in the
    // congregation — a treasurer given nothing but Finance, a volunteer given nothing but Groups & rotas.
    // Nobody had to be checked, cleared, or linked to a parent; one unrelated tickbox was enough, and no test
    // existed in either direction. The capabilities exist so a church can hand out one job without handing
    // out the others, and the protection of children is the last place to make an exception.
    // What stays open is deliberate and each has a reason: the church's own key, because the office must
    // be a child's route of last resort and the console holder is the accountable adult; and a linked
    // guardian, because a parent reaching their own child is the point. THE NETWORK KEY IS NO LONGER OPEN
    // HERE (Phase 2, 2026-10-20, owner-approved): privately messaging a child is exactly the access the
    // owner ruled a group of OTHER churches must not hold, whatever the hosting relationship. A gate that
    // is too tight is its own harm (it pushes a worried child onto channels the church cannot see at all),
    // which is why the church key and the guardian stay; a network of other congregations is neither.
    if (other === cp || stewardCan(other, cp, 'safeguarding')) continue;
    return false;
  }
  return true;
}
const GROUP_VIS = new Map();     // groupId -> 'open' | 'invite'
const GROUP_MEMBERS = new Map(); // groupId -> Set(pubkey) allowed to post in an invite-only group
const GROUP_NAMES = new Map();   // groupId -> display name (for push titles)
// AUDIT-2026-07-24: which groups a church marked child-safe. Until now this flag lived ONLY in the client
// (app/screens-chat.jsx filtered the group list with it), so the adults-only boundary was a UI preference: a
// minor on a modified build, an old build, or any raw REQ could read and post in adult-only group chat. It was
// the one safeguarding control that wasn't relay-enforced, while the kind-4 DM gate, the NIP-17 block and the
// care-thread gate all are. Recorded here so accept()/canRead() can enforce it like the rest.
const GROUP_CHILDSAFE = new Set();   // groupIds a church explicitly marked child-safe
// R-7: a deleted group stays in GROUP_CHURCH/GROUP_VIS/GROUP_MEMBERS so the read and write gates keep working.
// GROUP_GONE records the id so canRead() and accept() can refuse outsiders and new posts. Undo (a non-tombstone
// re-publish of the group doc) clears it.
const GROUP_GONE = new Set();        // groupIds whose definition has been tombstoned (removed)
// NEWEST WINS AT AN ADDRESS, WHOEVER WROTE IT (owner answer p, 2026-11-19; plan PLAN-removed-steward-fixes-F1-F4 §0b R-H1,
// §0c N1/N3, §0d). A group definition, a team roster and meals-settings are each held by the store PER AUTHOR (have-newer
// is per replaceable key), so a church copy and a helper's copy of one address live side by side — and the maps note()
// derives (who may read/post, childsafe, leaders, invite members, the team's people, the care team) used to follow the last
// ARRIVAL. A late OLDER copy (peer sync, a woken box) then overrode a newer one until the next restart. Now each of those
// branches applies an incoming copy only if it is not older than the copy it last applied at that address:
//   key   group|<church>|<id>, roster|<id>, meals|<resolved owner church>   (never the bare meals address). A group is keyed
//         by the church its copy is for, so a co-tenant church's copy (above all a far-future tombstone for an id whose
//         owner this relay has not seen yet) cannot pin the address against the owner's first copy; idOwnerOk still
//         refuses the co-tenant once the owner is known (Fable audit of c9f355eb, LOW).
//   entry { at, id, by, cp } — created_at, event id, author, the church it was applied for
//   order created_at, then the LOWER event id on a same-second tie (the store's own tie rule, event-store.mjs); the same
//         event again (hydrate's two passes) is applied again
//   VOID  an entry whose author no longer passes the branch's OWN authority test (CHURCH_PUBS.has(by) || stewardCan(by,
//         cp,'any')) blocks nothing: a removed helper's newer copy never pins the church's later correction (0c N1)
//   no clock cap (0d M-cap): raw created_at, exactly as phones (_pickWinner) and the store compare.
// Checked and written AFTER each branch's authority/ownership checks and BEFORE its tombstone early return. Rebuilt from
// scratch by hydrateMaps (clearDerivedMaps), replayed oldest-first.
// …AND RE-DERIVED WHEN AN AUTHOR BECOMES VOID (Fable audit of c9f355eb, HIGH-1). The void rule was consulted only when a
// later copy arrived: a helper's newer copy applied, the church's older correction correctly refused, THEN the roster
// removing the helper arrived — and nothing re-applied the church's copy, so the relay followed the removed helper until
// it restarted (when replay gave the other answer). Now every live stewards: note schedules _replayVoidLive(church): each
// LIVE_AT entry of that church whose author no longer passes the authority test is dropped, the address's derived state
// is cleared, and every stored copy at the address is replayed oldest-first through note() — the newest VALID copy wins,
// exactly as a restart would decide. Coalesced per church (one pass per tick), and scoped to the addresses affected.
const LIVE_AT = new Map();
const _liveAuthor = (by, cp) => CHURCH_PUBS.has(by) || stewardCan(by, cp, 'any');
const _voidReplayQueued = new Set();
const _voidReplayAdded = new Map();   // church -> Set(keys just added to its roster), coalesced with the replay
function _replayVoidLive(cp, added) {
  if (_hydrating || !cp) return;
  if (added && added.length) { let s0 = _voidReplayAdded.get(cp); if (!s0) { s0 = new Set(); _voidReplayAdded.set(cp, s0); } for (const k of added) s0.add(k); }
  if (_voidReplayQueued.has(cp)) return;
  _voidReplayQueued.add(cp);
  setImmediate(() => {
    _voidReplayQueued.delete(cp);
    const addedNow = [...(_voidReplayAdded.get(cp) || [])]; _voidReplayAdded.delete(cp);
    // GROUPS: every group of this church is re-derived from its stored copies (a removed author's copy becomes void, a
    // re-added one valid again — N6/item 5); the derivation itself drops VOID_DEF / VOID_FLOOR before deciding
    for (const [gid, owner] of [...GROUP_CHURCH]) if (owner === cp) _deriveGroup(gid);
    // a re-added author's ROSTER / MEALS copies: any address holding one, or holding a void team list, is replayed
    const readd = new Set();
    for (const [rid] of VOID_ROSTER) readd.add('roster|' + rid);
    for (const k of addedNow) {   // a RE-ADDED key's roster / meals copies (item 5): their address is replayed so they count again
      let mine = []; try { mine = store.query({ kinds: [30078], authors: [k], '#church': [cp], limit: 2000 }); } catch { mine = []; }
      for (const x of mine) { const dd = dtag(x); if (dd.startsWith(ROSTER_D)) readd.add('roster|' + dd.slice(ROSTER_D.length)); else if (dd === MEALS_SETTINGS_D) readd.add('meals|' + cp); }
    }
    const stale = [...LIVE_AT].filter(([, v]) => v && v.cp === cp && !_liveAuthor(v.by, v.cp)).map(([k]) => k);
    for (const k of readd) if (!stale.includes(k)) stale.push(k);
    for (const k of stale) {
      LIVE_AT.delete(k);
      const [kind, ...rest] = k.split('|');
      let d = '';
      if (kind === 'roster') { const id = rest.join('|'); d = ROSTER_D + id; ROSTER_PEOPLE.delete(id); ROSTER_PODS.delete(id); ROSTER_BY.delete(id); VOID_ROSTER.delete(id); }
      else if (kind === 'meals') { d = MEALS_SETTINGS_D; MEALS_ADMIN_GROUP.delete(cp); MEALS_OPEN_MEMBER.delete(cp); }
      if (!d) continue;
      let copies = [];
      try { copies = store.query({ kinds: [30078], '#d': [d], limit: 500 }); } catch { copies = []; }
      copies.sort((a, b) => (a.created_at - b.created_at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));   // oldest first; same second: the lower id last, so it governs
      for (const x of copies) { try { note(x); } catch {} }
    }
  });
}
function liveNewest(key, e, cp) {
  const cur = LIVE_AT.get(key), at = e.created_at || 0;
  if (cur && cur.id !== e.id && _liveAuthor(cur.by, cur.cp)) {
    if (at < cur.at) return false;
    if (at === cur.at && !(String(e.id) < String(cur.id))) return false;
  }
  LIVE_AT.set(key, { at, id: e.id, by: e.pubkey, cp });
  return true;
}

// ── A GROUP'S LIVE STATE IS DERIVED FROM EVERY COPY STORED AT ITS ADDRESS (plan 0e rev 8; owner answers w, y, aa, bb) ───
// Removing a helper must never open their private room, and a woken box must not fall open before the church's kept
// copy reaches it. Every time ANY copy of group <id> is noted — live, /import, reconcile, hydrate, or a stewards: change —
// _deriveGroup reads the stored copies there (the store holds one per author) and decides from the SET, so the answer
// is the same whatever order they arrived in, live or after a restart:
//   valid  author is the church or an 'any' steward of the church the copy names (the branch's own authority test)
//   void   any other copy tagged ['church', <our church>] — a removed helper's, or a forgery that came by sync/import
//   N = newest valid, V = newest void, by liveNewest's order (created_at, then the LOWER id)
//   · no N, no V  → nothing changes
//   · no N, V     → (bb) V's own settings (private stays private, open stays open), NEVER child-safe   [VOID_DEF]
//   · N, and (no V, or N beats V, or N is church-signed and tagged ['kept', V's author])  → N governs
//   · else        → the FLOOR (y): the tighter of N and V (table in the plan), child-safe only if both are [VOID_FLOOR]
// The 'kept' tag is how the church's kept copy clears the floor even when the removed helper's unseen copy on this box
// is newer and tighter (aa); it counts only on a church-signed copy, and only for the author it names.
// Ownership: GROUP_CHURCH once a VALID copy set it (pinned, as before — a co-tenant cannot back-date its way in);
// unset → the id's embedded owner, else the earliest valid copy's church, else the void copy's. A claim made only by a
// void copy never blocks a valid one (N7). A team floor reads the roster as it is now: the group is re-derived when its
// roster changes (N3). Leaders a void copy names get no power: grantorOk asks the AUTHOR's authority (N9).
// Residual (stated): a forged copy can only TIGHTEN a room that has a valid copy, or define one that has none as never
// child-safe — no looser than an undefined group today (memory relay-undefined-group-read-fails-open).
const VOID_ROSTER = new Map();  // rosterId -> { created_at, id } — a team list defined by a void copy alone (cc)
const VOID_DEF = new Map();     // groupId -> { at, id, by, cp }  — the room is defined by a void copy alone (bb)
const VOID_FLOOR = new Map();   // groupId -> { at, id, by, cp }  — a void copy's floor over the governing valid copy (y)
const GROUP_OWNER_VALID = new Set();   // groupIds whose GROUP_CHURCH was set by a valid copy (pinned)
const _newer = (a, b) => (a.created_at || 0) > (b.created_at || 0) || ((a.created_at || 0) === (b.created_at || 0) && String(a.id) < String(b.id));
const _gVis = (c, dead) => (dead ? 'gone' : (c.visibility === 'invite' ? 'invite' : (c.kind === 'team' ? 'team' : 'open')));
const _gMembers = (c) => new Set((Array.isArray(c.members) ? c.members : []).map(p => toHexPub(p) || p).filter(Boolean));
const _gDead = (e) => (e.tags || []).some(t => t[0] === 'deleted') || !e.content;
const _gJson = (e) => { try { const c = JSON.parse(e.content); return c && typeof c === 'object' ? c : {}; } catch { return {}; } };
function _groupWrite(id, owner, base, { vis, members, childsafe, broadcast }) {
  // base: the content that governs names, leaders and event policy
  GROUP_CHURCH.set(id, owner);
  if (vis === 'gone') { BROADCAST.delete(id); GROUP_LEADERS.delete(id); GROUP_LEADER_BY.delete(id); GROUP_NAMES.delete(id); GROUP_CHILDSAFE.delete(id); GROUP_EVENTPOLICY.delete(id); GROUP_GONE.add(id); return; }
  GROUP_GONE.delete(id);
  if (childsafe) GROUP_CHILDSAFE.add(id); else GROUP_CHILDSAFE.delete(id);
  const c = base.c;
  if (c.name) GROUP_NAMES.set(id, String(c.name).slice(0, 60)); else GROUP_NAMES.delete(id);
  if (broadcast) BROADCAST.add(id); else BROADCAST.delete(id);
  { const p = String(c.eventPolicy || ''); if (p === 'stewards' || p === 'leaders' || p === 'everyone') GROUP_EVENTPOLICY.set(id, p); else GROUP_EVENTPOLICY.delete(id); }
  GROUP_LEADERS.set(id, new Set(Array.isArray(c.leaders) ? c.leaders : [])); GROUP_LEADER_BY.set(id, { by: base.e.pubkey, cp: owner });
  if (vis === 'invite') { GROUP_VIS.set(id, 'invite'); GROUP_MEMBERS.set(id, members); }
  else if (vis === 'team') { GROUP_VIS.set(id, 'team'); GROUP_MEMBERS.delete(id); }
  else { GROUP_VIS.set(id, 'open'); GROUP_MEMBERS.delete(id); }
}
function _deriveGroup(id) {
  let copies = [];
  try { copies = store.query({ kinds: [30078], '#d': [GROUP_D + id], limit: 500 }); } catch { copies = []; }
  const valid = [], voids = [];
  for (const x of copies) {
    if (!x || x.kind !== 30078) continue;
    const named = namedChurch(x);
    if (CHURCH_PUBS.has(x.pubkey) || stewardCan(x.pubkey, named, 'any')) valid.push({ e: x, cp: named || x.pubkey });
    else if (named) voids.push({ e: x, cp: named });
  }
  const asc = (a, b) => ((a.e.created_at || 0) - (b.e.created_at || 0)) || (String(a.e.id) < String(b.e.id) ? 1 : -1);
  let owner = GROUP_OWNER_VALID.has(id) ? GROUP_CHURCH.get(id) : '';
  if (!owner) owner = idNamesOwner(id) || '';
  // a TOMBSTONE never claims an id (as before: the old branch returned before GROUP_CHURCH.set) — the earliest LIVE valid
  // copy's church does; only an id with nothing but tombstones falls back to the earliest of those
  if (!owner) { const fv = valid.filter(x => !_gDead(x.e)).sort(asc)[0] || valid.slice().sort(asc)[0]; owner = fv ? fv.cp : ''; }
  if (!owner) { const fw = voids.slice().sort(asc)[0]; owner = fw ? fw.cp : ''; }
  if (!owner) return;
  const ownOk = (x) => x.cp === owner || stewardCan(x.e.pubkey, owner, 'any');
  let N = null, V = null;
  for (const x of valid) if (ownOk(x) && (!N || _newer(x.e, N.e))) N = x;
  for (const x of voids) if (x.cp === owner && (!V || _newer(x.e, V.e))) V = x;
  VOID_DEF.delete(id); VOID_FLOOR.delete(id);
  if (!N && !V) return;
  if (N && !_gDead(N.e)) GROUP_OWNER_VALID.add(id);   // pinned only by a live valid copy
  const mk = (x) => ({ e: x.e, c: _gJson(x.e), dead: _gDead(x.e) });
  if (!N) {   // (bb): the void copy alone, never child-safe
    const v = mk(V);
    VOID_DEF.set(id, { at: V.e.created_at || 0, id: V.e.id, by: V.e.pubkey, cp: owner });
    _groupWrite(id, owner, v, { vis: _gVis(v.c, v.dead), members: _gMembers(v.c), childsafe: false, broadcast: v.c.kind === 'broadcast' });
    return;
  }
  const n = mk(N);
  const kept = !!V && CHURCH_PUBS.has(N.e.pubkey) && (N.e.tags || []).some(t => t[0] === 'kept' && String(t[1] || '').toLowerCase() === String(V.e.pubkey).toLowerCase());
  if (!V || _newer(N.e, V.e) || kept) {
    _groupWrite(id, owner, n, { vis: _gVis(n.c, n.dead), members: _gMembers(n.c), childsafe: n.c.childsafe === true, broadcast: n.c.kind === 'broadcast' });
    return;
  }
  // (y) the floor: the tighter of N and V; a team's people read now from its roster (N3)
  const v = mk(V);
  VOID_FLOOR.set(id, { at: V.e.created_at || 0, id: V.e.id, by: V.e.pubkey, cp: owner });
  const vn = _gVis(n.c, n.dead), vv = _gVis(v.c, v.dead);
  const R = ROSTER_PEOPLE.get(id) || new Set();
  const inter = (a, b) => new Set([...a].filter(x => b.has(x)));
  let vis, members = new Set();
  if (vn === 'gone' || vv === 'gone') vis = 'gone';
  else if (vv === 'open') { vis = vn; members = _gMembers(n.c); }
  else if (vv === 'invite') {
    vis = 'invite';
    members = vn === 'open' ? _gMembers(v.c) : vn === 'invite' ? inter(_gMembers(v.c), _gMembers(n.c)) : inter(_gMembers(v.c), R);
  } else {   // void team
    if (vn === 'invite') { vis = 'invite'; members = inter(_gMembers(n.c), R); } else vis = 'team';
  }
  _groupWrite(id, owner, n, { vis, members, childsafe: n.c.childsafe === true && v.c.childsafe === true, broadcast: n.c.kind === 'broadcast' || v.c.kind === 'broadcast' });
}

// WHO WAS A CANCELLED EVENT FOR? Cancelling an event is the only shape this product has ever had for "it is
// not happening": removeEvent() publishes a TOMBSTONE at the same d-tag — empty content, ['deleted','1'] —
// and nothing else. That tombstone carries no group tag, no title and no date, and store.put() has already
// destroyed the version it replaces by the time any push code runs. So the audience for a cancellation can
// only come from what was recorded when the EVENT itself arrived. note() fills this on live ingest and on
// hydration alike, so it holds every event still standing after a restart.
//
// ABSENCE MEANS "WE DO NOT KNOW", AND THAT IS READ AS DO-NOT-NOTIFY — never as "the whole church". A relay
// that only ever saw the tombstone cannot tell a church-wide event from one in a room the church has not
// marked child-safe, and guessing the first would push the second to children. It is also what makes the
// notification fire once: after the tombstone this entry is gone, so a second tombstone — a retry, a
// republish, the whole corpus replaying on the next restart — has nothing to notify about.
const EVENT_AUDIENCE = new Map();   // eventId -> { cp, gid, by } recorded when the event doc was stored
// WHAT EACH CHURCH HAS CHOSEN TO PUT ON ITS WEBSITE, and the plaintext copies it wrote for that purpose.
// Filled by note() from SHARE_D / PUBEVENT_D under a rule that consults NOTHING but CHURCH_PUBS and the event's
// own author and d-tag (memory: ingest-rules-cannot-consult-hydrated-maps — these replay on /import before any
// roster is known). Read by publicFeed() below and by nothing else. Absent means "not shared": a church with
// no share: document, or one whose switch is off, serves nothing at /public/…, which is the default.
const SHARE_BY = new Map();     // churchpub -> { calendar: bool, optOut: Set(eventId), horizonMonths, calName, detail }
const PUBEVENTS = new Map();    // churchpub -> Map(eventId -> the noticeboard fields, as publicEventFields() admits them)
const PUBSERMONS = new Map();   // churchpub -> Map(sermonId -> noticeboard fields, as publicSermonFields() admits them)
const PUBPLANS = new Map();    // churchpub -> Map(planId -> plan fields, as publicPlanFields() admits them)
const PUBDEVOS = new Map();    // churchpub -> Map(devoId -> devotional fields, as publicDevoFields() admits them)
const PUBVERSE = new Map();    // churchpub -> { fields: publicVersePromptFields(), ts } — the church's public verse prompt (one per church)

// ---- marketing email capture (website "Stay updated" form) — opt-in list, stored locally ----
const SUBS_FILE = join(DATA_DIR,'subscribers.json');
let subscribers = []; try { const d = JSON.parse(readFileSync(SUBS_FILE, 'utf8')); if (Array.isArray(d)) subscribers = d; } catch {}
const subSeen = new Set(subscribers.map(s => String(s.email || '').toLowerCase()));
const SUB_RL = new Map();   // ip -> [recent signup timestamps] — basic per-IP anti-flood
const LP_RL = new Map();   // ip -> [recent /link-preview request timestamps] — each request can make the box fetch a third-party page
const LP_RL_MAX = 30, LP_RL_WINDOW_MS = 60000;   // 30 requests per IP per minute
// THE REAL BOUND IS THE GLOBAL CAP. Behind the Tailscale funnel every public client reaches this process from 127.0.0.1, and no
// header (x-forwarded-for, cf-connecting-ip, tailscale-ingress-src) is trustworthy there, so a per-client key cannot be derived from
// the request. LP_GLOBAL_MAX bounds the TOTAL outbound third-party fetches per minute whatever a client spoofs; the per-peer cap
// below is best-effort and applies only to a non-loopback peer (a direct or tailnet connection with a real, distinct address).
// Known siblings with the same x-forwarded-for pattern, left untouched on purpose: clientIp()/azRateLimited and SUB_RL.
const LP_GLOBAL_MAX = Number(process.env.TRINITY_LP_GLOBAL_MAX) || 300;
function lpClientKey(req) { return (req.socket && req.socket.remoteAddress) || 'unknown'; }
function linkPreviewRateOk(ip, now, max = LP_RL_MAX) {
  const recent = (LP_RL.get(ip) || []).filter(t => now - t < LP_RL_WINDOW_MS);
  if (recent.length >= max) { LP_RL.set(ip, recent); return false; }
  recent.push(now); LP_RL.set(ip, recent);
  if (LP_RL.size > 5000) { for (const [k, v] of LP_RL) { if (!v.some(t => now - t < LP_RL_WINDOW_MS)) LP_RL.delete(k); } }
  return true;
}

// ---- web push (VAPID): notify members of serving requests in real time (PWA) ----
const VAPID_PATH = join(DATA_DIR,'vapid.json');
const SUBS_PATH = join(DATA_DIR,'push-subs.json');
let VAPID = null;
try { VAPID = JSON.parse(readFileSync(VAPID_PATH, 'utf8')); }
catch { VAPID = webpush.generateVAPIDKeys(); try { writeFileSync(VAPID_PATH, JSON.stringify(VAPID), { mode: 0o600 }); } catch {} }   // SECURITY-AUDIT-2026-06-24 M3: VAPID private key must not be group-readable
webpush.setVapidDetails('mailto:steward@trinityone.app', VAPID.publicKey, VAPID.privateKey);
let pushSubs = {};   // { memberHex: [PushSubscription, …] }
try { pushSubs = JSON.parse(readFileSync(SUBS_PATH, 'utf8')); } catch {}
function saveSubs() { try { writeFileSync(SUBS_PATH, JSON.stringify(pushSubs)); } catch {} }
// per-member category prefs ({ dm, announce, serving }) set from the app's notification settings. A
// missing member or missing category defaults to ON, so older clients keep getting everything.
const PREFS_PATH = join(DATA_DIR,'push-prefs.json');
let pushPrefs = {};   // { memberHex: { dm, announce, serving } }
try { pushPrefs = JSON.parse(readFileSync(PREFS_PATH, 'utf8')); } catch {}
function savePrefs() { try { writeFileSync(PREFS_PATH, JSON.stringify(pushPrefs)); } catch {} }
function wantsPush(memberHex, category) {
  if (!category) return true;                       // uncategorised pushes always go (e.g. steward join)
  const p = pushPrefs[memberHex];
  return !p || p[category] !== false;               // default ON unless explicitly disabled
}
function pushTo(memberHex, payload, category) {
  if (!wantsPush(memberHex, category)) return;
  const list = pushSubs[memberHex] || [];
  list.forEach(sub => webpush.sendNotification(sub, JSON.stringify(payload)).catch(err => {
    if (err && (err.statusCode === 410 || err.statusCode === 404)) { pushSubs[memberHex] = (pushSubs[memberHex] || []).filter(s => s.endpoint !== sub.endpoint); saveSubs(); }
  }));
}
// fire a push to the church's steward when a brand-new member joins (a member: doc for one of our
// churches, not a leave, not the church itself, and not someone we already counted). wasMember is the
// membership state captured BEFORE note() ran, so a returning member's heartbeat doesn't re-alert.
function maybePushJoin(evt, wasMember) {
  try {
    if (evt.kind !== 30078) return;
    const d = (evt.tags.find(t => t[0] === 'd') || [])[1] || '';
    if (!d.startsWith(MEMBER_D)) return;
    const churchPub = d.slice(MEMBER_D.length);
    if (!CHURCH_PUBS.has(churchPub) || evt.pubkey === churchPub) return;
    if ((evt.tags || []).some(t => t[0] === 'deleted') || !evt.content) return;   // a leave, not a join
    if (wasMember) return;   // ALREADY a known member (persisted state) → a boot re-announce, not a new join — the fix for re-notify-after-restart
    const key = evt.pubkey + ':' + churchPub;
    if (JOIN_NOTIFIED.has(key)) return;   // secondary in-session dedupe
    JOIN_NOTIFIED.add(key);
    const name = '';   // sealed to the congregation — the relay cannot read a member's name (and a push service must not)
    // a church that requires approval gets a "wants to join" request; otherwise it's a fresh join
    const pending = REQUIRE_APPROVAL.has(churchPub) && !((ADMITTED_BY.get(churchPub) || new Set()).has(evt.pubkey));
    if (pending) pushTo(churchPub, { title: 'Join request', body: (name || 'Someone') + ' is asking to join your church', url: '/steward', tag: 'joinreq-' + evt.pubkey.slice(0, 8) });
    else pushTo(churchPub, { title: 'New member', body: (name || 'Someone') + ' just joined your church', url: '/steward', tag: 'join-' + evt.pubkey.slice(0, 8) });
  } catch {}
}
// fire a push when the church sends a member a serving request (p-tagged to them)
function maybePush(evt) {
  try {
    if (evt.kind !== 30078 || !CHURCH_PUBS.has(evt.pubkey)) return;
    const d = (evt.tags.find(t => t[0] === 'd') || [])[1] || '';
    if (!d.startsWith(REQUEST_D)) return;
    const target = (evt.tags.find(t => t[0] === 'p') || [])[1]; if (!target) return;
    // C-4. This read teamName, role and date out of the content and put them in the push body. Sealed, they
    // are all undefined and the body became the literal "Serving · "; CLEARTEXT — every request written
    // before C-4 — it handed the team, role and date to an outside push service beside a member's device
    // token, which is a worse leak than the one the sealing is for. Same call the DM push made in
    // AUDIT-2026-07-27: say the generic thing for both shapes. The phone opens the request itself.
    pushTo(target, { title: 'Can you serve?', body: 'Your church has asked if you can serve', url: '/?serving=1' }, 'serving');
  } catch {}
}
// best-effort latest display name from a pubkey's most recent kind-0 profile
function displayName(pubkey) {
  const k0 = store.query({ kinds: [0], authors: [pubkey], limit: 1 });   // kind-0 is replaceable → the one row is newest
  if (k0[0]) { try { const m = JSON.parse(k0[0].content); return m.name || m.display_name || ''; } catch { return ''; } }
  return '';
}
// fire a closed-app push for a new chat message: 1:1 DMs (to the recipient) and broadcast/announcement
// posts (to every member). Ordinary group chatter is intentionally NOT pushed — the in-app Community
// dot already covers it; only personal DMs and church announcements escalate to a phone notification.
const WRAP_PUSH = process.env.RELAY_WRAP_PUSH === '1';   // see maybePushMessage: the 1059 server push is off while kind-4 still pushes
function maybePushMessage(evt, authedHex) {
  try {
    // NIP-17 GIFT WRAP (1059). The wrap's author is a RANDOM one-time key and its only readable fact is the p-tag, so there is
    // nothing to name: no sender, no `dm=<key>` deep link (it would be garbage), no sender-derived tag. The push is the same
    // generic words the kind-4 push uses, to the p-tag recipient, landing on the plain chat tab.
    //   * SELF-COPY: every message also wraps a copy to the SENDER. The relay cannot tell that from a real wrap by the event
    //     alone, but the connection that published it is NIP-42-authed as the sender: authed === recipient means "I am
    //     writing to myself", which must never ring my own phone. Unauthed (no authedHex) pushes anyway: fail toward notify.
    //   * Only reached from the accept/store path (the call site is after store.put and the refusals, incl. the minor<->adult
    //     R1 write gate and the rate limit). A synced/imported wrap never passes through here, so it never pushes.
    //   * PHASE 1: OFF BY DEFAULT. Every message still carries its kind-4 twin, which pushes (below). Pushing the wrap as well
    //     would ring the phone twice per message, and the relay cannot coalesce them (it cannot tell a wrap's sender, so the tags
    //     differ). Set RELAY_WRAP_PUSH=1 when kind-4 retires; this branch is then the only notification.
    if (evt.kind === 1059) {
      if (!WRAP_PUSH) return;
      const target = wrapRecipientHex(evt);
      if (!target) return;
      if (authedHex && String(authedHex).toLowerCase() === target) return;
      pushTo(target, { title: 'New message', body: 'You have a new direct message', url: '/?tab=chat', tag: 'dm-wrap-' + target.slice(0, 8) }, 'dm');
      return;
    }
    if (evt.kind === 4) {                                          // NIP-04 direct message (content encrypted)
      const target = (evt.tags.find(t => t[0] === 'p') || [])[1];
      if (!target || target === evt.pubkey) return;               // needs a distinct recipient
      // NAMES ARE SEALED TO THE CONGREGATION NOW, so the relay cannot read them — and should not. This used to
      // put the sender's name into a payload handed to an outside push service in the clear, which is a worse
      // leak than the one the encryption is for. "Someone" is the honest word. AUDIT-2026-07-27.
      const who = '';
      pushTo(target, {
        title: 'New message',
        body: who ? who + ' sent you a message' : 'You have a new direct message',
        url: '/?tab=chat&dm=' + evt.pubkey, tag: 'dm-' + evt.pubkey.slice(0, 8),
      }, 'dm');
      return;
    }
    if (evt.kind === 1) {                                          // group chat post
      const gid = gidOf(evt); if (!gid) return;
      // BROADCAST announcements: push to the whole church (or the room's audience, for invite/team).
      if (BROADCAST.has(gid)) {
        const gname = GROUP_NAMES.get(gid) || 'Your church';
        // SECURITY: scope to the OWNING church's members — MEMBERS is the global union across every church on a
        // shared relay, so an unscoped fan-out pushes one church's announcement to unrelated churches (cross-tenant
        // metadata leak + spam). Mirror maybePushSermon's church filter.
        const gcp = GROUP_CHURCH.get(gid);
        const recips = (GROUP_VIS.get(gid) === 'invite') ? [...(GROUP_MEMBERS.get(gid) || [])]
          : (GROUP_VIS.get(gid) === 'team') ? [...(ROSTER_PEOPLE.get(gid) || [])]
          : [...MEMBERS].filter(m => !gcp || memberIn(m, gcp));
        // SAFEGUARDING: THE ROOM'S NAME IS THE PUSH TITLE. canRead already refuses a minor the MESSAGES of a
        // room their church has not marked child-safe — and this pushed that same room's name to their lock
        // screen, which is the disclosure the withholding exists to prevent, on a path no client filter can
        // reach. Found 2026-08-29, on the same day the member app's own room-name leak was closed; fixing one
        // without the other would have moved the leak rather than removed it.
        //
        // Same rule, same maps, same fallback as the read gate twelve hundred lines below — deliberately
        // written to look identical, because two safeguarding rules that are meant to agree should be
        // recognisable as the same rule.
        const gcpSafe = gcp || idNamesOwner(gid);
        for (const r of recips) {
          if (!r || r === evt.pubkey) continue;
          if (gcpSafe && !GROUP_CHILDSAFE.has(gid) && (MINORS_BY.get(gcpSafe) || new Set()).has(r)) continue;
          pushTo(r, { title: gname, body: 'New announcement', url: '/?tab=chat&group=' + gid, tag: 'grp-' + gid }, 'announce');
        }
        return;
      }
      // TEAM ROOM messages: push scoped to the pod when a pod tag is present, otherwise the whole team.
      // Untagged messages push to every team member (owner decision: whole-team messages reach everyone).
      if (GROUP_VIS.get(gid) === 'team') {
        const podTag = (evt.tags.find(t => t[0] === 'pod') || [])[1];
        const podMap = ROSTER_PODS.get(gid);
        let recips;
        if (podTag && podMap && podMap.has(podTag)) {
          recips = podMap.get(podTag);             // push only to this pod's members
        } else {
          recips = ROSTER_PEOPLE.get(gid);         // whole team
        }
        if (!recips || !recips.size) return;
        const gname = GROUP_NAMES.get(gid) || 'Your team';
        const gcp = GROUP_CHURCH.get(gid);
        const gcpSafe = gcp || idNamesOwner(gid);
        for (const r of recips) {
          if (!r || r === evt.pubkey) continue;
          if (gcpSafe && !GROUP_CHILDSAFE.has(gid) && (MINORS_BY.get(gcpSafe) || EMPTY_SET).has(r)) continue;
          pushTo(r, { title: gname, body: podTag ? 'New message in your pod' : 'New team message', url: '/?tab=chat&group=' + gid, tag: 'team-' + gid }, 'team');
        }
        return;
      }
    }
  } catch {}
}
// notify members when the church FEATURES a sermon (pins it → the Today "New video / New audio clip" card):
// the deliberate "tell everyone" action, one-per-church so bulk uploads don't spam. Fires only on live ingest
// (never on hydration/replay, so a restart can't re-notify), and once per featured item.
const SERMON_PUSHED = new Set();
function maybePushSermon(evt) {
  try {
    if (evt.kind !== 30078) return;
    const d = (evt.tags.find(t => t[0] === 'd') || [])[1] || '';
    if (!d.startsWith(PINSERMON_D)) return;
    const cp = d.slice(PINSERMON_D.length);
    if (!CHURCH_PUBS.has(cp)) return;
    if (evt.pubkey !== cp && !stewardCan(evt.pubkey, cp, 'content')) return;                 // only the church/steward features
    if ((evt.tags || []).some(t => t[0] === 'deleted') || !evt.content) return;  // an unpin, not a feature
    let s; try { s = JSON.parse(evt.content); } catch { return; }
    if (!s || !s.sha256) return;
    if (s.notify === false) return;   // featured QUIETLY: the Today card shows, nobody is pushed. Absent = notify (older documents)
    if (!evt.id || SERMON_PUSHED.has(evt.id)) return; SERMON_PUSHED.add(evt.id);   // dedup on the PIN EVENT, not the sermon id — so re-featuring (a fresh pin event) DOES re-notify, but the same event arriving twice (multi-relay) doesn't
    const isVideo = String(s.mime || '').startsWith('video');
    const cname = displayName(cp) || 'Your church';   // the church's own public kind-0 name, never a stored one
    const body = (isVideo ? 'New video' : 'New audio clip') + (s.title ? ': ' + s.title : '');
    for (const m of MEMBERS) {
      if (m === cp || !memberIn(m, cp)) continue;
      pushTo(m, { title: cname, body, url: '/', tag: 'sermon-' + String(s.id || s.sha256).slice(0, 10) }, 'announce');   // '/' → Today, where the New card is
    }
  } catch {}
}
// A CHURCH CANCELS SOMETHING — TELL THE PEOPLE IT WAS FOR, AND TELL THEM ALMOST NOTHING ELSE.
//
// There is one representation of "this is not happening" in this product and it is the TOMBSTONE that
// removeEvent() publishes over trinityone/event:<id>. There is no status field; the event simply stops
// existing, on the console and on every phone. So a cancellation is: a tombstone, over an event this relay
// had actually recorded (EVENT_AUDIENCE), from someone who could have written that event.
//
// WHAT THE LOCK SCREEN IS ALLOWED TO SAY. "Sunday service cancelled — St Aidan's, Barnwell Green" tells
// anyone who picks up that phone which church its owner attends, on a screen that needs no unlock. Under
// this project's threat model — seizure, lawful compulsion, a congregation under pressure — that is a
// disclosure WE made. The same reasoning closed the adults-only room-name leak in maybePushMessage above,
// and the serving push has always got it right: "Can you serve? / Serving - Welcome team - Sunday" names
// the role and never the church. So this names nothing at all: not the church, not the event, not the room.
// It could not name the event even if that were safe — publishEvent SEALS the title, date and place under
// the church name key, which this relay does not hold. Enough to make someone open the app; not enough to
// identify them to a bystander who is holding it.
//
// WHO GETS IT, decided rather than inherited. Not "everyone who RSVP'd": RSVP is opt-in and sparse, and a
// church cancelling Sunday service in the snow needs to reach the people who were simply going to turn up,
// who are most of them and who have told the relay nothing. Not "the whole congregation" either, for a
// group event: a youth-group workday being called off is not the whole church's business. So it is the
// audience the relay would actually SERVE that event to — the group's people when it belongs to a group
// (invite allowlist / team roster / the owning church's members), the church's members when it does not.
// A cancellation is rare by nature, which is why the frequency argument for narrowing further does not bite.
//
// SAFEGUARDING. Same rule, same maps, same fallback as maybePushMessage and as the read gate: a young person
// is not pushed about a room their church has not marked child-safe. Written to look identical on purpose.
const CANCEL_PUSHED = new Set();
function maybePushCancel(evt, was) {
  try {
    if (evt.kind !== 30078 || !was || !was.cp) return;             // no record of the event -> nothing we can safely address
    const d = (evt.tags.find(t => t[0] === 'd') || [])[1] || '';
    if (!d.startsWith(EVENT_D)) return;
    if (!((evt.tags || []).some(t => t[0] === 'deleted') || !evt.content)) return;   // an EDIT, not a cancellation
    const id = d.slice(EVENT_D.length); if (!id) return;
    const cp = was.cp, gid = was.gid || '';
    if (!CHURCH_PUBS.has(cp)) return;
    // A REFUSAL RULE ON TOP OF accept(). kind-30078 is per-author, so a stranger's tombstone never replaces
    // the church's event in the store — but it would still arrive here with the church's own EVENT_AUDIENCE
    // entry beside it, and "anyone may make the congregation's phones buzz" is not a feature. The author of
    // the original may retract it; otherwise it takes the church, its network, or a steward it trusts with
    // content, which is who the console publishes as.
    if (!(evt.pubkey === was.by || evt.pubkey === cp || stewardCan(evt.pubkey, cp, 'content'))) return;
    const key = cp + ':' + id;
    if (CANCEL_PUSHED.has(key)) return; CANCEL_PUSHED.add(key);    // in-session belt; EVENT_AUDIENCE is the braces, and survives a restart
    if (CANCEL_PUSHED.size > 5000) CANCEL_PUSHED.clear();          // bounded, like SAFETY_PUSHED — dedup only needs the recent ones
    const recips = !gid ? [...MEMBERS].filter(m => memberIn(m, cp))
      : (GROUP_VIS.get(gid) === 'invite') ? [...(GROUP_MEMBERS.get(gid) || [])]
      : (GROUP_VIS.get(gid) === 'team') ? [...(ROSTER_PEOPLE.get(gid) || [])]
      : [...MEMBERS].filter(m => memberIn(m, cp));
    const gcpSafe = gid ? (GROUP_CHURCH.get(gid) || idNamesOwner(gid) || cp) : '';
    for (const r of recips) {
      if (!r || r === evt.pubkey || r === cp) continue;
      if (gid && gcpSafe && !GROUP_CHILDSAFE.has(gid) && (MINORS_BY.get(gcpSafe) || EMPTY_SET).has(r)) continue;
      pushTo(r, { title: 'Event cancelled', body: 'Something on your calendar is no longer happening \u2014 open to see what.', url: '/', tag: 'evtoff-' + id.slice(0, 12) }, 'announce');
    }
  } catch {}
}
// SAFETY CHECK push: alert every member when a check OPENS ("are you safe?"), and nudge the check's creator
// when responses arrive (collapsed to one alert — the creator opens the roll call to see who's safe/in danger).
const SAFETY_PUSHED = new Set();
function maybePushSafety(evt) {
  try {
    if (evt.kind !== 30078 || (evt.id && SAFETY_PUSHED.has(evt.id))) return;
    const d = (evt.tags.find(t => t[0] === 'd') || [])[1] || '';
    if (d.startsWith(SAFETY_D)) {
      const cp = d.slice(SAFETY_D.length);
      if (!CHURCH_PUBS.has(cp) || (evt.pubkey !== cp && !stewardCan(evt.pubkey, cp, 'care') && !careAdmin(evt.pubkey, cp))) return;
      let open = true; try { open = !!(JSON.parse(evt.content) || {}).open; } catch {}
      if (!open) return;                                                     // a check being CLOSED → no alert
      SAFETY_PUSHED.add(evt.id);
      const cname = displayName(cp) || 'Your church';   // the church's own public kind-0 name, never a stored one
      for (const m of MEMBERS) { if (m === evt.pubkey || !memberIn(m, cp)) continue;
        pushTo(m, { title: cname, body: 'Are you safe? Tap to let your church know.', url: '/?safety=1', tag: 'safety-' + cp }, 'announce'); }
    } else if (d.startsWith(SAFE_D)) {
      const cp = d.slice(SAFE_D.length); if (!CHURCH_PUBS.has(cp)) return;
      const p = (evt.tags.find(t => t[0] === 'p') || [])[1]; const creator = p ? (toHexPub(p) || p) : '';
      if (!creator || creator === evt.pubkey) return;
      // only notify an actual check-creator (church / steward / care-team) — a member can't p-tag an arbitrary victim into a push
      if (creator !== cp && !stewardCan(creator, cp, 'care') && !careAdmin(creator, cp)) return;
      SAFETY_PUSHED.add(evt.id);
      pushTo(creator, { title: 'Safety check', body: 'Someone responded — open the roll call.', url: '/?safety=rollcall', tag: 'safety-resp-' + cp }, 'announce');
    }
    if (SAFETY_PUSHED.size > 5000) SAFETY_PUSHED.clear();   // bounded: dedup only needs recent ids, not unbounded growth
  } catch {}
}
const dtag = (e) => { const t = (e.tags || []).find(t => t[0] === 'd'); return t ? t[1] : ''; };
// (replaceable/addressable dedup + smart retention now live in event-store.mjs — the durable store owns them.)
const gidOf = (e) => { const t = (e.tags || []).find(t => t[0] === 't' && t[1] !== NET); return t ? t[1] : ''; };
// which church an event counts against for per-church retention: its explicit 'church' tag, else (for chat)
// its group's owning church, else (a member's DMs/reactions) that member's church, else '' (shared bucket).
// NIP-09: a kind-5 deletes the AUTHOR'S OWN referenced events only — applyDeletion() checks authorship against
// the stored row, so a member can retract their own message but never someone else's. It also writes a TOMBSTONE,
// which is what makes the deletion survive: without one, the next negentropy round with a peer that still held the
// event pulled it straight back in. Safe to call on every delivery of the same kind-5 — it is idempotent.
// AUDIT 2026-07-25 (HIGH): unbounded. A single 1 MB frame carries ~14,000 e-tags; applying them was ~900 ms of
// SYNCHRONOUS event-loop stall and 5.4 MB of permanent, un-cullable rows — from one member, one socket. The
// kind-5 itself is ephemeral and gets culled; the tombstones it created never were. Cap it: no honest client
// retracts more than a handful of messages in one event, and the cap is per EVENT, so a real bulk delete just
// sends more of them.
const MAX_DELETE_TAGS = 64;
// KIND_EDIT (1971): the AUTHOR rewrites their own already-sent group chat line. A regular, stored kind outside
// [0,1,4,5,7,1059,30078] and outside anything an older client subscribes to ([1,5]), so an old build never fetches it and
// keeps showing the original. accept() runs it through the kind-1 group write gate AND refuses an edit whose ['e'] target is
// held under a different author; canRead() runs it through the kind-1 group read gate (groupReadOk). Must equal KIND_EDIT in
// src/fellowship.src.js and src/steward.src.js.
const KIND_EDIT = 1971;
function applyDeletions(evt) {
  let n = 0;
  for (const t of (evt.tags || [])) {
    if (t[0] !== 'e' || !t[1]) continue;
    if (++n > MAX_DELETE_TAGS) { console.warn(`[relay] kind-5 ${String(evt.id).slice(0, 8)} exceeded ${MAX_DELETE_TAGS} e-tags — ignoring the rest`); break; }
    store.applyDeletion(t[1], evt.pubkey, evt.created_at);
  }
}

// DOES THIS careskip: CARRY THE RECIPIENT'S PROOF FOR ITS DAY? — one definition, asked by accept() (may it be
// written at all) and by resolveChurch() (whose church is it). The recipient proves who they are WITHOUT being
// identified: they present THIS day's token, we hash it and compare with the need's per-day hash for THIS date
// (falling back to the v2 whole-need hash). A token captured for one day cannot skip another.
function skipTokOk(e, careId, date) {
  const tok = ((e.tags || []).find(t => t[0] === 'skiptok') || [])[1] || '';
  const want = CARE_SKIPHASH.get(careId);
  const wantHash = want && ((want.perDay && want.perDay.get(date)) || want.legacy || '');
  return !!(wantHash && tok && createHash('sha256').update(String(tok)).digest('hex') === wantHash);
}
// (b) of resolveChurch: a direct message / ungrouped reaction by a person carries only its peer in ['p']. It is filed
// under a church BOTH people belong to (the church key itself counts as the peer's church), the smallest pubkey if
// several, else '' (never synced to any church box). It must not fall through to the author's first church.
const isPersonDm = (e) => (e.kind === 4 || (e.kind === 7 && !gidOf(e))) && !CHURCH_PUBS.has(e.pubkey) && !NETWORKS.has(e.pubkey);
const dmPeer = (e) => { const pt = (e.tags || []).find(t => t[0] === 'p' && t[1]); return pt ? (toHexPub(pt[1]) || pt[1]) : ''; };
function dmChurch(e) {
  const peer = dmPeer(e);
  if (peer && CHURCH_PUBS.has(peer)) return memberIn(e.pubkey, peer) ? peer : '';
  const theirs = peer ? new Set(churchesOf(peer)) : null;
  const both = theirs ? churchesOf(e.pubkey).filter(c => theirs.has(c)).sort() : [];
  return both[0] || '';
}
// Is `cp` a church BOTH people of a person's DM belong to, or once belonged to, on this relay? `isIn(pubkey, cp)`
// decides belonging; the startup relabel passes "currently OR formerly". It keeps such a label.
function dmLabelShared(e, cp, isIn) {
  if (!cp) return false;
  const peer = dmPeer(e);
  if (peer && CHURCH_PUBS.has(peer)) return cp === peer && isIn(e.pubkey, peer);
  return !!peer && isIn(e.pubkey, cp) && isIn(peer, cp);
}
// NIP-17 gift wrap (kind 1059): the author is a RANDOM one-time key and says nothing about who sent it, so a wrap is
// filed by its RECIPIENT ALONE -- the church(es) of the p-tag, the smallest pubkey if several, '' if no church claims
// them (not synced; acceptable). It never reads the author, and a ['church',..] tag on a wrap is never honoured.
const WRAP_SENDER_RATE = parseInt(process.env.RELAY_WRAP_SENDER_RATE, 10) || 60;   // wraps per authed identity per minute
const WRAP_PAIR_RATE = parseInt(process.env.RELAY_WRAP_PAIR_RATE, 10) || 30;         // ... to any ONE recipient per minute
const WRAP_RECIPIENT_CAP = parseInt(process.env.RELAY_WRAP_RECIPIENT_CAP, 10) || 200; // stored wraps held per recipient
const _wrapHits = new Map();
function wrapRecipientHex(e) { const pt = (e.tags || []).find(t => t[0] === 'p' && t[1]); return pt ? (toHexPub(pt[1]) || '') : ''; }
function wrapRateOk(sender, rcpt) {
  const t = Date.now(), cut = t - 60000;
  if (_wrapHits.size > 5000) for (const [k, v] of _wrapHits) if (!v.length || v[v.length - 1] < cut) _wrapHits.delete(k);
  const hit = (k, lim) => { let v = _wrapHits.get(k) || []; v = v.filter(x => x >= cut); _wrapHits.set(k, v); return v.length < lim; };
  if (!hit('s:' + sender, WRAP_SENDER_RATE) || !hit('p:' + sender + '>' + rcpt, WRAP_PAIR_RATE)) return false;
  _wrapHits.get('s:' + sender).push(t); _wrapHits.get('p:' + sender + '>' + rcpt).push(t);
  return true;
}
function wrapChurch(e) {
  const peer = dmPeer(e);
  if (!peer) return '';
  if (CHURCH_PUBS.has(peer)) return peer;
  return churchesOf(peer).slice().sort()[0] || '';
}
function resolveChurch(e) {
  if (e.kind === 1059) return wrapChurch(e);   // BEFORE isPersonDm and the church-tag branch: the author is meaningless for a wrap
  // (b) RUNS BEFORE THE HONOURED ['church'] TAG (stress 2026-10-27, label-adversarial 8a). No shipped client puts a
  // church tag on a kind 4 or an ungrouped kind 7, so the tag branch below could only ever be reached here by a
  // modified client filing a DM under any church IT belongs to, into the backup and box of a church the peer is not in.
  if (isPersonDm(e)) return dmChurch(e);
  // SECURITY-2026-07-13: honor a self-declared ['church',cp] tag ONLY when the author actually BELONGS to cp. Trusting
  // it blindly let a member of church A tag events ['church', B] and inject them into B's per-church retention bucket
  // (culling B's real chat), B's /export backup, and the corpus B replicates to its trusted relays. Entitled = cp
  // itself / a network / a steward of cp / an EFFECTIVE member of cp (joined ∧ not-blocked ∧ (approved | not-gated),
  // mirrors rebuildMembers). Otherwise fall through to group-owner / member-own-church attribution below.
  const ct = (e.tags || []).find(t => t[0] === 'church'); const cp = ct && ct[1];
  if (cp) {
    const md = MEMBER_DOCS.get(cp), gated = REQUIRE_APPROVAL.has(cp), admitted = ADMITTED_BY.get(cp);
    const effMember = !!(md && md.has(e.pubkey)) && !blockedBy(e.pubkey, cp) && (!gated || !!(admitted && admitted.has(e.pubkey)));
    if (e.pubkey === cp || networkOf(e.pubkey, cp) || stewardCan(e.pubkey, cp, 'any') || effMember) return cp;   // B3: scoped
    // A RECIPIENT'S "I'M COVERED" IS SIGNED BY A KEY THAT BELONGS TO NOBODY (sim 2026-10-02, item 23). The member
    // app signs a skip with a throwaway key derived from the need's secret, precisely so the relay cannot tell who
    // the recipient is. That key is not a member, a steward or a church, so every test above said no, the row was
    // filed under church '' and the church-column read — which is the ONLY way the member hub and the console
    // ask for care sign-ups and skips (`#church`) — never matched it. The skip was stored and acknowledged and
    // read by nobody: the day went back to "Open" the moment the phone's own copy was gone.
    // WHAT MAKES THIS SAFE: the proof is the same one accept() demanded to let it in — this day's token hashes to
    // the hash the NEED carries — and the church is the one the need belongs to, not merely the one the skip
    // claims. A skip that names another church, or carries no valid token, is attributed no further than before.
    { const d = dtag(e); if (d.startsWith(SKIP_D)) { const parts = d.slice(SKIP_D.length).split(':'); if (CARE_CHURCH.get(parts[0]) === cp && skipTokOk(e, parts[0], parts[1] || '')) return cp; } }
  }
  // A SHARED RELAY FILES EACH ITEM UNDER THE CHURCH IT IS ABOUT, NOT UNDER THE AUTHOR'S FIRST CHURCH. The column
  // decides what a church's own box is handed on sync, what its /export holds and what its retention culls.
  // (a) a church-suffixed doc names its church in its d-tag: file it there, but only if this relay HOSTS it.
  if (e.kind === 30078) {
    const d = dtag(e), suf = CP_SUFFIXED_D.find(p => d.startsWith(p));
    if (suf) { const h = toHexPub(d.slice(suf.length)) || ''; if (h && CHURCH_PUBS.has(h)) return h; }
  }
  if (CHURCH_PUBS.has(e.pubkey) || NETWORKS.has(e.pubkey)) return e.pubkey;
  const g = gidOf(e); if (g && GROUP_CHURCH.has(g)) return GROUP_CHURCH.get(g);
  return anyChurchOf(e.pubkey);
}
// Rows whose label the startup relabel re-examines (see store.relabel): DMs, ungrouped reactions, church-suffixed docs.
const RELABEL_D_PREFIXES = CP_SUFFIXED_D;
const relabelTarget = (e) => e.kind === 4 || e.kind === 1059 || (e.kind === 7 && !gidOf(e)) || (e.kind === 30078 && CP_SUFFIXED_D.some(p => dtag(e).startsWith(p)));
// (re)build all in-memory church/member/group/care maps from the stored kind-30078 structure docs, oldest-first.
// Run at startup and after a restore/clone import so the imported church's membership + groups take effect at once.
let _hydrating = false;
// Everything note() derives from the event log. Cleared before a re-hydrate so a REMOVED church leaves no
// residue — note() only ever adds, so without this a de-provisioned church kept its members writable and its
// safeguarding lists still governing its ex-minors' DMs until the process restarted (RELAY-AUDIT H1).
// Derived-only: every one of these is rebuilt from stored events by the eachKind pass below, so clearing is
// safe. Deliberately NOT cleared: CHURCH_PUBS/MEDIA_HOSTS (owned by loadChurches) and anything
// read from disk rather than derived.
function clearDerivedMaps() {
  for (const m of [MEMBER_DOCS, MEMBER_CHURCHES, GROUP_CHURCH, GROUP_VIS, GROUP_MEMBERS, GROUP_NAMES,
                   GROUP_LEADERS, GROUP_LEADER_BY, GROUP_EVENTPOLICY, STEWARDS_BY, STEWARD_CAPS, BLOCKED_BY, MINORS_BY, APPROVED_BY, NOPHOTO_BY,
                   GUARDIANS_BY, MINORS_EXPLICIT_BY, PENDING_REQ_BY, GUARDIANS_CLOSED_BY, NETWORKS_BY, NETWORK_SCOPES_BY, ADMITTED_BY, ADMITTED_SRC, ROSTER_BY, ROSTER_PEOPLE, ROSTER_PODS, MEALS_ADMIN_GROUP, ROTA_VIS, CHECKIN_HELPERS,
                   CHECKIN_PERMITS,
                   FINANCE_SEQ, FIN_SEEN, CARE_RECIPIENT, CARE_SKIPHASH, PEER_URLS, TRUSTED_RELAYS, EVENT_AUDIENCE, SHARE_BY, PUBEVENTS, PUBSERMONS, PUBPLANS, PUBDEVOS, PUBVERSE,
                   LIVE_AT, VOID_DEF, VOID_FLOOR, VOID_ROSTER]) { try { m.clear(); } catch {} }
  try { GROUP_OWNER_VALID.clear(); } catch {}
  // CHECKIN_PERMITS was missing here, and it is the HALF OF THE CONJUNCTION THE WHOLE 2026-09-09 RESTRUCTURE
  // RESTS ON. Added 2026-09-10. It was the only line on which the two check-in siblings differed, and it
  // failed OPEN in exactly the class the GROUP_CHILDSAFE note below describes.
  //
  // MEASURED, not reasoned: the church kind-5-deletes a clearance, so it leaves the corpus; a MID-LIFE
  // hydrateMaps() then runs (an /import, or a /config save — the call at the foot of the config route);
  // CHECKIN_HELPERS correctly forgets the envelope and CHECKIN_PERMITS STILL ADMITTED. The relay went on
  // handing out the session key and accepting register writes on a clearance it no longer held, until the
  // process next restarted — and this relay restarts itself, so it was self-healing at an interval nobody
  // chose, which is worse than either a permanent bug or none.
  // GROUP_CHILDSAFE was missing here. The eachKind rebuild does re-derive it (a non-child-safe group
  // deletes its entry), so the flag self-corrects for any group whose document still exists — but a
  // group culled from the corpus kept a stale child-safe marking, and that one fails OPEN: it is the
  // flag that lets minors read a room.
  for (const s of [BROADCAST, REQUIRE_APPROVAL, MEALS_OPEN_MEMBER, GROUP_CHILDSAFE, CHILD_PHOTOS_OK, MEMBER_PHOTOS_OFF, GROUP_GONE]) { try { s.clear(); } catch {} }
}
let _churchHydratePending = false;   // coalesce writeChurches's whole-corpus rehydrate across rapid saves
function hydrateMaps() {
  if (!CHURCH_PUBS.size) return;
  clearDerivedMaps();                                  // H1: drop residue from churches that are no longer configured
  _hydrating = true;                                   // suppress per-doc rebuilds (O(n^2)); rebuild once at the end
  try {
    // AUTHORITY DOCUMENTS FIRST — otherwise a delegated steward's work is silently discarded on every restart.
    //
    // store.eachKind replays in created_at ASC, and several ingests ask, at the moment they replay, "is this
    // author a steward of that church?" (ROSTER_D, MEALS_SETTINGS_D, ROTA_SETTINGS_D). The steward roster is
    // itself an ADDRESSABLE doc, so once a church edits it, the only copy left on disk is NEWER than the
    // documents whose acceptance depended on it. Those then replay into an empty STEWARDS_BY, stewardOf()
    // returns false, and the ingest drops them — no error, nothing on the wire, just a map that is quietly
    // missing entries until someone republishes.
    //
    // Measured on a throwaway relay across three boots (audit of 2026-08-18): a church that narrowed its rota
    // to the serving teams via a DELEGATED STEWARD, then edited its steward roster, had the rota served to
    // every member again after the next restart — with the settings document still on disk and the console
    // still displaying "Serving teams". The mirror case is worse: the team roster itself is dropped, so
    // onAnyRoster() goes false and the people who DO serve lose their own rota, their serving slots and their
    // reminders, with nothing to explain it.
    //
    // The relay self-updates and restarts, so "until someone republishes" means "silently, one day, by
    // itself". Two passes: grant-conferring documents, then everything. note() is idempotent for these, and
    // the extra ASC pass is boot-time only.
    const dOf = (e) => ((e.tags || []).find(t => t[0] === 'd') || [])[1] || '';
    // CHURCH PROFILES TOO. The passes below replay kind 30078 only, and a church's safeguarding switches live
    // on its kind-0 (features.childPhotos). Without this CHILD_PHOTOS_OK is empty after every boot, and since
    // that gate default-denies, a church which deliberately switched children's photos ON had its teenagers'
    // profile updates refused after any restart — and this relay self-updates and restarts on its own, so
    // "after any restart" means "one day, by itself". Found by audit, 2026-08-27, and proven with a restart
    // probe; the comment where the gate is defined asserted the opposite and had never been checked.
    // note() short-circuits on CHURCH_PUBS.has(e.pubkey) before parsing, so this costs a scan and nothing more.
    store.eachKind([0], note);
    store.eachKind([30078], (e) => { const d = dOf(e); if (d.startsWith(STEWARDS_D) || d.startsWith(NETWORK_D)) note(e); });
    store.eachKind([30078], note);                     // uncapped ASC iteration — no 10k truncation of old docs
  }
  finally { _hydrating = false; }
  rebuildApproved(); rebuildGuardians();
  for (const cp of CHURCH_PUBS) rebuildEffectiveMinors(cp);   // AFTER every input is in (minors, approved, guardians, closed, guardreqs, stewards) — order-independent by construction
  rebuildBlocked(); rebuildMinors(); rebuildNetworks();   // rebuildBlocked() also rebuilds MEMBERS from the full maps
}
// MIGRATION (AUDIT-2026-07-24): tombstones are new, so every kind-5 already on disk from an older build has no
// deletions row — and a kind-5 the relay already holds comes back from put() as 'duplicate', which means it would
// NEVER be recorded. Any content that resurrected before the fix would quietly stay resurrected. Replay every
// stored kind-5 once at boot: applyDeletion is idempotent, authorship-checked, and kind-5 counts are tiny, so this
// is cheap and safe to run on every start (it is also the self-heal for a relay that has been resyncing with an
// unpatched peer).
function backfillDeletions() {
  // Watermarked. This replayed every stored kind-5 on every boot, synchronously, before serving anything —
  // ~190 ms per 14k-tag event, so a few thousand of them made the relay take minutes to start, every time, for
  // no benefit after the first pass. Skip when the kind-5 population is unchanged since the last successful
  // run. AUDIT 2026-07-25 (HIGH).
  // Watermark on BOTH populations. Keying on the kind-5 count alone would skip the one case this exists for:
  // an upgraded relay whose kind-5s are all present but whose tombstones are missing entirely.
  let count = 0, tombs = 0;
  try { count = store.countKind(5); tombs = store.countDeletions(); } catch (err) { console.warn('[relay] deletion backfill: store lacks bookkeeping', err && err.message); return; }
  let seen = null;
  try { seen = store.getMeta('deletions_backfill'); } catch {}
  if (seen === count + ':' + tombs) return;
  let n = 0, ev = 0;
  try {
    store.eachKind([5], (e) => {
      ev++;
      let t = 0;
      for (const tag of (e.tags || [])) {
        if (tag[0] !== 'e' || !tag[1]) continue;
        if (++t > MAX_DELETE_TAGS) break;
        if (store.applyDeletion(tag[1], e.pubkey, e.created_at)) n++;
      }
    });
  } catch (err) { console.warn('[relay] deletion backfill failed', err && err.message); return; }
  try { store.setMeta('deletions_backfill', store.countKind(5) + ':' + store.countDeletions()); } catch {}
  if (n) console.log(`[relay] deletion backfill: re-applied ${n} deletion(s) that had resurrected (${ev} kind-5 scanned)`);
}

// persist the current church allow-list to church.json (so a clone-registered church survives a relay restart).
function persistChurches() { try {
  // Mirror writeChurches's on-disk shape: stamp envMigrated and keep by/at provenance. Without envMigrated,
  // loadChurches() re-folds CHURCH_NPUB on the next boot — so a church the operator deliberately removed
  // (which stamped envMigrated) is RESURRECTED the moment an /import clone rewrites church.json here, undoing
  // the C2 removal. Dropping by/at also leaves rows the operator can't place and so can't safely remove.
  // NO `name`. This wrote `name: churchPetName(h)`, which made "nothing stores a name" false and made the
  // one-time migration below fire on the SECOND boot of a brand-new box — logging that an "older build"
  // had stored a name when this build had just stored it itself. Found by the audit of 7f5eed0.
  // `media` is carried because MEDIA_HOSTS is rebuilt from this file: dropping it silently revoked a
  // media grant on the first rewrite.
  // MEDIA_HOSTS holds BOTH grants written in church.json and grants seeded by RELAY_MEDIA_CHURCHES. Writing
  // the union back would turn an env grant into a permanent on-disk one — removing the variable would then
  // no longer revoke it, which is not what an operator setting an env var expects. Persist only what came
  // from the file. (Found by audit, 2026-09-05; before 52ceada the opposite bug lost file grants entirely.)
  const envMedia = new Set((process.env.RELAY_MEDIA_CHURCHES || '').split(',').map(x => toHexPub(x.trim())).filter(Boolean));
  const churches = [...CHURCH_PUBS].map(h => { const m = CHURCH_META.get(h) || {}; return { npub: npubEncode(h), ...(MEDIA_HOSTS.has(h) && !envMedia.has(h) ? { media: true } : {}), ...(m.by ? { by: m.by } : {}), ...(m.at ? { at: m.at } : {}) }; });
  const tmp = CHURCH_FILE + '.tmp'; writeFileSync(tmp, JSON.stringify({ churches, envMigrated: true }, null, 2) + '\n'); renameSync(tmp, CHURCH_FILE);
} catch {} }
// RECORD or DROP a member's iOS push token. Keyed by the AUTHOR (e.pubkey) as a defence in depth — never the
// d-suffix, though pushtokenIdOk has already proved them equal on any stored event this reaches. `removed` is
// note()'s own (a ['deleted'] tag or empty content), so an empty-content republish drops the entry. Garbage or
// non-object content also drops it rather than storing a half-record. Lifted and driven directly (with note()
// around it) by scripts/a-push-token-is-remembered-and-forgotten.test.mjs.
function notePushtoken(e, removed, map = TOKENS_BY_PUB) {
  const pub = String(e.pubkey || '');
  if (removed) { map.delete(pub); return; }
  let v = null; try { v = JSON.parse(e.content); } catch {}
  if (!v || typeof v !== 'object') { map.delete(pub); return; }
  map.set(pub, { token: v.token, platform: v.platform, env: v.env, ts: v.ts });
}
function note(e) {   // keep MEMBERS / BROADCAST in step with accepted events
  if (!CHURCH_PUBS.size) return;
  // A CHURCH'S OWN PROFILE CARRIES ITS SAFEGUARDING SWITCHES, and until 2026-08-27 this relay never read them.
  // `childPhotos` lived only in app/identity.jsx and app/stew-dashboard.jsx, where it decided whether to OFFER
  // the control — so the setting was a UI preference. Measured with it switched OFF: a minor's kind-0 carrying
  // av.kind:'photo' was accepted here and rendered, 44px and visible, by another member's STOCK app. The same
  // shape as the child-safe-groups bug whose own comment claimed it was "the one safeguarding control that
  // wasn't relay-enforced". It was not the only one.
  if (e.kind === 0) {
    if (CHURCH_PUBS.has(e.pubkey)) {
      let allow = false, photosOff = false;
      try {
        const c = JSON.parse(e.content || '{}');
        allow = !!(c && c.features && c.features.childPhotos === true);
        photosOff = !!(c && c.features && c.features.memberPhotos === false);   // opt-OUT: absent means allowed
      } catch {}
      if (allow) CHILD_PHOTOS_OK.add(e.pubkey); else CHILD_PHOTOS_OK.delete(e.pubkey);
      if (photosOff) MEMBER_PHOTOS_OFF.add(e.pubkey); else MEMBER_PHOTOS_OFF.delete(e.pubkey);
    }
    return;
  }
  if (e.kind !== 30078) return;
  const d = dtag(e), removed = (e.tags || []).some(t => t[0] === 'deleted') || !e.content;
  let cp;   // the church a <cp>-keyed admin doc is for — author is the church itself OR one of its rostered stewards
  if (d.startsWith(MEMBER_D) && CHURCH_PUBS.has(d.slice(MEMBER_D.length))) {   // asked to join / joined one of our churches
    const cp = d.slice(MEMBER_D.length); let s = MEMBER_DOCS.get(cp); if (!s) { s = new Set(); MEMBER_DOCS.set(cp, s); }
    let cs = MEMBER_CHURCHES.get(e.pubkey); if (!cs) { cs = new Set(); MEMBER_CHURCHES.set(e.pubkey, cs); }
    if (removed) { s.delete(e.pubkey); cs.delete(cp); if (!cs.size) MEMBER_CHURCHES.delete(e.pubkey); } else { s.add(e.pubkey); cs.add(cp); }
    if (!_hydrating) rebuildMembers();   // effective membership respects the join policy + admitted list + blocklist
  }
  else if (d.startsWith(NETWORK_D) && CHURCH_PUBS.has(e.pubkey)) {   // a church joined/left a network
    // C4: record WHICH church declared it. The declaring church is the author — a church may only
    // grant network authority over itself, never over its neighbours on a shared relay.
    const np = d.slice(NETWORK_D.length), owner = e.pubkey;
    let s = NETWORKS_BY.get(owner); if (!s) { s = new Set(); NETWORKS_BY.set(owner, s); }
    let sm = NETWORK_SCOPES_BY.get(owner); if (!sm) { sm = new Map(); NETWORK_SCOPES_BY.set(owner, sm); }
    if (removed) { s.delete(np); sm.delete(np); }
    else {
      s.add(np);
      let sc = null; try { const j = JSON.parse(e.content); if (j && Array.isArray(j.scopes)) sc = j.scopes.filter(x => typeof x === 'string'); } catch {}
      sm.set(np, sc);   // N5a: the scopes the church consented to (null = none)
    }
    if (!_hydrating) rebuildNetworks();
  }
  else if (d === RELAYS_D && CHURCH_PUBS.has(e.pubkey)) {   // the church's trusted-relays list (resync peers + full-corpus authorisation)
    const cp = e.pubkey; const pubs = new Set(), peerMap = new Map();   // peerMap: url -> that relay's pubkey, so syncAllChurches can skip OUR OWN entry by identity key (not by ORIGIN)
    if (!removed) { let list = []; try { list = JSON.parse(e.content); } catch {} for (const r of (Array.isArray(list) ? list : [])) { if (r && r.pubkey) pubs.add(String(r.pubkey)); if (r && r.url) peerMap.set(String(r.url), r && r.pubkey ? String(r.pubkey) : ''); } }
    TRUSTED_RELAYS.set(cp, pubs); PEER_URLS.set(cp, peerMap);
  }
  else if (d.startsWith(PUSHTOKEN_D)) {   // a member's iOS push token (phase 1 of contentless APNs) — recorded by author pubkey, never gated on CHURCH_PUBS (member-authored, unlike RELAYS_D above)
    notePushtoken(e, removed);
  }
  // B3: scoped — a network key may only define groups for a church that declared it, not for any church.
  // EVERY CAPABILITY GATE BELOW ASKS 'any', NOT A SPECIFIC ROLE — pre-push audit, 2026-08-25.
  // note() re-derives restrictions from HISTORICAL documents on every rehydrate. Asking for the author's
  // CURRENT specific capability meant that narrowing a delegate — the feature's own everyday operation —
  // silently dropped the restrictions on everything they had already built, at the next rehydrate. An
  // invite-only room fell back to the `GROUP_VIS !== 'invite' -> true` default, approval-to-join reverted to
  // open-join, a team-only rota went church-wide, and a delegated treasurer's entries stopped raising
  // FINANCE_SEQ, re-opening historical sequence numbers in an append-only book. Nothing on screen changed.
  // canRead already asks 'any' for exactly this reason; these were its missed siblings, and only canRead was
  // ever tested. See scripts/caps-narrowing-keeps-restrictions.test.mjs.
  //
  // WIDENING IS SAFE HERE, AND ONLY HERE, because note() is strictly downstream of accept(): the live EVENT
  // handler calls accept(evt) first and rejects there, and accept() independently enforces every one of
  // these capabilities. A narrowed steward still cannot PUBLISH a new group, roster, join policy, admitted
  // list, rota setting or journal entry. What 'any' still refuses is a NON-steward's document — the
  // load-bearing defence on the peer-resync path, where accept() never runs. Do not narrow these back
  // without reading that test; and do not "fix" this by making replay differ from live ingest, because a
  // gate that disagrees with itself across paths is the whole defect.
  else if (d.startsWith(GROUP_D) && (CHURCH_PUBS.has(e.pubkey) || stewardCan(e.pubkey, namedChurch(e), 'any') || namedChurch(e))) {
    // EVERY copy of a group our church is named in — valid or void — re-derives the room from the stored set at its
    // address (_deriveGroup: newest valid, void floor, bb). R-7 still holds: a tombstone keeps GROUP_CHURCH/VIS/MEMBERS
    // and marks GROUP_GONE. AUDIT-2026-07-24 C1 (a co-tenant never redefines another church's id) is the ownership rule
    // inside _deriveGroup.
    _deriveGroup(d.slice(GROUP_D.length));
  }
  else if (d.startsWith(BLOCKED_D) && CHURCH_PUBS.has(e.pubkey) && d.slice(BLOCKED_D.length) === e.pubkey) {
    const set = new Set(); if (!removed) { try { (JSON.parse(e.content).pubkeys || []).forEach(p => { const h = toHexPub(p); if (h) set.add(h); }); } catch {} }
    BLOCKED_BY.set(e.pubkey, set); if (!_hydrating) rebuildBlocked();   // rebuildBlocked() rebuilds MEMBERS (drops the blocked)
  }
  // THE WEBSITE SWITCHES AND THE PUBLIC COPIES. Owner-only and self-named, exactly as accept() admits them, and
  // decided from the author and the d-tag alone: this branch replays on /import and on peer sync, where no
  // roster has been read yet, so it may ask nothing that a roster would answer. A tombstone (or empty content)
  // clears the entry, which is what makes "switch off" and "not on the website" take effect on the feed at once.
  else if (d.startsWith(SHARE_D) && CHURCH_PUBS.has(e.pubkey) && d.slice(SHARE_D.length) === e.pubkey) {
    if (removed) { SHARE_BY.delete(e.pubkey); }
    else {
      let c = null; try { c = JSON.parse(e.content); } catch {}
      const optOut = new Set((c && Array.isArray(c.optOut) ? c.optOut : []).map(x => String(x)).filter(x => /^[A-Za-z0-9_-]{1,64}$/.test(x)));
      // PHASE 2 FEED SETTINGS. Same rule as optOut: an unrecognised or missing value reads as the safe
      // default rather than being trusted, since this branch also replays on /import with no roster read yet.
      const horizonMonths = [3, 6, 12].includes(c && c.horizonMonths) ? c.horizonMonths : 6;
      const calName = String((c && c.calName) || '').slice(0, 120);
      const detail = (c && c.detail === 'short') ? 'short' : 'full';
      const sermonFeedName = String((c && c.sermonFeedName) || '').slice(0, 120);
      const sermonLimit = (c && typeof c.sermonLimit === 'number' && c.sermonLimit >= 0 && c.sermonLimit <= 100) ? Math.floor(c.sermonLimit) : 10;
      const planLimit = (c && typeof c.planLimit === 'number' && c.planLimit >= 0 && c.planLimit <= 100) ? Math.floor(c.planLimit) : 0;
      const devoLimit = (c && typeof c.devoLimit === 'number' && c.devoLimit >= 0 && c.devoLimit <= 100) ? Math.floor(c.devoLimit) : 0;
      SHARE_BY.set(e.pubkey, { calendar: !!(c && c.calendar === true), sermons: !!(c && c.sermons === true), plans: !!(c && c.plans === true), devos: !!(c && c.devos === true), versePrompt: !!(c && c.versePrompt === true), optOut, horizonMonths, calName, detail, sermonFeedName, sermonLimit, planLimit, devoLimit });
    }
  }
  // THE PUBLIC VERSE PROMPT (reference/PLAN-phone-widget-2026-11-16.html §4b). Same rule as share: above — the
  // church's OWN key, naming ITSELF in the d-tag, decided from author + d-tag + CHURCH_PUBS alone (this branch
  // replays on /import before any roster is read: memory ingest-rules-cannot-consult-hydrated-maps). Newest wins;
  // a tombstone or an empty body clears it. Only refs and times are kept — a note never reaches the map.
  else if (d.startsWith(PUBVERSE_D) && CHURCH_PUBS.has(e.pubkey) && d.slice(PUBVERSE_D.length) === e.pubkey) {
    const prev = PUBVERSE.get(e.pubkey);
    // Newest wins; on an exact same-second tie the LOWEST event id, as the store keeps it (audit F10), so the map and
    // the stored copy cannot disagree after a replay.
    if (!prev || prev.ts < e.created_at || (prev.ts === e.created_at && String(e.id || '') < String(prev.id || ''))) {
      let c = null; if (!removed && e.content) { try { c = JSON.parse(e.content); } catch {} }
      const f = c ? publicVersePromptFields(c) : null;
      PUBVERSE.set(e.pubkey, { fields: f || null, ts: e.created_at, id: String(e.id || '') });
    }
  }
  else if (d.startsWith(PUBEVENT_D) && CHURCH_PUBS.has(e.pubkey)) {
    const id = d.slice(PUBEVENT_D.length);
    let m = PUBEVENTS.get(e.pubkey); if (!m) { m = new Map(); PUBEVENTS.set(e.pubkey, m); }
    if (removed) { m.delete(id); if (!m.size) PUBEVENTS.delete(e.pubkey); }
    else {
      let c = null; try { c = JSON.parse(e.content); } catch {}
      const f = publicEventFields({ ...(c && typeof c === 'object' ? c : {}), id });   // the d-tag names the event; the body may not rename it
      if (f) m.set(id, f); else m.delete(id);
    }
  }
  // SERMON FEED MAP — same shape as PUBEVENTS. Populated from sermon: documents so publicFeed() can
  // build /public/<npub>/sermons.xml without querying the store on every request. The church is
  // identified by the ["church", <cp>] tag (namedChurch), same as the write gate above.
  else if (d.startsWith(SERMON_D)) {
    const cp = e.pubkey === d.slice(SERMON_D.length) ? '' : namedChurch(e) || e.pubkey;
    const church = CHURCH_PUBS.has(e.pubkey) ? e.pubkey : (CHURCH_PUBS.has(cp) ? cp : '');
    if (church) {
      const id = d.slice(SERMON_D.length);
      let m = PUBSERMONS.get(church); if (!m) { m = new Map(); PUBSERMONS.set(church, m); }
      if (removed || (e.tags || []).some(t => t[0] === 'deleted') || !e.content) { m.delete(id); if (!m.size) PUBSERMONS.delete(church); }
      else {
        let c = null; try { c = JSON.parse(e.content); } catch {}
        const blobIdx = _blobsByChurch.get(church);
        const f = publicSermonFields({ ...(c && typeof c === 'object' ? c : {}), id, size: (blobIdx && c && c.sha256 && blobIdx.get(c.sha256)) || 0 });
        if (f) m.set(id, f); else m.delete(id);
      }
    }
  }
  else if (d.startsWith(PLAN_D)) {
    const church = CHURCH_PUBS.has(e.pubkey) ? e.pubkey : '';
    if (church) {
      const id = d.slice(PLAN_D.length);
      let m = PUBPLANS.get(church); if (!m) { m = new Map(); PUBPLANS.set(church, m); }
      if (removed || (e.tags || []).some(t => t[0] === 'deleted') || !e.content) { m.delete(id); if (!m.size) PUBPLANS.delete(church); }
      else {
        let c = null; try { c = JSON.parse(e.content); } catch {}
        const f = publicPlanFields({ ...(c && typeof c === 'object' ? c : {}), id, ts: e.created_at });
        if (f) m.set(id, f); else m.delete(id);
      }
    }
  }
  else if (d.startsWith(DEVO_D)) {
    const church = CHURCH_PUBS.has(e.pubkey) ? e.pubkey : '';
    if (church) {
      const id = d.slice(DEVO_D.length);
      let m = PUBDEVOS.get(church); if (!m) { m = new Map(); PUBDEVOS.set(church, m); }
      if (removed || (e.tags || []).some(t => t[0] === 'deleted') || !e.content) { m.delete(id); if (!m.size) PUBDEVOS.delete(church); }
      else {
        let c = null; try { c = JSON.parse(e.content); } catch {}
        const f = publicDevoFields({ ...(c && typeof c === 'object' ? c : {}), id, ts: e.created_at });
        if (f) m.set(id, f); else m.delete(id);
      }
    }
  }
  else if (d.startsWith(JOINPOLICY_D) && CHURCH_PUBS.has(cp = d.slice(JOINPOLICY_D.length)) && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'any'))) {   // a church's join policy
    let approval = false; if (!removed) { try { approval = !!JSON.parse(e.content).approval; } catch {} }
    if (approval) REQUIRE_APPROVAL.add(cp); else REQUIRE_APPROVAL.delete(cp);
    if (!_hydrating) rebuildMembers();
  }
  else if (d.startsWith(ADMITTED_D) && CHURCH_PUBS.has(cp = d.slice(ADMITTED_D.length)) && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'any') || _admittedReceipted(cp, e))) {   // a church's approved-members allowlist (a receipted copy outlives its steward — see ADMITTED_RECEIPTS)
    _receiptAdmitted(e);   // a current steward's copy, by whatever route it arrived — see ADMITTED_RECEIPTS
    // PER AUTHOR, THEN UNIONED — see ADMITTED_SRC. `.set(cp, set)` here meant the last copy to replay won,
    // and on a rehydrate that is whichever has the later created_at. The church approves Ada at 10:02, the
    // churchwarden approves Ben at 10:03, and after the next restart Ada is waiting to be let in again.
    //
    // ⚠ THE AUTHOR QUESTION ABOVE IS DELIBERATELY UNCHANGED, and it is a CURRENT-roster test, so a steward
    // who leaves still loses their approvals from this map on the next rehydrate. That is a KNOWN REMAINING
    // GAP and it is not fixed here, because the only way to fix it at this line is to stop asking who the
    // author was — and unlike the check-in withdrawal next door, which can only ever REFUSE somebody, this
    // document GRANTS. /import is reachable by any church key registered on this box (see _exportAuth) and
    // writes straight to the store with no accept() pass, so an unauthored ingest would let one church on a
    // shared community relay admit members into ANOTHER church's gated corpus. The evidence needed to tell a
    // departed-but-genuine steward from a co-tenant's forgery — the roster as it stood when the document was
    // written — is overwritten by the next roster, so this box cannot recover it. Written up for the owner to
    // decide rather than improvised; the read gate (retractionExempt, in canRead) is fixed and is what keeps
    // the document itself being SERVED.
    const set = new Set(); if (!removed) { try { (JSON.parse(e.content).pubkeys || []).forEach(p => { const h = toHexPub(p); if (h) set.add(h); }); } catch {} }
    let per = ADMITTED_SRC.get(cp); if (!per) { per = new Map(); ADMITTED_SRC.set(cp, per); }
    per.set(e.pubkey, set);
    rebuildAdmitted(cp); if (!_hydrating) rebuildMembers();
  }
  else if (d.startsWith(MINORS_D) && CHURCH_PUBS.has(cp = d.slice(MINORS_D.length)) && e.pubkey === cp) {   // safeguarding: church's minors list — OWNER-ONLY
    const set = new Set(); if (!removed) { try { (JSON.parse(e.content).pubkeys || []).forEach(p => { const h = toHexPub(p); if (h) set.add(h); }); } catch {} }
    MINORS_EXPLICIT_BY.set(cp, set); if (!_hydrating) rebuildEffectiveMinors(cp);   // the effective set (explicit ∪ pending) is what MINORS_BY holds
  }
  else if (d.startsWith(APPROVED_D) && CHURCH_PUBS.has(cp = d.slice(APPROVED_D.length)) && e.pubkey === cp) {   // safeguarding: church's cleared-adults list — OWNER-ONLY
    const set = new Set(); if (!removed) { try { (JSON.parse(e.content).pubkeys || []).forEach(p => { const h = toHexPub(p); if (h) set.add(h); }); } catch {} }
    APPROVED_BY.set(cp, set); rebuildApproved(); if (!_hydrating) rebuildEffectiveMinors(cp);   // a cleared adult is never pending
  }
  else if (d.startsWith(NOPHOTO_D) && CHURCH_PUBS.has(cp = d.slice(NOPHOTO_D.length)) && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'safeguarding'))) {   // moderation: photo-suppression list — church key or a safeguarding steward, mirroring the write gate below
    // Authorship mirrors accept()'s NOPHOTO_D branch exactly. Anything looser would let a member reinstate
    // their own photograph by publishing the list without themselves on it.
    // BACKWARDS COMPATIBLE BY CONSTRUCTION (owner: add, never repurpose). Consoles in the field have been
    // writing this document for months and the relay rehydrates all history on every update, so this ingest
    // runs retroactively over every one of them: absent, empty and malformed content all land as an empty
    // set rather than throwing, and a `deleted` tag clears the church's list.
    const set = new Set(); if (!removed) { try { (JSON.parse(e.content).pubkeys || []).forEach(p => { const h = toHexPub(p); if (h) set.add(h); }); } catch {} }
    NOPHOTO_BY.set(cp, set);
  }
  else if (d.startsWith(GUARDIANS_D) && CHURCH_PUBS.has(cp = d.slice(GUARDIANS_D.length)) && e.pubkey === cp) {   // safeguarding v2: church's parent↔child map — OWNER-ONLY
    const map = new Map();
    if (!removed) { try { const links = (JSON.parse(e.content).links) || {}; for (const [c, ps] of Object.entries(links)) { const ch = toHexPub(c); if (!ch) continue; const set = new Set(); (ps || []).forEach(p => { const h = toHexPub(p); if (h) set.add(h); }); map.set(ch, set); } } catch {} }
    GUARDIANS_BY.set(cp, map); rebuildGuardians();
    // `closed` ("child|parent" -> ts): declined and unlinked pairs. Read here because a pair the church closed is no longer pending.
    const closedSet = new Set();
    if (!removed) { try { for (const k of Object.keys(JSON.parse(e.content).closed || {})) { const [c, p] = String(k).split('|'); const ch = toHexPub(c), ph = toHexPub(p); if (ch && ph) closedSet.add(ch + '|' + ph); } } catch {} }
    GUARDIANS_CLOSED_BY.set(cp, closedSet);
    if (!_hydrating) rebuildEffectiveMinors(cp);
  }
  else if (d.startsWith(GUARDREQ_D)) {   // a parent's guardian-link REQUEST: fold it if (and only if) the child's own key vouched for it
    foldGuardReq(e, d, removed);
  }
  else if (d.startsWith(STEWARDS_D) && CHURCH_PUBS.has(e.pubkey) && d.slice(STEWARDS_D.length) === e.pubkey) {   // OWNER-ONLY: a church's steward roster (delegated, revocable authority)
    const set = new Set(); const caps = new Map();
    if (!removed) {
      try {
        const doc = JSON.parse(e.content) || {};
        (doc.pubkeys || []).forEach(p => { const h = toHexPub(p); if (h) set.add(h); });
        // Only pubkeys the owner has actually written capabilities for appear here. Everyone else keeps the
        // full set, which is what every roster written before this change means.
        const c = doc.caps && typeof doc.caps === 'object' ? doc.caps : null;
        if (c) for (const [k, v] of Object.entries(c)) {
          const h = toHexPub(k); if (!h || !Array.isArray(v)) continue;
          caps.set(h, new Set(v.filter(x => typeof x === 'string' && x).map(x => x.toLowerCase())));
        }
      } catch {}
    }
    const before = STEWARDS_BY.get(e.pubkey) || new Set();
    STEWARDS_BY.set(e.pubkey, set); STEWARD_CAPS.set(e.pubkey, caps);
    _replayVoidLive(e.pubkey, [...set].filter(k => !before.has(k)));   // a removed or narrowed steward's live entries are void now — see LIVE_AT
    if (!_hydrating) rebuildEffectiveMinors(e.pubkey);   // a steward is never pending
  }
  else if (d.startsWith(ROSTER_D) && (CHURCH_PUBS.has(e.pubkey) || stewardCan(e.pubkey, namedChurch(e), 'any'))) {   // a team roster — track its LINKED people so care-team admins can be resolved
    const id = d.slice(ROSTER_D.length);
    { const prev = ROSTER_BY.get(id); if (!idOwnerOk(prev && prev.cp, e, id)) return; }   // AUDIT-2026-07-24 C2: a co-tenant church must not be able to rewrite this team's roster and become its care-admin
    // Phase-2 residual (owner-approved 2026-10-21): a network key may HOST a team roster but must not DISPLACE
    // one the church or an 'any'-steward already authored. Without this the shared cross-church key overwrites a
    // church's care-team roster in ROSTER_BY/ROSTER_PEOPLE and knocks every real care admin OFF it (a denial of
    // service, not a read — careAdmin() resolves the care team from these maps). Church/steward authors are
    // unchanged (newest-wins); only a network-key author is barred from overwriting or deleting their entry.
    // DEFENCE IN DEPTH, not independently tested. A network key no longer reaches this branch (the N1 ROSTER_D gate above), but ANOTHER
    // CHURCH'S key does (CHURCH_PUBS.has) -- for that case the first lock is idOwnerOk() on the line above, and this guard is a second one.
    { const prev = ROSTER_BY.get(id);
      if (prev && (prev.by === prev.cp || stewardCan(prev.by, prev.cp, 'any'))
          && e.pubkey !== prev.cp && !stewardCan(e.pubkey, prev.cp, 'any')) return; }
    if (!liveNewest('roster|' + id, e, namedChurch(e) || e.pubkey)) return;   // owner answer (p) — see LIVE_AT
    VOID_ROSTER.delete(id);   // a valid copy governs (cc)
    if (removed) { ROSTER_PEOPLE.delete(id); ROSTER_PODS.delete(id); ROSTER_BY.delete(id); if (VOID_FLOOR.has(id)) _deriveGroup(id); return; }
    // READ `pubs` FIRST, FALL BACK TO `people`. From 2026-09-05 the console seals the roster's NAMES under
    // the church name key and publishes the keys alongside in the clear, as `{ pubs: [...], e: "<sealed>" }`.
    //
    // Why the keys stay readable: six grants in this file hang off ROSTER_PEOPLE — careAdmin(), rota
    // visibility, and four team-room audience checks (search ROSTER_PEOPLE). The relay cannot open a sealed
    // document, so sealing the whole thing would turn every one of them into "nobody": a care team with no
    // admin and a team room served to no one. The warning above this file's ROTA_VIS said exactly that.
    // Splitting the document keeps the enforcement server-side and takes the NAMES off the disk, which is
    // the half that matters under seizure — a rota held {"name":"Josh Adeyemi","pub":"415640527d0d…"}.
    //
    // Old rows keep working, which is what makes the rollout safe in this order: relays first, then consoles.
    // A relay that has this and meets an OLD cleartext roster still reads `people`; and because the relay
    // rehydrates all history on update, an updated relay re-reads every roster it already holds.
    const set = new Set(); try {
      const c = JSON.parse(e.content);
      const src = Array.isArray(c.pubs) ? c.pubs : ((c.people || []).map(p => p && p.pub));
      src.forEach(v => { const h = toHexPub(v); if (h) set.add(h); });
    } catch {}
    ROSTER_PEOPLE.set(id, set); ROSTER_BY.set(id, { by: e.pubkey, cp: namedChurch(e) || e.pubkey });
    // Pod membership for push scoping (team rooms only). The relay cannot read the sealed envelope,
    // so publishRoster writes `podPubs` alongside `pubs` in the clear.
    const podMap = new Map();
    try {
      const c = JSON.parse(e.content);
      const pp = c.podPubs;
      if (pp && typeof pp === 'object') {
        for (const [pid, pks] of Object.entries(pp)) {
          if (Array.isArray(pks)) {
            const ps = new Set();
            pks.forEach(v => { const h = toHexPub(v); if (h) ps.add(h); });
            if (ps.size) podMap.set(pid, ps);
          }
        }
      }
    } catch {}
    ROSTER_PODS.set(id, podMap);
    if (VOID_FLOOR.has(id)) _deriveGroup(id);   // a team floor reads its roster as it is now (N3)
  }
  // (cc) A TEAM LIST WITH NO VALID COPY keeps the removed helper's last list of people until the church saves it, so the
  // team's room still works for its team. Only when no valid copy governs the address (LIVE_AT); ROSTER_BY records the
  // void author, so careAdmin (which asks the author's authority) grants nothing from it.
  else if (d.startsWith(ROSTER_D) && namedChurch(e)) {
    const id = d.slice(ROSTER_D.length), cp = namedChurch(e);
    const cur = LIVE_AT.get('roster|' + id);
    if (cur && _liveAuthor(cur.by, cur.cp)) return;
    { const prev = ROSTER_BY.get(id); if (prev && prev.cp !== cp) return; }
    const v = VOID_ROSTER.get(id);
    if (v && !_newer(e, v)) return;
    VOID_ROSTER.set(id, { created_at: e.created_at || 0, id: e.id });
    if (removed) { ROSTER_PEOPLE.delete(id); ROSTER_PODS.delete(id); ROSTER_BY.delete(id); return; }
    const set = new Set(); try { const c = JSON.parse(e.content); const src = Array.isArray(c.pubs) ? c.pubs : ((c.people || []).map(p => p && p.pub)); src.forEach(x => { const h = toHexPub(x); if (h) set.add(h); }); } catch {}
    ROSTER_PEOPLE.set(id, set); ROSTER_BY.set(id, { by: e.pubkey, cp }); ROSTER_PODS.set(id, new Map());
    if (VOID_FLOOR.has(id)) _deriveGroup(id);
  }
  else if (d.startsWith(FIN_JOURNAL_D)) {   // finance journal entry — track the book's high-water seq for the single-writer guard
    const fcp = finCp(e);
    const seq = parseInt(d.slice(FIN_JOURNAL_D.length), 10);
    if (fcp && Number.isInteger(seq) && seq > 0) {
      let seen = FIN_SEEN.get(fcp); if (!seen) { seen = new Set(); FIN_SEEN.set(fcp, seen); }
      seen.add(seq);
      let n = FINANCE_SEQ.get(fcp) || 0;
      if (e.pubkey === fcp || stewardCan(e.pubkey, fcp, 'any')) n = Math.max(n, seq);
      while (seen.has(n + 1)) n++;
      FINANCE_SEQ.set(fcp, n);
    }
  }
  else if (d === MEALS_SETTINGS_D) {   // optional Care module config — only the church key (or one of its stewards) sets it
    // The CARE module's settings, so the care capability — this asked for 'finance' because yesterday's
    // sweep classified the line by its neighbour rather than by the document it governs. accept() has always
    // asked for 'care' here, so a care steward's write was taken and then ignored.
    const owner = CHURCH_PUBS.has(e.pubkey) ? e.pubkey : (stewardCan(e.pubkey, cp = namedChurch(e), 'any') ? cp : '');
    if (!owner) return;
    if (!liveNewest('meals|' + owner, e, owner)) return;   // owner answer (p), keyed by the RESOLVED church — see LIVE_AT
    if (removed) { MEALS_ADMIN_GROUP.delete(owner); MEALS_OPEN_MEMBER.delete(owner); return; }
    try { const c = JSON.parse(e.content); MEALS_ADMIN_GROUP.set(owner, String(c.adminGroupId || '')); if (c.openedBy === 'member') MEALS_OPEN_MEMBER.add(owner); else MEALS_OPEN_MEMBER.delete(owner); } catch {}
  }
  else if (d.startsWith(CHECKINHELPER_D) && CHURCH_PUBS.has(e.pubkey)) {   // ONE SESSION'S check-in helpers — OWNER-ONLY, author IS the church
    // THE SAME SUFFIX RULE AS THE DOOR, not a looser one. This was a bare `d.slice(...)` with no bound and no
    // charset test until 2026-09-10, while accept() refused anything over 128 characters or outside
    // [A-Za-z0-9._:-] — so a session id containing `..`, and a 300-character one, were refused on the websocket
    // and installed through /import and peer replication. See checkinHelperSid, which is now the one parser.
    const sid = checkinHelperSid(d);
    if (!sid) return;
    const ts = e.created_at || 0;
    let byS = CHECKIN_HELPERS.get(e.pubkey);
    if (!byS) { byS = new Map(); CHECKIN_HELPERS.set(e.pubkey, byS); }
    const held = byS.get(sid);
    // A REVOCATION. The church stood the session down early, or staffed it differently. An older tombstone
    // replayed on a rehydrate must not undo a grant published after it, so it carries the same newest-wins
    // guard as the grant itself.
    if (removed) { if (!(held && held.ts > ts)) byS.delete(sid); return; }
    // ENFORCED HERE AS WELL AS IN accept(), for the reason the NEED_D ingest states above: a document already
    // on disk replays through note() on every boot with accept() nowhere in the path. If the cap and the shape
    // were only checked at the door, an unbounded grant written by an older or modified console — or one that
    // arrived from a peer sync — would be reinstated as a standing key on the next restart, and this relay
    // restarts itself. readHelperGrant is the ONE parser: same rules, same window cap, both paths.
    const g = readHelperGrant(e.content);
    // FAILS CLOSED. A grant we cannot vouch for installs nothing — never an unbounded one, and never one
    // whose d-tag and content disagree about which session it is for (that mismatch is how a grant for a
    // quiet Tuesday session would open the Sunday register).
    if (!g || g.session !== sid) { if (!(held && held.ts > ts)) byS.delete(sid); return; }
    // NEWEST WINS, BY TIMESTAMP — and by nothing else. Same shape as ROTA_VIS's guard, and it now IS that
    // shape: this read `held.rev > g.rev || (held.rev === g.rev && held.ts > ts)` until 2026-09-09, and the
    // `rev` half is gone because it could not do the job it was added for and did harm in the one case where
    // it fired. Both halves measured that day rather than reasoned about:
    //
    //   • THE JOB IT WAS ADDED FOR — "a church may republish a corrected grant inside the same second" — is
    //     not reachable from here. event-store.mjs tie-breaks a same-second addressable replacement by LOWEST
    //     EVENT ID and returns 'have-newer', and every caller runs note() only when put() said 'stored'. The
    //     correction is dropped a layer below this line, so `rev` is never compared. Over 200 pairs of real
    //     signed events: 90 rejected. A coin-flip on two sha256 ids.
    //
    //   • WHERE IT DID FIRE — a grant with a NEWER created_at and a LOWER rev — it made this map disagree with
    //     the corpus underneath it. Against a live relay: the church removed a helper, the stale grant came
    //     back, this guard correctly refused it, put() had already stored it, AND THE NEXT RESTART PUT THAT
    //     HELPER BACK ON THE CHILDREN'S REGISTER. This relay restarts itself, so that was a scheduled
    //     reversal of a safeguarding decision, not a corner case.
    //
    // AND created_at IS THE SURVIVING RULE. IT IS NOT THE RIGHT ONE — corrected 2026-09-09, because what stood
    // here until then was measured false and a false claim in the permanent record is worse than the bug it
    // hides.
    //
    // WHAT IT SAID: "this document is OWNER-ONLY: the only key that can produce a grant bearing a later
    // timestamp is the church's own, so a later timestamp IS the church speaking more recently."
    //
    // WHY THAT IS FALSE: scripts/event-store.mjs:149 accepts a created_at up to +900 SECONDS ahead of this
    // relay's own clock. A church device running fast pins the record with a timestamp up to fifteen minutes
    // in the future, and every honest correction the SAME CHURCH signs inside that window carries a lower
    // timestamp and is refused as stale. Both events are the church's; it is the clocks that disagree. So an
    // honest revocation can be refused for up to fifteen minutes by the church's own fast device.
    //
    // WHY IT STANDS ANYWAY: the owner judged mid-session revocation unlikely in practice and chose not to
    // spend on it (2026-09-09). The window is bounded at 900s, it needs the church's own device to be fast,
    // and the 2026-09-09 restructure narrows what a stale grant can do at all — an envelope admits nobody
    // without a live PERMISSION, and a permission is a DIFFERENT document, so revoking a person's clearance is
    // not exposed to this race even when a re-issued envelope is. That is a mitigation. It is not a fix, and
    // nobody should read this paragraph as one.
    //
    // WHAT created_at DOES HANDLE, correctly: a stale copy replayed by a rehydrate or arriving from a peer
    // sync carries its original created_at inside the signature and cannot be handed a fresher one. That is
    // the case the guard was really for, and put() already refuses it on its own. `rev` was this relay
    // second-guessing the church's signed timestamp and then forgetting it had — a different and worse failure
    // than the bounded one described above.
    //
    // KEPT, THOUGH put() MAKES IT UNREACHABLE TODAY, and said plainly rather than implied: put() only ever
    // hands note() the newer of two versions, so this comparison should never be the thing that decides. It
    // mirrors put()'s rule so that the map cannot drift from the corpus if that path ever changes. It is a
    // backstop; it is not the protection. The protection is put(), and it survives a restart because the loser
    // is never written down.
    if (held && held.ts > ts) return;
    byS.set(sid, { from: g.from, until: g.until, lifetime: g.lifetime, pubs: new Set(g.pubs), ts });
  }
  else if (d.startsWith(CHECKINPERM_D)) {   // A PERSON IS CLEARED — the church, or a steward it ticked for safeguarding
    // THE SIBLING OF THE BRANCH ABOVE, and deliberately shaped the same way: keyed by the AUTHOR (never a
    // ['church'] tag), newest-wins by created_at alone, a tombstone that cannot be undone by an older replay,
    // and the SAME PARSER the write gate uses so a document cannot mean one thing at the door and another on
    // disk. Enforced here as well as in accept() for the reason NEED_D and CHECKINHELPER_D both state: a
    // document already on disk replays through note() on every boot with accept() nowhere in the path, and
    // this relay restarts itself.
    //
    // THAT SENTENCE WAS HALF TRUE UNTIL 2026-09-10, and is corrected rather than left standing (rule 4). The
    // WINDOW half held on both doors — both really do call readCheckinPermission, and every lifetime and cap
    // was verified against both. The D-TAG half did not: this line read
    //     String(d.slice(CHECKINPERM_D.length) || '').toLowerCase()
    // while accept() pinned the RAW suffix to lowercase 64-hex. `checkinperm:<UPPERCASE-HEX>` was therefore
    // refused on the websocket and INSTALLED here — the lowercase() folded it onto the very map entry the door
    // had refused to write. Measured on a fresh relay: served the session key, accepted register writes, and
    // survived a restart, while the person it named could not read their own clearance (canRead pins the
    // lowercase form) and the console's lowercase tombstone could never remove it. checkinPermWho is now the
    // one parser for the suffix, exactly as readCheckinPermission is for the body.
    const who = checkinPermWho(d);
    if (!who) return;
    const ts = e.created_at || 0;
    // ── WHOSE CLEARANCE IS THIS, AND WHO IS ALLOWED TO HAVE SAID SO — RED TEAM F3/F4, 2026-09-10 ──────────
    //
    // A CLEARANCE AND A WITHDRAWAL RESOLVE THIS DIFFERENTLY, and that asymmetry is the fix. The full model is
    // written on checkinPermitted(); the half that lives here is: **a withdrawal already admitted by a door is
    // a fact, and this ingest does not re-litigate the authority behind it.**
    //
    // WHAT THE OLD GUARD DID. The branch condition was `d.startsWith(CHECKINPERM_D) && checkinPermGrantor(e)`,
    // so a steward's tombstone was DROPPED HERE the moment that steward stopped holding safeguarding — and
    // hydrateMaps() wipes and replays, so the church's older clearance was the only version left and the
    // withdrawn person was CLEARED AGAIN. Measured across a restart on one database: 0 → de-cap → 0 →
    // restart → 1, session key served, register served, writes accepted. Taking a capability away RE-GRANTED
    // every clearance that lead had ever withdrawn. That is the defect; this line is where it lived.
    //
    // WHAT IT WOULD COST TO KEEP ASKING is not symmetric with what it buys. Honouring a withdrawal whose
    // author has since been re-scoped can only ever REFUSE somebody — an unstaffed desk, visible, fixed by
    // re-clearing them. Dropping one puts a withdrawn volunteer back on the children's register, silently, on
    // a schedule this relay sets for itself.
    //
    // ⚠ WHAT THIS DOES AND DOES NOT CLOSE, stated exactly rather than as "both doors agree", because the
    // author test on a tombstone now lives at ONE door and it is worth being precise about which:
    //
    //   • THE WEBSOCKET IS CLOSED. accept()'s CHECKINPERM_D branch requires checkinPermGrantor(e), so an
    //     ordinary member, a Finance-only steward, an unscoped steward and a co-tenant's steward are all
    //     refused, and nothing they sign ever reaches this disk. That is the untrusted path and it is the
    //     path that matters. Asserted by name in checkin-clearance-authorisation.test.mjs.
    //   • /import AND PEER SYNC ARE NOT GATED ON THE AUTHOR, deliberately. A map-consulting gate at those
    //     three sites would refuse a steward-authored document for want of a hydrate — STEWARDS_BY is EMPTY
    //     while a fresh restore's loop runs, and it fills PART WAY THROUGH, so the same archive would keep or
    //     lose a withdrawal depending on the order of lines in a file. For a clearance that is recoverable
    //     (hydrateMaps() runs at the foot of /import and re-derives it); FOR A WITHDRAWAL IT IS NOT — the
    //     document would never reach disk and the withdrawal would be gone. Losing a safeguarding withdrawal
    //     on a restore is worse than anything the gate would buy, and it is the same trap
    //     checkinSessionOkOnIngest's own comment records: an accept() pass was added to /import on 2026-08-20
    //     and reverted the same day because it deleted a church's entire finance journal.
    //   • SO THE REMAINING SURFACE IS: the operator's own archive, or a relay this church has authorised as a
    //     peer, carrying a `checkinperm:` tombstone signed by somebody with no authority. Neither can be
    //     reached by a member — a conformant relay's accept() refuses to store one in the first place, and
    //     before 2026-09-10 accept() was narrower still (church key only), so no legacy corpus holds one.
    //     What it could do is REFUSE a cleared volunteer. It cannot clear anybody. That is the direction this
    //     whole model fails in on purpose.
    //
    // What IS gated at all four sites is checkinPermFutureOk (F5) — because that rule is about what may sit
    // on disk rather than about who said it, it consults no map, and it never refuses a withdrawal.
    //
    // KEYED BY THE CHURCH, NOT BY THE AUTHOR — changed 2026-09-10 with the mint widening, and it is the line
    // that makes the widening safe. It was `CHECKIN_PERMITS.get(e.pubkey)`, which was right while the church
    // key was the only possible author: a co-tenant's document then landed under THEIR key and could not
    // touch our map. Now a steward may author one, and a clearance filed under the steward's own pubkey
    // would be a clearance no lookup ever finds — checkinPermitted() asks CHECKIN_PERMITS.get(cp).
    //
    // AND THE CHURCH IS RESOLVED STRUCTURALLY FOR BOTH KINDS — the author IS a configured church, or its
    // ['church'] tag names one. That is a question no capability change can alter, which is the property F3
    // needed; and note() no longer asks an authority question at all. It is a MAP-KEEPER: it records that
    // this author said this at this timestamp, and checkinPermitted() decides whose word to take.
    //
    // WHY THE CLEARANCE MOVED TOO, and it was not for symmetry. Keeping checkinPermGrantor() here made the
    // use-time test a ONE-WAY DOOR: de-cap a lead, restart, and the rehydrate DROPPED her clearances out of
    // the map altogether, so re-ticking her for safeguarding brought none of them back — nothing replays a
    // stored document except another hydrateMaps(). Measured: 0/0/false after a re-cap that should have
    // restored everything. A church that re-scopes a steward by mistake would have had to restart its relay
    // to undo it. Installing the version and judging its author at use time makes de-capping exactly as
    // reversible as it looks on the console.
    //
    // IT WIDENS NOTHING, and here is the whole argument. Three authors could reach this line:
    //   • THE CHURCH ITSELF — owner is its own pubkey, as before.
    //   • A CO-TENANT CHURCH KEY tagging its document to us — CHURCH_PUBS.has(e.pubkey) resolves it to THEIR
    //     pubkey, so it lands in their map and clears nobody here. That is the AUDIT-2026-07-24 CRITICAL-2
    //     shape and it is asserted by name in checkin-permission-mint-widening.test.mjs.
    //   • ANYBODY ELSE whose ['church'] tag names us — a member, a Finance-only steward, an unscoped steward,
    //     a co-tenant's steward. They get a slot in our map and checkinPermAuthorLive() refuses to read a
    //     CLEARANCE out of it, every time it is asked, so the enforcement is unchanged. And none of them can
    //     reach this line at all over the websocket: accept()'s CHECKINPERM_D branch still requires
    //     checkinPermGrantor(e), which is where an authority test belongs — at the moment a document is
    //     written, when the question has a true answer.
    // A withdrawal from such an author would count, because a withdrawal is never re-litigated; see the
    // paragraph above on exactly what that does and does not close.
    const owner = CHURCH_PUBS.has(e.pubkey) ? e.pubkey : namedChurch(e);
    if (!owner) return;
    let byP = CHECKIN_PERMITS.get(owner);
    if (!byP) { byP = new Map(); CHECKIN_PERMITS.set(owner, byP); }
    // ONE SLOT PER AUTHOR, not one per person — RED TEAM F5, 2026-09-10.
    //
    // This map used to hold a single entry per person and compare `held.ts` ACROSS AUTHORS, which is a
    // comparison the store cannot backstop: two authors are two addressable slots, so put() never sees the
    // pair and never returns 'have-newer'. A withdrawal was therefore DROPPED whenever a differently-authored
    // version carried a later stamp. Measured: a steward's +899s clearance accepted, the church's honest
    // withdrawal accepted at the door and silently not enforced, the steward's own withdrawal refused by the
    // store — NEITHER AUTHOR ABLE TO WITHDRAW, for up to fifteen minutes, with nothing retrying.
    //
    // Per-author slots make each comparison one the store agrees with, and checkinPermitted() folds the slots
    // into an answer with no ordering in it at all.
    let vers = byP.get(who);
    if (!vers) { vers = new Map(); byP.set(who, vers); }
    const held = vers.get(e.pubkey);
    // A WITHDRAWAL IS REMEMBERED, NOT CONSUMED — and this is the other half of the widening, for a reason
    // that is not obvious and is not cosmetic.
    //
    // While the church key was the only author, `byP.delete(who)` was safe: a document and its tombstone
    // share one addressable slot (kind, pubkey, d-tag), so the store REPLACES the grant with the tombstone
    // and put() only ever hands note() the newer of the two. There was nothing left to resurrect.
    //
    // TWO AUTHORS BREAKS THAT INVARIANT. The church's grant and a steward's tombstone are two different
    // addresses, so both live in the corpus for ever, and every device has to re-derive the answer from
    // whatever order they arrive in. Delete-on-tombstone is order-dependent: tombstone first (t2), then the
    // church's older grant (t1) replayed by a peer sync or a boot rehydrate, and `held` is undefined, so the
    // WITHDRAWN CLEARANCE IS REINSTALLED. syncChurchFromPeer runs every 5-7 minutes, and this relay restarts
    // itself, so that is a scheduled reversal of a safeguarding decision rather than a corner.
    //
    // So the withdrawal is kept AS a version, at its own timestamp, and the comparison below refuses to
    // re-admit anything at or older than it. Same shape as _forgetById's `tombs` in the client's document
    // store, and as subscribeCheckinSessionKeys reporting a stand-down as a ROW rather than an absence —
    // both for this exact reason. checkinPermitted() reads `revoked` and refuses.
    //
    // ⚠ THE COMPARISON IS NOW WITHIN ONE AUTHOR'S OWN SLOT, and that is what PRESERVES this property rather
    // than weakening it. `held` is this author's own held version, so a tombstone arriving before its grant
    // still wins the slot exactly as it did before — the grant is the older copy of the same slot and is
    // refused by the same `held.ts > ts`. What changed is only that a DIFFERENT author's stamp can no longer
    // decide the slot, which is F5.
    //
    // The cost is one small entry per (person, author) ever cleared and then withdrawn, per church, cleared on
    // every hydrateMaps(). It is bounded by the size of a congregation times its safeguarding leads.
    if (removed) { if (!(held && held.ts > ts)) vers.set(e.pubkey, { revoked: true, ts }); return; }
    const pm = readCheckinPermission(e.content);
    // FAILS CLOSED, and refuses a d-tag that disagrees with the body: a permission filed under one member's
    // pubkey that names another inside would clear the wrong person, and the d-tag is what every lookup uses.
    // Recorded as a withdrawal rather than a deletion for the same order-independence reason: a newer
    // unreadable copy must not be undone by an older readable one arriving afterwards.
    if (!pm || pm.person !== who) { if (!(held && held.ts > ts)) vers.set(e.pubkey, { revoked: true, ts }); return; }
    if (held && held.ts > ts) return;
    vers.set(e.pubkey, { from: pm.from, until: pm.until, lifetime: pm.lifetime, source: pm.source, ts });
  }
  else if (d === ROTA_SETTINGS_D) {   // who may FETCH the rota — only the church key (or one of its stewards) sets it
    const owner = CHURCH_PUBS.has(e.pubkey) ? e.pubkey : (stewardCan(e.pubkey, cp = namedChurch(e), 'any') ? cp : '');
    if (!owner) return;
    const ts = e.created_at || 0, held = ROTA_VIS.get(owner);
    if (held && held.ts > ts) return;                  // an older copy must never overwrite a newer decision
    if (removed) { ROTA_VIS.delete(owner); return; }
    // UNKNOWN VALUES FALL BACK TO 'church', THE OPEN SETTING — deliberately. This gate can hide a church's
    // rota from its own congregation, so a typo or a future value this relay has never heard of must not
    // silently lock people out of a screen that worked yesterday. The narrow settings are named explicitly;
    // everything else is the status quo ante.
    try {
      const v = String((JSON.parse(e.content) || {}).visibility || '');
      if (v === 'team' || v === 'stewards') ROTA_VIS.set(owner, { v, ts }); else ROTA_VIS.set(owner, { v: 'church', ts });
    } catch { ROTA_VIS.set(owner, { v: 'church', ts }); }
  }
  else if (d.startsWith(NEED_D)) {   // a care need (already passed accept(): church/steward/care-admin/allowed-member) — record its recipient for careskip gating
    const id = d.slice(NEED_D.length);
    // AUDIT-2026-07-30 S2: enforced HERE as well as in accept(), for the same reason ROSTER_D is — a forgery
    // already on disk must not win on rehydrate, when accept() is not in the path at all.
    { if (!idOwnerOk(CARE_CHURCH.get(id), e, id)) return; }
    if (removed) { CARE_RECIPIENT.delete(id); CARE_SKIPHASH.delete(id); CARE_CHURCH.delete(id); return; }
    { const owner = namedChurch(e) || (CHURCH_PUBS.has(e.pubkey) ? e.pubkey : ''); if (owner) CARE_CHURCH.set(id, owner); }
    // Opaque skip-token hashes in clear TAGS. v3 = one PER DAY: ['skiphash', <iso>, <hash>]; v2 = a single
    // whole-need ['skiphash', <hash>] (kept so a need published before the redesign still skips); v1 carried
    // the recipient pubkey in cleartext content (CARE_RECIPIENT, below).
    const perDay = new Map(); let legacy = '';
    for (const t of (e.tags || [])) {
      if (t[0] !== 'skiphash') continue;
      if (t.length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(t[1] || '') && /^[0-9a-f]{64}$/i.test(t[2] || '')) perDay.set(t[1], t[2].toLowerCase());
      else if (/^[0-9a-f]{64}$/i.test(t[1] || '')) legacy = t[1].toLowerCase();
    }
    if (perDay.size || legacy) CARE_SKIPHASH.set(id, { perDay, legacy }); else CARE_SKIPHASH.delete(id);
    try { const r = toHexPub((JSON.parse(e.content) || {}).recipient || ''); if (r) CARE_RECIPIENT.set(id, r); else CARE_RECIPIENT.delete(id); } catch {}
  }
  else if (d.startsWith(EVENT_D)) {   // a calendar event, or the tombstone that cancels one
    // Record only WHERE it lands and WHO put it there — the church, the group (if any) and the author. Never
    // the title, the date or the place: this map exists to address a notification, and the notification is
    // deliberately allowed to say none of those things (see maybePushCancel). The content is sealed under the
    // church name key anyway, so the relay could not read them if it wanted to.
    const eid = d.slice(EVENT_D.length); if (!eid) return;
    // A CANCELLED EVENT LEAVES THE PUBLIC FEED AT ONCE, from the tombstone itself. The console tombstones
    // the pubevent: copy too, but only while an owner console is open (the mirror runs there) — a delegate's
    // delete, or a console closed before its reconciler fired, left the event on the church's website until
    // the owner next opened the console (audit of a8d69f8, finding 3).
    //
    // WHOSE TOMBSTONE COUNTS: the church key's own, or a steward the church trusts with CONTENT — the same
    // predicate the console's _consoleChurchVoice applies before it withdraws the church's copy, so the relay
    // and the console never disagree about a cancel. NEVER the ['t', group] tag, and never the ['church'] tag
    // on its own. The first version keyed this on the self-declared tag alone, and accept() admits an event:
    // tombstone from the leader of ANY group (or, under eventPolicy 'everyone', any member of it) on the
    // strength of a group tag with no check that the id belongs to that group — so the youth leader took the
    // harvest supper off the church's website, silently, persistently (the forged tombstone is newer than the
    // copy, so a restart replays it), and the owner console never repaired it because the church's copy was
    // still on disk with an unchanged body. Measured by the audit of 02b6cf3 (F1, rows B–E). The comment
    // that stood here — "the next reconcile puts a wrongly removed one back" — was false.
    //
    // stewardCan reads STEWARDS_BY, a hydrated map. That is safe HERE because note() runs for an EVENT_D
    // tombstone only at the websocket door (live map), in hydrateMaps() (which loads the steward roster in
    // its first pass, before this replays) and in the post-/import hydrate — /import's own loop never calls
    // note(). Proved on a fresh relay by only-the-church-or-its-content-steward-takes-an-event-off-the-
    // website.test.mjs. On a cursor pull from a peer the roster may arrive after the tombstone, in which case
    // a delegate's cancel is missed until the next boot — the same residue every stewardCan rule in this
    // function carries. A group leader's cancel of a group event a steward put on the feed is not honoured
    // here at all; the next owner console reconciles it (rare by construction: group events are off the feed
    // unless a steward ticks them on).
    if (removed) {
      const pubOwner = namedChurch(e) || (CHURCH_PUBS.has(e.pubkey) ? e.pubkey : '');
      if (pubOwner && (e.pubkey === pubOwner || stewardCan(e.pubkey, pubOwner, 'content'))) {
        const pm = PUBEVENTS.get(pubOwner); if (pm) { pm.delete(eid); if (!pm.size) PUBEVENTS.delete(pubOwner); }
      }
    }
    const gid = eventGroup(e);
    const owner = namedChurch(e) || (CHURCH_PUBS.has(e.pubkey) ? e.pubkey : (gid && GROUP_CHURCH.get(gid)) || '');
    if (!owner || !CHURCH_PUBS.has(owner)) return;   // not attributable to a church we carry — record nothing
    if (removed) { EVENT_AUDIENCE.delete(eid); return; }   // cancelled: forget it, which is also what makes the notice fire once
    EVENT_AUDIENCE.set(eid, { cp: owner, gid, by: e.pubkey });
  }
}
// the group id an event-doc is scoped to (its non-NET 't' tag), or '' for a whole-church event
const eventGroup = (e) => { const t = (e.tags || []).find(t => t[0] === 't' && t[1] !== NET); return t ? t[1] : ''; };
let _lastRefusalDocCap = false;
let _lastRefusalTooBig = false;   // set when accept() refused a finance/attachment: body over FIN_ATTACHMENT_MAX
// N5a: WRITE gate for the network's OWN documents (netann / netevent / netkey). Network-authored only -- the church-authored hop-2
// envelope (netkeyc:) has its own lines in accept(). A key that is a CHURCH here is refused outright (a church speaks as a church,
// through the church paths). This grants a network key NOTHING on any church's documents: it is the only 30078 door a network key
// has that a stranger does not, and it opens onto documents nobody but the network ever authors.
//
// The relay cannot prove a string IS ciphertext, so the floor is structural: ONLY the sealed shape {e:<base64>} (plus an optional
// numeric v); NO other top-level field (text/title/body would be cleartext a hostile or modified client could slip in); no tag but
// d / t=trinityone / deleted; an id of bounded charset and length; a size cap; a per-network document cap. A tombstone (empty
// content, ['deleted']) is always allowed for an id that is valid -- a network must be able to retract.
const _B64 = /^[A-Za-z0-9+/=_-]+$/;
// The NIP-44 v2 envelope fingerprint (from c73123db): version byte 0x02 || nonce(32) || padded ciphertext(>=34) || mac(32). MEASURED in
// October on 3,033 real nostr-tools nip44 encrypt() outputs: decoded length never below 99 bytes, first byte always 0x02. The floor is
// 97 (two bytes of margin). The relay holds no key, so this RAISES THE BAR -- it refuses base64-wrapped plaintext -- it does not prove
// the bytes are ciphertext. Used by netDocWriteOk's netann/netevent `e` only (the feed half of c73123db did not come across).
// WHAT IT DOES NOT BUY (port audit 2026-11-19): base64-wrapped plaintext that happens to start with byte 0x02 and is at least 97 bytes
// long PASSES. It stops a careless or naive cleartext post, not a deliberate one -- and the only key that can write here is the network
// itself, which could just as well publish its own words anywhere else. It raises the bar; it is not a proof.
const NIP44_MIN_BYTES = 97;
function isNip44Envelope(b64) {
  if (typeof b64 !== 'string' || !_B64.test(b64)) return false;
  const raw = Buffer.from(b64.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return raw.length >= NIP44_MIN_BYTES && raw[0] === 0x02;
}
function netDocWriteOk(e, d) {
  if (!NETWORKS.has(e.pubkey) || CHURCH_PUBS.has(e.pubkey)) return false;
  const pfx = d.startsWith(NETANN_D) ? NETANN_D : d.startsWith(NETEVENT_D) ? NETEVENT_D : d.startsWith(NETKEY_D) ? NETKEY_D : '';
  if (!pfx) return false;
  const id = d.slice(pfx.length), isKey = pfx === NETKEY_D;
  if (isKey ? id !== e.pubkey : !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return false;
  // EVERY TAG IS EXACTLY [name, value], EACH NAME AT MOST ONCE, AND ALL OF THEM SMALL (port audit 2026-11-19). Checking only t[0]/t[1]
  // let ['t','trinityone','<30 KB of text>'] through: cleartext riding past the sealed-only rule, and past the 16 KB cap. The shipped
  // client (October N5b) writes ['d', d], ['t', NET] and, on a retraction, ['deleted', '1'] -- exactly that and nothing more.
  const seen = new Set(); let tagBytes = 0;
  for (const t of (e.tags || [])) {
    if (!Array.isArray(t) || t.length !== 2 || typeof t[0] !== 'string' || typeof t[1] !== 'string') return false;
    if (seen.has(t[0])) return false; seen.add(t[0]);
    tagBytes += Buffer.byteLength(t[0]) + Buffer.byteLength(t[1]);
    if (t[0] === 'd') { if (t[1] !== d) return false; }
    else if (t[0] === 't') { if (t[1] !== NET) return false; }
    else if (t[0] === 'deleted') { if (t[1] !== '1') return false; }
    else return false;
  }
  if (tagBytes > NETDOC_TAGS_MAX_BYTES) return false;   // DEFENCE IN DEPTH, UNREACHABLE TODAY: the checks above already pin every value (d === the bounded d-tag, t === NET, deleted === '1', each
  //   name once), so no accepted tag set comes near 256 bytes. Sabotage-confirmed 2026-11-19: removing this line fails no test, and no test can reach it.
  const hasDel = (e.tags || []).some(t => t[0] === 'deleted'), content = typeof e.content === 'string' ? e.content : '';
  const tomb = hasDel || !content;
  if (tomb) { if (content) return false; }   // a "tombstone" carrying content would be a way round the shape check
  else {
    if (Buffer.byteLength(content) > (isKey ? NETKEY_MAX_BYTES : NETCONTENT_MAX_BYTES)) return false;
    let o; try { o = JSON.parse(content); } catch { return false; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    if (isKey) {
      for (const f of Object.keys(o)) if (f !== 'v' && f !== 'rev' && f !== 'keys') return false;
      if ('v' in o && !Number.isFinite(o.v)) return false;
      if ('rev' in o && !Number.isFinite(o.rev)) return false;
      const ks = o.keys; if (!ks || typeof ks !== 'object' || Array.isArray(ks)) return false;
      const names = Object.keys(ks); if (names.length > NETKEY_MAX_RECIPIENTS) return false;
      for (const n of names) if (!/^[0-9a-f]{64}$/.test(n) || typeof ks[n] !== 'string' || !ks[n] || !_B64.test(ks[n])) return false;
    } else {
      for (const f of Object.keys(o)) if (f !== 'v' && f !== 'e') return false;   // REJECT any plaintext field
      if ('v' in o && !Number.isFinite(o.v)) return false;
      if (typeof o.e !== 'string' || !o.e || !_B64.test(o.e) || !isNip44Envelope(o.e)) return false;   // sealed-SHAPED: a NIP-44 v2 fingerprint, so a sentence or ordinary base64-wrapped text is refused (not a proof: see isNip44Envelope)
    }
  }
  if (!isKey && !store.hasDoc(e.pubkey, d) && store.countDocsByAuthor(e.pubkey, [NETANN_D, NETEVENT_D]) >= NETCONTENT_CAP) { _lastRefusalDocCap = true; return false; }
  return true;
}
// `authed` = the NIP-42-proven pubkey of the CONNECTION the event arrived on (ws._auth), or null. Only the kind-1059
// gate reads it (a gift wrap's author is a random one-time key, so e.pubkey says nothing about who sent it).
// Callers (rule 2): exactly ONE — the websocket EVENT handler. /import and relay sync call store.put() directly.
function accept(e, authed = null) {
  _lastRefusalDocCap = false;
  _lastRefusalTooBig = false;
  // EPHEMERAL IDENTITY-TRANSFER (browser sign-in by QR). Kind 20078 d=trinityone/xfer is a sealed, throwaway-keyed
  // hand-off between a phone and a browser that has no identity yet, so it cannot be a member and must be let through
  // from anyone. It is NEVER stored and NEVER read-gated: the EVENT handler delivers it live to a matching subscriber
  // and returns before store.put(). Held to those two d-tags and a small body so the door cannot carry anything else.
  if (e.kind === 20078) {
    const d = (e.tags || []).find(t => t[0] === 'd');
    return !!(d && (d[1] === 'trinityone/xfer' || d[1] === 'trinityone/xfer-confirm') && String(e.content || '').length <= 8192);
  }
  // AN UNCONFIGURED BOX HOLDS NOBODY'S DATA, SO IT ACCEPTS NOBODY'S.
  //
  // This used to `return true` — a relay with no churches took every write from anyone. Defensible while a
  // stranger's box was unreachable anyway; not since admission became "does it prove it runs our software",
  // because a freshly installed relay is exactly such a box, and an address pointed at one would be handed a
  // congregation's corpus by a client with no way to know better.
  //
  // FIRST REGISTRATION IS UNAFFECTED, checked rather than assumed: a church registers over HTTP at /config,
  // which never reaches accept(), and CHURCH_PUBS loads from church.json and the environment at startup, not
  // from replayed events. A fresh box still takes the named, church-key-signed, URL-bound self-registration
  // the Suite and the phone both use — it just will not take a CORPUS until it knows whose it is.
  //
  // OPERATOR-FACING CHANGE WORTH NAMING: a relay restored WITHOUT its church.json now refuses every write
  // instead of silently accepting the world. Loud beats wrong, but it is a different symptom.
  if (!CHURCH_PUBS.size) return false;                           // unconfigured = holds nobody's data yet
  // a network a church belongs to may publish church-style content here (groups/events/plans/posts)
  // REVIEW-2026-07-20 B3: `NETWORKS.has(e.pubkey)` granted church-level WRITE authority for EVERY church on
  // the relay to any key ANY church had declared a network. Scoped: when the event names a church, that
  // church must be the one that declared the network. An event naming no church can still only act for
  // itself — every church-scoped rule below keys off the d-tag suffix, which is checked separately.
  const _netCp = namedChurch(e);
  // THE SEVENTH UNSCOPED WRITE RULE. `isLeader` used to be `CHURCH_PUBS.has(e.pubkey) || …` — relay-wide, so
  // it answered "is this key A church?" and never "is this key THIS church?". Six rules of exactly this shape
  // were scoped on 2026-07-30 (see the isMember notes below); this one was missed, one level up, and it sits
  // in front of the capability checks as `isLeader || stewardCan(…)`. Being any church on the box therefore
  // skipped the capability system entirely.
  //
  // Found by simulation, 2026-08-19, and not by reading: a steward scoped to Finance created a group, a
  // steward scoped to Care created a group, and a steward scoped to Groups & rotas switched the care module
  // on for the whole church. All three were registered churches, because their own console had registered
  // their own key under the name of the church they were helping (fixed in src/steward.src.js).
  //
  // The network half of this line has been scoped since that audit — note `networkOf(e.pubkey, _netCp)`.
  // Only the church half was global. So: no `isLeader` any more. Every authority site must name the church
  // it means, and a site that forgets is a ReferenceError at startup rather than a silent grant.
  // CHURCH_PUBS.has(cp) is not decoration: the old relay-wide check refused a church this relay has never
  // been told about, because such a key was never in CHURCH_PUBS at all. Scoping without it would have let an
  // unknown church write its own join policy — caught by the existing tests, which is what they are for.
  const leaderOf = (cp) => !!cp && CHURCH_PUBS.has(cp) && e.pubkey === cp;   // N1: a joined network key has NO church authority
  // The church this event is FOR, when it does not carry the church in its own d-tag: the tag if it names a
  // configured church, else the author when the author is itself a church writing its own documents.
  const ownCp = () => _netCp || (CHURCH_PUBS.has(e.pubkey) ? e.pubkey : '');
  // BREADTH, NEVER AUTHORITY. `isAnyChurch` answers "is this key known to this relay at all", which is what
  // the member-shaped gates below need (a church posting its own chat message is not an authority question).
  // It must never be used to decide whether someone may write another church's documents — that is exactly
  // the mistake above. Use leaderOf(cp).
  const isAnyChurch = CHURCH_PUBS.has(e.pubkey);
  // WALL (owner decision 2026-11-18, N1 -- "a joined network key has no write authority over a church's own content"): a key that is
  // ONLY a declared network is NOT a member here. `|| isNetwork` used to sit in this line (and in the ban exemption below), which
  // let a declared network key post church-tagged kind-1 lines / kind-7 reactions a stranger is refused. It reaches the two
  // human-admission doors (member: join, stewardreq:) through their own branches, which never asked isMember; a key that is
  // ALSO a real member (MEMBERS) keeps the ordinary member path. Same intent as October's _pureNet guard, without its netann half.
  const isMember = isAnyChurch || MEMBERS.has(e.pubkey);
  // ⚠ THE BAN BELONGS TO THE BANNING CHURCH, NOT TO THE BOX. This was `BLOCKED.has(e.pubkey)` — the merged
  // list — so one church's ban stopped its subject writing to EVERY church on this relay, including
  // congregations that had never heard of the dispute. Measured on a clean two-church relay, 2026-09-15:
  // a member of B, who had never touched A, was silenced in B by A's blocklist and restored when A cleared
  // it. Ask the church this event is actually FOR, resolved exactly as the scoped rules below resolve it.
  //
  // AN EVENT NO CHURCH OWNS IS NOT COVERED BY ANYBODY'S BAN, and that is the point rather than a gap: a ban
  // is a church removing someone from ITS rooms. The blanket refusal is not lost, it is relocated — the
  // church-scoped rules below (and `isMember`, whose set rebuildMembers() now builds per church) each refuse
  // in their own right, so a member banned by the only church they belong to still cannot write at all.
  //
  // ⚠ AND A CHAT MESSAGE BELONGS TO ITS GROUP'S CHURCH, WHICH owningChurch() CANNOT SEE. A kind-1 carries no
  // d-tag and no ['church'] tag — it names its room in a second ['t'] tag — so owningChurch() returns '' for
  // every chat message ever posted. The first version of this line stopped there, and the audit of this very
  // commit caught what that cost: a member their church had BANNED could still post into that church's
  // invite-only room and its serving-team room, because those two branches below answer from GROUP_MEMBERS
  // and ROSTER_PEOPLE — allowlists a ban does not rewrite — and the blanket refusal that used to catch them
  // had just been narrowed out of their way. MEASURED at 32d101d (refused) against this branch (accepted):
  // a banned member posting into the elders' room, one church, no co-tenant needed. Reads were still
  // refused, so the shape was "can write into a room they cannot read".
  const _gid = gidOf(e);
  const _banCp = owningChurch(e, dtag(e)) || (_gid ? (GROUP_CHURCH.get(_gid) || '') : '');
  if (_banCp && blockedBy(e.pubkey, _banCp) && !isAnyChurch) return false;
  const k = e.kind;
  if (k === 0) {                                                 // profiles (replaceable, per-pubkey)
    // …but a minor's photograph is refused whatever their membership, unless their church allows it. Placed
    // FIRST so it cannot be fallen through: the member rule below returns true unconditionally.
    // …and so is a photograph a steward has RESET, for a member of any age. Three separate rules, all three
    // ending at the same door: the church's children's switch, the church's members' switch, and this one
    // person's reset. Only the third of them can stop a suppressed ADULT re-publishing.
    if ((childPhotoBlocked(e.pubkey) || memberPhotoBlocked(e.pubkey) || photoSuppressed(e.pubkey)) && _profileHasPhoto(e.content)) return false;
    if (isMember) return true;                                   // members/leaders: always
    if (store.query({ kinds: [0], authors: [e.pubkey], limit: 1 }).length) return true;  // a stranger updating their own
    // SECURITY-AUDIT-2026-07-06 M6: reject in O(cap) once the stranger cap is reached, instead of scanning +
    // JSON-parsing the ENTIRE kind-0 table (limit 1e6) on every stranger profile write — a cheap-request →
    // expensive-work amplifier a spammer could drive with fresh keypairs. Bound the query to what's needed to
    // count the cap (members + up-to-cap strangers) and early-break, so the work never exceeds O(cap).
    let strangers = 0;
    for (const x of store.query({ kinds: [0], limit: NONMEMBER_KIND0_CAP + MEMBERS.size + 16 })) {
      if (CHURCH_PUBS.has(x.pubkey) || NETWORKS.has(x.pubkey) || MEMBERS.has(x.pubkey)) continue;
      if (++strangers >= NONMEMBER_KIND0_CAP) return false;
    }
    return true;
  }
  if (k === 30078) {
    const d = dtag(e);
    // N5a: the network's own documents. FIRST in this branch, so no later fall-through (an unknown-owner slot, the member catch-all)
    // can answer for them -- and so every other d-tag below is decided exactly as it was by the wall: a key that is only a declared
    // network is a stranger there (isMember has no network term). October's `_pureNet` refusal (and its c5406d72 member:/stewardreq:
    // exemption) is NOT ported: with the wall, a pure network key already reaches the stranger doors and nothing more, which is what
    // _pureNet + c5406d72 together were reconstructing.
    if (d.startsWith(NETANN_D) || d.startsWith(NETEVENT_D) || d.startsWith(NETKEY_D)) return netDocWriteOk(e, d);
    if (d.startsWith(NETKEYC_D)) {   // hop-2: the CHURCH re-seals the network ring under its own name ring. Church key only, for a network IT joined (a tombstone may outlive the join)
      const np = d.slice(NETKEYC_D.length);
      return CHURCH_PUBS.has(e.pubkey) && /^[0-9a-f]{64}$/.test(np) && (networkOf(np, e.pubkey) || (e.tags.some(t => t[0] === 'deleted') && !e.content));
    }
    // Steward authority is ADDITIVE (see STEWARD-ROSTER-DESIGN.md): isLeader (the church/network key) always
    // passes exactly as before; a rostered steward of the relevant church ALSO passes for DELEGATED ops.
    // OWNER-ONLY ops never consult the roster — so they stay church-key-only automatically.
    // THE BY-LINE UNDER A CHURCH NOTICE — d=voice:<churchpub>. Owner-only, exactly like the roster beneath it.
    //
    // This branch was MISSING when the feature shipped (2026-08-25). The registry declared write:'church' and
    // the member app already refuses a voice document not signed by the church key, so no forged name could
    // ever have been DISPLAYED. What the relay did instead was worse in a quieter way: with no rule of its
    // own the document fell to the member catch-all at the bottom of this block, and these documents are
    // ADDRESSABLE — a write to an existing d-tag REPLACES it. So any member of ANY church sharing this relay
    // could publish `voice:<some other church>` with a newer timestamp and delete that congregation's real
    // by-lines from the store. Every notice in that church would then show no signature at all, with nothing
    // on screen to explain it and nothing for a steward to look at. Silent, cross-tenant, and repeatable.
    //
    // Two things had to be true for this to go unnoticed, and both are now fixed: the branch was never
    // written, and doc-registry.test.mjs credited EVERY registry entry as gated by the relay rather than only
    // the ones the relay actually references. Adding the name to the registry was enough to satisfy the guard
    // whose whole purpose is to catch a type nobody gave a rule to.
    if (d.startsWith(VOICE_D)) return CHURCH_PUBS.has(e.pubkey) && d.slice(VOICE_D.length) === e.pubkey;
    if (d.startsWith(STEWARDS_D)) return CHURCH_PUBS.has(e.pubkey) && d.slice(STEWARDS_D.length) === e.pubkey;   // OWNER-ONLY: only the church key edits its own steward roster
    // THE CHURCH'S WEBSITE. Owner-only, like the two above, and for the same reason the voice: note gives: with
    // no rule these fall to the member catch-all at the foot of this block, where any member of any church on
    // the box could write `share:<some other church>` under their own key. The public route reads only the
    // church's own copy, so such a forgery would be inert there — but it would still be stored, and "inert as
    // long as the reader is careful" is not a rule. share: names its church in the d-tag; pubevent: is keyed
    // by (author, d), so a church can only ever write its own copies. Delegated stewards cannot write either
    // in phase 1: the Settings page is owner-only and the console mirrors only in owner mode.
    if (d.startsWith(SHARE_D)) return CHURCH_PUBS.has(e.pubkey) && d.slice(SHARE_D.length) === e.pubkey;
    if (d.startsWith(PUBEVENT_D)) return CHURCH_PUBS.has(e.pubkey);
    if (d.startsWith(PUBVERSE_D)) return CHURCH_PUBS.has(e.pubkey) && d.slice(PUBVERSE_D.length) === e.pubkey;   // owner-only and self-named, like share:
    // THE CHURCH'S RELAY-NETWORK MEMBERSHIP. Owner-only, like the roster: this document is the sole thing
    // that admits a self-hosted or third-party-hosted relay to a church's network, so the authority that
    // gatekeeps writes is the authority that decides it. Not delegated to stewards — nothing asked for that
    // and a delegated steward could otherwise widen where the whole corpus is published.
    //
    // These documents are keyed by (pubkey, kind, d), so a member writing this d-tag would only ever replace
    // their OWN copy and never the church's — the cross-tenant overwrite that hit trinityone/voice: is not
    // reachable here. This is a floor, not a patch: nothing but the church should be authoring it at all.
    if (d === RELAY_NET_D) return CHURCH_PUBS.has(e.pubkey);
    // …AND ITS SIBLING, THE TRUSTED-RELAYS LIST. Owner-only for the same reason, and CLAUDE.md rule 10 is
    // that reason: this is the document note() reads into TRUSTED_RELAYS / PEER_URLS, which is to say WHICH
    // OTHER BOXES this relay hands a church's whole corpus to. Widening who may write it is widening which
    // machines get the data, and a delegated steward is not the authority for that.
    //
    // IT HAD NO BRANCH AT ALL UNTIL 2026-09-22 and fell to the member catch-all, so it is the `voice:` shape
    // exactly: declared write:'church' in the registry, gated by nobody. Measured on a live two-church
    // relay at 6b6e66d — an ordinary member, and a steward of a CO-TENANT church, were both ACKed writing
    // `trinityone/relays`. This costs a delegated console NOTHING that ever worked: note()'s own ingest has
    // always been `d === RELAYS_D && CHURCH_PUBS.has(e.pubkey)`, so a steward-authored copy was stored and
    // never honoured, and the console reads it back with `authors:[<churchpub>]`, so it was never read
    // either. What changes is that syncEnable()/syncDisable() on a delegated console now FAIL LOUDLY —
    // both already throw when publish() returns falsy — instead of reporting "✓ Sync on" over a document
    // that decided nothing.
    if (d === RELAYS_D) return CHURCH_PUBS.has(e.pubkey);
    // …AND ITS TOMBSTONE SIBLING (plan A2). Owner-only for the same reason RELAYS_D is: this list is what prunes a
    // Removed box's key from every peer's sync trust, so widening who may write it is widening who may hand — or
    // withhold — the whole corpus. note() has no branch for it (the relay stores and serves it but never ingests
    // it); only consoles read it. A member/steward-authored copy is keyed by (author, kind, d) and could never
    // replace the church's, exactly like RELAYS_D, but it is refused here so none is stored at all.
    if (d === RELAYS_REMOVED_D) return CHURCH_PUBS.has(e.pubkey);
    // …AND THE COMMUNITY-RELAY PREFERENCES (plan B1). Owner-only for the same CLAUDE.md rule-10 reason as its two
    // siblings above: this document decides whether, and up to how many, OTHER PEOPLE'S boxes auto-hold the church's
    // whole corpus, so a delegated steward is not the authority for it. note() has no branch for it (the relay stores
    // and serves it but never ingests it); only consoles read it, over authors:[churchpub]. A member/steward-authored
    // copy is keyed by (author, kind, d) and could never replace the church's, exactly like RELAYS_D — refused here so
    // none is stored at all.
    if (d === RELAYPREFS_D) return CHURCH_PUBS.has(e.pubkey);
    if (d.startsWith(BLOCKED_D)) return leaderOf(d.slice(BLOCKED_D.length));   // OWNER-ONLY, and only your OWN blocklist                                                                // OWNER-ONLY: banning is not delegated to stewards
    if (d.startsWith(EVENT_D) || d.startsWith(PIN_D) || d.startsWith(HIDE_D)) {   // church/steward, or a group's empowered member, may post events / pin / hide
      // SECURITY-AUDIT-2026-07-06 M5: bind authority to the church that actually OWNS the referenced group,
      // not the one the author self-declares in its ['church'] tag. Otherwise a steward of church A could
      // pin/hide content in church B's group by naming A. GROUP_CHURCH is the group's true owner.
      const g = eventGroup(e); const owner = g && GROUP_CHURCH.get(g);
      if (owner) {
        // (`isNetwork`, since removed from accept(), was the relay-wide union — for an event carrying no church tag it asked "is this key a
        // network of ANY church here?", never "of THIS group's church". So a key that self-registered on a
        // community relay held event, pin and hide authority over every group on the box, and this line
        // returns BEFORE the safeguarding checks below it. Sibling of the leader check fixed on 2026-08-20;
        // the same mistake, one clause along. networkOf() is already scoped — use it.
        if (e.pubkey === owner || stewardCan(e.pubkey, owner, 'content')) return true;   // owner church or a steward of the owner (a network key has no authority here since N1)

        // ── SAFEGUARDING. Everything past this line is a MEMBER acting under delegated authority, and until
        // now this path asked only "do you have authority over the group?" — never "are you a child?" or "is
        // this a room children read?". The chat path has asked both since AUDIT-2026-07-30; events, pins and
        // hides never did. It was invisible while only stewards could write them. It stops being invisible the
        // moment a church opens event-creation to its members, which is what eventPolicy now allows.
        //
        // 1. A MINOR NEVER PUBLISHES an event, a pin or a hide — not even in a child-safe room. The chat rule
        //    refuses a child's MESSAGE in an adults-only room; these are stronger than a message. An event
        //    carries a time and a PLACE and lands on the calendar of everyone in the group; a pin puts words
        //    at the top of a room; a hide deletes someone else's. None is a child's to do unsupervised.
        if (minorOf(e.pubkey, owner)) return false;
        // 2. Into a CHILD-SAFE group — by definition one that children actually read — a delegated member must
        //    be on the church's CLEARED-ADULTS list (its DBS/vetting list, church-key-only and undelegatable).
        //    Without this, "Youth meetup, Saturday 2pm, my house" is publishable into a children's room by any
        //    member the church empowered for ordinary purposes. The church itself and its stewards passed
        //    above: this constrains who a church may DELEGATE that reach to, which is exactly what a vetting
        //    list is for.
        if (GROUP_CHILDSAFE.has(g) && !approvedIn(e.pubkey, owner)) return false;

        // ── the tier this church chose for this group ──
        const leaders = GROUP_LEADERS.get(g);
        const isLeaderHere = !!(leaders && leaders.has(e.pubkey) && grantorOk(GROUP_LEADER_BY.get(g)));   // grant voided if its granter was revoked
        // Pins and hides are MODERATION, not event creation: they stay on the leaders rule whatever the church
        // chose about events. Muddling them would mean turning event-creation down to 'stewards' silently
        // stripped a group's moderator of the ability to pin a notice or remove an abusive message.
        if (!d.startsWith(EVENT_D)) return isLeaderHere;

        const policy = GROUP_EVENTPOLICY.get(g) || 'leaders';   // absent = the historical behaviour
        if (policy === 'stewards') return false;                // the church has locked this group to its stewards
        if (isLeaderHere) return true;
        if (policy !== 'everyone') return false;
        // 'everyone': any member who may post in this group at all — asked of the group's OWNING church, so a
        // co-tenant church's member never qualifies (the scoping AUDIT-2026-07-30 S1 had to add for chat).
        if (BROADCAST.has(g)) return false;                     // a broadcast channel is the church's own voice by definition
        if (GROUP_VIS.get(g) === 'invite') { const mem = GROUP_MEMBERS.get(g); return !!(mem && mem.has(e.pubkey)); }
        return churchWriter(e.pubkey, owner);
      }
      return leaderOf(ownCp()) || stewardCan(e.pubkey, namedChurch(e), 'content');   // group unknown to this relay → no target to cross-bind against; fall back to the self-named gate
    }
    // <cp>-keyed membership admin: the church is named in the d-tag → delegate to a steward of THAT church
    for (const pfx of [JOINPOLICY_D, ADMITTED_D]) {
      if (d.startsWith(pfx)) { const cp2 = d.slice(pfx.length); return leaderOf(cp2) || stewardCan(e.pubkey, cp2, 'members'); }
    }
    // SAFEGUARDING lists (who's a child / cleared adult / guardian link) — OWNER-ONLY (church key), never a delegated steward
    for (const pfx of [MINORS_D, APPROVED_D, GUARDIANS_D]) {
      if (d.startsWith(pfx)) {
        if (!(CHURCH_PUBS.has(e.pubkey) && d.slice(pfx.length) === e.pubkey)) return false;
        // A CHILD MAY NOT BE ON THE CLEARED LIST. Refuse the write rather than store a contradiction.
        //
        // Rev. Miriam, first time doing safeguarding on her console: every row's button reads the same words,
        // "Clear for youth", with nothing naming the person. Her press landed on the wrong row and cleared
        // Ivy, aged six, whom she had marked as a child two minutes earlier — one tap, no confirmation, no
        // objection. Both documents then held Ivy.
        //
        // That contradiction was harmless only by accident: the kind-4 gate checks both directions, so a
        // cleared child still could not reach another child because the SENDER was a minor. The danger is the
        // CORRECTION. Unmark the child and the stale clearance is all that remains — measured, a six-year-old
        // then privately messaged another child. Fixing one mistake activated a worse one.
        //
        // So the two lists are never allowed to disagree in the first place. Enforced here, not in the
        // console, because a console can be old or modified and this boundary has to hold anyway.
        if (d.startsWith(APPROVED_D)) {
          const minors = MINORS_BY.get(e.pubkey);
          if (minors && minors.size) {
            let list = []; try { list = (JSON.parse(e.content || '{}').pubkeys) || []; } catch { return false; }
            for (const p of list) { const h = toHexPub(p); if (h && minors.has(h)) return false; }
          }
        }
        return true;
      }
    }
    // a church->parent guardian-link NOTICE (d=guardnotice:<parentpub>). OWNER-signed only, and this is the
    // WRITE rule. The READ rule is canRead()'s GUARDNOTICE_D branch: the parent it names, the church, and a
    // steward with the safeguarding job (2026-10-01 — until then it fell to the member rule and any
    // authenticated member was served it). Its content is also encrypted to the parent, so the gate is not the
    // only thing protecting it. Explicit rule = exempt from the per-member doc cap.
    if (d.startsWith(GUARDNOTICE_D)) return CHURCH_PUBS.has(e.pubkey);
    // SECURITY-AUDIT-2026-07-20 C1 (safeguarding, CRITICAL): a guardian-link REQUEST is d=guardreq:<childpub>,
    // and the steward console renders it as "<parentName> set up a child account for <childName> — Confirm to
    // link them". The console took the parent from a `parent` FIELD IN THE CONTENT, so ANY member could publish
    // a request naming SOMEONE ELSE as the child and THEMSELVES (or anyone) as the parent. One routine-looking
    // click made the attacker a guardian — and guardianLinked() is checked BEFORE the minor gate, so it bought
    // them DM access to a child without youth clearance. Naming an ADULT as the child silently marked that adult
    // a minor, cutting off their DMs. Belt and braces with the console fix (which now uses the signer): the
    // relay refuses any request whose content disagrees with its signer, so an un-updated console is safe too.
    // NOTE: deliberately a VALIDATION guard, not a grant — it falls through to the generic member rule below so
    // the per-member doc cap still applies (d=guardreq:<any pubkey> would otherwise be an unbounded spam vector).
    if (d.startsWith(GUARDREQ_D)) {
      const child = toHexPub(d.slice(GUARDREQ_D.length)) || '';
      if (!child || child === e.pubkey) return false;             // must name a child, and never yourself
      try {
        const c = JSON.parse(e.content || '{}');
        if (c.parent && (toHexPub(c.parent) || c.parent) !== e.pubkey) return false;   // claimed parent ≠ signer
        if (c.child && (toHexPub(c.child) || c.child) !== child) return false;         // content must match the d-tag
      } catch { return false; }
    }
    // the per-church CARE key envelope (d=carekey:<churchpub>) — church key or a current steward of it.
    // The care-need sealing that consumes this is deferred (see care/seal-needs-wip: the key lifecycle needs
    // rework before it is safe to ship). The namespace is reserved and gated NOW so no member can squat the
    // d-tag in the meantime, and CP_SUFFIXED_D already read-gates it to effective members.
    // THE CHURCH BOOKS' KEY — owner-only, deliberately. A steward with the finance capability may read and
    // write the books, but only the church key mints or rotates the envelope that hands that access out:
    // otherwise a treasurer could re-key the books to themselves and lock the church out of its own ledger.
    if (d.startsWith(FINANCEKEY_D)) { const cp = toHexPub(d.slice(FINANCEKEY_D.length)) || ''; return !!cp && CHURCH_PUBS.has(cp) && e.pubkey === cp; }
    // THE CHILDREN'S REGISTER KEY — owner-only for the same reason, and one more: whoever mints this envelope
    // decides who may read a child's pickup code. That is not a decision to delegate to a delegate.
    if (d.startsWith(CHECKINKEY_D)) { const cp = toHexPub(d.slice(CHECKINKEY_D.length)) || ''; return !!cp && CHURCH_PUBS.has(cp) && e.pubkey === cp; }
    // ONE SESSION'S CHECK-IN HELPERS — OWNER-ONLY, and this is the decision that most needed making.
    //
    // A safeguarding steward can already read the whole children's register, so letting them mint this would
    // seem to give away nothing. It gives away the thing they do not have today: the power to hand the register
    // to somebody else. That is an escalation, not a convenience, and it is the same sentence the CHECKINKEY_D
    // rule above turns on — "whoever mints this envelope decides who may read a child's pickup code. That is
    // not a decision to delegate to a delegate." Owner-only is also the only direction that can be relaxed
    // later: a church that finds this too strict loses one tap, and widening it is a one-line change with a
    // test. Narrowing it after churches depend on it is not.
    //
    // Nothing here trusts a ['church'] tag. The author must be a configured church, and note() keys the grant
    // by that author — so a co-tenant cannot author a grant for another congregation's session id.
    if (d.startsWith(CHECKINHELPER_D)) {
      if (!CHURCH_PUBS.has(e.pubkey)) return false;
      // THE SAME BOUND AND CHARSET AS THE INGEST, from the same function since 2026-09-10 — this rule is
      // unchanged, and checkinHelperSid is where it now lives so note() cannot be looser than it. The two
      // spellings a bare slice let through (a `..`, and 300 characters) were refused here and installed there.
      const sid = checkinHelperSid(d);
      if (!sid) return false;
      if ((e.tags || []).some(t => t[0] === 'deleted') || !e.content) return true;   // the church stands the session down
      const g = readHelperGrant(e.content);
      // REFUSED AT THE DOOR, not merely ignored at ingest. A grant with an unbounded window, a window that
      // closes before it opens, or a `source` this build has never heard of is a mistake the church needs to
      // SEE — a silently-dropped grant is an unstaffed creche with nothing to look at. readHelperGrant applies
      // the window cap and the declared-source test; isDeclaredSource is named again here only so this rule
      // states out loud what it depends on.
      return !!g && g.session === sid && isDeclaredSource(g.source);
    }
    // A PERSON IS CLEARED — THE CHURCH, OR A STEWARD IT TICKED FOR SAFEGUARDING. Widened 2026-09-10.
    //
    // ⚠ THIS IS AN ESCALATION AND IT WAS TAKEN DELIBERATELY. What stood here until today said it plainly and
    // is kept, because the reasoning is still true and only the decision changed:
    //
    //     "IT IS THE SHARPER CASE OF THE TWO. A safeguarding steward can already read the whole children's
    //      register; what they must not gain is the power to say who ELSE may. This document is now the ONLY
    //      thing that says that."
    //
    // An audit named exactly this as "the escalation that matters, since they can already read the register
    // but must not be able to hand it to a third party". THE OWNER HAS WEIGHED THAT AND CHOSEN CONVENIENCE:
    // in a real church the safeguarding lead is the person who knows who has a DBS certificate, and routing
    // every clearance through whoever holds the church key makes the lead's own job need somebody else's
    // console. This change WANTS ITS OWN AUDIT.
    //
    // FOUR THINGS IT DOES NOT WIDEN, each asserted by name in checkin-permission-mint-widening.test.mjs:
    //   • an ordinary member;
    //   • a steward ticked for Finance only — the August leak, in person;
    //   • an UNSCOPED steward, via stewardCanExplicitly rather than stewardCan: this capability is not part
    //     of "everything", and the console has said so since 2026-08-20;
    //   • a co-tenant church's steward, who is on their roster and not ours.
    //
    // AND THE ENVELOPE STAYS CHURCH-KEY-ONLY. CHECKINHELPER_D above is untouched, and not merely for
    // caution: the session key is NIP-44-wrapped to each recipient WITH THE CHURCH KEY, so a steward's
    // console physically cannot mint one the recipients could unwrap the way the readers expect. The comment
    // above once said widening the envelope would then be "a formality"; it is not, it is impossible without
    // the church key, which is why issuance stays where reference/FINDING-...-PER-PERSON says it is: the
    // console, acting as the church.
    //
    // Nothing trusts a ['church'] tag on its own — see checkinPermGrantor.
    if (d.startsWith(CHECKINPERM_D)) {
      const permCp = checkinPermGrantor(e);
      if (!permCp) return false;
      // ONE SPELLING OF THE D-TAG, AND ONLY ONE. `toHexPub` would have done here — it is what the sibling
      // key-envelope rules use — but it also ACCEPTS AN NPUB and converts it, and this d-tag is what every
      // lookup of a clearance keys on. Two spellings of the same suffix would be two addressable documents
      // writing one map entry: a name the relay gates under one form and a client publishes under another,
      // which is the shape scripts/doc-registry.test.mjs exists to prevent.
      //
      // A SECOND REFUSAL, NOT THE ONLY ONE, and said plainly rather than overclaimed. Measured by sabotage on
      // 2026-09-09: replacing this line with `toHexPub(who)` changed no test result, because readCheckinPermission
      // already requires `person` to be 64-hex and the comparison below requires it to equal this suffix — so an
      // npub-spelled d-tag is refused either way. This line is belt over those braces and is worth its two
      // lines; it is NOT what is holding the property up.
      //
      // AND IT WAS THE ONLY THING HOLDING ONE SPELLING UP: `checkinperm:<UPPERCASE-HEX>`. The ingest lowercased
      // the suffix before comparing it to `pm.person` (which readCheckinPermission lowercases too), so the pair
      // agreed there and the door refused it here. Same rule, one function since 2026-09-10 — see
      // checkinPermWho, which this now calls and note() calls too.
      const who = checkinPermWho(d);
      if (!who) return false;
      if ((e.tags || []).some(t => t[0] === 'deleted') || !e.content) return true;   // the church withdraws a clearance
      // A CLEARANCE NAMING A MARKED CHILD IS REFUSED AT THE DOOR (a withdrawal never is). The same rule
      // checkinPermitted() applies at use; refusing here as well keeps the document off the disk and off every
      // console's "cleared" list, where it would read as a fact the church had established.
      if ((MINORS_BY.get(permCp) || EMPTY_SET).has(who)) return false;
      // AND NOT DATED INTO THE FUTURE — RED TEAM F5, 2026-09-10. created_at is this document's ORDERING KEY
      // across its two authors, and the store accepts +900s of it, so a fast device's clearance outranked
      // every honest withdrawal either author could sign for up to fifteen minutes. Refused here, visibly,
      // rather than clamped: a clamp cannot survive the rehydrate that recomputes it. See checkinPermFutureOk
      // — it never refuses a WITHDRAWAL, because refusing one is the unsafe direction.
      if (!checkinPermFutureOk(e, d)) return false;
      const pm = readCheckinPermission(e.content);
      // REFUSED AT THE DOOR, not merely ignored at ingest — a clearance that silently did not save is a
      // volunteer who turns up next month and finds an empty room with nothing to look at. readCheckinPermission
      // applies the lifetime cap and the declared-source test; isPermissionSource is named again here only so
      // this rule states out loud what it depends on, exactly as the grant's rule names isDeclaredSource.
      return !!pm && pm.person === who && isPermissionSource(pm.source);
    }
    if (d.startsWith(CAREKEY_D)) { const cp = toHexPub(d.slice(CAREKEY_D.length)) || ''; return !!cp && CHURCH_PUBS.has(cp) && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'care')); }
    // -- ONE ENCRYPTED ROOM'S KEY -- d=groupkey:<groupId>. A RULE OF ITS OWN SINCE 2026-09-17. ------------
    //
    // (!) IT HAD NO RULE AT ALL. It fell off the end of this block onto the generic member catch-all
    // (`if (!isMember) return false`), and `isMember` is the RELAY-WIDE union -- "is this key a member of ANY
    // church on this box". Two consequences, both measured on a live relay before this branch existed:
    //
    //   1. A STEWARD OF THIS CHURCH WHO IS NOT ALSO A MEMBER OF IT WAS REFUSED, verbatim
    //      ["OK",...,false,"blocked: not a member or not permitted for this group"]. The relay let her create
    //      the room, flip it to encrypted and write a rota, then refused the key -- so the room existed, said
    //      it was encrypted, and nobody could read a word in it. Publishing a member: document for her made
    //      the identical write succeed, which pins the cause. A delegated steward is routinely NOT a member
    //      of the congregation she helps run; the CHECKIN_D branch below already says so in as many words.
    //   2. A MEMBER OF A DIFFERENT CHURCH ON THE SAME RELAY WAS ACCEPTED writing this church's room key.
    //      Nothing in the d-tag names a church, so the catch-all never asked which one. The wrong person got
    //      in and the right person was kept out, by one rule, in one line.
    //
    // WHY NOT SIMPLY 'content'. Minting a room key means HOLDING it, and holding it means reading the room.
    // "Content" is already broad -- groups, plans, devotionals, rotas, rosters, services, rooms, bookings, run
    // sheets, categories, pinned sermons -- and the owner did not want "may run the rotas" and "may read the
    // sealed rooms" to be the same tick. So sealing a room is its own capability.
    //
    // stewardCan AND NOT stewardCanExplicitly, deliberately, and this is the opposite call to CHECKINPERM_D.
    // There IS a working user to blind here, which is the whole test that rule applies: an UNSCOPED steward
    // who is also a member of this church can seal a room TODAY, through the very catch-all this branch
    // replaces. An explicit-only gate would take that away on the morning the relay updated -- the
    // availability failure dressed as a security improvement that the note on stewardCan() exists to forbid.
    // The children's register was the other way round: before its capability, NO delegate of any kind could
    // open a record, so nothing was taken. Two further reasons, both checkable: _ingestGroupKey in
    // src/fellowship.src.js has accepted a ROSTER STEWARD's envelope since 2026-07-06, so a delegate holding
    // a group key is not a class of access this upgrade invents; and the console's capability editor collapses
    // "every box ticked" to `caps: null` (unscoped), so an explicit-only gate would refuse the very steward an
    // owner had ticked everything for -- the padlocks-and-keys disagreement this repo has already shipped once.
    //
    // THE OWNING CHURCH IS THE GROUP'S, NOT THE WRITER'S. Nothing trusts a ['church'] tag here — and as of
    // 2026-09-16 there IS one to distrust. This comment used to read "there is not one to trust: publishGroupKey
    // ... never goes through feChurch, so namedChurch(e) is '' for every envelope". That was true when this
    // branch was written and is FALSE NOW: publishGroupKey routes through feChurch so the congregation can
    // find the key at all (without the tag the relay stored it and served it to nobody, and the room rendered
    // empty). Which makes this line stop being academic and start being load-bearing: the tag is set by
    // whoever signs the envelope, so a steward of church A could stamp church B on it. Resolution mirrors
    // idOwnerOk: the group's recorded owner first, then the owner the ID ITSELF names (ids are
    // `<churchpub16>-<rand>`, which is what covers a relay that has not yet received the group definition --
    // publish() resolves on the FIRST relay to accept, so the two routinely diverge), and only then the
    // author when the author is itself a configured church writing its own room. That last term is what keeps
    // "the church's own key can always seal" true for a brand-new, prefix-less id, and it is no weaker than
    // the rule the group: document itself gets from idOwnerOk.
    //
    // (!) IT RETURNS. A branch that narrows a document and then falls through serves it to everyone anyway --
    // the shape of the finance read-gate defect. Every path out of this block is a return.
    //
    // (!) AND IT CANNOT RUN ON THE INGEST PATH, which is checked rather than assumed: /import and both
    // relay-to-relay paths call store.put() with no accept() pass at all (see the note on arrivalIdOk, which
    // is split in two precisely because of that). So nothing already stored becomes unwritable or unservable
    // by this: canRead is untouched, every envelope on disk is still served exactly as before, and a restore
    // still replays them. The separation is deliberate -- replaying a write gate over an import once deleted a
    // church's whole finance journal.
    if (d.startsWith(GROUPKEY_D)) {
      const gid = d.slice(GROUPKEY_D.length);
      if (!gid) return false;                                  // an envelope for no room is an envelope for nobody
      const owner = GROUP_CHURCH.get(gid) || idNamesOwner(gid) || (CHURCH_PUBS.has(e.pubkey) ? e.pubkey : '');
      if (!owner || !CHURCH_PUBS.has(owner)) return false;     // not attributable to a church we carry
      return e.pubkey === owner || stewardCan(e.pubkey, owner, 'sealedrooms');
    }
    // the per-church NAME key envelope — same authority as the care key.
    if (d.startsWith(NAMEKEY_D)) { const cp = toHexPub(d.slice(NAMEKEY_D.length)) || ''; return !!cp && CHURCH_PUBS.has(cp) && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'members')); }
    // a member's OWN sealed name for one church. Only that member may write it — nobody else gets to decide
    // what a person is called, and a forged one would be indistinguishable from theirs once decrypted.
    if (d.startsWith(NAME_D)) {
      const cp = toHexPub(d.slice(NAME_D.length)) || '';
      // Membership, not EFFECTIVE membership: a member awaiting approval must still be able to say what they
      // are called, or a gated church can't show the steward a name to approve. It is their own name, sealed.
      return !!cp && CHURCH_PUBS.has(cp) && !blockedBy(e.pubkey, cp) && !!(MEMBER_DOCS.get(cp) || new Set()).has(e.pubkey);
    }
    // the care-team recipient roster (d=careteam:<churchpub>) — church key or a current steward. Just pubkeys
    // (no secrets), so a member can read it to seal an ask-for-help request to exactly the care team.
    if (d.startsWith(CARETEAM_D)) { const cp = toHexPub(d.slice(CARETEAM_D.length)) || ''; return !!cp && CHURCH_PUBS.has(cp) && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'care')); }
    // A member's own safeguarding CLEARANCE (d=clearance:<memberpub>), sealed to them. Church key or a CURRENT
    // steward of the church NAMED IN THE TAG — deliberately not "any church key on the box", which is the shape
    // that let one tenant write guardnotice: docs at another tenant's members. A member must never be able to
    // write their own: that would be self-clearance to contact children. AUDIT-2026-07-27.
    if (d.startsWith(CLEARANCE_D)) {
      const ncp = toHexPub((e.tags.find(t => t[0] === 'church') || [])[1] || '') || '';
      return !!ncp && CHURCH_PUBS.has(ncp) && (e.pubkey === ncp || stewardCan(e.pubkey, ncp, 'safeguarding'));
    }
    // RE-SEAT map (d=reseat:<churchpub>) — church key or a CURRENT steward of that church. This doc says
    // "the person who was <old> is now <new>", so whoever can write it can hand any member's seat to any key.
    // It must never fall through to the generic member rule (see the nophoto: note below for what that costs).
    if (d.startsWith(RESEAT_D)) { const cp = toHexPub(d.slice(RESEAT_D.length)) || ''; return !!cp && CHURCH_PUBS.has(cp) && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'members')); }
    // moderation: photo-suppression list — d=nophoto:<churchpub>, owner or a CURRENT steward of that church.
    // (Previously unlisted, so it fell to the generic member rule: any member could rewrite it.)
    if (d.startsWith(NOPHOTO_D)) { const cp = d.slice(NOPHOTO_D.length); return CHURCH_PUBS.has(cp) && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'safeguarding')); }
    // FINANCE journal — single-writer, relay-ordered, APPEND-ONLY. The seq lives in the (unencrypted) d-tag so
    // the relay can order it without reading the (encrypted) entry; the church is named in a ["church",<cp>] tag.
    if (d.startsWith(FIN_JOURNAL_D)) {
      const cp = finCp(e);
      if (!cp || !(e.pubkey === cp || stewardCan(e.pubkey, cp, 'finance'))) return false;   // church key, or a steward of cp (treasurer)
      const seq = parseInt(d.slice(FIN_JOURNAL_D.length), 10);
      return Number.isInteger(seq) && seq === (FINANCE_SEQ.get(cp) || 0) + 1;   // exactly the next seq → rejects gaps, forks AND edits
    }
    // DUAL-CONTROL BILL APPROVAL — d=finance/billapproval:<billId>:<approverhex>. MUST sit ABOVE the generic
    // finance/ branch (it is a finance/ prefix too, so the generic branch would otherwise catch it first and
    // never bind the signer). Same principal set as every finance/ write (church key OR a finance steward —
    // NO widening), PLUS the bind: the approver named in the address must be the event signer. A finance
    // steward X therefore cannot publish an approval attributed to steward Y — the relay refuses it, because
    // Y's address demands Y's signature. This is the ONLY new relay rule Phase 6 adds. (It RETURNS either way,
    // so it never falls through to the generic finance/ branch, which would re-admit the very write it refused.)
    if (d.startsWith(FIN_BILLAPPROVAL_D)) {
      const cp = finCp(e);
      if (!cp || !(e.pubkey === cp || stewardCan(e.pubkey, cp, 'finance'))) return false;   // church key, or a finance steward
      const a = billApprovalAddrOf(d);
      if (!a) return false;                                  // the address names no approver (or an empty bill id)
      return String(e.pubkey || '').toLowerCase() === a.who; // the address names the approver, so only they may sign it
    }
    if (d.startsWith('finance/')) {   // other finance docs (settings / accounts / funds / attachments) — role-gated, no seq
      const cp = finCp(e);
      if (!cp || !(e.pubkey === cp || stewardCan(e.pubkey, cp, 'finance'))) return false;
      // A receipt attachment carries an inline encrypted image — cap it where the data lands, not only in the
      // client (a modified/old client can ignore the ~200KB client cap). Authority is unchanged by this.
      if (d.startsWith(FIN_ATTACHMENT_D) && (e.content || '').length > FIN_ATTACHMENT_MAX) { _lastRefusalTooBig = true; return false; }
      return true;
    }
    // SECURITY-AUDIT-2026-07-06 M4: a giving fund carries the church's PAYMENT DESTINATION (lnaddr) — where
    // donations go. That is OWNER-ONLY: a delegated steward must not be able to create/replace a fund with
    // their own Lightning address and silently redirect members' gifts. Not in the steward-delegated set below.
    if (d.startsWith(FUND_D)) return leaderOf(ownCp());
    // ── FIVE TYPES GIVEN RULES OF THEIR OWN ON 2026-09-22 ────────────────────────────────────────────────
    // msgtags, mediakey:, backup-meta: and manna- here, and sermon: in its own branch just below. All five
    // were living on the member catch-all, which is the `voice:` shape and cost the same thing twice over:
    // at 6b6e66d every member of every church on this box could write all five (measured), and at efe2dbe
    // nobody but the church key could — including the church's OWN steward, silently, because the console
    // publishes them through feChurch, which signs with the STEWARD'S key. Each one now names the authority
    // it needs. See scripts/trinity-doc-types.mjs for why each was chosen.
    //
    // ONLY ONE OF THE FIVE IS DELEGATED, AND THAT IS A MEASUREMENT TALKING, NOT CAUTION. `msgtags` is
    // delegated to a CONTENT steward and works end to end: both the member hub and the console read it by
    // `#church:[cp]`, so a steward-authored copy really does reach a congregation (measured 2026-09-22).
    // `sermon:` and `backup-meta:` were delegated the same day and WITHDRAWN the same day, because their
    // readers filter `authors:[churchpub]` and served a steward-authored document to nobody — an ACK into a
    // void, which is worse than the refusal it replaced. The test of whether a write grant is real is the
    // READER, not the writer.
    //
    // THE CHAT TAG LABELS. `content`, because these are what the congregation sees on a message — the same
    // job as posting into a broadcast channel, which is already `content`. An EXACT match, never a prefix:
    // this is a bare name and `trinityone/msgtagsXYZ` is a different (undeclared) document.
    if (d === MSGTAGS_D) return leaderOf(ownCp()) || stewardCan(e.pubkey, namedChurch(e), 'content');
    // THE MEDIA-KEY ENVELOPE — d=mediakey:<churchpub>. OWNER-ONLY, and the reason is end-to-end rather than
    // cautious: the console wraps each member's copy with nip44(SIGNER's key, member) while the member app
    // unwraps with nip44(member, CHURCH pubkey), so an envelope signed by a delegated steward is one no
    // member can open — and that same reader filters `e.pubkey !== cp`, so it is never served one anyway.
    // Admitting it would be an ACK over a broken key, which is worse than the refusal. Scoped on the
    // SUFFIX, so a steward of church A cannot reach church B's envelope by writing a ['church'] tag — the
    // groupkey: lesson of 2026-09-17, made structural. A member's write here was the M3 finding of
    // AUDIT-undeclared-doc-types-2026-09-22: an addressable write REPLACES the envelope, and losing it makes
    // every encrypted sermon undecryptable for the whole church.
    if (d.startsWith(MEDIAKEY_D)) return leaderOf(d.slice(MEDIAKEY_D.length));
    // WHEN THE CHURCH LAST BACKED UP — d=backup-meta:<churchpub>, cleartext {at, remind}. CHURCH KEY OR ITS
    // NETWORK ONLY, scoped on the d-tag SUFFIX.
    //
    // ⚠ IT WAS `|| stewardCan(e.pubkey, cp, 'any')` FOR ONE DAY, 2026-09-22, AND THE GRANT WAS INERT, THEN
    // WITHDRAWN, THEN RE-GRANTED 2026-09-25 (option A, PLAN-delegated-steward-publishing.md, Phase 1).
    // Its stated purpose was "every steward's overdue nudge resets when any one of them takes a backup".
    // MEASURED on 2026-09-22: subscribeBackupMeta (src/steward.src.js) filtered `authors:[pub]` + `#d`, and
    // on a delegated console `pub` is the CHURCH's pubkey while the signature is the steward's — so a
    // steward-authored record came back to NOBODY, that console included. Asking the relay to store it
    // therefore bought the nudge-reset nothing and cost the console its error: the write was ACKed,
    // DashBackup's "the shared backup record could not be saved" sentence stopped printing, and every other
    // steward went on seeing the church overdue with nothing on any screen saying so. A loud failure turned
    // into a silent success. Owner's decision, 2026-09-22: withdraw the grant until the reader is fixed.
    //
    // IT WAS RE-GRANTED ON 2026-09-25 (option A, phase 1) AND WITHDRAWN AGAIN THE SAME DAY. Fixing the
    // reader — subscribeBackupMeta now CAN read a steward's church-tagged copy — turned out to be necessary
    // and not sufficient, and the second reason is the one to read before granting this a third time:
    //   - A DELEGATE CANNOT TAKE A BACKUP AT ALL. The export route is church-key-only at `_exportAuth` in
    //     this file, and the button is owner-only in app/stew-dashboard.jsx. So no delegated write to this
    //     document can ever mean what the document records.
    //   - THE ONE PRESS IT REACHED WAS A HAZARD. The cadence segment passes that console's LOCAL
    //     `trinityone.lastBackupAt` (0 on a device that never exported) to setBackupMeta, whose
    //     `at: at || now()` publishes "backed up just now"; every console takes max(prev, at), so a dropdown
    //     clears the overdue nudge church-wide over a backup nobody took.
    // Owner's decision, 2026-09-25, on measured evidence. `sermon:` kept its re-grant; this one did not.
    if (d.startsWith(BACKUPMETA_D)) return leaderOf(d.slice(BACKUPMETA_D.length));
    // THE BENEVOLENCE MODULE'S STEM — seven sub-types built by concatenation (settings, fund:, request:,
    // vouch:, approval:, record:, testimony:). Church key or its network ONLY, while the module is LOCKED
    // for the pilot (app/stew-manna.jsx says so on the toggle). One prefix rule would be one grant across
    // seven documents of very different sensitivity — a policy dial and a record NAMING SOMEBODY ASKING THE
    // CHURCH FOR MONEY are not the same decision — and `finance`, the obvious grant when it ships, is
    // deliberately not made in advance. Widening this later is one line; a premature grant is not undoable.
    if (d.startsWith(MANNA_D)) return leaderOf(ownCp());
    // THE SERMON ITSELF — d=sermon:<id>, ['church',<cp>]. CHURCH KEY OR ITS NETWORK ONLY.
    //
    // ⚠ IT SAT IN THE CONTENT BRANCH BELOW FOR ONE DAY, 2026-09-22, GRANTED TO A CONTENT STEWARD, AND THE
    // GRANT WAS INERT ON EVERY SCREEN IN THE PRODUCT. MEASURED on a live gateway: a delegated steward's
    // church-tagged `sermon:` ACKed and was then read back by the three shipped readers as 0, 0 and 0 —
    //   · _openSermons          (src/fellowship.src.js) — `authors:[cp]` AND `if (e.pubkey !== cp) return;`
    //   · subscribeSermons      (src/steward.src.js)    — `authors:[pub]`, and on a DELEGATED console `pub`
    //                                                     is the church's pubkey while `sk` is the steward's
    //   · subscribePinnedSermon (both)                  — `authors:[pub]` + `#d`
    // so the ACK reached no member's app, no member's Today card, and not even the publishing steward's own
    // sermon list — while DashSermons printed '✓ Uploaded … · members notified'. Against `efe2dbe` that is
    // an HONESTY REGRESSION: there the write was refused and publishSermon threw a real error. Owner's
    // decision, 2026-09-22: withdraw the grant rather than ACK into a void.
    //
    // THIS WAS NOT INCOHERENT WITH pinsermon:, WHICH STAYED GRANTED TO A CONTENT STEWARD THROUGHOUT, and the
    // readers were the whole reason. subscribePinnedSermon filtered `authors:[pub]` exactly as the two
    // sermon readers did, so featuring was equally invisible from a delegated console: the two AGREED in the
    // only place the incoherence was ever claimed to matter, which is what a human can see.
    //
    // RE-GRANTED 2026-09-25 (option A, PLAN-delegated-steward-publishing.md, Phase 2), NOW THAT THE READERS
    // AGREE. All four readers above — `_openSermons` and the member's `subscribePinnedSermon`
    // (src/fellowship.src.js), `subscribeSermons` and the console's `subscribePinnedSermon`
    // (src/steward.src.js) — now read `authors:[cp]` OR `'#church':[cp]`, and each keeps one version per
    // author (`_absorbById`/`_forgetById`, src/church-doc-store.src.js) and shows only the newest one a
    // roster it actually holds still trusts — a member app that has not yet absorbed this church's
    // `stewards:` document does not render a steward-authored sermon at all
    // (`cached-paints-before-authority-arrives`), and a revoked steward's sermon stops being the one shown
    // the moment the roster says so, without needing a new event. `sermon:` therefore folds into the same
    // content-doc branch just below as every other steward-delegable document type, instead of its own
    // narrower `leaderOf(ownCp())`-only branch. Proven end to end by
    // scripts/a-delegated-stewards-sermons-reach-a-member-phone.test.mjs.
    // church-authored CONTENT docs: a steward names the church via a ["church", <cp>] tag
    if (d.startsWith(GROUP_D) || d.startsWith(PLAN_D) || d.startsWith(DEVO_D) || d.startsWith(ROTA_D) || d.startsWith(PLANNING_D)
      || d.startsWith(ROSTER_D) || d.startsWith(SERVICE_D) || d.startsWith(REQUEST_D)
      || d.startsWith(ROOM_D) || d.startsWith(BOOKING_D) || d.startsWith(RUNSHEET_D)
      || d.startsWith(CATEGORY_D) || d.startsWith(PINSERMON_D) || d.startsWith(SERMON_D)) {
      // AUDIT-2026-07-24 CRITICAL-1/2: group: and roster: ids are relay-GLOBAL, so being *a* church key was
      // enough to rewrite ANOTHER church's group (→ flip invite-only to public) or care-team roster (→ grant
      // yourself care-admin over their private corpus). Refuse at the door once an id has an owner.
      // SERMON_D AND PINSERMON_D NEED NO EQUIVALENT CHECK: unlike a group or a roster, nothing else on the
      // relay resolves a sermon's `id` against a global owner map, and `stewardCan(e.pubkey, namedChurch(e),
      // 'content')` already refuses anyone who is not a steward of the NAMED church — so a steward of church
      // A gains nothing by guessing an id that happens to collide with one of church B's sermons; the write
      // is refused before the id is ever looked at.
      // the owner a LIVE VALID copy pinned (GROUP_OWNER_VALID); a claim made only by a tombstone or a void copy never blocks a valid writer (plan 0e rev 8, N7)
      if (d.startsWith(GROUP_D)) { const gid0 = d.slice(GROUP_D.length); if (!idOwnerOk(GROUP_OWNER_VALID.has(gid0) ? GROUP_CHURCH.get(gid0) : undefined, e, gid0)) return false; }
      if (d.startsWith(ROSTER_D)) { const src = ROSTER_BY.get(d.slice(ROSTER_D.length)); if (!idOwnerOk(src && src.cp, e, d.slice(ROSTER_D.length))) return false; }
      // PLANNING DOCUMENT (2026-11-30). Church key or a 'content' steward of the NAMED church (the line below). It may be tagged
      // to a group — then the group must BELONG to the church that is writing: GROUP_CHURCH is the group's true owner, so a steward of
      // church A cannot park a doc in church B's group (and so pass B's group gate on read) by naming A. Mirrors the EVENT_D/PIN_D
      // rule. An unknown group id is not refused (a wiped relay must still accept writes); an UNRESOLVABLE group is withheld on read
      // by groupReadOk() fail-closed. A doc with NO group tag is a steward-only note, and is accepted.
      if (d.startsWith(PLANNING_D)) {
        const pg = eventGroup(e), powner = pg && GROUP_CHURCH.get(pg);
        const wcp = namedChurch(e) || (CHURCH_PUBS.has(e.pubkey) ? e.pubkey : '');
        if (powner && powner !== wcp) return false;
      }
      return leaderOf(ownCp()) || stewardCan(e.pubkey, namedChurch(e), 'content');   // SECURITY-AUDIT-2026-06-24 M1: gate category writes
    }
    // THE VERSE PROMPT, FROM A HELPER (RETEST-vp-other-2026-11-18). A delegated console signs with the helper's
    // OWN key and names the church with feChurch()'s ['church', <cp>] tag, exactly as it does for a devotional.
    // Until this line no rule named the d-tag, so a helper's prompt fell to the member catch-all below and was
    // refused ("not a member or not permitted") — while every reader (the member app's
    // subscribeChurchVersePrompt, the console's subscribeVersePrompt) already trusts a rostered steward's copy.
    // Gated by 'content', the same capability as devotionals and plans, and the one that opens the console's
    // Resources tab where the composer lives.
    // THE D-TAG IS GLOBAL, NOT CHURCH-SCOPED, AND NEEDS NO idOwnerOk: kind 30078 is replaceable per AUTHOR, so
    // nobody can overwrite anyone else's copy, and namedChurch(e) is the only thing deciding which church the
    // steward claims — stewardCan(…, namedChurch(e), …) refuses a steward of church A who names church B, and
    // refuses an event naming no hosted church at all (namedChurch → ''). There is no global id → church map to
    // corrupt (unlike group:/roster:/care:, AUDIT-2026-07-24).
    // DELIBERATELY ADDITIVE: it only ever says yes. The church key, a network key and a non-steward member all
    // fall through to the catch-all exactly as before, so nothing that was accepted is refused and no member
    // gains anything.
    if (d === VERSE_PROMPT_D && stewardCan(e.pubkey, namedChurch(e), 'content')) return true;
    if (d.startsWith(NETWORK_D)) return CHURCH_PUBS.has(e.pubkey);   // only a church on this box may declare its network
    if (d.startsWith(MEMBER_D)) { const cp = d.slice(MEMBER_D.length); return CHURCH_PUBS.has(cp) || store.query({ kinds: [30078], authors: [e.pubkey], '#d': [d], limit: 1 }).length > 0; }
    if (d.startsWith(STEWARDREQ_D)) {                          // requesting to steward a church — capped (L1: anti-flood)
      // AUDIT-2026-07-30, the sixth of the unscoped write rules. `isMember` is relay-wide, so a member of ANY
      // co-tenant church took the uncapped path into this church's console — and the anti-flood cap below
      // deliberately does not count members, so being a member of somewhere else bypassed it entirely.
      // Scoped: a member OF THIS CHURCH still always gets through; anyone else falls to the capped stranger path
      // below, which is exactly where an outsider volunteering to steward belongs. Not a lockout — the request
      // is still possible, just counted.
      if (churchWriter(e.pubkey, d.slice(STEWARDREQ_D.length))) return true;   // a known member of THAT church asking to help: always
      if (store.query({ kinds: [30078], authors: [e.pubkey], '#d': [d], limit: 1 }).length) return true;   // updating their own pending request
      // P5: bounded scan + early break — was an unbounded limit:1_000_000 fetch on every stranger request
      // (a cheap-request → full-table-scan amplifier). Mirror the M6 kind-0 fix: cap the rows and stop at the cap.
      let pend = 0;
      // Counted against the cap unless they are a member OF THIS CHURCH — the relay-wide MEMBERS union here was
      // the same hole as above: a pending request from any co-tenant church's member was exempt from the count.
      const _reqCp = d.slice(STEWARDREQ_D.length);
      for (const x of store.query({ kinds: [30078], '#d': [d], limit: STEWARDREQ_CAP + MEMBERS.size + 8 })) { if (!effMemberOf(x.pubkey, _reqCp) && ++pend >= STEWARDREQ_CAP) break; }
      return pend < STEWARDREQ_CAP;
    }
    // Meal trains / Care module (optional, per-church) — must precede the generic member fallback:
    if (d === MEALS_SETTINGS_D) return leaderOf(ownCp()) || stewardCan(e.pubkey, namedChurch(e), 'care');   // enable/configure the module: church or rostered steward
    // Who may fetch the rota: the church, or one of its rostered stewards. SCOPED, unlike its meals-settings
    // neighbour above: `isLeader` includes the unscoped `CHURCH_PUBS.has(e.pubkey)`, so a co-tenant church key
    // on a shared relay could write a rota-settings doc tagged ['church', <someone else>] — measured as
    // ACCEPTED before this line. It had no effect today (note() keys the ingest on the author, and canRead's
    // revoked-steward check refused to serve it), but it is the same unscoped shape as the two cross-tenant
    // CRITICALs this repo has already shipped, and the client trusts this write gate rather than checking
    // authorship itself. Refuse it at the door instead of relying on two downstream accidents.
    if (d === ROTA_SETTINGS_D) { const nc = namedChurch(e); return leaderOf(nc || (CHURCH_PUBS.has(e.pubkey) ? e.pubkey : '')) || stewardCan(e.pubkey, nc, 'content'); }
    if (d.startsWith(NEED_D)) {                                 // open / edit / close a care need
      // AUDIT-2026-07-30 S2: `care:<id>` is a relay-GLOBAL id and the rule below resolves the owning church from
      // the EVENT, so a co-tenant church naming ITSELF satisfied `e.pubkey === cp` and could republish another
      // congregation's care id. note() then overwrote CARE_SKIPHASH for that bare id, and the genuine recipient's
      // own correct per-day token stopped matching — nobody brings food, and they cannot fix it, silently. Same
      // guard group: and roster: were given in AUDIT-2026-07-24 C1/C2.
      if (!idOwnerOk(CARE_CHURCH.get(d.slice(NEED_D.length)), e, d.slice(NEED_D.length))) return false;
      const cp = ownCp();   // the church named in the tag, else the author when the author IS a church
      // B-2: was `isLeader ||`, which an untagged event from any church's network key satisfied for EVERY
      // church — a forged care need in someone else's congregation. Require a resolved owning church.
      // church / steward / care-team admin; or any NON-minor member when the church allows member-opened needs (children never open needs)
      // AUDIT-2026-07-30 S3/S3b: the member clause was `isMember && !MINORS.has(...)` — both relay-wide. A member
      // of any co-tenant church could open a need in this congregation, and any co-tenant church's child marking
      // stopped a named adult ASKING THEIR OWN CHURCH FOR HELP. The church/network/steward/care-admin clauses
      // beside it were already scoped to `cp`; these two were not.
      return !!cp && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'care') || careAdmin(e.pubkey, cp) || (MEALS_OPEN_MEMBER.has(cp) && effMemberOf(e.pubkey, cp) && !minorOf(e.pubkey, cp)));
    }
    // fill a slot: any member OF THE NEED'S OWN CHURCH offers help (keyed by their own pubkey, so they cannot
    // forge another member's).
    // AUDIT-2026-07-30 S2b: this was the relay-wide `isMember`, so a member of any co-tenant church could sign up
    // to help with this congregation's need — the care team then sees a name they cannot place against a day that
    // now looks covered, so nobody else volunteers for it. Scope to the church that opened the need.
    // Unknown care id keeps the previous behaviour: CARE_CHURCH is populated from the need document, so a slot
    // for a need this relay has never seen is one no care team is looking at (same reasoning as the open group).
    if (d.startsWith(SLOT_D)) { const owner = CARE_CHURCH.get(d.slice(SLOT_D.length).split(':')[0]); return owner ? churchWriter(e.pubkey, owner) : isMember; }
    if (d.startsWith(SKIP_D)) {                                 // mark a day "I don't need help": the RECIPIENT, or a steward/care-team blocking a date on their behalf (recipient may not be on the app)
      const parts = d.slice(SKIP_D.length).split(':');
      const careId = parts[0], date = parts[1] || '';
      const cp = ownCp();   // the church named in the tag, else the author when the author IS a church
      // recipient-only, proven WITHOUT identifying them: present THIS day's token, we hash and compare it to
      // the need's per-day hash for THIS date. A token captured for one day cannot skip another. Falls back
      // to the v2 whole-need hash, then the v1 cleartext-recipient check, for needs published before v3.
      const tokOk = skipTokOk(e, careId, date);   // one definition, shared with resolveChurch()
      // AUDIT-2026-07-24: `isLeader` folds in an UNSCOPED network check for an untagged event, so any church
      // key — or any key any church ever declared a network — could forge "the recipient doesn't need help
      // that day" against ANY need on the box, defeating the per-day skiphash directly above. Same B-2 fix
      // already applied to NEED_D: resolve the owning church and scope to it.
      return !!careId && (tokOk || e.pubkey === CARE_RECIPIENT.get(careId) || (!!cp && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'care') || careAdmin(e.pubkey, cp))));
    }
    // "I'm here to help": any non-minor member of THAT church (keyed by own pubkey; minors excluded — being
    // listed would invite contact from anyone in need).
    // AUDIT-2026-07-30 S4b + S3: both halves were relay-wide. `isMember` let a member of any co-tenant church
    // appear in this congregation's volunteer register, and `MINORS` let any co-tenant church's child marking
    // remove a named adult from their OWN church's register — a targeted, silent denial of service with nothing
    // on screen to explain it. The church is right there in the d-tag; ask about that one.
    if (d.startsWith(AVAIL_D)) { const cp = d.slice(AVAIL_D.length); return CHURCH_PUBS.has(cp) && churchWriter(e.pubkey, cp) && !minorOf(e.pubkey, cp); }
    if (d.startsWith(SAFETY_D)) { const cp = d.slice(SAFETY_D.length); return CHURCH_PUBS.has(cp) && (e.pubkey === cp || stewardCan(e.pubkey, cp, 'care') || careAdmin(e.pubkey, cp)); }   // start/close a safety check: church, steward, or care-team admin
    // mark yourself safe / needing help: any member OF THAT CHURCH (minors included — safety matters most).
    // AUDIT-2026-07-30 S4: this was `CHURCH_PUBS.has(cp) && isMember`, relay-wide, and it is the worst place on
    // the box for it. The safety check is the post-emergency roll-call. subscribeSafetyResponses keys results by
    // responder pubkey with no roster filter, and the NIP-44 conversation key is symmetric, so an outsider
    // sealing to the check creator's public key produces a response that DECRYPTS AND DISPLAYS as a genuine
    // "safe" — a steward counting heads after a raid could be counting a stranger.
    if (d.startsWith(SAFE_D)) { const cp = d.slice(SAFE_D.length); return CHURCH_PUBS.has(cp) && churchWriter(e.pubkey, cp); }
    // the care team's RESOLUTION of a request (approved / declined / handled) — d=carereqstatus:<id>. Only the
    // church / a steward / a care-team admin may resolve a request; never the requester (they withdraw instead).
    // …and WRITING one, which the read gate above does not cover. Measured during the audit of 2026-08-26: an
    // uncleared care steward, who cannot read a child's request at all, could still publish "declined" over
    // it — these are replace-in-place documents, so the child's own app would then show their plea for help
    // refused by somebody their church never cleared to touch children's matters. Blind, but request ids
    // travel through screens and logs. Same predicate as the read side.
    if (d.startsWith(CAREREQSTATUS_D)) {
      const cp = namedChurch(e);
      if (!cp) return false;
      const p = (e.tags.find(t => t[0] === 'p') || [])[1]; const pHex = p ? (toHexPub(p) || p) : '';
      if (pHex && minorOf(pHex, cp)) return childCareReader(e.pubkey, cp);
      return e.pubkey === cp || stewardCan(e.pubkey, cp, 'care') || careAdmin(e.pubkey, cp);
    }
    // a private "ask for help" request (d=carereq:<id>, content sealed to the care team). Any member — MINORS
    // INCLUDED, since a child in trouble must be able to reach the care team, and it's sealed + care-team-only —
    // may open one. Must name a configured church; then falls through to the member rule so the per-member doc
    // cap (below) still bounds it against a flood of unique d-tags.
    if (d.startsWith(CAREREQ_D) && !namedChurch(e)) return false;
    // …and only its owner may ever write there. Without this a member could publish a newer copy at another
    // member's request id, replace it in every reader's newest-wins list, and redirect the reply away from the
    // person who asked. Enforced HERE because the clients cannot tell the two copies apart: whichever one they
    // trust to name the asker is the one an attacker controls.
    if (d.startsWith(CAREREQ_D) && !carereqIdOk(e, d)) return false;
    // a message in a request's shared care-team↔asker thread. Member-writable (so the asker can reply); must
    // name its church, then falls to the member rule + per-member cap. The content is sealed to the care team +
    // asker, so a non-audience write is unreadable garbage the recipients' client filters out on decryption.
    if (d.startsWith(CARECHAT_D)) {
      if (!namedChurch(e)) return false;
      // SAFEGUARDING (relay-enforced): writing INTO a minor asker's thread requires being the asker, or an
      // adult CLEARED to contact that child. A care-team roster seat is NOT youth clearance, so without this a
      // non-cleared care-admin could use the sealed thread to route around the kind-4 minor↔adult gate (the
      // very thing the kind-1059/1060 block guards). Then falls through to the member rule + per-member cap.
      const _p = (e.tags.find(t => t[0] === 'p') || [])[1]; const _asker = _p ? (toHexPub(_p) || _p) : '';
      if (_asker && MINORS.has(_asker) && e.pubkey !== _asker && !safeguardAllows(_asker, e.pubkey)) return false;
    }
    // THE CHILDREN'S REGISTER — the church, or a steward it gave `safeguarding` to. Two reasons this needs
    // saying out loud rather than falling to the member catch-all below:
    //   1. these are ADDRESSABLE, so a write to an existing d-tag REPLACES it. Under the catch-all any member
    //      of the church could overwrite `checkin:<id>` with anything, and a child's presence record would
    //      simply disappear from the register. They cannot READ one — it is sealed — but destroying a
    //      safeguarding record needs no ability to read it.
    //   2. a delegated steward is not necessarily a member of the congregation they help run, so the
    //      catch-all would refuse the very person the capability was granted to.
    //   3. AND, since 2026-09-09, an in-window CHECK-IN HELPER of the session the record names. The whole point
    //      of the helper capability is that the people who actually do this job — rota volunteers — are not
    //      stewards, and must not have to be made safeguarding stewards to check a child in.
    //
    //      FOUR THINGS THIS BRANCH REFUSES, each asserted by name (the first three in
    //      checkin-helper-capability.test.mjs, the fourth in checkin-helper-write-scope.test.mjs):
    //      a record with NO ['session'] tag (a helper cannot write into the register at large, only into the
    //      session they were granted); a session OTHER than the one they hold; and the same helper outside
    //      their window. The window is compared against the SERVER's clock inside checkinHelperOf, never
    //      against created_at, because created_at is the writer's to choose.
    if (d.startsWith(CHECKIN_D)) {
      const cp = namedChurch(e) || (CHURCH_PUBS.has(e.pubkey) ? e.pubkey : '');
      if (!cp) return false;
      if (e.pubkey === cp || stewardCan(e.pubkey, cp, 'safeguarding')) return true;
      if (checkinTombstone(e)) return false;      // F-D: a helper writes records, never removes them
      const sid = (e.tags.find(t => t[0] === 'session') || [])[1] || '';
      if (!sid || !checkinHelperOf(e.pubkey, cp, sid)) return false;
      // …AND NEVER REPLACES THE CHURCH'S RECORD. Red team 2026-09-11, F-B: a helper in her window could
      // republish a record the church wrote for a child in her session — a forged pickup code, a forged
      // "collected" — and the console and every co-helper's phone rendered her copy newest-wins with no
      // author shown. The pickup code is what CheckoutModal releases a child on. Owner's decision the same
      // day: a helper may CREATE records and update her own; an address the church (or a safeguarding
      // steward) already holds a record at is closed to her. Nothing shipped writes a helper record today
      // (the worker view is read-only); when slice 4 gives a helper checkout, it writes its own document.
      // The relay holds no keys, so this is the boundary that CAN be enforced here.
      // ⚠ KEPT DELIBERATELY, THOUGH DELETING IT PASSES EVERY TEST IN THIS REPO. An independent review of the
      // commit below found that, and it is true: the newer gate is broader at this door, because a helper is
      // never the church key and never a safeguarding steward, so every record this line refuses the next
      // one refuses too. The F-B test in checkin-helper-write-scope.test.mjs now passes because of the NEWER
      // line, not this one.
      //
      // I TRIED TO WRITE A TEST THAT PINS THIS LINE ALONE AND COULD NOT, and the attempt is worth recording
      // so nobody repeats it. The one shape where the two gates differ on paper is a record authored by THIS
      // church's key but tagged with a DIFFERENT church: checkinOtherHelperHolds resolves ownership from the
      // tag and skips it as a co-tenant's (deliberately — counting a co-tenant's record would hand any other
      // church on the box a way to close addresses in ours), while this line asks "did WE write it" and
      // catches it. Such a record cannot be made through this door, but CAN arrive through /import, which
      // does store.put with no accept() pass. So I planted exactly that by import and drove a helper at it:
      // MEASURED, the write is refused identically WITH and WITHOUT this line — something earlier in the
      // chain declines that shape anyway. The test therefore passed whether the line was there or not, which
      // is a vacuous test, and it was deleted rather than shipped.
      //
      // So this is belt-and-braces over a door that accept() does not guard, kept because it is free and
      // because the two gates ask genuinely different questions. Do not delete it as dead weight on the
      // strength of a green suite; the suite cannot tell you.
      if (checkinChurchHolds(d, cp)) return false;
      // …nor a COLLEAGUE'S. Same rule, the other half of it — see checkinOtherHelperHolds for the measurement
      // and for why signing a child out is untouched.
      if (checkinOtherHelperHolds(d, cp, e.pubkey)) return false;
      //      d. AND THE RECORD AT THAT ADDRESS MUST BE THEIR SESSION'S. Everything above this line asks about
      //      the tag on the incoming event, which the writer chose; nothing asked which session the record the
      //      d-tag ADDRESSES belongs to. RED TEAM 2026-09-10 F1: a helper in-window for S1 only, correctly
      //      refused every read of a session-S2 record, was accepted publishing AT that record's own address
      //      by tagging her event S1 — and with the helper's `ck` copy she can seal a body the console will
      //      render over the church's, including `rec.code`, the pickup code CheckoutModal releases a child
      //      on. See checkinSessionConflict for the full measurement and for why any disagreement refuses.
      //      CREATE is untouched: an address this box holds nothing at is the volunteer at the desk.
      return !checkinSessionConflict(d, cp, sid);
    }
    // A PARENT SAYS "WE ARE HERE", AND THAT IS ALL IT SAYS. STEP 1 of the parent surface, 2026-09-11.
    //
    // WHY A PARENT NEVER AUTHORS THE BRANCH ABOVE. In the normal case the child has NO ACCOUNT -- design
    // section 7, the owner: "most children getting checked in will not have a phone" -- so there is nothing at
    // this relay that links a parent to a child. guardianOfIn() is keyed on the CHILD's pubkey, and a child
    // with no key appears in no map; `guardians:` is owner-only and is not served to ordinary members at all.
    // A parent-authored `checkin:` row would therefore have had no authority to check against and would have
    // reduced to "ANY MEMBER MAY INVENT A CHILD AND A PICKUP CODE" -- which is the hole F-B (90c4bf5) closed
    // three weeks ago, reopened by the front door. So the CHECKIN_D branch above is UNCHANGED by this work,
    // and so is its read rule.
    //
    // WHAT THE PARENT WRITES INSTEAD IS THIS, AND THE WORKER TURNS IT INTO A ROW. The arrival's ONLY job is
    // to deliver the parent's pubkey provably, which the signature already does; the worker's phone -- which
    // holds the session key and belongs to a person the church cleared -- is what writes the register row,
    // through the already-audited writeCheckin. Forging an arrival buys a spurious line on a worker's screen,
    // which is the same data-quality nuisance the printed room code already knowingly accepts. Forging a
    // register row buys a child.
    //
    // IT CARRIES NO KEY MATERIAL AND NO CHILD'S NAME. The body is the parent's own self-sealed ciphertext,
    // opaque to everyone including the worker, and nothing reads it. The worker types the child's name at the
    // desk exactly as she does today.
    //
    // SPLIT IN TWO HALVES, exactly as carereqIdOk / checkinSessionOkOnIngest are split:
    //   * arrivalIdOk            -- STATELESS, a property of the event, applied here AND at all three ingest
    //                               sites. The address names the author, so only the author may write there.
    //   * checkinArrivalWindowOpen -- consults the hydrated CHECKIN_HELPERS map, so it is THIS DOOR ONLY. An
    //                               author-authority check on the import loop, which runs before
    //                               hydrateMaps(), refused a safeguarding steward's own archive on restore
    //                               this week (9f17160); that mistake is not repeated here.
    //
    // AND THE CLEARTEXT TAG MUST AGREE WITH THE ADDRESS. Readers route by the ['session'] tag; the store keys
    // on the d-tag. Letting them disagree is the F1 shape one document over -- an arrival living at one
    // session's address and rendering on another session's screen -- so it is refused by shape rather than
    // reasoned about.
    if (d.startsWith(CHECKINARRIVAL_D)) {
      const cp = namedChurch(e);
      if (!cp) return false;                                   // ownership unproven: owningChurch()/canRead() deny it anyway
      if (!arrivalIdOk(e, d)) return false;                    // the address names somebody else, or nobody
      // SCOPED TO THE NAMED CHURCH, and `isMember` a few lines up in accept() is deliberately NOT what is
      // used: it is the relay-wide union (any configured church key, any declared network, anyone who
      // published a member: doc to ANY church on the box), which on a shared relay would let a co-tenant's
      // member write arrivals into this congregation's children's session. churchWriter delegates to
      // effMemberOf, which is the per-church rule every other church-scoped gate on this box asks.
      if (!churchWriter(e.pubkey, cp)) return false;
      // A PERSON THE CHURCH HAS MARKED AS A CHILD DOES NOT ANNOUNCE ARRIVAL (owner, 2026-09-30: blocked fully for
      // now, screen AND relay; "teens may drop their younger siblings off" so it is one line to relax, here).
      // The member app's button and writeArrival refuse too; this is the boundary. It is the CHAT mark (minors:),
      // scoped to the NAMED church (minorOf), not the check-in register. A TOMBSTONE IS EXEMPT: a child must
      // always be able to take their own record down, and a tombstone reaches no live session that a new
      // arrival would. IN accept() ONLY, never arrivalIdOk: that half also runs on /import and relay-to-relay,
      // which replay history through store.put without accept(), and a write gate replayed over an import has
      // deleted data here before.
      const _arrivalTomb = e.tags.some(t => t[0] === 'deleted') || !e.content;
      if (!_arrivalTomb && minorOf(e.pubkey, cp)) return false;
      const sid = arrivalSid(d);
      const tagSid = (e.tags.find(t => t[0] === 'session') || [])[1] || '';
      if (!sid || tagSid !== sid) return false;                // the tag readers route by IS the address they live at
      // A TOMBSTONE IS NOT SPECIAL-CASED, and that is the decision rather than an omission. "We are not coming
      // after all" is the same act as "we are here", by the same person, at the same address, in the same
      // session -- so it passes or fails by the same rule, and a family that changes its mind inside the
      // window can always withdraw. What it must NOT become is a way to reach a CLOSED session, which is why
      // there is no exemption below this line.
      // AND IT RETURNS RATHER THAN FALLING TO M1's PER-MEMBER DOC CAP, which is safe here for a structural
      // reason rather than a hopeful one: the address is `<sessionId>:<authorpubhex>`, so one member has
      // exactly ONE arrival address per session, and an addressable write REPLACES it. The most a member can
      // hold is one document per session this church currently has an open envelope for -- the handful a
      // church runs at once -- so there is no unique-d-tag flood to bound.
      return checkinArrivalWindowOpen(cp, sid);
    }
    // REVOKED-HELPER NOTICE (d=stewardrevoke:<removed helper pub>). CHURCH-KEY ONLY — it tells a removed helper they
    // were dropped, so a member or a network key must never be able to forge or tombstone one. Placed BEFORE the
    // member catch-all below (its prefix is distinct from stewards:/stewardreq:, so nothing above caught it, and the
    // catch-all would otherwise let any member write it under their own id). The read side is canRead's matching
    // STEWARDREVOKE_D branch (served to the subject alone). Writers of stewardrevoke:, enumerated: the owner console's
    // publishStewardRevoke / clearStewardRevoke (src/steward.src.js), both church-key-signed; nothing else writes it.
    if (d.startsWith(STEWARDREVOKE_D)) return CHURCH_PUBS.has(e.pubkey);
    // A MEMBER'S OWN iOS PUSH TOKEN — d=pushtoken:<memberpubhex>. A DEDICATED branch, BEFORE the generic member
    // catch-all below, because that catch-all binds the d-tag to a member but NOT the suffix to the author: it
    // would let member A store d=pushtoken:<B> and so register a token under B's key. pushtokenIdOk (stateless,
    // mirrors arrivalIdOk) binds the suffix to the signer, and MEMBERS.has(e.pubkey) requires an EFFECTIVE member
    // — the relay-wide MEMBERS set is correct here, not a church-scoped check, because the document names no
    // church to scope to (it is the member's own device, not a church's content). A non-member is refused; a
    // member registering under anyone else's key is refused; a member registering their OWN key is admitted.
    // RETURNS, with no fall-through to the catch-all.
    if (d.startsWith(PUSHTOKEN_D)) return pushtokenIdOk(e, d) && MEMBERS.has(e.pubkey);
    // M1: catch-all for a member's own addressable (MyData) docs with a novel d-tag. Addressable docs are never
    // culled, so cap distinct docs per author — a member can't disk-exhaust the relay by spamming unique d-tags.
    if (!isMember) return false;
    // N1 (a3f3c096's narrowing hunk only): `isNetwork` is gone from this pair (and from isMember). A joined network key no longer writes
    // ANY d-tag uncapped into this catch-all; it takes the ordinary member path -- doc-type list, then the per-author cap.
    if (!isAnyChurch && !memberDocTypeOk(d)) return false;
    if (isAnyChurch) return true;
    if (store.hasDoc(e.pubkey, d)) return true;
    if (store.countDocsByAuthor(e.pubkey, MEMBER_DOC_CAP_STEMS) >= MEMBER_DOC_CAP) { _lastRefusalDocCap = true; return false; }
    return true;
  }
  if (k === 1 || k === KIND_EDIT) {   // chat (and an author's edit of a chat line — same write gate)
    if (k === KIND_EDIT) {
      // AUTHORSHIP, like applyDeletion's: an edit names its target in ['e']. Exactly one target, and if this relay holds
      // that row it must be the editor's own. (A target this relay has not seen is let through on the group gate below;
      // the client re-checks author==target author at apply time, so a forged edit still cannot rewrite anyone.)
      const _et = (e.tags || []).filter(t => t[0] === 'e' && t[1]);
      if (_et.length !== 1) return false;
      const _ta = store.authorOf(_et[0][1]);
      if (_ta && _ta !== e.pubkey) return false;
    }
    const g = gidOf(e);
    if (g === 'net-announce') return false;   // N5a: the legacy CLEARTEXT network broadcast is retired at the door for EVERY author (network content is sealed netann now)
    // R-7: refuse new posts into a deleted group. The dialog says "won't be shown", and without this the
    // relay continues to accept writes (the maps that the invite/team gates consult stayed populated in the
    // old code because note() cleared them; now they stay AND GROUP_GONE marks the room as tombstoned).
    if (g && GROUP_GONE.has(g)) return false;
    // REVIEW-2026-07-20 B-2: `isLeader` folds in an UNSCOPED network check for events carrying no ['church']
    // tag, and kind-1 scopes by GROUP, not by d-tag — so the "every church-scoped rule keys off the d-tag
    // suffix" reasoning did not hold here. A key any church had declared a network could omit the tag and
    // post into ANY other church's broadcast/announcement channel, which canRead then served to that whole
    // congregation, under an attacker-controlled display name. Scope to the group's actual owner.
    if (g && BROADCAST.has(g)) {
      const gcp = GROUP_CHURCH.get(g) || namedChurch(e);
      return !!gcp && (e.pubkey === gcp || stewardCan(e.pubkey, gcp, 'content'));
    }
    // invite-only group. AUDIT-2026-07-24: `isLeader` was unscoped here too (sibling of the BROADCAST fix
    // just above) — any co-tenant church key could post into another congregation's private group.
    if (g && GROUP_VIS.get(g) === 'invite') {
      const gcp = GROUP_CHURCH.get(g) || namedChurch(e); const mem = GROUP_MEMBERS.get(g);
      return (!!gcp && (e.pubkey === gcp || stewardCan(e.pubkey, gcp, 'content'))) || !!(mem && mem.has(e.pubkey));
    }
    // ...and the same for a serving team, whose allowlist is the roster rather than the group doc.
    if (g && GROUP_VIS.get(g) === 'team') {
      const gcp = GROUP_CHURCH.get(g) || namedChurch(e); const ppl = ROSTER_PEOPLE.get(g);
      return (!!gcp && (e.pubkey === gcp || stewardCan(e.pubkey, gcp, 'content'))) || !!(ppl && ppl.has(e.pubkey));
    }
    // SAFEGUARDING (relay-enforced): a child may only post in a group their church marked child-safe. Was a
    // client-side list filter only, so a modified/old build could post into adult-only rooms.
    // Scoped PER CHURCH, deliberately: MINORS is a relay-wide union of every church's list, and using it here
    // meant a child marking made by ANY of the churches sharing this relay silenced that person in EVERY other
    // congregation's adult rooms — caught on the live box, where an adult member could not post. Whether
    // someone is a child is a judgement only their own church makes, exactly as safeguardAllows() already does.
    // RESOLVE THE GOVERNING CHURCH EVEN WITHOUT THE GROUP DEFINITION. `GROUP_CHURCH` is populated only from a
    // stored `group:` doc, so on a relay that never received one this read `undefined` and the whole minor
    // check silently did not apply — a child posted into an adults-only room and nothing anywhere refused it.
    // The id names its owner, and `minors:<churchpub>` is self-identifying, so this relay can still answer the
    // question it was asked. And an unknown group stays NOT child-safe (GROUP_CHILDSAFE is empty for it), which
    // is the safe direction: a child is refused until this relay can prove the room is meant for them.
    if (g && !GROUP_CHILDSAFE.has(g)) { const gcp = GROUP_CHURCH.get(g) || idNamesOwner(g); const m = gcp && MINORS_BY.get(gcp); if (m && m.has(e.pubkey)) return false; }
    // AUDIT-2026-07-30 S1/S1b: the ORDINARY OPEN GROUP — the one every congregation actually talks in — ended on
    // the relay-wide `isMember`, so a member of ANY church on the box could put arbitrary text and links into
    // another church's chat, delivered to its members as ordinary chat. The identical hole was closed for
    // broadcast groups (:1466) and invite-only groups (:1473, AUDIT-2026-07-24); this branch was not brought
    // along. S1b: `isLeader` folds in NETWORKS relay-wide for an event that names no church, and a kind-1
    // message scopes by GROUP and never names one — so A's declared network could post into B's group too.
    //
    // Ask the scoped question of the group's OWNING church. churchWriter() takes one church, which is what makes
    // multi-church belonging work: someone in three congregations passes for all three, because they are an
    // effective member of each. Never "which church is this person's?".
    //
    // Unknown group → keep the previous behaviour rather than refusing. GROUP_CHURCH is populated from the
    // group's own document, so every group a congregation actually reads from is known here; a group this relay
    // has never seen the document for is one nobody is subscribed to. Default-denying instead would turn a
    // wiped relay (scripts/relay-reset.sh) into a total chat outage until the console republished every group —
    // an outage risk taken on for no reachable attack. The siblings above refuse because a broadcast or
    // invite-only group is defined BY that document; an open group needs no such grant.
    if (g) { const gcp = GROUP_CHURCH.get(g); if (gcp) return churchWriter(e.pubkey, gcp); }
    return isMember;
  }
  if (k === 4) {   // NIP-04 direct message — safeguarding gate
    if (!isMember) return false;
    const target = (e.tags.find(t => t[0] === 'p') || [])[1];
    const targetHex = target ? (toHexPub(target) || target) : '';
    // If either party is a minor, the OTHER party must be cleared BY A CHURCH THAT GOVERNS THAT CHILD (both
    // directions; covers minor↔minor too, since neither is on an approved list). Relay-enforced, client can't
    // bypass. C2: the old rule consulted the relay-wide unions and let ANY configured church key (or any key
    // any church had declared a network) DM any child on the box — safeguardAllows() now scopes both the
    // clearance and the church-authority escape to the churches the child actually belongs to.
    if (!safeguardAllows(e.pubkey, targetHex)) return false;
    if (targetHex && !safeguardAllows(targetHex, e.pubkey)) return false;
    if (dmBlockedBetween(e.pubkey, targetHex)) return false;   // write-side mirror; the read check is the load-bearing one
    return true;
  }
  if (k === 7) return isMember;                                // reactions
  if (k === 1060) return false;                               // NIP-17 seals are never sent bare; only the 1059 wrap travels.
  if (k === 1059) {   // NIP-17 gift wrap — ADULT↔ADULT ONLY (docs/design/nip17-giftwrap-PHASE1-plan-2026-12-05.md C5/R1)
    // A wrap's author is a random one-time key, so e.pubkey (and the `isMember` above, which asks about it) means
    // nothing here: the sender is the CONNECTION's NIP-42 identity, and the church is the RECIPIENT's. Fail closed
    // on every doubt: no auth, no recipient, a recipient no church claims, or a sender outside that church.
    if (!authed) return false;
    const _wt = (e.tags.find(t => t[0] === 'p') || [])[1];
    const _wh = _wt ? (toHexPub(_wt) || '') : '';
    if (!_wh) return false;
    const _wcps = CHURCH_PUBS.has(_wh) ? [_wh] : churchesOf(_wh);
    if (!_wcps.length) return false;
    // same notion of "member" as kind-4's isMember (a church key, or an effective member), scoped to the recipient's church
    if (!_wcps.some(cp => (CHURCH_PUBS.has(authed) && authed === cp) || (MEMBERS.has(authed) && memberIn(authed, cp)))) return false;
    // Minors keep to kind-4, whose read-gate safeguard is load-bearing: a wrap is refused if EITHER end is a minor anywhere.
    if (minorGoverningChurches(authed).length || minorGoverningChurches(_wh).length) return false;
    if (dmBlockedBetween(authed, _wh)) return false;
    return true;
  }
  return isMember;                                               // anything else: members only
}
// read-gate (NIP-42): an invite-only group's messages are served only to a connection that has proven
// (via AUTH) it belongs to that group's member list (or is the church/network). Everything else is public.
// Is `who` an EFFECTIVE member of church cp — joined, not blocked, and admitted where the church gates joins?
// The same rule the kind-30078 branch applies; hoisted so the kind-0/1/5/7 gates cannot drift from it.
function effMemberOf(who, cp) {
  if (!who || !cp) return false;
  const md = MEMBER_DOCS.get(cp);
  const gated = REQUIRE_APPROVAL.has(cp), admitted = ADMITTED_BY.get(cp);
  return !!(md && md.has(who)) && !blockedBy(who, cp) && (!gated || !!(admitted && admitted.has(who)));
}
// APPROVED members, summed per hosted church — the dashboard's "Members" tile (/stats). Uses effMemberOf(), the
// relay's one definition of "is a member of this church" (joined, not blocked, admitted where the church gates
// joining), so it can never disagree with who this box actually lets in. It sums over every REGISTERED church
// (CHURCH_PUBS), all of them. That is NOT the same set as the "Churches" tile beside it, which counts churches
// with data in the store (event-store.mjs qByChurch, capped at 8) — on a box hosting more than 8 churches, or
// holding data for a church it no longer registers, the two tiles cover different churches.
function approvedMemberCount() {
  let n = 0;
  for (const cp of CHURCH_PUBS) for (const pk of (MEMBER_DOCS.get(cp) || EMPTY_SET)) if (effMemberOf(pk, cp)) n++;
  return n;
}
// May `authed` read content belonging to church cp at all? The church itself, a network it belongs to, one of
// its current stewards, or an effective member.
function churchReader(authed, cp) {
  return !!authed && !!cp && (authed === cp || stewardCan(authed, cp, 'any') || effMemberOf(authed, cp));   // N1: no networkOf
}
// AUDIT-2026-07-30 S3: is `pub` a child ACCORDING TO CHURCH cp? Whether someone is a child is a judgement only
// their own church makes — the relay-wide MINORS union is every church's list merged, so consulting it lets any
// co-tenant church silence a named person everywhere on the box. safeguardAllows() and the kind-1 child-safe
// check were already scoped for exactly this reason (REVIEW-2026-07-20 B4); hoisted here so the remaining call
// sites cannot drift back onto the union.
function minorOf(pub, cp) {
  const m = cp && MINORS_BY.get(cp);
  return !!(m && m.has(pub));
}
// AUDIT-2026-07-30 S1-S4: the WRITE-side question, for accept(). The set of principals who may act for a church
// is the same on both sides, so this DELEGATES rather than restating the rule — two copies of an authorization
// predicate is how the shared-rules module had already drifted by the time it was written (commit e26accf). The
// separate name exists because `churchReader` at a write site reads as a mistake; if read and write authority
// ever genuinely diverge, split it THEN, with a test for each side.
//
// The one thing this must never become is "which church does this person belong to?" — belonging is not
// exclusive. A person may be a member of several churches and of a church network, so the question is always
// asked of ONE named church: they pass for the churches they belong to and fail for the rest.
function churchWriter(pub, cp) {
  return churchReader(pub, cp);
}
// N5a: may `authed` read the network `np`'s OWN content of this `kind` ('announcements' | 'events')? Yes IFF there is a church cp such that
// cp JOINED np, cp's join doc consented to this scope (absent scopes = the narrowest = nothing), and authed is a reader of cp
// (churchReader: the church, its stewards, an effective member). A child of that church is NOT served (owner 2026-10-21: trust the
// church's markings; an outside party's notice is not put in front of a marked young person). Block is re-checked per church.
//
// THE DIRECTION MATTERS, AND IT IS WHY THIS DOES NOT BREACH THE WALL: networkOf here asks whether a church's PEOPLE may read the
// NETWORK's documents. It never lets the network key read anything of the church. This is deliberately a SEPARATE predicate:
// churchReader / leaderOf / the member catch-all have no network term and must not gain one.
// Callers: canRead's NETANN_D/NETEVENT_D branch only.
function netReader(authed, np, kind) {
  if (!authed || !np || !NETWORKS.has(np) || CHURCH_PUBS.has(np)) return false;
  for (const [cp, nets] of NETWORKS_BY) {
    if (!nets.has(np) || !networkOf(np, cp)) continue;
    const sc = (NETWORK_SCOPES_BY.get(cp) || new Map()).get(np);
    if (!Array.isArray(sc) || !sc.includes(kind)) continue;
    if (blockedBy(authed, cp) || minorOf(authed, cp)) continue;
    if (churchReader(authed, cp)) return true;
  }
  return false;
}
// BLOCK MEANS NO PRIVATE ACCESS, AND A DIRECT MESSAGE IS PRIVATE ACCESS (owner 2026-10-02 / confirmed on a device 2026-10-14).
// Commit 32bcd2b (2026-09-15) removed the AUTH-time ban the kind-4 read path silently relied on and never replaced it
// for that path, so a blocked member kept receiving and sending DMs. True if EITHER party is blocked by any church the
// OTHER belongs to — symmetric, because refusing only a blocked READER leaves a blocked SENDER an inbound channel.
// Scoped to the peer's own churches, never relay-wide: someone blocked by church A may still DM a member of unrelated B.
// Block does not prune membership, so churchesOf(x) still lists the church that blocked x; this works regardless.
// KNOWN BOUNDARY: if the peer is a church key or a steward who is not a congregation member, churchesOf(peer) is empty
// and no block is consulted for that pairing. Two member adults of one church (the confirmed case) are covered.
// Users: canRead's kind-4 branch (read; makes DMs already on disk inert) and accept()'s kind-4 gate (write; supplement,
// cannot stand alone because it does nothing about stored events).
function dmBlockedBetween(a, b) {
  if (!a || !b) return false;
  for (const cp of churchesOf(b)) if (blockedBy(a, cp)) return true;
  for (const cp of churchesOf(a)) if (blockedBy(b, cp)) return true;
  return false;
}
function canRead(e, authed) {
  if (e.kind === 1059) {   // NIP-17 gift wrap: its envelope is the p-tag recipient and nothing else. Recipient-only; never to a minor recipient (they use kind-4).
    const _rt = (e.tags.find(t => t[0] === 'p') || [])[1];
    const _rh = _rt ? (toHexPub(_rt) || '') : '';
    if (!authed || !_rh || authed !== _rh) return false;
    if (minorGoverningChurches(_rh).length) return false;
    return true;
  }
  if (e.kind === 4) {
    const target = (e.tags.find(t => t[0] === 'p') || [])[1];
    const targetHex = target ? (toHexPub(target) || target) : '';
    // SAFEGUARDING (deny to EVERYONE, incl. the parties): never serve a stored minor↔non-cleared-adult DM.
    // Checked first so delivery can't override it. C2: this used the relay-wide MINORS/APPROVED unions and a
    // `churchParty` escape that any configured church key satisfied — so a self-registered church could both
    // clear itself for other churches' children AND DM them directly. Now evaluated per governing church.
    if (!safeguardAllows(e.pubkey, targetHex) || (targetHex && !safeguardAllows(targetHex, e.pubkey))) return false;
    // DEANON Finding 1: a DM's ENVELOPE (sender pubkey + recipient p-tag + timing) is cleartext even though the
    // content is NIP-04-encrypted. Serving it to anyone let an anonymous observer who reaches the relay reconstruct
    // the church's PRIVATE COMMUNICATION GRAPH (who DMs whom, when) — arrest-list-grade metadata, and it unmasks
    // "anonymous" members. Restrict delivery to an ENDPOINT of the conversation. Members always NIP-42-auth, so a
    // recipient still receives their DMs (the auth-challenge trigger fires on a withheld kind-4). NIP-17 gift-wrap
    // is the eventual fix that also hides the graph from the relay ITSELF; this closes the anon-harvest today.
    if (!authed || !(authed === e.pubkey || authed === targetHex)) return false;
    if (dmBlockedBetween(e.pubkey, targetHex)) return false;   // see dmBlockedBetween: block is symmetric for DMs
    return true;
  }
  if (e.kind === 30078) {
    const d = (e.tags.find(t => t[0] === 'd') || [])[1] || '';
    // A BLOCKED READER IS ANONYMOUS FOR THAT CHURCH'S DOCUMENTS (sim finding 1; owner, 2026-10-02: "Block means NO
    // private access of any kind"). Every grant below that is not "effective member" — stewardCan() (a delegate's
    // reads), careAdmin() (the care team's roster), childCareReader()/approvedIn() (the cleared-adults list), the
    // minors:/guardians:/clearance:/guardnotice: branches, the care-request branches — asked who the reader IS and never
    // whether the church had BLOCKED them; only effMemberOf did. So a blocked care-team member, cleared adult or
    // delegate went on being served help requests, children's lists and parent links. Rather than add a block check
    // to each grant, the reader is demoted to "no one signed in" for this church's documents, once, here — which
    // is also why NONE of those grants (stewardCan, careAdmin, approvedIn) is edited: grantorOk() asks stewardCan of
    // whoever WROTE a roster, and a block there would silently revoke every roster a since-blocked steward wrote.
    //
    // THE REST IS UNTOUCHED ON PURPOSE. Per church: blockedBy(pub, cp) asks the church that owns THIS document, so a
    // ban by A never reaches B (one-churchs-ban-is-not-every-churchs.test.mjs). A document the reader AUTHORED passes
    // this check as it always did (authed === e.pubkey; the REQ scan separately withholds a blocked AUTHOR's events,
    // which is older and unchanged), and public documents (joinpolicy, relay-net) stay public, because a demoted
    // reader falls to exactly the anonymous branches below. canRead's three callers — the live broadcast, the REQ scan and the
    // NIP-42 replay — all pass through here, so one place covers all three.
    // A BLOCKED MEMBER MAY READ THE DOCUMENT THAT BLOCKS THEM (and only that). The member app's _checkIfBlocked() must
    // confirm that a "blocked" refusal is real before it resets the app; without this the demotion below hides the
    // list from the very person it names and the app never learns. Tightly scoped: only d=blocked:<cp>, only when the
    // event is AUTHORED BY that church key (cp), and only when the reader is on that church's list. Returns here.
    if (authed && d.startsWith(BLOCKED_D)) {
      const bcp = d.slice(BLOCKED_D.length);
      if (bcp && e.pubkey === bcp && blockedBy(authed, bcp)) return true;
    }
    if (authed && authed !== e.pubkey) {
      const rcp = d.startsWith(SAFE_D) ? d.slice(SAFE_D.length) : owningChurch(e, d);
      if (rcp && blockedBy(authed, rcp)) authed = null;
    }
    if (d.startsWith(SAFE_D)) {   // a member's safety response: only the author, the check's CREATOR (p-tag), and the church + its stewards/care-admins may read it (content is NIP-44-encrypted to the creator)
      const cp = d.slice(SAFE_D.length);
      const p = (e.tags.find(t => t[0] === 'p') || [])[1]; const pHex = p ? (toHexPub(p) || p) : '';
      // C3: `CHURCH_PUBS.has(authed)` was unscoped — ANY configured church key read every OTHER church's
      // safety responses. Scope it to the church this response belongs to.
      return !!authed && (authed === e.pubkey || authed === pHex || authed === cp || stewardCan(authed, cp, 'care') || careAdmin(authed, cp));
    }
    if (d.startsWith(CAREREQ_D)) {   // a member's private ask-for-help — CARE-TEAM ONLY (mirror SAFE_D), never served to the whole church
      // AND NEVER A COPY WRITTEN AT SOMEBODY ELSE'S ID. The write gates above stop one being stored, but this
      // relay may already hold one from an older build, and a reader picks newest-wins between two copies at
      // one id. Refusing to SERVE it makes anything already on disk inert, so the fix does not depend on
      // having caught it on the way in.
      if (!carereqIdOk(e, d)) return false;
      const cp = owningChurch(e, d);
      if (!authed || !cp) return false;
      // SAFEGUARDING: A CHILD'S DISCLOSURE IS NOT CARE-TEAM BUSINESS. The follow-up thread (CARECHAT_D, just
      // below) has required youth clearance to read since it was written — but the REQUEST, which is the
      // disclosure itself and the most sensitive thing a child ever sends through this app, did not. It went
      // to every seat on the care rota. A care-team seat is a willingness to cook a meal or give a lift; it
      // is not a vetting check, and a church that has not cleared someone to be near children has said so.
      //
      // Same rule as the thread, deliberately: one answer to "who may deal with this child", used everywhere.
      // That is the church's cleared-adults list, a steward given the safeguarding job, a linked guardian, and
      // the church's own console — which stays open because the office must be a child's route of last resort.
      //
      // MINORS.has() was the relay-wide union, and using it here opened a hole of its own: a young person
      // marked as a child by church A, who also attends co-tenant church B, had their request in church B
      // served to NOBODY — not even B's console — because safeguardAllows demanded clearance from A. Their
      // phone said "sent", and nobody was ever coming. Ask the scoped question of the church the request was
      // actually made in.
      if (minorOf(e.pubkey, cp)) return authed === e.pubkey || childCareReader(authed, cp);
      return (authed === e.pubkey || authed === cp || stewardCan(authed, cp, 'care') || careAdmin(authed, cp));
    }
    if (d.startsWith(CAREREQSTATUS_D)) {   // a request's resolution — the care team AND the p-tagged requester (so the asker sees "approved"/"handled")
      const cp = owningChurch(e, d);
      const p = (e.tags.find(t => t[0] === 'p') || [])[1]; const pHex = p ? (toHexPub(p) || p) : '';
      if (!authed || !cp) return false;
      // …and the same for the RESOLUTION, which names the asker in a p-tag. Serving "handled" for a child's
      // request to an uncleared care-team member tells them that child asked for help, which is most of what
      // the gate above exists to withhold.
      if (pHex && minorOf(pHex, cp)) return authed === pHex || childCareReader(authed, cp);
      return (authed === e.pubkey || authed === cp || stewardCan(authed, cp, 'care') || careAdmin(authed, cp) || (!!pHex && authed === pHex));
    }
    if (d.startsWith(CARECHAT_D)) {   // a request thread message — the care team + the p-tagged asker + the author
      const cp = owningChurch(e, d);
      const p = (e.tags.find(t => t[0] === 'p') || [])[1]; const pHex = p ? (toHexPub(p) || p) : '';
      if (!authed || !cp) return false;
      // SAFEGUARDING: if the asker is a minor, the thread is the cleared people's and the child's. Same shape
      // as the request above, and for the same reason: this used to VETO on top of the care-team rule, so a
      // cleared adult with no care role could not read the reply thread of a conversation they were the only
      // person entitled to have. Replying privately "still worked" only for people who were both.
      if (pHex && minorOf(pHex, cp)) return authed === pHex || childCareReader(authed, cp);
      return (authed === e.pubkey || authed === cp || stewardCan(authed, cp, 'care') || careAdmin(authed, cp) || (!!pHex && authed === pHex));
    }
    // ── kind-30078 read policy: DEFAULT-DENY ──────────────────────────────────────────────────────
    // SECURITY-AUDIT-2026-07-20 C1. This gate used to be a DENY-list of private d-prefixes ending in a
    // world-readable `return true`, so any d-tag nobody remembered to enumerate was served to anonymous
    // clients. That shipped three separate leaks at once:
    //   • group:/roster:/request:/rota: — invite-only group membership (the allowlist is in the cleartext
    //     content) and serving rosters with real names bound to pubkeys;
    //   • the MyData docs (trinityone/highlights|bookmarks|settings) — accept() requires isMember to write
    //     one, so their AUTHORS are by construction the congregation: an anonymous REQ enumerated it;
    //   • trinityone/manna-* — disbursement envelopes, countable even though the content is sealed.
    // The 2026-07-13 fix closed exactly the prefixes THAT audit named and no more, which is precisely why
    // the same class of leak came back under different d-tags. A denylist cannot hold this line: every new
    // feature is a new leak until someone remembers to edit it. So the polarity is inverted — nothing is
    // served unless a rule below says it may be. A forgotten d-tag now fails CLOSED (a feature that doesn't
    // render) instead of OPEN (an arrest list).
    //
    //   1. your own event is always readable by you — MyData (highlights/notes/journal/prayer/settings)
    //      carries no church tag at all, so nothing else could authorise it;
    //   2. an explicit PUBLIC allowlist, justified doc by doc;
    //   3. otherwise: an authenticated effective member / steward / care-admin / the owning church itself.
    if (authed && authed === e.pubkey) return true;
    // PUBLIC: joinpolicy is a bare {approval:bool} with no PII, and a not-yet-joined member must read it
    // before they can join — it is the one document that legitimately precedes membership.
    if (d.startsWith(JOINPOLICY_D)) return true;
    // PUBLIC, and for exactly the same reason one level down (closed-network plan C4). This is the church's
    // own statement of WHICH RELAY BOXES ARE ITS NETWORK, and under the client gate a phone will not publish
    // to an address until it has read it — including the phone of somebody who has just scanned an invite
    // and is not a member of anything yet. Gate it behind membership and a self-hosting church's newcomer
    // can never publish their join to the church's own box, because the box will not tell them it is the
    // church's box until they have joined. That is the bootstrap deadlock, arriving through the relay.
    //
    // WHAT IT DISCLOSES, weighed rather than waved past: a list of RELAY PUBKEYS, an optional advisory URL,
    // and an alwaysOn flag. No member, no name, no content. The church's kind-10002 already publishes the
    // same church's relay ADDRESSES to anyone at all (`if (e.kind === 10002) return true` below), so this
    // reveals strictly less about where a church lives than what is already public.
    //
    // AND IT IS ENUMERABLE, which the first version of this note denied. It said "a reader must already know
    // the church's pubkey to ask for it" — untrue: RELAY_NET_D is a BARE d-tag with no <churchpub> suffix
    // (the compare above is an exact one), so a REQ carrying `#d: ['trinityone/relay-net']` and no `authors`
    // returns every church's document on a shared relay. Our own clients always pass `authors: [cp]`; a
    // stranger's need not. That does not change the decision — the already-public kind-10002 permits exactly
    // the same enumeration, one line down — but the sentence was doing work it had not earned, and a reason
    // that is false is worse than no reason at all.
    if (d === RELAY_NET_D) return true;
    // Resolve the owning church. <prefix><churchpub> d-tags carry it directly; church-authored docs are
    // self-identifying; steward-authored content names it in ['church']; member-authored replies
    // (rsvp:/reqreply:/unavail:/guardreq:/stewardreq:) p-tag it. If none of those resolve, we cannot prove
    // who the doc belongs to, so we cannot prove who may read it → deny.
    // N5a: NETWORK CONTENT, BEFORE the owningChurch deny below (a network-authored document names no church, so it would be denied there
    // for everybody). DEFAULT-DENY: served only through netReader. The author already returned at the top of this branch.
    if (d.startsWith(NETANN_D) || d.startsWith(NETEVENT_D)) {
      if (!NETWORKS.has(e.pubkey) || CHURCH_PUBS.has(e.pubkey)) return false;
      return netReader(authed, e.pubkey, d.startsWith(NETANN_D) ? 'announcements' : 'events');
    }
    // netkey:<np> -- the network's hop-1 envelope: the author (above) and a CHURCH KEY that joined that network. Never a member, never a
    // steward (a delegated console has no church key and never needs it), never a different network. A network-authored document.
    if (d.startsWith(NETKEY_D)) {
      const np = d.slice(NETKEY_D.length);
      if (!authed || np !== e.pubkey || !NETWORKS.has(np) || CHURCH_PUBS.has(e.pubkey)) return false;
      // AND THE CHURCH MUST BE ONE OF THE ENVELOPE'S RECIPIENTS (port audit 2026-11-19). Joining is one-sided -- any church on the box can
      // publish network:<np> -- so a joined-church test alone let any self-declared joiner read the RECIPIENT LIST (which churches the
      // network wrapped its key to). A church not in `keys` has nothing in it to unwrap, so this removes nothing it could use.
      let _hop1 = null; try { _hop1 = (JSON.parse(e.content || '') || {}).keys; } catch {}
      return networkOf(np, authed) && !!_hop1 && typeof _hop1 === 'object' && Object.prototype.hasOwnProperty.call(_hop1, authed);
    }
    // N5c / Option A: a church's JOIN DECLARATION (network:<np>, {joined, v, scopes}) is served to the network key it names. THE ONE AND
    // ONLY church document a network key may read (owner, 2026-11-18: the wall is final, with this single exception) -- the join fact and
    // the scopes the church consented to, so the network can learn which churches joined it and wrap its key to them. Every condition is
    // load-bearing: the reader IS the np in the d-tag, the author is a church key here, and that church's join is live. Otherwise fall
    // through UNCHANGED (to the ordinary member rule), so this adds a reader and removes none. churchReader / leaderOf / the member
    // catch-all still have no network term.
    if (d.startsWith(NETWORK_D)) {
      const np = d.slice(NETWORK_D.length);
      if (authed && authed === np && NETWORKS.has(np) && !CHURCH_PUBS.has(np) && CHURCH_PUBS.has(e.pubkey) && networkOf(np, e.pubkey)) return true;   // !CHURCH_PUBS.has(np): a church another church names a "network" is still a church, as in every other network check
    }
    const cp = owningChurch(e, d);
    if (!cp) return false;
    // A doc carrying ['church',<cp>] is served only while its author is the church or on <cp>'s CURRENT
    // signed roster — so a revoked steward's content stops being delivered (this check predates the rewrite
    // and is retained: it restricts, never grants).
    //
    // REVIEW-2026-07-20 B1: it must NOT apply to the member-writable doc types. Members church-TAG their own
    // care participation (careslot: "I'll bring Tuesday dinner", careskip: "I don't need help that day",
    // careavail: "I'm here to help") and their safety response — and an ordinary member is neither the church
    // key nor on the steward roster, so this returned false before the member/steward branch below was ever
    // reached. Effect: a steward opened a meal train and saw ZERO sign-ups, and the "here to help" register
    // was invisible to the church — every one of those docs readable only by its own author. The old code
    // never hit this because those prefixes returned earlier from the private-doc block; the rewrite removed
    // that early return. The revoked-steward concern doesn't apply to them anyway: they are members' own
    // events, authorised by authorship, not by delegated church authority.
    // NAME KEY + SEALED NAMES. Both are church-scoped and readable by that church's own people: the envelope
    // carries a copy of the key wrapped to each member, and the names are ciphertext to anyone without it.
    // Serving these to an outsider would defeat the point; withholding them from a member breaks every screen
    // that shows who said something.
    {
      const nkey = d.startsWith(NAMEKEY_D) ? d.slice(NAMEKEY_D.length) : d.startsWith(NAME_D) ? d.slice(NAME_D.length) : '';
      if (nkey) return churchReader(authed, toHexPub(nkey) || nkey) || (!!authed && authed === e.pubkey);
    }
    // SAFEGUARDING READS (AUDIT-2026-07-27). `minors:` is a cleartext list of which members are CHILDREN and
    // `guardians:` maps each child to their parents. Both were readable by any effective member — and joining is
    // a single self-signed publish on an open-join church, so a stranger could have the congregation's children
    // in one frame. The relay keeps reading them itself (safeguardAllows is unchanged); they are simply no
    // longer served to ordinary members. `approved:` — the adults cleared to work with youth — stays readable,
    // because a child's own app needs it to know who they may safely message, and it names leaders, not children.
    // Each member instead receives `clearance:<their pubkey>`, sealed to them, telling them only about THEMSELVES.
    {
      // MINORS: served to the church, its safeguarding stewards, care admins, AND cleared adults
      // (pilot 2026-12-01: a cleared youth worker needs to see which members are children in the
      // member app's directory). approvedIn() already excludes a minor from reading it. GUARDIANS
      // stays at the stricter gate — parent-child links are not needed for the directory labels.
      if (d.startsWith(MINORS_D)) {
        const cpM = d.slice(MINORS_D.length);
        if (cpM) return !!authed && (authed === cpM || stewardCan(authed, cpM, 'safeguarding') || careAdmin(authed, cpM) || approvedIn(authed, cpM));
      }
      const cpS = d.startsWith(GUARDIANS_D) ? d.slice(GUARDIANS_D.length) : '';
      if (cpS) return !!authed && (authed === cpS || stewardCan(authed, cpS, 'safeguarding') || careAdmin(authed, cpS));
      if (d.startsWith(CLEARANCE_D)) {
        const subj = d.slice(CLEARANCE_D.length);
        const ncp = (e.tags.find(t => t[0] === 'church') || [])[1] || '';
        if (authed && authed === subj) return true;                       // it is about you, and sealed to you
        return !!authed && !!ncp && (authed === ncp || stewardCan(authed, ncp, 'safeguarding') || careAdmin(authed, ncp));
      }
      // GUARDIAN NOTICES (2026-10-01). d=guardnotice:<parent>, church-signed (accept() admits no other author),
      // sealed to that parent; scripts/trinity-doc-types.mjs has always declared them `read: 'subject'`. This
      // branch did not exist, so they fell to the member rule below and EVERY authenticated member was served
      // every parent's notices — by author, by d-tag, by p-tag. The content is sealed, but the envelope is not:
      // which members are guardians of children in this church, and when each link changed, was a REQ away.
      // Served now to the parent it is addressed to, the church itself (its own events return true above),
      // and a steward the church gave the safeguarding job. Readers of guardnotice:, enumerated: the member
      // app's subscribeGuardianNotices (the parent, `#d: [guardnotice:<own key>]`); nothing in the console
      // reads them (it only writes, src/steward.src.js _sendGuardNotice); the relay itself reads none.
      if (d.startsWith(GUARDNOTICE_D)) {
        const subj = toHexPub(d.slice(GUARDNOTICE_D.length)) || '';
        if (authed && subj && authed === subj) return true;
        return !!authed && (authed === cp || stewardCan(authed, cp, 'safeguarding'));
      }
      // REVOKED-HELPER NOTICE (2026-11-05, helper-delegation). d=stewardrevoke:<removed helper pub>, church-signed,
      // content names the dropped key. SUBJECT-ONLY: it tells the removed helper they were revoked, and WHO was revoked
      // is itself private — a leak that would otherwise let any authenticated member list "who got dropped" by d-tag.
      // The church reads its own copy via the author's-own-event rule above (authed === e.pubkey), so no church/steward
      // clause is added here — that would re-open the member-visible leak. RETURNS in every path, never a fall-through
      // to the member grants below. Readers of stewardrevoke:, enumerated: the removed helper's own console
      // (src/steward.src.js subscribeStewardedChurches, `#d: [stewardrevoke:<own key>]`); nothing else reads it.
      if (d.startsWith(STEWARDREVOKE_D)) {
        const subj = toHexPub(d.slice(STEWARDREVOKE_D.length)) || '';
        if (authed && subj && authed === subj) return true;
        return false;
      }
      // GUARDIAN-LINK REQUESTS (owner, 2026-10-10). d=guardreq:<child>, authored by the parent, p-tagged to the
      // church and the child, content {child, parent} in the clear. This branch did not exist, so they fell to
      // the member rule below and every admitted member could list the church's parent/child pairs with one
      // `#p: [<church>]` REQ. Same readers as a guardian notice, plus the two people the request is about: the
      // parent who wrote it, the child its d-tag names (validated against the content in accept()), the church,
      // and a steward the church gave the safeguarding job. `cp` is owningChurch() — the p-tagged church.
      // Readers of guardreq:, enumerated: the member app's _rebuildFamily (the parent, `authors: [own key]`);
      // the console's subscribeGuardianRequests (`#p: [church]`, authed as the church key or, delegated, as a
      // steward's own key); nothing reads them as the child; the relay itself reads none.
      if (d.startsWith(GUARDREQ_D)) {
        const subj = toHexPub(d.slice(GUARDREQ_D.length)) || '';
        if (authed && (authed === e.pubkey || (subj && authed === subj))) return true;
        return !!authed && (authed === cp || stewardCan(authed, cp, 'safeguarding'));
      }
    }
    const ch = (e.tags.find(t => t[0] === 'church') || [])[1];
    const memberWritable = MEMBER_WRITABLE_D.some(p => d.startsWith(p));
    // A care need (NEED_D) is authored by church / steward / care-team admin / member — accept() gates the
    // write. So, like the member-authored docs above, its read authority is NOT the author's LIVE steward
    // status, and a need shouldn't vanish because the steward who logged it was later revoked. Without this
    // exemption the retraction returned false for every need a CARE-ADMIN or MEMBER opened (neither is in the
    // steward roster), hiding it from EVERYONE — the church and care team included. Sibling of B1, which
    // exempted the sign-ups but missed the need itself. The need's PII is sealed and the authed branch below
    // still restricts readers to effective members of cp, so serving the clear half here is the design.
    // THE CHURCH BOOKS are exempt for a different and stronger reason. The journal is APPEND-ONLY and the
    // relay pins every entry to an exact next sequence number, so entries can never be rewritten — which means
    // a removed treasurer's entries cannot be re-authored by anyone. Retracting them instead DELETES history:
    // the church opens its accounts and finds the months that treasurer served simply missing, with the
    // surrounding sequence numbers still there. Nothing about a person leaving makes the money they recorded
    // untrue, and an accounts system that silently drops entries when staff change is not an accounts system.
    // Their FUTURE writes are already refused by accept(); this is only about continuing to serve the past.
    // THE CHILDREN'S REGISTER, for the same reason and with more at stake. This commit is the first that lets
    // a delegated steward write a check-in at all, so it is also the first where retraction can reach one.
    // The crèche volunteer stands down — or is simply re-scoped to a different capability — and every record
    // they ever wrote stops being served TO THE CHURCH ITSELF: children currently marked present disappear
    // from the register mid-session, and the history of who was collected by whom goes with them.
    //
    // A safeguarding record is evidence. It does not stop being true because the person who wrote it left,
    // and a register that quietly drops entries when a rota changes is worse than no register, because
    // nobody can tell it has happened.
    // 'finance/' — the WHOLE module, not just the journal. Exempting the journal alone leaves the entries
    // served and useless: the chart of accounts, the funds and the settings are steward-writable too, so a
    // departed treasurer takes those with them and the ledger then replays against accounts that no longer
    // exist ("unknown account a1", "sequence gap: expected 1, got 2"). The church still opens its books to
    // find the months missing, by a different route. Every finance/ document is church-or-finance-steward
    // writable at the door, so retaining them is the same judgement in every case.
    // …AND A CHECK-IN WITHDRAWAL, from an author who has since LEFT THE ROSTER. checkinPermitted() honours a
    // withdrawal for ever (F3: it can only refuse), so the person's phone must be handed it too — otherwise a
    // lead who moved on leaves the church's older clearance as the newest document that phone can see, and it
    // says "cleared" while the desk refuses (audit of 9f17160, 2026-09-11). Tombstones only; the CLEARANCE half
    // is decided below, in the CHECKINPERM_D branch, and a removed steward's clearance is rightly withheld.
    const checkinWithdrawal = d.startsWith(CHECKINPERM_D) && ((e.tags || []).some(t => t[0] === 'deleted') || !e.content);
    // …AND THE LIST OF WHO IS ALLOWED IN. The owner's decision, 2026-09-16, in his words: "approved members
    // must always survive a steward leaving."
    //
    // WHY IT IS ONLY NOW REACHABLE. A delegated steward's approvals used to go out with no ['church'] tag at
    // all (src/steward.src.js, setAdmitted), so `ch` was empty and this retraction never looked at them — at
    // the price of no reader ever finding them either. Tagging them is the fix above; it also walks them
    // straight into this rule, and the tag on its own would be worse than the bug. A church that gates joins
    // reads this document to decide who may be there. Retract one and the church silently reverts to an older
    // allowlist the moment a delegate stands down: everyone that person admitted since is back at "Waiting to
    // be let in", on a relay that restarts itself, with nothing said to anybody.
    //
    // IT IS THE SAME JUDGEMENT AS THE FOUR ABOVE, and the same one accept() is not asked to make. A register
    // that quietly drops entries when a rota changes is worse than no register, because nobody can tell it has
    // happened — that sentence was written for care needs and it is truer here, because an approval is what
    // stands between a person and their own church's corpus.
    //
    // WHAT IT COSTS, SAID PLAINLY RATHER THAN WAVED AT: a steward who admits somebody on their way out
    // survives too, until the church rewrites the list. That is exactly the trade already accepted for the
    // books and the children's register, and it is the correctable direction — a name the church did not want
    // is visible on the Members screen and one press away from being blocked, which is a separate document and
    // a separate gate this rule does not touch. Losing real entries is silent, and no press fixes it.
    //
    // THIS IS A READ GATE AND CHANGES NOTHING THAT IS ACCEPTED OR STORED. `retractionExempt` has exactly one
    // reader — the line below it — and accept() does not consult it. So a departed steward may still write
    // NOTHING more (accept()'s ADMITTED_D branch is untouched: leaderOf(cp) || stewardCan(…,'members')), and
    // no ingest rule gains a new question. That is what keeps this out of the family of the 2026-08-20
    // incident, where replaying a WRITE gate over an /import deleted a church's whole finance journal: this
    // adds no door, opens no door, and deletes nothing. It only stops withholding what is already on disk.
    const retractionExempt = memberWritable || d.startsWith(NEED_D) || d.startsWith('finance/') || d.startsWith(CHECKIN_D) || checkinWithdrawal
      || d.startsWith(ADMITTED_D);
    // 'any', deliberately, and NOT this document's own capability. This asks whether the author still acts
    // for the church at all, so that narrowing a delegate to Finance does not make every group they ever
    // created stop being served to the congregation. An owner who writes them an EMPTY capability list is
    // saying "nothing", and that reads the same as removing them — which is today's behaviour for removal.
    if (ch && !retractionExempt) { if (!(e.pubkey === ch || stewardCan(e.pubkey, ch, 'any'))) return false; }
    // …BUT AN ALLOWLIST COPY IS SERVED ONLY IF THIS RELAY HONOURS IT (item D): the church's, a current steward's, or one
    // it receipted from a steward (ADMITTED_RECEIPTS). Phones and consoles count every copy they are served, so this
    // is what keeps an /import-planted copy from a non-steward off them. Keyed on the d-tag's church, not the tag.
    if (d.startsWith(ADMITTED_D)) { const acp = d.slice(ADMITTED_D.length); if (!(e.pubkey === acp || stewardCan(e.pubkey, acp, 'any') || _admittedReceipted(acp, e))) return false; }
    if (!authed) return false;
    // ══ THE CHURCH'S BOOKS ARE NOT THE CONGREGATION'S ═════════════════════════════════════════════════════
    //
    // Until this line existed, `finance/` had NO read rule at all: it fell straight through to the ordinary
    // effective-member test at the foot of this function. Measured on a live relay, 2026-09-16, as an
    // ordinary member of the church — not a steward, not the treasurer:
    //
    //     finance/journal:1  served     finance/account:a1  served
    //     finance/journal:2  served     finance/settings    served
    //
    // with an anonymous client and a member of no church both getting zero in the same run. So the boundary
    // the box was drawing was "any authenticated member of this church", and scripts/trinity-doc-types.mjs
    // had declared all four of these `read: 'church'` the whole time — a description of a rule that was
    // never written. The code won, so the declaration was false; this makes it true.
    //
    // WHAT WAS LEAKING, weighed rather than waved at, because overclaiming it would be worse than the bug.
    // Every entry is sealed with the FINANCE capability key, wrapped to the church and to stewards holding
    // Finance and to nobody else, so a member could not read one amount. What a member could read is the
    // SHAPE of the books, in the clear, off the address and the created_at: how many entries the ledger
    // holds, when each was written, how often the treasurer posts, and which accounts and which funds exist.
    // For a congregation under lawful pressure — the pilot's own threat model — that is a map of the church's
    // money without a penny of it, and it is not a thing the church ever chose to publish.
    //
    // IT MIRRORS THE WRITE GATE, deliberately and exactly. accept()'s finance branches admit
    // `e.pubkey === cp || stewardCan(e.pubkey, cp, 'finance')`. Both sides now name the same principals, so
    // there is one answer to "whose books are these" instead of two that can drift apart.
    //
    // stewardCan, NOT stewardCanExplicitly, AND THAT IS NOT AN OVERSIGHT. CAP_KEYS.finance in
    // src/steward.src.js is `legacy: true, explicit: false`: a steward appointed before capabilities existed
    // ALREADY HOLDS THE BOOKS' KEY today, because the envelope is wrapped to them. An explicit-only read gate
    // would therefore blind a working treasurer the moment her church's relay updated — she would open the
    // accounts to an empty page, with no error and nothing to tell her the box was withholding it. That is an
    // availability failure dressed up as a security improvement, and it is the exact thing stewardCan()'s
    // compatibility branch exists to prevent. (The register's key is `explicit: true` and is gated with
    // stewardCanExplicitly a few lines down; the two rules differ because the two keys differ.)
    //
    // WHO IS NARROWED BY THIS, said plainly: an ordinary member, and a steward whose church ticked them for
    // something that is not Finance. The second is a real change and it is the right one — a church that
    // writes a capability list has said what each steward does, and a safeguarding lead is not the treasurer.
    //
    // IT RETURNS — no fall-through to the ordinary effective-member rule at the foot of this function. That
    // fall-through IS the defect, here and in the helper grant before it (2026-09-09, measured on a live
    // gateway): a branch that narrows a document and then falls through serves it to everybody anyway.
    //
    // PLACED AFTER retractionExempt HAS DONE ITS WORK, which is load-bearing and must not be tidied. The
    // exemption above keeps serving a DEPARTED treasurer's entries; without it the church opens its accounts
    // and the months that treasurer served are simply missing, with the sequence numbers either side still
    // there. This rule decides WHO reads them, not WHETHER the past survives, and the two must stay separate.
    //
    // THE WHOLE MODULE, not just the journal: `finance/account:`, `finance/fund:` and `finance/settings` are
    // the chart of accounts, the fund list and the currency, and gating the entries alone would leave most of
    // the same disclosure readable by another route. Note this is `finance/` with a slash, so
    // `trinityone/financekey:` — the per-recipient key ENVELOPE — is untouched and stays readable by members,
    // as every other key envelope is: a recipient can only ever unwrap their own slot.
    // ══ A DONOR RECORD IS NOT THE CONGREGATION'S, AND IT IS NOT THE NETWORK'S EITHER ═════════════════════
    //
    // ⚠ OWNER DECISION 2026-11-18: A JOINED NETWORK KEY READS NO FINANCE AT ALL. Until then the generic finance/
    // read below also served aggregate finance (journal/accounts/funds) to a network peer, "deliberately" (owner
    // 2026-10-30 / 2026-11-07). That is REVERSED: the generic read is now `authed === cp || stewardCan(authed, cp,
    // 'finance')`, so donor/contact/invoice/bill/billapproval below and the aggregate docs share one audience. The
    // per-kind branches are kept, not folded in, so a later change to the generic rule cannot silently re-open the PII
    // kinds. Wherever a comment below says a network peer "is served aggregate finance", read it as HISTORY.
    //
    // finance/donor:<id> (Phase 4b) holds a donor's NAME, address, postcode and — via the opaque donorId tagged
    // on giving postings — who gave what. It is the single most sensitive finance doc in the app. Before
    // 2026-11-18 the generic finance/ read below served aggregate finance (journal/accounts/funds) to a NETWORK PEER
    // church; for donor PII that was a disclosure the church never made. So
    // this branch sits ABOVE the generic one and DROPS networkOf: a donor record is served to the CHURCH KEY or
    // a FINANCE STEWARD, and to NOBODY ELSE — never a network peer, and (because this returns, like the finance
    // branch, before the any-steward short-circuit far below) never a members/safeguarding/care steward either.
    // It must RETURN; a branch that narrows a doc and falls through serves it to everyone anyway (the 2026-09-16
    // finance defect). WRITE is unchanged — the generic finance/ write prefix (church key or a finance steward)
    // already covers it, and members cannot write it. This is the ONLY relay rule Phase 4b changes.
    if (d.startsWith(FIN_DONOR_D)) return authed === cp || stewardCan(authed, cp, 'finance');
    // finance/contact:<id> (Phase 5) holds CUSTOMER PII (a hall-hirer's name + address). By the owner's decision
    // (2026-10-30) it is narrowed EXACTLY like finance/donor: this branch sits ABOVE the generic finance/ read
    // and DROPS networkOf, so a network-peer church served aggregate finance is NOT served a contact. It MUST
    // return (a branch that narrows then falls through serves it to everyone — the 2026-09-16 finance defect).
    // WRITE is unchanged (the generic finance/ write prefix already covers it).
    if (d.startsWith(FIN_CONTACT_D)) return authed === cp || stewardCan(authed, cp, 'finance');
    // finance/invoice:<id> (Phase 5) and finance/bill:<id> (Phase 6) embed a PARTY NAME — a hall-hirer on the
    // invoice, a supplier on the bill. By the owner's decision (2026-10-30) they are narrowed EXACTLY like
    // finance/donor + finance/contact: these branches sit ABOVE the generic finance/ read and DROP networkOf, so
    // a network-peer church served aggregate finance (journal/account/fund) is NOT served an invoice or a bill.
    // Each MUST return (a branch that narrows then falls through serves it to everyone — the 2026-09-16 finance
    // defect). WRITE is unchanged (the generic finance/ write prefix already covers both).
    // finance/billapproval:<billId>:<approverhex> is now narrowed the SAME way, reversing the earlier
    // "not PII, stays generic" note. OWNER'S DECISION 2026-11-07: the doc links an APPROVER's finance-steward
    // pubkey to a specific bill, and that approver↔bill linkage must NOT reach a network-peer church served
    // aggregate finance — only the church key or a finance steward may read it. So its branch sits ABOVE the
    // generic finance/ read and DROPS networkOf, exactly like donor/contact/invoice/bill. It MUST return (a
    // branch that narrows then falls through serves it to everyone — the 2026-09-16 finance defect). WRITE is
    // unchanged: the generic finance/ write prefix + the signer==approver bind in accept() already cover it.
    if (d.startsWith(FIN_INVOICE_D)) return authed === cp || stewardCan(authed, cp, 'finance');
    if (d.startsWith(FIN_BILL_D)) return authed === cp || stewardCan(authed, cp, 'finance');
    if (d.startsWith(FIN_BILLAPPROVAL_D)) return authed === cp || stewardCan(authed, cp, 'finance');
    if (d.startsWith('finance/')) return authed === cp || stewardCan(authed, cp, 'finance');
    // ══ THE CHECK-IN DOCUMENTS DECIDE THEIR OWN READERS, AND THEY DECIDE THEM *FIRST* ═════════════════════
    //
    // MOVED ABOVE THE GENERAL STEWARD SHORT-CIRCUIT, 2026-09-11, and the move IS the fix. These four branches
    // sat BELOW `stewardCan(authed, cp, 'any') || careAdmin(authed, cp)`, so for anyone that line admitted
    // they were dead code: a Finance-only treasurer, a Groups-&-rotas volunteer, a Members steward and every
    // care-team admin were served the whole children's register and every arrival. checkinReader() (defined
    // beside checkinHelperOf, with the full reasoning and the caller list) is the church-level half, and it
    // is NARROWER than the line below on purpose — safeguarding stewards only, and no care admin.
    //
    // ⚠ WHAT `git show` SHOWS, said here because the commit message first got it wrong. The general
    // short-circuit below is MOVED — it now sits about 180 lines further down the file than it did — and it
    // is BYTE-IDENTICAL, so its behaviour for every other document is unchanged. "Untouched" was the wrong
    // word for a line the diff relocates, and the property that matters is not that it was not edited but
    // that nothing else moved across it: the only prefixes that changed side are the four check-in ones.
    // An independent 17-persona × 29-document matrix against a live gateway measured exactly 35 changed
    // cells, all 35 in the check-in documents, all 35 one-to-zero, none on roster/stewards/minors/guardians/
    // group/rota/runsheet/careteam/carereq/care/approved/service/event/careavail or any key envelope.
    //
    // WHY THE ORDER IS THE WHOLE THING, said plainly so nobody re-sorts this function: a `return true` that
    // runs earlier is not a grant a later rule can take back. Any future reader who is tempted to move these
    // back down, or to add a check-in prefix to a rule above this line, is re-opening the same defect.
    //
    // ONE PROPERTY EVERY BRANCH BELOW HOLDS AND MUST KEEP: each one RETURNS. None falls through to the
    // ordinary effective-member rule at the foot of this function — that fall-through is the defect the
    // helper grant carried until 2026-09-09, measured on a live gateway, and it is why the floor here is
    // default-deny rather than a tidy convention.
    if (d.startsWith(CHECKIN_D) || d.startsWith(CHECKINARRIVAL_D)
        || d.startsWith(CHECKINPERM_D) || d.startsWith(CHECKINHELPER_D)) {
      if (checkinReader(authed, cp)) return true;
    }
    // THE CHILDREN'S REGISTER IS NO LONGER SERVED TO THE WHOLE CONGREGATION.
    //
    // Until 2026-09-09 `checkin:` had no read rule at all: it fell through to the ordinary effective-member
    // test at the bottom of this function, and scripts/trinity-doc-types.mjs said so outright — "Members see
    // ciphertext, and the EXISTENCE of check-ins is visible to them." That was defensible while the only key
    // that opened one was held by the church and its safeguarding stewards. The helper capability makes it
    // indefensible: a helper key is scoped to ONE SESSION, and a register whose ciphertext every member of the
    // church is already holding cannot be re-scoped by any gate afterwards. A key that expires is worth
    // nothing if the ciphertext it opens was handed out to everybody in advance.
    //
    // WHO IS ADMITTED, decided rather than inherited:
    //   • the church, its network, and a steward the church ticked for SAFEGUARDING — checkinReader(), a few
    //     lines above, and no longer the general steward short-circuit. UNTIL 2026-09-11 THIS BULLET READ
    //     "the church, its network, ANY steward and a care admin", and said of it: "a Finance-only steward
    //     still receives the ciphertext, exactly as they do today… Out of scope here, and named so it is not
    //     mistaken for having been fixed." That is the defect this branch's move fixes. What was named as
    //     harmless-because-sealed was not: `['p',<guardian>]` and `['session',<sid>]` are CLEARTEXT, so a
    //     treasurer could read a named parent's attendance history off the tags without opening anything.
    //     TICKED, AND NOT MERELY UNSCOPED — stewardCanExplicitly, owner's decision 2026-09-12. A steward
    //     with no capability list has never been given the register KEY (CAP_KEYS.checkin is explicit), so
    //     serving them the ciphertext only ever handed over the cleartext-tag inference. See checkinReader.
    //   • an IN-WINDOW HELPER of the session this record names. Not any helper: the session in the record's
    //     ['session'] tag has to be one they hold, now.
    //   • THE GUARDIAN THE RECORD NAMES. §7 of the design: "most children getting checked in, will not have a
    //     phone", so the record hangs off the guardian's key, not the child's, and a ['p'] tag is how it says
    //     whose child this is. That is the entire mechanism by which a parent sees their own child's record
    //     and provably not another family's — there is nothing to compare against `guardians:` when the child
    //     has no pubkey to appear in it.
    //   • and, for the older young person who DOES have an account, THAT PERSON'S GUARDIAN — read out of the
    //     church's own parent-child map IN ONE DIRECTION, via guardianOfIn(). This asked guardianLinkedIn()
    //     until 2026-09-09, which matches EITHER way round, so "a guardian of the person named" also matched
    //     "a sibling of the person named": a second child of the same parent who is in `guardians:` and not in
    //     `minors:` was served the family's other check-in record, with minorOf() the only thing left standing
    //     between them. That guard is kept as a second refusal, not as the gate.
    //
    // AND NOBODY ELSE — including an ordinary member, which is the change. Nothing in the shipped product
    // reads `checkin:` as an ordinary member (the register is a console screen and there is no member-app
    // reader yet), so this narrows no working feature; it narrows what a member could ASK for.
    // A HELPER MUST BE ABLE TO FETCH THEIR OWN SESSION KEY. The grant is a key envelope like every other one
    // (carekey:, namekey:, mediakey:, checkinkey:) and those are all served to effective members, because a
    // recipient can only ever unwrap their own slot. This one needs one clause more: a rota volunteer helping in
    // the creche is normally a member, but the write gate above does NOT require it — a delegated helper who is
    // not on the congregation's roll is a real case (the same reason the checkin: write rule admits a delegated
    // steward who is not a member). Without this, such a helper would be granted the register by the church and
    // then refused the key that opens it, and the failure would look like an empty room rather than a gate.
    //
    // It discloses nothing to the person it discloses it to: a pubkey named in the grant already knows it is
    // named there, and the session key is NIP-44-wrapped per recipient, so the rest of the envelope is opaque
    // to them. The window is deliberately NOT applied here — a helper reading their key ten minutes early is
    // how a Sunday actually starts, and the key is useless without the records, which ARE window-gated.
    //
    // AND NOBODY ELSE — IT RETURNS. Until 2026-09-09 this branch granted the named helper and then FELL
    // THROUGH to the ordinary effective-member rule at the bottom of this function, so the grant was served to
    // the whole congregation. Measured against a live gateway on this branch, with `rota-settings` set to
    // `visibility: 'stewards'`: an ordinary member was correctly refused `rota:` and was still handed
    // `checkinhelper:<session>` in full — the cleartext `pubs` array naming everyone rostered to children's
    // work that morning, and the keeper set readable off the `keys{}` object beside it.
    //
    // THAT SILENTLY REVERSES A DECISION THE CHURCH MADE. A steward who narrows rota visibility is saying "the
    // congregation does not get to see who is on which team"; publishing a second, ungated document carrying
    // the children's-work half of the same answer takes it back without telling anybody. The relay needs
    // `pubs` because it is what it enforces (the same reason `roster:` and `rota-settings` are cleartext); the
    // congregation does not need it at all.
    //
    // NOT CONDITIONAL ON THE ROTA SETTING, deliberately, and this is the part that matters. Gating this on
    // `ROTA_VIS` would mean a church that never opened that settings page — which is every church that exists
    // today, since the default is 'church' — keeps publishing the children's rota to everyone. The protection
    // a church gets should not depend on it having found a screen. This is the shape of the members-list rule
    // and of `careavail:`: withhold from the congregation, not from the people accountable.
    //
    // WHO STILL READS IT: the church, its network and a SAFEGUARDING steward, who returned true at
    // checkinReader() above (it was "any steward and a care admin" until 2026-09-11 — the envelope's cleartext
    // `pubs` array names everyone doing children's work that morning, which is not a treasurer's business any
    // more than the register itself is), and a pubkey NAMED IN THE GRANT ITSELF — including one who is not a
    // member of the congregation, which is the whole reason this branch exists. A helper reading a grant for a
    // session they are not on is now refused rather than served; they have no use for last week's envelope and
    // no client asks for one.
    //
    // ONE CONSEQUENCE FOR WHOEVER BUILDS THE SCREEN, recorded here rather than discovered there: a REVOKED
    // grant is dropped from CHECKIN_HELPERS by the ingest, so after a revocation this returns false for the
    // helper too — the tombstone is not delivered to the person it revokes. Nothing reads this document in
    // the member app today, so it breaks nothing now. When a helper screen exists it must learn its turn is
    // over from being REFUSED, loudly, at the moment it tries to use the register — which is what §8 of the
    // design asks for anyway ("fail LOUDLY at the moment of check-in") — and not from waiting for a document
    // it will never be sent.
    //
    // TWO CLAUSES ADDED 2026-09-09 WITH THE PERMISSION LAYER, and both are refusals:
    //
    //   • A LIVE PERMISSION IS REQUIRED. Being named in an envelope is no longer enough. Envelopes are issued
    //     ahead of time by machinery, so without this a person whose clearance was withdrawn on Tuesday would
    //     keep collecting keys for every Sunday a console had already run ahead and minted.
    //   • AND THE FETCH IS TIME-BOUNDED: from the session's `until` back to `from - KEY_LEAD_SECONDS`. Early
    //     fetch is still how a Sunday starts — ten minutes, or a fortnight — but a phone belonging to somebody
    //     cleared for the YEAR can no longer hoover up every envelope in one REQ. That is the blast radius the
    //     owner paid machinery for, enforced by this box rather than by a console's good judgement. A CLOSED
    //     session's envelope is refused outright, and costs nothing: its records are window-gated anyway, so
    //     there was never anything the key could open.
    if (d.startsWith(CHECKINHELPER_D)) {
      const byS = CHECKIN_HELPERS.get(cp);
      const g = byS && byS.get(d.slice(CHECKINHELPER_D.length));
      if (!g || !authed || !g.pubs.has(authed)) return false;
      if (!checkinPermitted(authed, cp)) return false;
      const t = Math.floor(Date.now() / 1000);
      return t >= g.from - KEY_LEAD_SECONDS && g.until != null && t <= g.until;
    }
    // A PERMISSION IS NOT SERVED TO THE CONGREGATION. It names the church's cleared safeguarding team, which is
    // exactly what a church narrowing its rota visibility said the congregation does not get to see — the same
    // reasoning, at the same size, as the grant rule above, and NOT conditional on that setting for the same
    // reason: a protection that waits for a church to find a settings page is a reward for reading the manual.
    //
    // WHO STILL READS IT: the church, its network and a SAFEGUARDING steward, who returned true at
    // checkinReader() above ("any steward and a care admin" until 2026-09-11; this document IS the church's
    // cleared safeguarding team, so the people who may see it are the ones who hold that job) — and THE
    // PERSON IT NAMES, who already knows they were cleared and
    // whose own screen has to be able to say "your clearance ends on the 4th". Note they may not be a member of
    // the congregation at all, which is why the ordinary member rule is not what serves it. IT RETURNS: no
    // fall-through, because that fall-through is the defect this same rule had on the grant until 2026-09-09.
    if (d.startsWith(CHECKINPERM_D)) {
      // The same one spelling as the write gate above, and for the same reason — a read rule that accepted an
      // npub form would serve a document the write gate can never have stored.
      const who = String(d.slice(CHECKINPERM_D.length) || '');
      if (!(/^[0-9a-f]{64}$/.test(who) && !!authed && authed === who)) return false;
      // A STEWARD'S CLEARANCE IS SERVED ONLY WHILE SHE STILL HOLDS SAFEGUARDING; HER WITHDRAWAL ALWAYS. The
      // same asymmetry checkinPermitted() enforces at use, mirrored at the read: the general retraction above
      // keeps serving a re-scoped steward's documents (she is still on the roster), so the phone was handed a
      // clearance this box had already stopped honouring and said "cleared — nothing is wrong" while the desk
      // refused her (audit of 18da387, 2026-09-11). Only the console and the relay know the roster; the phone
      // cannot judge this, so the box must not serve what it does not honour.
      const tomb = (e.tags || []).some(t => t[0] === 'deleted') || !e.content;
      return tomb || checkinPermAuthorLive(e.pubkey, cp);
    }
    // AN ARRIVAL IS NOT SERVED TO THE CONGREGATION. Two people have a use for "the Henderson family is at the
    // door of the creche": the family, and whoever is working in that room this morning. Nobody else does, and
    // an arrival is a presence record for a named household -- who was at church, and when -- which is exactly
    // the kind of fact the rest of this gate withholds from the pews.
    //
    // IT RETURNS, WITH NO FALL-THROUGH TO THE ORDINARY MEMBER RULE. That fall-through is not a hypothetical
    // tidiness: it is the defect the HELPER GRANT carried until 2026-09-09, where a branch that narrowed a
    // document and then fell through served it to every member anyway, and it was measured on a live gateway.
    // DEFAULT-DENY, `return false` at the foot, and any future reader of an arrival is added by name here.
    //
    // WHO STILL READS IT: the church, its network and a SAFEGUARDING steward, who returned true at
    // checkinReader() a few lines above ("any steward and a care admin" until 2026-09-11 -- an arrival is a
    // presence record for a NAMED HOUSEHOLD, carrying the parent's own pubkey in its address and the session
    // in a cleartext tag, so it leaks the same inference as the register and is narrowed with it) -- and
    // these two:
    //   * THE AUTHOR, from the d-tag rather than from e.pubkey. arrivalIdOk means the two are equal on any
    //     stored event, so this is the same answer by the cheaper route, and it stays correct for a tombstone.
    //   * AN IN-WINDOW HELPER OF THE NAMED SESSION -- checkinHelperOf, the same conjunction (named in the
    //     envelope AND a live permission AND the server's clock inside the window) that decides who reads the
    //     register itself. A worker whose turn is over is refused, which is the point of tying it to the rota.
    //
    // THE SESSION COMES FROM THE ADDRESS, not from the ['session'] tag, for the reason arrivalSid records: the
    // address is what the store keys on. accept() refuses any event whose tag and address disagree, so on a
    // stored event the two are the same string -- but a read gate that trusted the tag would be trusting the
    // writer's choice, and that is precisely the F1 shape.
    if (d.startsWith(CHECKINARRIVAL_D)) {
      if (!authed) return false;
      if (authed === arrivalAuthor(d)) return true;
      const asid = arrivalSid(d);
      if (asid && checkinHelperOf(authed, cp, asid)) return true;
      return false;
    }
    if (d.startsWith(CHECKIN_D)) {
      const sid = (e.tags.find(t => t[0] === 'session') || [])[1] || '';
      if (sid && checkinHelperOf(authed, cp, sid)) return true;
      for (const t of (e.tags || [])) {
        if (t[0] !== 'p') continue;
        const h = toHexPub(t[1]) || t[1];
        if (!h) continue;
        if (h === authed) return true;
        // DIRECTIONAL, and both halves are load-bearing. guardianOfIn() asks whether the church's own map
        // records `authed` as a PARENT OF the person the record names — not merely "linked to", which also
        // matches a SIBLING and handed a family's non-minor teenager their brother's or sister's record.
        // minorOf() stays as a second, independent refusal rather than as the whole gate: a young person is
        // never served somebody else's check-in whatever any map says, which is the same belt-and-braces
        // safeguardAllows() carries for the same reason (a person the church marks as a child is never a
        // valid guardian, owner's decision 2026-09-06).
        if (guardianOfIn(h, authed, cp) && !minorOf(authed, cp)) return true;
      }
      return false;
    }
    // C3: `CHURCH_PUBS.has(authed)` / `NETWORKS.has(authed)` were UNSCOPED — any configured church key, and
    // any key any church had ever declared a network, read every OTHER church's roster, safeguarding lists
    // and care PII. On the shared community relay (where /config self-registration is open by default) that
    // was a cross-tenant read of every congregation on the box. Both are now scoped to THIS church.
    // Phase 2 (2026-10-20, owner-approved): the network key is walled off from CARE documents that fall
    // through to this catch-all (care needs, slot sign-ups, skips, availability, the care-team roster).
    // N1 (Networks MVP, 2026-10-21): the network key now loses EVERY doc served here -- rota, runsheet, plan,
    // group, devotional, ... -- not just care. A joined network key has NO authority over a church's own content;
    // the network-safe kinds (announcements / events / feed) get their own gate later, never this one.
    // The church (authed === cp), its stewards and its care admins read through the clause below.
    // PLANNING DOCUMENTS (2026-11-30). Placed BEFORE the 'any steward' grant below on purpose: a finance-only steward must not
    // read a group's planning document, so this branch asks for 'content' itself. The church and a content steward read all.
    // A TOMBSTONE (deleted tag / empty content) is served ungated — it says only 'the thing at this id is gone', and it carries no
    // group tag, so it falls through to the ordinary member rule exactly as a cancelled event does.
    // NO GROUP TAG = a steward-only note: nobody else. A group tag = that group's own read gate, groupReadOk(), the SAME function the
    // kind-1 chat gate uses (so a planning doc is never more visible than the chat it was shared to).
    if (d.startsWith(PLANNING_D)) {
      if (authed === cp || stewardCan(authed, cp, 'content')) return true;
      if (!((e.tags || []).some(t => t[0] === 'deleted') || !e.content)) {
        const pgid = eventGroup(e);
        if (!pgid) return false;
        if (!groupReadOk(pgid, authed, '', e.pubkey)) return false;   // cpHint '' ON PURPOSE: an unresolvable group fails closed (owner decision), the church tag is not a clue here
      }
    }
    if (authed === cp || stewardCan(authed, cp, 'any') || careAdmin(authed, cp)) return true;   // N1: no networkOf
    // R-6: DRAFTS ARE NOT SERVED TO ORDINARY MEMBERS. A plan or devotional whose content says draft:true
    // is withheld from anyone who is not the church, its network, or a steward (all returned true above).
    // The console says "Hidden from members" and "members won't see it until you publish" — that was true
    // of the screen and false of the relay, which handed drafts to every subscriber. The content is
    // plaintext JSON, so the relay can read the flag. Also withholds future-scheduled items (publishAt in
    // the future), since those are also meant to be hidden until their publish time.
    if (d.startsWith(PLAN_D) || d.startsWith(DEVO_D)) {
      try {
        const body = JSON.parse(e.content);
        if (body && body.draft) return false;
        if (body && body.publishAt && body.publishAt > Math.floor(Date.now() / 1000)) return false;
      } catch {}
    }
    // WHO MAY FETCH THE ROTA. Default — and every church that existed before this setting — is unchanged:
    // any member of the church. A steward may narrow it to the people who actually serve, or to stewards.
    // The church key, its network, its stewards and care admins have already returned true above, so this
    // only ever narrows the ORDINARY MEMBER grant that follows.
    //
    // Say plainly what this does and does not do. rota:/runsheet: are sealed under the church name key and
    // EVERY MEMBER HOLDS THAT KEY, so this decides who may FETCH the document, never who could decrypt one
    // they already hold — and the member app caches every rota it has already fetched in localStorage. So
    // narrowing the setting does not reach back and take the rota off the phones that already have it. That
    // is real enforcement against anyone who has not fetched it, and it is the same standard the rest of the
    // church corpus runs on; it is NOT a cryptographic wall between members, and no copy anywhere may say it
    // is. (Care's own team/whole-church toggle is weaker still: it is honoured client-side only.)
    if (d.startsWith(ROTA_D) || d.startsWith(RUNSHEET_D)) {
      const vis = (ROTA_VIS.get(cp) || {}).v || 'church';
      if (vis === 'stewards') return false;                        // stewards already returned true above
      if (vis === 'team' && !onAnyRoster(authed, cp)) return false;
    }
    // A CHILD IS NOT ADVERTISED TO THE CONGREGATION AS AN AVAILABLE HELPER.
    //
    // The WRITE gate has refused a minor's `careavail:` since AUDIT-2026-07-30 (:2006), and stopped there —
    // but a member who listed themselves BEFORE their church marked them a child already has one stored, and
    // refusing the refresh does not retract it. Measured against a real relay, 2026-08-31: the church marks
    // them, a refresh is refused, and the ORIGINAL keeps being served, with zero kind-5 deletions on the box.
    // On every ordinary member's Care tab they stay under "Ready to help" with their own offer text, inviting
    // adults to contact them. Marking an existing member as a child is common, not an edge case
    // (reference/DOMAIN.md), so this is the ordinary path, not a race.
    //
    // THE CLIENT FILTER CANNOT REACH IT, and it is not the place to fix. CareAvailability really does filter
    // minors out (app/screens-today.jsx) — from `safeguard.minors`, which this relay deliberately does not
    // serve to ordinary members: it is the cleartext list of a congregation's children, and joining an
    // open-join church is one self-signed publish (AUDIT-2026-07-27). Measured: `minors:` served to an
    // ordinary member = 0. The filter is live, correct, and asked a question it can never have the answer to.
    // Back-filling it onto member devices would undo that audit to fix this one. The knowledge is here.
    //
    // WHO STILL SEES IT, decided rather than inherited: the author (returned true at the top of this block —
    // their own Care tab must not silently drop their listing out from under them), and the church, its
    // network, its stewards and its care admins, all of whom returned true a few lines above. A steward MUST
    // keep seeing it, or a person vanishing from the register is unexplainable from the console where the
    // marking was made. Same shape as the CAREREQ_D branch: withhold from the congregation, not from the
    // people accountable for the decision. Scoped with minorOf() — whether someone is a child is a judgement
    // only their OWN church makes (AUDIT-2026-07-30 S3) — so a non-minor's listing is untouched.
    if (d.startsWith(AVAIL_D) && minorOf(e.pubkey, cp)) return false;
    // A SERVING TEAM'S ROOM IS NOT ADVERTISED TO PEOPLE WHO ARE NOT ON IT. Gating only its MESSAGES left the
    // room listed in the member's chat list, where it accepted typing and silently discarded it — Nkechi,
    // round 10: "I typed a reply and pressed send; the box emptied but my message never appeared." Listing
    // the room is what makes it look joinable, so the DEFINITION has to go too.
    // Owner: "a user should just not see rooms they are not added to."
    // Same allowlist as the message gate — roster, church, network, and a steward who can EDIT groups, so a
    // steward keeps sight of a team they have not staffed yet. Stewards/church already returned true above.
    if (d.startsWith(GROUP_D)) {
      const gid = d.slice(GROUP_D.length);
      // R-7: a deleted group's definition is served only to the church and content-stewards (recovery/undo),
      // not to ordinary members — the member app drops deleted rooms from its list, but the definition
      // itself (which carries the room's name and members) should not be served back.
      if (GROUP_GONE.has(gid)) {
        const gcp = GROUP_CHURCH.get(gid) || idNamesOwner(gid);
        if (!!gcp && !!authed && (authed === gcp || stewardCan(authed, gcp, 'content'))) return true;
        // THE TOMBSTONE ITSELF IS HOW A PHONE LEARNS THE ROOM IS GONE (sim 2026-10-02, item 38). This branch
        // refused EVERYTHING at this id to everyone but the church and its content stewards — including the
        // empty, content-less tombstone the church wrote to delete it — so the retraction was withheld from the
        // very members it had to reach. An open phone kept the room in its list (a post into it showing as
        // ciphertext, then "blocked") until a restart; a fresh fetch cannot help, because the tombstone has
        // replaced the definition in the store and is withheld just the same. The member app's delete path was
        // always right; it was never handed the delete.
        // WHAT THIS SERVES, AND WHAT IT DOES NOT. Only a TOMBSTONE (a `deleted` tag or no content): it carries
        // the room's id and nothing else — no name, no members, no history. Any other copy of the definition at
        // this id (a steward's, left behind by the church's delete) is still church/content-steward only, and the
        // room's MESSAGES are gated separately (GROUP_GONE, below) and stay closed to former members.
        // IT FALLS THROUGH to the rules a live room's definition would meet, so a tombstone reaches exactly the
        // people the definition reached: a team room's roster (not the congregation), and never a young person
        // for a room that was not child-safe (GROUP_CHILDSAFE is cleared on delete, so a child hears nothing —
        // "you do not see what you are not part of" — at the cost that a deleted CHILD-SAFE room also lingers
        // on a child's open phone until restart).
        if (!((e.tags || []).some(t => t[0] === 'deleted') || !e.content)) return false;
      }
      if (GROUP_VIS.get(gid) === 'team') {
        const ppl = ROSTER_PEOPLE.get(gid);
        return !!authed && !!(ppl && ppl.has(authed));
      }
      // AND AN ADULTS-ONLY ROOM IS NOT ADVERTISED TO A CHILD, for exactly the reason above. Measured against
      // a real relay, 2026-08-31: with a room named `Marriage counselling` and `childsafe` absent, the minor's
      // MESSAGES were correctly withheld (0 served; an adult got 1) and her post refused — and this DEFINITION
      // was served to her, content {"name":"Marriage counselling","kind":"open"}. A room-list REQ as the minor
      // returned both the child-safe room and that one. The NAME is the disclosure: a young person's chat list
      // reads "Marriage counselling", "Safeguarding concerns", "Elders — pastoral", and tapping one opens an
      // empty room that swallows what she types. app/screens-chat.jsx does filter the list; this is its
      // backstop, not its duplicate — a client filter runs on the reader's own device, after a cache has
      // painted, from a document that may not have arrived.
      //
      // Same test as the message gate below (the `g` branch), including its GROUP_CHURCH.get() ||
      // idNamesOwner() fallback, so a relay holding a room's MESSAGES but not its definition still resolves
      // the governing church. Scoped with minorOf(): whether someone is a child is a judgement only their OWN
      // church makes (AUDIT-2026-07-30 S3), so a co-tenant church cannot blank another congregation's rooms.
      //
      // PLACED AFTER THE TEAM BRANCH, deliberately. That branch RETURNS, so a team room is decided by its
      // ROSTER and never reaches this line — which is the right answer, not an oversight: a team room is
      // already withheld from everyone the church has not staffed onto it, so the only person this could
      // additionally hide it from is a young person the church deliberately put on that team. Telling her the
      // name of the team she serves on is not a disclosure; blanking it would take the team's name and icon
      // off her own serving view (app/app.jsx `_teamMeta`, fed by this same subscription). Ordinary and
      // invite-only rooms have no such per-person grant, so they are gated here.
      //
      // A MINOR WHO LEADS AN ORDINARY ROOM is refused too, decided rather than inherited: the message gate
      // already withholds every message in an adults-only room from a minor whatever their role, so serving
      // the definition alone would list a room she can neither read nor post in — the precise defect this
      // closes. The control is the church marking that room child-safe, which is one click in the console.
      // (Her own event stays hers: a minor who AUTHORED the definition returned true at the top of this
      // branch, as did the church key, its network, its stewards and its care admins — the console still sees
      // every room.)
      if (!GROUP_CHILDSAFE.has(gid)) {
        const gcp = GROUP_CHURCH.get(gid) || idNamesOwner(gid);
        if (gcp && minorOf(authed, gcp)) return false;
      }
    }
    // AND AN ADULTS-ONLY GROUP'S EVENT IS NOT PUT ON A CHILD'S CALENDAR. Exact sibling of the room-name gate
    // directly above (3bbfc23, 2026-08-31), same shape, same reasoning, different document type — and it was
    // missed there. Measured against a real gateway on this branch, 2026-09-01: an event tagged to a group
    // with `childsafe` absent was served to a MINOR member with its content readable — content
    // {"title":"Marriage counselling supper","where":"The vicarage"} — byte-identical to what the adult got.
    // canRead spans nine minorOf/GROUP_CHILDSAFE checks and had none for EVENT_D, so an event fell straight
    // through to the ordinary effective-member rule below.
    //
    // THE TITLE AND THE PLACE ARE THE DISCLOSURE, and they are worse than the room name: the name says a
    // subject exists, the event says it is happening on Thursday at the vicarage. It lands on a young
    // person's Today card and on their calendar, next to youth club.
    //
    // HOW AN EVENT NAMES ITS GROUP: its non-NET `t` tag, which is what eventGroup() reads and what both
    // writers set — src/steward.src.js publishEvent (`if (groupId) tags.push(['t', groupId])`) and
    // src/fellowship.src.js publishGroupEvent (a leader posting into their own room). The sealed content
    // ALSO carries `groupId`, but that is under the church name key and this relay cannot read it, so the tag
    // is the only thing a gate can stand on. It is also why EVENT_AUDIENCE exists: the TOMBSTONE that cancels
    // an event carries no `t` tag at all, so the audience has to be remembered at ingest. A tombstone reaching
    // this line therefore has no group and is not gated — correctly: it is an empty document that says only
    // "the thing at this id is gone", which is what every reader needs in order to drop a stale card.
    //
    // NO GROUP TAG MEANS THE WHOLE CHURCH, AND MUST STAY THAT WAY. Sunday service, the church weekend, the
    // carol service — all published with no group. Over-gating here would take the church's own calendar off
    // every young person's phone, which is a silent blank screen and worse than the leak (reference/DOMAIN.md
    // on rooms; the same holds for the calendar). `gid &&` is that guard, and it is the first thing tested.
    //
    // A CHILD-SAFE GROUP'S EVENT STILL REACHES ITS CHILDREN — the youth-group workday is the whole point of
    // a group calendar for a young person. GROUP_CHILDSAFE is the church's own one-click marking.
    //
    // FALLBACK CHAIN, and it is maybePushCancel's, not the room gate's. GROUP_CHURCH is populated only from a
    // stored group DEFINITION, so a relay holding an event but not its group def would resolve no church and
    // wave it through; idNamesOwner() reads the owner prefix out of the group id, and `cp` — this event doc's
    // own owning church, resolved above — is the last resort. maybePushCancel already uses exactly
    // `GROUP_CHURCH.get(gid) || idNamesOwner(gid) || cp` for the same question about the same document, and
    // two safeguarding rules that are meant to agree should be recognisable as the same rule. An unknown
    // group stays NOT child-safe, so an unresolvable one is withheld from a minor rather than served.
    //
    // SCOPED WITH minorOf(), so a co-tenant church cannot blank another congregation's calendar: whether
    // someone is a child is a judgement only their OWN church makes (AUDIT-2026-07-30 S3).
    //
    // WHO IS UNAFFECTED: every adult member (this is the path that draws the whole congregation's calendar),
    // the church key, its network, its stewards and its care admins — all returned true above, so the console
    // still sees every event and can explain what a young person sees.
    //
    // RETROACTIVE, deliberately. The relay replays all stored history through ingest on every update, so
    // GROUP_CHILDSAFE and MINORS_BY are rebuilt from the corpus and this gate applies to every event a church
    // has ever published, not only new ones. A young person's calendar therefore loses adults-only group
    // events it was already showing them; nothing is deleted and no adult's view changes.
    //
    // SERVICE_D IS NOT THE SAME GAP and is deliberately not touched: publishService, publishRoom and
    // publishBooking tag only ['d', …] and ['t', NET] — no publisher anywhere sets a group tag on them and no
    // reader filters them by one, so they are whole-church by construction and there is nothing to scope a
    // gate to. EVENT_D is the only calendar document that carries a groupId.
    if (d.startsWith(EVENT_D)) {
      const gid = eventGroup(e);
      if (gid && !GROUP_CHILDSAFE.has(gid)) {
        const gcp = GROUP_CHURCH.get(gid) || idNamesOwner(gid) || cp;
        if (gcp && minorOf(authed, gcp)) return false;
      }
    }
    const md = MEMBER_DOCS.get(cp);
    const gated = REQUIRE_APPROVAL.has(cp), admitted = ADMITTED_BY.get(cp);
    return !!(md && md.has(authed)) && !blockedBy(authed, cp) && (!gated || !!(admitted && admitted.has(authed)));
  }
  // ── DEFAULT-ALLOW TAIL, CLOSED. AUDIT-2026-07-27 ──────────────────────────────────────────────────────────
  // This function gated kind-4 and kind-30078 with real care and then ended `if (e.kind !== 1) return true;`,
  // so every other kind fell off the end into default-allow. An anonymous `{"kinds":[0]}` returned every
  // member's display name and verified handle — and on a church's own relay every kind-0 on the box IS a
  // member, i.e. the arrest list. `{"kinds":[7]}` returned reactions, which carry ['p', peer] and ['k','4'] in
  // cleartext, partially reconstructing the exact private conversation graph the kind-4 branch above exists to
  // withhold; kind-0 then puts names to the pubkeys. The kind-30078 branch was rewritten to default-DENY for
  // precisely this reason and the other kinds were never brought along.
  if (e.kind === 0 || e.kind === 5 || e.kind === 7) {
    // Your own event is always yours to read. A member restoring from their 12 words belongs to no church yet,
    // so without this they could not fetch their OWN profile and the restore could never bring their name back.
    if (authed && authed === e.pubkey) return true;
  }
  if (e.kind === 0) {
    // A CHURCH's or a NETWORK's own profile stays public on purpose: someone deciding whether to join has to be
    // able to see the church's name and picture BEFORE they are a member of anything, and the invite/QR/follow
    // flow reads exactly this. Gating it would break joining.
    if (CHURCH_PUBS.has(e.pubkey) || NETWORKS.has(e.pubkey)) return true;
    // ANY church we share is enough. A member of two churches must be readable by both.
    const mine = churchesOf(e.pubkey);
    // WALL (2026-11-18): `NETWORKS.has(authed)` was here, relay-wide: a key ANY church had declared a network was served the profile of
    // anyone who belongs to no church, which a stranger is refused. A network key's own profile is still public (the line above).
    if (!mine.length) return !!authed && (CHURCH_PUBS.has(authed) || MEMBER_CHURCHES.has(authed));
    return mine.some(cp => churchReader(authed, cp));
  }
  if (e.kind === 5 || e.kind === 7) {
    const g5 = gidOf(e);
    const gcp = g5 && GROUP_CHURCH.get(g5);
    if (gcp) return churchReader(authed, gcp);
    // No group tag — a DM reaction, say. Attribute it to any church the author belongs to, not to one slot:
    // with a single slot a cross-church reaction was denied to the very peer it was aimed at.
    const mine = churchesOf(e.pubkey);
    if (!mine.length) return !!authed && (CHURCH_PUBS.has(authed) || MEMBER_CHURCHES.has(authed));   // WALL 2026-11-18: no NETWORKS.has(authed), as for kind 0
    return mine.some(cp => churchReader(authed, cp));
  }
  // NIP-65 relay list. Published by the CHURCH key only (steward.src.js publishRelayList; a delegated steward
  // cannot), read by members to follow a church whose relay has moved. It advertises relay URLs and no PII, and
  // a member who cannot read it cannot find their church — so it stays public, deliberately and by name.
  if (e.kind === 10002) return true;
  // ── AND THE TAIL IS CLOSED FOR EVERY OTHER KIND. AUDIT-2026-07-29 S1 ─────────────────────────────────────
  // The block above closed the tail for the kinds it enumerated — 0, 5, 7 — and left `if (e.kind !== 1) return
  // true` underneath, so the polarity was still default-ALLOW for anything not on that list. The kind-30078
  // branch was inverted to default-DENY in July precisely because "a denylist cannot hold this line: every new
  // feature is a new leak until someone remembers to edit it". That reasoning applies to KINDS as well, and
  // was not carried across.
  //
  // Demonstrated against a real gateway, publishing as an ordinary member and reading back anonymously:
  //     9802  NIP-84 highlight (a verse you marked)   -> served to a stranger
  //     30000 NIP-51 people set ("praying for")       -> served to a stranger
  //     10003 NIP-51 bookmarks                        -> served to a stranger
  //     30078 church doc (the gated baseline)         -> correctly refused
  // Not exploitable today: the shipped app publishes none of those. But reference/SPINE.md names all three as
  // the intended home for user-owned data, and a "praying for" people set is a congregation's social graph.
  //
  // Reading only. accept() is deliberately NOT tightened alongside this: kind 5 (message deletion) has no
  // explicit rule there and reaches its `return isMember` tail, so refusing unknown kinds on WRITE would stop
  // members deleting their own messages. Storing a kind nobody serves costs a little disk and leaks nothing;
  // the per-church ephemeral budget bounds it.
  if (e.kind !== 1 && e.kind !== KIND_EDIT) return !!authed && authed === e.pubkey;   // default-deny (KIND_EDIT reads exactly like a chat line, through groupReadOk below) — but your own events stay yours
  const g = gidOf(e);
  // N5a: THE LEGACY CLEARTEXT 'net-announce' BROADCAST IS RETIRED. It was a plaintext kind-1 a network key posted into a room no church
  // defined, and the unknown-group branch below served it to ANY member of ANY church on the box. Nothing is served now, to anybody
  // (the network's announcements are sealed netann documents, read through netReader). Whatever is already stored stays inert.
  if (g === 'net-announce') return false;
  // SAFEGUARDING: an adults-only group (one the church has NOT marked child-safe) is served only to a reader
  // who has proved they are not a child. Gating on `authed && MINORS.has(authed)` alone would be theatre — a
  // minor closes the loophole by simply not authenticating, and anonymous reads of open groups were allowed.
  // So a non-child-safe group now requires AUTH to read at all, which also stops a passer-by harvesting a
  // congregation's chat. Child-safe groups are unaffected, and the REQ handler challenges for these so a real
  // client authenticates and carries on transparently.
  // MEMBERSHIP — not merely "signed something". AUDIT-2026-07-27, reproduced against a real relay: this used to
  // require only that the reader was `authed`, and AUTH accepts any key that can sign (`verifyEvent(evt) &&
  // !BLOCKED.has(evt.pubkey)`, no membership test). So a keypair generated one second ago read every open group
  // of every church on the box, and a minor closed the safeguarding loophole by simply signing with a second
  // key. The comment this replaces claimed it "stops a passer-by harvesting a congregation's chat" — it did
  // not; it only stopped clients unwilling to sign. The child-safe carve-out made it worse, leaving the rooms
  // containing children as the ONLY anonymously readable chat.
  // Now: a group's messages are served to that group's own church, its network, its stewards, or an EFFECTIVE
  // member of it (joined, not blocked, and admitted where the church gates joins) — the same rule the
  // kind-30078 branch above already applied.
  // AUDIT-2026-07-30 S5: `!g` fell into this `return true` and was served to ANYONE, unauthenticated. A kind-1
  // with no group tag has no `g`, so the relay stored and served world-readable chat for any client that omitted
  // the tag. Found by accident when a load simulation of mine tagged groups wrongly, then probed deliberately.
  //
  // Not a leak of existing chat — all three publishers in this codebase always tag a group
  // (src/fellowship.src.js:2173, src/steward.src.js:1501 and :2843) — so no legitimate ungrouped message exists.
  // Gated to the author, matching the "your own events stay yours" exception this file already uses for private
  // docs (:1667), rather than refusing the write: reading is the disclosure, and a client that has some reason to
  // publish one keeps it.
  if (!g) return !!authed && authed === e.pubkey;
  return groupReadOk(g, authed, messageNamedChurch(e), e.pubkey);
}

// THE GROUP READ GATE, shared by canRead's kind-1 path AND the planning document (kind 30078) path.
// CALLERS (CLAUDE.md rule 2) — exactly two: canRead's kind-1 branch (cpHint = messageNamedChurch(e), selfPub = e.pubkey)
// and canRead's PLANNING_D branch (cpHint = the doc's owning church, selfPub = e.pubkey). Extracted verbatim from the
// kind-1 gate; the behaviour of kind-1 must not change. `cpHint` only ever NARROWS who may read; `selfPub` is the
// 'your own events stay yours' exception for an unresolvable group (fail closed for everybody else).
function groupReadOk(g, authed, cpHint, selfPub) {
  if (!authed) return false;
  // R-7: a deleted group's messages are served only to the church, its network, and stewards with content
  // capability — not to ordinary members. The dialog says "won't be shown", and without this the relay
  // keeps serving every message to any subscriber (the member hub's `#p` filter pulls them in).
  if (GROUP_GONE.has(g)) {
    const gcp = GROUP_CHURCH.get(g) || idNamesOwner(g);
    return !!gcp && (authed === gcp || stewardCan(authed, gcp, 'content'));
  }
  // THE OWNING CHURCH, from three clues in order: the stored definition, the church the id names, and — new —
  // the church THE MESSAGE ITSELF names. The member app p-tags every chat line with its church
  // (src/fellowship.src.js, publishGroupMessage: `['p', cp]`; NOT a `church` tag, so namedChurch() is the wrong
  // reader). The clue is the AUTHOR'S claim, so it is used only to NARROW who may read: it can route a line to
  // the readers of the church it names (and apply THAT church's minors rule), never to everyone on the box.
  // SIGNUP-SAFEGUARDING-GAPS gap 2.
  const gcp = GROUP_CHURCH.get(g) || idNamesOwner(g) || cpHint;
  if (gcp) {
    if (!churchReader(authed, gcp)) return false;
    // safeguarding, unchanged in intent: an adults-only group is withheld from a minor OF THAT CHURCH.
    if (!GROUP_CHILDSAFE.has(g) && (MINORS_BY.get(gcp) || new Set()).has(authed)) return false;
  } else {
    // UNRESOLVED: a LEGACY id from before namespacing, or an id naming a church this box does not carry, and a
    // line that names no church we carry either. This fell through to `GROUP_VIS.get(g) !== 'invite'` (true for
    // a group with no entry) and was served to EVERY member of EVERY church on the box with the minors check
    // skipped. FAIL CLOSED: the author keeps their own line (the same "your own events stay yours" exception the
    // `!g` case below uses); nobody else is served until a definition (or a church clue) arrives. The WRITE side
    // is deliberately unchanged — a wiped relay must still accept chat — and this accepts the availability cost
    // that a no-clue line in an undefined group is invisible on THIS box until the definition reaches it
    // (owner ruling D4, fail closed).
    return authed === selfPub;
  }

  // A team room is gated like an invite-only one, but its allowlist is the ROSTER. Readable by the people on
  // the team, the church, its network, and any steward who can EDIT groups (capability `content`, the
  // "Groups & rotas" tickbox) — the last so a steward can manage a team, and can still see one they created
  // before they have staffed it. NOT every steward: a finance-only delegate reading the church's team and
  // youth rooms is the leak capability keys exist to prevent.
  if (GROUP_VIS.get(g) === 'team') {
    if (!authed) return false;
    const tcp = GROUP_CHURCH.get(g);
    if (tcp && (authed === tcp || stewardCan(authed, tcp, 'content'))) return true;
    const ppl = ROSTER_PEOPLE.get(g); return !!(ppl && ppl.has(authed));
  }
  if (GROUP_VIS.get(g) !== 'invite') return true;
  if (!authed) return false;
  // REVIEW-2026-07-20 B3: this was the SAME unscoped check the C3/C4 fix removed from the 30078 branch, left
  // behind here — so a key any church had ever declared a network still read every OTHER congregation's
  // invite-only group messages, which is the most sensitive content in the product. Scope both to the church
  // that actually owns this group (GROUP_CHURCH is set from the group def's ['church'] tag or its author).
  const ocp = GROUP_CHURCH.get(g);   // (was `gcp`; renamed — the block above shared its scope before the extraction, it no longer does
  if (ocp && (authed === ocp || stewardCan(authed, ocp, 'content'))) return true;
  const mem = GROUP_MEMBERS.get(g); return !!(mem && mem.has(authed));
}

// ══ PHASE 2 of contentless APNs: THE INGEST PUSH HOOK ═══════════════════════════════════════════════════════
// Decides WHO is woken by a contentless "New message" push when a NEW message is stored, and hands each chosen
// recipient to the SEAM below. Phase 2 stops at the seam; the actual APNs send is Phase 3.
//
// FIRED FROM EXACTLY ONE SITE — the live websocket EVENT handler, right after `note(evt)`, gated on
// putRes==='stored'. It is deliberately NOT inside note(). note() also runs on syncChurchFromPeer (cursor pull),
// reconcileChurchWithPeer (negentropy), the /import restore loop and the boot rehydrate (hydrateMaps), and every
// one of those REPLAYS old / back-dated events — a hook there would fire a push per event on a corpus resync (a
// push storm). The live EVENT site is the only place a message is genuinely NEW.
//
// canRead IS THE SOLE VISIBILITY GATE (child-safety critical). Everything that decides who may SEE a message —
// DM narrowing to the ['p'] recipient, invite-only / team room membership, the adults-only-room / minor
// safeguarding bar, and blocks — lives in canRead, so a recipient is NEVER pushed for a message they could not
// read. TOKENS_BY_PUB is NOT a membership proof (phase-1 audit N1: a token can linger for an ex-member); canRead
// re-proves the right to read at hook time, so presence in TOKENS_BY_PUB is never treated as permission.
function maybePushNotify(e) {
  if (!e) return;
  // 1. KIND ALLOWLIST. Push ONLY for a NIP-04 DM (kind 4) or a ROOM-addressed chat line (kind 1 WITH a group id).
  //    Everything else returns here: reactions (7), deletions (5), MyData / admin docs (30078), and an ungrouped
  //    kind-1. gidOf(e) is the house helper for the room id (the non-network 't' tag); require it truthy.
  const eligible = e.kind === 4 || (e.kind === 1 && !!gidOf(e));
  if (!eligible) return;
  // 2. Iterate ONLY the members who registered an iOS token (bounds the work), and push to each one canRead admits.
  for (const pub of TOKENS_BY_PUB.keys()) {
    if (pub === e.pubkey) continue;        // never push the SENDER to their own phone (canRead(e, author) is true)
    if (!canRead(e, pub)) continue;        // THE single visibility authority — never push what this pub can't read
    const rec = TOKENS_BY_PUB.get(pub);
    if (rec) sendContentlessPush(pub, rec, e);   // → THE SEAM (forwards the contentless wake to the push service)
  }
}
// ── THE SEAM. maybePushNotify calls this once per eligible recipient. _pushSender is null (a pure no-op) UNLESS
// something downstream wires it: the test file-spy (TRINITY_PUSH_SPY_FILE) OR the real push FORWARDER (only when
// TRINITY_PUSH_SERVICE_URL is set). The wiring is at the bottom of this block and the two are mutually exclusive.
// A failed send must NEVER break ingest, so the call is wrapped and swallows.
let _pushSender = null;
function sendContentlessPush(pub, tokenRec, e) {
  const f = _pushSender;
  if (f) { try { f(pub, tokenRec, e); } catch {} }   // else: pure no-op (unconfigured — the current production reality)
}

// ── PHASE 2 (push-service redesign): the relay no longer holds the Apple .p8 or talks to Apple directly. The seam
// now FORWARDS each eligible recipient to the central, key-holding push service (scripts/push-service.mjs), which
// performs the real contentless APNs send. The .p8 is an UNSCOPEABLE master key: no relay — especially a
// self-hosted one — may hold it, so ONE key-holder sends on every relay's behalf. gateway.mjs references no Apple
// key, no JWT and no APNs endpoint any more.
//
// The forward authenticates with THIS relay's OWN identity key (RELAY_SK — the same key relayProof() /
// relayNameClaimEvent() / relayIdentityUrl() sign with; NOT a new key), so the service can attribute and
// rate-limit per relay. The body stays §15.2-CONTENTLESS — { token, env } and NOTHING ELSE — so no sender, church,
// room or message ever crosses to the service and it structurally cannot build a communication graph.

// FORWARD TIMEOUT. The push service (a8) being unreachable or slow is the COMMON case, not an exception. A refused
// connection or a silent hang must NEVER throw into ingest nor leave an unhandled promise rejection — a stray
// rejection reaching the process-wide handler would make an a8 blip look like an error on EVERY church's relay.
// Bounded and unref'd; it is a safety deadline, not an operator knob. A TEST may shorten it via
// TRINITY_PUSH_FORWARD_TIMEOUT_MS so it can drive the abort path in bounded time — that env is set by NO deploy
// (like TRINITY_DATA_DIR / TRINITY_TAILSCALE_BIN); unset or non-numeric leaves the production 8s default untouched.
let _pushForwardTimeoutMs = Number(process.env.TRINITY_PUSH_FORWARD_TIMEOUT_MS) || 8 * 1000;
function _pushNote(msg) { try { console.log(msg); } catch {} }   // COARSE only — never a token, never a pubkey

// Build the fire-and-forget forwarder wired as _pushSender. `serviceBase` is TRINITY_PUSH_SERVICE_URL (trailing
// slash trimmed). The returned function NEVER throws and NEVER leaves an unhandled rejection: every async failure
// (connection refused, DNS, timeout/abort, non-2xx) is swallowed and coarse-logged, so an a8 outage cannot touch
// the ingest path that called it. The '/wake' path and the kind-27235 envelope shape MUST match push-service.mjs's
// WAKE_PATH + verifyEnvelope (pinned by the forward test, not by importing the service into the relay).
function makePushForward(serviceBase) {
  const wakeUrl = String(serviceBase).replace(/\/+$/, '') + '/wake';
  return function pushForward(_pub, tokenRec, _e) {
    try {
      const token = tokenRec && tokenRec.token;
      if (!token) return;
      const env = tokenRec.env === 'sandbox' ? 'sandbox' : 'production';   // the TOKEN's environment, never the relay's
      const rawBody = JSON.stringify({ token, env });                      // CONTENTLESS: recipient token + env ONLY
      // A relay-identity-signed NIP-98 envelope bound to method + url + sha256(body) — the EXACT shape the service
      // verifies (verifyEnvelope in push-service.mjs). Signed with RELAY_SK, the relay's own identity key.
      const auth = 'Nostr ' + Buffer.from(JSON.stringify(finalizeEvent({
        kind: 27235, created_at: Math.floor(Date.now() / 1000),
        tags: [['u', wakeUrl], ['method', 'POST'], ['payload', createHash('sha256').update(rawBody).digest('hex')]],
        content: '',
      }, RELAY_SK))).toString('base64');
      // BOUNDED, FIRE-AND-FORGET. Own AbortController deadline, own .catch so a reject never escapes, own .finally
      // to clear the (unref'd) timer. The whole chain is detached — the caller (ingest) does not await it.
      const ctrl = new AbortController();
      const timer = setTimeout(() => { try { ctrl.abort(); } catch {} }, _pushForwardTimeoutMs);
      if (timer && timer.unref) timer.unref();
      Promise.resolve()
        .then(() => fetch(wakeUrl, { method: 'POST', headers: { 'content-type': 'application/json', authorization: auth }, body: rawBody, signal: ctrl.signal }))
        .then((resp) => { _pushNote('push forward status ' + (resp && resp.status)); })   // non-2xx is just a status — swallowed
        .catch(() => { _pushNote('push forward failed'); })                               // refused / DNS / timeout / abort — swallowed
        .finally(() => { try { clearTimeout(timer); } catch {} });
    } catch { _pushNote('push forward error'); }   // any synchronous slip — never into ingest
  };
}

// ── WIRING. Mutually exclusive, in priority order; NEVER two at once in production. The test file-spy wins when
// present (so the hook tests keep observing recipients and forward nothing). Otherwise the forwarder is wired ONLY
// when TRINITY_PUSH_SERVICE_URL is set; otherwise the seam stays a pure no-op — the relay simply does not notify,
// the same graceful nothing as a box with no push configured today. No Apple key / .p8 is read here any more.
if (process.env.TRINITY_PUSH_SPY_FILE) {
  // TEST OBSERVABILITY ONLY, inert in the field (set by no deploy, like TRINITY_DATA_DIR / TRINITY_TAILSCALE_BIN).
  const _spy = process.env.TRINITY_PUSH_SPY_FILE;
  _pushSender = (pub, _rec, e) => { try { appendFileSync(_spy, JSON.stringify({ to: pub, id: e.id, kind: e.kind, from: e.pubkey }) + '\n'); } catch {} };
} else if (process.env.TRINITY_PUSH_SERVICE_URL) {
  _pushSender = makePushForward(process.env.TRINITY_PUSH_SERVICE_URL);
  console.log('push forwarding enabled — contentless wakes POST to the push service');   // no URL/token logged
} else {
  console.log('push forwarding not configured — notifications disabled');   // graceful no-op (no TRINITY_PUSH_SERVICE_URL)
}

// ---- static file serving ----
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.jsx': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.avif': 'image/avif',
  '.gz': 'application/gzip', '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf',
  '.ico': 'image/x-icon', '.map': 'application/json',
  '.apk': 'application/vnd.android.package-archive', '.webmanifest': 'application/manifest+json',
  // self-hosted tutorial/help + sermon media — without these a .mp4 served as octet-stream won't play inline
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.oga': 'audio/ogg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.vtt': 'text/vtt; charset=utf-8',   // WebVTT captions/subtitles for <track>
};
// ---- video feed proxy: fetch a church's YouTube/Rumble channel feed server-side (browsers can't,
// the RSS has no CORS). Returns { channel:{name,url,platform}, videos:[{id,ytId,title,published,thumb}] }.
const feedCache = new Map();            // channelUrl -> { ts, data }
const FEED_TTL = 8 * 60 * 1000;
const MAX_PROXY_BYTES = 5 * 1024 * 1024;   // cap upstream reads — an attacker-supplied URL could otherwise stream GBs into RAM
const MAX_FEED_CACHE = 200;                // bound the proxy caches so distinct ?url= values can't grow them without limit
function boundCache(m) { if (m.size < MAX_FEED_CACHE) return; const now = Date.now(); for (const [k, v] of m) if (now - v.ts > FEED_TTL) m.delete(k); while (m.size >= MAX_FEED_CACHE) { const k = m.keys().next().value; if (k === undefined) break; m.delete(k); } }
async function readCapped(r, maxBytes) {
  const cl = Number(r.headers.get('content-length') || 0);
  if (cl && cl > maxBytes) throw new Error('response too large');
  if (!r.body) { const t = await r.text(); if (t.length > maxBytes) throw new Error('response too large'); return t; }
  const reader = r.body.getReader(); let total = 0; const chunks = [];
  for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > maxBytes) { try { await reader.cancel(); } catch {} throw new Error('response too large'); } chunks.push(Buffer.from(value)); }
  return Buffer.concat(chunks).toString('utf8');
}
// Stream an NDJSON response line-by-line, invoking onLine(str) per non-empty line, without ever holding the whole
// body (or a split() copy of it) in memory — a first church sync can be up to MAX_IMPORT (256 MB). Enforces the
// byte cap as it reads. On a mid-stream cap the lines already delivered stay imported (content-addressed → the next
// pass dedups and resumes), so it makes forward progress instead of the all-or-nothing buffered read.
async function forEachNdjsonLine(r, maxBytes, onLine) {
  const cl = Number(r.headers.get('content-length') || 0);
  if (cl && cl > maxBytes) throw new Error('response too large');
  if (!r.body) { const t = await r.text(); if (t.length > maxBytes) throw new Error('response too large'); for (const line of t.split('\n')) { const s = line.trim(); if (s) onLine(s); } return; }
  const reader = r.body.getReader(); const dec = new TextDecoder('utf-8'); let buf = '', total = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    total += value.length; if (total > maxBytes) { try { await reader.cancel(); } catch {} throw new Error('response too large'); }
    buf += dec.decode(value, { stream: true });
    let nl; while ((nl = buf.indexOf('\n')) >= 0) { const s = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (s) onLine(s); }
  }
  buf += dec.decode(); const s = buf.trim(); if (s) onLine(s);   // flush any trailing partial (no final newline)
}
const decodeXml = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&#x27;/g, "'");
// ---- SSRF guard: the /feed and /audiofeed proxies fetch church-supplied URLs server-side. Only
// allow public http(s) hosts, re-checked on every redirect hop, so the proxy can't be aimed at the
// gateway's own network — cloud metadata (169.254.169.254), localhost, or LAN admin panels.
// DNS rebinding closed: fetchText pins the validated IP via a custom lookup callback.
function isPrivateIp(ip) {
  ip = String(ip).toLowerCase();
  const v4 = ip.replace(/^::ffff:/, '').match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const a = +v4[1], b = +v4[2];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  return ip === '::1' || ip === '::' || ip.startsWith('fe80') || ip.startsWith('fc') || ip.startsWith('fd');
}
async function assertPublicUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new Error('bad url'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('blocked protocol');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(host)) throw new Error('blocked host');
  let addrs; try { addrs = await dnsLookup(host, { all: true }); } catch { throw new Error('dns'); }
  for (const a of addrs) if (isPrivateIp(a.address)) throw new Error('blocked address');
  return { url: u, address: addrs[0].address, family: addrs[0].family };
}
function _pinnedFetch(parsedUrl, pinnedAddr, pinnedFamily) {
  const mod = parsedUrl.protocol === 'https:' ? httpsRequest : httpRequest;
  const port = parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { req.destroy(); reject(new Error('timeout')); }, 8000);
    const req = mod({
      hostname: parsedUrl.hostname, port, path: parsedUrl.pathname + parsedUrl.search,
      method: 'GET', headers: { 'user-agent': 'Mozilla/5.0 (compatible; TrinityOne/1.0)', host: parsedUrl.host },
      servername: parsedUrl.hostname,
      lookup: (_host, opts, cb) => { if (typeof opts === 'function') { cb = opts; } cb(null, opts && opts.all ? [{ address: pinnedAddr, family: pinnedFamily }] : pinnedAddr, pinnedFamily); },
    }, (res) => {
      clearTimeout(timer);
      if (res.statusCode >= 300 && res.statusCode < 400) {
        res.resume();
        resolve({ status: res.statusCode, headers: { get: (k) => res.headers[k.toLowerCase()] || null }, ok: false, body: null });
        return;
      }
      const chunks = []; let total = 0;
      res.on('data', (c) => { total += c.length; if (total > MAX_PROXY_BYTES) { res.destroy(); reject(new Error('response too large')); } else chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, text: () => Buffer.concat(chunks).toString('utf8'), headers: { get: (k) => res.headers[k.toLowerCase()] || null } }));
      res.on('error', reject);
    });
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}
async function fetchText(url) {
  let cur = url;
  for (let hop = 0; hop < 5; hop++) {
    const { url: validUrl, address, family } = await assertPublicUrl(cur);
    const r = await _pinnedFetch(validUrl, address, family);
    if (r.status >= 300 && r.status < 400) { const loc = r.headers.get('location'); if (!loc) throw new Error('bad redirect'); cur = new URL(loc, cur).toString(); continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return typeof r.text === 'function' ? await r.text() : '';
  }
  throw new Error('too many redirects');
}
function _parseOg(html, url) {
  const meta = (name) => {
    const re = new RegExp('<meta[^>]+(?:property|name)=["\x27]' + name + '["\x27][^>]+content=["\x27]([^"\x27]*)["\x27]', 'i');
    const re2 = new RegExp('<meta[^>]+content=["\x27]([^"\x27]*)["\x27][^>]+(?:property|name)=["\x27]' + name + '["\x27]', 'i');
    return decodeXml((html.match(re) || html.match(re2) || [])[1] || '');
  };
  const title = meta('og:title') || meta('twitter:title') || decodeXml((html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '');
  const description = meta('og:description') || meta('twitter:description') || meta('description');
  let image = meta('og:image') || meta('twitter:image');
  if (image && !/^https?:\/\//i.test(image)) { try { image = new URL(image, url).href; } catch { image = ''; } }
  const siteName = meta('og:site_name') || '';
  if (!title && !description && !image) return { error: 'no_metadata', url };
  return { title: title.slice(0, 300), description: description.slice(0, 500), image: image || '', siteName: siteName.slice(0, 100), url };
}
function _ytVideos(xml) {   // parse a YouTube RSS (channel OR playlist) into our video list
  const videos = [];
  for (const e of xml.split('<entry>').slice(1)) {
    const vid = (e.match(/<yt:videoId>([^<]+)</) || [])[1]; if (!vid) continue;
    videos.push({ id: vid, ytId: vid, title: decodeXml((e.match(/<title>([^<]+)</) || [])[1] || ''), published: (e.match(/<published>([^<]+)</) || [])[1] || '', thumb: 'https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg' });
  }
  return videos;
}
async function resolveYouTube(input) {
  // FEDERATION Phase 5 Tier 1 — PLAYLIST support (incl. UNLISTED). YouTube's playlist RSS is keyed by
  // playlist_id, and an unlisted playlist is reachable BY ID — so a church can point at an unlisted playlist
  // (not publicly searchable / not on their channel) and its videos surface here, without any self-hosting.
  const playlistId = (input.match(/[?&]list=([\w-]+)/) || input.match(/^((?:PL|UU|OL|FL|RD|LL)[\w-]+)$/) || [])[1] || null;
  if (playlistId) {
    const xml = await fetchText('https://www.youtube.com/feeds/videos.xml?playlist_id=' + playlistId);
    return { channel: { name: decodeXml((xml.match(/<title>([^<]+)<\/title>/) || [])[1] || 'Playlist'), url: 'https://www.youtube.com/playlist?list=' + playlistId, platform: 'youtube', playlist: playlistId }, videos: _ytVideos(xml) };
  }
  let channelId = (input.match(/channel\/(UC[\w-]+)/) || input.match(/^(UC[\w-]+)$/) || [])[1] || null;
  if (!channelId) {
    let pageUrl = input;
    if (/^@[\w.\-]+$/.test(input)) pageUrl = 'https://www.youtube.com/' + input;
    else if (!/^https?:/i.test(input)) pageUrl = 'https://www.youtube.com/' + input.replace(/^\/+/, '');
    const html = await fetchText(pageUrl);
    channelId = (html.match(/"channelId":"(UC[\w-]+)"/) || html.match(/channel\/(UC[\w-]+)/) || [])[1] || null;
  }
  if (!channelId) throw new Error('could not resolve YouTube channel');
  const xml = await fetchText('https://www.youtube.com/feeds/videos.xml?channel_id=' + channelId);
  const chName = decodeXml((xml.match(/<title>([^<]+)<\/title>/) || [])[1] || 'Channel');
  return { channel: { name: chName, url: 'https://www.youtube.com/channel/' + channelId, platform: 'youtube' }, videos: _ytVideos(xml) };
}
async function resolveRumble(input) {
  // Rumble has no clean public feed; best-effort scrape of the channel page for video links.
  const html = await fetchText(input);
  const name = decodeXml((html.match(/<title>([^<]+)<\/title>/) || [])[1] || 'Channel').replace(/\s*-\s*Rumble.*$/i, '');
  const videos = []; const seen = new Set(); const re = /href="(\/v[a-z0-9]+-[^"]+\.html)"/gi; let m;
  while ((m = re.exec(html)) && videos.length < 15) { if (seen.has(m[1])) continue; seen.add(m[1]); videos.push({ id: m[1], rumbleUrl: 'https://rumble.com' + m[1], title: '', published: '', thumb: '' }); }
  return { channel: { name, url: input, platform: 'rumble' }, videos };
}
async function getFeed(url) {
  const cached = feedCache.get(url); if (cached && Date.now() - cached.ts < FEED_TTL) return cached.data;
  let data;
  if (/youtu\.?be|youtube\.com/.test(url) || /^@[\w.\-]+$/.test(url) || /^UC[\w-]+$/.test(url) || /^(?:PL|UU|OL|FL|RD|LL)[\w-]+$/.test(url)) data = await resolveYouTube(url);   // Phase 5: bare channel OR playlist id
  else if (/rumble\.com/.test(url)) data = await resolveRumble(url);
  else data = { channel: { url, platform: 'link' }, videos: [] };
  boundCache(feedCache); feedCache.set(url, { ts: Date.now(), data });
  return data;
}

// ---- audio feed proxy: a church's podcast RSS -> episodes the Listen tab streams (CORS-free) ----
const audioCache = new Map();
const pickTag = (block, tag) => { const m = block.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i')); return m ? decodeXml(m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim()) : ''; };
async function resolvePodcast(url) {
  const xml = await fetchText(url);
  const head = xml.split('<item')[0];
  const chName = pickTag(head, 'title') || 'Podcast';
  const chImg = (head.match(/<itunes:image[^>]*href="([^"]+)"/i) || head.match(/<image>[\s\S]*?<url>([^<]+)<\/url>/i) || [])[1] || '';
  const episodes = [];
  for (const part of xml.split('<item').slice(1)) {
    const block = '<item' + part.split('</item>')[0];
    const enc = block.match(/<enclosure[^>]*url="([^"]+)"[^>]*>/i);
    const audio = enc ? enc[1] : '';
    const type = (block.match(/<enclosure[^>]*type="([^"]+)"/i) || [])[1] || '';
    if (!audio || (type && !/audio/i.test(type) && !/\.(mp3|m4a|aac|ogg|wav)(\?|$)/i.test(audio))) continue;
    episodes.push({
      id: pickTag(block, 'guid') || audio,
      title: pickTag(block, 'title') || 'Episode',
      audio, published: pickTag(block, 'pubDate'),
      duration: pickTag(block, 'itunes:duration'),
      image: (block.match(/<itunes:image[^>]*href="([^"]+)"/i) || [])[1] || chImg,
    });
    if (episodes.length >= 50) break;
  }
  return { channel: { name: chName, image: chImg, url, platform: 'podcast' }, episodes };
}
async function getAudioFeed(url) {
  const c = audioCache.get(url); if (c && Date.now() - c.ts < FEED_TTL) return c.data;
  const data = await resolvePodcast(url);
  boundCache(audioCache); audioCache.set(url, { ts: Date.now(), data });
  return data;
}

// security response headers. By default the CSP is compatible with the RAW (runtime-Babel) build the
// gateway serves from the repo (Babel needs 'unsafe-eval'; its injected transpiled code needs
// 'unsafe-inline'). When the gateway instead serves a PRE-TRANSPILED build (no Babel — like sync-web /
// build-pages produce), set STRICT_CSP=1 to drop both from script-src — keeping only 'wasm-unsafe-eval'
// for sql.js. The Cloudflare Pages deploy is already strict via its own _headers (build-pages.sh).
// Referrer-Policy: no-referrer also stops invite links (which carry a seed in the URL) leaking via Referer.
//
// SECURITY-AUDIT-2026-06-24 M4 (standing residual): default-off STRICT_CSP keeps the gateway-served
// raw-JSX path working but leaves runtime-Babel-eval as a real XSS amplifier on every church relay
// that runs `relay-app/install.sh`. The proper fix is to pre-transpile JSX in install.sh so STRICT_CSP=1
// becomes the default. Tracked; not in this commit. Production-grade church operators can set
// `STRICT_CSP=1` in the systemd unit's Environment= today AFTER they've run `bash scripts/sync-web.sh`
// to populate www/ — but the default repo serve at `/` still loads .jsx files via Babel.
const SEC_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN' };
// D1: auto-detect a pre-transpiled build so the strict, eval-free CSP turns on with no per-operator env. A
// build is "strict" when its served index.html loads NO in-browser Babel. Read the shell for `text/babel`
// rather than probing for vendor/babel.min.js — the relay update extracts OVER existing files without pruning,
// so a stale babel.min.js can linger on disk after the switch and would wrongly force the lax CSP back on.
let _strictWeb = !!process.env.STRICT_CSP;
// Auto-detect: engage the strict, eval-free CSP only when EVERY served app shell is pre-transpiled (no in-browser
// Babel). Requiring all of them avoids the mismatch where a strict index.html forces a CSP that breaks a still-lax
// steward.html — the shell that holds the church key, where an XSS backstop matters most — or a still-lax
// finance.html (T1Finance, 2026-11-17: the finance app, which holds a helper key). index.html must exist; a shell
// that is absent (an older build without finance.html) does not count against it, as steward.html never did.
// The ONE CSP below applies to every page, so one lax shell must keep it lax. scripts/build-strict-tgz.sh and
// scripts/build-pages.sh transpile the same three shells.
const STRICT_SHELLS = ['index.html', 'steward.html', 'finance.html'];
function shellsAreStrict(readShell) {
  for (const f of STRICT_SHELLS) {
    let html = null;
    try { html = readShell(f); } catch { html = null; }
    if (html == null) { if (f === 'index.html') return false; continue; }
    if (String(html).includes('type="text/babel"')) return false;
  }
  return true;
}
try {
  if (!_strictWeb) _strictWeb = shellsAreStrict((f) => readFileSync(join(ROOT, f), 'utf8'));
} catch {}
const CSP = [
  "default-src 'self'",
  _strictWeb ? "script-src 'self' 'wasm-unsafe-eval'" : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  // SECURITY-AUDIT-2026-06-24 M11 followup: dropped the Google Fonts allowlist now that all marketing
  // HTML loads vendor/fonts/fonts.css locally. style-src 'unsafe-inline' stays for the marketing pages'
  // <style> blocks; font-src self covers the local woff2s.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  // SECURITY-AUDIT-2026-07-06 M8: the profile-picture/accent/thumb url() BEACON vector is closed at the
  // SOURCE now (safeImgUrl/safeCssColor reject remote URLs before they reach CSS; v.thumb pinned to i.ytimg.com).
  // img-src MUST keep 'https:' because podcast/sermon artwork (<itunes:image>) is legitimately remote and
  // pulled un-proxied from the church's RSS feed (getAudioFeed) — tightening here would blank that artwork on
  // web. A future full lockdown needs the feed proxy to same-origin the images first.
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' https: wss: ws:",
  // frame-src admits the cookieless YouTube embed host (app/screens-watch.jsx ytEmbedSrc → the ONE cross-origin
  // iframe on the Watch screen). Without it the iframe is blocked and the player is a black box in the browser.
  // Only youtube-nocookie.com is listed: no app iframe loads from www.youtube.com (a nested frame the YT player
  // may open lives inside the youtube-nocookie document and is governed by THAT document's CSP, not ours).
  "object-src 'none'", "base-uri 'self'", "frame-src 'self' https://www.youtube-nocookie.com", "frame-ancestors 'self'",
].join('; ');

// ── L1: throttle the unauthenticated /audiozip proxy (memory/bandwidth amplification) ──────────
// /audiozip buffers up to 30 MB/request in RAM from an upstream. It's SSRF-safe + length-capped, but
// unauthenticated + unthrottled a flood is an amplification DoS. Two bounds: a GLOBAL ceiling on
// concurrent in-flight upstream fetches (the real protection — behind the public tunnel every client
// shares one source address, so per-IP alone is weak), plus a light best-effort per-IP rate limit.
const AZ_MAX_CONCURRENT = 4;                 // most simultaneous upstream fetches we'll buffer at once
const AZ_WINDOW_MS = 60_000, AZ_MAX_PER_WINDOW = 200;   // per-IP: ~200 requests/min — SECURITY-AUDIT-2026-06-24 L11: raised from 30 because Tailscale Funnel / cloudflared collapse every public client behind one source IP. 4-concurrent global cap (AZ_MAX_CONCURRENT) remains the real DoS protection.
let azInFlight = 0;
const azHits = new Map();                    // ip -> [recent request timestamps]
let _nip05Map = { ts: 0, map: null };        // cached slug->pubkey for /.well-known/nostr.json (rebuilt ≤ every 30s) so hammering ?name= can't trigger a full kind-0 scan+parse per request (M5)
function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || (req.socket && req.socket.remoteAddress) || 'unknown';
}
function azRateLimited(ip) {
  const now = Date.now();
  const arr = (azHits.get(ip) || []).filter(t => now - t < AZ_WINDOW_MS);
  arr.push(now); azHits.set(ip, arr);
  if (azHits.size > 5000) for (const [k, v] of azHits) { if (!v.length || now - v[v.length - 1] > AZ_WINDOW_MS) azHits.delete(k); }
  return arr.length > AZ_MAX_PER_WINDOW;
}

// ── Tailscale control (powers the "Go public" wizard in relay-app/control.html) ────────────────
// The installer grants the relay user `tailscale set --operator`, so these run without sudo. Every
// route that calls these is gated behind the admin token (adminOK) — nothing here is interpolated
// into a shell (spawn with an arg array), and the only caller-supplied value (an optional auth key)
// is format-checked first.
// Overridable so a box that keeps tailscale outside PATH still works — and so a TEST can put a relay into the
// "no public address anywhere" state deliberately. That state is otherwise inherited from whatever machine the
// suite runs on: this dev box has a funnel, so every spawned relay would pick up a public address and the
// loopback-only cases would pass here and fail on a machine without tailscale, or the reverse.
// Users: tsRun() below (every tailscale query — tsState, tsStateCached, /tailscale/*) and the funnel `serve`
// spawn in the /tailscale/funnel route. Nothing else shells out to tailscale.
const TS_BIN = process.env.TRINITY_TAILSCALE_BIN || 'tailscale';
function tsRun(args, { timeoutMs = 12000 } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false, child;
    const finish = (code) => { if (done) return; done = true; resolve({ code, out, err }); };
    try { child = spawn(TS_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { resolve({ code: -1, out: '', err: String((e && e.message) || e), missing: true }); return; }
    child.on('error', (e) => { err += String((e && e.message) || e); finish(-1); });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => finish(code));
    if (timeoutMs) setTimeout(() => finish(0), timeoutMs);
  });
}
// ── THE THREE TAILSCALE SPAWNS tsState() MAKES, AND THE BUDGET FOR EACH ──────────────────────────
// Named, in one object, because a number in ANOTHER FILE is derived from their sum. The Suite launcher
// (relay-app/home.js) will not say "first time here" until /relay-names/mine has answered; that route awaits
// tsState() (its ownUrl); and tsState() spawns the CLI up to three times in sequence. So the slowest HONEST
// answer a box can give is this sum — and the launcher's first-run ceiling has to stay above it, or a box
// that WILL answer is sent back to the two doors with the card never shown (AUDIT-suite-B4 N1).
// AUDIT-round-c C1 is why they are named rather than written inline: the auditor raised the first budget
// 8000 → 22000, the launcher decided "doors" at 25 168 ms on a box that answered at 34 045 ms — N1 verbatim
// — and the file written to defend against N1 stayed 9 pass / 0 fail, because nothing coupled the two
// numbers. scripts/the-suite-first-run-is-one-guided-path.test.mjs now reads this object and home.js's
// three named numbers and fails if they drift apart; it also fails if a tsRun() inside tsState() takes a
// budget that did not come from here (a fourth spawn, or a literal put back), because then the sum is no
// longer the truth.
// Users: tsState() below, and nothing else — the other tsRun() callers are not on the launcher's path.
const TS_STATE_BUDGETS_MS = { status: 8000, serveStatus: 6000, funnelStatus: 6000 };
// The control panel polls /tailscale/state every 4s while open; each tsState() spawns 1–3 tailscale CLIs.
// Cache it briefly so an open panel doesn't churn subprocesses for state that changes on the order of minutes.
// Actions (up/funnel) reset _tsCacheAt so they still read fresh.
let _tsCache = null, _tsCacheAt = 0;
async function tsStateCached() { if (_tsCache && Date.now() - _tsCacheAt < 8000) return _tsCache; _tsCache = await tsState(); _tsCacheAt = Date.now(); return _tsCache; }
async function tsState() {
  const st = await tsRun(['status', '--json'], { timeoutMs: TS_STATE_BUDGETS_MS.status });
  if (st.missing || st.code === -1 || /not found|executable file not found|no such file|enoent/i.test(st.err)) return { installed: false };   // -1/ENOENT = spawn failed → tailscale not installed (e.g. desktop app)
  let j = null; try { j = JSON.parse(st.out); } catch {}
  if (!j) {
    const needsOperator = /operator|access denied|permission denied|use sudo|connect: permission/i.test(st.err);
    return { installed: true, backendState: 'Unknown', needsOperator, error: (st.err || '').trim().slice(0, 200) };
  }
  const backendState = j.BackendState || 'Unknown';
  const dnsName = String((j.Self && j.Self.DNSName) || '').replace(/\.$/, '');
  let funnelOn = false;
  const sv = await tsRun(['serve', 'status', '--json'], { timeoutMs: TS_STATE_BUDGETS_MS.serveStatus });
  try { const sj = JSON.parse(sv.out); funnelOn = !!(sj && sj.AllowFunnel && Object.values(sj.AllowFunnel).some(Boolean)); } catch {}
  if (!funnelOn) { const fn = await tsRun(['funnel', 'status'], { timeoutMs: TS_STATE_BUDGETS_MS.funnelStatus }); if (/https:\/\/\S+/.test(fn.out)) funnelOn = true; }
  const publicUrl = (funnelOn && dnsName) ? 'https://' + dnsName : '';
  return { installed: true, backendState, loggedIn: backendState === 'Running', dnsName, funnelOn, publicUrl, relayWss: publicUrl ? publicUrl.replace(/^https/, 'wss') + '/relay' : '' };
}

// C1/thin-pipe: gzip compressible text assets on the fly, cached by path+mtime. The app bundle is ~2–5 MB of JS
// served UNCOMPRESSED — minutes on 2G for a self-hosted relay (a8 gets Cloudflare edge gzip; self-hosts don't). gzip
// is ~3–4× on JS, and caching means we compress each asset at most once no matter how many members cold-load it.
const GZIP_TYPES = new Set(['.js', '.mjs', '.jsx', '.css', '.json', '.svg', '.txt', '.xml', '.map', '.wasm', '.html']);
const _gzCache = new Map();   // filepath -> { mtimeMs, buf }
const _acceptsGzip = (req) => /(^|,)\s*gzip\b/i.test(req.headers['accept-encoding'] || '');
function _gzipFile(file, mtimeMs) {
  const c = _gzCache.get(file);
  if (c && c.mtimeMs === mtimeMs) return c.buf;
  let buf; try { buf = gzipSync(readFileSync(file), { level: 6 }); } catch { return null; }
  if (_gzCache.size > 400) _gzCache.clear();   // bounded — the asset set is small; a full clear is fine on overflow
  _gzCache.set(file, { mtimeMs, buf });
  return buf;
}
function _gzipBuf(body) { try { return gzipSync(body, { level: 6 }); } catch { return null; } }

// ── THE CHURCH'S WEBSITE: /public/<npub>/calendar.ics and /public/<npub>/e/<id>.ics ────────────────────────
// reference/DESIGN-embeddable-church-info.md, phase 1, address mode 1 (the church's own relay).
//
// THE RULE, in the design's words: a document is served here ONLY IF (a) its church has the type switched on
// and (b) the item is not opted out. Everything else — every other document type, an unknown church, a church
// with no share: document, a switch that is off, an opted-out id, an id that was never public — is a 404 that
// looks the same from outside. The WebSocket read gate (canRead) is untouched: it stays default-deny and has
// no rule for share: or pubevent:, so an anonymous REQ for either still gets nothing. This route reads the
// two maps note() fills and the church's public kind-0 name (already public to anyone), and dials nothing:
// CLAUDE.md rule 10 — the feed is built from this relay's own store and no other machine is consulted.
//
// WHAT IS IN THE BYTES: the noticeboard fields of each public event, and the church's display name. No URL, no
// hostname, no member, no attendee, no count of anything private. An opted-out event is absent from the feed,
// from its own per-event address, and from the count of VEVENTs — there is no "N events" line anywhere.
//
// HEADERS: text/calendar, cacheable for five minutes by anyone (it is public), the strict no-source CSP, no
// cookie of any kind, CORS open (a website builder's script may fetch it cross-origin; that is the use).
const PUBLIC_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
// The widget's own CSP is the same no-source policy plus 'self' on script-src, so the ONE script tag it is
// loaded as may run, and nothing else may load — no CDN, no font. img-src is 'self' data: ONLY (calendar-pilot
// item 3b, owner go-ahead to show event cover images on the public widget): the capped cover photos are
// same-origin data: URIs, so this admits them WITHOUT opening any external/third-party host — no https:, no CDN.
// The no-third-party rule is otherwise intact (public-widget.mjs's module comment, design/widget-mock/README.md).
const WIDGET_CSP = "default-src 'none'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const PUBLIC_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/(?:calendar\.ics|e\/([A-Za-z0-9_-]{1,64})\.ics)$/;
const WIDGET_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/widget\.js$/;
const WIDGET_PREVIEW_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/widget-preview$/;
// THE ONE FRAMABLE SURFACE on this relay — /public/<npub>/embed?mode=<mode>. It is the HTML a church pastes
// (as an <iframe src>) into a site builder that sandboxes a pasted <script> (Google Sites, Wix, Squarespace),
// where the widget.js snippet never runs. See the route in publicFeed() for why loosening framing HERE is safe.
const WIDGET_EMBED_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/embed$/;
// The embed page is the ONLY surface where widget.js actually RUNS under an enforced CSP: the widget.js
// *response* carries WIDGET_CSP but a CSP on a script response governs nothing, and the widget-preview page
// (steward console) serves NO CSP at all. So this policy must admit EVERYTHING the widget legitimately does,
// or the embed renders broken — proven empirically 2026-11-06 (headless Chromium, default-src 'none'):
//   - script-src 'self'        — the one <script src=".../widget.js"> tag.
//   - connect-src 'self'       — widget.js's SAME-ORIGIN fetches (calendar.ics, event-images.json, sermons.xml,
//                                plans.json, devotionals.json). Without it these fall back to default-src 'none'
//                                and are blocked → "Calendar unavailable right now". No third-party host.
//   - img-src 'self' data:     — event cover photos are same-origin data: URIs (same basis as WIDGET_CSP). No https:.
//   - style-src 'self' 'unsafe-inline' — the embed HTML's own inline <style> AND the single <style> block
//                                widget.js injects (public-widget.mjs ~L310) are BOTH blocked without it (verified
//                                rgb(0,0,0) vs the intended colours). All widget CSS is fixed same-origin content
//                                written via textContent, never from steward free text, so 'unsafe-inline' here
//                                opens no injection vector; it matches the main app CSP's style-src and touches
//                                style only (never script-src). No external stylesheet is ever loaded.
// This is therefore NOT WIDGET_CSP byte-for-byte: it adds connect-src + style-src (which WIDGET_CSP never needed,
// as nothing ever enforced WIDGET_CSP) and opens frame-ancestors to * so a church's own site may frame it
// cross-origin — the single place in this file that may be framed off-origin. No source is third-party.
const WIDGET_EMBED_CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors *; base-uri 'none'; form-action 'none'";
const EVENT_IMAGES_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/event-images\.json$/;
const SERMON_FEED_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/sermons\.xml$/;
const PLANS_FEED_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/plans\.json$/;
const DEVOS_FEED_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/devotionals\.json$/;
const VERSE_PROMPT_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/verse-prompt\.json$/;
const PUBLIC_MEDIA_ROUTE = /^\/public\/(npub1[a-z0-9]{58})\/media\/([0-9a-f]{64})$/;
// Built once — the script is identical for every church, so there is nothing per-church to rebuild per request.
let _widgetJs = null;
function widgetJs() { if (_widgetJs === null) _widgetJs = buildWidgetScript(); return _widgetJs; }
// PHASE 2: "how far ahead the feed runs" (Settings → Your website). Applied to the WHOLE-FEED route only —
// a direct `/e/<id>.ics` address is a link someone was given on purpose and keeps working regardless, the
// same as an opted-out id already does not get a special case there. Calendar-month arithmetic (not a fixed
// day count), so "6 months" means the same thing a steward reading the setting would expect.
function horizonCutoff(months, at = new Date()) {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  d.setUTCMonth(d.getUTCMonth() + (Number.isFinite(months) ? months : 6));
  return d.toISOString().slice(0, 10);
}
function publicFeed(req, res, route) {
  const notFound = () => { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': PUBLIC_CSP, ...SEC_HEADERS }); res.end('not found'); };
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'Allow': 'GET, HEAD', 'Content-Security-Policy': PUBLIC_CSP, ...SEC_HEADERS }); res.end(); return; }
  // THE WIDGET SCRIPT. Same rules as the feed itself: the church this route names must exist on this relay
  // and have the calendar switch on, or it is the identical 404 as everything else here — a church that
  // switches sharing off gets a script tag that quietly fails to fetch, not one still serving its calendar.
  const wm = WIDGET_ROUTE.exec(route);
  if (wm) {
    const wcp = toHexPub(wm[1]);
    if (!wcp || !CHURCH_PUBS.has(wcp)) return notFound();
    const wshare = SHARE_BY.get(wcp);
    if (!wshare || !(wshare.calendar || wshare.sermons || wshare.plans || wshare.devos)) return notFound();
    const wbody = Buffer.from(widgetJs(), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': wbody.length,
      'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': WIDGET_CSP,
      'Access-Control-Allow-Origin': '*', ...SEC_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : wbody);
    return;
  }
  // WIDGET PREVIEW — /public/<npub>/widget-preview?mode=list|compact|month. A minimal HTML page that
  // embeds the widget script so the steward console can show a live preview in an iframe.
  const wp = WIDGET_PREVIEW_ROUTE.exec(route);
  if (wp) {
    const wpcp = toHexPub(wp[1]);
    if (!wpcp || !CHURCH_PUBS.has(wpcp)) return notFound();
    const wpshare = SHARE_BY.get(wpcp);
    const wpModeRaw = req.url && new URL('http://x' + req.url).searchParams.get('mode');
    const wpMode = ['list', 'compact', 'month', 'sermons', 'sermons-sm', 'sermons-lg', 'plans', 'plans-sm', 'plans-lg', 'devos', 'devos-sm', 'devos-lg'].includes(wpModeRaw) ? wpModeRaw : 'list';
    const wpNeedsFlag = wpMode.startsWith('sermons') ? 'sermons' : wpMode.startsWith('plans') ? 'plans' : wpMode.startsWith('devos') ? 'devos' : 'calendar';
    if (!wpshare || !wpshare[wpNeedsFlag]) return notFound();
    const wpHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:12px;font-family:system-ui,-apple-system,sans-serif;background:#f7f4ef}</style></head><body><script src="/public/${wp[1]}/widget.js?v=${BUILD.short}&_=${Date.now()}" data-mode="${wpMode}" data-preview="1"><\/script></body></html>`;
    const wpBody = Buffer.from(wpHtml, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Content-Length': wpBody.length,
      'Cache-Control': 'no-store', 'X-Frame-Options': 'SAMEORIGIN', ...SEC_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : wpBody);
    return;
  }
  // PUBLIC EMBED PAGE — /public/<npub>/embed?mode=<mode>. The ONE route on this relay that may be framed by
  // any origin. A church pastes `<iframe src=".../embed?mode=list">` into its site; a site builder that
  // sandboxes a pasted <script> (Google Sites, Wix, Squarespace) renders the iframe where the widget.js
  // snippet silently fails to run. The page it serves is the IDENTICAL public, no-auth, no-cookie widget the
  // widget-preview route above serves — nothing here is privileged, secret, or acts on a click, so framing it
  // cross-origin has no clickjacking value and is the deliberate exception to the frame lock.
  //
  // CLAUDE.md rule 10 / SEC_HEADERS: this block builds its OWN header object and MUST NOT spread SEC_HEADERS,
  // because SEC_HEADERS carries X-Frame-Options: SAMEORIGIN — the very header that would stop a cross-origin
  // site from framing this page. So it sends NO X-Frame-Options and a CSP (WIDGET_EMBED_CSP) whose
  // frame-ancestors is open while every other directive is as tight as the widget's own (default-src 'none';
  // script-src 'self' for the one widget.js tag). It keeps the harmless half of SEC_HEADERS — nosniff and the
  // no-referrer policy — by hand. The framing loosening does not reach any other route.
  //
  // Validation is byte-for-byte the widget-preview gate above: npub shape by the route regex, mode allow-list,
  // church exists on this relay, and the per-mode share flag is on. Switching sharing off 404s it at once.
  const we = WIDGET_EMBED_ROUTE.exec(route);
  if (we) {
    const wecp = toHexPub(we[1]);
    if (!wecp || !CHURCH_PUBS.has(wecp)) return notFound();
    const weshare = SHARE_BY.get(wecp);
    const weModeRaw = req.url && new URL('http://x' + req.url).searchParams.get('mode');
    const weMode = ['list', 'compact', 'month', 'sermons', 'sermons-sm', 'sermons-lg', 'plans', 'plans-sm', 'plans-lg', 'devos', 'devos-sm', 'devos-lg'].includes(weModeRaw) ? weModeRaw : 'list';
    const weNeedsFlag = weMode.startsWith('sermons') ? 'sermons' : weMode.startsWith('plans') ? 'plans' : weMode.startsWith('devos') ? 'devos' : 'calendar';
    if (!weshare || !weshare[weNeedsFlag]) return notFound();
    const weHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:0;background:transparent}body{font-family:system-ui,-apple-system,sans-serif}</style></head><body><script src="/public/${we[1]}/widget.js?v=${BUILD.short}" data-mode="${weMode}"><\/script></body></html>`;
    const weBody = Buffer.from(weHtml, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Content-Length': weBody.length,
      'Cache-Control': 'public, max-age=300',
      'Content-Security-Policy': WIDGET_EMBED_CSP,
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    });
    res.end(req.method === 'HEAD' ? undefined : weBody);
    return;
  }
  // EVENT IMAGES — /public/<npub>/event-images.json. The embeddable widget's SECOND same-origin fetch
  // (calendar-pilot-2026-11-05 item 3b, owner go-ahead to show event cover images on the public widget).
  // The .ics itself stays IMAGE-FREE by design — a data: URI must never bloat a calendar subscription — so the
  // widget, after it has the events from calendar.ics, reads the cover photo + focal point from HERE instead,
  // as a small JSON map { <eventId>: { image, imgPos, imgZoom } }. SAME GATE as the calendar feed: the church
  // must exist, the calendar switch must be on, and an opted-out event is absent (it exposes no image either).
  // Built from the PUBEVENTS map the relay already holds (publicEventFields already size-caps each image; the
  // cap is re-checked here as a defensive backstop). No store read, no other machine dialled — CLAUDE.md rule 10.
  const ef = EVENT_IMAGES_ROUTE.exec(route);
  if (ef) {
    const ecp = toHexPub(ef[1]);
    if (!ecp || !CHURCH_PUBS.has(ecp)) return notFound();
    const eshare = SHARE_BY.get(ecp);
    if (!eshare || !eshare.calendar) return notFound();       // same switch as calendar.ics — off reads as 404
    const emap = PUBEVENTS.get(ecp);
    const out = {};
    if (emap) {
      for (const ev of emap.values()) {
        if (eshare.optOut && eshare.optOut.has(ev.id)) continue;   // an opted-out event is absent from the feed AND its image
        const img = (typeof ev.image === 'string' && ev.image.length <= PUB_IMG_MAX && /^data:image\//.test(ev.image)) ? ev.image : '';
        if (!img) continue;                                   // only events that carry a capped image appear in the map
        out[ev.id] = { image: img, imgPos: ev.imgPos || null, imgZoom: (typeof ev.imgZoom === 'number' ? ev.imgZoom : 1) };
      }
    }
    const ebody = Buffer.from(JSON.stringify(out), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': ebody.length,
      'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': PUBLIC_CSP,
      'Access-Control-Allow-Origin': '*', ...SEC_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : ebody);
    return;
  }
  // SERMON PODCAST FEED — /public/<npub>/sermons.xml. Same gate as the calendar: the church must exist
  // on this relay and have sermons sharing on. The RSS carries only noticeboard fields (title, speaker,
  // scripture ref, duration) and a content-addressed media URL on this same relay.
  const sf = SERMON_FEED_ROUTE.exec(route);
  if (sf) {
    const scp = toHexPub(sf[1]);
    if (!scp || !CHURCH_PUBS.has(scp)) return notFound();
    const sshare = SHARE_BY.get(scp);
    if (!sshare || !sshare.sermons) return notFound();
    const all = PUBSERMONS.get(scp);
    let sermons = all ? [...all.values()] : [];
    sermons.sort((a, b) => ((b.contentTs || b.ts || b.at || 0) - (a.contentTs || a.ts || a.at || 0)));
    if (sshare.sermonLimit) sermons = sermons.slice(0, sshare.sermonLimit);
    let sname = (sshare.sermonFeedName || '').trim();
    if (!sname) try { const prof = store.query({ kinds: [0], authors: [scp], limit: 1 })[0]; if (prof) sname = String(JSON.parse(prof.content || '{}').name || '').slice(0, 120); } catch {}
    const proto = req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http');
    const host = (req.headers['x-forwarded-host'] || req.headers['host'] || '').split(',')[0].trim();
    const baseUrl = proto + '://' + host;
    const sbody = Buffer.from(buildSermonFeed(sermons, { name: sname, churchNpub: sf[1], baseUrl }), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/rss+xml; charset=utf-8', 'Content-Length': sbody.length,
      'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': PUBLIC_CSP,
      'Access-Control-Allow-Origin': '*', ...SEC_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : sbody);
    return;
  }
  // READING PLANS FEED — /public/<npub>/plans.json. Same gate pattern: church exists and plans sharing on.
  const pf = PLANS_FEED_ROUTE.exec(route);
  if (pf) {
    const pcp = toHexPub(pf[1]);
    if (!pcp || !CHURCH_PUBS.has(pcp)) return notFound();
    const pshare = SHARE_BY.get(pcp);
    if (!pshare || !pshare.plans) return notFound();
    const all = PUBPLANS.get(pcp);
    const pnow = Math.floor(Date.now() / 1000);
    let plans = all ? [...all.values()].filter(p => !p.publishAt || p.publishAt <= pnow) : [];
    plans.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (pshare.planLimit) plans = plans.slice(0, pshare.planLimit);
    let pname = '';
    try { const prof = store.query({ kinds: [0], authors: [pcp], limit: 1 })[0]; if (prof) pname = String(JSON.parse(prof.content || '{}').name || '').slice(0, 120); } catch {}
    const pbody = Buffer.from(buildPlansFeed(plans, { name: pname, churchNpub: pf[1], baseUrl: (req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')) + '://' + ((req.headers['x-forwarded-host'] || req.headers['host'] || '').split(',')[0].trim()) }), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': pbody.length,
      'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': PUBLIC_CSP,
      'Access-Control-Allow-Origin': '*', ...SEC_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : pbody);
    return;
  }
  // THE VERSE PROMPT — /public/<npub>/verse-prompt.json, read by members' home-screen widgets in the background
  // (reference/PLAN-phone-widget-2026-11-16.html §4b). Same gate pattern as the other feeds: a church this relay
  // holds, its versePrompt switch on, and a live public copy — or the identical 404. The body is rebuilt from the
  // admitted fields, so it carries references and times only: no note, no church name.
  const vpm = VERSE_PROMPT_ROUTE.exec(route);
  if (vpm) {
    const vcp = toHexPub(vpm[1]);
    if (!vcp || !CHURCH_PUBS.has(vcp)) return notFound();
    const vshare = SHARE_BY.get(vcp);
    if (!vshare || !vshare.versePrompt) return notFound();
    const vp = PUBVERSE.get(vcp);
    if (!vp || !vp.fields) return notFound();
    const vbody = Buffer.from(buildVersePromptFeed(vp.fields, vp.ts), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': vbody.length,
      'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': PUBLIC_CSP,
      'Access-Control-Allow-Origin': '*', ...SEC_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : vbody);
    return;
  }
  // DEVOTIONALS FEED — /public/<npub>/devotionals.json. Same gate pattern as plans.
  const df = DEVOS_FEED_ROUTE.exec(route);
  if (df) {
    const dcp = toHexPub(df[1]);
    if (!dcp || !CHURCH_PUBS.has(dcp)) return notFound();
    const dshare = SHARE_BY.get(dcp);
    if (!dshare || !dshare.devos) return notFound();
    const all = PUBDEVOS.get(dcp);
    const dnow = Math.floor(Date.now() / 1000);
    let devos = all ? [...all.values()].filter(d => !d.publishAt || d.publishAt <= dnow) : [];
    devos.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (dshare.devoLimit) devos = devos.slice(0, dshare.devoLimit);
    let dname = '';
    try { const prof = store.query({ kinds: [0], authors: [dcp], limit: 1 })[0]; if (prof) dname = String(JSON.parse(prof.content || '{}').name || '').slice(0, 120); } catch {}
    const dbody = Buffer.from(buildDevosFeed(devos, { name: dname, churchNpub: df[1], baseUrl: (req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')) + '://' + ((req.headers['x-forwarded-host'] || req.headers['host'] || '').split(',')[0].trim()) }), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': dbody.length,
      'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': PUBLIC_CSP,
      'Access-Control-Allow-Origin': '*', ...SEC_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : dbody);
    return;
  }
  // PUBLIC MEDIA — /public/<npub>/media/<sha256>. Serves a sermon's audio/video blob WITHOUT member auth,
  // gated on three conditions: (a) the church exists, (b) sermons sharing is on, (c) the sha256 is
  // referenced by a sermon from that church. A church that switches sharing off gets 404 on every media
  // URL, same as the feed itself. This does NOT widen the WebSocket read gate (canRead stays default-deny).
  const pm = PUBLIC_MEDIA_ROUTE.exec(route);
  if (pm) {
    const mcp = toHexPub(pm[1]);
    if (!mcp || !CHURCH_PUBS.has(mcp)) return notFound();
    const mshare = SHARE_BY.get(mcp);
    if (!mshare || !mshare.sermons) return notFound();
    const sha = pm[2];
    const smap = PUBSERMONS.get(mcp);
    if (!smap || ![...smap.values()].some(s => s.sha256 === sha)) return notFound();
    const file = join(BLOB_DIR, sha); let st; try { st = statSync(file); } catch { return notFound(); }
    let ct = 'application/octet-stream'; try { ct = readFileSync(join(BLOB_DIR, sha + '.type'), 'utf8').trim() || ct; } catch {}
    const base = { 'Content-Type': ct, 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600', 'Content-Security-Policy': PUBLIC_CSP, ...SEC_HEADERS };
    const range = req.headers['range'] && /bytes=(\d*)-(\d*)/.exec(req.headers['range']);
    if (range) {
      let start, end;
      if (range[1] === '' && range[2] !== '') { const n = parseInt(range[2], 10); start = Math.max(0, st.size - n); end = st.size - 1; }
      else { start = range[1] ? parseInt(range[1], 10) : 0; end = range[2] ? parseInt(range[2], 10) : st.size - 1; }
      if (start > end || end >= st.size || start < 0) { res.writeHead(416, base); res.end(); return; }
      res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') { res.end(); return; }
      createReadStream(file, { start, end }).pipe(res); return;
    }
    res.writeHead(200, { ...base, 'Content-Length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).pipe(res); return;
  }
  const m = PUBLIC_ROUTE.exec(route);
  if (!m) return notFound();
  const cp = toHexPub(m[1]);
  if (!cp || !CHURCH_PUBS.has(cp)) return notFound();            // a church this relay does not hold has no page here
  const share = SHARE_BY.get(cp);
  if (!share || !share.calendar) return notFound();               // (a) the switch — absent reads as off
  const all = PUBEVENTS.get(cp);
  const events = all ? [...all.values()].filter(ev => !share.optOut.has(ev.id)) : [];   // (b) the opt-outs
  let rows = events;
  if (m[2] !== undefined) {                                       // one event, by its stable id
    const one = events.find(ev => ev.id === m[2]);
    if (!one) return notFound();                                  // opted out, deleted, or never public: all the same 404
    rows = [one];
  } else {
    rows = events.filter(ev => ev.date <= horizonCutoff(share.horizonMonths));   // (c) how far ahead
  }
  // The church's display name, from the kind-0 this relay already serves to anyone (canRead: a church's own
  // profile is public so that a person deciding whether to join can see its name).
  let name = '';
  try { const prof = store.query({ kinds: [0], authors: [cp], limit: 1 })[0]; if (prof) name = String(JSON.parse(prof.content || '{}').name || '').slice(0, 120); } catch {}
  const body = Buffer.from(buildCalendar(rows, { name, uidScope: m[1], calName: share.calName, detail: share.detail }), 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/calendar; charset=utf-8', 'Content-Length': body.length,
    'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': PUBLIC_CSP,
    'Access-Control-Allow-Origin': '*', ...SEC_HEADERS,
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

// ── RELAY STORAGE LOCATION — the panel API (relay storage plan step 3) ─────────────────────────────────────────────
// GET /storage, POST /storage/move, POST /storage/remove-old. ALL HIDDEN unless the launcher sets
// TRINITY_STORAGE_MODE=suite|server: with it unset (every box today, a git checkout, the release host) the three
// routes do not exist — they fall through to the static handler exactly as before, and nothing below ever runs.
//
// The gateway NEVER moves or deletes anything. It shows what a move would do, and on request writes a request file
// into its own data folder for the launcher (Suite: the Rust shell, step 5; server: the root helper, step 6), which
// re-checks everything itself — the request is a wish, not an authority (plan §2, R2).
//   * POST /storage/move  — admin token; on the Suite ALSO a genuinely local request (owner §8a: never over the
//     tunnel, even with the token). Re-checks eligibility with the mover's own checks, writes .move-request, then
//     shuts the relay down CLEANLY (store.close() folds the WAL) and exits 0 so the launcher can do the move.
//   * POST /storage/remove-old — the same gates; names ONLY a folder the journal recorded (the old copy, or a
//     leftover). Writes .remove-old-request. Removes nothing.
// The journal (move state) lives OUTSIDE the data folder (plan §2), in the JSON file the launcher names with
// TRINITY_STORAGE_STATE (Suite: storage.json; server: move-state.json), field `move`. Read only, never written here.
const STORAGE_MODE = (m => (m === 'suite' || m === 'server') ? m : '')(String(process.env.TRINITY_STORAGE_MODE || '').trim().toLowerCase());
const STORAGE_STATE_FILE = String(process.env.TRINITY_STORAGE_STATE || '').trim();
const STORAGE_MOVE_REQUEST = join(DATA_DIR, '.move-request');
const STORAGE_REMOVE_REQUEST = join(DATA_DIR, '.remove-old-request');
const STORAGE_REMIND_DAYS = 7;                       // owner §8a: remind about a kept old copy after 7 days
const STORAGE_SPACE_MARGIN = 512 * 1024 * 1024;     // the mover's own margin (relay-move.mjs SPACE_MARGIN)
const STORAGE_SERVER_FS = new Set(['ext4', 'xfs', 'btrfs', 'zfs', 'f2fs']);   // plan §3 "Linux server"
// filesystems that are a real drive (for listing a mounted-but-not-in-fstab drive on a server, greyed)
const STORAGE_DRIVE_FS = new Set([...STORAGE_SERVER_FS, 'ext2', 'ext3', 'exfat', 'vfat', 'ntfs', 'ntfs3', 'fuseblk', 'hfsplus', 'apfs']);
// A request that crossed a proxy or a tunnel. cloudflared delivers on a LOOPBACK socket, so the socket alone proves
// nothing; the Cloudflare edge always adds X-Forwarded-For / CF-Connecting-IP / CF-Ray, which a client cannot strip.
// A strict superset of the /local-token test (x-forwarded-for + forwarded), plus the same loopback Host check.
const STORAGE_PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-server',
  'x-real-ip', 'x-original-forwarded-for', 'cf-connecting-ip', 'cf-ray', 'cf-visitor', 'cf-ipcountry', 'cdn-loop', 'true-client-ip',
  'via', 'tailscale-user-login', 'tailscale-user-name', 'tailscale-funnel-request'];
function storageRequestIsLocal(req) {
  const ra = (req.socket && req.socket.remoteAddress) || '';
  const loopbackSock = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
  const proxied = STORAGE_PROXY_HEADERS.some(h => req.headers[h] != null);
  const host = String(req.headers['host'] || '').toLowerCase();
  const hostname = host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.split(':')[0];
  const loopbackHost = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
  return loopbackSock && !proxied && loopbackHost;
}
function storageReadJournal() {
  if (!STORAGE_STATE_FILE) return { j: null, err: 'storage-state-unknown' };
  if (!existsSync(STORAGE_STATE_FILE)) return { j: null, err: null };            // never moved: no journal yet
  try { const o = JSON.parse(readFileSync(STORAGE_STATE_FILE, 'utf8')); return { j: (o && o.move && typeof o.move === 'object') ? o.move : null, launcher: (o && o.launcher && typeof o.launcher === 'object') ? o.launcher : null, err: null }; }
  catch { return { j: null, err: 'storage-state-unreadable' }; }
}
// Mount table: async (never blocks the event loop — audit C C8 / D), cached briefly; a move asks for a fresh one.
let _storageMountsP = null, _storageMountsAt = 0;
function storageMounts(fresh) {
  if (fresh || !_storageMountsP || Date.now() - _storageMountsAt > 30000) { _storageMountsAt = Date.now(); _storageMountsP = systemMountsAsync(); }
  return _storageMountsP;
}
// Size of the data folder, async and cached (blobs can be GBs). Also notes any symlink: the mover refuses those.
let _storageSizeP = null, _storageSizeAt = 0;
function storageDataSize(fresh) {
  if (fresh || !_storageSizeP || Date.now() - _storageSizeAt > 60000) {
    _storageSizeAt = Date.now();
    _storageSizeP = (async () => {
      let bytes = 0, files = 0, symlink = false; const stack = [DATA_DIR];
      while (stack.length) {
        const d = stack.pop(); let ents; try { ents = await readdirP(d, { withFileTypes: true }); } catch { continue; }
        for (const e of ents) {
          const p = join(d, e.name);
          if (e.isSymbolicLink()) { symlink = true; continue; }
          if (e.isDirectory()) stack.push(p);
          else if (e.isFile()) { try { bytes += (await lstatP(p)).size; files++; } catch {} }
        }
      }
      return { bytes, files, symlink };
    })();
  }
  return _storageSizeP;
}
function storageInside(a, b) { const r = relative(b, a); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); }
// The places a steward may pick (plan §3 per OS, owner §8a: a drive, never a typed path). Each becomes
// <place>/trinityone-relay.
async function storageCandidates(mounts) {
  const pf = process.platform, out = [];
  const add = (path, label, kind) => { if (path && !out.some(c => samePath(c.path, path, pf))) out.push({ path, label, kind }); };
  const dirsIn = async d => { try { return (await readdirP(d, { withFileTypes: true })).filter(e => e.isDirectory() || e.isSymbolicLink()).map(e => ({ p: join(d, e.name), link: e.isSymbolicLink() })); } catch { return []; } };
  if (STORAGE_MODE === 'server') {
    // only persistent (fstab) mounts, so systemd can mount the drive before the relay at boot (RequiresMountsFor=)
    let fstab = ''; try { fstab = await readFileP('/etc/fstab', 'utf8'); } catch {}
    for (const line of fstab.split('\n')) {
      const f = line.replace(/#.*/, '').trim().split(/\s+/); if (f.length < 3) continue;
      const mp = f[1].replace(/\\040/g, ' ');
      if (!mp.startsWith('/') || mp === '/' || f[2] === 'swap') continue;
      add(mp, basename(mp), 'fstab');
    }
    // a real drive that is mounted but NOT in fstab is listed too, greyed, so the steward learns why it cannot be
    // picked (plan §3: "add it to /etc/fstab first"; owner §8b took the mockup's answer). Never one a system path.
    for (const m of mounts || []) {
      if (!STORAGE_DRIVE_FS.has(String(m.fsType || '').toLowerCase()) || !m.mountpoint || m.mountpoint === '/') continue;
      if (classifyTarget({ path: join(m.mountpoint, STORAGE_LEAF), fsType: m.fsType, mode: 'server', platform: pf }).refuse.includes('system-folder')) continue;
      add(m.mountpoint, basename(m.mountpoint), 'not-fstab');
    }
    return out;
  }
  if (pf === 'win32') { for (const m of mounts || []) add(m.mountpoint, m.mountpoint.replace(/\\$/, ''), 'drive'); return out; }
  add(homedir(), 'Home folder', 'home');
  if (pf === 'darwin') { for (const e of await dirsIn('/Volumes')) if (!e.link) add(e.p, basename(e.p), 'volume'); }   // the boot volume's alias is a symlink
  else {
    const u = String(process.env.USER || process.env.LOGNAME || '').replace(/[\\/]/g, '');
    // only a real mountpoint (audit B L-2): a directory left behind after an unmount would otherwise put the relay on
    // the root disk under a future mount point — the R1 trap
    if (u) for (const d of ['/media/' + u, '/run/media/' + u]) for (const e of await dirsIn(d)) if ((mounts || []).some(m => m.mountpoint === e.p)) add(e.p, basename(e.p), 'removable');
    for (const e of await dirsIn('/mnt')) if ((mounts || []).some(m => m.mountpoint === e.p)) add(e.p, basename(e.p), 'mount');
  }
  return out;
}
// One place, judged as the mover judges it: symlinks, realpath, mount, classifyTarget (relay-move.mjs).
async function storageJudge(c, ctx) {
  const pf = process.platform;
  const d = { mountpoint: c.path, label: c.label, kind: c.kind, target: join(c.path, STORAGE_LEAF), fsType: null, freeBytes: null, needBytes: null, sameDrive: false, eligible: false, refuse: [], warn: [] };
  const done = () => { d.refuse = [...new Set(d.refuse)]; d.warn = [...new Set(d.warn)]; d.eligible = d.refuse.length === 0; return d; };
  // a network mount is refused from the mount table ALONE: never lstat/statfs it (a dead share can hang a call)
  const pre = mountFor(c.path, ctx.mounts, pf);
  const preCls = classifyTarget({ path: d.target, fsType: pre && pre.fsType, mountOptions: pre && pre.options, mode: STORAGE_MODE, platform: pf });
  if (preCls.refuse.includes('network')) { d.fsType = (pre && pre.fsType) || null; d.refuse.push('network'); return done(); }
  if (pathHasSymlink(c.path, pf)) { d.refuse.push('path-has-symlink'); return done(); }
  let real; try { real = await realpathP(c.path); } catch { d.refuse.push('drive-missing'); return done(); }
  d.target = join(real, STORAGE_LEAF);
  const m = mountFor(real, ctx.mounts, pf);
  d.fsType = (m && m.fsType) || null;
  if (STORAGE_MODE === 'server') {
    if (c.kind === 'not-fstab') d.refuse.push('not-in-fstab');
    if (!m || !samePath(m.mountpoint, real, pf)) d.refuse.push('not-mounted');
    else if (!STORAGE_SERVER_FS.has(String(m.fsType || '').toLowerCase())) d.refuse.push('filesystem-not-supported');
  }
  d.sameDrive = !!(m && ctx.curMount && samePath(m.mountpoint, ctx.curMount.mountpoint, pf));
  if (ctx.dataReal && samePath(d.target, ctx.dataReal, pf)) d.refuse.push('already-here');
  else if (ctx.dataReal && (storageInside(d.target, ctx.dataReal) || storageInside(ctx.dataReal, d.target))) d.refuse.push('target-overlaps-source');
  try {
    const st = await lstatP(d.target);
    if (st.isSymbolicLink() || !st.isDirectory()) d.refuse.push('target-not-empty');
    else if ((await readdirP(d.target)).length && !isTombstoneOnly(d.target)) d.refuse.push('target-not-empty');
  } catch {}
  try { const s = await statfsP(real); d.freeBytes = Number(s.bavail) * Number(s.bsize); } catch {}
  // a same-drive move is a rename (owner §8a) and needs no space; anything else is a full copy
  if (!d.sameDrive) d.needBytes = Math.ceil(ctx.sizeBytes * 1.1) + STORAGE_SPACE_MARGIN;
  const cls = classifyTarget({ path: d.target, fsType: d.fsType, mountOptions: m && m.options, free: d.freeBytes == null ? undefined : d.freeBytes,
    need: d.needBytes == null ? undefined : d.needBytes, mode: STORAGE_MODE, codeDir: ROOT, platform: pf });
  d.refuse.push(...cls.refuse); d.warn.push(...cls.warn);
  if (pf === 'linux' && m && !d.warn.includes('removable') && await blockDeviceIsUsbOrRemovable(m.source)) d.warn.push('removable');   // audit B L-6
  return done();
}
// Everything the card needs. `fresh` re-reads the mount table and size (a move decides on current facts).
async function storageReport(fresh) {
  const pf = process.platform;
  const { j, err, launcher } = storageReadJournal();
  const [mounts, size] = await Promise.all([storageMounts(fresh), storageDataSize(fresh)]);
  let dataReal = null; try { dataReal = await realpathP(DATA_DIR); } catch {}
  const curMount = dataReal ? mountFor(dataReal, mounts || [], pf) : null;
  let curFree = null; try { const s = await statfsP(DATA_DIR); curFree = Number(s.bavail) * Number(s.bsize); } catch {}
  // reasons the FOLDER cannot be moved right now, whatever drive is picked (audit A #11, #14; audit B)
  const refuse = [];
  if (err) refuse.push(err);
  // the mover needs node:sqlite (Node 22.5+); the knob is only for the test that proves the card is told
  if (!nodeCanMove(process.env.TRINITY_STORAGE_NODE_VERSION || process.versions.node)) refuse.push('node-too-old');
  // "Update now" runs as root for minutes while the relay keeps serving; a move started in that window could be undone by
  // the update's restart (audit C M2). relay-update.sh also takes the lock a move holds; this tells the steward why not.
  try {
    const us = JSON.parse(readFileSync(join(DATA_DIR, 'update-status.json'), 'utf8'));
    if (us && us.state === 'running' && Math.abs(Date.now() / 1000 - Number(us.at || 0)) < 30 * 60) refuse.push('update-in-progress');
  } catch {}
  if (j && MOVE_ACTIVE.has(j.state)) refuse.push('move-in-progress');
  if (j && j.state === 'awaiting-confirm') refuse.push('old-copy-awaiting-removal');
  if (existsSync(join(DATA_DIR, '.restore-pending'))) refuse.push('restore-pending');
  // The Suite's code auto-update and a data move never overlap (storage + auto-update integration, 2026-11-13). The
  // shell refuses a move itself too (launcher move_blocked); this tells the steward why before they try.
  for (const r of suiteUpdateBlocksMove(DATA_DIR, new Date())) refuse.push(r);
  // A request is live only if THIS run of the relay wrote it (it stops right after writing). One older than this
  // process, with no move under way, is a leftover the launcher never consumed (audit B M-1): it is reported as
  // stale and not treated as "under way". The mover consumes the request as its first act, so this is a backstop.
  if (existsSync(STORAGE_MOVE_REQUEST) && !storageRequestIsStale(j)) refuse.push('move-already-requested');
  if (await relayLockHeld(DATA_DIR)) refuse.push('relay-running');   // ANOTHER live relay process on this folder (our own lock is ignored)
  if (size.symlink) refuse.push('source-has-symlink');
  if (!mounts) refuse.push('drives-unknown');
  const ctx = { mounts: mounts || [], dataReal, curMount, sizeBytes: size.bytes };
  const drives = [];
  for (const c of await storageCandidates(mounts || [])) drives.push(await storageJudge(c, ctx));
  const old = j && j.state === 'awaiting-confirm' && j.oldCopy && j.oldCopy.path ? j.oldCopy : null;
  const ageDays = old && old.since ? Math.floor((Date.now() - Date.parse(old.since)) / 86400000) : null;
  const req = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return existsSync(f) ? {} : null; } };
  return {
    ok: true, mode: STORAGE_MODE,
    current: { path: DATA_DIR, realPath: dataReal, drive: curMount ? { mountpoint: curMount.mountpoint, fsType: curMount.fsType } : null, sizeBytes: size.bytes, files: size.files, freeBytes: curFree },
    move: j ? { state: j.state, mode: j.mode || null, from: j.from || null, to: j.to || null, code: j.code || null, detail: j.detail || null, note: j.note || null,
      startedAt: j.startedAt || null, switchedAt: j.switchedAt || null, checkedAt: j.checkedAt || null, endedAt: j.endedAt || null,
      totalBytes: j.totalBytes ?? null, copiedBytes: j.copiedBytes ?? null, counts: j.counts || null, refusal: j.refusal || null } : null,
    oldCopy: old ? { path: old.path, since: old.since || null, exists: existsSync(old.path), ageDays, remind: ageDays !== null && ageDays >= STORAGE_REMIND_DAYS,
      sizeBytes: j.totalBytes ?? null, mountpoint: (mountFor(old.path, mounts || [], pf) || {}).mountpoint || null } : null,
    // set-aside copies and rename tombstones the mover recorded (audit B N8); an entry the remover marked removedAt
    // is gone for good and not offered again (audit C C3 — the remover, step 5/6, must set it)
    leftovers: (j && Array.isArray(j.leftovers) ? j.leftovers : []).filter(l => l && l.path && !l.removedAt)
      .map(l => ({ path: l.path, kind: l.kind || null, since: l.since || null, exists: existsSync(l.path) })),
    // what the Suite launcher recorded about itself (step 5): the last move/removal it REFUSED (a refused move never
    // reaches the journal) and an identity that changed since the pointer last recorded it. Read only, never written here.
    launcher: launcher ? { lastRefusal: launcher.lastRefusal || null, identityChanged: launcher.identityChanged || null } : null,
    requests: { move: (m => m ? { ...m, stale: storageRequestIsStale(j) } : m)(req(STORAGE_MOVE_REQUEST)), removeOld: req(STORAGE_REMOVE_REQUEST) },
    refuse, drives,
  };
}
// SUITE-UPDATE-BLOCKS-MOVE-BEGIN — lifted & run by scripts/a-move-and-a-suite-update-never-overlap.test.mjs
// Why a data move must wait for the Suite's code auto-update, read from the data folder alone (the shell's files):
//   suite-update-applying — the shell holds suite/apply-in-progress for the whole of an apply (stop, backup, swap,
//                           health check, any restore of the church's data);
//   suite-data-held-aside — an update's restore could not finish and the original store files are set aside
//                           (relay.sqlite*.restore-aside): the data is not whole, and moving it would split it;
//   suite-update-due      — an update is staged, the switch is on and its window is open now, and nothing was applied
//                           in this window yet: the shell is about to stop the relay for it. The SAME rule as the shell's
//                           due() (main.rs): minutes since HH:MM < 120, and lastApplied is not this window's day.
function suiteUpdateBlocksMove(dataDir, now) {
  const out = [];
  const suiteDir = join(dataDir, 'suite');
  if (existsSync(join(suiteDir, 'apply-in-progress'))) out.push('suite-update-applying');
  if (['relay.sqlite', 'relay.sqlite-wal', 'relay.sqlite-shm'].some(f => existsSync(join(dataDir, f + '.restore-aside')))) out.push('suite-data-held-aside');
  let at = null; try { at = readFileSync(join(dataDir, 'suite-autoupdate'), 'utf8'); } catch {}
  if (at !== null && existsSync(join(suiteDir, 'staging', 'READY'))) {
    const m = /^\s*(\d{1,2})\s*:\s*(\d{1,2})\s*$/.exec(at);
    const target = m && Number(m[1]) <= 23 && Number(m[2]) <= 59 ? Number(m[1]) * 60 + Number(m[2]) : 180;   // the shell's default 03:00
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const p = n => String(n).padStart(2, '0');
    const day = d => d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    const windowDay = nowMin >= target ? day(now) : day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    let lastApplied = ''; try { lastApplied = String(JSON.parse(readFileSync(join(suiteDir, 'state.json'), 'utf8')).lastApplied || ''); } catch {}
    if ((nowMin + 1440 - target) % 1440 < 120 && lastApplied !== windowDay) out.push('suite-update-due');
  }
  return out;
}
// SUITE-UPDATE-BLOCKS-MOVE-END
const STORAGE_STARTED_AT = Date.now();
function storageRequestIsStale(j) {
  if (j && MOVE_ACTIVE.has(j.state)) return false;
  let at = NaN; try { at = Date.parse(JSON.parse(readFileSync(STORAGE_MOVE_REQUEST, 'utf8')).requestedAt); } catch {}
  if (!Number.isFinite(at)) { try { at = statSync(STORAGE_MOVE_REQUEST).mtimeMs; } catch { return false; } }
  return at < STORAGE_STARTED_AT;
}
function storageWriteRequest(file, obj) {
  const tmp = file + '.tmp-' + process.pid;
  const fd = openSync(tmp, 'w', 0o600);
  try { writeFileSync(fd, JSON.stringify(obj) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
  try { const dfd = openSync(DATA_DIR, 'r'); try { fsyncSync(dfd); } finally { closeSync(dfd); } } catch {}   // Windows cannot open a directory
}
// The relay stops itself for the move the way SIGTERM stops it (store.close() checkpoints the WAL, the lock note
// goes), but exits 0: the launcher reads .move-request and moves the data while nothing has the folder open.
function storageStopForMove() {
  if (_shuttingDown) return; _shuttingDown = true;
  console.log('  stopping for a data move (.move-request written); the launcher moves the data and starts the relay again');
  try { store.close(); } catch (e) {}
  releaseDataDirLock();
  process.exit(0);
}

function serveStatic(req, res) {
  const route = (req.url || '/').split('?')[0];
  // relay status (for the Relay app control dashboard)
  // Dashboard aggregates for the operator's own console. ADMIN-ONLY and default-deny: /status is public
  // and deliberately stays coarse, but this breaks activity down BY CHURCH and by kind — a per-church
  // publishing rhythm ("this congregation went quiet in March") is exactly the pattern an observer with a
  // seized relay would want, so it never leaves the admin boundary. See [read gates must default-deny].
  if (route === '/stats') {
    if (!adminOK(req)) { res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"error":"unauthorized"}'); return; }
    const days = Math.max(1, Math.min(365, parseInt((req.url.match(/[?&]days=(\d+)/) || [])[1] || '30', 10) || 30));
    let act = { days, daily: [], kinds: [], churches: [], oldest: 0 };
    try { if (store.activity) act = store.activity(days); } catch (e) { /* a broken aggregate must not take the console down */ }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      ok: true, ...act,
      // resolve pubkeys to the names the operator configured — the console would otherwise print raw npubs.
      // churchPetName() derives from the key; curChurches() is scoped to the /config handler, not here.
      churches: (act.churches || []).map(c => ({ ...c, name: churchLabel(c.church) })),
      media: { bytes: _mediaBytesTotal, capBytes: effMediaCap() },
      uptimeMs: Date.now() - STARTED_AT,
      // LIVE SOCKETS, for the operator's "Connected now" card. It is the one figure on that dashboard the
      // stored-event stats cannot answer, and it used to come from `counts.connections` on the PUBLIC
      // /status — which no longer carries counts at all, so the card had been a dash beside the very
      // numbers it claimed not to know (round 4). Added HERE, behind the admin token, rather than restored
      // to /status: this endpoint is already gated, and the /status handler holds itself to "says nothing
      // about the church" (see the clock note there). A live connection count is closer to a server metric
      // than a church fact, but it is still a signal about how busy a congregation is, and the gated
      // endpoint costs nothing to use — the panel already sends the token for its activity chart.
      connections: wss ? wss.clients.size : 0,
      // THE "MEMBERS" TILE (owner decision 2026-11-12): APPROVED members summed over every church this box
      // hosts, one per church — a person in two churches counts twice. The panel used to show the number of
      // kind-0 profile events in the whole store, which counts pending joiners, blocked people, stewards,
      // anyone who ever published a profile here, and nobody without one. Here, behind the admin token, not on
      // the public /status: a per-relay headcount of congregations is a church fact.
      members: approvedMemberCount(),
      traffic: { bytesIn: _wsBytesIn, bytesOut: _wsBytesOut },
      // the relay-wide charge of paused backlog streams (unsent JSON bytes; see SEND BACKPRESSURE) and how many sockets hold one
      backlog: { heldBytes: _heldBytesAll, heldSockets: _heldSockets.size },
    }));
    return;
  }
  // C2 — PROOF OF POSSESSION. `GET /relay-identity?nonce=<32 hex>` → a kind-27235 event signed by this
  // relay's identity key, binding the caller's nonce (see relayIdentityEvent above for why this exists at
  // all). Public and unauthenticated on purpose: the question "are you the box you say you are?" has to be
  // answerable by a client that has not yet decided to trust anything here.
  //
  // NOTHING IN THE PRODUCT CONSULTS THIS YET. The proof and the gates that read it land separately and
  // deliberately: a relay older than this cannot answer, so the day something starts REQUIRING an answer is
  // the day every un-upgraded relay drops out of its church's network. Adding the endpoint is safe alone.
  // SHARED VERSE PAGE — a self-contained HTML page showing a Bible verse, linked from the app's share sheet.
  // No auth, no store lookup: the verse text travels in the URL's query params and is templated into the HTML
  // so that Open Graph tags work for link previews (WhatsApp, iMessage, Slack). The CSP allows inline style
  // (the page's own CSS) and nothing else. Cached briefly so repeated taps don't re-render.
  if (route === '/v') {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { 'Allow': 'GET, HEAD', ...SEC_HEADERS }); res.end(); return; }
    let r = '', t = '', v = '';
    try { const q = new URL(req.url, 'http://x').searchParams; r = q.get('r') || ''; t = q.get('t') || ''; v = q.get('v') || ''; } catch {}
    const body = Buffer.from(buildVersePage(r, t, v), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length,
      'Cache-Control': 'public, max-age=3600',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'Access-Control-Allow-Origin': '*', ...SEC_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  // THE CHURCH'S PUBLIC CALENDAR — the one thing this relay serves about a church without authentication, and
  // only while that church has asked it to. See publicFeed() for the rules; this line only routes.
  if (route === '/public' || route.startsWith('/public/')) { publicFeed(req, res, route); return; }
  if (route === '/relay-identity') {
    const H = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', ...SEC_HEADERS };
    let nonce = ''; try { nonce = new URL(req.url, 'http://x').searchParams.get('nonce') || ''; } catch {}
    // EXACTLY 32 HEX. The entire freshness of a proof is the caller's nonce, so a missing or degenerate one
    // is refused rather than signed over: a host that had once seen the proof for nonce "" or "0" could
    // otherwise serve that same event for ever and every caller who asked lazily would accept it.
    if (!/^[0-9a-f]{32}$/i.test(nonce)) { res.writeHead(400, H); res.end('{"error":"nonce must be 32 hex characters"}'); return; }
    // UNDECLARED HOST → REFUSE, and say so in a shape an operator panel can read. Signing a host this box
    // cannot vouch for is the forwarding hole; falling back to the Host header is what used to open it.
    let wantFor = ''; try { wantFor = new URL(req.url, 'http://x').searchParams.get('for') || ''; } catch {}
    const signUrl = relayIdentityUrl(req, wantFor);
    if (!signUrl) {
      res.writeHead(421, H);
      res.end(JSON.stringify({ error: 'this relay does not declare the address you dialled',
        code: 'undeclared-address', dialled: String(req.headers['host'] || ''), file: 'relay-addresses.json' }));
      return;
    }
    res.writeHead(200, H);
    res.end(JSON.stringify({ proof: relayIdentityEvent(nonce.toLowerCase(), signUrl) }));
    return;
  }
  if (route === '/status') {
    // A health probe must not wait on a slow release source: after 2s answer without it (the lookup carries on and
    // lands in the cache for the next call).
    Promise.race([checkLatest(), new Promise((r) => setTimeout(() => r(null), 2000).unref())]).then((_latest) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    // OK MEANS "THIS RELAY IS DOING ITS JOB", not "the process is running". A relay that is up, listening and
    // refusing every write is the worst state to report as healthy: nothing is saved, the clients are told
    // nothing, and every dashboard stays green. AUDIT 2026-08-02.
    res.end(JSON.stringify({
      ok: !STORE_DEGRADED, port: PORT, uptimeMs: Date.now() - STARTED_AT,
      // THE RELAY'S OWN CLOCK, in seconds. A client whose NIP-42 proof was refused cannot otherwise tell a
      // wrong clock from a refusal: the HTTP `Date` header is not CORS-safelisted, so a phone reading a
      // cross-origin relay cannot see it. Additive and unauthenticated — it says nothing about the church,
      // and this window (600s) is already visible to anyone who tries an AUTH.
      now: Math.floor(Date.now() / 1000),
      ...(STORE_DEGRADED ? { degraded: { since: STORE_DEGRADED.at, reason: STORE_DEGRADED.why, what: 'storage' } } : {}),
      // FREE SPACE, because the retention cull cannot prevent a full disk. That budget counts EPHEMERAL
      // EVENTS per church — it never touches members, rosters, groups, care, safeguarding or finance (kept
      // for ever by design) and it cannot see media files at all, which are the largest thing on the disk.
      // Nothing anywhere watched actual space, so the first sign of a full disk was silence.
      storage: (() => {
        try {
          const st = statfsSync(DATA_DIR);
          const total = Number(st.blocks) * Number(st.bsize), free = Number(st.bavail) * Number(st.bsize);
          return { freeBytes: free, totalBytes: total, usedPct: total ? Math.round((1 - free / total) * 100) : null };
        } catch (e) { return null; }
      })(),
      version: BUILD.sha, versionShort: BUILD.short, builtAt: BUILD.date, relayVersion: BUILD.relayVersion || null, origin: ORIGIN,   // where this box's installers come from (the dashboard reads it; the code source is on /update)
      // C1: on a RELEASE HOST, what this box would hand the fleet if a relay pulled right now. Absent on an
      // ordinary relay. Surfaced so "which code is being released?" is answerable without shell access —
      // a8 ran a parked branch's WIP commit for a day and nothing anywhere said so.
      ...(existsSync(RELEASE_KEY) ? { releases: (() => {
        const ref = process.env.RELEASE_REF || 'main';
        try {
          const g = spawnSync('git', ['-C', ROOT, 'rev-parse', '--verify', '--quiet', ref + '^{commit}'], { encoding: 'utf8' });
          if (g.status !== 0 || !g.stdout.trim()) return { ref, sha: null };
          const sha = g.stdout.trim();
          const d = spawnSync('git', ['-C', ROOT, 'show', '-s', '--format=%cI', sha], { encoding: 'utf8' });
          return { ref, sha, short: sha.slice(0, 7), builtAt: d.status === 0 ? d.stdout.trim() : '' };
        } catch { return { ref, sha: null }; }
      })() } : {}),
      sync: { ..._lastSync, running: _syncing, peers: PEER_URLS.size },
      ...(_clockSuspectAt && Math.floor(Date.now() / 1000) - _clockSuspectAt < CLOCK_SUSPECT_TTL ? { clockSuspect: { at: _clockSuspectAt } } : {}),   // a proof was refused for its timestamp: this box's clock, or an asker's, may be wrong. No identity in it.   // is auto-sync actually working?
      // AN UNPROVEN CLAIM, and it must keep reading as one. This is a bare string over an unauthenticated
      // GET: any host can serve this box's /status verbatim and be believed. It is fine for what it is used
      // for (a church authorises this pubkey as a trusted sync peer; the relay-to-relay path then makes the
      // box SIGN with the key before it gets anything). It is not evidence of who is answering — that is
      // /relay-identity, which binds a caller-chosen nonce. Never treat this field as identification.
      relayPub: RELAY_PUB,
      capabilities: RELAY_CAPABILITIES,   // additive; see RELAY_CAPABILITIES
      writePolicy: CHURCH_PUBS.size > 0,
      // church npubs/names are intentionally NOT exposed here (unauthenticated) — the dashboard reads
      // the list from the token-gated /config; the counts below are now ALSO token-gated (red-team 2026-08-18).
      // COUNTS ARE FOR THE OPERATOR, NOT A STRANGER. An unauthenticated /status used to hand back
      // `members: 29` for the named church on it. No identities — but "this named church is real, active,
      // and has ~29 people" is exactly the aggregate the UK-pilot threat model exists to deny a hostile party
      // who arrived with only the church's name (red-team, 2026-08-18). The neighbouring /stats already treats
      // per-church counts as seizure-sensitive; /status now agrees. Everything above — health, disk, build —
      // stays public, because a fleet dashboard legitimately needs it and none of it identifies a soul.
      ...(adminOK(req) && _peerRefused.size ? { syncRefusedBy: [..._peerRefused].map(([peer, v]) => ({ peer, at: v.at })) } : {}),   // WHICH peers: admin only — a church box's peers are seizure-sensitive
      ...(adminOK(req) ? { counts: { churches: CHURCH_PUBS.size, members: MEMBERS.size, broadcastGroups: BROADCAST.size, events: store.count(), connections: wss ? wss.clients.size : 0 } } : {}),
      serves: { app: SETTINGS.serveApp, modules: SETTINGS.serveModules, audio: SETTINGS.serveAudio },   // what this relay also hosts (toggleable in the control dashboard)
      // UPDATE AVAILABILITY, public. Booleans and two build identifiers only — never `origin`, the code source,
      // `last.reason` or a path (those stay behind the token on /update). `available` is null when this box
      // cannot say: a packaged Suite relay (it updates with the Suite), no source configured, or a failed lookup.
      update: (() => {
        let pending = false, stalled = false;
        try { const st = statSync(UPDATE_FLAG); pending = true; stalled = Date.now() - st.mtimeMs > 300 * 1000; } catch {}
        const known = !PACKAGED && _latest && BUILD.sha;
        return { available: known ? _latest.version !== BUILD.sha : null, latestShort: known ? String(_latest.versionShort || '').slice(0, 40) : null, latestBuiltAt: known && typeof _latest.builtAt === 'string' ? _latest.builtAt.slice(0, 40) : null, pending, stalled };
      })(),
    }));
    }).catch(() => { try { res.writeHead(500); res.end(); } catch {} });
    return;
  }
  // Local-only admin-token disclosure. A request that GENUINELY originates on this machine is already inside
  // the trust boundary (it could just read relay/admin.json), so we hand it the token — letting the desktop
  // Relay app's own control panel (served on 127.0.0.1) authenticate itself with NO token-hunting on Mac/Win/
  // Linux alike. Safe against the "cloudflared proxies from 127.0.0.1" caveat (see adminOK note): a tunnelled
  // public request has an X-Forwarded-For header and a public Host — we require BOTH a real loopback socket AND
  // no proxy header AND a loopback Host, which only a direct same-machine request satisfies. No CORS header is
  // sent, so a cross-origin page in a local browser can't read the response either (only the relay's own UI can).
  if (route === '/dns-check') {
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS };
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    let domain = ''; try { domain = new URL(req.url, 'http://x').searchParams.get('domain') || ''; } catch {}
    domain = domain.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').trim();
    if (!domain || !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(domain)) { res.writeHead(400, H); res.end(JSON.stringify({ error: 'invalid domain' })); return; }
    (async () => {
      try {
        const addrs = await dnsLookup(domain, { all: true });
        const resolved = (addrs || []).map(a => a.address);
        const ts = await tsStateCached();
        const ownAddrs = [];
        if (ts && ts.dnsName) {
          try { const ta = await dnsLookup(ts.dnsName, { all: true }); for (const a of (ta || [])) ownAddrs.push(a.address); } catch {}
        }
        const ra = (req.socket && req.socket.localAddress) || '';
        if (ra && ra !== '::' && ra !== '0.0.0.0') ownAddrs.push(ra.replace(/^::ffff:/, ''));
        const ownSet = new Set(ownAddrs);
        const matches = resolved.filter(a => ownSet.has(a));
        const pointsHere = matches.length > 0;
        const tsDns = (ts && ts.dnsName) || '';
        res.writeHead(200, H);
        res.end(JSON.stringify({ ok: true, domain, resolved, ownAddrs: [...ownSet], pointsHere, tsDns: tsDns.replace(/\.$/, '') }));
      } catch (e) {
        const msg = /ENOTFOUND|ENODATA/.test(String(e.code || '')) ? 'domain not found in DNS' : String(e.message || e);
        res.writeHead(200, H); res.end(JSON.stringify({ ok: false, domain, error: msg }));
      }
    })();
    return;
  }
  if (route === '/local-token') {
    const ra = (req.socket && req.socket.remoteAddress) || '';
    const loopbackSock = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
    const proxied = req.headers['x-forwarded-for'] != null || req.headers['forwarded'] != null;
    const hostname = String(req.headers['host'] || '').replace(/^\[|\]$/g, '').split(':')[0].toLowerCase();
    const loopbackHost = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS };   // deliberately NO Access-Control-Allow-Origin
    if (loopbackSock && !proxied && loopbackHost) { res.writeHead(200, H); res.end(JSON.stringify({ token: ADMIN_TOKEN })); return; }
    res.writeHead(403, H); res.end('{"error":"not a local request"}'); return;
  }
  // WHAT THIS BOX WILL SIGN FOR — the list, not just the first entry. ADMIN-GATED.
  //
  // Read by scripts/relay-update.sh, which asks the box what it declares and then goes and dials every one of
  // those addresses from outside before it will call an update healthy. Before this existed the update read
  // `relayWss` out of /relay-names/mine — an adminOK route it sent no credential to, so the value was always
  // empty, the "no public address" branch always ran, and EVERY update passed. That is the defect this route
  // exists to close; see the probe block in relay-update.sh.
  //
  // NOT PUBLIC, deliberately. An unauthenticated route listing every address a relay answers at would be a
  // permanent internet-facing disclosure on every box in the fleet, to catch an operator mistake. The caller
  // is on the machine, so it can have the admin token from /local-token, which is already loopback-fenced.
  //
  // TEXT, NOT JSON, and this is the one place in this file that is. The only consumer is a POSIX shell script
  // running as ROOT on boxes nobody can log in to, and its failure mode is a ROLLBACK. A JSON array cannot be
  // parsed reliably by sed the moment an address is a bracketed IPv6 literal (`ws://[::1]:8000/relay` is in
  // this very list), and requiring jq or node in the update path would roll back every relay on a box where
  // neither is on root's PATH. One key and one value per line is parseable by awk and cannot be got wrong.
  if (route === '/relay-addresses') {
    const H = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...SEC_HEADERS };   // no Access-Control-Allow-Origin
    if (!adminOK(req)) { res.writeHead(401, H); res.end('error unauthorized\n'); return; }
    const lines = ['loopbackOnly ' + (_loopbackOnlyOptIn() ? '1' : '0')];
    // Whitespace would silently split a line into a different address, so drop it here rather than hand the
    // updater something it will mis-parse. An address with a space in it is malformed anyway.
    for (const u of _publicDeclaredAddresses()) if (!/\s/.test(u)) lines.push('public ' + u);
    for (const u of AUTO_LOOPBACK_ADDRESSES) lines.push('loopback ' + u);
    res.writeHead(200, H); res.end(lines.join('\n') + '\n');
    return;
  }
  // Relay name directory — resolve a handle (public) or claim one (relay-key-signed). See _verifyRelayClaim.
  if (route.startsWith('/relay-names/')) {
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', ...SEC_HEADERS };
    if (req.method === 'OPTIONS') { res.writeHead(204, H); res.end(); return; }
    // THIS relay claims / reports its own name (control panel). Admin-gated. The relay signs the claim with its
    // identity key and registers it with the directory (using its own public wss address).
    if (route === '/relay-names/mine') {
      if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
      const ownUrl = async () => { if (cfPublicWss()) return cfPublicWss(); let st = {}; try { st = await tsState(); } catch {} return (process.env.RELAY_PUBLIC_URL || st.relayWss || '').trim(); };
      if (req.method === 'GET') {
        ownUrl().then(u => { res.writeHead(200, H); res.end(JSON.stringify({ handle: MY_RELAY_NAME, relayWss: u, pub: RELAY_PUB, directory: DIRECTORY })); });
        return;
      }
      if (req.method === 'POST') {
        let body = ''; req.on('data', c => { body += c; if (body.length > 1e4) req.destroy(); });
        req.on('end', async () => {
          let bd; try { bd = JSON.parse(body); } catch { res.writeHead(400, H); res.end('{"error":"bad json"}'); return; }
          const handle = String(bd.handle || '').toLowerCase().trim();
          if (!_handleRe.test(handle)) { res.writeHead(400, H); res.end('{"error":"name must be 3–32 chars: lowercase letters, numbers, hyphens"}'); return; }
          const myUrl = await ownUrl();
          if (!myUrl) {
            // Not public yet. Public access is deliberately the LAST setup step, so instead of rejecting we
            // RESERVE the name locally now; reclaimRelayName() (already called from startCloudflared on
            // go-public) publishes the signed directory claim when public access turns on. This changes only
            // WHEN a name->address mapping is published, never WHICH relays a church admits (RELAY-ADMISSION
            // rule 10): resolve is discovery only and proveRelay still gates every connection.
            // Best-effort availability check, FAIL-OPEN: ask the directory peers (in order) whether the handle
            // already resolves. A peer owned by a DIFFERENT pub blocks the reserve; a 404 (free), our own pub,
            // or an unreachable/timed-out directory all proceed, so an offline/air-gapped first-run is never
            // blocked. (A true directory hold only happens at go-public; a race there is surfaced by the
            // dashboard's post-public retry in relay-app/control.js.)
            let decided = null;   // 'free' | 'ours' | 'other' | null (no peer answered -> fail open)
            for (const peer of DIRECTORY_PEERS) {
              try {
                const rr = await fetch(peer + '/relay-names/resolve/' + encodeURIComponent(handle), { signal: AbortSignal.timeout(6000) });
                if (rr.status === 404) { decided = 'free'; break; }
                if (rr.ok) { let rec = null; try { rec = await rr.json(); } catch {} decided = (rec && rec.pub && rec.pub !== RELAY_PUB) ? 'other' : 'ours'; break; }
                // any other status is inconclusive — try the next peer
              } catch {}   // unreachable/timeout — try the next peer, and fail open if none answer
            }
            if (decided === 'other') { res.writeHead(409, H); res.end('{"error":"that name is already taken — choose another"}'); return; }
            MY_RELAY_NAME = handle; try { writeFileSync(MYNAME_FILE, JSON.stringify({ handle }) + '\n'); } catch {}
            res.writeHead(200, H); res.end(JSON.stringify({ ok: true, handle, reserved: true })); return;
          }
          try {
            const auth = relayNameClaim(handle, myUrl, offerMeta());   // post the signed claim to every directory peer
            const results = await Promise.allSettled(DIRECTORY_PEERS.map(peer => fetch(peer + '/relay-names/claim', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': auth }, body: JSON.stringify({ handle, url: myUrl }), signal: AbortSignal.timeout(8000) })));
            const okOne = results.find(x => x.status === 'fulfilled' && x.value && x.value.ok);
            if (!okOne) {
              const bad = results.find(x => x.status === 'fulfilled'); let err = 'no directory accepted that name';
              if (bad) { try { err = (await bad.value.json()).error || err; } catch {} }
              res.writeHead(409, H); res.end(JSON.stringify({ error: err })); return;
            }
            MY_RELAY_NAME = handle; try { writeFileSync(MYNAME_FILE, JSON.stringify({ handle }) + '\n'); } catch {}
            res.writeHead(200, H); res.end(JSON.stringify({ ok: true, handle, url: myUrl, directories: DIRECTORY_PEERS.length }));
          } catch (e) { res.writeHead(502, H); res.end(JSON.stringify({ error: 'could not reach any name directory' })); }
        });
        return;
      }
      res.writeHead(405, H); res.end('{"error":"method"}'); return;
    }
    if (req.method === 'GET' && route.startsWith('/relay-names/resolve/')) {
      const handle = decodeURIComponent(route.slice('/relay-names/resolve/'.length)).toLowerCase();
      const rec = RELAY_NAMES[handle];
      if (!rec) { res.writeHead(404, H); res.end('{"error":"no relay by that name"}'); return; }
      res.writeHead(200, H); res.end(JSON.stringify({ handle, url: rec.url, pub: rec.pub })); return;
    }
    // Discovery list: relays that told us they're OPEN to host, claimed recently (a rough liveness filter — a
    // relay re-claims on every go-public/boot). The CLIENT still probes each one's NIP-11 to confirm it's live +
    // actually open before showing it, so a stale entry here is harmless. This is what makes Auto-find global.
    if (req.method === 'GET' && route === '/relay-names/offers') {
      const now = Math.floor(Date.now() / 1000), MAX_AGE = 14 * 86400;
      const relays = Object.entries(RELAY_NAMES)
        .filter(([, r]) => r && r.url && r.offer && r.offer.open && (now - (r.at || 0) < MAX_AGE))
        .map(([handle, r]) => ({ handle, url: r.url, churches: (r.offer.churches | 0), region: r.offer.region || '', operator: r.offer.operator || '' }))
        .sort((a, b) => (a.churches || 0) - (b.churches || 0))
        .slice(0, 200);
      res.writeHead(200, H); res.end(JSON.stringify({ relays })); return;
    }
    if (req.method === 'POST' && route === '/relay-names/claim') {
      let body = ''; req.on('data', c => { body += c; if (body.length > 1e4) req.destroy(); });
      req.on('end', () => {
        // The claim is the signed event in the Authorization header (offer + handle + url are all inside it). We
        // store that exact event so it can be gossiped to other directories, self-verifying.
        const hh = req.headers['authorization'] || '';
        let ev = null; try { if (/^Nostr /i.test(hh)) ev = JSON.parse(Buffer.from(hh.slice(6), 'base64').toString('utf8')); } catch {}
        const rec = verifyClaimEvent(ev, 120);
        if (!rec) { res.writeHead(401, H); res.end('{"error":"claim must be a fresh event signed by the relay identity key, binding handle + url"}'); return; }
        const existing = RELAY_NAMES[rec.handle];
        if (existing && existing.pub !== rec.pub) { res.writeHead(409, H); res.end('{"error":"that name is already taken by another relay"}'); return; }
        applyClaimRecord(rec);
        res.writeHead(200, H); res.end(JSON.stringify({ ok: true, handle: rec.handle, url: rec.url, pub: rec.pub }));
      });
      return;
    }
    // Gossip sync: GET returns this directory's signed records (optionally newer than ?since); POST merges a
    // peer's records (each re-verified, latest-wins). Peers pull each other on a timer, so the whole directory
    // converges across every relay — no single host owns it.
    if (route === '/relay-names/sync') {
      if (req.method === 'GET') {
        let since = 0; try { since = parseInt(new URL(req.url, 'http://x').searchParams.get('since') || '0', 10) || 0; } catch {}
        const records = Object.values(RELAY_NAMES).filter(r => r && r.ev && (r.at || 0) > since).map(r => r.ev).slice(0, 5000);
        res.writeHead(200, H); res.end(JSON.stringify({ records, now: Math.floor(Date.now() / 1000) })); return;
      }
      if (req.method === 'POST') {
        // DoS: this is unauthenticated and each record costs a schnorr verify. Serialize (one merge at a time),
        // cap the batch, and yield to the event loop between chunks so a flood of junk records can't freeze the relay.
        if (_gossipMergeBusy) { res.writeHead(429, H); res.end('{"error":"busy — try again shortly"}'); return; }
        let body = ''; req.on('data', c => { body += c; if (body.length > 8e6) req.destroy(); });
        req.on('end', async () => {
          let arr = []; try { arr = JSON.parse(body || '{}').records || []; } catch {}
          arr = arr.slice(0, 1000);
          _gossipMergeBusy = true; let merged = 0;
          try {
            for (let i = 0; i < arr.length; i++) {
              const rec = verifyClaimEvent(arr[i], 0); if (rec && applyClaimRecord(rec)) merged++;
              if ((i & 31) === 31) await new Promise(r => setImmediate(r));   // unblock the loop every 32 verifies
            }
          } finally { _gossipMergeBusy = false; }
          try { res.writeHead(200, H); res.end(JSON.stringify({ merged })); } catch {}
        });
        return;
      }
    }
    res.writeHead(404, H); res.end('{"error":"not found"}'); return;
  }
  // Cloudflare quick-tunnel control (desktop "go public", no account). Admin-gated.
  // SUITE AUTO-UPDATE: the shell calls this (admin bearer from admin.json) just before it stops this relay to swap
  // in an update (audit be258b42 MEDIUM 6). It closes the quick tunnel CLEANLY — killing the cloudflared child this
  // relay started, which a hard kill of the relay would leave running (orphaned, on Windows for good) — but KEEPS
  // the stay-public flag, so the restarted relay opens a tunnel again. It answers the address it was using so the
  // shell can record it; the panel then says if the public address changed. Nothing else calls it.
  // Packaged Suite only: a server relay keeps exactly the routes it had (audit 00aadeed N4).
  if (PACKAGED && route === '/suite/prepare-restart' && req.method === 'POST') {
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    const was = CF_URL;
    try { tunnelTeardownForHeal(); } catch {}
    res.writeHead(200, H); res.end(JSON.stringify({ ok: true, url: was }));
    return;
  }
  if (route === '/tunnel/up' || route === '/tunnel/state' || route === '/tunnel/down' || route === '/tunnel/log') {
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', ...SEC_HEADERS };
    if (req.method === 'OPTIONS') { res.writeHead(204, H); res.end(); return; }
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    if (route === '/tunnel/state' && req.method === 'GET') { res.writeHead(200, H); res.end(JSON.stringify({ running: !!CF_CHILD, url: CF_URL, wss: cfPublicWss() })); return; }
    if (route === '/tunnel/log' && req.method === 'GET') { res.writeHead(200, H); res.end(JSON.stringify({ tail: CF_TAIL.slice(-14) })); return; }
    if (route === '/tunnel/up' && req.method === 'POST') { startCloudflared().then(r => { res.writeHead(r.ok ? 200 : 502, H); res.end(JSON.stringify(r.ok ? { ok: true, url: CF_URL, wss: cfPublicWss(), name: MY_RELAY_NAME } : { error: r.error })); }); return; }
    if (route === '/tunnel/down' && req.method === 'POST') { try { if (CF_CHILD) CF_CHILD.kill(); } catch {} CF_CHILD = null; CF_URL = ''; try { unlinkSync(TUNNEL_FLAG); } catch {} res.writeHead(200, H); res.end('{"ok":true}'); return; }
    res.writeHead(405, H); res.end('{"error":"method"}'); return;
  }
  // church-data backup: stream every event this relay holds for the caller's church as JSONL (a self-verifying,
  // importAll()-restorable archive). NIP-98-authed to the CHURCH KEY ONLY — _exportAuth's last line is
  // `return cp && ev.pubkey === cp ? cp : null`, and it says why: this streams the whole corpus, safeguarding
  // lists included. This comment said "or a steward of that church" until 2026-09-23; _exportAuth was narrowed
  // to owner-only before that and the three route comments were not moved with it (AUDIT round 4, F3).
  if (route === '/export') {
    const cp = _exportAuth(req, req.headers['host'] || '', route);
    if (!cp) { res.writeHead(401, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(_unauthBody(req, 'unauthorized: needs a fresh NIP-98 proof signed by the church key, bound to this URL')); return; }
    const events = store.exportChurch(cp);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Content-Disposition': 'attachment; filename="trinityone-church-backup.jsonl"', 'Cache-Control': 'no-store', ...SEC_HEADERS });
    res.write(JSON.stringify({ _manifest: { format: 'trinityone-church-backup', version: 1, church: cp, exportedAt: Math.floor(Date.now() / 1000), events: events.length, relay: ORIGIN } }) + '\n');
    for (const e of events) res.write(JSON.stringify(e) + '\n');
    res.end();
    return;
  }
  // backup media manifest: the sha256 + size of every blob this relay holds for the caller's church, so the
  // steward can pull them into a COMPLETE archive (events + media) client-side. Same NIP-98 gate as /export;
  // the bytes themselves come from GET /blob/<sha> (the church key passes _blobMember for its own blobs).
  if (route === '/export-media') {
    const cp = _exportAuth(req, req.headers['host'] || '', route);
    if (!cp) { res.writeHead(401, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(_unauthBody(req, 'unauthorized')); return; }
    const blobs = _churchBlobList(cp);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS });
    res.end(JSON.stringify({ church: cp, blobs, totalBytes: blobs.reduce((a, b) => a + b.size, 0) }));
    return;
  }
  // relay resync (pull side): stream this church's events at/after ?since to a TRUSTED peer relay (or the church
  // key itself). Because a trusted relay re-enforces the read-gate for its own members, serving the FULL corpus
  // — including safeguarding-gated cleartext — is safe. The peer imports + advances its cursor. See syncAllChurches().
  // NOT to a steward: that argument is about a peer BOX re-applying canRead(), and a phone re-applies nothing.
  // RED TEAM 2026-09-10 F2 — a Finance-only steward was served minors: and guardians: here in cleartext while
  // /export correctly refused them 401. See _syncAuth for the measurement and the caller list.
  if (route === '/sync' && req.method === 'GET') {
    const cp = _syncAuth(req, req.headers['host'] || '', '/sync');
    const q = new URL(req.url, 'http://x').searchParams;
    if (!cp || q.get('church') !== cp) { res.writeHead(401, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(_unauthBody(req, 'unauthorized')); return; }
    const since = parseInt(q.get('since') || '0', 10) || 0;
    // PAGED MODE, only when the caller asks (`limit=N`): at most N events strictly after the (created_at, id) position
    // `after=<ts>:<id>` (or from `since` on the first page), oldest-first with id as the tie-break. X-Sync-Limit says
    // "this server honoured the limit" (a server that predates it sends no such header, which is how a client knows to
    // read one full body, as before); X-Sync-Next is present only when the page was full, i.e. more may follow. With no
    // `limit` the answer is exactly what it always was — the whole church since `since` — because the harness corpus(),
    // the backup/restore checks and every deployed client ask that way and would read a silently truncated default as
    // "done" and advance their cursor over a gap.
    const limit = Math.min(SYNC_PAGE_MAX, parseInt(q.get('limit') || '0', 10) || 0);
    if (limit > 0) {
      let aTs = Math.max(0, since), aId = '';
      const am = /^(\d{1,12}):([0-9a-f]{0,64})$/.exec(q.get('after') || '');
      if (am) { aTs = parseInt(am[1], 10); aId = am[2]; }
      const page = store.exportChurchPage(cp, aTs, aId, limit);
      const last = page[page.length - 1];
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Sync-Limit': String(limit), ...(page.length >= limit && last ? { 'X-Sync-Next': last.created_at + ':' + last.id } : {}), ...SEC_HEADERS });
      if (process.env.RELAY_SYNC_TRACE) console.log(`[sync-trace] church=${cp.slice(0, 8)} since=${since} after=${q.get('after') || ''} limit=${limit} sent=${page.length}`);   // test aid, off unless set
      for (const p of page) res.write(JSON.stringify(p.event) + '\n');
      res.end();
      return;
    }
    const events = store.exportChurchSince(cp, since);
    if (process.env.RELAY_SYNC_TRACE) console.log(`[sync-trace] church=${cp.slice(0, 8)} since=${since} after= limit=0 sent=${events.length}`);   // test aid, off unless set
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', ...SEC_HEADERS });
    for (const e of events) res.write(JSON.stringify(e) + '\n');
    res.end();
    return;
  }
  // "Force sync now" from the control dashboard (admin-token gated): pull every church's trusted peers immediately.
  if (route === '/sync-now' && req.method === 'POST') {
    const H = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    runSync().then((n) => { res.writeHead(200, H); res.end(JSON.stringify(n === null ? { ok: true, busy: true } : { ok: true, imported: n, churches: CHURCH_PUBS.size })); })
      .catch(() => { res.writeHead(500, H); res.end('{"error":"sync failed"}'); });
    return;
  }
  // resync media (manifest): the sha256 + size of every blob this relay holds for a church, to a TRUSTED peer
  // relay — it compares against its own and pulls only what it's missing (below). Same trust gate as /sync.
  if (route === '/sync-media' && req.method === 'GET') {
    const cp = _syncAuth(req, req.headers['host'] || '', '/sync-media');
    const q = new URL(req.url, 'http://x').searchParams;
    if (!cp || q.get('church') !== cp) { res.writeHead(401, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(_unauthBody(req, 'unauthorized')); return; }
    // `at` on a blob and `deletedAt` are ADDITIVE: a relay that predates them reads `blobs[].sha/size` and
    // `deleted` exactly as before. See _blobSince.
    const blobs = _churchBlobList(cp).map(b => ({ ...b, at: _sinceOf(b.sha, cp) }));
    const del = _churchDeletedBlobs(cp);
    const deleted = del.map(x => x.sha), deletedAt = Object.fromEntries(del.map(x => [x.sha, x.at]));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS });
    res.end(JSON.stringify({ church: cp, blobs, ...(deleted.length ? { deleted, deletedAt } : {}) }));
    return;
  }
  // resync media (bytes): stream one blob to a trusted peer relay — only if the blob belongs to the authed church.
  if (route.startsWith('/sync-blob/') && req.method === 'GET') {
    const sha = route.slice('/sync-blob/'.length).toLowerCase();
    const cp = _syncAuth(req, req.headers['host'] || '', route);
    const q = new URL(req.url, 'http://x').searchParams;
    if (!cp || q.get('church') !== cp || !/^[0-9a-f]{64}$/.test(sha) || !_blobOwners(sha).has(cp)) { res.writeHead(401, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(_unauthBody(req, 'unauthorized')); return; }   // R-4: check owners set, not just primary
    const file = join(BLOB_DIR, sha); let st; try { st = statSync(file); } catch { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-store', ...SEC_HEADERS });
    createReadStream(file).on('error', () => { try { res.destroy(); } catch {} }).pipe(res);   // stream, don't buffer a 200MB blob in RAM
    return;
  }
  // PER-CHURCH SYNC STATUS (plan 2026-11-14). GET /sync-status?church=<64hex>, a fresh NIP-98 proof bound to this URL, signed by
  // the church key or a steward of that church (a status boolean, NOT corpus export, so the steward branch that _syncAuth
  // deliberately lacks is fine here). ONE identical answer — same status, same body — for unsigned, wrong signer, unknown
  // church and a church this box does not host, with no clock hint: the sibling routes name a time refusal, this one must not.
  // Answered only while CHURCH_PUBS holds the church. /status is untouched. No peer address or key is ever in the reply.
  if (route === '/sync-status') {
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', ...SEC_HEADERS };
    if (req.method === 'OPTIONS') { res.writeHead(204, H); res.end(); return; }
    const refuse = () => { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); };
    if (req.method !== 'GET') { refuse(); return; }
    const cp = _syncStatusAuth(req, req.headers['host'] || '', route);
    const q = new URL(req.url, 'http://x').searchParams;
    if (!cp || q.get('church') !== cp || !CHURCH_PUBS.has(cp)) { refuse(); return; }
    const bases = _syncPeerBases(cp, _ownSyncHosts(), false);   // display-only: count stored peers, do not resolve
    const c = _churchSync.get(cp);
    const out = { peers: bases.length, state: bases.length ? (c ? c.state : 'pending') : 'none', reason: c && c.reason || '', at: c ? c.at : 0, lastReachedAt: c ? c.lastReachedAt : 0, running: !!(c && c.running), refusedPasses: c ? c.refusedPasses : 0, trustRefusedPasses: c ? (c.trustRefusedPasses || 0) : 0 };
    if (!bases.length) { out.reason = ''; out.refusedPasses = 0; out.trustRefusedPasses = 0; out.running = false; }
    res.writeHead(200, H); res.end(JSON.stringify({ church: out }));
    return;
  }
  // negentropy resync (digest): per-bucket fingerprints of the church's event set, so a trusted peer can see which
  // buckets differ without pulling anything (finds old gaps a forward cursor misses). Same trust gate as /sync.
  if (route === '/sync-digest' && req.method === 'GET') {
    const cp = _syncAuth(req, req.headers['host'] || '', '/sync-digest');
    const q = new URL(req.url, 'http://x').searchParams;
    if (!cp || q.get('church') !== cp) { res.writeHead(401, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(_unauthBody(req, 'unauthorized')); return; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS });
    res.end(JSON.stringify({ church: cp, buckets: _bucketDigest(cp) }));
    return;
  }
  // negentropy resync (ids): the church's event IDs in ONE bucket — fetched only for buckets whose fingerprint differs.
  if (route === '/sync-ids' && req.method === 'GET') {
    const cp = _syncAuth(req, req.headers['host'] || '', '/sync-ids');
    const q = new URL(req.url, 'http://x').searchParams;
    const bucket = (q.get('bucket') || '').toLowerCase();
    if (!cp || q.get('church') !== cp || !/^[0-9a-f]{2}$/.test(bucket)) { res.writeHead(401, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(_unauthBody(req, 'unauthorized')); return; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS });
    res.end(JSON.stringify({ church: cp, bucket, ids: store.churchEventIds(cp).filter((id) => id.slice(0, 2) === bucket) }));
    return;
  }
  // negentropy resync (events): the raw events for the IDs a peer found it's missing (POSTed id list, bounded).
  if (route === '/sync-events' && req.method === 'POST') {
    const cp = _syncAuth(req, req.headers['host'] || '', '/sync-events');
    if (!cp) { res.writeHead(401, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(_unauthBody(req, 'unauthorized')); return; }
    const chunks = []; let n = 0, big = false;
    req.on('data', (c) => { if (big) return; n += c.length; if (n > 4 * 1024 * 1024) { big = true; try { res.writeHead(413, { 'Cache-Control': 'no-store' }); res.end('too many ids'); } catch {} req.destroy(); return; } chunks.push(c); });
    req.on('end', () => {
      if (big) return;
      let ids = []; try { const b = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (Array.isArray(b.ids)) ids = b.ids.filter((x) => /^[0-9a-f]{64}$/.test(x)).slice(0, 5000); } catch {}
      const events = store.syncEventsByIds(cp, ids);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', ...SEC_HEADERS });
      for (const e of events) res.write(JSON.stringify(e) + '\n');
      res.end();
    });
    return;
  }
  // RESTORE / CLONE (the import engine): take a church's backup (decrypted JSONL of signed events, streamed by the
  // client) and import it — bootstrapping a fresh relay or repopulating one after loss. NIP-98-authed to the church
  // key ONLY (which may also REGISTER a not-yet-known church here — same trust as self-registration); _exportAuth
  // is owner-only, so a delegated steward's own key is refused here as it is at /export. Every event is signature-verified before it's stored, so a compromised file can't inject
  // forgeries; the church key vouches for attributing them to cp. Media blobs restore separately via PUT /blob.
  if (route === '/import' && req.method === 'POST') {
    const H = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    const cp = _exportAuth(req, req.headers['host'] || '', route);
    if (!cp) { res.writeHead(401, H); res.end(req._authWhy === 'time' ? JSON.stringify({ error: _TIME_REFUSAL }) : '{"error":"unauthorized: a fresh NIP-98 proof by the church key, bound to /import"}'); return; }
    const chunks = []; let n = 0, tooBig = false;
    req.on('data', (c) => { if (tooBig) return; n += c.length; if (n > MAX_IMPORT) { tooBig = true; try { res.writeHead(413, H); res.end('{"error":"import too large"}'); } catch {} req.destroy(); return; } chunks.push(c); });   // respond BEFORE destroy — destroy skips 'end', so a deferred 413 would hang the request (→ 502)
    req.on('end', () => {
      try {
        if (tooBig) return;   // 413 already sent in the data handler
        const fresh = !CHURCH_PUBS.has(cp);
        // SECURITY-2026-07-13: /import self-registered ANY fresh church key, bypassing the inviteOnly lock + the
        // registration cap that the self-register route (below) enforces — so an attacker could seed unlimited
        // churches on an invite-only relay (each new church key = an isLeader, the precondition for cross-church
        // mischief). Apply the SAME guards here.
        if (fresh && SETTINGS.inviteOnly) { res.writeHead(403, H); res.end('{"error":"this relay is invite-only — ask the operator to add your church"}'); return; }
        // RELAY-AUDIT-2026-07-20 H4, applied here too: /config addChurch gained a BOOTSTRAP-ONLY lock — on a
        // private (non-community) relay that already carries a church, a fresh key can't self-register. /import
        // kept only the inviteOnly + cap guards, so a fresh keypair with a NIP-98 proof could seed itself on a
        // private relay through the clone path, minting an isLeader. Mirror the /config gate exactly.
        if (fresh && !(OFFER_OPEN || SETTINGS.offerHosting) && CHURCH_PUBS.size) { res.writeHead(403, H); res.end('{"error":"this relay is already set up for its church — ask the operator to add yours, or turn on Offer to host other churches"}'); return; }
        if (fresh && CHURCH_PUBS.size >= CHURCH_REPLACE_CAP) { res.writeHead(429, H); res.end('{"error":"registration capacity reached — contact the relay operator"}'); return; }
        if (fresh) { addChurch(cp); persistChurches(); }   // clone onto a new relay: the church key registers its own church
        let imported = 0, duplicates = 0, skipped = 0, invalid = 0;
        for (const line of Buffer.concat(chunks).toString('utf8').split('\n')) {
          const s = line.trim(); if (!s) continue;
          let e; try { e = JSON.parse(s); } catch { invalid++; continue; }
          if (e && e._manifest) continue;                            // the archive's manifest header line
          let ok = false; try { ok = !!(e && e.id && e.sig && verifyEvent(e)); } catch { ok = false; }   // verifyEvent can THROW on malformed input — one bad line must never kill the whole import (→ hang → 502)
          if (!ok) { invalid++; continue; }
          // A CARE REQUEST'S ID NAMES ITS ASKER, AND THAT HOLDS AT EVERY DOOR — not just accept(). These paths write
          // straight to the store, so without this a forged request arrives by import or by relay-to-relay sync, sits
          // beside the genuine one (addressable events are per author), and every reader picks newest-wins.
          if (!carereqIdOk(e, dtag(e))) { invalid++; continue; }
          // …and never an ARRIVAL at another member's address. STATELESS (arrivalIdOk consults no map), so
          // unlike the window half it is safe here: this loop runs before hydrateMaps(), and a check that
          // needed a hydrated map would refuse a church its own archive (9f17160).
          if (!arrivalIdOk(e, dtag(e))) { invalid++; continue; }
          // …and never a PUSH TOKEN registered under another member's key. STATELESS (pushtokenIdOk consults no
          // map), so like arrivalIdOk it is safe on this pre-hydrateMaps() loop; the relay-wide MEMBERS.has check
          // stays in accept() ONLY, so a restore keeps a member's own archived token even before membership rehydrates.
          if (!pushtokenIdOk(e, dtag(e))) { invalid++; continue; }
          // …AND A CHECK-IN RECORD BELONGS TO ONE SESSION, WHICH ALSO HOLDS AT EVERY DOOR. Same argument as
          // the line above, on the register instead of on care: this route writes straight to the store with
          // no accept() pass, so without this a helper's forgery at another session's address arrives by
          // import or by relay-to-relay sync, sits beside the genuine record (addressable events are per
          // author), and the console's newest-wins register renders it. RED TEAM 2026-09-10 F1. It consults no
          // hydrated map and never refuses the church's own copy — see checkinSessionOkOnIngest for why that
          // matters on a restore, and why an accept() pass here was reverted in 2026-08.
          if (!checkinSessionOkOnIngest(e, dtag(e))) { invalid++; continue; }
          // …and never a clearance dated into the future (RED TEAM F5). Map-free, so it cannot refuse a
          // restore for want of a hydrate, and it never refuses a WITHDRAWAL.
          if (!checkinPermFutureOk(e, dtag(e))) { invalid++; continue; }
          try {
            const r = store.put(e, cp);                              // attribute to the authed church
            if (r === 'stored') imported++;
            else if (r === 'duplicate' || r === 'have-newer') duplicates++;   // already there (this copy or a newer version)
            else skipped++;                                          // 'deleted' (its author tombstoned it) / 'future'
            if (e.kind === 5) applyDeletions(e);   // ALWAYS — a kind-5 we already hold ('duplicate') still has to be applied, or a restore silently resurrects everything it deleted
          } catch { invalid++; }
        }
        // respond BEFORE the heavy re-scan so a slow hydrate can't time the request out at the proxy (→ 502)
        res.writeHead(200, H); res.end(JSON.stringify({ ok: true, church: cp, registered: fresh, imported, duplicates, skipped, invalid }));
        // WHY THERE IS NO accept() PASS HERE. One was added on 2026-08-20 and reverted the same day: it
        // deleted a church's entire finance journal on a legitimate restore, and every message ever written
        // by anyone who has since left. accept() is a WRITE-TIME ADMISSION GATE — "may this author add this,
        // right now, given who is a member and what sequence number we are on" — and an archive cannot answer
        // that question. Its journal entries are compared against a sequence counter the archive itself has
        // just set, so every one of them is "not the next entry"; its historical messages are compared
        // against today's membership, so everyone who has left fails.
        //
        // Two further reasons the shape was wrong, both measured: store.del() is a bare DELETE that records no
        // tombstone (see event-store.mjs), so anything it removed came straight back on the next peer sync;
        // and the loop blocked the event loop for ~7.5 s on a 7.8 MB archive, AFTER the client had been told
        // the import succeeded, on a relay serving other churches.
        //
        // AND THE FINDING IT WAS BUILT FOR WAS OVERSTATED. Yes, /import is the one path in that skips the
        // write policy — but canRead() applies safeguardAllows() to every kind-4 on the way OUT, in both
        // directions, so an imported minor↔uncleared-adult DM is stored and served to nobody at all: not the
        // sender, not the child, not the church. Measured, not argued; see
        // scripts/import-applies-policy.test.mjs, which pins it and fails if that read gate is removed.
        //
        // Which is where the rule belongs. A write gate is bypassed by anything that writes to the store;
        // a read gate is bypassed by nothing, because every delivery goes through it, and it consults
        // TODAY's clearance rather than what was true when the message was sent. If you are tempted to add a
        // policy pass here again, check first whether the read gate already covers the harm.
        //
        // ⚠ AND "BYPASSED BY NOTHING" IS TRUE OF THE GATE THAT SENTENCE WAS WRITTEN ABOUT, NOT OF EVERY GATE.
        // Narrowed 2026-09-10 after it was measured wrong on check-in, because it is the paragraph a future
        // change will lean on. It holds where canRead() RE-DERIVES its answer from the event — the kind-4 DM
        // case above, which recomputes safeguardAllows() against today's lists on every delivery. It does NOT
        // hold where canRead() consults a MAP that note() populated: the `checkinhelper:` rule reads
        // CHECKIN_HELPERS and calls checkinPermitted(), so it serves whatever THIS ROUTE installed. A
        // `checkinperm:` d-tag in UPPERCASE hex was refused at the websocket door, installed here, and the
        // session key served on it — until the ingest was made to apply accept()'s own d-tag rule.
        //
        // So: check whether the read gate RECOMPUTES before trusting it to cover the harm. Where it reads a
        // derived map, note() is the gate, and note() must be exactly as strict as accept().
        setImmediate(() => { try { hydrateMaps(); } catch {} try { store.cull(); } catch {} });   // membership/groups/care live once this settles
      } catch (err) { try { res.writeHead(500, H); res.end(JSON.stringify({ error: 'import failed: ' + ((err && err.message) || 'error') })); } catch {} }
    });
    return;
  }
  // NIP-11 relay information document (FEDERATION-PLAN Phase 1a). Served only to clients that ASK for
  // it (Accept: application/nostr+json) on the relay path, so normal browser GETs are unaffected. The
  // `trinityone` block is the capability signal a federating client checks BEFORE routing any gated
  // content here (risk #1: a generic relay enforces none of our membership/safeguarding policy). This
  // only ADVERTISES what the relay already does — it changes no read/write behaviour.
  if (route === '/relay' && /application\/nostr\+json/i.test(req.headers['accept'] || '')) {
    res.writeHead(200, { 'Content-Type': 'application/nostr+json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', ...SEC_HEADERS });
    res.end(JSON.stringify({
      name: 'TrinityOne relay',
      description: 'A TrinityOne church relay: membership-gated writes, safeguarding auth-gating (NIP-42), multi-church.',
      software: 'https://github.com/TrinityOneAdmin/TrinityOne',
      version: BUILD.short,
      supported_nips: [1, 42],
      limitation: { restricted_writes: true, max_message_length: 1024 * 1024 },
      trinityone: {
        // R4: enforces = this relay ACTUALLY applies TrinityOne's membership/safeguard write policy — true only
        // when a church key is configured. An open/misconfigured/dev relay (no church) reports false, so a
        // member's capability gate (_verifyEnforcing) refuses to adopt it and never routes gated reads (roster,
        // care PII) to a box that would serve them to anyone. Was hardcoded true, which made the gate a no-op.
        enforces: CHURCH_PUBS.size > 0, multiChurch: true,
        capabilities: RELAY_CAPABILITIES,     // additive; see RELAY_CAPABILITIES
        // R3: lets a client tell two URLs apart as the SAME box (dedup the self-sufficiency count by
        // failure-domain, not URL). AN UNPROVEN CLAIM, exactly like /status's copy: unauthenticated, and
        // trivially copied onto another host. Counting with it is safe; deciding with it is not. The
        // provable form is /relay-identity, which signs a caller-chosen nonce with this key.
        relayPub: RELAY_PUB,
        // NEWEST-WINS LIVE MAPS (owner answers p and s, 2026-11-19): this build applies only the newest copy at a group,
        // roster or meals-settings address (LIVE_AT). An owner console carries a removed helper's settings from a partial
        // answer only once EVERY relay it uses has said this; until then it keeps the strict rule. An unauthenticated
        // claim: it decides how cautious that console is, never admission (CLAUDE.md rule 10).
        // 2 = newest-wins + the void floor + (bb)/(cc) (plan 0e rev 8). A 3dc90605-era box said 1 and has no floor, so a
        // console keeps the strict rule with it (Opus audit of rev 6, finding 10).
        liveNewest: 2,
        media: !MEDIA_OFF,                    // does this relay host self-hosted media (blobs)? — the client hides the upload UI when false
        // OFFER fields (Phase 3a) appear ONLY when the operator opted in via RELAY_OPEN — a private relay omits
        // them entirely, so discovery/auto-pick never surfaces it. `full` lets a busy relay decline new churches
        // without going offline. `churches` is a load hint (already exposed unauthenticated in /status counts).
        ...((OFFER_OPEN || SETTINGS.offerHosting) ? {
          // `open` = actually accepting new churches now: not invite-only, and not at the church cap. A relay can
          // advertise (appear in discovery) yet be closed to self-join (invite-only) — it shows as full/closed.
          open: !SETTINGS.inviteOnly && !(OFFER_CAP && CHURCH_PUBS.size >= OFFER_CAP),
          full: !!(OFFER_CAP && CHURCH_PUBS.size >= OFFER_CAP),
          churches: CHURCH_PUBS.size,
          ...(MEDIA_CAP ? { mediaCap: MEDIA_CAP, mediaUsed: _mediaBytesTotal } : {}),   // capacity hint for church discovery / auto-pick
          ...(CHURCH_MEDIA_CAP ? { churchMediaCap: CHURCH_MEDIA_CAP } : {}),
          ...(OFFER_OPERATOR ? { operator: OFFER_OPERATOR } : {}),
          ...(OFFER_REGION ? { region: OFFER_REGION } : {}),
        } : {}),
      },
    }));
    return;
  }
  // self-host bundle: a fresh tarball of the committed code, so a new relay box can install straight
  // from this funnel instead of the (private) GitHub repo. `git archive` only emits tracked files —
  // relay/ secrets are gitignored, so nothing sensitive ships. Public on purpose (the installer curls it).
  if (route === '/relay-app/bundle.tgz') {
    // Serve the cached, signed bytes when we have a release key (so /bundle.sig signs exactly these
    // bytes). Falls back to streaming git archive directly when there's no release key (dev / a relay
    // box that isn't the release host) — same behaviour as before.
    const b = ensureSignedBundle();
    if (b && existsSync(b.tgz)) {
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="trinityone.tar.gz"' });
      createReadStream(b.tgz).on('error', () => { try { res.destroy(); } catch {} }).pipe(res);
      return;
    }
    // ARCHITECTURE-AUDIT-2026-07-30 A4. ASK BEFORE PROMISING. The 200 below used to be written before the
    // `git archive` spawn, so a host that could not produce a bundle had already claimed success by the time
    // it found out — and all it could do was destroy the socket, which through a tunnel arrives as a clean,
    // EMPTY, successful response. Measured on a8: 200 with 0 bytes, three polls, /status healthy throughout.
    // An installed relay is unpacked from a tarball, so it has no .git and this was its normal answer.
    //
    // That is indistinguishable from a zero-byte release to the documented installer: relay-app/install.sh
    // fetches with `curl -f`, which only fails on an error STATUS. It does fail safe one step later (tar
    // exits 2 on an empty archive) but reports "couldn't unpack the code bundle" — pointing the operator at
    // the file instead of at the machine.
    //
    // The right shape was already four lines below, in /relay-app/bundle.sig, which has always refused
    // honestly. Same file, same question, adjacent routes — one honest, one not. This is the "applied here
    // and not to its neighbour" class scripts/trinity-rules.mjs exists for, sitting in the release path.
    //
    // Deliberately a cheap probe rather than buffering the archive: a release host must keep STREAMING (the
    // bundle is ~50 MB and every relay self-update pulls it), so the only thing established up front is
    // whether a source checkout exists at all. spawnSync is fine on this route — ensureSignedBundle above
    // already shells out synchronously on the same path, and this is a rare, cacheable request.
    const canArchive = spawnSync('git', ['-C', ROOT, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { encoding: 'utf8' });
    if (canArchive.status !== 0) {
      res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end('no bundle (this host has no release key and no source checkout, so it does not publish releases — fetch it from the release host)');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="trinityone.tar.gz"' });
    const git = spawn('git', ['-C', ROOT, 'archive', '--format=tar.gz', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] });
    git.stdout.pipe(res);
    git.on('error', () => { try { res.destroy(); } catch {} });
    git.on('close', (code) => { if (code !== 0) { try { res.destroy(); } catch {} } });
    return;
  }
  // detached Ed25519 signature over the EXACT bytes served at /relay-app/bundle.tgz, made with the
  // release secret. The self-updater verifies this against the baked-in public key before applying.
  if (route === '/relay-app/bundle.sig') {
    const b = ensureSignedBundle();
    if (!b || !b.sig || !existsSync(b.sig)) { res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('no signature (this host has no release key)'); return; }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="bundle.tgz.sig"' });
    createReadStream(b.sig).on('error', () => { try { res.destroy(); } catch {} }).pipe(res);
    return;
  }
  // "Go public" wizard control — token-gated. Lets the relay dashboard bring the node onto Tailscale
  // and turn on Funnel (public HTTPS/WSS) with no terminal. See relay-app/control.html.
  if (route === '/tailscale/state' || route === '/tailscale/up' || route === '/tailscale/funnel') {
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS };
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    if (route === '/tailscale/state' && req.method === 'GET') {
      tsStateCached().then(s => { res.writeHead(200, H); res.end(JSON.stringify(s)); })
        .catch(e => { res.writeHead(200, H); res.end(JSON.stringify({ installed: true, error: String((e && e.message) || e) })); });
      return;
    }
    if (route === '/tailscale/up' && req.method === 'POST') {
      _tsCacheAt = 0;   // an action is happening → next /state read must be fresh
      let body = ''; req.on('data', c => { body += c; if (body.length > 1e4) req.destroy(); });
      req.on('end', () => {
        let authKey = ''; try { authKey = String((JSON.parse(body || '{}')).authKey || '').trim(); } catch {}
        if (authKey && !/^tskey-[A-Za-z0-9-]+$/.test(authKey)) { res.writeHead(400, H); res.end('{"error":"that does not look like a Tailscale auth key"}'); return; }
        tsState().then(cur => {
          if (cur.loggedIn) { res.writeHead(200, H); res.end(JSON.stringify({ running: true, ...cur })); return; }
          const args = ['up']; if (authKey) args.push('--auth-key=' + authKey);
          let resolved = false, buf = '';
          const respond = (obj, code = 200) => { if (resolved) return; resolved = true; res.writeHead(code, H); res.end(JSON.stringify(obj)); };
          let child;
          try { child = spawn(TS_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
          catch (e) { respond({ error: String((e && e.message) || e) }, 500); return; }
          const scan = () => { const m = buf.match(/https:\/\/login\.tailscale\.com\/\S+/); if (m) respond({ authUrl: m[0] }); };
          child.stdout.on('data', d => { buf += d; scan(); });
          child.stderr.on('data', d => { buf += d; scan(); });
          child.on('error', e => respond({ error: String((e && e.message) || e) }, 500));
          child.on('close', code => respond({ running: code === 0, code, output: buf.trim().slice(0, 300) }));
          setTimeout(() => respond({ pending: true, output: buf.trim().slice(0, 300) }), 12000);
          child.unref();   // let `up` keep running so the login can complete; the client polls /state
        }).catch(e => { res.writeHead(500, H); res.end(JSON.stringify({ error: String((e && e.message) || e) })); });
      });
      return;
    }
    if (route === '/tailscale/funnel' && req.method === 'POST') {
      _tsCacheAt = 0;
      tsRun(['funnel', '--bg', String(PORT)], { timeoutMs: 25000 }).then(async r => {
        if (r.code === 0) { const s = await tsState(); res.writeHead(200, H); res.end(JSON.stringify({ ok: true, ...s })); }
        else { const needsPolicy = /funnel|not available|https|cert|denied|not enabled/i.test((r.err || '') + (r.out || '')); res.writeHead(200, H); res.end(JSON.stringify({ ok: false, error: (r.err || r.out || 'funnel failed').trim().slice(0, 300), needsPolicy })); }
      }).catch(e => { res.writeHead(500, H); res.end(JSON.stringify({ error: String((e && e.message) || e) })); });
      return;
    }
    res.writeHead(405, H); res.end('{"error":"method"}'); return;
  }
  // browser setup wizard: read/write the relay's write policy (church.json). Auth required (token or
  // loopback). The control dashboard uses this so a steward never has to SSH in and edit a file.
  if (route === '/config') {
    // token-gated, so cross-origin is fine (the steward console on pages.dev registers its church here)
    const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' };
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...CORS };
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...SEC_HEADERS, ...CORS }); res.end(); return; }
    const isAdmin = adminOK(req);
    const curChurches = () => [...CHURCH_PUBS].map(p => { const m = CHURCH_META.get(p) || {};
      return { npub: npubEncode(p), name: churchLabel(p), by: m.by || '', at: m.at || 0 }; });
    // RELAY-AUDIT-2026-07-20 H1: loadChurches() rebuilds ONLY CHURCH_PUBS/MEDIA_HOSTS. Every
    // other map — MEMBER_DOCS, MEMBERS, GROUP_CHURCH, STEWARDS_BY, BLOCKED_BY, MINORS_BY, APPROVED_BY,
    // GUARDIANS_BY, NETWORKS_BY, ADMITTED_BY, REQUIRE_APPROVAL, MEALS_*, ROSTER_*, FINANCE_SEQ — is only
    // ever filled by note() on live writes or by hydrateMaps() at boot. So a config change left them stale
    // in BOTH directions, and neither was recoverable without a restart the dashboard doesn't offer:
    //   • remove a church → its ex-members' writes were still ACCEPTED, and its safeguarding lists still
    //     governed its ex-minors' DMs;
    //   • add (or re-add) a church → its congregation was LOCKED OUT ("blocked: not a member") even though
    //     their member: docs were sitting in SQLite, while the dashboard said "✓ Saved — members can join
    //     now". That is the state you land in after a restore, a box migration, or undoing a mis-click.
    // /import already got this right (see the hydrateMaps() call on the import path); config never did.
    // `envMigrated` stamps the one-time CHURCH_NPUB fold-in described in loadChurches().
    const writeChurches = (list) => {
      const tmp = CHURCH_FILE + '.tmp';
      // keep provenance on disk — a row the operator cannot place is a row they cannot safely remove
      // NO `name` ON DISK. The operator's label is derived from the key (churchPetName), so there is nothing
      // to store and nothing for a church to rename on somebody else's box. Any `name` an older build wrote
      // is dropped here, so the first write after this upgrade clears the existing rows.
      const withMeta = list.map(c => { const h = toHexPub(c.npub) || ''; const m = CHURCH_META.get(h) || {};
        return { npub: c.npub, ...(c.by || m.by ? { by: c.by || m.by } : {}), ...(c.at || m.at ? { at: c.at || m.at } : {}) }; });
      writeFileSync(tmp, JSON.stringify({ churches: withMeta, envMigrated: true }, null, 2) + '\n');
      renameSync(tmp, CHURCH_FILE);
      loadChurches();
      // Coalesce the whole-corpus rehydrate: if several saves land in quick succession, run it ONCE after
      // they settle rather than one full scan per save.
      if (!_churchHydratePending) { _churchHydratePending = true; setImmediate(() => { _churchHydratePending = false; try { hydrateMaps(); } catch (e) { console.error('[config] hydrateMaps failed', e); } }); }
    };
    if (req.method === 'GET') {
      if (!isAdmin) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }   // don't leak the church list
      res.writeHead(200, H);
      // ?stats=1 adds what each church actually HOLDS. Opt-in because it is a per-church count query;
      // the dashboard asks for it when rendering the list so a row can be judged before it is removed
      // ("this one has 2,180 messages and 340 MB" vs "this one has never published anything").
      const wantStats = /[?&]stats=1/.test(req.url || '');
      let list = curChurches();
      if (wantStats) list = list.map(c => { const h = toHexPub(c.npub) || '';
        const blobs = _churchBlobList(h);
        return { ...c, events: store.countChurchData ? store.countChurchData(h) : 0,
                 blobs: blobs.length, bytes: blobs.reduce((a, b) => a + (b.size || 0), 0) }; });
      res.end(JSON.stringify({ ok: true, port: PORT, configured: CHURCH_PUBS.size > 0, churches: list }));
      return;
    }
    if (req.method === 'POST') {
      let body = ''; req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          // addChurch: idempotent append. Authorized by EITHER the admin token OR a NIP-98 proof signed by
          // the church key being registered — so a steward self-registers their OWN church (and only it),
          // with no admin token. (Append only ever adds one's own npub; it can't clobber other churches.)
          if (parsed.addChurch) {
            const hex = toHexPub(String(parsed.addChurch.npub || '').trim());
            if (!hex) { res.writeHead(400, H); res.end(JSON.stringify({ error: 'not a valid npub' })); return; }
            if (!isAdmin) {
              // PROVE FIRST, THEN DECIDE — every policy answer below depends on whether we already host
              // this church, so answering any of them to an unproven caller says which congregations live
              // on this box. GET /config is admin-only precisely so that question cannot be asked; these
              // refusals must not answer it by their status code instead.
              //
              // This block used to sit BELOW the policy checks, and the differential was real either way:
              // on a private relay `!community && CHURCH_PUBS.size && !alreadyRegistered` already returned
              // 403 to an unsigned request for a stranger's key while a hosted key fell through. Moving
              // the proof up closes that, and stops the invite-only fix below from opening a second one.
              // Now an unproven caller gets exactly one answer — 401 — whoever they name.
              const a = parsed.auth;
              const sigOk = a && typeof a === 'object' && a.kind === 27235 && verifyEvent(a);
              const fresh = sigOk && Math.abs(Math.floor(Date.now() / 1000) - (a.created_at || 0)) <= 300;
              const ownsKey = sigOk && a.pubkey === hex;   // the signer IS the church being registered
              const uTag = sigOk && (a.tags.find(t => t[0] === 'u') || [])[1];
              let uOk = false;
              try { const uu = new URL(String(uTag)); uOk = /\/config\/?$/.test(uu.pathname) && uu.host === (req.headers.host || '').split(',')[0].trim(); } catch {}   // L1: bind the proof to THIS relay's host + path (not just any /config) — anti-replay across relays
              if (!(sigOk && fresh && ownsKey && uOk)) { res.writeHead(401, H); res.end(JSON.stringify({ error: 'unauthorized: register with the admin token, or sign a fresh proof with this church key' })); return; }
              // invite-only: the operator has locked the relay — only the admin token may add a NEW church,
              // so a signed self-registration for one is refused outright (no matter how valid the proof).
              //
              // A church that is ALREADY REGISTERED HERE is not adding anything, and must not be refused.
              // This branch used to fire for it too, which made "invite-only" and "your church is not
              // accepted" indistinguishable to the console: it raised a permanent, prominent
              // "This relay has not accepted your church, so nothing you set up will save" on every tab of
              // a console whose writes were landing perfectly, and a 403 is deliberately never marked done,
              // so it re-alarmed on every load for ever. Measured 2026-09-04 on a relay with the church
              // registered by the operator: group, group key, care key, name key and profile all reached
              // relay.sqlite while the banner claimed nothing would save.
              //
              // Falling through is safe, and is the same case the H4 comment below already contemplates
              // ("an existing church re-announcing itself is fine"): the proof check still has to pass, so
              // only the holder of that church key learns it is registered — and it already knew. The
              // no-op guard further down means a re-announce with no new name rewrites nothing.
              // The membership of this relay is NOT leaked: an unsigned or wrongly-signed request has
              // already failed the 401 ABOVE, and GET /config remains admin-only.
              if (SETTINGS.inviteOnly && !CHURCH_PUBS.has(hex)) { res.writeHead(403, H); res.end(JSON.stringify({ error: 'this relay is invite-only — ask the operator to add your church' })); return; }
              // RELAY-AUDIT-2026-07-20 H4 — BOOTSTRAP-ONLY self-registration on a PRIVATE relay.
              // Self-registration exists so the setup flow is effortless: install the relay, open your
              // Steward console, and it registers itself. On a private (single-church) relay that is needed
              // exactly ONCE. Leaving it open forever is what silently turned one box into 19 tenants — every
              // pass through "create a church" mints a fresh key and registers it, and nothing ever removes
              // one. So once a private relay has a church, further self-registration is refused and the
              // operator adds any additional church deliberately, with the admin token.
              // A COMMUNITY relay (Offer to host) stays open — inviting other churches is the whole point of
              // that switch, and turning it into a lock would advertise a relay nobody could join.
              const community = OFFER_OPEN || SETTINGS.offerHosting;
              const alreadyRegistered = CHURCH_PUBS.has(hex);
              if (!community && CHURCH_PUBS.size && !alreadyRegistered) {
                res.writeHead(403, H);
                res.end(JSON.stringify({ error: 'this relay is already set up for its church. Ask the operator to add yours, or turn on “Offer to host other churches”.' }));
                return;
              }
              // H4, AND WHY IT SURVIVES THE PETNAME CHANGE. Its original reason is gone: a row is no longer
              // unidentifiable without a name, because the operator sees a petname derived from the key. But
              // the check earns its place for a second reason it always had — the root call sites pass
              // name:'' precisely when the console has no church set up yet, so this is what stops a
              // half-configured console bootstrapping itself onto a relay. The name is still REQUIRED and
              // still never STORED; it is a readiness signal, not a label.
              if (!alreadyRegistered && !String(parsed.addChurch.name || '').trim()) {
                res.writeHead(400, H);
                res.end(JSON.stringify({ error: 'set your church’s name in the Steward console before connecting it to a relay' }));
                return;
              }
            }
            const list = curChurches();
            const name = String(parsed.addChurch.name || '').slice(0, 80);
            const existing = list.find(c => toHexPub(c.npub) === hex);
            // cap self-registration: a valid signature is cheap to mint with a fresh keypair, so
            // without a ceiling anyone could append churches forever and bloat the write policy.
            // The admin token bypasses this (real onboarding); a new self-register past the cap is refused.
            if (!isAdmin && !existing && list.length >= CHURCH_REPLACE_CAP) { res.writeHead(429, H); res.end(JSON.stringify({ error: 'registration capacity reached — contact the relay operator' })); return; }
            // Only rewrite + rehydrate when something actually changed. A re-announce of an already-registered
            // church with no new name is a no-op — and writeChurches ends with a whole-corpus rehydrate, so
            // without this an attacker who self-registered once could loop signed re-announces of the same key
            // and force a church.json rewrite + structure-doc rescan on each (Fable audit #1).
            let changed = false;
            // ON A LOCKED RELAY THE OPERATOR OWNS THE LABEL. Letting an already-registered church fall
            // through the invite-only gate (so it stops being told "nothing you set up will save") also let
            // NOTHING TO RENAME ANY MORE. This used to let a church change the label the operator saw —
            // measured 2026-09-04, "St A" became "RENAMED BY CHURCH" under `by: "operator"` — and every
            // differing re-announce drove a whole-corpus rehydrate (Fable audit #1). The relay no longer
            // stores a church-supplied name at all, so a re-announce is now genuinely a no-op and the
            // question of who may relabel a row does not arise.
            if (!existing) { list.push({ npub: npubEncode(hex), by: isAdmin ? 'operator' : 'self', at: Math.floor(Date.now() / 1000) }); changed = true; }
            if (changed) writeChurches(list);
            res.writeHead(200, H); res.end(JSON.stringify({ ok: true, added: npubEncode(hex), configured: true, churches: isAdmin ? list : undefined }));
            return;
          }
          // removeChurch — admin only. De-provision a church AND, optionally, erase its data.
          // RELAY-AUDIT-2026-07-20 H3: until now, removing a church deleted nothing. Its events stayed in
          // the DB forever (structured docs are exempt from culling), became unreadable to everyone once
          // owningChurch() could no longer resolve them, kept counting toward /status and the media cap, and
          // could not be reclaimed from any UI — so an operator could neither free the disk nor honour a
          // request to erase a congregation's history. `{ removeChurch: { npub } }` alone is a dry run that
          // reports what WOULD be deleted; erasing requires an explicit `purge: true`, so the scale is always
          // visible before the irreversible step.
          if (parsed.removeChurch) {
            if (!isAdmin) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
            const hex = toHexPub(String(parsed.removeChurch.npub || '').trim());
            if (!hex) { res.writeHead(400, H); res.end(JSON.stringify({ error: 'not a valid npub' })); return; }
            const events = store.countChurchData ? store.countChurchData(hex) : 0;
            const blobs = _churchBlobList(hex);
            const bytes = blobs.reduce((a, b) => a + (b.size || 0), 0);
            // Three modes, deliberately distinct: no flags = DRY RUN (report the scale, change nothing);
            // confirm = de-provision but KEEP the data; confirm + purge = de-provision and ERASE it.
            // Keeping 'remove' and 'erase' separate matters — an operator may remove a church to protect
            // it, and must not have its history deleted as a side effect of that intent.
            if (!parsed.removeChurch.confirm && !parsed.removeChurch.purge) {   // dry run
              res.writeHead(200, H);
              res.end(JSON.stringify({ ok: true, dryRun: true, npub: npubEncode(hex), name: churchPetName(hex), wouldDelete: { events, blobs: blobs.length, bytes } }));
              return;
            }
            // C4 again: never let a purge leave the relay with no churches, which would open it to the world.
            const remaining = curChurches().filter(c => toHexPub(c.npub) !== hex);
            if (!remaining.length && CHURCH_PUBS.has(hex)) {
              res.writeHead(400, H);
              res.end(JSON.stringify({ error: 'that is the only church on this relay — removing it would leave the relay refusing every write until a church is added again. Add another first, or turn the relay off.' }));
              return;
            }
            const wantPurge = !!parsed.removeChurch.purge;
            const r = wantPurge && store.purgeChurch ? store.purgeChurch(hex) : { events: 0 };
            let blobsDeleted = 0, bytesFreed = 0;
            // Release this church's hold on each file: one another church still owns stays, with its owner record
            // intact (audit 2026-09-30 finding 3). No tombstone — this relay is dropping the church, not the church
            // deleting its media, and a tombstone would tell its OTHER relays to erase their copies.
            for (const b of (wantPurge ? blobs : [])) {
              const { remaining, freed } = _releaseBlob(b.sha, hex);
              if (!remaining) { blobsDeleted++; bytesFreed += freed; }
            }
            if (wantPurge) { _mediaBytesByChurch.delete(hex); _blobsByChurch.delete(hex); }
            if (CHURCH_PUBS.has(hex)) writeChurches(remaining);   // also re-hydrates the derived maps (H1)
            else setImmediate(() => { try { hydrateMaps(); } catch {} });
            console.log(`[config] ${wantPurge ? 'purged' : 'removed'} church ${hex.slice(0, 8)}… — ${r.events} events, ${blobsDeleted} blobs, ${bytesFreed} bytes`);
            res.writeHead(200, H);
            res.end(JSON.stringify({ ok: true, removed: npubEncode(hex), purged: wantPurge ? { events: r.events, blobs: blobsDeleted, bytes: bytesFreed } : null, churches: curChurches() }));
            return;
          }
          // full replace — admin token only (rewrites the whole write policy)
          if (!isAdmin) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
          const churches = parsed.churches;
          if (!Array.isArray(churches)) throw new Error('expected { churches: [...] } or { addChurch: {…} }');
          // RELAY-AUDIT-2026-07-20 C3: this used to be `churches.slice(0, 50)` — over 50 rows the surplus was
          // silently DELETED and the operator got `ok:true` and a green tick. Self-registration is capped at
          // 200 (below), so a relay could legitimately hold 200 churches that no dashboard save could then
          // round-trip without de-provisioning 150 congregations. Refuse instead of truncating, and say so.
          if (churches.length > CHURCH_REPLACE_CAP) {
            res.writeHead(400, H);
            res.end(JSON.stringify({ error: `this relay can hold up to ${CHURCH_REPLACE_CAP} churches — you sent ${churches.length}. Remove some first; nothing was changed.` }));
            return;
          }
          const clean = [];
          for (const c of churches) {
            const hex = toHexPub(String((c && c.npub) || '').trim());
            if (!hex) { res.writeHead(400, H); res.end(JSON.stringify({ error: 'not a valid npub: ' + String((c && c.npub) || '').slice(0, 24) })); return; }
            const prev = CHURCH_META.get(hex) || {};
            clean.push({ npub: npubEncode(hex),
                         by: prev.by || 'operator', at: prev.at || Math.floor(Date.now() / 1000) });
          }
          // C4: an EMPTY list must mean "nobody may write", not "everybody may". `!CHURCH_PUBS.size` is the
          // never-configured-yet escape hatch that makes a fresh install usable, and it is reachable from the
          // dashboard: remove the last church, save, and the relay silently becomes an open Nostr relay for
          // the whole internet — while the UI congratulates you. Refuse the emptying save outright.
          if (!clean.length && CHURCH_PUBS.size) {
            res.writeHead(400, H);
            res.end(JSON.stringify({ error: 'removing every church would leave the relay refusing every write until one is added again. Keep at least one, or turn the relay off.' }));
            return;
          }
          writeChurches(clean);
          // C2: respond with what the server ACTUALLY holds, never the list that was posted. writeChurches →
          // loadChurches folds into a Set, so duplicates collapse and (before the fix above) env churches
          // reappeared — the operator was shown their own request back and told it had been saved.
          const actual = curChurches();
          const dropped = clean.length - actual.length;
          res.writeHead(200, H);
          res.end(JSON.stringify({ ok: true, configured: CHURCH_PUBS.size > 0, churches: actual,
            ...(dropped > 0 ? { note: `${actual.length} saved — ${dropped} duplicate${dropped === 1 ? '' : 's'} collapsed.` } : {}) }));
        } catch (e) { res.writeHead(400, H); res.end(JSON.stringify({ error: String((e && e.message) || 'bad request') })); }
      });
      return;
    }
    res.writeHead(405, H); res.end('{"error":"method"}'); return;
  }
  // RELAY STORAGE LOCATION (plan step 3; helpers + the full contract above serveStatic). Not a route at all unless
  // TRINITY_STORAGE_MODE is set: an unset box falls through to the static handler exactly as before.
  if (STORAGE_MODE && (route === '/storage' || route === '/storage/move' || route === '/storage/remove-old')) {
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS };   // same-origin panel: NO Access-Control-Allow-Origin
    const send = (code, obj) => { res.writeHead(code, H); res.end(JSON.stringify(obj)); };
    // N-3 (audit B, left as is): on an opted-in box a non-admin gets 401 here, where an unset box answers like a
    // missing path — that reveals only that the mode is on.
    if (!adminOK(req)) { send(401, { error: 'unauthorized' }); return; }
    const local = storageRequestIsLocal(req);
    if (route === '/storage') {
      if (req.method !== 'GET') { send(405, { error: 'method' }); return; }
      storageReport(false).then(r => send(200, { ...r, local, canChange: STORAGE_MODE === 'server' || local }),
        e => send(500, { error: String((e && e.message) || e) }));
      return;
    }
    if (req.method !== 'POST') { send(405, { error: 'method' }); return; }
    // owner §8a: on the Suite a move (or removing a copy) is started ONLY on the relay's own computer — never over the
    // tunnel, even with the admin token
    if (STORAGE_MODE === 'suite' && !local) { send(403, { error: 'local-only', message: 'Change this on the relay\'s own computer.' }); return; }
    let body = ''; req.on('data', c => { body += c; if (body.length > 4000) req.destroy(); });
    req.on('end', () => {
      let b; try { b = JSON.parse(body || '{}'); } catch { send(400, { error: 'bad request' }); return; }
      (async () => {
        const r = await storageReport(true);
        if (route === '/storage/move') {
          const drive = typeof b.drive === 'string' ? b.drive : '';
          const d = r.drives.find(x => x.mountpoint === drive);           // only a place THIS list offered — never a typed path
          if (!d) { send(400, { error: 'drive-not-offered' }); return; }
          if (r.refuse.length) { send(409, { error: 'refused', refuse: r.refuse }); return; }
          if (!d.eligible) { send(409, { error: 'refused', refuse: d.refuse }); return; }
          // owner §8b: a drive with no file permissions (exFAT/FAT), and any REMOVABLE drive (USB wear: it writes all
          // day and can fail without warning), needs the steward's explicit acknowledgement — the panel's one tick box
          // sends both; a request without it is refused here too, not only greyed in the page
          const acked = Array.isArray(b.acknowledge) ? b.acknowledge : [];
          const missing = ['no-permissions', 'removable'].filter(w => d.warn.includes(w) && !acked.includes(w));
          if (missing.length) { send(409, { error: 'refused', refuse: missing.map(w => w + '-not-acknowledged') }); return; }
          const pub = relayKeyPubOnDisk();
          if (!pub) { send(409, { error: 'refused', refuse: ['source-has-no-key'] }); return; }
          let events = null; try { events = store.count(); } catch {}
          storageWriteRequest(STORAGE_MOVE_REQUEST, { drive: d.mountpoint, target: d.target, from: DATA_DIR, relayPub: pub, events, sizeBytes: r.current.sizeBytes,
            sameDrive: d.sameDrive, warn: d.warn, mode: STORAGE_MODE, requestedAt: new Date().toISOString() });
          res.once('finish', () => setTimeout(storageStopForMove, 50));
          send(200, { ok: true, stopping: true, drive: d.mountpoint, target: d.target, sameDrive: d.sameDrive, warn: d.warn });
          return;
        }
        // remove-old: ONLY the recorded old copy or a recorded leftover, never the folder in use
        const path = typeof b.path === 'string' ? b.path : '';
        const kind = r.oldCopy && r.oldCopy.path === path ? 'old-copy' : (r.leftovers.find(l => l.path === path) ? 'leftover' : '');
        if (!kind) { send(400, { error: 'not-recorded' }); return; }
        // never the live folder, nor anything that holds it or is inside it, compared after resolving symlinks
        // (audit B L-4). The step-5/6 remover must re-check the same thing itself: it is the boundary, not this.
        let real = path; try { real = await realpathP(path); } catch {}
        const live = [DATA_DIR, r.current.realPath].filter(Boolean);
        if (live.some(l => [path, real].some(p => samePath(p, l) || storageInside(p, l) || storageInside(l, p)))) { send(409, { error: 'refused', refuse: ['current-folder'] }); return; }
        storageWriteRequest(STORAGE_REMOVE_REQUEST, { path, kind, relayPub: relayKeyPubOnDisk(), mode: STORAGE_MODE, requestedAt: new Date().toISOString() });
        send(200, { ok: true, requested: true, path, kind });
      })().catch(e => { try { send(500, { error: String((e && e.message) || e) }); } catch {} });
    });
    return;
  }
  // relay feature toggles (what this box serves besides the relay) — token-gated, same pattern as /config
  if (route === '/settings') {
    const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' };
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...CORS };
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...SEC_HEADERS, ...CORS }); res.end(); return; }
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    if (req.method === 'GET') { res.writeHead(200, H); res.end(JSON.stringify({ ok: true, settings: SETTINGS, origin: ORIGIN, packaged: PACKAGED, mediaUsed: _mediaBytesTotal, mediaEnv: { cap: MEDIA_CAP, churchCap: CHURCH_MEDIA_CAP } })); return; }
    if (req.method === 'POST') {
      let body = ''; req.on('data', c => { body += c; if (body.length > 1e4) req.destroy(); });
      req.on('end', () => {
        try {
          const s = JSON.parse(body || '{}');
          // THE UPDATE SOURCE is not a SETTINGS key: it lives in DATA_DIR/origin, the one file install.sh and
          // relay-update.sh already read, so the three writers can never disagree about where it is kept.
          // A bad value is refused whole — nothing else in the same request is applied either, so the
          // panel's "✓ saved" can only ever mean the address it shows is the one in use.
          if ('origin' in s) {
            const r = setOrigin(s.origin);
            if (r.error) { res.writeHead(400, H); res.end(JSON.stringify({ error: r.error })); return; }
          }
          if ('lanAccess' in s) {
            SETTINGS.lanAccess = !!s.lanAccess;
            // a marker file, because the Tauri launcher decides the bind address before the gateway exists
            try { const mk = join(DATA_DIR, 'lan-access'); if (SETTINGS.lanAccess) writeFileSync(mk, '1\n'); else rmSync(mk, { force: true }); } catch {}
          }
          if ('keepAwake' in s) {
            SETTINGS.keepAwake = !!s.keepAwake;
            // A marker file — same reason lanAccess is one: the Tauri Rust keep-awake controller reads it
            // DIRECTLY from the data dir (it runs in the shell process, not through this gateway's HTTP). The
            // sense is INVERTED on disk: the marker's PRESENCE means keep-awake is OFF, its ABSENCE means ON
            // (the default). So keepAwake=true removes the marker; keepAwake=false writes it.
            try { const mk = join(DATA_DIR, 'keep-awake-off'); if (SETTINGS.keepAwake) rmSync(mk, { force: true }); else writeFileSync(mk, '1\n'); } catch {}
          }
          let suiteMarkerError = '';
          if (s.suiteAttentionDone === true) suiteAttentionDone();
          if ('autoUpdate' in s || 'autoUpdateAt' in s) {
            // Coerce via the SAME helper loadSettings uses (one rule), then maintain the `suite-autoupdate`
            // marker the Rust app shell reads DIRECTLY from the data dir (it applies staged bundles, not this
            // gateway). Marker PRESENCE ⇒ enabled; its contents are "HH:MM\n" — the time the shell applies at.
            coerceSuiteAutoUpdate(s, SETTINGS);
            // [audit be258b42 LOW 2] A marker that cannot be written must not be reported as saved: the shell
            // would never install anything while the panel showed ON. Record OFF (the truth) and answer 500.
            try { const mk = join(DATA_DIR, 'suite-autoupdate'); if (SETTINGS.autoUpdate) writeFileSync(mk, (SETTINGS.autoUpdateAt || '03:00') + '\n'); else rmSync(mk, { force: true }); }
            catch (e) { suiteMarkerError = 'could not save the auto-update switch on this computer (' + ((e && e.code) || 'error') + ')'; SETTINGS.autoUpdate = suiteMarkerOn(); }
          }
          if ('serveApp' in s) SETTINGS.serveApp = !!s.serveApp;
          if ('serveModules' in s) SETTINGS.serveModules = !!s.serveModules;
          if ('serveAudio' in s) SETTINGS.serveAudio = !!s.serveAudio;
          if ('appUrl' in s) SETTINGS.appUrl = String(s.appUrl || '').slice(0, 200);
          if ('mediaCap' in s) SETTINGS.mediaCap = Math.max(0, parseInt(s.mediaCap, 10) || 0);
          if ('churchCap' in s) SETTINGS.churchCap = Math.max(0, parseInt(s.churchCap, 10) || 0);
          if ('inviteOnly' in s) SETTINGS.inviteOnly = !!s.inviteOnly;
          if ('offerHosting' in s) SETTINGS.offerHosting = !!s.offerHosting;
          if ('keepApkCurrent' in s) SETTINGS.keepApkCurrent = !!s.keepApkCurrent;
          if ('keepRelayCurrent' in s) SETTINGS.keepRelayCurrent = !!s.keepRelayCurrent;
          if ('showChurchNames' in s) SETTINGS.showChurchNames = !!s.showChurchNames;
          saveSettings();
          // push the new offer/access state to the directory now, so discovery reflects it without waiting for
          // the next go-public/boot (no-op unless this relay is public + has a claimed name).
          if ('offerHosting' in s || 'inviteOnly' in s) { try { reclaimRelayName(); } catch {} }
          // Turning the automatic refresh ON acts NOW rather than at the next 12-hour tick. An operator who
          // ticks the box because the panel just told them they are behind must not be left still behind.
          if ('keepApkCurrent' in s && SETTINGS.keepApkCurrent) { apkAutoRefresh('the operator turned it on', true).catch(() => {}); }
          if ('keepRelayCurrent' in s && SETTINGS.keepRelayCurrent) { relayAutoUpdate('the operator turned it on').catch(() => {}); }
          // Turning Suite auto-update ON acts NOW rather than at the next hourly tick, so a staged bundle can be
          // ready for tonight. Only a PACKAGED box does anything (suiteAutoUpdate re-checks internally too).
          if (PACKAGED && 'autoUpdate' in s && SETTINGS.autoUpdate) { suiteAutoUpdate('the operator turned it on', suiteAutoUpdateDefaults()).catch(() => {}); }
          if (suiteMarkerError) { res.writeHead(500, H); res.end(JSON.stringify({ error: suiteMarkerError, settings: SETTINGS })); return; }
          res.writeHead(200, H); res.end(JSON.stringify({ ok: true, settings: SETTINGS, origin: ORIGIN, packaged: PACKAGED }));
        } catch (e) { res.writeHead(400, H); res.end(JSON.stringify({ error: String((e && e.message) || 'bad request') })); }
      });
      return;
    }
    res.writeHead(405, H); res.end('{"error":"method"}'); return;
  }
  // Suite desktop-app update check: compare THIS build's sha (version.txt, stamped at build) against the latest
  // published suite-latest.json on GitHub Releases. Fetched server-side so the launcher avoids a cross-origin CORS
  // fetch. Returns updateAvailable + the download page; the app can't self-install (it's an installer), so this
  // just surfaces "a new version is out — download it".
  if (route === '/suite-update' && req.method === 'GET') {
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', ...SEC_HEADERS };
    (async () => {
      let latest = null;
      try { const r = await fetch('https://github.com/TrinityOneAdmin/TrinityOne/releases/latest/download/suite-latest.json', { cache: 'no-store', signal: AbortSignal.timeout(6000) }); if (r.ok) latest = await r.json(); } catch {}
      const cur = BUILD.sha, ls = (latest && latest.sha) || '';
      res.writeHead(200, H); res.end(JSON.stringify({ current: cur, currentShort: BUILD.short, latest: ls, latestShort: ls.slice(0, 7), updateAvailable: !!(ls && cur && ls !== cur), url: 'https://github.com/TrinityOneAdmin/TrinityOne/releases/latest' }));
    })();
    return;
  }
  // Open an external URL in the host's browser — for the desktop launcher's "Get update" (the webview can't do
  // it). Hardened against CSRF: it requires the ADMIN TOKEN (which forces a CORS preflight and which a random
  // cross-origin page can't obtain — /local-token is loopback-fenced), on top of loopback-only + no-proxy. The
  // URL is re-parsed and only its canonical href for https://github.com/… is opened (never the raw request
  // string), and openExternal uses no shell — so path/query metacharacters can't inject a command.
  if (route === '/open-external' && req.method === 'POST') {
    const ra = (req.socket && req.socket.remoteAddress) || '';
    const loopbackSock = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
    const proxied = req.headers['x-forwarded-for'] != null || req.headers['forwarded'] != null;
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS };
    let body = ''; req.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      if (!loopbackSock || proxied || !adminOK(req)) { res.writeHead(403, H); res.end('{"error":"local admin only"}'); return; }
      let u = ''; try { u = String(JSON.parse(body || '{}').url || ''); } catch {}
      let parsed = null; try { parsed = new URL(u); } catch {}
      if (!parsed || parsed.protocol !== 'https:' || parsed.host.toLowerCase() !== 'github.com') { res.writeHead(400, H); res.end('{"error":"only https://github.com links"}'); return; }
      const ok = openExternal(parsed.href);   // canonical, re-serialised — never the raw request string
      res.writeHead(ok ? 200 : 500, H); res.end(JSON.stringify({ ok }));
    });
    return;
  }
  // Open the OS sleep/power settings so the operator can stop this computer sleeping. A DEDICATED route rather
  // than widening /open-external: it takes NO url from the client (that route is pinned to github.com on
  // purpose). It picks the per-OS deep link itself and hands only that fixed string to openExternal. Gated
  // EXACTLY like /open-external — local socket, not proxied, admin token.
  if (route === '/open-sleep-settings' && req.method === 'POST') {
    const ra = (req.socket && req.socket.remoteAddress) || '';
    const loopbackSock = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
    const proxied = req.headers['x-forwarded-for'] != null || req.headers['forwarded'] != null;
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS };
    let body = ''; req.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      if (!loopbackSock || proxied || !adminOK(req)) { res.writeHead(403, H); res.end('{"error":"local admin only"}'); return; }
      const p = process.platform;
      // linux: there is no URL scheme xdg-open can use for the power panel, so launch the running desktop's
      // own settings binary directly (GNOME/KDE/XFCE/Cinnamon/MATE/LXQt). If none is installed, report
      // unsupported and let the UI show a text hint — but the button stays visible so a retry is possible.
      if (p === 'linux') {
        const ok = openLinuxPowerSettings();
        res.writeHead(200, H); res.end(JSON.stringify(ok ? { ok: true } : { ok: false, unsupported: true }));
        return;
      }
      // darwin: macOS 13+ Battery pane (older macs fall back to opening System Settings generally — acceptable).
      // win32: the Power & sleep settings page.
      const link = p === 'darwin' ? 'x-apple.systempreferences:com.apple.Battery-Settings.extension'
        : p === 'win32' ? 'ms-settings:powersleep'
        : '';
      if (!link) { res.writeHead(200, H); res.end(JSON.stringify({ ok: false, unsupported: true })); return; }
      const ok = openExternal(link);
      res.writeHead(ok ? 200 : 500, H); res.end(JSON.stringify({ ok }));
    });
    return;
  }
  // Full relay backup: stream the ENTIRE data dir (every church's events + media, plus this relay's identity
  // key + settings) as one gzipped tar. Admin-gated (token in header or ?token=). Uses the platform `tar`
  // (bundled on Win10+/macOS/Linux). A WAL checkpoint first so relay.sqlite is self-consistent in the archive.
  // Mint a one-time ticket for the backup download (auth via header, so the admin secret never rides in a URL).
  if (route === '/relay-backup-ticket' && req.method === 'POST') {
    if (!adminOK(req)) { res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"error":"unauthorized"}'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS });
    res.end(JSON.stringify({ ticket: mintBackupTicket() }));
    return;
  }
  if (route === '/relay-backup' && req.method === 'GET') {
    // Accept a one-time ?ticket= (the console's normal path) OR the admin token (header/?token=, for API use).
    const ticket = (() => { try { return new URL(req.url, 'http://x').searchParams.get('ticket') || ''; } catch { return ''; } })();
    if (!consumeBackupTicket(ticket) && !adminOK(req, true)) { res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"error":"unauthorized"}'); return; }
    try { store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {}
    const stamp = new Date().toISOString().slice(0, 10);
    const fname = 'trinityone-relay-backup-' + stamp + '.tgz';
    let child;
    try {
      child = spawn('tar', ['-czf', '-', '-C', DATA_DIR,
        '--exclude=./cloudflared.log', '--exclude=./.restore-pending', '--exclude=./.bundle-cache', '--exclude=./relay-launch.log',
        '--exclude=./rejected.log', '--exclude=./rejected.log.1', '--exclude=./.relay-lock',
        // requests to the launcher (storage step 3): a backup restored elsewhere must never carry a pending move/removal
        '--exclude=./.move-request', '--exclude=./.remove-old-request', '--exclude=./.move-request.tmp-[0-9]*', '--exclude=./.remove-old-request.tmp-[0-9]*',
        // the names the guard writes (tmp-<pid>); a tar glob cannot say digits-only, so this is the closest match
        '--exclude=./relay-key.json.tmp-[0-9]*', '--exclude=./.trinity-data-dir.tmp-[0-9]*', '.'],
        { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) { res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"error":"tar not available on this box"}'); return; }
    res.writeHead(200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="' + fname + '"', ...SEC_HEADERS });
    child.on('error', () => { try { res.destroy(); } catch {} });
    child.stdout.pipe(res);
    req.on('close', () => { try { child.kill(); } catch {} });
    return;
  }
  // Restore a full relay backup: stream the uploaded .tgz straight into .restore-pending/, then the operator
  // restarts and applyPendingRestore() (top of file) swaps it into place before the DB opens. Admin-gated.
  if (route === '/relay-restore' && req.method === 'POST') {
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS };
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    const staging = join(DATA_DIR, '.restore-pending');
    try { rmSync(staging, { recursive: true, force: true }); } catch {}
    try { mkdirSync(staging, { recursive: true }); } catch {}
    let child;
    try { child = spawn('tar', ['--no-same-owner', '--no-same-permissions', '-xzf', '-', '-C', staging], { stdio: ['pipe', 'ignore', 'ignore'] }); }
    catch (e) { res.writeHead(500, H); res.end('{"error":"tar not available on this box"}'); return; }
    child.on('error', () => { try { res.writeHead(500, H); } catch {} try { res.end('{"error":"extract failed"}'); } catch {} });
    child.on('exit', (code) => {
      // reject anything containing a symlink (arbitrary-write vector), and require a real relay backup shape
      if (code === 0 && stagingHasSymlink(staging)) { try { rmSync(staging, { recursive: true, force: true }); } catch {} res.writeHead(400, H); res.end('{"error":"backup contains a symlink — refused"}'); return; }
      const ok = code === 0 && (existsSync(join(staging, 'relay.sqlite')) || existsSync(join(staging, 'church.json')));
      if (!ok) { try { rmSync(staging, { recursive: true, force: true }); } catch {} res.writeHead(400, H); res.end('{"error":"not a valid relay backup file"}'); return; }
      res.writeHead(200, H); res.end('{"ok":true,"restart":true}');
    });
    req.pipe(child.stdin);
    req.on('error', () => { try { child.kill(); } catch {} });
    return;
  }
  // relay self-update: POST drops a flag in relay/ (the only path the sandboxed relay can write); a root
  // systemd path-unit watches it and runs scripts/relay-update.sh (pull bundle, swap code, restart).
  if (route === '/update') {
    const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' };
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...CORS };
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...SEC_HEADERS, ...CORS }); res.end(); return; }
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    let pending = false, pendingAgeS = 0;
    try { const st = statSync(UPDATE_FLAG); pending = true; pendingAgeS = Math.max(0, Math.floor((Date.now() - st.mtimeMs) / 1000)); } catch {}
    // H2/H7: the OUTCOME of the last update, written by relay-update.sh on every exit path. Without this
    // the dashboard could only report success if the browser was watching at the right instant, and a
    // failure was invisible outside a terminal. A flag older than ~5 minutes means nothing consumed it —
    // i.e. the root update watcher isn't installed on this box — which looked identical to "still going".
    let last = null; try { last = JSON.parse(readFileSync(join(DATA_DIR, 'update-status.json'), 'utf8')); } catch {}
    const stalled = pending && pendingAgeS > 300;
    if (req.method === 'GET') {
      // Check the update source SERVER-SIDE (this box → origin), not in the operator's browser. The browser
      // often can't reach the release host's ts.net funnel (Tailscale MagicDNS hijacks the name to a private
      // address, or the network blocks ts.net), even though this server can. Best-effort, short timeout.
      (async () => {
        const latest = await checkLatest({ fresh: true });
        // `releaseHost` and `packaged` let the panel tell three no-button states apart that it used to
        // render as one false sentence ("This is the release source"): the release host itself, a Suite
        // payload (updates with the Suite), and a box that was simply never told where to get things from.
        // `codeSource` is the file as written (blank when the origin doubles as it), so the panel can say
        // where the software comes from when that is not where the installers do.
        // SUITE AUTO-UPDATE STATUS (P3) — for the P4 control-panel card. Reports the live toggle, the staged
        // bundle (if any) this box has downloaded + verified, and the last apply outcome the shell recorded in
        // DATA_DIR/suite/state.json. Read-only surface; the notify-only banner (/suite-update) is untouched.
        let suite = null;
        try { suite = suiteUpdateStatus(); } catch {}
        res.writeHead(200, H); res.end(JSON.stringify({ ok: true, version: BUILD.sha, versionShort: BUILD.short, builtAt: BUILD.date, relayVersion: BUILD.relayVersion || null, origin: ORIGIN, codeSource: codeSource(), releaseHost: existsSync(RELEASE_KEY), packaged: PACKAGED, pending, stalled, last, latest, suite }));
      })();
      return;
    }
    if (req.method === 'POST') {
      if (PACKAGED) { res.writeHead(400, H); res.end('{"error":"this relay is part of the TrinityOne Suite — its software updates when you install a newer Suite"}'); return; }
      if (!codeSource() && !ORIGIN) { res.writeHead(400, H); res.end('{"error":"this box was never told where to get things from — set an update source in the control panel"}'); return; }
      try { writeFileSync(UPDATE_FLAG, JSON.stringify({ at: Date.now() }) + '\n'); res.writeHead(200, H); res.end(JSON.stringify({ ok: true, queued: true })); }
      catch (e) { res.writeHead(500, H); res.end(JSON.stringify({ error: 'could not queue the update: ' + String((e && e.message) || e) })); }
      return;
    }
    res.writeHead(405, H); res.end('{"error":"method"}'); return;
  }
  // Deploy the latest APKs without SSH: pull trinityone[-steward|-finance].apk from the update ORIGIN into
  // relay/apks/ (the one dir the sandboxed relay can write). The static handler serves /…apk from there.
  if (route === '/relay-app/fetch-apk') {
    const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' };
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...CORS };
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...SEC_HEADERS, ...CORS }); res.end(); return; }
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    if (req.method !== 'POST') { res.writeHead(405, H); res.end('{"error":"method"}'); return; }
    if (!ORIGIN) { res.writeHead(400, H); res.end('{"error":"this box was never told where to get things from — set an update source in the control panel"}'); return; }
    // The download itself lives in fetchApksFromOrigin() so that this button and the automatic refresh do
    // the SAME thing — including writing the provenance stamp that everything downstream reads.
    (async () => {
      const out = await fetchApksFromOrigin();
      const files = out.files || {};
      const anyOk = Object.values(files).some(x => x.ok);
      res.writeHead(anyOk ? 200 : 502, H); res.end(JSON.stringify(out));
    })();
    return;
  }
  // WHAT THIS BOX IS HANDING OUT, AND WHETHER IT HAS GONE STALE.
  // This is the endpoint the whole feature turns on. A fetched APK does not age visibly: relay-update.sh
  // excludes relay/, so the code moves on and the installer does not, and a church distributing from its own
  // box puts a weeks-old build on real phones without one word of warning anywhere. Answering "which build
  // do I hand out, and has the source moved past it?" is the difference between a feature and a liability.
  // Admin-gated: this is the OPERATOR's question, and it makes an outbound request to the update source.
  // The member's page (/install) answers the weaker, local question and needs no token.
  if (route === '/relay-app/apk-status') {
    const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' };
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...CORS };
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...SEC_HEADERS, ...CORS }); res.end(); return; }
    if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
    if (req.method !== 'GET') { res.writeHead(405, H); res.end('{"error":"method"}'); return; }
    (async () => {
      const facts = await originApkFacts();
      const files = heldApks()
        .filter((h) => !APK_OPTIONAL.has(h.name) || h.present || facts.sizes[h.name])   // not held, not offered: not a row
        .map((h) => ({ ...h, title: APK_TITLES[h.name] || h.name, originBytes: facts.sizes[h.name] || 0, ...apkVerdict(h, facts) }));
      res.writeHead(200, H); res.end(JSON.stringify({
        ok: true, origin: ORIGIN, originReachable: facts.reachable, latest: facts.latest,
        keepCurrent: SETTINGS.keepApkCurrent === true,
        shareUrl: (installBase(req) || '') + '/install',
        behind: files.some((f) => f.state === 'behind' || f.state === 'missing'),
        holding: files.filter((f) => f.present).length,
        files,
      }));
    })();
    return;
  }
  // marketing email capture: POST is public (opt-in signup, honeypot + per-IP rate limit); GET is the
  // admin export (token-gated). The list is a plain opt-in marketing list, stored in relay/subscribers.json.
  if (route === '/subscribe') {
    const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' };
    const H = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...CORS };
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...SEC_HEADERS, ...CORS }); res.end(); return; }
    if (req.method === 'GET') {   // admin export
      if (!adminOK(req)) { res.writeHead(401, H); res.end('{"error":"unauthorized"}'); return; }
      res.writeHead(200, H); res.end(JSON.stringify({ count: subscribers.length, subscribers })); return;
    }
    if (req.method === 'POST') {  // public opt-in signup
      const ip = String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim();
      const now = Date.now();
      const recent = (SUB_RL.get(ip) || []).filter(t => now - t < 3600000);
      if (recent.length >= 5) { res.writeHead(429, H); res.end('{"error":"too many requests — try again later"}'); return; }
      let body = ''; req.on('data', c => { body += c; if (body.length > 1e4) req.destroy(); });
      req.on('end', () => {
        let email = '', hp = '', src = '';
        try { const j = JSON.parse(body || '{}'); email = String(j.email || '').trim().toLowerCase(); hp = String(j.website || '').trim(); src = String(j.src || '').slice(0, 24); } catch {}
        recent.push(now); SUB_RL.set(ip, recent);
        if (hp) { res.writeHead(200, H); res.end('{"ok":true}'); return; }   // honeypot tripped: feign success, store nothing
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) { res.writeHead(400, H); res.end('{"error":"that doesn\'t look like a valid email"}'); return; }
        if (!subSeen.has(email)) {
          subSeen.add(email);
          subscribers.push({ email, at: now, src });
          try { const tmp = SUBS_FILE + '.tmp'; writeFileSync(tmp, JSON.stringify(subscribers)); renameSync(tmp, SUBS_FILE); } catch {}
        }
        res.writeHead(200, H); res.end('{"ok":true,"subscribed":true}');
      });
      return;
    }
    res.writeHead(405, H); res.end('{"error":"method"}'); return;
  }
  // LINK PREVIEW — fetch og:title / og:description / og:image for a URL the member-app shows in chat.
  // SSRF: assertPublicUrl rejects private IPs after DNS resolution. Response is JSON, cached 10 min.
  if (route === '/link-preview' && req.method === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const raw = q.get('url');
    if (!raw) { res.writeHead(400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"error":"missing url"}'); return; }
    const cacheKey = 'lp:' + raw;
    const cached = feedCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 600000) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(cached.data)); return;
    }
    // CACHE MISS: the next step is an outbound fetch, so THIS is what is rate-limited (a cached preview costs nothing and is free).
    // Global cap first (the real bound); then a per-peer cap for a NON-loopback peer only (all funnel users are 127.0.0.1).
    {
      const lpNow = Date.now(), lpRa = lpClientKey(req);
      const lpLoop = lpRa === '127.0.0.1' || lpRa === '::1' || lpRa === '::ffff:127.0.0.1';
      if (!linkPreviewRateOk('*', lpNow, LP_GLOBAL_MAX) || (!lpLoop && !linkPreviewRateOk('ra:' + lpRa, lpNow))) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '60' }); res.end('{"error":"too many requests - try again shortly"}'); return;
      }
    }
    (async () => {
      try {
        await assertPublicUrl(raw);
        const html = await fetchText(raw);
        const og = _parseOg(html, raw);
        if (og.image) try { await assertPublicUrl(og.image); } catch { og.image = ''; }
        feedCache.set(cacheKey, { ts: Date.now(), data: og });
        if (feedCache.size > 500) boundCache(feedCache);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify(og));
      } catch (e) {
        const err = { error: 'fetch_failed', url: raw };
        feedCache.set(cacheKey, { ts: Date.now(), data: err });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify(err));
      }
    })();
    return;
  }
  // audio (podcast) feed proxy
  // FEDERATION Phase 5 Tier 2 — self-hosted media blobs (Blossom-style, content-addressed).
  // CORS preflight: uploads mirror to a BACKUP host (different origin) and members fetch from it, so the
  // Authorization header requires an OPTIONS preflight that permits cross-origin PUT/GET.
  if ((route === '/blob' || route.startsWith('/blob/')) && req.method === 'OPTIONS') {
    const h = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, HEAD, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400', 'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges' };
    if (req.headers['access-control-request-private-network']) h['Access-Control-Allow-Private-Network'] = 'true';   // permit a backup host on a more-private network (PNA)
    res.writeHead(204, h); res.end(); return;
  }
  // Upload: PUT /blob (church/steward-signed kind-24242). Download: GET /blob/<sha256> (member-gated NIP-98).
  if (route === '/blob' && (req.method === 'PUT' || req.method === 'POST')) {
    const H = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (MEDIA_OFF) { res.writeHead(403, H); res.end('{"error":"this relay hosts no media (relay-only)"}'); return; }   // operator disabled media
    const who = _blobUploader(req);
    if (!who) { res.writeHead(401, H); res.end('{"error":"unauthorized: sign a kind-24242 upload auth with the church (or steward) key"}'); return; }
    // Media-hosting policy: on a shared/community relay, a church provisioned for conversations/text but NOT granted
    // media hosting can't upload sermons — reject audio/video up front, and (below) any blob past the small-asset
    // size backstop. Off unless mediaRequiresHost(); a granted (self-hosting) church and a private relay are unaffected.
    const guestMedia = mediaRequiresHost() && !MEDIA_HOSTS.has(who.church);
    const NEEDS_OWN_RELAY = 'To host sermons, connect your church\'s own relay — this community relay keeps your conversations and text resources free, but audio and video need your own relay.';
    { const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (guestMedia && (ct.startsWith('audio/') || ct.startsWith('video/'))) { res.writeHead(403, H); res.end(JSON.stringify({ error: NEEDS_OWN_RELAY })); return; } }
    // Stream the body to a temp file, hashing as it flows — the whole blob (and its base64 for native uploads)
    // never sits in RAM. Native clients send base64 text (CapacitorHttp mangles a raw binary body) → decode in a
    // streaming transform. MAX_BLOB is enforced mid-stream; the storage caps + content-addressed dedup at the end.
    const isB64 = !!req.headers['x-blob-b64'];
    const tmp = join(BLOB_DIR, '.up-' + randomBytes(12).toString('hex') + '.tmp');
    const hash = createHash('sha256'); let size = 0, done = false;
    const out = createWriteStream(tmp);
    const src = isB64 ? req.pipe(new B64Decode()) : req;
    const cleanup = () => { try { unlinkSync(tmp); } catch {} };
    const fail = (code, msg) => { if (done) return; done = true; try { req.destroy(); } catch {} try { if (src !== req) src.destroy(); } catch {} try { out.destroy(); } catch {} cleanup(); try { res.writeHead(code, H); res.end(JSON.stringify({ error: msg })); } catch {} };
    src.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BLOB) { fail(413, 'blob too large'); return; }
      if (guestMedia && size > GUEST_ASSET_MAX) { fail(403, NEEDS_OWN_RELAY); return; }   // guest church: allow a tiny asset, block anything sermon-sized (even if mislabeled)
      hash.update(chunk);
      if (!out.write(chunk)) { src.pause(); out.once('drain', () => { if (!done) src.resume(); }); }
    });
    src.on('error', () => fail(400, 'read'));
    out.on('error', () => fail(500, 'store failed'));
    // client aborts mid-upload (routine over a thin mobile pipe) emit neither 'end' nor 'error' — without this the
    // .up-*.tmp file is orphaned forever (the boot scan + cap accounting ignore non-sha filenames). 'close' fires on
    // BOTH normal completion and abort, so gate on req.complete (true only when the whole body was received) to
    // avoid nuking the temp on a healthy upload whose disk-flush hasn't finished yet.
    req.on('close', () => { if (!done && !req.complete) fail(499, 'aborted'); });
    src.on('end', () => { if (!done) out.end(); });
    out.on('finish', () => {
      if (done) return; done = true;
      if (!size) { cleanup(); res.writeHead(400, H); res.end('{"error":"empty"}'); return; }
      const sha = hash.digest('hex');
      if (who.want && who.want !== sha) { cleanup(); res.writeHead(400, H); res.end('{"error":"hash mismatch (x tag != blob sha256)"}'); return; }
      const finalPath = join(BLOB_DIR, sha);
      const isNew = !existsSync(finalPath);   // content-addressed: a re-upload of an existing blob adds no new bytes
      if (isNew) {
        const _mc = effMediaCap(), _cc = effChurchCap();
        if (_mc && _mediaBytesTotal + size > _mc) { cleanup(); res.writeHead(507, H); res.end('{"error":"this relay\'s media storage is full"}'); return; }
        if (_cc && (_mediaBytesByChurch.get(who.church) || 0) + size > _cc) { cleanup(); res.writeHead(507, H); res.end('{"error":"your church has reached its media storage limit on this relay"}'); return; }
      } else if (!_blobOwners(sha).has(who.church)) {   // becoming a co-owner bills this church the full size (_billBlob), so its cap applies
        const _cc = effChurchCap();
        if (_cc && (_mediaBytesByChurch.get(who.church) || 0) + size > _cc) { cleanup(); res.writeHead(507, H); res.end('{"error":"your church has reached its media storage limit on this relay"}'); return; }
      }
      try {
        if (isNew || !_blobOwner(sha)) writeFileSync(join(BLOB_DIR, sha + '.church'), who.church);   // S4: owner sidecar BEFORE the blob is reachable. Set it on first store OR to backfill a missing one — but do NOT flip ownership when another church dedup-re-uploads an identical blob.
        try { unlinkSync(join(BLOB_DIR, sha + '.deleted')); } catch {}   // R-2: a re-upload lifts the tombstone, or a partner relay would refuse to re-pull it
        _clearDeleted(sha, who.church);   // …and this church's own deletion marker
        _addBlobOwner(sha, who.church, Date.now());   // R-4 + times: this church holds it AS OF NOW, which beats any older deletion on any relay
        if (isNew) renameSync(tmp, finalPath); else cleanup();        // dedup: identical blob already stored → drop the temp
        const ct = req.headers['content-type'] || ''; if (ct && ct.indexOf('text/plain') !== 0) { try { writeFileSync(join(BLOB_DIR, sha + '.type'), ct); } catch {} }
      } catch (e) { cleanup(); res.writeHead(500, H); res.end('{"error":"store failed"}'); return; }
      if (isNew) _mediaBytesTotal += size;   // the relay-wide count is disk bytes: a dedup adds none
      _billBlob(who.church, sha, size);      // the church's count is what it owns: a co-owner is billed + listed too
      res.writeHead(201, H); res.end(JSON.stringify({ sha256: sha, size, url: '/blob/' + sha, type: req.headers['content-type'] || 'application/octet-stream' }));
    });
    return;
  }
  // Blob DELETE (Blossom): free the stored file so "Remove sermon" actually reclaims disk + cap. Auth = a fresh
  // kind-24242 t=delete signed by the owning church (or a steward), bound to this sha via the x tag.
  if (route.startsWith('/blob/') && req.method === 'DELETE') {
    const H = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    const sha = route.slice('/blob/'.length).toLowerCase();
    if (!_blobRe.test(sha)) { res.writeHead(400, H); res.end('{"error":"bad hash"}'); return; }
    const who = _blobUploader(req, 'delete');
    if (!who) { res.writeHead(401, H); res.end('{"error":"unauthorized: sign a kind-24242 t=delete auth (x=sha) with the church or steward key"}'); return; }
    if (who.want && who.want !== sha) { res.writeHead(400, H); res.end('{"error":"auth x tag does not match the blob"}'); return; }
    // R-4: multi-owner reference counting. Only remove THIS church from the owners set;
    // unlink the file only when no church still references it.
    const owners = _blobOwners(sha);
    if (owners.size && !owners.has(who.church)) { res.writeHead(403, H); res.end('{"error":"not your church\'s media"}'); return; }
    const file = join(BLOB_DIR, sha);
    // ── R-2 AND R-4 BOTH CHANGED THIS BLOCK. Merged 2026-09-30; resolved by hand, not by git. ──────────
    // R-2 (840d164) wrote a `.deleted` tombstone here so a partner relay would not re-pull a recording the
    // church had removed. R-4 (b9dc9c5) made blobs reference-counted, so a delete removes only the calling
    // church from the owner set and unlinks the file only when the last owner goes. Taking either side alone
    // was wrong: R-4 dropped the tombstone (deleted sermons come back on the next sync), and R-2's line
    // reads `owner`, a variable R-4 replaced with the `owners` Set — so it would have thrown
    // ReferenceError on EVERY blob delete. git could not see either problem.
    //
    // THE DELETING CHURCH IS ALWAYS RECORDED, per church (see _markDeleted), whether or not another church still
    // owns the file: its partner relays must release ITS copy. Each relay's sync pull skips a sha only for the
    // church that deleted it, so a co-owner's media keeps syncing. The old per-FILE marker is still written when
    // the last owner goes. (This replaces a note here that called the per-church marker future work.)
    const { remaining } = _releaseBlob(sha, who.church);
    _markDeleted(sha, who.church);
    if (!remaining) { try { writeFileSync(file + '.deleted', who.church); } catch {} }   // R-2: last owner gone — the legacy per-file marker
    res.writeHead(200, H); res.end(JSON.stringify({ deleted: true, sha256: sha }));
    return;
  }
  if (route.startsWith('/blob/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const sha = route.slice('/blob/'.length).toLowerCase();
    if (!_blobRe.test(sha)) { res.writeHead(400, { 'Access-Control-Allow-Origin': '*' }); res.end('bad hash'); return; }
    const file = join(BLOB_DIR, sha); let st; try { st = statSync(file); } catch { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end('not found'); return; }
    const host = (req.headers.host || '').split(',')[0].trim();
    // R-4: check membership against ALL owning churches, not just the primary. A blob shared by two
    // churches must be playable by members of either.
    const _owners = _blobOwners(sha);
    if (!_owners.size || ![..._owners].some(oc => _blobMember(req, oc, host, route))) { res.writeHead(401, { 'Access-Control-Allow-Origin': '*', 'WWW-Authenticate': 'Nostr' }); res.end('members only'); return; }
    let ct = 'application/octet-stream'; try { ct = readFileSync(join(BLOB_DIR, sha + '.type'), 'utf8').trim() || ct; } catch {}
    const base = { 'Content-Type': ct, 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ...SEC_HEADERS };   // SECURITY: no-store so the browser's HTTP disk cache does not keep sermon media for a year after the sermon is deleted, the member is blocked, or the app is locked. The old value (private, max-age=31536000, immutable) was content-addressed, but on a seized device any cached media is readable without auth. The SW cache is separately gated (a34a5bd).
    if (/[?&]b64/.test(req.url || '')) {   // native download: CapacitorHttp mangles a binary response body → serve base64 text, the client decodes
      if (req.method === 'HEAD') { res.writeHead(200, { ...base, 'Content-Type': 'text/plain; charset=ascii', 'X-Blob-B64': '1' }); res.end(); return; }
      // stream the file through a base64 encoder (bounded memory) instead of readFileSync().toString('base64')
      res.writeHead(200, { ...base, 'Content-Type': 'text/plain; charset=ascii', 'Content-Length': Math.ceil(st.size / 3) * 4, 'X-Blob-B64': '1' });
      const rs = createReadStream(file); rs.on('error', () => { try { res.destroy(); } catch {} }); rs.pipe(new B64Encode()).pipe(res);
      return;
    }
    const range = req.headers['range'] && /bytes=(\d*)-(\d*)/.exec(req.headers['range']);   // seek support for audio/video
    if (range) {
      let start, end;
      if (range[1] === '' && range[2] !== '') { const n = parseInt(range[2], 10); start = Math.max(0, st.size - n); end = st.size - 1; }   // suffix range `bytes=-N` = the LAST N bytes (mp4 moov-atom probe) — was wrongly served as 0..N
      else { start = range[1] ? parseInt(range[1], 10) : 0; end = range[2] ? parseInt(range[2], 10) : st.size - 1; }
      if (start > end || end >= st.size || start < 0) { res.writeHead(416, base); res.end(); return; }
      res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') { res.end(); return; }
      createReadStream(file, { start, end }).pipe(res); return;
    }
    res.writeHead(200, { ...base, 'Content-Length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file).pipe(res); return;
  }
  if (route === '/audiofeed') {
    if (!SETTINGS.serveAudio) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end('{"error":"audio off"}'); return; }
    let u = ''; try { u = new URL(req.url, 'http://x').searchParams.get('url') || ''; } catch {}
    const json = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=600' }); res.end(JSON.stringify(obj)); };
    if (!u) { res.writeHead(400, { 'Access-Control-Allow-Origin': '*' }); res.end('{"error":"no url"}'); return; }
    getAudioFeed(u).then(json).catch(e => json({ channel: { url: u, platform: 'podcast' }, episodes: [], error: String((e && e.message) || e) }));
    return;
  }
  // video feed proxy
  if (route === '/feed') {
    if (!SETTINGS.serveAudio) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end('{"error":"media off"}'); return; }
    let u = ''; try { u = new URL(req.url, 'http://x').searchParams.get('url') || ''; } catch {}
    const json = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=600' }); res.end(JSON.stringify(obj)); };
    if (!u) { res.writeHead(400, { 'Access-Control-Allow-Origin': '*' }); res.end('{"error":"no url"}'); return; }
    getFeed(u).then(json).catch(e => json({ channel: { url: u, platform: 'link' }, videos: [], error: String((e && e.message) || e) }));
    return;
  }
  // audio-bible chunk proxy: range-fetch a slice of a WHITELISTED public-domain WEB audio zip so the
  // member app can pull a single chapter (CORS-free) and inflate it. Whitelist = SSRF guard; len-capped.
  if (route === '/audiozip') {
    const H = { 'Access-Control-Allow-Origin': '*' };
    if (!SETTINGS.serveAudio) { res.writeHead(404, H); res.end('audio is not served from this relay'); return; }
    const SRC = { nt: 'https://www.audiotreasure.com/content/WEBD_AT/zipfiles/WEB_NT_Audio.zip', ot: 'https://www.audiotreasure.com/content/WEBD_AT/zipfiles/WEB_OT_Audio.zip' };
    let q; try { q = new URL(req.url, 'http://x').searchParams; } catch { q = null; }
    const t = q && q.get('t'); const start = q && parseInt(q.get('start'), 10); const len = q && parseInt(q.get('len'), 10);
    if (!q || !SRC[t] || !Number.isFinite(start) || start < 0 || !Number.isFinite(len) || len <= 0 || len > 30 * 1024 * 1024) { res.writeHead(400, H); res.end('bad request'); return; }
    if (azRateLimited(clientIp(req))) { res.writeHead(429, { ...H, 'Retry-After': '60' }); res.end('rate limited'); return; }   // L1
    if (azInFlight >= AZ_MAX_CONCURRENT) { res.writeHead(503, { ...H, 'Retry-After': '5' }); res.end('busy — try again shortly'); return; }   // L1
    azInFlight++;
    fetch(SRC[t], { headers: { Range: 'bytes=' + start + '-' + (start + len - 1) } })
      .then(async up => {
        if (up.status !== 206 && up.status !== 200) { res.writeHead(502, H); res.end('upstream ' + up.status); return; }
        const buf = Buffer.from(await up.arrayBuffer());
        res.writeHead(200, { ...H, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000', 'Content-Length': buf.length });
        res.end(buf);
      }).catch(() => { try { res.writeHead(502, H); res.end('upstream error'); } catch {} })
      .finally(() => { azInFlight--; });   // L1: always release the slot
    return;
  }
  // web-push: hand out the VAPID public key + accept member push subscriptions
  if (route === '/push/vapid') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify({ publicKey: VAPID.publicKey })); return; }
  if (route === '/push/subscribe') {
    if (req.method !== 'POST') { res.writeHead(405).end('method'); return; }
    let body = ''; req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => {
      try {
        const { sub, auth, prefs } = JSON.parse(body);
        const j401 = (m) => { res.writeHead(401, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' }); res.end(m); };
        if (!sub || !sub.endpoint) { res.writeHead(400).end('bad'); return; }
        // require a NIP-98-style proof the subscriber controls the pubkey, bound to THIS endpoint, fresh —
        // so nobody can register their endpoint under another member's key (notification hijack).
        if (!auth || typeof auth !== 'object' || !verifyEvent(auth)) return j401('unauthorized');
        const u = (auth.tags.find(t => t[0] === 'u') || [])[1];
        if (u !== sub.endpoint) return j401('endpoint mismatch');
        if (Math.abs(Math.floor(Date.now() / 1000) - (auth.created_at || 0)) > 300) return j401('stale proof');
        const pubkey = auth.pubkey;
        if (!/^[0-9a-f]{64}$/i.test(pubkey)) { res.writeHead(400).end('bad'); return; }
        const list = pushSubs[pubkey] = pushSubs[pubkey] || [];
        if (!list.some(s => s.endpoint === sub.endpoint)) { list.push(sub); saveSubs(); }
        if (prefs && typeof prefs === 'object') { pushPrefs[pubkey] = { dm: prefs.dm !== false, announce: prefs.announce !== false, serving: prefs.serving !== false }; savePrefs(); }
        res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); res.end('ok');
      } catch { res.writeHead(400).end('bad'); }
    });
    return;
  }
  if (route === '/push/unsubscribe') {
    if (req.method !== 'POST') { res.writeHead(405).end('method'); return; }
    let body = ''; req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => {
      try {
        const { endpoint, auth } = JSON.parse(body);
        const j401 = (m) => { res.writeHead(401, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' }); res.end(m); };
        if (!endpoint) { res.writeHead(400).end('bad'); return; }
        // same NIP-98 proof (bound to the endpoint) so only the owner can drop their own subscription
        if (!auth || typeof auth !== 'object' || !verifyEvent(auth)) return j401('unauthorized');
        const u = (auth.tags.find(t => t[0] === 'u') || [])[1];
        if (u !== endpoint) return j401('endpoint mismatch');
        if (Math.abs(Math.floor(Date.now() / 1000) - (auth.created_at || 0)) > 300) return j401('stale proof');
        const pubkey = auth.pubkey;
        if (pushSubs[pubkey]) { pushSubs[pubkey] = pushSubs[pubkey].filter(s => s.endpoint !== endpoint); if (!pushSubs[pubkey].length) delete pushSubs[pubkey]; saveSubs(); }
        res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); res.end('ok');
      } catch { res.writeHead(400).end('bad'); }
    });
    return;
  }
  // Digital Asset Links — proves to Android that this domain and the TrinityOne app belong to the same owner,
  // which is what lets a /join invite open IN THE APP instead of the browser. Without it, a member who installs
  // the APK from an invite link loses the invite context entirely and has to type the church name by hand
  // (AUDIT-2026-07-24, the #1 onboarding drop-off after the sideload prompt itself).
  //
  // NOTE (corrected 2026-07-25): this does NOT give a self-hosting church the in-app path. AndroidManifest.xml
  // hard-codes android:host="app.trinityone.church", so Android only ever fetches assetlinks from that one host
  // and this file is inert on any other domain — a self-hosted church's /join link always opens the browser.
  // Serving it from code still beats a static file (no deploy step, no cache), but the earlier claim here was
  // wrong and would have had an operator expecting a feature that cannot work. Making it work needs a second
  // intent-filter per church domain, which the manifest cannot know at build time.
  // The fingerprint is the release signing key's SHA-256; it is PUBLIC by design — a checksum of a certificate
  // every installer already holds. Verification failure is graceful: the link opens the browser.
  if (route === '/.well-known/assetlinks.json') {
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' });
    res.end(JSON.stringify([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: 'com.trinityone.app', sha256_cert_fingerprints: [ANDROID_CERT_SHA256] },
    }], null, 2));
    return;
  }
  // NIP-05: serve verified `name@thisrelay` handles for this relay's people (the church + its members),
  // resolved from their kind-0 profiles. First-come on a slug; the church outranks members. So a member
  // gets a real verified handle for free — no third-party domain.
  if (route === '/.well-known/nostr.json') {
    // SECURITY-AUDIT-2026-06-24 L7: scoped lookups only. The old fallback (no ?name= → return the
    // full {names, relays} map of every kind-0 profile) leaked every member's pubkey + name slug +
    // church affiliation cross-origin. The NIP-05 spec only requires the scoped form.
    let qName = ''; try { qName = (new URL(req.url, 'http://x').searchParams.get('name') || '').toLowerCase().trim(); } catch {}
    const H = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (!qName) { res.writeHead(200, H); res.end(JSON.stringify({ names: {} })); return; }
    const host = (req.headers.host || '').split(',')[0].trim();
    const relayUrl = host ? 'wss://' + host + '/relay' : '';
    const slug = (s) => String(s || '').toLowerCase().trim().replace(/[^a-z0-9._-]+/g, '').slice(0, 30);
    // Resolve only the one requested slug. Churches outrank members on a contested slug; earliest
    // profile wins among the same tier. Same precedence as before, just no bulk dump.
    // Resolve from a cached slug->pubkey map (rebuilt ≤ every 30s). Same precedence as before — church profiles
    // outrank members, earliest wins among a tier — but the expensive kind-0 scan+parse now runs at most twice a
    // minute regardless of request rate, so this endpoint can't be used as an unauthenticated CPU amplifier (M5).
    if (!_nip05Map.map || Date.now() - _nip05Map.ts > 30000) {
      const k0 = store.query({ kinds: [0], limit: 1000000 }).sort((a, b) => (CHURCH_PUBS.has(b.pubkey) - CHURCH_PUBS.has(a.pubkey)) || ((a.created_at || 0) - (b.created_at || 0)));
      const map = new Map();
      for (const e of k0) {
        // ⚠ NO BAN CHECK HERE, deliberately, and it is a REMOVAL rather than a rescoping. This read
        // `if (BLOCKED.has(e.pubkey)) continue;` — the merged list — one line above a filter that keeps
        // CHURCHES ONLY. So the only entries it could ever suppress were CHURCH keys, and blocklists hold
        // member keys: on its own terms it was dead. What it was NOT was harmless, because nothing stops a
        // church writing another church's key into its own blocklist, and that would have taken the second
        // church's public handle off this endpoint for everyone on the box. A church's handle is meant to be
        // public — that is the whole point of the CHURCHES ONLY rule below — and no other church has any
        // authority over it. There is no per-church question to ask here: the entry IS the church.
        // Part of the ban-scoping pass, 2026-09-15.
        // CHURCHES ONLY. Resolving a MEMBER's name turned this into a guess-a-name oracle: ask for "maria" and
        // get her identity back, from anywhere, unauthenticated. The bulk dump was closed in 2026-06-24 (L7);
        // the scoped form is the same leak one name at a time, and it is exactly what a congregation that must
        // not be enumerable cannot afford. A church WANTS a public handle — that is the point of a church —
        // so churches still resolve. AUDIT-2026-07-27.
        if (!CHURCH_PUBS.has(e.pubkey)) continue;
        let meta = {}; try { meta = JSON.parse(e.content); } catch {}
        const local = (meta.nip05 && String(meta.nip05).includes('@')) ? slug(String(meta.nip05).split('@')[0]) : slug(meta.name);
        if (local && !map.has(local)) map.set(local, e.pubkey);
      }
      _nip05Map = { ts: Date.now(), map };
    }
    const pub = _nip05Map.map.get(qName);
    if (pub) { res.writeHead(200, H); res.end(JSON.stringify({ names: { [qName]: pub }, relays: relayUrl ? { [pub]: [relayUrl] } : {} })); return; }
    res.writeHead(200, H); res.end(JSON.stringify({ names: {} })); return;
  }
  let p; try { p = decodeURIComponent(route); } catch { res.writeHead(400).end('bad request'); return; }
  if (p === '/' || p.endsWith('/')) {
    // Flagship host split: the bare apex (MARKETING_HOST, default trinityone.church) serves the MARKETING
    // site at its root; the app subdomain (app.trinityone.church) — and every other host (*.ts.net,
    // localhost, the control dashboard) — serves the web APP. Other self-hosting churches are unaffected:
    // their Host never equals the marketing apex, so they always get index.html.
    const host = (req.headers.host || '').split(':')[0].toLowerCase();
    const marketingHost = (process.env.MARKETING_HOST || 'trinityone.church').toLowerCase();
    p += (p === '/' && host === marketingHost) ? 'welcome.html' : 'index.html';
  }
  // APKs deployed via the dashboard "Fetch latest APK" button live under relay/apks/ (writable, survives
  // self-updates). Serve from there if present; a root-level copy (manual scp) still works as a fallback.
  if (/^\/(trinityone|trinityone-steward|trinityone-finance)\.apk$/.test(p)) {
    const relApk = join(DATA_DIR,'apks', p.slice(1));
    let st2 = null; try { st2 = statSync(relApk); } catch {}
    if (st2 && st2.isFile()) {
      // THE NAME MUST DESCRIBE THE BYTES BEING SENT, and until 2026-09-09 it did not. It was read from the
      // ROOT apk-latest.json, which describes the build this relay's CODE was released alongside; the file
      // in relay/apks/ is whatever was last fetched, and relay-update.sh's --exclude='relay/*' guarantees
      // the two drift. A box handing out 206 was labelling every download with whatever version its code
      // shipped beside. So: the stamp recorded next to the file when it was fetched, and only then the old
      // fallback (still right for a root-level copy put there by hand, where there is no stamp).
      let ver = '';
      try { ver = String((heldApks().find((h) => h.name === p.slice(1)) || {}).versionName || '').trim(); } catch {}
      if (!ver) { try { ver = (JSON.parse(readFileSync(join(ROOT, 'apk-latest.json'), 'utf8')).versionName || '').trim(); } catch {} }
      const apkName = p.slice(1).replace('.apk', '') + (ver ? '-' + ver : '') + '.apk';   // versioned save name (e.g. trinityone-0.9.26.apk) so downloads self-label — no ambiguous trinityone(1).apk
      res.writeHead(200, { 'Content-Type': MIME['.apk'] || 'application/octet-stream', 'Content-Length': st2.size, 'Cache-Control': 'no-store, must-revalidate', 'Access-Control-Allow-Origin': '*', 'Content-Disposition': 'attachment; filename="' + apkName + '"', ...SEC_HEADERS });
      createReadStream(relApk).pipe(res); return;
    }
  }
  // The page a church SHARES, and the QR that gets people to it. Public on purpose: members are not
  // operators, and a link nobody can open without a token is not something a church can hand out.
  //
  // Both sit ABOVE the serveApp gate below, exactly like the .apk handler they belong to. A relay may be
  // run as relay-only and still hand out the installer — that combination is the restricted-network case
  // this feature is for — so gating the page on serveApp would 404 the very churches it exists to serve.
  // Nothing here reads or writes church data, and nothing here decides who may write: it serves the same
  // two files the box already serves publicly, plus what it recorded about them.
  if (p === '/install' || p === '/install/index.html' || p === '/apks' || p === '/apks/index.html') {
    (async () => {
      const base = installBase(req);
      const qr = await qrSvgTag((base || '') + '/install');
      // An iPhone cannot install an .apk, so it gets the TestFlight steps instead. Decided here from the
      // User-Agent because the page carries no script (CSP). iPadOS Safari claims to be a Mac, which is why
      // every other visitor's page also carries the iPhone steps behind a closed chevron.
      const ua = String(req.headers['user-agent'] || '');
      const ios = /iPhone|iPad|iPod/.test(ua);
      const android = !ios && /Android/i.test(ua);   // an Android phone is not shown the iPhone section
      const body = Buffer.from(installPageHtml({ held: heldApks(), base, qr, ios, android }), 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'Vary': 'User-Agent', 'Content-Security-Policy': CSP, 'Access-Control-Allow-Origin': '*', ...SEC_HEADERS });
      res.end(body);
    })();
    return;
  }
  // THE SAME FACTS THE PAGE STATES, FOR SOMETHING THAT IS NOT A PERSON.
  //
  // A church that does NOT run its own relay was unserved by the staleness half of this feature. The
  // operator gets /relay-app/apk-status and the warning card; the church depending on them got nothing,
  // and on current numbers most churches will not self-host. Their console needs to read the age of the
  // installer their members are being sent to — and it must do that WITHOUT a token, because it does not
  // have one and should not.
  //
  // SO THIS CARRIES EXACTLY WHAT /install ALREADY PRINTS, FIELD FOR FIELD, and nothing else. No origin, no
  // verdict, no setting, no share URL. Anything about what the UPDATE SOURCE is offering stays behind
  // adminOK: that answer costs an outbound request per call, which is precisely what an unauthenticated
  // endpoint must not be able to make a box do. The console gets "how old is this copy", which is the
  // weaker question, is already on a page anyone can open, and is enough to tell a church to go and ask.
  //
  // Sits above the serveApp gate with /install, for the same reason: a relay-only box still hands out the
  // installer, and its church still deserves to know how old the file is.
  if (p === '/install.json' || p === '/apks.json') {
    const files = heldApks().filter((h) => h.present).map((h) => ({
      name: h.name, title: APK_TITLES[h.name] || h.name,
      versionName: h.versionName, versionCode: h.versionCode, builtOn: h.builtOn,
      bytes: h.bytes, sha256: h.sha256,
      ageDays: Math.max(0, Math.floor((Date.now() - h.at) / APK_DAY)),
    }));
    const body = Buffer.from(JSON.stringify({ ok: true, files }), 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', ...SEC_HEADERS });
    res.end(body); return;
  }
  // The install page's QR on its own, so the operator's panel can show it with a plain <img src> under a
  // strict CSP. It encodes THIS BOX's install address and nothing a caller supplies — a QR endpoint that
  // rendered arbitrary text would be a small open redirect dressed as an image.
  if (p === '/apks/qr.svg' || p === '/install/qr.svg') {
    (async () => {
      const svg = await qrSvgTag((installBase(req) || '') + '/install');
      if (!svg) { res.writeHead(404, { 'Content-Type': 'text/plain', ...SEC_HEADERS }); res.end('no qr'); return; }
      const body = Buffer.from(svg, 'utf8');
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', ...SEC_HEADERS });
      res.end(body);
    })();
    return;
  }
  // feature gates: the relay always serves its own control UI (/relay-app/*); module downloads + the web-app
  // mirror are switchable by the operator (the relay can be relay-only, or also host modules and/or the app).
  if (p.startsWith('/modules/')) { if (!SETTINGS.serveModules) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end('module hosting is off on this relay'); return; } }
  else if (!p.startsWith('/relay-app/') && !SETTINGS.serveApp) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end('the web app is not served from this relay'); return; }
  // SECURITY (audit 2026-07-06, found live-exposed): never serve private subtrees or dotfiles even though
  // they sit inside ROOT. relay/ holds runtime secrets (admin token, VAPID private key, church.json, the
  // WHOLE event DB relay.sqlite); android/ios hold signing material; node_modules is bulk; dotfiles cover
  // .git/.github/.claude/.env. The traversal guard below only stops ESCAPING ROOT — these are inside it.
  // The web app + control UI stay reachable: 'relay-app' is a distinct path segment from 'relay', and the
  // APK/module handlers ran above. 404 (not 403) so the endpoint doesn't confirm a file exists.
  // INTERNAL DOCUMENTATION IS NOT PUBLIC. The deploy bundle is a `git archive` of the whole ref, so every
  // tracked file lands on the box — and this handler serves anything under ROOT that the denylist above
  // misses. Confirmed live against a real gateway on 2026-07-28: /AUDIT-2026-07-26-RECOVERY.md, /HANDOFF.md
  // and /docs/design/TREASURY.md all returned 200. The audit files name vulnerabilities and the dates they
  // were found; the handoff describes the internals; the design notes describe what is not built yet. That is
  // a map of where to push, served from the church's own box, to anyone who guesses a filename.
  // Same shape as the 2026-07-06 incident that put `relay` in this list — that fix named one directory
  // instead of asking what else ships. Nothing served links to a .md or into docs/ or reference/.
  // AUDIT-2026-07-28 F3. The same mistake again, one layer down: the .md rule above was written by asking
  // "are the DOCUMENTS served", so it could not catch anything that is not a document. Enumerating every
  // tracked file against a live gateway (220 of 447 were served) turned up three more classes:
  //   • deploy/systemd/*.service — the install path, the service ACCOUNT NAME and the exact Node version,
  //     published by every church's own box. On this one: /mnt/storage/projects/TrinityOne and
  //     node/v22.22.2. That is a shell to aim at and a version to look up advisories for.
  //   • ci/*.yml — how the build is driven.
  //   • relay-app/desktop/src-tauri/{Cargo.toml,build.rs} — desktop build sources; the control UI beside
  //     them is deliberately public, these are not part of it.
  // So the extension rule below is a CLASS rule, not a list of the files I happened to find: config and
  // build descriptors, wherever they turn up. relay-app/install.sh stays served on purpose — the
  // documented one-liner curls it — and so do decks/*.pdf, which about.html links.
  if (p.indexOf('\\') !== -1) { res.writeHead(404).end('not found'); return; }
  const DENY_DIR = new Set(['relay', 'android', 'ios', 'node_modules', 'docs', 'reference', 'scripts', 'src', 'deploy', 'ci', 'plugins', 'spikes']);
  if (p.split('/').some(s => { const lo = s.toLowerCase(); return DENY_DIR.has(lo) || (s && s[0] === '.') || /[. ]$/.test(s); })) { res.writeHead(404).end('not found'); return; }
  if (p.toLowerCase().startsWith('/relay-app/desktop/')) { res.writeHead(404).end('not found'); return; }
  const DENY_EXT = new Set(['.md', '.service', '.yml', '.yaml', '.toml', '.rs', '.lock', '.gradle', '.pro']);
  if (DENY_EXT.has(extname(p).toLowerCase())) { res.writeHead(404).end('not found'); return; }
  // Build files that describe the box rather than serve it. package-lock fingerprints every dependency and
  // its exact version — a ready-made list of which published advisories to try — and capacitor.config.json
  // states plainly whether the shipped app has remote debugging enabled. Neither is referenced by any shell.
  // (manifest/catalog/ebible-catalog/apk-latest ARE needed, so this is a named list, not a blanket .json rule.)
  if (['/package.json', '/package-lock.json', '/capacitor.config.json'].includes(p.toLowerCase())) { res.writeHead(404).end('not found'); return; }
  let file = normalize(join(ROOT, p));
  // path-traversal guard: the resolved path must stay strictly inside ROOT. Normalize ROOT's trailing
  // separator first (it may already carry one), so the boundary is exactly `<root>/` — a sibling like
  // `<root>-evil` can't satisfy it, and the trailing-slash double-up doesn't reject valid files.
  const rootBase = ROOT.replace(/[/\\]+$/, '');
  if (file !== rootBase && !file.startsWith(rootBase + sep)) { res.writeHead(403).end('forbidden'); return; }
  let st; try { st = statSync(file); } catch {
    // extensionless clean URLs (e.g. the church join link /join → join.html) serve a .html sibling before 404-ing
    if (!extname(p) && p !== '/') { try { const alt = file + '.html'; const ast = statSync(alt); if (ast.isFile()) { file = alt; st = ast; } } catch {} }
    if (!st) { res.writeHead(404).end('not found'); return; }
  }
  if (st.isDirectory()) { res.writeHead(404).end('not found'); return; }
  const ext = extname(file).toLowerCase();
  // HTML: rewrite our OWN local asset URLs to carry the build sha (?v=<sha>) so a deploy is NEVER served
  // stale by a CDN — each release changes the URL, forcing a fresh fetch. HTML itself isn't CDN-cached, so the
  // fresh HTML always points at the new URLs (this is what actually defeats a Cloudflare edge cache that
  // ignores our no-cache header). External (http/data) srcs are left untouched.
  if (ext === '.html') {
    let html; try { html = readFileSync(file, 'utf8'); } catch { res.writeHead(404).end('not found'); return; }
    const v = (BUILD && BUILD.short) || '0';
    html = html.replace(/\b(src|href)="([^"]+\.(?:m?js|jsx|css))"/g, (m, attr, url) => (/^(https?:|\/\/|data:)/i.test(url) || url.includes('?')) ? m : attr + '="' + url + '?v=' + v + '"');
    const body = Buffer.from(html);
    // The desktop app's own control panel + launcher (/relay-app/*) MUST NOT be cached: WebView2 was observed
    // serving a stale control.js across reinstalls (it doesn't reliably revalidate 'no-cache'), which froze the
    // panel on old code. These files are always local (the on-box relay) so 'no-store' costs nothing. Everything
    // else stays 'no-cache' so the member app can still load its HTML shell offline.
    const htmlCache = p.startsWith('/relay-app/') ? 'no-store' : 'no-cache';
    const gzH = _acceptsGzip(req) ? _gzipBuf(body) : null;
    res.writeHead(200, { 'Content-Type': MIME['.html'] || 'text/html', 'Content-Length': (gzH || body).length, ...(gzH ? { 'Content-Encoding': 'gzip', 'Vary': 'Accept-Encoding' } : {}), 'Access-Control-Allow-Origin': '*', 'Content-Security-Policy': CSP, 'Cache-Control': htmlCache, ...SEC_HEADERS });
    res.end(gzH || body); return;
  }
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Access-Control-Allow-Origin': '*', ...SEC_HEADERS };
  const useGz = GZIP_TYPES.has(ext) && _acceptsGzip(req);   // gzip compressible text assets on the fly (cached) — the cold-start win
  // ETag (weak, size+mtime) lets a repeat request revalidate to a body-less 304 instead of re-downloading. Encoding-
  // aware ('-gz') so a gzipped and an identity response never share an ETag (a cache can't then mismatch encodings).
  const etag = 'W/"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + (useGz ? '-gz' : '') + '"';
  // app assets change every release — revalidate (belt-and-braces with the ?v= cache-bust above). The desktop
  // control UI (/relay-app/*) is 'no-store' outright — see the HTML note above; WebView2 mishandles 'no-cache'.
  if (['.js', '.mjs', '.jsx', '.css', '.json'].includes(ext)) {
    if (p.startsWith('/relay-app/') || p === '/sw.js') headers['Cache-Control'] = 'no-store';
    else {
      // a request that carries the current build's ?v=<sha> is asking for an IMMUTABLE URL: the HTML rewrite mints
      // a new ?v= every release, so this exact URL only ever serves this byte-for-byte content. Cache it hard and
      // skip revalidation entirely. A request without (or with a stale) ?v= still just revalidates via no-cache.
      const qs = (req.url || '').split('?')[1] || ''; const mv = qs.match(/(?:^|&)v=([^&]*)/); const vparam = mv ? decodeURIComponent(mv[1]) : '';
      headers['Cache-Control'] = (vparam && vparam === ((BUILD && BUILD.short) || '0')) ? 'public, max-age=31536000, immutable' : 'no-cache';
    }
  }
  // conditional GET: a matching If-None-Match returns 304 (no body). Never 304 a 'no-store' asset — it must always re-fetch.
  if (headers['Cache-Control'] !== 'no-store') {
    headers['ETag'] = etag;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { 'ETag': etag, 'Access-Control-Allow-Origin': '*', 'Cache-Control': headers['Cache-Control'] || 'no-cache', ...(useGz ? { 'Vary': 'Accept-Encoding' } : {}), ...SEC_HEADERS }); res.end(); return; }
  }
  if (useGz) {
    const gz = _gzipFile(file, st.mtimeMs);
    if (gz) { headers['Content-Encoding'] = 'gzip'; headers['Content-Length'] = gz.length; headers['Vary'] = 'Accept-Encoding'; res.writeHead(200, headers); res.end(gz); return; }
  }
  // HTTP Range — required for <video>/<audio> seeking (Safari refuses to play a video at all without it).
  // Only on the identity path (range + gzip don't mix, and media isn't gzipped anyway).
  headers['Accept-Ranges'] = 'bytes';
  const rm = req.headers['range'] && /^bytes=(\d*)-(\d*)$/.exec(String(req.headers['range']).trim());
  if (rm) {
    let start, end;
    if (rm[1] === '' && rm[2] !== '') { const n = parseInt(rm[2], 10); start = Math.max(0, st.size - n); end = st.size - 1; }   // suffix `bytes=-N` (mp4 moov probe)
    else { start = rm[1] ? parseInt(rm[1], 10) : 0; end = rm[2] ? parseInt(rm[2], 10) : st.size - 1; }
    if (start > end || end >= st.size || start < 0) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${st.size}`, 'Content-Length': 0 }); res.end(); return; }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file, { start, end }).on('error', () => { try { res.destroy(); } catch {} }).pipe(res);
    return;
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).on('error', () => { try { res.destroy(); } catch {} }).pipe(res);
}

// ---- relay (NIP-01) — events live in SQLite (node:sqlite); REQ reads are indexed queries ----
const store = openStore(SQLITE_DB, { maxEvents: MAX_EVENTS });
// NOTHING USED TO CLOSE THE STORE. There was no SIGTERM/SIGINT handler and no store.close() anywhere, so an
// ordinary `systemctl stop` left the church's data in the -wal side file — see the note on checkpoint() in
// event-store.mjs. (That checkpoint() was itself inert until 2026-10-27: it called db.pragma(), which DatabaseSync lacks, so
// close() folded nothing in; it now uses db.exec.) Registered once, idempotent, and it re-raises the signal so the exit code stays honest.
let _shuttingDown = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    if (_shuttingDown) return; _shuttingDown = true;
    try { store.close(); } catch (e) {}
    releaseDataDirLock();
    try { process.removeAllListeners(sig); } catch (e) {}
    try { process.kill(process.pid, sig); } catch (e) { process.exit(0); }
  });
}
// one-time migration from the legacy JSON array store (then retire the file so it can't re-import)
if (store.count() === 0 && existsSync(DB)) {
  try {
    const arr = JSON.parse(readFileSync(DB, 'utf8'));
    if (Array.isArray(arr) && arr.length) { const n = store.importAll(arr); renameSync(DB, DB + '.migrated'); console.log(`[relay] migrated ${n} events from ${DB} → sqlite`); }
  } catch (e) { console.warn('[relay] JSON→sqlite migration failed:', e.message); }
}
store.cull();
let _putsSinceCull = 0;   // E6: cull runs every 256 stored events (or startup), not on every single one
// rebuild member/broadcast/care state from the structured (kind-30078) docs, oldest-first as before
hydrateMaps();
backfillDeletions();   // re-apply every stored kind-5 — heals content that resurrected before tombstones existed
// now that group→church / member→church maps are built, attribute any events stored without a church
// (migrated chat, or pre-map writes) so per-church retention buckets them correctly
if (CHURCH_PUBS.size) { const r = store.reattribute(resolveChurch); if (r) console.log(`[relay] attributed ${r} events to a church (per-church retention)`); }
// ONCE PER STORE (meta key RELABEL_META): rows filed by an older build under the author's FIRST church (DMs, ungrouped
// reactions, church-suffixed docs) are re-resolved by the current rule, including to '' (a pair sharing no church).
// It used to run on EVERY start, and so re-derived labels from whatever member docs the relay held that day: a member
// leaving moved her whole history with the church out of its backup, and a box missing a join doc moved a synced DM
// to '' or to another hosted church (stress 2026-10-27, label-adversarial 4/4b/6/6b). Live puts still use
// resolveChurch; reattribute ('' rows) still runs every start. A future rule change bumps the version in the key.
// A person's DM whose current label names a church both people belong to here, OR ONCE DID, keeps it (one shared
// church's box is enough). "Once did" = the author of a stored member:<cp> doc, tombstoned (left) or not: without it,
// a member who LEFT before this pass (an upgraded store, or a restore onto a fresh box - the key stays unset until a
// church exists, so the start after an /import runs it) took every DM she exchanged with the church out of its
// backup and box. A label naming a church one of them NEVER joined is the misfile this pass exists to fix: it moves.
const RELABEL_META = 'relabel:church-label-v1';
if (CHURCH_PUBS.size && store.getMeta(RELABEL_META) === null) {
  const everJoined = new Map();   // cp -> Set(authors of a stored member:<cp> doc), built lazily for this pass only
  const everIn = (pk, cp) => {
    if (memberIn(pk, cp)) return true;
    let s = everJoined.get(cp); if (!s) { s = new Set(store.authorsOfDoc(MEMBER_D + cp)); everJoined.set(cp, s); }
    return s.has(pk);
  };
  const r = store.relabel((e, cur) => !relabelTarget(e) ? null : (isPersonDm(e) && dmLabelShared(e, cur, everIn)) ? null : resolveChurch(e), RELABEL_D_PREFIXES).changed;
  store.setMeta(RELABEL_META, String(Math.floor(Date.now() / 1000)));
  if (r) console.log(`[relay] relabelled ${r} events to the church they belong to`);
}

// ── relay resync (pull-since-cursor): converge each church with the trusted peer relays it authorised ──────────
// Pull a peer's /sync for a church since our cursor, verify + store new events (dedup by ID for free), apply kind-5
// deletions (or a deleted message resurrects), advance the cursor. Idempotent + resumable; overlap window catches
// out-of-order arrivals. Because IDs are content hashes, arrival order is irrelevant — the set converges.
async function syncChurchFromPeer(cp, peerBase) {
  const key = cp + '@' + peerBase;
  const since = Math.max(0, (SYNC_CURSORS[key] || 0) - SYNC_OVERLAP);
  let maxTs = SYNC_CURSORS[key] || 0, imported = 0, lines = 0, saved = maxTs;
  // Persist the resume cursor — ONLY as far as the last fully handled line (maxTs), never to the end of a page we
  // have not finished reading. The stream is oldest-first, so every event older than maxTs has already been handled;
  // rows tied at maxTs are re-pulled by the SYNC_OVERLAP window. store.flushDurable() goes FIRST: WAL+synchronous=NORMAL
  // can lose just-stored rows on a power cut, and a cursor that outlived them would be a silent permanent gap.
  const persist = () => {
    if (maxTs <= saved) return;
    store.flushDurable();
    SYNC_CURSORS[key] = maxTs; _cursorsDirty = true; saveCursors(); saved = maxTs;
  };
  const onLine = (s) => {   // one stored line; bounded memory
    let e; try { e = JSON.parse(s); } catch { return; }
    if (!e || !e.id || !e.sig || !verifyEvent(e)) return;   // integrity: never store an unverifiable event
    if (!carereqIdOk(e, dtag(e))) return;                  // …and never a request written at somebody else's id
    if (!checkinSessionOkOnIngest(e, dtag(e))) return;      // …and never a check-in record at another session's address (RED TEAM F1)
    if (!arrivalIdOk(e, dtag(e))) return;                  // …and never an arrival at another member's address
    if (!pushtokenIdOk(e, dtag(e))) return;                // …and never a push token registered under another member's key (stateless, like arrivalIdOk)
    if (!checkinPermFutureOk(e, dtag(e))) return;           // …and never a clearance dated into the future (RED TEAM F5)
    const put = store.put(e, cp);
    if (put === 'stored') { imported++; note(e); }
    if (e.kind === 5) applyDeletions(e);   // ALWAYS, as the live path does — see the restore path
    // A FUTURE-dated event (put says 'future': more than 15 min ahead) must not move the cursor: a peer could otherwise push it
    // an hour ahead and make us skip every honest event in between. 'duplicate', 'deleted' and 'have-newer' are real events from
    // the past that this relay already holds or refuses on purpose, so advancing over them is right.
    if (put !== 'future' && (e.created_at || 0) > maxTs) maxTs = e.created_at || 0;
    if (++lines % SYNC_SAVE_EVERY === 0) persist();
  };
  let status = 0, failed = false;
  try {
    let after = '', prevAfter = null;
    for (let page = 0; page < 100000; page++) {
      const url = peerBase + '/sync?church=' + encodeURIComponent(cp) + '&since=' + since + '&limit=' + SYNC_PAGE + (after ? '&after=' + after : '');
      const r = await fetch(url, { headers: { Authorization: relayProof(url, 'GET', cp) } });
      if (!r.ok) { await _notePeer401(cp, peerBase, r); status = r.status; failed = true; break; }
      await forEachNdjsonLine(r, MAX_IMPORT, onLine);   // stream the page line-by-line (bounded memory)
      // A server that predates paging ignores `limit` and sent everything in one body: nothing more to ask for.
      if (!r.headers.get('x-sync-limit')) break;
      const next = r.headers.get('x-sync-next');
      if (!next || next === prevAfter) break;   // short page = done (a repeated position would loop for ever)
      prevAfter = after = next;
    }
  } catch { failed = true; }
  persist();   // also on failure: progress already made (e.g. an answer over MAX_IMPORT) is kept, not redone
  if (maxTs !== (SYNC_CURSORS[key] || 0)) { SYNC_CURSORS[key] = maxTs; _cursorsDirty = true; }   // persisted once per pass by saveCursors()
  if (failed) return status ? { ok: false, status } : { ok: false };
  return { ok: true, imported };
}
// negentropy set reconciliation: partition a church's event IDs into buckets by ID prefix (256 buckets) and
// fingerprint each — sha256 of the sorted IDs (first 16 bytes) + count. Two relays compare digests; only buckets
// whose fingerprints DIFFER need their ID lists exchanged, so we find EVERY difference (including old gaps a
// forward-only cursor never backfills) while transferring almost nothing when already in sync. sha256-of-the-
// exact-set (not an XOR/sum) can't silently collide. Deterministic — both sides bucket identically.
// Digest cache: building it sorts + hashes every one of a church's event IDs, and a single sync pass asks for it
// repeatedly (once to serve each peer that pulls, once per peer in our own reconcile). Cache per church with a short
// TTL so a burst of digest requests within one pass rebuilds it at most once. Staleness is bounded and harmless:
// negentropy converges over passes and the forward cursor already carries the newest events, so a briefly-stale
// digest only defers backfill of an old gap by one pass (< TTL + one sync interval).
const _digestCache = new Map();   // cp -> { at, val }
const DIGEST_TTL = 15000;
function _bucketDigest(cp) {
  const c = _digestCache.get(cp);
  if (c && (Date.now() - c.at) < DIGEST_TTL) return c.val;
  const buckets = {};
  for (const id of store.churchEventIds(cp)) { if (!/^[0-9a-f]{64}$/.test(id)) continue; const b = id.slice(0, 2); (buckets[b] || (buckets[b] = [])).push(id); }
  const out = {};
  for (const b in buckets) { const ids = buckets[b].sort(); out[b] = { fp: createHash('sha256').update(ids.join('')).digest('hex').slice(0, 32), n: ids.length }; }
  _digestCache.set(cp, { at: Date.now(), val: out });
  return out;
}
// negentropy pull: compare our digest with a peer's; for each differing bucket, fetch the peer's IDs, diff against
// ours, and pull only the events we're missing. Runs ALONGSIDE the v1 cursor pull (kept as a correctness backstop).
async function reconcileChurchWithPeer(cp, peerBase) {
  const digUrl = peerBase + '/sync-digest?church=' + encodeURIComponent(cp);
  let peerBuckets; try { const r = await fetch(digUrl, { headers: { Authorization: relayProof(digUrl, 'GET', cp) } }); if (!r.ok) { await _notePeer401(cp, peerBase, r); return 0; } peerBuckets = (await r.json()).buckets || {}; } catch { return 0; }
  const mine = _bucketDigest(cp), missing = [];
  // PERF (audit 2026-07-24): this used to call store.churchEventIds(cp) — the church's ENTIRE id list —
  // once per mismatched bucket, inside the loop. Buckets are the first two hex chars of an event id, so there
  // are 256 of them, and a relay that has been offline or is newly paired mismatches on essentially all. For a
  // Raspberry Pi holding 20k events that is 256 × 20k row reads every sync pass, and node:sqlite is
  // SYNCHRONOUS — so the relay stopped answering every connected member for the duration, every 5–7 minutes.
  // Read it once and bucket it once; the work is now O(events) per pass instead of O(256 × events).
  let _haveByBucket = null;
  const haveIn = (b) => {
    if (!_haveByBucket) {
      _haveByBucket = new Map();
      for (const id of store.churchEventIds(cp)) { const k = id.slice(0, 2); let s = _haveByBucket.get(k); if (!s) { s = new Set(); _haveByBucket.set(k, s); } s.add(id); }
    }
    return _haveByBucket.get(b) || new Set();
  };
  for (const b in peerBuckets) {
    if (mine[b] && mine[b].fp === peerBuckets[b].fp) continue;   // bucket identical on both sides -> nothing to do
    const idsUrl = peerBase + '/sync-ids?church=' + encodeURIComponent(cp) + '&bucket=' + b;
    let peerIds; try { const r = await fetch(idsUrl, { headers: { Authorization: relayProof(idsUrl, 'GET', cp) } }); if (!r.ok) { await _notePeer401(cp, peerBase, r); continue; } peerIds = (await r.json()).ids || []; } catch { continue; }
    const have = haveIn(b);
    for (const id of peerIds) if (/^[0-9a-f]{64}$/.test(id) && !have.has(id)) missing.push(id);
  }
  if (!missing.length) return 0;
  let imported = 0;
  for (let i = 0; i < missing.length; i += 1000) {   // pull the missing events in bounded batches
    const evUrl = peerBase + '/sync-events';
    let body; try { const r = await fetch(evUrl, { method: 'POST', headers: { Authorization: relayProof(evUrl, 'POST', cp), 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: missing.slice(i, i + 1000) }) }); if (!r.ok) { await _notePeer401(cp, peerBase, r); continue; } body = await readCapped(r, MAX_IMPORT); } catch { continue; }
    for (const line of body.split('\n')) { const s = line.trim(); if (!s) continue; let e; try { e = JSON.parse(s); } catch { continue; } if (!e || !e.id || !e.sig) continue; let ok = false; try { ok = verifyEvent(e); } catch { ok = false; } if (!ok) continue; if (!carereqIdOk(e, dtag(e))) continue; if (!arrivalIdOk(e, dtag(e))) continue; if (!pushtokenIdOk(e, dtag(e))) continue; if (!checkinSessionOkOnIngest(e, dtag(e))) continue; if (!checkinPermFutureOk(e, dtag(e))) continue; if (store.put(e, cp) === 'stored') { imported++; note(e); } if (e.kind === 5) applyDeletions(e); }
  }
  return imported;
}
// resync media: pull blobs this church holds on a peer that we don't have yet. Content-addressed, so it's
// self-verifying (the sha must match) and idempotent. Runs AFTER the event sync, skipped if this relay hosts no
// media, and respects the relay's media caps. A distinct, paced pass — media is the heavy part of a sync.
async function syncMediaFromPeer(cp, peerBase) {
  if (MEDIA_OFF) return 0;
  // SECURITY-2026-07-13: honour the media-hosting policy on the REPLICATION path too. Without this, a church denied
  // media hosting here (mediaRequiresHost + not in MEDIA_HOSTS) could still land its sermons on this relay by
  // uploading to a peer it controls and letting trusted-relay sync pull them — bypassing the PUT-gate.
  if (mediaRequiresHost() && !MEDIA_HOSTS.has(cp)) return 0;
  const manUrl = peerBase + '/sync-media?church=' + encodeURIComponent(cp);
  let man; try { const r = await fetch(manUrl, { headers: { Authorization: relayProof(manUrl, 'GET', cp) } }); if (!r.ok) { await _notePeer401(cp, peerBase, r); return 0; } man = await r.json(); } catch { return 0; }
  let pulled = 0;
  for (const b of (man && man.blobs) || []) {
    if (!b || !/^[0-9a-f]{64}$/.test(b.sha)) continue;
    // A PEER'S TIME IS A CLAIM, NOT A FACT: never accept one from the future. Stored uncapped, a crafted
    // `at: 9e15` made a hold that no deletion could ever beat (audit of 9b33529, finding 1).
    const bAt = Math.min(+b.at || 0, Date.now());
    if (_deletedAt(b.sha, cp) >= bAt) continue;   // this church deleted it here, more recently than the peer's copy
    const onDisk = existsSync(join(BLOB_DIR, b.sha));
    let diskSz = 0;
    if (onDisk) {
      if (_blobOwners(b.sha).has(cp)) { if (bAt > _sinceOf(b.sha, cp)) _addBlobOwner(b.sha, cp, bAt); continue; }   // carry the newer time forward
      // On disk for ANOTHER church. Taking this church's hold needs the same proof as any copy: the peer must
      // SERVE the bytes and they must hash to the sha. A manifest line is not possession — taking the hold on
      // its word let a church name a server it controls and become an owner of another church's sermon it
      // never had, and keep it alive past that church's deletion (audit of 9b33529, finding 1).
      try { diskSz = statSync(join(BLOB_DIR, b.sha)).size; } catch { continue; }
      const _cc = effChurchCap(); if (_cc && (_mediaBytesByChurch.get(cp) || 0) + diskSz > _cc) continue;
    } else {
      const _mc = effMediaCap(), _cc = effChurchCap();                                        // honour panel-set caps, not just env
      if (_mc && _mediaBytesTotal + (b.size || 0) > _mc) break;                               // this relay's media is full
      if (_cc && (_mediaBytesByChurch.get(cp) || 0) + (b.size || 0) > _cc) break;
    }
    const blobUrl = peerBase + '/sync-blob/' + b.sha + '?church=' + encodeURIComponent(cp);
    const tmp = join(BLOB_DIR, '.dl-' + randomBytes(12).toString('hex') + '.tmp');
    try {
      const r = await fetch(blobUrl, { headers: { Authorization: relayProof(blobUrl, 'GET', cp) } });
      if (!r.ok) await _notePeer401(cp, peerBase, r);
      if (!r.ok || !r.body) continue;
      // stream to a temp file, hashing as it flows — never buffer a 200MB blob in RAM, and never write straight to
      // the final <sha> path (a crash there wedges a truncated file that existsSync skips forever with no self-heal).
      const hash = createHash('sha256'); const out = createWriteStream(tmp); const reader = r.body.getReader();
      let n = 0, bad = false;
      for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > MAX_BLOB) { bad = true; try { await reader.cancel(); } catch {} break; } hash.update(value); if (!out.write(Buffer.from(value))) await new Promise(res => out.once('drain', res)); }
      await new Promise((res, rej) => out.end(err => err ? rej(err) : res()));
      if (bad || hash.digest('hex') !== b.sha) { try { unlinkSync(tmp); } catch {} continue; }   // content-addressed integrity check
      // proved: the peer holds these exact bytes. Keep the copy we have and take only the hold — IF we still have
      // it. The download is awaited, and the file's only other owner can delete it in that time; taking the hold
      // then made this church the owner of a file that was gone (audit of d86fbac/2065dba, #3). In that case the
      // verified download simply becomes the copy, through the ordinary path below.
      if (onDisk && existsSync(join(BLOB_DIR, b.sha))) {
        try { unlinkSync(tmp); } catch {}
        _addBlobOwner(b.sha, cp, bAt); _billBlob(cp, b.sha, diskSz); _clearDeleted(b.sha, cp); pulled++;
        continue;
      }
      writeFileSync(join(BLOB_DIR, b.sha + '.church'), cp);   // owner sidecar BEFORE the blob is reachable
      _addBlobOwner(b.sha, cp, bAt);                          // R-4: track in multi-owner set, with the PEER's time, not now
      _clearDeleted(b.sha, cp);
      renameSync(tmp, join(BLOB_DIR, b.sha));                 // atomic publish — no partial file ever sits at <sha>
      _mediaBytesTotal += n; _billBlob(cp, b.sha, n);
      pulled++;
    } catch { try { unlinkSync(tmp); } catch {} }
  }
  const delAt = (man && man.deletedAt && typeof man.deletedAt === 'object') ? man.deletedAt : {};
  for (const sha of (man && man.deleted) || []) {
    if (!/^[0-9a-f]{64}$/.test(sha)) continue;
    const at = Math.min(+delAt[sha] || 0, Date.now());   // 0 from a peer that predates times; never from the future
    const file = join(BLOB_DIR, sha);
    if (existsSync(file)) {
      const owners = _blobOwners(sha);
      if (owners.size && !owners.has(cp)) { _markDeleted(sha, cp, at); continue; }   // not this church's here; still pass the deletion on
      // This church's hold is NEWER than the deletion (it uploaded it again since): keep it, and record nothing —
      // this relay's own listing, with its time, is what tells the peer the church wants it back.
      if (owners.has(cp) && _sinceOf(sha, cp) > at) continue;
      // Release this church's hold, exactly as DELETE /blob does. Another church that owns the file keeps it
      // (audit 2026-09-30 finding 2).
      const { remaining } = _releaseBlob(sha, cp);
      if (!remaining && !existsSync(file + '.deleted')) { try { writeFileSync(file + '.deleted', cp); } catch {} }
    }
    _markDeleted(sha, cp, at);   // recorded even with no copy here, so the deletion travels on down a chain of relays
  }
  return pulled;
}
// The hosts THIS box answers to (its own declared addresses), as a Set. syncAllChurches uses it to skip a
// church-listed relay that is actually us — derived from _declaredAddresses() (the same list the address
// declaration uses), NOT from ORIGIN. ORIGIN is the box's UPDATE SOURCE: on a Suite box that is the community
// relay, not this box, so keying "self" off it made a Suite relay skip its own home relay and never
// back-fill. See sync-does-not-treat-the-update-source-as-self.test.mjs.
function _ownSyncHosts() {
  const hosts = new Set();
  let list = []; try { list = _declaredAddresses(); } catch {}
  for (const a of list) {
    const base = String(a || '').replace(/^ws/i, 'http').replace(/\/+$/, '');
    try { hosts.add(new URL(base).host); } catch {}
  }
  return hosts;
}
// A peer's CURRENT address, looked up by its identity KEY in the relay-name directory this box already keeps current by
// gossip (RELAY_NAMES / _handleByPub). Returns { base, wss } or null. Keyed on the PUBKEY, never on a URL (RELAY-ADMISSION
// root 3: tunnel addresses churn, the key does not). It adds no peer: the caller only asks about pubkeys the church's own
// signed relays doc already lists.
function _directoryPeerBase(peerPub) {
  if (!peerPub) return null;
  const h = _handleByPub.get(peerPub);
  const r = h && RELAY_NAMES[h];
  if (!r || r.pub !== peerPub || !r.url) return null;
  const base = String(r.url).replace(/^ws/i, 'http').replace(/\/relay\/?$/i, '').replace(/\/+$/, '');
  return { base, wss: String(r.url) };
}
// The peers THIS box pulls a church from, as http(s) bases: the church's synced list minus ourselves (by identity key, and by
// any address we declare). ONE function for the pull loop and for /sync-status, so the "peers" a steward is told about is
// exactly the set that is actually pulled. Reads PEER_URLS only; decides nothing about which relays a church talks to.
//
// ADDRESS RE-LOOKUP: a peer's tunnel address churns, and the address in the church's signed list then goes dead. For each
// listed peer that has a pubkey, the directory's CURRENT address for that same pubkey is returned in place of the stored one
// (the stored one stays the fallback). The resolved address is NOT church-signed, so when `via` (a Map) is passed it is filled
// with resolvedBase -> { pub, wss, stored } and the puller MUST prove the box there holds `pub` before sending it anything
// (_proveResolvedPeer). The self-skip is applied to the resolved address too: a recycled address that is now one of OUR
// hosts is not used.
function _syncPeerBases(cp, selfHosts, via) {
  const out = [];
  const peers = PEER_URLS.get(cp); if (!peers || !peers.size) return out;
  for (const [peer, peerPub] of peers) {
    if (peerPub && RELAY_PUB && peerPub === RELAY_PUB) continue;   // our OWN identity key in the church's list — never sync from ourselves
    const base = String(peer).replace(/^ws/i, 'http').replace(/\/relay\/?$/i, '').replace(/\/+$/, '');
    let host = ''; try { host = new URL(base).host; } catch { continue; }
    if (selfHosts.has(host)) continue;   // …or an address we ourselves declare (covers a list entry that carries a url but no pubkey)
    const cur = via !== false && _directoryPeerBase(peerPub);   // RELAYLOOKUP — skipped when via===false (display-only /sync-status)
    if (cur && cur.base !== base) {
      let curHost = ''; try { curHost = new URL(cur.base).host; } catch {}
      if (curHost && !selfHosts.has(curHost) && !out.includes(cur.base)) {
        out.push(cur.base);
        if (via) via.set(cur.base, { pub: peerPub, wss: cur.wss, stored: base });
        continue;
      }
    }
    out.push(base);
  }
  return out;
}
// Does the box answering at a directory-resolved address hold `pub`? The SAME nonce-bound proof every other path uses
// (src/relay-identity.src.js verifyRelayIdentity: the answer is signed by the identity key, binds a fresh nonce and the
// address we dialled). Fails CLOSED on everything, including the module being unavailable. `memo` is a per-pass Map so a
// peer is challenged once per pass, not once per request.
let _relayIdentityWarned = false;
async function _proveResolvedPeer(wss, pub, memo) {
  const k = pub + '|' + wss;
  if (memo && memo.has(k)) return memo.get(k);
  let ok = false;
  let verifyRelayIdentity = null;
  try { ({ verifyRelayIdentity } = await import('../src/relay-identity.src.js')); }
  catch (e) {
    // Fail closed, but not SILENTLY: without the module no resolved address can ever be proved, so the whole feature is inert.
    // Warn once per process (not per call). A box that simply fails to prove its key never reaches here and stays silent.
    if (!_relayIdentityWarned) { _relayIdentityWarned = true; console.warn('[sync] relay-identity module unavailable - resolved-peer sync disabled, falling back to stored addresses (' + String(e && e.message || e).slice(0, 120) + ')'); }
  }
  try {
    if (!verifyRelayIdentity) throw new Error('no verifier');
    const pr = await verifyRelayIdentity(wss);
    ok = !!(pr && pr.relayPub && pr.relayPub === pub);
  } catch { ok = false; }
  if (memo) memo.set(k, ok);
  return ok;
}
// Close one church's pass: reached if any peer answered the cursor pull (a lone peer's 401 does not override it); else refused if a request got a 401;
// otherwise unreached. refusedPasses counts refused passes in a row: an UNREACHED pass (the partner could not be asked, so
// nothing was learned) neither adds to it nor resets it (owner, 2026-11-16); a reached pass, or no partner, resets it to 0
// (counted in passes, never minutes). The console shows red only from 2.
function _finishChurchPass(cp, npeers) {
  const p = _churchPass.get(cp) || { refused: false, reason: '', reached: false };
  const prev = _churchSync.get(cp) || { refusedPasses: 0, lastReachedAt: 0 };
  const at = Math.floor(Date.now() / 1000);
  // reached beats refused: one peer's 401 among peers that answered is a per-peer note (_peerRefused), not a church-wide refusal
  const state = !npeers ? 'none' : p.reached ? 'reached' : p.refused ? 'refused' : 'unreached';
  // trustRefusedPasses is SEPARATE from refusedPasses and drives only the console's trust self-heal (app/stew-dashboard.jsx via
  // Steward.shouldAskTrustHeal), never the label: it counts consecutive passes that SAW a trust refusal from any peer, even when
  // another peer reached (a mixed pass reads 'reached' for display but one relay is still out of the trust doc). Held on a pass
  // that observed nothing (unreached/none), reset by a clean observed pass.
  const hadTrust = !!(p.refused && p.reason === 'trust');
  const trustRefusedPasses = hadTrust ? (prev.trustRefusedPasses || 0) + 1 : ((state === 'unreached' || state === 'none') ? (prev.trustRefusedPasses || 0) : 0);
  _churchSync.set(cp, { state, reason: state === 'refused' ? (p.reason || 'trust') : '', at, lastReachedAt: state === 'reached' ? at : (prev.lastReachedAt || 0), running: false, refusedPasses: state === 'refused' ? (prev.refusedPasses || 0) + 1 : state === 'unreached' ? (prev.refusedPasses || 0) : 0, trustRefusedPasses });
  _churchPass.delete(cp);
}
async function syncAllChurches() {
  if (!CHURCH_PUBS.size) return 0;
  const selfHosts = _ownSyncHosts();   // recognise ourselves by identity key + declared address, NOT by ORIGIN (the update source)
  for (const k of [..._churchSync.keys()]) if (!CHURCH_PUBS.has(k)) _churchSync.delete(k);   // bounded by CHURCH_PUBS
  let total = 0;
  const proofs = new Map();   // per pass: peer key + address -> did it prove the key
  for (const cp of CHURCH_PUBS) {
    const via = new Map();
    const bases = _syncPeerBases(cp, selfHosts, via);
    if (!bases.length) { if (PEER_URLS.get(cp) && PEER_URLS.get(cp).size) _finishChurchPass(cp, 0); continue; }
    _churchPass.set(cp, { refused: false, reason: '', reached: false });
    const cur = _churchSync.get(cp); if (cur) cur.running = true; else _churchSync.set(cp, { state: 'pending', reason: '', at: 0, lastReachedAt: 0, running: true, refusedPasses: 0 });
    try {
      for (let base of bases) {
        // A directory-resolved address is not church-signed: before anything is sent to it, the box there must prove the key.
        // Not proved -> fall back to the church-signed address (exactly what this loop dialled before).
        const v = via.get(base);
        if (v && !(await _proveResolvedPeer(v.wss, v.pub, proofs))) base = v.stored;
        try { const r = await syncChurchFromPeer(cp, base); if (r.ok) { const p = _churchPass.get(cp); if (p) p.reached = true; } if (r.ok && r.imported) { total += r.imported; console.log(`[sync] +${r.imported} from ${base} for church ${cp.slice(0, 8)}`); } } catch {}
        try { const g = await reconcileChurchWithPeer(cp, base); if (g) { total += g; console.log(`[sync] +${g} via reconcile from ${base} for church ${cp.slice(0, 8)}`); } } catch {}   // negentropy: backfill any old gaps the cursor missed
        try { const m = await syncMediaFromPeer(cp, base); if (m) console.log(`[sync] +${m} media from ${base} for church ${cp.slice(0, 8)}`); } catch {}   // paced media pass
      }
    } finally { _finishChurchPass(cp, bases.length); }
  }
  saveCursors();   // one atomic write per pass, only if any cursor advanced
  return total;
}
let _syncing = false;
// Returns null when a sync is ALREADY RUNNING, so the caller can say so. It used to return 0 for both
// 'already syncing' and 'nothing new', which made the dashboard report a DROPPED request as
// '\u2713 already up to date' (relay-UX audit L5).
// Last sync outcome, so the dashboard can show that syncing is WORKING rather than offering a button to
// force it. Relays sync themselves every ~5\u20137 min; what an operator actually needs to know is whether
// that is happening, and nothing surfaced it \u2014 a relay whose peers had been unreachable for a week
// looked identical to a healthy one.
let _lastSync = { at: 0, imported: 0, ok: null, error: '' };
async function runSync() {
  if (_syncing) return null;
  _syncing = true;
  _passRefused = 0;
  try {
    const n = await syncAllChurches();
    // A peer that answered 401 this pass is NOT a healthy pass, even though nothing threw (every peer failure is swallowed).
    // Fixed string on purpose: /status is unauthenticated, so no peer address or key goes in it (see the admin block).
    _lastSync = _passRefused
      ? { at: Math.floor(Date.now() / 1000), imported: n | 0, ok: false, error: 'a peer refused this box - its trust list or a clock may be wrong' }
      : { at: Math.floor(Date.now() / 1000), imported: n | 0, ok: true, error: '' };
    return n;
  }
  catch (e) { _lastSync = { at: Math.floor(Date.now() / 1000), imported: 0, ok: false, error: String((e && e.message) || e).slice(0, 200) }; throw e; }
  finally { _syncing = false; }
}
function scheduleSync() { const ms = (180 + Math.floor(Math.random() * 60)) * 1000; setTimeout(() => { runSync().finally(scheduleSync); }, ms); }   // ~3–4 min, jittered
if (process.env.RELAY_SYNC !== '0') setTimeout(() => { runSync().finally(scheduleSync); }, 20000);   // first pass ~20s after boot (let it settle)
function scheduleSave() {}   // no-op: SQLite persists synchronously (WAL); kept so existing call sites are harmless
// matchFilter is imported from event-store.mjs (single source of truth, also used by the SQL read path)
const matchAny = (evt, filters) => filters.some(f => matchFilter(evt, f));
const subs = new Map();   // ws -> Map(subId -> filters[])

const server = createServer(serveStatic);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024,   // 1 MB cap (default is 100 MB — memory-DoS guard)
  // permessage-deflate — the single biggest win for a member on a thin pipe. Negotiated per-connection
  // (clients that don't support it just skip it).
  //
  // PERF-AUDIT-2026-07-20 HIGH-1: measured against the live relay.sqlite, the mean ["EVENT",…] frame is
  // 680 bytes and 339 of 350 frames (96.9%) fell UNDER the old 1024-byte threshold — so almost nothing was
  // ever compressed, despite the comment claiming ~70% off. Threshold is now 128: Nostr frames are highly
  // repetitive JSON (same tag names, same pubkeys, same d-prefixes) and compress well even when small.
  //
  // serverNoContextTakeover was deliberate — it bounds per-connection memory — but it also resets the LZ77
  // dictionary on EVERY message, which measured 1.82× the bytes of a shared-context stream (135,930 vs
  // 74,498 B over 300 real events). Rather than trade memory for bytes outright, keep the dictionary but
  // BOUND IT: windowBits 11 (a 2 KB window, plenty for repetitive event JSON) + memLevel 4 costs roughly
  // 16 KB of zlib state per connection instead of ~256 KB at the defaults — about 80 MB at the 5000-conn
  // ceiling, and a few MB at realistic congregation size. clientNoContextTakeover stays ON so our INFLATE
  // memory stays bounded too; client→server traffic (REQ/EVENT publishes) is small and infrequent, so it
  // loses little. Net: ~60% off all Nostr wire bytes, which on 2G is ~34s per launch on a 500-event backfill.
  perMessageDeflate: {
    threshold: 128,
    serverNoContextTakeover: false, clientNoContextTakeover: true,
    serverMaxWindowBits: 11,
    zlibDeflateOptions: { windowBits: 11, memLevel: 4, level: 6 },
    concurrencyLimit: 10,
  } });
const MAX_CONNS = 5000;         // SECURITY-AUDIT-2026-07-18 M1: global concurrent-WebSocket ceiling (FD/memory-exhaustion guard). Deliberately NO per-IP cap — persecuted-church members routinely share one exit IP (VPN/Tor/national NAT/church WiFi), so a per-IP cap would throttle a legitimate congregation.
const MAX_SUBS_PER_CONN = 256;  // headroom: a real client opens many subs (members, chat, profiles, etc.)
// How long to hold an EOSE open while we wait for a challenged client to AUTH. Long enough for a round trip on
// a thin pipe, short enough to stay under nostr-tools' own EOSE timeout so a client that never authenticates
// still gets a real EOSE from us rather than its own synthetic one. See the REQ handler.
const EOSE_AUTH_GRACE_MS = 2500;
// PER-CONNECTION SCAN ALLOWANCE, refilled over time.
//
// A REQ whose filters cannot use an index falls back to scanning rows, and that work happens synchronously on
// the thread serving every other church. Two bounds already existed — at most 32 filters per REQ, and a
// 300,000-row budget shared across them — which caps ONE request. Measured on a 300k-event store:
// 32 crafted filters = 1,180 ms; a normal indexed read = 2 ms.
//
// What was missing is a bound across requests. The inbound rate limit is 100 messages/second, which is sized
// for cheap messages (it exists because signature checking is CPU-heavy), so one socket could ask for roughly
// two minutes of scanning per second. This allowance is the missing half: it bounds total scan work per
// CONNECTION per second, so the cost of asking again is what stops a flood, not the cost of asking once.
//
// Anonymous sockets get far less than authenticated ones. The expensive shape is reachable before anyone has
// proved who they are, and an authenticated member is accountable — we know who to block. A church's own
// members keep the generous allowance, so legitimate deep reads (a quiet group's history behind a chatty
// one) are unaffected; the comment in event-store.mjs explains why truncating those silently is data loss.
const SCAN_ROWS_PER_SEC_AUTHED = 300000;
const SCAN_ROWS_PER_SEC_ANON = 25000;
function scanAllowance(ws) {
  const now = Date.now();
  // WHY THIS IS NOT GATED ON MEMBERSHIP — REVERTED 2026-08-14, and the reasoning kept so it is not retried.
  //
  // An audit correctly observed that completing NIP-42 proves someone holds a key, not that a church admitted
  // them, so any generated keypair buys the large allowance. The obvious repair — require MEMBERS.has(_auth)
  // — was written, and a re-audit measured what it actually did:
  //
  //   · THE STEWARD CONSOLE IS NOT A MEMBER. It authenticates as the CHURCH key, and MEMBERS is built from
  //     `member:` docs, which a church never publishes. So the single most read-heavy client in the system
  //     dropped to the anonymous allowance. Measured on a 60k-event store: a room whose messages were the
  //     oldest went from 20 of 20 served to NONE, silently, because the post-AUTH replay shares one budget
  //     across every subscription on the connection — roster, safeguarding lists and care needs truncate
  //     arbitrarily, and on this branch a partial roster feeds read-before-write and the name-key rotation.
  //   · AND IT BARELY HELPED. accept() lets any pubkey publish its own `member:` doc and rebuildMembers()
  //     ingests it immediately, so the attack cost went from one message to two. Measured: five fresh
  //     keypairs, one event each, MEMBERS 0 -> 5.
  //
  // Trading a silent data-truncation regression on the console for one extra attacker message is a bad
  // trade, so the gate is gone. The underlying weakness — an authenticated stranger gets a member-sized
  // burst, repeatable by reconnecting — REMAINS OPEN and is recorded in AUDIT-BACKLOG.md. It wants a
  // measured answer (a smaller gap between the two caps, or a per-IP connection rate limit), not another
  // guess at who counts as trusted.
  const cap = ws._auth ? SCAN_ROWS_PER_SEC_AUTHED : SCAN_ROWS_PER_SEC_ANON;
  if (!ws._scanRL) ws._scanRL = { left: cap, t: now, cap };
  const rl = ws._scanRL;
  // AUTH raises it mid-connection, and the raise GRANTS THE FULL MEMBER ALLOWANCE rather than carrying the
  // anonymous remainder forward. The relay's CHALLENGE is lazy (relay-nip42-lazy-auth), so a member's first
  // reads necessarily go out before AUTH completes — and a `#p` or `#t` filter spends scan budget inside
  // store.query BEFORE canRead withholds the rows. So an ordinary member can arrive at AUTH having already
  // drained the 25,000-row anonymous bucket on their own history, and the post-AUTH replay — the one read they
  // most need to complete — would start starved and truncate their DMs and group backfill, silently, because a
  // spent budget just returns fewer rows. Carrying the spend forward punishes the member for the fact that the
  // relay had not yet asked who they were.
  //
  // This cannot be farmed for unlimited scanning: the grant fires only on the anon->authed transition, a
  // socket can make that transition once, and re-sending AUTH leaves cap unchanged so this branch does not run
  // again. A DOWNgrade (which nothing currently does) still clamps rather than grants.
  if (rl.cap !== cap) { const raised = cap > rl.cap; rl.cap = cap; rl.left = raised ? cap : Math.min(Math.max(rl.left, 0), cap); }
  const elapsed = now - rl.t;
  if (elapsed > 0) { rl.left = Math.min(cap, rl.left + Math.floor(elapsed / 1000 * cap)); rl.t = now; }
  return rl;
}

const MAX_FILTERS_PER_REQ = 32; // a single REQ carrying thousands of filters is a cheap unauthenticated CPU-DoS — cap it
// Aggregate events one REQ may materialize+serialize across all its filters (DoS ceiling; real reads are far
// smaller). PERF/audit-2026-07-24: was 20000 — roughly 40-60 MB of V8 heap for a SINGLE in-flight REQ once
// parsed, so a handful of concurrent broad reads OOMs the 1 GB Raspberry Pi a self-hosting church runs on. The
// truncation also happens after all the work. 5000 matches the store's own default page and is still far above
// any real client read.
const MAX_REQ_EVENTS = 5000;
// SEND BACKPRESSURE for a REQ's stored backlog (and the post-AUTH replay). Audit II (e63cc348) closed the slow-loris /
// OOM lever — "a client that isn't reading must not make us buffer unbounded" — by CLOSING the socket (1009) the moment
// ws.bufferedAmount passed 16 MB. Measured live 2026-11-11, that also killed every real steward console on a tunnel: it
// opens ~12-17 overlapping subscriptions that each return the church's whole ~1 MB corpus, ~17 MB lands in the buffer at
// once, the Funnel/Cloudflare/mobile link cannot drain it, the relay closes 1009, the console reconnects and asks again
// — every ~16 s, for ever. Now the stream PAUSES instead of closing: past the high-water mark it waits (polling — the
// `ws` WebSocket has no 'drain' event) until the buffer falls below the low-water mark, then carries on in order and
// ends with the same EOSE.
//
// WHAT A PAUSED STREAM COSTS, AND HOW IT IS CHARGED. A paused stream keeps the items it has NOT yet sent alive. It is
// charged exactly those: the serialized JSON length of every unsent item (a proxy — parsed objects cost more heap than
// their JSON, the same proxy for every socket). The charge FALLS as items are sent (each sent item is also dropped from
// the array, so the charge is what is really held), and whatever is left is returned on every exit — finished,
// CLOSEd/replaced, socket gone, closed for a bound, or a throw (try/finally). Only bytes not yet sent are ever charged.
//
// THE GUARDS. Churches are DESIGNED to run on small pipes — a self-hosted box on home broadband, members on weak mobile
// links (owner, 2026-11-11). So a slow-but-honest reader is NEVER closed for taking a long time; what is closed is a
// reader that makes no meaningful PROGRESS. Progress is bytes that actually left this process for the kernel (the
// socket's bytesWritten minus what is still queued in it — wire bytes, after compression).
// MEASURED (scripts/a-slow-reader-cannot-hold-unbounded-memory.test.mjs, a 400 KB/s rate-limited link on loopback): the
// kernel and anything downstream of it (a tunnel daemon, a proxy) first swallow several MB at once, then this process
// sees NO drain at all until that has gone down the link — 12 s of silence on a link moving 400 KB/s. Progress seen here
// is BURSTY: a burst, then a silence about as long as the burst takes to cross the link. A heartbeat ping is never
// counted as progress (a dead peer's kernel still accepts it). Each guard closes 1009 'too slow':
//   • PROGRESS FLOOR, over a SLIDING window: once a backlog episode (from when a socket with no stream in flight starts
//     one) is older than the window, the bytes drained in the LAST window must average ≥ WS_PROGRESS_FLOOR (2 KB/s). The
//     window is WS_PROGRESS_WINDOW_MS (300 s), or twice the silence the last burst earned if that is longer (so a window
//     always holds a silence AND the drain after it). 2 KB/s is an eighth of a 128 kbps link and under poor 2G/EDGE, so
//     a reader moving at any rate a church plausibly has stays above it for ever. cd261dad averaged since the episode
//     START, which credited the several MB the kernel swallowed first: a trickler got 35-85 min before it bit (re-audit
//     F3). With the window, the swallowed burst stops counting once it slides out.
//   • NO MOVEMENT: a pause during which no data reaches the kernel for max(WS_PAUSE_MS (120 s), what the last burst
//     earned). A burst earns the time a reader AT the floor would need to move it, less the time it took (capped at
//     5 × WS_PAUSE_MS): a tunnel that empties a 5 MB buffer in one go may then be silent for up to 10 min, as an honest
//     slow tunnel is; a reader trickling below the floor earns nothing. Only a burst that BEGAN after the episode's
//     first pause earns: what the kernel swallowed before it proves nothing, so a reader that never drains is still
//     closed at 120 s (and a deep buffer on a slow link whose FIRST silence exceeds 120 s still can be, as before).
//   • HEARTBEAT: the 25 s ping is queued BEHIND the backlog, so a slow reader cannot answer it in time. A missed pong is
//     forgiven only to a socket that had a backlog in flight when that ping was sent AND has moved real data within its
//     no-movement tolerance. Any other socket that misses a pong is terminated at once — an idle dead peer goes within
//     two intervals. (cd261dad counted the 2-byte pings as drain, so an idle dead peer was never terminated.)
//   • HARD CAP: ws.bufferedAmount ever past 16 MB (audit II's figure, unchanged). That is real socket memory, and it can
//     only pass high-water via live broadcasts, which this does not pace.
//   • PER SOCKET, while not draining: a socket whose unsent charge is over WS_MAX_HELD_BYTES or WS_MAX_HELD events, AND
//     which has drained nothing for WS_HELD_GRACE_MS (5 s), is closed. A DRAINING socket is never closed for how much it
//     asked for: a console's ~17 REQs arrive in one tick, and once the buffer passes high-water every later stream
//     pauses at its first item, so the instantaneous charge is the whole volume requested, whatever the read speed.
//   • RELAY-WIDE: MAX_CONNS is 5000 and there is deliberately no per-IP cap, so per-socket bounds alone let many
//     sockets hold memory. When a new charge takes the relay-wide total past WS_MAX_HELD_BYTES_ALL, sockets are EVICTED
//     (closed 1009) in order of LONGEST ESTIMATED TIME TO FINISH (unsent bytes ÷ drain rate over the last window; a
//     socket draining nothing first, oldest progress first among those) until the total fits — never the socket whose
//     charge crossed it, unless it alone holds more than the budget. An evicted socket's charge is credited at once, so
//     one eviction makes room for every REQ that arrived in the same tick. Ordering by time-to-finish rather than by
//     "least recent progress" means a trickler that reads a little often cannot look fresher than an honest bursty
//     tunnel that is mid-silence (re-audit F3).
//   • THE BUDGETS SCALE TO THE MACHINE: counted JSON bytes understate the parsed objects 2-4×, so relay-wide is
//     min(256 MB, RAM/16) and per socket min(128 MB, relay-wide/2) — 256/128 MB on a big server, ~60/~30 MB on a 1 GB Pi.
// Per-socket memory while paused is therefore ≤ the 16 MB hard cap in the buffer plus the unsent items it asked for —
// bounded by MAX_SUBS_PER_CONN × MAX_REQ_EVENTS and the scan allowance, held past WS_HELD_GRACE_MS only while draining,
// and ≤ WS_MAX_HELD_BYTES_ALL across the relay at every charge. Only WHEN is changed: what is sent, its order, the
// gates and the EOSE are not. The env overrides (RELAY_WS_*) exist for scripts/a-slow-reader-is-paused-not-dropped.test.mjs
// and scripts/a-slow-reader-cannot-hold-unbounded-memory.test.mjs; production uses the defaults. The admin-only /stats
// reports the relay-wide charge as backlog.heldBytes.
const _envInt = (k, d) => { const n = parseInt(process.env[k], 10); return n > 0 ? n : d; };
const _MiB = 1024 * 1024;
const WS_HIGH_WATER = _envInt('RELAY_WS_HIGH_WATER', 1024 * 1024);        // pause a backlog stream past 1 MB queued
const WS_LOW_WATER = Math.min(_envInt('RELAY_WS_LOW_WATER', 256 * 1024), WS_HIGH_WATER);   // resume below 256 KB
const MAX_WS_BUFFER = _envInt('RELAY_WS_HARD_CAP', 16 * 1024 * 1024);    // hard cap: past this, close (audit II's bound)
const WS_PAUSE_MS = _envInt('RELAY_WS_PAUSE_MS', 120000);                // least no-movement tolerance (raised by the last burst)
const WS_PROGRESS_WINDOW_MS = _envInt('RELAY_WS_PROGRESS_WINDOW_MS', 300000);  // the SLIDING window the floor is judged over…
const WS_PROGRESS_FLOOR = _envInt('RELAY_WS_PROGRESS_FLOOR', 2048);      // …in which at least this many bytes/s must have drained
const WS_MAX_STILL_MS = 5 * WS_PAUSE_MS;                                  // cap on the burst-earned tolerance (10 min by default)
const WS_BURST_GAP_MS = 1000;                                              // a silence this long ends a burst
const WS_HEARTBEAT_MS = _envInt('RELAY_WS_HEARTBEAT_MS', 25000);         // ping interval (a missed pong → terminate, see HEARTBEAT)
const WS_HELD_GRACE_MS = _envInt('RELAY_WS_HELD_GRACE_MS', 5000);        // over the per-socket bound AND undrained this long → close
const WS_MAX_HELD = _envInt('RELAY_WS_MAX_HELD', 4 * MAX_REQ_EVENTS);    // unsent events one socket may hold while not draining
// Scaled to the machine (counted JSON bytes understate the parsed heap 2-4x): 1/16 of RAM, at most 256 MB; per socket
// half that, at most 128 MB. 64 GB+ box → 256 / 128 MB; a 1 GB Pi → ~60 / ~30 MB.
const WS_MAX_HELD_BYTES_ALL = _envInt('RELAY_WS_MAX_HELD_BYTES_ALL', Math.min(256 * _MiB, Math.floor(totalmem() / 16)));   // every socket's together → evict
const WS_MAX_HELD_BYTES = _envInt('RELAY_WS_MAX_HELD_BYTES', Math.min(128 * _MiB, Math.floor(WS_MAX_HELD_BYTES_ALL / 2)));  // one socket, while not draining
let _heldBytesAll = 0;                                                      // relay-wide sum of every paused stream's unsent charge
const _heldSockets = new Set();                                             // sockets whose charge is > 0 (eviction candidates)
const WS_DRAIN_POLL_MS = 25;
const WS_SAMPLE_MS = Math.max(WS_DRAIN_POLL_MS, Math.floor(WS_PROGRESS_WINDOW_MS / 50));   // drain-history granularity
const WS_MAX_WINDOW_MS = Math.max(WS_PROGRESS_WINDOW_MS, 2 * WS_MAX_STILL_MS);           // longest the floor ever looks back
const WS_PING_FRAME = 2;                                                    // an empty server ping: 2 header bytes, unmasked
function _tooSlow(ws) { try { ws.close(1009, 'too slow'); } catch {} }
// Bytes this socket has handed to the kernel that are DATA: monotonic, wire bytes (after permessage-deflate), MINUS the
// heartbeat's own ping frames. A dead peer's kernel still accepts a 2-byte ping, so counting pings made every socket look
// like it was moving (re-audit of cd261dad, F1) — a ping is not progress.
function _drained(ws) { const s = ws._socket; return s ? Math.max(0, (s.bytesWritten || 0) - (s.writableLength || 0) - (ws._ctlBytes || 0)) : 0; }
// A burst = drain observed with no silence of WS_BURST_GAP_MS inside it. What it earns: the time an honest reader at the
// floor would need to move it, less the time it took — so a fast burst (a tunnel emptying its buffer) earns ~bytes/floor
// of silence afterwards, and a steady trickle below the floor earns nothing.
function _runTol(bytes, ms) { return Math.max(0, bytes * 1000 / WS_PROGRESS_FLOOR - ms); }
function _noteProgress(ws, now) {
  const d = _drained(ws), last = ws._lastDrained || 0;
  if (d > last) {
    if (now - (ws._progressAt || 0) >= WS_BURST_GAP_MS) {   // a new burst after a silence: remember what the last one earned
      ws._prevTol = ws._runEarns ? _runTol(last - (ws._runD || 0), (ws._progressAt || 0) - (ws._runT || 0)) : 0;
      ws._runD = last; ws._runT = now; ws._runEarns = !!ws._pausedOnce;   // only a burst that began after a pause earns
    }
    ws._lastDrained = d; ws._progressAt = now; ws._pauseDrainAt = now;
  }
  const sm = ws._samples;   // drain history of the current backlog episode, for the sliding floor and the eviction order
  if (sm && now - sm[sm.length - 1][0] >= WS_SAMPLE_MS) {
    sm.push([now, ws._lastDrained || 0]);
    while (sm.length > 1 && sm[1][0] <= now - WS_MAX_WINDOW_MS) sm.shift();
  }
  return d;
}
function _burstTol(ws) { return Math.min(WS_MAX_STILL_MS, Math.max(ws._prevTol || 0, ws._runEarns ? _runTol((ws._lastDrained || 0) - (ws._runD || 0), (ws._progressAt || 0) - (ws._runT || 0)) : 0)); }
// How long this socket may show NO drain before it counts as stopped: 120 s, or longer if its last burst earned it.
function _stillTol(ws) { return Math.max(WS_PAUSE_MS, _burstTol(ws)); }
// The latest history point at or before now-w, or null if the episode is younger than w.
function _sampleBefore(ws, now, w) {
  const sm = ws._samples; if (!sm || now - sm[0][0] < w) return null;
  let s = sm[0]; for (const x of sm) { if (x[0] <= now - w) s = x; else break; } return s;
}
// Recent drain rate in bytes/s: over the last window, or — if the episode is younger — since its first pause (what the
// kernel swallowed before that proves nothing, as for the burst tolerance).
function _recentRate(ws, now) {
  const sm = ws._samples; if (!sm) return 0;
  const s = _sampleBefore(ws, now, WS_PROGRESS_WINDOW_MS) || ws._pauseMark || sm[0], dt = now - s[0];
  return dt > 0 ? ((ws._lastDrained || 0) - s[1]) * 1000 / dt : 0;
}
// The relay-wide total has passed its budget because `newcomer` just added a charge: close sockets (never the newcomer)
// in order of LONGEST ESTIMATED TIME TO FINISH — unsent bytes ÷ recent drain rate; a socket draining nothing is
// infinite, ties broken by least recent progress — until it fits. An evicted socket's charge is credited AT ONCE (below),
// though the counters only return it on its poller's next tick: ws handles a console's ~17 REQs in one tick, and without
// the credit every later REQ in that tick still saw the relay over budget and evicted another socket, then closed the
// newcomer itself (re-audit of cd261dad, F2).
function _evictForRoom(newcomer) {
  let pending = 0; for (const s of _heldSockets) if (s._evicted) pending += s._heldBytes || 0;
  let over = _heldBytesAll - pending - WS_MAX_HELD_BYTES_ALL;
  if (over <= 0) return;
  const now = Date.now();
  for (const s of _heldSockets) if (s.readyState === 1 && s._drainTimer) _noteProgress(s, now);
  const victims = [..._heldSockets].filter(s => s !== newcomer && s.readyState === 1 && !s._evicted && s._heldBytes > 0)
    .map(s => { const r = _recentRate(s, now); return [s, r > 0 ? s._heldBytes / r : Infinity]; })
    .sort((a, b) => (b[1] - a[1]) || ((a[0]._progressAt || 0) - (b[0]._progressAt || 0)))
    .map(x => x[0]);
  for (const v of victims) { if (over <= 0) break; v._evicted = true; over -= v._heldBytes; _tooSlow(v); }
  if (over > 0) _tooSlow(newcomer);   // it alone holds more than the whole relay may: nobody else to make room
}
// One poller per socket, shared by all of its paused streams. Resolves each waiter true (drained) or false (socket gone,
// or closed by a guard above). Cleared on drain, on close, and by the 'close' handler.
function _drainPoll(ws) {
  const done = ok => { clearInterval(ws._drainTimer); ws._drainTimer = null; const w = ws._drainWaiters || []; ws._drainWaiters = []; for (const r of w) r(ok); };
  if (ws.readyState !== 1) return done(false);
  const now = Date.now();
  _noteProgress(ws, now);
  if (ws.bufferedAmount > MAX_WS_BUFFER || now - ws._pauseDrainAt > _stillTol(ws)) { _tooSlow(ws); return done(false); }
  // SLIDING floor: over the last window (twice any burst-earned silence, so a window always spans a silence AND the
  // drain after it), at least WS_PROGRESS_FLOOR bytes/s. Not averaged from the episode start: that credited the burst
  // the kernel swallowed at the start, which bought a trickler 35-85 min (re-audit of cd261dad, F3).
  const s = _sampleBefore(ws, now, Math.max(WS_PROGRESS_WINDOW_MS, 2 * _burstTol(ws)));
  if (s && ((ws._lastDrained || 0) - s[1]) * 1000 < WS_PROGRESS_FLOOR * (now - s[0])) { _tooSlow(ws); return done(false); }
  if ((ws._heldBytes > WS_MAX_HELD_BYTES || ws._held > WS_MAX_HELD) && now - ws._pauseDrainAt > WS_HELD_GRACE_MS) { _tooSlow(ws); return done(false); }
  if (ws.bufferedAmount <= WS_LOW_WATER) return done(true);
}
function _waitDrain(ws) {
  return new Promise(res => {
    (ws._drainWaiters || (ws._drainWaiters = [])).push(res);
    if (!ws._drainTimer) {
      const now = Date.now();
      _noteProgress(ws, now);   // what went out before this pause (the burst the kernel swallowed) is noted — but earns nothing
      if (!ws._pausedOnce) ws._pauseMark = [now, ws._lastDrained || 0];
      ws._pausedSince = now; ws._pauseDrainAt = now; ws._pausedOnce = true;
      ws._drainTimer = setInterval(() => _drainPoll(ws), WS_DRAIN_POLL_MS);
    }
  });
}
// Send items[i] with send(item) in order, pausing when the socket is backed up. wanted(item) is re-asked after every
// pause, so a stream whose subscription was CLOSEd or replaced while it waited stops instead of sending to it. Calls
// onDone() when every item has been offered — SYNCHRONOUSLY when no pause was needed, so a client that reads promptly
// sees exactly the old timing. onDone is never called if the socket closed or the stream was abandoned.
// size(item) is the item's serialized JSON length — what it costs to hold an unsent item (see above).
function pumpBacklog(ws, items, send, wanted, onDone, size) {
  let i = 0, held = 0, bytes = 0, sizes = null, base = 0, ended = false;
  // A backlog EPISODE starts when a socket with no stream in flight starts one; its drain history starts here.
  if (!ws._streams) { const now = Date.now(); ws._samples = [[now, Math.max(ws._lastDrained || 0, _drained(ws))]]; ws._pausedOnce = false; ws._pauseMark = null; ws._prevTol = 0; ws._runEarns = false; }
  ws._streams = (ws._streams || 0) + 1;
  // Returns whatever is still charged. Idempotent: the counters are zeroed as they are returned.
  const release = () => {
    if (!ended) { ended = true; ws._streams--; if (!ws._streams) { ws._samples = null; ws._epEndAt = Date.now(); } }
    if (held) { ws._held = (ws._held || 0) - held; held = 0; }
    if (bytes) { ws._heldBytes -= bytes; _heldBytesAll -= bytes; bytes = 0; }
    if (!(ws._heldBytes > 0)) _heldSockets.delete(ws);
  };
  // items[k] has been sent or skipped: drop it and stop charging for it.
  const settle = k => {
    if (sizes) { const s = sizes[k - base]; bytes -= s; ws._heldBytes -= s; _heldBytesAll -= s; held--; ws._held--; }
    items[k] = undefined;
  };
  const run = () => {
    let parked = false, finished = false;
    try {
      for (; i < items.length; i++) {
        if (ws.readyState !== 1) return;
        if (ws.bufferedAmount > MAX_WS_BUFFER) { _tooSlow(ws); return; }
        if (ws.bufferedAmount > WS_HIGH_WATER) {
          if (!sizes) {   // first pause: charge every item not yet sent
            base = i; sizes = new Array(items.length - i);
            for (let k = i; k < items.length; k++) bytes += (sizes[k - i] = size(items[k]));
            held = items.length - i;
            ws._held = (ws._held || 0) + held; ws._heldBytes = (ws._heldBytes || 0) + bytes; _heldBytesAll += bytes;
            _heldSockets.add(ws);
            if (_heldBytesAll > WS_MAX_HELD_BYTES_ALL) { _evictForRoom(ws); if (ws.readyState !== 1) return; }
          }
          parked = true;
          _waitDrain(ws).then(ok => { if (ok) run(); else release(); })
            .catch(e => { release(); try { console.error('[pumpBacklog]', (e && e.stack) || e); } catch {} });
          return;
        }
        const it = items[i];
        if (wanted(it)) send(it);
        settle(i);
      }
      finished = true;
    } finally { if (!parked) release(); }
    if (finished) onDone();
  };
  run();
}
let _gossipMergeBusy = false;   // one /relay-names/sync merge at a time (bounds unauthenticated schnorr-verify CPU)
server.on('upgrade', (req, socket, head) => {
  if ((req.url || '').split('?')[0] !== '/relay') { socket.destroy(); return; }
  if (wss.clients.size >= MAX_CONNS) { try { socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n'); } catch {} socket.destroy(); return; }   // SECURITY-AUDIT-2026-07-18 M1: shed new connections past the ceiling rather than exhaust FDs/memory
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
wss.on('connection', (ws, req) => {
  subs.set(ws, new Map());
  ws.isAlive = true;
  ws._progressAt = ws._runT = Date.now();   // backpressure: a fresh socket counts as having just made progress; its first burst starts now
  const _origSend = ws.send.bind(ws);
  ws.send = (data, ...a) => { _wsBytesOut += (typeof data === 'string') ? Buffer.byteLength(data) : (data && data.length) || 0; return _origSend(data, ...a); };
  // The host this client actually dialled, for the NIP-42 relay-binding check below. Cloudflare/Tailscale
  // tunnels forward the original Host, so this is the public name the member typed/was invited to.
  // AN IPv6-LITERAL HOST IS "[::1]:8000", AND SPLITTING ON ":" TURNS IT INTO "[". Audit 2026-09-02 #20.
  //
  // The auth binding below compares this against `new URL(relayTag).hostname`, which for an IPv6 literal is
  // "::1" WITHOUT brackets. So on any IPv6-addressed relay the two could never match and NIP-42 auth could
  // never succeed — every gated read (the roster, care records, a member's own DMs) silently returned
  // nothing, with "auth-failed: not addressed to this relay" as the only clue.
  //
  // Strip the port from the RIGHT (so "::1" survives), then the brackets. `/local-token` at :3455 has done
  // it this way all along; this is the one place that did not. A plain "127.0.0.1:8000" is unaffected — the
  // port strip is anchored at the end and there are no brackets to remove.
  ws._host = String((req && req.headers && req.headers.host) || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  ws._auth = null;                                    // pubkey once the client proves it via NIP-42 AUTH
  // per-connection inbound rate limit (CPU-DoS guard). EVERY counter starts at 0 (round 3f, R1; audit of 4bb1ed1): `a` was
  // left undefined, `undefined + 1` is NaN and `NaN > 10` is false, so the AUTH budget did not exist in a connection's first
  // second — measured: 500 AUTHs at connect, 244 verified and accepted.
  ws._rl = { n: 0, a: 0, f: 0, t: Date.now(), drop: 0, dt: Date.now() };
  ws._challenge = randomBytes(16).toString('hex');    // per-connection nonce
  // LAZY NIP-42: we do NOT challenge on connect (that made every member pay a slow auth round-trip).
  // We only send the AUTH challenge when a REQ actually tries to read invite-only content (below), so
  // ordinary public reads have zero auth overhead and invite-group members auth exactly when needed.
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    _wsBytesIn += (typeof raw === 'string') ? Buffer.byteLength(raw) : raw.length;
    // DoS guard: verifyEvent (schnorr) runs on every inbound EVENT, so an unthrottled flood — even of
    // forged events that get rejected — is a CPU-amplification vector. Cap inbound messages per
    // connection (~100/s, far above any legitimate client); persistent abuse closes the socket.
    const _now = Date.now();
    if (_now - ws._rl.t >= 1000) { ws._rl.t = _now; ws._rl.n = 0; ws._rl.a = 0; ws._rl.f = 0; }
    // PERSISTENT ABUSE CLOSES THE SOCKET — whatever the frames are (round 3f, R2; audit of 4bb1ed1). 5c35bfd parsed each
    // frame BEFORE counting it, so unparseable frames and non-arrays returned before any counter, and a CLOSE was never
    // counted at all: a flood of 50 KB garbage, or of CLOSEs, ran for ever where b102dc6 closed the socket. Now every frame
    // is counted before it is parsed — at most 300 a second of anything (a console opening a church sends ~100), and a
    // frame the relay cannot use (unparseable, not an array) counts as abuse outright. Abuse adds up; past 500 the socket
    // is closed (1008), as it always was. ONE FRAME IS EXEMPT FROM THE 300: an AUTH, looked at cheaply before parsing, so
    // a flood of anything else cannot starve the login (5c35bfd's fix) — it has its own budget of 10 a second instead.
    // ABUSE IS COUNTED OVER A WINDOW, NOT A LIFETIME (round 3g, finding 4; audit of b4b7277). The count never went down, so a
    // long-lived console that bursts now and then — 120 requests a second for half a minute, say — was eventually closed
    // as an abuser. It now starts again every 10 seconds: past 500 within one window is a flood, and is closed (1008).
    const _abuse = () => { if (_now - ws._rl.dt >= 10000) { ws._rl.dt = _now; ws._rl.drop = 0; } if (++ws._rl.drop > 500) { try { ws.close(1008, 'rate limit'); } catch (e) {} } };
    const _head = (typeof raw === 'string' ? raw : raw.subarray(0, 12).toString()).slice(0, 12);
    const _looksAuth = /^\[\s*"AUTH"/.test(_head);
    if (!_looksAuth && ++ws._rl.f > 300) {
      _abuse();
      // …AND A REQUEST OR AN EVENT PAST THE 300 IS ANSWERED, NOT DROPPED (round 3g, finding 4) — the silent drop 5c35bfd
      // removed at 100 had come back at 300: measured, 250 CLOSEs then 80 REQs left 30 REQs with no answer, and an EVENT
      // as the 301st frame got no OK. Only those two are worth the parse, and only until the socket is closed for abuse.
      if (ws.readyState === 1 && /^\[\s*"(REQ|EVENT)"/.test(_head)) {
        try {
          const m = JSON.parse(raw);
          if (Array.isArray(m) && m[0] === 'REQ' && typeof m[1] === 'string') ws.send(JSON.stringify(['CLOSED', m[1], 'rate-limited: too many messages — ask again in a moment']));
          else if (Array.isArray(m) && m[0] === 'EVENT' && m[1] && m[1].id) ws.send(JSON.stringify(['OK', m[1].id, false, 'rate-limited: too many messages — try again in a moment']));
        } catch (e) {}
      }
      return;
    }
    let msg; try { msg = JSON.parse(raw); } catch { _abuse(); return; }
    if (!Array.isArray(msg) || !msg.length) { _abuse(); return; }   // a non-array message (or empty) would throw at the destructure below
    const [type, ...rest] = msg;
    if (_looksAuth && type !== 'AUTH' && ++ws._rl.f > 300) { _abuse(); return; }   // it only LOOKED like an AUTH: counted after all
    // OVER THE LIMIT, SAY SO — AND NEVER LOSE A LOGIN (round 3e; audit of b102dc6). This dropped every frame past the
    // 100th in a second WITHOUT A WORD. A console opening a church sends more than that in its first second (measured:
    // 102 REQ/CLOSE frames before its AUTH), so the AUTH itself was dropped: no OK ever came, nostr-tools gave up on
    // the login for the life of the socket, and every private read on it waited for a login that could not happen —
    // the "name key never came back" stall in console-keys-follow-the-church-switch. Now:
    //   · AUTH and CLOSE are not counted against the 100: a CLOSE costs nothing, and AUTH has its own small budget
    //     (10 a second — one is all a client needs) because it is the frame every private read depends on;
    //   · a REQ past the limit gets CLOSED 'rate-limited:' and an EVENT gets OK false 'rate-limited:', so the client
    //     knows to ask again instead of waiting for an answer that will never come.
    // Persistent abuse still closes the socket — and since round 3f that is true of every kind of frame (see above).
    const _isAuth = type === 'AUTH', _isClose = type === 'CLOSE';
    const _over = _isAuth ? (++ws._rl.a > 10) : (!_isClose && ++ws._rl.n > 100);
    if (_over) {
      _abuse(); if (ws.readyState !== 1) return;
      try {
        if (type === 'REQ' && typeof rest[0] === 'string') ws.send(JSON.stringify(['CLOSED', rest[0], 'rate-limited: too many messages — ask again in a moment']));
        else if ((type === 'EVENT' || _isAuth) && rest[0] && rest[0].id) ws.send(JSON.stringify(['OK', rest[0].id, false, 'rate-limited: too many messages — try again in a moment']));
      } catch (e) {}
      return;
    }
    if (type === 'EVENT') {
      const evt = rest[0]; if (!evt || !evt.id) return;
      // NIP-01: a relay MUST verify the signature before storing/serving. Without this, anyone could
      // forge events under any pubkey (church/steward/member) — fake announcements, fake funds (with a
      // hostile lud16 to redirect giving), or flood forged events to evict real ones (MAX_EVENTS DoS).
      if (!verifyEvent(evt)) { ws.send(JSON.stringify(['OK', evt.id, false, 'invalid: signature failed'])); return; }
      // SAY WHICH REFUSAL THIS IS when the app can act on it. A care request whose id does not name its asker
      // comes from a build that predates self-naming ids, and the generic "not a member or not permitted"
      // sends that person off to check their connection when the truth is their app is too old. This is the
      // one screen where a misleading failure is least acceptable: somebody asking for help.
      if (!accept(evt, ws._auth)) {
        // `|| ''` — dtag() returns undefined for a validly-signed 1-element ["d"] tag, which nostr-tools
        // permits. A blocked member's event is refused before `d` is ever read, so this line was the first to
        // touch it: .startsWith on undefined threw, the process-level handler swallowed it, and the sender got
        // NO reply at all where the old code sent a refusal. Audit, 2026-08-28.
        const _rd = dtag(evt) || '';
        const _stale = evt.kind === 30078 && _rd.startsWith(CAREREQ_D) && !ID_OWNER_RE.test(_rd.slice(CAREREQ_D.length));
        // …and a document of a type the relay has NO rule for, from a MEMBER that is not a church or a network:
        // the member catch-all refused it (memberDocTypeOk). A stranger keeps the generic reason, which already
        // says "not a member". Named so a newer app publishing a type this
        // relay predates reads "this relay needs updating", not "you are not a member". Only claimed when
        // the relay really gates nothing by that name — a member refused a declared church-only type keeps
        // the generic reason, because that refusal came from that type's own branch.
        // WALL (2026-11-18): there is no network exemption here any more. A declared network key is no longer a member for the catch-all
        // (isMember lost `isNetwork`), so a key that is BOTH a member (MEMBERS) and a network was refused by memberDocTypeOk like any member
        // and is told so honestly. The old `_rIsNetwork` clause (AUDIT-undeclared-doc-types-2026-09-22 L1) excused exactly that key from
        // the "undeclared document type" reason and gave it the generic "not a member" sentence, which would now be a lie.
        const _undeclared = evt.kind === 30078 && MEMBERS.has(evt.pubkey) && !memberDocTypeOk(_rd) && !relayGatesType(_rd)
          && !CHURCH_PUBS.has(evt.pubkey);
        const _docCap = _lastRefusalDocCap;
        const _tooBig = _lastRefusalTooBig;
        rejectLog(evt, ws, _stale ? 'care request from a build that predates self-naming ids'
          : _undeclared ? 'undeclared document type ' + _rd.slice(0, 40) + ' from a member'
          : _tooBig ? 'finance attachment over the ' + Math.round(FIN_ATTACHMENT_MAX / 1024) + 'KB cap'
          : _docCap ? 'document limit reached for ' + (evt.pubkey || '').slice(0, 12)
          : 'not a member or not permitted for this group');
        ws.send(JSON.stringify(['OK', evt.id, false, _stale
          ? 'blocked: please update the app to ask for help — this version cannot send a request'
          : _undeclared ? 'blocked: undeclared document type — this relay has no rule for it, and a member may not write one'
          : _tooBig ? 'blocked: that receipt image is too large — please attach a smaller photo'
          : _docCap ? 'rate-limited: document limit reached — please contact a steward'
          : 'blocked: not a member or not permitted for this group']));
        return;
      }
      // Ephemeral identity-transfer (kind 20078): accept() let it through; it is delivered live to whoever subscribed on
      // its #p tag and is NEVER stored, never note()d, never push-notified, and not read-gated (the receiver is a browser
      // with no identity yet — the payload is NIP-44 sealed to its throwaway key).
      if (evt.kind === 20078) {
        ws.send(JSON.stringify(['OK', evt.id, true, '']));
        const _xj = JSON.stringify(evt);
        for (const [client, m] of subs) { if (client.readyState !== 1) continue;
          try { for (const [subId, filters] of m) if (matchAny(evt, filters)) client.send('["EVENT",' + JSON.stringify(subId) + ',' + _xj + ']'); }
          catch (err) { try { console.warn('[relay] xfer broadcast to one client failed', (err && err.message) || err); } catch {} }
        }
        return;
      }
      // NIP-17 gift-wrap flood control (finding 8). The stored wrap carries no sender, so the sender is limited HERE, on the
      // NIP-42 identity of the connection, per minute: in total, and per recipient.
      if (evt.kind === 1059 && !wrapRateOk(ws._auth, wrapRecipientHex(evt))) {
        rejectLog(evt, ws, 'gift-wrap rate limit');
        ws.send(JSON.stringify(['OK', evt.id, false, 'rate-limited: too many private messages — try again in a moment']));
        return;
      }
      // was this pubkey ALREADY a known member of the church it's posting to? MEMBER_DOCS is rebuilt from stored
      // docs, so this survives relay restarts — a boot re-announce won't re-alert the steward. Captured before note().
      const _mdD = (evt.tags.find(t => t[0] === 'd') || [])[1] || '';
      const wasMember = _mdD.startsWith(MEMBER_D) && (MEMBER_DOCS.get(_mdD.slice(MEMBER_D.length)) || new Set()).has(evt.pubkey);
      // …and, for the same reason and by the same means, what we knew about the EVENT a cancellation is for.
      // store.put() destroys the version it replaces and note() forgets the entry, both of them below this
      // line, so after either of those there is nothing left to address a cancellation notice to.
      const wasEvent = _mdD.startsWith(EVENT_D) ? (EVENT_AUDIENCE.get(_mdD.slice(EVENT_D.length)) || null) : null;
      // durable store handles replaceable dedup + smart retention (structure kept, oldest ephemeral culled).
      // 'have-newer' / 'duplicate' → acknowledge but don't re-broadcast.
      // A STORAGE FAILURE MUST NOT BE SILENT. store.put THROWS when the database cannot accept a write — a
      // full disk, a read-only volume, a per-file limit, a malformed image. That throw used to escape into the
      // process-wide uncaughtException handler, which logs and carries on BY DESIGN, so three things happened
      // at once: the event was lost, the client got NO reply at all (not a rejection — silence, so its publish
      // simply never completes and the app waits for ever), and /status kept answering ok:true, so a health
      // check, an uptime monitor and the control dashboard all stayed green. Measured: 44 events stored under
      // a 1 MB file ceiling, then 4 publishes that vanished with no reply and no operator signal anywhere
      // except one line on stderr. AUDIT 2026-08-02.
      let putRes;
      try { putRes = store.put(evt, resolveChurch(evt)); }
      catch (err) {
        STORE_DEGRADED = { at: Date.now(), why: String((err && err.message) || err).slice(0, 200) };
        try { console.error('[relay] STORAGE FAILURE — refusing writes:', STORE_DEGRADED.why); } catch (e) {}
        ws.send(JSON.stringify(['OK', evt.id, false, 'error: relay storage unavailable — nothing was saved']));
        return;
      }
      if (STORE_DEGRADED) STORE_DEGRADED = null;   // a write got through: whatever it was has cleared
      // AUDIT 2026-07-26 (CRITICAL): note() used to run BEFORE put(), so a write the relay then REFUSED had
      // already rewritten the live maps — MEMBER_DOCS, BLOCKED_BY, ADMITTED_BY, STEWARDS_BY, MINORS_BY,
      // GUARDIANS_BY, GROUP_MEMBERS, GROUP_VIS, ROSTER_PEOPLE. Replay is not author-gated (any socket may send
      // any validly signed event), so anyone holding a stale copy of a church doc could replay it and revert
      // authorization until the next restart re-ran hydrateMaps(): a removed member re-admitting themselves, a
      // revoked steward restoring their authority, a child's DM protections being stripped — and worst,
      // replaying a stale group doc put the attacker back in GROUP_MEMBERS, which canRead() consults, handing
      // them the READ history of an invite-only group. The store was always right; the running relay was not.
      if (putRes === 'stored') { note(evt); maybePushNotify(evt); }   // a membership/broadcast change takes effect for subsequent events (a steward's approval is receipted inside — ADMITTED_RECEIPTS). PHASE-2 PUSH HOOK: the ONE live new-message site — maybePushNotify picks contentless-push recipients here and ONLY here (note() also runs on sync/reconcile/import/boot replays, which would storm).
      // NIP-09 BEFORE the duplicate/have-newer early returns: a re-sent kind-5 comes back as 'duplicate', and
      // the old code returned on that without ever applying the deletion — so the second and every later
      // delivery of a deletion was a no-op. That is the usual case after a reconnect or a resync.
      // NOT before the 'future' return, though: a future-dated kind-5 is refused and never replicates, so
      // applying it would delete locally, tombstone permanently, and then ACK false — a divergence this relay
      // could never heal. AUDIT 2026-07-25.
      if (evt.kind === 5 && putRes !== 'future') applyDeletions(evt);
      // AUDIT-2026-07-24: a discarded write was ACKed as `OK … true`. A client that lost the newest-wins race
      // was told its edit saved; the next read showed the other version and looked like data loss. Say no.
      // LOG IT. Every other refusal lands in rejected.log; this one did not, and it is the one that shows a
      // steward a red "someone else saved a newer version" banner. When a brand-new church raised that banner
      // with nobody else editing (R5-5, 2026-08-19), the log held the accept() refusals and said nothing at
      // all about the conflict — so the only way to see it was a screenshot of the phone. A refusal nobody
      // records is a refusal nobody can diagnose.
      if (putRes === 'have-newer') { rejectLog(evt, ws, 'a newer version of this document is already stored'); ws.send(JSON.stringify(['OK', evt.id, false, 'invalid: a newer version of this is already stored — reload and edit again'])); return; }
      if (putRes === 'deleted') { ws.send(JSON.stringify(['OK', evt.id, false, 'blocked: this event was deleted by its author'])); return; }
      if (putRes === 'duplicate') { ws.send(JSON.stringify(['OK', evt.id, true, 'duplicate'])); return; }
      // NOT `invalid:` — the client classifier treats invalid/blocked/restricted as PERMANENT and drops the event
      // from the outbox on the first attempt. created_at is fixed at signing while the relay's clock advances, so
      // this is the one refusal here that fixes itself: the same event succeeds on the next retry. Marking it
      // permanent meant a cheap phone with no NTP failed to send EVERY message instead of every message landing a
      // minute later — the first audience, exactly. `error:` is NIP-01's catch-all and reads as transient.
      if (putRes === 'future') { ws.send(JSON.stringify(['OK', evt.id, false, 'error: timestamp is too far in the future — check this device’s clock'])); return; }
      if (evt.kind === 1059) { const _rh = wrapRecipientHex(evt); if (_rh) { try { store.capWrapsForRecipient([_rh, npubEncode(_rh)], WRAP_RECIPIENT_CAP); } catch (e) {} } }   // per-recipient cap, oldest-received out first
      if (++_putsSinceCull >= 256) { _putsSinceCull = 0; store.cull(); }   // E6: throttle the GROUP BY cull off the per-event hot path (was every stored event)
      maybePush(evt);   // notify the targeted member if this is a serving request
      maybePushJoin(evt, wasMember);   // notify the steward's phone if this is a fresh church join
      maybePushMessage(evt, ws._auth);   // notify on a new DM (recipient) or church announcement (members)
      maybePushSermon(evt);    // notify members when the church features a new sermon (video/audio)
      maybePushCancel(evt, wasEvent);   // notify an event's own audience when the church cancels it
      maybePushSafety(evt);    // safety check: alert members on open, nudge the creator on responses
      ws.send(JSON.stringify(['OK', evt.id, true, '']));
      let _evtJson = null;   // E6: serialize the event ONCE (lazily, on first match) and reuse for every matching subscriber — was N JSON.stringify(evt) for N subs
      // Per-client try/catch: a throw while matching ONE subscriber's filters used to abort the whole loop, so
      // every client after it in insertion order silently stopped receiving live messages while the relay
      // stayed up. Isolate each client — no single subscription may ever cost another member their delivery.
      for (const [client, m] of subs) { if (client.readyState !== 1) continue;
        try {
          for (const [subId, filters] of m) if (matchAny(evt, filters) && canRead(evt, client._auth)) { if (_evtJson === null) _evtJson = JSON.stringify(evt); client.send('["EVENT",' + JSON.stringify(subId) + ',' + _evtJson + ']'); }
        } catch (err) { try { console.warn('[relay] broadcast to one client failed', (err && err.message) || err); } catch {} }
      }
    } else if (type === 'REQ') {
      const subId = rest[0];
      let filters = rest.slice(1);
      if (filters.length === 1 && Array.isArray(filters[0])) filters = filters[0];
      if (filters.length > MAX_FILTERS_PER_REQ) { ws.send(JSON.stringify(['CLOSED', subId, 'invalid: too many filters'])); return; }
      const mysubs = subs.get(ws);
      if (!mysubs.has(subId) && mysubs.size >= MAX_SUBS_PER_CONN) { ws.send(JSON.stringify(['CLOSED', subId, 'rate-limited: too many subscriptions'])); return; }
      // Refuse a malformed filter at the door. matchFilter now treats one as matching nothing, but a client
      // that sent rubbish deserves to hear so, and an unstorable filter should never be retained at all.
      const badFilter = filters.find(f => !f || typeof f !== 'object' || Array.isArray(f)
        || ['ids', 'authors', 'kinds'].some(k => f[k] !== undefined && !Array.isArray(f[k]))
        || Object.keys(f).some(k => k[0] === '#' && !Array.isArray(f[k])));
      if (badFilter) { ws.send(JSON.stringify(['CLOSED', subId, 'invalid: malformed filter'])); return; }
      mysubs.set(subId, filters);
      // A REQ that REPLACES a subId whose EOSE is still held (audit 2026-11-11 F4) takes that EOSE with it: the held one
      // vouched for the OLD stream, and left listed it would be sent by its grace timer or by an AUTH replay's flush
      // before this stream's events — then this stream's own EOSE would be a second one. This stream's onDone re-holds
      // its own EOSE if it needs to.
      if (ws._pendingEose && ws._pendingEose.has(subId)) { const t = ws._pendingEose.get(subId); if (t) clearTimeout(t); ws._pendingEose.delete(subId); }
      // serve everything this connection may read now (blocked members withheld; invite-only group
      // messages withheld from non-members per NIP-42)
      let matched = []; const _seen = new Set(); let wantsSafeguard = false;
      let _reqEvents = 0;
      // Drawn from this CONNECTION's rolling allowance, not minted fresh per request — a per-request
      // budget bounds one question, not a thousand of them.
      const _scanBudget = scanAllowance(ws);
      // SECURITY-AUDIT-2026-07-20 C1: this branch used to carry a SECOND hand-maintained copy of canRead's
      // private-d-prefix list, purely to decide whether to challenge. Two lists that must agree is one list
      // too many — they had already drifted (canRead gated GUARDNOTICE_D, this one didn't), and every fix to
      // one silently half-applied. It is now derived from canRead itself: if we withheld a doc-or-DM from an
      // unauthenticated connection, challenge it so the legitimate owner can AUTH and have it replayed. Kind-1
      // is deliberately excluded — a broad query that merely happens to match an invite-only group message is
      // still NOT challenged, so ordinary reads pay no auth round-trip (the lazy-auth perf decision stands).
      // AUDIT-2026-07-27: challenge whenever we withhold ANYTHING from an unauthenticated reader, not only
      // kind-30078/4. Once kind-0/5/7 became member-gated, a member's own {kinds:[0]} REQ was withheld and
      // never challenged, so their app rendered a church with no names — a gate has to come with its prompt.
      scan: for (const f of filters) for (const e of store.query(f, _scanBudget)) { if (_seen.has(e.id)) continue; _seen.add(e.id); if (blockedBy(e.pubkey, owningChurch(e, (e.tags.find(t => t[0] === 'd') || [])[1] || ''))) continue; if (!canRead(e, ws._auth)) { if (!ws._auth) wantsSafeguard = true; continue; } matched.push(e); if (++_reqEvents >= MAX_REQ_EVENTS) break scan; }   // aggregate cap across ALL filters (DoS): a no-limit REQ can't materialize 32x10k events
      matched.sort((a, b) => (a.created_at || 0) - (b.created_at || 0));   // oldest→newest, matching the previous array delivery order
      // LAZY NIP-42: challenge ONLY when the REQ explicitly targets an invite-only group (a #t for an
      // invite group id). A broad query (e.g. #p:church) that merely happens to match an invite message
      // is NOT challenged — those messages are just silently withheld — so ordinary reads pay no auth cost.
      // Challenge when the REQ names a group whose messages we withhold from an unauthenticated reader: an
      // invite-only group, or (safeguarding) any group not marked child-safe. Without this the client would
      // just receive an empty room. Still filter-driven, so a broad query that merely happens to match such a
      // message is not challenged — the lazy-auth decision stands for ordinary browsing.
      // Challenge for ANY group we know, child-safe included. Child-safe rooms used to be excluded here because
      // they were served anonymously; now that they require membership like every other room, a member whose
      // client was never challenged would simply render an empty room forever. AUDIT-2026-07-27.
      const wantsInvite = !ws._auth && filters.some(f => Array.isArray(f['#t']) && f['#t'].some(t => (GROUP_VIS.get(t) === 'invite') || (GROUP_VIS.get(t) === 'team') || GROUP_CHURCH.has(t)));
      // Emergency-timing oracle: challenge from the FILTER (not only a found event) so an anon REQ for a safety d-tag
      // gets an identical AUTH whether or not a check is live — no "is this church under attack right now?" distinguisher.
      const wantsSafetyD = !ws._auth && filters.some(f => (f['#d'] || []).some(d => typeof d === 'string' && (d.startsWith(SAFETY_D) || d.startsWith(SAFE_D))));
      // A KEY ENVELOPE IS ASKED FOR BY ITS D-TAG, so the FILTER is the reason to challenge — whether or not a
      // document matched. Why this is needed: a church's key envelopes are private, but a BRAND-NEW church has
      // none yet, so nothing was withheld, no challenge was sent, and its console never signed in — which every
      // key it needs to mint (name, care, media, room, capability) requires (measured 2026-10-02). The same
      // shape as wantsSafetyD above: identical answer whether or not the document exists, so nothing is
      // learned from it, and nothing is read that was not readable: canRead is untouched, so this changes who is
      // ASKED to sign in, never who is SERVED. It costs one AUTH round-trip, only for a console or a member
      // asking for keys, who need to be signed in to use the answer anyway. The EOSE is not held (as for
      // wantsSafetyD): nothing was withheld, so the empty answer is not a lie.
      const wantsKeyD = !ws._auth && filters.some(f => (f['#d'] || []).some(d => typeof d === 'string' && KEY_ENVELOPE_D.some(p => d.startsWith(p))));
      // NIP-17 GIFT WRAPS (kind 1059) ARE ASKED FOR BY KIND, and the relay refuses a 1059 publish from an unauthed
      // socket. Without this, a member's FIRST-EVER DM (empty inbox: nothing to withhold) is never challenged, so
      // the sender could never auth to publish its wrap. Same shape as wantsKeyD: canRead is untouched, so this
      // changes who is ASKED to sign in, never who is SERVED; the EOSE is not held (nothing was withheld).
      const wantsWrap = !ws._auth && filters.some(f => Array.isArray(f.kinds) && f.kinds.includes(1059));
      if (wantsInvite || wantsSafeguard || wantsSafetyD || wantsKeyD || wantsWrap) { try { ws.send(JSON.stringify(['AUTH', ws._challenge])); } catch {} }   // safeguarding: challenge so a member's client auths + gets the lists (AUTH-success re-delivers)
      // NIP-01's `limit` is per-filter. Taking the MAX across the merged union meant a REQ mixing one limited
      // and one unlimited filter was bounded only by the 5,000 default — the shipped client sends two
      // 1000-limit DM filters and could receive 1000 total instead of 1000+1000. Sum the declared limits so a
      // multi-filter REQ still gets what each filter asked for, and an unlimited filter still caps at the max.
      const _lims = filters.map(f => f.limit || 0);
      const lim = _lims.every(l => l > 0) ? Math.min(MAX_REQ_EVENTS, _lims.reduce((a, b) => a + b, 0)) : Math.max(0, ..._lims);
      if (lim) matched = matched.slice(-lim);
      // BACKPRESSURE (see pumpBacklog): pause while the client catches up rather than buffer without bound or drop it.
      // `wanted` is identity on this REQ's filters, so a CLOSE or a replacing REQ for the same subId while we are
      // paused stops this stream — nothing more is sent for it, and no EOSE. Everything after the stream (the held or
      // immediate EOSE) runs from onDone, in the same order as before; with no pause it runs synchronously, as before.
      const _live = () => subs.get(ws) === mysubs && mysubs.get(subId) === filters;
      pumpBacklog(ws, matched, e => ws.send(JSON.stringify(['EVENT', subId, e])), _live, () => {
        if (!_live()) return;
        // AUDIT-2026-07-24 (root cause of a whole class of client-side data loss): when we WITHHELD private docs
        // from an unauthenticated connection, an immediate EOSE says "that is everything" — indistinguishable
        // from "this church has none". Clients then act on that emptiness destructively: mint a second care key,
        // republish a one-entry minors list over the real one, re-seed the finance book. We already challenge
        // here, so hold the EOSE until the AUTH round-trip resolves (the AUTH handler replays what was withheld
        // and then flushes these), or until a short timeout if the client never authenticates. A late EOSE is
        // ordinary; a premature one is a lie. NOT ["CLOSED", …, "auth-required: …"] — nostr-tools only recovers
        // from that when a per-subscription `onauth` is passed, which SimplePool's automaticallyAuth does not
        // set, so CLOSED would silently kill the subscription instead.
        if (wantsSafeguard && !ws._auth) {
          if (!ws._pendingEose) ws._pendingEose = new Map();
          const prev = ws._pendingEose.get(subId); if (prev) clearTimeout(prev);
          ws._pendingEose.set(subId, setTimeout(() => {
            if (ws._pendingEose) ws._pendingEose.delete(subId);
            if (ws.readyState === 1) { try { ws.send(JSON.stringify(['EOSE', subId])); } catch {} }
          }, EOSE_AUTH_GRACE_MS));
        // An AUTH that arrived while this stream was paused may still be replaying (itself paused): what it replays
        // for this subscription is what our EOSE vouches for, so let the replay's flush send it.
        } else if (wantsSafeguard && ws._replaying) { if (!ws._pendingEose) ws._pendingEose = new Map(); ws._pendingEose.set(subId, null);
        } else ws.send(JSON.stringify(['EOSE', subId]));
      }, e => JSON.stringify(e).length);
    } else if (type === 'AUTH') {
      // NIP-42: the client proves which pubkey it controls, so we can serve it invite-only group reads
      const evt = rest[0];
      try {
        const ch = evt && (evt.tags.find(t => t[0] === 'challenge') || [])[1];
        const fresh = evt && Math.abs(Math.floor(Date.now() / 1000) - (evt.created_at || 0)) < 600;
        // AUDIT-2026-07-24 (HIGH): NIP-42's ['relay', …] tag exists to bind an auth to ONE relay, and we never
        // read it. The client signs an auth for any relay in its pool, and invites carry ?relay= / ?relayname=
        // straight from a QR — so a hostile relay could open a socket to the church's real relay, harvest its
        // challenge, hand it to the member's app as its own, and replay the signed result to authenticate AS
        // that member: their DMs, the roster, care records. Require the tag to name the host this connection
        // was actually dialled on. (Tunnels forward the original Host, so this is the name the member used.)
        let boundToUs = false;
        try { const rt = evt && (evt.tags.find(t => t[0] === 'relay') || [])[1]; boundToUs = !!rt && !!ws._host && new URL(String(rt)).hostname.replace(/^\[|\]$/g, '').toLowerCase() === ws._host; } catch { boundToUs = false; }
        if (evt && evt.kind === 22242 && ch === ws._challenge && fresh && boundToUs && verifyEvent(evt)) {
          // ⚠ NO BAN CHECK HERE ANY MORE, and the owner took this decision on 2026-09-15. It read
          // `&& !BLOCKED.has(evt.pubkey)` — the merged list — and authentication is the one gate with NO
          // church in the picture, so the union was the only list it could consult. The effect was that one
          // church's ban stopped its subject signing in to the relay AT ALL, cutting them out of every other
          // congregation on the box before a single per-church rule was reached.
          // SECURITY-AUDIT-2026-07-06 H1 ("a BLOCKED pubkey must never satisfy a read gate") is NOT repealed:
          // it is enforced where it can name a church — canRead()/effMemberOf(), the REQ scan and the replay
          // below all ask blockedBy(pubkey, owningChurch(...)). Signing in now proves who you are; it grants
          // nothing on its own. Re-adding a union check here would undo the whole of this fix.
          ws._auth = evt.pubkey; ws.send(JSON.stringify(['OK', evt.id, true, '']));
          // now authed: replay everything the open subs were waiting on that the connection can NOW read
          // but could NOT while unauthed — invite-only group messages AND the safeguarding lists (minors/
          // approved/guardians). SECURITY-AUDIT-2026-07-06 H1: the old gate re-sent ONLY invite-group kind-1,
          // so a legitimately-authed member never received the safeguarding docs (the mirror silently
          // degraded). Re-send anything withheld-when-unauthed (`!canRead(e,null)`) — public events already
          // went out at REQ time, so `canRead(e,null)===true` skips them and no duplicate is sent.
          const mine = subs.get(ws);
          // SECURITY-AUDIT-2026-07-18 M1: ONE replay budget shared across ALL subs of this connection — was created
          // per-sub, so a connection holding the max subs could drive subs×300k row-parses on a single cheap AUTH.
          // Same allowance as a fresh REQ. This path runs right after a successful AUTH and replays what the
          // connection could not read before, so it is the one scan a legitimate member most needs to
          // complete — and by now they are authenticated, which is exactly when the cap is generous.
          const _replayBudget = scanAllowance(ws);
          // Collected first (same scan, same gates, same order), then sent through pumpBacklog so a large replay
          // pauses for a slow reader instead of closing it. Each item remembers the filters it was found for, so a
          // subscription CLOSEd or replaced while the replay is paused is skipped rather than sent to.
          // The collection is bounded by _replayBudget (the scan allowance above), like any REQ. It is NOT refused for
          // its size before sending (46b198c3 did that, and so refused a member who was reading normally — re-audit
          // 2026-11-11): it is charged, like any backlog, only for what is still unsent while it is paused.
          const _replay = [];
          if (mine) for (const [subId, filters] of mine) {
            const seen = new Set();
            for (const f of filters) for (const e of store.query(f, _replayBudget)) {
              if (seen.has(e.id)) continue; seen.add(e.id);
              if (blockedBy(e.pubkey, owningChurch(e, (e.tags.find(t => t[0] === 'd') || [])[1] || '')) || !canRead(e, ws._auth)) continue;
              if (!canRead(e, null)) _replay.push([subId, filters, e]);
            }
          }
          // The deferred EOSEs wait for the replay, not for their 2.5 s grace timer: if the replay has to pause, a
          // timer firing mid-replay would tell the client "that is everything" before the withheld docs arrive —
          // the premature EOSE AUDIT-2026-07-24 exists to prevent. Disarm them (the subIds stay listed) until it ends.
          if (ws._pendingEose) for (const [sid, t] of ws._pendingEose) { if (t) clearTimeout(t); ws._pendingEose.set(sid, null); }
          // _replaying counts replays still in flight. It is decremented exactly once per replay — when it ends, or when
          // pumpBacklog throws synchronously (before, a throw left it raised for ever, and every later safeguarding REQ
          // on this socket held its EOSE as null with no timer: re-audit of cd261dad, F5). The deferred EOSEs are
          // flushed only when the LAST replay ends: with two AUTHs in flight, the first to finish used to flush them
          // ahead of the second replay's items. A throw flushes nothing — what was withheld was not all sent, and an
          // EOSE would say it was.
          ws._replaying = (ws._replaying || 0) + 1;
          let _replayEnded = false;
          const _endReplay = flush => {
            if (_replayEnded) return; _replayEnded = true;
            if (--ws._replaying > 0 || !flush) return;
            // the replays are what the deferred EOSEs were waiting for — now the client really does have
            // everything it may read, so end those subscriptions' backlog honestly.
            if (ws._pendingEose) {
              for (const [sid, t] of ws._pendingEose) { if (t) clearTimeout(t); try { ws.send(JSON.stringify(['EOSE', sid])); } catch {} }
              ws._pendingEose.clear();
            }
          };
          try {
            pumpBacklog(ws, _replay, ([sid, , e]) => ws.send(JSON.stringify(['EVENT', sid, e])), ([sid, filters]) => subs.get(ws) === mine && mine.get(sid) === filters,
              () => _endReplay(true), it => JSON.stringify(it[2]).length);
          } catch (e) { _endReplay(false); throw e; }
        } else ws.send(JSON.stringify(['OK', (evt && evt.id) || '', false, boundToUs ? 'auth-failed: bad challenge or signature' : 'auth-failed: this auth is not addressed to this relay']));
      } catch { ws.send(JSON.stringify(['OK', (evt && evt.id) || '', false, 'auth-failed'])); }
    } else if (type === 'CLOSE') { subs.get(ws)?.delete(rest[0]); }
  });
  ws.on('close', () => { subs.delete(ws); if (ws._pendingEose) { for (const t of ws._pendingEose.values()) if (t) clearTimeout(t); ws._pendingEose.clear(); } if (ws._drainTimer) _drainPoll(ws); });   // _drainPoll on a closed socket clears the timer and releases every paused stream
});
// keepalive: ping every 25s so idle relay sockets stay open through the Tailscale Funnel / mobile NAT
// (otherwise live pushes silently stop until the client reconnects). Terminate sockets that miss a pong.
// ONE exemption (see HEARTBEAT under SEND BACKPRESSURE): a socket that had a backlog in flight when the missed ping was
// sent (a stream running, bytes still queued, or a backlog that ended within its tolerance) AND has moved real data — its own pings do not count — within its
// no-movement tolerance. Its ping sits behind that data, so a slow reader cannot answer in time; it is pinged again.
// Every other socket that misses a pong — an idle one above all — is terminated at once, so a dead idle peer goes
// within two intervals. (cd261dad counted the pings themselves as drain, so an idle dead peer was never terminated.)
const wsHeartbeat = setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) {
    _noteProgress(ws, now);   // every tick, so "drained recently" is known to within one interval
    if (ws.isAlive === false && !(ws._pingBacklog && now - (ws._progressAt || 0) <= _stillTol(ws))) { try { ws.terminate(); } catch {} continue; }
    // "in flight" includes a backlog that ENDED within the tolerance: its tail can still be downstream (a tunnel's buffer)
    // with this ping behind it — measured: a reader on an 800 KB/s link was terminated with 42 of 400 events still in transit.
    ws.isAlive = false; ws._pingBacklog = ws._streams > 0 || ws.bufferedAmount > 0 || now - (ws._epEndAt || -Infinity) <= _stillTol(ws);
    try { ws.ping(); ws._ctlBytes = (ws._ctlBytes || 0) + WS_PING_FRAME; } catch {}
  }
}, WS_HEARTBEAT_MS);
wss.on('close', () => clearInterval(wsHeartbeat));
const BIND_HOST = process.env.RELAY_HOST || '0.0.0.0';   // servers keep 0.0.0.0; the desktop app sets this explicitly (loopback unless the operator opts into LAN access — see relay-app/desktop/src-tauri/src/main.rs)
server.listen(PORT, BIND_HOST, () =>
  console.log(`TrinityOne gateway on http://${BIND_HOST}:${PORT}  (app + relay at /relay, ${store.count()} events loaded)` +
    // NOT "open relay" ANY MORE. This line said "write policy OFF (open relay — anyone may write)" long after
    // accept() started refusing every write from a box with no churches. An operator reading it would conclude
    // their unconfigured relay was permissive when in fact it keeps nothing at all.
    // NOT "set up in the control dashboard" EITHER. The panel adds a church that already exists, by npub; a NEW
    // church is created in the Steward console, and naming it there registers it here (2026-09-04). The owner's
    // first run of the real app (2026-09-22) followed the old line's advice and ended with no church.
    (CHURCH_PUBS.size ? `\n  write policy ON — ${CHURCH_PUBS.size} church(es), ${MEMBERS.size} members, ${BROADCAST.size} broadcast group(s)` : `\n  NO CHURCH CONFIGURED — this relay refuses every write until a church is created in the Steward console (http://localhost:${PORT}/steward.html), or an existing one is added by npub in the relay panel`) +
    `\n  setup / control:  http://localhost:${PORT}/relay-app/control.html` +
    `\n  admin token (needed to configure from another device): ${ADMIN_TOKEN}` +
    (!_strictWeb ? `\n  ⚠ CSP is LAX (unsafe-inline/eval) — served shells still carry in-browser Babel. Deploy a PRE-TRANSPILED build (or set STRICT_CSP=1) before go-live: the console holds the church key.` : '')));
// AND SAY WHERE IT WILL ANSWER. Held until the first public-address refresh lands so a Tailscale funnel box is
// not warned about a state it was never in. logDeclaredAddresses() dedupes, so this is normally the refresh's
// own line and this call is the belt to its braces.
_firstPublicRefresh.then(() => logDeclaredAddresses('startup')).catch(() => {});
// "Stay public": if the operator turned on the tunnel before, re-open it on boot (a fresh quick-tunnel URL) and
// re-point the relay's directory name at it — so a restart doesn't silently drop members' access.
// §2 FAST PATH: one quick re-open 2.5s after boot. This is a SINGLE attempt with no retry — if wifi/DNS
// is not ready that early on a real reboot, or cloudflared's one attempt hits a transient edge failure,
// it settles ok:false and the box would stay private with the flag still set (the measured reboot bug,
// 2026-11-03). The §2 SAFETY NET for that is the watchdog below: stay-public ON + no tunnel up => it
// OPENS one and keeps retrying (uplink-gated, backed off), so a missed/failed boot re-open self-recovers.
if (existsSync(TUNNEL_FLAG)) { setTimeout(() => { startCloudflared().then(r => console.log(r.ok ? `  tunnel re-opened: ${r.url}` : `  tunnel re-open failed: ${r.error || ''} (watchdog will retry)`)).catch(() => {}); }, 2500); }
// SPEC §2+§3: arm the self-healing tunnel supervisor. §3: on N consecutive external-probe failures of our
// OWN url (with a reachable control url) it heals a silently-dead tunnel (kill→respawn→reclaim). §2: when
// stay-public is on and no tunnel is up, it ensures one is opened. It is a no-op when stay-public is off
// and no tunnel is up, and its boot-grace + CF_STARTING-lock checks keep it from fighting the 2.5s boot
// re-open above. Timer is unref'd so it never holds the process open.
tunnelWatchdog.start();
// KEEP THE INSTALLER CURRENT ACROSS A CODE UPDATE. relay-update.sh unpacks with --exclude='relay/*', so a
// relay that has just updated its code is still handing out whatever APK it held before — this boot check is
// the moment that gap closes. Both timers are no-ops unless the operator turned SETTINGS.keepApkCurrent on,
// so a box nobody opted in for makes no outbound request here and downloads nothing, ever.
setTimeout(() => { apkAutoRefresh('boot').catch(() => {}); }, 3000).unref?.();
setInterval(() => { apkAutoRefresh('twelve-hourly check').catch(() => {}); }, 12 * 3600 * 1000).unref?.();
