// identity.src.js — TrinityOne self-custodial Nostr identity (bundled by esbuild → vendor/identity.js)
//
// Hard constraints honoured (see reference/trinityone-fellowship-spec.md §3, §13):
//   • Random entropy only — BIP-39 mnemonic, Nostr key via NIP-06 (m/44'/1237'/0'/0/0). No brainwallet.
//   • Native = OS secure store (Keystore/Keychain), never localStorage. Web/desktop persists the
//     seed in this browser's localStorage so the identity sticks across reloads (pilot trade-off).
//
// Exposes window.TrinityIdentity and dispatches a 'trinity-identity' event when it changes.
import { generateSeedWords, privateKeyFromSeedWords } from 'nostr-tools/nip06';
import { getPublicKey, generateSecretKey, finalizeEvent, verifyEvent } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
// deep subpath, NOT the `nostr-tools` barrel. AUDIT-2026-07-26 S7: `import { nip44 } from 'nostr-tools'` pulled
// the whole library into this bundle for one function — vendor/identity.js went 282 KB → 409 KB, and a full
// relay/WebSocket/fetch/NIP-05/LNURL/wallet stack became resident in the boot-critical module that owns the 12
// words. None of it was called. +127 KB on first launch is the opposite of the thin-pipe test. Every other
// import in this file was already a subpath; so is src/fellowship.src.js:8.
import { v2 as nip44v2 } from 'nostr-tools/nip44';
import { sha256 } from '@noble/hashes/sha2.js';
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import qrcode from 'qrcode-generator';

const STORE_KEY = 'trinityone.nostr.mnemonic';
// Optional "community PIN": when set, the seed is stored ONLY as this AES-GCM blob (the plaintext copy
// above is removed), so without the PIN the key can't load — the church community is unreachable and
// the app presents as a plain offline Bible reader (plausible deniability). OFF by default.
const ENC_KEY = 'trinityone.nostr.mnemonic.enc';
// The account's PUBLIC key, in the clear. Not a secret — it is published in every event this identity signs.
// It exists so a LOCKED phone can answer "do these twelve words belong to the account on this device?".
// Without it the lock screen cannot tell "let me back into MY account" from "replace this account with a
// different one", and importMnemonic destroys the stored key before anything is checked. 2026-08-05.
const PUB_KEY = 'trinityone.nostr.pub';
const COLORS = ['#5E8C6A', '#C2913A', '#C25A38', '#5360D6', '#1F9488', '#C24B7A'];

let memMnemonic = null;   // in-memory fallback (private mode / localStorage unavailable)
let webPersisted = false; // true once the seed is saved in THIS browser's localStorage
let sessionMnemonic = null;   // seed decrypted from the PIN blob, held in memory for THIS session only (never re-persisted as plaintext)
let _lockWork = Promise.resolve();   // the in-flight clearing of the remembered seed that lock() started — see lockSettled()

// ── phone-to-phone transfer (see beginTransfer/sealTransfer/acceptTransfer below) ──
const XFER_PREFIX = 'trinityone:xfer:';
let xferSk = null;   // the RECEIVING phone's throwaway private key. Memory only — never persisted, cleared after one use.
let linkSk = null;   // a BROWSER's throwaway private key for relay-mediated sign-in by QR. Memory only, one use.
const LINK_PREFIX = 'trinityone/link#';
let xferPending = null;   // { mnemonic, sas, npub } decrypted but NOT yet adopted — waiting on the member's check

// The check code both phones display.
//
// WHAT IT REPLACED, AND WHY (AUDIT-2026-07-26 S5). The first version was four characters derived from the
// receiving phone's public key alone: `A[h[i] % 32]` × 4 = exactly 2^20, as a pure function of a value that
// travels in the open. That is precomputable — grind ~5M keypairs once, index them by code, and you hold a
// keypair for every possible code forever. A hostile member could read the four characters off the new phone's
// screen, hold up a pre-ground QR that collides with them, and the old phone would display the SAME four
// characters while sealing the member's 12 words to the attacker's key. Both screens agreed, so the member was
// told everything was fine. The check was the entire integrity story of the transfer, and it was free to forge.
//
// This one is computed over the WHOLE TRANSCRIPT — the receiving key, the sending key, and the ciphertext —
// so it does not exist until both phones have actually exchanged, and neither side can steer it: the
// ciphertext carries a fresh random nonce from the sealing phone. Forging a match now means finding a
// 40-bit collision against a value you cannot see until the exchange has already happened.
//
// 40 bits, not 20: eight characters from a 32-letter alphabet. The alphabet divides 256 exactly, so `% 32`
// stays uniform, and 0/O and 1/I are left out because these are read aloud across a room.
function xferSas(recvPubHex, sendPubHex, ct) {
  const A = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const h = sha256(new TextEncoder().encode('trinityone/xfer/sas/v2\n' + String(recvPubHex) + '\n' + String(sendPubHex) + '\n' + String(ct)));
  let s = '';
  for (let i = 0; i < 8; i++) s += A[h[i] % A.length];
  return s.slice(0, 4) + ' ' + s.slice(4);   // two groups of four — easier to read out and to compare at a glance
}

// ── Community-PIN crypto — REUSED verbatim from the steward console (src/steward.src.js): PBKDF2
// (SHA-256, 210 000 iterations) → AES-GCM-256. No home-rolled crypto; identical blob shape {v,salt,iv,ct}. ──
const b64e = (u8) => btoa(String.fromCharCode(...u8));
const b64d = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
// SECURITY-AUDIT-2026-07-06 M11: the PIN is the ONLY secret over the at-rest seed blob, offline-brute-forceable
// on a seized device — so use a costlier KDF (600k, matching the backup file's floor; was 210k). The iteration
// count is STORED in the blob (`it`) so EXISTING blobs written at 210k still decrypt (o.it || legacy) and no
// member is ever locked out; only new/re-set PINs use the stronger cost.
const PIN_ITER = 600000;              // new blobs
const PIN_ITER_LEGACY = 210000;       // blobs written before this change (no `it` field)
async function deriveAes(pin, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iterations || PIN_ITER_LEGACY, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// localStorage[ENC_KEY] holds EITHER the full blob (web + legacy native) OR a {native:1} marker (native, M12).
// Its mere presence means "a PIN is set" — so hasEnc() stays synchronous and the boot/lock flow is unchanged.
function encMarker() { try { return JSON.parse(localStorage.getItem(ENC_KEY) || 'null'); } catch { return null; } }
function hasEnc() { try { return !!localStorage.getItem(ENC_KEY); } catch { return false; } }
// SECURITY-AUDIT-2026-07-06 M12: on native the encrypted seed blob lives in the OS hardware store (Keystore/
// Keychain), NOT a plain localStorage file — so a forensic image of the app's WebView storage never yields the
// ciphertext to brute-force offline; extracting it requires the device's hardware-bound key. localStorage keeps
// only a non-secret marker. Web/desktop keeps the blob in localStorage as before (no secure store there).
async function getEncBlob() {   // the {v,it,salt,iv,ct} object, or null
  const o = encMarker(); if (!o) return null;
  if (o.native && isNative()) {
    try { const { SecureStorage } = await import('@aparajita/capacitor-secure-storage'); const s = await SecureStorage.get(ENC_KEY); return s ? JSON.parse(s) : null; }
    catch (e) { console.warn('[identity] secure enc get failed', e); return null; }
  }
  return o.ct ? o : null;   // web / legacy-native: the full blob is right here in localStorage
}
// write the ciphertext blob to the hardware store, returning TRUE only if it durably landed (read-back verified).
// setPin MUST gate on this before dropping the plaintext, or a silent Keystore no-op would orphan the only key.
async function secureSetEnc(blobStr) {
  try {
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    await SecureStorage.set(ENC_KEY, blobStr);
    try { const v = await SecureStorage.get(ENC_KEY); if (v != null && v !== blobStr) return false; } catch (e) {}
    return true;
  } catch (e) { console.warn('[identity] secure enc set failed', e); return false; }
}
async function secureRemoveEnc() {   // drop the native blob (recovery / removePin); no-op on web
  if (!isNative()) return;
  try { const { SecureStorage } = await import('@aparajita/capacitor-secure-storage'); await SecureStorage.remove(ENC_KEY); }
  catch (e) { console.warn('[identity] secure enc remove failed', e); }
}
async function clearEnc() { try { localStorage.removeItem(ENC_KEY); } catch (e) {} await secureRemoveEnc(); }

// ── "Remember me on this device", 30 days (owner, 2026-08-05) ────────────────────────────────────────────
//
// WHAT THIS TRADES, stated plainly because the UI has to say it too. The PIN protects against SOMEBODY HOLDING
// THE PHONE. So remembering means, precisely: anyone who can unlock this phone can open your church. There is
// no version that keeps the protection and skips the PIN, because the PIN *is* the protection. It is still a
// reasonable thing to choose — people already trust their phone's own lock and biometrics with more than this —
// but the tickbox must say the consequence rather than "stay signed in".
//
// HOW IT IS BUILT, and the trap it must not fall into. The lock is armed by the mere PRESENCE of the encrypted
// blob (app/app.jsx's lockNow: `hasEnc() && !sessionMnemonic`). So "remembered" MUST mean sessionMnemonic is
// populated at boot — never that the blob is removed. Removing it would not open the lock, it would DELETE the
// lock, which is exactly the bypass fixed in 23f0798: the blob's absence lets anyone in, for ever, not just the
// person who ticked the box. Keeping the blob also means the PIN still works and turning the feature off needs
// no re-entry.
//
// The seed and its expiry live TOGETHER in the OS secure store. Putting the expiry in localStorage alone would
// let "clear site data" extend the window indefinitely — the one action a person trying to hide something is
// most likely to take.
//
// NATIVE ONLY. On web the seed would sit in localStorage, which is far weaker than a hardware-backed store, and
// the threat model here is a seized device.
const REMEMBER_KEY = 'trinityone.nostr.remember';
const REMEMBER_DAYS = 30;
const nowSec = () => Math.floor(Date.now() / 1000);
async function rememberRead() {   // → { m, until } or null. Never returns an EXPIRED record.
  if (!isNative()) return null;
  try {
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    const s = await SecureStorage.get(REMEMBER_KEY);
    if (!s) return null;
    const o = JSON.parse(String(s));
    if (!o || typeof o.m !== 'string' || !o.m || !(o.until > 0)) return null;
    // EXPIRY IS ENFORCED HERE, at the read, not by each caller. The 30-day bound is the whole reason the owner
    // chose this over "never ask again" — a phone lost and not missed quickly re-locks by itself — so it must
    // not depend on every future caller remembering to compare a timestamp. Clearing on the way out also means
    // a lapsed record stops being re-examined on every launch.
    if (o.until <= nowSec()) { await rememberClear(); return null; }
    return o;
  } catch (e) { console.warn('[identity] remember read failed', e); return null; }
}
// Returns TRUE only if it durably landed, read-back verified — the same discipline as secureSetEnc, and for the
// same reason in reverse: a caller told "remembered" that was not remembered sends the member away believing
// the phone will open, when in 30 days' time it will ask for a PIN they may no longer have written down.
async function rememberWrite(m, until) {
  if (!isNative()) return false;
  // The record carries the account it was made for, so a boot can tell whether it still belongs here.
  const payload = JSON.stringify({ m, until, pub: deriveProfile(m).pubkey });
  try {
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    await SecureStorage.set(REMEMBER_KEY, payload);
    const v = await SecureStorage.get(REMEMBER_KEY);
    if (v == null || String(v) !== payload) return false;
    return true;
  } catch (e) { console.warn('[identity] remember write failed', e); return false; }
}
// ── THE HOME-SCREEN WIDGET'S CHURCH SETTINGS LIVE OUTSIDE THE APP'S LOCK (reference/PLAN-phone-widget-2026-11-16.html
// §4b; AUDIT-phone-widget-c60c0f72 F1/F4). The widget may hold the church's npub and relay addresses only while
// "remember me" (or no PIN) holds, and app/screens-today.jsx writes them only then — but it can only clear them
// while Today is on screen. So the clear ALSO lives here, in rememberClear(), which every path that ends a
// remembered state reaches: lock (and "Lock now"), forgetDevice ("Ask for my PIN again"), setPin, removePin, a
// new or imported identity, a remembered record that expired or no longer matches the account. Leaving or
// switching church is the app's business, not identity's: app/app.jsx calls widgetForgetChurch() on that.
function _widgetPlugin() {
  try { const W = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.TrinityWidget; return W || null; } catch (e) { return null; }
}
function widgetClearChurch() {
  const W = _widgetPlugin();
  if (W && W.clearPrompt) { try { Promise.resolve(W.clearPrompt()).catch(() => {}); } catch (e) {} }
  // The widget's bare "N new messages" count (Direct Mode) rides this SAME lifecycle: it exists only while the key can be
  // read in the background, so every path that clears the church settings clears it too.
  if (W && W.clearMessageCount) { try { Promise.resolve(W.clearMessageCount()).catch(() => {}); } catch (e) {} }
  // iOS Keychain bg-copy (AfterFirstUnlock): remove it so the background reader cannot use a stale key.
  // On Android/web the plugin is absent and this is a no-op.
  try { const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.DirectPushBridge; if (P && P.deleteBgKey) Promise.resolve(P.deleteBgKey()).catch(() => {}); } catch (e) {}
}
// Today keeps an hourly probe throttle; this tells it the settings are gone so it writes them again WHEN ALLOWED
// (audit re-check R3). Today's re-run reads rememberedUntil(), so from rememberClear() this must fire only AFTER the
// remember record is really deleted — fired earlier, Today could read the old record and write the church back
// (audit re-check of 3ece67c6, S1).
function widgetSignalForgot() {
  try { window.dispatchEvent(new CustomEvent('trinity-widget-forgot-church')); } catch (e) {}
}
// For the app's church-change hook (app/app.jsx): nothing to wait for there.
function widgetForgetChurch() { widgetClearChurch(); widgetSignalForgot(); }
// A NEW ACCOUNT ON THIS PHONE — a DIFFERENT PERSON (regenerate, or importMnemonic of words that are not this phone's
// account: a handover to a young person, a reseat, another person's transfer) — does not inherit the previous
// person's opt-in: the widget is switched OFF and its data cleared (audit F4). The SAME adult coming back in with
// their own words (forgot-PIN unlock, their own transfer, their own backup) keeps it (audit re-check R2).
function widgetOffForNewAccount() {
  try { localStorage.removeItem('trinityone.widget'); } catch (e) {}
  // Direct Mode push rides the SAME consent lifecycle (audit 2026-11-23 B1): the previous person's opt-in
  // (sole writer: NotifSettingsScreen in app/screens-extras.jsx; sole reader beyond it: the background
  // reader's gate in plugins/trinity-directpush/js/bg-entry.js, same origin) must not carry onto a new person.
  try { localStorage.removeItem('trinityone.directpush.optin'); } catch (e) {}
  // iOS Keychain bg-copy: a new person must not inherit the previous person's AfterFirstUnlock key.
  try { const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.DirectPushBridge; if (P && P.deleteBgKey) Promise.resolve(P.deleteBgKey()).catch(() => {}); } catch (e) {}
  const W = _widgetPlugin();
  if (W && W.setEnabled) { try { Promise.resolve(W.setEnabled({ on: false })).catch(() => {}); } catch (e) {} }
  try { window.dispatchEvent(new CustomEvent('trinity-widget-changed', { detail: false })); } catch (e) {}
}
async function rememberClear() {
  try { widgetClearChurch(); } catch (e) {}   // at once: nothing should poll the church a moment longer than needed
  try {
    if (!isNative()) return;
    try { const { SecureStorage } = await import('@aparajita/capacitor-secure-storage'); await SecureStorage.remove(REMEMBER_KEY); }
    catch (e) { console.warn('[identity] remember clear failed', e); }
  } finally {
    try { widgetSignalForgot(); } catch (e) {}   // only once the record is gone (S1) — see widgetSignalForgot
  }
}
// WHOSE encrypted blob is on this device? Written by setPin. Absent on a device whose PIN predates this, and
// on the two recovery paths that rebuild the marker without knowing the account — callers must read that as
// "cannot prove it", never as "must be fine".
// WHICH ACCOUNT is on this phone, for the purpose of checking a typed recovery phrase against it?
//
// Two references, and a locked boot is why there are two. PUB_KEY is written by apply(), which runs whenever
// an identity loads — but NOT on a boot that is still PIN-locked, which is precisely when a member reaches
// for their 12 words. So a device that had a PIN set and never unlocked since had nothing to compare
// against, and the forgot-PIN panel promised a recovery the phone would then refuse.
//
// setPin now records the owner on the encrypted blob's own marker (finding 2), and that survives a locked
// boot. Devices whose PIN predates that still have neither, and for them the honest answer is an empty
// string — the caller must treat "no reference" as "cannot check", never as "must be fine". Guessing would
// let a valid phrase that is NOT this member's replace the account they meant to open.
function _recoveryReference() {
  let have = '';
  try { have = localStorage.getItem(PUB_KEY) || ''; } catch (e) {}
  if (!have) { try { have = encOwnerPub() || ''; } catch (e) {} }
  return have;
}
function encOwnerPub() {
  try { const o = JSON.parse(localStorage.getItem(ENC_KEY) || 'null'); return (o && o.pub) || null; } catch (e) { return null; }
}
// The remembered seed, but ONLY if it belongs to the account the encrypted blob holds.
//
// The audit found rememberClear() missing from importMnemonic() and setPin(), so a record could outlive the
// identity that made it and open the phone as that identity with no PIN. Both calls are now there — but the
// bug WAS a list of call sites being incomplete, and a fix shaped like a longer list fails the same way the
// next time this file grows. So the guarantee lives here instead: a record that does not match is inert
// however it survived, and is destroyed on sight rather than left to expire on time it may have plenty of.
//
// Fails CLOSED. No recorded owner, or no owner on the record, means the check cannot be made — and the cost
// of guessing wrong is somebody else's account opening without a PIN.
async function rememberedSeed() {
  const rec = await rememberRead();   // expiry is enforced in there
  if (!rec) return null;
  // WHOSE ACCOUNT IS THIS? Asked of the blob in the hardware store FIRST, the localStorage marker second.
  //
  // 74b1645 fixed the boot where the marker was lost OUTRIGHT (the orphan path rebuilds it from the blob). It
  // left the boot where the marker SURVIVES WITHOUT ITS OWNER: a `{v:2,native:1}` from an earlier recovery or
  // from unlock()'s M12 migration, with the later write that added `pub` lost to the same WebView flush race.
  // hasEnc() is true, so init() never reaches the orphan path, this read found no owner, failed closed, and
  // DELETED the record — "stay open" dead after one force-stop, exactly as reported.
  //
  // The blob's own `pub` is the better witness anyway: setPin and backfillEncOwner write it from the very
  // seed that is in the ciphertext beside it, in the store that survives. The marker is only a copy. The
  // property is unchanged — a record opens the phone ONLY if it names the account the encrypted blob holds:
  // no owner anywhere still refuses, a record naming another account still refuses, and if blob and marker
  // name DIFFERENT accounts we cannot tell which is true, so that refuses too.
  const marker = encOwnerPub() || '';
  const held = isNative() ? await orphanEncOwner() : '';
  const owner = (held && marker && held.toLowerCase() !== String(marker).toLowerCase()) ? '' : (held || marker);
  if (!owner || !rec.pub || String(rec.pub).toLowerCase() !== String(owner).toLowerCase()) {
    await rememberClear();
    return null;
  }
  return rec.m;
}
// native: is there an encrypted-seed blob in the hardware store with NO localStorage marker? (marker lost to a
// kill before flush). Only setPin writes this blob; removePin/recovery/regenerate all clearEnc() it — so an
// orphan can only mean "a PIN was set but the marker didn't persist", which init() recovers as a locked identity.
async function hasOrphanEncBlob() {
  try { const { SecureStorage } = await import('@aparajita/capacitor-secure-storage'); const s = await SecureStorage.get(ENC_KEY); return !!(s && String(s).indexOf('"ct"') >= 0); }
  catch (e) { return false; }
}
// …and WHO does that orphaned blob belong to? Since setPin started recording it alongside the ciphertext this
// is answerable, which is what lets the recovery below rebuild a COMPLETE marker instead of one the
// "stay open" record can never be checked against. Returns '' for a blob written before that, and the
// caller must treat that exactly as it always did — as "cannot tell", never as "must be fine".
// BACK-FILL THE OWNER ONTO A BLOB THAT PREDATES IT. Audit #5, and without this the "stay open" fix helped
// nobody who already had a PIN — which is every device in the pilot. `setPin` records the owner now, but a
// blob written by an earlier build has none, `orphanEncOwner()` answers '' for it, and the recovery path
// still rebuilds an anonymous marker: tick the box, one force-stop, locked and the record destroyed. The
// reported bug, unchanged, on exactly the phones that reported it.
//
// `unlock()` is the one place that holds both the blob and the seed, so it is the one place that can answer
// "whose is this?" without guessing. Called there, after a successful decrypt.
//
// NOTHING IS EVER REMOVED. secureSetEnc read-back verifies and returns false if the write did not land; on
// any failure we leave both copies exactly as they were, which is the state we came in with. The blob holds
// the only copy of the key, so the rule is add-or-leave, never replace-and-hope.
async function backfillEncOwner(m) {
  try {
    const ownerPub = deriveProfile(m).pubkey;
    if (!ownerPub) return false;
    if (!isNative()) {
      // web/desktop: the marker IS the blob. "Stay open" is not offered here, but a whole marker costs
      // nothing and keeps the two platforms answering the same question the same way.
      const o = encMarker();
      if (!o || o.pub === ownerPub) return false;
      try { localStorage.setItem(ENC_KEY, JSON.stringify({ ...o, pub: ownerPub })); } catch (e) {}
      return true;
    }
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    const raw = await SecureStorage.get(ENC_KEY);
    const blob = raw ? JSON.parse(String(raw)) : null;
    if (!blob || !blob.ct) return false;                      // nothing in the hardware store to back-fill
    if (blob.pub !== ownerPub) {
      const next = JSON.stringify({ ...blob, pub: ownerPub });
      if (!(await secureSetEnc(next))) return false;          // verified durable, or we change nothing at all
    }
    const mk = encMarker();
    if (!mk || mk.pub !== ownerPub) {
      try { localStorage.setItem(ENC_KEY, JSON.stringify({ v: 2, native: 1, pub: ownerPub })); } catch (e) {}
    }
    return true;
  } catch (e) { console.warn('[identity] could not record the blob owner', e); return false; }
}
async function orphanEncOwner() {
  try {
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    const s = await SecureStorage.get(ENC_KEY);
    const o = s ? JSON.parse(String(s)) : null;
    return (o && typeof o.pub === 'string' && o.pub) ? o.pub : '';
  } catch (e) { return ''; }
}
async function decryptEnc(pin) {   // returns the seed string, or throws on wrong PIN / damaged blob
  const o = await getEncBlob(); if (!o) throw new Error('no encrypted blob');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(o.iv) }, await deriveAes(pin, b64d(o.salt), o.it || PIN_ITER_LEGACY), b64d(o.ct)));
}

function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }

function profileFromPub(pubHex) {
  const h = hashStr(pubHex);
  return {
    pubkey: pubHex,
    npub: npubEncode(pubHex),
    // NO AUTO-GENERATED PSEUDONYM (2026-07-30, owner's call). This was "Anonymous " + a word from a pool, so a
    // member who had chosen nothing still appeared to have picked a name — which removed any reason to set a
    // real one and made anonymity the default posture. In a church the direction is the opposite: real names
    // encouraged, anonymity available and explicit. Empty means "not chosen"; the UI says so and offers to fix
    // it, rather than inventing an identity on the member's behalf. Their avatar (symbol + colour, hashed off
    // this same key) still tells them apart. See UNNAMED in src/fellowship.src.js.
    handle: '',
    color: COLORS[(h >>> 8) % COLORS.length],
  };
}

function isNative() {
  const c = window.Capacitor;
  return !!(c && typeof c.isNativePlatform === 'function' && c.isNativePlatform());
}

// ONE PIN RULE, AND IT FOLLOWS WHERE THE ENCRYPTED SEED LANDS — NOT WHICH SCREEN THE MEMBER CAME THROUGH.
//
// Owner decision, 2026-09-05 (reference/DOMAIN.md). The 8-digit floor exists to resist OFFLINE guessing,
// and offline guessing needs a copy of the blob:
//
//   native      setPin() puts the ciphertext in the hardware-backed store and leaves only {v,native,pub}
//               — a pubkey, no secret — in localStorage. An attacker must first run code AS THE APP on the
//               device to have anything to guess against, and the typing lockout is what applies. Six is
//               enough, and digits are fine: a longer PIN typed several times a day is the kind of friction
//               that makes people turn protection off altogether, which is strictly worse.
//   web/desktop no secure store, so the whole blob sits in localStorage. A million combinations is minutes.
//               The stricter floor is earned here, and only here.
//
// The defect this replaces was never the number. The setup wizard (app/identity.jsx) required 6 and said
// "digits are fine"; the settings sheet (app/identity-extras.jsx) refused all-numeric under 8. Two screens,
// two rules, and the one with the most reach had the weaker one. Both now call this.
//
// Returns '' when the PIN is acceptable, or the sentence to show the member. Provisional: the owner expects
// to revisit after the September 2026 pilot.
const PIN_MIN = 6;
const PIN_MIN_NUMERIC_SOFT = 8;   // web/desktop only
function pinRuleError(pin, native) {
  const p = String(pin || '');
  if (p.length < PIN_MIN) return 'Choose a PIN of at least ' + PIN_MIN + ' characters. Adding letters makes it much harder to guess.';
  const onDevice = (typeof native === 'boolean') ? native : isNative();
  if (!onDevice && /^\d+$/.test(p) && p.length < PIN_MIN_NUMERIC_SOFT) {
    // SAY WHY, NOT ONLY WHAT (sim 2026-10-02 #59). A member who tried six digits here, having been told six is
    // fine, got a bare "easy to guess" and no way to tell the rule from a bug. The reason is the storage: on a
    // phone the key sits in the secure store, in a browser it sits in this page's own storage.
    return 'In a web browser a PIN made only of numbers needs ' + PIN_MIN_NUMERIC_SOFT + '+ digits, because here your key is kept in the browser itself rather than in the phone’s secure store, so it is easier to guess. Use ' + PIN_MIN_NUMERIC_SOFT + '+ digits or add letters — the phone app accepts 6.';
  }
  return '';
}

// Native: OS secure store (Keychain/Keystore) -- the gold standard.
// Web/desktop: persist the seed in THIS browser's localStorage so the same identity (name,
// messages, synced data) returns across reloads. It never leaves the device; the app still
// pushes you to write down your 12 words. (The native app remains the more-secure option.)
function isEphemeral() { return !isNative() && !webPersisted; }
async function secureGet() {
  // When a community PIN is set, the seed lives ONLY in the encrypted blob. Return the in-memory copy
  // if we've unlocked this session; otherwise null (locked) — NEVER fall back to a plaintext store.
  if (hasEnc()) return sessionMnemonic;
  if (!isNative()) {
    try { const v = localStorage.getItem(STORE_KEY); if (typeof v === 'string' && v) { webPersisted = true; return v; } } catch (e) {}
    return memMnemonic;
  }
  try {
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    const v = await SecureStorage.get(STORE_KEY);
    return typeof v === 'string' ? v : null;
  } catch (e) { console.warn('[identity] secure get failed', e); return null; }
}
// Persist the plaintext seed. Returns TRUE only if it durably landed — callers that then delete another
// copy (removePin) MUST check this, or a silent native failure destroys the only durable copy of the key.
async function secureSet(mnemonic) {
  if (!isNative()) {
    memMnemonic = mnemonic;
    try { localStorage.setItem(STORE_KEY, mnemonic); webPersisted = true; return true; } catch (e) { webPersisted = false; return false; }
  }
  try {
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    await SecureStorage.set(STORE_KEY, mnemonic);
    // read-back: a Keystore that silently no-ops the write (known on some Androids after credential changes)
    // returns from set() without throwing — only a mismatched read exposes it. Get-throw stays lenient
    // (set didn't throw) so we don't report a false failure.
    try { const v = await SecureStorage.get(STORE_KEY); if (v != null && v !== mnemonic) return false; } catch (e) {}
    return true;
  } catch (e) { console.warn('[identity] secure set failed', e); return false; }
}
// remove every PLAINTEXT copy of the seed (web localStorage + native secure store). The encrypted
// blob is untouched. Called when a PIN is enabled so no readable key remains at rest.
async function secureRemove() {
  memMnemonic = null; webPersisted = false;
  try { localStorage.removeItem(STORE_KEY); } catch (e) {}
  if (isNative()) {
    try { const { SecureStorage } = await import('@aparajita/capacitor-secure-storage'); await SecureStorage.remove(STORE_KEY); }
    catch (e) { console.warn('[identity] secure remove failed', e); }
  }
}

function deriveProfile(mnemonic) {
  const sk = privateKeyFromSeedWords(mnemonic);      // Uint8Array (nostr-tools v2)
  const pub = getPublicKey(sk);                      // 32-byte x-only pubkey, hex
  return profileFromPub(pub);
}

async function init() {
  // Community PIN is on and we haven't unlocked this session → stay locked. Crucially, do NOT generate
  // a fresh key here (that would silently orphan the member's encrypted identity). No identity loads,
  // so Fellowship never gets a signing key and the app looks like a plain Bible reader.
  if (hasEnc()) {
    // "Remember me on this device". The encrypted blob is still here and still armed — this only restores the
    // in-memory seed the PIN would have produced, so the lock is OPENED rather than removed. If the 30 days
    // have passed we drop the record and lock normally; a window that quietly renewed itself would not be a
    // 30-day window. Any failure to read falls through to the lock, which is the safe direction.
    // rememberRead() refuses and clears an expired record, so a non-null answer is a live one by construction.
    const remembered = await rememberedSeed();   // live, AND belonging to the account this blob holds
    if (remembered) {
      sessionMnemonic = remembered;
      apply(deriveProfile(remembered), { ephemeral: false });
      return;
    }
    applyLocked(); return;
  }
  let mnemonic = await secureGet();
  if (!mnemonic) {
    // SECURITY-AUDIT-2026-07-06 M12 resilience: the localStorage marker may have been lost (app killed before the
    // WebView flushed it), but the encrypted seed is still safe in the hardware store. Recover the PIN-locked
    // identity instead of silently minting a new key. (In the pre-M12 design a lost blob meant the seed was gone.)
    if (isNative() && await hasOrphanEncBlob()) {
      // REBUILD THE MARKER WHOLE. Writing it without the owner is what killed "stay open": rememberedSeed()
      // has nothing to check the record against, fails closed, and deletes it. The owner now travels with the
      // ciphertext in the hardware store, so recovery can restore both halves. A blob written before that has
      // no `pub` and this behaves exactly as it did — no owner recorded, and the remember record refused.
      const who = await orphanEncOwner();
      try { localStorage.setItem(ENC_KEY, JSON.stringify(who ? { v: 2, native: 1, pub: who } : { v: 2, native: 1 })); } catch (e) {}
      // …and now the marker is whole, the remembered seed can be checked. Without this the recovered boot
      // ALWAYS locked, even holding a valid record — which is the reported bug.
      const rem = await rememberedSeed();
      if (rem) { sessionMnemonic = rem; apply(deriveProfile(rem), { ephemeral: false }); return; }
      applyLocked(); return;
    }
    // ⚠ A FAILED READ IS NOT AN EMPTY PHONE. `secureGet` ends `catch (e) { …; return null; }`, so a secure
    // store that THROWS answers exactly as it does when there genuinely is no account — and the next line
    // used to mint a fresh identity and write it over the top. The member opens the app as a brand-new
    // nameless person: no name, no churches, no history, and the seed that would have brought it back
    // overwritten. `secureSet`'s own comment already names the shape ("a Keystore that silently no-ops the
    // write, known on some Androids after credential changes"). Audit finding 2026-09-14.
    //
    // ⚠ THE PIN CASE WAS ALREADY SAFE — the orphan-blob branch above recovers a PIN-locked identity, which
    // is why this only ever bit a phone with NO PIN. That branch exists because of an earlier audit; this is
    // the same lesson applied to the other half.
    //
    // So: ask whether this phone has ever held an account before minting over it. `_recoveryReference()` is
    // the function that answers, and the comment above it already states the rule this path was breaking —
    // a missing reference means "cannot prove it", NEVER "must be fine". A phone that HAS a reference but
    // cannot read its seed is a phone with a broken store, not a new phone, and the honest answer is to say
    // so rather than to replace the person.
    if (isNative() && _recoveryReference()) {
      console.warn('[identity] this phone has held an account but its seed could not be read — refusing to mint over it');
      applyLocked();
      return;
    }
    mnemonic = generateSeedWords(); await secureSet(mnemonic);
  }
  apply(deriveProfile(mnemonic), { ephemeral: isEphemeral() });
}

function apply(profile, meta) {
  try { if (profile && profile.pubkey) localStorage.setItem(PUB_KEY, String(profile.pubkey)); } catch (e) {}
  window.TrinityIdentity.current = profile;
  window.TrinityIdentity.ephemeral = !!(meta && meta.ephemeral);
  window.TrinityIdentity.locked = false;
  window.dispatchEvent(new CustomEvent('trinity-identity', { detail: profile }));
}

// no usable identity in memory because a community PIN is set and hasn't been entered this session
function applyLocked() {
  window.TrinityIdentity.current = null;
  window.TrinityIdentity.ephemeral = false;
  window.TrinityIdentity.locked = true;
  // 'trinity-identity-lock' is the dedicated signal for the community gate; 'trinity-identity' (null)
  // keeps existing listeners (Fellowship re-derive, app idTick) in step.
  window.dispatchEvent(new CustomEvent('trinity-identity-lock', { detail: { locked: true } }));
  window.dispatchEvent(new CustomEvent('trinity-identity', { detail: null }));
}

window.TrinityIdentity = {
  pinRuleError,             // one rule, shared by the wizard and the settings sheet — see the block above
  current: null,
  ephemeral: false,
  locked: false,            // true when a community PIN is set and hasn't been entered this session
  ready: null,
  async regenerate() {
    const mnemonic = generateSeedWords();
    // a brand-new identity starts with no PIN — clear any stale lock so the fresh key persists plainly
    await clearEnc();   // M12: also drop the native SecureStorage blob, not just the localStorage marker
    await rememberClear();   // …and never leave the PREVIOUS identity's seed remembered on this device
    widgetOffForNewAccount();   // …nor the previous person's home-screen widget opt-in (audit F4)
    sessionMnemonic = null;
    await secureSet(mnemonic);
    apply(deriveProfile(mnemonic), { ephemeral: isEphemeral() });
    return window.TrinityIdentity.current;
  },
  copyNpub() {
    const np = window.TrinityIdentity.current && window.TrinityIdentity.current.npub;
    if (np && navigator.clipboard) navigator.clipboard.writeText(np).catch(() => {});
    return np;
  },
  // the current identity's 12-word recovery phrase (native: secure store; web: ephemeral)
  async exportMnemonic() { return secureGet(); },

  // ── PHONE TO PHONE ────────────────────────────────────────────────────────────────────────────────
  // Moving to a new phone used to mean reading 12 words off one screen and typing them into another.
  // This carries them across directly, and THE SECRET NEVER APPEARS ON EITHER SCREEN.
  //
  // The direction is deliberately reversed. The NEW phone shows a throwaway PUBLIC key; the OLD phone scans
  // it and encrypts the words to it (NIP-44, the same versioned encryption used everywhere else here). Anyone
  // photographing either screen gets a public key or a ciphertext — neither is worth anything. Only the new
  // phone holds the matching private key, and that key lives in memory for the length of the transfer only.
  //
  // We carry the MNEMONIC, not the raw signing key. NIP-49 is the standard for moving a key under a
  // passphrase, but it encrypts the 32 key bytes — a phone given only those could never show its owner their
  // 12 words again, so the account could never be backed up from it. The words are the recoverable thing.
  //
  // The check code is a short authentication string over the whole exchange (see xferSas above). It appears on
  // BOTH phones only once they have swapped codes, and the member compares them before the account is adopted.
  // Nothing is shown before that, because before that there is nothing either phone could honestly vouch for.
  beginTransfer() {
    xferSk = generateSecretKey();
    xferPending = null;
    return { qr: XFER_PREFIX + getPublicKey(xferSk) };
  },
  // OLD phone: seal this device's words to the new phone's scanned key.
  async sealTransfer(scanned) {
    const pub = String(scanned || '').trim().replace(XFER_PREFIX, '');
    if (!/^[0-9a-f]{64}$/i.test(pub)) throw new Error('That doesn’t look like a TrinityOne transfer code.');
    const m = await secureGet();
    if (!m) throw new Error('This phone’s account is locked — unlock it first, then try again.');
    const sk = generateSecretKey();   // throwaway SENDER key too, so the QR carries no hint of who this is
    const c = nip44v2.encrypt(m, nip44v2.utils.getConversationKey(sk, pub));
    const s = getPublicKey(sk);
    return { qr: JSON.stringify({ v: 1, t: 'trinityone/xfer', s, c }), code: xferSas(pub, s, c) };
  },
  // NEW phone: open the sealed reply. This decrypts and validates, then STOPS — it does not adopt the account.
  // The member has to see the check code match on both phones first, which is the entire reason there is one;
  // the previous version adopted silently the moment a payload decrypted, so a mismatched code arrived too
  // late to protect anything, and nothing ever showed them WHICH account they had just become.
  async acceptTransfer(scanned) {
    if (!xferSk) throw new Error('Start the transfer on this phone first.');
    let o = null;
    try { o = JSON.parse(String(scanned || '')); } catch (e) { o = null; }
    if (!o || o.t !== 'trinityone/xfer' || !/^[0-9a-f]{64}$/i.test(o.s || '') || !o.c) throw new Error('That QR isn’t a TrinityOne transfer.');
    let m = '';
    try { m = nip44v2.decrypt(o.c, nip44v2.utils.getConversationKey(xferSk, o.s)); }
    catch (e) { throw new Error('Couldn’t read that code — it was meant for a different phone.'); }
    m = String(m || '').trim().toLowerCase().replace(/\s+/g, ' ');
    // Validate BEFORE we show a check code and an account. A payload that opened but carries nothing usable is
    // a failure to report now, not after the member has confirmed it.
    if (!validateMnemonic(m, wordlist)) throw new Error('That code opened, but it didn’t carry an account.');
    xferPending = { mnemonic: m, sas: xferSas(getPublicKey(xferSk), o.s, o.c), npub: deriveProfile(m).npub };
    return { sas: xferPending.sas, npub: xferPending.npub };
  },
  // NEW phone: the member has compared the code on both screens and says they match. Only now do we become
  // that account. One-shot in both directions — the throwaway key and the held words are dropped here.
  async confirmTransfer() {
    if (!xferPending) throw new Error('Nothing to confirm — start the transfer again.');
    const m = xferPending.mnemonic;
    xferPending = null;
    xferSk = null;   // a scanned reply can never be replayed into a second device
    return window.TrinityIdentity.importMnemonic(m);   // validates the phrase again; clears any PIN
  },
  endTransfer() { xferSk = null; xferPending = null; },

  // ── RELAY-MEDIATED SIGN-IN: a browser with no account shows a QR, the member's phone scans it ──
  // Same payload and same check code as the phone-to-phone transfer, but the sealed words travel as an EPHEMERAL
  // relay event (kind 20078, d=trinityone/xfer, never stored) instead of a second QR, because a computer has no
  // camera pointed at the phone. The relay only ever sees ciphertext sealed to a throwaway key.
  // BROWSER: make the throwaway key and the QR text. `relayUrl` is the relay both sides will talk to.
  beginBrowserLink(relayUrl) {
    linkSk = generateSecretKey();
    const pub = getPublicKey(linkSk);
    return { pub, relay: relayUrl, qr: LINK_PREFIX + pub + '@' + relayUrl };
  },
  // BROWSER: wait for the phone's sealed event, open it, validate it. Does NOT adopt the account — the caller shows
  // `sas`, the member compares it with the phone, and only then calls confirmBrowserLink(mnemonic).
  // Anything that does not verify, is not addressed to us, or does not open is IGNORED (keep waiting) — a stranger
  // spraying junk at the relay must not be able to cancel a sign-in. Rejects on timeout (default 60s).
  awaitBrowserLink(relayUrl, throwawayPub, timeoutMs) {
    const limit = timeoutMs > 0 ? timeoutMs : 60000;
    return new Promise((resolve, reject) => {
      if (!linkSk || getPublicKey(linkSk) !== throwawayPub) { reject(new Error('Start the sign-in on this screen first.')); return; }
      const sk = linkSk;
      let ws = null, done = false, timer = null;
      const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { ws && ws.close(); } catch (e) {} fn(v); };
      timer = setTimeout(() => finish(reject, new Error('That code timed out \u2014 a fresh one is ready.')), limit);
      try { ws = new WebSocket(relayUrl); } catch (e) { finish(reject, new Error('Couldn\u2019t reach the relay.')); return; }
      ws.onopen = () => { try { ws.send(JSON.stringify(['REQ', 'link', { kinds: [20078], '#p': [throwawayPub] }])); } catch (e) {} };
      ws.onerror = () => finish(reject, new Error('Couldn\u2019t reach the relay.'));
      ws.onmessage = (m) => {
        let f = null; try { f = JSON.parse(m.data); } catch (e) { return; }
        if (!Array.isArray(f) || f[0] !== 'EVENT' || f[1] !== 'link' || !f[2]) return;
        const ev = f[2];
        try {
          if (ev.kind !== 20078 || !verifyEvent(ev)) return;
          if (!(ev.tags || []).some(t => t[0] === 'p' && t[1] === throwawayPub)) return;
          const o = JSON.parse(ev.content);
          if (!o || o.t !== 'trinityone/link' || !/^[0-9a-f]{64}$/i.test(o.s || '') || !o.c) return;
          const decrypted = nip44v2.decrypt(o.c, nip44v2.utils.getConversationKey(sk, o.s));
          if (!decrypted) return;
          finish(resolve, { sas: xferSas(throwawayPub, o.s, o.c), wrapped: decrypted, senderPub: o.s, relay: relayUrl });
        } catch (e) { /* not for us, or not decryptable: keep waiting */ }
      };
    });
  },
  // BROWSER: after user confirms SAS, wait for the phone to release the holdback key so the AES-wrapped
  // mnemonic can be decrypted. 15s timeout; on failure the browser mints a fresh QR. The orphaned blob
  // on the relay is cryptographically useless without the holdback key.
  awaitBrowserHoldback(relayUrl, throwawayPub, wrapped, timeoutMs) {
    const limit = timeoutMs > 0 ? timeoutMs : 15000;
    return new Promise((resolve, reject) => {
      if (!linkSk || getPublicKey(linkSk) !== throwawayPub) { reject(new Error('Start the sign-in on this screen first.')); return; }
      const sk = linkSk;
      let ws = null, done = false, timer = null;
      const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { ws && ws.close(); } catch (e) {} fn(v); };
      timer = setTimeout(() => finish(reject, new Error('Your phone couldn\u2019t finish \u2014 please try again.')), limit);
      try { ws = new WebSocket(relayUrl); } catch (e) { finish(reject, new Error('Couldn\u2019t reach the relay.')); return; }
      ws.onopen = () => { try { ws.send(JSON.stringify(['REQ', 'link-confirm', { kinds: [20078], '#p': [throwawayPub] }])); } catch (e) {} };
      ws.onerror = () => finish(reject, new Error('Couldn\u2019t reach the relay.'));
      ws.onmessage = (m) => {
        let f = null; try { f = JSON.parse(m.data); } catch (e) { return; }
        if (!Array.isArray(f) || f[0] !== 'EVENT' || f[1] !== 'link-confirm' || !f[2]) return;
        const ev = f[2];
        try {
          if (ev.kind !== 20078 || !verifyEvent(ev)) return;
          if (!(ev.tags || []).some(t => t[0] === 'p' && t[1] === throwawayPub)) return;
          const o = JSON.parse(ev.content);
          if (!o || o.t !== 'trinityone/link-confirm' || !o.hk) return;
          const hk = nip44v2.decrypt(o.hk, nip44v2.utils.getConversationKey(sk, o.s));
          if (!hk) return;
          const hkBytes = b64d(hk);
          crypto.subtle.importKey('raw', hkBytes, 'AES-GCM', false, ['decrypt']).then(aesKey => {
            const inner = JSON.parse(wrapped);
            crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(inner.iv) }, aesKey, b64d(inner.ct)).then(plainBuf => {
              let payload; try { payload = JSON.parse(new TextDecoder().decode(plainBuf)); } catch (e) { return; }
              if (!payload || !payload.mn) return;
              const w = String(payload.mn || '').trim().toLowerCase().replace(/\s+/g, ' ');
              if (!validateMnemonic(w, wordlist)) return;
              finish(resolve, { mnemonic: w, backedUp: payload.b || null, name: payload.n || '', avatar: payload.av || null, churchPub: payload.cp || null });
            }).catch(() => {});
          }).catch(() => {});
        } catch (e) { /* not for us: keep waiting */ }
      };
    });
  },
  // PHONE: scan the browser's QR, seal this account's words to its throwaway key, publish the ephemeral event.
  // Returns the check code for the phone to show. Throws if the QR is not ours or the relay refuses.
  async sendBrowserLink(scannedQr) {
    const q = String(scannedQr || '').trim();
    const m = /^trinityone\/link#([0-9a-f]{64})@(wss?:\/\/\S+)$/i.exec(q);
    if (!m) throw new Error('That doesn\u2019t look like a TrinityOne sign-in code.');
    const browserPub = m[1].toLowerCase(), relayUrl = m[2];
    const mn = await secureGet();
    if (!mn) throw new Error('This phone\u2019s account is locked \u2014 unlock it first, then try again.');
    const sk = generateSecretKey();
    const s = getPublicKey(sk);
    const ck = nip44v2.utils.getConversationKey(sk, browserPub);
    let b, n, av, cp; try { const cur = window.TrinityIdentity && window.TrinityIdentity.current; const np = cur && cur.npub; b = np && localStorage.getItem('trinityone.backedup.' + np); n = cur && cur.name; av = cur && cur.avatar; try { cp = window.Fellowship && window.Fellowship.churchPub; } catch (e2) {} } catch (e) {}
    const payload = JSON.stringify({ mn, b: b || undefined, n: n || undefined, av: av || undefined, cp: cp || undefined });
    const hk = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aesKey = await crypto.subtle.importKey('raw', hk, 'AES-GCM', false, ['encrypt']);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, new TextEncoder().encode(payload)));
    const wrapped = JSON.stringify({ iv: b64e(iv), ct: b64e(ct) });
    const c = nip44v2.encrypt(wrapped, ck);
    const ev = finalizeEvent({ kind: 20078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'trinityone/xfer'], ['p', browserPub]],
      content: JSON.stringify({ v: 1, t: 'trinityone/link', s, c }) }, sk);
    await new Promise((resolve, reject) => {
      let ws = null, done = false, timer = null;
      const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { ws && ws.close(); } catch (e) {} fn(v); };
      timer = setTimeout(() => finish(reject, new Error('The relay didn\u2019t answer \u2014 try again.')), 10000);
      try { ws = new WebSocket(relayUrl); } catch (e) { finish(reject, new Error('Couldn\u2019t reach the relay.')); return; }
      ws.onopen = () => { try { ws.send(JSON.stringify(['EVENT', ev])); } catch (e) { finish(reject, e); } };
      ws.onerror = () => finish(reject, new Error('Couldn\u2019t reach the relay.'));
      ws.onmessage = (x) => {
        let f = null; try { f = JSON.parse(x.data); } catch (e) { return; }
        if (Array.isArray(f) && f[0] === 'OK' && f[1] === ev.id) { if (f[2]) finish(resolve); else finish(reject, new Error('The relay refused it: ' + String(f[3] || ''))); }
      };
    });
    return { sas: xferSas(browserPub, s, c), holdbackKey: b64e(hk), senderSk: sk, browserPub, relayUrl };
  },
  // PHONE: after user confirms SAS match, publish the holdback key so the browser can decrypt the mnemonic.
  // Retries 3 times at 3s intervals. If all fail, throws so the caller can tell the user to start over.
  async releaseBrowserHoldback(holdbackKey, senderSk, browserPub, relayUrl) {
    const s = getPublicKey(senderSk);
    const ck = nip44v2.utils.getConversationKey(senderSk, browserPub);
    const hkEnc = nip44v2.encrypt(holdbackKey, ck);
    const ev = finalizeEvent({ kind: 20078, created_at: Math.floor(Date.now() / 1000), tags: [['d', 'trinityone/xfer-confirm'], ['p', browserPub]],
      content: JSON.stringify({ v: 1, t: 'trinityone/link-confirm', s, hk: hkEnc }) }, senderSk);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await new Promise((resolve, reject) => {
          let ws = null, done = false, timer = null;
          const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { ws && ws.close(); } catch (e) {} fn(v); };
          timer = setTimeout(() => finish(reject, new Error('timeout')), 10000);
          try { ws = new WebSocket(relayUrl); } catch (e) { finish(reject, e); return; }
          ws.onopen = () => { try { ws.send(JSON.stringify(['EVENT', ev])); } catch (e) { finish(reject, e); } };
          ws.onerror = () => finish(reject, new Error('relay error'));
          ws.onmessage = (x) => {
            let f = null; try { f = JSON.parse(x.data); } catch (e) { return; }
            if (Array.isArray(f) && f[0] === 'OK' && f[1] === ev.id) { if (f[2]) finish(resolve); else finish(reject, new Error(String(f[3] || 'refused'))); }
          };
        });
        return;
      } catch (e) {
        if (attempt < 2) await new Promise(r => setTimeout(r, 3000));
      }
    }
    throw new Error('Couldn\u2019t finish \u2014 please try again.');
  },
  // BROWSER: the member says the two check codes match. Only now do we become that account; the key is dropped.
  async confirmBrowserLink(mnemonic, backedUp, name, avatar, churchPub) {
    linkSk = null;
    const r = await window.TrinityIdentity.importMnemonic(mnemonic);
    if (backedUp) { try { const np = r && r.npub; if (np) localStorage.setItem('trinityone.backedup.' + np, backedUp); } catch (e) {} }
    if (name || avatar) { try { r.name = name || ''; r.avatar = avatar || null; window.TrinityIdentity.current = r; window.dispatchEvent(new CustomEvent('trinity-identity', { detail: r })); } catch (e) {} }
    return r;
  },
  endBrowserLink() { linkSk = null; },

  // restore an identity from a pasted 12-word BIP-39 phrase. RECOVERY ALWAYS WINS: importing clears any
  // community-PIN lock and restores the plaintext seed, so a forgotten PIN can NEVER trap the key —
  // Does this phrase belong to the account already on this phone? Returns 'match' | 'different' | 'unknown'.
  // 'unknown' means we have no stored public key to compare against (an identity created before 2026-08-05),
  // and the caller must treat it as 'different' — refusing to guess is the whole point.
    // Can this device check a recovery phrase at all? The panel asks BEFORE it promises anything, so a
    // member on a device with no reference is told the truth rather than typing their 12 words and learning
    // afterwards that it was for nothing.
    canRecoverWithWords() { return !!_recoveryReference(); },
    // WHO TO SAY YOU ARE, WHEN YOU CANNOT GET IN.
    //
    // The lock screen tells a member with no 12 words to "ask a steward — they can put you back in your place
    // under a new key", and the steward's re-seat needs the member's account code. That code lived only
    // inside the restore wizard, which sits behind the lock — so the one instruction the screen gave was the
    // one thing the screen made impossible. The member was told not to uninstall (correct: it erases the
    // account) and had nothing else to try.
    //
    // The account IS knowable while locked: PUB_KEY survives the lock wipe deliberately, which is the same
    // reference _recoveryReference() uses to check a typed phrase. It is a public key — showing it to a
    // steward reveals nothing that authenticating to a relay would not.
    lockedNpub() {
      const hex = _recoveryReference();
      if (!hex) return '';
      try { return npubEncode(hex); } catch (e) { return ''; }
    },
  whoseMnemonic(words) {
    const m = String(words || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!validateMnemonic(m, wordlist)) throw new Error('That doesn’t look like a valid 12-word recovery phrase.');
      const have = _recoveryReference();
    if (!have) return 'unknown';
    let got = ''; try { got = (deriveProfile(m) || {}).pubkey || ''; } catch (e) { return 'different'; }
    return got && got === have ? 'match' : 'different';
  },
  // UNLOCK — not replace. For the lock screen, where the member means "let me back into MY account".
  //
  // importMnemonic() below deletes the encrypted blob BEFORE it stores anything, which had two consequences on
  // that screen. A member typing a valid phrase that was not theirs destroyed the account they were trying to
  // open, with no undo, under copy saying "nothing else is lost". And because the lock is armed by the mere
  // PRESENCE of that blob (see lockNow in app/app.jsx), deleting it did not open the lock — it REMOVED it, so
  // any valid phrase at all walked past a locked phone and reached the notes, journal and outbox that
  // clearCommunityCache deliberately keeps. Found by adversarial review 2026-08-05.
  //
  // This refuses unless the phrase derives the key already on the device. Replacing an account is still
  // possible — through importMnemonic, behind the confirmation its other three callers already use.
  async unlockWithMnemonic(words) {
    const who = window.TrinityIdentity.whoseMnemonic(words);
    if (who !== 'match') { const e = new Error('Those words belong to a different account.'); e.notThisAccount = true; e.reason = who; throw e; }
    return window.TrinityIdentity.importMnemonic(words);
  },
  // the 12 words bring the identity back and turn protection off (the member can re-enable it after).
  // REPLACE semantics: this destroys whatever is on the device. Callers that mean "unlock" want
  // unlockWithMnemonic() above; callers that mean "replace" must confirm first, as three of them already do.
  async importMnemonic(words) {
    const m = String(words || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!validateMnemonic(m, wordlist)) throw new Error('That doesn’t look like a valid 12-word recovery phrase.');
    // Asked BEFORE anything is cleared: is this the person already on the phone? 'unknown' (no reference) counts as
    // a different person, the same way whoseMnemonic's other callers read it.
    let samePerson = false;
    try { samePerson = window.TrinityIdentity.whoseMnemonic(m) === 'match'; } catch (e) { samePerson = false; }
    await clearEnc();   // M12: also drop the native SecureStorage blob, not just the localStorage marker
    await rememberClear();   // this device is no longer that account — do not leave its seed remembered
    if (!samePerson) widgetOffForNewAccount();   // a DIFFERENT person does not inherit the widget opt-in (F4, R2)
    sessionMnemonic = null;
    await secureSet(m);
    apply(deriveProfile(m), { ephemeral: isEphemeral() });
    return window.TrinityIdentity.current;
  },

  // ───────────────────────── Optional community PIN (OFF by default) ─────────────────────────
  // hasPin(): a PIN blob exists.  isLocked(): a PIN is set and we haven't unlocked this session.
  hasPin() { return hasEnc(); },
  isLocked() { return hasEnc() && !sessionMnemonic; },
  // Turn protection ON: encrypt the current seed under the PIN, then wipe every plaintext copy.
  // Requires the seed to be available (identity unlocked / no prior PIN). Returns false if it can't.
  async setPin(pin) {
    if (!pin || pin.length < 6) return false;   // floor: the PIN is the only secret over the at-rest blob (audit #5); UI adds the all-numeric rule
    const m = sessionMnemonic || await secureGet();   // secureGet returns the plaintext seed while no blob exists yet
    if (!m) return false;
    await rememberClear();   // a record made before this PIN was set belongs to a state that no longer exists
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveAes(pin, salt, PIN_ITER), new TextEncoder().encode(m)));
    const ownerPub = deriveProfile(m).pubkey;
    // THE BLOB CARRIES ITS OWN OWNER, and this is the fix for "stay open doesn't stick" (2026-09-04).
    //
    // The owner's pubkey used to live ONLY in the localStorage marker below. That marker does not reliably
    // survive the app being killed — measured on a Pixel 10 Pro, lost on the first force-stop — and init()
    // then takes its orphan-recovery branch, which rewrites the marker WITHOUT the owner because it has no
    // way to know it. From that moment rememberedSeed() cannot verify the "stay open" record, fails closed,
    // and DELETES it. So the member ticks a box, is told it saved, and is asked for their PIN on the very
    // next launch — every time, for ever.
    //
    // Putting it here fixes the cause rather than teaching the recovery path to guess. A pubkey is not a
    // secret (it is in every event this identity signs), it rides in the same record as the ciphertext, and
    // the hardware store is the half that actually survives. An older blob has no `pub` and the recovery path
    // simply behaves as it does today — added, never repurposed.
    const blob = JSON.stringify({ v: 2, it: PIN_ITER, salt: b64e(salt), iv: b64e(iv), ct: b64e(ct), pub: ownerPub });   // M11: carries its iteration count
    if (isNative()) {
      // SECURITY-AUDIT-2026-07-06 M12: put the ciphertext in the hardware store, and CONFIRM it durably landed
      // BEFORE writing the marker or dropping the plaintext — a failed Keystore write leaves the plaintext seed
      // intact (the PIN simply isn't set), so the only durable copy of the key is never destroyed.
      if (!(await secureSetEnc(blob))) return false;
      // The marker records WHICH account this blob holds. Nothing secret — a pubkey is public — and it is the
      // only reference the boot path can consult without the PIN. Without it a remembered seed cannot be
      // checked against anything, which is how a record left by a previous identity came to open the phone as
      // that identity. The two recovery paths that also write this marker do NOT know the account (that is the
      // point of them), so they leave it absent and rememberedSeed() refuses rather than guesses.
      try { localStorage.setItem(ENC_KEY, JSON.stringify({ v: 2, native: 1, pub: ownerPub })); } catch (e) { return false; }
    } else {
      try { localStorage.setItem(ENC_KEY, blob); } catch (e) { return false; }   // web/desktop: no secure store — keep the blob in localStorage
    }
    sessionMnemonic = m;                 // stay unlocked for the rest of this session
    window.TrinityIdentity.locked = false;
    await secureRemove();                // drop the plaintext seed (web localStorage + native secure store)
    return true;
  },
  // Enter the PIN → decrypt into memory and light the identity back up (fires trinity-identity so
  // Fellowship re-derives the signing key). Returns true on success, false on a wrong PIN.
  async unlock(pin) {
    if (!hasEnc()) return true;
    let m; try { m = await decryptEnc(pin); } catch (e) { return false; }
    sessionMnemonic = m;
    window.TrinityIdentity.locked = false;
    apply(deriveProfile(m), { ephemeral: false });
    // SECURITY-AUDIT-2026-07-06 M12 migration: a PIN set before this change kept the blob in localStorage on
    // native. Now that we've unlocked (blob + pin in hand), move it into the hardware store and swap localStorage
    // to a marker — but only after the Keystore copy is verified durable, so the transition can't lose the key.
    try {
      const o = encMarker();
      if (isNative() && o && o.ct && !o.native) {
        const raw = localStorage.getItem(ENC_KEY);
        if (raw && await secureSetEnc(raw)) { try { localStorage.setItem(ENC_KEY, JSON.stringify({ v: 2, native: 1 })); } catch (e) {} }
      }
    } catch (e) {}
    // …and record WHOSE key this is, if the blob predates that being written. Without this the "stay open"
    // fix reaches only accounts whose PIN was set after it shipped — i.e. nobody currently in the pilot.
    await backfillEncOwner(m);
    return true;
  },
  // check a PIN with NO side effects (gates "turn off" / "change PIN")
  async verifyPin(pin) {
    if (!hasEnc()) return false;
    try { await decryptEnc(pin); return true; } catch (e) { return false; }
  },
  // Turn protection OFF: verify the PIN, restore the plaintext seed, remove the blob.
  async removePin(pin) {
    if (!hasEnc()) return true;
    let m; try { m = await decryptEnc(pin); } catch (e) { return false; }
    // Restore the plaintext seed FIRST and only drop the encrypted blob if that durably landed. If native
    // persistence fails, keep the blob + PIN + session so the key is never left with no durable copy.
    const saved = await secureSet(m);
    if (!saved) return false;
    await clearEnc();   // M12: also drop the native SecureStorage blob, not just the localStorage marker
    // No PIN left to skip, so a remembered copy is just a second plaintext seed at rest with nothing guarding
    // it. secureSet above already holds the durable copy.
    await rememberClear();
    sessionMnemonic = null;
    window.TrinityIdentity.locked = false;
    apply(deriveProfile(m), { ephemeral: isEphemeral() });
    return true;
  },
  // ── "Remember me on this device" (30 days). See the block by REMEMBER_KEY for what it trades. ──
  rememberDays: REMEMBER_DAYS,
  // Offer it only where it is honest to: native, and only once a PIN actually exists to be skipped.
  canRemember() { return isNative() && hasEnc(); },
  // Called AFTER a successful unlock, only when the member ticked the box. Reads the seed from this session
  // rather than taking it as an argument, so there is no way to remember a key that was never unlocked.
  async rememberDevice() {
    if (!isNative() || !hasEnc() || !sessionMnemonic) return false;
    return rememberWrite(sessionMnemonic, nowSec() + REMEMBER_DAYS * 86400);
  },
  // Turning it off must clear BOTH the stored seed and its expiry — they live in one record, so this does.
  // Does NOT lock the current session: the member is looking at the app, and throwing them out for changing
  // a preference would be its own bug. The next launch will ask for the PIN.
  async forgetDevice() { await rememberClear(); return true; },
  // The home-screen widget's church settings — cleared by the app when the member leaves or switches church
  // (app/app.jsx). Lock/forget/PIN changes clear them through rememberClear() above.
  widgetForgetChurch() { widgetForgetChurch(); },
  // For the profile screen: 0 when not remembered, else the unix second it lapses.
  async rememberedUntil() { const r = await rememberRead(); return (r && r.until > nowSec()) ? r.until : 0; },

  // Re-lock this session WITHOUT removing the PIN (forget the decrypted seed). Community becomes
  // unreachable until unlock() is called again.
  lock() {
    if (!hasEnc()) return false;
    sessionMnemonic = null;
    // "Lock now" must MEAN now. Leaving the remembered seed in place would re-open the account on the next
    // launch, so the one control a member reaches for when someone is about to pick up their phone would be
    // undone by restarting the app. Fire-and-forget: the in-memory seed is already gone above, so the lock is
    // effective immediately whatever the store does.
    // Kept, not dropped: "Lock now" restarts the app (owner, 2026-10-02) and a restart that beat this write
    // would boot straight back into the remembered account. lockSettled() hands the promise to the one caller
    // that has to wait for it. A rejection is swallowed HERE so an unwaited lock never raises an unhandled one.
    _lockWork = Promise.resolve(rememberClear()).catch(() => {});
    window.TrinityIdentity.locked = true;
    // best-effort forensic hygiene: drop cached community data if Fellowship is present
    try { if (window.Fellowship && window.Fellowship.clearCommunityCache) window.Fellowship.clearCommunityCache(); } catch (e) {}
    applyLocked();
    return true;
  },

  // Resolves once lock()'s clearing of the remembered seed has finished (immediately if nothing is pending).
  // Never rejects. The member app's "Lock now" waits on this before it restarts.
  lockSettled() { return _lockWork; },

  // steward onboarding: mint a NEW identity to hand to a member (does NOT touch yours)
  makeInvite() {
    const mnemonic = generateSeedWords();
    return { mnemonic, profile: deriveProfile(mnemonic) };
  },

  // render any string as a QR (SVG markup) — used for the steward invite
  //
  // ⚠ UTF-8, EXPLICITLY, AND THE DEFAULT DESTROYS NAMES. qrcode-generator's `stringToBytes` default is
  // `charCodeAt(i) & 0xff` — ONE LOSSY BYTE PER UTF-16 CODE UNIT — while every decoder in this product, and
  // every phone camera, reads byte mode as UTF-8. So without this line:
  //
  //     Milo -> 4d 69 6c 6f   "Milo"          (ASCII survives: UTF-8 and the default agree below U+0080)
  //     Zoë  -> 5a 6f eb      "Zo<invalid>"   (U+0080-U+00FF encodes, then fails the decoder's UTF-8 pass)
  //     安安  -> 89 89         garbage          (above U+00FF the character is GONE at ENCODE time)
  //     Даша -> 14 30 48 30   "0H0"           (…and can look like plausible ASCII on the way out)
  //
  // Measured 2026-09-12 through the real encoder, a real bitmap and the shipped vendor/jsqr.js: Zoë, José,
  // Müller, Ngô, Trần, مریم, علی and 安安 all decoded to the EMPTY STRING. It went unnoticed because the four
  // callers before 2026-09-12 all pass npubs, hex and URLs, which are ASCII; the fifth — the children's
  // check-in code in app/screens-today.jsx — is the first to put an arbitrary human NAME into a square, and
  // reference/DOMAIN.md plus the persecuted-church-first positioning make non-ASCII the AUDIENCE, not an
  // edge case. Round-tripped in scripts/a-childs-name-survives-the-square.test.mjs.
  //
  // Set per call rather than once at import: `qrcode` is a module-level singleton, so a stray `stringToBytes`
  // assignment anywhere else in the bundle would silently take this back, and this is the only place in the
  // member app that builds a QR.
  qrSVG(text) {
    try { qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8']; } catch (e) {}
    const qr = qrcode(0, 'M'); qr.addData(String(text || '')); qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  },
};

// ⚠ `settled` — HAS THE LOCK BEEN DECIDED, OR IS IT STILL A GUESS? `isLocked()` is
// `hasEnc() && !sessionMnemonic`, and on a "remember me" boot `sessionMnemonic` arrives only after
// `await rememberedSeed()` — a SecureStorage round trip. Until then the honest answer to "is this member
// locked?" is NOT "yes", it is "we do not know yet", and anything destructive keyed on that guess acts on
// a phone that never locked. app/app.jsx's locked-boot wipe did exactly that (item 7 of the 14-day audit,
// 2026-09-14): on a stay-open boot it fired at first render and destroyed every church cache for a member
// who had not seen a PIN screen — and offline the congregation then painted empty with nothing saying why.
//
// A PROMISE WAS NOT ENOUGH. `ready` already existed, but a React render cannot await it, so a synchronous
// caller had no way to ask. This flag is that question, answerable in a render.
// FALSE UNTIL init() HAS RUN TO COMPLETION, whichever branch it took — minted, unlocked, remembered or
// locked — and it stays true for the session. It says the question has been ANSWERED, never what the answer
// was: `isLocked()` is still the only thing that says whether the member is locked.
// CALLERS (rule 2): app/app.jsx, the `commLocked` wipe effect. Nothing else reads it.
window.TrinityIdentity.settled = false;
window.TrinityIdentity.ready = init()
  .catch(e => console.error('[identity] init failed', e))
  // …AND IT SETTLES EVEN WHEN init() THREW, which matters: a phone whose secure store throws would
  // otherwise leave this false for the session and never wipe on a genuinely locked boot — the mirror
  // defect (AUDIT-2026-07-28 F7), and the worse of the two on a seized device.
  // ⚠ THE `.catch` ABOVE IS WHAT GUARANTEES THAT, NOT THE `.finally`. The catch converts the rejection, so
  // `.then` here would behave identically — I wrote "this is why it is .finally and not .then" and it was
  // wrong; a sabotage swapping them came back green and was right to. `.finally` is kept because it states
  // the intent and survives the catch being narrowed later, which is the only way this could regress.
  .finally(() => { window.TrinityIdentity.settled = true; });
