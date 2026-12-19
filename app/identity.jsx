// identity.jsx — onboarding, profile sheet, member card
const { useState: useId, useEffect: useIdE } = React;

// Bring a focused field above the iOS keyboard. The onboarding wizard is a fixed, full-height sheet
// (app.jsx root is position:fixed inset:0 on native) and WKWebView does not resize it when the keyboard
// opens — no @capacitor/keyboard plugin is configured — so on a short viewport (small iPhone) a bottom-ward
// input (the 3rd recovery-word box, the PIN confirm box) sits behind the keyboard with no cue and the member
// can't see what they type. This is the SAME proven handler already inline on the step-0 name field below;
// the 350ms delay waits out the iOS keyboard-open animation before scrolling. Pilot report, small iPhone, 2026-11.
const scrollFocusCenter = e => { const t = e.target; setTimeout(() => { try { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch {} }, 350); };

function BusyLine({ text, center }) {
  return <div style={{ display: 'flex', alignItems: 'center', justifyContent: center ? 'center' : 'flex-start', gap: 8, fontSize: 13.5, color: 'var(--ink-2)', fontWeight: 600, margin: '10px 0' }}>
    <div style={{ width: 16, height: 16, borderRadius: 999, border: '2px solid var(--clay-soft)', borderTopColor: 'var(--clay)', animation: 'trinitySpin .8s linear infinite', flexShrink: 0 }} />
    {text}
  </div>;
}

// ════════ First-run identity moment ════════
// `initialRestore` opens straight into the restore route, so the SAME flow can be reached from settings rather
// than existing only inside first-run onboarding. AUDIT-2026-07-30 U1: "Skip setup for now" writes
// trinityone.onboarded, app.jsx gates this wizard on that flag, and typing 12 words lived ONLY here — so one
// tap on a grey link permanently closed the only door back into an existing account, while two other screens
// went on telling the member to "restore your 12-word phrase". The other restore pane (NostrSheet) has never
// had a caller at all; see the note at the top of this file.
function IdentityOnboarding({ open, identity, onSave, onSkip, onJustRead, initialRestore, suggestedName, followChurch }) {
  const D = window.TrinityData;
  const [step, setStep] = useId(0);   // 0 name, 1 back up the 12 words, 2 confirm a couple
  // A11Y: THIS WIZARD COVERS THE WHOLE APP AND WAS JUST A STACK OF <div>s.
  //
  // Finding 6 of the 2026-09-05 audit. No role, no aria-modal, no focus management, and nothing made the
  // app tree beneath it unreachable (app.jsx mounts it as a SIBLING of the running app). On first launch
  // focus stayed on <body>, so a screen reader began reading the Today screen behind the wizard and could
  // swipe into the tab bar and activate Chat — underneath a modal the member has not finished.
  //
  // useDialogA11y (app/ui.jsx) moves focus onto the panel, traps Tab inside it and restores focus after.
  // NO onClose is passed on purpose: Escape must not skip this wizard, because the step it would skip is
  // the 12 words, and skipping those loses the account for ever.
  const dlgRef = React.useRef(null);
  useDialogA11y(open, dlgRef, null);
  // Spread onto every step's root. Only one step renders at a time, so one ref across all of them is right.
  const DLG = { ref: dlgRef, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set up TrinityOne', tabIndex: -1 };
  // …and make everything BEHIND it unreachable. aria-modal alone is a hint; it does not stop a screen
  // reader's touch exploration or a Tab from landing on the tab bar underneath.
  //
  // Done from here rather than in app.jsx because the app content there is a React.Fragment, which cannot
  // carry an attribute, and wrapping it in a new <div> would change the layout of every absolutely
  // positioned screen inside it. The wizard's own node knows its siblings, so it marks them and puts them
  // back — which also covers the SECOND mount (the restore route opened from settings) for free.
  useIdE(() => {
    if (!open || typeof document === 'undefined') return;
    const el = dlgRef.current;
    const parent = el && el.parentElement;
    if (!parent) return;
    const touched = [];
    for (const sib of Array.from(parent.children)) {
      if (sib === el || sib.hasAttribute('inert')) continue;
      sib.setAttribute('inert', '');
      sib.setAttribute('aria-hidden', 'true');   // older WebViews ignore inert; this one they honour
      touched.push(sib);
    }
    return () => { for (const sib of touched) { sib.removeAttribute('inert'); sib.removeAttribute('aria-hidden'); } };
  }, [open, step]);
  // PREFILLED FROM THE INVITE, so the person confirms the name their church already knows instead of being
  // asked as though nobody had said. An empty box here was written straight over the name the slip
  // carried (finish() sends `name: name.trim()`), so a named invite produced a member the steward sees
  // as Anonymous — the opposite of what migrate.html promises the pastor.
  const [name, setName] = useId(suggestedName || '');
  const [av, setAv] = useId({ kind: 'symbol', color: '#5E8C6A', symbol: 'olive' });
  const [words, setWords] = useId([]);
  // "TRY AGAIN" HAD NOTHING TO CHANGE. The effect that fetches the twelve words lists only `[step]`, and the
  // button that offers the retry sits INSIDE the failure message, which only ever renders on step 1 — so it
  // set `step` to the value it already had, React saw no change, and the effect never re-ran. `setWords([])`
  // could not help either: words is already empty in the one state where the message appears. So the only
  // control on the screen that promises a second attempt did nothing at all, on the screen where the account
  // is lost for ever if this step is skipped. Audit 2026-09-04.
  //
  // A counter, not a boolean: two consecutive failures must both re-run, and a boolean flipped back would
  // fire the effect a second time on the way down.
  const [wordsTry, setWordsTry] = useId(0);
  const [ack, setAck] = useId(false);
  const [wordsErr, setWordsErr] = useId('');   // the secure store never produced the phrase — say so, do not sit on "Preparing…"
  const [confirmSkip, setConfirmSkip] = useId(false);   // ask once more before an irreversible shortcut
  const [skippedWords, setSkippedWords] = useId(false);  // …and remember, so the PIN step can say what it means
  const [copied, setCopied] = useId(false);
  const [checkIdx, setCheckIdx] = useId([]);   // the three word positions we quiz
  const [answers, setAnswers] = useId(['', '', '']);
  const [checkErr, setCheckErr] = useId('');
  // PIN (step 3): optional but strongly urged — encrypts the identity at rest so a lost/borrowed/taken phone
  // is just a locked box. TrinityIdentity.setPin does the crypto; here we collect + confirm it.
  const [pin, setPinVal] = useId('');
  const [pin2, setPin2] = useId('');
  const [pinErr, setPinErr] = useId('');
  const [pinBusy, setPinBusy] = useId(false);
  // RESTORE ON A NEW PHONE. The steward console has had this since the start (steward-root.jsx:357 — a 12-word
  // textarea and a "Restore church" button on its welcome screen); the MEMBER app never did. The pane existed
  // in NostrSheet but only mounted from `?identity=restore`, a URL the APK's WebView can never carry, so a
  // member who changed phones had no way in at all — while the wizard told them the 12 words were the only way
  // back. AUDIT 2026-07-26. Same shape as the console's: paste the phrase, validate, re-derive, then ask the
  // relay what this identity already is.
  const [restoring, setRestoring] = useId(!!initialRestore);
  // LEAVING THE RESTORE ROUTE GOES BACK WHERE YOU CAME FROM.
  //
  // On first run there is a wizard behind this pane, so dropping into it is right. Opened from SETTINGS
  // (`initialRestore`) there is nothing behind it — so `setRestoring(false)` fell through to the welcome fork,
  // and one more tap put a member who already HAS an account on "What should your church call you?". Someone
  // who opened Restore to look at it, and pressed Back, was shown the app apparently starting to replace them.
  // Reported by the owner, 2026-08-16.
  const leaveRestore = () => {
    setRPhrase(''); setRErr(''); setRBusy('');
    if (initialRestore) { if (onSkip) onSkip(); return; }   // came from Settings → close, don't fall into setup
    setRestoring(false);
  };
  const [rPhrase, setRPhrase] = useId('');
  const [rBusy, setRBusy] = useId('');
  const [rErr, setRErr] = useId('');
  const [rNoChurch, setRNoChurch] = useId(false);   // restored the account, but found no church to rejoin
  // ── RESTORE FROM A BACKUP FILE. The route that did not exist. ────────────────────────────────────────
  // The file is the only thing that brings back what a member WROTE — notes, journal, reading plans — as well
  // as their account and their church. Until now both file inputs lived behind an account that already
  // existed, so on a new phone, at the one moment the file is for, it was unreachable. The workaround was to
  // create an identity and then replace it, which is exactly what the welcome fork exists to prevent.
  // UX audit 2026-08-16, finding F1.
  const [rFile, setRFile] = useId(null);        // { name, text } — read and recognised, not yet opened
  const [rFilePass, setRFilePass] = useId('');
  const [rShowPass, setRShowPass] = useId(false);
  const [rPending, setRPending] = useId(null);      // decrypted backup waiting on "yes, replace what's here"
  const [rReplaceOk, setRReplaceOk] = useId(false); // they said yes — next run through applies it
  // The same question for TYPED WORDS. Holds the church name (or '') the warning should name; null = no warning up.
  const [rWordsWarn, setRWordsWarn] = useId(null);
  // CHOOSE THE FILE FIRST, AND SAY WHAT IT IS BEFORE ASKING FOR ANYTHING. The old order asked for the
  // passphrase in a native prompt BEFORE reading the file, so picking the wrong one wasted the passphrase and
  // produced a confusing error afterwards. Here a wrong file costs nothing: they have typed nothing yet.
  const pickBackupFile = async (f) => {
    // CONSENT BELONGS TO ONE FILE. These two were not reset here, so: pick file A, get the "there is already
    // an account on this phone" warning, then pick a DIFFERENT file B and tap once — and B replaced the
    // on-device key with no warning at all, on the strength of consent given for A.
    setRErr(''); setRFile(null); setRFilePass(''); setRPending(null); setRReplaceOk(false);
    if (!f) return;
    let text = '';
    try { text = await window.TrinityBackup.readFile(f); }
    catch (e) { setRErr('Couldn’t read that file. Try choosing it again.'); return; }
    let env = null; try { env = JSON.parse(text); } catch (e) {}
    if (!env || env.app !== 'trinityone-backup') {
      setRErr('That isn’t a TrinityOne backup. Look for a file named like “trinityone-backup-2026-08-16.json”.');
      return;
    }
    setRFile({ name: f.name || 'your backup', text });
  };
  const doRestoreFile = async (consented) => {
    if (!rFile || rBusy) return;
    setRErr(''); setRBusy('Opening your backup…');
    let obj = null;
    try { obj = await window.TrinityBackup.decryptStr(rFile.text, rFilePass); }
    catch (e) {
      setRBusy('');
      // decryptStr already tells "not a backup" apart from "wrong passphrase". The old path threw that
      // distinction away into one shared toast; keep it, and keep it ON SCREEN beside the field they can fix.
      setRErr(/passphrase|damaged/i.test((e && e.message) || '')
        ? 'That password didn’t open the file. Check what you wrote down when you made it — if it was several words, type them with spaces between.'
        : ((e && e.message) || 'Couldn’t open that file.'));
      return;
    }
    if (!obj || obj.kind !== 'member') {
      setRBusy('');
      setRErr(obj && obj.kind === 'steward'
        ? 'That’s a church backup, not a member backup. It belongs in the steward console.'
        : 'That file doesn’t say what it is, so it isn’t safe to restore.');
      return;
    }
    // WARN ONLY WHEN THERE IS GENUINELY SOMETHING TO LOSE — and `whoseMnemonic` alone cannot tell you that.
    //
    // Measured 2026-08-16 on a brand-new instance: the app has ALREADY minted an identity by the time the
    // welcome fork is on screen, so whoseMnemonic answers 'different' for a phone nobody has ever used. On
    // its own it would put "this replaces the account on this phone" in front of every new member — the exact
    // fear this route exists to remove, on the screen where they are least able to judge it.
    //
    // An account is only worth warning about once it has been USED: onboarding finished, or a church followed.
    // A freshly minted, unadopted key is nothing to lose.
    // FAIL CLOSED. Both of these used to default to "there is nothing here", so an unreadable localStorage
    // silently authorised replacing whatever key was on the device. If we cannot tell, assume there IS
    // something to lose and ask — the cost of a needless question is a tap; the cost of a wrong answer is an
    // account nobody can get back.
    let used = true;
    try { used = !!JSON.parse(localStorage.getItem('trinityone.onboarded') || 'false'); } catch (e) { used = true; }
    if (!used) { try { used = ((JSON.parse(localStorage.getItem('trinityone.followedChurches') || '[]')) || []).length > 0; } catch (e) { used = true; } }
    let standing = 'unknown';
    try { standing = window.TrinityIdentity.whoseMnemonic(obj.identity || ''); } catch (e) { standing = 'unknown'; }
    if (used && standing === 'different' && !rReplaceOk && consented !== true) {
      // IN-APP, not window.confirm. A system dialog here is unreadable on a phone, cannot be styled, and —
      // measured — blocks the whole page in a WebView with no way back. This is the same defect this route was
      // built to replace; asking again in our own screen is the point.
      setRBusy(''); setRPending(obj); return;
    }
    try { await window.TrinityBackup.applyMember(obj); }
    catch (e) { setRBusy(''); setRErr((e && e.message) || 'Couldn’t restore that backup.'); return; }
    setRBusy('Restored — opening your church…');
    // Same landing as the other restore routes: the file carries followedChurches and activeChurch, so there
    // is no "now re-follow your church" step. A reload is how every other route applies a new key.
    try { localStorage.setItem('trinityone.onboarded', 'true'); } catch (e) {}
    setTimeout(() => { try { location.reload(); } catch (e) {} }, 700);
  };
  // WELCOME FORK. Onboarding used to open straight into "choose your name" — i.e. it ASSUMED every launch was
  // a new person, and offered "I already have an account — restore it" as a faint link under the Continue
  // button. A member on a new phone therefore started creating a SECOND identity by default, and the one
  // action they actually wanted was the least visible thing on screen. Ask instead of assuming.
  const [intro, setIntro] = useId(true);
  // How they are coming back: pick a route, then type words or run a phone-to-phone transfer.
  const [rMode, setRMode] = useId('choose');       // choose | words | xfer | phonescan (a browser signs in by scanning)
  const [xfer, setXfer] = useId(null);             // { qr } this phone is showing (a throwaway PUBLIC key)
  const [xferStage, setXferStage] = useId('show'); // show (our QR) | scan (their reply) | check (compare codes) | busy
  const [xferSeen, setXferSeen] = useId(null);     // { sas, npub } decrypted from their reply, NOT yet adopted
  // Did they get back in by TYPING their 12 words? A ref, not state: finishRestore is awaited from inside
  // the same handler that sets it, so a state update would not be visible to it.
  const rTypedWords = React.useRef(false);
  const [scanNonce, setScanNonce] = useId(0);   // bump to remount the single-shot QRScanner after a rejected code
  // This phone's own public name-tag, shown to a steward when the 12 words are gone. The secure store can
  // answer empty for a moment right after boot, so poll rather than render an empty QR.
  const [myNpub, setMyNpub] = useId('');
  useIdE(() => {
    if (rMode !== 'lost') return;
    let stop = false, tries = 0;
    const grab = () => {
      if (stop) return;
      const np = (window.TrinityIdentity && window.TrinityIdentity.current && window.TrinityIdentity.current.npub) || '';
      if (np) { setMyNpub(np); return; }
      if (tries++ < 20) setTimeout(grab, 300);
    };
    grab();
    return () => { stop = true; };
  }, [rMode]);
  // "My church runs its own relay" — type its name, adopt that relay, then look again. This is the only route
  // back for a member with no old phone and nobody nearby to show them a QR code.
  const [cname, setCname] = useId('');
  const tryChurchName = async () => {
    const n = (cname || '').trim();
    if (!n) return;
    setRBusy('Looking up ' + n + '…'); setRErr('');
    let hit = null;
    try { hit = await window.Fellowship.resolveRelayName(n); } catch (e) { hit = null; }
    if (!hit) { setRBusy(''); setRErr('No church relay by that name. Check the spelling with your church — or use their invite link.'); return; }
    try { window.Fellowship.addRelay(hit.url); } catch (e) {}
    // WAIT FOR THE PROOF WE JUST ASKED FOR. Audit 2026-09-02 #10.
    //
    // addRelay only puts the address in the list. Nothing is published to it, and nothing is READ from it,
    // until the gate has proved it is one of this church's relays — and adding it does not start that proof.
    // So the search below ran over the GATED set, which did not yet contain this relay, found nothing, and
    // told the member "No church found" while the address their church gave them sat there unproved. On a
    // slow link every one of the three passes can land inside that window.
    //
    // proveRelays never throws and never hangs the screen on a dead relay — it resolves with whatever
    // proved, which may be nothing, and then the search runs against a gate that has actually been asked.
    try { await window.Fellowship.proveRelays([hit.url]); } catch (e) {}
    setRBusy('Found it — looking for your church…');
    // Do NOT clear rNoChurch here. This runs FROM the no-church screen, so clearing it mid-search dropped the
    // member back to whichever screen they arrived from (the 12-word textarea) for the length of the lookup and
    // then forward again — a flash that reads as the app losing their place. finishRestore reloads on success
    // and leaves rNoChurch set on failure, so the screen simply stays put with its progress text. AUDIT #17.
    await finishRestore();   // same tail as every other way back; leaves us on the no-church screen if it still finds nothing
  };
  const startTransfer = () => {
    setRErr(''); rTypedWords.current = false;
    try { setXfer(window.TrinityIdentity.beginTransfer()); setXferStage('show'); setRMode('xfer'); }
    catch (e) { setRErr('This phone couldn’t start a transfer. Use your 12 words instead.'); }
  };
  const leaveTransfer = (mode) => {
    try { window.TrinityIdentity.endTransfer(); } catch (e) {}   // drop the throwaway key, don't just hide the screen
    setXfer(null); setXferStage('show'); setXferSeen(null); setRErr(''); setRMode(mode || 'choose');
  };
  // ── Sign in a BROWSER with the phone: this screen shows a QR of a throwaway key + a relay; the phone seals the
  // account's words to it and sends them through the relay as an ephemeral event. The same check code as the
  // phone-to-phone route is shown on both screens, and nothing is adopted until the member says they match.
  const [bLink, setBLink] = useId(null);            // { pub, relay, qr } this screen is showing
  const [bStage, setBStage] = useId('show');       // show | check | busy | failed
  const [bSeen, setBSeen] = useId(null);           // { sas, mnemonic } received, NOT yet adopted
  const pickLinkRelay = () => {
    const F = window.Fellowship || {};
    let c = [];
    try { c = [].concat(typeof F.churchRelays === 'function' ? F.churchRelays() : [], F.relays || [], F.CANONICAL_RELAYS || []); } catch (e) {}
    const u = c.find(x => typeof x === 'string' && /^wss?:\/\//i.test(x));
    return u || '';
  };
  const startBrowserLink = () => {
    setRErr(''); rTypedWords.current = false; setBSeen(null);
    const relay = pickLinkRelay();
    if (!relay) { setRErr('No relay is available to carry this sign-in. Use your 12 words instead.'); setRMode('choose'); return; }
    try { setBLink(window.TrinityIdentity.beginBrowserLink(relay)); setBStage('show'); setRMode('phonescan'); }
    catch (e) { setRErr('This browser couldn’t start a sign-in. Use your 12 words instead.'); setRMode('choose'); }
  };
  const leaveBrowserLink = (mode) => {
    try { window.TrinityIdentity.endBrowserLink(); } catch (e) {}
    setBLink(null); setBSeen(null); setBStage('show'); setRErr(''); setRMode(mode || 'choose');
  };
  // Wait for the phone while the QR is up. A timeout mints a fresh key and QR (the old one is dead); any other
  // failure stops and says so, so an unreachable relay cannot spin forever.
  useIdE(() => {
    if (rMode !== 'phonescan' || !bLink || bStage !== 'show') return undefined;
    let live = true;
    window.TrinityIdentity.awaitBrowserLink(bLink.relay, bLink.pub, 60000).then(
      (got) => { if (live) { setBSeen(got); setBStage('check'); } },
      (e) => { if (!live) return; if (/timed out/.test((e && e.message) || '')) startBrowserLink(); else { setRErr((e && e.message) || 'Couldn’t reach the relay.'); setBStage('failed'); } });
    return () => { live = false; };
  }, [rMode, bLink && bLink.pub, bStage]);
  const rejectBrowserLink = () => {
    startBrowserLink();   // a brand-new throwaway key and QR — never re-show a spent one
    setRErr('Stopped — nothing was signed in. This is a fresh code: try again with your own phone in front of you, and if the codes still differ, tell a steward.');
  };
  const confirmBrowserLink = async () => {
    setBStage('busy'); setRErr('');
    let holdback;
    try {
      holdback = await window.TrinityIdentity.awaitBrowserHoldback(bLink.relay, bLink.pub, (bSeen || {}).wrapped, 15000);
      await window.TrinityIdentity.confirmBrowserLink(holdback.mnemonic, holdback.backedUp, holdback.name, holdback.avatar, holdback.churchPub);
    }
    catch (e) { startBrowserLink(); setRErr((e && e.message) || 'Couldn’t finish — here is a fresh code, please try again.'); return; }
    // finishRestore sets 'Finding your church…' itself; until then the busy screen falls back to 'Signing you in…'.
    try { await finishRestore({ churchPub: (holdback && holdback.churchPub) || null }); }
    catch (e) { setBStage('failed'); setRBusy(''); setRErr('You’re signed in, but we couldn’t finish looking for your church. Go back and use your church’s invite link or QR code.'); }
  };
  // Scanning the old phone's reply DECRYPTS but does not adopt — it hands back the check code and the account
  // it opened, and we stop there. The previous version became that account the instant a payload decrypted, so
  // the check code the member was told to compare arrived after the only decision it could have affected.
  // AUDIT-2026-07-26 S5.
  const onTransferScan = async (text) => {
    setXferStage('busy'); setRErr('');
    let seen = null;
    try { seen = await window.TrinityIdentity.acceptTransfer(text); }
    catch (e) { setXferStage('scan'); setRErr((e && e.message) || 'That code didn’t work.'); return; }
    setXferSeen(seen); setXferStage('check');
  };
  // Saying "they're different" must leave a WORKING screen. My first version called endTransfer() — which nulls
  // the throwaway private key — and then re-showed `xfer`, the QR for that now-dead key. The member did exactly
  // what the screen told them, and acceptTransfer threw "Start the transfer on this phone first." on every
  // retry, forever. That is the one path that has to work, because it is the path someone takes when they think
  // they are being attacked. Mint a fresh key instead of re-displaying a spent one. AUDIT-2026-07-27.
  const rejectTransfer = () => {
    setXferSeen(null);
    startTransfer();   // endTransfer() + a brand-new throwaway key, and back to the 'show' stage
    setRErr('Stopped — nothing was moved. This is a fresh code: try again with your own old phone in front of you, and if the codes still differ, tell a steward.');
  };
  const confirmTransfer = async () => {
    setXferStage('busy'); setRErr('');
    try { await window.TrinityIdentity.confirmTransfer(); }
    // Same trap on the failure path: confirmTransfer nulls both the held words and the throwaway key, so
    // dropping back to 'scan' left the camera live over a key that could no longer decrypt anything.
    catch (e) { setXferSeen(null); startTransfer(); setRErr((e && e.message) || 'Couldn’t finish — here is a fresh code, please try again.'); return; }
    setRBusy('Bringing your account across…');
    // finishRestore swallows its own failures, but if it ever threw, `busy` would be terminal and Back was the
    // only control on the screen. Belt and braces: a transfer that got the account across but could not finish
    // the church lookup says so, on a screen the member can leave.
    try { await finishRestore(); }
    catch (e) { setXferStage('scan'); setRBusy(''); setRErr('Your account came across, but we couldn’t finish looking for your church. Go back and use your church’s invite link or QR code.'); }
  };
  // IS THERE AN ACCOUNT ON THIS PHONE WORTH ASKING ABOUT? The same test doRestoreFile makes inline (that copy is
  // left as it is because scripts/restore-from-file.test.mjs reads its text); keep the two in step. Fails closed,
  // for the reason given in doRestoreFile.
  const accountInUse = () => {
    let used = true;
    try { used = !!JSON.parse(localStorage.getItem('trinityone.onboarded') || 'false'); } catch (e) { used = true; }
    if (!used) { try { used = ((JSON.parse(localStorage.getItem('trinityone.followedChurches') || '[]')) || []).length > 0; } catch (e) { used = true; } }
    return used;
  };
  // The name of the church this phone follows now, for the warning. '' when unnamed or unreadable — the warning
  // then says "on this phone" rather than guessing.
  const currentChurchName = () => {
    try {
      const list = JSON.parse(localStorage.getItem('trinityone.followedChurches') || '[]') || [];
      const act = JSON.parse(localStorage.getItem('trinityone.activeChurch') || 'null');
      const hit = list.find(c => c && (c.id === act || c.npub === act)) || list[0];
      return (hit && typeof hit.name === 'string') ? hit.name.trim() : '';
    } catch (e) { return ''; }
  };
  // TYPING 12 WORDS REPLACES THE ACCOUNT ON THIS PHONE, so ask first — but only when there is something to lose
  // and the words are a DIFFERENT account. Typing the words of the account already here is the ordinary "log
  // me in again" and must not be frightened. The typed words stay in the box whatever is answered, so a wrong
  // word costs a re-read, not a re-type. `consented` is passed as an argument, not read from state, for the same
  // closure reason as the file route's button. 2026-10-03 (sim item 15).
  const doRestore = async (consented) => {
    const words = (rPhrase || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (words.split(' ').length < 12) { setRErr('Enter all 12 words, separated by spaces.'); return; }
    setRErr('');
    let standing = 'unknown';
    try { standing = window.TrinityIdentity.whoseMnemonic(words); }
    catch (e) { setRErr((e && e.message) || 'That phrase isn’t valid — check the words and their order.'); return; }   // a bad phrase is told so BEFORE any "this replaces your account" scare
    if (consented !== true && standing === 'different' && accountInUse()) { setRWordsWarn(currentChurchName()); return; }
    setRWordsWarn(null);
    setRBusy('Checking your words…'); rTypedWords.current = true;
    try {
      await window.TrinityIdentity.importMnemonic(words);   // validates the checksum; throws on a bad phrase
    } catch (e) { setRBusy(''); setRErr((e && e.message) || 'That phrase isn’t valid — check the words and their order.'); return; }
    await finishRestore();
  };
  // SCAN TO SIGN IN. The third way back, and the one the product already promised: creating a child account
  // tells the parent to point the child's phone at a code, and until now nothing could consume it — a fresh
  // install's only scanner belongs to device TRANSFER, which needs a live exchange with another running
  // phone. So a child could not get in by the route their own screen described. Reported 2026-07-28.
  //
  // The code is a link carrying the seed in its FRAGMENT (#invite=…), which never reaches a server. We accept
  // that, and a bare 12-word phrase, and nothing else — a QR is scanned from across a room by whoever is
  // holding the camera, so anything we cannot recognise is refused rather than guessed at. The same link is
  // what a steward's "Set up accounts" slip prints, so this route serves both hand-offs.
  //
  // rTypedWords stays FALSE here: this route does not prove the person has their recovery phrase, so the
  // backup nudge must still fire. Only typing the words earns its dismissal.
  // Returns { seed, src } — src is the link WITHOUT its fragment when the link also names the church
  // (?follow=…), '' otherwise. The query is passed through verbatim because it may carry ?relayname=, the
  // stable directory name a printed slip needs once its tunnel ?relay= has rotated — rebuilding the string
  // from parts dropped it. The fragment is stripped because the seed must NEVER reach followChurch /
  // adoptInviteRelays: the engine's [?&]relay= matcher reads to the next '&', so on a link whose relay=
  // is the last query param an un-stripped fragment would ride along inside the relay address. A LEGACY
  // link carries the seed in the ?invite= QUERY param instead — that is stripped too (audit F4), so the
  // claim holds for both forms.
  const seedFromScan = (text) => {
    const raw = String(text || '').trim();
    if (!raw) return { seed: '' };
    // a link with the seed in the fragment (or, for older links, the query)
    try {
      const u = new URL(raw);
      const frag = new URLSearchParams((u.hash || '').replace(/^#/, '')).get('invite');
      const q = u.searchParams.get('invite');
      const v = (frag || q || '').trim();
      // Validate the WORD COUNT here too, not just on the bare-phrase branch. Without it any link carrying
      // invite=anything came back as a "seed", and the member was told their code held an invalid phrase
      // rather than that it was not a TrinityOne code at all. Refuse early and say the right thing.
      if (v) {
        const w = decodeURIComponent(v).trim().toLowerCase().replace(/\s+/g, ' ');
        if (w.split(' ').length !== 12) return { seed: '' };
        const follow = u.searchParams.get('follow') || '';
        // A LEGACY link (pre-SECURITY-AUDIT-2026-07-18) carries the seed in the QUERY (?invite=) — strip that
        // param too, so the seed reaches followChurch in NEITHER form (audit F4). Only the legacy form is
        // rebuilt through URLSearchParams; a modern #invite= link keeps its query byte-for-byte as printed
        // (the verbatim pass-through ?relayname= depends on).
        let search = u.search;
        if (q) { try { const qp = new URLSearchParams(search); qp.delete('invite'); const qs = qp.toString(); search = qs ? '?' + qs : ''; } catch (e) { search = ''; } }
        return { seed: w, src: follow ? (u.origin + u.pathname + search) : '' };
      }
    } catch (e) {}
    // or the bare phrase
    const words = raw.toLowerCase().replace(/\s+/g, ' ');
    if (words.split(' ').length === 12) return { seed: words, src: '' };
    return { seed: '' };
  };
  const doScanSignIn = async (text) => {
    const scanned = seedFromScan(text);
    const seed = scanned.seed;
    // QRScanner is SINGLE-SHOT: its loop calls onResult and stops rescheduling, relying on the caller to
    // unmount it. Re-rendering the same instance leaves a live preview with a dead decoder — so scanning
    // anything unrecognised (a church join QR, a Wi-Fi code, a poster) killed the camera silently and only
    // "Back" escaped. The transfer flow avoids this by passing through a busy stage that unmounts it; this
    // route had no such step. Remount by bumping the key instead. AUDIT-2026-07-28.
    if (!seed) { setRErr('That code isn’t a TrinityOne sign-in code. Point the camera at the code on the other phone, or use your 12 words.'); setScanNonce(n => n + 1); setRMode('scan'); return; }
    // CONFIRM IN BOTH CASES. My first version asked only when the phone already had churches — "on a fresh
    // phone there is nothing to lose". That is wrong, and app.jsx already says why in its own comment: a
    // crafted link must never silently take over a device, "whether replacing an existing identity OR seeding
    // a fresh phone. This closes the old gap where a fresh device adopted an invite seed with no prompt."
    // I re-opened that gap (SECURITY-AUDIT-2026-07-06 L4) and then promoted it to a top-level button on the
    // first screen a new user sees — so a QR on a poster, or in a group chat, would have signed someone into
    // an account whose key the attacker holds, reading their messages and signing as them, with no prompt.
    // Caught by an adversarial review of my own work, 2026-07-28.
    let existing = [];
    try { existing = JSON.parse(localStorage.getItem('trinityone.followedChurches') || '[]') || []; } catch (e) {}
    const warn = existing.length
      ? 'This REPLACES the account already on this phone.\n\nMake sure its 12 words are written down first — without them it cannot be recovered.'
      : 'This signs you in to an account someone ELSE created, using a key they know.\n\nThat is how a steward or parent sets up an account for you. Only continue if you are expecting this and you trust whoever showed you the code.';
    if (!window.confirm(warn)) { setRMode('choose'); return; }
    setRBusy('Signing in…'); setRErr(''); rTypedWords.current = false;
    try {
      await window.TrinityIdentity.importMnemonic(seed);
    } catch (e) { setRBusy(''); setRErr((e && e.message) || 'That code carried an invalid phrase.'); setRMode('choose'); return; }
    // The slip also NAMES the church (?follow=, with its relay and stable relay name) — follow it now,
    // exactly as the deep-link path does (app.jsx), so the lookup below has the church's own relay to ask.
    // A self-hosted church is invisible to a fresh install otherwise: the relays a new phone knows are the
    // shared ones, and this church may be on none of them. followChurch is a PROP from app.jsx (the same
    // lesson as saveIdentity below — it is a local inside App and is NOT in scope here), may be absent in
    // an older host, and a throw from it must not strand "Signing in…" — hence the fence.
    let followed = false;
    if (scanned.src && typeof followChurch === 'function') {
      try { followed = followChurch(scanned.src) !== false; } catch (e) { followed = false; }
    }
    await finishRestore({ followed });
  };
  // Shared tail of EVERY way back in — typed words, a transfer from the old phone, or (later) a steward
  // re-seat. By this point the key is already in place; all that remains is to find out what it belongs to.
  // `opts.followed` — the scan route has ALREADY followed the church the slip named (above), so an empty
  // lookup is first-contact with a church whose relay is still being proved, not a dead end.
  const finishRestore = async (opts) => {
    // Ask the relay what this identity already IS.
    //
    // This lookup used to be deliberately skipped here, on the theory that a seconds-old key on an unsettled
    // connection could not read its own (gated) documents — and three attempts to fix it by retrying and by
    // deferring to the running app all failed, which seemed to confirm it. The real cause was neither: the
    // constant naming the membership document was declared inside another function, so every church document
    // the relay delivered threw a swallowed ReferenceError and was discarded. Fixed 2026-07-26 and confirmed
    // on a real phone against the live relay. The query works from right here, in under a second — so ask now,
    // and let the member watch it happen, instead of dropping them into an empty app that fills in later.
    setRBusy('Finding your church…');
    let found = { churches: [], name: '' };
    try {
      const F = window.Fellowship;
      // Two passes: the first can land before the connection has authenticated, and authentication is what
      // unlocks the member's own documents. Cheap, and it costs nothing when the first pass already worked.
      found = F && F.recoverIdentityRetry ? await F.recoverIdentityRetry(2, 1500) : await F.recoverIdentity(7000);
    } catch (e) { found = { churches: [], name: '' }; }
    if (opts && opts.churchPub && !found.churches.includes(opts.churchPub)) found.churches.unshift(opts.churchPub);
    // saveIdentity IS NOT IN SCOPE HERE. It is a local inside a component in app.jsx; this file only receives
    // { open, identity, onSave, onSkip }. So this line threw ReferenceError on every restore that recovered a
    // NAME — and the empty catch below swallowed it, taking the church list and the onboarded flag with it.
    // The member ended up with a working identity, no churches, and no record of having onboarded, so the app
    // bounced straight back to "Welcome to TrinityOne" seconds after finding their church.
    // It only ever bit when a name came back, which is why it survived: earlier restores had no name to find,
    // so the line never executed. A child account is the first identity that always has one waiting.
    // Reported from a child's phone 2026-07-28. Same shape as the bug that opened this whole audit — a throw
    // inside a handler, swallowed, leaving a feature that silently does nothing.
    // Each step now stands alone: one failure must not take the other two with it.
    try {
      if (found.name) { const FS = window.Fellowship; if (FS && FS.setProfile && FS.ready) FS.ready.then(() => FS.setProfile({ name: found.name })).catch(() => {}); }
    } catch (e) {}
    try {
      if (found.churches.length) {
        const list = found.churches.map(cp => { const np = window.Fellowship.toNpub ? window.Fellowship.toNpub(cp) : cp; return { id: np, npub: np, name: '', initials: '', sub: 'Followed' }; });
        localStorage.setItem('trinityone.followedChurches', JSON.stringify(list));
        localStorage.setItem('trinityone.activeChurch', JSON.stringify(list[0].id));
      }
    } catch (e) {}
    try {
      localStorage.setItem('trinityone.onboarded', 'true');
      // Only the TYPED-WORDS route proves the member has their recovery phrase. This used to be written for
      // every route, including the transfer — whose whole selling point is "nothing to type" — so a member
      // landed on a new phone with the backup nudge permanently dismissed having never seen a recovery phrase
      // in their life. The one warning that matters, silenced for exactly the people who need it.
      // AUDIT-2026-07-26 #6.
      if (rTypedWords.current) localStorage.setItem('trinityone.backedup.' + ((window.TrinityIdentity.current || {}).npub || ''), '1');
    } catch (e) {}
    if (!found.churches.length) {
      // …BUT THE SCANNED SLIP ALREADY NAMED THE CHURCH, and doScanSignIn followed it before calling here —
      // app.jsx has it in state (persisted by its followedChurches effect while the lookup above ran) and
      // its relay address is being proved by adoptInviteRelays. For a self-hosted church that proof can
      // outlast the lookup's two passes, so an empty answer here is EXPECTED first contact, not a dead end —
      // and the no-church screen would tell the member to go and scan the code they are holding. Reload into
      // the followed church; the membership documents were published by the steward and arrive as the relay
      // connects. restorePending stays CLEARED: a later boot has nothing more to retry that the follow has
      // not already set in motion.
      if (opts && opts.followed) {
        try { localStorage.removeItem('trinityone.restorePending'); } catch (e) {}
        setRBusy('Connecting you to your church — reopening…');
        setTimeout(() => { try { location.reload(); } catch (e) {} }, 1600);
        return;
      }
      // NOTHING FOUND — and this is a legitimate outcome, not only a failure. A church that runs its OWN relay
      // is invisible to a fresh install, which only knows the shared ones; so is a member whose join predates
      // the membership document. Leave restorePending set so a later boot retries automatically, but do NOT
      // pretend it worked: say so plainly and hand them the one action that always works — their church's QR
      // code or invite link. Dropping them into an app with no church and no explanation is what made this
      // look broken even when the identity had come back perfectly.
      try { localStorage.setItem('trinityone.restorePending', '1'); } catch (e) {}
      // Leave whatever route we came in on. The no-church screen is a terminal state shared by ALL of them, and
      // it is rendered ABOVE the route branches (see below) precisely so this cannot be forgotten again: the
      // first version left rMode === 'xfer', so the transfer screen kept winning and the member sat on
      // "Bringing your account across…" forever with a disabled Back button and no progress text. Force-quitting
      // was the only way out — and relaunching DID work, but nothing on screen said so. AUDIT-2026-07-26
      // CRITICAL 1. This is exactly the case the no-church screen was built for (a church on its own relay).
      setXferStage('show');
      setRBusy(''); setRNoChurch(found.name || true);
      return;
    }
    try { localStorage.removeItem('trinityone.restorePending'); } catch (e) {}
    // Reload rather than thread all of this through React state: the church list, the active church and the
    // identity are all read at mount, and a restore is a deliberate, one-off act.
    setRBusy('Found your church — reopening…');
    setTimeout(() => { try { location.reload(); } catch (e) {} }, 700);
  };
  // Restored, but no church came back — offer the QR / invite-link route rather than a dead end.
  //
  // `onboarded` MUST be written here. It used to be set only inside finishRestore, and the "I've lost my 12
  // words" route never calls that — so tapping "Done — take me to my church" reloaded into a device that still
  // looked brand new: the welcome wizard rendered over everything and asked "Have you used TrinityOne before?"
  // seconds after their steward had reconnected them. Answering "I'm new here" walked them through creating the
  // account they already had. The openFollow one-shot was consumed underneath it too, so the scanner they asked
  // for never appeared either. AUDIT-2026-07-26 CRITICAL 2.
  const goFollowChurch = () => {
    try { localStorage.setItem('trinityone.onboarded', 'true'); } catch (e) {}
    try { localStorage.setItem('trinityone.openFollow', '1'); } catch (e) {}
    try { location.reload(); } catch (e) {}
  };
  useIdE(() => { if (open) { setIntro(true); setRMode('choose'); setXfer(null); setXferStage('show'); setXferSeen(null); setStep(0); setName(suggestedName || ''); setAv({ kind: 'symbol', color: '#5E8C6A', symbol: 'olive' }); setWords([]); setAck(false); setCheckIdx([]); setAnswers(['', '', '']); setCheckErr(''); setPinVal(''); setPin2(''); setPinErr(''); setPinBusy(false); } }, [open]);
  // fetch the member's own 12 words when we reach the back-up step. The secure store can answer empty for a
  // moment right after boot, so retry until we get a full phrase rather than getting stuck on "Preparing…".
  // AFTER TWELVE TRIES, SAY SO. Audit 2026-09-02 #14.
  //
  // The secure store can answer empty for a moment after boot, hence the retries. But when they ran out the
  // screen went on saying "Preparing…" for ever WITH THE TICK-BOX AND CONTINUE STILL ENABLED — so a member
  // could confirm they had written down words they had never been shown, and land on a check screen with
  // nothing to check. The real-world cause is SecureStorage deferring on a sleeping screen, which is exactly
  // when someone sets a phone down mid-onboarding.
  useIdE(() => {
    if (step !== 1 || words.length) return;
    setWordsErr('');
    let cancelled = false, tries = 0;
    const grab = () => {
      if (cancelled || !window.TrinityIdentity || !window.TrinityIdentity.exportMnemonic) return;
      window.TrinityIdentity.exportMnemonic().then(m => {
        if (cancelled) return;
        const w = String(m || '').trim().split(/\s+/).filter(Boolean);
        if (w.length >= 12) { setWords(w); setWordsErr(''); }
        else if (tries++ < 12) setTimeout(grab, 300);
        else setWordsErr(1);   // give up loudly rather than sitting on "Preparing…" for ever
      }).catch(() => { if (cancelled) return; if (tries++ < 12) setTimeout(grab, 300); else setWordsErr(1); });
    };
    grab();
    return () => { cancelled = true; };
  }, [step, wordsTry]);   // wordsTry is what makes the "Try again" button below actually retry
  // pick two distinct positions to confirm when we reach the check step
  // Re-draw the three positions EVERY time the check is entered. They used to be drawn once, and step 2 offers
  // "← Show my words again" — so you could read the same three, come back and type them without ever having
  // written anything down. Re-reading now costs you a different three words, which is the point of the check.
  useIdE(() => { if (step === 2 && words.length >= 6) { const n = words.length; const idx = []; let g = 0; while (idx.length < 3 && g++ < 200) { const r = Math.floor(Math.random() * n); if (!idx.includes(r)) idx.push(r); } setCheckIdx(idx.sort((x, y) => x - y)); setAnswers(['', '', '']); setCheckErr(''); } }, [step, words]);
  // ONE STYLE, ONE GAP, for the three welcome choices. They were three copies of the same inline object with
  // their spacing done by per-button `marginBottom` — and the second had none, so "I've used it before" and
  // "Someone set this up for me" sat flush together under a first button that was spaced properly. Owner
  // spotted it 2026-09-04.
  //
  // The cause matters more than the gap: the third button was added later (AUDIT-2026-07-28, the child whose
  // parent set the account up) with the FIRST button's style, and the second's missing margin went unnoticed
  // because it had until then been the last in the list. A per-button margin puts the spacing in the wrong
  // place — it is a property of the GROUP — so the next person to insert one reintroduces exactly this. The
  // gap now lives on the container and the buttons carry no margin at all, which makes that impossible.
  const introChoice = { width: '100%', textAlign: 'left', padding: '15px 17px', borderRadius: 16, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)' };
  const introChoiceTitle = { fontSize: 16, fontWeight: 700, color: 'var(--ink)' };
  const introChoiceSub = { fontSize: 13, fontWeight: 500, color: 'var(--ink-3)', marginTop: 3, lineHeight: 1.45 };
  if (!open) return null;
  // ── Welcome: new person, or someone coming back? Asked BEFORE the create-an-account wizard, because the
  // wrong answer here is expensive: a returning member who is walked into making a new identity ends up as a
  // stranger to their own church, with a second entry on the roster and no way back to the first.
  // WEB ONLY: a browser visitor's way out reads as what it is. The installed app (Capacitor) keeps "Skip setup for now".
  const _justRead = !!onJustRead && !(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  if (intro && !restoring) return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 71, background: 'var(--paper)', display: 'flex', flexDirection: 'column', animation: 'trinityFade .3s ease both' }}>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', alignItems: 'safe center', padding: '32px 22px 18px' }}>
        <div style={{ maxWidth: 440, margin: '0 auto', width: '100%' }}>
          {/* The FIRST thing anyone sees of TrinityOne, so it is the actual mark — the same halo the launcher
              icon shows, so the app they just tapped and the screen that greets them are recognisably one
              thing. It was a generic waving hand, which said nothing and matched nothing. icons/halo.svg
              ships in the APK (sync-web.sh copies icons/) and is same-origin, so the strict CSP is fine with
              it. Requested by the owner, 2026-07-29. */}
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
            <img src="icons/halo.svg" alt="TrinityOne" width="62" height="62" style={{ width: 62, height: 62, display: 'block' }} />
          </div>
          <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 700, margin: '0 0 10px', letterSpacing: '-.4px' }}>Welcome to TrinityOne</h1>
          <p style={{ textAlign: 'center', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 22px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
            Have you used TrinityOne before, on this phone or another one?
          </p>
          {/* Deliberately EQUAL weight. Colouring one of these as the primary action is a nudge, and both wrong
              answers cost something: a returning member who misses this ends up as a stranger to their own
              church with a duplicate entry on the roster, while at a church rollout almost everyone is new.
              So ask plainly and say what each choice leads to, rather than steering. */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) ? <button onClick={() => { setRestoring(true); setRErr(''); startBrowserLink(); }} style={introChoice}>
            <div style={introChoiceTitle}>Sign in with my phone</div>
            <div style={introChoiceSub}>Scan a code with your phone — one scan, nothing to type</div>
          </button> : null}
          <button onClick={() => setIntro(false)} style={introChoice}>
            <div style={introChoiceTitle}>I’m new here</div>
            <div style={introChoiceSub}>Set up an account and follow your church</div>
          </button>
          <button onClick={() => { setRestoring(true); setRErr(''); }} style={introChoice}>
            <div style={introChoiceTitle}>I’ve used it before</div>
            <div style={introChoiceSub}>Bring my account back — new phone, or reinstalled</div>
          </button>
          {/* TOP-LEVEL, not tucked under "I've used it before". A child whose parent made their account has
              never used TrinityOne — asking them to claim they have is how a parent picks "I'm new here" and
              creates a SECOND account, leaving the real one (with its church and guardian link) orphaned on
              the parent's phone. The same wording fails a member the church re-seated onto a new key.
              Raised 2026-07-28: "they might not have used it before". AUDIT-2026-07-28. */}
          <button onClick={() => { setRestoring(true); setRErr(''); setRMode('scan'); }} style={introChoice}>
            <div style={introChoiceTitle}>Someone set this up for me</div>
            <div style={introChoiceSub}>A parent or leader — scan the code they’re showing you</div>
          </button>
          </div>
        </div>
      </div>
      <div style={{ flexShrink: 0, padding: '10px 22px 26px', background: 'var(--paper)' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <button data-welcome-skip="1" onClick={_justRead ? onJustRead : onSkip} style={{ width: '100%', padding: _justRead ? '12px 12px 2px' : 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontWeight: 600, fontSize: 13.5, fontFamily: 'var(--font-ui)' }}>{_justRead ? 'Just read the Bible' : 'Skip setup for now'}</button>
          {_justRead ? <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.4, fontFamily: 'var(--font-ui)' }}>No sign-up needed. You can set up later.</div> : null}
        </div>
      </div>
    </div>
  );
  // TERMINAL STATE, CHECKED FIRST. "Your account is back, we couldn't find your church" is the end of
  // EVERY route in here — typed words, a phone-to-phone transfer, a relay-name lookup — so it is tested
  // ahead of the route branches rather than after them. It used to sit below `xfer`, which still matched
  // because finishRestore never left transfer mode, so the transfer route could never reach this screen
  // and dead-ended on "Bringing your account across…" instead. AUDIT-2026-07-26 CRITICAL 1.
  // Account back, church not found. A real and recoverable outcome — a church on its OWN relay is invisible to
  // a fresh install — so name what happened and give the action that always works, rather than a silent empty app.
  if (restoring && rNoChurch) return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 71, background: 'var(--paper)', display: 'flex', flexDirection: 'column', animation: 'trinityFade .3s ease both' }}>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '64px 22px 18px' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}><div style={{ width: 62, height: 62, borderRadius: 18, background: 'color-mix(in oklab, var(--sage) 15%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--sage)' }}><Icon name="check" size={28} /></div></div>
          <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 25, fontWeight: 700, margin: '0 0 10px', letterSpacing: '-.4px' }}>
            {typeof rNoChurch === 'string' ? 'Welcome back, ' + rNoChurch : 'Your account is back'}
          </h1>
          <p style={{ textAlign: 'center', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 18px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
            Your account is restored — but we couldn’t find your church from here. That’s normal if your church
            runs its own relay: this phone has no way to know it exists yet.
          </p>
          <p style={{ textAlign: 'center', fontSize: 14.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 18px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
            You only need to do this once — your church will recognise you straight away, because you’re the
            same person you were before.
          </p>
          {/* The name route, offered HERE because this is the moment it matters: no old phone, nobody nearby
              with a QR code. If the church told its members a name, this alone brings them all the way back. */}
          <div style={{ border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)', padding: '13px 15px' }}>
            <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--ink)', marginBottom: 6 }}>Know your church’s name?</div>
            <div style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.45, marginBottom: 9 }}>If your church gave you a name for their relay, type it here.</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input value={cname} onChange={e => { setCname(e.target.value); setRErr(''); }} onKeyDown={e => { if (e.key === 'Enter') tryChurchName(); }}
                autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="e.g. my-church"
                style={{ flex: 1, minWidth: 0, boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--paper)', padding: '10px 12px', fontSize: 15, fontFamily: 'var(--font-ui)', fontWeight: 600, color: 'var(--ink)', outline: 'none' }} />
              <button onClick={tryChurchName} disabled={!cname.trim() || !!rBusy} style={{ padding: '10px 16px', borderRadius: 12, border: 'none', cursor: (!cname.trim() || rBusy) ? 'not-allowed' : 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 14.5, fontWeight: 700, opacity: (!cname.trim() || rBusy) ? .5 : 1 }}>Find</button>
            </div>
            {rErr ? <div style={{ fontSize: 13, color: 'var(--clay-ink)', fontWeight: 700, marginTop: 9, lineHeight: 1.45 }}>{rErr}</div> : null}
            {rBusy ? <BusyLine text={rBusy} /> : null}
          </div>
        </div>
      </div>
      <div style={{ flexShrink: 0, padding: '10px 22px 26px', borderTop: '1px solid var(--line)', background: 'var(--paper)' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <button onClick={goFollowChurch} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Icon name="qr" size={18} color="var(--on-clay)" /> Scan my church’s code
          </button>
          <button onClick={() => { try { location.reload(); } catch (e) {} }} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink-3)', marginTop: 4 }}>I’ll do this later</button>
        </div>
      </div>
    </div>
  );
  // ── Coming back: which route? Typing 12 words is the fallback, not the default — most phone changes happen
  // with the old phone still in hand, and a transfer needs nothing written down.
  if (restoring && rMode === 'choose') return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 71, background: 'var(--paper)', display: 'flex', flexDirection: 'column', animation: 'trinityFade .3s ease both' }}>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', alignItems: 'center', padding: '32px 22px 18px' }}>
        <div style={{ maxWidth: 440, margin: '0 auto', width: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}><div style={{ width: 62, height: 62, borderRadius: 18, background: 'color-mix(in oklab, var(--sage) 15%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--sage)' }}><Icon name="key" size={28} /></div></div>
          <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 25, fontWeight: 700, margin: '0 0 10px', letterSpacing: '-.4px' }}>Bring your account back</h1>
          <p style={{ textAlign: 'center', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 22px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
            However you do this, you come back as the same person — your church will know you.
          </p>
          {/* ORDERED BY THE SITUATION PEOPLE ARE ACTUALLY IN. This list used to lead with "I still have my old
              phone", which is no use in the common case — lost, stolen, broken, wiped. The file comes first
              because it is the only route that brings back what they wrote, and the words second because they
              are the one most members will have. UX audit 2026-08-16. */}
          <button onClick={() => { setRErr(''); setRMode('file'); }} style={{ width: '100%', textAlign: 'left', padding: '15px 17px', borderRadius: 16, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', marginBottom: 10, fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>I have my backup file</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-3)', marginTop: 3, lineHeight: 1.45 }}>Brings back everything — your account, your church and your notes</div>
          </button>
          <button onClick={startBrowserLink} style={{ width: '100%', textAlign: 'left', padding: '15px 17px', borderRadius: 16, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', marginBottom: 10, fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>Sign in with my phone</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-3)', marginTop: 3, lineHeight: 1.45 }}>Scan a code with your phone — one scan, nothing to type</div>
          </button>
          <button onClick={() => setRMode('words')} style={{ width: '100%', textAlign: 'left', padding: '15px 17px', borderRadius: 16, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', marginBottom: 10, fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>I have my 12 words</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-3)', marginTop: 3, lineHeight: 1.45 }}>Brings back your account and your church — and your notes</div>
          </button>
          <button onClick={startTransfer} style={{ width: '100%', textAlign: 'left', padding: '15px 17px', borderRadius: 16, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', marginBottom: 10, fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>I still have my old phone</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-3)', marginTop: 3, lineHeight: 1.45 }}>Move it across by scanning — nothing to type</div>
          </button>
          <button onClick={() => { setRErr(''); setRMode('scan'); }} style={{ width: '100%', textAlign: 'left', padding: '15px 17px', borderRadius: 16, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', marginBottom: 10, fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>Someone set this up for me</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-3)', marginTop: 3, lineHeight: 1.45 }}>Scan the code they’re showing you — nothing to type</div>
          </button>
          {/* The common case, and the one that used to be a dead end: no old phone, no words written down.
              A church can vouch for its own — so this is a real way back, not an apology. */}
          <button onClick={() => setRMode('lost')} style={{ width: '100%', textAlign: 'left', padding: '15px 17px', borderRadius: 16, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>I’ve lost my 12 words</div>
            <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-3)', marginTop: 3, lineHeight: 1.45 }}>Ask your church to put you back — they know you</div>
          </button>
          {rErr ? <div style={{ fontSize: 13, color: 'var(--clay-ink)', fontWeight: 700, marginTop: 12, textAlign: 'center' }}>{rErr}</div> : null}
        </div>
      </div>
      <div style={{ flexShrink: 0, padding: '10px 22px 26px', background: 'var(--paper)' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <button onClick={leaveRestore} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink-3)' }}>{initialRestore ? 'Back to settings' : 'Back'}</button>
        </div>
      </div>
    </div>
  );
  // ── Lost the words entirely. Nothing can bring the old key back — so instead the church vouches that this
  // NEW key is the same person, and moves their name and place onto it. Be plain about the limits: pretending
  // old private messages will reappear would be a lie the member discovers later, at a bad moment.
  // The scanner. Reuses QRScanner (camera + a manual-paste fallback for a phone with no camera, or a code
  // that will not focus), and hands whatever it reads to doScanSignIn, which refuses anything it does not
  // recognise rather than guessing.
  // ── Restore from the backup file. Two steps, and the ORDER is the point: recognise the file before asking
  // for anything, so a wrong file costs nothing; then take the password in an ordinary masked field, on this
  // screen, with the error beside it. The old path used window.prompt — a system dialog showing the password
  // in clear, asked before the file had even been read — and reported failures as a toast that vanished.
  if (restoring && rMode === 'file') return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 71, background: 'var(--paper)', display: 'flex', flexDirection: 'column', animation: 'trinityFade .3s ease both' }}>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '48px 22px 18px' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}><div style={{ width: 62, height: 62, borderRadius: 18, background: 'color-mix(in oklab, var(--sage) 15%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--sage)' }}><Icon name="download" size={28} /></div></div>
          <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, margin: '0 0 8px', letterSpacing: '-.4px' }}>Restore from your backup</h1>
          <p style={{ textAlign: 'center', fontSize: 14.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 20px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
            This brings back everything — your account, your church, and your notes, journal and reading plans.
          </p>

          <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: 'var(--ink-3)', margin: '0 0 7px' }}>1 · Choose your file</div>
          <label style={{ display: 'block', width: '100%', boxSizing: 'border-box', padding: '13px 15px', borderRadius: 14, border: '1px dashed var(--line)', background: 'var(--surface)', cursor: 'pointer', textAlign: 'center', fontFamily: 'var(--font-ui)', fontSize: 14.5, fontWeight: 700, color: rFile ? 'var(--sage)' : 'var(--clay-ink)' }}>
            <input type="file" accept="application/json,.json" onChange={e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; pickBackupFile(f); }} style={{ display: 'none' }} />
            {rFile ? '✓ ' + rFile.name : 'Choose your backup file'}
          </label>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5, margin: '7px 2px 0' }}>
            It is named something like <b>trinityone-backup-2026-08-16.json</b>, wherever you saved it — your phone, a memory stick, or a cloud drive.
          </div>

          {rFile ? (
            <React.Fragment>
              <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', color: 'var(--ink-3)', margin: '20px 0 7px' }}>2 · Your file password</div>
              <div style={{ position: 'relative' }}>
                <input type={rShowPass ? 'text' : 'password'} value={rFilePass} aria-label="Your backup file password" autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  onChange={e => { setRFilePass(e.target.value); setRErr(''); }}
                  onKeyDown={e => { if (e.key === 'Enter' && rFilePass) doRestoreFile(); }}
                  placeholder="the password you chose for this backup"
                  style={{ width: '100%', boxSizing: 'border-box', height: 50, border: '1px solid var(--line)', borderRadius: 14, background: 'var(--surface)', padding: '0 74px 0 15px', fontSize: 15.5, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none' }} />
                <button onClick={() => setRShowPass(v => !v)} style={{ position: 'absolute', right: 6, top: 6, height: 38, padding: '0 12px', borderRadius: 11, border: 'none', background: 'var(--surface-2)', color: 'var(--ink-2)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: 700 }}>{rShowPass ? 'Hide' : 'Show'}</button>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5, margin: '7px 2px 0' }}>
                {/* DESCRIBE WHAT THEY ACTUALLY HAVE. This said "the four words you wrote down", which is the
                    passphrase the audit proposed GENERATING — a screen that has not been built. Anyone who
                    typed their own passphrase reads an instruction describing a different secret, at the exact
                    moment they are least able to tell "wrong password" from "wrong file". A simulated member
                    hit this and it only matched because her password happened to be four words. */}
                Whatever you chose when you made this backup. If you wrote down several words, type them with
                spaces between.
              </div>
            </React.Fragment>
          ) : null}

          {/* ERRORS STAY PUT, beside the thing that can be fixed. A toast on this screen is a member left
              guessing whether it was the file or the password. */}
          {/* The one destructive case, asked IN THE APP. Only reached when this phone holds an account that has
              actually been used and is a different one — a phone nobody has set up yet never sees this. */}
          {rPending ? (
            <div style={{ marginTop: 16, padding: '13px 15px', borderRadius: 14, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 34%, transparent)' }}>
              <div style={{ fontWeight: 800, fontSize: 14.5, color: 'var(--ink)', marginBottom: 5 }}>There is already an account on this phone</div>
              <div style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)' }}>
                Restoring this backup replaces it. The account that is on here now can only come back if you have <b>its</b> 12 words written down.
              </div>
            </div>
          ) : null}
          {rErr ? <div style={{ fontSize: 13.5, color: 'var(--clay-ink)', fontWeight: 700, lineHeight: 1.5, marginTop: 14, padding: '11px 13px', borderRadius: 12, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 32%, transparent)' }}>{rErr}</div> : null}
          {rBusy ? <BusyLine text={rBusy} center /> : null}
        </div>
      </div>
      <div style={{ flexShrink: 0, padding: '10px 22px 26px', borderTop: '1px solid var(--line)', background: 'var(--paper)' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          {/* Pass the consent as an ARGUMENT, not through state. `setTimeout(doRestoreFile, 0)` queued THIS
              render's closure, in which rReplaceOk was still false — so the warning simply reappeared and the
              member had to press "Replace it and restore" twice, the first press looking like a dead button
              on the most consequential screen in the product. */}
          <button onClick={() => { if (rPending) { setRReplaceOk(true); setRPending(null); doRestoreFile(true); } else doRestoreFile(); }}
            disabled={!rFile || !rFilePass.trim() || !!rBusy}
            style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: (!rFile || !rFilePass.trim() || rBusy) ? 'not-allowed' : 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 700, opacity: (!rFile || !rFilePass.trim() || rBusy) ? .5 : 1 }}>
            {rBusy || (rPending ? 'Replace it and restore' : 'Bring everything back')}</button>
          <button onClick={() => { setRErr(''); setRBusy(''); setRFile(null); setRFilePass(''); setRPending(null); setRReplaceOk(false); setRMode('choose'); }} disabled={!!rBusy}
            style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink-3)', marginTop: 4 }}>Back</button>
        </div>
      </div>
    </div>
  );
  if (restoring && rMode === 'scan') return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 71, background: 'var(--paper)', display: 'flex', flexDirection: 'column' }}>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '48px 22px 18px' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, margin: '0 0 8px' }}>Scan their code</h1>
          <p style={{ textAlign: 'center', fontSize: 14.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 16px', maxWidth: 340 }}>
            On the other phone, open the code they were shown when they set this up. Point this camera at it.
          </p>
          {rErr ? <div style={{ fontSize: 13.5, color: 'var(--clay-ink)', fontWeight: 600, textAlign: 'center', margin: '0 0 12px' }}>{rErr}</div> : null}
          {rBusy ? <BusyLine text={rBusy} center />
            : <QRScanner key={scanNonce} onResult={doScanSignIn} onCancel={() => { setRErr(''); setRMode('choose'); }}
                prompt="Point at the code on the other phone"
                onManual={doScanSignIn} manualPrompt="Or paste the link they sent you" />}
          <button onClick={() => { setRErr(''); setRBusy(''); setRMode('choose'); }} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink-3)', marginTop: 4 }}>Back</button>
        </div>
      </div>
    </div>
  );

  if (restoring && rMode === 'lost') return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 71, background: 'var(--paper)', display: 'flex', flexDirection: 'column', animation: 'trinityFade .3s ease both' }}>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '48px 22px 18px' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, margin: '0 0 8px', letterSpacing: '-.4px' }}>Ask your church</h1>
          <p style={{ textAlign: 'center', fontSize: 14.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 16px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
            Show this to a steward. They’ll put you back in your place on this phone, under your own name.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
            <div style={{ width: 230, height: 230, background: '#fff', borderRadius: 18, padding: 12, boxShadow: 'var(--shadow)', boxSizing: 'border-box' }}
              dangerouslySetInnerHTML={{ __html: (window.TrinityIdentity && window.TrinityIdentity.qrSVG && myNpub) ? window.TrinityIdentity.qrSVG('trinityone-reseat:' + myNpub) : '' }} />
          </div>
          <div style={{ fontFamily: 'var(--mono)', fontSize: 11, lineHeight: 1.5, color: 'var(--ink-3)', wordBreak: 'break-all', textAlign: 'center', margin: '0 0 6px' }}>{myNpub}</div>
          <button onClick={() => { try { if (navigator.clipboard) navigator.clipboard.writeText('trinityone-reseat:' + myNpub); } catch (e) {} setRBusy('Copied — send it to your steward'); setTimeout(() => setRBusy(''), 2500); }}
            style={{ width: '100%', padding: 11, borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink)', marginBottom: 6 }}>Copy it instead</button>
          <button onClick={async () => { const reseatCode = 'trinityone-reseat:' + myNpub; const who = name ? name.trim() : ''; const where = cname ? cname.trim() : ''; const label = (who || where) ? (who || 'A member') + (where ? ' from ' + where : '') : ''; const shareTitle = label ? 'Reconnect ' + who + ' — TrinityOne' : 'TrinityOne reconnect code'; const shareText = (label ? label + ' needs to reconnect to TrinityOne.\n\n' : '') + 'Reseat code:\n' + reseatCode; const Cap = window.Capacitor, P = Cap && Cap.Plugins; try { if (P && P.Share && Cap.isNativePlatform && Cap.isNativePlatform()) { await P.Share.share({ title: shareTitle, text: shareText }); return; } if (navigator.share) { await navigator.share({ title: shareTitle, text: shareText }); return; } } catch (e) { if (e && e.name === 'AbortError') return; } try { if (navigator.clipboard) await navigator.clipboard.writeText(shareText); } catch (e) {} setRBusy('Copied — send it to your steward'); setTimeout(() => setRBusy(''), 2500); }}
            style={{ width: '100%', padding: 11, borderRadius: 13, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, marginBottom: 6 }}>Send to a steward</button>
          {rBusy ? <BusyLine text={rBusy} center /> : null}
          <div style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--ink-3)', border: '1px solid var(--line)', borderRadius: 14, padding: '12px 14px', background: 'var(--surface)', marginTop: 8 }}>
            {/* Say exactly what comes back and no more. "your groups" used to be printed flat, and it was not
                true of invite-only groups: those carry a list of keys on the group itself, and a re-seat does
                not rewrite it — so a member was promised their small group and arrived without it, finding out
                days later. The steward is told the same thing at the same moment, on their side of this.
                AUDIT-2026-07-26 CRITICAL 3. */}
            <b style={{ color: 'var(--ink-2)' }}>What comes back:</b> your name, your church, and your church's
            usual groups.<br />
            <b style={{ color: 'var(--ink-2)' }}>What needs a hand:</b> any invite-only group — ask your steward
            to add you back to those.<br />
            <b style={{ color: 'var(--ink-2)' }}>What doesn't:</b> your old private messages and anything sealed to you. Those were locked with the key you lost, and nobody — not your church, not us — can open them. That is why they were private.
          </div>
        </div>
      </div>
      <div style={{ flexShrink: 0, padding: '10px 22px 26px', borderTop: '1px solid var(--line)', background: 'var(--paper)' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <button onClick={goFollowChurch} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 700 }}>Done — take me to my church</button>
          <button onClick={() => { setRErr(''); setRBusy(''); setRMode('choose'); }} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink-3)', marginTop: 4 }}>Back</button>
        </div>
      </div>
    </div>
  );
  // ── Browser sign-in. THIS screen shows a throwaway public key + relay as a QR; the member's phone (You → My
  // devices → Connect another device) seals the account's words to it. The secret is never on screen, so the QR is
  // safe to show in a room. The check code appears only once the sealed hand-off has actually arrived.
  if (restoring && rMode === 'phonescan') return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 71, background: 'var(--paper)', display: 'flex', flexDirection: 'column', animation: 'trinityFade .3s ease both' }}>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '48px 22px 18px', display: 'flex', alignItems: 'center' }}>
        <div style={{ maxWidth: 440, margin: '0 auto', width: '100%' }}>
          <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, margin: '0 0 8px', letterSpacing: '-.4px' }}>
            {bStage === 'check' ? 'One last check' : 'Sign in with your phone'}
          </h1>
          {bStage === 'check' ? (<React.Fragment>
            <p style={{ textAlign: 'center', fontSize: 14.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 14px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
              Your phone is showing a check code. Does it match this one?
            </p>
            <div style={{ textAlign: 'center', border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)', padding: '16px 14px', marginBottom: 12 }}>
              <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 700, letterSpacing: '.5px' }}>CHECK CODE</div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 27, fontWeight: 700, letterSpacing: '3px', color: 'var(--ink)', margin: '4px 0 2px' }}>{(bSeen || {}).sas || ''}</div>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--ink-3)', border: '1px solid var(--line)', borderRadius: 14, padding: '12px 14px', background: 'var(--surface)' }}>
              If the two codes are different, tap <b>They’re different</b>. Nothing has been signed in yet, and it means the code was read by another phone — not yours.
            </div>
          </React.Fragment>) : bStage === 'busy' ? (
            <div role="status" aria-live="polite" style={{ textAlign: 'center', margin: '28px 0' }}>
              <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" style={{ display: 'block', margin: '0 auto 14px' }}>
                <circle cx="20" cy="20" r="16" fill="none" stroke="var(--line)" strokeWidth="4" />
                <path d="M20 4 a16 16 0 0 1 16 16" fill="none" stroke="var(--clay)" strokeWidth="4" strokeLinecap="round">
                  <animateTransform attributeName="transform" type="rotate" from="0 20 20" to="360 20 20" dur="0.9s" repeatCount="indefinite" />
                </path>
              </svg>
              <p style={{ fontSize: 16, color: 'var(--ink-2)', fontWeight: 700, margin: 0 }}>{rBusy || 'Signing you in…'}</p>
              <p style={{ fontSize: 13, color: 'var(--ink-3)', margin: '6px 0 0' }}>This can take a few seconds.</p>
            </div>
          ) : (<React.Fragment>
            <p style={{ textAlign: 'center', fontSize: 14.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 16px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
              On your phone, tap <b>your picture</b> at the bottom of the screen, then <b>Connect another device</b>. Point it at this code.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
              <div style={{ width: 240, height: 240, background: '#fff', borderRadius: 18, padding: 12, boxShadow: 'var(--shadow)', boxSizing: 'border-box' }}
                dangerouslySetInnerHTML={{ __html: (bLink && window.TrinityIdentity.qrSVG) ? window.TrinityIdentity.qrSVG(bLink.qr) : '' }} />
            </div>
            {bStage === 'failed' ? <button onClick={startBrowserLink} style={{ width: '100%', padding: 11, borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink)' }}>Try again</button> : null}
          </React.Fragment>)}
          {rErr ? <div style={{ fontSize: 13, color: 'var(--clay-ink)', fontWeight: 700, marginTop: 10, textAlign: 'center' }}>{rErr}</div> : null}
          {rBusy ? <BusyLine text={rBusy} center /> : null}
        </div>
      </div>
      <div style={{ flexShrink: 0, padding: '10px 22px 26px', borderTop: '1px solid var(--line)', background: 'var(--paper)' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          {bStage === 'check' ? (<React.Fragment>
            <button onClick={confirmBrowserLink} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 700 }}>They match — sign me in</button>
            <button onClick={rejectBrowserLink} style={{ width: '100%', padding: 13, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 15, fontWeight: 700, color: 'var(--ink)', marginTop: 8 }}>They’re different — stop</button>
          </React.Fragment>) : null}
          <button onClick={() => leaveBrowserLink('choose')} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink-3)', marginTop: 4 }}>Back</button>
        </div>
      </div>
    </div>
  );
  // ── Phone to phone. THIS phone shows a throwaway public key; the old phone encrypts the words to it. The
  // secret is never on screen, so the QR codes are safe to hold up in a room full of people.
  if (restoring && rMode === 'xfer') return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 71, background: 'var(--paper)', display: 'flex', flexDirection: 'column', animation: 'trinityFade .3s ease both' }}>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '48px 22px 18px' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700, margin: '0 0 8px', letterSpacing: '-.4px' }}>
            {xferStage === 'check' ? 'One last check' : xferStage === 'scan' ? 'Now scan your old phone' : 'Show this to your old phone'}
          </h1>
          {xferStage === 'show' ? (<React.Fragment>
            {/* The path here has to be exactly right — it is the instruction the NEW phone gives for the OLD
                one, so if it names a screen that doesn't exist the transfer never starts. There is no
                "Settings" in the member app (AUDIT-2026-07-26 #9); it is the You sheet, reached from the
                picture in the bottom bar. */}
            <p style={{ textAlign: 'center', fontSize: 14.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 16px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
              On your old phone, tap <b>your picture</b> at the bottom of the screen, then <b>Use on another phone</b>. Point it at this code.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
              <div style={{ width: 240, height: 240, background: '#fff', borderRadius: 18, padding: 12, boxShadow: 'var(--shadow)', boxSizing: 'border-box' }}
                dangerouslySetInnerHTML={{ __html: (xfer && window.TrinityIdentity.qrSVG) ? window.TrinityIdentity.qrSVG(xfer.qr) : '' }} />
            </div>
            {/* No check code here. There is nothing to check yet: nothing has been exchanged, so any code shown
                at this point could only be a function of what is already on screen — which is what made the old
                one forgeable (AUDIT-2026-07-26 S5). The check comes after both phones have swapped codes. */}
            <button onClick={() => { try { if (navigator.clipboard && xfer) navigator.clipboard.writeText(xfer.qr); } catch (e) {} setRBusy('Copied — paste it into your old phone'); setTimeout(() => setRBusy(''), 2500); }}
              disabled={!xfer}
              style={{ width: '100%', padding: 11, borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', cursor: xfer ? 'pointer' : 'not-allowed', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink)', opacity: xfer ? 1 : .5 }}>Can’t scan? Copy the code instead</button>
          </React.Fragment>) : xferStage === 'scan' ? (<React.Fragment>
            <p style={{ textAlign: 'center', fontSize: 14.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 16px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
              Your old phone is now showing a second code. Point this phone at it.
            </p>
            <QRScanner onResult={onTransferScan} onCancel={() => setXferStage('show')} prompt="Point at your old phone’s code"
              onManual={onTransferScan} manualPrompt="Paste the code from your old phone" />
          </React.Fragment>) : xferStage === 'check' ? (<React.Fragment>
            {/* THE moment of the whole flow. Both phones can now show a code derived from everything that
                actually passed between them, so a matching pair means the account came from the phone in the
                member's other hand and nowhere else. Nothing is adopted until they say so. */}
            <p style={{ textAlign: 'center', fontSize: 14.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 14px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
              Your old phone is showing a check code. Does it match this one?
            </p>
            <div style={{ textAlign: 'center', border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)', padding: '16px 14px', marginBottom: 12 }}>
              <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 700, letterSpacing: '.5px' }}>CHECK CODE</div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 27, fontWeight: 700, letterSpacing: '3px', color: 'var(--ink)', margin: '4px 0 2px' }}>{(xferSeen || {}).sas || ''}</div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--ink-2)', wordBreak: 'break-all', marginTop: 8 }}>{((xferSeen || {}).npub || '').slice(0, 20)}…</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>the account you’re about to become</div>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--ink-3)', border: '1px solid var(--line)', borderRadius: 14, padding: '12px 14px', background: 'var(--surface)' }}>
              If the two codes are different, tap <b>They’re different</b>. Nothing has been moved yet, and it
              means the code you scanned came from another phone — not yours.
            </div>
          </React.Fragment>) : (
            <BusyLine text="Bringing your account across…" center />
          )}
          {rErr ? <div style={{ fontSize: 13, color: 'var(--clay-ink)', fontWeight: 700, marginTop: 10, textAlign: 'center' }}>{rErr}</div> : null}
          {rBusy ? <BusyLine text={rBusy} center /> : null}
        </div>
      </div>
      <div style={{ flexShrink: 0, padding: '10px 22px 26px', borderTop: '1px solid var(--line)', background: 'var(--paper)' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          {xferStage === 'show' ? (
            <button onClick={() => { setRErr(''); setXferStage('scan'); }} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 700 }}>My old phone has scanned it</button>
          ) : xferStage === 'check' ? (<React.Fragment>
            <button onClick={confirmTransfer} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 700 }}>They match — bring my account across</button>
            <button onClick={rejectTransfer} style={{ width: '100%', padding: 13, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 15, fontWeight: 700, color: 'var(--ink)', marginTop: 8 }}>They’re different — stop</button>
          </React.Fragment>) : null}
          {/* Never disabled. This was the ONLY control on the screen and it was greyed out for the whole of
              `busy` — so any stall in there (a slow relay, a hung secure store) was a permanent trap with no
              text on screen to explain it. Leaving mid-transfer costs nothing: the throwaway key is dropped and
              the member can start again. AUDIT-2026-07-26 CRITICAL 1. */}
          <button onClick={() => leaveTransfer('choose')} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink-3)', marginTop: 4 }}>{xferStage === 'busy' ? 'Cancel' : 'Back'}</button>
        </div>
      </div>
    </div>
  );
  // The restore pane replaces the whole wizard while it is open: a member restoring an existing account should
  // not also be walked through creating one. Mirrors the console's welcome-screen restore.
  if (restoring) return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 71, background: 'var(--paper)', display: 'flex', flexDirection: 'column', animation: 'trinityFade .3s ease both' }}>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '64px 22px 18px' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}><div style={{ width: 62, height: 62, borderRadius: 18, background: 'color-mix(in oklab, var(--sage) 15%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--sage)' }}><Icon name="key" size={28} /></div></div>
          <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 25, fontWeight: 700, margin: '0 0 10px', letterSpacing: '-.4px' }}>Restore your account</h1>
          <p style={{ textAlign: 'center', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 18px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>
            Type the 12 words you wrote down. They bring back the same account, so your church knows you’re you.
          </p>
          <textarea value={rPhrase} onChange={e => { setRPhrase(e.target.value); setRErr(''); setRWordsWarn(null); }} rows={4} autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder="word one  word two  word three …"
            style={{ width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 14, background: 'var(--surface)', padding: '13px 15px', fontSize: 14.5, fontFamily: 'var(--mono)', color: 'var(--ink)', outline: 'none', resize: 'vertical', lineHeight: 1.7 }} />
          {rErr ? <div style={{ fontSize: 13, color: 'var(--clay-ink)', fontWeight: 700, marginTop: 10 }}>{rErr}</div> : null}
          {rBusy ? <BusyLine text={rBusy} /> : null}
          {/* The words typed are a DIFFERENT account from the one on this phone, which has been used. Said in the
              app (never window.confirm), with the words still in the box above. */}
          {rWordsWarn !== null ? (
            <div style={{ marginTop: 14, padding: '13px 15px', borderRadius: 14, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 34%, transparent)' }}>
              <div style={{ fontWeight: 800, fontSize: 14.5, color: 'var(--ink)', marginBottom: 5 }}>{rWordsWarn ? 'You already have an account with ' + rWordsWarn : 'You already have an account on this phone'}</div>
              <div style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)' }}>
                These words are for a <b>different</b> account. Restoring them replaces the one on here, which can only come back if you have <b>its</b> 12 words written down. If a word might be wrong, check them again first.
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <div style={{ flexShrink: 0, padding: '10px 22px 26px', borderTop: '1px solid var(--line)', background: 'var(--paper)' }}>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
          <button onClick={() => doRestore(rWordsWarn !== null)} disabled={!!rBusy || !rPhrase.trim()} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: (rBusy || !rPhrase.trim()) ? 'not-allowed' : 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontSize: 16, fontWeight: 700, opacity: (rBusy || !rPhrase.trim()) ? .5 : 1 }}>{rBusy || (rWordsWarn !== null ? 'Replace it and restore' : 'Restore my account')}</button>
          {rWordsWarn !== null ? <button onClick={() => setRWordsWarn(null)} disabled={!!rBusy} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink-2)', marginTop: 4 }}>Keep my account</button> : null}
          <button onClick={() => { setRPhrase(''); setRErr(''); setRBusy(''); setRWordsWarn(null); setRMode('choose'); }} disabled={!!rBusy} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--ink-3)', marginTop: 4 }}>Back</button>
        </div>
      </div>
    </div>
  );
  const finish = () => onSave({ name: name.trim(), avatar: av });
  const canConfirm = checkIdx.length === 3 && checkIdx.every((_, i) => (answers[i] || '').trim());
  // Record that this member really did back up their recovery phrase. Nothing wrote this flag, so the Today
  // nudge ("Secure your account — set up recovery so you never lose access") kept firing at exactly the people
  // who HAD written the words down and passed the check — training them to dismiss the one warning that
  // matters, so it can no longer reach the people who skipped. Only set on the confirmed path: skipping past
  // the check must still nag. (Same key + shape as RecoverySheet.markSaved, which is the other writer.)
  const markBackedUp = () => { try { const np = window.TrinityIdentity && window.TrinityIdentity.current && window.TrinityIdentity.current.npub; if (np) localStorage.setItem('trinityone.backedup.' + np, '1'); } catch (e) {} };
  const confirmWords = () => { const ok = checkIdx.length === 3 && checkIdx.every((idx, i) => (answers[i] || '').trim().toLowerCase() === (words[idx] || '').toLowerCase()); if (ok) { markBackedUp(); setStep(3); } else setCheckErr('That’s not quite right — check your written copy and try again.'); };
  const savePin = async () => {
    // ONE RULE, from the engine: 6+ on a phone (the blob is in the hardware store), stricter on web where
    // it sits in localStorage. This screen used to require only 6 while the settings sheet refused
    // all-numeric under 8 — two doors, two rules, and this is the door most members come through.
    const ruleErr = (window.TrinityIdentity && window.TrinityIdentity.pinRuleError) ? window.TrinityIdentity.pinRuleError(pin) : (pin.length < 6 ? 'Use at least 6 characters.' : '');
    if (ruleErr) { setPinErr(ruleErr); return; }
    if (pin !== pin2) { setPinErr('The two PINs don’t match.'); return; }
    setPinBusy(true); setPinErr('');
    try {
      const ID = window.TrinityIdentity;
      const ok = ID && ID.setPin ? await ID.setPin(pin) : false;
      if (ok) finish();
      else setPinErr('Couldn’t set the PIN right now — you can add one later in Settings.');
    } catch (e) { setPinErr('Couldn’t set the PIN — you can add one later in Settings.'); }
    setPinBusy(false);
  };

  return (
    <div {...DLG} style={{ position: 'absolute', inset: 0, zIndex: 70, background: 'var(--paper)', display: 'flex', flexDirection: 'column',
      animation: 'trinityFade .4s ease both' }}>
      {/* header + fields scroll together so the keyboard never traps the input; footer stays pinned */}
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      {step === 0 ? (<React.Fragment>
      {/* warm header */}
      <div style={{ paddingTop: 64, paddingBottom: 22, textAlign: 'center', position: 'relative', overflow: 'hidden',
        background: 'radial-gradient(120% 80% at 50% -20%, var(--gold-tint), transparent 55%)' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
          <UserAvatar av={av} name={name} size={84} />
        </div>
        <div style={{ maxWidth: 440, margin: '0 auto' }}>
        <h1 style={{ margin: '0 14px', fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 700, letterSpacing: '-.5px', lineHeight: 1.1 }}>
          What should your<br/>church call you?</h1>
        <p style={{ margin: '10px 26px 0', fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.5, color: 'var(--ink-2)', textWrap: 'pretty' }}>
          A name helps your church family recognise you and makes the chat feel like community. No email, no phone — you can stay private if you’d rather.</p>
        </div>
      </div>

      <div style={{ padding: '6px 22px 12px', maxWidth: 480, margin: '0 auto', width: '100%', boxSizing: 'border-box' }}>
        {/* name field */}
        <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '8px 0 8px' }}>DISPLAY NAME</label>
        <input value={name} onChange={e => setName(e.target.value.slice(0, 24))} autoFocus placeholder="e.g. Maria"
          onFocus={e => { const t = e.target; setTimeout(() => { try { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch {} }, 350); }} style={{
          width: '100%', height: 54, border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)',
          padding: '0 18px', fontSize: 18, fontFamily: 'var(--font-ui)', fontWeight: 600, color: 'var(--ink)', outline: 'none',
          boxShadow: 'var(--shadow)',
        }} />

        {/* avatar */}
        <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '22px 0 12px' }}>CHOOSE YOUR MARK</label>
        <AvatarPicker value={av} name={name} onChange={setAv} />
      </div>
      </React.Fragment>) : step === 1 ? (<React.Fragment>
      {/* STEP 1 — back up the 12 words */}
      <div style={{ padding: '60px 22px 12px', maxWidth: 480, margin: '0 auto', width: '100%', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}><div style={{ width: 62, height: 62, borderRadius: 18, background: 'color-mix(in oklab, var(--sage) 15%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--sage)' }}><Icon name="key" size={28} /></div></div>
        <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 25, fontWeight: 700, margin: '0 0 10px', letterSpacing: '-.4px' }}>Back up your 12 words</h1>
        <p style={{ textAlign: 'center', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 18px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>These 12 words are your account’s root secret — no one can reset it for you. Write them on paper and keep them somewhere safe: typing them into a new phone is what brings your account back. Never photograph or share the words.</p>
        {words.length ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
            {words.map((w, i) => <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 12px', borderRadius: 11, background: 'var(--surface)', border: '1px solid var(--line)' }}><span style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-3)', minWidth: 15 }}>{i + 1}</span><span style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }}>{w}</span></div>)}
          </div>
        ) : <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 24 }}>Preparing your words…</div>}
        {/* Give feedback (a silent copy left users unsure it worked) AND — key for a shared/monitored phone — overwrite
            the clipboard after 60s so the recovery phrase doesn't linger there for a keyboard app / clipboard sync to lift. */}
        <button onClick={() => { if (navigator.clipboard && words.length) { navigator.clipboard.writeText(words.join(' ')).then(() => { setCopied(true); setTimeout(() => setCopied(false), 8000); setTimeout(() => { try { navigator.clipboard.writeText(' '); } catch (e) {} }, 60000); }).catch(() => {}); } }} style={{ width: '100%', border: '1px solid var(--line)', background: 'var(--surface)', color: copied ? 'var(--sage)' : 'var(--ink-2)', padding: '10px', borderRadius: 12, fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', marginBottom: 16 }}>{copied ? 'Copied ✓ — paste it somewhere safe now (clears in 1 min)' : 'Copy the 12 words'}</button>
      </div>
      </React.Fragment>) : step === 2 ? (<React.Fragment>
      {/* STEP 2 — confirm a couple of words */}
      <div style={{ padding: '60px 22px 12px', maxWidth: 480, margin: '0 auto', width: '100%', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}><div style={{ width: 62, height: 62, borderRadius: 18, background: 'color-mix(in oklab, var(--sage) 15%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--sage)' }}><Icon name="shield" size={28} /></div></div>
        <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 25, fontWeight: 700, margin: '0 0 10px', letterSpacing: '-.4px' }}>Quick check</h1>
        <p style={{ textAlign: 'center', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 20px', maxWidth: 360, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>Just to be sure you’ve got them — type these three words from your written copy.</p>
        {checkIdx.map((idx, i) => (
          <div key={idx} style={{ marginBottom: 14 }}>
            {/* htmlFor, or this associates with nothing. All three boxes also share the placeholder
                "type it here", so without this a screen reader announces the same name three times and
                cannot say which word is wanted. Measured on the shipping APK, 2026-09-04. */}
            <label htmlFor={'recovery-word-' + idx} style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '0 0 7px' }}>WORD #{idx + 1}</label>
            <input id={'recovery-word-' + idx} value={answers[i] || ''} onChange={e => { const a = [...answers]; a[i] = e.target.value; setAnswers(a); setCheckErr(''); }} autoFocus={i === 0} onFocus={scrollFocusCenter} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="type it here" style={{ width: '100%', height: 50, boxSizing: 'border-box', border: '1px solid ' + (checkErr ? 'var(--clay)' : 'var(--line)'), borderRadius: 14, background: 'var(--surface)', padding: '0 16px', fontSize: 16, fontFamily: 'var(--font-ui)', fontWeight: 600, color: 'var(--ink)', outline: 'none' }} />
          </div>
        ))}
        {checkErr ? <div style={{ fontSize: 13, color: 'var(--clay-ink)', margin: '2px 2px 8px', lineHeight: 1.4 }}>{checkErr}</div> : null}
        <button onClick={() => setStep(1)} style={{ background: 'none', border: 'none', color: 'var(--ink-3)', fontSize: 13, fontWeight: 600, cursor: 'pointer', padding: '6px 2px', fontFamily: 'var(--font-ui)' }}>← Show my words again</button>
      </div>
      </React.Fragment>) : (<React.Fragment>
      {/* STEP 3 — lock the phone with a PIN (optional, strongly urged) */}
      <div style={{ padding: '60px 22px 12px', maxWidth: 480, margin: '0 auto', width: '100%', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}><div style={{ width: 62, height: 62, borderRadius: 18, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--clay)' }}><Icon name="shield" size={28} /></div></div>
        <h1 style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 25, fontWeight: 700, margin: '0 0 10px', letterSpacing: '-.4px' }}>Lock this {(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser')} with a PIN</h1>
        <p style={{ textAlign: 'center', fontSize: 15, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 auto 18px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>Without a PIN, <b>anyone who picks up your {(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser')} can read your messages and act as you</b>. With one, your account can’t be opened and the church side of the app is cleared from this {(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser')} when it locks. <b>We strongly recommend setting one.</b></p>
        {/* U5: this used to say a taken phone is "just a locked box". It is not — clearCommunityCache keeps the
            church list on purpose (wiping it strands the member), so someone examining the device can still tell
            which congregation you belong to. That matters under seizure, which is this product's threat model.
            The honest sentence already existed at app/identity-extras.jsx:283; this is it, on the screen with
            reach. Say what it does AND what it does not — not less. */}
        <p style={{ textAlign: 'center', fontSize: 13, lineHeight: 1.5, color: 'var(--ink-3)', margin: '0 auto 18px', maxWidth: 380, fontFamily: 'var(--font-read)', textWrap: 'pretty' }}>It is not invisibility: someone who examines this phone properly can still tell you use TrinityOne, and which church you follow. What the PIN protects is your account, and the church side of the app.</p>
        <input type="password" aria-label="Choose a PIN" autoComplete="new-password" value={pin} onChange={e => { setPinVal(e.target.value); setPinErr(''); }} onFocus={scrollFocusCenter} autoFocus placeholder={((window.TrinityIdentity && window.TrinityIdentity.pinRuleError) ? window.TrinityIdentity.pinRuleError('123456') : '') ? 'At least 6 — letters, or 8+ digits' : 'At least 6 — digits are fine'}
          style={{ width: '100%', boxSizing: 'border-box', height: 52, marginBottom: 12, border: '1px solid ' + (pinErr ? 'var(--clay)' : 'var(--line)'), borderRadius: 14, background: 'var(--surface)', padding: '0 16px', fontSize: 17, fontFamily: 'var(--font-ui)', fontWeight: 600, color: 'var(--ink)', outline: 'none' }} />
        <input type="password" aria-label="Confirm your PIN" autoComplete="new-password" value={pin2} onChange={e => { setPin2(e.target.value); setPinErr(''); }} onFocus={scrollFocusCenter} placeholder="Type it again to confirm"
          style={{ width: '100%', boxSizing: 'border-box', height: 52, border: '1px solid ' + (pinErr ? 'var(--clay)' : 'var(--line)'), borderRadius: 14, background: 'var(--surface)', padding: '0 16px', fontSize: 17, fontFamily: 'var(--font-ui)', fontWeight: 600, color: 'var(--ink)', outline: 'none' }} />
        {pinErr ? <div style={{ fontSize: 13, color: 'var(--clay-ink)', margin: '10px 2px 0', lineHeight: 1.4 }}>{pinErr}</div> : null}
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5, margin: '12px 2px 0' }}>You’ll enter this each time you open the app. It never leaves your {(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser')}, and no one — not even us — can reset it. {skippedWords ? 'If you forget it, your 12 words are the only way back — and you have not written those down yet.' : 'If you forget it, your 12 words will open this account again.'}</div>
      </div>
      </React.Fragment>)}
      </div>

      {/* actions */}
      <div style={{ padding: '12px 22px 26px', borderTop: '1px solid var(--line-2)', background: 'var(--paper)' }}>
        <div style={{ maxWidth: 480, margin: '0 auto' }}>
        {confirmSkip ? (
          /* ASK ONCE MORE BEFORE AN IRREVERSIBLE SHORTCUT. Skipping was one tap with no warning, and the very
             next screen sets a PIN saying "no one — not even us — can reset it" without ever mentioning the
             words. Two taps and a member had an account whose only key they had never seen. Not a dark
             pattern in reverse: skipping is still allowed and still one tap from here — it just says what it
             costs first. */
          <div style={{ padding: '2px 0 4px' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink)', marginBottom: 5 }}>Leave without your 12 words?</div>
            <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5, marginBottom: 12 }}>They are the only way back into this account. If this {(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser')} is lost, broken or wiped, nobody can return it to you — not your church, not us. Writing them on paper takes a minute.</div>
            <button onClick={() => { setConfirmSkip(false); setStep(1); }} style={{ width: '100%', padding: 15, borderRadius: 15, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 15, fontFamily: 'var(--font-ui)' }}>Show me the words again</button>
            <button onClick={() => { setConfirmSkip(false); setSkippedWords(true); setStep(3); }} style={{ width: '100%', marginTop: 8, padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontWeight: 600, fontSize: 13.5, fontFamily: 'var(--font-ui)' }}>Skip anyway</button>
          </div>
        ) : step === 0 ? (<React.Fragment>
          <button onClick={() => setStep(1)} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: 'pointer', marginBottom: 10, background: name.trim() ? 'var(--clay)' : 'var(--surface-2)', color: name.trim() ? '#fff' : 'var(--ink-3)', boxShadow: name.trim() ? 'var(--shadow)' : 'none', fontWeight: 700, fontSize: 16, fontFamily: 'var(--font-ui)' }}>{name.trim() ? `Continue as ${name.trim()}` : 'Continue without a name'}</button>
          <button onClick={() => { setRestoring(true); setRErr(''); }} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 700, color: 'var(--clay)' }}>I already have an account — restore it</button>
          <button onClick={onSkip} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontWeight: 600, fontSize: 13.5, fontFamily: 'var(--font-ui)' }}>Skip setup for now</button>
        </React.Fragment>) : step === 1 ? (<React.Fragment>
          {/* THE ACKNOWLEDGEMENT LIVES WITH THE BUTTON IT CONTROLS, and in the pinned footer rather than the
              scrolling body. Below the fold it was invisible on a phone: Continue sat there disabled with no
              explanation, while "I'll back these up later" was visible right underneath it. Measured at
              360x730 — the tick box laid out past the bottom of the scroll area, so the only two things a
              member could see were a dead button and the way out of the ceremony. Present since 2026-06-19.
              Being one tap from losing an account for ever is not a place to make someone hunt for the
              control that keeps it. */}
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 11, cursor: 'pointer', padding: '0 2px 12px' }}>
            <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} style={{ width: 20, height: 20, marginTop: 1, accentColor: 'var(--clay)', flexShrink: 0 }} />
            <span style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>I’ve written down my 12 words and stored them somewhere safe.</span>
          </label>
          {wordsErr ? (
            <div role="alert" style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--ink-2)', padding: '11px 13px', borderRadius: 12, marginBottom: 12,
              background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 34%, var(--line))' }}>
              <b style={{ color: 'var(--ink)' }}>This phone hasn’t produced your words yet.</b> Close and reopen the app and come
              back to this screen. If it keeps happening, do not skip this step — your account cannot be
              recovered without these words.
              <button onClick={() => { setWordsErr(''); setWords([]); setWordsTry(n => n + 1); }} style={{ display: 'block', marginTop: 8, border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 10, padding: '7px 12px', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, color: 'var(--ink)' }}>Try again</button>
            </div>
          ) : null}
          <button onClick={() => setStep(2)} disabled={!ack || words.length < 12} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: (ack && words.length >= 12) ? 'pointer' : 'default', marginBottom: 10, background: ack ? 'var(--clay)' : 'var(--surface-2)', color: ack ? '#fff' : 'var(--ink-3)', boxShadow: ack ? 'var(--shadow)' : 'none', fontWeight: 700, fontSize: 16, fontFamily: 'var(--font-ui)' }}>Continue</button>
          <button onClick={() => setConfirmSkip(true)} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontWeight: 600, fontSize: 13.5, fontFamily: 'var(--font-ui)' }}>I’ll back these up later</button>
        </React.Fragment>) : step === 2 ? (<React.Fragment>
          <button onClick={confirmWords} disabled={!canConfirm} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: canConfirm ? 'pointer' : 'default', marginBottom: 10, background: canConfirm ? 'var(--clay)' : 'var(--surface-2)', color: canConfirm ? '#fff' : 'var(--ink-3)', boxShadow: canConfirm ? 'var(--shadow)' : 'none', fontWeight: 700, fontSize: 16, fontFamily: 'var(--font-ui)' }}>Continue</button>
          <button onClick={() => setConfirmSkip(true)} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontWeight: 600, fontSize: 13.5, fontFamily: 'var(--font-ui)' }}>Skip for now</button>
        </React.Fragment>) : (<React.Fragment>
          <button onClick={savePin} disabled={pinBusy || pin.length < 6 || !pin2} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: (pinBusy || pin.length < 6 || !pin2) ? 'default' : 'pointer', marginBottom: 10, background: (pinBusy || pin.length < 6 || !pin2) ? 'var(--surface-2)' : 'var(--clay)', color: (pinBusy || pin.length < 6 || !pin2) ? 'var(--ink-3)' : '#fff', boxShadow: (pinBusy || pin.length < 6 || !pin2) ? 'none' : 'var(--shadow)', fontWeight: 700, fontSize: 16, fontFamily: 'var(--font-ui)' }}>{pinBusy ? 'Setting…' : 'Set a PIN'}</button>
          <button onClick={finish} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontWeight: 600, fontSize: 13.5, fontFamily: 'var(--font-ui)' }}>Skip for now</button>
        </React.Fragment>)}
        </div>
      </div>
    </div>
  );
}
window.IdentityOnboarding = IdentityOnboarding;

// Front-door unlock gate: shown over the whole app on open when a PIN is set and this session isn't unlocked
// yet. The identity is encrypted at rest (setPin dropped the plaintext), so a lost/borrowed/taken phone is
// inert here. "Read the Bible" is an escape that needs no identity (so a forgotten PIN never bricks the phone
// — the church, messages and identity stay locked, only the offline Bible opens).
// AUDIT-2026-07-30 U4 / S6b. This gate accepted UNLIMITED INSTANT GUESSES: no counter, no delay, no lockout.
// The steward console has had a persisted escalating cooldown all along (app/steward-root.jsx) — so the two apps
// had opposite protections, and the wrong way round. There are twenty members and one steward, and it is
// members' phones that get taken; this product's threat model is seizure, not remote attack. A 6-character PIN
// with unlimited instant tries is minutes of work for whoever is holding the phone.
//
// Ported from the console rather than reinvented, including the shape that matters: PERSISTED, so it survives an
// app restart. An in-memory counter stops nobody — force-quit and it is gone. And clearCommunityCache (the
// locked-boot wipe) deliberately does NOT clear this key, or an attacker would reset the cooldown by relocking.
// Pinned by a test.
const PIN_GUARD_KEY = 'trinityone.pinguard';
const readPinGuard = () => { try { return JSON.parse(localStorage.getItem(PIN_GUARD_KEY) || '{}') || {}; } catch { return {}; } };

function PinUnlockGate({ onUnlocked, onReadBible }) {
  const [pin, setPin] = useId('');
  const [err, setErr] = useId('');
  const [busy, setBusy] = useId(false);
  const [forgot, setForgot] = useId(false);
  const [codeCopied, setCodeCopied] = useId(false);
  // The account this phone holds, readable while locked. '' on a device locked before it began
  // recording that — those members need a steward to look them up by name, and the panel says so.
  const lockedCode = (window.TrinityIdentity && window.TrinityIdentity.lockedNpub) ? window.TrinityIdentity.lockedNpub() : '';
  // "Remember me on this device", 30 days. OFF by default and never persisted as a default: this is a decision
  // about who can open the member's church, and it must be taken deliberately each time, not inherited from
  // the last time they were in a hurry. Offered only where it is honest — canRemember() is native-and-a-PIN-
  // exists, because on web the seed would live in localStorage rather than a hardware store.
  const [remember, setRemember] = useId(false);
  const [canRemember, setCanRemember] = useId(false);
  useIdE(() => {
    try { const ID = window.TrinityIdentity; setCanRemember(!!(ID && ID.canRemember && ID.canRemember())); } catch (e) {}
  }, []);
  // A forgotten PIN must NEVER be a dead end. TrinityIdentity.importMnemonic clears the community-PIN lock and
  // re-seats the seed — the engine says so itself: "RECOVERY ALWAYS WINS: importing clears any community-PIN
  // lock, so a forgotten PIN can NEVER trap the key". This screen used to say the opposite ("reinstall the app
  // and restore your account with your 12 words"), which with allowBackup=false is a clean wipe: the member
  // loses every note, journal entry and highlight to recover a key that was never trapped. The steward console
  // fixed exactly this on 2026-07-30 and ships the pattern (StewardUnlock's "Restore this church with my 12
  // words"); the member app never got it. UX audit 2026-08-04, found independently by two reviewers.
  const [words, setWords] = useId('');
  const [wordsErr, setWordsErr] = useId('');
  const [wordsBusy, setWordsBusy] = useId(false);
  const useWords = async () => {
    const m = String(words || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (m.split(' ').filter(Boolean).length !== 12) { setWordsErr('That needs to be exactly 12 words, separated by spaces.'); return; }
    setWordsBusy(true); setWordsErr('');
    try {
      // unlockWithMnemonic, NOT importMnemonic. The latter DELETES the stored key before checking anything —
      // which on this screen destroyed the account of anyone who typed a valid phrase that was not theirs, and
      // removed the lock outright for anyone holding a stolen phone, because the lock is armed by that blob's
      // presence. Adversarial review 2026-08-05.
      await window.TrinityIdentity.unlockWithMnemonic(m);
      try { localStorage.removeItem(PIN_GUARD_KEY); } catch (e) {}   // a successful recovery clears the lockout
      onUnlocked && onUnlocked();
    } catch (e) {
      if (e && e.notThisAccount) {
        setWordsErr(e.reason === 'unknown'
          ? 'This phone can’t check whose words those are, so it won’t risk replacing the account. Open the app with your PIN, or ask a steward to reconnect you.'
          : 'Those words are valid, but they’re not the words for the account on this phone — so nothing was changed. Check you have the right ones.');
      } else {
        setWordsErr((e && e.message) || 'That doesn’t look like a valid 12-word recovery phrase.');
      }
    } finally { setWordsBusy(false); }
  };
  const [waitLeft, setWaitLeft] = useId(() => { const g = readPinGuard(); return Math.max(0, Math.ceil(((g.until || 0) - Date.now()) / 1000)); });
  // tick the countdown down so the member can see it clear, rather than tapping a dead button
  useIdE(() => {
    if (waitLeft <= 0) return;
    const t = setInterval(() => {
      const g = readPinGuard();
      const left = Math.max(0, Math.ceil(((g.until || 0) - Date.now()) / 1000));
      setWaitLeft(left);
      if (left <= 0) { setErr(''); clearInterval(t); }
    }, 500);
    return () => clearInterval(t);
  }, [waitLeft > 0]);   // eslint-disable-line react-hooks/exhaustive-deps
  const GUARD_KEY = PIN_GUARD_KEY;
  const tryUnlock = async () => {
    if (!pin || busy) return;
    const g0 = readPinGuard();
    if ((g0.until || 0) > Date.now()) { setErr('Too many tries — wait a moment.'); return; }
    setBusy(true); setErr('');
    const ID = window.TrinityIdentity;
    let ok = false; try { ok = ID && ID.unlock ? await ID.unlock(pin) : false; } catch (e) { ok = false; }
    setBusy(false);
    if (ok) {
      // A member who mistyped four times and then got it right must not stay one miss from a lockout.
      try { localStorage.removeItem(GUARD_KEY); } catch (e) {}
      // Remember AFTER the unlock, and only if they asked. rememberDevice() reads the seed from the session
      // rather than taking it, so there is no path that remembers a key which was never actually unlocked.
      // Its result is checked: a hardware store that silently no-ops the write would otherwise leave the
      // member believing the phone stays open, until in 30 days it asks for a PIN they stopped typing.
      let rememberFailed = false;
      if (remember && ID && ID.rememberDevice) {
        try { rememberFailed = !(await ID.rememberDevice()); } catch (e) { rememberFailed = true; }
      }
      // Handed UP rather than shown here: this screen unmounts the instant onUnlocked fires, so an error set
      // on it would be rendered to nobody. The member IS unlocked — the only thing that failed is a
      // preference — so we let them through and let the app say so where it can be read.
      try { window.dispatchEvent(new CustomEvent('trinity-identity-lock')); } catch (e) {}
      onUnlocked && onUnlocked({ rememberFailed });
      return;
    }
    // Four free tries — a member mistyping is not an attacker. Then 30s, doubling, capped at 1h. Same numbers as
    // the console, deliberately: two different lockout curves in one product is a support problem.
    const fails = (g0.fails || 0) + 1;
    const until = fails >= 5 ? Date.now() + Math.min(30 * Math.pow(2, fails - 5), 3600) * 1000 : 0;
    try { localStorage.setItem(GUARD_KEY, JSON.stringify({ fails, until })); } catch (e) {}
    setPin('');
    if (until > Date.now()) { setWaitLeft(Math.ceil((until - Date.now()) / 1000)); setErr('Too many tries — locked for a moment. You can still read the Bible.'); }
    else setErr('Wrong PIN. Try again.' + (fails >= 3 ? ' (' + fails + ' tries)' : ''));
  };
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 90, background: 'var(--paper)', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', padding: '24px', animation: 'trinityFade .3s ease both' }}>
      <div style={{ width: 62, height: 62, borderRadius: 18, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--clay)', marginBottom: 18 }}><Icon name="lock" size={28} /></div>
      <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, margin: '0 0 8px', textAlign: 'center' }}>Enter your PIN</h1>
      <p style={{ fontSize: 14.5, color: 'var(--ink-2)', textAlign: 'center', margin: '0 0 22px', maxWidth: 300, lineHeight: 1.5 }}>Your account is locked on this {(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser')}. Enter your PIN to open it.</p>
      <input type="password" aria-label="Your PIN" autoComplete="off" value={pin} autoFocus onChange={e => { setPin(e.target.value); setErr(''); }} onKeyDown={e => { if (e.key === 'Enter') tryUnlock(); }}
        placeholder="PIN" style={{ width: 'min(320px, 100%)', boxSizing: 'border-box', height: 54, textAlign: 'center', letterSpacing: '.3em', border: '1px solid ' + (err ? 'var(--clay)' : 'var(--line)'), borderRadius: 14, background: 'var(--surface)', fontSize: 20, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none' }} />
      {err ? <div style={{ fontSize: 13.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 12 }}>{err}</div> : null}
      {/* The copy is half the feature. "Stay signed in" would describe the convenience and hide the trade, and
          this is the exact screen where the member is deciding that trade: the PIN protects against somebody
          HOLDING the phone, so skipping it means anyone who can unlock the phone can open the church. There is
          no wording that keeps the protection and skips the PIN, because the PIN is the protection. 30 days is
          stated because the owner chose a bounded window over "never ask again" — a phone that is lost and not
          missed quickly re-locks on its own. */}
      {canRemember ? (
        <label style={{ width: 'min(320px, 100%)', display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 18, cursor: 'pointer' }}>
          <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)}
            style={{ marginTop: 2, width: 18, height: 18, flexShrink: 0 }} />
          <span style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink-2)', textAlign: 'left' }}>
            Stay open on this phone for <b>30 days</b>.<br />
            <span style={{ color: 'var(--ink-3)' }}>Anyone who can unlock this phone will be able to open your church.</span>
          </span>
        </label>
      ) : null}
      {/* U4: the button must SHOW the cooldown. Leaving it enabled during a lockout means tapping it does
          nothing visible — the silent-failure class this codebase keeps being bitten by — so it counts down. */}
      <button onClick={tryUnlock} disabled={!pin || busy || waitLeft > 0} style={{ width: 'min(320px, 100%)', marginTop: 18, padding: 15, borderRadius: 14, border: 'none', cursor: (!pin || busy || waitLeft > 0) ? 'default' : 'pointer', background: (!pin || busy || waitLeft > 0) ? 'var(--surface-2)' : 'var(--clay)', color: (!pin || busy || waitLeft > 0) ? 'var(--ink-3)' : '#fff', fontWeight: 700, fontSize: 16, fontFamily: 'var(--font-ui)' }}>{waitLeft > 0 ? 'Wait ' + waitLeft + 's' : (busy ? 'Unlocking…' : 'Unlock')}</button>
      <button onClick={() => onReadBible && onReadBible()} style={{ marginTop: 16, background: 'none', border: 'none', color: 'var(--ink-2)', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Read the Bible without unlocking →</button>
      <button onClick={() => setForgot(f => !f)} style={{ marginTop: 6, background: 'none', border: 'none', color: 'var(--ink-3)', fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Forgot your PIN?</button>
      {forgot ? (
        <div style={{ width: 'min(320px, 100%)', margin: '10px auto 0' }}>
            {/* Ask the device whether it CAN check a phrase before promising anything. A phone whose PIN was
                set before the account started being recorded on the blob has nothing to compare against and
                will refuse — correctly, since guessing would let a valid phrase that is not this member's
                replace the account they meant to open. Printing the promise unconditionally meant those
                members typed their 12 words only to learn it was for nothing, which is a worse dead end
                than the start-from-scratch copy it replaced. */}
          <div style={{ fontSize: 13, color: 'var(--ink-3)', textAlign: 'center', lineHeight: 1.5 }}>
              {(window.TrinityIdentity && window.TrinityIdentity.canRecoverWithWords && window.TrinityIdentity.canRecoverWithWords())
                ? 'Your PIN can\u2019t be reset \u2014 not even by us. But your 12 words will open this account right here: type them below and nothing else is lost.'
                : 'Your PIN can\u2019t be reset \u2014 not even by us. And this phone can\u2019t check whose 12 words are typed here, so it won\u2019t risk replacing the account: it was locked before it began recording which account it holds. Your 12 words still work \u2014 they will open this account on another device.'}
          </div>
          <textarea value={words} onChange={e => { setWords(e.target.value); setWordsErr(''); }} rows={3}
            placeholder="word one  word two  word three …" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
            style={{ width: '100%', boxSizing: 'border-box', marginTop: 12, padding: '11px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 14.5, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none', resize: 'vertical' }} />
          {wordsErr ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 7 }}>{wordsErr}</div> : null}
          <button onClick={useWords} disabled={wordsBusy || !words.trim()}
            style={{ width: '100%', marginTop: 10, padding: 13, borderRadius: 13, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 14.5, fontFamily: 'var(--font-ui)', cursor: 'pointer', opacity: (wordsBusy || !words.trim()) ? 0.5 : 1 }}>
            {wordsBusy ? 'Opening…' : 'Open with my 12 words'}
          </button>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', textAlign: 'center', marginTop: 10, lineHeight: 1.5 }}>
            Don’t have them? Don’t uninstall — that erases this account for good. Ask a steward instead: they can put you back in your place under a new key.
          </div>
          {/* …and GIVE THEM THE THING TO SHOW. The advice above was the only instruction on this screen, and
              the code a steward needs lived inside the restore wizard — behind this very lock. So a member
              with no 12 words was told to ask a steward, told not to uninstall (correct: it erases the
              account), and handed nothing to act on. The account is knowable while locked: PUB_KEY survives
              the lock wipe deliberately and is the same reference used to check a typed phrase. It is a
              public key, so showing it discloses nothing that connecting to a relay would not. */}
          {lockedCode ? (
            <div style={{ marginTop: 12, padding: '12px 12px 14px', borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)' }}>
              <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.45, marginBottom: 9, textAlign: 'center' }}>Show this to a steward. They can put you back in your place on this phone, under your own name.</div>
              <div style={{ width: 150, height: 150, margin: '0 auto 9px', background: '#fff', borderRadius: 12, padding: 8, boxSizing: 'border-box' }}
                dangerouslySetInnerHTML={{ __html: (window.TrinityIdentity && window.TrinityIdentity.qrSVG) ? window.TrinityIdentity.qrSVG('trinityone-reseat:' + lockedCode) : '' }} />
              <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11, wordBreak: 'break-all', color: 'var(--ink-3)', textAlign: 'center', lineHeight: 1.45 }}>{lockedCode}</div>
              <button onClick={() => { try { if (navigator.clipboard) navigator.clipboard.writeText('trinityone-reseat:' + lockedCode); setCodeCopied(true); setTimeout(() => setCodeCopied(false), 1800); } catch (e) {} }}
                style={{ width: '100%', marginTop: 9, padding: 10, borderRadius: 11, border: '1px solid var(--line)', background: 'transparent', color: 'var(--ink-2)', fontWeight: 700, fontSize: 13, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>
                {codeCopied ? 'Copied' : 'Copy the code'}
              </button>
            </div>
          ) : (
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', textAlign: 'center', marginTop: 10, lineHeight: 1.5 }}>
              This phone can’t show your account code — it was locked before it recorded which account it holds. A steward can still reconnect you, but they will need to find you by name.
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
window.PinUnlockGate = PinUnlockGate;

// ════════ Start a new identity (destructive — gated by a safety step) ════════
// Reuses the warm name+avatar moment from onboarding, but FIRST makes the member
// reckon with what they're leaving behind: a new key can't see the old one's groups.
function genNpub() {
  const cs = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  return 'npub1' + Array.from({ length: 42 }, () => cs[Math.floor(Math.random() * cs.length)]).join('');
}

function NewIdentitySheet({ open, identity, onCreate, onClose, ctx }) {
  const D = window.TrinityData;
  const [step, setStep] = useId('warn'); // warn | create | done
  const [name, setName] = useId('');
  const [av, setAv] = useId({ kind: 'symbol', color: '#46708C', symbol: 'dove' });
  const [fresh, setFresh] = useId(null); // the created identity (for the done screen)
  // SECURITY-AUDIT-2026-07-18: trust the durable per-npub "backed up" flag written when the member confirmed in
  // RecoverySheet — the in-memory identity.backedUp was never set true, so this warning fired even after backup.
  const backedUp = !!(identity && identity.backedUp) || (() => { try {
    const np = identity && identity.npub;
    if (np && localStorage.getItem('trinityone.backedup.' + np)) return true;   // truthy = backed up; the value is now an ISO date (legacy '1' still counts)
    if (np && localStorage.getItem('trinityone.backedup') === 'true') { localStorage.setItem('trinityone.backedup.' + np, '1'); return true; }   // migrate the legacy global flag
    return false;
  } catch (e) { return false; } })();

  useIdE(() => { if (open) { setStep('warn'); setName(''); setAv({ kind: 'symbol', color: '#46708C', symbol: 'dove' }); setFresh(null); } }, [open]);
  if (!open) return null;

  const curName = (identity && identity.name && identity.name.trim()) || identity?.handle || 'your current identity';

  const create = async () => {
    // REAL: mint a fresh key on the device, then publish the chosen name/mark to it
    const ID = window.TrinityIdentity, FS = window.Fellowship;
    // No invented pseudonym here either (2026-07-30). This sheet mints a BRAND-NEW key, so it was the one
    // place that still handed a member an "Anonymous <word>" they never chose. '' means unnamed, and the UI
    // asks for a name instead of pretending one exists.
    let npub = genNpub(), handle = '';
    try {
      if (ID && ID.regenerate) { await ID.regenerate(); if (ID.current) { npub = ID.current.npub || npub; handle = ID.current.handle || handle; } }
      if (FS && FS.setProfile && (name.trim() || av)) { await FS.ready; await FS.setProfile({ name: name.trim(), av }); }
    } catch (e) { console.warn('[identity] new-key failed', e); }
    const patch = { name: name.trim(), avatar: av, npub, handle, backedUp: false };
    setFresh(patch);
    onCreate(patch);
    setStep('done');
  };

  const wrap = { position: 'absolute', inset: 0, zIndex: 78, background: 'var(--paper)', display: 'flex', flexDirection: 'column', animation: 'trinityFade .3s ease both' };

  // ── STEP 1 · safety gate ──
  if (step === 'warn') {
    return (
      <div style={wrap}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '52px 16px 10px' }}>
          <IconBtn name="x" onClick={onClose} />
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>New identity</div>
        </div>

        <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '8px 22px 12px' }}>
          <div style={{ width: 60, height: 60, borderRadius: 18, background: 'color-mix(in oklab, var(--clay) 13%, var(--surface))', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '6px 0 16px' }}>
            <Icon name="refresh" size={28} color="var(--clay)" />
          </div>
          <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 25, fontWeight: 700, letterSpacing: '-.5px', lineHeight: 1.12 }}>Start fresh with a<br/>new identity?</h1>
          <p style={{ margin: '12px 0 20px', fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', textWrap: 'pretty' }}>
            This creates a brand-new key — a clean slate. Useful if you’re handing this phone on, or want to separate yourself from a group.</p>

          {/* what you're leaving */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 15px', borderRadius: 16, background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 14 }}>
            <UserAvatar av={identity?.avatar} name={identity?.name} size={44} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{curName}</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{identity?.npub}</div>
            </div>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-3)' }}>current</span>
          </div>

          {/* the consequence */}
          <div style={{ display: 'flex', gap: 11, padding: '14px 15px', borderRadius: 16, background: 'color-mix(in oklab, var(--clay) 8%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 28%, transparent)', marginBottom: 16 }}>
            <Icon name="shield" size={19} color="var(--clay)" style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
              <b style={{ color: 'var(--ink)' }}>{curName} stays on the old key.</b> A new identity won’t carry over its groups, giving history, or name.
              {backedUp
                ? <> You’ve saved its 12 words, so you can always restore it later.</>
                : <> You haven’t saved its 12 words yet — without them, <b style={{ color: 'var(--clay-ink)' }}>it’s gone for good.</b></>}
            </div>
          </div>

          {!backedUp ? (
            <button onClick={() => ctx.openRecovery()} style={{ width: '100%', padding: 15, borderRadius: 15, border: 'none', cursor: 'pointer', marginBottom: 10,
              background: 'var(--ink)', color: 'var(--paper)', fontWeight: 700, fontSize: 15.5, fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9 }}>
              <Icon name="key" size={18} color="var(--paper)" /> Back up {curName} first</button>
          ) : null}
        </div>

        <div style={{ padding: '12px 22px 26px', borderTop: '1px solid var(--line-2)' }}>
          <button onClick={() => setStep('create')} style={{
            width: '100%', padding: 15, borderRadius: 15, border: '1px solid color-mix(in oklab, var(--clay) 40%, var(--line))', cursor: 'pointer', marginBottom: 8,
            background: backedUp ? 'var(--clay)' : 'var(--surface)', color: backedUp ? '#fff' : 'var(--clay-ink)', fontWeight: 700, fontSize: 15.5, fontFamily: 'var(--font-ui)' }}>
            {backedUp ? 'Continue — create new identity' : 'I understand, continue anyway'}</button>
          <button onClick={onClose} style={{ width: '100%', padding: 11, borderRadius: 13, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-2)', fontWeight: 600, fontSize: 14.5, fontFamily: 'var(--font-ui)' }}>Keep {curName}</button>
        </div>
      </div>
    );
  }

  // ── STEP 2 · the warm create moment (mirrors first-run signup) ──
  if (step === 'create') {
    return (
      <div style={wrap}>
        <div style={{ paddingTop: 56, paddingBottom: 20, textAlign: 'center', position: 'relative', overflow: 'hidden',
          background: 'radial-gradient(120% 80% at 50% -20%, var(--gold-tint), transparent 55%)' }}>
          <IconBtn name="chevL" onClick={() => setStep('warn')} style={{ position: 'absolute', left: 16, top: 50 }} />
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
            <UserAvatar av={av} name={name} size={84} />
          </div>
          <h1 style={{ margin: '0 14px', fontFamily: 'var(--font-display)', fontSize: 25, fontWeight: 700, letterSpacing: '-.5px', lineHeight: 1.1 }}>Your new start</h1>
          <p style={{ margin: '9px 26px 0', fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.5, color: 'var(--ink-2)', textWrap: 'pretty' }}>
            Pick a name and a mark for the fresh identity. You can keep it private if you’d rather.</p>
        </div>

        <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '6px 22px 12px' }}>
          <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '8px 0 8px' }}>DISPLAY NAME</label>
          <input value={name} onChange={e => setName(e.target.value.slice(0, 24))} autoFocus placeholder="e.g. Maria" style={{
            width: '100%', height: 54, border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)',
            padding: '0 18px', fontSize: 18, fontFamily: 'var(--font-ui)', fontWeight: 600, color: 'var(--ink)', outline: 'none', boxShadow: 'var(--shadow)' }} />
          <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '22px 0 12px' }}>CHOOSE YOUR MARK</label>
          <AvatarPicker value={av} name={name} onChange={setAv} />
        </div>

        <div style={{ padding: '12px 22px 26px', borderTop: '1px solid var(--line-2)' }}>
          <button onClick={create} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: 'pointer',
            background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 16, fontFamily: 'var(--font-ui)' }}>
            {name.trim() ? `Create ${name.trim()}` : 'Create new identity'}</button>
        </div>
      </div>
    );
  }

  // ── STEP 3 · done, nudge to back up the NEW key ──
  return (
    <div style={wrap}>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '0 30px' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 18, animation: 'trinityScale .4s cubic-bezier(.2,.9,.3,1.3) both' }}>
          <UserAvatar av={fresh?.avatar} name={fresh?.name} size={92} />
        </div>
        <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 700, letterSpacing: '-.5px', lineHeight: 1.15 }}>
          {fresh?.name ? `Hello, ${fresh.name}` : 'Fresh start ready'}</h1>
        <p style={{ margin: '14px 0 0', fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', textWrap: 'pretty' }}>
          You’re running on a brand-new key. It comes with its own <b style={{ color: 'var(--ink)' }}>12 recovery words</b> — save them now so this identity is never lost.</p>
        <div style={{ marginTop: 14, padding: '8px 14px', borderRadius: 999, background: 'var(--surface-2)', border: '1px solid var(--line)', fontFamily: 'monospace', fontSize: 12.5, color: 'var(--ink-3)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>{fresh?.npub}</div>
      </div>
      <div style={{ padding: '12px 22px 26px', borderTop: '1px solid var(--line-2)' }}>
        <button onClick={() => { onClose(); ctx.openRecovery(); }} style={{ width: '100%', padding: 16, borderRadius: 16, border: 'none', cursor: 'pointer', marginBottom: 9,
          background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 16, fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9 }}>
          <Icon name="key" size={18} color="#fff" /> Save my 12 words</button>
        <button onClick={onClose} style={{ width: '100%', padding: 12, borderRadius: 14, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-2)', fontWeight: 600, fontSize: 14.5, fontFamily: 'var(--font-ui)' }}>I’ll do it later</button>
      </div>
    </div>
  );
}
window.NewIdentitySheet = NewIdentitySheet;

// ════════ Profile sheet (reorganised) ════════
// in-place switch: whether this member appears in their church's People directory. Default visible; turning
// it off publishes `hidden` on the profile so other members' apps drop them from the list.
function DirectoryToggle({ identity, onSave, ctx }) {
  const [hidden, setHidden] = useId(!!identity.hidden);
  useIdE(() => { setHidden(!!identity.hidden); }, [identity]);
  const visible = !hidden;
  // TOASTED BEFORE onSave RAN, AND onSave IS FIRE-AND-FORGET. This claimed the directory opt-out had taken
  // effect the instant it was tapped; the publish that carries it can be withheld (our own kind-0 has not
  // arrived) or simply refused, and the engine writes the change to this device either way. So the switch
  // sat in its new position, the member believed they were hidden, and the church went on seeing them.
  // The engine now speaks up on both failures — 0-6s later, after this has auto-cleared — so the wording
  // here stops asserting a finished fact. Awaiting the save instead would freeze the toggle for up to ~17s
  // (a six-second busy-wait plus an untimed publish), which is a worse answer. AUDIT-2026-08-29.
  const flip = () => { const nv = !hidden; setHidden(nv); onSave({ hidden: nv }); ctx.toast(nv ? 'Hiding you from the church directory…' : 'Making you visible in the church directory…'); };
  // THE ROW IS THE TARGET, not just the toggle. I named this switch and left its row inert, and the very
  // next person to try it — Ronald, a churchwarden — hit the same wall the three before him did:
  // "I tapped 'Show me in the directory' to turn it off and it stayed on; I couldn't reach the small
  // switch on the right of the row." My own test asserted the row fix for the OTHER two files and
  // never for this one, so it passed while the headline case stayed broken.
  return (
    <div onClick={flip} style={{ cursor: 'pointer', width: '100%', display: 'flex', alignItems: 'center', gap: 13, padding: '14px 16px', borderTop: '1px solid var(--line-2)', textAlign: 'left' }}>
      <div style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
        <Icon name="users" size={19} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14.5 }}>Show me in the directory</div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 1 }}>{visible ? 'Your church can find you in People' : 'Hidden — you can still message and be messaged'}</div>
      </div>
      {/* NAMED, because a screen reader otherwise announces this as an unnamed switch — and it is the one
          control that takes a member out of a list of named people. Halime, round 10, whose family does not
          know she attends church: "I'm still in a list of named people with no way I could find to step
          out of it." The mechanism worked all along; she could not operate it. */}
      <button onClick={(e) => { e.stopPropagation(); flip(); }} role="switch" aria-checked={visible} aria-label={'Show me in the church directory' + (visible ? ' (on)' : ' (off)')} style={{ flexShrink: 0, width: 46, height: 28, borderRadius: 999, border: 'none', cursor: 'pointer', padding: 3, background: visible ? 'var(--sage)' : 'var(--line)', transition: 'background .15s' }}>
        <div style={{ width: 22, height: 22, borderRadius: 999, background: '#fff', boxShadow: 'var(--shadow)', transform: visible ? 'translateX(18px)' : 'translateX(0)', transition: 'transform .15s' }} /></button>
    </div>
  );
}

function VotdToggle() {
  const [off, setOff] = React.useState(() => { try { return localStorage.getItem('trinityone.votd-off') === '1'; } catch { return false; } });
  const on = !off;
  const flip = () => { const nv = !off; setOff(nv); try { localStorage.setItem('trinityone.votd-off', nv ? '1' : '0'); } catch {} try { window.dispatchEvent(new CustomEvent('votd-off-changed', { detail: nv })); } catch {} };
  return (
    <div onClick={flip} style={{ cursor: 'pointer', width: '100%', display: 'flex', alignItems: 'center', gap: 13, padding: '14px 16px', borderTop: '1px solid var(--line-2)', textAlign: 'left' }}>
      <div style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--clay-soft)', color: 'var(--clay)' }}>
        <Icon name="sparkle" size={19} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14.5 }}>Verse of the day</div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 1 }}>{on ? 'A daily verse on your Today page' : 'Turned off — tap to bring it back'}</div>
      </div>
      <button onClick={(e) => { e.stopPropagation(); flip(); }} role="switch" aria-checked={on} aria-label={'Verse of the day' + (on ? ' (on)' : ' (off)')} style={{ flexShrink: 0, width: 46, height: 28, borderRadius: 999, border: 'none', cursor: 'pointer', padding: 3, background: on ? 'var(--sage)' : 'var(--line)', transition: 'background .15s' }}>
        <div style={{ width: 22, height: 22, borderRadius: 999, background: '#fff', boxShadow: 'var(--shadow)', transform: on ? 'translateX(18px)' : 'translateX(0)', transition: 'transform .15s' }} /></button>
    </div>
  );
}

// HOME-SCREEN WIDGET (reference/PLAN-phone-widget-2026-11-16.html). OPT-IN: off until the member turns it on,
// and until then the widget is not even in the phone's widget list (the native provider ships disabled). A
// verse on the home screen is visible to anyone who sees the phone, which is not something every member wants
// (DOMAIN.md: persecuted-church first) — so this says so, plainly, and never nags. Shown only where the native
// plugin exists (the member APK); absent on the web and on iOS, where there is no widget yet.
function HomeWidgetToggle() {
  const W = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.TrinityWidget;
  const [on, setOn] = React.useState(() => { try { return localStorage.getItem('trinityone.widget') === '1'; } catch { return false; } });
  // THE NATIVE PROVIDER IS THE TRUTH (audit F4): if the stored flag was lost while the widget is still enabled, the
  // switch must not say "Off" over a widget that is on the home screen. (Today does the same: homeWidgetReconcile.)
  React.useEffect(() => {
    if (!W || !W.status) return;
    try { Promise.resolve(W.status()).then(st => { if (st && typeof st.enabled === 'boolean') { try { localStorage.setItem('trinityone.widget', st.enabled ? '1' : '0'); } catch {} setOn(st.enabled); } }).catch(() => {}); } catch {}
  }, []);
  if (!W) return null;
  const flip = () => {
    const nv = !on;
    setOn(nv);
    try { localStorage.setItem('trinityone.widget', nv ? '1' : '0'); } catch {}
    try {
      Promise.resolve(W.setEnabled({ on: nv })).then(() => {
        // Today republishes the verse table on this event; when switching on, also ask the launcher to place it.
        try { window.dispatchEvent(new CustomEvent('trinity-widget-changed', { detail: nv })); } catch {}
        if (nv && W.requestPin) Promise.resolve(W.requestPin()).catch(() => {});
      }).catch(() => {});
    } catch {}
  };
  return (
    <div onClick={flip} style={{ cursor: 'pointer', width: '100%', display: 'flex', alignItems: 'center', gap: 13, padding: '14px 16px', borderTop: '1px solid var(--line-2)', textAlign: 'left' }}>
      <div style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--clay-soft)', color: 'var(--clay)' }}>
        <Icon name="sparkle" size={19} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14.5 }}>Home-screen widget</div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 1 }}>{on ? 'Today’s verse on your home screen — anyone who sees your phone can see it' : 'Off — nothing from TrinityOne on your home screen'}</div>
      </div>
      <button onClick={(e) => { e.stopPropagation(); flip(); }} role="switch" aria-checked={on} aria-label={'Home-screen widget' + (on ? ' (on)' : ' (off)')} style={{ flexShrink: 0, width: 46, height: 28, borderRadius: 999, border: 'none', cursor: 'pointer', padding: 3, background: on ? 'var(--sage)' : 'var(--line)', transition: 'background .15s' }}>
        <div style={{ width: 22, height: 22, borderRadius: 999, background: '#fff', boxShadow: 'var(--shadow)', transform: on ? 'translateX(18px)' : 'translateX(0)', transition: 'transform .15s' }} /></button>
    </div>
  );
}

// Sync indicators (Phase 3). Pure helpers, lifted by the tests.
function _syncAgo(ts, now) {
  const d = Math.max(0, (now || Date.now()) - ts);
  if (d < 60000) return 'just now';
  const m = Math.floor(d / 60000);
  if (m < 60) return m + ' min ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
  const days = Math.floor(h / 24);
  return days + (days === 1 ? ' day ago' : ' days ago');
}
// Device registry (Phase 2). Pure helpers, lifted by the tests.
const _STALE_DEVICE_MS = 90 * 86400000;
function _deviceStale(d, now) {
  const t = Date.parse(d && d.lastSeen);
  return !!t && ((now || Date.now()) - t) > _STALE_DEVICE_MS;
}
function _deviceSub(d, now) {
  const t = Date.parse(d && d.lastSeen);
  return (d.platform ? d.platform + ' · ' : '') + (t ? 'Last seen ' + _syncAgo(t, now) : 'Not seen yet');
}
function _syncLine(st, now) {
  if (st && st.syncing) return 'Syncing…';
  if (st && st.deferred) return 'Waiting for relay…';
  if (st && st.lastSync) return 'Synced ' + _syncAgo(st.lastSync, now);
  return 'Syncing';
}
function ProfileSheet({ open, onClose, identity, onSave, ctx }) {
  const D = window.TrinityData;
  const [syncSt, setSyncSt] = useId(null);
  useIdE(() => {
    const read = () => { try { setSyncSt(window.MyData && window.MyData.syncStatus ? window.MyData.syncStatus() : null); } catch (e) {} };
    read();
    const h = () => read();
    window.addEventListener('trinity-mydata-sync', h);
    return () => window.removeEventListener('trinity-mydata-sync', h);
  }, []);
  // Device registry: re-read whenever the engine announces a sync or a remote change.
  const [devs, setDevs] = useId({ list: [], me: null });
  const [warnGone, setWarnGone] = useId(false);   // browser info banner dismissed this render
  const [devAct, setDevAct] = useId(null);   // the other device whose Rename / Remove sheet is open
  const [renaming, setRenaming] = useId(false);
  const [renameVal, setRenameVal] = useId('');
  const [confirmSignOut, setConfirmSignOut] = useId(false);
  useIdE(() => {
    const read = () => { try { const M = window.MyData; if (M && M.devices) setDevs({ list: M.devices.list(), me: M.devices.myId() }); } catch (e) {} };
    read();
    window.addEventListener('trinity-mydata-sync', read);
    window.addEventListener('trinity-mydata-remote', read);
    return () => { window.removeEventListener('trinity-mydata-sync', read); window.removeEventListener('trinity-mydata-remote', read); };
  }, []);
  // ONE toast per pull that brought changes (the engine fires the event once per pull, with all keys).
  useIdE(() => {
    const h = (e) => { const keys = (e.detail && e.detail.keys) || []; if (keys.length) ctx.toast('Updated from another device'); };
    window.addEventListener('trinity-mydata-remote', h);
    return () => window.removeEventListener('trinity-mydata-remote', h);
  }, []);
  const [edit, setEdit] = useId(false);
  const [family, setFamily] = useId(false);
  const [kidsAt, setKidsAt] = useId(false);   // §3b: "Children at church" — the parent's own, local, answer
  const [name, setName] = useId(identity.name || '');
  const [av, setAv] = useId(identity.avatar);
  const [about, setAbout] = useId(identity.about || '');   // one-line bio, max 160 (kind-0 `about`)
  // THE BIO IS SENT ONLY IF THE MEMBER CHANGED IT. setProfile reads '' as "clear", and the seed can be empty only
  // because our own kind-0 has not arrived yet (restored phone, Edit tapped early) - so sending the box on every
  // Save wiped a real bio when the member changed only their name. aboutSeed is what the box was seeded with;
  // until the member touches the box it keeps following identity.about, even mid-edit.
  const [aboutSeed, setAboutSeed] = useId(identity.about || '');
  const [aboutTouched, setAboutTouched] = useId(false);
  // THE PINNED VERSE IS SENT ONLY IF THE MEMBER REMOVED IT here (as null). Absent = keep it, like the bio.
  const [pinRemoved, setPinRemoved] = useId(false);
  // seed the form when the sheet OPENS, and refresh it if the profile changes while NOT editing — but never
  // re-seed mid-edit: an identity update echoing back (relay round-trip / another device / a parent re-render)
  // would otherwise wipe the name/mark you're in the middle of picking and bounce you back to the profile view.
  useIdE(() => { if (open) setEdit(false); }, [open]);
  useIdE(() => { if (open && !edit) { setName(identity.name || ''); setAv(identity.avatar); setAbout(identity.about || ''); setAboutSeed(identity.about || ''); setAboutTouched(false); setPinRemoved(false); } }, [open, identity, edit]);
  useIdE(() => { if (open && edit && !aboutTouched) { setAbout(identity.about || ''); setAboutSeed(identity.about || ''); } }, [open, identity.about, edit, aboutTouched]);

  const named = !!(identity.name && identity.name.trim());
  // steward rule: this church asks for a real first + last name (two words)
  const twoWords = (s) => (s || '').trim().split(/\s+/).filter(Boolean).length >= 2;
  const needFull = !!(ctx && ctx.requireFullName);
  // member photos: ON by default — a church opts out via features.memberPhotos === false. Children are
  // excluded unless the church opts kids in (features.childPhotos). A steward can also reset one account's
  // photo (photoBlocked, persistent until re-allowed).
  const _cf = ctx && ctx.church && ctx.church.features;
  const allowPhoto = !!(ctx && ctx.church)
    && !(_cf && _cf.memberPhotos === false)
    && (!(ctx && ctx.safeguard && ctx.safeguard.isMinor) || !!(_cf && _cf.childPhotos))
    && !(ctx && ctx.safeguard && ctx.safeguard.photoBlocked);

  // member wallet balance (always the member's, rides on their key) — live for the wallet row
  const [wbal, setWbal] = useId(() => (window.TrinityWallet ? window.TrinityWallet.balance() : 0));
  useIdE(() => { const W = window.TrinityWallet; if (!W || !W.onChange) return; if (W.init) W.init().catch(() => {}); return W.onChange(setWbal); }, []);

  // NETWORK row count: how many boxes have PROVED they are this church's AND are answering RIGHT NOW — the
  // same thing the Relays sheet now calls Connected, counted ONE PER BOX (several addresses that proved one
  // key are one machine), NOT raw addresses. Owner decision 2026-11-24: proof alone stopped being enough —
  // proved-once-green-for-ever means the count only ever grows. A box counts when any of its proved
  // addresses answered the live probe (Fellowship.relayStatus, throwaway WS, 2.5s timeout); an engine
  // without relayStatus keeps the old proof-only count rather than sticking at 0 for ever.
  // The gate proves in the background and fires `trinity-relays-verified` when a verdict lands; without
  // subscribing to it this row painted the count at first render — a stale 0 on a cold boot, before any proof —
  // and never moved. Mirrors the wallet row above: a live count that follows the engine. Falls back to the
  // boolean relayVerified, then to the raw list, on an older engine.
  const relayCount = (live) => {
    const FS = window.Fellowship, rs = (FS && FS.relays) || D.RELAYS || [];
    const liveOk = (u) => !(FS && FS.relayStatus) || !!(live && live[u] === 'on');
    if (FS && FS.relayDetail) {
      const boxes = new Map(); let n = 0;
      for (const u of rs) {
        try {
          const d = FS.relayDetail(u) || {};
          if (!d.verified) continue;
          if (!d.key) { if (liveOk(u)) n++; continue; }
          const b = boxes.get(d.key);
          if (!b) { const own = { live: liveOk(u) }; boxes.set(d.key, own); if (own.live) n++; }
          else if (!b.live && liveOk(u)) { b.live = true; n++; }
        } catch (e) {}
      }
      return n;
    }
    if (FS && FS.relayVerified) { let n = 0; for (const u of rs) { try { if (FS.relayVerified(u) && liveOk(u)) n++; } catch (e) {} } return n; }
    return rs.length;
  };
  const [liveNow, setLiveNow] = useId(null);
  const [nRelays, setNRelays] = useId(() => relayCount(null));
  // F1 (audit, owner-approved 2026-11-24): while the FIRST probe of a launch is still out (liveNow === null)
  // the honest count is unknown, and painting "0 connected" for the probe's 2.5s reads as "my church is
  // gone". Say "Checking" — the same pending word the Relays sheet uses — until the first answer lands.
  // Only on a probing engine: without relayStatus the proof-only count is immediate and final, so "Checking"
  // would never resolve there. liveNow stays a map once the first answer lands (later re-probes replace it,
  // never null it), so the row keeps showing the last-known count between probes.
  const relaysChecking = liveNow === null && !!(window.Fellowship && window.Fellowship.relayStatus);
  // Re-bound per probe answer so the event handler never counts against a stale liveness map.
  useIdE(() => {
    setNRelays(relayCount(liveNow));
    const f = () => setNRelays(relayCount(liveNow));
    window.addEventListener('trinity-relays', f);
    window.addEventListener('trinity-relays-verified', f);
    return () => { window.removeEventListener('trinity-relays', f); window.removeEventListener('trinity-relays-verified', f); };
  }, [liveNow]);
  // The probe: once when the sheet opens, then debounced behind the same relay events the count follows —
  // relayStatus() opens throwaway sockets outside the pool (app/app.jsx:816), so never in a free-running
  // loop. `gone` keeps a probe that lands after close from setting state; `seq` makes overlapping probes
  // latest-wins.
  useIdE(() => {
    if (!open) return;
    const FS = window.Fellowship;
    if (!(FS && FS.relayStatus)) return;
    let gone = false, seq = 0, timer = null;
    const run = () => { const my = ++seq; Promise.resolve(FS.relayStatus()).then(arr => { if (gone || my !== seq) return; const m = {}; for (const r of (arr || [])) { if (r && r.url) m[r.url] = r.status; } setLiveNow(m); }).catch(() => {}); };
    const probe = () => { if (timer) clearTimeout(timer); timer = setTimeout(run, 250); };
    run();
    window.addEventListener('trinity-relays', probe);
    window.addEventListener('trinity-relays-verified', probe);
    return () => { gone = true; if (timer) clearTimeout(timer); window.removeEventListener('trinity-relays', probe); window.removeEventListener('trinity-relays-verified', probe); };
  }, [open]);

  // ── edit mode ──
  if (edit) {
    return (
      <Overlay open={open} onClose={onClose}>
        <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px 6px' }}>
            <button onClick={() => setEdit(false)} style={{ border: 'none', background: 'none', color: 'var(--ink-2)', fontWeight: 600, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Cancel</button>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>Edit profile</span>
            <button onClick={() => {
              if (needFull && !twoWords(name)) return;
              setEdit(false);
              const patch = { name: name.trim(), avatar: av };
              if (about.trim() !== aboutSeed.trim()) patch.about = about.trim();   // absent = keep the stored bio
              if (pinRemoved) patch.pinnedVerse = null;   // null = remove; absent = keep the pinned verse
              Promise.resolve(onSave(patch))
                .then((ok) => (ok && ok.queued ? null /* queued: the engine has said it is waiting (setProfile) */ : ok ? ctx.toast('Profile saved') : ctx.toast('Couldn’t save your profile — your church still sees the old name. Try again.', { error: true })))
                .catch(() => ctx.toast('Couldn’t save your profile — try again.', { error: true }));
            }} disabled={needFull && !twoWords(name)} style={{
              border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', padding: '9px 16px', borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)', opacity: (needFull && !twoWords(name)) ? 0.5 : 1 }}>Save</button>
          </div>
        </div>
        <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '14px 22px 30px' }}>
          <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '0 0 8px' }}>DISPLAY NAME</label>
          <input value={name} onChange={e => setName(e.target.value.slice(0, 32))} placeholder={needFull ? 'First and last name (e.g. Jane Smith)' : 'Your name (optional)'} style={{
            width: '100%', height: 52, border: '1px solid ' + (needFull && name.trim() && !twoWords(name) ? 'var(--clay)' : 'var(--line)'), borderRadius: 16, background: 'var(--surface)',
            padding: '0 16px', fontSize: 17, fontFamily: 'var(--font-ui)', fontWeight: 600, color: 'var(--ink)', outline: 'none', boxShadow: 'var(--shadow)' }} />
          {needFull ? <div style={{ fontSize: 12.5, color: name.trim() && !twoWords(name) ? 'var(--clay-ink)' : 'var(--ink-3)', margin: '8px 2px 0', lineHeight: 1.45 }}>{(ctx.church && ctx.church.name) || 'Your church'} asks members to use a real <b>first and last name</b> so people can recognise you.</div> : null}
          <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '22px 0 8px' }}>BIO</label>
          <textarea value={about} onChange={e => { setAboutTouched(true); setAbout(e.target.value.replace(/[\r\n]+/g, ' ').slice(0, 160).replace(/[\uD800-\uDBFF]$/, '')); }} maxLength={160} rows={3} placeholder="A short line about you (optional)" style={{
            width: '100%', border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)', padding: '12px 16px', fontSize: 15,
            fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none', boxShadow: 'var(--shadow)', resize: 'none', lineHeight: 1.45 }} />
          <div style={{ fontSize: 12, color: 'var(--ink-3)', margin: '6px 2px 0', textAlign: 'right' }}>{`${about.length}/160`}</div>
          {identity.pinnedVerse && !pinRemoved ? (
            <React.Fragment>
              <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '22px 0 8px' }}>PINNED VERSE</label>
              <div data-pinned-verse="1" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)', padding: '12px 8px 12px 16px', boxShadow: 'var(--shadow)' }}>
                <blockquote style={{ flex: 1, margin: 0, fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.5, color: 'var(--ink-2)', overflowWrap: 'anywhere' }}>
                  {identity.pinnedVerse.text}
                  <div style={{ marginTop: 4, fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)' }}>{identity.pinnedVerse.ref}{identity.pinnedVerse.version ? ' · ' + identity.pinnedVerse.version : ''}</div>
                </blockquote>
                <IconBtn name="x" title="Remove pinned verse" onClick={() => setPinRemoved(true)} />
              </div>
            </React.Fragment>
          ) : null}
          <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '22px 0 12px' }}>YOUR MARK</label>
          {ctx && ctx.safeguard && ctx.safeguard.photoBlocked && ctx.church && !(ctx.church.features && ctx.church.features.memberPhotos === false) ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 0 12px', lineHeight: 1.45 }}>A steward has turned off photos for your account. You can still choose a symbol or your initial.</div> : null}
          {/* A member who HAD a photo watches it disappear the first time they open this sheet after the church
              switches photos off — the app now drops it rather than publishing an update the relay will refuse.
              Say why. Without this the change looks like the app losing their picture. */}
          {ctx && ctx.church && ctx.church.features && ctx.church.features.memberPhotos === false ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 0 12px', lineHeight: 1.45 }}>{(ctx.church.name || 'Your church')} doesn’t use photographs — everyone here is shown as a symbol or their initial.</div> : null}
          <AvatarPicker value={av} name={name} onChange={setAv} allowPhoto={allowPhoto} />
        </div>
      </Overlay>
    );
  }

  // ── view mode ──
  const Group = ({ children }) => (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, overflow: 'hidden', boxShadow: 'var(--shadow)', marginBottom: 14 }}>{children}</div>
  );
  const Row = ({ icon, label, sub, onClick, danger, accent, dim, bold }) => (
    <button onClick={onClick} data-device-row={dim === undefined ? undefined : (dim ? 'stale' : 'ok')} style={{ opacity: dim ? 0.55 : 1,
      width: '100%', display: 'flex', alignItems: 'center', gap: 13, padding: '14px 16px', border: 'none',
      borderTop: '1px solid var(--line-2)', background: 'none', cursor: 'pointer', textAlign: 'left',
      color: danger ? 'var(--clay-ink)' : 'var(--ink)', fontFamily: 'var(--font-ui)',
    }}>
      <div style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: danger ? 'var(--clay-soft)' : 'var(--surface-2)', color: danger ? 'var(--clay-ink)' : (accent || 'var(--ink-2)') }}>
        <Icon name={icon} size={19} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: bold === false ? 500 : 700, fontSize: 14.5 }}>{label}</div>
        {sub ? <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</div> : null}
      </div>
      <Icon name="chevR" size={17} color="var(--ink-3)" />
    </button>
  );

  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px 6px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>You</span>
          <IconBtn name="pen" onClick={() => setEdit(true)} />
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '8px 18px 30px' }}>
        {/* identity hero */}
        <div style={{ textAlign: 'center', padding: '14px 0 22px' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
            <UserAvatar av={identity.avatar} name={identity.name} size={104} />
          </div>
          <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 27, fontWeight: 700, letterSpacing: '-.5px' }}>
            {named ? identity.name : 'Anonymous'}</h1>
          {identity.pinnedVerse && identity.pinnedVerse.text ? (
            <blockquote data-pinned-verse="1" style={{ margin: '12px auto 0', maxWidth: 340, fontFamily: 'var(--font-read)', fontSize: 14.5, lineHeight: 1.5, color: 'var(--ink-2)', overflowWrap: 'anywhere' }}>
              {identity.pinnedVerse.text}
              <div style={{ marginTop: 4, fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)' }}>{identity.pinnedVerse.ref}{identity.pinnedVerse.version ? ' · ' + identity.pinnedVerse.version : ''}</div>
            </blockquote>
          ) : null}
          {identity.about && identity.about.trim() ? <div style={{ marginTop: 8, fontSize: 14.5, color: 'var(--ink-2)', lineHeight: 1.45, maxWidth: 340, marginLeft: 'auto', marginRight: 'auto', overflowWrap: 'anywhere' }}>{identity.about}</div> : null}
          {named && identity.nip05 ? <div style={{ marginTop: 5, display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--sage)', fontWeight: 700, fontSize: 14 }} title={identity.nip05}>@{String(identity.nip05).split('@')[0]} <Icon name="check" size={14} stroke={3} color="var(--sage)" /></div> : null}
          {/* The 'TrinityOne member' / 'Anonymous member' shield pill was removed from this settings hero
              at the owner's request (2026-10-21) — it added nothing the rest of the screen did not already
              say. The anonymous state is still surfaced by the 'Add your name' card below. */}
          {/* ADA CHOSE THIS BY ACCIDENT AND FOUND IT ONLY BY HUNTING. "Continue without a name" stays exactly
              as it is — anonymity is a real option and some people need it — but the state it leaves you in was
              a single word on this screen with nothing to press. This says what the church sees and fixes it in
              one tap. It is not a nag: a member who means to stay anonymous simply never presses it. */}
          {!named ? (
            <button onClick={() => setEdit(true)} style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', width: '100%', maxWidth: 340, marginLeft: 'auto', marginRight: 'auto', cursor: 'pointer', background: 'color-mix(in oklab, var(--clay) 8%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 26%, var(--line))', borderRadius: 14, padding: '11px 13px', fontFamily: 'var(--font-ui)' }}>
              <div style={{ width: 34, height: 34, borderRadius: 11, flexShrink: 0, background: 'var(--clay)', color: 'var(--on-clay)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="pen" size={16} color="currentColor" /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--ink)' }}>Add your name</div>
                <div style={{ fontSize: 12, color: 'var(--ink-2)', lineHeight: 1.4 }}>You appear as <b>Anonymous</b> to everyone in your church — in the directory, in chat, and on every rota.</div>
              </div>
              <Icon name="chevR" size={17} color="var(--clay)" />
            </button>
          ) : null}
          {/* THE YOUNG PERSON'S OWN SCREEN, AND ONLY THEIRS. A 15-year-old in the 2026-08-19 simulation saw
              most of her church marked "Restricted" with nothing anywhere explaining it, and concluded the
              app might simply be broken. This says what her account is, in her own app, on her own device.
              It is deliberately NOT part of anyone else's view of her: `minors:` is never served to ordinary
              members, and a badge others could see would broadcast which accounts belong to children. */}
          {/* CLEARED TO WORK WITH YOUNG PEOPLE. Two volunteers turned up to help not knowing whether the church
              had cleared them; the guide explains marking a child and never mentions clearing an adult, and
              their own app said nothing either way.
              Nothing new is published for this — the sealed note each member already receives about themselves
              carries it, the same way a child's own device is told they are a child.
              `clearanceKnown` keeps a cold start SILENT rather than reading as a definite no.
              The copy does NOT claim this is private to the reader: the church's cleared list is served to
              every member on purpose, so a child's app can tell whom they may safely message. An earlier
              version of this line said "only you and your church's stewards see this", which was untrue. */}
          {ctx && ctx.safeguard && ctx.safeguard.clearanceKnown && ctx.safeguard.cleared && !ctx.safeguard.isMinor ? (
            <div style={{ marginTop: 10, display: 'inline-flex', alignItems: 'flex-start', gap: 8, textAlign: 'left', maxWidth: 320,
              background: 'color-mix(in oklab, var(--sage) 12%, var(--surface))', border: '1px solid var(--line)',
              borderRadius: 14, padding: '10px 13px' }}>
              <Icon name="shield" size={15} color="var(--sage)" />
              <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
                Your church has <b>cleared you to work with young people</b>. Others in your church can see that you are cleared.
              </div>
            </div>
          ) : null}
          {ctx && ctx.safeguard && ctx.safeguard.isMinor ? (
            <div style={{ marginTop: 10, display: 'inline-flex', alignItems: 'flex-start', gap: 8, textAlign: 'left', maxWidth: 320,
              background: 'color-mix(in oklab, var(--sage) 12%, var(--surface))', border: '1px solid var(--line)',
              borderRadius: 14, padding: '10px 13px' }}>
              <Icon name="shield" size={15} color="var(--sage)" />
              <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
                Your church has set this up as a <b>young person’s account</b>. Private messages are limited to
                the adults your church has checked, and to your parent or guardian — everything else works
                normally. Only you and your church’s stewards see this.
              </div>
            </div>
          ) : null}
          {/* The bare "Add a name" button that used to sit here has moved UP, under the word Anonymous. It said
              "Optional. A name helps your church recognise you", which is an invitation, not a description of
              where you already stand — and it sat far enough below the badge that Ada never joined the two. */}
          {!named ? null : (
            <button onClick={() => setEdit(true)} style={{ marginTop: 14, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)',
              padding: '10px 20px', borderRadius: 13, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)' }}>Edit name & mark</button>
          )}
        </div>

        {/* The "No account, no tracking" reassurance panel was removed on the owner's call (2026-08-13): a
            standing green box on the screen a member visits most often is marketing copy in the place where
            they came to do something. Nothing is lost by it going — it made no promise the app depends on,
            and the substantive privacy statements live where they can actually be acted on: the PIN screen's
            retraction ("someone who examines this phone can still tell you use TrinityOne, and which church
            you follow"), which identity-extras.jsx carries and no-overclaims.test.mjs guards. This panel said
            only the flattering half, on a screen with no decision attached to it. */}

        {/* my church */}
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '4px 4px 9px' }}>MY CHURCH</div>
        <Group>
          {/* NAME THE CHURCH YOU ARE IN. This section offered only "Follow a church", so the one screen headed MY
              CHURCH read as though the member belonged to none — after joining, nothing in the app ever named it
              again: not on arrival, not here. Tapping it opens the church, which is also where leaving lives. */}
          {ctx.church && ctx.church.name ? (
            <Row icon="users" label={ctx.church.name} sub="Your church — open it to see people, groups and serving"
              accent="var(--sage, #4f7a5e)" onClick={() => { ctx.openChurchSwitcher('list'); }} />
          ) : (
            <Row icon="users" label="Join a church" sub="Follow your church to see people, groups and serving" accent="var(--clay)" onClick={() => { ctx.openChurchSwitcher('follow'); }} />
          )}
          <DirectoryToggle identity={identity} onSave={onSave} ctx={ctx} />
        </Group>

        {/* My family — a parent sets up & oversees a child's account (safeguarding v2), and says who they bring
            to church on a Sunday.
            ⚠ THE SECTION'S OWN CONDITION IS THE CHURCH, NOT `createChildAccount`, AND THAT IS THE WHOLE OF THE
            CARE NEEDED HERE. "Children at church" moved down from SETTINGS on 2026-09-12 (owner), and the
            section it moved into was gated on `window.Fellowship.createChildAccount` — a function a shell that
            has not finished loading does not have yet, and one no child-free build needs at all. Dropping the
            row inside that gate unchanged would have hidden it on every phone where that name is missing:
            a setting that silently is not there, which is the silent-blank shape this codebase keeps paying
            for. So the SECTION asks only what both rows need (a church), and each ROW carries its own
            condition. */}
        {ctx.church && ctx.church.npub ? (
          <React.Fragment>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>MY FAMILY</div>
            <Group>
              {/* §3b. PER-CHURCH, because the answer is: a member of two congregations brings children to one
                  and not the other, and the stored key carries the church for that reason. It sits ABOVE
                  children's accounts because it is the one most families need — most children checked into a
                  crèche have no phone and no account at all (design §7). */}
              {/* TWO ROWS, TWO JOBS, AND THEY READ AS ONE (sim 2026-10-02 #60: "two near-identical children screens for
                  parents"). They are different things: this one is names on this phone for the check-in desk, no
                  account anywhere; the next is a real account for a child who has their own phone. The
                  subtitles now say which is which; the labels stay, because help articles point at them. */}
              <Row icon="child" label="Children at church" sub={"For the Sunday children’s desk — their names, no account needed. Kept on this " + (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser')} accent="var(--sage)" onClick={() => setKidsAt(true)} />
              {/* A YOUNG PERSON IS NOT OFFERED THE CONTROLS THAT MINT AND LINK CHILD ACCOUNTS (sim A2 #10). Same
                  clause as the wallet row and the young-person notices beside it. The engine refuses too — see
                  createChildAccount — because a modified build could otherwise do what this hides. */}
              {window.Fellowship && window.Fellowship.createChildAccount && !(ctx.safeguard && ctx.safeguard.isMinor) ? (
                <Row icon="pray" label="Children’s accounts" sub="Only if your child has their own phone — set up their account and link it to you" accent="var(--sage)" onClick={() => setFamily(true)} />
              ) : null}
            </Group>
          </React.Fragment>
        ) : null}

        {/* Your wallet — the member's own (add / give / withdraw). Parked for the pilot (WALLET_ENABLED); hidden for child accounts (safeguarding). */}
        {WALLET_ENABLED && !(ctx.safeguard && ctx.safeguard.isMinor) ? (
          <React.Fragment>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>YOUR WALLET</div>
            <Group>
              <Row icon="bolt" label="Lightning wallet" sub={`${Number(wbal || 0).toLocaleString('en-US')} sats · add funds or withdraw any time`} accent="var(--gold)" onClick={() => { onClose && onClose(); ctx.openWallet(); }} />
            </Group>
          </React.Fragment>
        ) : null}

        {/* settings */}
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>SETTINGS</div>
        <Group>
          <Row icon="bell" label="Notifications" sub="Choose what you're alerted about" accent="var(--clay)" onClick={() => { onClose && onClose(); ctx.openNotifSettings(); }} />
          <Row icon="bolt" label="Currency" sub={(() => { const c = window.TrinityLN && window.TrinityLN.currency && window.TrinityLN.currency(); return c ? `Show giving amounts in ${c.label} (${c.symbol})` : 'Currency for giving amounts'; })()} accent="var(--gold)" onClick={() => { onClose && onClose(); ctx.openCurrency(); }} />
          <VotdToggle />
          <HomeWidgetToggle />
        </Group>

        {/* share the app — pass it on hand to hand (Quick Share / Bluetooth), no internet needed.
            NOT ON AN iPHONE (owner, 2026-11-13): what it shares is the ANDROID APK, and iOS cannot install an app
            from a file — in the app or in Safari. share-app.jsx's shareAppOnIos decides (see there). A Bible is
            still shared from Library → Installed on every platform. */}
        {!(typeof window.shareAppOnIos === 'function' && window.shareAppOnIos()) ? (
          <React.Fragment>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>SHARE</div>
            <Group>
              <Row icon="share" label="Share the app" sub="Pass TrinityOne to someone nearby — Quick Share or Bluetooth, no internet needed" accent="var(--sage)" onClick={() => { onClose && onClose(); ctx.openShareApp(); }} />
            </Group>
          </React.Fragment>
        ) : null}

        {/* help & guides */}
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>HELP &amp; SETUP</div>
        <Group>
          <Row icon="book" label="Help & guides" sub="Simple guides, read aloud if you like" accent="var(--clay)" onClick={() => ctx.openHelp('index')} />
        </Group>

        {/* YOUR KEY — backs up *access* (your account). Paper is the root of trust. */}
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>YOUR RECOVERY KEY</div>
        <Group>
          <Row icon="shield" label="Recovery key — your 12 words" sub="Your account’s master key. Restores you on any phone — write it on paper, keep it safe." accent="var(--sage)" onClick={() => ctx.openRecovery()} />
          <Row icon="swap" label="Use on another phone" sub="Carry this account across by scanning — nothing to write down or type." accent="var(--clay)" onClick={() => ctx.openMovePhone()} />
          {/* U1: restore needs a PERMANENT home. It used to exist only inside the first-run wizard, which
              "Skip setup for now" hides for ever. Same flow, same church-can-vouch fallback — just reachable. */}
          <Row icon="refresh" label="Bring an account back" sub="Moving from another phone, or reinstalled? Use your backup file, your 12 words, or your old phone." accent="var(--sage)" onClick={() => ctx.openRestore()} />
          <Row icon="key" label="Your account ID" sub={identity.npub.slice(0, 24) + '…'} accent="var(--gold)" onClick={() => { if (navigator.clipboard) navigator.clipboard.writeText(identity.npub).catch(() => {}); ctx.toast('Your account ID copied'); }} />
        </Group>

        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>MY DEVICES</div>
        {!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) && !warnGone && !(function () { try { return sessionStorage.getItem('trinityone.browserWarnShown'); } catch (e) { return null; } })() ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: 'var(--surface-2, #EEF2F6)', borderRadius: 12, padding: '10px 12px', margin: '0 0 10px', fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink-2)' }}>
            <div style={{ flex: 1 }}>You’re signed in on this browser. Your account stays until you sign out or clear your browser data. In a private window, it lasts until the window closes.</div>
            <button aria-label="Dismiss" onClick={() => { try { sessionStorage.setItem('trinityone.browserWarnShown', '1'); } catch (e) {} setWarnGone(true); }} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontSize: 16, lineHeight: 1, padding: 0 }}>×</button>
          </div>
        ) : null}
        <Group>
          {(() => {
            const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
            const others = devs.list.filter(d => d.id !== devs.me).sort((a, b) => String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')));
            const signOut = () => { setConfirmSignOut(true); };
            return (<React.Fragment>
              {native
                ? <Row icon="smartphone" label="This phone" sub={_syncLine(syncSt)} accent="var(--sage)" />
                : <Row icon="monitor" label="This browser" sub={_syncLine(syncSt) + ' · signed in from your phone'} accent="var(--sage)" />}
              {!native ? <div style={{ fontSize: 12, color: 'var(--ink-3)', padding: '0 16px 10px' }}>Sign out when you’re done on a shared computer.</div> : null}
              {others.map(d => (
                <Row key={d.id} icon={d.type === 'phone' ? 'smartphone' : 'monitor'} label={d.label || (d.type === 'phone' ? 'Phone' : 'Browser')} sub={_deviceSub(d)} accent="var(--ink-3)" bold={false} dim={_deviceStale(d)} onClick={() => setDevAct(d)} />
              ))}
              {native
                ? <Row icon="globe" label="Connect another device" sub="Sign into TrinityOne on a computer — scan the code it shows you" accent="var(--clay)" onClick={() => ctx.openConnectBrowser()} />
                : <Row icon="log-out" label="Sign out of this browser" sub="Your account stays on your phone — you can sign back in any time" accent="var(--ink-3)" onClick={signOut} />}
            </React.Fragment>);
          })()}
        </Group>

        {/* optional community PIN — encrypts the identity so ONLY the church side needs a PIN; the Bible stays open */}
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>PRIVACY</div>
        <Group>
          <Row icon="lock" label={ctx.hasCommunityPin ? 'Identity lock — on' : 'Lock identity with a PIN'} sub={ctx.hasCommunityPin ? 'A PIN protects the church side of the app on this ' + (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser') + '. Your Bible always stays open.' : 'PIN-lock your identity so the church side needs the PIN — without it nobody can open your church or read your messages, and the screen shows only the Bible.'} accent="var(--sage)" onClick={() => { onClose && onClose(); ctx.openCommunitySecurity(); }} />
        </Group>

        {/* steward-only tools — hidden for ordinary members */}
        {identity.steward ? (
          <React.Fragment>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, margin: '16px 4px 9px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px' }}>STEWARD</div>
              {ctx.church && ctx.church.name ? <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '.3px', color: 'var(--clay-ink)', background: 'var(--clay-soft)', padding: '2px 8px', borderRadius: 999 }}>{ctx.church.name}</span> : null}
            </div>
            <Group>
              <Row icon="qr" label="Steward invite" sub="Add someone to your church" accent="var(--clay)" onClick={() => ctx.openInvite()} />
            </Group>
          </React.Fragment>
        ) : null}

        {/* YOUR DATA — backs up *content* (notes/journals/highlights/books). A different job. */}
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>YOUR DATA</div>
        {syncSt && syncSt.perType ? (
          <Group>
            {['notes', 'bookmarks', 'highlights', 'journal', 'settings'].map((t, i) => syncSt.perType[t] ? (
              <div key={t} data-sync-row={t} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 16px', borderTop: i ? '1px solid var(--line-2)' : 'none', fontFamily: 'var(--font-ui)', fontSize: 14, color: 'var(--ink)' }}>
                <span style={{ flex: 1 }}>{syncSt.perType[t].label}</span>
                <span style={{ color: 'var(--ink-3)' }}>{syncSt.perType[t].count == null ? '·' : syncSt.perType[t].count}</span>
              </div>
            ) : null)}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 16px', borderTop: '1px solid var(--line-2)', fontFamily: 'var(--font-ui)', fontSize: 13, color: 'var(--ink-3)' }}>
              <span data-sync-line style={{ flex: 1 }}>{_syncLine(syncSt)}</span>
              <button data-sync-now disabled={!!syncSt.syncing} onClick={() => { try { window.MyData.syncNow(); } catch (e) {} }} style={{ border: '1px solid var(--line-2)', background: 'none', borderRadius: 999, padding: '6px 14px', fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: 700, color: 'var(--ink)', cursor: syncSt.syncing ? 'default' : 'pointer', opacity: syncSt.syncing ? .5 : 1 }}>Sync now</button>
            </div>
          </Group>
        ) : null}
        <BackupCard ctx={ctx} />

        {/* relays + danger */}
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>NETWORK</div>
        <Group>
          <Row icon="globe" label="Relays" sub={relaysChecking ? 'Checking' : `${nRelays} connected`} onClick={() => ctx.openRelays()} />
        </Group>
        {/* "Start a new identity" hidden for the pilot — too easy to wipe a key by accident */}
        <AppVersion />
      </div>
      {devAct ? (
        <BottomSheet open={true} onClose={() => { setDevAct(null); setRenaming(false); }}>
          <div style={{ fontFamily: 'var(--font-ui)' }}>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 2 }}>{devAct.label || 'Device'}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 14 }}>{_deviceSub(devAct)}</div>
            {renaming ? (
              <div>
                <input data-device-rename-input autoFocus value={renameVal} onChange={e => setRenameVal(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && renameVal.trim()) { const id = devAct.id; const name = renameVal.trim().slice(0, 40); setDevAct(null); setRenaming(false); try { window.MyData.devices.rename(id, name); setDevs({ list: window.MyData.devices.list(), me: window.MyData.devices.myId() }); } catch (e) {} } }} placeholder="Device name" style={{ width: '100%', padding: '11px 14px', border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 10, fontSize: 14.5, color: 'var(--ink)', fontFamily: 'var(--font-ui)', boxSizing: 'border-box', marginBottom: 10, outline: 'none' }} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => setRenaming(false)} style={{ flex: 1, padding: '12px 0', border: '1px solid var(--line-2)', background: 'none', borderRadius: 12, fontSize: 14, fontWeight: 700, color: 'var(--ink-3)', cursor: 'pointer' }}>Cancel</button>
                  <button data-device-rename-save onClick={() => { if (!renameVal.trim()) return; const id = devAct.id; const name = renameVal.trim().slice(0, 40); setDevAct(null); setRenaming(false); try { window.MyData.devices.rename(id, name); setDevs({ list: window.MyData.devices.list(), me: window.MyData.devices.myId() }); } catch (e) {} }} style={{ flex: 1, padding: '12px 0', border: 'none', background: 'var(--sage)', borderRadius: 12, fontSize: 14, fontWeight: 700, color: '#fff', cursor: 'pointer' }}>Save</button>
                </div>
              </div>
            ) : (
              <div>
                <button data-device-rename onClick={() => { setRenameVal(devAct.label || ''); setRenaming(true); }} style={{ width: '100%', padding: '13px 0', border: '1px solid var(--line-2)', background: 'none', borderRadius: 12, fontSize: 14.5, fontWeight: 700, color: 'var(--ink)', cursor: 'pointer', marginBottom: 8 }}>Rename</button>
                <button data-device-remove onClick={() => { const id = devAct.id; setDevAct(null); try { window.MyData.devices.remove(id); setDevs({ list: window.MyData.devices.list(), me: window.MyData.devices.myId() }); } catch (e) {} }} style={{ width: '100%', padding: '13px 0', border: '1px solid var(--line-2)', background: 'none', borderRadius: 12, fontSize: 14.5, fontWeight: 700, color: 'var(--clay-ink)', cursor: 'pointer' }}>Remove from this list</button>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 10 }}>This only tidies the list. It does not sign that device out.</div>
              </div>
            )}
          </div>
        </BottomSheet>
      ) : null}
      {confirmSignOut ? (
        <BottomSheet open={true} onClose={() => setConfirmSignOut(false)}>
          <div style={{ fontFamily: 'var(--font-ui)', textAlign: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>Sign out of this browser?</div>
            <div style={{ fontSize: 13.5, color: 'var(--ink-2)', marginBottom: 18, lineHeight: 1.5 }}>Your account stays safe on your phone.</div>
            <button data-signout-confirm onClick={() => { setConfirmSignOut(false); try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} location.reload(); }} style={{ width: '100%', padding: '13px 0', border: 'none', background: 'var(--clay)', borderRadius: 12, fontSize: 14.5, fontWeight: 700, color: '#fff', cursor: 'pointer', marginBottom: 8 }}>Sign out</button>
            <button onClick={() => setConfirmSignOut(false)} style={{ width: '100%', padding: '13px 0', border: '1px solid var(--line-2)', background: 'none', borderRadius: 12, fontSize: 14.5, fontWeight: 700, color: 'var(--ink)', cursor: 'pointer' }}>Cancel</button>
          </div>
        </BottomSheet>
      ) : null}
      {family ? <FamilySheet open={family} onClose={() => setFamily(false)} ctx={ctx} /> : null}
      {kidsAt ? <ChildrenAtChurchSheet open={kidsAt} onClose={() => setKidsAt(false)} ctx={ctx} /> : null}
    </Overlay>
  );
}
window.ProfileSheet = ProfileSheet;

// small version line at the foot of the You sheet — so test builds are easy to tell apart.
// Native only (reads the installed APK's versionName + versionCode via @capacitor/app).
function AppVersion() {
  const [v, setV] = useId('');
  useIdE(() => {
    const P = window.Capacitor && window.Capacitor.Plugins;
    if (!(P && P.App && P.App.getInfo)) return;
    let alive = true;
    P.App.getInfo().then(i => { if (alive && i) setV('v' + i.version + ' (' + i.build + ')'); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!v) return null;
  return <div style={{ textAlign: 'center', fontSize: 11.5, fontWeight: 600, color: 'var(--ink-3)', letterSpacing: '.3px', margin: '20px 0 4px' }}>TrinityOne {v}</div>;
}
window.AppVersion = AppVersion;

// ── My family (safeguarding v2): a parent creates and oversees a child's account ──
// Minting the child's key, joining them to the church, and asking the steward to confirm the link all
// happen in Fellowship.createChildAccount. Here we collect the child's name, then reveal their 12-word
// recovery phrase + a one-scan login QR so the parent can hand the account to the child's device.
// THE HALF-MADE CHILD'S KEY, HELD OUTSIDE THE SHEET THAT MINTED IT.
//
// It was held in FamilySheet state, and FamilySheet is CONDITIONALLY MOUNTED (`{family ? <FamilySheet …`),
// so closing the sheet destroyed it. Measured on the shipped handler: retry without closing → one key;
// retry after closing → two. The failure copy said "Try again in a moment", which is an invitation to do
// exactly that. The second account is a member of the church with recovery words nobody has ever seen, no
// guardian request, and — because the engine saves the local row only on success — no row in the parent's
// Children list. Invisible, unrecoverable, and the steward gets two requests for one child. AUDIT-2026-08-30.
//
// WHY MEMORY AND NOT DISK. Making the promise true across an app RESTART means writing a child's twelve
// words to storage and leaving them there until the parent comes back — which may be never. The pilot's
// threat model is seizure and lawful compulsion, localStorage is not the Keystore, and a stored child seed
// is a safeguarding-grade credential. A module global is destroyed with the page and costs nothing at rest,
// and it covers the whole of the reported failure: closing the sheet, closing the You sheet, moving around
// the app. What it does not cover is a restart, so the copy below promises exactly that much and no more
// (CLAUDE.md rule 4 — this claim has already been made falsely once).
//
// KEYED BY CHURCH AS WELL AS NAME. Same name, different church, is a different child; handing church B's
// "Sam" the key minted for church A's would be one account for two people, which is worse than the bug.
const _familyPendingKey = { church: '', name: '', mnemonic: '' };
// ── CHILDREN AT CHURCH: the parent's own answer, kept on the parent's own phone ─────────────────────────────
// §3b of reference/PLAN-CHECKIN-NO-TYPING-2026-09-11.md. Two settings and nothing else: does this member
// bring children, and what are they called. BOTH ARE LOCAL. Nothing on this sheet publishes a document, and
// the church is never told either answer — which is why this whole slice needs no new relay gate.
//
// WHAT IT BUYS. With the box ticked and at least one name, a "We're here" card appears on Today while the
// church's children's work is in window, and the QR it shows saves the worker typing the names at the door.
// EVERY PART OF THAT IS OPTIONAL: DOMAIN.md's "do not block" — the desk works with no app at all, and a
// worker types a name today exactly as she did yesterday.
//
// ⚠ WHY THE NAMES LIVE HERE AND NOT ON THE RELAY. A parent's phone does not hold the church's children:
// `minors:` and `guardians:` are owner-only at the relay, measured 2026-09-11, and that is deliberate. The
// alternative shape — a church-authored, sealed per-guardian children document — was designed and REJECTED
// (§3/§4 of the plan) because the read gate it needed did not exist where the plan claimed. Typed once, here,
// is the version with no new document type in it at all.
function ChildrenAtChurchSheet({ open, onClose, ctx }) {
  const F = window.Fellowship;
  const np = (ctx && ctx.church && ctx.church.npub) || '';
  const [brings, setBrings] = useId(() => !!(F && F.bringsChildren && F.bringsChildren(np)));
  const [names, setNames] = useId(() => ((F && F.myChildNames) ? F.myChildNames(np) : []));
  // A ROW YOU CAN TYPE INTO BEFORE IT IS A CHILD. `names` is what is SAVED; `draft` is the box on screen.
  // Persisting every keystroke would store "M", "Mi", "Mil" in turn, and a half-typed name is exactly what
  // would then be painted at a door if the parent closed the app mid-word.
  const [draft, setDraft] = useId('');
  const [err, setErr] = useId('');
  useIdE(() => {
    if (!open) return;
    setBrings(!!(F && F.bringsChildren && F.bringsChildren(np)));
    setNames((F && F.myChildNames) ? F.myChildNames(np) : []);
    setDraft(''); setErr('');
  }, [open, np]);
  // ⚠ WHAT IS ON SCREEN IS WHAT IS ON DISK, and it is read back rather than assumed. `setMyChildNames`
  // returns the list it WOULD have stored and writes nothing when the app is PIN-locked (`_mayCache()` is
  // `!!sk`) or when storage is full — so setting state from its return value painted names that were not
  // saved and would be gone at the next open. Two answers, kept apart, because they are two different
  // things to tell somebody: `wanted` is what the engine accepted, `stored` is what came back off disk.
  const save = (list) => {
    const wanted = (F && F.setMyChildNames) ? F.setMyChildNames(np, list) : [];
    const stored = (F && F.myChildNames) ? F.myChildNames(np) : [];
    setNames(stored);
    return { wanted, stored };
  };
  const has = (list, n) => list.some(x => x.toLowerCase() === n.toLowerCase());
  const add = () => {
    const n = draft.trim();
    if (!n) return;
    const { wanted, stored } = save([...names, n]);
    setDraft('');
    // THREE OUTCOMES, NOT TWO, and the middle one is the whole reason this was rewritten: a locked phone
    // used to show the name added AND an error saying it was a duplicate, at the same time, and then lose it.
    // Fix the control, not the label — and when the control genuinely could not act, say which one it was.
    setErr(has(stored, n) ? ''
      : has(wanted, n) ? 'That didn’t save. Unlock the app with your PIN and try again.'
      : 'That name is already on the list, or the list is full.');
  };
  const drop = (n) => { save(names.filter(x => x !== n)); setErr(''); };
  const flip = () => {
    const next = !brings;
    setBrings(!!(F && F.setBringsChildren && F.setBringsChildren(np, next)));
  };
  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px 12px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, letterSpacing: '-.4px' }}>Children at church</h1>
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '14px 18px 30px' }}>
        <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, overflow: 'hidden', boxShadow: 'var(--shadow)', marginBottom: 14 }}>
          <NotifToggleRow icon="child" accent="var(--sage)" label="I bring children to church"
            sub="Shows a “We’re here” button when your church’s children’s work is on"
            on={brings} onFlip={flip} />
        </div>
        {brings ? (
          <React.Fragment>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '4px 4px 9px' }}>WHO YOU BRING</div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, overflow: 'hidden', boxShadow: 'var(--shadow)', marginBottom: 14 }}>
              {names.map(n => (
                <div key={n} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '13px 16px', borderTop: '1px solid var(--line-2)' }}>
                  <div style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n}</div>
                  <button onClick={() => drop(n)} aria-label={'Remove ' + n}
                    style={{ flexShrink: 0, padding: '7px 12px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5 }}>Remove</button>
                </div>
              ))}
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '13px 16px', borderTop: '1px solid var(--line-2)' }}>
                <input value={draft} onChange={e => { setDraft(e.target.value.slice(0, 40)); setErr(''); }} aria-label="A child’s name" placeholder="A child’s name"
                  style={{ flex: 1, minWidth: 0, padding: '9px 11px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'var(--font-ui)', fontSize: 14.5 }} />
                <button onClick={add} disabled={!draft.trim()}
                  style={{ flexShrink: 0, padding: '9px 14px', borderRadius: 11, border: 'none', cursor: draft.trim() ? 'pointer' : 'default', opacity: draft.trim() ? 1 : 0.5, background: 'var(--sage)', color: 'var(--on-accent, #fff)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13 }}>Add</button>
              </div>
            </div>
            {err ? <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--clay-ink)', margin: '0 6px 12px', lineHeight: 1.45 }}>{err}</div> : null}
          </React.Fragment>
        ) : null}
        {/* THE PROMISE, AND IT IS A TRUE ONE — asserted on the transport, not on this sentence. Nothing on
            this sheet reaches a relay: scripts/a-parents-children-stay-on-their-own-phone.test.mjs runs the
            shipped setters with every publishing path replaced by a proxy that throws. */}
        <p style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.55, margin: '8px 6px 0' }}>
          These names stay on this {(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser')}. Your church is never sent them, and nobody else can see them. They are shown, on screen, only to the person checking your children in — and only when you hold up the code.
        </p>
        {/* AND THE HONEST BOUNDARY. This list is DELIBERATELY KEPT when the app is PIN-locked, closed, or the
            church is left: clearCommunityCache's KEEP_PREFIX exempts bringkids/mykidnames/arrivedat, and
            _forgetChurch keeps them too (owner ruling 2026-09-12 — a parent at the door with an empty card is
            the worse failure; pinned by scripts/locked-boot-wipe.test.mjs DELIBERATE_KEEPS). This paragraph
            used to say the lock CLEARS the list, which was false. It now says what is true: the names stay
            until the parent removes them. Do not "fix" it the other way by making the wipe clear the list. */}
        <p style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.55, margin: '10px 6px 0' }}>
          These names stay on this {(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? 'phone' : 'browser')} until you remove them, even if you lock the app. Remove them here whenever you like.
        </p>
      </div>
    </Overlay>
  );
}
window.ChildrenAtChurchSheet = ChildrenAtChurchSheet;

// How long the Family sheet waits for the church's first answer before showing what it knows (see `answered`).
const FAMILY_WAIT_MS = 12000;
function FamilySheet({ open, onClose, ctx }) {
  const F = window.Fellowship;
  const me = (F && F.myPubkey) || null;
  const [kids, setKids] = useId(() => (F && F.myChildren ? F.myChildren(ctx.church && ctx.church.npub) : []));
  const [stage, setStage] = useId('list');     // 'list' | 'name' | 'reveal'
  const [name, setName] = useId('');
  const [busy, setBusy] = useId(false);
  const [err, setErr] = useId('');
  const [made, setMade] = useId(null);          // { childPub, mnemonic, npub, name }
  // ONE KEY PER CHILD, HOWEVER MANY ATTEMPTS IT TAKES. The child's key used to be minted inside
  // createChildAccount, and the only retry this screen offered was to call it again — so a parent who tapped
  // "Create the account" a second time after a failed publish got a SECOND account for the same child: two
  // guardian requests for the steward to judge, and the first account unrecoverable, because its recovery
  // words were never shown. The key is minted here and held across attempts instead. AUDIT-2026-08-29.
  // It is held in the MODULE global above, not in this component's state: this sheet is unmounted the moment
  // it is closed, and component state took the key with it. See the note there. AUDIT-2026-08-30.
  const mintSeed = () => { try { return (window.TrinityIdentity.makeInvite() || {}).mnemonic || ''; } catch (e) { return ''; } };
  const guardians = (ctx.safeguard && ctx.safeguard.guardians) || {};
  // a link is "done" if the steward initiated it (viaSteward — the notice IS the confirmation) OR the church's
  // guardians map lists me (my own self-request was confirmed). Only a still-pending SELF-request shows "waiting".
  // `linked` (2026-10-01): the church's whole-list notice names this child — the church's own answer, so it is done.
  const confirmed = (k) => !!(k && (k.viaSteward || k.linked || (guardians[k.child] || []).includes(me)));
  // HAS THE CHURCH ANSWERED YET? Until it has — a whole-list notice applied, or the rebuild of this parent's own
  // requests finished — an empty list means "not known yet", not "no children". Saying "no children linked …
  // you can make one below" then invited a second account for a child whose link simply had not arrived.
  // Bounded: after FAMILY_WAIT_MS with no answer the sheet says it could not reach the church — and still not
  // "make one below", which is only said once the church has genuinely answered that there are none.
  const answeredNow = () => !F || !F.familyAnswered || !!F.familyAnswered(ctx.church && ctx.church.npub);
  const [answered, setAnswered] = useId(answeredNow);
  const [waitedOut, setWaitedOut] = useId(false);
  const [asks, setAsks] = useId(0);   // how many times this sheet has asked again (Try again restarts the wait)
  const refreshKids = () => { setKids(F && F.myChildren ? F.myChildren(ctx.church && ctx.church.npub) : []); setAnswered(answeredNow()); };
  // the engine fires these when a notice changes the links or a rebuild finishes, so the list follows without a reload
  useIdE(() => {
    const f = () => refreshKids();
    const evs = ['trinity-guardian-added', 'trinity-guardian-removed', 'trinity-family-changed'];
    evs.forEach(n => window.addEventListener(n, f));
    return () => { evs.forEach(n => window.removeEventListener(n, f)); };
  }, []);
  useIdE(() => {
    const t = setTimeout(() => setWaitedOut(true), FAMILY_WAIT_MS);
    return () => clearTimeout(t);
  }, [asks]);
  // TRY AGAIN — what Home + reopen did on the phone (device round 2026-10-01): re-subscribe and re-fetch, through
  // the app's reconnect scheduler (ctx.reconnectNow). The sheet goes back to "Checking…" for the same bounded
  // wait, so the tap visibly does something and nothing claims an answer that has not come.
  const tryAgain = () => { setWaitedOut(false); setAsks(n => n + 1); try { if (ctx.reconnectNow) ctx.reconnectNow(); } catch (e) {} };
  const create = async () => {
    const n = name.trim(); if (!n) { setErr('Enter the child’s name.'); return; }
    setBusy(true); setErr('');
    try {
      // reuse the key from a failed attempt at this same child; mint one only for a child we have not tried yet
      const cp = (ctx.church && ctx.church.npub) || '';
      const held = (_familyPendingKey.church === cp && _familyPendingKey.name === n && _familyPendingKey.mnemonic) ? _familyPendingKey.mnemonic : '';
      const seed = held || mintSeed();
      const r = await F.createChildAccount(ctx.church.npub, n, { mnemonic: seed });
      // DO NOT REVEAL TWELVE WORDS FOR AN ACCOUNT THAT DOES NOT EXIST. The engine now says which of its
      // documents actually landed. On a bad link the parent used to copy the words down, set up the child's
      // phone, and find a row reading "Waiting for steward to confirm" for ever — the words are shown once
      // and stored nowhere, so a false success is unrecoverable. AUDIT-2026-08-29.
      if (r && r.ok === false) {
        // HOLD THE KEY, so "try again" finishes this same account instead of starting another. (Belt and
        // braces: if the engine had to mint its own — no key minter on this device — keep the one it used.)
        // In the module global, so closing this sheet does not throw the key away — see the note above it.
        _familyPendingKey.church = cp;
        _familyPendingKey.name = n;
        _familyPendingKey.mnemonic = (r && r.mnemonic) || seed;
        const p = r.published || {};
        const w = r.why || {};   // which KIND of failure, per document — see the !p.join branch below
        // WHAT THE COPY MAY PROMISE. "This finishes the same account" is true for as long as the app is
        // running, and false once it has been closed and reopened — the key is held in memory on purpose
        // (see the module note). So the promise is stated with its boundary attached rather than flatly, and
        // the parent is told what to do if they have already closed it. CLAUDE.md rule 4.
        const RETRY = ' Try again in a moment — while the app stays open this finishes the same account rather than starting another. ' +
          'If you have already closed the app since it failed, ask your steward before trying again: starting over would give your child a second account.';
        // ⚠ AND "NOTHING HAS BEEN SET UP YET" IS ONLY TRUE FOR ONE OF THE THREE FAILURES. This branch alone
        // omitted RETRY, reasoning that nothing reached any relay so a fresh attempt is safe whether or not
        // the app was restarted. That holds for `not-sent` (no socket was opened) and for `refused` (a box
        // read it and said no). It is FALSE for `unconfirmed`: nobody answered inside the ack window, the
        // join is signed and on the wire, and it may already be on the relay. A parent told nothing exists
        // closes the app, tries again, and her daughter now has TWO accounts — one invisible, unrecoverable,
        // with twelve words nobody has ever seen — and her steward has two guardian requests for one child.
        // Found by the verification pass of 2026-09-15.
        const joinMayHaveLanded = (w && w.join) === 'unconfirmed';
        setErr(!p.join
          ? (joinMayHaveLanded
            ? 'We couldn’t confirm that reached your church, so we can’t say whether the account was created.' + RETRY
            // Nothing reached any relay, so there is no half-made account to finish and no promise to keep:
            // a fresh attempt here is safe whether or not the app was restarted.
            : 'Couldn’t reach your church’s relay, so the account wasn’t created. Check you’re online and try again — nothing has been set up yet.')
          : !p.name
            ? 'The account was created but your church can’t see who it belongs to yet — your steward needs the child’s name to confirm the link.' + RETRY
            // The request is the ONLY thing that ever asks a steward to confirm the link, nothing re-sends it,
            // and it is the likeliest of the documents to fail — it alone is signed by the parent's key. Left
            // out of the success check, this case told the parent it had worked and the row then read
            // "Waiting for steward to confirm" for ever. AUDIT-2026-08-29.
            : 'Your child’s account is set up, but your steward hasn’t been asked to confirm you as their parent yet.' + RETRY);
        setBusy(false);
        return;
      }
      // this child is done — the next one gets a key of their own
      _familyPendingKey.church = ''; _familyPendingKey.name = ''; _familyPendingKey.mnemonic = '';
      setMade(r); setStage('reveal'); refreshKids();
    }
    catch (e) { setErr((e && e.message) || 'Couldn’t set up the account — please try again.'); }
    setBusy(false);
  };
  const inviteUrl = made ? inviteUrlFor(made.mnemonic, ctx) : '';
  const qrSvg = (made && window.TrinityIdentity && window.TrinityIdentity.qrSVG) ? window.TrinityIdentity.qrSVG(inviteUrl) : '';
  const words = made ? made.mnemonic.split(/\s+/) : [];
  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 16px 12px' }}>
          <IconBtn name="chevL" onClick={() => { if (stage === 'list') onClose(); else { setStage('list'); setMade(null); setName(''); setErr(''); } }} />
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>{stage === 'reveal' ? 'Set up the child’s device' : stage === 'name' ? 'Add a child' : 'Children’s accounts'}</span>
          <div style={{ width: 38 }} />
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '8px 18px 30px' }}>
        {stage === 'list' ? (
          <React.Fragment>
            <div style={{ display: 'flex', gap: 11, padding: 14, borderRadius: 16, background: 'color-mix(in oklab, var(--sage) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--sage) 30%, transparent)', marginBottom: 16 }}>
              <Icon name="shield" size={20} color="var(--sage)" style={{ flexShrink: 0, marginTop: 1 }} />
              <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5 }}>{(kids.length === 0 || kids.some(k => !k.viaSteward))
                ? 'You set up the account and keep its recovery words. Once your steward confirms the link, the account is marked as a child — they’ll only see child-safe groups, and only you and cleared leaders can message them privately.'
                : 'Your steward linked you as this child’s parent. You can message them privately, and they only see child-safe groups. If your church runs check-in, a leader signs children in and out at the door on the church’s own device — there is nothing for you to do in the app.'}</div>
            </div>
            {kids.length ? kids.map(k => (
              <div key={k.child} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', marginBottom: 10 }}>
                <div style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="pray" size={20} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{k.name}</div>
                  <div style={{ fontSize: 12.5, color: confirmed(k) ? 'var(--sage)' : 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Icon name={confirmed(k) ? 'check' : 'shield'} size={12} color="currentColor" /> {k.viaSteward ? 'Linked by your steward' : confirmed(k) ? 'Linked & protected' : 'Waiting for steward to confirm'}</div>
                </div>
              </div>
            )) : !answered ? <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: '24px 16px', fontSize: 14, lineHeight: 1.5 }}>
              {waitedOut ? <React.Fragment>
                <div style={{ fontWeight: 700, color: 'var(--ink-2)', marginBottom: 6 }}>Couldn’t reach your church just now</div>
                Any children linked to you will appear here once it answers.
                <div><button onClick={tryAgain} style={{ marginTop: 10, border: 'none', background: 'none', padding: '8px 12px', color: 'var(--ink-2)', textDecoration: 'underline', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer' }}>Try again</button></div>
              </React.Fragment> : <React.Fragment>
                <div style={{ fontWeight: 700, color: 'var(--ink-2)', marginBottom: 6 }}>Checking with your church…</div>
                Any children linked to you will appear here in a moment.
              </React.Fragment>}
            </div> : <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: '24px 16px', fontSize: 14, lineHeight: 1.5 }}>
              {/* "No children set up yet." full stop, read to a parent whose child DOES have an account and IS
                  linked at the church, as "nothing is set up for my son". Round 7: the parent said she would
                  have closed the app knowing no more than when she opened it. Say which case this is. */}
              <div style={{ fontWeight: 700, color: 'var(--ink-2)', marginBottom: 6 }}>No children linked to you yet</div>
              If your child already uses the app, ask a steward to link you — it appears here on its own once they do.
              If they have no account, you can make one below.
            </div>}
            <button onClick={() => { setStage('name'); setName(''); setErr(''); }} style={{ marginTop: 8, width: '100%', border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', padding: '13px', borderRadius: 14, fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}><Icon name="plus" size={17} color="var(--on-clay)" /> Add a child</button>
          </React.Fragment>
        ) : stage === 'name' ? (
          <React.Fragment>
            <label style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '6px 0 8px' }}>CHILD’S NAME</label>
            <input value={name} autoFocus onChange={e => { setName(e.target.value.slice(0, 24)); setErr(''); }} onKeyDown={e => { if (e.key === 'Enter') create(); }} placeholder="e.g. Sam Carter" style={{ width: '100%', boxSizing: 'border-box', height: 52, border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface)', padding: '0 16px', fontSize: 17, fontFamily: 'var(--font-ui)', fontWeight: 600, color: 'var(--ink)', outline: 'none', boxShadow: 'var(--shadow)' }} />
            <p style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '12px 2px 0', lineHeight: 1.5 }}><b>Only if they don’t already have one.</b> This makes a brand-new account for your child in <b>{(ctx.church && ctx.church.name) || 'your church'}</b>. You’ll get its recovery words on the next screen — keep them safe; they’re the only way to restore the account. If they already use the app on their own phone, don’t do this — ask a steward to link you to it instead, or they will end up with two accounts and only one of them known to the church.</p>
            {err ? <div style={{ fontSize: 13, color: 'var(--clay-ink)', marginTop: 10 }}>{err}</div> : null}
            <button onClick={create} disabled={busy || !name.trim()} style={{ marginTop: 20, width: '100%', border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', padding: '13px', borderRadius: 14, fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)', opacity: (busy || !name.trim()) ? 0.6 : 1 }}>{busy ? 'Setting up…' : 'Create the account'}</button>
          </React.Fragment>
        ) : (
          <React.Fragment>
            <div style={{ display: 'flex', gap: 11, padding: 14, borderRadius: 16, background: 'color-mix(in oklab, var(--gold) 11%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 30%, transparent)', marginBottom: 18 }}>
              <Icon name="shield" size={20} color="#8a6717" style={{ flexShrink: 0, marginTop: 1 }} />
              <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5 }}><b style={{ color: 'var(--ink)' }}>Save these 12 words.</b> They’re the only way to restore <b>{made && made.name}</b>'s account. Write them on paper and keep them safe — they’re shown once.</div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 18 }}>
              {words.map((w, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '9px 10px', borderRadius: 11, background: 'var(--surface)', border: '1px solid var(--line)' }}>
                  <span style={{ fontSize: 10.5, color: 'var(--ink-3)', fontFamily: 'var(--mono, monospace)', minWidth: 14 }}>{i + 1}</span>
                  <span style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>{w}</span>
                </div>
              ))}
            </div>
            <button onClick={() => {
              // "COPIED" MUST MEAN COPIED. Audit 2026-09-02 #13. This toasted the reassurance whether or not
              // the write happened — and swallowed the failure — for the ONE screen that shows a child's
              // twelve words once. A parent who reads "copied", closes the sheet and finds an empty
              // clipboard has lost that account. Same shape as the working control at :879.
              if (!navigator.clipboard) { ctx.toast('This phone won’t let the app copy — write the words down instead', { error: true }); return; }
              navigator.clipboard.writeText(made.mnemonic)
                .then(() => ctx.toast('Recovery words copied — store them safely'))
                .catch(() => ctx.toast('Couldn’t copy — write the words down instead', { error: true }));
            }} style={{ width: '100%', border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', padding: '11px', borderRadius: 13, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)', marginBottom: 22 }}>Copy the 12 words</button>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '0 4px 10px' }}>HAND IT TO THE CHILD’S DEVICE</div>
            {/* "TrinityOne's camera" sent a parent hunting for an in-app scanner that does not exist and was
                never meant to: a fresh install offers only the device-TRANSFER scanner, which expects a live
                mutually-verified exchange with another running phone, so the child's phone sat showing its own
                code waiting for a partner that never came. The intended route is the phone's OWN camera — the
                code is a link, and the app reads the seed from its fragment. Reported 2026-07-28.
                Still imperfect, and recorded on the roadmap: the link lives at "/" while the app only claims
                "/join", so the camera opens it in the BROWSER rather than the installed app. Routing it through
                /join is not the fix — that path deliberately refuses an invite, because an invite REPLACES the
                device identity. A child with the app installed should use the 12 words instead, which is why
                they are offered here as an equal route rather than a footnote. */}
            {/* THE APP COULD ALWAYS READ THIS CODE. The restore screen's "Someone set this up for me" hands
                whatever it scans to seedFromScan(), which parses exactly the link this QR carries — and the
                parent was told instead to transcribe twelve words onto a second phone, in a hall, with a
                child waiting. The easy route existed and nobody was pointed at it. So: the installed-app
                route leads, because a church onboarding a family has just had them install the app.
                Order matters here; see scripts/child-handoff-route.test.mjs, which proves the recommended
                route works by driving inviteUrlFor() and seedFromScan() against each other. */}
            <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.55, margin: '0 2px 14px' }}>If your child already has TrinityOne on their phone, open it there and choose <b>“I’ve used it before” → “Someone set this up for me”</b>, then point their camera at this code. It signs them in as <b>{made && made.name}</b> and joins them to {(ctx.church && ctx.church.name) || 'your church'} — nothing to type.</p>
            <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.55, margin: '0 2px 14px' }}>If the app isn’t on their phone yet, open its <b>normal camera app</b> and point it at this code instead. That opens TrinityOne in the browser — it works, but if you install the app later you’ll sign in again with the 12 words above, so keep them.</p>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 18 }}>
              <div style={{ width: 220, height: 220, background: '#fff', borderRadius: 18, padding: 12, boxShadow: 'var(--shadow)', boxSizing: 'border-box' }} dangerouslySetInnerHTML={{ __html: qrSvg }} />
            </div>
            <button onClick={() => { setStage('list'); setMade(null); setName(''); }} style={{ width: '100%', border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', padding: '13px', borderRadius: 14, fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Done</button>
          </React.Fragment>
        )}
      </div>
    </Overlay>
  );
}
window.FamilySheet = FamilySheet;
