// screens-chat.jsx — "Chat" tab: anonymous church + life-group messaging over Nostr.
// UI is wired; transport is mock for now. Identity is REAL when lib/identity.js has
// derived a key (window.TrinityIdentity), otherwise falls back to the mock identity.
const { useState: useC, useEffect: useCE, useRef: useCR } = React;

// Giving is controlled PER CHURCH by the steward (they enable it + bring their own payment gateway).
// The member app shows the Giving tab only when the active church has turned it on (church.giving),
// published on the church profile over the relay. TrinityOne is the platform; the church operates giving.

// reflect the live (real-or-mock) anonymous identity; re-render on regeneration
function useIdentity() {
  const [, force] = useC(0);
  useCE(() => {
    const h = () => force(x => x + 1);
    window.addEventListener('trinity-identity', h);
    window.addEventListener('trinity-profiles', h);
    return () => { window.removeEventListener('trinity-identity', h); window.removeEventListener('trinity-profiles', h); };
  }, []);
  return (window.TrinityIdentity && window.TrinityIdentity.current) || window.TrinityData.CHAT_IDENTITY;
}
// the current user's chosen display name (kind-0) or the anonymous handle
// The CHOSEN name, or '' — no invented pseudonym behind it (2026-07-30). hasName() is the honest question;
// it used to be asked as `myName(id) === id.handle`, which only worked while the fallback was itself a name.
// F17 (AUDIT-2026-07-28), fixed 2026-07-30. The unread marks used to live at plain `trinityone.chatSeen`,
// which the locked-boot wipe deletes with nothing able to restore it — so setting a PIN made every conversation
// read as unread again, permanently. They now live in the mydata namespace, which MyData syncs to the relay
// (encrypted, self-sealed) and restores on unlock. Still WIPED locally: the map is keyed by group slug
// ('prayer', 'youth') and the same wipe clears the cached group docs, so keeping it would hand a seized locked
// phone the church's group names. See FORCE_WIPE in src/fellowship.src.js.
//
// Read/written in ONE place each so the location is stated once. window.MyData may not exist yet on a cold
// first paint, so both fall back to the bare localStorage key rather than throwing.
// THE "NOT A MINOR" ANSWER IS CACHED PER CHURCH AND ACCOUNT, NEVER GLOBALLY. It used to live under one key, so an adult
// answer from church A (or from the previous person on a shared device) was the first frame in church B: a young person
// saw link previews and adults-only rooms until the engine re-answered. No scope (no church npub, or no signed-in key)
// means no cache, which means "assume a minor". The legacy un-scoped key is never read again.
function _minorCacheKey(np) {
  var me = ''; try { me = (window.Fellowship && window.Fellowship.myPubkey) || ''; } catch (e) {}
  return (np && me) ? 't1.assumeMinor:' + np + ':' + me : null;
}
function _minorCacheGet(np) {
  try { var k = _minorCacheKey(np); return k ? sessionStorage.getItem(k) !== 'false' : true; } catch (e) { return true; }
}
function _minorCacheSet(np, v) {
  try { var k = _minorCacheKey(np); if (k) sessionStorage.setItem(k, String(!!v)); sessionStorage.removeItem('t1.assumeMinor'); } catch (e) {}
}

const CHATSEEN_KEY = 'data/chatseen';
function readChatSeen() {
  try { if (window.MyData && window.MyData.getDoc) { const d = window.MyData.getDoc(CHATSEEN_KEY); if (d && typeof d === 'object') return d; } } catch (e) {}
  return lsGet('trinityone.mydata:' + CHATSEEN_KEY, {}) || {};
}
function writeChatSeen(map) {
  try { if (window.MyData && window.MyData.putDoc) { window.MyData.putDoc(CHATSEEN_KEY, map); return; } } catch (e) {}
  lsSet('trinityone.mydata:' + CHATSEEN_KEY, map);
}
function myChosenName(id) { return ((window.Fellowship && window.Fellowship.myProfile && window.Fellowship.myProfile.name) || '').trim(); }
function hasName(id) { return !!myChosenName(id); }
function myName(id) { return myChosenName(id) || 'No name set'; }
// the current user's avatar (chosen symbol/monogram, or a deterministic default)
function myAvatar(id) {
  const FS = window.Fellowship;
  if (FS && FS.myPubkey && FS.displayFor) { const d = FS.displayFor(FS.myPubkey); if (d.av) return d.av; }
  return { kind: 'monogram', color: (id && id.color) || '#5E8C6A' };
}
function avOf(d) { return d.av || { kind: 'monogram', color: d.color || '#5E8C6A' }; }
// THE TAP THAT OPENS A MEMBER'S CARD: a function only for another member's real pubkey (never your own, never a
// blank), and only when the app supplied ctx.openMember. Undefined means the avatar is NOT a tap target.
function memberTapFor(ctx, pk, opts) {
  const me = window.Fellowship && window.Fellowship.myPubkey;
  return (typeof pk === 'string' && pk && pk !== me && ctx && typeof ctx.openMember === 'function') ? (opts ? () => ctx.openMember(pk, opts) : () => ctx.openMember(pk)) : undefined;
}

// avatar = profile picture if set, else a colored circle with the name's initial
function Avatar({ handle, color, size = 38, src, onTap }) {
  const [err, setErr] = useC(false);
  // SECURITY-AUDIT-2026-07-06 accent-mopup: handle/color/src come from an untrusted member profile.
  // src → data: image only (no remote beacon); color → hex/var() only (no url() smuggling into the gradient).
  const pic = safeImgUrl(src), col = safeCssColor(color);
  let node;
  if (pic && !err) {
    node = <img src={pic} alt="" onError={() => setErr(true)}
      style={{ width: size, height: size, borderRadius: 999, objectFit: 'cover', flexShrink: 0 }} />;
  } else {
    const word = (handle || 'Anonymous').split(' ').slice(-1)[0];
    node = (
      <div style={{
        width: size, height: size, borderRadius: 999, flexShrink: 0,
        background: `linear-gradient(150deg, ${col}, color-mix(in oklab, ${col} 60%, #16120c))`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: '#fff', fontWeight: 800, fontFamily: 'var(--font-display)', fontSize: size * 0.4,
      }}>{(word[0] || '?').toUpperCase()}</div>
    );
  }
  if (typeof onTap !== 'function') return node;
  // A TAPPABLE avatar (opens the member card), same contract as UserAvatar's onTap: stops the click so a row
  // behind it does not also fire. Absent onTap, the output is exactly the disc it always was.
  const go = (e) => { if (e && e.stopPropagation) e.stopPropagation(); onTap(e); };
  return <span role="button" tabIndex={0} aria-label={'View ' + (handle || 'member') + '\'s profile'} onClick={go}
    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { if (e.preventDefault) e.preventDefault(); go(e); } }}
    style={{ display: 'inline-flex', lineHeight: 0, flexShrink: 0, borderRadius: 999, cursor: 'pointer' }}>{node}</span>;
}

// ── Identity manager sheet (anonymous Nostr key: recovery / restore / steward invite) ──
function NostrSheet({ open, onClose, ctx, initialPane }) {
  const id = useIdentity();
  const [relayList, setRelayList] = useC(null);   // live relay status from the transport
  const [pane, setPane] = useC('main');      // main | recovery | restore | invite
  const [words, setWords] = useC(null);      // revealed recovery phrase
  const [restoreText, setRestoreText] = useC('');
  const [invite, setInvite] = useC(null);    // {mnemonic, profile}
  const [nameInput, setNameInput] = useC('');
  const [avInput, setAvInput] = useC(null);   // editable mark in the profile pane
  const ID = window.TrinityIdentity;
  const FS = window.Fellowship;

  useCE(() => {
    if (!open) return;
    setPane(initialPane || 'main'); setWords(null); setRestoreText('');
    setInvite(null);   // L4: friend invites no longer mint an identity — the invite pane shows a join link (joinLinkFor)
    setNameInput((FS && FS.myProfile && FS.myProfile.name) || '');
    setAvInput(myAvatar(id));
  }, [open]);

  const saveProfile = async () => {
    if (!(FS && FS.setProfile)) { ctx.toast('Chat transport not ready'); return; }
    const r = await FS.setProfile({ name: nameInput, av: avInput || undefined });
    if (!(r && r.queued)) ctx.toast(nameInput.trim() ? 'Profile saved' : 'Name cleared');   // queued: setProfile has said it is waiting
    setPane('main');
  };

  // poll real relay connection status while the sheet is open
  useCE(() => {
    if (!open) return;
    if (!(window.Fellowship && window.Fellowship.relayStatus)) { setRelayList(window.TrinityData.RELAYS); return; }
    let live = true;
    const load = () => window.Fellowship.relayStatus().then(r => { if (live) setRelayList(r); }).catch(() => {});
    // PERF (audit 2026-07-24): relayStatus() DIALS a throwaway WebSocket per relay per tick. At 4s, with two
    // relays, that is two TLS+WS handshakes every 4 seconds — on 2G a handshake takes longer than the
    // interval, so the radio never idles. Slower, and only while the sheet is actually visible.
    load(); const iv = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState === 'visible') load(); }, 30000);
    window.addEventListener('trinity-relays', load);
    return () => { live = false; clearInterval(iv); window.removeEventListener('trinity-relays', load); };
  }, [open]);
  // THERE WAS AN `addRelay` HERE and it was never rendered — no input, no button, nothing on any screen
  // called it. It accepted `ws://` as readily as `wss://`, i.e. an unencrypted socket to any host a member
  // typed. TrinityOne relays are a closed network (reference/DOMAIN.md) and a member gets their church's
  // relay by joining the church, so there is nothing for this to do. Deleted 2026-09-01 with its unused
  // `relayInput` state; the relay LIST above still renders, and FS.addRelay itself is untouched.

  const copyNpub = () => { if (ID && ID.copyNpub) ID.copyNpub(); else if (navigator.clipboard) navigator.clipboard.writeText(id.npub).catch(() => {}); ctx.toast('Public key copied'); };
  // A NEW IDENTITY IS IRREVERSIBLE — regenerate() clears the stored key and writes a fresh mnemonic, so the
  // old account (and everything signed with it) is gone. This sat beside "Copy npub" as an equally small
  // secondary button, one tap, no confirmation. Ask first, and say plainly what is lost.
  const [confirmNew, setConfirmNew] = React.useState(false);
  const regen = async () => { setConfirmNew(false); if (ID && ID.regenerate) { await ID.regenerate(); ctx.toast('New identity created — your old one is gone'); } };
  const reveal = async () => { if (ID && ID.exportMnemonic) { const m = await ID.exportMnemonic(); setWords(m ? m.split(' ') : []); } };
  const doRestore = async () => {
    try { await ID.importMnemonic(restoreText); ctx.toast('Identity restored'); setPane('main'); }
    catch (e) { ctx.toast(e.message || 'Invalid recovery phrase'); }
  };
  const startInvite = () => setPane('invite');   // L4: no identity minted — the pane renders a join link
  const copyText = (t, msg) => { if (navigator.clipboard) navigator.clipboard.writeText(t).catch(() => {}); ctx.toast(msg); };

  const Header = ({ title, back }) => (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
        {back ? <IconBtn name="chevL" onClick={() => setPane('main')} size={19} style={{ height: 34, minWidth: 34, borderRadius: 11 }} />
          : <div style={{ width: 38, height: 38, borderRadius: 12, background: 'var(--clay-soft)', color: 'var(--clay-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="shield" size={21} /></div>}
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700 }}>{title}</div>
      </div>
      <IconBtn name="x" onClick={onClose} />
    </div>
  );
  const rowBtn = (icon, label, sub, onClick, tone) => (
    <button onClick={onClick} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '13px 14px', borderRadius: 14,
      border: '1px solid var(--line)', background: 'var(--surface-2)', cursor: 'pointer', color: tone || 'var(--ink)', textAlign: 'left' }}>
      <Icon name={icon} size={20} color={tone || 'var(--ink-2)'} />
      <div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 14.5 }}>{label}</div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{sub}</div></div>
      <Icon name="chevR" size={17} color="var(--ink-3)" />
    </button>
  );

  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="90%">
      {pane === 'main' && <React.Fragment>
        <Header title="Your identity" />
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '4px 0 16px', textWrap: 'pretty' }}>
          Chat runs on <b style={{ color: 'var(--ink)' }}>Nostr</b> — no email, no phone, no account. Just a key on your device. Your church sees a friendly handle, never you.
        </p>
        <div style={{ borderRadius: 18, padding: 16, background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <UserAvatar av={myAvatar(id)} name={myName(id)} size={52} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>{myName(id)}</div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: 4, background: 'var(--clay-soft)', color: 'var(--clay-ink)', padding: '3px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 700 }}>
                <Icon name="shield" size={12} /> {hasName(id) ? 'TrinityOne member' : 'No name set'}</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 9, marginTop: 14 }}>
            <button onClick={copyNpub} style={miniBtn()}><Icon name="copy" size={15} /> Copy npub</button>
            <button onClick={() => setConfirmNew(true)} style={miniBtn()}><Icon name="refresh" size={15} /> New identity</button>
            {confirmNew ? (
              <div style={{ marginTop: 10, padding: '11px 13px', borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--clay)' }}>
                <div style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.5, marginBottom: 9 }}>Start again with a new identity? Your current one — and everything you've posted with it — <b>cannot be recovered</b> unless you've saved its recovery words.</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={regen} style={{ ...miniBtn(), borderColor: 'var(--clay)', color: 'var(--clay-ink)' }}>Yes, start again</button>
                  <button onClick={() => setConfirmNew(false)} style={miniBtn()}>Keep my identity</button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginBottom: 16 }}>
          {rowBtn('book', 'Help & guides', 'Simple guides — read aloud if you like', () => { onClose(); ctx.openHelp('index'); }, 'var(--clay)')}
          {rowBtn('pen', 'Display name', hasName(id) ? myChosenName(id) : 'Choose a name your church sees', () => setPane('profile'))}
          {rowBtn('key', 'Recovery phrase', 'Back up your 12 words — your only way to restore', () => setPane('recovery'))}
          {rowBtn('refresh', 'Restore an identity', 'Paste a 12-word phrase from another device', () => setPane('restore'))}
          {rowBtn('qr', 'Invite a member', 'Share a link to join your church', startInvite, 'var(--clay)')}
        </div>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '4px 0 9px' }}>RELAYS</div>
        {relayList === null ? <div style={{ fontSize: 13, color: 'var(--ink-3)', padding: '4px 2px 8px' }}>Checking…</div> : null}
        {relayList !== null && !(relayList || []).length ? (
          <div style={{ display: 'flex', gap: 9, padding: '12px 14px', borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 8 }}>
            <Icon name="globe" size={17} color="var(--ink-3)" style={{ flexShrink: 0, marginTop: 1 }} />
            <span style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.45 }}>No relay yet — join a church (scan its invite) and you’ll connect to its relay automatically.</span>
          </div>
        ) : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 8 }}>
          {(relayList || []).map(r => (
            <div key={r.url} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 14px', borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
              <Icon name="globe" size={17} color={r.status === 'on' ? 'var(--sage)' : 'var(--ink-3)'} />
              <span style={{ flex: 1, fontFamily: 'monospace', fontSize: 13.5, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.url}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 700, color: r.status === 'on' ? 'var(--sage)' : 'var(--ink-3)' }}>
                <span style={{ width: 7, height: 7, borderRadius: 999, background: r.status === 'on' ? 'var(--sage)' : 'var(--ink-3)' }} />{r.status === 'on' ? 'Connected' : 'Off'}</span>
            </div>
          ))}
        </div>
        {(relayList || []).length ? <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.45, padding: '0 2px 8px' }}>Relays are managed by the churches you’ve joined.</div> : null}
      </React.Fragment>}

      {pane === 'profile' && <React.Fragment>
        <Header title="Name & mark" back />
        <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.5, margin: '2px 0 16px' }}>
          Pick a name and a mark your church sees. Your church is people who know you — a real name helps them. There is still no email and no phone number, just a name on your key. Leave it blank and your church simply sees <b style={{ color: 'var(--ink)' }}>Member</b>.
        </p>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '0 0 8px' }}>DISPLAY NAME</div>
        <input value={nameInput} onChange={e => setNameInput(e.target.value)} maxLength={40} placeholder="e.g. Maria from Tuesday group"
          style={{ width: '100%', boxSizing: 'border-box', height: 50, padding: '0 14px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface-2)', outline: 'none', fontSize: 16, color: 'var(--ink)', fontFamily: 'var(--font-ui)', marginBottom: 20 }} />
        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '0 0 12px' }}>YOUR MARK</div>
        <AvatarPicker value={avInput || { kind: 'monogram', color: id.color }} name={nameInput} onChange={setAvInput} />
        <button onClick={saveProfile} style={{ ...primaryBtn(), marginTop: 18 }}><Icon name="check" size={18} stroke={2.4} color="#fff" /> Save profile</button>
      </React.Fragment>}

      {pane === 'recovery' && <React.Fragment>
        <Header title="Recovery phrase" back />
        <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start', background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 28%, transparent)', borderRadius: 14, padding: '12px 14px', marginBottom: 14 }}>
          <Icon name="lock" size={18} color="var(--clay-ink)" />
          <div style={{ fontSize: 13, color: 'var(--clay-ink)', lineHeight: 1.45, fontWeight: 600 }}>These 12 words <b>are</b> your identity & wallet. Anyone with them controls it. Write them down offline — never share or screenshot them.</div>
        </div>
        {!words ? (
          <button onClick={reveal} style={primaryBtn()}><Icon name="key" size={18} color="#fff" /> Reveal my 12 words</button>
        ) : words.length === 0 ? (
          <div style={{ textAlign: 'center', color: 'var(--ink-3)', fontSize: 13.5, padding: 20 }}>No phrase stored on this device (web preview uses a temporary key).</div>
        ) : (
          <React.Fragment>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
              {words.map((w, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderRadius: 11, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-3)', width: 16 }}>{i + 1}</span>
                  <span style={{ fontFamily: 'monospace', fontSize: 16, color: 'var(--ink)' }}>{w}</span>
                </div>
              ))}
            </div>
            <button onClick={() => copyText(words.join(' '), 'Phrase copied — store it safely')} style={miniBtn()}><Icon name="copy" size={15} /> Copy phrase</button>
            <button onClick={() => setPane('main')} style={{ ...primaryBtn(), marginTop: 10 }}><Icon name="check" size={18} stroke={2.4} color="#fff" /> I’ve saved it</button>
          </React.Fragment>
        )}
      </React.Fragment>}

      {pane === 'restore' && <React.Fragment>
        <Header title="Restore an identity" back />
        <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.5, margin: '2px 0 12px' }}>Paste the 12-word recovery phrase. This replaces the identity on this device.</p>
        <textarea value={restoreText} onChange={e => setRestoreText(e.target.value)} rows={3} placeholder="word1 word2 word3 …"
          style={{ width: '100%', boxSizing: 'border-box', resize: 'none', padding: '12px 14px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface-2)', outline: 'none', fontFamily: 'monospace', fontSize: 16, color: 'var(--ink)', lineHeight: 1.5, marginBottom: 12 }} />
        <button disabled={!restoreText.trim()} onClick={doRestore} style={{ ...primaryBtn(), opacity: restoreText.trim() ? 1 : .5 }}><Icon name="refresh" size={18} color="#fff" /> Restore identity</button>
      </React.Fragment>}

      {pane === 'invite' && <React.Fragment>
        <Header title="Invite a member" back />
        {/* SECURITY-AUDIT-2026-07-06 L4: a friend invite is a JOIN LINK, not a handed-over identity. */}
        <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.5, margin: '2px 0 14px' }}>Share this so a friend can join {(ctx.church && ctx.church.name) || 'your church'}. They open it, set up their <b>own</b> private key on their phone, and follow the church — you approve them in Members if you require it.</p>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
          <div style={{ background: '#fff', padding: 12, borderRadius: 18, boxShadow: 'var(--shadow)', width: 196, height: 196 }}
            dangerouslySetInnerHTML={{ __html: ID.qrSVG(joinLinkFor(ctx)) }} />
        </div>
        <button onClick={() => copyText(joinLinkFor(ctx), 'Invite link copied')} style={miniBtn()}><Icon name="copy" size={15} /> Copy invite link</button>
      </React.Fragment>}
    </BottomSheet>
  );
}
function primaryBtn() {
  return { width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9, padding: 15,
    borderRadius: 15, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 16, fontFamily: 'var(--font-ui)' };
}
function miniBtn() {
  return { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '11px',
    borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer',
    color: 'var(--ink)', fontWeight: 700, fontSize: 13, fontFamily: 'var(--font-ui)' };
}

// ── telling a broadcast room apart, in words a churchwarden would say ──
//
// A broadcast room's ONLY signal in the room list was a pill reading "Broadcast". That names the mechanism
// rather than the thing, and it does not tell anybody the one fact they need before they tap: there will be
// no message box in there. So a member opened the room every church has, found nowhere to type, and the
// screen offered no account of itself. This says who speaks in the room instead — in the list, and again
// inside the room where the composer would be.
//
// It is deliberately not a warning. A broadcast room is the church speaking to everyone, which is a normal
// and useful thing for a church to have; it is not a restriction placed on the member, and it must not read
// as one. NOTHING HERE CHANGES WHO MAY POST — that is the relay's decision (BROADCAST in scripts/gateway.mjs)
// and it is correct. This is only about saying, plainly, what the room already is.
//
// `kind` itself is left exactly as it was, because three other things read it: the search filter matches on
// it (so a member who types "broadcast" still finds the room), ChatRoom's isBroadcast reads it, and the
// share sheet's `postable` filter excludes it case-insensitively. A separate label and a separate boolean
// are added alongside rather than replacing it.
const ROOM_KIND_LABEL = { Broadcast: 'From your church', Team: 'Team', Group: 'Group' };
const roomKindLabel = (g) => (g && ROOM_KIND_LABEL[g.kind]) || (g && g.kind) || 'Group';
// the icon the steward console has always used for a broadcast room, so the two surfaces agree
// A steward-chosen icon (validated against the allowlist on READ) wins; an absent or unknown one falls back to the kind's default.
const roomIcon = (g) => (g && window.roomIconOk && window.roomIconOk(g.icon)) || ((g && g.broadcast) ? 'send' : (g && g.team) ? 'shield' : (g && g.prayer) ? 'pray' : 'chat');

// ── group list (the Chat tab body) ──
function ChatScreen({ ctx }) {
  const D = window.TrinityData;
  const givingOn = false;   // Giving HIDDEN for the pilot — not surfaced yet (restore: !!(ctx.church && ctx.church.giving) && !(ctx.safeguard && ctx.safeguard.isMinor))
  const idParam = new URLSearchParams(location.search).get('identity'); // main|recovery|restore|invite
  const [nostr, setNostr] = useC(!!idParam);
  // The last few private conversations, shown in the list where conversations live — see the section below.
  // Same source the private inbox uses, so the two can never disagree about what exists.
  // ONE FEED, NOT A SECOND ONE. This opened its own subscribeDMs, which meant the app held TWO live private-
  // message subscriptions whenever Community was on screen and three with the inbox open — each replaying up
  // to a thousand encrypted messages and decrypting them, again on every foregrounding. subscribeDMs' own
  // comment calls the unbounded version a serious cost and the limit "a deliberate TRADE"; doubling it on the
  // thin connections this product is built for is not a trade anyone made.
  // app.jsx already holds one permanently to drive the unread dot, so read that instead.
  const dmThreads = ctx.dmThreads || [];
  const [, setDmDismissTick] = useC(0);
  const isDmDismissed = (thread) => {
    try {
      const stored = localStorage.getItem('trinityone.dmDismiss.' + thread.peer);
      if (!stored) return false;
      if (thread.cid && stored === thread.cid) return true;
      if (/^\d+$/.test(stored) && parseInt(stored, 10) >= thread.lastTs) return true;
      return typeof thread.preview === 'string' && thread.preview.startsWith('You: ');
    } catch (e) { return false; }
  };
  const dismissDm = (thread, e) => {
    if (e) e.stopPropagation();
    const val = thread.cid || String(Math.max(Math.floor(Date.now() / 1000), (thread.lastTs || 0) + 1));
    try { localStorage.setItem('trinityone.dmDismiss.' + thread.peer, val); } catch (e) {}
    setDmDismissTick(t => t + 1);
  };
  const chatParam = new URLSearchParams(location.search).get('chat'); // 'groups' | 'giving'
  const [view, setView] = useC(givingOn && chatParam === 'giving' ? 'giving' : 'groups');
  const id = useIdentity();
  const live = !!(window.Fellowship && window.Fellowship.subscribeGroups);
  const relayCount = live ? window.Fellowship.relays.length : D.RELAYS.filter(r => r.status === 'on').length;
  const [activity, setActivity] = useC({});   // gid -> { text, ts }
  const [unread, setUnread] = useC({});        // gid -> count
  const [q, setQ] = useC('');                  // chat search query
  const [searchOpen, setSearchOpen] = useC(false);   // search bar is hidden until Search is picked from the header's chevron menu
  // THE HEADER CHEVRON (owner decisions 2026-11-16): Messages (with its unread dot) stays in the bar; Search and
  // Profile fold behind ONE chevron, the same hook and parts as the Today header (app/header-more.jsx).
  const hm = useHeaderMore();
  // The Search item only ever OPENS the bar and never clears the query (the bar's own X closes it). The input's
  // autoFocus fires on mount only, so when the bar is ALREADY open focus has to be moved explicitly.
  const [searchFocusTick, setSearchFocusTick] = useC(0);
  useCE(() => {
    if (!searchFocusTick) return;
    try { const el = document.querySelector('[data-chat-search-input]'); if (el && el.focus) el.focus(); } catch (e) {}
  }, [searchFocusTick]);
  const [realGroups, setRealGroups] = useC([]); // the active church's REAL groups (steward console)
  const [cats, setCats] = useC([]);             // the church's group categories (named containers)
  const [collapsed, setCollapsed] = useC({});   // folded group categories — the member can collapse sections
  const CatLabel = ({ label, ck }) => (
    <button onClick={() => setCollapsed(c => ({ ...c, [ck]: !c[ck] }))} style={{ display: 'flex', alignItems: 'center', gap: 7, width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)' }}>
      <SectionLabel>{label}</SectionLabel>
      <span style={{ marginLeft: 'auto', marginBottom: 9, display: 'inline-flex', transition: 'transform .15s', transform: collapsed[ck] ? 'none' : 'rotate(90deg)' }}><Icon name="chevR" size={14} color="var(--ink-3)" /></span>
    </button>
  );
  const msgBuf = useCR([]);                     // recent messages buffer (for search)
  // KNOWN v1 FOLLOW-UP (edit-messages 2026-12-08): this buffer holds the RAW kind-1 events, so a search matches/shows the ORIGINAL
  // text of a message that was later edited. In-chat message search is not surfaced yet (phase 3); when it ships it must read the
  // edited text (the ChatRoom's edit stash / rebuilt message objects), not this buffer. Accepted, not fixed here.

  // read the active church's real group definitions (kind-30078) when it has an npub
  useCE(() => {
    if (!ctx.church || !ctx.church.npub || !(window.Fellowship && window.Fellowship.subscribeChurchGroups)) { setRealGroups([]); return; }
    setRealGroups(lsGet('trinityone.groups.' + ctx.church.npub, []));   // paint the group list instantly from cache (was a noticeable delay)
    return window.Fellowship.subscribeChurchGroups(ctx.church.npub, g => { setRealGroups(g); lsSet('trinityone.groups.' + ctx.church.npub, g); });
  }, [ctx.church && ctx.church.npub]);

  // read the church's group categories so we can section the list by them
  useCE(() => {
    if (!ctx.church || !ctx.church.npub || !(window.Fellowship && window.Fellowship.subscribeChurchCategories)) { setCats([]); return; }
    setCats(lsGet('trinityone.cats.' + ctx.church.npub, []));
    return window.Fellowship.subscribeChurchCategories(ctx.church.npub, c => { setCats(c); lsSet('trinityone.cats.' + ctx.church.npub, c); });
  }, [ctx.church && ctx.church.npub]);

  const accentFor = (s) => { const cs = ['var(--clay)', 'var(--sage)', 'var(--gold)', '#5360D6', '#C24B7A']; let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return cs[h % cs.length]; };
  // real, steward-defined groups when the church has them; otherwise the sample set for this church.
  // invite-only groups are hidden unless I'm on their member list (the relay also enforces posting).
  const myPub = window.Fellowship && window.Fellowship.myPubkey;
  // SAFEGUARDING: a child sees only child-safe groups. `isMinor` alone is not enough to decide that here.
  // It has no cache, defaults to FALSE, and waits on a 1.2s timer plus a relay round-trip — while this list
  // paints from its own cache immediately ("paint cached groups before the shared hub replays/answers"), so
  // a returning child had every adults-only room on screen, by name, before the app knew who was reading.
  // Verified 2026-08-29: the relay withholds a group's MESSAGES from a minor but serves the DEFINITION, so
  // the names are ours to hide. Transient on a good link; on a thin one, or offline, it lasts the session —
  // and thin links are what this product is for.
  //
  // So ask the engine, which distinguishes "this church says they are not a child" from "we have not heard",
  // and remembers the answer. Start from what we already know so nothing flickers.
  const [minorAns, setMinorAns] = React.useState(null);   // { np, v }: the answer AND which church it is for
  const assumeMinor = (minorAns && minorAns.np === (ctx.church && ctx.church.npub)) ? minorAns.v : _minorCacheGet(ctx.church && ctx.church.npub);
  // WHICH CHURCH has the engine answered for? Only the tour's Groups step reads it (data-tour-minor below): until
  // THIS church has answered, "not a child" is a guess, and the tour must not word the step on a guess (audit L3).
  // Keyed by npub, not a yes/no: this screen is not keyed by church, so a yes/no would carry the last church's
  // answer into the first frame after a switch (plan §12.2, §13).
  const [minorFor, setMinorFor] = React.useState(null);
  React.useEffect(() => {
    let live = true;
    const np = ctx.church && ctx.church.npub;
    if (!np || !(window.Fellowship && window.Fellowship.assumeMinor)) return;
    Promise.resolve(window.Fellowship.assumeMinor(np))
      .then(v => { if (live) { setMinorAns({ np: np, v: !!v }); setMinorFor(np); _minorCacheSet(np, v); } })
      .catch(() => { if (live) { setMinorAns({ np: np, v: true }); setMinorFor(np); } });
    return () => { live = false; };
  }, [ctx.church && ctx.church.npub, ctx.safeguard && ctx.safeguard.clearanceKnown, ctx.safeguard && ctx.safeguard.isMinor]);
  const iAmMinor = !!(ctx.safeguard && ctx.safeguard.isMinor) || assumeMinor;
  const churchGroups = React.useMemo(() => realGroups.length   // P8: don't re-map the group list on every render (e.g. member-count ticks) — only when its inputs change
    ? realGroups
        .filter(g => g.visibility !== 'invite' || (Array.isArray(g.members) && myPub && g.members.includes(myPub)))
        .filter(g => !iAmMinor || g.childsafe)
        .map(g => ({ id: g.id, name: g.name, kind: g.kind === 'broadcast' ? 'Broadcast' : g.kind === 'team' ? 'Team' : 'Group', broadcast: g.kind === 'broadcast', team: g.kind === 'team', sub: g.sub, accent: accentFor(g.id), prayer: g.kind === 'prayer' || /prayer/i.test(g.name || ''), invite: g.visibility === 'invite', encrypted: !!g.encrypted, childsafe: !!g.childsafe, linkPreviews: g.linkPreviews, category: g.category, icon: g.icon,
          // CARRY THE PERMISSION FIELDS. This map builds a NEW object from an explicit list, so anything
          // not named here is dropped — and `members` below is deliberately turned into a COUNT. The
          // event-permission check needs the church's chosen tier, the group's named leaders and, for an
          // invite-only group, the actual allowlist. Without them the room offered no way to add an event
          // to the very people the church had just empowered, and the console's own message told them to
          // look for it. Same shape of defect as publishGroup rebuilding a group document from scratch.
          eventPolicy: g.eventPolicy, leaders: g.leaders, memberPubs: Array.isArray(g.members) ? g.members : null,
          // member count: invite groups carry an explicit list; public groups are church-wide, so show the church's count (never a bare "0")
          // MEMBER COUNT, HONESTLY. An OPEN group has no per-group membership — everyone in the church can
          // read it — so showing the church's total as "29 members" reads as "29 people in THIS study", which
          // it is not (measured confusion, 2026-08-18). Only an invite-only group has a real roster to count.
          // Open groups carry no number and render "open to your church" instead.
          members: g.visibility === 'invite' ? (Array.isArray(g.members) ? g.members.length : 0) : null,
          openToChurch: g.visibility !== 'invite' && g.kind !== 'team' && g.kind !== 'Team' }))
    : D.GROUPS.filter(g => g.church === (ctx.church && ctx.church.id)), [realGroups, myPub, iAmMinor, assumeMinor, ctx.church]);   // eslint-disable-line
  // DID THE CHILD-SAFE FILTER EMPTY THIS LIST? A young person whose church HAS rooms, none of them marked
  // child-safe, was told "<church> hasn't opened any chat rooms yet". That is simply untrue, and it reads as
  // something broken or as being shut out. A church may perfectly well decide its children get direct
  // messages and no group rooms — so the empty state for that case has to read as ordinary, and point at what
  // they CAN do. Computed from the SAME pre-filter list the memo above starts from (invite-only rooms they
  // are not on are not "theirs" either, so they are excluded here too) — if every remaining room is
  // child-safe, the list is empty for the ordinary reason and the ordinary wording is right.
  const childSafeHidRooms = React.useMemo(() => !!(iAmMinor && realGroups.length && realGroups
    .filter(g => g.visibility !== 'invite' || (Array.isArray(g.members) && myPub && g.members.includes(myPub)))
    .some(g => !g.childsafe && g.kind !== 'team')), [realGroups, myPub, iAmMinor]);
  const notJoined = !(ctx.church && ctx.church.npub);   // hasn't joined a real church yet
  const teamGroups = churchGroups.filter(g => g.team);
  const plainGroups = churchGroups.filter(g => !g.team);
  const groupIdsKey = churchGroups.map(g => g.id).join(',');
  const countedRef = useCR(new Set());   // message ids already counted as unread — survives a re-subscribe

  // watch every group for last-message previews + unread badges
  useCE(() => {
    if (!live) return;
    const ids = churchGroups.map(g => g.id);
    const seen = readChatSeen();
    // COUNT EACH MESSAGE ONCE, EVER. subscribeGroups asks for `limit: 500` with no `since`, so every
    // re-subscribe replays the stored history — and this effect now re-runs on ctx.connTick. setActivity below
    // is idempotent (it compares timestamps); the unread counter was a bare +1, so a member sitting on the
    // Community tab with 12 unread saw 24 after backgrounding the app, then 36, then 48. The room got a
    // seenRef for exactly this replay; the list had nothing.
    const counted = countedRef.current;
    const unsub = window.Fellowship.subscribeGroups(ids, (gid, e) => {
      msgBuf.current.unshift({ gid, e });        // buffer for search
      if (msgBuf.current.length > 400) msgBuf.current.length = 400;
      setActivity(prev => {
        if (prev[gid] && prev[gid].ts >= e.created_at) return prev;
        const k = (e.tags.find(t => t[0] === 'k') || [])[1];
        const preview = chatActivityPreview(e);
        return { ...prev, [gid]: { text: preview, ts: e.created_at } };
      });
      if (e.created_at > (seen[gid] || 0) && e.pubkey !== window.Fellowship.myPubkey && !counted.has(e.id)) {
        counted.add(e.id);
        setUnread(prev => ({ ...prev, [gid]: (prev[gid] || 0) + 1 }));
      }
    });
    return () => unsub();
    // …and on ctx.connTick, which bumps when the app comes back to the foreground or the network returns.
    // Without it this subscription is opened once and never again: when its socket drops, every "last message"
    // and every unread badge in the Community list freezes for the rest of the session, while the app reports
    // the relay as healthy because the SOCKET reconnected — only the REQ did not.
  }, [groupIdsKey, ctx.connTick]);

  const openGroup = (g) => {
    const seen = readChatSeen();
    seen[g.id] = Math.floor(Date.now() / 1000); writeChatSeen(seen);
    setUnread(prev => ({ ...prev, [g.id]: 0 }));
    ctx.openGroup(g);
  };
  const groupCard = (g) => (
    <div key={g.id} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => openGroup(g)} style={{
      display: 'flex', alignItems: 'center', gap: 13, padding: 14, borderRadius: 18,
      background: ctx.openGroupId === g.id ? 'color-mix(in oklab, var(--clay) 9%, var(--surface))' : 'var(--surface)',
      border: '1px solid ' + (ctx.openGroupId === g.id ? 'var(--clay)' : 'var(--line)'), cursor: 'pointer', boxShadow: 'var(--shadow)',
    }}>
      <div style={{ position: 'relative', flexShrink: 0 }}>
        <div style={{ width: 50, height: 50, borderRadius: 16, background: `color-mix(in oklab, ${safeCssColor(g.accent)} 16%, var(--surface))`,
          display: 'flex', alignItems: 'center', justifyContent: 'center', color: safeCssColor(g.accent) }}>
          <Icon name={roomIcon(g)} size={25} stroke={1.8} />
        </div>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.name}</span>
          <span style={{ fontSize: 11.5, color: 'var(--ink-3)', flexShrink: 0 }}>{live ? (activity[g.id] ? relTime(activity[g.id].ts) : '') : g.when}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 2 }}>
          <span style={{ fontSize: 13, color: 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>{live ? (activity[g.id] ? activity[g.id].text : 'No messages yet') : g.last}</span>
          {(live ? unread[g.id] : g.unread) ? <span style={{ flexShrink: 0, minWidth: 20, height: 20, padding: '0 6px', borderRadius: 999, background: 'var(--clay)', color: 'var(--on-clay)', fontSize: 11.5, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{live ? unread[g.id] : g.unread}</span> : null}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 5 }}>
          {/* A BROADCAST ROOM IS TINTED AND NAMED, not labelled with the word "Broadcast". The tint is the
              same gold the steward console gives a broadcast room, so the two surfaces agree about which
              rooms these are, and the pill says who speaks rather than what the mechanism is called. */}
          <span style={{ background: g.broadcast ? 'color-mix(in oklab, var(--gold) 16%, var(--surface))' : 'var(--surface-2)', border: '1px solid ' + (g.broadcast ? 'color-mix(in oklab, var(--gold) 34%, var(--line))' : 'var(--line)'), color: g.broadcast ? '#8a6717' : 'inherit', padding: '1px 7px', borderRadius: 999, fontWeight: 600, flexShrink: 0 }}>{roomKindLabel(g)}</span>
          {/* the tail can be long and this row has no ellipsis of its own — without minWidth:0 a wordy
              blurb pushes the pill off the card instead of truncating */}
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.members ? ` · ${g.members} member${g.members === 1 ? '' : 's'}` : (g.sub ? ` · ${g.sub}` : (g.openToChurch ? ' · open to your church' : ''))}</span>
        </div>
      </div>
    </div>
  );

  const ql = q.trim().toLowerCase();
  const groupHits = ql ? churchGroups.filter(g => g.name.toLowerCase().includes(ql) || g.kind.toLowerCase().includes(ql)) : [];
  const msgHits = ql ? msgBuf.current
    .filter(({ e }) => searchableText(e).toLowerCase().includes(ql))
    .slice(0, 40)
    .map(({ gid, e }) => ({ e, group: churchGroups.find(g => g.id === gid) }))
    .filter(x => x.group) : [];
  const hi = (txt) => {
    const i = (txt || '').toLowerCase().indexOf(ql);
    if (i < 0 || !ql) return txt;
    return (<React.Fragment>{txt.slice(0, i)}<mark style={{ background: 'var(--hl-yellow)', color: 'inherit', borderRadius: 3, padding: '0 2px' }}>{txt.slice(i, i + ql.length)}</mark>{txt.slice(i + ql.length)}</React.Fragment>);
  };

  return (
    <ScreenScroll top="calc(env(safe-area-inset-top, 0px) + 5px)">
      {/* TOP BAR. A church with a brand BANNER keeps the full-bleed 3:1 image (capped at 150px tall on a wide screen), with
          Messages + the chevron floating over it. A church WITHOUT one gets ONE row: the church selector takes the
          remaining width and ellipsises its name on ONE line, Messages + the chevron keep their size on the right. */}
      {(() => {
        // MESSAGES stays visible (it is the one control here that carries an alert, so it plays the bell's part on Today);
        // its dot is a bare span, so the button's NAME says "unread" for a screen reader. 44px, same as the chevron.
        const topIcons = (
        <div data-top-icons="1" style={{ display: 'flex', alignItems: 'center', gap: 9, flexShrink: 0 }}>
          <span style={{ position: 'relative', display: 'inline-flex' }}>
            <IconBtn name="send" onClick={() => ctx.openDMInbox()} title={ctx.dmUnread ? 'Direct messages, unread' : 'Direct messages'} style={{ width: 44, minWidth: 44, height: 44 }} />
            {ctx.dmUnread ? <span style={{ position: 'absolute', top: 5, right: 5, width: 10, height: 10, borderRadius: 999, background: 'var(--clay)', border: '2px solid var(--surface)', pointerEvents: 'none' }} /> : null}
          </span>
          <HeaderMoreChevron hm={hm} />
        </div>
        );
        const menuItems = [
          // OPEN-ONLY: the old header handler toggled and cleared the query, which would silently erase what a person typed.
          { id: 'search', label: 'Search', icon: 'search', onPick: () => { setSearchOpen(true); setSearchFocusTick(t => t + 1); } },
          // visible word + an accessible name; the avatar keeps the identity cue the folded button used to show
          { id: 'profile', label: 'Profile', ariaLabel: 'Profile', title: 'Your anonymous identity', onPick: () => ctx.openProfile(),
            iconNode: <span style={{ position: 'relative', lineHeight: 0 }}><UserAvatar av={myAvatar(id)} name={myName(id)} size={28} /></span> },
        ];
        // ANY MEMBER OF AN OPEN CHURCH MAY SHARE ITS JOIN LINK (owner 2026-11-17, reference/DOMAIN.md; PLAN-member-invite-
        // open-church-2026-11-17). Only when the church is KNOWN not to need approval: openKnown is default-deny (no policy
        // document, a deletion or approval:true are all "not open"), and it must belong to the church on screen — joinState
        // is per-church and is one render behind a church switch (L1). Children too, by decision ("it's just an invite").
        // The same sheet as the steward's own invite.
        const joinNow = ctx.joinState || {};
        if (joinNow.loaded && joinNow.openKnown === true && !joinNow.unknown && ctx.church && joinNow.churchId != null && joinNow.churchId === ctx.church.id
          && /^npub1[0-9a-z]+$/.test(ctx.church.npub || '') && typeof ctx.openInvite === 'function') {
          menuItems.push({ id: 'invite', label: 'Invite someone', icon: 'qr', onPick: () => ctx.openInvite() });
        }
        const topMb = (ctx.churchNetworks || []).length ? 12 : (givingOn ? 16 : 20);
        const hasBanner = !!(ctx.church && ctx.church.banner);
        return hasBanner ? (
          <div data-top-bar="banner" style={{ position: 'relative', marginBottom: topMb, marginTop: 'calc((env(safe-area-inset-top, 0px) + 5px) * -1)', marginLeft: -18, marginRight: -18, animation: 'trinityFade .5s ease both',
            // WHILE THE MENU IS OPEN the banner block is raised above the cards below it. This block's fade-in `animation`
            // makes it a stacking context, so the menu's own zIndex is trapped INSIDE it and a later sibling card paints
            // over the menu's lower edge (at a 59px notch inset, over the centres of Search and Profile: a tap opened
            // "What's happening"). 7 is above anything the list draws.
            zIndex: hm.open ? 7 : undefined }}>
            {/* 121 = 14 edge + Messages 44 + 9 gap + chevron 44 + 10 air (the ChurchPill default 156 stays for any other caller) */}
            <ChurchPill ctx={ctx} reserveRight={121} />
            {/* DMs + the chevron FLOAT OVER the banner, in line with the church name at its top (ChurchPill reserves their width) */}
            <div data-top-icons-float="1" style={{ position: 'absolute', right: 14, top: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>{topIcons}</div>
            {/* BANNER MODE: the menu opens DIRECTLY under the chevron, over the banner, on a solid surface (not under the
                image, up to 150px away from the thumb). It overlays; it does not push the cards down. */}
            {hm.open ? (
              <div data-top-menu-float="1" style={{ position: 'absolute', right: 14, width: 'calc(100% - 28px)', maxWidth: 360, zIndex: 6,
                top: 'calc(env(safe-area-inset-top, 0px) + 8px + 44px + 8px)' }}>
                <HeaderMorePanel hm={hm} items={menuItems} style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, padding: 8, boxShadow: 'var(--shadow)' }} />
              </div>
            ) : null}
          </div>
        ) : (
          <React.Fragment>
            <div data-top-bar="one-row" style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: hm.open ? 10 : topMb, animation: 'trinityFade .5s ease both' }}>
              <div style={{ flex: 1, minWidth: 0 }}><ChurchPill ctx={ctx} /></div>
              {topIcons}
            </div>
            {/* NO BANNER: the menu is a full-width row in the flow, under the bar */}
            <HeaderMorePanel hm={hm} items={menuItems} style={{ marginBottom: topMb }} />
          </React.Fragment>
        );
      })()}
      {(ctx.requireFullName && !(ctx.joinState && ctx.joinState.isPending) && (myName(id) || '').trim().split(/\s+/).filter(Boolean).length < 2) ? (
        <div onClick={() => ctx.openProfile()} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: 14, borderRadius: 16, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 26%, transparent)', marginBottom: 14, cursor: 'pointer', animation: 'trinityFade .5s ease both' }}>
          <Icon name="pen" size={18} color="var(--clay)" style={{ flexShrink: 0 }} />
          <div style={{ flex: 1, fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5 }}><b style={{ color: 'var(--ink)' }}>Add your full name.</b> {(ctx.church && ctx.church.name) || 'Your church'} asks members to use a real first and last name so people can recognise you.</div>
          <Icon name="chevR" size={17} color="var(--clay)" />
        </div>
      ) : null}
      {/* the wider network(s) this church belongs to — a small line right under the church it's part of. ctx.churchNetworks is exactly the
          networks whose tab What's happening shows (empty with the switch off, for a child, or before clearance), and the chip OPENS that tab:
          a network is never switched to as if it were a church (owner 2026-11-19). */}
      {(ctx.churchNetworks || []).length ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginBottom: givingOn ? 16 : 20, animation: 'trinityFade .5s ease .05s both' }}>
          {ctx.churchNetworks.map(n => (
            <button key={n.networkPub} onClick={() => { ctx.openServing && ctx.openServing(n.tabKey); }} title="Tap to see its updates & events" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 11px 5px 8px', borderRadius: 999, background: 'var(--surface)', border: '1px solid var(--line)', cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>
              <Icon name="globe" size={14} color="var(--clay)" />
              <span style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 600 }}>Part of</span>
              <span style={{ fontWeight: 700, fontSize: 12.5, color: 'var(--ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 150 }}><bdi>{n.name || 'a network'}</bdi></span>
              <Icon name="chevR" size={14} color="var(--ink-3)" />
            </button>
          ))}
        </div>
      ) : null}

      {/* segmented: Groups / Giving (giving parked for the pilot) */}
      {givingOn ? (
      <div style={{ display: 'flex', gap: 4, padding: 4, borderRadius: 15, background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 20 }}>
        {[['groups', 'Groups', 'chat'], ['giving', 'Giving', 'bolt']].map(([gid, label, ic]) => {
          const on = view === gid;
          return (
            <button key={gid} onClick={() => setView(gid)} style={{
              flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '10px',
              borderRadius: 11, border: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 14,
              background: on ? 'var(--surface)' : 'transparent', color: on ? 'var(--clay)' : 'var(--ink-2)',
              boxShadow: on ? 'var(--shadow)' : 'none', transition: 'all .2s',
            }}><Icon name={ic} size={17} stroke={on ? 2.1 : 1.8} fill={ic === 'bolt' && on} />{label}</button>
          );
        })}
      </div>
      ) : null}

      {givingOn && view === 'giving' ? (
        <GivingView ctx={ctx} history={ctx.giving} setHistory={ctx.setGiving} />
      ) : notJoined ? (
        <div style={{ textAlign: 'center', padding: '44px 22px', animation: 'trinityFade .4s ease both' }}>
          <div style={{ width: 66, height: 66, borderRadius: 20, margin: '0 auto 16px', background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--clay)' }}><Icon name="chat" size={32} /></div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 23, marginBottom: 8 }}>Join your church</div>
          <p style={{ fontSize: 14.5, color: 'var(--ink-2)', lineHeight: 1.55, maxWidth: 320, margin: '0 auto 22px' }}>Community is where your church gathers — groups, prayer requests and notices. Scan the invite your church shares, or paste its code, to join in.</p>
          <button onClick={() => ctx.openChurchSwitcher && ctx.openChurchSwitcher('follow')} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '13px 22px', borderRadius: 14, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 15 }}><Icon name="qr" size={18} color="var(--on-clay)" /> Join a church</button>
        </div>
      ) : !(ctx.joinState && ctx.joinState.loaded) ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '72px 24px' }}>
          <div style={{ width: 28, height: 28, borderRadius: 999, border: '3px solid var(--clay-soft)', borderTopColor: 'var(--clay)', animation: 'trinitySpin .8s linear infinite' }} />
        </div>
      ) : (ctx.joinState && ctx.joinState.removed) ? (
        // REMOVED, not waiting. A once-admitted member who is now pending has been taken out — do not show them
        // the newcomer's "a steward usually lets people in within a day". Say plainly what happened, without
        // guessing why (a block and an accidental drop look identical from here), and point them at the only
        // real next step: the person who runs the church. No "Check again" — there is nothing to re-check.
        <div style={{ textAlign: 'center', padding: '40px 24px', animation: 'trinityFade .4s ease both' }}>
          <div style={{ width: 76, height: 76, borderRadius: 22, margin: '0 auto 18px', background: 'color-mix(in oklab, var(--ink-3) 12%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)' }}><Icon name="shield" size={38} /></div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 24, marginBottom: 10 }}>You’re no longer in this church</div>
          <p style={{ fontSize: 15, color: 'var(--ink-2)', lineHeight: 1.6, maxWidth: 340, margin: '0 auto' }}>Your access to <b>{(ctx.church && ctx.church.name) || 'this church'}</b> has been removed, so you can no longer see its groups or messages. If you think this is a mistake, speak to whoever runs the church — they can add you back.</p>
          <p style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.55, maxWidth: 340, margin: '14px auto 0' }}>Your own account, your Bible and your notes are untouched and stay on this phone.</p>
        </div>
      ) : (ctx.joinState && ctx.joinState.isPending) ? (
        <div style={{ textAlign: 'center', padding: '40px 24px', animation: 'trinityFade .4s ease both' }}>
          <div style={{ width: 76, height: 76, borderRadius: 22, margin: '0 auto 18px', background: 'color-mix(in oklab, var(--gold) 16%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8a6717' }}><Icon name="shield" size={38} /></div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 24, marginBottom: 10 }}>Waiting for approval</div>
          {/* AUDIT-2026-07-30 U3: this used to promise "we’ll let you know the moment you’re approved, so you can
              close the app until then". The APK receives no push at all — reminders.jsx registerPush() returns
              early on native, and its categories are dm/announce/serving with no approval type — so following
              that instruction GUARANTEED the member missed the event. It is the most anxious screen a newcomer
              sees, and it was giving them the one instruction that could not work. Honest wording until push
              ships (it is built and device-verified on a branch); then this can promise it again and mean it. */}
          {/* HANDOFF-2026-08-05 §4.1: three states, not two. A join the relay refused outright is moved out of
              the outbox into the failed queue, so `joinQueued` reads false for it — and it used to land on the
              reassuring "has been sent, a steward usually lets people in within a day" branch. That is the one
              case where that copy is permanently wrong: nothing is retrying and the day never comes. */}
          <p style={{ fontSize: 15, color: 'var(--ink-2)', lineHeight: 1.6, maxWidth: 340, margin: '0 auto' }}>{ctx.joinFailed
            ? <React.Fragment>Your request to join <b>{(ctx.church && ctx.church.name) || 'this church'}</b> <b>could not be sent</b>, and your phone has stopped trying. Nobody at the church can see it. Tap <b>Try again</b> below — if it keeps failing, ask whoever invited you for a fresh invite link.</React.Fragment>
            : ctx.joinQueued
            ? <React.Fragment>Your request to join <b>{(ctx.church && ctx.church.name) || 'this church'}</b> is <b>still waiting to send</b> — your phone will keep trying. Stay on a connection if you can; nobody at the church can see the request until it arrives.</React.Fragment>
            : ctx.joinIntent
            /* Asked for while the phone was locked: nothing could be signed, so nothing has gone — and it will,
               the moment the PIN is entered. Say that, rather than "sent" (a lie) or "not sent" (true, but
               it reads as a fault and invites a tap that cannot help while locked). 2026-09-06. */
            ? <React.Fragment>You’ll ask to join <b>{(ctx.church && ctx.church.name) || 'this church'}</b> <b>when you unlock</b> this phone — nobody at the church can see the request until then.</React.Fragment>
            : !ctx.joinSent
            /* Four states, not three (2026-09-06). "Has been sent" used to be the fall-through when nothing was
               queued and nothing had failed — which is also exactly what a join that was NEVER ATTEMPTED looks
               like. It is now said only when a relay has accepted the announce (ctx.joinSent). */
            ? <React.Fragment>Your request to join <b>{(ctx.church && ctx.church.name) || 'this church'}</b> <b>hasn’t been sent yet</b>, so nobody at the church can see it. Tap <b>Try again</b> below to send it.</React.Fragment>
            : <React.Fragment>Your request to join <b>{(ctx.church && ctx.church.name) || 'this church'}</b> has been sent. A steward usually lets people in within a day. <b>Leave this open and you’ll see it happen</b> — or check back here later.</React.Fragment>}</p>
          {/* The badge asserts a state the church is in. If the request never reached them, no steward has
              anything pending — saying so is the same false claim as the copy above, in one line. */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 20, padding: '10px 16px', borderRadius: 999, background: ctx.joinFailed ? 'color-mix(in oklab, var(--danger, #c0392b) 12%, var(--surface))' : 'color-mix(in oklab, var(--gold) 12%, var(--surface))', border: ctx.joinFailed ? '1px solid color-mix(in oklab, var(--danger, #c0392b) 30%, transparent)' : '1px solid color-mix(in oklab, var(--gold) 30%, transparent)', color: ctx.joinFailed ? 'var(--danger, #c0392b)' : '#8a6717', fontWeight: 700, fontSize: 13.5 }}>
            <span style={{ width: 8, height: 8, borderRadius: 999, background: ctx.joinFailed ? 'currentColor' : '#c2913a' }} /> {ctx.joinFailed ? 'Not sent — the church hasn’t seen this' : (ctx.joinQueued || ctx.joinSent) ? 'Pending steward approval' : ctx.joinIntent ? 'Will be sent when you unlock' : 'Not sent yet — the church hasn’t seen this'}
          </div>
          {ctx.joinState && ctx.joinState.offline ? (
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 14, lineHeight: 1.5 }}>You’re offline right now — this is your last saved status.</div>
          ) : null}
          <div style={{ marginTop: 16 }}>
            <button onClick={() => ctx.retryConnection && ctx.retryConnection()} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '8px 16px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13 }}><Icon name="refresh" size={14} /> {ctx.joinFailed ? 'Try again' : 'Check again'}</button>
          </div>
        </div>
      ) : (ctx.joinState && ctx.joinState.offline && ctx.joinState.unknown) ? (
        <div style={{ textAlign: 'center', padding: '48px 24px', animation: 'trinityFade .4s ease both' }}>
          <div style={{ width: 72, height: 72, borderRadius: 20, margin: '0 auto 16px', background: 'var(--surface-2)', border: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)' }}><Icon name="globe" size={34} /></div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 22, marginBottom: 9 }}>Can’t reach your church</div>
          <p style={{ fontSize: 14.5, color: 'var(--ink-2)', lineHeight: 1.6, maxWidth: 330, margin: '0 auto 20px' }}>We couldn’t connect to <b>{(ctx.church && ctx.church.name) || 'your church'}</b> just now — you may be offline, or its relay may be down. We’ll keep trying.</p>
          <button onClick={() => ctx.retryConnection && ctx.retryConnection()} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '11px 20px', borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 14.5, boxShadow: 'var(--shadow)' }}><Icon name="refresh" size={16} /> Try again</button>
        </div>
      ) : (
      <React.Fragment>
      {/* search — hidden until the header ⌕ is tapped */}
      {searchOpen ? (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 14px', height: 46, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', marginBottom: 18, animation: 'trinityFade .25s ease both' }}>
        <Icon name="search" size={19} color="var(--ink-3)" />
        <input value={q} onChange={e => setQ(e.target.value)} autoFocus data-chat-search-input="1" placeholder="Search messages & groups…" style={{ flex: 1, border: 'none', background: 'none', outline: 'none', fontSize: 16, fontFamily: 'var(--font-ui)', color: 'var(--ink)' }} />
        <button onClick={() => { setQ(''); setSearchOpen(false); }} title="Close search" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex' }}><Icon name="x" size={17} /></button>
      </div>
      ) : null}

      {ctx.joinState && ctx.joinState.offline ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '10px 13px', borderRadius: 12, background: 'color-mix(in oklab, var(--gold) 10%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 26%, var(--line))', marginBottom: 14, fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>
          <span style={{ width: 8, height: 8, borderRadius: 999, background: '#c2913a', flexShrink: 0 }} />
          Can’t reach your church right now — showing what you last saw.
        </div>
      ) : null}

      {ql ? (
      <div style={{ animation: 'trinityFade .3s ease both' }}>
        {groupHits.length === 0 && msgHits.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--ink-3)' }}>
            <Icon name="search" size={34} color="var(--ink-3)" />
            <p style={{ fontFamily: 'var(--font-read)', fontSize: 16, marginTop: 10 }}>No matches for “{q}”</p>
          </div>
        ) : null}
        {groupHits.length ? <SectionLabel>Groups</SectionLabel> : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: groupHits.length ? 22 : 0 }}>
          {groupHits.map(g => (
            <div key={g.id} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => openGroup(g)} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 13, borderRadius: 16, background: 'var(--surface)', border: '1px solid var(--line)', cursor: 'pointer', boxShadow: 'var(--shadow)' }}>
              <div style={{ width: 42, height: 42, borderRadius: 13, background: `color-mix(in oklab, ${safeCssColor(g.accent)} 16%, var(--surface))`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: safeCssColor(g.accent), flexShrink: 0 }}><Icon name={roomIcon(g)} size={22} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>{hi(g.name)}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-2)' }}>{roomKindLabel(g)}{g.members ? ` · ${g.members} member${g.members === 1 ? '' : 's'}` : ''}</div>
              </div>
              <Icon name="chevR" size={17} color="var(--ink-3)" />
            </div>
          ))}
        </div>
        {msgHits.length ? <SectionLabel>Messages</SectionLabel> : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          {msgHits.map(({ e, group }, i) => {
            const d = window.Fellowship.displayFor(e.pubkey);
            const me = e.pubkey === window.Fellowship.myPubkey;
            return (
              <div key={i} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => openGroup(group)} style={{ padding: 13, borderRadius: 16, background: 'var(--surface-2)', border: '1px solid var(--line)', cursor: 'pointer' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 5 }}>
                  <UserAvatar av={avOf(d)} name={d.handle} size={20} onTap={memberTapFor(ctx, e.pubkey)} />
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)' }}>{me ? 'You' : d.handle}</span>
                  <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>· {group.name}</span>
                </div>
                <p style={{ margin: 0, fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.45, color: 'var(--ink)' }}>{hi(searchableText(e))}</p>
              </div>
            );
          })}
        </div>
      </div>
      ) : (
      <React.Fragment>
      <ServingEntry ctx={ctx} />

      <button onClick={() => ctx.openPeople()} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 13, padding: '13px 14px', marginBottom: 22, borderRadius: 16, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', cursor: 'pointer', fontFamily: 'var(--font-ui)', textAlign: 'left' }}>
        <div style={{ width: 38, height: 38, borderRadius: 12, flexShrink: 0, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="users" size={20} color="currentColor" /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)' }}>People</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Find someone in your church and message them</div>
        </div>
        <Icon name="chevR" size={18} color="var(--ink-3)" />
      </button>

      {/* PRIVATE CONVERSATIONS BELONG IN THE LIST OF CONVERSATIONS. There has always been a way to them — a
          paper-plane button in the header, with an unread dot — and it works. But in one afternoon TWO members
          who had just had the most useful exchange of their day both concluded the conversation was gone:
          "my whole conversation with Verity doesn't appear in the Chat list. Only Whole Church and Prayer are
          there. To find it again I have to go People → Verity → Message."
          Neither was looking for a button. They were looking for the thread, in the place threads live. The
          header button stays; this puts the last few where they were already looking. */}
      {dmThreads.length ? (
        <React.Fragment>
          <CatLabel label="Messages" ck="dm" />
          {!collapsed.dm ? <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 22, animation: 'trinityFade .5s ease .08s both' }}>
            {dmThreads.filter(t => !isDmDismissed(t)).slice(0, 3).map(c => {
              const F = window.Fellowship;
              const d = (F && F.displayFor) ? F.displayFor(c.peer) : { handle: '' };
              const nm = (d && (d.name || d.handle)) || 'Someone in your church';
              return (
                <div key={c.peer} onClick={() => ctx.openDM(c.peer)} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 0, width: '100%', textAlign: 'left', padding: 0, borderRadius: 16, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>
                  <div style={{ display: 'flex', flexShrink: 0, paddingLeft: 13 }}><UserAvatar av={d && d.av} name={nm} size={38} onTap={memberTapFor(ctx, c.peer)} /></div>
                  <button onClick={(e) => { if (e && e.stopPropagation) e.stopPropagation(); ctx.openDM(c.peer); }} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, padding: '13px 13px 13px 12px', border: 'none', background: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'var(--font-ui)', color: 'inherit' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{nm}</div>
                      <div style={{ fontSize: 12.5, color: 'var(--ink-2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.preview || 'Private message'}</div>
                    </div>
                    {c.lastTs ? <span style={{ fontSize: 11.5, color: 'var(--ink-3)', flexShrink: 0 }}>{relTime(c.lastTs)}</span> : null}
                  </button>
                  <span role="button" tabIndex={0} onClick={(e) => dismissDm(c, e)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') dismissDm(c, e); }} aria-label="Dismiss" style={{ position: 'absolute', top: 0, right: 0, width: 32, height: 32, borderRadius: 999, background: 'transparent', color: 'var(--ink-3)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, lineHeight: 1 }}>✕</span>
                </div>
              );
            })}
            {dmThreads.length > 3 ? <button onClick={() => ctx.openDMInbox()} style={{ alignSelf: 'flex-start', border: 'none', background: 'none', padding: '2px 2px', cursor: 'pointer', color: 'var(--clay)', fontWeight: 700, fontSize: 13, fontFamily: 'var(--font-ui)' }}>All messages ({dmThreads.length})</button> : null}
          </div> : null}
        </React.Fragment>
      ) : null}

      {/* THE GROUPS STEP OF THE TOUR (app/member-tour.jsx) points here, and reads its words from what this list really
          holds for THIS reader: whether they are treated as a child ('?' until the engine has answered), how many
          groups and teams they were shown, and whether the church's list has arrived at all (an empty church and a
          list still loading look the same otherwise). A plain wrapper: no style, so the sections' margins behave
          exactly as before. */}
      <div data-tour="groups" data-tour-minor={iAmMinor ? '1' : (minorFor && minorFor === (ctx.church && ctx.church.npub) ? '0' : '?')} data-tour-count={String(teamGroups.length + plainGroups.length)} data-tour-loaded={realGroups.length ? '1' : '0'}>
      {teamGroups.length ? (
        <React.Fragment>
          <CatLabel label="Teams" ck="teams" />
          {!collapsed.teams ? <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 22, animation: 'trinityFade .5s ease .08s both' }}>
            {teamGroups.map(groupCard)}
          </div> : null}
        </React.Fragment>
      ) : null}

      {plainGroups.length === 0 ? (
        <React.Fragment>
          <SectionLabel>Your groups</SectionLabel>
          <div style={{ textAlign: 'center', padding: '38px 24px', color: 'var(--ink-3)', animation: 'trinityFade .4s ease both' }}>
            <div style={{ width: 56, height: 56, borderRadius: 18, background: 'var(--surface-2)', border: '1px solid var(--line)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}><Icon name="chat" size={28} color="var(--ink-3)" /></div>
            <p style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink-2)', margin: '0 0 4px' }}>No groups yet</p>
            <p style={{ fontFamily: 'var(--font-read)', fontSize: 14.5, lineHeight: 1.5, margin: 0, maxWidth: 280, marginLeft: 'auto', marginRight: 'auto' }}>{childSafeHidRooms ? 'No group chats here for you yet — you can still message people at your church directly.' : (ctx.church && ctx.church.name ? `${ctx.church.name} hasn’t opened any chat rooms yet — they’ll appear here when it does.` : 'Chat rooms will appear here once your church opens them.')}</p>
          </div>
        </React.Fragment>
      ) : (() => {
        // section the groups under the steward's named categories; anything uncategorised (or in a
        // since-deleted category) falls into a final "Other groups" / "Your groups" section.
        const catIds = new Set(cats.map(c => c.id));
        const known = cats.filter(c => plainGroups.some(g => g.category === c.id));
        const uncategorised = plainGroups.filter(g => !g.category || !catIds.has(g.category));
        const listStyle = { display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 22, animation: 'trinityFade .5s ease .1s both' };
        return (
          <React.Fragment>
            {known.map(c => (
              <React.Fragment key={c.id}>
                <CatLabel label={c.name} ck={c.id} />
                {!collapsed[c.id] ? <div style={listStyle}>{plainGroups.filter(g => g.category === c.id).map(groupCard)}</div> : null}
              </React.Fragment>
            ))}
            {uncategorised.length ? (
              <React.Fragment>
                <CatLabel label={known.length ? 'Other groups' : 'Your groups'} ck="other" />
                {!collapsed.other ? <div style={listStyle}>{uncategorised.map(groupCard)}</div> : null}
              </React.Fragment>
            ) : null}
          </React.Fragment>
        );
      })()}
      </div>
      </React.Fragment>
      )}
      </React.Fragment>
      )}

      <NostrSheet open={nostr} onClose={() => setNostr(false)} ctx={ctx} initialPane={idParam} />
    </ScreenScroll>
  );
}

// ── message bubble ──
// ONE SET, EVERY CHAT SURFACE. Group rooms had ['🙏','❤️','🔥','🙌','✨'] and direct messages had a
// different six including 👍 and 😂 — so the two most ordinary reactions a person reaches for existed in
// the app but not in the room where the church actually talks. Owner-reported 2026-08-17. Keep this the
// single source: a second literal list is how the two drifted apart in the first place.
const REACT_EMOJIS = ['👍', '❤️', '😂', '🙏', '🔥', '🙌'];

// who-reacted popover: shows up to 20 names for one emoji, positioned above the pill
function ReactionWho({ emoji, reactors, onClose, me }) {
  if (!reactors) return null;
  // resolve pubkeys -> display names for everyone who reacted with this emoji
  const names = [];
  for (const pk in reactors) {
    if (!reactors[pk] || reactors[pk].content !== emoji || reactors[pk].content === '-') continue;
    const d = (window.Fellowship && window.Fellowship.displayFor) ? window.Fellowship.displayFor(pk) : null;
    names.push(d && d.handle ? d.handle : (pk || '').slice(0, 8) + '…');
  }
  if (!names.length) return null;
  const shown = names.slice(0, 20);
  return (
    <div onClick={e => { e.stopPropagation(); onClose(); }} style={{ position: 'fixed', inset: 0, zIndex: 10, background: 'transparent' }}>
      <div data-reaction-who="1" onClick={e => e.stopPropagation()} style={{
        position: 'absolute', bottom: 36, [me ? 'right' : 'left']: 0, zIndex: 11, minWidth: 120, maxWidth: 220,
        padding: '8px 12px', borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)',
        boxShadow: 'var(--shadow-lg)', fontSize: 13, lineHeight: 1.6, color: 'var(--ink)', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}>
        <div style={{ fontWeight: 700, marginBottom: 2 }}>{emoji}</div>
        {shown.map((n, i) => <div key={i} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n}</div>)}
        {names.length > 20 ? <div style={{ color: 'var(--ink-3)', fontSize: 11.5, marginTop: 2 }}>+{names.length - 20} more</div> : null}
      </div>
    </div>
  );
}

// reaction pills + a small react button (with emoji picker), shown under each bubble
function ReactionsRow({ summary, onReact, pickerOpen, onOpenPicker, live, me, reactors }) {
  const [whoEmoji, setWhoEmoji] = useC(null);   // which emoji's who-reacted popover is showing
  const lpRef = useCR(null);                     // long-press timer ref
  if (!live) return null;
  const startLP = (emoji) => { clearTimeout(lpRef.current); lpRef.current = setTimeout(() => setWhoEmoji(emoji), 300); };
  const cancelLP = () => clearTimeout(lpRef.current);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5, flexWrap: 'wrap', justifyContent: me ? 'flex-end' : 'flex-start', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}>
      {summary.map(r => (
        <div key={r.emoji} style={{ position: 'relative' }}>
          <button onClick={() => { cancelLP(); onReact(r.emoji); }}
            onPointerDown={() => startLP(r.emoji)} onPointerUp={cancelLP} onPointerLeave={cancelLP}
            onContextMenu={e => { e.preventDefault(); e.stopPropagation(); }}
            style={{
            display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 999, cursor: 'pointer',
            border: r.mine ? '1px solid var(--clay)' : '1px solid var(--line)', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none',
            background: r.mine ? 'var(--clay-soft)' : 'var(--surface-2)', fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)' }}>
            <span style={{ fontSize: 13 }}>{r.emoji}</span> {r.count}
          </button>
          {whoEmoji === r.emoji ? <ReactionWho emoji={r.emoji} reactors={reactors} onClose={() => setWhoEmoji(null)} me={me} /> : null}
        </div>
      ))}
      <div data-rx-pop="1" style={{ position: 'relative' }}>
        <button onClick={onOpenPicker} title="React" style={{
          width: 28, height: 22, borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)',
          cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: .8 }}>
          <Icon name="heart" size={13} /></button>
        {pickerOpen ? (
          <div style={{ position: 'absolute', bottom: 28, [me ? 'right' : 'left']: 0, zIndex: 5, display: 'flex', gap: 2, padding: '6px 8px', borderRadius: 14,
            background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)' }}>
            {REACT_EMOJIS.map(e => <button key={e} onClick={() => onReact(e)} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 20, padding: '2px 4px', lineHeight: 1 }}>{e}</button>)}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ── a branded, renderable resource CARD (PLAN-UX-E) ───────────────────────────────────────────────────────
// The church posts a kind-1 with a ['card', ver, json] tag; the member app renders it as a DESIGNED card.
// Thin-pipe / anti-beacon: the post carries ONLY the figures. The church's logo + accent come from the church
// profile the app already holds (ctx.church — the same data ChurchBadge uses), NEVER from the post, so no
// image rides the wire and a re-brand re-skins old posts for free. The envelope is a general resource shape:
//   { type, title, periodLabel, sections:[…], currency, decimals, generatedAt }
// `type:'finance'` carries the AGGREGATE statement model only — a summary and category/fund ROWS. It is
// name-free by design: NO member or donor names, NO per-person giving (statements are aggregate — see
// src/finance-statement.mjs). The letterhead design mirrors statementHtml: accentInk header rule, tabular
// figures, sectioned rows, an "aggregate figures only" footer, so the card and the printable PDF are a family.
const CARD_SYM = { GBP: '£', USD: '$', EUR: '€', sats: 'sats' };
// Mirrors fmtMoney in src/finance-statement.mjs: minor-unit integer → a localised major-unit amount.
function cardMoney(minor, currency, decimals) {
  const d = Number.isInteger(decimals) && decimals >= 0 ? decimals : 2;
  const s = ((Number(minor) || 0) / Math.pow(10, d)).toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
  const sym = CARD_SYM[currency] || '';
  return currency === 'sats' ? (s + ' ' + sym) : (sym + s);
}
// Accent as INK on a pale card (mirrors accentInk in finance-statement.mjs): darken a pale brand HEX so the
// title/rules stay legible. A CSS-var accent (the app's own design tokens, already legible) passes straight
// through safeCssColor — and safeCssColor also blocks a url() beacon smuggled in the untrusted profile accent.
function cardInk(accent) {
  const h = typeof accent === 'string' ? accent.trim() : '';
  if (!/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(h)) return safeCssColor(accent, 'var(--clay)');
  let c = h.slice(1);
  if (c.length === 3) c = c.split('').map(x => x + x).join('');
  if (c.length < 6) return '#2b2723';
  c = c.slice(0, 6);
  let r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum > 0.62) { const k = 0.62 / lum; r = Math.round(r * k); g = Math.round(g * k); b = Math.round(b * k); }
  const hx = n => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return '#' + hx(r) + hx(g) + hx(b);
}
function FinanceCard({ card, church }) {
  const ch = church || {};
  const ink = cardInk(ch.accent);
  // Branding — the church BANNER + logo ride from the profile the app already holds (ctx.church), NEVER the
  // post (thin-pipe / anti-beacon), and the treasurer can switch it off per-post (card.branded === false) to
  // send a plain card. safeImgUrl keeps each to a data: URI so no image beacon rides the wire.
  const branded = card.branded !== false;
  const banner = branded ? safeImgUrl(ch.banner) : '';
  const logo = branded ? safeImgUrl(ch.picture) : '';   // data: URI only (anti-beacon) — never a remote logo URL
  const f = m => cardMoney(m, card.currency, card.decimals);
  const sections = Array.isArray(card.sections) ? card.sections : [];
  const line = (label, value, strong, key) => (
    <div key={key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '3px 0', fontSize: 13.5 }}>
      <span style={{ color: 'var(--ink-2)', fontWeight: strong ? 700 : 500, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontWeight: strong ? 800 : 600, color: 'var(--ink)' }}>{value}</span>
    </div>
  );
  return (
    <div style={{ maxWidth: 300, borderRadius: 16, overflow: 'hidden', background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
      {banner ? <img src={banner} alt="" style={{ display: 'block', width: '100%', height: 72, objectFit: 'cover' }} /> : null}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '13px 15px 11px', borderBottom: '2px solid ' + ink }}>
        {logo
          ? <img src={logo} alt="" width={34} height={34} style={{ width: 34, height: 34, borderRadius: 9, objectFit: 'cover', flexShrink: 0 }} />
          : <div style={{ width: 34, height: 34, borderRadius: 9, flexShrink: 0, background: ink, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 13 }}>{ch.initials || ''}</div>}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 15, color: ink, lineHeight: 1.15, overflow: 'hidden', textOverflow: 'ellipsis' }}>{card.title || ch.name || 'Financial statement'}</div>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.4px', color: 'var(--ink-3)', textTransform: 'uppercase', marginTop: 2 }}>Financial statement{card.periodLabel ? ' · ' + card.periodLabel : ''}</div>
        </div>
      </div>
      <div style={{ padding: '10px 15px 13px' }}>
        {sections.map((s, i) => {
          if (!s || typeof s !== 'object') return null;
          if (s.kind === 'summary') {
            return (
              <div key={i} style={{ marginBottom: 10 }}>
                {line('Total income', f(s.income), false, 'in')}
                {line('Total spending', f(s.expenditure), false, 'ex')}
                {line(Number(s.surplus) < 0 ? 'Deficit' : 'Surplus', f(s.surplus), true, 'su')}
              </div>
            );
          }
          if (s.kind === 'rows') {
            const rows = Array.isArray(s.rows) ? s.rows : [];
            if (!rows.length) return null;
            return (
              <div key={i} style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '.5px', color: ink, textTransform: 'uppercase', margin: '4px 0 3px' }}>{s.label || ''}</div>
                {rows.map((r, j) => line((r && r.name) || '—', f(r && (r.amount != null ? r.amount : r.balance)), false, j))}
              </div>
            );
          }
          if (s.kind === 'note') {
            const txt = typeof s.text === 'string' ? s.text.trim() : '';
            if (!txt) return null;
            return (
              <div key={i} style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '.5px', color: ink, textTransform: 'uppercase', margin: '4px 0 3px' }}>Treasurer’s note</div>
                <div style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--ink-2)', whiteSpace: 'pre-wrap', textWrap: 'pretty' }}>{txt}</div>
              </div>
            );
          }
          return null;   // a section kind this build does not know → skip it, never throw
        })}
        <div style={{ fontSize: 10.5, color: 'var(--ink-3)', marginTop: 6, paddingTop: 8, borderTop: '1px solid var(--line)' }}>
          Prepared with TrinityOne · aggregate figures only{card.generatedAt ? ' · ' + card.generatedAt : ''}
        </div>
      </div>
    </div>
  );
}

// ── a PLANNING card: the church (a steward) shares a planning document into a group's chat (2026-11-30) ─────────────
// The kind-1 carries ['card','1',{type:'planning', id, title, subtitle, text}]; the plain `title / subtitle / text` stays in the
// body as the fallback every older build and the console show. Drawn ONLY for the church's own voice (CHAT_CARD_AUTHORS below).
// The text is DATA: it is only ever placed in the tree as a React text node (never innerHTML), bidi / zero-width controls are
// stripped so a card cannot reorder or hide what it shows, and every field is capped. The card body is clamped to a few lines;
// "Read full document" opens the whole text in a sheet.
const PLANNING_LIMITS = { title: 120, subtitle: 200, text: 12000 };
function planningCardClean(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.type !== 'planning') return null;
  const o = {};
  for (const k of Object.keys(PLANNING_LIMITS)) {
    const v = typeof raw[k] === 'string' ? raw[k].replace(/[​‪-‮⁠-⁤⁦-⁩﻿]/g, '') : '';
    o[k] = v.slice(0, PLANNING_LIMITS[k]);
  }
  o.title = o.title.trim(); o.subtitle = o.subtitle.trim();
  o.branded = raw.branded !== false;
  return (o.title || o.text.trim()) ? o : null;   // a card with nothing to show is no card: draw the plain body
}
// is the text long enough that eight lines will cut it off? (a heuristic: ~34 characters a line on a phone)
function planningNeedsReader(text) {
  const t = String(text || '');
  return t.length > 200 || t.split('\n').length > 6;
}
// The one line a room shows under its name in the chat list. Pulled out of the subscription effect so it can be run on its own.
// A planning card previews as its TITLE (its body is the whole document), and only when the author is the church.
function chatActivityPreview(e) {
  const k = (e.tags.find(t => t[0] === 'k') || [])[1];
  const ct = e.tags.find(t => t[0] === 'card');
  if (ct) {
    try {
      const cc = JSON.parse(ct[2]);
      if (chatCardKind(cc, e.pubkey) === 'planning') { const pc = planningCardClean(cc); if (pc && pc.title) return 'Planning: ' + pc.title; }
    } catch (x) {}
  }
  return k === 'verse' ? '📖 Shared a verse' : k === 'devotional' ? '🌅 Shared a devotional'
    : k === 'note' ? '📝 Shared a note' : k === 'prayer' ? '🙏 ' + e.content : e.content;
}
function PlanningReader({ card, ink, church, onClose }) {
  useCE(() => {
    const k = (e) => { if (e && e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  var root = document.querySelector('.trinity');
  var cls = root ? root.className : 'trinity';
  return ReactDOM.createPortal(
    <div className={cls} onClick={(e) => { if (e && e.stopPropagation) e.stopPropagation(); onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(34,28,22,.44)',
        backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'safe center',
        justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true"
        aria-label={'Planning document: ' + (card.title || '')}
        style={{ width: '100%', maxWidth: (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform && Capacitor.isNativePlatform()) ? 560 : 'min(1120px, 80vw)', maxHeight: '100%', display: 'flex',
          flexDirection: 'column', background: 'var(--surface)', borderRadius: 20,
          border: '1px solid var(--line)', boxShadow: '0 24px 70px rgba(0,0,0,.28)',
          overflow: 'hidden', fontFamily: 'var(--font-ui)' }}>
        {card.branded && church.banner ? <img src={church.banner} alt="" style={{ display: 'block', width: '100%', height: 100, objectFit: 'cover', flexShrink: 0 }} /> : null}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12,
          padding: '13px 16px 11px', borderBottom: '2px solid ' + ink, flexShrink: 0 }}>
          <button aria-label="Back" onClick={onClose}
            style={{ border: '1px solid var(--line)', background: 'var(--surface)',
              borderRadius: 10, minWidth: 36, minHeight: 36, display: 'flex',
              alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
              flexShrink: 0 }}>
            <Icon name="chevL" size={16} />
          </button>
          {card.branded ? (church.picture
            ? <img src={church.picture} alt="" style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover', flexShrink: 0 }} />
            : <div style={{ width: 38, height: 38, borderRadius: 10, flexShrink: 0, background: ink, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 14 }}>{(String(church.name || '').trim().split(/\s+/).map(function(w){return w[0]||'';}).join('').slice(0,2).toUpperCase()) || ''}</div>) : null}
          <div style={{ minWidth: 0, flex: 1 }}>
            {card.branded ? <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 16, color: ink, lineHeight: 1.15, overflow: 'hidden', textOverflow: 'ellipsis' }}>{church.name || ''}</div> : null}
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.4px', color: 'var(--ink-3)', textTransform: 'uppercase', marginTop: 2 }}>Planning</div>
          </div>
        </div>
        <div style={{ padding: '10px 18px 6px', flexShrink: 0 }}>
          {card.title ? <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20,
            lineHeight: 1.2, color: 'var(--ink)',
            overflowWrap: 'anywhere' }}>{card.title}</div> : null}
          {card.subtitle ? <div style={{ fontSize: 14, color: 'var(--ink-3)', marginTop: 3,
            overflowWrap: 'anywhere' }}>{card.subtitle}</div> : null}
        </div>
        <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto',
          padding: '14px 18px 26px' }}>
          <div style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55,
            color: 'var(--ink)', whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere' }}>{card.text}</div>
        </div>
      </div>
    </div>,
    document.body
  );
}
function PlanningCard({ card, church }) {
  const ch = church || {};
  const ink = cardInk(ch.accent);
  const c = planningCardClean(card);
  const [open, setOpen] = useC(false);
  if (!c) return null;
  const clampStyle = { fontSize: 13.5, lineHeight: 1.45, color: 'var(--ink-2)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', textWrap: 'pretty', display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 8, overflow: 'hidden' };
  return (
    <div data-chat-card="planning" style={{ maxWidth: 300, borderRadius: 16, overflow: 'hidden', background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
      <div style={{ padding: '10px 15px 9px', borderBottom: '2px solid ' + ink }}>
        <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '.6px', color: ink, textTransform: 'uppercase' }}>Planning</div>
        {c.title ? <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 16, color: 'var(--ink)', lineHeight: 1.2, marginTop: 3, overflowWrap: 'anywhere' }}>{c.title}</div> : null}
        {c.subtitle ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2, overflowWrap: 'anywhere' }}>{c.subtitle}</div> : null}
      </div>
      <div style={{ padding: '10px 15px 13px' }}>
        {c.text ? <div style={clampStyle}>{c.text}</div> : null}
        {planningNeedsReader(c.text)
          ? <button onClick={(e) => { if (e && e.stopPropagation) e.stopPropagation(); setOpen(true); }} style={{ border: 'none', background: 'none', padding: '8px 0 0', cursor: 'pointer', fontSize: 13, fontWeight: 700, color: ink, fontFamily: 'var(--font-ui)' }}>Read full document</button>
          : null}
      </div>
      {open ? <PlanningReader card={c} ink={ink} church={ch} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

// ── a card a MEMBER shares into a chat: a verse, or a commentary entry (share-chat-cards, owner 2026-11-17) ──────
// The SAME rich-message shape as the church's finance statement above: a kind-1 (or a DM envelope's `cd`) carrying
// ['card','1',json], with the plain words in the body as the fallback every older build and the steward console
// show. No image travels; this phone draws the card from the data, in HTML, from the church profile it holds.
//
// WHO MAY POST WHICH CARD TYPE — explicit, per author. Nothing on the relay restricts a ['card'] tag (the gateway
// never reads it), so the screen must: a finance statement is the CHURCH speaking, and a member who hand-builds
// one must not get it drawn as the church's letterhead. Anything not in this table is shown as its plain body.
const CHAT_CARD_AUTHORS = { finance: 'church', planning: 'church', verse: 'anyone', commentary: 'anyone' };
// Field caps for a member card; kept in step with _chatCardClean / _dmWrap in src/fellowship.src.js. A field of
// the wrong type or over its cap is dropped, and a card with no text is no card — never thrown on, never HTML.
const CHAT_CARD_LIMITS = { ref: 120, text: 4000, version: 40, source: 120, credit: 1000 };
function chatShareCard(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.type !== 'verse' && raw.type !== 'commentary') return null;
  const o = { type: raw.type };
  for (const k of Object.keys(CHAT_CARD_LIMITS)) {
    // bidi embedding/override/isolate controls and zero-width space / BOM-type characters are stripped, so a card
    // cannot reorder or hide what it shows; the direction MARKS (LRM/RLM/ALM) and ZWNJ/ZWJ are kept - Hebrew and
    // Arabic Bible text uses them. Same set as _chatCardClean in src/fellowship.src.js.
    const v = typeof raw[k] === 'string' ? raw[k].replace(/[\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, '') : '';
    if (v && v.length <= CHAT_CARD_LIMITS[k]) o[k] = v;
  }
  return o.text ? o : null;
}
// Is this author the church (its own key, or a steward on its church-signed roster)? isChurchVoice is the engine's
// answer; displayFor().isChurch (set only from the church's own key/voice doc, never a member's kind-0) is the
// fallback for a build of the engine without it.
function chatCardAuthorIsChurch(pubkey) {
  const F = window.Fellowship;
  if (!pubkey || !F) return false;
  try { if (F.isChurchVoice && F.isChurchVoice(pubkey)) return true; } catch (e) {}
  try { const d = F.displayFor && F.displayFor(pubkey); return !!(d && d.isChurch === true); } catch (e) { return false; }
}
// card object + its author → the kind this screen will DRAW, or null (= show the plain body).
function chatCardKind(card, authorPub) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return null;
  const who = Object.prototype.hasOwnProperty.call(CHAT_CARD_AUTHORS, card.type) ? CHAT_CARD_AUTHORS[card.type] : '';
  if (who === 'church') return chatCardAuthorIsChurch(authorPub) ? card.type : null;
  if (who === 'anyone') { const sc = chatShareCard(card); return sc ? sc.type : null; }
  return null;
}
// The plain words a card's body STARTS with — the sender builds the body from this (VerseShareSheet), and the
// receiver strips it back off to find the sender's own thoughts, which go UNDER the card as ordinary chat text.
function chatCardFallback(card) {
  if (!card) return '';
  if (card.type === 'commentary') return (card.ref || '') + (card.source ? ' — ' + card.source : '') + '\n\n' + (card.text || '') + (card.credit ? '\n\n' + card.credit : '');
  return '“' + (card.text || '') + '” — ' + (card.ref || '') + (card.version ? ' · ' + card.version : '');
}
// THE CARD IS BOUND TO THE BODY (audit 2026-11-17, M2). The body is what the steward console, an older build and
// every search read; a card that said something the body does not would show members words a moderator never
// sees. So a card is drawn ONLY when the body is exactly its words (chatCardFallback), optionally followed by a
// blank line and the sender's thoughts. Normalisation: none beyond the cleaning chatShareCard already does to the
// card's fields (bidi/zero-width stripped) - the sender builds the body FROM the cleaned card, so an honest
// message matches byte for byte. Returns the thoughts ('' for none), or null = not bound, draw the plain body.
function chatCardThoughts(card, body) {
  const t = typeof body === 'string' ? body : '';
  const pre = chatCardFallback(card);
  if (!pre) return null;
  if (t === pre) return '';
  if (t.startsWith(pre + '\n\n')) return t.slice(pre.length + 2).trim();
  return null;
}
// OUTSIDE THE APP A COMMENTARY CARRIES ITS FULL NOTICE (audit 2026-11-17, M1). A received commentary card holds the
// SHORT in-app credit; re-sharing it out of the app (the message menu's Share) swaps that back for the full
// notice, via commentaryFullCredit next to commentaryInAppCredit (app/screens-read.jsx, loaded with this file).
function chatCardOutsideText(card) {
  if (!card || card.type !== 'commentary' || !card.credit) return chatCardFallback(card);
  const full = (typeof commentaryFullCredit === 'function') ? commentaryFullCredit(card.credit) : card.credit;
  return chatCardFallback({ ...card, credit: full });
}
// The designed card itself. A verse card matches the share-image look (clay, serif, the reference underneath); a
// tap opens "Share as image" with the VERSE ONLY — never the sender's thoughts, which are not this member's to send
// out of the app (the same rule as the k=verse bubble). A commentary card carries its credit in small type.
function ChatShareCardView({ card, ctx }) {
  const [more, setMore] = useC(false);
  if (card.type === 'verse') {
    const open = (e) => { if (e && e.stopPropagation) e.stopPropagation(); if (ctx && ctx.openShare) ctx.openShare({ ref: card.ref || '', text: card.text, version: card.version || '' }); };
    return (
      <div data-chat-card="verse" role="button" aria-label={'Verse card: ' + (card.ref || '')} onClick={open} style={{
        maxWidth: 270, borderRadius: 18, overflow: 'hidden', cursor: 'pointer',
        background: 'linear-gradient(155deg, var(--clay), var(--clay-deep))', color: '#fff', boxShadow: 'var(--shadow)' }}>
        <div style={{ padding: '14px 18px 14px' }}>
          <div aria-hidden="true" style={{ fontFamily: 'var(--font-read)', fontSize: 44, lineHeight: 1, height: 22, opacity: .5, marginBottom: 2 }}>“</div>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 17.5, lineHeight: 1.42, margin: '0 0 12px', fontWeight: 500, textWrap: 'pretty', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            display: '-webkit-box', WebkitLineClamp: 14, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{card.text}</p>
          <div style={{ fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 12, letterSpacing: '.5px', textTransform: 'uppercase' }}>{card.ref || ''}{card.version ? ' · ' + card.version : ''}</div>
        </div>
      </div>
    );
  }
  const long = (card.text || '').length > 600;
  return (
    <div data-chat-card="commentary" style={{ maxWidth: 284, borderRadius: 18, padding: '13px 15px', background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', color: 'var(--ink)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay)', marginBottom: 3, textTransform: 'uppercase' }}>
        <Icon name="book" size={13} color="var(--clay)" /> Commentary · {card.ref || ''}</div>
      {card.source ? <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-3)', marginBottom: 8 }}>{card.source}</div> : null}
      <p data-card-body="1" style={{ fontFamily: 'var(--font-read)', fontSize: 14.5, lineHeight: 1.45, margin: 0, textWrap: 'pretty', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        ...(long && !more ? { display: '-webkit-box', WebkitLineClamp: 12, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : {}) }}>{card.text}</p>
      {long ? <button type="button" onClick={(e) => { if (e && e.stopPropagation) e.stopPropagation(); setMore(v => !v); }} style={{ border: 'none', background: 'none', padding: '6px 0 0', color: 'var(--clay)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>{more ? 'Show less' : 'Show all'}</button> : null}
      {card.credit ? <div data-card-credit="1" style={{ fontSize: 11, lineHeight: 1.35, color: 'var(--ink-2)', marginTop: 9, paddingTop: 7, borderTop: '1px solid var(--line)' }}>{card.credit}</div> : null}
    </div>
  );
}
// The sender's thoughts, under a card, as an ordinary bubble.
function ChatCardThoughts({ text, me }) {
  if (!text) return null;
  return (
    <div data-card-thoughts="1" style={{ maxWidth: 270, marginTop: 6, borderRadius: 18, padding: '10px 14px', background: me ? 'var(--clay)' : 'var(--surface)', color: me ? '#fff' : 'var(--ink)',
      border: me ? 'none' : '1px solid var(--line)', boxShadow: 'var(--shadow)', borderBottomRightRadius: me ? 5 : 18, borderBottomLeftRadius: me ? 18 : 5 }}>
      <p style={{ fontFamily: 'var(--font-ui)', fontSize: 14.5, lineHeight: 1.45, margin: 0, textWrap: 'pretty', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{TrinityLinkify.render(text)}</p>
    </div>
  );
}

function Bubble({ m, ctx, summary, onReact, pickerOpen, onOpenPicker, live, canModerate, isPinned, menuOpen, onOpenMenu, onPin, onUnpin, onRemove, onReply, replyParent, onDelete, onEdit, modBusy, flash, reactors, hidePreview }) {
  const me = m.me;
  const bg = me ? 'var(--clay)' : 'var(--surface)';
  const fg = me ? '#fff' : 'var(--ink)';
  const mod = { canModerate, isPinned, menuOpen, onOpenMenu, onPin, onUnpin, onRemove, onReply, replyParent, onDelete, onEdit, modBusy, flash };
  const react = <ReactionsRow me={me} summary={summary} onReact={onReact} pickerOpen={pickerOpen} onOpenPicker={onOpenPicker} live={live} reactors={reactors} />;

  if (m.kind === 'verse') {
    return (
      <Row me={me} m={m} ctx={ctx} mod={mod}>
        {/* ONLY the verse itself goes to "Share as image": m.verse is a RECEIVED event's payload, and its `comment` is the
            SENDER's thoughts, which are not this member's to send out of the app. */}
        <div onClick={() => ctx.openShare({ ref: m.verse.ref, text: m.verse.text, version: m.verse.version })} style={{
          maxWidth: 270, borderRadius: 18, padding: 0, overflow: 'hidden', cursor: 'pointer',
          background: 'linear-gradient(155deg, var(--clay), var(--clay-deep))', color: 'var(--on-clay)', boxShadow: 'var(--shadow)',
        }}>
          <div style={{ padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 800, letterSpacing: '.6px', opacity: .9, marginBottom: 7 }}>
              <Icon name="sparkle" size={13} stroke={2} color="#fff" /> SHARED A VERSE</div>
            <p style={{ fontFamily: 'var(--font-read)', fontSize: 17, lineHeight: 1.42, margin: '0 0 9px', fontWeight: 500, textWrap: 'pretty' }}>“{m.verse.text}”</p>
            <div style={{ fontWeight: 700, fontSize: 12.5 }}>{m.verse.ref} · {m.verse.version}</div>
            {m.verse.comment ? <div style={{ fontSize: 13.5, lineHeight: 1.4, marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,.22)', textWrap: 'pretty' }}>{TrinityLinkify.render(m.verse.comment)}</div> : null}
          </div>
        </div>
        {react}
      </Row>
    );
  }

  if (m.kind === 'flagged') {
    const def = resolveFlag(m.flag);
    if (def) {
      const ac = flagCss(def.accent);
      return (
        <Row me={me} m={m} ctx={ctx} mod={mod}>
          <div style={{ maxWidth: 280 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, fontWeight: 800, letterSpacing: '.5px', color: ac, margin: '0 0 4px 2px' }}>
              <Icon name={def.icon} size={12} color={ac} /> {def.label.toUpperCase()}</div>
            <div style={{ borderRadius: 18, padding: '10px 14px', background: bg, color: fg,
              border: me ? 'none' : '1.5px solid color-mix(in oklab, ' + ac + ' 38%, var(--line))', boxShadow: 'var(--shadow)',
              borderBottomRightRadius: me ? 5 : 18, borderBottomLeftRadius: me ? 18 : 5 }}>
              {/* pre-wrap: the author's line breaks are IN the message — HTML just collapses them. Miriam had an
                  order of service and nowhere to put it, so she pasted it into a notice and the congregation
                  received hymn numbers, readings and prayers welded into one paragraph. `pretty` still handles
                  the wrapping within each line. */}
              <p style={{ fontFamily: 'var(--font-ui)', fontSize: 14.5, lineHeight: 1.45, margin: 0, textWrap: 'pretty', whiteSpace: 'pre-wrap' }}>{TrinityLinkify.render(m.text)}</p>
            </div>
          </div>
          {react}
        </Row>
      );
    }
    // unknown/removed tag → fall through to a plain message so old messages never break
  }

  if (m.kind === 'devotional') {
    const c = m.card || {};
    return (
      <Row me={me} m={m} ctx={ctx} mod={mod}>
        <div onClick={() => ctx.openDevotional && ctx.openDevotional()} style={{ maxWidth: 280, borderRadius: 18, overflow: 'hidden', cursor: 'pointer',
          background: 'linear-gradient(155deg, #6BA17C, #3C6E57)', color: '#fff', boxShadow: 'var(--shadow)' }}>
          <div style={{ padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 800, letterSpacing: '.6px', opacity: .9, marginBottom: 7 }}>
              <Icon name="sun" size={13} stroke={2} color="#fff" /> DEVOTIONAL</div>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, marginBottom: 5 }}>{c.title}</div>
            {c.excerpt ? <p style={{ fontFamily: 'var(--font-read)', fontSize: 14.5, lineHeight: 1.45, margin: '0 0 8px', opacity: .95, textWrap: 'pretty' }}>{c.excerpt}</p> : null}
            <div style={{ fontWeight: 700, fontSize: 12 }}>{c.series ? c.series + ' · ' : ''}{c.ref}</div>
          </div>
        </div>
        {react}
      </Row>
    );
  }

  if (m.kind === 'note') {
    const c = m.card || {};
    return (
      <Row me={me} m={m} ctx={ctx} mod={mod}>
        <div style={{ maxWidth: 280, borderRadius: 18, padding: '13px 15px', background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay)', marginBottom: 6 }}>
            <Icon name="pen" size={13} color="var(--clay)" /> NOTE · {c.ref}</div>
          {c.text ? <p style={{ fontFamily: 'var(--font-read)', fontSize: 14, lineHeight: 1.4, margin: '0 0 8px', color: 'var(--ink-2)', fontStyle: 'italic', textWrap: 'pretty' }}>“{c.text}”</p> : null}
          <p style={{ fontFamily: 'var(--font-ui)', fontSize: 14.5, lineHeight: 1.45, margin: 0, color: 'var(--ink)', textWrap: 'pretty', whiteSpace: 'pre-wrap' }}>{TrinityLinkify.render(c.note)}</p>
        </div>
        {react}
      </Row>
    );
  }

  if (m.kind === 'poll') {
    const p = m.poll || {}; const opts = Array.isArray(p.options) ? p.options : [];
    const counts = opts.map((_, i) => ((summary || []).find(s => s.emoji === String(i)) || {}).count || 0);
    const total = counts.reduce((a, b) => a + b, 0);
    const mine = ((summary || []).find(s => s.mine) || {}).emoji;
    return (
      <Row me={me} m={m} ctx={ctx} mod={mod}>
        <div style={{ maxWidth: 290, borderRadius: 18, padding: '13px 15px', background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay)', marginBottom: 7 }}><Icon name="sliders" size={13} color="var(--clay)" /> POLL</div>
          <p style={{ fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 15, lineHeight: 1.3, margin: '0 0 10px' }}>{p.question}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {opts.map((o, i) => {
              const c = counts[i]; const pct = total ? Math.round((c / total) * 100) : 0; const voted = mine === String(i);
              return (
                <button key={i} onClick={() => onReact && onReact(String(i))} style={{ position: 'relative', overflow: 'hidden', textAlign: 'left', padding: '9px 12px', borderRadius: 11, cursor: 'pointer', fontFamily: 'var(--font-ui)', border: voted ? '1.5px solid var(--clay)' : '1px solid var(--line)', background: 'var(--surface-2)' }}>
                  <div style={{ position: 'absolute', inset: 0, width: pct + '%', background: voted ? 'color-mix(in oklab, var(--clay) 16%, transparent)' : 'color-mix(in oklab, var(--ink) 7%, transparent)', transition: 'width .3s' }} />
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: voted ? 700 : 600, color: 'var(--ink)' }}>
                    <span style={{ flex: 1, minWidth: 0 }}>{o}{voted ? ' ✓' : ''}</span>
                    <span style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 700 }}>{pct}%</span>
                  </div>
                </button>
              );
            })}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 8 }}>{total} vote{total === 1 ? '' : 's'} · tap to vote</div>
        </div>
        {react}
      </Row>
    );
  }

  const plain = () => (
    <Row me={me} m={m} ctx={ctx} mod={mod}>
      <div style={{ maxWidth: 270, borderRadius: 18, padding: '10px 14px', background: bg, color: fg,
        border: me ? 'none' : '1px solid var(--line)', boxShadow: 'var(--shadow)',
        borderBottomRightRadius: me ? 5 : 18, borderBottomLeftRadius: me ? 18 : 5 }}>
        <p style={{ fontFamily: 'var(--font-ui)', fontSize: 14.5, lineHeight: 1.45, margin: 0, textWrap: 'pretty', whiteSpace: 'pre-wrap' }}>{TrinityLinkify.render(m.text)}</p>
        {typeof TrinityLinkPreview !== 'undefined' ? <TrinityLinkPreview.Previews text={m.text} hidden={hidePreview} /> : null}
      </div>
      {react}
    </Row>
  );
  // a card TYPE this build does not know, or one not allowed from this author, or one not bound to its body →
  // the plain-text body (forward-compat: a newer card type degrades to its text, PLAN-UX-E §3/§6).
  if (m.kind === 'card') return <ChatCardBubble m={m} ctx={ctx} me={me} mod={mod} react={react} plain={plain} />;
  return plain();
}

// A card message's bubble. Its own component so that WHO MAY POST IT is re-asked when the church's steward roster
// arrives ('trinity-church-trust', fired by the engine's _fireTrust): a delegated steward's finance statement read
// before the roster landed is text at first, and becomes the card when the roster says who they are - without
// waiting for the room to re-render (audit 2026-11-17, L5). Profiles arriving can change displayFor().isChurch too.
// 'trinity-profiles' fires once per incoming profile, so the bubble re-asks on every event but only RE-RENDERS when
// the answer changes (re-audit 2026-11-17): the kind lives in state and is set only on a change.
function ChatCardBubble({ m, ctx, me, mod, react, plain }) {
  const c = m.card || {};
  const [ck, setCk] = useC(() => chatCardKind(c, m.pubkey));   // per-author allow-list: a member's "finance" card is NOT drawn as the church's
  const ckRef = useCR(ck);
  ckRef.current = ck;
  useCE(() => {
    const recheck = () => { const k = chatCardKind(m.card || {}, m.pubkey); if (k !== ckRef.current) { ckRef.current = k; setCk(k); } };
    recheck();   // a new card/author on this bubble
    window.addEventListener('trinity-church-trust', recheck);
    window.addEventListener('trinity-profiles', recheck);
    return () => { window.removeEventListener('trinity-church-trust', recheck); window.removeEventListener('trinity-profiles', recheck); };
  }, [m.card, m.pubkey]);
  if (ck === 'verse' || ck === 'commentary') {
    const sc = chatShareCard(c);
    const thoughts = chatCardThoughts(sc, m.text);
    if (thoughts === null) return plain();   // the card's words are not the body's: draw the body, never an unbound card
    return (
      <Row me={me} m={m} ctx={ctx} mod={mod}>
        <ChatShareCardView card={sc} ctx={ctx} />
        <ChatCardThoughts text={thoughts} me={me} />
        {react}
      </Row>
    );
  }
  if (ck === 'finance') {
    return (
      <Row me={me} m={m} ctx={ctx} mod={mod}>
        <FinanceCard card={c} church={ctx && ctx.church} />
        {react}
      </Row>
    );
  }
  if (ck === 'planning') {
    if (!planningCardClean(c)) return plain();   // nothing drawable in it: show the plain body, never an empty card
    return (
      <Row me={me} m={m} ctx={ctx} mod={mod}>
        <PlanningCard card={c} church={ctx && ctx.church} />
        {react}
      </Row>
    );
  }
  return plain();
}

// shareable text for any message kind (plain text, verse, or a shared card)
function shareTextOf(m) {
  if (!m) return '';
  // a member-shared verse/commentary card → the card's own words only: the body also carries the SENDER's thoughts,
  // which are not this member's to send on (the same rule as the verse card's tap).
  if (m.kind === 'card') { const sc = chatShareCard(m.card); if (sc && chatCardThoughts(sc, m.text) !== null) return chatCardFallback(sc); }
  if (m.text) return m.text;   // a resource card (PLAN-UX-E) always carries the statement text here → shared verbatim
  if (m.kind === 'verse' && m.verse) return '“' + m.verse.text + '” — ' + m.verse.ref + (m.verse.version ? ' (' + m.verse.version + ')' : '');
  if (m.kind === 'card' && m.card) return [m.card.title, m.card.periodLabel].filter(Boolean).join(' — ');   // fallback if a card ever lacked a text body
  if (m.card) return [m.card.title, m.card.ref, m.card.text].filter(Boolean).join('\n');
  if (m.kind === 'poll' && m.poll) return '📊 ' + (m.poll.question || 'Poll');
  return '';
}
// Keep an open message-actions menu on the screen. The menu drops from the ⋯ button: top: 24 (just under it)
// and its NEAR edge pinned to the button's side (the bubble's inner edge, via left:'100%' / right:'100%'),
// growing INWARD toward the centre so that near edge can never leave the viewport. But a bubble that is
// itself almost full width puts the inner edge close to the FAR gutter, and a 150–240px card can run its far
// edge past the opposite screen edge; and a message low on the screen can run the card's bottom off the
// viewport. There is no pure-CSS way to measure those offsets, so once the card has mounted we read its box
// and, if it overflows, slide it back with a transform — horizontally (right overflow first, then guard the
// left edge) and vertically (bottom overflow first, then guard the top edge). Used by both Row and DMSwipe.
// The render-jsx-screen unit harness has no layout engine and never invokes element refs, so this is inert
// there; it runs in a real browser and on device, which is where the clamp must be checked.
function clampMenuIntoView(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function' || typeof window === 'undefined') return;
  el.style.transform = '';
  var docEl = window.document && window.document.documentElement;
  var vw = window.innerWidth || (docEl && docEl.clientWidth) || 0;
  var vh = window.innerHeight || (docEl && docEl.clientHeight) || 0;
  if (!vw || !vh) return;
  var clipTop = 0, clipBottom = vh;
  var sc = el.parentElement;
  while (sc && sc !== document.body) {
    var ov = getComputedStyle(sc).overflowY;
    if (ov === 'auto' || ov === 'scroll') { var scr = sc.getBoundingClientRect(); clipTop = Math.max(clipTop, scr.top); clipBottom = Math.min(clipBottom, scr.bottom); break; }
    sc = sc.parentElement;
  }
  var pad = 6, r = el.getBoundingClientRect(), dx = 0, dy = 0;
  if (r.right > vw - pad) dx = (vw - pad) - r.right;
  if (r.left + dx < pad) dx = pad - r.left;
  if (r.bottom > clipBottom - pad) dy = (clipBottom - pad) - r.bottom;
  if (r.top + dy < clipTop + pad) dy = (clipTop + pad) - r.top;
  if (dx || dy) el.style.transform = 'translate(' + Math.round(dx) + 'px, ' + Math.round(dy) + 'px)';
}
function Row({ me, m, children, ctx, mod }) {
  const d = (m.pubkey && window.Fellowship && window.Fellowship.displayFor) ? window.Fellowship.displayFor(m.pubkey) : { handle: m.handle, color: m.color };
  const canDM = !!(m.pubkey && ctx && ctx.openDM && (!ctx.canDMPeer || ctx.canDMPeer(m.pubkey)));   // safeguarding gate
  const M = mod || {};
  // SWIPE TO REPLY. Drag a bubble to the right and let go. It sits on Row rather than on each bubble kind so
  // a verse, a poll and an ordinary message all behave the same — the alternative was four copies drifting
  // apart, which is how this app ended up with two different reaction sets.
  //
  // A mostly-VERTICAL drag resets the offset and gets out of the way so the
  // message list still scrolls normally. Only a clearly horizontal drag arms the reply.
  // ⚠ THE OFFSET LIVES IN THE REF, AND `dx` STATE EXISTS ONLY TO REDRAW. The first version read `dx` state in
  // onTE, and `dx` there is whatever the LAST COMPLETED RENDER captured — not what the finger last did. React
  // schedules a touchmove update on InputContinuousLane (a Scheduler macrotask), and Android coalesces
  // touchmoves to the frame, so the final move of a flick and the touchend that follows it routinely arrive in
  // the SAME dispatch with no render in between. onTE then tests a stale offset, the threshold is missed and
  // nothing replies — while the arrow the member watched fill in says it should have. Measured by driving
  // these three handlers with no redraw between the move and the lift: see
  // scripts/a-direct-message-can-be-answered.test.mjs. Read `swipe.current.dx`, never `dx`.
  // The swipe itself now lives in app/reply-kit.jsx (TrinityReplyKit.useSwipe) — ONE copy shared with the
  // member DM and the console DM. Everything the notes above say still holds; it is just implemented there.
  const canReply = typeof M.onReply === 'function';
  const sw = TrinityReplyKit.useSwipe(M.onReply, { enabled: canReply });
  return (
    // touch-action: pan-y lets the message list keep scrolling and tells the compositor NOT to treat a
    // HORIZONTAL drag as a pan it owns. Without it the browser may claim the gesture for an ancestor scroller
    // and fire touchcancel part-way through the drag; React attaches touch listeners passively, so
    // preventDefault() cannot do this job and the CSS has to.
    // zIndex: while THIS row's menu is open the whole row is lifted above the rows after it. The menu opens BELOW
    // its message (top:100%) and each row is its own stacking context (the trinityFade entrance), so the menu's own
    // zIndex:5 only ranks it inside the row and the NEXT message painted over it. Gated on the menu ONLY: the reaction
    // picker opens upward and needs no lift.
    <div {...sw.handlers} data-msg-id={m.id} onContextMenu={(e) => { e.preventDefault(); }}
      style={{ display: 'flex', flexDirection: 'column', alignItems: me ? 'flex-end' : 'flex-start', animation: 'trinityFade .3s ease both',
        position: 'relative', zIndex: M.menuOpen ? 30 : undefined,
        // brief gold flash when the pinned banner scrolls here (M.flash, self-clearing in the chat room)
        ...(M.flash ? { outline: '2px solid var(--gold)', outlineOffset: 2, borderRadius: 14, background: 'color-mix(in oklab, var(--gold) 12%, transparent)', transition: 'outline-color .3s, background .3s' } : {}),
        ...sw.style }}>
      {/* the arrow appears from under the bubble as it moves, and fills in once far enough to let go */}
      {sw.cue}
      {!me ? <div onClick={() => canDM && ctx.openDM(m.pubkey)} title={canDM ? 'Message ' + d.handle : ''} style={{ display: 'flex', alignItems: 'center', gap: 7, margin: '0 0 4px 4px', cursor: canDM ? 'pointer' : 'default' }}>
        <UserAvatar av={avOf(d)} name={d.handle} size={22} onTap={m.pubkey && !(window.Fellowship && m.pubkey === window.Fellowship.myPubkey) && ctx && ctx.openMember ? () => ctx.openMember(m.pubkey) : undefined} />
        {/* A PARISH LETTER: the church's name on the letterhead, the person's underneath. Round 6 had a vicar's
            welcome to her whole congregation arrive attributed to "Member", which a member called a
            noticeboard "signed by nobody". `signedBy` is only ever set from the church-signed steward roster,
            so this line cannot be forged by an ordinary member. */}
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>{d.handle}</span>
        {d.signedBy ? (
          <span style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 500 }}>
            · {d.signedBy}{d.signedRole ? ', ' + d.signedRole : ''}
          </span>
        ) : null}
        {d.nip05 ? (() => {
          const h = String(d.nip05).split('@')[0];                                           // the @nicename (NIP-05 local part)
          const dup = d.handle && d.handle.toLowerCase().replace(/[^a-z0-9]+/g, '') === h.toLowerCase();   // name already IS the handle — don't repeat it
          return <React.Fragment>
            {!dup ? <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--sage)' }}>@{h}</span> : null}
            <Icon name="check" size={11} stroke={3} color="var(--sage)" />
          </React.Fragment>;
        })() : null}
        <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>{m.when}{m.edited ? ' · edited' : ''}</span>
      </div> : null}
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: me ? 'flex-end' : 'flex-start' }}>
        {M.replyParent
          ? TrinityReplyKit.quote({ variant: 'card',
              who: M.replyParent.me ? 'You' : ((window.Fellowship && window.Fellowship.displayFor && window.Fellowship.displayFor(M.replyParent.pubkey).handle) || 'someone'),
              text: shareTextOf(M.replyParent) || '…' })
          // it IS a reply, but the parent isn't in the loaded window (thin pipe) or was hidden/deleted — keep the
          // reply context without leaking any content (audit U2 + U3)
          : m.replyTo ? TrinityReplyKit.quote({ variant: 'card', missing: true }) : null}
        {children}
        {(M.canModerate || M.onDelete || M.onEdit || (!me && canDM && ctx && ctx.openDM) || M.onReply) ? (
          <React.Fragment>
            <button data-msg-menu="1" onClick={M.onOpenMenu} title="Message actions" aria-label="Message actions" aria-haspopup="menu" aria-expanded={!!M.menuOpen} {...(() => { const base = { position: 'absolute', top: -7, [me ? 'left' : 'right']: -30, border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 999, width: 30, height: 30, cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'var(--shadow)' }; const replyOnly = !(M.canModerate || M.onDelete || M.onEdit || (!me && canDM && ctx && ctx.openDM)); return replyOnly ? TrinityReplyKit.dotsProps(true, 30, base) : { style: base }; })()}><Icon name="dots" size={15} /></button>
            {/* THE MENU DROPS FROM THE ⋯ BUTTON, like a phone context menu at the tap point. History, because
                this corner has been wrong twice: it first opened at `top: 18` (across the bubble, hiding the
                words being answered — Oppo screenshot, 411px). The fix for THAT was `top: 100%` (below the
                whole bubble) — but on a TALL message (a long broadcast) the ⋯ is at the message's top while
                `100%` is ~600px lower, so the card rendered down beside the FOLLOWING message, detached from
                the one it acts on (Oppo, owner-reported). The owner's call: open it AT the button and let it
                overlay the top of its own message — a context menu at the finger beats one that floats off.
                So it hugs the ⋯ in BOTH axes. Vertically: `top: 24`, just under the button (the button is
                `top: -7`, height 30, so its bottom is at 23). Horizontally: the NEAR edge is pinned to the
                button's side — the bubble's INNER edge (`left:'100%'` for everyone else's message, whose dots
                are at the bubble's right edge; `right:'100%'` for my own, whose dots are at the left edge) —
                and it grows INWARD toward the centre, so that near edge can never leave the screen. A bubble
                that is itself almost full width, or a message low on the screen, can still push the card's FAR
                or BOTTOM edge off-viewport, so `clampMenuIntoView` (the ref) measures the mounted card and
                slides it back in both axes. The unit harness has no layout engine and never runs that ref —
                the clamp is a device/browser check. */}
            {M.menuOpen ? (
              <div data-msg-menu="1" ref={clampMenuIntoView} style={{ position: 'absolute', top: 24, [me ? 'right' : 'left']: '100%', zIndex: 5, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, boxShadow: 'var(--shadow-lg)', padding: 5, minWidth: 150, maxWidth: 240, display: 'flex', flexDirection: 'column', gap: 2 }}>
                {M.onReply ? <button onClick={M.onReply} style={{ display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', cursor: 'pointer', padding: '8px 10px', borderRadius: 8, fontFamily: 'var(--font-ui)', fontSize: 13.5, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="reply" size={15} color="var(--ink-2)" /> Reply</button> : null}
                {/* REPLY PRIVATELY — answer the person, not the room. Two conditions, and both matter:
                    · not my own message (replying privately to yourself is nonsense), and
                    · canDM, which is the SAFEGUARDING gate. The relay refuses a DM to a child from anyone who
                      is not a cleared adult or that child's guardian, so offering the button where the message
                      would be refused would hand someone a one-tap route to a silent failure — or, worse, the
                      impression that a private line to a 13-year-old is on offer. Hidden, not disabled: an
                      inert control invites the question "why not?" about a particular child. */}
                {(!me && canDM && ctx && ctx.openDM) ? <button onClick={() => { if (M.onOpenMenu) M.onOpenMenu(); ctx.openDM(m.pubkey); }} style={{ display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', cursor: 'pointer', padding: '8px 10px', borderRadius: 8, fontFamily: 'var(--font-ui)', fontSize: 13.5, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="lock" size={15} color="var(--sage)" /> Reply privately</button> : null}
                {M.canModerate ? <button onClick={M.isPinned ? M.onUnpin : M.onPin} disabled={!!M.modBusy} style={{ opacity: M.modBusy ? .45 : 1, display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', cursor: M.modBusy ? 'default' : 'pointer', padding: '8px 10px', borderRadius: 8, fontFamily: 'var(--font-ui)', fontSize: 13.5, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="pin" size={15} color="var(--gold)" /> {M.isPinned ? 'Unpin message' : 'Pin message'}</button> : null}
                {M.canModerate ? <button onClick={M.onRemove} disabled={!!M.modBusy} style={{ opacity: M.modBusy ? .45 : 1, display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', cursor: M.modBusy ? 'default' : 'pointer', padding: '8px 10px', borderRadius: 8, fontFamily: 'var(--font-ui)', fontSize: 13.5, fontWeight: 600, color: 'var(--clay)', textAlign: 'left' }}><Icon name="trash" size={15} color="var(--clay)" /> Remove message</button> : null}
                {M.onEdit ? <button onClick={M.onEdit} style={{ display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', cursor: 'pointer', padding: '8px 10px', borderRadius: 8, fontFamily: 'var(--font-ui)', fontSize: 13.5, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="edit" size={15} color="var(--ink-2)" /> Edit</button> : null}
                {M.onDelete ? <button onClick={M.onDelete} style={{ display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', cursor: 'pointer', padding: '8px 10px', borderRadius: 8, fontFamily: 'var(--font-ui)', fontSize: 13.5, fontWeight: 600, color: 'var(--clay)', textAlign: 'left' }}><Icon name="trash" size={15} color="var(--clay)" /> Delete</button> : null}
              </div>
            ) : null}
          </React.Fragment>
        ) : null}
      </div>
      {/* E1: a queued message says so, instead of looking identical to one that arrived. "Waiting to send"
          is the honest state — it hasn't failed, and it hasn't gone; it will go when there's signal. */}
      {me ? (m._failed ? (
        // The relay refused this (blocked/invalid, or retries exhausted). Say so, and let the member act —
        // the words aren't lost, but they aren't going without a decision.
        <span style={{ fontSize: 11, color: 'var(--clay-ink)', margin: '3px 4px 0', display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Icon name="bolt" size={11} color="currentColor" />Couldn’t send{m._reason ? ' — ' + m._reason : ''}
          <button onClick={() => window.Fellowship.requeue(m.id)} style={{ border: 'none', background: 'none', padding: 0, color: 'var(--clay-ink)', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 11, textDecoration: 'underline' }}>Try again</button>
          <button onClick={() => window.Fellowship.dropQueued(m.id)} style={{ border: 'none', background: 'none', padding: 0, color: 'var(--ink-3)', fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 11, textDecoration: 'underline' }}>Discard</button>
        </span>
      ) : (
        <span style={{ fontSize: 12, color: m._pending ? 'var(--clay-ink)' : 'var(--ink-2)', margin: '3px 4px 0', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {m._pending ? <React.Fragment><Icon name="clock" size={11} color="currentColor" />Waiting to send</React.Fragment> : (m.when + (m.edited ? ' · edited' : ''))}
        </span>
      )) : null}
    </div>
  );
}

// map a Nostr event → a chat bubble
function fmtClock(ts) { try { return new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { return ''; } }
function relTime(ts) {
  const d = new Date(ts * 1000), now = new Date();
  if (d.toDateString() === now.toDateString()) return fmtClock(ts);
  return Math.round((now - d) / 864e5) === 1 ? 'Yesterday' : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
// plain text of a message event (text, or the words inside a shared card) for search
function searchableText(e) {
  // a resource card (PLAN-UX-E) → its title/period plus the plain-text body already in `content`
  const cardTag = e.tags.find(t => t[0] === 'card');
  if (cardTag) { try { const c = JSON.parse(cardTag[2]); return [c && c.title, c && c.subtitle, c && c.periodLabel, e.content].filter(Boolean).join(' '); } catch { return e.content; } }
  const k = (e.tags.find(t => t[0] === 'k') || [])[1];
  if (k === 'verse' || k === 'note' || k === 'devotional') {
    try { const c = JSON.parse(e.content); return [c.text, c.note, c.title, c.excerpt, c.ref].filter(Boolean).join(' '); } catch { return e.content; }
  }
  return e.content;
}
// Steward-defined chat tags (Testimony, Praise, …), cached here so the pure render helpers below resolve a
// custom flag id → its label/icon/accent. ChatRoom keeps this in sync from Fellowship.subscribeMessageTags.
let _MSGTAGS = [];
const MSGTAG_CSS = { gold: 'var(--gold)', sage: 'var(--sage)', clay: 'var(--clay)', sky: '#5360D6', plum: '#C24B7A', teal: '#2E8B8B' };
const flagCss = (accent) => MSGTAG_CSS[accent] || 'var(--clay)';
// Prayer request is the default tag — editable/removable by the church, but always resolvable so an old
// prayer message (or a church that never configured tags) still renders as a prayer.
const MSGTAG_PRAYER = { id: 'prayer', label: 'Prayer request', icon: 'pray', accent: 'gold' };
const resolveFlag = (id) => _MSGTAGS.find(t => t.id === id) || (id === 'prayer' ? MSGTAG_PRAYER : null);
const BUILTIN_KTAGS = ['verse', 'devotional', 'note', 'poll'];   // real card kinds; 'prayer' is now a flag
// ── EDITING A SENT MESSAGE (group room + DM thread) — PURE helpers, lifted and RUN by tests (rule 3) ─────────────────────
// An edit never makes a bubble; it rewrites the text of the one it names, in place, so position, reactions and reply anchors
// are untouched and the original `when` stays. Two steps, deliberately apart:
//   chatFoldEdit      STASH the newest edit per original id (newest created_at wins, ties → larger event id). NO author test:
//                     an edit can arrive BEFORE its message, when that message's author is not yet known.
//   chatApplyEditTo   rewrite the target — the FORGERY GUARD lives here, where the target's author is in hand: an edit whose
//                     author is not the message's author is ignored. Called after an edit is stashed AND after every message
//                     arrival, so a message that lands after its edit still folds. Text-only (a card/verse/poll is never rewritten).
// Mirrors _editFold/_editFor in src/fellowship.src.js; the steward console carries its own copy (src/steward.src.js).
const CHAT_KIND_EDIT = 1971;
function chatFoldEdit(stash, origId, ed) {
  if (!stash || !origId || !ed || typeof ed.text !== 'string' || !ed.author) return false;
  const prev = stash.get(origId);
  if (prev && (prev.ts > ed.ts || (prev.ts === ed.ts && prev.id >= ed.id))) return false;
  stash.set(origId, { text: ed.text, ts: ed.ts, id: ed.id, author: ed.author });
  return true;
}
function chatApplyEditTo(msgs, stash, origId) {
  const ed = stash && stash.get(origId);
  if (!ed) return msgs;
  const i = msgs.findIndex(x => x.id === origId);
  if (i < 0) return msgs;                                   // the target is not here yet: the stash is kept, and a later arrival re-applies it
  const m = msgs[i];
  if (ed.author !== m.pubkey) return msgs;                  // FORGERY GUARD (at apply time): only the author may rewrite their own words
  if (m.kind && m.kind !== 'flagged') return msgs;          // text only (a flagged prayer line is still plain words)
  if (m.text === ed.text && m.edited) return msgs;
  const next = msgs.slice(); next[i] = { ...m, text: ed.text, edited: true }; return next;
}
// Is "Edit" offered on this message? Own, settled (not still queued/failed), plain text. `room` = the group object
// ({ invite, team, encrypted }), or null for a DM. An unsealed invite-only/team room is NOT held back (owner 2026-12-08:
// enable edit in private/team rooms): the edit is a KIND_EDIT the relay's read gate serves to members only — proven in
// scripts/an-edit-of-a-chat-line-is-gated-like-the-line-itself — so it is no more exposed than the room's own plaintext
// messages. The pre-2026-07-29-relay leak (plan R2) cannot occur on the current fleet, which has no such relays.
function chatCanEdit(m, room, engineHasEdit) {
  if (!m || !engineHasEdit) return false;
  if (!(m.me || m.mine)) return false;
  if (m._pending || m._failed) return false;
  if (typeof m.id === 'string' && m.id.indexOf('me-') === 0) return false;     // a local mock bubble, never sent
  if (m.kind && m.kind !== 'flagged') return false;
  if (m.card || m.eventId || m.careOffer) return false;                         // DM cards / event notices are not plain text
  if (typeof (m.text !== undefined ? m.text : m.content) !== 'string') return false;
  return true;
}
function evtToMsg(e) {
  const me = e.pubkey === window.Fellowship.myPubkey;
  const kTag = (e.tags.find(t => t[0] === 'k') || [])[1];
  // NIP-10: a reply carries an 'e' tag pointing at the message it answers (marked 'reply', else the first e-tag)
  const replyTo = (e.tags.find(t => t[0] === 'e' && t[3] === 'reply') || e.tags.find(t => t[0] === 'e') || [])[1] || null;
  const podTag = (e.tags.find(t => t[0] === 'pod') || [])[1] || null;
  const base = { id: e.id, me, pubkey: e.pubkey, when: fmtClock(e.created_at), _ts: e.created_at, replyTo, _podTag: podTag };
  const cardTag = e.tags.find(t => t[0] === 'card');
  if (cardTag) { try { const card = JSON.parse(cardTag[2]); if (card && typeof card === 'object' && !Array.isArray(card)) return { ...base, kind: 'card', card, text: e.content }; } catch {} }
  if (kTag === 'verse') { try { return { ...base, kind: 'verse', verse: JSON.parse(e.content) }; } catch {} }
  if (kTag === 'devotional') { try { return { ...base, kind: 'devotional', card: JSON.parse(e.content) }; } catch {} }
  if (kTag === 'note') { try { return { ...base, kind: 'note', card: JSON.parse(e.content) }; } catch {} }
  if (kTag === 'poll') { try { return { ...base, kind: 'poll', poll: JSON.parse(e.content) }; } catch {} }
  if (kTag && !BUILTIN_KTAGS.includes(kTag)) return { ...base, kind: 'flagged', flag: kTag, text: e.content };   // prayer + any steward-defined tag; resolved to its label at render
  return { ...base, text: e.content };
}

// THE ONE-FRAME GAP WHERE A JUST-SENT MESSAGE BLINKS OUT. A message is published, the relay ACKs it, and the
// engine drops it from the outbox ON THAT ACK (sendMessage / sendDM: `_outbox = _outbox.filter(...)` → _outboxSave
// → onOutbox → the `queued`/`dmQueued` state loses it). But the authoritative copy only lands in `msgs` a beat
// later, through the SEPARATE subscription echo (subscribeGroup kinds [1,5] / subscribeThread kind 4). For that
// beat the message is in NEITHER `msgs` NOR `queued`, so a plain `[...msgs, ...queued.filter(not-have)]` drops
// it — it vanishes and then reappears when the echo arrives. (The old "no flicker because the echo swaps the
// same id" reasoning describes the id-dedup that stops a DUPLICATE in the overlap window; it never covered this
// ACK-before-echo GAP, which is the real flicker.)
//
// Shared by ChatRoom and DMThread: keep a "delivered, awaiting echo" SHADOW of every still-pending item. While
// the item is queued it is drawn from `queued` (as "Waiting to send"); the instant it leaves the queue
// (delivered) but before its echo is in `msgs`, it is drawn from the shadow — as a NORMAL settled bubble, never
// "Waiting to send". The shadow is released the moment its id turns up in `msgs`, and the same `!have.has(id)`
// filter that already stops the queued/msgs overlap from double-drawing stops the shadow doubling too, so no
// duplicate survives once the echo lands. `retainedPrev` is last render's shadow map and the caller threads
// `retainedNext` back (via a ref). PURE and idempotent: run twice on the same (msgs, queued) it yields the same
// retainedNext, so it is safe to call during render. Callers clear the ref on room/peer change and on resubscribe.
function reconcileVisible(msgs, queued, retainedPrev) {
  const have = new Set((msgs || []).map(m => m.id));
  const qIds = new Set((queued || []).map(q => q.id));
  const retainedNext = {};
  // carry a prior shadow forward only until its echo lands (now in `msgs`) or it re-enters the queue
  for (const id of Object.keys(retainedPrev || {})) {
    if (!have.has(id) && !qIds.has(id)) retainedNext[id] = retainedPrev[id];
  }
  // remember every still-pending queued item, so if it is delivered (and leaves the queue) before its echo
  // we still hold its words — stamped settled (_pending/_failed false), so it never draws as "Waiting to send"
  for (const q of (queued || [])) {
    if (q && q._pending && !have.has(q.id)) retainedNext[q.id] = { ...q, _pending: false, _failed: false, _retained: true };
  }
  const visible = [
    ...(msgs || []),
    ...(queued || []).filter(q => !have.has(q.id)),
    ...Object.keys(retainedNext).filter(id => !have.has(id) && !qIds.has(id)).map(id => retainedNext[id]),
  ];
  return { visible, retainedNext };
}

// ── a Community entry into the Serving overlay (shown above the groups list) ──
function ServingEntry({ ctx }) {
  const next = ctx.servNext; const pending = (ctx.servPending || []).length;
  // PER-CHURCH FEATURE VISIBILITY (church.features; default-on). The folded "You're serving" / "requests
  // waiting" line is the `rota` feature — gated here to MATCH the identical strip on Today (screens-today.jsx).
  // The hub card itself stays: it is the member's entry to the Serving overlay, where Care also lives.
  const rotaFeatOn = !(ctx.church && ctx.church.features && ctx.church.features.rota === false);
  // Same gate as the Today card (screens-today.jsx anyHappening): hide the card when every section behind it is off.
  const calFeatOn = !(ctx.church && ctx.church.features && ctx.church.features.calendar === false);
  const careFeatOn = !!(ctx.care && ctx.care.settings && ctx.care.settings.enabled);
  const _reg = ctx.checkinRegister || {};
  const kidsFeatOn = !!(_reg.cleared || _reg.notYet || _reg.withdrawn || (_reg.keysHeld > 0));
  const netFeatOn = window.NETWORKS_ENABLED === true && (ctx.netTabs || []).length > 0;
  const anyHappening = rotaFeatOn || calFeatOn || careFeatOn || kidsFeatOn || netFeatOn;
  // same per-slot dismiss as the Today strip (same localStorage key); a pending ask is never dismissable
  const [, setDismissTick] = React.useState(0);
  const servKey = next ? [next.id || '', next.date || '', next.teamName || '', next.role || ''].join('|') : '';
  let dismissed = false;
  try { dismissed = !!servKey && localStorage.getItem('trinityone.servStripDismiss') === servKey; } catch {}
  const dismiss = (e) => { if (e) e.stopPropagation(); try { if (servKey) localStorage.setItem('trinityone.servStripDismiss', servKey); } catch {} setDismissTick(t => t + 1); };
  // ONE card: the "What's happening" entry point, with "You're serving" / "Can you serve?" folded onto it as a
  // single line underneath when there's a slot (owner 2026-10-14) — not a separate alternate card.
  if (!anyHappening) return null;
  return (
    <div style={{ position: "relative", marginBottom: 14 }}>
      <button onClick={() => ctx.openServing && ctx.openServing()} style={{ width: '100%', display: 'flex', flexDirection: 'column', padding: 0, borderRadius: 18, cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)', background: 'var(--surface)', border: '1px solid var(--line)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 13, padding: 14 }}>
          <div style={{ width: 44, height: 44, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage)' }}><Icon name="calCheck" size={22} /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, display: 'flex', alignItems: 'center' }}>What's happening{ctx.netLine ? <NetUnreadDot line={ctx.netLine} /> : null}</div>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-3)' }}>{['See what\u2019s on', calFeatOn && 'RSVP', rotaFeatOn && 'your rota'].filter(Boolean).join(' \u00b7 ')}{careFeatOn ? <span onClick={(e) => { e.stopPropagation(); ctx.openServing && ctx.openServing('care'); }} style={{ color: 'var(--clay)' }}> · Care</span> : null}</div>
          </div>
          <Icon name="chevR" size={18} color="var(--ink-3)" />
        </div>
        {rotaFeatOn && (pending || (next && !dismissed)) ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '9px 14px', borderTop: '1px solid var(--line)', fontSize: 12.5, fontWeight: 700, minWidth: 0,
            background: pending ? 'color-mix(in oklab, var(--gold) 9%, var(--surface))' : 'color-mix(in oklab, var(--sage) 8%, var(--surface))', color: pending ? '#8a6717' : 'var(--sage)' }}>
            <Icon name={pending ? 'sparkle' : 'calCheck'} size={14} color="currentColor" />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{pending ? `${pending} request${pending > 1 ? 's' : ''} waiting for your reply${typeof svStripChurch === "function" ? svStripChurch(ctx, ctx.servPending, null) : ""}` : `You’re serving · ${next.teamName} · ${next.role}${typeof svStripChurch === "function" ? svStripChurch(ctx, null, next) : ""}`}</span>
            {!pending ? <span role="button" tabIndex={0} onClick={dismiss} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') dismiss(e); }} aria-label="Dismiss" title="Dismiss — it comes back for your next slot" style={{ flexShrink: 0, width: 40, height: 40, margin: '-13px -8px -13px auto', borderRadius: 999, background: 'transparent', color: 'var(--ink-3)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, lineHeight: 1 }}>✕</span> : null}
          </div>
        ) : null}
        {/* the network's one line (screens-today.jsx NetUpdateLine), below the serving line -- the same as on Today */}
        {ctx.netLine ? <NetUpdateLine line={ctx.netLine} ctx={ctx} /> : null}
      </button>
    </div>
  );
}

// a group leader creates an event for their group, right from the chat. Publishes via the member's
// own key (the relay only accepts it because the steward named them a leader of this group).
function GroupEventComposer({ group, ctx, onClose }) {
  const [title, setTitle] = useC('');
  const [date, setDate] = useC('');
  const [time, setTime] = useC('19:30');
  const [where, setWhere] = useC('');
  const [blurb, setBlurb] = useC('');
  const [busy, setBusy] = useC(false);
  const [err, setErr] = useC('');
  const accent = safeCssColor(group.accent);   // SECURITY-AUDIT-2026-07-06 L6: guard against url() beacon in the accent
  const save = async () => {
    if (!title.trim() || !date) return;
    setBusy(true); setErr('');
    const r = await ctx.publishGroupEvent(group.id, { title: title.trim(), date, time, where: where.trim(), blurb: blurb.trim(), accent });
    setBusy(false);
    if (r) { ctx.toast('Event posted to ' + group.name); onClose(); return; }
    // WHY THIS DOES NOT NAME A REASON. The relay refuses for three different reasons and the member app is
    // told none of them: the church may have changed who can post here, or this is a child-safe group and the
    // author is not on the church's cleared-adults list, or the author is recorded as a minor. Those last two
    // are safeguarding lists that are church-key-only and are deliberately never published to members — a
    // member app must not be able to work out who the children are. So the message says what to DO and keeps
    // the words in the form beside the work already typed, rather than a toast that takes it away.
    setErr('This didn’t post. Your church decides who can add events to a group, and that may have changed — ask a steward, and they can post it for you. Nothing you’ve typed has been lost.');
  };
  const fld = { width: '100%', boxSizing: 'border-box', height: 46, padding: '0 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 16, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none' };
  const lbl = { fontSize: 11, fontWeight: 700, letterSpacing: '.4px', textTransform: 'uppercase', color: 'var(--ink-3)', margin: '14px 2px 6px' };
  return (
    <div onClick={onClose} style={{ position: 'absolute', inset: 0, zIndex: 120, background: 'rgba(20,15,10,.5)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 460, maxHeight: '92%', overflowY: 'auto', background: 'var(--surface)', borderRadius: '22px 22px 0 0', border: '1px solid var(--line)', borderBottom: 'none', boxShadow: 'var(--shadow-lg)', padding: '20px 18px 26px', animation: 'trinityRise .24s cubic-bezier(.2,.8,.3,1) both' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <div style={{ width: 38, height: 38, borderRadius: 11, background: `color-mix(in oklab, ${accent} 16%, var(--surface))`, color: accent, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="calPlus" size={20} /></div>
          <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 19 }}>New event</div><div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>for {group.name}</div></div>
          <button aria-label="Close" onClick={onClose} style={{ border: 'none', background: 'var(--surface-2)', borderRadius: 999, width: 32, height: 32, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)' }}><Icon name="x" size={17} /></button>
        </div>
        <div style={lbl}>Title</div>
        <input value={title} onChange={e => setTitle(e.target.value)} autoFocus placeholder="e.g. Prayer breakfast" style={fld} />
        <div style={{ display: 'flex', gap: 10 }}>
          <div style={{ flex: 1 }}><div style={lbl}>Date</div><input type="date" aria-label="Date" value={date} onChange={e => setDate(e.target.value)} style={fld} /></div>
          <div style={{ width: 130 }}><div style={lbl}>Time</div><input type="time" aria-label="Time" value={time} onChange={e => setTime(e.target.value)} style={fld} /></div>
        </div>
        <div style={lbl}>Where</div>
        <input aria-label="Where" value={where} onChange={e => setWhere(e.target.value)} placeholder="e.g. Church café" style={fld} />
        <div style={lbl}>Note (optional)</div>
        <textarea aria-label="Note" value={blurb} onChange={e => setBlurb(e.target.value)} rows={3} placeholder="A short description members will read." style={{ ...fld, height: 'auto', padding: '11px 13px', lineHeight: 1.5, resize: 'vertical' }} />
        {err ? <div role="alert" style={{ marginTop: 16, padding: '11px 13px', borderRadius: 12, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 30%, var(--line))', fontSize: 13, lineHeight: 1.5, color: 'var(--ink-2)' }}>{err}</div> : null}
        <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 13, borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Cancel</button>
          <button onClick={save} disabled={busy || !title.trim() || !date} style={{ flex: 1.4, padding: 13, borderRadius: 13, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', opacity: (busy || !title.trim() || !date) ? 0.55 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7 }}><Icon name="calPlus" size={16} color="var(--on-clay)" /> {busy ? 'Posting…' : 'Post event'}</button>
        </div>
      </div>
    </div>
  );
}

// GROUP INFO + MEMBERS (phase 1, read-only). Opened by tapping a group's header. Shows the group's identity
// (icon, name, description, type) and its protection indicators, then — for an invite-only group — a SEARCHABLE
// members list and a read-only card on tap. Per-member actions (message / make-leader) are phase 2 and are
// deliberately absent here; in-chat message search is phase 3.
//
// SAFEGUARDING ASSUMPTIONS, stated and checked against reference/DOMAIN.md before coding:
//   · A young person can reach this screen by several routes (parent-minted, self-joined, marked-after-the-
//     fact, a reseated device). The gate below is keyed on WHO THE READER IS, never on how they got here.
//   · "You do not see what you are not part of, and you are not told what you are missing." (DOMAIN,
//     ESTABLISHED 2026-09-01.) So the list is silent absence — a child simply has a shorter list — with no
//     placeholder naming who was withheld.
//   · A church may deliberately run NO group rooms for its children, and an OPEN room has no per-group roster
//     at all; neither is a fault, so an open room shows "Open to your church" and NO enumerated list or count.
//
// THE GATING RULE (owner-approved). The members a reader sees =
//     (people the reader is ALREADY permitted to see: subscribeChurchMembers ∩ ctx.canDMPeer)
//       ∩ (this group's membership: the invite allowlist group.memberPubs, or — for a team — its roster).
// subscribeChurchMembers is the gated church directory — the relay withholds blocked/hidden rows and, for a
// child, uncleared adults and other children; ctx.canDMPeer narrows it to people this reader may contact
// (for a child that is cleared adults + their guardian + the church, and nobody else). We NEVER enumerate
// group.memberPubs and resolve names ourselves: that path has no gate and would hand a child the names of
// other children and uncleared adults, defeating the relay gate.
//
// WHO THE READER IS uses the same three-answer shape ChatScreen uses — isMinor OR the `assumeMinor` engine
// answer — NOT clearanceKnown alone. clearanceKnown is set only by this member's own sealed clearance, so in
// a church that never uses safeguarding it never becomes true, and gating the list on it would hang it on
// "Checking…" for every member of such a church for ever. assumeMinor answers false when the church clears
// nobody (the list simply shows) and true when safeguarding is in use and this member is unheard-of or the
// relay is unreachable (assume a minor). The genuine assumed-minor window (iAmMinor but clearance not yet
// confirmed) still FAILS SAFE: ctx.canDMPeer can be answering from an empty approved-list there, so the
// roster is withheld and the panel says it is still checking, rather than trusting a gate that can fail open.
function GroupInfo({ group, open, onClose, ctx }) {
  const FS = window.Fellowship;
  const churchNpub = ctx.church && ctx.church.npub;
  const [members, setMembers] = useC([]);
  const [q, setQ] = useC('');            // starts-with people search
  const [selected, setSelected] = useC(null);   // a member's pubkey whose read-only card is open, or null
  const [listOpen, setListOpen] = useC(false);   // owner 2026-10-19: the roster hides behind the count button until tapped
  // The gated church directory arrives over a subscription — same source and shape VerseShareSheet uses.
  useCE(() => {
    setMembers([]); setQ(''); setSelected(null); setListOpen(false);
    if (!open || !churchNpub || !(FS && FS.subscribeChurchMembers)) return undefined;
    const off = FS.subscribeChurchMembers(churchNpub, (list) => setMembers(list || []));
    return () => { try { off && off(); } catch (e) {} };
  }, [open, churchNpub]);
  // WHO IS THE READER? Mirrors ChatScreen's own derivation (the `assumeMinor` engine answer + `iAmMinor`).
  // `clearanceKnown` ALONE is not a usable gate: it is set only by this member's OWN sealed clearance, and a
  // church that has never used safeguarding publishes none for anybody, so it never becomes true there — a
  // panel gated on it would hang on "Checking…" for every member of such a church for ever (see
  // src/fellowship.src.js _assumeMinor). So ask the engine, which answers false when the church clears
  // nobody (→ the list simply shows), and true when safeguarding is in use and this member is unheard-of or
  // offline (→ assume a minor, fail safe). Start from what we already know so nothing flickers.
  const [minorAns, setMinorAns] = useC(null);   // { np, v }: the answer AND which church it is for
  const assumeMinor = (minorAns && minorAns.np === (ctx.church && ctx.church.npub)) ? minorAns.v : _minorCacheGet(ctx.church && ctx.church.npub);
  useCE(() => {
    let live = true;
    const np = ctx.church && ctx.church.npub;
    if (!open || !np || !(FS && FS.assumeMinor)) return undefined;
    Promise.resolve(FS.assumeMinor(np))
      .then(v => { if (live) { setMinorAns({ np: np, v: !!v }); _minorCacheSet(np, v); } })
      .catch(() => { if (live) setMinorAns({ np: np, v: true }); });
    return () => { live = false; };
  }, [open, ctx.church && ctx.church.npub, ctx.safeguard && ctx.safeguard.clearanceKnown, ctx.safeguard && ctx.safeguard.isMinor]);
  if (!group) return null;

  const clearanceKnown = !!(ctx.safeguard && ctx.safeguard.clearanceKnown);
  const iAmMinor = !!(ctx.safeguard && ctx.safeguard.isMinor) || assumeMinor;
  // ctx.canDMPeer is the gate that actually decides who a reader may see: for a confirmed minor it returns
  // true only for cleared adults + their guardian (+ the church). We can trust it once this member's
  // safeguarding state is loaded. When we are only ASSUMING the reader might be a minor and have NOT confirmed
  // it (clearance not yet known), canDMPeer can still be answering from an empty approved-list and fail open,
  // so we do not trust it — the roster fails CLOSED and the panel says it is still checking.
  const minorUnconfirmed = iAmMinor && !clearanceKnown;
  const canSee = (pk) => {
    if (minorUnconfirmed) return false;                       // might be a minor and the DM gate is not yet trustworthy
    return ctx.canDMPeer ? !!ctx.canDMPeer(pk) : !iAmMinor;   // the real gate; no gate available ⇒ fail closed for a minor
  };

  // THE MEMBERS LIST SOURCE EXPRESSION — the gated directory ∩ this group's membership. The membership set
  // depends on the kind of room:
  //   · an INVITE group carries its allowlist as group.memberPubs;
  //   · a TEAM carries its people on the church's roster (ctx.churchRosters, fed by F.subscribeChurchRosters
  //     — the SAME cleartext, member-readable data a member already sees on the serving cards; roster.people
  //     are chat pubkeys under `.pub`). roster.team === the team's group id (app/app.jsx _roleName/myRosterTeams).
  //   · an OPEN non-team group has neither, so groupSet is null and it keeps the honest "Open to your church"
  //     context with no roster.
  // No relay/read gate is widened: this reads data the member app already holds, then applies the SAME gated
  // intersection + canSee() as an invite group. A team with no roster yet yields an empty set (not null), so
  // it shows a "0 members" button, never "Open to your church" (openToChurch already excludes teams).
  const teamRoster = group.team ? (ctx.churchRosters || []).find(r => r && r.team === group.id) : null;
  const groupSet = group.team
    ? new Set((((teamRoster && teamRoster.people) || []).map(p => p && (p.pub || p.pubkey)).filter(Boolean)))
    : (Array.isArray(group.memberPubs) ? new Set(group.memberPubs) : null);
  const inGroup = groupSet
    ? (members || []).filter(m => m && m.pubkey && groupSet.has(m.pubkey) && canSee(m.pubkey))
    : [];
  const hasRoster = !!groupSet;

  // Resolve each member to a display name/@handle via displayFor (respecting the kind-0 `hidden` opt-out,
  // which subscribeChurchMembers already withholds). displayFor is the one place names are resolved for the
  // member app, so this cannot drift from the rest of the screen.
  const resolve = (m) => {
    const d = (FS && FS.displayFor) ? FS.displayFor(m.pubkey) : { handle: m.name || 'Member', name: m.name || 'Member', color: '#5E8C6A', picture: '', nip05: '' };
    return { pubkey: m.pubkey, name: (m.name && m.name.trim()) || d.name || d.handle || 'Member', handle: d.handle || '', nip05: (m.nip05 || d.nip05 || ''), color: d.color, picture: d.picture };
  };
  const roster = inGroup.map(resolve);
  // STARTS-WITH search, the owner's chosen semantics (copied member-side from the console bundle, which is
  // not importable): a row matches when any WORD of the name begins with the query, OR the @handle begins
  // with it. A mid-word substring matches nobody.
  const ql = q.trim().toLowerCase();
  const matches = (r) => !ql
    || (r.name || '').toLowerCase().split(/\s+/).some(w => w.startsWith(ql))
    || (r.handle || '').toLowerCase().replace(/^@/, '').startsWith(ql);
  const shown = ql ? roster.filter(matches) : roster;
  const selectedRow = selected ? roster.find(r => r.pubkey === selected) : null;

  // The room's identity + protections.
  const typeLabel = group.broadcast ? 'Broadcast' : group.team ? 'Team' : group.invite ? 'Private group' : 'Group';
  const indicators = [];
  if (group.invite) indicators.push({ icon: 'lock', label: 'Invite-only' });
  if (group.encrypted) indicators.push({ icon: 'shield', label: 'Encrypted' });
  if (group.childsafe) indicators.push({ icon: 'heart', label: 'Child-safe' });

  const chipStyle = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 10px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' };
  const rowStyle = { width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', color: 'var(--ink)', textAlign: 'left' };

  // UPCOMING EVENTS for this group — shown between indicators and members (2026-11-26).
  // Same filter as the chat card but capped at 5 and uses the defensive todayISO pattern.
  const giTodayIso = (typeof todayISO === 'function') ? todayISO() : '';
  const giEvents = (ctx.churchEvents || [])
    .filter(e => e.groupId && e.groupId === group.id && (e.date || '') >= giTodayIso)
    .sort((a, b) => (a.date || '').localeCompare(b.date || '')).slice(0, 5);

  return (
    <Overlay open={open} onClose={onClose}>
      {/* FIXED HEADER — the back-row stays put while the body scrolls (the house pattern used by the other
          Overlay callers, e.g. the book reader and the "You" sheet). Overlay gives its child column flex:1;
          minHeight:0 and expects the child to scroll itself; a single non-scrolling div clipped everything
          below the fold once the roster opened. The fix is GroupInfo-local — Overlay has many callers that
          already supply their own scroll body. */}
      <div style={{ flexShrink: 0, padding: '10px 16px 0' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0 14px' }}>
          <IconBtn name="chevL" onClick={onClose} title="Back" />
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>Group info</div>
        </div>
      </div>

      {/* SCROLLING BODY — identity + upcoming events + the members section (search, roster rows and the
          read-only member card) all live here so the whole lot scrolls when the list is opened. */}
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch', padding: '0 16px calc(env(safe-area-inset-bottom, 0px) + 20px)' }}>
        {/* IDENTITY */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 8, padding: '6px 0 14px' }}>
          <div style={{ width: 72, height: 72, borderRadius: 22, background: `color-mix(in oklab, ${safeCssColor(group.accent)} 16%, var(--surface))`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: safeCssColor(group.accent) }}>
            <Icon name={group.broadcast ? 'send' : group.prayer ? 'pray' : 'chat'} size={34} /></div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 21, lineHeight: 1.15 }}>{group.name}</div>
          {/* Identity line carries the TYPE and, for an open room, the honest "open to your church". The
              member COUNT is deliberately NOT here — it is the tappable button below, so the default screen
              stays clean (owner 2026-10-19). */}
          <div style={{ fontSize: 13, color: 'var(--ink-3)', fontWeight: 600 }}>{typeLabel}{!hasRoster ? ' · Open to your church' : ''}</div>
          {group.sub ? <div style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.5, maxWidth: 360, marginTop: 2 }}>{group.sub}</div> : null}
          {indicators.length ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginTop: 6 }}>
              {indicators.map(i => (
                <span key={i.label} style={chipStyle}><Icon name={i.icon} size={13} /> {i.label}</span>
              ))}
            </div>
          ) : null}
        </div>

        {/* UPCOMING EVENTS — the group's future events, same data as the chat card but shown here so a member
            opening GroupInfo can see what is coming up without scrolling through the chat. Omitted entirely
            when the group has no upcoming events (the "Nothing planned" message belongs in the chat card, not
            here — this is an info panel, not a prompt to create). Tapping an event opens the same EventDetail
            sheet the chat card opens. */}
        {giEvents.length ? (
          <div style={{ marginTop: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 9, fontSize: 11, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay-ink)' }}>
              <Icon name="calendar" size={14} color="var(--clay)" /> UPCOMING EVENTS
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {giEvents.map(e => {
                const d = new Date(e.date + 'T00:00');
                const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] || '';
                const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] || '';
                return (
                  <button key={e.id} onClick={() => ctx.openEvent ? ctx.openEvent(e) : (ctx.openServing && ctx.openServing())} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: 8, borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--line)', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)' }}>
                    <div style={{ width: 42, flexShrink: 0, textAlign: 'center', borderRadius: 10, padding: '5px 0', background: `color-mix(in oklab, ${safeCssColor(e.accent)} 13%, var(--surface))` }}>
                      <div style={{ fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', color: safeCssColor(e.accent) }}>{dow}</div>
                      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 17, lineHeight: 1 }}>{d.getDate()}</div>
                      <div style={{ fontSize: 9, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase' }}>{mon}</div>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{[e.time, e.where].filter(Boolean).join(' · ')}</div>
                    </div>
                    <Icon name="chevR" size={16} color="var(--ink-3)" />
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* MEMBERS — only for a room with a real roster. An open room keeps silent absence: no count, no list.
            Owner 2026-10-19: the default screen is clean (identity + indicators + a "N members" button); the
            search + roster open only when that button is tapped. The count on the button is the GATED roster
            length (what the reader may see), so it is consistent with the list it opens — never the raw
            group.members. A genuine assumed-minor window shows "Checking…" where the button would be. */}
        {hasRoster ? (
          <div style={{ marginTop: 6 }}>
            {minorUnconfirmed ? (
              <div role="status" style={{ fontSize: 13.5, color: 'var(--ink-3)', textAlign: 'center', padding: '14px 0' }}>Checking who you can see…</div>
            ) : (
              <React.Fragment>
                <button onClick={() => setListOpen(o => { if (o) setSelected(null); return !o; })} aria-expanded={listOpen}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', color: 'var(--ink)', textAlign: 'left', boxShadow: 'var(--shadow)' }}>
                  <Icon name="users" size={20} color="var(--ink-2)" />
                  <div style={{ flex: 1, fontWeight: 700, fontSize: 14.5 }}>{roster.length} {roster.length === 1 ? 'member' : 'members'}</div>
                  <Icon name={listOpen ? 'chevD' : 'chevR'} size={17} color="var(--ink-3)" />
                </button>
                {listOpen ? (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px', height: 40, borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 10 }}>
                      <Icon name="search" size={15} color="var(--ink-3)" />
                      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search members…" style={{ flex: 1, border: 'none', background: 'none', outline: 'none', fontSize: 16, fontFamily: 'var(--font-ui)', color: 'var(--ink)' }} />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {!roster.length ? <div style={{ fontSize: 13.5, color: 'var(--ink-3)', textAlign: 'center', padding: '14px 0' }}>No one to show here.</div> : null}
                      {roster.length && !shown.length ? <div style={{ fontSize: 13.5, color: 'var(--ink-3)', textAlign: 'center', padding: '14px 0' }}>No one matches that.</div> : null}
                      {shown.map(r => (
                        <div key={r.pubkey} onClick={() => setSelected(r.pubkey)} style={{ ...rowStyle, padding: 0, gap: 0, cursor: 'pointer' }}>
                          {/* avatar = sibling of the row's button (no control inside a button); the row's padding moved onto the halves */}
                          <div style={{ display: 'flex', flexShrink: 0, paddingLeft: 12 }}><Avatar handle={r.name} color={r.color} src={r.picture} size={40} onTap={memberTapFor(ctx, r.pubkey)} /></div>
                          <button onClick={(e) => { if (e && e.stopPropagation) e.stopPropagation(); setSelected(r.pubkey); }} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px 10px 12px', border: 'none', background: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', color: 'inherit' }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 700, fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</div>
                              {r.nip05 ? <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>@{String(r.nip05).split('@')[0]}</div> : null}
                            </div>
                            <Icon name="chevR" size={16} color="var(--ink-3)" />
                          </button>
                        </div>
                      ))}
                    </div>
                    {/* READ-ONLY MEMBER CARD (phase 1). No actions — message / leader controls are phase 2. */}
                    {selectedRow ? (
                      <div role="dialog" aria-label={'Member — ' + selectedRow.name} style={{ marginTop: 16, padding: 16, borderRadius: 16, border: '1px solid var(--line)', background: 'var(--surface-2)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px' }}>MEMBER</div>
                          <IconBtn name="x" onClick={() => setSelected(null)} title="Close" />
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 13 }}>
                          <Avatar handle={selectedRow.name} color={selectedRow.color} src={selectedRow.picture} size={54} onTap={memberTapFor(ctx, selectedRow.pubkey)} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18 }}>{selectedRow.name}</div>
                            {selectedRow.nip05 ? <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>@{String(selectedRow.nip05).split('@')[0]}</div> : null}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </React.Fragment>
            )}
          </div>
        ) : null}
      </div>
    </Overlay>
  );
}

function ChatRoom({ group, open, onClose, ctx, docked }) {
  const [msgs, setMsgs] = useC([]);
  const [draft, setDraft] = useC('');
  const [replyTo, setReplyTo] = useC(null);      // the message being replied to (or null)
  const [editing, setEditing] = useC(null);      // the OWN message being edited ({ id, text }) or null: the composer is then in edit mode
  const [flag, setFlag] = useC(null);            // the message tag selected for the next send (a flag object), or null
  const [flags, setFlags] = useC(null);          // the church's chat tags: null = not configured (→ default), else the list (may be empty if they removed all)
  const flagList = flags == null ? [MSGTAG_PRAYER] : flags;   // no doc → the default Prayer request; otherwise exactly what the church set
  useCE(() => {
    const np = ctx.church && ctx.church.npub;
    if (!np || !(window.Fellowship && window.Fellowship.subscribeMessageTags)) { setFlags(null); _MSGTAGS = []; return; }
    const cached = lsGet('trinityone.msgtags.' + np, null);
    setFlags(cached); _MSGTAGS = cached || [];
    return window.Fellowship.subscribeMessageTags(np, t => { setFlags(t); _MSGTAGS = t || []; lsSet('trinityone.msgtags.' + np, t); });
  }, [ctx.church && ctx.church.npub]);
  const [pollOpen, setPollOpen] = useC(false);   // compact poll composer open?
  const [actionsOpen, setActionsOpen] = useC(false);   // the composer "+" popover (prayer / poll / new event)
  const [pollQ, setPollQ] = useC('');
  const [pollOpts, setPollOpts] = useC(['', '']);
  const [reactions, setReactions] = useC({});    // targetId -> { reactorPubkey: {content, ts} }
  const [pickerFor, setPickerFor] = useC(null);  // message id whose emoji picker is open
  const [composeEvt, setComposeEvt] = useC(false); // group-leader event composer open?
  // The "UPCOMING IN THIS GROUP" card can be folded away when it lists more than one event (default OPEN, remembered
  // per room). Declared here, BEFORE the `if (!group) return null` below, so the hook count never changes.
  const evOpenKey = 'trinityone.groupEvOpen.' + (group ? group.id : '');
  const [evOpen, setEvOpenState] = useC(() => { try { return lsGet(evOpenKey, false) !== false; } catch (e) { return false; } });
  const setEvOpen = (v) => { setEvOpenState(v); try { lsSet(evOpenKey, v); } catch (e) {} };
  const [pin, setPin] = useC(null);              // the group's pinned message { msgId, text, by, ts } or null
  const [flashMsgId, setFlashMsgId] = useC(null);   // a message briefly highlighted after the pinned banner scrolls to it
  const flashTimer = useCR();
  const [hidden, setHidden] = useC(null);        // Set of removed message ids (null until first load)
  const [menuFor, setMenuFor] = useC(null);      // message id whose leader actions menu is open
  const [infoOpen, setInfoOpen] = useC(false);   // the Group info + members overlay (opened by tapping the header)
  const [podFilter, setPodFilter] = useC(null);  // selected pod id for team-room filtering (null = show all)
  // Resolve the team's pods from the church roster subscription (same data source as teamRoster in GroupInfoOverlay).
  const teamRosterForPods = group && group.team ? (ctx.churchRosters || []).find(r => r && r.team === group.id) : null;
  const teamPods = (teamRosterForPods && teamRosterForPods.pods) || [];
  // TAP OFF A POP-OVER TO CLOSE IT (owner 2026-10-15). The reactions picker and the leader ⋯ menu stayed open
  // on a phone until tapped again — there is no "click elsewhere" the way a mouse gives one. The rule for
  // "off" is shared (TrinityReplyKit.tapOffHandler); the effect is local so it uses this screen's own React
  // and `document`. The trigger + pop-over carry the data-attr so a press on them is ignored (the picker
  // button toggles itself; a menu item runs its own close).
  useCE(() => {
    if (!pickerFor) return undefined;
    const off = TrinityReplyKit.tapOffHandler('[data-rx-pop]', () => setPickerFor(null));
    document.addEventListener('pointerdown', off, true);
    return () => document.removeEventListener('pointerdown', off, true);
  }, [pickerFor]);
  useCE(() => {
    if (!menuFor) return undefined;
    const off = TrinityReplyKit.tapOffHandler('[data-msg-menu]', () => setMenuFor(null));
    document.addEventListener('pointerdown', off, true);
    return () => document.removeEventListener('pointerdown', off, true);
  }, [menuFor]);
  const isLeader = !!group && (ctx.myLeaderGroups || []).some(g => g.id === group.id);
  const churchNpub = ctx.church && ctx.church.npub;
  // `broadcast` is carried through the room-list map; `kind` is the fallback for a room reached by any
  // other route (a shared link, sample data, an older cached list) so this can never quietly become false
  // for a room the relay will still refuse a post to.
  const isBroadcast = !!group && (group.broadcast === true || group.kind === 'Broadcast');   // one-to-many: members read, only church/leaders post
  // The SAME predicate that gates the composer below (~:1966): in a broadcast room a non-leader cannot post,
  // so they also get no PUBLIC reply (swipe + menu "Reply"). "Reply privately" is independent (gated on openDM)
  // and stays. Named once so the composer and the per-message reply can never drift apart.
  const canPostHere = !(isBroadcast && !isLeader);
  const id = useIdentity();
  const scRef = useCR();
  // TAP THE PINNED BANNER → SCROLL TO THE FULL MESSAGE. The pinned one is in the DOM when loaded (the list is
  // not virtualised). Query the SCROLL CONTAINER only (not document) so a second open room can't match, and
  // CSS.escape the id. If it isn't loaded (old/trimmed), do nothing. A brief gold flash marks it, self-clearing.
  const scrollToPinned = () => {
    const id = pin && pin.msgId; if (!id || !scRef.current) return;
    let el = null; try { el = scRef.current.querySelector('[data-msg-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]'); } catch (e) {}
    if (!el) return;
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
    setFlashMsgId(id);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashMsgId(null), 1600);
  };
  // { gid, ids } — the message ids already shown, kept ACROSS a reconnect so the relay's replay is deduped
  // rather than appended a second time. Reset only when the room changes. See the effect below.
  const seenRef = useCR(null);
  useCE(() => {
    if (!group) return;
    if (window.Fellowship) {                       // live: subscribe to the group over Nostr
      // A RECONNECT MUST NOT WIPE THE ROOM. This effect now also re-runs on ctx.connTick, and the room is by
      // definition on screen when that happens — clearing would blink every message away under someone who is
      // reading. So the thread, and the ids we have already shown, are reset only when the ROOM changes; a
      // reconnect re-opens the subscription over the top and `seen` swallows the relay's replay, so nothing is
      // duplicated and nothing flickers. (`seen` must therefore outlive the effect: a fresh Set on every
      // reconnect would append all 200 replayed messages a second time.)
      const sameRoom = seenRef.current && seenRef.current.gid === group.id;
      if (!sameRoom) {
        // A HALF-TYPED MESSAGE IS NOT DISPOSABLE. These two used to sit above, unconditionally — which was
        // harmless while this effect only ran on a room change, and became a data-loss bug the moment
        // ctx.connTick was added to the deps: every foreground, every `online`, every returning socket wiped
        // the composer and the message tag out from under someone mid-sentence. It also emptied the prefill
        // that "share this verse to chat" depends on.
        setDraft(''); setFlag(null); setEditing(null);
        setMsgs([]); setReactions({}); setPickerFor(null); setPodFilter(null);
        seenRef.current = { gid: group.id, ids: new Set(), edits: new Map() };
      }
      const seen = seenRef.current.ids;
      const edits = seenRef.current.edits || (seenRef.current.edits = new Map());   // newest edit per original id, kept across a reconnect like `seen`
      var eoseDone = false;
      const add = (e) => {
        if (e.kind === CHAT_KIND_EDIT) {   // an author's edit of an earlier line: NEVER a bubble — stash it, then rewrite the message it names (if it is here yet)
          if (seen.has(e.id)) return; seen.add(e.id);
          const origId = (e.tags.find(t => t[0] === 'e') || [])[1];
          if (origId && chatFoldEdit(edits, origId, { text: e.content, ts: e.created_at, id: e.id, author: e.pubkey })) setMsgs(prev => chatApplyEditTo(prev, edits, origId));
          return;
        }
        if (e.kind === 5) {   // NIP-09 deletion — drop the deleter's OWN referenced messages (client mirrors the relay's self-only rule)
          seen.add(e.id);
          const del = new Set(e.tags.filter(t => t[0] === 'e').map(t => t[1]));
          if (del.size) setMsgs(prev => prev.filter(m => !(del.has(m.id) && m.pubkey === e.pubkey)));
          return;
        }
        if (window.Fellowship.requestProfiles) window.Fellowship.requestProfiles([e.pubkey]);
        setMsgs(prev => {
          if (seen.has(e.id)) return prev; seen.add(e.id);
          const nm = chatApplyEditTo([evtToMsg(e)], edits, e.id)[0];   // an edit that beat its message here folds now (the author check runs in chatApplyEditTo)
          // P3: live messages arrive newest-first — just append (no sort). Only an out-of-order backfill re-sorts.
          // Post-EOSE: clamp late arrivals to tail so a relay-race doesn't insert above the conversation.
          if (!prev.length || (nm._ts || 0) >= (prev[prev.length - 1]._ts || 0)) return [...prev, nm];
          if (eoseDone) { nm._ts = (prev[prev.length - 1]._ts || 0) + 1; return [...prev, nm]; }
          const next = [...prev, nm]; next.sort((a, b) => (a._ts || 0) - (b._ts || 0)); return next;
        });
      };
      if (!sameRoom) { setPin(null); setHidden(null); setMenuFor(null); }   // same reason: a reconnect must not blank the pin
      const unsub = window.Fellowship.subscribeGroup(group.id, add, function() { eoseDone = true; });
      const unsubR = window.Fellowship.subscribeReactions(group.id, (r) => {
        setReactions(prev => {
          const t = prev[r.targetId] ? { ...prev[r.targetId] } : {};
          if (t[r.pubkey] && t[r.pubkey].ts >= r.ts) return prev;
          t[r.pubkey] = { content: r.content, ts: r.ts };
          return { ...prev, [r.targetId]: t };
        });
      });
      const unsubP = window.Fellowship.subscribeGroupPin ? window.Fellowship.subscribeGroupPin(group.id, setPin) : null;
      const unsubH = window.Fellowship.subscribeHidden ? window.Fellowship.subscribeHidden(group.id, setHidden) : null;
      return () => { unsub(); unsubR(); if (unsubP) unsubP(); if (unsubH) unsubH(); };
    }
    setMsgs((window.TrinityData.GROUP_MESSAGES[group.id] || []).map(m => ({ ...m }))); // fallback: mock seed
    // ctx.connTick: a room LEFT OPEN across a signal drop, a screen-off or an app switch went permanently deaf
    // — its REQ was never re-issued and no timer recovered it, because relaysHealthy() correctly reports the
    // socket as back. The member sits still, the room stops moving, and nothing anywhere says so.
  }, [group, ctx.connTick]);
  useCE(() => {
    if (open && scRef.current) scRef.current.scrollTop = scRef.current.scrollHeight;
  }, [msgs, open]);

  // UX-AUDIT-2026-07-20 E1: a send that failed used to vanish — the composer cleared, no bubble appeared,
  // no error. On the thin, intermittent connections this product is built for that is the failure that
  // erodes trust fastest, because nobody reports it; they just stop trusting the app with anything that
  // matters. publishMessage now QUEUES the signed event before attempting delivery, so a failed send is
  // held and retried rather than lost — the member sees a "Waiting to send" bubble in the thread. We must
  // NOT also restore the composer here: the message is already queued, and putting the text back would
  // send it twice the moment signal returned.
  const send = (extra) => {
    // NIP-10 reply markers, when this message answers another
    const rtags = replyTo ? [['e', replyTo.id, '', 'reply'], ['p', replyTo.pubkey]] : [];
    // Pod tag: when a pod filter is active, tag the outgoing message so the relay scopes its push notification.
    if (podFilter) rtags.push(['pod', podFilter]);
    if (window.Fellowship) {                        // publish over Nostr; relay echoes it back to our sub
      const p = extra.kind === 'verse' ? window.Fellowship.publishMessage(group.id, JSON.stringify(extra.verse), [['k', 'verse'], ...rtags], { encrypted: !!(group && group.encrypted) })
        : extra.flag ? window.Fellowship.publishMessage(group.id, extra.text, [['k', extra.flag], ...rtags], { encrypted: !!(group && group.encrypted) })
        : extra.kind === 'poll' ? window.Fellowship.publishMessage(group.id, JSON.stringify({ question: extra.question, options: extra.options }), [['k', 'poll'], ...rtags], { encrypted: !!(group && group.encrypted) })
        : window.Fellowship.publishMessage(group.id, extra.text, rtags, { encrypted: !!(group && group.encrypted) });
      Promise.resolve(p).then(evt => {
        // REFUSED, NOT FAILED — and the difference matters to the member. The room is encrypted and this
        // phone has no key for it yet, so sending would have put their words on the relay in clear under a
        // label promising the opposite. Nothing is queued (a queued copy leaks later instead of now), so the
        // words go back in the composer where they left them.
        if (evt && evt._refused) {
          if (extra && extra.text) setDraft(d => d || extra.text);
          // TELL THEM WHICH OF THE TWO IT IS. The first version said "it should sort itself out shortly" for
          // both. That is a promise the app cannot keep for a member who does not already hold the room's
          // key envelope: it arrives from the relay, so with no signal it does not arrive at all. (A member
          // who HAS received it is unaffected — the docs hub persists the sealed envelope and re-absorbs it
          // at boot, so they unwrap it offline and never see this message.) Saying "shortly" to
          // someone standing in a building with no reception is the same class of mistake as an empty room
          // claiming the church is unreachable — a confident sentence about something the app has not
          // checked. relayReady() is the thing that tells them apart, so use it.
          //
          // AND THE WORDS STAY IN THE COMPOSER, NOT ON DISK. Writing an unsent message to localStorage would
          // survive leaving the room, which is the nicer behaviour — but this product's threat model is
          // seizure of the phone, and a draft saved to disk is an unsent, unencrypted message sitting in
          // storage for however long the member leaves it. A refused message is by definition one they meant
          // to send into an ENCRYPTED room, so it is the most sensitive text the app handles. Losing it if
          // they navigate away is the smaller harm, and it is the one they can see happening.
          // Only claim the words are kept when they ARE. The restore above handles `extra.text`; a poll has
          // no text, and its question and options were cleared before the send — so for a poll the previous
          // wording promised something already gone. Small, and behind two conditions that are rarely both
          // true, but it is the same shape as the share sheet saying "Shared" over a message it lost.
          const kept = !!(extra && extra.text);
          let why = 'Couldn’t lock this message, so it wasn’t sent. Try again in a moment.';
          // Two refusals that are not about encryption at all (G2, 2026-10-27): the member is leaving this church
          // (a Leave is waiting for signal), or too many messages are already waiting to send. Nothing was queued.
          if (evt._refused === 'leaving') why = 'You’re leaving this church, so this wasn’t sent.' + (kept ? ' Your words are still here.' : '');
          else if (evt._refused === 'queue-full') why = 'Too many messages are waiting to send, so this one wasn’t queued.' + (kept ? ' Your words are still here — try again when you have signal.' : ' Try again when you have signal.');
          else if (evt._refused === 'failed-full') why = 'You have too many unsent messages, so this one wasn’t sent.' + (kept ? ' Your words are still here — send or discard some of the unsent ones first.' : ' Send or discard some of the unsent ones first.');
          else if (evt._refused === 'nokey') {
            // `settled` matters here for the same reason it does in the empty state: relayReady() is false
            // for the whole of a cold start, because proving who you are is a round trip AFTER connecting.
            // Branching straight on it told a member who had just opened the app that they were offline. The
            // empty state got a grace period for exactly this and the refusal did not — so until the
            // connection has had its chance, say the neutral thing rather than the confident wrong one.
            const online = (() => { try { return window.Fellowship.relayReady(); } catch (e) { return false; } })() || !settled;
            why = online
              ? 'This room is encrypted and your key hasn’t arrived yet, so this wasn’t sent — it can’t go out unlocked.' + (kept ? ' Your words are still here; try again in a moment.' : ' Nothing was sent — please try again in a moment.')
              : 'This room is encrypted and your key only arrives when you’re connected.' + (kept ? ' Your words are still here — send them once you’re back online.' : ' Nothing was sent — try again once you’re back online.');
          }
          ctx.toast(why);
          return;
        }
        if (evt && evt._delivered === false) ctx.toast(dmFailWording(evt));
      }).catch(() => { ctx.toast('No signal — we’ll send it as soon as you’re back online.'); });
      if (replyTo) setReplyTo(null);
      return;
    }
    const base = { id: 'me-' + Date.now(), me: true, handle: id.handle, color: id.color, when: 'now' };
    setMsgs(prev => [...prev, { ...base, ...extra }]);
  };
  // SEND AN EDIT. The composer is in edit mode (Edit on the ⋯ menu of your own message): the words replace that message in
  // place, via editMessage — never publishMessage, which would make a second bubble. Unchanged text sends nothing.
  const submitEdit = (text) => {
    const ed = editing; if (!ed) return;
    setEditing(null); setDraft('');
    if (text === String(ed.text || '').trim()) return;
    Promise.resolve(window.Fellowship.editMessage(group.id, ed.id, text, { encrypted: !!(group && group.encrypted), privateRoom: !!(group && (group.invite || group.team)) })).then(evt => {
      if (evt && evt._refused) {   // nothing was queued: the words go back to the composer, still in edit mode
        setEditing(ed); setDraft(d => d || text);
        ctx.toast('Couldn’t send that edit — your words are still here. Try again in a moment.');
        return;
      }
      if (evt && evt.id) {   // show it at once; the relay's echo carries the same id, so it folds to the same text
        const st = seenRef.current && seenRef.current.edits;
        if (st && chatFoldEdit(st, ed.id, { text, ts: evt.created_at, id: evt.id, author: window.Fellowship.myPubkey })) setMsgs(prev => chatApplyEditTo(prev, st, ed.id));
      }
      if (evt && evt._delivered === false) ctx.toast('No signal — we’ll send your edit as soon as you’re back online.');
    }).catch(() => { ctx.toast('No signal — we’ll send your edit as soon as you’re back online.'); });
  };
  const sendText = () => {
    const text = draft.trim(); if (!text) return;
    if (editing) { submitEdit(text); return; }
    const f = flag;
    // clear optimistically so the composer feels instant, but put the words BACK if the send fails —
    // the member never loses what they typed.
    send(f ? { text, flag: f.id } : { text });
    setDraft(''); setFlag(null);
  };
  const sendPoll = () => {
    const q = pollQ.trim(); const opts = pollOpts.map(o => o.trim()).filter(Boolean);
    if (!q || opts.length < 2) return;
    send({ kind: 'poll', question: q, options: opts.slice(0, 5) });
    setPollQ(''); setPollOpts(['', '']); setPollOpen(false);
  };
  const myPub = window.Fellowship && window.Fellowship.myPubkey;
  const summaryFor = (tid) => {
    const reactors = reactions[tid]; if (!reactors) return [];
    const counts = {}; let myEmoji = null;
    for (const pk in reactors) { const c = reactors[pk].content; if (!c || c === '-') continue; counts[c] = (counts[c] || 0) + 1; if (pk === myPub) myEmoji = c; }
    return Object.keys(counts).map(emoji => ({ emoji, count: counts[emoji], mine: emoji === myEmoji }));
  };
  const toggleReact = (tid, pubkey, emoji) => {
    const reactors = reactions[tid] || {}; const cur = reactors[myPub] && reactors[myPub].content;
    if (window.Fellowship) window.Fellowship.react(group.id, tid, pubkey, cur === emoji ? '-' : emoji);
    setPickerFor(null);
  };
  // ── moderation (group leaders): pin a message, or remove (hide) it. Steward console can do both too. ──
  const canModerate = isLeader && !!churchNpub && !!(window.Fellowship && window.Fellowship.pinPost);
  // ALL THREE DISCARDED THE RESULT. Each returns the event on success and null on failure, and each swallows
  // its own publish error — so a leader removing a phone number a child had posted saw "Message removed" and
  // it was still there for the whole group. Nothing retried and nothing queued. AUDIT-2026-08-29.
  //
  // …AND THEN NOTHING SAID IT WAS WORKING. Reporting the real outcome means AWAITING the publish, and the
  // publish these three use gives a silent relay eleven seconds (WEDGE_ACK_MS) before it gives up. The menu
  // closed on the tap, the post stayed on screen — it only goes when the tombstone echoes back on the
  // subscription — no spinner appeared anywhere, and nothing stopped a second tap. So a leader removing an
  // abusive post watched it sit there for up to eleven seconds with no sign the app had heard them, at the
  // one moment they are least able to wait. That is worse than the instant lie it replaced.
  // Three parts: a visible busy line, a re-entry guard a double tap cannot race, and (in fellowship.src.js)
  // a BOUNDED publish so the wait is 12s at worst rather than open-ended.
  const [modBusy, setModBusy] = useC('');   // '' or the sentence shown while a moderation publish is in flight
  // The guard is the REF, not the state: setModBusy lands on the next render, and two taps a few milliseconds
  // apart both read the old `modBusy` and both publish. The ref is written synchronously, so the second tap
  // sees it. (`modBusy` still drives what is on screen and what is disabled.)
  const modBusyRef = useCR(false);
  // ── AND A THIRD OUTCOME: THE ONE WE CANNOT CALL EITHER WAY. 2026-09-15, chunk 2. ────────────────────
  // `failed` here is not "it failed", it is a claim about the GROUP'S SCREEN: "it's still visible to the
  // group", "it's still pinned". The publish rejects when a relay refused AND when nobody answered inside the
  // ack window, and the second is not a verdict — the tombstone is signed, on the wire, and usually lands a
  // moment later. So a leader who has just hidden an abusive post reads that it is still up. He leaves it up,
  // or removes it again. `unsure` is that case's own sentence, and it must not assert either state.
  // The three writers now answer `{ ok, evt, reason }`; `r.ok`, never `if (r)` — an object is always truthy,
  // so truth-testing it would toast "Message removed" over a post that is still there (the markSafe trap,
  // chunk 1). A thrown error is still `failed`: the writers catch their own, so a throw from here is not a
  // relay being slow.
  const _moderated = (start, busy, done, failed, unsure) => {
    if (modBusyRef.current) return;
    modBusyRef.current = true; setModBusy(busy);
    const finish = (msg) => { modBusyRef.current = false; setModBusy(''); ctx.toast(msg); };
    // `start()` is called HERE, synchronously, not handed to `.then` — the publish must leave on the tap,
    // not a microtask later, and a synchronous throw from it has to land in `finish` like any other failure.
    let p; try { p = start(); } catch (e) { finish(failed); return; }
    return Promise.resolve(p)
      .then(r => finish(r && r.ok ? done : (r && r.reason === 'unconfirmed' ? (unsure || failed) : failed)))
      .catch(() => finish(failed));
  };
  const doPin = (m) => { setMenuFor(null); _moderated(() => window.Fellowship.pinPost(churchNpub, group.id, m), 'Pinning…', 'Pinned', 'Couldn’t pin that — it’s still as it was.', 'Couldn’t confirm that pin — check the group before pinning again.'); };
  // setMenuFor(null) here too: unpin is reachable from the bubble menu as well as the banner ✕, and that
  // path left the menu sitting open over a message whose action was already in flight.
  const doUnpin = () => { setMenuFor(null); _moderated(() => window.Fellowship.unpin(churchNpub, group.id), 'Unpinning…', 'Unpinned', 'Couldn’t unpin that — it’s still pinned.', 'Couldn’t confirm that — check the group before unpinning again.'); };
  const doRemove = (m) => { setMenuFor(null); _moderated(() => window.Fellowship.hideMessage(churchNpub, group.id, m.id), 'Removing…', 'Message removed', 'Couldn’t remove that — it’s still visible to the group.', 'Couldn’t confirm that removal — check the group before removing it again.'); };
  const hideSet = hidden || new Set();
  // perf #6: memoize the visible set on [msgs, hidden] so it's a STABLE reference. It was rebuilt every render, and
  // the `bubbles` useMemo below lists it in its deps — so that memo recomputed on EVERY render (incl. each composer
  // keystroke), re-creating up to 200 Bubble elements. Now the thread only re-renders when messages/hidden change.
  // E1: messages still waiting to be sent, merged in at the end so they appear where the member expects —
  // at the bottom of the thread, in the order they typed them. They carry _pending so the bubble can show
  // it hasn't gone yet. When the relay echoes one back it arrives in `msgs` with the SAME id (the event was
  // signed once and republished verbatim), so the filter below swaps the pending copy for the real one with
  // no flicker and no duplicate.
  const [queued, setQueued] = useC([]);
  useCE(() => {
    const F = window.Fellowship; if (!F || !F.onOutbox || !group) return;
    // Preserve the outbox's _failed/_reason flags. outboxFor returns both still-waiting items (_pending) and
    // gave-up ones (_failed), but evtToMsg rebuilt the bubble from the event alone and the old blanket
    // `_pending: true` stamped EVERY item as waiting — so a message the relay permanently refused showed
    // "Waiting to send" forever, with no way to retry or discard it.
    const refresh = () => setQueued(F.outboxFor(group.id).map(e => ({ ...evtToMsg(e), _pending: !e._failed, _failed: !!e._failed, _reason: e._reason || '' })));
    refresh();
    return F.onOutbox(refresh);
  }, [group && group.id]);
  // retain just-sent bubbles across the ACK→echo gap — see reconcileVisible. Cleared when the room changes or
  // the subscription is re-issued (connTick), where the full history reloads into `msgs` and covers everything.
  const retainRef = React.useRef({});
  React.useEffect(() => { retainRef.current = {}; }, [group && group.id, ctx.connTick]);
  const visibleMsgs = React.useMemo(() => {
    let shown = msgs.filter(m => !hideSet.has(m.id));
    // Pod filter: when a team room's pod is selected, show only that pod's messages + untagged whole-team messages.
    if (podFilter) shown = shown.filter(m => m._podTag === podFilter || !m._podTag);
    const { visible, retainedNext } = reconcileVisible(shown, queued, retainRef.current);
    retainRef.current = retainedNext;
    return visible;
  }, [msgs, hidden, queued, podFilter]);   // eslint-disable-line
  const msgById = {}; visibleMsgs.forEach(x => { msgById[x.id] = x; });   // resolve reply parents from the VISIBLE set only — a hidden/deleted parent must not leak back through a quote (audit U3)
  // perf #2: memoize the rendered bubbles so a composer keystroke (draft state) doesn't re-render the whole
  // thread. Recompute only when message / reaction / menu / pin / picker state actually changes — NOT on draft.
  // Polled rather than pushed: the relay's connection state is not an event the app publishes, and a room
  // sitting open while the signal comes and goes should follow it. Three seconds is far below the time it
  // takes to read the message and costs nothing.
  const [connected, setConnected] = React.useState(() => !(window.Fellowship && window.Fellowship.relayReady) || window.Fellowship.relayReady());
  React.useEffect(() => {
    const read = () => { try { setConnected(!window.Fellowship.relayReady || window.Fellowship.relayReady()); } catch (e) {} };
    read();
    const t = setInterval(read, 3000);
    return () => clearInterval(t);
  }, []);
  // THE LABEL IS DERIVED, NOT DECLARED. It used to read group.encrypted — the setting the steward chose —
  // while whether a message is really sealed depends on holding the room's key. Fellowship answers both from
  // one place now. Polled on the same beat as the connection because the key arrives asynchronously: a member
  // admitted a moment ago starts on 'nokey' and moves to 'sealed' when the envelope lands, and the label has
  // to follow that without needing the room to be reopened.
  const [encState, setEncState] = React.useState('clear');
  React.useEffect(() => {
    if (!group || !group.id) return;
    const read = () => { try { setEncState(window.Fellowship && window.Fellowship.groupEncState ? window.Fellowship.groupEncState(group.id) : (group.encrypted ? 'nokey' : 'clear')); } catch (e) {} };
    read();
    const t = setInterval(read, 3000);
    return () => clearInterval(t);
  }, [group && group.id]);
  // …and don't say "can't reach" until it has actually had a chance. See the note at the empty-state branch.
  const [settled, setSettled] = React.useState(false);
  React.useEffect(() => {
    if (connected) { setSettled(true); return; }          // once it has connected, a later drop is real at once
    const t = setTimeout(() => setSettled(true), 6000);
    return () => clearTimeout(t);
  }, [connected]);
  // WHICH DAY. A room showed a clock time and never a date, so three days of conversation read as jumbled:
  // "1:31 PM, then 8:57 PM, then 3:18 PM" looks backwards until you know the first two were Friday and the
  // rest Saturday. Checked against the relay — the order was perfect all along, and a member reported the
  // app as broken because nothing on screen told her where one day ended.
  const _dayOf = (ts) => { try { return new Date((ts || 0) * 1000).toDateString(); } catch (e) { return ''; } };
  const _dayLabel = (ts) => {
    const d = _dayOf(ts); if (!d) return '';
    const today = new Date().toDateString();
    const yest = new Date(Date.now() - 86400000).toDateString();
    if (d === today) return 'Today';
    if (d === yest) return 'Yesterday';
    try { return new Date(ts * 1000).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }); }
    catch (e) { return d; }
  };
  const bubbles = React.useMemo(() => visibleMsgs.map((m, _i) => <React.Fragment key={'w' + m.id}>
    {(_i === 0 || _dayOf(m._ts) !== _dayOf(visibleMsgs[_i - 1] && visibleMsgs[_i - 1]._ts)) ? (
      <div className="dayDivider" style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '14px 2px 10px' }}>
        <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
        <span style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.3px', color: 'var(--ink-3)', textTransform: 'uppercase' }}>{_dayLabel(m._ts)}</span>
        <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
      </div>
    ) : null}
    <Bubble key={m.id} m={m} ctx={ctx} hidePreview={!group || group.linkPreviews === false || (!!group.childsafe && group.linkPreviews !== true)}
    summary={summaryFor(m.id)} reactors={reactions[m.id]} onReact={(emoji) => toggleReact(m.id, m.pubkey, emoji)}
    pickerOpen={pickerFor === m.id} onOpenPicker={() => setPickerFor(pickerFor === m.id ? null : m.id)}
    live={!!window.Fellowship}
    canModerate={canModerate} isPinned={!!(pin && pin.msgId === m.id)}
    menuOpen={menuFor === m.id} onOpenMenu={() => setMenuFor(menuFor === m.id ? null : m.id)}
    onReply={canPostHere ? (() => { setReplyTo(m); setMenuFor(null); }) : null} replyParent={m.replyTo ? msgById[m.replyTo] : null}
    onDelete={m.me && window.Fellowship && window.Fellowship.deleteOwnMessage ? () => { setMenuFor(null); if (confirm('Delete this message? It’s removed for everyone.')) window.Fellowship.deleteOwnMessage(group.id, m.id); } : null}
    onEdit={chatCanEdit(m, group, !!(window.Fellowship && window.Fellowship.editMessage)) ? () => { setMenuFor(null); setReplyTo(null); setEditing({ id: m.id, text: m.text }); setDraft(m.text); } : null}
    onPin={() => doPin(m)} onUnpin={doUnpin} onRemove={() => doRemove(m)} modBusy={!!modBusy} flash={flashMsgId === m.id} />
  </React.Fragment>),
    [visibleMsgs, reactions, pickerFor, menuFor, pin, canModerate, canPostHere, flags, modBusy, flashMsgId]);   // eslint-disable-line — `flags` so a steward tag rename/re-accent re-renders the flagged bubbles; `canPostHere` so a mid-session promotion to leader restores public reply
  if (!group) return null;   // guard AFTER every hook (incl. the bubbles useMemo) so the hook count is identical on every render — a hook must never sit behind a conditional early return

  // events the church tagged to THIS group — surfaced here and on everyone's calendar
  const todayIso = todayISO();
  // PER-CHURCH FEATURE VISIBILITY (church.features; default-on). When the steward hides `calendar`, the
  // in-group events card AND the "EVENT" compose button go with it — a church that turned events off must not
  // still see event cards or be offered the create-event form here. Unset means on (existing churches unchanged).
  const calFeatOn = !(ctx.church && ctx.church.features && ctx.church.features.calendar === false);
  const groupEvents = (ctx.churchEvents || [])
    .filter(e => e.groupId && e.groupId === group.id && (e.date || '') >= todayIso)
    .sort((a, b) => (a.date || '').localeCompare(b.date || '')).slice(0, 3);
  // Ask Fellowship rather than re-deriving the rule here — the tiers live in one place so a screen can never
  // drift from what the relay will actually accept.
  const evFoldable = groupEvents.length > 1;
  const evShown = !evFoldable || evOpen;
  const evNext = groupEvents[0] ? new Date(groupEvents[0].date + 'T00:00') : null;
  const evSummary = groupEvents.length + ' events' + (evNext && !isNaN(evNext) ? ' · next ' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][evNext.getDay()] + ' ' + evNext.getDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][evNext.getMonth()] : '');
  const canAddEvent = !!(window.Fellowship && window.Fellowship.canAddGroupEvent
    && window.Fellowship.canAddGroupEvent(ctx.church && ctx.church.npub, group));

  return (
    <Overlay open={open} onClose={onClose} docked={docked}>
      <div style={{ paddingTop: docked ? 12 : 'calc(env(safe-area-inset-top, 0px) + 8px)', background: 'color-mix(in oklab, var(--surface) 92%, transparent)',
        backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '8px 14px 11px' }}>
          {!docked ? <IconBtn name="chevL" onClick={onClose} size={22} style={{ height: 38, minWidth: 38, borderRadius: 12, border: 'none', background: 'none', boxShadow: 'none' }} /> : null}
          {/* TAP THE HEADER FOR GROUP INFO + MEMBERS. The icon, name and status line are one tap target that
              opens the GroupInfo overlay (WhatsApp-style). It is a role="button" rather than a <button> so it
              can carry the same flex layout the header always had without a nested-button problem with the
              shield control beside it. */}
          <div role="button" tabIndex={0} title="Group info" aria-label={'Group info — ' + (group.name || '')}
            onClick={() => setInfoOpen(true)}
            style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 11, cursor: 'pointer' }}>
            <div style={{ width: 40, height: 40, borderRadius: 13, background: `color-mix(in oklab, ${safeCssColor(group.accent)} 16%, var(--surface))`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: safeCssColor(group.accent), flexShrink: 0 }}>
              <Icon name={isBroadcast ? 'send' : group.prayer ? 'pray' : 'chat'} size={22} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, lineHeight: 1.1 }}>{group.name}</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--sage)' }} /> {group.members ? `${group.members} members` : (group.openToChurch ? 'Open to your church' : 'Members only')} · private to your church</div>
            </div>
          </div>
          <IconBtn name="shield" onClick={() => ctx.toast('Private to your church — only members can see this room.')} />
        </div>
      </div>
      {/* GROUP INFO renders at the ROOM ROOT, never inside the header above. That header sets
          backdrop-filter, and a backdrop-filter ancestor becomes the containing block for the overlay's
          `position: fixed/absolute; inset: 0` — nesting GroupInfo there would clip the whole panel to the
          thin header strip. Kept a sibling so it fills the screen; the header's tap only flips `infoOpen`. */}
      <GroupInfo group={group} open={infoOpen} onClose={() => setInfoOpen(false)} ctx={ctx} />
      {composeEvt && calFeatOn ? <GroupEventComposer group={group} ctx={ctx} onClose={() => setComposeEvt(false)} /> : null}

      {/* WHO SPEAKS IN THIS ROOM, SAID ONCE, AT THE TOP. Hiding the composer is not an explanation: a
          member tapped in, found nowhere to type and was left to guess whether the room was broken, whether
          they had done something wrong, or whether they were being kept out. This says what the room IS.
          It is shown to LEADERS too — someone who posts here posts as the whole church, which is worth
          knowing before you type — and it is stated calmly and once, not as a warning and not repeated.
          role="note" so a screen reader reaches it in document order without it announcing itself. */}
      {isBroadcast ? (
        <div role="note" style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 14px', background: 'color-mix(in oklab, var(--gold) 9%, var(--surface))', borderBottom: '1px solid var(--line)', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>
          <Icon name="send" size={15} color="#8a6717" style={{ flexShrink: 0 }} />
          Only your church posts in here — everyone at your church reads it.
        </div>
      ) : null}

      {/* THE ONLY SIGN THE APP HEARD THE TAP. It sits directly under the header, above the pinned banner and
          the thread, because that is where the leader is looking after the menu closes over the message they
          just acted on. role="status" so a screen reader announces it without stealing focus. */}
      {modBusy ? (
        <div role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 14px', background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', borderBottom: '1px solid var(--line)', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)' }}>
          <span style={{ width: 15, height: 15, flexShrink: 0, borderRadius: 999, border: '2.5px solid var(--line)', borderTopColor: 'var(--clay)', animation: 'trinitySpin .8s linear infinite' }} />
          {modBusy}
        </div>
      ) : null}

      {pin && pin.msgId ? (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '9px 14px', background: 'color-mix(in oklab, var(--gold) 11%, var(--surface))', borderBottom: '1px solid color-mix(in oklab, var(--gold) 30%, var(--line))' }}>
          <Icon name="pin" size={15} color="var(--gold)" style={{ marginTop: 2, flexShrink: 0 }} />
          {/* tapping the banner body scrolls the chat to the full pinned message; the Unpin X stops propagation */}
          <div role="button" tabIndex={0} onClick={scrollToPinned} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); scrollToPinned(); } }} title="Go to the pinned message" style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
            <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.5px', color: 'var(--gold)', marginBottom: 1 }}>PINNED</div>
            <div style={{ fontSize: 13, color: 'var(--ink)', lineHeight: 1.35, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{pin.text || '(message)'}</div>
          </div>
          {canModerate ? <button onClick={(e) => { if (e) e.stopPropagation(); doUnpin(); }} disabled={!!modBusy} title="Unpin" style={{ border: 'none', background: 'none', cursor: modBusy ? 'default' : 'pointer', opacity: modBusy ? .45 : 1, color: 'var(--ink-3)', display: 'flex', padding: 2, flexShrink: 0 }}><Icon name="x" size={16} /></button> : null}
        </div>
      ) : null}

      {/* WHETHER THE RELAY CAN READ THIS ROOM, WHERE IT STAYS READ. This pill used to be the first child of the
          scrolling message list below — and the room jumps to the newest message on open (scRef, and again
          after every send), so in any room with more than a screenful of history it was gone before anyone
          saw it. A member who scrolled up would meet it; the one who opens a busy room and types would not.
          Measured 2026-09-08.
          It sits here now, in the same non-scrolling band as the sending status and the PINNED banner, so
          the room states what it is for as long as you are in it. The WORDS are unchanged and must stay
          exact — encrypted-by-default.test.mjs and group-encryption-honesty.test.mjs both turn on a room
          never claiming more than it does, and one of them exists because a room labelled "End-to-end
          encrypted" once sent plain text. The 2026-08-13 decision to cut the explanatory sentence and keep
          only the state also stands: this is a label, not a warning. */}
      <div style={{ display: 'flex', justifyContent: 'center', padding: '7px 14px', borderBottom: '1px solid var(--line)', background: 'var(--surface)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--ink-3)', padding: '5px 12px', borderRadius: 999, fontSize: 11.5, fontWeight: 600 }}>
          <Icon name="lock" size={13} /> {encState === 'sealed' ? 'End-to-end encrypted' : encState === 'nokey' ? 'Encrypted · no key yet' : 'Not encrypted'}</span>
      </div>
      {group.team && teamPods.length > 0 ? (
        <div className="no-scrollbar" style={{ display: 'flex', gap: 7, padding: '7px 14px', borderBottom: '1px solid var(--line)', overflowX: 'auto', flexShrink: 0 }}>
          <button onClick={() => setPodFilter(null)} style={{ padding: '5px 12px', borderRadius: 999, border: podFilter === null ? 'none' : '1px solid var(--line)', background: podFilter === null ? 'var(--clay)' : 'var(--surface-2)', color: podFilter === null ? 'var(--on-clay)' : 'var(--ink-2)', fontSize: 12.5, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>All</button>
          {teamPods.map(p => (
            <button key={p.id} onClick={() => setPodFilter(podFilter === p.id ? null : p.id)} style={{ padding: '5px 12px', borderRadius: 999, border: podFilter === p.id ? 'none' : '1px solid var(--line)', background: podFilter === p.id ? 'var(--clay)' : 'var(--surface-2)', color: podFilter === p.id ? 'var(--on-clay)' : 'var(--ink-2)', fontSize: 12.5, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>{p.name}</button>
          ))}
        </div>
      ) : null}
      {/* UPCOMING EVENTS CARD — moved OUT of the scroll container (2026-11-26) so it stays visible at the top
          of the room instead of scrolling away with messages. It sits in the same non-scrolling band as the
          encryption pill, the pinned banner and the pod filter. The GroupEventComposer overlay (above, line ~2335)
          is already outside the scroll container and stays where it is. */}
      {calFeatOn && (groupEvents.length || canAddEvent) ? (
        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
          <div style={{ borderRadius: 16, background: 'color-mix(in oklab, var(--clay) 6%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 22%, var(--line))', padding: '12px 13px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 9, fontSize: 11, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay-ink)' }}>
              <Icon name="calendar" size={14} color="var(--clay)" /> <span style={{ flex: 1 }}>UPCOMING IN THIS GROUP</span>
              {evFoldable ? <button onClick={() => setEvOpen(!evOpen)} aria-expanded={evOpen} aria-label={evOpen ? 'Collapse upcoming events' : 'Expand upcoming events'} data-ev-chevron style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, margin: '-6px -2px -6px 0', borderRadius: 999, border: 'none', background: 'transparent', cursor: 'pointer' }}><Icon name={evOpen ? 'chevU' : 'chevD'} size={16} color="var(--clay-ink)" /></button> : null}
              {/* The church empowered this member to run the group, and the console's own message tells them to
                  "open the group and tap Event" — so the button has to be here, and only here, or that promise
                  is broken. Hidden entirely for members without the authority: an offer the relay would refuse
                  costs someone the whole form before they find out. */}
              {canAddEvent ? <button onClick={() => setComposeEvt(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px', borderRadius: 999, cursor: 'pointer', border: '1px solid color-mix(in oklab, var(--clay) 35%, var(--line))', background: 'var(--surface)', color: 'var(--clay-ink)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 11, letterSpacing: '.3px' }}><Icon name="plus" size={12} color="var(--clay)" /> EVENT</button> : null}
            </div>
            {!groupEvents.length ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', paddingBottom: 2 }}>Nothing planned yet — add the group's next gathering so everyone sees it.</div> : null}
            {!evShown ? <button onClick={() => setEvOpen(true)} data-ev-summary style={{ display: 'block', width: '100%', textAlign: 'left', padding: 0, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 600, color: 'var(--ink-3)' }}>{evSummary}</button> : null}
            {evShown ? <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {groupEvents.map(e => {
                const p = (window.svParts ? window.svParts(e.date) : null) || {};
                const d = new Date(e.date + 'T00:00');
                const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] || '';
                const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] || '';
                return (
                  <button key={e.id} onClick={() => ctx.openEvent ? ctx.openEvent(e) : (ctx.openServing && ctx.openServing())} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: 8, borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--line)', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)' }}>
                    <div style={{ width: 42, flexShrink: 0, textAlign: 'center', borderRadius: 10, padding: '5px 0', background: `color-mix(in oklab, ${safeCssColor(e.accent)} 13%, var(--surface))` }}>
                      <div style={{ fontSize: 9.5, fontWeight: 700, textTransform: 'uppercase', color: safeCssColor(e.accent) }}>{dow}</div>
                      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 17, lineHeight: 1 }}>{d.getDate()}</div>
                      <div style={{ fontSize: 9, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase' }}>{mon}</div>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{[e.time, e.where].filter(Boolean).join(' · ')}</div>
                    </div>
                    <Icon name="chevR" size={16} color="var(--ink-3)" />
                  </button>
                );
              })}
            </div> : null}
          </div>
        </div>
      ) : null}
      <div ref={scRef} className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 8px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* THE STATE, AND NOTHING ELSE. This was a full sentence — "Church room · not end-to-end encrypted, so
            the relay can read messages here" — shown over every room, every time. The owner removed it
            (2026-08-13): a standing warning on a screen you open twenty times a day is not read, it is just
            noise, and it made the room look like a place to be careful rather than a place to talk.
            The pill still states the fact, which is the part that must not go: a room the relay can read says
            "Not encrypted" on its face. The EXPLANATION moved to Help ("Is my church chat private?"), where
            someone asking the question can find it, instead of being shouted at everyone who is not.
            no-overclaims.test.mjs follows it there. */}
        {/* AN EMPTY ROOM MUST EXPLAIN ITSELF. This rendered {bubbles} alone, so a room with no messages was a
            blank area between the header and the message box — and a member cannot tell "nobody has posted"
            from "it is broken" or "it has not loaded". The group list one screen earlier already says "No
            messages yet" on every row; inside the room it said nothing.
        
            And the two cases are NOT the same. Offline, the cached list still renders rows saying "No messages
            yet" — over messages the member sent themselves — so silence reads as "nothing is happening at my
            church" rather than "I cannot reach my church". relayReady() is what tells them apart. */}
        {/* NOT YET CONNECTED IS NOT THE SAME AS CANNOT CONNECT. relayReady() is `!!_relayAuthedAt`, which is 0
            for the whole of a normal startup until NIP-42 completes — so branching straight on it announced
            "Can't reach your church" on EVERY cold open of an empty room, for as long as authentication took.
            A false alarm about reaching your church is worse than saying nothing: it is the one message a
            member on a thin connection has no way to check, and it teaches them to distrust the true one.
            So the claim waits out a short grace period. If we are genuinely offline they see the neutral
            empty state for a few seconds first, which is not misleading either way, and then the truth. */}
        {visibleMsgs.length ? bubbles : (
          <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: '38px 26px', fontSize: 13.5, lineHeight: 1.55 }}>
            {/* AN ENCRYPTED ROOM THIS PHONE HAS NO KEY FOR IS NOT EMPTY. Its messages cannot be opened, so they
                are not shown — and "No messages yet" over a room full of conversation told the member nobody
                was there, and invited a hello their phone would refuse to send. encState is the same answer the
                header's lock label reads (Fellowship.groupEncState). */}
            {connected || !settled
              ? (encState === 'nokey'
                ? <div style={{ fontWeight: 700, color: 'var(--ink-2)' }}>Waiting for this room’s key</div>
                : <React.Fragment><div style={{ fontWeight: 700, color: 'var(--ink-2)', marginBottom: 4 }}>No messages yet</div>Say hello — the first message in a room is always the hardest.</React.Fragment>)
              : <React.Fragment><div style={{ fontWeight: 700, color: 'var(--ink-2)', marginBottom: 4 }}>Can’t reach your church</div>You may be offline, or its relay may be down. Anything you send will go when you reconnect.</React.Fragment>}
          </div>
        )}
      </div>

      <div style={{ padding: '8px 12px 14px', borderTop: '1px solid var(--line)', background: 'var(--surface)' }}>
        <UnsentNotice />
        {(ctx.joinState && ctx.joinState.isPending && !ctx.joinState.authFailed) ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '12px 14px', color: 'var(--ink-3)', fontSize: 13, fontWeight: 600, textAlign: 'center', lineHeight: 1.45 }}>
            <Icon name="shield" size={16} color="var(--ink-3)" style={{ flexShrink: 0 }} /> Waiting for a steward to approve you — you’ll be able to post once you’re in.
          </div>
        ) : !canPostHere ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '12px 14px', color: 'var(--ink-3)', fontSize: 13, fontWeight: 600, textAlign: 'center' }}>
            <Icon name="send" size={16} color="var(--ink-3)" /> Your church posts here — you’ll see everything it sends.
          </div>
        ) : (<React.Fragment>
        {flag ? (() => { const ac = flagCss(flag.accent); return (
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'color-mix(in oklab, ' + ac + ' 15%, var(--surface))', color: ac, border: '1px solid color-mix(in oklab, ' + ac + ' 35%, transparent)', padding: '5px 8px 5px 11px', borderRadius: 999, fontSize: 12, fontWeight: 700 }}>
              <Icon name={flag.icon} size={13} color={ac} /> {flag.label}
              <button onClick={() => setFlag(null)} aria-label="Clear this tag" title="Clear this tag" style={{ border: 'none', background: 'none', cursor: 'pointer', color: ac, display: 'flex', padding: 0 }}><Icon name="x" size={14} /></button>
            </span>
          </div>
        ); })() : null}
        {pollOpen ? (
          <div style={{ marginBottom: 8, padding: 11, borderRadius: 14, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay)', marginBottom: 8 }}><Icon name="sliders" size={13} color="var(--clay)" /> NEW POLL<button onClick={() => setPollOpen(false)} aria-label="Close the poll" title="Close the poll" style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', padding: 0 }}><Icon name="x" size={15} /></button></div>
            <input value={pollQ} onChange={e => setPollQ(e.target.value)} placeholder="Ask a question…" style={{ width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 10, padding: '9px 11px', fontSize: 16, fontFamily: 'var(--font-ui)', background: 'var(--surface)', color: 'var(--ink)', outline: 'none', marginBottom: 7 }} />
            {pollOpts.map((o, i) => (
              <input key={i} value={o} onChange={e => setPollOpts(prev => prev.map((x, j) => j === i ? e.target.value : x))} placeholder={'Option ' + (i + 1)} style={{ width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 10, padding: '8px 11px', fontSize: 16, fontFamily: 'var(--font-ui)', background: 'var(--surface)', color: 'var(--ink)', outline: 'none', marginBottom: 6 }} />
            ))}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
              {pollOpts.length < 5 ? <button onClick={() => setPollOpts(prev => [...prev, ''])} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--clay)', fontWeight: 700, fontSize: 12.5, fontFamily: 'var(--font-ui)', padding: 0 }}>+ Add option</button> : null}
              <button onClick={sendPoll} disabled={!pollQ.trim() || pollOpts.filter(o => o.trim()).length < 2} style={{ marginLeft: 'auto', border: 'none', borderRadius: 10, padding: '8px 14px', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 13, fontFamily: 'var(--font-ui)', opacity: (pollQ.trim() && pollOpts.filter(o => o.trim()).length >= 2) ? 1 : 0.5 }}>Post poll</button>
            </div>
          </div>
        ) : null}
        {editing ? <ChatEditBar onCancel={() => { setEditing(null); setDraft(''); }} /> : null}
        {replyTo ? TrinityReplyKit.bar({ variant: 'card',
          who: replyTo.me ? 'yourself' : ((window.Fellowship && window.Fellowship.displayFor && window.Fellowship.displayFor(replyTo.pubkey).handle) || 'someone'),
          text: shareTextOf(replyTo) || '…', onCancel: () => setReplyTo(null) }) : null}
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            {actionsOpen ? <div onClick={() => setActionsOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 9 }} /> : null}
            <button onClick={() => setActionsOpen(v => !v)} title="Add" aria-label="More options" style={{ width: 44, height: 44, borderRadius: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: (actionsOpen || flag || pollOpen) ? '1px solid var(--clay)' : '1px solid var(--line)',
              background: (actionsOpen || flag || pollOpen) ? 'color-mix(in oklab, var(--clay) 14%, var(--surface))' : 'var(--surface-2)', color: 'var(--clay)' }}>
              <Icon name="plus" size={22} color="var(--clay)" style={{ transition: 'transform .18s ease', transform: actionsOpen ? 'rotate(45deg)' : 'none' }} /></button>
            {actionsOpen ? (
              <div style={{ position: 'absolute', bottom: 52, left: 0, zIndex: 10, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: 6, minWidth: 190, display: 'flex', flexDirection: 'column', gap: 2, animation: 'trinityFade .16s ease both' }}>
                {flagList.map(f => { const on = !!(flag && flag.id === f.id); const ac = flagCss(f.accent); return (
                  <button key={f.id} onClick={() => { setFlag(on ? null : f); setActionsOpen(false); }} style={{ display: 'flex', alignItems: 'center', gap: 11, border: 'none', background: on ? 'color-mix(in oklab, ' + ac + ' 14%, var(--surface))' : 'none', cursor: 'pointer', padding: '10px 11px', borderRadius: 9, fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name={f.icon} size={18} color={ac} fill={on} /> {f.label}{on ? ' · on' : ''}</button>
                ); })}
                <button onClick={() => { setPollOpen(true); setActionsOpen(false); }} style={{ display: 'flex', alignItems: 'center', gap: 11, border: 'none', background: 'none', cursor: 'pointer', padding: '10px 11px', borderRadius: 9, fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="sliders" size={18} color="var(--clay)" /> Poll</button>
                {canAddEvent && calFeatOn ? <button onClick={() => { setComposeEvt(true); setActionsOpen(false); }} style={{ display: 'flex', alignItems: 'center', gap: 11, border: 'none', background: 'none', cursor: 'pointer', padding: '10px 11px', borderRadius: 9, fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="calPlus" size={18} color="var(--clay)" /> New event</button> : null}
              </div>
            ) : null}
          </div>
          <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={1}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !(typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform && Capacitor.isNativePlatform())) { e.preventDefault(); sendText(); } }}
            placeholder={flag ? 'Share a ' + flag.label.toLowerCase() + '…' : 'Message…'} style={{
              flex: 1, resize: 'none', minHeight: 44, maxHeight: 96, padding: '12px 15px', borderRadius: 16,
              border: '1px solid var(--line)', background: 'var(--surface-2)', outline: 'none', fontSize: 16,
              fontFamily: 'var(--font-ui)', color: 'var(--ink)', lineHeight: 1.35 }} />
          <button onClick={sendText} aria-label="Send" style={{ width: 44, height: 44, borderRadius: 14, border: 'none',
            background: draft.trim() ? 'var(--clay)' : 'var(--line)', cursor: draft.trim() ? 'pointer' : 'default',
            color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transition: 'background .2s' }}>
            <Icon name="send" size={20} color="#fff" /></button>
        </div>
        </React.Fragment>)}
      </div>
    </Overlay>
  );
}

// ── share sheet: a verse / devotional / note — as an image (verse) or into a group ──
function SharePreview({ p, type }) {
  if (type === 'devotional') {
    return (
      <div style={{ borderRadius: 18, padding: '16px 18px', background: 'linear-gradient(155deg, #6BA17C, #3C6E57)', color: '#fff', boxShadow: 'var(--shadow)', marginBottom: 18 }}>
        <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '.6px', opacity: .9, marginBottom: 6 }}>DEVOTIONAL</div>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18, marginBottom: 5 }}>{p.title}</div>
        {p.excerpt ? <p style={{ fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.45, margin: '0 0 8px', opacity: .95, textWrap: 'pretty' }}>{p.excerpt}</p> : null}
        <div style={{ fontWeight: 700, fontSize: 12.5 }}>{p.series ? p.series + ' · ' : ''}{p.ref}</div>
      </div>
    );
  }
  if (type === 'commentary') {
    return (
      <div style={{ borderRadius: 18, padding: '16px 18px', background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 18 }}>
        <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay)', marginBottom: 7 }}>COMMENTARY · {p.ref}{p.source ? ' · ' + p.source : ''}</div>
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.4, margin: '0 0 8px', color: 'var(--ink)', textWrap: 'pretty', display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'pre-wrap' }}>{p.text}</p>
        {/* WHAT A GROUP WILL ACTUALLY GET (audit 2026-11-17, L3): the in-app credit, not the full notice. The sheet's
            one preview serves every target, so it says which: a private message carries no licence line, and
            "Share outside the app" (below) says it adds the full licence. */}
        {(typeof p.credit === 'string' ? p.credit : p.license) ? <div data-preview-credit="1" style={{ fontSize: 11, lineHeight: 1.4, color: 'var(--ink-2)' }}>{typeof p.credit === 'string' ? p.credit : p.license}</div> : null}
        {(typeof p.credit === 'string' ? p.credit : p.license) ? <div style={{ fontSize: 11, lineHeight: 1.4, color: 'var(--ink-3)', marginTop: 3 }}>In groups. Private messages go without it.</div> : null}
        {p.warnLicence ? <div style={{ fontSize: 12, lineHeight: 1.4, color: 'var(--ink-2)', marginTop: 8 }}>This commentary's copyright may not allow sharing.</div> : null}
      </div>
    );
  }
  if (type === 'note') {
    return (
      <div style={{ borderRadius: 18, padding: '16px 18px', background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 18 }}>
        <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay)', marginBottom: 7 }}>NOTE · {p.ref}</div>
        {p.text ? <p style={{ fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.4, margin: '0 0 8px', color: 'var(--ink-2)', fontStyle: 'italic', textWrap: 'pretty' }}>“{p.text}”</p> : null}
        <p style={{ fontFamily: 'var(--font-ui)', fontSize: 15, lineHeight: 1.45, margin: 0, color: 'var(--ink)', textWrap: 'pretty', whiteSpace: 'pre-wrap' }}>{p.note}</p>
      </div>
    );
  }
  return (
    <div style={{ borderRadius: 18, padding: '16px 18px', background: 'linear-gradient(155deg, var(--clay), var(--clay-deep))', color: 'var(--on-clay)', boxShadow: 'var(--shadow)', marginBottom: 18 }}>
      <p style={{ fontFamily: 'var(--font-read)', fontSize: 18, lineHeight: 1.45, margin: '0 0 8px', fontWeight: 500, textWrap: 'pretty', display: '-webkit-box', WebkitLineClamp: 5, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>“{p.text}”</p>
      <div style={{ fontWeight: 700, fontSize: 13 }}>{p.ref}{p.version ? ' · ' + p.version : ''}</div>
    </div>
  );
}

function VerseShareSheet({ payload, open, onClose, ctx }) {
  const FS = window.Fellowship;
  const churchNpub = ctx.church && ctx.church.npub;
  const [groups, setGroups] = useC([]);
  const [members, setMembers] = useC([]);
  const [pq, setPq] = useC('');   // people search — the directory can get long
  const [comment, setComment] = useC('');   // optional "add thoughts" that rides with the shared verse
  // live church groups + member directory (the old code listed mock D.GROUPS, so a real church showed nothing)
  useCE(() => {
    if (open && window.shareCardFontsEager) window.shareCardFontsEager();
    setGroups([]); setMembers([]); setComment('');
    if (!open || !churchNpub || !FS) return;
    const offs = [];
    if (FS.subscribeChurchGroups) offs.push(FS.subscribeChurchGroups(churchNpub, setGroups));
    if (FS.subscribeChurchMembers) offs.push(FS.subscribeChurchMembers(churchNpub, (list) => setMembers(list || [])));
    return () => offs.forEach(o => { try { o && o(); } catch {} });
  }, [open, churchNpub]);
  if (!payload) return null;
  const type = payload.type || 'verse';
  const live = !!(FS && FS.publishMessage);
  const heading = type === 'devotional' ? 'Share devotional' : type === 'note' ? 'Share note' : type === 'commentary' ? 'Share commentary' : 'Share verse';
  const myPub = FS && FS.myPubkey;
  // groups I can post to — hide invite-only groups I'm not a member of (the relay enforces posting too)
  const postable = (groups || []).filter(g => g && g.id && (g.kind || '').toLowerCase() !== 'broadcast' && (g.visibility !== 'invite' || (Array.isArray(g.members) && myPub && g.members.includes(myPub))));
  // people I'm allowed to message — ctx.canDMPeer already excludes children unless I'm cleared ("if set that way")
  const people = (members || []).filter(m => m && m.pubkey && m.pubkey !== myPub && (!ctx.canDMPeer || ctx.canDMPeer(m.pubkey)));
  const pql = pq.trim().toLowerCase();
  const pName = (m) => (m.name && m.name.trim()) || (m.nip05 ? String(m.nip05).split('@')[0] : '') || ((FS && FS.displayFor) ? FS.displayFor(m.pubkey).handle : 'Member');
  const peopleShown = pql ? people.filter(m => pName(m).toLowerCase().includes(pql) || (m.nip05 || '').toLowerCase().includes(pql)) : people;
  // A VERSE goes into the app's own chats as a designed CARD (owner 2026-11-17): a ['card','1',…] tag / DM `cd` built
  // from the verse fields ONLY — the thoughts typed below are never in it — while the body stays the plain words +
  // thoughts, so an older build and the steward console still read text. chatCardFallback IS the verse's text, so
  // the receiver can strip it back off and show the thoughts under the card.
  const verseCard = (type === 'verse' && typeof payload.text === 'string' && payload.text && typeof payload.ref === 'string')
    ? chatShareCard({ type: 'verse', ref: payload.ref, text: payload.text, version: typeof payload.version === 'string' ? payload.version : '' }) : null;
  // A COMMENTARY goes in as a card too (owner 2026-11-17). In a GROUP it carries the in-app credit (the short one for
  // a vetted catalogue module, an imported module's own full notice); in a DIRECT MESSAGE it carries no licence line
  // at all. The body is the same words + credit (group) / words only (DM), so an older build reads the same thing.
  // If a long imported notice will not fit on the card, the group share falls back to text, credit intact.
  const cmBase = type === 'commentary' ? { type: 'commentary', ref: String(payload.ref || ''), source: String(payload.source || ''), text: String(payload.text || '') } : null;
  const cmCredit = cmBase ? (typeof payload.credit === 'string' ? payload.credit : String(payload.license || '')) : '';
  let groupCard = cmBase ? chatShareCard({ ...cmBase, credit: cmCredit }) : verseCard;
  if (cmBase && groupCard && cmCredit && groupCard.credit !== cmCredit) groupCard = null;
  const dmCard = cmBase ? chatShareCard(cmBase) : verseCard;
  // a devotional/note sent to a person goes as a readable DM; `asText` (full licence) is what leaves the app
  const asText = verseCard ? chatCardFallback(verseCard) : type === 'commentary' ? (payload.ref + (payload.source ? ' — ' + payload.source : '') + '\n\n' + (payload.text || '') + (payload.license ? '\n\n' + payload.license : ''))
    : payload.text ? ('“' + payload.text + '” — ' + payload.ref + (payload.version ? ' · ' + payload.version : ''))
    : payload.title ? (payload.title + (payload.ref ? ' — ' + payload.ref : '') + (payload.excerpt ? '\n' + payload.excerpt : '')) : '';
  const sendToGroup = (g) => {
    if (!live) { ctx.toast('Chat isn’t available'); return; }
    // the body is clean plain text (words + thoughts) so it reads naturally on a build without cards; a verse also
    // carries its card (opts.card above), which the engine seals with the body in an encrypted room
    // DO NOT SAY "SHARED" UNTIL IT IS. This fired and forgot, then toasted success unconditionally. Once the
    // send began REFUSING to publish into an encrypted room without its key, that turned a leak into silent
    // loss wearing a confirmation: the verse was gone, the sheet closed, and the member was told it had been
    // shared. Losing something quietly while claiming it worked is the worst failure this app can produce.
    // WHY THIS SIBLING NEEDS NO NULL GUARD, while sendToPerson twenty lines down does. Both read a falsy
    // result into the success arm, but publishMessage cannot produce one: it has exactly three exits —
    // { _refused: 'nokey' }, { _refused: 'sealfailed' }, and the finalised event — and never a bare null.
    // sendDM does, from an encrypt step that runs before its outbox push. So this is latent only and is
    // deliberately left as it is; the guard belongs where the null actually comes from. Checked, not
    // assumed — see 'publishMessage has no null exit' in a-dm-that-never-sent-is-not-sent.test.mjs, which
    // fails the day a fourth exit is added. AUDIT-2026-08-30.
    const groupText = groupCard ? chatCardFallback(groupCard) : cmBase ? chatCardFallback({ ...cmBase, credit: cmCredit }) : asText;
    Promise.resolve(FS.publishMessage(g.id, groupText + (comment.trim() ? '\n\n' + comment.trim() : ''), [], groupCard ? { encrypted: !!g.encrypted, card: groupCard } : { encrypted: !!g.encrypted }))
      .then(evt => {
        if (evt && evt._refused === 'leaving') { ctx.toast('Not shared — you’re leaving ' + g.name + '’s church.'); return; }
        if (evt && evt._refused === 'queue-full') { ctx.toast('Not shared — too many messages are waiting to send. Try again when you have signal.'); return; }
        if (evt && evt._refused === 'failed-full') { ctx.toast('Not shared — you have too many unsent messages. Send or discard some first.'); return; }
        if (evt && evt._refused) { ctx.toast('Not shared — ' + g.name + ' is encrypted and your key hasn’t arrived yet. Try again shortly.'); return; }
        if (evt && evt._delivered === false) { ctx.toast('No signal — we’ll share it to ' + g.name + ' when you’re back online.'); return; }
        ctx.toast('Shared to ' + g.name);
      })
      .catch(() => ctx.toast('Couldn’t share to ' + g.name + ' — nothing was sent.'));
    onClose();
  };
  const sendToPerson = (m) => {
    if (!FS || !FS.sendDM) { ctx.toast('Messaging isn’t available'); return; }
    // sendDM reports BOTH outcomes and this ignored them: a send the relay permanently refused — a child
    // appears in this list because safeguard.minors is empty on a member device by design — was announced as
    // "Sent to Anna". Its sibling twelve lines up was fixed for exactly this and carries the reason: losing
    // something quietly while claiming it worked is the worst failure this app can produce. Reuse
    // dmFailWording rather than invent copy: _delivered === false means QUEUED, not lost.
    const dmText = dmCard ? chatCardFallback(dmCard) : cmBase ? chatCardFallback(cmBase) : asText;
    Promise.resolve(dmCard ? FS.sendDM(m.pubkey, dmText + (comment.trim() ? '\n\n' + comment.trim() : ''), null, { card: dmCard }) : FS.sendDM(m.pubkey, dmText + (comment.trim() ? '\n\n' + comment.trim() : '')))
      .then(evt => {
        // A NULL RETURN IS NOT A SEND. sendDM returns null when it cannot encrypt, and that step runs BEFORE
        // it queues — so nothing reached the wire, nothing is in the outbox, and there is nothing to retry.
        // `null` is falsy, so it fell straight into the success arm and the member read "Sent to Anna" over a
        // message that never existed anywhere. Do NOT hand null to dmFailWording either: with no _refused it
        // returns "we’ll send it as soon as you’re back online", which promises a retry that cannot happen.
        // AUDIT-2026-08-30.
        if (!evt) { ctx.toast('Couldn’t send to ' + (m.name || 'them') + ' — nothing was sent. Please try again.'); return; }
        // A FULL QUEUE REFUSED IT, and this sheet has already closed with the comment in it (onClose below), so
        // "your words are still here" would be false here. Say what is true.
        if (evt._refused === 'queue-full') { ctx.toast('Not shared — too many messages are waiting to send. Share it again when you have signal.'); return; }
        if (evt._refused === 'failed-full') { ctx.toast('Not shared — you have too many unsent messages. Send or discard some first.'); return; }
        ctx.toast(evt._refused || evt._delivered === false ? dmFailWording(evt) : 'Sent to ' + (m.name || 'them'));
      })
      .catch(() => ctx.toast('Couldn’t send — please try again.'));
    onClose();
  };
  // PIN TO MY PROFILE. Offered only under the same condition that makes a verse card (verse type, string non-empty ref
  // AND text), never for commentary/note/devotional or a cross-reference preview whose text is ''. The pin holds the
  // words, so it needs no Bible module on the reader's phone. Children may pin (owner 2026-11-26).
  // The SAME shape rule as the engine (setProfile / _profilePin): ref <= 80, version <= 40 (text is capped, not refused).
  // Past either, the engine reads the pin as malformed = CLEAR, which would erase the old pin and still say "Pinned".
  const canPin = type === 'verse' && typeof payload.ref === 'string' && !!payload.ref && payload.ref.length <= 80 && typeof payload.text === 'string' && !!payload.text && !(typeof payload.version === 'string' && payload.version.length > 40) && !!ctx.pinVerse;
  const pinVal = canPin ? { ref: payload.ref, text: payload.text, version: typeof payload.version === 'string' ? payload.version : '' } : null;
  const mine = (canPin && FS && FS.myPubkey && FS.displayFor) ? FS.displayFor(FS.myPubkey).pinnedVerse : null;
  // Dedup is BY REFERENCE (owner 2026-11-28): the same verse reaches this sheet labelled 'KJV' from the cross-reference
  // sheet and 'BSB' etc. from the reader, with different wording, so version/text equality made it never match.
  const alreadyPinned = !!(pinVal && mine && mine.ref === pinVal.ref);
  // A saved event carries what went on the wire: if it does not hold THIS pin, the save did not store it. `true` is the
  // engine's "nothing on the wire changed" (already identical), which is a stored pin.
  const pinStored = (ok) => {
    if (ok === true || !ok || typeof ok.content !== 'string') return true;
    try { const w = JSON.parse(ok.content); return !!(w && w.pinnedVerse && w.pinnedVerse.ref === pinVal.ref); } catch (e) { return false; }
  };
  const pinIt = () => {
    if (!pinVal || alreadyPinned) return;
    Promise.resolve(ctx.pinVerse(pinVal))
      .then((ok) => (ok && ok.queued ? null /* queued: the engine has said it is waiting */ : (ok && pinStored(ok)) ? ctx.toast('Pinned to your profile') : ctx.toast('Couldn’t pin it — your church still sees your old profile. Try again.')))
      .catch(() => ctx.toast('Couldn’t pin it — please try again.'));
    onClose();
  };
  const lblStyle = { fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '4px 0 10px' };
  const rowStyle = { width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '11px 13px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', color: 'var(--ink)', textAlign: 'left', boxShadow: 'var(--shadow)' };
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="86%">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>{heading}</div>
        <IconBtn name="x" onClick={onClose} />
      </div>

      <SharePreview p={payload} type={type} />

      <textarea value={comment} onChange={e => setComment(e.target.value)} placeholder="Add thoughts… (optional)" rows={2} style={{ width: '100%', boxSizing: 'border-box', resize: 'none', padding: '11px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 16, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none', lineHeight: 1.4, marginBottom: 18 }} />

      {type === 'verse' ? (
        // the thoughts typed above go onto the card and into the text shared with it (ShareCard, share-app.jsx). The
        // field is `shareThoughts`, set here always ('' for none), so nothing else in a payload can stand in for it.
        <button onClick={() => { const c = comment.trim(); onClose(); ctx.openShare({ ...payload, shareThoughts: c }); }} style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '13px 14px', borderRadius: 14,
          border: '1px solid var(--line)', background: 'var(--surface-2)', cursor: 'pointer', color: 'var(--ink)', textAlign: 'left', marginBottom: 18 }}>
          <Icon name="share" size={20} color="var(--clay)" />
          <div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 14.5 }}>Share as image</div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>A card for your camera roll or socials</div></div>
          <Icon name="chevR" size={17} color="var(--ink-3)" />
        </button>
      ) : null}

      {canPin ? (
        // Pin to my profile - shown only for a real verse card (verse type, non-empty ref AND text), so a commentary,
        // note, devotional or a cross-reference preview with no text never offers it. Same save path as the profile screen.
        <button type="button" aria-label="Pin to my profile" disabled={alreadyPinned} onClick={pinIt} style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '13px 14px', borderRadius: 14,
          border: '1px solid var(--line)', background: 'var(--surface-2)', cursor: alreadyPinned ? 'default' : 'pointer', color: 'var(--ink)', textAlign: 'left', marginBottom: 18 }}>
          <Icon name="bookmark" size={20} color="var(--clay)" />
          <div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 14.5 }}>{alreadyPinned ? 'Pinned to your profile' : 'Pin to my profile'}</div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{alreadyPinned ? 'Your church sees it on your card' : 'Show this verse on your card'}</div></div>
        </button>
      ) : null}

      {type === 'commentary' ? (
        <button onClick={() => { ctx.shareText(asText + (comment.trim() ? '\n\n' + comment.trim() : ''), payload.ref); onClose(); }} style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '13px 14px', borderRadius: 14,
          border: '1px solid var(--line)', background: 'var(--surface-2)', cursor: 'pointer', color: 'var(--ink)', textAlign: 'left', marginBottom: 18 }}>
          <Icon name="share" size={20} color="var(--clay)" />
          <div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 14.5 }}>Share outside the app</div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>The text, with its source and full licence</div></div>
          <Icon name="chevR" size={17} color="var(--ink-3)" />
        </button>
      ) : null}

      {postable.length ? (
        <React.Fragment>
          <div style={lblStyle}>SEND TO A GROUP</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginBottom: people.length ? 18 : 0 }}>
            {postable.map(g => (
              <button key={g.id} onClick={() => sendToGroup(g)} style={rowStyle}>
                <div style={{ width: 38, height: 38, borderRadius: 12, background: `color-mix(in oklab, ${safeCssColor(g.accent)} 16%, var(--surface))`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: safeCssColor(g.accent), flexShrink: 0 }}>
                  <Icon name={g.prayer ? 'pray' : 'chat'} size={20} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14.5 }}>{g.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{g.kind || 'Group'}</div></div>
                <Icon name="send" size={17} color="var(--clay)" />
              </button>
            ))}
          </div>
        </React.Fragment>
      ) : null}

      {people.length ? (
        <React.Fragment>
          <div style={lblStyle}>SEND TO SOMEONE</div>
          {people.length > 6 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px', height: 40, borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 10 }}>
              <Icon name="search" size={15} color="var(--ink-3)" />
              <input value={pq} onChange={e => setPq(e.target.value)} placeholder="Search people…" style={{ flex: 1, border: 'none', background: 'none', outline: 'none', fontSize: 16, fontFamily: 'var(--font-ui)', color: 'var(--ink)' }} />
            </div>
          ) : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {!peopleShown.length ? <div style={{ fontSize: 13.5, color: 'var(--ink-3)', textAlign: 'center', padding: '14px 0' }}>No one matches that.</div> : null}
            {peopleShown.map(m => {
              const d = (FS && FS.displayFor) ? FS.displayFor(m.pubkey) : { handle: m.name || 'Member', av: { kind: 'symbol', color: '#5E8C6A', symbol: 'halo' } };
              return (
                <div key={m.pubkey} onClick={() => sendToPerson(m)} style={{ ...rowStyle, padding: 0, gap: 0, cursor: 'pointer' }}>
                  {/* avatar = sibling of the row's button (no control inside a button); the row's padding moved onto the halves */}
                  <div style={{ display: 'flex', flexShrink: 0, paddingLeft: 13 }}><UserAvatar av={avOf(d)} name={m.name || d.handle} size={38} onTap={memberTapFor(ctx, m.pubkey)} /></div>
                  <button onClick={(e) => { if (e && e.stopPropagation) e.stopPropagation(); sendToPerson(m); }} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, padding: '11px 13px 11px 12px', border: 'none', background: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', color: 'inherit' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name || d.handle}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>Direct message</div></div>
                    <Icon name="send" size={17} color="var(--clay)" />
                  </button>
                </div>
              );
            })}
          </div>
        </React.Fragment>
      ) : null}

      {!postable.length && !people.length ? (
        <div style={{ textAlign: 'center', color: 'var(--ink-3)', fontSize: 14, padding: '20px 10px', lineHeight: 1.55 }}>
          No groups or people to send to yet — join a group or wait for others to join your church.
        </div>
      ) : null}
    </BottomSheet>
  );
}

// ── direct message thread (1:1, encrypted) ──
// Swipe a DM to the right to answer it. The same gesture, thresholds and arrow as a group room (see Row) —
// deliberately duplicated in behaviour rather than shared as a component, because a DM bubble has no Row and
// no moderation menu, and threading one through would have meant a prop for every branch. Keep the two in
// step: the owner's ask was explicitly that every chat window behave the same way.
// A GESTURE MUST NOT BE THE ONLY WAY TO ANSWER A MESSAGE. Device report, Oppo, 0.9.72: "reply is on a swipe,
// but it doesn't ever engage… I still cant reply." A swipe can be taken away by the operating system, and when
// it is there is nothing left to tap — so this also carries the same three-dots control a group room has had
// all along (Row, above). The menu offers Reply only: inside a direct message you are ALREADY private, so
// "Reply privately" would be meaningless here, and there is nothing to moderate in someone else's inbox.
// The label over a church message. One that came with an event id reads "<event name> Announcement" (the name is
// looked up in the events this app already holds; an event it does not hold falls back to "Event announcement").
// A no-reply message with no event id is plain "Announcement". Users: DMThread only.
function dmAnnounceLabel(m, events) {
  if (!m || !m.eventId) return 'Announcement';
  const ev = (events || []).find(x => x && x.id === m.eventId);
  const name = ev && String(ev.title || '').trim();
  return name ? name + ' Announcement' : 'Event announcement';
}
// The strip above the composer while EDITING a sent message (group room and DM thread). Cancel leaves the message as it was.
function ChatEditBar({ onCancel }) {
  return (
    <div data-edit-bar="1" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 14px', background: 'var(--surface-2)', borderTop: '1px solid var(--line)', fontSize: 12.5, color: 'var(--ink-2)', fontFamily: 'var(--font-ui)' }}>
      <Icon name="edit" size={14} color="var(--ink-3)" />
      <span style={{ flex: 1, fontWeight: 600 }}>Editing message</span>
      <button onClick={onCancel} aria-label="Cancel edit" style={{ border: 'none', background: 'none', padding: '2px 4px', cursor: 'pointer', color: 'var(--clay-ink)', fontWeight: 700, fontFamily: 'var(--font-ui)', fontSize: 12.5 }}>Cancel</button>
    </div>
  );
}
function DMSwipe({ mine, onReply, onDelete, onEdit, menuOpen, onOpenMenu, children }) {
  // The swipe lives in app/reply-kit.jsx (TrinityReplyKit.useSwipe) — ONE copy shared with Row and the console
  // DM. ⚠ its offset is a REF, never state read at lift time: see the note on the same trap in the kit.
  const sw = TrinityReplyKit.useSwipe(onReply);
  return (
    // touch-action: pan-y (in sw.style) — the list still scrolls, the browser does not claim the horizontal drag.
    <div {...sw.handlers}
      style={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start', position: 'relative', ...sw.style }}>
      {sw.cue}
      {/* the same shape Row uses: a relative column around the bubble so the dots can sit just outside it */}
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start' }}>
        {children}
        {/* AN ANNOUNCEMENT IS STILL REPLYABLE (owner 2026-10-15: keep the label, allow replies). The `nr` flag
            only drives the label now; every DM gets the swipe, the dots menu and Reply. */}
        {/* WHERE THE MENU OFFERS MORE THAN REPLY, THE ⋯ IS NOT REPLY-ONLY — it stays a full visible pill, exactly
            as Row does (reply-kit.jsx ~230, owner 2026-10-15). An own message's menu carries Delete, so the ⋯
            has to be tappable: the reply-only hidden-on-touch style (dotsProps 'at' mode) renders a 1×1,
            opacity-0 opener a human cannot find on a phone, and the swipe only ever fires Reply — so Delete
            would be unreachable (found on the Oppo). The other person's message is reply-only and UNCHANGED. */}
        <button data-dm-menu="1" onClick={onOpenMenu} title="Message actions" aria-label="Message actions" aria-haspopup="menu" aria-expanded={!!menuOpen}
          {...(() => { const base = { position: 'absolute', top: -7, [mine ? 'left' : 'right']: -30, border: '1px solid var(--line)', background: 'var(--surface)',
            borderRadius: 999, width: 30, height: 30, cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', alignItems: 'center',
            justifyContent: 'center', boxShadow: 'var(--shadow)' }; return (onDelete || onEdit) ? { style: base } : TrinityReplyKit.dotsProps(true, 30, base); })()}><Icon name="dots" size={15} /></button>
        {/* drops straight from the ⋯ — top: 24 (just under the button) and its NEAR edge pinned to the side
            the dots actually sit on (the bubble's inner edge: left:'100%' for the other person, right:'100%'
            for mine), growing inward and clamped back on-screen in both axes by clampMenuIntoView — see the
            long note in Row. This used to read `top:'100%', […]:0`, which dropped the card to the bubble's
            BOTTOM and OPPOSITE corner — detached on a tall message, the same defect Row carried. */}
        {menuOpen ? (
          <div data-dm-menu="1" ref={clampMenuIntoView} style={{ position: 'absolute', top: 24, [mine ? 'right' : 'left']: '100%', zIndex: 5, background: 'var(--surface)', border: '1px solid var(--line)',
            borderRadius: 12, boxShadow: 'var(--shadow-lg)', padding: 5, minWidth: 150, maxWidth: 240, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <button onClick={onReply} style={{ display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', cursor: 'pointer',
              padding: '8px 10px', borderRadius: 8, fontFamily: 'var(--font-ui)', fontSize: 13.5, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}>
              <Icon name="reply" size={15} color="var(--ink-2)" /> Reply</button>
            {/* DELETE — own messages only (wired in DMThread for m.mine). A 1:1 DM is kind-4: the relay
                tombstones the sender's OWN copy (NIP-09, self-authorship enforced) and it is durable for the
                sender, but the recipient already received and decrypted it and our thread/inbox subs do not
                request kind-5 — so the wording promises "for you", never "for everyone". */}
            {onEdit ? <button onClick={onEdit} style={{ display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', cursor: 'pointer',
              padding: '8px 10px', borderRadius: 8, fontFamily: 'var(--font-ui)', fontSize: 13.5, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}>
              <Icon name="edit" size={15} color="var(--ink-2)" /> Edit</button> : null}
            {onDelete ? <button onClick={onDelete} style={{ display: 'flex', alignItems: 'center', gap: 8, border: 'none', background: 'none', cursor: 'pointer',
              padding: '8px 10px', borderRadius: 8, fontFamily: 'var(--font-ui)', fontSize: 13.5, fontWeight: 600, color: 'var(--clay)', textAlign: 'left' }}>
              <Icon name="trash" size={15} color="var(--clay)" /> Delete</button> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// WHAT TO SAY WHEN A PRIVATE MESSAGE DOES NOT GO.
// "No signal — we'll send it as soon as you're back online" was said for BOTH cases, and one of them is not
// coming back online. The relay refuses a message between a young person and an adult who is not cleared to
// work with youth — permanently, by policy — so the promise to send it later is false, and the person waits
// for a reply to a message nobody will ever receive. Round 3 of the 2026-08-19 simulation: an adult reported
// messaging four teenagers "all sent successfully"; the relay had none of them.
//
// The wording must not say WHY the other person is restricted. Telling an uncleared adult "that account
// belongs to a child" would use a safeguarding refusal to disclose exactly what safeguarding protects — and
// this app never serves the minors list to ordinary members for the same reason.
// THE "DIDN'T SEND" BIN IS NEARLY FULL (owner 2026-10-27: capped at 500, visibly, never emptied silently). Shown in
// both threads, above the composer, from 450. At the cap the composer refuses new messages (failed-full).
function UnsentNotice() {
  const F = window.Fellowship;
  const [n, setN] = useC(() => (F && F.failedCount ? F.failedCount() : 0));
  useCE(() => {
    if (!F || !F.onOutbox || !F.failedCount) return;
    const r = () => setN(F.failedCount());
    r();
    return F.onOutbox(r);
  }, []);
  if (!F || !F.failedWarnAt || n < F.failedWarnAt()) return null;
  const full = F.failedMax && n >= F.failedMax();
  return <div role="status" data-unsent-notice="1" style={{ margin: '0 0 8px', padding: '8px 11px', borderRadius: 11, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--ink)', fontSize: 13, lineHeight: 1.4 }}>{'You have ' + n + ' unsent items — send or discard some' + (full ? ' before sending anything new.' : '.')}</div>;
}

function dmFailWording(evt) {
  const refused = evt && evt._refused;
  if (!refused) return 'No signal — we’ll send it as soon as you’re back online.';
  if (refused === 'queue-full') return 'Too many messages are waiting to send, so this one wasn’t queued — your words are still here. Try again when you have signal.';
  if (refused === 'failed-full') return 'You have too many unsent messages, so this one wasn’t sent — your words are still here. Send or discard some of the unsent ones first.';
  return 'Not delivered. Private messages with this person are limited for safeguarding — a steward can help if you need to reach them.';
}

// CARE OFFER (2026-10-16): a steward offered this member one open day of a care need. Whether the "Accept this
// day" button is drawn is decided HERE, at render, from live data — no timer, no stored state:
//   · the offer must name a need that exists in the church's list (an invented or deleted one shows nothing);
//   · that need must not be sealed or past its endDate, and the day must be one of its days and still OPEN
//     (not taken by anyone, not skipped) — careNeedDays is the same answer the Care screen gives;
//   · the day must not have passed, and the member's own "when I'm free" window must not have ended;
//   · care must be switched on, and a known child is never offered a sign-up.
// SENDER IDENTITY IS NOT CHECKED (it is not reliably known member-side). Worst case a forged offer lets a member
// sign THEMSELVES up for a real, open day they could have signed up for on the Care screen anyway.
// Pure: (offer {needId,isoDate}, care = ctx.care, today, minorState) -> { show, reason }.
// minorState (NOT bare safeguard.isMinor): 'minor'|'maybe'|'adult'. Fail CLOSED on 'maybe' — isMinor is false for the
// whole async loading window (app.jsx, see minorState), so gating on it would show a loading child the button. Mirrors
// canVolunteer on the Care screen (screens-today.jsx). The engine fillCareSlot backstop also fails open on a cold start.
function careOfferVerdict(offer, care, today, minorState) {
  const no = (reason) => ({ show: false, reason });
  if (!offer || !offer.needId || !offer.isoDate) return no('none');
  if (minorState === 'minor' || minorState === 'maybe') return no('minor');
  if (!care || !care.settings || !care.settings.enabled) return no('care-off');
  if (offer.isoDate < today) return no('day-past');
  const need = (care.needs || []).find(n => n && n.id === offer.needId);
  if (!need || need._sealed) return no('need-gone');
  if (need.endDate && need.endDate < today) return no('need-past');
  const { dates, openDays } = careNeedDays(need, care.slots || [], care.skips || []);
  if (!dates.includes(offer.isoDate)) return no('not-a-day');
  if (!openDays.includes(offer.isoDate)) return no('day-taken');
  const myPub = String(care.myPub || '').toLowerCase();
  const mine = (care.avail || []).find(a => String(a && a.pubkey || '').toLowerCase() === myPub);
  if (mine && mine.dates && mine.dates.to && mine.dates.to < today) return no('my-window-over');
  return { show: true, reason: '' };
}

// The one-tap button under an offer bubble. Signs the member's OWN sign-up through the existing care.fill path.
function CareOfferAccept({ offer, ctx }) {
  const [st, setSt] = useC(null);   // { kind: 'ok'|'waiting'|'err'|'gone', text }
  const [busy, setBusy] = useC(false);
  const care = (ctx && ctx.care) || {};
  const today = (typeof todayISO === 'function') ? todayISO() : '';
  const v = careOfferVerdict(offer, care, today, (ctx && ctx.minorState) || 'maybe');
  const note = st ? <div role="status" style={{ fontSize: 12.5, lineHeight: 1.45, margin: '4px 4px 0', maxWidth: 274, color: st.kind === 'err' || st.kind === 'gone' ? 'var(--clay-ink)' : 'var(--sage-ink)' }}>{st.text}</div> : null;
  if (!v.show) return note;
  const accept = async () => {
    if (busy) return;
    // re-decide at the moment of the tap: the day may have been taken while this screen sat open
    const now = careOfferVerdict(offer, (ctx && ctx.care) || {}, (typeof todayISO === 'function') ? todayISO() : '', (ctx && ctx.minorState) || 'maybe');
    if (!now.show) { setSt({ kind: 'gone', text: 'That day’s just been taken — nothing was signed up.' }); return; }
    setBusy(true);
    // Claim each MEAL still open on this day — not the whole day. A legacy whole-day slot ('') reads as
    // covering EVERY meal, so it would double-book a meal another helper already took (the exact thing this
    // invite exists to prevent). careNeedDays splits a meals day into its meals; a non-meals day is a single
    // '' unit, so this stays one fill. (owner 2026-10-16 / audit fix)
    const _need = (care.needs || []).find(n => n && n.id === offer.needId) || {};
    const _nd = careNeedDays(_need, care.slots || [], care.skips || []);
    const _open = (_nd.unitsOf ? _nd.unitsOf(offer.isoDate) : ['']).filter(m => !(_nd.takenUnit && _nd.takenUnit(offer.isoDate, m)));
    let r = null;
    if (!_open.length) { setBusy(false); setSt({ kind: 'gone', text: 'That day’s just been taken — nothing was signed up.' }); return; }
    for (const _m of _open) { try { r = await care.fill(offer.needId, offer.isoDate, '', _m); } catch (e) { r = null; } if (!(r && r.ok)) break; }
    setBusy(false);
    // the RETURNED OBJECT decides, never its truthiness: fillCareSlot answers { ok, reason } and an object is always truthy
    if (r && r.ok && !r._queued) setSt({ kind: 'ok', text: 'You’re signed up for that day — thank you.' });
    else if (r && (r._queued || r.reason === 'unconfirmed')) setSt({ kind: 'waiting', text: 'Waiting — we couldn’t confirm that reached your church. It may well have; check Care before tapping again.' });
    else if (r && r.reason === 'minor') setSt({ kind: 'err', text: 'This account can’t sign up for care days.' });
    else setSt({ kind: 'err', text: 'That didn’t reach your church — you’re NOT signed up. Try again in a moment.' });
  };
  return (
    <div style={{ margin: '5px 0 0' }}>
      {st && st.kind !== 'err' ? null : <button onClick={accept} disabled={busy} className="sk-btn" style={{ padding: '8px 14px', fontSize: 13.5, fontWeight: 700, borderRadius: 999, border: 'none', background: 'var(--sage)', color: '#fff', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1, fontFamily: 'var(--font-ui)' }}>{busy ? 'Signing up…' : 'Accept this day'}</button>}
      {note}
    </div>
  );
}

function DMThread({ peer, open, onClose, ctx, docked }) {
  const [msgs, setMsgs] = useC([]);
  const [draft, setDraft] = useC('');
  const [rxFor, setRxFor] = useC('');
  const [dmReply, setDmReply] = useC(null);   // the message being answered, or null — mirrors group rooms
  const [dmEditing, setDmEditing] = useC(null);   // the OWN message being edited ({ id, text }) or null: the composer is then in edit mode
  const [dmMenuFor, setDmMenuFor] = useC(null);   // which message has its three-dots menu open — mirrors `menuFor` in ChatRoom
  // LINK PREVIEWS ARE HIDDEN FROM A YOUNG PERSON (same reader derivation as ChatScreen: the engine's `assumeMinor`
  // answer, or this member's own confirmed minor flag). Fails safe: if the engine errors we ASSUME a minor.
  const [dmMinorAns, setDmMinorAns] = useC(null);   // { np, v }: the answer AND which church it is for
  const dmAssumeMinor = (dmMinorAns && dmMinorAns.np === (ctx && ctx.church && ctx.church.npub)) ? dmMinorAns.v : _minorCacheGet(ctx && ctx.church && ctx.church.npub);
  useCE(() => {
    let live = true;
    const np = ctx && ctx.church && ctx.church.npub, F = window.Fellowship;
    if (!open || !np || !(F && F.assumeMinor)) return undefined;
    Promise.resolve(F.assumeMinor(np))
      .then(v => { if (live) { setDmMinorAns({ np: np, v: !!v }); _minorCacheSet(np, v); } })
      .catch(() => { if (live) setDmMinorAns({ np: np, v: true }); });
    return () => { live = false; };
  }, [open, ctx && ctx.church && ctx.church.npub, ctx && ctx.safeguard && ctx.safeguard.clearanceKnown, ctx && ctx.safeguard && ctx.safeguard.isMinor]);
  const iAmMinor = !!(ctx && ctx.safeguard && ctx.safeguard.isMinor) || dmAssumeMinor;
  // TAP OFF TO CLOSE (owner 2026-10-15), same as the group room above and the console. The reactions picker
  // trigger is the bubble itself (data-dm-rx on the bubble AND the picker); the ⋯ menu lives in DMSwipe
  // (data-dm-menu on the dots button and the menu). Shared rule, local effect — see the note in ChatRoom.
  useCE(() => {
    if (!rxFor) return undefined;
    const off = TrinityReplyKit.tapOffHandler('[data-dm-rx]', () => setRxFor(''));
    document.addEventListener('pointerdown', off, true);
    return () => document.removeEventListener('pointerdown', off, true);
  }, [rxFor]);
  useCE(() => {
    if (!dmMenuFor) return undefined;
    const off = TrinityReplyKit.tapOffHandler('[data-dm-menu]', () => setDmMenuFor(null));
    document.addEventListener('pointerdown', off, true);
    return () => document.removeEventListener('pointerdown', off, true);
  }, [dmMenuFor]);
  const scRef = useCR();
  const FS = window.Fellowship;
  const DM_EMOJI = REACT_EMOJIS;   // shared with group rooms — see the note on REACT_EMOJIS
  const d = (FS && FS.displayFor && peer) ? FS.displayFor(peer) : { handle: 'Member', av: { kind: 'symbol', color: '#5E8C6A', symbol: 'halo' } };
  // retain just-sent bubbles across the ACK→echo gap — see reconcileVisible. Reset here, so a peer switch or a
  // reconnect (connTick) starts clean and the reloaded thread carries nothing stale from the last conversation.
  const dmRetainRef = useCR({});
  useCE(() => {
    setMsgs([]); setDraft(''); setDmEditing(null); dmRetainRef.current = {};
    if (!peer || !FS || !FS.subscribeThread) return;
    if (FS.requestProfiles) FS.requestProfiles([peer]);
    var dmEose = false;
    return FS.subscribeThread(peer, (m) => setMsgs(prev => {
      const i = prev.findIndex(x => x.id === m.id);
      if (i === -1) {
        if (!m._realTs) m._realTs = m.ts;
        if (dmEose && prev.length && (m.ts || 0) < (prev[prev.length - 1].ts || 0)) m.ts = (prev[prev.length - 1].ts || 0) + 1;
        return [...prev, m].sort((a, b) => (a.ts || 0) - (b.ts || 0));
      }
      const next = prev.slice(); next[i] = m; return next;
    }), function() { dmEose = true; });
  }, [peer, ctx.connTick]);   // …and re-subscribe on reconnect: an open conversation used to freeze on a
  // dropped socket exactly like the list did, which is worse — it is the screen a member is reading.
  // THE SAME PENDING TREATMENT THE GROUP ROOM HAS HAD ALL ALONG. Mirrors the outboxFor block above: queued
  // messages render as "Waiting to send", permanently-refused ones as failed with a retry. Without this the
  // queue added in sendDM would exist and the member would still watch their words disappear — the fix has
  // to reach the screen or it has fixed nothing they can see.
  const [dmQueued, setDmQueued] = useC([]);
  useCE(() => {
    const F = window.Fellowship; if (!F || !F.onOutbox || !F.outboxForPeer || !peer) return;
    const refresh = () => setDmQueued(F.outboxForPeer(peer).map(e => ({
      id: e.id, mine: true, ts: e.created_at, pubkey: e.pubkey,
      // the sender can read their own pending message — the conversation key is symmetric — so show the real
      // words rather than the ciphertext. Round 6: a queued GROUP message rendered as a wall of base64 and
      // stayed that way all evening, which reads as corruption rather than as waiting.
      content: (F.dmPlaintextOf && F.dmPlaintextOf(e.id)) || '',
      _pending: !e._failed, _failed: !!e._failed, _reason: e._reason || '',
      // the relay REFUSED it, by policy (sim A2 #12) — see the failed bubble below
      _permanent: !!e._permanent,
    })));
    refresh();
    return F.onOutbox(refresh);
  }, [peer]);
  const shownMsgs = React.useMemo(() => {
    const { visible, retainedNext } = reconcileVisible(msgs, dmQueued, dmRetainRef.current);
    dmRetainRef.current = retainedNext;
    return visible;
  }, [msgs, dmQueued]);   // eslint-disable-line
  useCE(() => { if (open && scRef.current) scRef.current.scrollTop = scRef.current.scrollHeight; }, [msgs, open]);
  if (!peer) return null;
  const allowDM = !ctx || !ctx.canDMPeer || ctx.canDMPeer(peer);   // safeguarding: a child↔non-cleared-adult DM is blocked (the relay rejects it too)
  // Clearing the composer is safe now — sendDM queues the message BEFORE attempting it, so the words survive
  // a failed send and appear as a pending bubble. What still needs saying is a PERMANENT refusal: the relay
  // will never accept a message between a child and an adult who is not cleared for youth work, and telling
  // that member "no signal" is a lie they would wait on for ever. dmFailWording was written for exactly this
  // and, until now, nothing in the DM thread ever called it.
  // SEND AN EDIT of one of my own DMs: the words replace that bubble in place via editDM (the unchanged sendDM underneath), never
  // a new message. Unchanged text sends nothing. A refusal puts the words back, still in edit mode.
  const submitDmEdit = (text) => {
    const ed = dmEditing; if (!ed) return;
    setDmEditing(null); setDraft('');
    if (text === String(ed.text || '').trim()) return;
    Promise.resolve(FS.editDM(peer, ed.cid || ed.id, text)).then(evt => {
      if (!evt || evt._refused === 'queue-full' || evt._refused === 'failed-full' || evt._refused === 'empty') {
        setDmEditing(ed); setDraft(d => d || text);
        if (ctx && ctx.toast) ctx.toast(evt && evt._refused && evt._refused !== 'empty' ? dmFailWording(evt) : 'Couldn’t send that edit — your words are still here. Try again in a moment.');
        return;
      }
      if (evt._refused && ctx && ctx.toast) ctx.toast(dmFailWording(evt));
      else setMsgs(prev => prev.map(x => x.id === ed.id ? { ...x, content: text, edited: true } : x));   // show it at once; the engine's own fold re-emits the same text
    }).catch(() => {});
  };
  const send = () => {
    if (!draft.trim() || !FS || !allowDM) return;
    const text = draft.trim();
    if (dmEditing) { submitDmEdit(text); return; }
    Promise.resolve(FS.sendDM(peer, text, dmReply))
      .then(evt => {
        // NULL MEANS NOTHING WAS QUEUED EITHER, and that is what makes clearing the composer unsafe here.
        // The comment above is right that a failed PUBLISH is queued — but sendDM returns null from its
        // encrypt step, which runs BEFORE the _outbox.push. On that path the words are not on the wire, not
        // in the outbox, and not on the screen: outboxForPeer has nothing, so no pending bubble appears, and
        // nothing was toasted. The member watched their message vanish in silence — the exact failure the
        // outbox was built to end. Put the words back and say so. AUDIT-2026-08-30.
        if (!evt) {
          setDraft(d => d || text);
          if (ctx && ctx.toast) ctx.toast('Couldn’t lock this message, so nothing was sent — your words are still here. Try again in a moment.');
          return;
        }
        if (evt._refused === 'queue-full' || evt._refused === 'failed-full') {   // nothing was queued: the words go back (G2, 2026-10-27)
          setDraft(d => d || text);
          if (ctx && ctx.toast) ctx.toast(dmFailWording(evt));
          return;
        }
        if (evt._refused && ctx && ctx.toast) ctx.toast(dmFailWording(evt));
      })
      .catch(() => {});   // a plain failure is already queued and shown as pending; no toast needed
    setDraft(''); setDmReply(null);
  };
  const msgById = {}; msgs.forEach(m => { msgById[m.id] = m; });
  const react = (m, emoji) => { if (FS && FS.reactDM) FS.reactDM(peer, m.id, m.myReaction === emoji ? '-' : emoji); setRxFor(''); };
  return (
    <Overlay open={open} onClose={onClose} docked={docked}>
      <div style={{ paddingTop: docked ? 12 : 'calc(env(safe-area-inset-top, 0px) + 8px)', background: 'var(--surface)', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '8px 14px 11px' }}>
          <IconBtn name="chevL" onClick={onClose} size={22} style={{ height: 38, minWidth: 38, borderRadius: 12, border: 'none', background: 'none', boxShadow: 'none' }} />
          <UserAvatar av={avOf(d)} name={d.handle} size={38} onTap={memberTapFor(ctx, peer, { inDMWith: peer })} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, lineHeight: 1.1 }}>{d.handle}</div>
            {/* A PARISH LETTER, in a private thread: the church-signed steward title under the name — the group
                bubble has shown this all along, a DM never did. `signedBy`/`signedRole` come only from the
                church-key-signed roster/voice doc (displayFor), never from the peer's own kind-0, so this cannot
                be forged by an ordinary member and shows nothing a member could not already see in a group room.
                Dedup when signedBy === handle (displayFor sets both from voice.name for a church/steward key) so
                the name is not printed twice — the header already shows it as the handle, so a by-line that
                would only repeat the name (a steward with a name but NO office) renders nothing at all. */}
            {((d.signedBy && d.signedBy !== d.handle) || d.signedRole) ? (
              <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {d.signedBy && d.signedBy !== d.handle ? d.signedBy + (d.signedRole ? ', ' + d.signedRole : '') : d.signedRole}
              </div>
            ) : null}
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 5 }}><Icon name="lock" size={12} color="var(--sage)" /> Direct message · encrypted</div>
          </div>
        </div>
      </div>
      <div ref={scRef} className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 8px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ textAlign: 'center', margin: '2px 0 6px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--ink-3)', padding: '6px 13px', borderRadius: 999, fontSize: 11.5, fontWeight: 600 }}>
            <Icon name="lock" size={13} /> Only you two can read these messages</span>
        </div>
        {shownMsgs.map(m => (
          <DMSwipe key={m.id} mine={m.mine} onReply={() => { setDmReply(m); setDmMenuFor(null); }}
            onEdit={chatCanEdit(m, null, !!(FS && FS.editDM)) ? () => { setDmMenuFor(null); setDmReply(null); setDmEditing({ id: m.id, cid: m.cid, text: m.content }); setDraft(m.content); } : null}
            onDelete={m.mine && FS && FS.deleteOwnDM ? () => {
              setDmMenuFor(null);
              // v1 is "delete for you" (owner 2026-10-28): removed from this device now, and a best-effort NIP-09
              // kind-5 asks the relay to tombstone the sender's own copy — durable for the sender, best-effort for
              // the recipient. dropQueued cancels a copy still waiting in the outbox; the filter clears a sent one.
              if (confirm("Delete this message? It'll be removed for you. The other person may still have their copy.")) {
                setMsgs(prev => prev.filter(x => x.id !== m.id));
                if (FS.dropQueued) FS.dropQueued(m.id);
                FS.deleteOwnDM(peer, m.id);
              }
            } : null}
            menuOpen={dmMenuFor === m.id} onOpenMenu={() => setDmMenuFor(dmMenuFor === m.id ? null : m.id)}>
            {/* the message this one answers, shown the same way a group room shows it */}
            {m.replyTo && msgById[m.replyTo]
              ? TrinityReplyKit.quote({ variant: 'line', size: 11.5, maxWidth: 274, text: msgById[m.replyTo].content })
              : m.replyTo ? TrinityReplyKit.quote({ variant: 'line', size: 11.5, missing: true }) : null}
            {(m.noReply || m.eventId) ? <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--ink-3)', margin: '0 4px 3px', display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="bell" size={11} color="currentColor" />{dmAnnounceLabel(m, ctx && ctx.churchEvents)}</span> : null}
            {(chatShareCard(m.card) && chatCardThoughts(chatShareCard(m.card), m.content) !== null) ? (
              <div data-dm-rx="1" onClick={() => setRxFor(v => v === m.id ? '' : m.id)} style={{ maxWidth: 274, display: 'flex', flexDirection: 'column', alignItems: m.mine ? 'flex-end' : 'flex-start', cursor: 'pointer' }}>
                <ChatShareCardView card={chatShareCard(m.card)} ctx={{...ctx, openShare: (v) => {
                  var p = window.Bible && window.Bible.parseRef(v.ref);
                  if (p && ctx.gotoRef) { ctx.gotoRef(p.book, p.chap, p.verse); onClose(); }
                }}} />
                <ChatCardThoughts text={chatCardThoughts(chatShareCard(m.card), m.content)} me={m.mine} />
                <div data-dm-rx="1" style={{ position: 'relative', marginTop: 4, alignSelf: m.mine ? 'flex-end' : 'flex-start' }}>
                  <button data-dm-rx="1" onClick={(e) => { e.stopPropagation(); setRxFor(v => v === m.id ? '' : m.id); }} title="React" style={{
                    width: 28, height: 22, borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)',
                    cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: .8 }}>
                    <Icon name="heart" size={13} /></button>
                  {rxFor === m.id ? (
                    <div data-dm-rx="1" ref={el => el && el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })} style={{ position: 'absolute', bottom: 28, [m.mine ? 'right' : 'left']: 0, zIndex: 10, display: 'flex', gap: 2, padding: '6px 8px', borderRadius: 14,
                      background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)' }}>
                      {DM_EMOJI.map(emo => (
                        <button key={emo} onClick={(e) => { e.stopPropagation(); react(m, emo); }} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 20, lineHeight: 1, padding: '2px 4px', borderRadius: 8, opacity: m.myReaction === emo ? 1 : 0.9 }}>{emo}</button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : <div data-dm-rx="1" onClick={() => setRxFor(v => v === m.id ? '' : m.id)} style={{ maxWidth: 274, borderRadius: 18, padding: '10px 14px', boxShadow: 'var(--shadow)', cursor: 'pointer',
              background: m.mine ? 'var(--clay)' : 'var(--surface)', color: m.mine ? '#fff' : 'var(--ink)',
              border: m.mine ? 'none' : '1px solid var(--line)', borderBottomRightRadius: m.mine ? 5 : 18, borderBottomLeftRadius: m.mine ? 18 : 5 }}>
              {/* Same as the group bubble: the line breaks are in the message, HTML just collapses them.
                  This sibling was never reported — only the notice was — and fixing one of two is how half a
                  defect ships. */}
              <p style={{ fontFamily: 'var(--font-ui)', fontSize: 14.5, lineHeight: 1.45, margin: 0, textWrap: 'pretty', wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}>{TrinityLinkify.render(m.content)}</p>
              {typeof TrinityLinkPreview !== 'undefined' ? <TrinityLinkPreview.Previews text={m.content} hidden={iAmMinor} /> : null}
            </div>}
            {m.careOffer && !m.mine ? <CareOfferAccept offer={m.careOffer} ctx={ctx} /> : null}
            {/* THE STATE THE COMMIT CLAIMED AND DID NOT SHIP. c2aacf7 queued a failed private message and
                computed _pending/_failed for it — and then drew neither, so a message still waiting to send
                looked exactly like one that had arrived. That is worse than the bug it replaced: the words are
                safe now, but the member is told they went. Mirrors the group bubble's footer above; the two
                should be read together and changed together. Owner's decision, 2026-08-26: "queue and retry,
                but show it." */}
            {!m._pending && !m._failed ? <span style={{ fontSize: 12, color: 'var(--ink-2)', margin: '3px 4px 0' }}>{fmtClock(m._realTs || m.ts)}{m.edited ? ' · edited' : ''}</span> : null}
            {m.mine && (m._failed || m._pending) ? (m._failed ? (
              <span style={{ fontSize: 11, color: 'var(--clay-ink)', margin: '3px 4px 0', display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {/* A message the relay REFUSED BY POLICY will never be accepted, so it says so — in the words
                    dmFailWording already uses, which must not say WHY the other person is restricted — and
                    offers no "Try again" and no raw relay string. Anything else keeps the old wording. */}
                <Icon name="bolt" size={11} color="currentColor" />{m._permanent ? 'Not sent — private messages with this person are limited for safeguarding' : 'Couldn’t send' + (m._reason ? ' — ' + m._reason : '')}
                {m._permanent ? null : <button onClick={() => window.Fellowship.requeue(m.id)} style={{ border: 'none', background: 'none', padding: 0, color: 'var(--clay-ink)', fontWeight: 700, cursor: 'pointer' }}>Try again</button>}
                <button onClick={() => window.Fellowship.dropQueued(m.id)} style={{ border: 'none', background: 'none', padding: 0, color: 'var(--ink-3)', fontWeight: 700, cursor: 'pointer' }}>Discard</button>
              </span>
            ) : (
              <span style={{ fontSize: 11, color: 'var(--clay-ink)', margin: '3px 4px 0', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Icon name="clock" size={11} color="currentColor" />Waiting to send
              </span>
            )) : null}
            {m.reactions && m.reactions.length ? (
              <div style={{ display: 'flex', gap: 4, marginTop: 3, flexWrap: 'wrap' }}>
                {Object.entries(m.reactions.reduce((a, e) => (a[e] = (a[e] || 0) + 1, a), {})).map(([emo, n]) => (
                  <button key={emo} onClick={() => react(m, emo)} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '2px 8px', borderRadius: 999, fontSize: 12.5, border: '1px solid var(--line)', background: m.myReaction === emo ? 'color-mix(in oklab, var(--clay) 16%, var(--surface))' : 'var(--surface)', cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>{emo}{n > 1 ? <span style={{ color: 'var(--ink-3)', fontWeight: 700 }}>{n}</span> : null}</button>
                ))}
              </div>
            ) : null}
            {rxFor === m.id && !(chatShareCard(m.card) && chatCardThoughts(chatShareCard(m.card), m.content) !== null) ? (
              // Sibling of the verse-card picker above, which already scrolls itself clear of the composer.
              // This one (a plain text message) did not, so on the last message it opened tucked under the
              // text input. Same ref, same behaviour — fixing one of two was how half this defect shipped.
              <div data-dm-rx="1" ref={el => el && el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })} style={{ display: 'flex', gap: 3, marginTop: 5, scrollMarginBottom: 12, padding: '5px 8px', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 999, boxShadow: 'var(--shadow)' }}>
                {DM_EMOJI.map(emo => (
                  <button key={emo} onClick={() => react(m, emo)} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 20, lineHeight: 1, padding: '2px 4px', borderRadius: 8, opacity: m.myReaction === emo ? 1 : 0.9 }}>{emo}</button>
                ))}
              </div>
            ) : null}
          </DMSwipe>
        ))}
      </div>
      {/* the message being answered, above the composer — the same affordance a group room shows */}
      {dmEditing ? <ChatEditBar onCancel={() => { setDmEditing(null); setDraft(''); }} /> : null}
      {dmReply ? TrinityReplyKit.bar({ variant: 'dm', who: dmReply.mine ? 'yourself' : d.handle, text: dmReply.content, onCancel: () => setDmReply(null) }) : null}
      {allowDM ? (
        <div style={{ padding: '8px 12px 14px', borderTop: '1px solid var(--line)', background: 'var(--surface)' }}>
          <UnsentNotice />
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 9 }}>
            <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={1}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !(typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform && Capacitor.isNativePlatform())) { e.preventDefault(); send(); } }}
              placeholder="Message privately…" style={{ flex: 1, resize: 'none', minHeight: 44, maxHeight: 96, padding: '12px 15px', borderRadius: 16,
                border: '1px solid var(--line)', background: 'var(--surface-2)', outline: 'none', fontSize: 16, fontFamily: 'var(--font-ui)', color: 'var(--ink)', lineHeight: 1.35 }} />
            <button onClick={send} aria-label="Send" style={{ width: 44, height: 44, borderRadius: 14, border: 'none', flexShrink: 0,
              background: draft.trim() ? 'var(--clay)' : 'var(--line)', cursor: draft.trim() ? 'pointer' : 'default',
              color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background .2s' }}>
              <Icon name="send" size={20} color="#fff" /></button>
          </div>
        </div>
      ) : (
        <div style={{ padding: '14px 16px 18px', borderTop: '1px solid var(--line)', background: 'var(--surface)', display: 'flex', alignItems: 'center', gap: 10, color: 'var(--ink-2)' }}>
          <Icon name="lock" size={17} color="var(--ink-3)" style={{ flexShrink: 0 }} />
          <div style={{ fontSize: 12.5, lineHeight: 1.45 }}>For safeguarding, private messaging is limited here. Speak with your church leaders if you need to get in touch.</div>
        </div>
      )}
    </Overlay>
  );
}

// ── direct-message inbox (conversation list) ──
function DMInbox({ open, onClose, ctx, docked }) {
  const FS = window.Fellowship;
  // THE SAME FEED THE CHAT LIST AND THE DOT USE. This opened its own subscription — a third replay of up to
  // 2000 encrypted messages — and, worse, its deps were `[open]`, so it never recovered from a dropped socket
  // either: the inbox a member opened to check their messages could be frozen at whatever it held when the
  // connection last dropped, with no sign of it.
  const convos = ctx.dmThreads || [];
  useCE(() => { if (convos.length && FS && FS.requestProfiles) FS.requestProfiles(convos.map(c => c.peer)); }, [convos]);
  return (
    <Overlay open={open} onClose={onClose} docked={docked}>
      <div style={{ paddingTop: docked ? 12 : 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 18px 12px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 23, fontWeight: 700 }}>Messages</h1>
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '6px 16px 30px' }}>
        {convos.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '54px 24px', color: 'var(--ink-3)' }}>
            <Icon name="chat" size={30} color="var(--ink-3)" />
            <p style={{ margin: '12px 0 0', fontFamily: 'var(--font-read)', fontSize: 16, lineHeight: 1.5 }}>No messages yet. Open a group, tap someone’s name, and message them privately.</p>
          </div>
        ) : convos.map(c => {
          const d = FS.displayFor(c.peer);
          return (
            <div key={c.peer} onClick={() => ctx.openDM(c.peer)} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 6px', borderBottom: '1px solid var(--line-2)', cursor: 'pointer' }}>
              <UserAvatar av={avOf(d)} name={d.handle} size={44} onTap={c.peer && c.peer !== (FS && FS.myPubkey) && ctx.openMember ? () => ctx.openMember(c.peer) : undefined} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>{d.handle}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-3)', flexShrink: 0 }}>{relTime(c.lastTs)}</span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.preview}</div>
              </div>
            </div>
          );
        })}
      </div>
    </Overlay>
  );
}

// ── People: the church directory — find a member and message them ──
function PeopleScreen({ open, onClose, ctx, docked }) {
  const FS = window.Fellowship;
  const [q, setQ] = React.useState('');
  const [whyRestricted, setWhyRestricted] = React.useState(false);
  // the roster is prefetched at app load (ctx.churchPeople), so it's already warm when this opens
  const members = ctx.churchPeople || [];
  const loading = !!ctx.churchPeopleLoading;
  const me = FS && FS.myPubkey;
  // UX #3 watchdog: if the roster is still loading after 12s with nothing cached, the relay's likely unreachable
  // (thin pipe / offline) — say so instead of spinning forever. The app keeps retrying on reconnect (connTick).
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => {
    if (!(loading && members.length === 0)) { setSlow(false); return; }
    const t = setTimeout(() => setSlow(true), 12000);
    return () => clearTimeout(t);
  }, [loading, members.length]);
  // a member's display: their chosen name, else their @handle (nip05 local part), else the anonymous handle
  const nameOf = (m) => (m.name && m.name.trim()) || (m.nip05 ? String(m.nip05).split('@')[0] : '') || FS.displayFor(m.pubkey).handle;
  const ql = q.trim().toLowerCase();
  // YOU ARE IN YOUR OWN CHURCH. This filtered the member out of their own directory, so a five-person church
  // read "4 people" and nobody could confirm their own entry. That is what made the "Show me in the directory"
  // toggle unverifiable — the switch works, but the one screen that would show you its effect was the one
  // screen you were removed from. Grace, round 9: "The People list never shows me in it either way, so I can't
  // see what anyone else sees about me. A privacy control I can't verify isn't really a control."
  const people = members;
  // CHILD LABELS FOR CLEARED ADULTS (pilot 2026-12-01). A cleared youth worker sees "Child" next to
  // each minor so they know who the young people are. The relay now serves `minors:` to cleared adults
  // (gateway.mjs canRead), and subscribeChurchSafeguard delivers it in ctx.safeguard.minors.
  // Hidden entirely from uncleared adults and from children — a safeguarding label must not become
  // a way for someone who is NOT cleared to enumerate the children in a congregation.
  const _sgMinors = (ctx.safeguard && ctx.safeguard.cleared && !ctx.safeguard.isMinor && Array.isArray(ctx.safeguard.minors))
    ? new Set(ctx.safeguard.minors) : null;
  // name-clash count: a name shared by 2+ people needs a discriminator so they're tellable apart
  const nameCounts = {}; people.forEach(m => { const n = nameOf(m).trim().toLowerCase(); if (n) nameCounts[n] = (nameCounts[n] || 0) + 1; });
  const list = people.filter(m => !ql || nameOf(m).toLowerCase().includes(ql) || (m.nip05 || '').toLowerCase().includes(ql));
  return (
    <Overlay open={open} onClose={onClose} docked={docked}>
      <div style={{ paddingTop: docked ? 12 : 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0, background: 'var(--surface)', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px 6px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700 }}>People</h1>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{(ctx.church && ctx.church.name) || 'Your church'} · {people.length} {people.length === 1 ? 'person' : 'people'}</div>
          </div>
        </div>
        <div style={{ padding: '6px 16px 12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '0 13px', height: 44, borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
            <Icon name="search" size={17} color="var(--ink-3)" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search people…" style={{ flex: 1, border: 'none', background: 'none', outline: 'none', fontSize: 16, fontFamily: 'var(--font-ui)', color: 'var(--ink)' }} />
          </div>
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '6px 16px 30px' }}>
        {(!FS.myProfile || !(FS.myProfile.name && FS.myProfile.name.trim())) ? (
          <div onClick={() => { onClose(); ctx.openProfile(); }} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '12px 13px', margin: '4px 0 12px', borderRadius: 14, cursor: 'pointer', background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 26%, transparent)' }}>
            <div style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, background: 'var(--clay)', color: 'var(--on-clay)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="pen" size={17} color="var(--on-clay)" /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--ink)' }}>Add your name</div>
              <div style={{ fontSize: 12, color: 'var(--ink-2)', lineHeight: 1.4 }}>You’re showing as “{me ? FS.displayFor(me).handle : 'Anonymous'}”. A name helps your church know you.</div>
            </div>
            <Icon name="chevR" size={17} color="var(--clay)" />
          </div>
        ) : null}
        {loading && list.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '54px 24px', color: 'var(--ink-3)' }}>
            {slow ? (
              <>
                <Icon name="alert" size={26} color="var(--ink-3)" />
                <p style={{ marginTop: 14, fontSize: 14, lineHeight: 1.5, maxWidth: 260, marginLeft: 'auto', marginRight: 'auto' }}>Can’t reach {(ctx.church && ctx.church.name) || 'your church'} right now — check your connection. We’ll keep trying.</p>
              </>
            ) : (
              <>
                <div style={{ width: 26, height: 26, margin: '0 auto', borderRadius: 999, border: '2.5px solid var(--line)', borderTopColor: 'var(--clay)', animation: 'trinitySpin .8s linear infinite' }} />
                <p style={{ marginTop: 14, fontSize: 14 }}>Loading people…</p>
              </>
            )}
          </div>
        ) : list.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '54px 24px', color: 'var(--ink-3)' }}>
            <Icon name="users" size={30} color="var(--ink-3)" />
            <p style={{ margin: '12px 0 0', fontFamily: 'var(--font-read)', fontSize: 16, lineHeight: 1.5, maxWidth: 260, marginLeft: 'auto', marginRight: 'auto' }}>{q ? 'No one matches that.' : 'No one else has joined yet. As your church follows along, they’ll show up here to chat with.'}</p>
          </div>
        ) : <React.Fragment>
          {/* A ROSTER STREAMS IN. The spinner above only covers the EMPTY case, so the moment the first person
              arrived a partial list looked final — Samuel read "2 people" as his whole church, and Daniel saw
              "1 person" that became four after a reload. Say plainly that more may still be coming. */}
          {loading ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 2px 10px', fontSize: 12.5, color: 'var(--ink-3)' }}>
              <div style={{ width: 13, height: 13, borderRadius: 999, border: '2px solid var(--line)', borderTopColor: 'var(--clay)', animation: 'trinitySpin .9s linear infinite' }} />
              Still loading people — more may appear.
            </div>
          ) : null}
          {/* CONTACT YOUR CHURCH — the row six testers came to this screen looking for. The vicar is not in the
              directory and that is deliberate: a steward console is not a member account. But the app sends
              people here constantly — "ask a steward to link your child", "your leader adds you to a team" —
              and in round 6 a father could not get his 16-year-old safeguarded, a willing volunteer could not
              ask to be put on a rota, and a 78-year-old could not thank her vicar for the welcome, because
              there was nobody to ask. This is the church itself, reachable. The permission has existed all
              along (anyone may message the church); nothing ever offered it. */}
          {(FS && FS.churchPub) && !q ? (
            <div onClick={() => ctx.openDM && ctx.openDM(FS.churchPub)} role="button" tabIndex={0}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ctx.openDM && ctx.openDM(FS.churchPub); } }}
              style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '11px 12px', marginBottom: 8, cursor: 'pointer',
                borderRadius: 14, background: 'color-mix(in oklab, var(--clay) 8%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 22%, var(--line))' }}>
              <UserAvatar av={{ kind: 'symbol', color: 'var(--clay)', symbol: 'chalice' }} name={(ctx.church && ctx.church.name) || 'Your church'} size={34} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {(ctx.church && ctx.church.name) || 'Your church'}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Contact your church</div>
              </div>
              <Icon name="chevR" size={16} color="var(--ink-3)" />
            </div>
          ) : null}
          {list.map(m => {
          const isMe = !!me && m.pubkey === me;   // your own row: labelled, and not a route to messaging yourself
          const d = FS.displayFor(m.pubkey);
          const name = nameOf(m);
          const local = m.nip05 ? String(m.nip05).split('@')[0] : '';
          const dup = local && name.toLowerCase().replace(/[^a-z0-9]+/g, '') === local.toLowerCase();   // name already is the handle
          // same name as someone else here, and no verified @handle to tell them apart → show a short key tag
          const clashNoHandle = !local && (nameCounts[name.trim().toLowerCase()] || 0) > 1;
          const keyTag = m.npub ? (m.npub.slice(0, 9) + '…' + m.npub.slice(-4)) : '';
          const allowDM = !ctx.canDMPeer || ctx.canDMPeer(m.pubkey);   // safeguarding: a child↔non-cleared-adult DM is blocked
          return (
            <div key={m.pubkey} onClick={() => { if (isMe || !allowDM) return; onClose(); ctx.openDM(m.pubkey); }} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 6px', borderBottom: '1px solid var(--line-2)', cursor: allowDM ? 'pointer' : 'default', opacity: allowDM ? 1 : 0.65 }}>
              <UserAvatar av={avOf(d)} name={name} size={44} onTap={!isMe && ctx.openMember ? () => ctx.openMember(m.pubkey) : undefined} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15, color: 'var(--ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {name}
                  {/* Your own row, so the directory can be used to CHECK yourself: this is the entry the rest of
                      the church sees, and the only honest answer to "what does my privacy switch actually do". */}
                  {isMe ? <span style={{ marginLeft: 7, fontSize: 11, fontWeight: 800, letterSpacing: '.4px', textTransform: 'uppercase', color: 'var(--clay-ink)', background: 'var(--clay-wash, var(--surface-2))', border: '1px solid var(--line)', borderRadius: 999, padding: '2px 7px', verticalAlign: 'middle' }}>You</span> : null}
                  {_sgMinors && _sgMinors.has(m.pubkey) ? <span data-child-label="1" style={{ marginLeft: 7, fontSize: 11, fontWeight: 800, letterSpacing: '.4px', textTransform: 'uppercase', color: 'var(--clay-ink)', background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 30%, var(--line))', borderRadius: 999, padding: '2px 7px', verticalAlign: 'middle' }}>Child</span> : null}
                </div>
                {local && !dup ? <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--ink-3)' }}>@{local}<Icon name="check" size={11} stroke={3} color="var(--sage)" /></div>
                  : clashNoHandle && keyTag ? <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontFamily: 'var(--mono, monospace)', color: 'var(--ink-3)' }} title="Shares a name with someone else — this is their unique key">· {keyTag}</div> : null}
              </div>
              {/* Your own row offers nothing: you cannot message yourself, and a "Message" chip on it reads as
                  though you could. The row exists so you can SEE your own entry — the answer to "what does the
                  church see about me", which is the only way to verify the directory switch. */}
              {isMe
                ? null
                : allowDM
                ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: '1px solid var(--line)', borderRadius: 999, padding: '7px 12px', color: 'var(--clay)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, flexShrink: 0 }}><Icon name="chat" size={14} color="currentColor" /> Message</span>
                : <button onClick={(e) => { e.stopPropagation(); setWhyRestricted(true); }} aria-label="Why is this restricted?" title="Why is this restricted?" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: '1px solid var(--line)', borderRadius: 999, padding: '7px 12px', color: 'var(--ink-3)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, flexShrink: 0 }}><Icon name="lock" size={13} color="currentColor" /> Restricted</button>}
            </div>
          );
          })}
        </React.Fragment>}
      </div>
      {whyRestricted ? <RestrictedExplainer ctx={ctx} onClose={() => setWhyRestricted(false)} /> : null}
    </Overlay>
  );
}

// A LOCK NOBODY EXPLAINS READS AS A BROKEN APP. In round 3 of the 2026-08-19 simulation a 15-year-old saw
// 23 of 26 people marked "Restricted", could message only three, and tapping any of them did nothing at all.
// Her words: "A young person might think the app is broken, not that it's protecting them." The chip did
// carry a `title`, which is a tooltip — a thing that does not exist on a phone.
//
// Two people meet this lock from opposite sides and they are NOT told the same thing. A young person is told
// plainly that their account is set up as a young person's account and who they can still reach. An adult is
// told only that messages with this person are limited, and never that the person is a child: a safeguarding
// refusal must not become a way to enumerate the children in a congregation. That is why this app does not
// serve the minors list to ordinary members, and the wording here keeps that promise.
function RestrictedExplainer({ ctx, onClose }) {
  const minor = !!(ctx && ctx.safeguard && ctx.safeguard.isMinor);
  const cleared = ((ctx && ctx.safeguard && ctx.safeguard.approved) || []).length;
  return (
    <div onClick={onClose} style={{ position: 'absolute', inset: 0, zIndex: 70, background: 'rgba(34,28,22,.44)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      {/* `maxHeight` + `overflowY`, matching GroupEventComposer in this file. This sheet is hand-rolled
          rather than a <BottomSheet>, so nothing else caps it — and it is bottom-anchored, so anything that
          does not fit goes off the TOP where there is nothing to scroll back up with. Unlike its two
          siblings (BackupNudge, ApproveNeedSheet) it fits UPRIGHT at every width measured.
          ⚠ THIS COMMENT USED TO SAY THE CAP WAS INERT — "removing it changes nothing on screen right now".
          THAT WAS WRONG, and wrong because the test measured a kinder screen than the phone has. It used
          730x360 for landscape; the Oppo (CPH2477) actually reports 730x328, the navigation bar taking the
          rest. Re-measured at 328 on 2026-09-16: remove this cap and the panel lands at y = -5, so "Messages
          here are limited" is clipped off the TOP, where a bottom-anchored sheet has nothing to scroll back
          up with. The cap is load-bearing on any phone held sideways, and there is a named test for it
          (scripts/the-hand-rolled-sheets-can-be-answered.test.mjs). */}
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Why is this restricted?" style={{ width: '100%', maxWidth: 460, maxHeight: '88%', overflowY: 'auto', background: 'var(--surface)', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: '20px 18px 26px', fontFamily: 'var(--font-ui)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <Icon name="lock" size={20} color="var(--clay)" />
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 19 }}>{minor ? 'Your account is set up for a young person' : 'Messages here are limited'}</div>
        </div>
        {minor ? (
          <React.Fragment>
            <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.55, margin: '0 0 10px' }}>
              Nothing is broken. Your church has set this account up as a young person’s account, so private
              messages are limited to the adults your church has checked{cleared ? ' — ' + cleared + (cleared === 1 ? ' person' : ' people') + ' so far' : ''}, and to your parent or guardian.
            </p>
            {/* DO NOT SEND A CHILD TO A SET THAT IS EMPTY. When the church has cleared nobody, `cleared` is 0
                and this told a young person to "message anyone marked as a leader ... ask one of them" —
                an instruction with nobody behind it. A church may have cleared no one yet, or may never
                clear anyone; DOMAIN.md is explicit that the absence is a real configuration, not a fault.
                Say what is true in each case and nothing more. Audit 2026-09-02 #24. */}
            <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.55, margin: '0 0 4px' }}>
              {cleared
                ? 'You can still read, join your groups, and message anyone marked as a leader. If you need to reach someone else, ask one of them and they can help.'
                : 'You can still read and join your groups. Your church hasn’t set up any checked adults to message yet — if you need to reach someone, speak to them in person.'}
            </p>
          </React.Fragment>
        ) : (
          <React.Fragment>
            <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.55, margin: '0 0 10px' }}>
              Your church limits private messages with some people for safeguarding. Anything you send here
              will not be delivered, so please don’t rely on it.
            </p>
            <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.55, margin: '0 0 4px' }}>
              A steward can tell you the right way to get in touch — and if you work with young people, they
              can check whether your clearance is recorded.
            </p>
          </React.Fragment>
        )}
        <button onClick={onClose} style={{ marginTop: 18, width: '100%', padding: 13, borderRadius: 14, border: 'none', background: 'var(--clay)', color: '#fff', fontWeight: 800, fontSize: 16, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>Got it</button>
      </div>
    </div>
  );
}

Object.assign(window, { ChatScreen, ChatRoom, VerseShareSheet, DMThread, DMInbox, PeopleScreen });
