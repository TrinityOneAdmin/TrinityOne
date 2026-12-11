// backup.jsx — encrypted file backup/restore for the member app + steward console.
// One passphrase-encrypted file (AES-GCM + PBKDF2 via WebCrypto) holds the recovery key + local data.
// Saved via the OS share sheet (Capacitor Filesystem+Share) so it lands in Drive/OneDrive/Files/etc.
// Restore reads the file back (plain <input type=file>) and re-applies. Exposes window.TrinityBackup.
(function () {
  const TE = new TextEncoder(), TD = new TextDecoder();
  // base64 of a buffer, CHUNKED. The obvious `btoa(String.fromCharCode(...bytes))` spreads EVERY byte as a
  // call argument, and a multi-hundred-KB payload — a church's finance book swept into its backup — overflows
  // the engine's argument/stack limit with a RangeError BEFORE any file is written, so the owner could not save
  // the file that carries their recovery key (Finding 8, 2026-11-05). Encoding in fixed 32 KiB slices keeps the
  // argument count per call small whatever the payload size. (unb64 below never spreads — `Uint8Array.from`
  // iterates its string argument — so it is already safe at any size and is left as it is.)
  const b64 = (buf) => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    const CH = 0x8000;   // 32 KiB per fromCharCode call — well under the argument limit of every engine we ship to
    for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(bin);
  };
  const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  // WebCrypto is only available in a secure context (https, or localhost). Over plain http on a LAN
  // (e.g. http://192.168.x) crypto.subtle is undefined — give a clear reason, not "importKey of undefined".
  function ensureCrypto() {
    if (!(typeof crypto !== 'undefined' && crypto.subtle)) {
      throw new Error('Backups need a secure connection. Open this over https (your church’s https link) — over plain http the browser disables encryption.');
    }
  }
  const KDF_ITER = 600000;   // legacy PBKDF2-SHA256 iteration count (older backups carry their own count)
  // Import 32 raw bytes as the AES-GCM key.
  async function importAesKey(raw) { return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }
  async function pbkdf2Key(pass, salt, iter) {
    const base = await crypto.subtle.importKey('raw', TE.encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter || KDF_ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  // SECURITY-AUDIT-2026-07-18: prefer memory-hard Argon2id (window.TrinityRecovery.argon2Raw, from noble-hashes)
  // for the derivation. PBKDF2 is GPU-friendly, so a short PIN on a cloud-stored backup would be cheap to
  // brute-force; Argon2id's memory-hardness is what makes a 6-digit PIN actually costly to crack offline. Falls
  // back to PBKDF2 only if the recovery bundle isn't present (so a backup can always be made).
  const haveArgon = () => !!(window.TrinityRecovery && window.TrinityRecovery.argon2Raw);

  // THE FLOOR LIVES HERE, not in the screens. It was stated three different ways across three call sites (6,
  // 6 and 4 characters) and enforced by none of them — encryptObj accepted "" and "a". A screen-level rule is
  // a suggestion; the file is made here.
  //
  // And it is a PASSPHRASE, not a PIN, because of what is inside: this file carries the member's twelve
  // words. Whoever opens it IS them — it unwraps the church's group keys from the relay, so one cracked file
  // opens the congregation's private conversations, not just one person's notes. The app told them to keep it
  // in a cloud drive, where an attacker guesses offline, on their own hardware, for as long as they like. A
  // six-digit PIN is minutes there. Four words are not.
  const PASS_MIN = 12;
  function checkPass(pass) {
    const p = String(pass == null ? '' : pass);
    if (p.length < PASS_MIN) throw new Error('Use a longer passphrase — at least ' + PASS_MIN + ' characters. Four random words is ideal, and easier to remember than a PIN. This file holds your account, so a short code is not enough.');
    if (/^\d+$/.test(p) && p.length < 20) throw new Error('An all-numbers code is quick to guess, even a long one. Add words or letters — four random words is ideal.');
    return p;
  }

  // MEASURED ON A REAL PHONE, and the reason this is NOT raised. An earlier version of this used 64 MiB / t=3
  // to make offline guessing costlier. On an Oppo CPH2477 — mid-range, not the cheapest device this product
  // targets — that took 14.9 SECONDS, against 2.8 seconds for the interactive profile below. Fifteen seconds
  // to save a backup and fifteen more to restore it is not a backup people will make; it pushes them to skip
  // it, and a backup nobody makes protects nobody.
  //
  // It is also the wrong lever. Attacker cost is dominated by the PASSPHRASE, not the KDF: moving from a
  // 6-digit PIN (about a million possibilities) to four random words (tens of trillions) multiplies the work
  // by millions, where 19 MiB → 64 MiB multiplies it by about three. checkPass above is what actually
  // protects this file; this only has to stay memory-hard so a GPU cannot parallelise the guessing cheaply.
  //
  // Note the code comment in src/recovery.src.js estimates ~600ms for this profile — that is a workstation
  // number. The phone is five times slower. Measure on a device before changing it.
  const BACKUP_ARGON = null;   // null → argon2Raw uses ARGON2_DEFAULT (19 MiB / t=2)
  // …and CLAMPED on the way back in, because these come out of an untrusted file. Unbounded, a crafted
  // envelope asking for 4 GiB kills the tab; a carefully-chosen 512 MiB just hangs a cheap phone.
  const clampArgon = (env) => ({
    t: Math.min(Math.max(parseInt(env && env.t, 10) || 2, 1), 8),
    m: Math.min(Math.max(parseInt(env && env.m, 10) || 19456, 8192), 262144),
    p: Math.min(Math.max(parseInt(env && env.p, 10) || 1, 1), 4),
  });

  async function encryptObj(obj, pass) {
    ensureCrypto();
    pass = checkPass(pass);
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const payload = TE.encode(JSON.stringify(obj));
    let env;
    if (haveArgon()) {
      const { raw, params } = await window.TrinityRecovery.argon2Raw(pass, salt, BACKUP_ARGON || undefined);
      const key = await importAesKey(raw);
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payload);
      env = { v: 2, app: 'trinityone-backup', kdf: 'argon2id', t: params.t, m: params.m, p: params.p, salt: b64(salt), iv: b64(iv), data: b64(ct) };
    } else {
      const key = await pbkdf2Key(pass, salt, KDF_ITER);
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payload);
      env = { v: 2, app: 'trinityone-backup', kdf: 'PBKDF2-SHA256', iter: KDF_ITER, salt: b64(salt), iv: b64(iv), data: b64(ct) };
    }
    return JSON.stringify(env, null, 0);
  }
  async function decryptStr(str, pass) {
    ensureCrypto();
    let env; try { env = JSON.parse(str); } catch { throw new Error('That isn’t a TrinityOne backup file.'); }
    if (!env || env.app !== 'trinityone-backup') throw new Error('That isn’t a TrinityOne backup file.');
    let key;
    if (env.kdf === 'argon2id') {
      if (!haveArgon()) throw new Error('This backup needs the recovery module — reopen the app and try again.');
      const { raw } = await window.TrinityRecovery.argon2Raw(pass, unb64(env.salt), clampArgon(env));
      key = await importAesKey(raw);
    } else {
      key = await pbkdf2Key(pass, unb64(env.salt), env.iter || 150000);   // legacy PBKDF2 backups still restore
    }
    let pt; try { pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.data)); }
    catch { throw new Error('Wrong passphrase, or the file is damaged.'); }
    return JSON.parse(TD.decode(pt));
  }

  // A RESTORE SHOULD RECOVER A CHURCH, NOT A ROUTING TABLE (closed-network plan C5).
  //
  // These keys say WHERE a congregation's data goes, and a backup file is the worst possible carrier for
  // that: stale on the way out (last year's list re-points a phone at an address the church has since left,
  // and the address may now belong to somebody else entirely) and untrusted on the way in — a crafted file
  // needs only to sit inside an allowed prefix to name a machine of its author's choosing. Nothing is lost
  // by leaving them behind: the relay list is rebuilt from the canonical pool and the church's own signed
  // membership document, which is the only thing entitled to decide it.
  //
  // `trinityone.relays` is simply ABSENT from MEMBER_PREFIXES below rather than named here — which also
  // keeps the C4 verified-set cache (`trinityone.relays.verified`, a prefix match) out of the file. The two
  // steward keys DO need naming, because they sit under `trinityone.steward`, which stays allowed.
  //
  // Applied on BOTH sides on purpose: excluded from the export so the addresses never leave the device, and
  // from the import so an older file that already carries them cannot write them.
  // The relay-address-gossip stores joined this list on 2026-10-23, for the reason the paragraph above gives
  // and one more: they are not merely stale on the way in, they are INSTRUCTIONS. `declined-relays` says
  // "never adopt this address", so a forged entry silently stops a church's console reaching its own box;
  // `adopted-relays` says "this row is mine to retire", so a forged entry lets the retire pass drop a row the
  // steward typed; `dead-relay-strikes` (added 2026-10-23) says "this address has already failed once", so a
  // forged entry retires a row on the FIRST answered failure instead of the second, undoing the guard that
  // stops a box being un-candidated for a moment's downtime. All three are rebuilt from the church's own
  // signed relay-net document, so nothing is lost by leaving them behind. See
  // src/steward.src.js:declineRelay and src/steward.src.js:DEAD_STRIKES_LS.
  //
  // `trinityone.relaydir` (the member's OWN churches' resolved relay addresses, written by refreshRelayDirectory in
  // src/fellowship.src.js) is excluded the same way `trinityone.relays.*` is: by ABSENCE from MEMBER_PREFIXES /
  // MEMBER_EXACT, not by being named here (ROUTING_KEYS holds only the `trinityone.steward.*` keys).
  const ROUTING_KEYS = new Set(['trinityone.steward.extra-relays', 'trinityone.steward.relay-names',
                                'trinityone.steward.adopted-relays', 'trinityone.steward.declined-relays',
                                'trinityone.steward.dead-relay-strikes',
                                // 2026-11-22: "this relay is OWED the church's safeguarding documents" — an instruction to
                                // prove, send to and then SIGN an address. A forged or stale entry must not ride in on a file.
                                'trinityone.steward.backfill-owed']);

  // THE PRELOAD SEED CACHES ARE REBUILT FROM THE RELAY ON EVERY OPEN, so a backup has no reason to carry them —
  // and three reasons not to, which is why they are excluded on BOTH sides exactly like ROUTING_KEYS. (1) SIZE:
  // the sealed finance book is capped at 3 MB and, sealed + base64, lands near 4 MB; swept into the backup it
  // blew `encryptObj`'s base64 step and the church-key backup threw before any file was written — the owner
  // could not save their recovery key (Finding 8, 2026-11-05). (2) PRIVACY: these hold a plaintext public-subset
  // naming who messages the church, who is admitted and who is bringing meals — a backup is cloud-stored, the
  // one carrier this file's own ROUTING_KEYS note refuses for sensitive data (Finding 6). (3) STALENESS: a
  // restored seed is overwritten by the relay on first open regardless. The sub-family tails (`.v2.`, the four
  // `care.` shapes) are matched too; `care\.` on its own would also catch a future non-seed `steward.care…` key,
  // so the four meal shapes are named. Member backups never match (these are all `trinityone.steward.*`).
  const SEED_CACHE_RX = /^trinityone\.steward\.(financebook|sgclear|minorslast|dmconvos|admitted|joinpolicy|stewardreqs|stats|activity|versebanner|groups\.v2|plans\.v2|devos\.v2|addr\.v2|members|care\.(needs|slots|skips|avail))\./;

  function snapshot(prefixes, exact) {
    const out = {};
    const ex = new Set(exact || []);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && !ROUTING_KEYS.has(k) && !SEED_CACHE_RX.test(k) && (ex.has(k) || prefixes.some(p => k.startsWith(p)))) out[k] = localStorage.getItem(k);
    }
    return out;
  }
  // AN UNTRUSTED FILE MAY NOT WRITE ANYWHERE IT LIKES. Export filtered by prefix; import filtered by nothing,
  // so a crafted backup could set ANY key — including the one that IS the identity on web/PWA
  // (trinityone.nostr.mnemonic) and the church key's encrypted blob. Worse, the "this will replace your
  // account" warning is keyed on the file's `identity` field, so an attacker simply omitted that field, wrote
  // the seed through `local` instead, and the member saw NO WARNING AT ALL. "Your steward has prepared your
  // restore file, the PIN is 123456" is not a hard sentence to say.
  //
  // Restoring through the same allowlist the export uses closes both: the identity can now only change via
  // the `identity` field, which is exactly what the confirm already guards.
  function restoreLocal(map, allow, exact) {
    const exSet = new Set(exact || []);
    // An exact-key allowance must stay exact on the way IN as well. Treating it as a prefix here would let a
    // crafted file write `trinityone.profiles` — overwriting the member's whole view of who is in their church
    // with names of an attacker's choosing. Import is the side that faces an untrusted file.
    const ok = (k) => (exSet.has(String(k)) || (allow || []).some(p => String(k).startsWith(p)))
      && !ROUTING_KEYS.has(String(k))                // never where a church's data goes — see ROUTING_KEYS
      && !/^trinityone\.nostr\.mnemonic/.test(k)    // never the seed, whatever the prefix list says
      // …and never a DEVICE-BOUND key wrap. church-key.enc is bound to the machine that wrote it: on web it is
      // ciphertext only that device's PIN opens, and on native it is merely the MARKER saying the real blob is
      // in this device's hardware store. Restoring another device's copy leaves the steward on "Console locked"
      // holding a PIN that cannot work, or pointing at a Keystore slot that was never written here. The
      // previous code wrote it and then deleted it a line later, which also took THIS device's marker with it —
      // finding K1. Excluding it here is the same rule as the seed, and it fixes old backup files too.
      && !/\.church-key\.enc$/.test(k)
      && !SEED_CACHE_RX.test(String(k));            // …and never a disposable preload seed — an OLDER file that
                                                    // already carries them must not write them back (Finding 6/8)
    let skipped = 0;
    Object.keys(map || {}).forEach(k => {
      if (!ok(k)) { skipped++; return; }
      try { localStorage.setItem(k, map[k]); } catch {}
    });
    return skipped;
  }

  // `trinityone.relays` was here and is deliberately gone — see ROUTING_KEYS above. It matched the relay
  // list AND the C4 verified-set cache, so a restored file used to hand a phone both a routing table and the
  // proofs that made it look already-checked.
  const MEMBER_PREFIXES = ['trinityone.mydata', 'trinityone.followedChurches', 'trinityone.activeChurch', 'trinityone.reminders', 'trinityone.onboarded', 'trinityone.dark', 'trinityone.theme', 'trinityone.settings'];
  // EXACT keys, never prefixes — and the difference is a privacy one, not a tidiness one.
  //
  // `trinityone.profile` is the member's OWN display name and avatar. It was never in the backup at all, so a
  // member who restored on a new phone came back cryptographically themselves and, to every human at their
  // church, "Anonymous". Measured 2026-08-17: a simulated member did the whole journey twice and got their
  // journal, church, plan and streak back — and no name. The screen one tap earlier promises "you come back as
  // the same person — your church will know you".
  //
  // It could not simply be added to the prefix list above, because `startsWith('trinityone.profile')` ALSO
  // matches `trinityone.profiles` — the cached directory of everyone else in the church, 8.4 KB of names bolted
  // to public keys in one measured instance. That would quietly turn a personal backup into a copy of the
  // congregation's roster, sitting in whatever cloud folder the member saved it to. Under this project's threat
  // model — a seized phone, a compelled account — that is a much worse bug than the one being fixed.
  const MEMBER_EXACT = ['trinityone.profile'];
  const STEWARD_PREFIXES = ['trinityone.steward'];

  async function collectMember() {
    let identity = '';
    try { identity = (window.TrinityIdentity && await window.TrinityIdentity.exportMnemonic()) || ''; } catch {}
    return { v: 1, app: 'trinityone', kind: 'member', createdAt: new Date().toISOString(), identity, local: snapshot(MEMBER_PREFIXES, MEMBER_EXACT) };
  }
  async function applyMember(obj) {
    // A MISSING `kind` IS NOT CONSENT. `obj.kind &&` treated a file with no kind at all as a member backup.
    if (obj.kind !== 'member') throw new Error(obj.kind ? ('That’s a ' + obj.kind + ' backup, not a member backup.') : 'That file doesn’t say what it is, so it isn’t safe to restore.');
    if (obj.identity && window.TrinityIdentity && window.TrinityIdentity.importMnemonic) {
      try { await window.TrinityIdentity.importMnemonic(obj.identity); } catch { throw new Error('The backup’s identity phrase is invalid.'); }
    }
    restoreLocal(obj.local, MEMBER_PREFIXES, MEMBER_EXACT);
  }
  const HELPERKEY_RX = /\.helperkey\./;
  function collectSteward() {
    let key = ''; try { key = (window.Steward && window.Steward.exportMnemonic && window.Steward.exportMnemonic()) || ''; } catch {}
    const local = snapshot(STEWARD_PREFIXES);
    // THE HELPER MARK NEVER TRAVELS (audit of 91a77fe7, NIT 1): trinityone.steward.helperkey.<key> means "THIS device minted
    // that key as a bare helper key", which no other device — and no later restore — can truthfully say.
    for (const k of Object.keys(local)) if (HELPERKEY_RX.test(k)) delete local[k];
    return { v: 1, app: 'trinityone', kind: 'steward', createdAt: new Date().toISOString(), churchKey: key, local };
  }
  // DEFERRED RESTORE. A file restore must NOT write steward localStorage keys until the PIN is set.
  // Without this, "Keep my current church" leaves the file’s network-keys and active-id on this device,
  // because discardUnsavedKey only clears the memory key — it cannot know what restoreLocal overwrote.
  //
  // Snapshot the current values before the restore, stash them, and put them back on discard.
  // On setPin success the stash is consumed, and restoreLocal runs then.
  let _restoreSnap = null;

  function applySteward(obj) {
    if (obj.kind !== 'steward') throw new Error(obj.kind ? ('That’s a ' + obj.kind + ' backup, not a church backup.') : 'That file doesn’t say what it is, so it isn’t safe to restore.');
    if (obj.churchKey && window.Steward && window.Steward.restoreKey) window.Steward.restoreKey(obj.churchKey);

    // Snapshot every steward key the file COULD overwrite, so we can put them back if the user chooses
    // "Keep my current church" at the PIN screen. The snapshot is taken BEFORE restoreLocal, not after.
    const before = snapshot(STEWARD_PREFIXES);

    // ALSO EXCLUDE two keys that restoreLocal’s general church-key.enc exclusion does not cover:
    //  - trinityone.steward.church-key: the LEGACY plain seed. Writing it makes _bootKeyState answer
    //    ‘plaintext’ on the next boot, hides the Back button, and blocks discardUnsavedKey.
    //  - trinityone.steward.church-key.removing: the removal breadcrumb. A crafted file carrying it
    //    puts this device into mid-removal state.
    const localFiltered = {};
    //  - trinityone.steward.helperkey.<key>: "this device minted that key as a helper key" (audit of 91a77fe7, NIT 1).
    //    restoreKey has just cleared it for the restored key; a file written by an older build must not put it back.
    const STEWARD_EXCLUDE = /\.church-key$|\.church-key\.removing$|\.helperkey\./;
    for (const [k, v] of Object.entries(obj.local || {})) {
      if (!STEWARD_EXCLUDE.test(k)) localFiltered[k] = v;
    }

    // Merge network-keys by pub rather than overwriting: the file’s networks are added alongside this
    // device’s own, so neither side loses keys. De-duplicate by pub, with this device’s copy winning
    // (it was created here and may hold a fresher name).
    const NK = 'trinityone.steward.network-keys';
    try {
      const mine = JSON.parse(before[NK] || '[]');
      const theirs = JSON.parse((localFiltered[NK]) || '[]');
      if (Array.isArray(mine) && Array.isArray(theirs)) {
        const byPub = new Map();
        for (const r of theirs) if (r && r.pub) byPub.set(r.pub, r);
        for (const r of mine) if (r && r.pub) byPub.set(r.pub, r);   // mine wins
        localFiltered[NK] = JSON.stringify([...byPub.values()]);
      }
    } catch {}

    restoreLocal(localFiltered, STEWARD_PREFIXES.concat([]).filter(Boolean));
    _restoreSnap = before;
  }

  // Called from discardUnsavedKey’s event listener to undo a file restore that was abandoned at the
  // PIN screen. Puts back every steward key to its pre-restore value.
  function _undoStewardRestore() {
    if (!_restoreSnap) return;
    const snap = _restoreSnap; _restoreSnap = null;
    // Restore every key that was in the snapshot, and remove any new keys the file added.
    // Walk current steward keys and remove those not in the snapshot.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && STEWARD_PREFIXES.some(p => k.startsWith(p)) && !(k in snap)) {
        try { localStorage.removeItem(k); } catch {}
      }
    }
    // Restore the snapshot values.
    for (const [k, v] of Object.entries(snap)) {
      try { localStorage.setItem(k, v); } catch {}
    }
  }

  // Consume the snapshot on a successful setPin (the restore is committed).
  function _commitStewardRestore() { _restoreSnap = null; }

  // SAVE THE ENCRYPTED TEXT — AND NEVER REPORT A SAVE THAT DID NOT HAPPEN.
  //
  // Measured on the OPPO (2026-08-16): an `<a download>` click inside the Capacitor WebView produces NO FILE
  // ANYWHERE. Not in Downloads, not in Documents, not in app storage — nothing, and no error. This function
  // returned `{ saved: true, where: 'downloads' }` from exactly that path, so every caller then marked the
  // member as backed up (silencing the backup nudge) and told them the file was safe. That is the worst
  // failure this feature can have: the member believes they hold a copy of their account, and does not.
  //
  // The second half is the share sheet. It was the ONLY thing the default path did, and it wrote its copy to
  // CACHE — which Android clears whenever it likes. So a member who opened "Save a backup", saw a share sheet
  // and dismissed it (or whose chosen app quietly failed) ended with nothing on the phone, while the app said
  // "Backup created". Three of the four callers of this function passed no mode and therefore took that path,
  // including the CHURCH key backup. Owner-reported as "back up to device doesn't actually download".
  //
  // So: on native we now always write a durable copy to DOCUMENTS first, and the share sheet becomes an
  // OFFER on top of a file that already exists. Dismissing it is no longer a silent loss. And where nothing
  // can be written at all, this throws — a caller must not be able to turn "nothing happened" into "saved".
  //
  // mode 'local' = device only, no sheet. Anything else = device + offer to share.
  // `opts` lets a non-backup caller reuse this chain rather than reinventing the half of it that works.
  // Defaults keep every existing call identical.
  //
  // …AND THE WORDING IS PART OF THAT. `mime`/`title`/`blurb` were parameterised; the three sentences this
  // function can THROW were not, and neither was the raw Capacitor string it lets through. So the member who
  // tapped "Add to my calendar" could be told to "make a backup" in a browser, or to press "Save to device"
  // — a button that only exists on the backup card — or simply "Share canceled", which is a plugin's words,
  // not English anyone owes a member. Every default below is the sentence that was there before, so the four
  // backup callers are unchanged; only a caller that passes its own gets different words.
  // Callers (CLAUDE.md rule 2 — complete list): app/identity-extras.jsx `doExport`, app/screens-library.jsx
  // `run` (⚠ this said `doExport`; that name does not exist in that file, and a rule-2 list nobody can grep
  // is not a list — corrected 2026-09-14), app/stew-dashboard.jsx (the church-key backup),
  // app/screens-serving.jsx svDownloadICS, app/stew-dashboard.jsx saveConsoleFile (the console's Save QR,
  // Save install QR, Export CSV and the statement's HTML fallback — the QR is the one caller passing base64).
  async function saveFile(filename, text, mode, opts) {
    const _mime = (opts && opts.mime) || 'application/json';
    const _title = (opts && opts.title) || 'TrinityOne backup';
    const _blurb = (opts && opts.blurb) || 'Save this somewhere safe (Drive, OneDrive…)';
    const _cantWrite = (opts && opts.cantWrite) || 'This app can’t write the file here. Update the app, or use “Save to device”.';
    const _cantHand = (opts && opts.cantHand) || 'This phone won’t let the app save the file, and it has no way to hand it to another app. Update the app, or open TrinityOne in a browser to make a backup.';
    const _shareFailed = (opts && opts.shareFailed) || 'Nothing was kept — the sharing sheet closed before the file went anywhere. Please try again.';
    // BYTES AS WELL AS TEXT. Every caller above hands over text; the console's "Save QR" hands over a PNG,
    // which is bytes. `opts.base64` says `text` is base64 of the file: Capacitor's Filesystem writes base64
    // when no `encoding` is given (that is its default, and how share-app.jsx writes the APK), so the three
    // writes below drop the utf8 tag, and the two browser paths decode it into the Blob/File they build.
    // No caller that passes text sees any change — `_enc` is exactly the object that was inlined before.
    const _b64 = !!(opts && opts.base64);
    const _enc = _b64 ? {} : { encoding: 'utf8' };
    const _bytes = () => (_b64 ? Uint8Array.from(atob(text), ch => ch.charCodeAt(0)) : text);
    const Cap = window.Capacitor, P = Cap && Cap.Plugins;
    const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
    const native = !!(P && P.Filesystem && isNative);
    // The browser download. Real in a browser or PWA; a no-op inside a WebView, so refuse there rather than
    // claim it worked. `saved: false` is not enough — every caller treats a returned object as success.
    const anchorSave = () => {
      if (isNative) throw new Error(_cantWrite);
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([_bytes()], { type: _mime }));
      a.download = filename; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      return { saved: true, where: 'downloads' };
    };
    if (native) {
      // TRY THE DEVICE, THEN FALL BACK — behaviour, not a version check.
      //
      // @capacitor/filesystem gates Directory.DOCUMENTS behind isStoragePermissionGranted(), which
      // short-circuits only on Android 11+. This app declares no storage permission and deliberately should
      // not: asking a persecuted congregation for "access to photos and files" is a real cost, and it grants
      // far more than writing one file needs. So on Android 10 and below this write can simply be refused —
      // for the member's account file AND for the CHURCH KEY. (Read from the plugin source and the manifest,
      // 2026-08-17; NOT measured on hardware, because every device here is Android 12.)
      //
      // Catching the failure rather than testing the version also covers a full disk, a locked profile, and
      // whatever the next OEM does — all of which look the same to the member and all of which need the same
      // answer: fall back to the path that worked before, and be honest that it is weaker.
      let w = null;
      try { w = await P.Filesystem.writeFile({ path: filename, data: text, directory: 'DOCUMENTS', ..._enc }); }
      catch (e) { w = null; }
      if (!w) {
        // CACHE needs no permission. It is also cleared at Android's discretion, so this copy is a courier,
        // not a backup — which is exactly what the member has to be told, because dismissing the sheet here
        // really does leave them with nothing.
        if (!P.Share) throw new Error(_cantHand);
        const c = await P.Filesystem.writeFile({ path: filename, data: text, directory: 'CACHE', ..._enc });
        // A REJECTION HERE IS THE PLUGIN'S WORDS, NOT OURS. @capacitor/share rejects a dismissed sheet with
        // the bare string "Share canceled", and every caller of this function puts e.message straight in
        // front of the member. Say what it means for them instead — the CACHE copy is a courier Android may
        // delete, so a sheet that was closed really did leave nothing behind.
        try { await P.Share.share({ title: _title, text: _blurb, url: c.uri }); }
        catch (e) { throw new Error(_shareFailed); }
        return { saved: true, where: 'shared', uri: c.uri,
          warn: 'This phone wouldn’t let the app save the file itself, so it was handed to whatever you chose. If you closed that without saving it, no copy was kept — please try again and save it somewhere.' };
      }
      if (mode !== 'local' && P.Share) {
        // Share the CACHE copy, not this one: sharing goes through a FileProvider and CACHE is the path that
        // is exposed to it. A throw here means the member closed the sheet — the durable file above is
        // already written, so that is a choice, not a failure.
        try {
          const c = await P.Filesystem.writeFile({ path: filename, data: text, directory: 'CACHE', ..._enc });
          await P.Share.share({ title: _title, text: _blurb, url: c.uri });
        } catch (e) {}
      }
      // Report which BUTTON was pressed, not only where the bytes landed. Both modes now write to DOCUMENTS,
      // so returning 'device' for both left BackupCard marking "Save to device" as Saved when the member had
      // pressed "Save to cloud" — which reads as the cloud save having failed.
      return { saved: true, where: mode === 'local' ? 'device' : 'cloud', uri: w.uri };
    }
    if (mode === 'local') return anchorSave();
    try {
      // THE BROWSER SHARE PATH TAKES THE OPTIONS TOO. The three native paths were parameterised and this one
      // was missed, so on a PWA a calendar file was offered to the chooser as `application/json` titled
      // "TrinityOne backup" — and calendar apps, which filter by MIME type, removed themselves from the list.
      // The member saw no way to add the event and nothing said why.
      const file = new File([_bytes()], filename, { type: _mime });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: _title }); return { saved: true, where: 'cloud' }; }
    } catch {}
    return anchorSave();
  }
  // "file:///storage/emulated/0/Documents/x.json" → "Documents/x.json". A member told "saved to your device"
  // and given no location has been given a claim they cannot check, which is how a save that WORKED still
  // reads as a failure — the other half of the same report.
  function savedWhere(res) {
    if (!res) return '';
    if ((res.where === 'device' || res.where === 'cloud') && res.uri) {
      const m = String(res.uri).match(/\/([^/]+\/[^/]+)$/);
      return m ? m[1] : 'your Documents folder';
    }
    if (res.where === 'device' || res.where === 'cloud') return 'your Documents folder';
    if (res.where === 'shared') return '';   // we do not know where they sent it — never guess a location
    if (res.where === 'downloads') return 'your downloads';
    return '';
  }
  const readFile = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Couldn’t read that file.')); r.readAsText(file); });

  // ── RECORDING THAT A MEMBER IS BACKED UP — ONE WRITER, BECAUSE TWO IS WHAT BROKE IT ────────────────────
  // `trinityone.backedup.<npub>` is what silences the "Secure your account" nudge on Today and puts a date
  // on the Security screen. There are TWO routes that produce a member backup file — app/identity-extras.jsx
  // doExport (the recovery hub) and app/screens-library.jsx `run` (the "Back up your data" card on You — BOTH its buttons, Save to device and Save to cloud) —
  // and they write the SAME file from the SAME collectMember(), seed and all. Only the first recorded it.
  //
  // MEASURED ON A PHONE, 2026-09-14 (Oppo CPH2477, throwaway account, APK 213): backed up through the You
  // card, `trinityone-backup-2026-09-14.json` landed in /sdcard/Documents carrying the member's twelve
  // words — and `trinityone.backedup.*` was still empty and Today still read "Secure your account · Set up
  // recovery so you never lose access if you change phones." A member who has done exactly what was asked
  // is nagged for ever and shown no backup date, which teaches them to ignore the one reminder that matters.
  //
  // ⚠ NEVER CALL THIS ON A BRANCH THAT SAYS THERE MAY BE NO FILE. saveFile's `res.warn` means the direct
  // write did not happen and it fell back; recording a backup there is what audit 2026-09-02 #7 found, and
  // it silenced the nudge for precisely the people who had no file. Callers must check `warn` first.
  //
  // CALLERS (CLAUDE.md rule 2 — complete list): app/identity-extras.jsx markSaved (the recovery hub's
  // export, and its "I've written them down" button), app/screens-library.jsx `run`. ⚠ THIS SAID
  // `doExport`, WHICH DOES NOT EXIST IN THAT FILE — the function is `run`, and a rule-2 list is only worth
  // having if the next person can grep it. Corrected by the audit of 2026-09-14. The 12-word
  // ceremony in app/identity.jsx writes the same key directly and is deliberately left alone: writing the
  // words down IS a backup, and it has no file to warn about.
  function recordBackup() {
    try {
      const np = (window.TrinityIdentity && window.TrinityIdentity.current && window.TrinityIdentity.current.npub) || '';
      if (np) localStorage.setItem('trinityone.backedup.' + np, new Date().toISOString());
      return !!np;
    } catch (e) { return false; }
  }
  window.TrinityBackup = { encryptObj, decryptStr, checkPass, PASS_MIN, collectMember, applyMember, collectSteward, applySteward, saveFile, savedWhere, readFile, recordBackup, _undoStewardRestore, _commitStewardRestore };
})();
