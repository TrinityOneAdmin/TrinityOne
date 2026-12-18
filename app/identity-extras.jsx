// identity-extras.jsx — member card, recovery phrase, steward invite, relays sheet
const { useState: useIx, useEffect: useIxE } = React;

// faux QR (visual only) — reused look from giving
function MiniQR({ seed = 'npub', size = 150 }) {
  const n = 19;
  let h = 0; for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const rnd = (i) => { const x = Math.sin(h + i * 12.9898) * 43758.5453; return x - Math.floor(x); };
  const cells = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const finder = (rr, cc) => rr < 6 && cc < 6;
    const isF = finder(r, c) || finder(r, n - 1 - c) || finder(n - 1 - r, c);
    const on = isF ? (() => { const br = r < 6 ? r : n - 1 - r, bc = (c < 6 ? c : n - 1 - c); return (br === 0 || br === 5 || bc === 0 || bc === 5 || (br >= 2 && br <= 3 && bc >= 2 && bc <= 3)); })() : rnd(r * n + c) > 0.56;
    if (on) cells.push(<rect key={r + '-' + c} x={c} y={r} width="1" height="1" rx="0.18" />);
  }
  return <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} style={{ display: 'block' }}><rect width={n} height={n} fill="#fff" /><g fill="#1a1410">{cells}</g></svg>;
}

// ════════ View a member ════════
// `pubkey` is the member's key; everything shown comes from the engine's displayFor(pubkey) at render time
// (name, avatar, one-line bio, and a pinned verse once one exists). A "Child" label is shown when the
// viewer is a cleared adult and this member is on the minors list (pilot 2026-12-01). The Message button
// exists only when ctx.canDMPeer(pubkey) says this member may message them (the same gate the chat row
// and the people list use).
function MemberCard({ pubkey, open, onClose, ctx, inDMWithThem }) {
  if (!pubkey) return null;
  const FS = window.Fellowship;
  const d = (FS && FS.displayFor) ? (FS.displayFor(pubkey) || {}) : {};
  const name = d.handle || 'Member';
  const av = d.av || { kind: 'monogram', color: d.color || '#5E8C6A' };
  const about = typeof d.about === 'string' ? d.about.trim() : '';
  const pv = d.pinnedVerse && typeof d.pinnedVerse.text === 'string' && d.pinnedVerse.text ? d.pinnedVerse : null;
  // ctx.minorState 'maybe' = this viewer's child status is not yet known; canDMPeer fails open then, so the card must not.
  // Also no button when the card was opened from the DM thread with this same person: you are already in it.
  const canDM = !!(ctx && ctx.openDM && !inDMWithThem && ctx.minorState !== 'maybe' && (!ctx.canDMPeer || ctx.canDMPeer(pubkey)));
  // CHILD LABEL FOR CLEARED ADULTS (pilot 2026-12-01). Same gate as PeopleScreen: cleared, not a minor
  // themselves, and the minors list has arrived from the relay.
  const _isChild = !!(ctx && ctx.safeguard && ctx.safeguard.cleared && !ctx.safeguard.isMinor
    && Array.isArray(ctx.safeguard.minors) && ctx.safeguard.minors.includes(pubkey));
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="80%" z={60}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: -8 }}>
        <IconBtn name="x" onClick={onClose} />
      </div>
      <div data-member-card={pubkey} style={{ textAlign: 'center', padding: '0 0 8px' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
          <UserAvatar av={av} name={name} size={80} />
        </div>
        <h1 data-member-name="1" style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 25, fontWeight: 700 }}>{name}</h1>
        {_isChild ? <div data-child-label="1" style={{ marginTop: 6, display: 'inline-block', fontSize: 11, fontWeight: 800, letterSpacing: '.4px', textTransform: 'uppercase', color: 'var(--clay-ink)', background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 30%, var(--line))', borderRadius: 999, padding: '2px 9px' }}>Child</div> : null}
        {about ? (
          <p data-member-bio="1" style={{ fontFamily: 'var(--font-read)', fontSize: 16, lineHeight: 1.55, color: 'var(--ink)', margin: '16px 10px 0', textWrap: 'pretty' }}>{about}</p>
        ) : null}
        {pv ? (
          <blockquote data-member-pinned="1" style={{ margin: '16px 10px 0', fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.5, color: 'var(--ink-2)' }}>
            {pv.text}{pv.ref ? <div style={{ marginTop: 4, fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)' }}>{pv.ref}{pv.version ? ' · ' + pv.version : ''}</div> : null}
          </blockquote>
        ) : null}
      </div>

      {canDM ? (
        <button data-member-message="1" onClick={() => { onClose(); ctx.openDM(pubkey); }} style={{
          width: '100%', marginTop: 22, padding: 14, borderRadius: 15, border: '1px solid var(--line)', background: 'var(--surface)',
          color: 'var(--ink)', fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Icon name="chat" size={18} /> Message {name}</button>
      ) : null}
    </BottomSheet>
  );
}
window.MemberCard = MemberCard;

// ════════ Recovery phrase ════════
function RecoverySheet({ open, onClose, ctx }) {
  const [words, setWords] = useIx([]);   // REAL 12 words from the OS secure store / identity layer
  const [shown, setShown] = useIx(false);
  const [bk, setBk] = useIx(null);       // null | 'export' | 'restore'
  const [pass, setPass] = useIx('');
  const [busy, setBusy] = useIx('');
  const [bkErr, setBkErr] = useIx('');
  const [file, setFile] = useIx(null);
  const [passVis, setPassVis] = useIx(false);
  useIxE(() => { if (!open) { setBk(null); setPass(''); setBkErr(''); setFile(null); } }, [open]);
  // Record WHEN, not just that it happened. The success toast lasts a few seconds and then nothing on the
  // screen says a backup exists, so members re-ran it or assumed it had failed (measured repeatedly,
  // 2026-08-18). A durable "last backed up" line needs a date; an ISO string is still truthy, so the existing
  // backed-up nudge that checks this key keeps working, and old '1' values read as "backed up, date unknown".
  // ONE WRITER, IN app/backup.jsx. This was the only place that recorded a backup, and the identical flow on
  // the "Back up your data" card (app/screens-library.jsx) wrote the same seed-bearing file and recorded
  // nothing — so that member was nagged for ever. Measured on a phone, 2026-09-14. Delegating rather than
  // duplicating is the point: the next route to write a backup file calls this too, or it is the same bug.
  // The local fallback keeps the sheet working if backup.jsx has not loaded.
  const markSaved = () => { try {
    if (window.TrinityBackup && window.TrinityBackup.recordBackup) return void window.TrinityBackup.recordBackup();
    const np = window.TrinityIdentity && window.TrinityIdentity.current && window.TrinityIdentity.current.npub;
    if (np) localStorage.setItem('trinityone.backedup.' + np, new Date().toISOString());
  } catch (e) {} };
  const lastBackup = (() => { try { const np = window.TrinityIdentity && window.TrinityIdentity.current && window.TrinityIdentity.current.npub; const v = np && localStorage.getItem('trinityone.backedup.' + np); if (!v || v === '1') return null; const d = new Date(v); return isNaN(d) ? null : d; } catch (e) { return null; } })();
  const doExport = async () => {
    // SECURITY-AUDIT-2026-07-18: floor lowered 10 → 6 because the KDF is now memory-hard Argon2id (backup.jsx),
    // which makes a 6-digit PIN genuinely costly to brute-force even against a leaked/cloud-stored file — the
    // GPU-cheapness of PBKDF2 was what forced the old 10-char floor. The UI still nudges toward a longer
    // passphrase, which is meaningfully stronger for anyone who stores the backup somewhere it could be seized.
    try { window.TrinityBackup.checkPass(pass); } catch (e) { setBkErr(e.message); return; }
    setBusy('export'); setBkErr('');
    try {
      const obj = await window.TrinityBackup.collectMember();
      const text = await window.TrinityBackup.encryptObj(obj, pass);
      const res = await window.TrinityBackup.saveFile('trinityone-backup-' + new Date().toISOString().slice(0, 10) + '.json', text);
      // Mark backed-up ONLY here, on the success path. It used to be called by the button after doExport
      // returned — but doExport resolves normally on its short-passphrase early-return AND in its catch, so
      // the durable "backed up" flag was set even when no valid backup was written, silencing the backup
      // nudge and leaving the member one lost device away from losing their identity with no warning.
      // …AND "THE SUCCESS PATH" HAS TO MEAN THE WARN BRANCH TOO. Audit 2026-09-02 #7.
      // This call sat ABOVE the `res.warn` check below, so a save that fell back — one whose own message
      // tells the member no copy may have been kept — set the durable flag on its way past. Removing the
      // duplicate call from inside that branch (which is what the fix plan asked for) changed nothing,
      // because the flag had already been written here. Moved below the check instead. Caught by the test,
      // not by reading.
      // NAME THE PLACE. "Save it somewhere safe" is advice, not a receipt — and on the app this path used to
      // open a share sheet and write nothing, so the member had no way to tell the two apart.
      const at = window.TrinityBackup.savedWhere ? window.TrinityBackup.savedWhere(res) : '';
      // SAY WHERE IT IS, AND THAT IT IS THEIRS TO KEEP. On the app this now lands in the phone's shared
      // Documents folder, which is the right trade — a backup that exists beats one that never got written —
      // but it also means the file sits where any app with storage access can read it. It is encrypted, so
      // that is not a breach; it IS a reason the member should move a copy somewhere they choose. Owner's
      // call, 2026-08-16.
      // A fallback save is weaker than a direct one, and the member is the only person who can put that
      // right — so if saveFile says so, that sentence wins over the cheerful one.
      // DO NOT RECORD A BACKUP ON THE BRANCH THAT SAYS THERE MAY NOT BE ONE. Audit 2026-09-02 #7.
      //
      // `res.warn` is saveFile telling us the direct write did not happen and it fell back — the message it
      // carries says, in the member's own words, that no copy may have been kept. Calling markSaved() here
      // wrote the durable "last backed up" date anyway, and that key is what SILENCES the recovery nudge on
      // Today (screens-today.jsx:1267, identity.jsx:1170). So the reminder went quiet for precisely the
      // people who had not got a file — the ones who needed it most — and the Security screen showed them a
      // date for a backup that may not exist.
      //
      // The warning still shows. The flag is simply not written, so the nudge keeps asking until a save
      // actually succeeds. The 12-word ceremony (identity.jsx:347, :806) writes the same key on its own and
      // is untouched: writing the words down IS a backup.
      if (res && res.warn) { setBkErr(res.warn); setBusy(''); return; }
      markSaved();
      ctx.toast(at ? ('Backup saved to ' + at + ' — keep a copy somewhere safe') : 'Backup created — keep it somewhere safe'); setBk(null); setPass('');
    } catch (e) { setBkErr(e.message || 'Backup failed.'); } finally { setBusy(''); }
  };
  const doRestore = async () => {
    if (!file) { setBkErr('Choose your backup file first.'); return; }
    setBusy('restore'); setBkErr('');
    try {
      const text = await window.TrinityBackup.readFile(file);
      const obj = await window.TrinityBackup.decryptStr(text, pass);
      // SECURITY-AUDIT-2026-06-24 L6: confirm before overwriting the on-device key. The 06-18 audit
      // listed this as fixed but the confirm was missing from the code path. Without it, a user who
      // picks the wrong file (or whose current identity wasn't itself backed up) silently destroys
      // their on-device key with no way back. Plain `window.confirm` is deliberate — overwriting a
      // self-custodial key is the kind of decision that should look unambiguous and a little ugly,
      // not slick.
      const ID = window.TrinityIdentity;
      const curNpub = (ID && ((ID.current && ID.current.npub) || ID.npub)) || '';
      const msg = 'This will REPLACE your current TrinityOne identity with the backup\'s identity.\n\n'
        + (curNpub ? 'Current: ' + curNpub.slice(0, 18) + '…\n' : '')
        + '\nYour current key will be UNRECOVERABLE unless you saved its 12 words.\n\nContinue?';
      if (!window.confirm(msg)) { setBusy(''); return; }
      await window.TrinityBackup.applyMember(obj);
      ctx.toast('Restored — reloading…'); setTimeout(() => window.location.reload(), 800);
    } catch (e) { setBkErr(e.message || 'Restore failed.'); setBusy(''); }
  };
  useIxE(() => {
    if (!open) return;
    setShown(false);
    const ID = window.TrinityIdentity;
    if (ID && ID.exportMnemonic) ID.exportMnemonic().then(m => setWords(m ? m.split(' ') : [])).catch(() => setWords([]));
    else setWords(window.TrinityData.RECOVERY_PHRASE || []);
  }, [open]);
  // Same rule as identity.jsx's twelve-word screen: the reassurance follows the write, and a failure says
  // what to do instead. These words are the account; "copied" over an empty clipboard is the worst lie the
  // app can tell. Audit 2026-09-02 #13.
  const copyPhrase = () => {
    if (!navigator.clipboard) { ctx.toast('This phone won’t let the app copy — write the words down instead', { error: true }); return; }
    navigator.clipboard.writeText(words.join(' '))
      .then(() => ctx.toast('Phrase copied — paste somewhere safe'))
      .catch(() => ctx.toast('Couldn’t copy — write the words down instead', { error: true }));
  };
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="88%" z={60}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <div style={{ width: 36, height: 36, borderRadius: 11, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="shield" size={20} /></div>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700 }}>Secure your account</div>
        </div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      <p style={{ fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '6px 0 16px', textWrap: 'pretty' }}>
        There’s no password to reset here — so let’s make sure you can always get back in. The <b style={{ color: 'var(--ink)' }}>safest way is to write your words on paper</b> and keep them somewhere safe. Prefer something easier? A backup file works too — just mind where you keep it.</p>

      {/* ── RECOMMENDED: the recovery words on paper — nothing stored anywhere else ──────────── */}
      <div style={{ borderRadius: 16, border: '1.5px solid color-mix(in oklab, var(--sage) 40%, var(--line))', background: 'color-mix(in oklab, var(--sage) 7%, var(--surface))', padding: 15 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 16 }}>Write down your 12 words</div>
          <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: .3, textTransform: 'uppercase', color: 'var(--sage)', background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', padding: '2px 7px', borderRadius: 999 }}>Safest</span>
        </div>
        <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5, margin: '5px 0 12px' }}>Nothing is stored anywhere else — so nothing can be stolen from a cloud or handed over. Write them on paper and keep it somewhere safe (not a photo). Anyone with these words <i>is</i> you.</p>
        <div style={{ position: 'relative', borderRadius: 18, overflow: 'hidden' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, padding: 4, filter: shown ? 'none' : 'blur(7px)', transition: 'filter .25s' }}>
            {words.map((w, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '11px 14px', borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--line)' }}>
                <span style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--ink-3)', width: 16 }}>{i + 1}</span>
                <span style={{ fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 15, color: 'var(--ink)' }}>{w}</span>
              </div>
            ))}
          </div>
          {!shown ? (
            <button onClick={() => setShown(true)} style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8,
              border: 'none', background: 'rgba(20,14,8,.06)', cursor: 'pointer', color: 'var(--ink)', fontWeight: 700, fontSize: 14.5, fontFamily: 'var(--font-ui)' }}>
              <Icon name="key" size={26} color="var(--ink)" /> Tap to reveal</button>
          ) : null}
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
          <button onClick={copyPhrase} style={{ flex: 1, padding: 12, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, boxShadow: 'var(--shadow)' }}>
            <Icon name="copy" size={16} /> Copy</button>
          <button disabled={!shown} onClick={() => { if (!shown) return; markSaved(); onClose(); ctx.toast('Saved — your 12 words can restore this identity'); }} title={shown ? '' : 'Reveal your 12 words first'} style={{ flex: 1, padding: 12, borderRadius: 14, border: 'none', background: 'var(--sage)', color: '#fff', fontWeight: 700, fontSize: 14, cursor: shown ? 'pointer' : 'not-allowed', opacity: shown ? 1 : 0.5, fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
            {/* SECURITY-AUDIT-2026-07-18: persist a durable, per-npub "backed up" flag (was a cosmetic toast). */}
            <Icon name="check" size={16} stroke={2.4} color="#fff" /> I’ve written them down</button>
        </div>
      </div>

      {/* ── EASIER: encrypted backup file — cloud OR local, with the risk stated plainly ─────── */}
      <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5 }}>Save an encrypted backup</div>
          <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--ink-3)', background: 'var(--surface-2)', border: '1px solid var(--line)', padding: '2px 7px', borderRadius: 999 }}>Easier</span>
        </div>
        <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5, margin: '4px 0 8px' }}>One file with your account <i>and</i> your notes, journal and plans — locked with a PIN or passphrase you choose. Restore it on any phone.</p>
        {lastBackup ? <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--sage)', fontWeight: 700, margin: '0 0 8px' }}><Icon name="check" size={13} color="var(--sage)" /> Last backed up {lastBackup.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</div> : null}
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5, margin: '0 0 12px', padding: '9px 11px', borderRadius: 11, background: 'var(--surface-2)', border: '1px dashed var(--line)' }}>
          <b>Where you keep it matters.</b> Kept on your phone or a USB stick, only someone holding that device can try to open it — a short PIN is fine. Kept in the cloud (Drive, iCloud) it survives a lost phone — but if anyone got into your cloud they’d have the file to try your PIN against, so <b>use a few words, not a short PIN</b>.</div>
        {!bk ? (
          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={() => { setBk('export'); setPass(''); setBkErr(''); }} style={{ flex: 2, padding: 12, borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, boxShadow: 'var(--shadow)' }}><Icon name="share" size={15} /> Save a backup</button>
            <button onClick={() => { setBk('restore'); setPass(''); setBkErr(''); setFile(null); }} style={{ flex: 1, padding: 12, borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7 }}><Icon name="refresh" size={15} /> Restore</button>
          </div>
        ) : (
          <div style={{ padding: 13, borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
            {bk === 'restore' ? (
              <input type="file" accept=".json,application/json" onChange={e => setFile(e.target.files && e.target.files[0])} style={{ width: '100%', fontSize: 13, marginBottom: 10, fontFamily: 'var(--font-ui)' }} />
            ) : null}
            <div style={{ position: 'relative' }}>
              <input type={passVis ? 'text' : 'password'} aria-label={bk === 'export' ? 'Choose a passphrase for your backup' : 'Your backup PIN or passphrase'} autoComplete="off" value={pass} onChange={e => setPass(e.target.value)} placeholder={bk === 'export' ? ('Choose a passphrase — at least ' + ((window.TrinityBackup && window.TrinityBackup.PASS_MIN) || 12) + ' characters') : 'Your backup PIN or passphrase'} style={{ width: '100%', boxSizing: 'border-box', height: 44, border: '1px solid var(--line)', borderRadius: 11, background: 'var(--surface)', padding: '0 44px 0 13px', fontSize: 14.5, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none' }} />
              <button type="button" aria-label={passVis ? 'Hide passphrase' : 'Show passphrase'} onClick={() => setPassVis(v => !v)} style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', padding: 8, color: 'var(--ink-3)' }}><Icon name={passVis ? 'eyeOff' : 'eye'} size={18} /></button>
            </div>
            {bkErr ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 7 }}>{bkErr}</div> : null}
            <div style={{ display: 'flex', gap: 9, marginTop: 11 }}>
              <button onClick={() => { setBk(null); setBkErr(''); }} style={{ flex: 1, padding: 11, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Cancel</button>
              <button onClick={bk === 'export' ? doExport : doRestore} disabled={!!busy} style={{ flex: 1, padding: 11, borderRadius: 12, border: 'none', background: bk === 'restore' ? 'var(--clay)' : 'var(--sage)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', opacity: busy ? 0.6 : 1 }}>{busy ? '…' : (bk === 'export' ? 'Create backup' : 'Restore')}</button>
            </div>
          </div>
        )}
      </div>

      {/* Guardian (2-of-3 social recovery) is DEFERRED to post-pilot — the setup ceremony is too heavy for the
          pilot and needs auto-delivery of a share to a chosen steward to be worth it over paper. The tested Shamir
          core (src/recovery-core.mjs + scripts/recovery.test.mjs, exposed as window.TrinityRecovery.split/combine)
          stays parked on the branch; only the UI is held back. See onboarding-friction memory. */}
    </BottomSheet>
  );
}
window.RecoverySheet = RecoverySheet;

// ════════ Community PIN — optional lock over the church side (OFF by default) ════════
// Three states, derived live from window.TrinityIdentity:
//   • no PIN  → set up (PIN + confirm) — encrypts the identity at rest under the PIN
//   • locked  → enter PIN to unlock the church community for this session
//   • on      → protected: lock now, or turn protection off (needs the PIN)
// The Bible reader, study and library never need this — they run with no identity at all.
function CommunitySecuritySheet({ open, onClose, ctx }) {
  const ID = window.TrinityIdentity || {};
  const hasPin = !!(ID.hasPin && ID.hasPin());
  const locked = !!(ID.isLocked && ID.isLocked());
  const [pin, setPin] = useIx('');
  const [pin2, setPin2] = useIx('');
  const [off, setOff] = useIx('');       // PIN entry when turning protection off
  const [showOff, setShowOff] = useIx(false);
  const [err, setErr] = useIx('');
  const [busy, setBusy] = useIx(false);
  const [pinVis, setPinVis] = useIx(false);
  useIxE(() => { if (!open) { setPin(''); setPin2(''); setOff(''); setShowOff(false); setErr(''); setBusy(false); setPinVis(false); } }, [open]);
  // "Remember me on this device" must be reversible from here, or the only way out is waiting 30 days. Read
  // when the sheet opens (it lives in the secure store, so this is async) and re-read after turning it off.
  const [remUntil, setRemUntil] = useIx(0);
  const readRemembered = () => { try { if (ID.rememberedUntil) ID.rememberedUntil().then(u => setRemUntil(u || 0)).catch(() => {}); } catch (e) {} };
  useIxE(() => { if (open) readRemembered(); }, [open]);

  const done = (msg) => { ctx.toast(msg); onClose(); };
  const doForget = async () => {
    // Clears the seed AND the expiry — they are one record in the secure store, so there is no way to drop
    // one and keep the other. Does not lock the current session: the member is looking at the app, and
    // throwing them out for changing a preference would be its own bug. The next launch asks for the PIN.
    try { if (ID.forgetDevice) await ID.forgetDevice(); } catch (e) {}
    setRemUntil(0);
    ctx.toast('This phone will ask for your PIN next time');
  };
  const doEnable = async () => {
    // The PIN is the ONLY secret protecting the at-rest encrypted seed blob (offline-brute-forceable if the
    // device is imaged), so a 4-digit PIN (~13 bits) is too weak. Require 6+ chars, and 8+ if all-numeric.
    // (audit 2026-07-06 #5)
    // Was 6+ chars and 8+ if all-numeric, unconditionally. The all-numeric floor is now applied only where
    // it is earned — web/desktop, where the encrypted seed sits in localStorage and can be guessed offline.
    // On a phone the blob is in the hardware store; see pinRuleError in src/identity.src.js.
    const ruleErr = (ID && ID.pinRuleError) ? ID.pinRuleError(pin) : '';
    if (ruleErr) { setErr(ruleErr); return; }
    if (pin !== pin2) { setErr('The two PINs don’t match.'); return; }
    setBusy(true); setErr('');
    const ok = await ID.setPin(pin); setBusy(false);
    if (ok) done('Church community is now protected'); else setErr('Couldn’t turn on protection — your identity isn’t loaded right now.');
  };
  const doUnlock = async () => {
    if (!pin) { setErr('Enter your PIN.'); return; }
    setBusy(true); setErr('');
    const ok = await ID.unlock(pin); setBusy(false);
    if (ok) done('Unlocked'); else setErr('That PIN didn’t work. If you’ve forgotten it, restore your 12-word recovery phrase to get back in.');
  };
  const doDisable = async () => {
    if (!off) { setErr('Enter your PIN to turn protection off.'); return; }
    setBusy(true); setErr('');
    const ok = await ID.removePin(off); setBusy(false);
    if (ok) done('Protection turned off'); else setErr('Couldn’t turn protection off — check your PIN and try again.');
  };
  // "LOCK NOW" RESTARTS THE APP (owner, 2026-10-02; sim item 6). lock() forgets the key and clears the cached
  // church data, but an app that was ALREADY OPEN still held names, rotas and care needs in the screens'
  // own state — Today kept showing them behind the PIN gate. The only way to be sure the screen is wiped is
  // to start it again, so after locking we reload; the next boot is a locked boot and shows the PIN door.
  // WAIT FOR lockSettled() FIRST: lock() also clears the remembered seed, and a reload that beat that write
  // would boot straight back into the account. A secure store that never answers must not strand the member
  // on a screen full of church data, so the wait is capped and the restart happens regardless.
  const doLock = async () => {
    if (ID.lock) ID.lock();
    onClose();      // the sheet would otherwise flip to its unlock view for the moment before the restart
    try { await Promise.race([ID.lockSettled ? ID.lockSettled() : null, new Promise(r => setTimeout(r, 2500))]); } catch (e) {}
    try { window.location.reload(); } catch (e) {}
  };

  const inp = { width: '100%', boxSizing: 'border-box', height: 46, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface)', padding: '0 14px', fontSize: 16, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none', letterSpacing: '2px' };
  const primary = { width: '100%', padding: 14, borderRadius: 14, border: 'none', background: 'var(--sage)', color: '#fff', fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)', opacity: busy ? 0.6 : 1 };
  const ghost = { width: '100%', padding: 13, borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)', marginTop: 10 };

  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="86%" z={62}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <div style={{ width: 36, height: 36, borderRadius: 11, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="lock" size={19} /></div>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700 }}>Identity lock</div>
        </div>
        <IconBtn name="x" onClick={onClose} />
      </div>

      {locked ? (
        <React.Fragment>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '6px 0 16px' }}>
            Enter your PIN to open the church community on this device. Your Bible and study stay open either way.</p>
          <div style={{ position: 'relative' }}>
            <input type={pinVis ? 'text' : 'password'} aria-label="Your PIN" autoFocus autoComplete="off" value={pin} onChange={e => setPin(e.target.value)} placeholder="PIN" style={{ ...inp, paddingRight: 44 }} />
            <button type="button" aria-label={pinVis ? 'Hide PIN' : 'Show PIN'} onClick={() => setPinVis(v => !v)} style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', padding: 8, color: 'var(--ink-3)' }}><Icon name={pinVis ? 'eyeOff' : 'eye'} size={18} /></button>
          </div>
          {err ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 8 }}>{err}</div> : null}
          <button onClick={doUnlock} disabled={busy} style={{ ...primary, marginTop: 14 }}>{busy ? '…' : 'Unlock'}</button>
        </React.Fragment>
      ) : !hasPin ? (
        <React.Fragment>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '6px 0 8px' }}>
            Lock your identity with a PIN. Your key is encrypted on this device, so without the PIN nobody can open your church or post as you, and the screen shows only the Bible. What your church has already sent this phone is cleared when it locks.</p>
          <p style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.55, margin: '8px 0 0' }}>Be aware of what it does <b>not</b> do: someone who inspects this phone properly can still tell that you use TrinityOne and which church you belong to. The PIN protects what is <i>inside</i> your church, not the fact that you are in one.</p>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 13, lineHeight: 1.5, color: 'var(--ink-3)', margin: '0 0 16px' }}>
            If you forget the PIN, restore your 12-word recovery phrase to get back in. Keep those words safe.</p>
          <div style={{ position: 'relative' }}>
            <input type={pinVis ? 'text' : 'password'} aria-label="Choose a PIN or passphrase" autoComplete="new-password" value={pin} onChange={e => setPin(e.target.value)} placeholder="Choose a PIN or passphrase" style={{ ...inp, paddingRight: 44 }} />
            <button type="button" aria-label={pinVis ? 'Hide PIN' : 'Show PIN'} onClick={() => setPinVis(v => !v)} style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', padding: 8, color: 'var(--ink-3)' }}><Icon name={pinVis ? 'eyeOff' : 'eye'} size={18} /></button>
          </div>
          <input type={pinVis ? 'text' : 'password'} aria-label="Confirm your PIN" autoComplete="new-password" value={pin2} onChange={e => setPin2(e.target.value)} placeholder="Confirm PIN" style={{ ...inp, marginTop: 10, paddingRight: 44 }} />
          {err ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 8 }}>{err}</div> : null}
          <button onClick={doEnable} disabled={busy} style={{ ...primary, marginTop: 14 }}>{busy ? '…' : 'Turn on protection'}</button>
        </React.Fragment>
      ) : (
        <React.Fragment>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '11px 13px', borderRadius: 12, background: 'color-mix(in oklab, var(--sage) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--sage) 28%, transparent)', margin: '6px 0 14px' }}>
            <Icon name="check" size={16} stroke={2.4} color="var(--sage)" />
            <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>Church community is protected on this device.</span>
          </div>
          {remUntil > 0 ? (
            <div style={{ padding: '11px 13px', borderRadius: 12, background: 'color-mix(in oklab, var(--gold) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 30%, transparent)', margin: '0 0 12px' }}>
              <div style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink-2)' }}>
                This phone stays open without your PIN until <b>{new Date(remUntil * 1000).toLocaleDateString()}</b>.
                <br /><span style={{ color: 'var(--ink-3)' }}>Anyone who can unlock this phone can open your church.</span>
              </div>
              <button onClick={doForget} style={{ marginTop: 9, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', borderRadius: 10, padding: '7px 12px', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13 }}>Ask for my PIN again</button>
            </div>
          ) : null}
          {/* "Lock now" also clears the remembered seed (TrinityIdentity.lock does it) — otherwise restarting
              the app would undo the one control a member reaches for when someone is about to hold the phone. */}
          <button onClick={doLock} style={{ ...primary, background: 'var(--clay)' }}>Lock now</button>
          {!showOff ? (
            <button onClick={() => { setShowOff(true); setErr(''); }} style={ghost}>Turn off protection…</button>
          ) : (
            <div style={{ marginTop: 12, padding: 13, borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
              <div style={{ fontSize: 13, color: 'var(--ink-2)', marginBottom: 9 }}>Enter your PIN to turn protection off. Your identity will be stored unencrypted again.</div>
              <div style={{ position: 'relative' }}>
                <input type={pinVis ? 'text' : 'password'} aria-label="Your PIN" value={off} autoComplete="off" onChange={e => setOff(e.target.value)} placeholder="Your PIN" style={{ ...inp, paddingRight: 44 }} />
                <button type="button" aria-label={pinVis ? 'Hide PIN' : 'Show PIN'} onClick={() => setPinVis(v => !v)} style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', padding: 8, color: 'var(--ink-3)' }}><Icon name={pinVis ? 'eyeOff' : 'eye'} size={18} /></button>
              </div>
              {err ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 8 }}>{err}</div> : null}
              <div style={{ display: 'flex', gap: 9, marginTop: 11 }}>
                <button onClick={() => { setShowOff(false); setOff(''); setErr(''); }} style={{ flex: 1, padding: 11, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Cancel</button>
                <button onClick={doDisable} disabled={busy} style={{ flex: 1, padding: 11, borderRadius: 12, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', opacity: busy ? 0.6 : 1 }}>{busy ? '…' : 'Turn off'}</button>
              </div>
            </div>
          )}
        </React.Fragment>
      )}
    </BottomSheet>
  );
}
window.CommunitySecuritySheet = CommunitySecuritySheet;

// ════════ Invite links ════════
// The APK / local dev run on a localhost origin (capacitor://localhost, http://localhost) that no one else
// can reach — so invite links must use the public app URL, not this device's origin.
function _inviteBase() {
  const o = (typeof location !== 'undefined' && location.origin) || '';
  const usable = /^https:\/\//i.test(o) && !/localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\./i.test(o);
  return usable ? o : 'https://app.trinityone.church';
}
function _inviteRelay() { const F = window.Fellowship; return (F && F.CANONICAL_RELAY) || 'wss://app.trinityone.church/relay'; }
function _inviteChurchNp(ctx) { return (ctx.church && /^npub1[0-9a-z]+$/.test(ctx.church.npub || '')) ? ctx.church.npub : ''; }

// SECURITY-AUDIT-2026-07-06 L4: a FRIEND invite is just a "join my church" link — it carries NO identity.
// The person who opens it mints their OWN key on-device and follows the church (and, if the church requires
// approval, is held pending until a steward admits them — like any other member). This removes the old flow
// where the inviter minted the invitee's seed and therefore knew their key.
// WHICH RELAY THE LINK NAMES (PLAN-member-invite-open-church-2026-11-17): Fellowship.inviteRelayFor picks this
// church's OWN box when this phone has ADMITTED it and the church's signed relay-net document names its key (the
// same link the console's Steward.joinUrl() makes for a self-hosted church), and the shared relay otherwise.
// &relayname= rides along ONLY with an own box, and only the name from that signed entry. Anything unexpected
// from it (missing, throws, not wss://) leaves exactly the link this always made. The receiving phone treats
// &relay= as a hint that must pass its own admission (scripts/an-invite-cannot-choose-your-relay.test.mjs).
// Callers: InviteSheet (below) and NostrSheet's invite pane (app/screens-chat.jsx, twice).
function joinLinkFor(ctx) {
  const np = _inviteChurchNp(ctx);
  const F = window.Fellowship;
  let pick = null;
  try { pick = (np && F && typeof F.inviteRelayFor === 'function') ? F.inviteRelayFor(np) : null; } catch (e) { pick = null; }
  const shared = _inviteRelay();
  const relay = (pick && typeof pick.relay === 'string' && /^wss:\/\//i.test(pick.relay)) ? pick.relay : shared;
  const nm = (relay !== shared && pick && typeof pick.relayname === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(pick.relayname)) ? pick.relayname : '';
  return _inviteBase() + '/?follow=' + np + '&relay=' + encodeURIComponent(relay) + (nm ? '&relayname=' + encodeURIComponent(nm) : '');
}
// The seed-carrying invite is a HANDED-OVER account: the guardian→child handoff (safeguarding v2 — the parent
// OWNS the child account they set up and hands its key to the child's device), and since the Set up accounts
// feature also a steward's pre-minted member slip (Steward.memberInviteUrl, same #invite= shape). The receiving
// device confirms before adopting (app.jsx), so a crafted link can't silently take over a fresh phone.
function inviteUrlFor(mnemonic, ctx) {
  const np = _inviteChurchNp(ctx);
  // SECURITY-AUDIT-2026-07-18: carry the BIP-39 seed in the URL FRAGMENT (#invite=), not the query (?invite=).
  // The fragment is never sent over the wire, so the cleartext seed no longer reaches the server / Cloudflare
  // tunnel / access logs on the initial GET (the client-side scrub only ran AFTER that request). follow/relay
  // stay in the query — they're not secret and the join flow reads them from location.search. app.jsx accepts
  // BOTH forms so previously-shared ?invite= links still work.
  const q = (np ? 'follow=' + np + '&' : '') + 'relay=' + encodeURIComponent(_inviteRelay());
  return _inviteBase() + '/?' + q + '#invite=' + encodeURIComponent(mnemonic);
}

// ── OLD PHONE: hand this account to a new one ─────────────────────────────────────────────────────────
// The counterpart to the restore screen's "I still have my old phone". This phone scans the NEW phone's
// throwaway public key, encrypts its 12 words to that key, and shows the result as a second QR.
//
// Nothing secret is ever drawn on screen: the first code is a public key, the second is a ciphertext only the
// new phone can open. That is why this can be done in a room full of people without care — the older idea of
// showing the 12 words (or a QR of them) put the whole account on screen for any camera in the room.
//
// This does NOT log this phone out. Both phones then hold the same account, which is what a member moving to
// a new phone actually expects; wiping the old one is a separate, deliberate act.
function MovePhoneSheet({ open, onClose, ctx }) {
  const [stage, setStage] = useIx('intro');   // intro | scan | show
  const [out, setOut] = useIx(null);          // { qr, code } sealed for the new phone
  const [err, setErr] = useIx('');
  const [copied, setCopied] = useIx(false);
  const [copyErr, setCopyErr] = useIx('');   // a failed copy has to say so — the QR above is the way through
  useIxE(() => { if (!open) { setStage('intro'); setOut(null); setErr(''); setCopied(false); } }, [open]);
  const onScan = async (text) => {
    setErr('');
    try { setOut(await window.TrinityIdentity.sealTransfer(text)); setStage('show'); }
    catch (e) { setErr((e && e.message) || 'That code wasn’t a TrinityOne transfer.'); setStage('intro'); }
  };
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="88%" z={60}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700 }}>Use on another phone</div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      {stage === 'intro' ? (<React.Fragment>
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '4px 0 16px', textWrap: 'pretty' }}>
          On the new phone, open TrinityOne and choose <b>“I’ve used it before” → “I still have my old phone”</b>. It will show a code. Scan it with this phone.
        </p>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.5, margin: '0 0 16px' }}>
          Afterwards both phones show a check code. Compare them before you finish — they must be identical.
        </p>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.5, margin: '0 0 16px' }}>
          Your 12 words are never shown or sent in the clear — they’re sealed so only that one phone can open them. You’ll stay signed in here too.
        </p>
        {err ? <div style={{ fontSize: 13.5, color: 'var(--clay-ink)', fontWeight: 700, marginBottom: 12 }}>{err}</div> : null}
        <button onClick={() => setStage('scan')} style={{ width: '100%', padding: 15, borderRadius: 15, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 15.5, fontWeight: 700 }}>Scan the new phone</button>
      </React.Fragment>) : stage === 'scan' ? (
        <QRScanner onResult={onScan} onCancel={() => setStage('intro')} prompt="Point at the new phone’s code"
          onManual={onScan} manualPrompt="Paste the code from the new phone" />
      ) : (<React.Fragment>
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '4px 0 14px', textWrap: 'pretty' }}>
          Now point the <b>new</b> phone at this code.
        </p>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
          <div style={{ width: 250, height: 250, background: '#fff', borderRadius: 20, padding: 12, boxShadow: 'var(--shadow-lg)', boxSizing: 'border-box' }}
            dangerouslySetInnerHTML={{ __html: (out && window.TrinityIdentity.qrSVG) ? window.TrinityIdentity.qrSVG(out.qr) : '' }} />
        </div>
        <button onClick={() => {
          // The QR above is the other way across, so a failed copy is recoverable — but it has to SAY so
          // rather than showing a tick. Audit 2026-09-02 #13.
          if (!navigator.clipboard || !out) { setCopyErr('Couldn’t copy — scan the code above instead'); setTimeout(() => setCopyErr(''), 3000); return; }
          navigator.clipboard.writeText(out.qr)
            .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2500); })
            .catch(() => { setCopyErr('Couldn’t copy — scan the code above instead'); setTimeout(() => setCopyErr(''), 3000); });
        }}
          style={{ width: '100%', padding: 11, borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: copied ? 'var(--sage)' : 'var(--ink)', marginBottom: 12 }}>{copied ? 'Copied — paste it into the new phone' : 'Can’t scan? Copy the code instead'}</button>
        {copyErr ? <div role="alert" style={{ fontSize: 12.5, color: 'var(--clay-ink)', textAlign: 'center', marginTop: 6 }}>{copyErr}</div> : null}
        {/* This code now covers the WHOLE exchange — both keys and the sealed payload — so it cannot exist
            until the two phones have actually swapped codes, and it cannot be ground out in advance. The
            four-character version it replaced was derived from the new phone's public key alone (2^20, and
            public), which meant an attacker could hold up a QR that displayed the member's own code back at
            them while the words were sealed to the attacker. AUDIT-2026-07-26 S5. */}
        <div style={{ textAlign: 'center', marginBottom: 14, border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)', padding: '14px 12px' }}>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 700, letterSpacing: '.5px' }}>CHECK CODE</div>
          <div style={{ fontFamily: 'var(--mono)', fontSize: 25, fontWeight: 700, letterSpacing: '3px', color: 'var(--ink)', margin: '4px 0 2px' }}>{out ? out.code : ''}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5, marginTop: 4 }}>
            The new phone will show a check code once it has read this. It must be exactly the same as this one —
            all eight characters. If it isn’t, tap <b>They’re different</b> on the new phone: your account went
            somewhere else, and a steward should hear about it.
          </div>
        </div>
        <button onClick={onClose} style={{ width: '100%', padding: 13, borderRadius: 14, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', fontFamily: 'var(--font-ui)', fontSize: 15, fontWeight: 700, color: 'var(--ink)' }}>Done</button>
      </React.Fragment>)}
    </BottomSheet>
  );
}

// ── PHONE: connect a BROWSER ──────────────────────────────────────────────────────────────────────────
// The browser's "Sign in with my phone" screen shows a QR (a throwaway PUBLIC key + a relay). This phone scans it,
// seals its 12 words to that key and sends them through the relay as an ephemeral event (never stored). Both screens
// then show the same check code; the member compares them, and only the BROWSER adopts the account on "They match".
// The relay named in the QR must be one this phone already uses: a code that points somewhere else is refused, so
// a swapped QR cannot make this phone dial an arbitrary address (and no relay list is widened by this).
function _linkRelayKnown(relay) {
  const F = window.Fellowship || {};
  const norm = (u) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();
  let known = [];
  try { known = [].concat(typeof F.churchRelays === 'function' ? F.churchRelays() : [], F.relays || [], F.CANONICAL_RELAYS || []); } catch (e) {}
  return known.some(u => norm(u) === norm(relay));
}
function ConnectBrowserSheet({ open, onClose, ctx }) {
  const [stage, setStage] = useIx('intro');   // intro | scan | busy | check | releasing
  const [sas, setSas] = useIx('');
  const [err, setErr] = useIx('');
  const holdbackRef = React.useRef(null);
  useIxE(() => { if (!open) { setStage('intro'); setSas(''); setErr(''); holdbackRef.current = null; } }, [open]);
  const onScan = async (text) => {
    setErr(''); setStage('busy');
    try {
      const m = /^trinityone\/link#[0-9a-f]{64}@(\S+)$/i.exec(String(text || '').trim());
      if (m && !_linkRelayKnown(m[1])) throw new Error('That code is for a relay this phone doesn’t use, so it wasn’t sent anything.');
      const r = await window.TrinityIdentity.sendBrowserLink(text);
      holdbackRef.current = { holdbackKey: r.holdbackKey, senderSk: r.senderSk, browserPub: r.browserPub, relayUrl: r.relayUrl };
      setSas(r.sas); setStage('check');
    } catch (e) { setErr((e && e.message) || 'That wasn’t a TrinityOne sign-in code.'); setStage('scan'); }
  };
  const onConfirm = async () => {
    setStage('releasing'); setErr('');
    try {
      const h = holdbackRef.current;
      if (!h) throw new Error('No holdback key — please scan again.');
      await window.TrinityIdentity.releaseBrowserHoldback(h.holdbackKey, h.senderSk, h.browserPub, h.relayUrl);
      holdbackRef.current = null;
      onClose(); ctx.toast('Connected');
    } catch (e) { setErr((e && e.message) || 'Couldn’t finish — please try again.'); setStage('check'); }
  };
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="88%" z={60}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700 }}>Connect another device</div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      {stage === 'intro' ? (<React.Fragment>
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '4px 0 16px', textWrap: 'pretty' }}>
          On the computer, open TrinityOne and choose <b>“I’ve used it before” → “Sign in with my phone”</b>. It will show a code. Scan it with this phone.
        </p>
        <p style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.5, margin: '0 0 16px' }}>
          Afterwards both screens show a check code. Compare them before you finish — they must be identical. Your 12 words are sealed so only that one browser can open them, and you’ll stay signed in here too.
        </p>
        <button onClick={() => { setErr(''); setStage('scan'); }} style={{ width: '100%', padding: 15, borderRadius: 15, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 700 }}>Scan the code</button>
      </React.Fragment>) : stage === 'scan' ? (<React.Fragment>
        {err ? <div role="alert" style={{ fontSize: 13.5, color: 'var(--clay-ink)', fontWeight: 700, marginBottom: 10 }}>{err}</div> : null}
        <QRScanner onResult={onScan} onCancel={() => setStage('intro')} prompt="Point at the code on the computer"
          onManual={onScan} manualPrompt="Paste the code from the computer" />
      </React.Fragment>) : stage === 'busy' ? (
        <p style={{ textAlign: 'center', fontSize: 15, color: 'var(--ink-2)', fontWeight: 600, margin: '20px 0' }}>Sending…</p>
      ) : stage === 'releasing' ? (
        <p style={{ textAlign: 'center', fontSize: 15, color: 'var(--ink-2)', fontWeight: 600, margin: '20px 0' }}>Finishing…</p>
      ) : (<React.Fragment>
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '4px 0 14px', textWrap: 'pretty' }}>
          The computer is showing a check code. Does it match this one?
        </p>
        <div style={{ textAlign: 'center', marginBottom: 14, border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)', padding: '14px 12px' }}>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 700, letterSpacing: '.5px' }}>CHECK CODE</div>
          <div style={{ fontFamily: 'var(--mono)', fontSize: 25, fontWeight: 700, letterSpacing: '3px', color: 'var(--ink)', margin: '4px 0 2px' }}>{sas}</div>
        </div>
        <button onClick={onConfirm} style={{ width: '100%', padding: 15, borderRadius: 15, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 700 }}>They match</button>
        <button onClick={() => { setSas(''); setErr('Stopped — if the codes differ, the code you scanned was read by another computer. Scan the fresh code it shows, and tell a steward if it happens again.'); setStage('scan'); }} style={{ width: '100%', padding: 13, borderRadius: 14, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', fontFamily: 'var(--font-ui)', fontSize: 15, fontWeight: 700, color: 'var(--ink)', marginTop: 8 }}>They’re different</button>
      </React.Fragment>)}
    </BottomSheet>
  );
}
window.ConnectBrowserSheet = ConnectBrowserSheet;

function InviteSheet({ open, onClose, identity, ctx }) {
  // L4: a friend invite is a JOIN LINK — no identity handed over. They open it, their app mints its own key,
  // and they follow the church (held pending until a steward admits them if approval is required).
  // Only while OPEN: this sheet is always mounted (app.jsx), and the link asks Fellowship.inviteRelayFor, which walks
  // the church's admitted relay set. A closed sheet has nothing to show. NostrSheet's invite pane is already open-only.
  const url = open ? joinLinkFor(ctx) : '';
  const qrSvg = (url && window.TrinityIdentity && window.TrinityIdentity.qrSVG) ? window.TrinityIdentity.qrSVG(url) : '';
  const shareInvite = async () => {
    if (!url) return;
    const Cap = window.Capacitor, P = Cap && Cap.Plugins;
    try {
      if (P && P.Share && Cap.isNativePlatform && Cap.isNativePlatform()) { await P.Share.share({ title: 'Join ' + ((ctx.church && ctx.church.name) || 'our church') + ' on TrinityOne', text: 'Tap to join — no email or phone needed:', url }); return; }
      if (navigator.share) { await navigator.share({ title: 'TrinityOne invite', text: 'Tap to join our church:', url }); return; }
    } catch (e) {}
    try { if (navigator.clipboard) await navigator.clipboard.writeText(url); } catch (e) {}
    ctx.toast('Invite link copied');
  };
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="84%" z={60}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700 }}>Invite a member</div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '4px 0 18px', textWrap: 'pretty' }}>
        Have them scan this (or share the link) to join {(ctx.church && ctx.church.name) || 'your church'}. They set up their own private key on their phone — no email or phone number needed.</p>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 18 }}>
        <div style={{ padding: 16, borderRadius: 22, background: '#fff', boxShadow: 'var(--shadow-lg)', width: 196, height: 196, boxSizing: 'border-box', display: 'flex' }}
          dangerouslySetInnerHTML={{ __html: qrSvg }} />
      </div>
      <button onClick={shareInvite} style={{ width: '100%', padding: 15, borderRadius: 15, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
        <Icon name="share" size={17} color="#fff" /> Share invite link</button>
    </BottomSheet>
  );
}
window.InviteSheet = InviteSheet;

// ════════ Relays sheet (network only) ════════
// WHAT USED TO BE HERE, and why it is not. A `SUGGESTED_RELAYS` list shipped six hostnames — five generic
// public Nostr relays plus one on a domain we do not run — with a complete add flow (`normalizeRelay`,
// `commitAdd`, `remaining`) sitting one line of JSX away from being live. TrinityOne relays are a closed
// network (reference/DOMAIN.md): every protection in this product lives in the relay, so publishing a
// church's documents to a generic relay hands a sealed care request to a machine that will serve it to
// anyone who asks. A member never needs to choose a relay — they get their church's when they join it —
// so there is nothing here to suggest, and no add flow left to be switched on by accident.

function RelaysSheet({ open, onClose, ctx }) {
  const FS = window.Fellowship;
  // REAL source of truth: the live transport's configured relays (full ws/wss URLs)
  // "Connected" now means the thing it always claimed to: this box is carrying your church's traffic, RIGHT
  // NOW. It used to be hard-coded 'on' for every entry in the list; then it meant "proved once, green for
  // ever". Under the closed network a relay stays in the list, keeps being retried and keeps being
  // re-checked, but nothing is published to it until it has proved it holds a key this church's network
  // contains — so an address in the list is not evidence of anything on its own, and a proof from last month
  // is not evidence the box is answering today. Connected = PROVED and LIVE (owner decision 2026-11-24).
  //
  // C3: a row carries the PROVED KEY as well as verified/not, so one BOX reached by several addresses collapses
  // to one row below. `relayDetail` is the read-only per-url accessor (verified + the proved key); it falls
  // back to the boolean `relayVerified` on an older engine (key unknown → nothing dedupes, i.e. the old flat
  // behaviour), and to verified before any gate exists.
  const detail = (u) => {
    if (FS && FS.relayDetail) { try { const d = FS.relayDetail(u) || {}; return { verified: !!d.verified, key: d.key || '' }; } catch (e) {} }
    if (FS && FS.relayVerified) { try { return { verified: !!FS.relayVerified(u), key: '' }; } catch (e) {} }
    return { verified: true, key: '' };
  };
  // A list row carries only what the GATE knows: url, verified (proof), proved key. Liveness is layered on at
  // render time from the probe state below, so a listener that re-seeds the list can never bake in a stale
  // liveness answer.
  const fromReal = () => FS && FS.relays
    ? FS.relays.map(u => { const d = detail(u); return { url: u, verified: d.verified, key: d.key }; })
    : (window.TrinityData.RELAYS || []).map(r => ({ url: r.url, verified: r.status === 'on', key: '' }));
  const [list, setList] = useIx(null);

  // CONNECTED MEANS CONNECTED RIGHT NOW (owner decision 2026-11-24). Proof used to be the whole of "Connected"
  // — proved once, green for ever, "otherwise the list grows for ever". So a proved row now also needs a LIVE
  // answer from Fellowship.relayStatus() (throwaway WS probe, 2.5s timeout, per configured address) before it
  // says Connected; a proved box the probe cannot reach reads "Not reachable", and while the probe is still
  // out it reads "Checking" — never a flash of "Not reachable" over a box that is merely un-asked.
  // PROOF STILL DECIDES EVERYTHING ELSE: which section a row sits in, and whether Remove exists, key off
  // `verified` alone — a proved box that is briefly offline must never grow a Remove button.
  // relayStatus() opens throwaway sockets OUTSIDE the pool (see the caution at app/app.jsx:816), so it runs
  // only when the sheet is open: once on open, and debounced behind the same relay events the list follows.
  // No free-running loop. `gone` stops a probe landing after close from setting state; `seq` makes
  // overlapping probes latest-wins.
  const [live, setLive] = useIx(null);
  useIxE(() => {
    if (!open) return;
    if (!(FS && FS.relayStatus)) return;
    let gone = false, seq = 0, timer = null;
    const run = () => { const my = ++seq; Promise.resolve(FS.relayStatus()).then(arr => { if (gone || my !== seq) return; const m = {}; for (const r of (arr || [])) { if (r && r.url) m[r.url] = r.status; } setLive(m); }).catch(() => {}); };
    const probe = () => { if (timer) clearTimeout(timer); timer = setTimeout(run, 250); };
    run();
    window.addEventListener('trinity-relays', probe);
    window.addEventListener('trinity-relays-verified', probe);
    return () => { gone = true; if (timer) clearTimeout(timer); window.removeEventListener('trinity-relays', probe); window.removeEventListener('trinity-relays-verified', probe); };
  }, [open]);
  // An engine without relayStatus (older bundle) cannot be probed: keep the old proof-only meaning rather
  // than pinning every row on "Checking" for ever.
  const liveOf = (u) => { if (!(FS && FS.relayStatus)) return 'on'; if (!live) return 'wait'; return live[u] === 'on' ? 'on' : 'off'; };

  // (re)seed each time the sheet opens, and follow live relay changes
  useIxE(() => {
    if (!open) return;
    setList(fromReal());
    const refresh = () => setList(fromReal());
    window.addEventListener('trinity-relays', refresh);
    window.addEventListener('trinity-relays-verified', refresh);
    return () => { window.removeEventListener('trinity-relays', refresh); window.removeEventListener('trinity-relays-verified', refresh); };
  }, [open]);

  // Status is layered on HERE, at render, so the latest probe answer always wins over whatever the list
  // listeners re-seeded: on = proved and live now, wait = proved, probe still out, off = proved but the
  // probe could not reach it, checking = not proved (the old meaning, unchanged).
  const rows = (list || fromReal()).map(r => ({ url: r.url, verified: !!r.verified, key: r.key || '', status: r.verified ? liveOf(r.url) : 'checking' }));
  const bare = (u) => (u || '').replace(/^wss?:\/\//, '');

  // ONE ROW PER BOX. A proved key means "this machine", so several addresses that proved the SAME key are one
  // box and show once (the first); rows with no proved key — every unproven address — are never collapsed, so a
  // list of stranger addresses stays a list. Dedupe preserves order. A box is as reachable as its BEST
  // address: a self-hosting box whose tunnel name answers while its LAN address does not is connected.
  const RANK = { on: 2, wait: 1, off: 0 };
  const oneRowPerBox = (arr) => {
    const seen = new Map(), out = [];
    for (const r of arr) {
      if (!r.key) { out.push(r); continue; }
      const prev = seen.get(r.key);
      if (prev) { if ((RANK[r.status] || 0) > (RANK[prev.status] || 0)) prev.status = r.status; continue; }
      const own = { url: r.url, verified: r.verified, key: r.key, status: r.status };
      seen.set(r.key, own); out.push(own);
    }
    return out;
  };
  // The SPLIT keys off PROOF, not liveness: a proved box that is briefly offline stays in the lead section
  // (with its honest label) and never drops in among the strangers where Remove lives.
  const verifiedRows = oneRowPerBox(rows.filter(r => r.verified));
  const checkingRows = rows.filter(r => !r.verified);
  // Proved boxes split by LIVENESS for display only (owner 2026-12-11): the ones carrying traffic now
  // (Connected, or still Checking on a cold boot) lead the sheet; proved boxes the probe can't reach right
  // now ('off' = "Not reachable") are tucked under a collapsed "Not reachable now (n)" disclosure so a
  // multi-church / self-hosting member isn't shown a wall of offline rows. DISPLAY ONLY — the engine keeps
  // every relay (a briefly-down box must never be dropped) and routing is untouched; this only groups rows.
  const liveVerified = verifiedRows.filter(r => r.status === 'on' || r.status === 'wait');
  const downVerified = verifiedRows.filter(r => r.status === 'off');

  // REMOVE EXISTED AND WAS NEVER RENDERED. Audit 2026-09-02 #9.
  //
  // An address gets into this list from an invite, and nothing ever takes one out. It stays, is retried,
  // and keeps receiving a signed NIP-42 AUTH and the shape of this member's church and groups every time it
  // is re-checked — including one adopted from a hostile invite before the C5 gate existed. The control to
  // drop it was written and left unwired, so there was no way, in the product, to stop talking to an address.
  //
  // Offered only on rows that have NOT proved themselves, and never on a canonical address: a relay actually
  // carrying this church's traffic is not something to remove by accident, and dropping a shipped default is
  // how a member loses their church rather than a stray address. (The dead `toggle` above it, which only
  // changed a row's colour, is gone.)
  const [confirmDrop, setConfirmDrop] = useIx(null);
  // The unproven addresses live under a COLLAPSED disclosure ("Addresses being checked (n)"), so the sheet
  // leads with what is actually carrying the church's traffic. Collapsed by default — but a half-finished drop
  // inside it must not linger out of sight: clearing confirmDrop when the disclosure folds closes the same hole
  // the sheet-close and row-not-removable effects below close. The Remove control only ever appears on these
  // rows, so this is where an armed confirmation can hide.
  const [showChecking, setShowChecking] = useIx(false);
  const [showDown, setShowDown] = useIx(false);
  useIxE(() => { if (!showChecking) setConfirmDrop(null); }, [showChecking]);
  // ⚠ AN ABANDONED CONFIRMATION MUST NOT SURVIVE THE SHEET CLOSING. `confirmDrop` holds a URL and nothing
  // cleared it, so: tap "Stop using", think better of it, close the sheet — and on reopening, the DESTRUCTIVE
  // "Confirm: stop using" button is sitting in the exact slot the harmless "asks you to confirm" button
  // normally occupies. Same row, same place, one tap, no second chance. Rendered and driven to prove it.
  // The four sibling sheets in this file already reset on `!open` (backup, PIN, recovery, transfer); this one
  // was simply missed. Found 2026-09-15.
  useIxE(() => { if (!open) setConfirmDrop(null); }, [open]);
  // ⚠ AND IT MUST ALSO GO WHEN THE ROW STOPS BEING REMOVABLE — the sheet closing was only half of it, which
  // the review of the first fix proved by driving the real component: a relay that CONNECTS (canRemove goes
  // false, the whole control disappears) and then lapses again brings the destructive button straight back,
  // still armed, with the member having done nothing at all in between. Relays connect and drop constantly;
  // that path needs no mistake by anyone. Clearing on url-not-found also covers a row leaving the list.
  useIxE(() => {
    if (!confirmDrop) return;
    const r = (list || []).find(x => x && x.url === confirmDrop);
    if (!r || !canRemove(r)) setConfirmDrop(null);
  }, [list, confirmDrop]);
  const CANON = (FS && FS.CANONICAL_RELAYS) || ((FS && FS.CANONICAL_RELAY) ? [FS.CANONICAL_RELAY] : []);
  // Remove keys off PROOF, never liveness. `r.status !== 'on'` was the same thing while status meant proof;
  // now that 'on' also needs a live probe it would grow a Remove button on every proved box the moment its
  // socket dropped — and a member who removes their church's briefly-offline relay has removed their church.
  const canRemove = (r) => !r.verified && !CANON.includes(r.url);
  const remove = (u) => { setConfirmDrop(null); if (FS && FS.removeRelay) { FS.removeRelay(u); setList(fromReal()); } else setList(rows.filter(r => r.url !== u)); };

  const relayRow = (r) => (
    <div key={r.url} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
      <Icon name="globe" size={17} color={r.status === 'on' ? 'var(--sage)' : 'var(--ink-3)'} />
      <span style={{ flex: 1, minWidth: 0, fontFamily: 'monospace', fontSize: 13.5, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{bare(r.url)}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 700, color: r.status === 'on' ? 'var(--sage)' : 'var(--ink-3)' }}>
        <span style={{ width: 7, height: 7, borderRadius: 999, background: r.status === 'on' ? 'var(--sage)' : 'var(--ink-3)' }} />
        {r.status === 'on' ? 'Connected' : r.status === 'wait' ? 'Checking' : r.status === 'checking' ? 'Not in use' : 'Not reachable'}</span>
      {canRemove(r) ? (confirmDrop === r.url
        ? <React.Fragment>
            <button onClick={() => remove(r.url)} aria-label={'Confirm: stop using ' + bare(r.url)} style={{ border: 'none', background: 'var(--clay-ink)', color: 'var(--on-clay)', borderRadius: 8, padding: '5px 9px', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 11.5, flexShrink: 0 }}>Remove</button>
            <button onClick={() => setConfirmDrop(null)} aria-label="Keep it" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 8, padding: '5px 9px', cursor: 'pointer', color: 'var(--ink-3)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 11.5, flexShrink: 0 }}>Keep</button>
          </React.Fragment>
        : <button onClick={() => setConfirmDrop(r.url)} aria-label={'Stop using ' + bare(r.url) + ' — asks you to confirm'} title="This address has not shown it is one of your church's relays. Remove it and nothing more is sent to it." style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 8, padding: '5px 9px', cursor: 'pointer', color: 'var(--ink-3)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 11.5, flexShrink: 0 }}>Remove</button>) : null}
    </div>
  );

  return (
    <BottomSheet open={open} onClose={onClose} z={60}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700 }}>Relays</div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.5, margin: '4px 0 16px' }}>
        Relays carry your church’s messages across Nostr. They’re set up by the churches you join — you connect to a church’s relay automatically when you scan its invite.</p>

      {!rows.length ? (
        <div style={{ display: 'flex', gap: 10, padding: '14px 15px', borderRadius: 14, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          <Icon name="globe" size={18} color="var(--ink-3)" style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>No relay yet. Join a church — scan its invite QR — and you’ll connect to its relay here automatically.</span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* VERIFIED FIRST: the boxes actually carrying this church's traffic, one row per box. */}
          {liveVerified.map(relayRow)}

          {/* Proved boxes offline RIGHT NOW, collapsed so the sheet leads with what's connected (owner
              2026-12-11). Display only: they stay in the pool and keep being retried; Remove never appears
              here (proved rows), so no confirmDrop can hide under this fold. */}
          {downVerified.length ? (
            <React.Fragment>
              <button onClick={() => setShowDown(v => !v)} aria-label={'Not reachable now (' + downVerified.length + ')'} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '11px 14px', borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)', cursor: 'pointer', fontFamily: 'var(--font-ui)', textAlign: 'left', width: '100%', color: 'var(--ink-2)' }}>
                <Icon name="globe" size={16} color="var(--ink-3)" style={{ flexShrink: 0 }} />
                <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600 }}>Not reachable now ({downVerified.length})</span>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)' }}>{showDown ? 'Hide' : 'Show'}</span>
              </button>
              {showDown ? downVerified.map(relayRow) : null}
            </React.Fragment>
          ) : null}

          {/* The addresses still being checked are tucked under a collapsed disclosure, so the sheet leads with
              what is in use. They are NOT hidden — "cached paints before authority": a sheet that showed nothing
              until a proof landed would look empty on a cold boot. Opening it is also the only place the Remove
              control appears (unproven rows only), and collapsing it clears any armed confirmDrop. */}
          {checkingRows.length ? (
            <React.Fragment>
              <button onClick={() => setShowChecking(v => !v)} aria-label={'Addresses being checked (' + checkingRows.length + ')'} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '11px 14px', borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)', cursor: 'pointer', fontFamily: 'var(--font-ui)', textAlign: 'left', width: '100%', color: 'var(--ink-2)' }}>
                <Icon name="shield" size={16} color="var(--ink-3)" style={{ flexShrink: 0 }} />
                <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600 }}>Addresses being checked ({checkingRows.length})</span>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)' }}>{showChecking ? 'Hide' : 'Show'}</span>
              </button>
              {showChecking ? (
                <React.Fragment>
                  <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5, margin: '2px 2px 4px' }}>
                    Nothing is sent to these until they’ve shown they’re one of your church’s relays. They stay here and are checked again.</p>
                  {checkingRows.map(relayRow)}
                </React.Fragment>
              ) : null}
            </React.Fragment>
          ) : null}
        </div>
      )}
    </BottomSheet>
  );
}
window.RelaysSheet = RelaysSheet;
