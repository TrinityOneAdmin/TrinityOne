// screens-library.jsx — modules home (Bibles, Commentaries, Dictionaries, Devotionals, Books, Journals) + collections + journal
function ModuleTile({ m, onClick }) {
  return (
    <div onClick={onClick} style={{
      display: 'flex', alignItems: 'center', gap: 13, padding: 14, borderRadius: 18,
      background: 'var(--surface)', border: '1px solid var(--line)', cursor: 'pointer', boxShadow: 'var(--shadow)'
    }}>
      <div style={{ width: 44, height: 44, borderRadius: 13, flexShrink: 0,
        background: `color-mix(in oklab, ${safeCssColor(m.accent)} 16%, var(--surface))`,
        display: 'flex', alignItems: 'center', justifyContent: 'center', color: safeCssColor(m.accent) }}>
        <Icon name={m.icon} size={23} stroke={1.8} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5 }}>{m.name}</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>{m.count}</div>
      </div>
      <Icon name="chevR" size={18} color="var(--ink-3)" />
    </div>);

}

function LibraryScreen({ ctx }) {
  const D = window.TrinityData;
  const [view, setView] = React.useState('library');
  // A COMPUTER shows Watch & Listen and Library side by side, so there is no tab to pick. The hook above stays unconditional.
  if (ctx.desktop) return <DesktopLibrary ctx={ctx} />;
  return (
    <ScreenScroll top="calc(env(safe-area-inset-top, 0px) + 8px)">
      {/* segmented: Watch & Listen / Library (Library is still the view that opens first).
          A church that publishes AUDIO sermons had them filed under a tab named "Watch", next to a "Listen"
          section holding only Audio Bibles. Nobody looking for a sermon to listen to opens Watch. */}
      <div style={{ display: 'flex', gap: 4, padding: 4, borderRadius: 15, background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 20 }} data-comment-anchor="dd2234f87c-div-30-7">
        {[['watch', 'Watch & Listen', 'play'], ['library', 'Library', 'library']].map(([id, label, ic]) => {
          const on = view === id;
          return (
            <button key={id} onClick={() => setView(id)} style={{
              flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '10px',
              borderRadius: 11, border: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 14,
              background: on ? 'var(--surface)' : 'transparent', color: on ? 'var(--clay)' : 'var(--ink-2)',
              boxShadow: on ? 'var(--shadow)' : 'none', transition: 'all .2s'
            }}><Icon name={ic} size={17} stroke={on ? 2.1 : 1.8} />{label}</button>);

        })}
      </div>

      {view === 'watch' ? <WatchView ctx={ctx} /> : <LibraryHome ctx={ctx} />}
    </ScreenScroll>);

}

// DESKTOP ONLY (ctx.desktop): the two halves of the Library page. No @media: the row wraps by itself, so below ~1080px of window
// (flex bases 440 + 340 + the 24px gap, plus the 240px sidebar and 36px of padding) Library stacks under Watch & Listen.
// 2026-12-08 (round 4): the page is no longer a centred 1180 column. Watch & Listen sits by the sidebar and takes ALL the room left over (grow 100000);
// Library keeps the width it had (45% of the row minus 22px, 340..493: the old 55/45 split's own arithmetic, capped where the 1180 column used to cap it)
// and sits at the right edge. Stacked (< 1080) each half is alone on its line, so Library's grow 1 fills the line as before.
function DesktopLibrary({ ctx }) {
  const head = { margin: '0 0 14px', fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 24, letterSpacing: '-.3px', color: 'var(--ink)' };
  return (
    <ScreenScroll top="calc(env(safe-area-inset-top, 0px) + 8px)">
      <div data-desktop-library style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <section data-lib-half="watch" style={{ flex: '100000 1 440px', minWidth: 0 }}>
          <h2 data-lib-heading="watch" style={head}>Watch &amp; Listen</h2>
          <WatchView ctx={ctx} />
        </section>
        <section data-lib-half="library" style={{ flex: '1 0 clamp(340px, calc(45% - 22px), 493px)', minWidth: 0 }}>
          <h2 data-lib-heading="library" style={head}>Library</h2>
          <LibraryHome ctx={ctx} />
        </section>
      </div>
    </ScreenScroll>);

}

function LibraryHome({ ctx }) {
  const D = window.TrinityData;
  // Which Library sections are folded shut (default: none). Session-only.
  const [folded, setFolded] = React.useState({});
  const fold = (id) => () => setFolded((f) => ({ ...f, [id]: !f[id] }));
  // honest module counts from what's actually installed (was hardcoded "12 versions / 8 sets / 3 entries" fakes)
  const inst = (window.Bible && window.Bible.installedMap && window.Bible.installedMap()) || {};
  const byCat = {}; for (const v of Object.values(inst)) { const c = (v && v.category) || 'bibles'; byCat[c] = (byCat[c] || 0) + 1; }
  const nBibles = (window.Bible && window.Bible.versions ? window.Bible.versions().length : 0) || byCat.bibles || 0;
  const nJournals = (ctx.journalEntries || []).length;
  const countFor = (id) => {
    if (id === 'journals') return nJournals === 0 ? 'None yet' : nJournals + (nJournals === 1 ? ' entry' : ' entries');
    const n = id === 'bibles' ? nBibles : id === 'commentaries' ? ((byCat.commentaries || 0) + (byCat.crossrefs || 0)) : (byCat[id] || 0);
    if (n === 0) return 'None yet';
    const noun = id === 'bibles' ? 'version' : id === 'commentaries' ? 'set' : id === 'dictionaries' ? 'reference' : 'item';
    return n + ' ' + noun + (n === 1 ? '' : 's');
  };
  return (
    <React.Fragment>
      {/* collections strip */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 22, animation: 'lumenFade .5s ease .05s both' }}>
        {D.COLLECTIONS.map((c) =>
        <button key={c.id} onClick={() => ctx.openCollection(c)} style={{
          flex: 1, minWidth: 0, padding: '13px 10px', borderRadius: 16, border: '1px solid var(--line)',
          background: 'var(--surface)', cursor: 'pointer', textAlign: 'left', color: 'var(--ink)', boxShadow: 'var(--shadow)',
          // DESKTOP: one slim row per counter (icon, number, name side by side) instead of a tall stack. The row now lives in the
          // Library HALF (~430px at a 1280 window, ~360px at 1120), so on EVERY width a counter puts its label on its own line under
          // icon + number (flexBasis 100%), uniformly: all three alike at 1120, never one wrapped and two not; "Highlights" is never clipped.
          ...(ctx.desktop ? { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: '2px 7px', padding: '10px 10px' } : null)
        }}>
            <Icon name={c.icon} size={20} color="var(--clay)" />
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 21, fontWeight: 700, marginTop: ctx.desktop ? 0 : 7, lineHeight: 1 }}>{window.MyData.count(c.id)}</div>
            <div style={{ fontSize: ctx.desktop ? 12.5 : 11, color: 'var(--ink-2)', fontWeight: 600, marginTop: ctx.desktop ? 0 : 3, lineHeight: 1.15, ...(ctx.desktop ? { flexBasis: '100%', textAlign: 'center' } : null) }}>{c.name}</div>
          </button>
        )}
      </div>

      <SectionLabel collapsed={!!folded.modules} onToggle={fold('modules')}>Modules</SectionLabel>
      {!folded.modules && <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginBottom: 24, animation: 'lumenFade .5s ease .1s both' }}>
        {D.MODULES.map((m) => <ModuleTile key={m.id} m={{ ...m, count: countFor(m.id) }} onClick={() =>
          m.id === 'bibles' ? ctx.openStore('language', 'bibles')
          : m.id === 'dictionaries' ? ctx.openStore('featured', 'dictionaries')
          : m.id === 'commentaries' ? ctx.openStore('featured', 'commentaries')
          : ctx.openModule(m)
        } />)}
      </div>}

      <SectionLabel collapsed={!!folded.listen} onToggle={fold('listen')}>Audio Modules</SectionLabel>
      {!folded.listen && <div style={{ marginBottom: 24, animation: 'lumenFade .5s ease .12s both' }}>
        <button onClick={() => ctx.openAudioBibles()} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 13, padding: 14, borderRadius: 18, border: '1px solid var(--line)', background: 'var(--surface)', boxShadow: 'var(--shadow)', cursor: 'pointer', fontFamily: 'var(--font-ui)', textAlign: 'left' }}>
          <div style={{ width: 46, height: 46, borderRadius: 13, flexShrink: 0, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="headphones" size={22} color="currentColor" /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink)' }}>Audio Bibles</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Download the World English Bible to listen offline</div>
          </div>
          <Icon name="chevR" size={18} color="var(--ink-3)" />
        </button>
      </div>}

      <SectionLabel action="+ New" onAction={() => ctx.newJournal()} collapsed={!!folded.journal} onToggle={fold('journal')}>Recent journal</SectionLabel>
      {!folded.journal && <div style={{ display: 'flex', flexDirection: 'column', gap: 11, animation: 'lumenFade .5s ease .15s both' }}>
        {(ctx.journalEntries || D.JOURNAL).length === 0 ? (
          <button onClick={() => ctx.newJournal()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '30px 20px', borderRadius: 18,
            border: '1px dashed var(--line)', background: 'var(--surface-2)', cursor: 'pointer', color: 'var(--ink-3)', fontFamily: 'var(--font-ui)' }}>
            <Icon name="pen" size={24} color="var(--clay)" />
            <span style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--ink-2)' }}>Start your first reflection</span>
          </button>
        ) : null}
        {(ctx.journalEntries || D.JOURNAL).map((j) =>
        <div key={j.id} onClick={() => ctx.openJournal(j)} style={{
          padding: 15, borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)',
          cursor: 'pointer', position: 'relative', overflow: 'hidden', boxShadow: 'var(--shadow)'
        }}>
            <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, background: j.color }} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--clay)' }}>{j.ref || 'Reflection'}</span>
              <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{j.date}</span>
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, marginBottom: 3 }}>{j.title}</div>
            <p style={{ margin: 0, fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.5, color: 'var(--ink-2)',
            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{j.body}</p>
          </div>
        )}
      </div>}
    </React.Fragment>);

}

// ── encrypted full backup (keys, journals, notes, highlights, books) ──
function BackupCard({ ctx }) {
  const [picking, setPicking] = React.useState(false);
  const [pass, setPass] = React.useState('');
  const [show, setShow] = React.useState(false);
  const [busy, setBusy] = React.useState('');     // '' | 'local' | 'cloud'
  const [done, setDone] = React.useState(null);   // null | 'device' | 'downloads' | 'cloud'
  const fileRef = React.useRef(null);
  // RESTORE, IN THIS SCREEN. This used to be window.prompt for the passphrase — a system dialog that shows it
  // in clear, asked BEFORE the file had been read, so choosing the wrong file wasted it — and failures came
  // back as a toast that vanished while the member was still reading it. Same shape as the first-run route in
  // identity.jsx: recognise the file, then ask, then say what went wrong and leave it on screen.
  // UX audit 2026-08-16, findings F5/F6.
  const [rFile, setRFile] = React.useState(null);   // { name, text }
  const [rPass, setRPass] = React.useState('');
  const [rShow, setRShow] = React.useState(false);
  const [rErr, setRErr] = React.useState('');
  const [rBusy, setRBusy] = React.useState('');
  const secure = (typeof window !== 'undefined') && window.isSecureContext && (typeof crypto !== 'undefined') && crypto.subtle;

  const INCLUDED = [
  { ic: 'key', label: 'Recovery key', sealed: true },
  { ic: 'pen', label: 'Journals & notes' },
  { ic: 'marker', label: 'Highlights' },
  { ic: 'bookmark', label: 'Bookmarks' },
  { ic: 'shield', label: 'Your notes, encrypted', sub: 'a backup keeps a copy even if you lose every device' }];

  // NO "OK" RUNG. This file holds the member's twelve words, so it is not a document that a six-character
  // code protects — an attacker who has it guesses offline, on their own hardware, for as long as they like.
  // The floor is enforced in app/backup.jsx (checkPass); this only describes what they have typed.
  const PMIN = (window.TrinityBackup && window.TrinityBackup.PASS_MIN) || 12;
  const strength = pass.length === 0 ? null
    : /^\d+$/.test(pass) ? { t: 'Numbers only — quick to guess', c: 'var(--clay)' }
    : pass.length < PMIN ? { t: 'Too short for this file', c: 'var(--clay)' }
    : pass.length < 20 ? { t: 'Good', c: 'var(--sage)' }
    : { t: 'Strong', c: 'var(--sage)' };

  const run = async (mode) => {
    if (!secure) { ctx.toast('Open the app over https to make a backup'); return; }
    // SECURITY-AUDIT-2026-07-20 M1: this floor was 4 while the recovery-sheet path requires 6. This file
    // contains the member's SEED (collectMember embeds `identity`) — the card calling it "your data" does
    // not make it less of a key file. Same floor, same reasoning, everywhere.
    // Ask the engine rather than inventing a number here — three screens invented three different ones (6, 6
    // and 4) and none of them was the rule that actually applied.
    try { window.TrinityBackup.checkPass(pass); } catch (e) { ctx.toast(e.message); return; }
    setBusy(mode);
    try {
      // SECURITY-AUDIT-2026-07-20 C3 (SILENT DATA LOSS): collectMember() is async and was NOT awaited.
      // JSON.stringify(<Promise>) is "{}" — no throw — so the app encrypted an EMPTY object, wrote it out,
      // and reported "Saved to your device". Restoring it on a new phone succeeded silently and restored
      // NOTHING: no seed, no notes, no journals, no highlights, no followed churches. For a self-custodial
      // app that is the one unrecoverable failure. The sibling path in identity-extras.jsx awaited
      // correctly — this is what a duplicated flow costs.
      const obj = await window.TrinityBackup.collectMember();
      // Never hand the member a file that cannot restore them. Deliberately checks the SHAPE, not
      // `identity` — a key imported without a phrase legitimately has none (see the wizard's
      // "imported — keep your original backup" path), and those members must still be able to back up.
      // A Promise has neither `kind` nor `local`, so this catches the bug above and stays quiet otherwise.
      if (!obj || obj.kind !== 'member' || !obj.local) throw new Error('couldn’t read your account data — nothing was saved');
      const text = await window.TrinityBackup.encryptObj(obj, pass);
      const name = 'trinityone-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      const res = await window.TrinityBackup.saveFile(name, text, mode);
      setBusy(''); setDone((res && res.where) || mode);
      // Name the place and say it is theirs to keep — the file lands in the phone's shared Documents folder,
      // so "saved" without a location or a next step leaves a member who cannot check it and will not move it.
      const at = (window.TrinityBackup.savedWhere && window.TrinityBackup.savedWhere(res)) || '';
      // ⚠ RECORD IT, OR THE MEMBER IS NAGGED FOR EVER OVER A BACKUP THEY HAVE ACTUALLY MADE. This file is
      // the same file the recovery hub writes, from the same collectMember(), and it carries the member's
      // twelve words — so completing it here DOES make them recoverable. Only the hub's copy of this flow
      // recorded that, so a member who backed up from this card kept seeing "Secure your account" and an
      // empty backup date. Measured on a phone, 2026-09-14. One writer now, in app/backup.jsx.
      //
      // ⚠ ON THE `else` BRANCH ONLY. `res.warn` is saveFile saying the direct write did not happen and it
      // fell back — its message tells the member no copy may have been kept, and recording a backup over
      // that sentence is audit 2026-09-02 #7 exactly: the nudge goes quiet for the people who have no file.
      if (res && res.warn) { ctx.toast(res.warn); }
      else { if (window.TrinityBackup.recordBackup) window.TrinityBackup.recordBackup();
        ctx.toast(at ? ('Saved to ' + at + ' — keep a copy somewhere safe') : (mode === 'local' ? 'Saved to your device — keep a copy somewhere safe' : 'Backup ready to store')); }
      setTimeout(() => { setDone(null); setPicking(false); setPass(''); }, 2200);
    } catch (e) { setBusy(''); ctx.toast('Backup failed: ' + (e.message || e)); }
  };

  // 1 · read and recognise the file. Nothing is typed yet, so a wrong file costs nothing.
  const onRestoreFile = async (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    setRErr(''); setRFile(null); setRPass('');
    if (!f) return;
    let text = '';
    try { text = await window.TrinityBackup.readFile(f); }
    catch (err) { setRErr('Couldn’t read that file. Try choosing it again.'); return; }
    let env = null; try { env = JSON.parse(text); } catch (err) {}
    if (!env || env.app !== 'trinityone-backup') {
      setRErr('That isn’t a TrinityOne backup. Look for a file named like “trinityone-backup-2026-08-16.json”.');
      return;
    }
    setRFile({ name: f.name || 'your backup', text });
  };
  // 2 · open it, and only then talk about replacing anything.
  const doRestoreFile = async () => {
    if (!rFile || rBusy) return;
    setRErr(''); setRBusy('Opening…');
    let obj = null;
    try { obj = await window.TrinityBackup.decryptStr(rFile.text, rPass); }
    catch (err) {
      setRBusy('');
      setRErr(/passphrase|damaged/i.test((err && err.message) || '')
        ? 'That password didn’t open the file. Check what you wrote down when you made it — if it was several words, type them with spaces between.'
        : ((err && err.message) || 'Couldn’t open that file.'));
      return;
    }
    if (!obj || obj.kind !== 'member') {
      setRBusy('');
      setRErr(obj && obj.kind === 'steward'
        ? 'That’s a church backup, not a member backup. It belongs in the steward console.'
        : 'That file doesn’t say what it is, so it isn’t safe to restore.');
      return;
    }
    // SECURITY-AUDIT-2026-07-20 H1 (was 06-24 L6, fixed in ONE of the two copies): applyMember() calls
    // importMnemonic() and permanently REPLACES the on-device key. Pick the wrong .json out of Downloads and
    // your key is gone. Plain window.confirm is DELIBERATE and stays — overwriting a self-custodial key
    // should look unambiguous and a little ugly, not slick (AUDIT-BACKLOG: won't-do). Only the passphrase
    // prompt moved in-app; this is a different question and a decided one.
    if (obj.identity) {
      const ID = window.TrinityIdentity;
      const cur = (ID && ((ID.current && ID.current.npub) || ID.npub)) || '';
      const msg = 'This will REPLACE the account on this phone with the one in the backup.\n\n'
        + (cur ? 'On this phone now: ' + cur.slice(0, 18) + '…\n' : '')
        + '\nThe current account will be UNRECOVERABLE unless you saved its 12 words.\n\nContinue?';
      if (!window.confirm(msg)) { setRBusy(''); return; }
    }
    try { await window.TrinityBackup.applyMember(obj); }
    catch (err) { setRBusy(''); setRErr((err && err.message) || 'Couldn’t restore that backup.'); return; }
    setRBusy(''); setRFile(null); setRPass('');
    ctx.toast('Backup restored');
  };

  return (
    <div style={{ marginBottom: 13, borderRadius: 18, background: 'var(--surface-2)', border: '1px solid var(--line)', overflow: 'hidden' }}>
      <input ref={fileRef} type="file" accept="application/json,.json" onChange={onRestoreFile} style={{ display: 'none' }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 15px 11px' }}>
        <div style={{ width: 38, height: 38, borderRadius: 12, flexShrink: 0, background: 'color-mix(in oklab, var(--clay) 14%, var(--surface))', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="cloud" size={21} stroke={1.9} /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>Back up your data</div>
          <div style={{ fontSize: 12, color: 'var(--ink-2)', lineHeight: 1.35 }}>This file contains your 12 words. Anyone who opens it is you — keep it like a spare front-door key.</div>
        </div>
        {!picking ? <button onClick={() => setPicking(true)} style={{ border: 'none', background: 'var(--clay)', color: 'var(--on-clay)',
          fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)', padding: '9px 14px', borderRadius: 11, flexShrink: 0 }}>Back up</button> : null}
      </div>

      {/* what's included */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '0 15px 11px' }}>
        {INCLUDED.map((it) =>
        <span key={it.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 999,
          background: 'var(--surface)', border: '1px solid var(--line)', fontSize: 11.5, fontWeight: 600, color: 'var(--ink-2)' }}>
            <Icon name={it.ic} size={13} color={it.sealed ? 'var(--clay)' : 'var(--ink-3)'} />{it.label}
            {it.sealed ? <Icon name="lock" size={11} color="var(--clay)" /> : null}
          </span>
        )}
      </div>

      {/* security note — always visible */}
      <div style={{ display: 'flex', gap: 8, padding: '0 15px 13px', fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.45 }}>
        <Icon name="shield" size={14} color="var(--sage)" style={{ flexShrink: 0, marginTop: 1 }} />
        <span>Sealed with your passphrase. Nobody <i>without that passphrase</i> can open it — but anyone who has both the file and the passphrase becomes you, and can read your church's private messages. Where you keep it matters. <b style={{ color: 'var(--ink-2)' }}>Your 12 words on paper still matter most</b> — they bring your account back with no file at all.</span>
      </div>

      {picking ? (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9, padding: '0 12px 13px', animation: 'lumenFade .2s ease both' }}>
        {!secure ? (
          <div style={{ display: 'flex', gap: 8, padding: '10px 12px', borderRadius: 12, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 26%, transparent)', fontSize: 12, color: 'var(--ink-2)', lineHeight: 1.45 }}>
            <Icon name="lock" size={15} color="var(--clay)" style={{ flexShrink: 0, marginTop: 1 }} />
            <span>You’re on an <b>http</b> address — the browser disables encryption here. Open the app over <b>https</b> to create a backup.</span>
          </div>
        ) : null}
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.4px', color: 'var(--ink-3)', padding: '2px 3px 0', textTransform: 'uppercase' }}>Passphrase or PIN</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input value={pass} onChange={e => setPass(e.target.value)} type={show ? 'text' : 'password'} placeholder="a memorable passphrase, or a PIN"
            style={{ flex: 1, height: 44, padding: '0 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 14.5, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none' }} />
          <button onClick={() => setShow(s => !s)} style={{ border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', borderRadius: 12, padding: '0 14px', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>{show ? 'Hide' : 'Show'}</button>
        </div>
        {strength ? <div style={{ fontSize: 11.5, color: strength.c, fontWeight: 600, padding: '0 3px' }}>{strength.t}</div> : null}

        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => run('local')} disabled={!!busy || pass.length < PMIN || !secure} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '12px', borderRadius: 12,
            border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', opacity: (busy || pass.length < PMIN || !secure) ? 0.55 : 1 }}>
            <Icon name={done === 'device' || done === 'downloads' ? 'check' : 'arrowUp'} size={16} color="var(--clay)" style={done === 'device' || done === 'downloads' ? null : { transform: 'rotate(180deg)' }} /> {busy === 'local' ? 'Saving…' : (done === 'device' || done === 'downloads') ? 'Saved' : 'Save to device'}</button>
          <button onClick={() => run('cloud')} disabled={!!busy || pass.length < PMIN || !secure} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '12px', borderRadius: 12,
            border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)', opacity: (busy || pass.length < PMIN || !secure) ? 0.55 : 1 }}>
            <Icon name={done === 'cloud' ? 'check' : 'cloud'} size={16} color="#fff" /> {busy === 'cloud' ? 'Sealing…' : done === 'cloud' ? 'Ready' : 'Save to cloud'}</button>
        </div>
        <button onClick={() => fileRef.current && fileRef.current.click()} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '10px', borderRadius: 12,
          border: 'none', background: 'transparent', color: 'var(--ink-2)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>
          <Icon name="refresh" size={15} color="var(--ink-3)" /> {rFile ? 'Choose a different file' : 'Restore from a backup file'}</button>

        {/* The password step appears only once a file has been recognised — so a wrong file is caught before
            anything is typed, and the member never spends a password on the wrong thing. */}
        {rFile ? (
          <div style={{ padding: '2px 2px 4px' }}>
            <div style={{ fontSize: 12.5, color: 'var(--sage)', fontWeight: 700, marginBottom: 7 }}>✓ {rFile.name}</div>
            <div style={{ position: 'relative' }}>
              <input type={rShow ? 'text' : 'password'} value={rPass} autoCapitalize="none" autoCorrect="off" spellCheck={false}
                onChange={e => { setRPass(e.target.value); setRErr(''); }}
                onKeyDown={e => { if (e.key === 'Enter' && rPass) doRestoreFile(); }}
                placeholder="the password you chose for this backup"
                style={{ width: '100%', boxSizing: 'border-box', height: 44, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface)', padding: '0 66px 0 13px', fontSize: 14.5, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none' }} />
              <button onClick={() => setRShow(v => !v)} style={{ position: 'absolute', right: 5, top: 5, height: 34, padding: '0 11px', borderRadius: 10, border: 'none', background: 'var(--surface-2)', color: 'var(--ink-2)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 700 }}>{rShow ? 'Hide' : 'Show'}</button>
            </div>
            <button onClick={doRestoreFile} disabled={!rPass.trim() || !!rBusy}
              style={{ width: '100%', marginTop: 8, padding: 12, borderRadius: 12, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 13.5, cursor: (!rPass.trim() || rBusy) ? 'not-allowed' : 'pointer', fontFamily: 'var(--font-ui)', opacity: (!rPass.trim() || rBusy) ? .5 : 1 }}>
              {rBusy || 'Restore this backup'}</button>
          </div>
        ) : null}
        {/* …and the error stays put, next to the thing that can be fixed. */}
        {rErr ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 700, lineHeight: 1.45, margin: '0 2px 6px', padding: '9px 11px', borderRadius: 11, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 30%, transparent)' }}>{rErr}</div> : null}
      </div>
      ) : null}
    </div>);

}

// ── journal entry overlay ──
function JournalView({ entry, open, onClose, ctx }) {
  if (!entry) return null;
  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 16px 6px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <IconBtn name="pen" onClick={() => { onClose(); setTimeout(() => ctx && ctx.editJournal(entry), 220); }} />
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '12px 22px 30px' }}>
        <span style={{ display: 'inline-block', background: entry.color, color: 'var(--ink)', padding: '5px 12px',
          borderRadius: 999, fontSize: 12.5, fontWeight: 700, marginBottom: 14 }}>{entry.ref || 'Reflection'}</span>
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, margin: '0 0 6px', lineHeight: 1.1 }}>{entry.title}</h1>
        <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 22 }}>{entry.date}</div>
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 19, lineHeight: 1.65, color: 'var(--ink)', textWrap: 'pretty', whiteSpace: 'pre-wrap' }}>{entry.body}</p>
      </div>
    </Overlay>);

}

// ── journal editor (create / edit / delete) ──
const JOURNAL_COLORS = ['var(--hl-yellow)', 'var(--hl-green)', 'var(--hl-pink)', 'var(--hl-blue)', 'var(--hl-clay)'];

function JournalEditor({ entry, open, onClose, ctx }) {
  const editing = !!(entry && entry.id);
  const [selBook, setSelBook] = React.useState(null);
  const [selChap, setSelChap] = React.useState(null);
  const [selVerse, setSelVerse] = React.useState(null);
  const [selEndVerse, setSelEndVerse] = React.useState(null);
  const [pickOpen, setPickOpen] = React.useState(null);
  const [title, setTitle] = React.useState('');
  const [body, setBody] = React.useState('');
  const [color, setColor] = React.useState('var(--hl-yellow)');
  const ref = selBook ? (selBook.name + (selChap ? ' ' + selChap + (selVerse ? ':' + selVerse + (selEndVerse && selEndVerse > selVerse ? '-' + selEndVerse : '') : '') : '')) : '';
  React.useEffect(() => {
    if (open) {
      const _r = (entry && entry.ref) ? window.Bible.parseRef(entry.ref) : null;
      if (_r && _r.book) {
        const meta = (window.Bible.bookMeta ? window.Bible.bookMeta() : []).find(b => b.num === _r.book);
        setSelBook(meta || null);
        setSelChap(_r.chap || null);
        setSelVerse(_r.verse || null);
        const rm = entry.ref.match(/:(\d+)\s*[-–]\s*(\d+)/);
        setSelEndVerse(rm ? parseInt(rm[2], 10) : null);
      } else {
        setSelBook(null); setSelChap(null); setSelVerse(null); setSelEndVerse(null);
      }
      setPickOpen(null);
      setTitle((entry && entry.title) || '');
      setBody((entry && entry.body) || '');
      setColor((entry && entry.color) || 'var(--hl-yellow)');
    }
  }, [open, entry && entry.id]);

  const canSave = !!(title.trim() || body.trim());
  const save = () => {
    if (!canSave) return;
    ctx.saveJournal({
      id: (entry && entry.id) || ('j' + Date.now()),
      date: (entry && entry.date) || 'Today',
      ref: ref.trim(), color,
      title: title.trim() || 'Untitled',
      body: body.trim(),
    });
    onClose();
    ctx.toast(editing ? 'Journal updated' : 'Journal saved');
  };
  const del = () => { ctx.deleteJournal(entry.id); onClose(); ctx.toast('Entry deleted'); };

  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0, borderBottom: '1px solid var(--line-2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '8px 14px 11px' }}>
          <button onClick={onClose} style={{ border: 'none', background: 'none', color: 'var(--ink-2)', fontWeight: 600, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Cancel</button>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16 }}>{editing ? 'Edit entry' : 'New entry'}</div>
          <button onClick={save} disabled={!canSave} style={{ border: 'none', borderRadius: 11, padding: '8px 17px', background: 'var(--clay)', color: 'var(--on-clay)',
            fontWeight: 700, fontSize: 14, cursor: canSave ? 'pointer' : 'default', fontFamily: 'var(--font-ui)', opacity: canSave ? 1 : .4 }}>Save</button>
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '16px 20px 30px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, position: 'relative', marginBottom: 16 }}>
          <Icon name="link" size={16} color="var(--clay)" style={{ flexShrink: 0 }} />
          <button onClick={() => setPickOpen(pickOpen === 'book' ? null : 'book')} style={{
            flex: 1, minWidth: 0, height: 42, padding: '0 10px', borderRadius: 12, border: '1px solid var(--line)',
            background: 'var(--surface-2)', color: selBook ? 'var(--ink)' : 'var(--ink-3)', fontFamily: 'var(--font-ui)',
            fontWeight: 600, fontSize: 13.5, cursor: 'pointer', textAlign: 'left',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', overflow: 'hidden'
          }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selBook ? selBook.name : 'Book'}</span>
            <Icon name={pickOpen === 'book' ? 'chevU' : 'chevD'} size={14} />
          </button>
          <button onClick={() => { if (selBook) setPickOpen(pickOpen === 'chap' ? null : 'chap'); }} disabled={!selBook} style={{
            width: 56, height: 42, padding: '0 6px', borderRadius: 12, border: '1px solid var(--line)',
            background: 'var(--surface-2)', color: selChap ? 'var(--ink)' : 'var(--ink-3)', fontFamily: 'var(--font-ui)',
            fontWeight: 600, fontSize: 13.5, cursor: selBook ? 'pointer' : 'default', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', opacity: selBook ? 1 : 0.4
          }}>
            <span>{selChap || 'Ch'}</span>
            <Icon name={pickOpen === 'chap' ? 'chevU' : 'chevD'} size={14} />
          </button>
          <button onClick={() => { if (selChap) setPickOpen(pickOpen === 'verse' ? null : 'verse'); }} disabled={!selChap} style={{
            width: 52, height: 42, padding: '0 6px', borderRadius: 12, border: '1px solid var(--line)',
            background: 'var(--surface-2)', color: selVerse ? 'var(--ink)' : 'var(--ink-3)', fontFamily: 'var(--font-ui)',
            fontWeight: 600, fontSize: 13.5, cursor: selChap ? 'pointer' : 'default', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', opacity: selChap ? 1 : 0.4
          }}>
            <span>{selVerse || 'V'}</span>
            <Icon name={pickOpen === 'verse' ? 'chevU' : 'chevD'} size={14} />
          </button>
          {selBook ? <button onClick={() => { setSelBook(null); setSelChap(null); setSelVerse(null); setSelEndVerse(null); setPickOpen(null); }} style={{
            border: 'none', background: 'none', cursor: 'pointer', padding: 4, flexShrink: 0, color: 'var(--ink-3)'
          }}><Icon name="x" size={16} /></button> : null}
          {pickOpen === 'book' ? <React.Fragment>
            <div onClick={() => setPickOpen(null)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
            <div className="no-scrollbar" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 41,
              marginTop: 4, background: 'var(--surface)', border: '1px solid var(--line)',
              borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: '6px 0',
              maxHeight: '50vh', overflowY: 'auto', animation: 'trinityRise .16s ease both'
            }}>
              {(() => {
                const allBooks = window.Bible && window.Bible.bookMeta ? window.Bible.bookMeta() : [];
                const ot = allBooks.filter(b => b.num <= 39);
                const nt = allBooks.filter(b => b.num >= 40);
                const hd = { fontSize: 10, fontWeight: 800, letterSpacing: '.5px', color: 'var(--ink-3)', padding: '10px 15px 4px', fontFamily: 'var(--font-ui)' };
                const renderBook = (b) => <button key={b.num} onClick={() => { setSelBook(b); setSelChap(null); setSelVerse(null); setSelEndVerse(null); setPickOpen(null); }} style={{
                  width: '100%', padding: '9px 15px', border: 'none', cursor: 'pointer', textAlign: 'left',
                  background: selBook && selBook.num === b.num ? 'color-mix(in oklab, var(--clay) 18%, var(--surface))' : 'transparent',
                  color: 'var(--ink)', fontFamily: 'var(--font-ui)', fontWeight: selBook && selBook.num === b.num ? 700 : 500,
                  fontSize: 14
                }}>{b.name}</button>;
                return <React.Fragment>
                  <div style={hd}>OLD TESTAMENT</div>
                  {ot.map(renderBook)}
                  <div style={hd}>NEW TESTAMENT</div>
                  {nt.map(renderBook)}
                </React.Fragment>;
              })()}
            </div>
          </React.Fragment> : null}
          {pickOpen === 'chap' && selBook ? <React.Fragment>
            <div onClick={() => setPickOpen(null)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
            <div className="no-scrollbar" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 41,
              marginTop: 4, background: 'var(--surface)', border: '1px solid var(--line)',
              borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: 12,
              maxHeight: '50vh', overflowY: 'auto', animation: 'trinityRise .16s ease both'
            }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6 }}>
                {Array.from({ length: selBook.ch }, (_, i) => i + 1).map(c => (
                  <button key={c} onClick={() => { setSelChap(c); setSelVerse(null); setSelEndVerse(null); setPickOpen(null); }} style={{
                    aspectRatio: '1', borderRadius: 10, border: '1px solid var(--line)',
                    background: selChap === c ? 'var(--clay)' : 'var(--surface-2)',
                    color: selChap === c ? '#fff' : 'var(--ink)',
                    cursor: 'pointer', fontWeight: 700, fontSize: 13.5, fontFamily: 'var(--font-display)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0
                  }}>{c}</button>
                ))}
              </div>
            </div>
          </React.Fragment> : null}
          {pickOpen === 'verse' && selChap ? <React.Fragment>
            <div onClick={() => setPickOpen(null)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
            <div className="no-scrollbar" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 41,
              marginTop: 4, background: 'var(--surface)', border: '1px solid var(--line)',
              borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: 12,
              maxHeight: '50vh', overflowY: 'auto', animation: 'trinityRise .16s ease both'
            }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6 }}>
                {Array.from({ length: (window.Bible.getVerses(selBook.num, selChap) || []).length || 1 }, (_, i) => i + 1).map(v => (
                  <button key={v} onClick={() => { setSelVerse(v); setSelEndVerse(null); setPickOpen(null); }} style={{
                    aspectRatio: '1', borderRadius: 10, border: '1px solid var(--line)',
                    background: selVerse === v ? 'var(--clay)' : 'var(--surface-2)',
                    color: selVerse === v ? '#fff' : 'var(--ink)',
                    cursor: 'pointer', fontWeight: 700, fontSize: 13.5, fontFamily: 'var(--font-display)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0
                  }}>{v}</button>
                ))}
              </div>
            </div>
          </React.Fragment> : null}
          {selVerse ? <React.Fragment>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-3)', flexShrink: 0 }}>–</span>
            <button onClick={() => setPickOpen(pickOpen === 'endverse' ? null : 'endverse')} style={{
              width: 52, height: 42, padding: '0 6px', borderRadius: 12, border: '1px solid var(--line)',
              background: 'var(--surface-2)', color: selEndVerse ? 'var(--ink)' : 'var(--ink-3)', fontFamily: 'var(--font-ui)',
              fontWeight: 600, fontSize: 13.5, cursor: 'pointer', flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'space-between'
            }}>
              <span>{selEndVerse || 'V'}</span>
              <Icon name={pickOpen === 'endverse' ? 'chevU' : 'chevD'} size={14} />
            </button>
          </React.Fragment> : null}
          {pickOpen === 'endverse' && selVerse && selChap ? <React.Fragment>
            <div onClick={() => setPickOpen(null)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
            <div className="no-scrollbar" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 41,
              marginTop: 4, background: 'var(--surface)', border: '1px solid var(--line)',
              borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: 12,
              maxHeight: '50vh', overflowY: 'auto', animation: 'trinityRise .16s ease both'
            }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6 }}>
                {Array.from({ length: (window.Bible.getVerses(selBook.num, selChap) || []).length || 1 }, (_, i) => i + 1).filter(v => v >= selVerse).map(v => (
                  <button key={v} onClick={() => { setSelEndVerse(v === selVerse ? null : v); setPickOpen(null); }} style={{
                    aspectRatio: '1', borderRadius: 10, border: '1px solid var(--line)',
                    background: selEndVerse === v ? 'var(--clay)' : 'var(--surface-2)',
                    color: selEndVerse === v ? '#fff' : 'var(--ink)',
                    cursor: 'pointer', fontWeight: 700, fontSize: 13.5, fontFamily: 'var(--font-display)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0
                  }}>{v}</button>
                ))}
              </div>
            </div>
          </React.Fragment> : null}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 18 }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)' }}>Marker</span>
          <div style={{ display: 'flex', gap: 9 }}>
            {JOURNAL_COLORS.map(c => (
              <button key={c} onClick={() => setColor(c)} aria-label="marker color" style={{ width: 28, height: 28, borderRadius: 999, background: c, cursor: 'pointer',
                border: color === c ? '2.5px solid var(--ink)' : '2px solid var(--line)' }} />
            ))}
          </div>
        </div>
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Title" style={{ width: '100%', border: 'none', background: 'none', outline: 'none',
          fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 25, letterSpacing: '-.4px', color: 'var(--ink)', marginBottom: 10, padding: 0 }} />
        <textarea value={body} onChange={e => setBody(e.target.value)} placeholder="Write your reflection…" rows={11} style={{ width: '100%', border: 'none', background: 'none', outline: 'none', resize: 'none',
          fontFamily: 'var(--font-read)', fontSize: 18, lineHeight: 1.65, color: 'var(--ink)', minHeight: 230 }} />
        {editing ? (
          <button onClick={del} style={{ marginTop: 14, display: 'inline-flex', alignItems: 'center', gap: 8, padding: '11px 16px', borderRadius: 12,
            border: '1px solid color-mix(in oklab, var(--clay) 30%, var(--line))', background: 'var(--surface)', color: 'var(--clay-ink)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>
            <Icon name="trash" size={16} color="var(--clay)" /> Delete entry</button>
        ) : null}
      </div>
    </Overlay>);

}

// ── module collection (drill-in from Library) with scoped search ──
function ModuleView({ module, open, onClose, ctx }) {
  const D = window.TrinityData;
  const [q, setQ] = React.useState('');
  const [cat, setCat] = React.useState('All');
  React.useEffect(() => { if (open) { setQ(''); setCat('All'); } }, [open, module && module.id]);
  if (!module) return null;

  const raw = module.id === 'journals'
    ? (ctx.journalEntries || D.JOURNAL).map(j => ({ id: j.id, name: j.title, sub: (j.ref || 'Reflection') + ' · ' + j.date, journal: j, downloaded: true }))
    : module.id === 'books'
    // books: reflect the REAL per-device download state (set by the reader), not a hard-coded flag
    ? (D.MODULE_ITEMS.books || []).map(it => ({ ...it, downloaded: (typeof isDownloaded === 'function' && isDownloaded(it.id)) }))
    : (D.MODULE_ITEMS[module.id] || []);
  const cats = ['All', ...Array.from(new Set(raw.map(it => it.cat).filter(Boolean)))];
  const catFiltered = cat === 'All' ? raw : raw.filter(it => it.cat === cat);
  const ql = q.trim().toLowerCase();
  const items = ql ? catFiltered.filter(it => (it.name + ' ' + (it.sub || '')).toLowerCase().includes(ql)) : catFiltered;
  const accent = safeCssColor(module.accent);   // SECURITY-AUDIT-2026-07-06 accent-mopup: no url() beacon via a crafted module accent

  const openItem = (it) => {
    if (it.journal) { onClose(); setTimeout(() => ctx.openJournal(it.journal), 200); return; }
    if (module.id === 'dictionaries' && it.id === 'strongs') { onClose(); setTimeout(() => ctx.openConcordance(), 200); return; }
    if (module.id === 'bibles') { ctx.toast(it.current ? it.abbr + ' is your reading version' : it.abbr + ' set as your reading version'); return; }
    if (module.id === 'books') { ctx.openBook(it); return; }
    ctx.toast('Opening ' + it.name);
  };

  return (
    <Overlay open={open} onClose={onClose}>
      {/* header */}
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0, background: 'color-mix(in oklab, var(--paper) 92%, transparent)', borderBottom: '1px solid var(--line-2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px 12px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, letterSpacing: '-.4px', lineHeight: 1.1 }}>{module.name}</h1>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 1 }}>{raw.length} in your library</div>
          </div>
          <div style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: `color-mix(in oklab, ${accent} 16%, var(--surface))`, color: accent }}>
            <Icon name={module.icon} size={22} stroke={1.8} /></div>
        </div>
        {/* scoped search */}
        <div style={{ padding: '0 16px 13px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, height: 42, padding: '0 14px', borderRadius: 13,
            background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
            <Icon name="study" size={17} color="var(--ink-3)" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${module.name}`} style={{
              flex: 1, minWidth: 0, border: 'none', background: 'none', outline: 'none', fontSize: 14.5,
              color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
            {q ? <button onClick={() => setQ('')} aria-label="Clear" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', padding: 2 }}><Icon name="x" size={16} /></button> : null}
          </div>
        </div>
        {cats.length > 1 ? (
          <div className="no-scrollbar" style={{ display: 'flex', gap: 8, overflowX: 'auto', padding: '0 16px 12px' }}>
            {cats.map(c => <Chip key={c} active={cat === c} onClick={() => setCat(c)} accent={accent}>{c}</Chip>)}
          </div>
        ) : null}
      </div>

      {/* list */}
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '12px 16px 30px' }}>
        {items.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--ink-3)' }}>
            <Icon name="study" size={30} color="var(--ink-3)" />
            <p style={{ margin: '12px 0 0', fontSize: 14.5 }}>No matches in {module.name}</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {items.map(it => (
              <div key={it.id} onClick={() => openItem(it)} style={{
                display: 'flex', alignItems: 'center', gap: 13, padding: 13, borderRadius: 16,
                background: 'var(--surface)', border: '1px solid var(--line)', cursor: 'pointer', boxShadow: 'var(--shadow)' }}>
                <div style={{ width: 42, height: 42, borderRadius: 12, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: `color-mix(in oklab, ${accent} ${it.current ? 22 : 13}%, var(--surface))`, color: accent }}>
                  {it.abbr ? <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: it.abbr.length > 3 ? 12 : 13.5, letterSpacing: '-.3px' }}>{it.abbr}</span>
                    : <Icon name={module.icon} size={21} stroke={1.8} />}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14.5, color: 'var(--ink)', lineHeight: 1.18,
                    display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{it.name}</div>
                  <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.sub}</div>
                </div>
                {it.current ? (
                  <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.3px', color: '#fff', background: accent, padding: '4px 10px', borderRadius: 999, flexShrink: 0 }}>CURRENT</span>
                ) : it.downloaded ? (
                  <Icon name="cloudCheck" size={20} color="var(--sage)" style={{ flexShrink: 0 }} />
                ) : (
                  <button onClick={(e) => { e.stopPropagation(); if (module.id === 'books') { ctx.openBook(it); } else { ctx.toast('Downloading ' + it.name + '…'); } }} style={{
                    flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 12px', borderRadius: 10,
                    border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 12.5,
                    cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>
                    <Icon name={module.id === 'books' ? 'book' : 'cloud'} size={15} color="var(--ink-3)" /> {module.id === 'books' ? 'Read' : 'Get'}</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Overlay>);

}

// small private/public chip — surfaces (and toggles) the MyData visibility flag
function VisChip({ visibility, onClick }) {
  const priv = visibility === 'private';
  return (
    <button onClick={(e) => { e.stopPropagation(); onClick && onClick(); }} title={priv ? 'Private — only you' : 'Public'} style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 8px', borderRadius: 999, cursor: onClick ? 'pointer' : 'default',
      border: '1px solid var(--line)', background: priv ? 'var(--surface-2)' : 'color-mix(in oklab, var(--sage) 12%, var(--surface))',
      color: priv ? 'var(--ink-3)' : 'var(--sage)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 10.5, letterSpacing: '.3px' }}>
      <Icon name={priv ? 'lock' : 'globe'} size={11} color="currentColor" />{priv ? 'Private' : 'Public'}</button>
  );
}

// ── collection drill-in (Highlights / Bookmarks / Notes / Prayer list / Cross refs) ──
// User-owned types read + manage through window.MyData; cross-refs stay reference data.
function CollectionView({ coll, open, onClose, ctx }) {
  const D = window.TrinityData;
  const MD = window.MyData;
  const [q, setQ] = React.useState('');
  const [, force] = React.useState(0);
  const [adding, setAdding] = React.useState(false);
  const [pWho, setPWho] = React.useState('');
  const [pText, setPText] = React.useState('');
  // Notes only: the note being edited (the MyData item) and its draft text.
  const [editNote, setEditNote] = React.useState(null);
  const [noteText, setNoteText] = React.useState('');
  // Bookmarks only: the tags ticked in the shared TagFilterMenu (app/ui.jsx). [] = show all; several = OR (a
  // bookmark shows if it has ANY ticked tag). Per view, reset on open, never persisted (as the old pill row was).
  const [tagFilter, setTagFilter] = React.useState([]);
  // Bookmarks only: the bookmark whose tags are being edited (its id, or ref). Saved through ctx.setBookmarkTags.
  const [editTagFor, setEditTagFor] = React.useState(null);
  // Bookmarks only: the global tag manager (rename / delete a tag on EVERY bookmark). tagRen = tag being renamed, tagDel = tag awaiting delete confirm.
  const [mgrOpen, setMgrOpen] = React.useState(false);
  const [tagRen, setTagRen] = React.useState(null);
  const [tagTxt, setTagTxt] = React.useState('');
  const [tagDel, setTagDel] = React.useState(null);
  React.useEffect(() => { if (open) { setEditNote(null); setQ(''); setAdding(false); setPWho(''); setPText(''); setTagFilter([]); setEditTagFor(null); setMgrOpen(false); setTagRen(null); setTagDel(null); } }, [open, coll && coll.id]);
  React.useEffect(() => MD.on(() => force(x => x + 1)), []);
  if (!coll) return null;

  const isXref = coll.id === 'crossrefs';
  const isNotes = coll.id === 'notes';
  const isPrayer = coll.id === 'prayer';
  const isBookmarks = coll.id === 'bookmarks';
  const owned = !isXref;   // user-owned types are managed; cross-refs are read-only reference data

  const raw = isXref ? (D.COLLECTION_ITEMS.crossrefs || []) : MD.list(coll.id);
  // Tags are compared as TEXT and a non-array `tags` counts as none — the same as the Study panel (screens-read.jsx),
  // so a number 1 and the text "1" are one row, and a string `tags` from sync/import cannot crash a card.
  const tagsOf = (b) => (b && Array.isArray(b.tags) ? [...new Set(b.tags.filter(Boolean).map(String))] : []);
  const allTags = isBookmarks ? [...new Set(raw.flatMap(tagsOf))].sort() : [];
  const ticked = tagFilter.filter(t => allTags.indexOf(t) >= 0);   // a tag whose last bookmark went is no longer ticked
  // ...and the tick is forgotten too, not just hidden, so it cannot reappear if that tag comes back later.
  if (ticked.length !== tagFilter.length) setTagFilter(ticked);
  const ql = q.trim().toLowerCase();
  const preFilter = ql ? raw.filter(it => ((it.ref || '') + ' ' + (it.rangeLabel || '') + ' ' + (it.text || '') + ' ' + (it.who || '')).toLowerCase().includes(ql)) : raw;
  const items = isBookmarks && ticked.length ? preFilter.filter(it => tagsOf(it).some(t => ticked.indexOf(t) >= 0)) : preFilter;
  const blurb = { highlights: 'Verses you’ve marked', bookmarks: 'Saved for later', notes: 'Your reflections in the margin',
    prayer: 'People and things you’re praying for', crossrefs: 'Where scripture echoes scripture' }[coll.id];

  const jump = (it) => {
    if (!it.ref) return;
    onClose();
    if (it.refs && it.refs.length > 1 && ctx.selectPassageBookmark) {
      setTimeout(() => ctx.selectPassageBookmark(it.refs), 200);
    } else {
      setTimeout(() => ctx.openReader(), 200);
      ctx.toast('Jumping to ' + (it.rangeLabel || it.ref));
    }
  };
  // Tapping a NOTE opens an editor (the reader's verse card no longer has a Note tile, so this is the way
  // back to an existing note). Highlights and bookmarks still jump to the reader.
  const tap = (it) => { if (isNotes) { setEditNote(it); setNoteText(it.text || ''); } else jump(it); };
  // Saves through the same MyData path as ctx.setNote in app.jsx (put keyed by id; empty text removes).
  const saveNote = () => {
    if (!editNote) return;
    const t = noteText.trim();
    if (t) MD.put('notes', { ...editNote, text: t }); else MD.remove('notes', editNote.id);
    setEditNote(null); ctx.toast(t ? 'Note saved' : 'Note removed');
  };
  const del = (it) => { MD.remove(coll.id, it.id); ctx.toast('Removed'); };
  const toggleVis = (it) => MD.setVisibility(coll.id, it.id, it.visibility === 'private' ? 'public' : 'private');
  const savePrayer = () => {
    if (!pText.trim() && !pWho.trim()) return;
    MD.put('prayer', { who: pWho.trim() || 'A request', text: pText.trim(), answered: false, date: 'Today' });
    setPWho(''); setPText(''); setAdding(false); ctx.toast('Added to your prayer list');
  };

  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0, background: 'color-mix(in oklab, var(--paper) 92%, transparent)', borderBottom: '1px solid var(--line-2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px 12px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, letterSpacing: '-.4px', lineHeight: 1.1 }}>{coll.name}</h1>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 1 }}>{raw.length} · {blurb}</div>
          </div>
          {isPrayer ? <IconBtn name="plus" onClick={() => setAdding(a => !a)} /> :
            <div style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'color-mix(in oklab, var(--clay) 14%, var(--surface))', color: 'var(--clay)' }}><Icon name={coll.icon} size={21} stroke={1.8} /></div>}
        </div>
        <div style={{ padding: '0 16px 13px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, height: 42, padding: '0 14px', borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
            <Icon name="study" size={17} color="var(--ink-3)" />
            <input value={q} onChange={ev => setQ(ev.target.value)} placeholder={`Search ${coll.name}`} style={{
              flex: 1, minWidth: 0, border: 'none', background: 'none', outline: 'none', fontSize: 14.5, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
            {q ? <button onClick={() => setQ('')} aria-label="Clear" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', padding: 2 }}><Icon name="x" size={16} /></button> : null}
          </div>
        </div>
      </div>

      {/* bookmark tag filter: the shared "Tags" tick-box dropdown (app/ui.jsx TagFilterMenu); draws nothing with no tags */}
      {isBookmarks && allTags.length > 0 ? (
        <div style={{ padding: '0 16px 12px', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
          <TagFilterMenu tags={allTags} selected={ticked} onChange={setTagFilter} />
          <button data-manage-tags onClick={() => setMgrOpen(true)} style={{ padding: '7px 14px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-2)', fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon name="pen" size={12} />Manage tags</button>
        </div>
      ) : null}

      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '12px 16px 30px' }}>
        {/* prayer add form */}
        {isPrayer && adding ? (
          <div style={{ marginBottom: 14, padding: 14, borderRadius: 16, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', animation: 'trinityFade .2s ease both' }}>
            <input value={pWho} onChange={e => setPWho(e.target.value)} placeholder="Who or what? (e.g. a neighbour)" style={{
              width: '100%', boxSizing: 'border-box', height: 42, padding: '0 12px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface-2)', outline: 'none', fontSize: 14.5, fontWeight: 700, color: 'var(--ink)', fontFamily: 'var(--font-ui)', marginBottom: 9 }} />
            <textarea value={pText} onChange={e => setPText(e.target.value)} rows={2} placeholder="What are you praying for?" style={{
              width: '100%', boxSizing: 'border-box', resize: 'none', padding: '10px 12px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface-2)', outline: 'none', fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.5, color: 'var(--ink)' }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button onClick={() => { setAdding(false); setPWho(''); setPText(''); }} style={{ flex: 1, padding: 10, borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Cancel</button>
              <button onClick={savePrayer} style={{ flex: 1, padding: 10, borderRadius: 11, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Add</button>
            </div>
          </div>
        ) : null}

        {items.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '48px 20px', color: 'var(--ink-3)' }}>
            <Icon name={coll.icon} size={30} color="var(--ink-3)" />
            <p style={{ margin: '12px 0 0', fontSize: 14.5 }}>{isBookmarks && ticked.length && preFilter.length ? 'No bookmarks with these tags' : q ? `No matches in ${coll.name}` : (isPrayer ? 'Add someone or something to pray for.' : `Nothing in ${coll.name} yet.`)}</p>
            {isBookmarks && ticked.length && preFilter.length ? (
              <button type="button" data-tag-filter-empty-clear onClick={() => setTagFilter([])} style={{ marginTop: 12, padding: '7px 16px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--clay)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Clear</button>
            ) : null}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            {items.map((it) => (
              <div key={it.id || it.ref} onClick={() => !isPrayer && tap(it)} style={{
                padding: 15, borderRadius: 16, background: 'var(--surface)', border: '1px solid var(--line)', cursor: (it.ref || isNotes) && !isPrayer ? 'pointer' : 'default', boxShadow: 'var(--shadow)',
                position: 'relative', overflow: 'hidden', paddingLeft: it.color ? 18 : 15, opacity: it.answered ? .62 : 1 }}>
                {it.color ? <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, background: it.color }} /> : null}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5, gap: 8 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 700, color: 'var(--clay)', fontSize: 13.5, minWidth: 0 }}>
                    {isXref ? <Icon name="link" size={14} color="var(--clay)" /> : null}
                    {coll.id === 'bookmarks' ? <Icon name="bookmark" size={13} color="var(--clay)" fill /> : null}
                    {isPrayer ? <Icon name="pray" size={14} color="var(--clay)" /> : null}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isPrayer ? it.who : (it.rangeLabel || (window.verseRefLabel ? window.verseRefLabel(it.ref) : it.ref))}{isPrayer && it.answered ? ' · answered 🙏' : ''}</span>
                  </span>
                  {isNotes || isPrayer ? <span style={{ fontSize: 12, color: 'var(--ink-3)', flexShrink: 0 }}>{it.date}</span> : (!owned ? <Icon name="chevR" size={16} color="var(--ink-3)" /> : null)}
                </div>
                <p style={{ margin: 0, fontFamily: isXref ? 'var(--font-ui)' : 'var(--font-read)', fontSize: isXref ? 13.5 : 16, fontWeight: isXref ? 600 : 400,
                  lineHeight: 1.5, color: isXref ? 'var(--ink-2)' : 'var(--ink)', textWrap: 'pretty',
                  display: '-webkit-box', WebkitLineClamp: isNotes || isPrayer ? 3 : 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{it.text}</p>
                {isBookmarks && tagsOf(it).length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 }}>
                    {tagsOf(it).map(t => (
                      <span key={t} style={{ padding: '2px 9px', borderRadius: 999, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay)', fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-ui)' }}>{t}</span>
                    ))}
                  </div>
                ) : null}

                {/* management footer (user-owned only) */}
                {owned ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 11 }} onClick={e => e.stopPropagation()}>
                    {/* NO PUBLIC/PRIVATE CHIP ON BOOKMARKS OR HIGHLIGHTS (owner, 2026-10-13). The flag is stored and
                        toggled and NOTHING reads it: the only three mentions of an item's `visibility` in the tree are
                        defVis, the write in put(), and setVisibility itself. Personal documents are DEVICE-ONLY since
                        the owner's 2026-09-27 decision (src/mydata.src.js, D1) -- they are never synced to a relay, so a
                        bookmark cannot be public and the chip said it was. Highlights and bookmarks DID publish in
                        plaintext once (SECURITY-AUDIT-2026-07-20 C1, an anonymous REQ returned every member and the
                        verses they marked); that was encrypted, then stopped syncing, and this chip outlived both.
                        Owner: "people can manually share verse if they want". The other collections keep it. */}
                    {coll.id === 'bookmarks' || coll.id === 'highlights' ? null : <VisChip visibility={it.visibility} onClick={() => toggleVis(it)} />}
                    {isPrayer ? (
                      <button onClick={() => MD.put('prayer', { ...it, answered: !it.answered })} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 9px', borderRadius: 999, cursor: 'pointer',
                        border: '1px solid var(--line)', background: it.answered ? 'color-mix(in oklab, var(--sage) 14%, var(--surface))' : 'var(--surface-2)', color: it.answered ? 'var(--sage)' : 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 10.5 }}>
                        <Icon name="check" size={11} stroke={2.6} color="currentColor" />{it.answered ? 'Answered' : 'Mark answered'}</button>
                    ) : null}
                    <div style={{ flex: 1 }} />
                    {isBookmarks ? <button onClick={() => setEditTagFor(it.id || it.ref)} data-bookmark-edit-tags={it.id || it.ref} aria-label="Edit tags" title="Edit tags" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', padding: 3 }}><Icon name="pen" size={16} /></button> : null}
                    <button onClick={() => del(it)} aria-label="Delete" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', padding: 3 }}><Icon name="trash" size={16} /></button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
      {isBookmarks && mgrOpen ? (() => {
        const mgrTags = ctx.allBookmarkTags || [];
        const closeMgr = () => { setMgrOpen(false); setTagRen(null); setTagDel(null); setTagTxt(''); };
        const saveRen = () => { const t = tagTxt.trim().toLowerCase(); if (t && t !== tagRen) { ctx.renameBookmarkTag(tagRen, t); ctx.toast && ctx.toast('Tag renamed'); } setTagRen(null); setTagTxt(''); };
        const btn = { padding: '6px 12px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-2)', fontSize: 12.5, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer' };
        return (
          <React.Fragment>
            <div data-manage-tags-backdrop onClick={closeMgr} style={{ position: 'fixed', inset: 0, zIndex: 52, background: 'rgba(20,15,10,.32)' }} />
            <div data-manage-tags-sheet style={{ position: 'fixed', left: 16, right: 16, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 80px)', zIndex: 53, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', padding: '18px 18px 14px', maxHeight: '60vh', overflowY: 'auto' }}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, marginBottom: 4 }}>Manage tags</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 14 }}>Changes apply to every bookmark with the tag.</div>
              {mgrTags.length === 0 ? <div style={{ color: 'var(--ink-3)', fontSize: 14, marginBottom: 14 }}>No tags yet.</div> : null}
              {mgrTags.map(t => (
                <div key={t} data-mgr-tag-row={t} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid var(--line)' }}>
                  {tagRen === t ? (
                    <React.Fragment>
                      <input data-mgr-tag-input value={tagTxt} onChange={e => setTagTxt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') saveRen(); }} style={{ flex: 1, minWidth: 0, height: 38, padding: '0 12px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface-2)', outline: 'none', fontSize: 14, fontWeight: 600, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
                      <button data-mgr-tag-save={t} onClick={saveRen} style={{ ...btn, background: 'var(--clay)', color: 'var(--on-clay)', border: 'none' }}>Save</button>
                      <button data-mgr-tag-cancel={t} onClick={() => { setTagRen(null); setTagTxt(''); }} style={btn}>Cancel</button>
                    </React.Fragment>
                  ) : tagDel === t ? (
                    <React.Fragment>
                      <span style={{ flex: 1, fontSize: 13.5, color: 'var(--ink)' }}>Remove “{t}” from every bookmark?</span>
                      <button data-mgr-tag-confirm-delete={t} onClick={() => { ctx.deleteBookmarkTag(t); setTagDel(null); ctx.toast && ctx.toast('Tag deleted'); }} style={{ ...btn, background: 'var(--clay)', color: 'var(--on-clay)', border: 'none' }}>Delete</button>
                      <button data-mgr-tag-cancel={t} onClick={() => setTagDel(null)} style={btn}>Cancel</button>
                    </React.Fragment>
                  ) : (
                    <React.Fragment>
                      <span style={{ flex: 1, fontSize: 14.5, fontWeight: 700, color: 'var(--ink)' }}>{t}</span>
                      <button data-mgr-tag-rename={t} onClick={() => { setTagRen(t); setTagTxt(t); setTagDel(null); }} aria-label={'Rename tag ' + t} style={btn}>Rename</button>
                      <button data-mgr-tag-delete={t} onClick={() => { setTagDel(t); setTagRen(null); }} aria-label={'Delete tag ' + t} style={btn}>Delete</button>
                    </React.Fragment>
                  )}
                </div>
              ))}
              <button data-mgr-tags-done onClick={closeMgr} style={{ width: '100%', marginTop: 12, padding: '12px 0', borderRadius: 13, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 15, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>Done</button>
            </div>
          </React.Fragment>
        );
      })() : null}
      {isBookmarks && editTagFor != null ? (() => {
        const editing = raw.find(b => (b.id || b.ref) === editTagFor);
        return <BookmarkTagEditor key={String(editTagFor)} initial={editing ? tagsOf(editing) : []} allTags={allTags}
          onDone={(tags) => { ctx.setBookmarkTags(editTagFor, tags); setEditTagFor(null); ctx.toast && ctx.toast('Tags updated'); }} />;
      })() : null}
      {isNotes ? (
        <BottomSheet open={!!editNote} onClose={() => setEditNote(null)}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <div><div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>Note on</div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>{editNote ? (window.verseRefLabel ? window.verseRefLabel(editNote.ref) : editNote.ref) : ''}</div></div>
            <button onClick={saveNote} aria-label="Save note" style={{ border: 'none', background: 'var(--clay)', color: 'var(--on-clay)',
              padding: '10px 18px', borderRadius: 13, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Save</button>
          </div>
          <textarea autoFocus aria-label="Note text" value={noteText} onChange={e => setNoteText(e.target.value)} placeholder="What is God showing you here?" style={{
            width: '100%', boxSizing: 'border-box', minHeight: 150, border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface-2)',
            padding: 15, fontFamily: 'var(--font-read)', fontSize: 17, lineHeight: 1.5, color: 'var(--ink)', resize: 'none', outline: 'none' }} />
        </BottomSheet>
      ) : null}
    </Overlay>);

}

// ── real module download store (preserved from the live app; not in the design mock) ──
const CAT_STYLE = {
  bibles:       { icon: 'book',    accent: 'var(--clay)' },
  dictionaries: { icon: 'lex',     accent: 'var(--gold)' },
  commentaries: { icon: 'comment', accent: 'var(--sage)' },
  crossrefs:    { icon: 'link',    accent: 'var(--sage)' },
  devotionals:  { icon: 'sun',     accent: 'var(--clay)' },
};

function Spinner({ size = 18 }) {
  return <div style={{ width: size, height: size, borderRadius: 999, border: '2.5px solid var(--clay-soft)',
    borderTopColor: 'var(--clay)', animation: 'trinitySpin .8s linear infinite' }} />;
}

function StoreRow({ item, catIcon, ctx }) {
  const isImport = item.kind === 'import';
  const installing = !isImport && window.Bible.isInstalling(item.url);
  const installed = !isImport && window.Bible.isInstalled(item.url) && window.Bible.isLoaded(item.url);

  const onGet = () => {
    if (isImport) { window.Bible.pickFile(); return; }
    window.Bible.installModule(item)
      // the name the engine REGISTERED, which is not the catalogue's when another module already holds it
      // (a second "NT" becomes NT2) — the Installed tier shows that name, so this has to agree with it
      .then((res) => ctx.toast(`Installed ${(res && res.abbr) || item.abbr || item.name}`))
      .catch(() => ctx.toast(`Couldn't install ${item.name}`));
  };
  const onOpen = () => {
    // an installed bible: make it active and jump to the reader
    if (item.kind !== 'dict' && item.kind !== 'worddef' && item.kind !== 'original') { const v = window.Bible.versions().find(x => x.name === item.name); if (v) window.Bible.setActive(v.abbr); ctx.go('read'); ctx.closeStore(); }
    else ctx.toast(`${item.abbr || item.name} is active`);
  };

  return (
    <div style={{ display: 'flex', gap: 12, padding: '13px 4px', borderBottom: '1px solid var(--line-2)' }}>
      <div style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, marginTop: 2,
        background: 'color-mix(in oklab, var(--clay) 13%, var(--surface))',
        display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--clay)' }}>
        <Icon name={isImport ? 'plus' : catIcon} size={21} stroke={1.8} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>{item.name}</div>
        {!isImport && (
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 600, margin: '2px 0 3px' }}>
            {[item.lang, item.size, item.license].filter(Boolean).join('  ·  ')}
          </div>
        )}
        {item.desc && <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>{item.desc}</div>}
      </div>
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'flex-start', paddingTop: 2 }}>
        {installing ? (
          <div style={{ width: 34, height: 34, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Spinner /></div>
        ) : installed ? (
          <button onClick={onOpen} style={{ display: 'flex', alignItems: 'center', gap: 5, border: '1px solid var(--line)',
            background: 'var(--surface)', color: 'var(--sage)', borderRadius: 11, padding: '7px 11px', cursor: 'pointer',
            fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5 }}>
            <Icon name="check" size={15} stroke={2.4} /> Installed
          </button>
        ) : (
          <button onClick={onGet} style={{ display: 'flex', alignItems: 'center', gap: 5, border: 'none',
            background: 'var(--clay)', color: 'var(--on-clay)', borderRadius: 11, padding: '8px 13px', cursor: 'pointer',
            fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, boxShadow: 'var(--shadow)' }}>
            <Icon name={isImport ? 'plus' : 'arrowUp'} size={15} stroke={2.2} style={{ transform: isImport ? 'none' : 'rotate(180deg)' }} />
            {isImport ? 'Import' : 'Get'}
          </button>
        )}
      </div>
    </div>
  );
}

// "Installed" tier — everything downloaded onto this device, removable (except the active Bible)
function InstalledBrowser({ ctx, category, force }) {
  const [sharing, setSharing] = React.useState(null);   // url of the row whose Share is being prepared
  const map = window.Bible.installedMap();
  const active = window.Bible.activeVersion;
  // IS THIS ROW THE BIBLE BEING READ? Not "does it share a name with it". Names are unique within a
  // category, never across the phone, so `r.abbr === active` disabled Remove on a commentary or dictionary
  // that happened to be called KJV — 27 MB behind "Switch to another Bible before removing this one", with
  // nothing to switch to if that Bible is the member's only one. And a record written by an older build can
  // carry a name no loaded module has, which is why the url is asked for first (window.Bible.activeUrl is
  // where the active module was really loaded from; the name is the fallback when nothing was).
  const activeUrl = window.Bible.activeUrl;
  const isActiveRow = (r) => !r.quarantined && (r.category || 'bibles') === 'bibles' && (activeUrl ? r.url === activeUrl : r.abbr === active);   // a quarantined file was never opened, so it is never the Bible being read even if a loaded one shares its abbreviation
  let rows = Object.values(map);
  if (category) rows = rows.filter(r => { var rc = r.category || 'bibles'; return rc === category || (category === 'commentaries' && rc === 'crossrefs'); });
  rows.sort((a, b) => (a.category || '').localeCompare(b.category || '') || (a.name || '').localeCompare(b.name || ''));

  const CAT_LABEL = { bibles: 'Bible', dictionaries: 'Dictionary', commentaries: 'Commentary', crossrefs: 'Cross references', devotionals: 'Devotional' };
  // AWAIT IT. removeModule is `async`, so this tested a PROMISE — always truthy — and the success toast
  // fired even when the removal returned false. A commentary that is not in `modules` could not be removed
  // at all, and the app said "Removed" anyway. Same family as every other control in this programme that
  // reported success over nothing happening.
  //
  // THE REMOVAL ITSELF is fixed on this branch — removeModule now handles every category — and this call
  // passes `r.url`, which is the key of both the installed map and the byte cache, rather than `r.abbr`,
  // which several rows can share and an imported module may not have at all. The honest-failure path is
  // unchanged and still load-bearing: a removal that cannot happen (the active Bible, a download still
  // running, bytes that would not delete) says so instead of claiming success.
  const remove = async (r) => {
    if (isActiveRow(r)) { ctx.toast('Switch to another Bible before removing this one'); return; }
    let ok = false;
    try { ok = await window.Bible.removeModule(r.url || r.abbr); } catch (e) { ok = false; }
    if (ok) { ctx.toast(`Removed ${r.abbr || r.name}`); force(x => x + 1); }
    else ctx.toast(`Couldn't remove ${r.name}`);
  };

  // SHARE ONE MODULE, AS ONE FILE (share-app.jsx's shareOneFile). Offered only on a row isShareableModule allows
  // — what a recipient's Library → Bibles → "Have a Bible file? Install it" can take. The bytes are the engine's own cached copy; if they are not
  // there, say so and share nothing. Backing out of the share sheet is not an error and shows nothing.
  const canShareRow = (r) => typeof window.isShareableModule === 'function' && window.isShareableModule(r);
  // A SHARE THAT NEVER SETTLES MUST NOT LOCK EVERY ROW. If Android recreates the activity while the member is in
  // the other app, Share.share may never resolve, and `sharing` would hold every Share button disabled until the
  // Library is reopened. Coming back to the app is the moment the share sheet has gone, so the native foreground
  // event clears it — chosen over a timer because a member may legitimately spend minutes picking a contact, and
  // a timer short enough to help would re-enable Share while the sheet is still up. If the share does settle
  // after this, its own `finally` usually just clears an already-clear state (not always: see N3 below).
  // ONLY ONCE THE SHARE SHEET WAS ASKED FOR (`opened`, set by shareOneFile's onOpen): a resume while the bytes are
  // still being read or written is not the sheet going away, and clearing then would allow a second tap mid-prep.
  // Accepted (audit N3): so an export or write that NEVER settles keeps the rows locked until the Library is
  // reopened; and a share A that settles late, after a resume let share B start, clears B's lock in its finally.
  const opened = React.useRef(null);
  React.useEffect(() => {
    let h = null, gone = false;
    try {
      const AppP = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (AppP && AppP.addListener) {
        Promise.resolve(AppP.addListener('appStateChange', (st) => { if (st && st.isActive && opened.current) { opened.current = null; setSharing(null); } }))
          .then(x => { if (gone) { try { x && x.remove && x.remove(); } catch (e) {} } else h = x; }).catch(() => {});
      }
    } catch (e) {}
    return () => { gone = true; try { h && h.remove && h.remove(); } catch (e) {} };
  }, []);
  const share = async (r) => {
    if (sharing) return;
    setSharing(r.url);
    opened.current = null;
    try {
      let ex = null;
      try { ex = await window.Bible.exportModule(r.url); } catch (e) { ex = null; }
      if (!ex || !ex.bytes || !ex.bytes.length) { ctx.toast(`Couldn't share ${r.name} — it isn't saved on this phone`); return; }
      await window.shareOneFile({ bytes: ex.bytes, filename: ex.filename,
        mime: /\.zip$/i.test(ex.filename) ? 'application/zip' : 'application/octet-stream',
        title: r.name, dialogTitle: 'Share ' + r.name, onOpen: () => { opened.current = r.url; } }, ctx);
    } finally { opened.current = null; setSharing(null); }
  };

  if (!rows.length) return (
    <div style={{ padding: 40, textAlign: 'center', color: 'var(--ink-3)' }}>
      <div style={{ width: 52, height: 52, borderRadius: 15, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><Icon name="library" size={24} /></div>
      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink)', marginBottom: 6 }}>Nothing installed yet</div>
      <p style={{ fontSize: 13.5, lineHeight: 1.55, maxWidth: 260, margin: '0 auto' }}>Modules you download appear here, ready to read offline.</p>
    </div>
  );

  return (
    <React.Fragment>
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '2px 0 12px', display: 'flex', alignItems: 'center', gap: 7 }}>
        <Icon name="check" size={15} color="var(--sage)" stroke={2.4} />
        {rows.length} module{rows.length === 1 ? '' : 's'} on this device
      </div>
      {rows.map(r => {
        const isActive = isActiveRow(r);
        return (
          <div key={r.url} style={{ display: 'flex', gap: 12, padding: '13px 4px', borderBottom: '1px solid var(--line-2)', alignItems: 'center' }}>
            <div style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0,
              background: 'color-mix(in oklab, var(--clay) 13%, var(--surface))',
              display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--clay)' }}>
              <Icon name={(CAT_STYLE[r.category] || CAT_STYLE.bibles).icon} size={21} stroke={1.8} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>{r.name}</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 600, margin: '2px 0 0' }}>
                {[CAT_LABEL[r.category] || 'Module', r.abbr, isActive ? 'Active' : null, r.quarantined ? 'Not opened: unsafe' : null].filter(Boolean).join('  ·  ')}
              </div>
            </div>
            {/* Share sits ABOVE Remove, not beside it: side by side, at 360px the name was left 69px and
                "Septuagint" spilled under the buttons (measured — installed-row-share-fits-a-phone.test.mjs). */}
            <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
              {canShareRow(r) ? (
                <button onClick={() => share(r)} disabled={!!sharing} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                  border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--clay)',
                  borderRadius: 11, padding: '7px 11px', cursor: sharing ? 'default' : 'pointer', opacity: sharing ? 0.6 : 1,
                  fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5 }}>
                  <Icon name="share" size={14} stroke={2.2} /> {sharing === r.url ? 'Preparing…' : 'Share'}
                </button>
              ) : null}
              <button onClick={() => remove(r)} disabled={isActive} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                border: '1px solid var(--line)', background: 'var(--surface)', color: isActive ? 'var(--ink-3)' : 'var(--danger, #c0392b)',
                borderRadius: 11, padding: '7px 11px', cursor: isActive ? 'default' : 'pointer', opacity: isActive ? 0.5 : 1,
                fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5 }}>
                <Icon name="trash" size={14} stroke={2.2} /> Remove
              </button>
            </div>
          </div>
        );
      })}
    </React.Fragment>
  );
}

// "Browse by language" tier — the deep eBible.org mirror (1,290 translations)
function MirrorBrowser({ mirror, ctx, kids = [] }) {
  const KIDS = '__kids__';
  const [lang, setLang] = React.useState('eng');
  const [q, setQ] = React.useState('');
  const query = q.trim().toLowerCase();

  const curLang = mirror.languages.find(l => l.code === lang);
  const kidsMode = lang === KIDS && kids.length > 0 && !query;   // Children's Bibles come from OUR catalog, not the ebible mirror. Gated on !query so a SEARCH shows ebible results WITH the ebible disclosure, never under the kids note.

  let items;
  if (query) {
    items = mirror.items.filter(i =>
      i.name.toLowerCase().includes(query) || i.abbr.toLowerCase().includes(query) ||
      i.langName.toLowerCase().includes(query)).slice(0, 80);
  } else if (kidsMode) {
    items = kids;
  } else {
    items = mirror.items.filter(i => i.lang === lang);
  }

  return (
    <React.Fragment>
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '2px 0 8px', display: 'flex', alignItems: 'center', gap: 7 }}>
        <Icon name="library" size={15} color="var(--ink-3)" />
        {kidsMode
          ? `${kids.length} children's ${kids.length === 1 ? 'bible' : 'bibles'} · retold stories for young readers`
          : `${mirror.items.length.toLocaleString()} translations · ${mirror.languages.length.toLocaleString()} languages · downloads in the app`}
      </div>

      {/* source / privacy note — swaps for Children's Bibles (our own catalog, not ebible.org) */}
      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.45, margin: '0 0 12px' }}>
        {kidsMode
          ? "Public-domain children's Bibles, downloaded from TrinityOne."
          : "Downloads from ebible.org. They can see which translation you install."}
      </div>

      {/* search */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px', height: 42, marginBottom: 12,
        background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 13 }}>
        <Icon name="study" size={17} color="var(--ink-3)" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search all translations & languages"
          style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', color: 'var(--ink)',
            fontFamily: 'var(--font-ui)', fontSize: 14 }} />
        {q && <button onClick={() => setQ('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex' }}><Icon name="x" size={16} /></button>}
      </div>

      {/* bibles filter: a dropdown — Children's Bibles (our catalog) first, then every mirror language (hidden while searching) */}
      {!query && (
        <div style={{ margin: '0 0 14px' }}>
          <select value={lang} onChange={e => setLang(e.target.value)} aria-label="Filter bibles" data-bibles-filter
            style={{ width: '100%', height: 44, padding: '0 12px', borderRadius: 13, cursor: 'pointer',
              background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--ink)',
              fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 600 }}>
            {kids.length ? <option value={KIDS}>Children's Bibles · {kids.length}</option> : null}
            {mirror.languages.map(l => <option key={l.code} value={l.code}>{l.name} · {l.count}</option>)}
          </select>
        </div>
      )}

      <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600, margin: '0 0 4px' }}>
        {query ? `${items.length}${items.length === 80 ? '+' : ''} match${items.length === 1 ? '' : 'es'}`
               : kidsMode ? `Children's Bibles · ${items.length}`
               : `${curLang ? curLang.name : ''} · ${items.length} translation${items.length === 1 ? '' : 's'}`}
      </div>
      <div>{items.map(item => kidsMode
        ? <StoreRow key={item.id} item={item} catIcon="book" ctx={ctx} />
        : <StoreRow key={item.id} item={{ ...item, lang: item.langName, size: item.scope }} catIcon="book" ctx={ctx} />)}</div>
      {!items.length && <div style={{ padding: 24, textAlign: 'center', color: 'var(--ink-3)', fontSize: 13.5 }}>{kidsMode ? "No children's bibles available." : 'No translations found.'}</div>}
    </React.Fragment>
  );
}

function ModuleStore({ open, onClose, ctx, initialView, category }) {
  const [, force] = React.useState(0);
  const [cat, setCat] = React.useState(null);
  const [mirror, setMirror] = React.useState(null);
  const [view, setView] = React.useState(initialView || 'featured');
  const showLang = !category || category === 'bibles';   // "By language" (eBible mirror) is bibles-only
  const titleFor = category ? ({ bibles: 'Bibles', dictionaries: 'Dictionaries & Lexicons', commentaries: 'Commentaries & Cross refs', devotionals: 'Devotionals' }[category] || 'Get Modules') : 'Get Modules';
  React.useEffect(() => window.Bible.subscribe(() => force(x => x + 1)), []);
  React.useEffect(() => { if (open) setView(initialView || 'featured'); }, [open, initialView]);
  React.useEffect(() => { if (open && !cat) window.Bible.getCatalog().then(setCat); }, [open]);
  React.useEffect(() => { if (open && view === 'language' && !mirror) window.Bible.getMirror().then(setMirror); }, [open, view]);
  // children's bibles come from our OWN catalog (story-collection kind) — surfaced at the top of the All-bibles dropdown
  const kidsItems = React.useMemo(() => {
    const out = [];
    if (cat) (cat.categories || []).forEach(c => (c.items || []).forEach(it => { if (it && it.kind === 'story-collection') out.push(it); }));
    return out;
  }, [cat]);

  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 18px 10px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <div>
            <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, lineHeight: 1.1 }}>{titleFor}</h1>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Download once — stays on your device</div>
          </div>
        </div>
        {/* segmented: Featured / All bibles (full eBible mirror, bibles only) / Installed */}
        <div style={{ display: 'flex', gap: 4, padding: 4, margin: '0 18px', borderRadius: 14, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          {[['featured', 'Featured'], ...(showLang ? [['language', 'All bibles']] : []), ['installed', 'Installed']].map(([id, label]) => {
            const on = view === id;
            return (
              <button key={id} onClick={() => setView(id)} style={{
                flex: 1, padding: '9px', borderRadius: 11, border: 'none', cursor: 'pointer',
                fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5,
                background: on ? 'var(--surface)' : 'transparent', color: on ? 'var(--clay)' : 'var(--ink-2)',
                boxShadow: on ? 'var(--shadow)' : 'none', transition: 'all .2s',
              }}>{label}</button>
            );
          })}
        </div>
        {/* source/privacy note (ebible vs TrinityOne) now lives in MirrorBrowser so it reflects the chosen filter;
            install-from-a-file moved to the floating + button below (owner 2026-12-09). */}
      </div>

      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '14px 18px 90px' }}>
        {view === 'featured' ? (
          !cat ? <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner size={26} /></div>
          // THE DEVOTIONAL IMPORT ROW IS HIDDEN HERE, not edited out of catalog.json (older apps read that file too):
          // the engine cannot read a .dvn.mybible, so the row could only ever fail. Its section goes with it when
          // that was its only row. The cross-reference import row stays.
          : (cat.categories || []).filter(c => !category || c.id === category || (category === 'commentaries' && c.id === 'crossrefs'))
            .map(c => ({ c, items: (c.items || []).filter(it => !(it && it.kind === 'import' && it.accept === 'devotional')) }))
            .filter(g => g.items.length || !(g.c.items || []).length).map(({ c, items }) => {
            const ic = (CAT_STYLE[c.id] || CAT_STYLE.bibles).icon;
            return (
              <div key={c.id} style={{ marginBottom: 22 }}>
                <SectionLabel>{c.name}</SectionLabel>
                <div>{items.map(item => <StoreRow key={item.id} item={item} catIcon={ic} ctx={ctx} />)}</div>
              </div>
            );
          })
        ) : view === 'installed' ? (
          <InstalledBrowser ctx={ctx} category={category} force={force} />
        ) : (
          !mirror ? <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner size={26} /></div>
          : <MirrorBrowser mirror={mirror} ctx={ctx} kids={kidsItems} />
        )}
      </div>

      {/* INSTALL FROM A FILE — floating + (owner 2026-12-09; was an inline line under the tabs). Shows on every tab.
          Bible.pickFile opens the picker; the answer returns on the install sheet (app/install-bible.jsx). The
          accessible name keeps the Bible/module wording the old inline line carried. */}
      <button type="button" onClick={() => window.Bible.pickFile()} data-install-from-file
        aria-label={(category === 'bibles' || (!category && view === 'language')) ? 'Install a Bible from a file' : 'Install a module from a file'}
        style={{ position: 'absolute', right: 'max(calc(env(safe-area-inset-right, 0px) + 18px), calc((100% - 860px) / 2 + 18px))', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 18px)',
          width: 56, height: 56, borderRadius: 28, border: 'none', cursor: 'pointer', zIndex: 5,
          background: 'var(--clay)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 6px 20px rgba(0,0,0,.28)' }}>
        <Icon name="plus" size={26} stroke={2.4} color="#fff" />
      </button>
    </Overlay>
  );
}

Object.assign(window, { LibraryScreen, DesktopLibrary, LibraryHome, BackupCard, JournalView, JournalEditor,
  ModuleView, CollectionView, ModuleTile, ModuleStore });
