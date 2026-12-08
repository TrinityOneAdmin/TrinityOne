// screens-extras.jsx — Listen (audio) page + Notifications page. Both full-screen overlays.
const { useState: useX } = React;

// ── Notifications (note 8) ──
function relTimeNotif(ts) {
  if (!ts) return '';
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
}

const NOTIF_ICON = { message: 'chat', prayer: 'pray', giving: 'bolt', amen: 'heart', notice: 'bell', plan: 'plans', network: 'globe', devotional: 'read', event: 'calendar', sermon: 'play', serving: 'hand' };
const NOTIF_ACCENT = { network: 'var(--clay)', notice: 'var(--clay)', devotional: 'var(--sage)', plan: 'var(--gold)', event: 'var(--clay)', serving: 'var(--sage)' };

// WHEN IS IT, NOT ONLY WHEN DID IT ARRIVE. Sim round 2026-10-02 #49: four notifications reading "New event ·
// ZZ Prayer breakfast" with nothing to tell them apart - a monthly event publishes one event per date, and the
// row said only how long ago it was published ("2h"). The row now also says the day (and time) the thing is on.
// A REPEATING meeting (`recur`) is one event whose `date` is only the day the series started, so it says
// nothing rather than a date that is wrong for every week after the first.
const NOTIF_DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NOTIF_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function notifWhen(n) {
  const o = (n && (n.event || n.req)) || null;
  if (!o || o.recur || !/^\d{4}-\d{2}-\d{2}$/.test(String(o.date || ''))) return '';
  const d = new Date(o.date + 'T00:00:00');
  if (isNaN(d)) return '';
  return NOTIF_DOW[d.getDay()] + ' ' + d.getDate() + ' ' + NOTIF_MON[d.getMonth()] + (/^\d{1,2}:\d{2}$/.test(String(o.time || '')) ? ' · ' + o.time : '');
}
// "You've been put on the rota" - the member's own serving requests, as notifications. Until now a member was
// asked to serve and the bell stayed silent (sim #49). Only requests this phone can read and that are still
// ahead of today; the request already carries role, team, date and the time it was sent.
// `churchName` is a string (one church) OR a resolver cp -> name: the serving feed spans EVERY followed church,
// so each row must name the church that SENT it (r.church, hex), never the active church.
function notifServingItems(reqs, todayIso, churchName) {
  const out = [];
  (reqs || []).forEach(r => {
    if (!r || r._locked || r._unreadable || !r.id || !r.ts || !r.date || String(r.date) < todayIso) return;
    const group = typeof churchName === 'function' ? churchName(r.church) : churchName;
    if (r.cancelled) { out.push({ id: 'req:' + r.id, kind: 'serving', group, text: 'No longer needed' + (r.role ? ' · ' + r.role : '') + (r.teamName ? ' · ' + r.teamName : ''), ts: r.ts, go: 'serving', req: r }); return; }
    out.push({ id: 'req:' + r.id, kind: 'serving', group, text: 'Asked you to serve' + (r.role ? ' · ' + r.role : '') + (r.teamName ? ' · ' + r.teamName : ''), ts: r.ts, go: 'serving', req: r });
  });
  return out;
}
// PER-CHURCH FEATURE VISIBILITY in the notifications bell. The church's reading plans, devotionals, sermon
// and events are pushed into the member feed; when the steward hides a feature in the console those rows must
// NOT appear here (the event row even carries an openEvent deep link). Lifted out of App()'s notifications
// memo — which cannot be rendered in isolation (see a-notification-says-when-and-the-rota-is-one.test.mjs) —
// so a point-of-use test can RUN it (CLAUDE.md rules 1 & 3). Default ON: `calOn`/`resOn` are `!== false`.
//   · calendar → "New event" rows   · resources → devotional, reading-plan AND sermon rows (owner 2026-10-27)
function notifFeatureRows({ churchDevos = [], pinnedSermon = null, churchPlans = [], churchEvents = [], churchName = '', eventVisible = () => true, calOn = true, resOn = true }) {
  const out = [];
  if (resOn) churchDevos.forEach(d => out.push({ id: 'devo:' + d.id, kind: 'devotional', group: churchName, text: 'Shared a devotional · ' + (d.title || ''), ts: d.ts, devo: d }));
  if (resOn && pinnedSermon && pinnedSermon.sha256 && pinnedSermon.notify !== false) out.push({ id: 'sermon:' + pinnedSermon.id, kind: 'sermon', group: churchName, text: 'New sermon · ' + (pinnedSermon.title || ''), ts: pinnedSermon.ts || pinnedSermon.at, sermon: pinnedSermon });
  if (resOn) churchPlans.forEach(p => out.push({ id: 'plan:' + p.id, kind: 'plan', group: churchName, text: 'Shared a reading plan · ' + (p.title || ''), ts: p.ts, go: 'plans' }));
  if (calOn) churchEvents.filter(eventVisible).forEach(e => out.push({ id: 'evt:' + e.id, kind: 'event', group: churchName, text: 'New event · ' + (e.title || ''), ts: e.ts, go: 'event', event: e }));
  return out;
}

function NotificationsScreen({ open, onClose, ctx }) {
  const [detail, setDetail] = useX(null);   // a notification opened for its full text
  const netSeen = (() => { try { return Number(localStorage.getItem('trinityone.net-seen') || 0); } catch { return 0; } })();
  const items = (ctx.notifications || []).map(n => ({ ...n, time: relTimeNotif(n.ts), when: notifWhen(n), unread: (n.ts || 0) > netSeen, accent: NOTIF_ACCENT[n.kind] || 'var(--clay)' }));
  // mark seen when this screen opens
  React.useEffect(() => { if (open && ctx.markNetSeen) ctx.markNetSeen(); }, [open]);
  const onRowClick = (n) => {
    if (n.sermon && ctx.playSermon) { onClose(); ctx.playSermon(n.sermon); return; }
    if (n.devo) { onClose(); ctx.openChurchDevo(n.devo); return; }
    if (n.go === 'plans') { onClose(); ctx.openPlans && ctx.openPlans(); return; }
    if (n.go === 'event' && n.event) { onClose(); ctx.openEvent ? ctx.openEvent(n.event) : (ctx.openServing && ctx.openServing()); return; }
    if (n.go === 'serving') { onClose(); ctx.openServing && ctx.openServing(); return; }
    if (n.groupObj && ctx.openGroup) { onClose(); ctx.openGroup(n.groupObj); return; }   // broadcast: open its chat
    if (n.go === 'chat') { onClose(); ctx.go('chat'); return; }
    setDetail(n);   // network announcement: show the full message
  };
  const newItems = items.filter(n => n.unread);
  const earlierItems = items.filter(n => !n.unread);
  return (
    <Overlay open={open} onClose={onClose}>
      {detail ? (
        <div onClick={() => setDetail(null)} style={{ position: 'absolute', inset: 0, zIndex: 60, background: 'rgba(20,15,10,.5)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'flex-end' }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxHeight: '80%', overflowY: 'auto', background: 'var(--surface)', borderRadius: '22px 22px 0 0', border: '1px solid var(--line)', borderBottom: 'none', boxShadow: 'var(--shadow-lg)', padding: '20px 20px 30px', animation: 'trinityRise .24s cubic-bezier(.2,.8,.3,1) both' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 12 }}>
              <div style={{ width: 42, height: 42, borderRadius: 13, flexShrink: 0, background: `color-mix(in oklab, ${safeCssColor(detail.accent)} 16%, var(--surface))`, color: safeCssColor(detail.accent), display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name={NOTIF_ICON[detail.kind] || 'bell'} size={21} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>{detail.group}</div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{detail.kind === 'network' ? 'Network announcement' : 'Announcement'} · {relTimeNotif(detail.ts)}</div>
              </div>
              <button onClick={() => setDetail(null)} style={{ border: 'none', background: 'var(--surface-2)', borderRadius: 999, width: 32, height: 32, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)' }}><Icon name="x" size={17} /></button>
            </div>
            <p style={{ fontFamily: 'var(--font-read)', fontSize: 17, lineHeight: 1.6, color: 'var(--ink)', margin: 0, textWrap: 'pretty', whiteSpace: 'pre-wrap' }}>{detail.text}</p>
          </div>
        </div>
      ) : null}
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0, borderBottom: '1px solid var(--line-2)',
        background: 'color-mix(in oklab, var(--paper) 92%, transparent)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px 12px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <div style={{ flex: 1 }}>
            <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, letterSpacing: '-.4px' }}>Notifications</h1>
          </div>
          {items.length ? <button onClick={() => { if (ctx.markNetSeen) ctx.markNetSeen(); ctx.toast('All caught up'); }} style={{ border: 'none', background: 'none', color: 'var(--clay)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Mark all read</button> : null}
        </div>
      </div>

      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '14px 16px 30px' }}>
        {!items.length ? (
          <div style={{ textAlign: 'center', padding: '60px 24px', color: 'var(--ink-3)' }}>
            <div style={{ width: 56, height: 56, borderRadius: 16, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><Icon name="bell" size={26} color="var(--ink-3)" /></div>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, color: 'var(--ink-2)' }}>You’re all caught up</div>
            <p style={{ fontSize: 14, lineHeight: 1.5, maxWidth: 250, margin: '6px auto 0' }}>When your church shares a devotional, plan, event, or announcement, it’ll show up here.</p>
          </div>
        ) : null}
        {newItems.length ? <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 10 }}>NEW</div> : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginBottom: 22 }}>
          {newItems.map(n => <NotifRow key={n.id} n={n} ic={NOTIF_ICON[n.kind] || 'bell'} onClick={() => onRowClick(n)} />)}
        </div>
        {earlierItems.length ? <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 10 }}>EARLIER</div> : null}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          {earlierItems.map(n => <NotifRow key={n.id} n={n} ic={NOTIF_ICON[n.kind] || 'bell'} onClick={() => onRowClick(n)} />)}
        </div>
      </div>
    </Overlay>
  );
}

function NotifRow({ n, ic, onClick }) {
  return (
    <button onClick={onClick} style={{
      display: 'flex', alignItems: 'flex-start', gap: 12, padding: '13px 14px', textAlign: 'left', width: '100%',
      borderRadius: 18, cursor: 'pointer', fontFamily: 'var(--font-ui)',
      background: n.unread ? 'var(--clay-soft)' : 'var(--surface)',
      border: n.unread ? '1px solid color-mix(in oklab, var(--clay) 22%, transparent)' : '1px solid var(--line)',
      boxShadow: n.unread ? 'none' : 'var(--shadow)',
    }}>
      <div style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: `color-mix(in oklab, ${safeCssColor(n.accent)} 16%, var(--surface))`, color: safeCssColor(n.accent) }}>
        <Icon name={ic} size={20} stroke={2} fill={n.kind === 'amen'} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>{n.group}</span>
          <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 600, flexShrink: 0 }}>{n.time}</span>
        </div>
        <p style={{ margin: '3px 0 0', fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.4, textWrap: 'pretty', overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
          <b style={{ color: 'var(--ink)', fontWeight: 700 }}>{n.who}</b> {n.text}
        </p>
        {n.when ? <div style={{ marginTop: 3, fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 600 }}>{n.when}</div> : null}
      </div>
      {n.unread ? <div style={{ width: 8, height: 8, borderRadius: 999, background: 'var(--clay)', flexShrink: 0, marginTop: 6 }} /> : null}
    </button>
  );
}

// ── Listen / audio: streams the church's podcast feed (set in the steward console) ──
const lsnClock = (s) => { s = Math.floor(s || 0); const m = Math.floor(s / 60); return m + ':' + String(s % 60).padStart(2, '0'); };
const lsnPubDate = (s) => { try { const d = new Date(s); if (isNaN(d)) return ''; return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch { return ''; } };

function ListenScreen({ open, onClose, ctx }) {
  const audioFeed = (ctx.church && ctx.church.audioFeed) || '';
  const [data, setData] = useX(null);     // { channel, episodes }
  const [loading, setLoading] = useX(false);
  const audio = useTrinityAudio();         // persistent player state — survives closing this screen
  const FS = window.Fellowship;
  const [sermons, setSermons] = useX([]);   // Tier 2: self-hosted sermons (church-signed, member-gated blobs)
  const [loadingId, setLoadingId] = useX(null);
  const churchNpub = ctx.church && ctx.church.npub;

  React.useEffect(() => {
    if (!open || !audioFeed) { if (!audioFeed) setData({ episodes: [] }); return; }
    const base = FS && FS.gatewayBase && FS.gatewayBase();
    if (!base) { setData({ episodes: [], error: 'offline' }); return; }
    setLoading(true);
    fetch(base + '/audiofeed?url=' + encodeURIComponent(audioFeed))
      .then(r => r.json()).then(d => setData(d || { episodes: [] }))
      .catch(() => setData({ episodes: [], error: 'unreachable' }))   // U6: record WHY — an empty list and a failed fetch are not the same thing
      .then(() => setLoading(false));
  }, [open, audioFeed]);
  React.useEffect(() => {
    if (!open || !churchNpub || !FS || !FS.subscribeSermons) { setSermons([]); return; }
    return FS.subscribeSermons(churchNpub, setSermons);
  }, [open, churchNpub]);

  const chName = (data && data.channel && data.channel.name) || 'Sermons';
  // self-hosted sermons render as episodes too, but have no direct url — the blob is fetched (gated) on play.
  // `contentTs`, NOT `ts` — the date the sermon document carries, not the time of the last event that
  // carried it. `ts` is the store's ordering key and holds the EVENT's `created_at`, so retitling a
  // sermon re-dated it here (measured 2026-09-25), printed straight beside the real pubDates of the
  // church's podcast episodes. It feeds all three places `published` is read in this screen: the
  // episode row, the now-playing header and `trackOf`'s mini-player subtitle.
  const sermonEps = sermons.filter(s => !String(s.mime || '').startsWith('video')).map(s => ({ id: s.id, title: s.title, desc: s.desc, published: s.contentTs ? new Date(s.contentTs * 1000).toISOString() : '', _sermon: true, sha256: s.sha256, hosts: (s.hosts && s.hosts.length) ? s.hosts : (s.host ? [s.host] : []), mime: s.mime, enc: s.enc, size: s.size }));
  const episodes = [...sermonEps, ...((data && data.episodes) || [])];
  const trackOf = (ep) => ({ id: ep.id, title: ep.title, subtitle: [lsnPubDate(ep.published), chName].filter(Boolean).join(' · '), src: ep.audio, image: ep.image, album: chName, duration: ep.duration || '' });
  const curId = audio.track && audio.track.id;
  const cur = episodes.find(e => e.id === curId) || null;
  const playing = audio.playing;
  const playEp = async (ep) => {
    if (ep._sermon) {   // Tier 2: fetch the member-gated blob (NIP-98), verify its sha256, then play it
      if (!ep.hosts || !ep.hosts.length || !ep.sha256) { ctx.toast('This sermon is unavailable'); return; }
      setLoadingId(ep.id);
      try {
        const dec = ep.enc && FS.mediaDecryptor ? await FS.mediaDecryptor(churchNpub) : null;   // Tier 2: church media key
        if (ep.enc && !dec) { ctx.toast('This recording is for members — your app hasn’t received the unlock key yet. It’s sent automatically once your steward is online; try again shortly.'); setLoadingId(null); return; }
        const src = await FS.fetchSermon({ sha256: ep.sha256, hosts: ep.hosts, mime: ep.mime, enc: ep.enc }, { mime: ep.mime || 'audio/mpeg', decrypt: dec });
        // queue = the sermons in the order this list shows them, so Next goes to the next sermon
        const mine = { id: ep.id, title: ep.title, subtitle: chName, src, image: ep.image, album: chName };
        const sermonQueue = sermonEps.map(x => x.id === ep.id ? mine : window.sermonAudioTrack(x, { subtitle: chName, churchNpub, toast: ctx.toast }));
        window.TrinityAudio.play(mine, sermonQueue);
      } catch (e) { ctx.toast('Couldn’t load: ' + (e.message || 'error')); }
      setLoadingId(null); return;
    }
    if (!ep.audio) { ctx.toast('That episode has no audio'); return; }
    window.TrinityAudio.play(trackOf(ep), episodes.filter(x => !x._sermon).map(trackOf));
  };
  const toggle = () => window.TrinityAudio.toggle();

  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px 12px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, letterSpacing: '-.4px' }}>Listen</h1>
            {data && data.channel && data.channel.name ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{data.channel.name}</div> : null}
          </div>
        </div>
      </div>

      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '10px 16px 30px' }}>
        {loading && !episodes.length ? (
          <div style={{ textAlign: 'center', padding: '60px 24px', color: 'var(--ink-3)' }}><div style={{ width: 26, height: 26, margin: '0 auto', borderRadius: 999, border: '2.5px solid var(--line)', borderTopColor: 'var(--clay)', animation: 'trinitySpin .8s linear infinite' }} /><p style={{ marginTop: 14, fontSize: 14 }}>Loading episodes…</p></div>
        ) : null}
        {!loading && !episodes.length ? (
          <div style={{ textAlign: 'center', padding: '60px 24px', color: 'var(--ink-3)' }}>
            <div style={{ width: 56, height: 56, borderRadius: 16, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><Icon name="headphones" size={26} color="var(--ink-3)" /></div>
            {/* AUDIT-2026-07-31 U6. This said "Nothing to listen to yet" and blamed the church — "Your church
                hasn't added an audio feed yet" — while `data.error` was already set to 'offline' and never
                read. A member with no signal was told their church had not done something. Relay-down and
                genuinely-empty rendered identically, which is the silent-emptiness class this codebase keeps
                producing: the app knows why, and says something untrue instead. */}
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, color: 'var(--ink-2)' }}>{(data && data.error) ? 'Can’t reach the audio just now' : 'Nothing to listen to yet'}</div>
            <p style={{ fontSize: 14, lineHeight: 1.5, maxWidth: 260, margin: '6px auto 0' }}>{(data && data.error) ? 'This is your connection, not your church — it will load when you are back online.' : (audioFeed ? 'Your church’s audio will appear here soon.' : 'Your church hasn’t added an audio feed yet.')}</p>
          </div>
        ) : null}

        {/* episode list */}
        {episodes.length ? (
          <React.Fragment>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 12 }}>EPISODES</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {episodes.map(ep => {
                const isCur = cur && cur.id === ep.id;
                return (
                  <button key={ep.id} onClick={() => (isCur ? toggle() : playEp(ep))} style={{
                    display: 'flex', alignItems: 'center', gap: 13, padding: 13, width: '100%', textAlign: 'left', cursor: 'pointer',
                    borderRadius: 18, background: isCur ? 'color-mix(in oklab, var(--clay) 8%, var(--surface))' : 'var(--surface)', border: '1px solid ' + (isCur ? 'color-mix(in oklab, var(--clay) 30%, var(--line))' : 'var(--line)'), boxShadow: 'var(--shadow)', fontFamily: 'var(--font-ui)' }}>
                    <div style={{ width: 46, height: 46, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: ep.image ? `center/cover url(${ep.image})` : 'color-mix(in oklab, var(--clay) 15%, var(--surface))', color: 'var(--clay)' }}>{!ep.image ? <Icon name={isCur && playing ? 'pause' : 'play'} size={20} color="var(--clay)" /> : null}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--ink)', lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{ep.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 3 }}>{[lsnPubDate(ep.published), ep.duration, ep._sermon ? 'Self-hosted · members only' : null].filter(Boolean).join(' · ')}</div>
                    </div>
                    {loadingId === ep.id
                      ? <div style={{ width: 18, height: 18, flexShrink: 0, borderRadius: 999, border: '2.5px solid var(--line)', borderTopColor: 'var(--clay)', animation: 'trinitySpin .8s linear infinite' }} />
                      : <Icon name={isCur && playing ? 'pause' : 'play'} size={18} color="var(--clay)" style={{ flexShrink: 0 }} />}
                  </button>
                );
              })}
            </div>
          </React.Fragment>
        ) : null}
        {/* room for the docked player: a box, not var() padding — see ScreenScroll in screens-today.jsx */}
        <div aria-hidden="true" data-player-room="" style={{ height: 'max(0px, calc(var(--trinity-listen-player-h, 0px) - 30px))' }} />
      </div>
      {/* THE player (owner 2026-10-11: one player, no controls on the page). This screen covers the tab-bar
          dock, so the same floating player docks at this screen's foot. Guarded: no audio script, no player. */}
      {window.MiniPlayer ? React.createElement(window.MiniPlayer, { ctx, bottom: 'max(12px, env(safe-area-inset-bottom))', heightVar: '--trinity-listen-player-h' }) : null}
    </Overlay>
  );
}


// ── Notification settings: which alerts the member wants (DMs, announcements, serving, reminders) ──
function NotifToggleRow({ icon, accent, label, sub, on, disabled, onFlip }) {
  return (
    <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 13, padding: '14px 16px', borderTop: '1px solid var(--line-2)', textAlign: 'left', opacity: disabled ? .45 : 1 }}>
            {/* TAPPING THE WORDS WORKS THE SWITCH. The toggle is 46x28 at the far right of a full-width row and
          the words naming it had no handler, so the obvious target did nothing. Four people across two
          rounds hit it, the vicar included, and Colin put it best: "you have to hit the little switch
          itself rather than the words, which Margaret will not work out" — Margaret being 79. */}
<div onClick={() => !disabled && onFlip()} style={{ cursor: disabled ? 'default' : 'pointer', width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `color-mix(in oklab, ${safeCssColor(accent, 'var(--ink-2)')} 14%, var(--surface-2))`, color: safeCssColor(accent, 'var(--ink-2)') }}>
        <Icon name={icon} size={19} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14.5 }}>{label}</div>
        {sub ? <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 1, lineHeight: 1.4 }}>{sub}</div> : null}
      </div>
      {/* The label is rendered in a sibling div, so the button itself has no text and no accessible name.
          One aria-label here names every switch this row renders. */}
      <button onClick={(e) => { e.stopPropagation(); if (!disabled) onFlip(); }} role="switch" aria-checked={on} aria-label={String(label || '') + (on ? ' (on)' : ' (off)')} disabled={disabled} style={{ flexShrink: 0, width: 46, height: 28, borderRadius: 999, border: 'none', cursor: disabled ? 'default' : 'pointer', padding: 3, background: on ? 'var(--sage)' : 'var(--line)', transition: 'background .15s' }}>
        <div style={{ width: 22, height: 22, borderRadius: 999, background: '#fff', boxShadow: 'var(--shadow)', transform: on ? 'translateX(18px)' : 'translateX(0)', transition: 'transform .15s' }} /></button>
    </div>
  );
}

// ── Message notifications while the app is closed (Direct Mode, Android). Default OFF. The preference is read by the
// background reader (plugins/trinity-directpush/js/bg-entry.js) from this same origin's localStorage. ──
const DP_OPTIN_KEY = 'trinityone.directpush.optin';
const dpOptInGet = () => { try { return localStorage.getItem(DP_OPTIN_KEY) === '1'; } catch (e) { return false; } };
const dpOptInSet = (on) => { try { localStorage.setItem(DP_OPTIN_KEY, on ? '1' : '0'); return true; } catch (e) { return false; } };
// Opting out removes the widget's "N new messages" count at once (the app side HAS the Capacitor bridge). An APK
// without the method, or the web build, has nothing to clear. Never throws.
function dpWidgetCountClear() {
  try {
    const W = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.TrinityWidget;
    if (W && W.clearMessageCount) Promise.resolve(W.clearMessageCount()).catch(() => {});
  } catch (e) {}
}
// iOS Keychain bg-copy: the plugin's default accessibility (WhenUnlocked) blocks reads while the screen is locked,
// so a BGAppRefreshTask that runs with the screen off gets nil. The bridge copies the mnemonic to a separate entry
// with AfterFirstUnlock accessibility. Android doesn't need this (EncryptedSharedPreferences is always readable).
// Callers (2): dpSetTier() 'ondevice' branch + dpBootNotifications() 'ondevice' boot branch. On Android/web the plugin is absent and these are no-ops. Never called
// by the 'push' tier — owner decision: Prompt alerts must not arm the lock-readable key path.
function dpBgKeyWrite() {
  try {
    const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.DirectPushBridge;
    if (P && P.writeBgKey) Promise.resolve(P.writeBgKey()).catch(() => {});
  } catch (e) {}
}
// Callers: dpSetTier() leaving-'ondevice' branch (1), widgetClearChurch in identity.src.js (1), widgetOffForNewAccount in identity.src.js (1).
function dpBgKeyClear() {
  try {
    const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.DirectPushBridge;
    if (P && P.deleteBgKey) Promise.resolve(P.deleteBgKey()).catch(() => {});
  } catch (e) {}
}
// What turning ON must do, given the key source. The reader can only read the key if there is no PIN, or the PIN's
// "stay open" record exists (the PIN encrypts the key otherwise). 'enable' = nothing more needed; 'offer-remember' = ask
// for the existing 30-day "stay open" (TrinityIdentity.rememberDevice); 'unlock-first' = PIN-locked right now, so
// "stay open" cannot be recorded (it reads the key from the unlocked session).
function dpOnPlan(hasPin, locked, canRemember, rememberedUntil) {
  if (!hasPin) return 'enable';
  if (rememberedUntil > 0) return 'enable';
  if (!canRemember) return 'enable';
  return locked ? 'unlock-first' : 'offer-remember';
}

// ── Three-way "while the app is closed" tier (iOS). 'push' = Prompt alerts (APNs, instant); 'ondevice' = today's
// BGAppRefresh/WorkManager polling (private, delayed); 'off' = nothing. See reference/SCOPE-notifications.md §8/§15. ──
// The legacy boolean trinityone.directpush.optin is DERIVED from the tier ('1' iff 'ondevice') so bg-entry.js (the
// background reader) and every existing opt-in test keep working unchanged — they read only that key.
const TIER_KEY = 'trinityone.notif.tier';
// The tier definitions. HONEST PER PLATFORM (owner, 2026-11-25): never offer a tier that does nothing on this phone.
//  - iOS has APNs push ('push'); its On-device BGAppRefresh native is NOT wired yet (deferred follow-up, §15), so iOS
//    does NOT list 'ondevice'. When that native lands, add DP_TIERS.ondevice to the iOS list.
//  - Android has the existing WorkManager polling ('ondevice'); push is out of scope there, so Android has no 'push'.
const DP_TIERS = {
  push: { key: 'push', icon: 'bell', accent: 'var(--sage)', label: 'Prompt alerts', sub: 'Get notified right away. A wake-up signal goes through Apple — never your messages.', toggleSub: 'A wake-up signal through Apple — never your messages' },
  ondevice: { key: 'ondevice', icon: 'clock', accent: 'var(--clay)', label: 'On-device only', sub: 'No outside services. This phone checks now and then, so alerts can be delayed.', toggleSub: 'This phone checks now and then, so alerts can be delayed' },
  off: { key: 'off', icon: 'x', accent: 'var(--ink-3)', label: 'Off', sub: 'Alerts for new messages arrive only when TrinityOne is open.' },
};
function dpPlatform() { try { const C = window.Capacitor; return (C && C.getPlatform && C.getPlatform()) || ''; } catch (e) { return ''; } }
function dpTierOptions() {
  const p = dpPlatform();
  if (p === 'ios') return [DP_TIERS.push, DP_TIERS.off];
  if (p === 'android') return [DP_TIERS.ondevice, DP_TIERS.off];
  return [DP_TIERS.off];
}
function dpTierGet() {
  let v = null;
  try { v = localStorage.getItem(TIER_KEY); } catch (e) { v = null; }
  if (v !== 'push' && v !== 'ondevice' && v !== 'off') {
    // MIGRATION: a member who opted into the old on/off "Message notifications" (optin='1') keeps it as 'ondevice'
    // on upgrade — never silently demoted. Absent + optin!='1' ⇒ 'off', the historical default.
    if (dpOptInGet()) {
      v = 'ondevice';
    } else {
      const p = dpPlatform();
      v = p === 'ios' ? 'push' : p === 'android' ? 'ondevice' : 'off';
    }
    dpTierSet(v);
  }
  // CLAMP to a tier this platform actually offers, so the picker's selection is always real: a legacy iOS 'ondevice'
  // (whose BGTask native was never wired) falls to the FIRST tier this platform offers (dpTierOptions()[0] — 'push' on iOS), and only to 'off' if none is offered, rather than showing a selected option that isn't listed.
  if (!dpTierOptions().some((o) => o.key === v)) v = dpTierOptions()[0]?.key || 'off';
  return v;
}
// Arms the ACTUAL selected tier at boot. dpSetTier() early-returns when next===prev, so a default that is already
// pre-selected (fresh Android = 'ondevice') would otherwise never be armed. Callers: the boot effect in app.jsx (1).
//  - 'ondevice': copy the key for the lock-readable background reader (idempotent; no-op where the plugin is absent).
//  - 'push': iOS CONSENT — show the OS permission prompt FIRST; register for APNs (and so publish a token) ONLY if
//    granted. The push tier NEVER touches dpBgKeyWrite. Returns a promise that never rejects.
async function dpBootNotifications() {
  try {
    const tier = dpTierGet();
    if (tier === 'ondevice') { dpBgKeyWrite(); return; }
    if (tier === 'push') {
      const N = window.TrinityNotif;
      let ok = false;
      try { ok = !!(N && N.ensurePerm && await N.ensurePerm()); } catch (e) { ok = false; }
      if (!ok) return;   // no grant => no APNs registration, no token published
      apnsEnsureForward(); apnsRegister();
    }
  } catch (e) {}
}
// Persist the tier AND keep the legacy optin in step ('1' only for the on-device polling tier, never for push).
function dpTierSet(tier) {
  try { localStorage.setItem(TIER_KEY, tier); } catch (e) {}
  dpOptInSet(tier === 'ondevice');
}
// iOS APNs bridge (native ApnsBridge plugin, wired via scripts/ios-fixup.sh). register() asks iOS for a device token;
// the token arrives asynchronously on the 'apnsToken' event. Absent on Android/web/sim-without-plugin ⇒ no-ops.
function apnsRegister() {
  try {
    const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ApnsBridge;
    if (P && P.register) return Promise.resolve(P.register()).catch(() => {});
  } catch (e) {}
  return Promise.resolve();
}
// Set up the token→relay forwarder ONCE (idempotent). When iOS hands us a token AND the member is on the push tier,
// publish the signed pushtoken doc (§15). Guarded so a token refresh that arrives while Settings is closed still
// forwards. App bootstrap may also call this; the guard makes a second call harmless.
let _apnsForwardWired = false;
function apnsEnsureForward() {
  if (_apnsForwardWired) return;
  let P; try { P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ApnsBridge; } catch (e) { P = null; }
  if (!P || !P.addListener) return;   // not native / plugin absent — nothing to wire, try again next time
  _apnsForwardWired = true;
  try {
    P.addListener('apnsToken', (ev) => {
      try {
        if (dpTierGet() !== 'push') return;   // only the push tier registers a token with the relay
        const F = window.Fellowship;
        if (F && F.publishPushToken) Promise.resolve(F.publishPushToken(ev && ev.token, ev && ev.env)).catch(() => {});
      } catch (e) {}
    });
  } catch (e) { _apnsForwardWired = false; }
}

function NotifSettingsScreen({ open, onClose, ctx }) {
  const N = window.TrinityNotif;
  const [prefs, setPrefs] = useX(() => (N ? N.get() : { enabled: true, dm: true, announce: true, serving: true, reminders: true }));
  const [perm, setPerm] = useX(() => (N ? N.permission() : 'default'));
  React.useEffect(() => { if (open && N) { setPrefs(N.get()); setPerm(N.permission()); } }, [open]);
  const native = !!(N && N.isNative && N.isNative());
  const denied = perm === 'denied';
  const apply = async (patch) => {
    if (!N) return; const next = await N.set(patch); setPrefs(next); setPerm(N.permission());
    // plans/planTime live in localStorage, which the app does not watch, so re-sync the plan nudge here (asks for permission only when a plan is started)
    if (('plans' in patch || 'planTime' in patch || 'enabled' in patch) && ctx && ctx.syncPlanReminders) { await ctx.syncPlanReminders(); setPerm(N.permission()); }
  };
  // turning the master switch on asks for OS permission first; if it's blocked, leave it off
  const flipMaster = async () => {
    if (prefs.enabled) { apply({ enabled: false }); return; }
    if (N && N.permission && N.permission() !== 'granted') {
      const ok = N.ensurePerm ? await N.ensurePerm() : false;
      setPerm(N.permission());
      if (!ok) { ctx.toast('Allow notifications in your device settings first'); return; }
    }
    apply({ enabled: true });
  };
  const Group = ({ children }) => (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, overflow: 'hidden', boxShadow: 'var(--shadow)', marginBottom: 14 }}>{children}</div>
  );
  const off = !prefs.enabled;
  // Message notifications while closed (Direct Mode). Shown on the phone app only; default OFF.
  const [tier, setTierState] = useX(dpTierGet);
  const [dpOffer, setDpOffer] = useX(false);   // the "stay open on this phone" prompt is showing (on-device tier + PIN)
  React.useEffect(() => { if (open) { setTierState(dpTierGet()); setDpOffer(false); apnsEnsureForward(); } }, [open]);
  // THE THREE-WAY CHOICE. Each tier arms ONLY its own machinery; switching away undoes exactly what the old tier armed.
  const dpSetTier = async (next) => {
    const prev = dpTierGet();
    if (next === prev) return;
    // Leaving a tier: undo exactly what it armed, and nothing the other tiers own.
    if (prev === 'ondevice') { dpBgKeyClear(); dpWidgetCountClear(); }   // drop the lock-readable key + the widget count
    if (prev === 'push') { try { const F = window.Fellowship; if (F && F.deletePushToken) await F.deletePushToken(); } catch (e) {} }   // tell the relay to forget this device's token
    dpTierSet(next); setTierState(next); setDpOffer(false);
    if (next === 'ondevice') {
      // Today's polling path, unchanged. A PIN-locked church needs the lock-readable key ("Stay open 30 days").
      const ID = window.TrinityIdentity || {};
      let until = 0; try { until = ID.rememberedUntil ? (await ID.rememberedUntil()) || 0 : 0; } catch (e) {}
      const plan = dpOnPlan(!!(ID.hasPin && ID.hasPin()), !!(ID.isLocked && ID.isLocked()), !!(ID.canRemember && ID.canRemember()), until);
      dpBgKeyWrite();   // copy the mnemonic to the iOS AfterFirstUnlock Keychain entry (no-op on Android/web)
      if (plan === 'offer-remember') setDpOffer(true);
      else if (plan === 'unlock-first') ctx.toast('Unlock with your PIN, then choose “Stay open” here so alerts can arrive');
    } else if (next === 'push') {
      // PUSH-ONLY (owner, 2026-11-25): this branch must NEVER arm the lock-readable key path — no dpBgKeyWrite, no
      // "Stay open 30 days". Ask for OS notification permission (a push with none shows nothing), then register for
      // APNs; the device token forwards to the relay via apnsEnsureForward()'s listener.
      apnsEnsureForward();
      if (N && N.permission && N.permission() !== 'granted') {
        const ok = N.ensurePerm ? await N.ensurePerm() : false;
        if (!ok) { ctx.toast('Allow notifications in your device settings first'); return; }   // no grant => no register/token
      }
      apnsRegister();
    }
    // 'off' needs nothing beyond the leaving-tier cleanup above.
  };
  const acceptStayOpen = async () => {
    const ID = window.TrinityIdentity || {};
    let ok = false; try { ok = !!(ID.rememberDevice && await ID.rememberDevice()); } catch (e) {}
    setDpOffer(false);
    ctx.toast(ok ? 'Done — this phone stays open for 30 days' : 'Couldn’t save “stay open” — alerts will wait until you unlock');
  };

  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px 12px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, letterSpacing: '-.4px' }}>Notifications</h1>
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '14px 18px 30px' }}>
        {denied ? (
          <div style={{ display: 'flex', gap: 11, padding: 14, borderRadius: 16, background: 'var(--clay-soft)', border: '1px solid color-mix(in oklab, var(--clay) 28%, transparent)', marginBottom: 16 }}>
            <Icon name="bell" size={20} color="var(--clay-ink)" style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5 }}>
              <b style={{ color: 'var(--ink)' }}>Notifications are blocked.</b> Turn them back on for TrinityOne in your {native ? 'phone' : 'browser'} settings, then flip the switch below.</div>
          </div>
        ) : null}

        <Group>
          <NotifToggleRow icon="bell" accent="var(--clay)" label="Allow notifications" sub={off ? 'All notifications are paused' : 'Get alerted when something needs you'} on={!off} onFlip={flipMaster} />
        </Group>

        {(!native && perm !== 'granted') ? (() => {
          const ios = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent || '');
          const standalone = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || (typeof navigator !== 'undefined' && navigator.standalone);
          const steps = (ios && !standalone)
            ? ['Tap the Share button in your browser bar.', 'Choose “Add to Home Screen”.', 'Open TrinityOne from the new home-screen icon.', 'Come back here and tap “Allow notifications”, then tap Allow when your phone asks.']
            : ['Tap “Allow notifications” above.', 'When your ' + (ios ? 'phone' : 'browser') + ' asks, tap Allow.', 'That’s it — alerts arrive even when the app is closed.'];
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 15, borderRadius: 16, background: 'color-mix(in oklab, var(--sage) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--sage) 26%, transparent)', marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontWeight: 700, fontSize: 13.5, color: 'var(--ink)' }}><Icon name="bell" size={16} color="var(--sage)" /> How to turn these on</div>
              {(ios && !standalone) ? <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>On iPhone/iPad, notifications work once TrinityOne is added to your Home Screen:</div> : null}
              <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {steps.map((s, i) => <li key={i} style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.45 }}>{s}</li>)}
              </ol>
            </div>
          );
        })() : null}

        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '4px 4px 9px' }}>WHAT TO ALERT ME ABOUT</div>
        <Group>
          <NotifToggleRow icon="chat" accent="var(--clay)" label="Direct messages" sub="When someone messages you" on={!!prefs.dm} disabled={off} onFlip={() => apply({ dm: !prefs.dm })} />
          <NotifToggleRow icon="bell" accent="var(--gold)" label="Church announcements" sub="Posts in your church’s announcement channel" on={!!prefs.announce} disabled={off} onFlip={() => apply({ announce: !prefs.announce })} />
          <NotifToggleRow icon="users" accent="var(--sage)" label="Serving requests" sub="When your church asks you to serve" on={!!prefs.serving} disabled={off} onFlip={() => apply({ serving: !prefs.serving })} />
          <NotifToggleRow icon="calendar" accent="var(--clay)" label="Serving reminders" sub="A nudge the evening before you serve" on={!!prefs.reminders} disabled={off} onFlip={() => apply({ reminders: !prefs.reminders })} />
          <NotifToggleRow icon="read" accent="var(--gold)" label="Reading plan reminders" sub="A daily nudge to keep up with a plan you’ve started" on={!!prefs.plans} disabled={off} onFlip={() => apply({ plans: !prefs.plans })} />
        </Group>
        {prefs.plans && !off ? (
          <div data-plan-time-presets="" style={{ display: 'flex', gap: 8, margin: '-6px 0 14px' }}>
            {[['Morning', '08:00'], ['Midday', '12:00'], ['Evening', '20:00']].map(([nm, t]) => (
              <button key={t} onClick={() => apply({ planTime: t })} style={{ flex: 1, padding: '10px 6px', borderRadius: 12, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13,
                border: (prefs.planTime || '08:00') === t ? '1.5px solid var(--gold)' : '1px solid var(--line)', background: (prefs.planTime || '08:00') === t ? 'color-mix(in oklab, var(--gold) 14%, var(--surface))' : 'var(--surface)', color: 'var(--ink)' }}>{nm}<div style={{ fontWeight: 500, fontSize: 11.5, color: 'var(--ink-3)' }}>{t.replace(/^0/, '')}</div></button>
            ))}
          </div>
        ) : null}

        {native ? (
          <React.Fragment>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '16px 4px 9px' }}>WHILE THE APP IS CLOSED</div>
            <Group>
              {(() => {
                // ONE SWITCH, because each platform has exactly one "on" tier (iOS: push, Android: ondevice) plus off.
                const onKey = (dpTierOptions()[0] || {}).key;
                if (!onKey || onKey === 'off') return null;
                const t = DP_TIERS[onKey];
                return (
                  <NotifToggleRow icon={t.icon} accent={t.accent} label="Alerts while closed" sub={t.toggleSub}
                    on={tier === onKey} disabled={off}
                    onFlip={() => dpSetTier(tier === onKey ? 'off' : onKey)} />
                );
              })()}
            </Group>
            {tier === 'ondevice' && dpOffer ? (
              <div style={{ padding: 14, borderRadius: 16, background: 'color-mix(in oklab, var(--gold) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 30%, transparent)', marginBottom: 14 }}>
                <div style={{ fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink-2)' }}>
                  Your PIN is locking your church, so alerts can’t arrive while the app is locked. To get them, let this phone <b>stay open for 30 days</b> without asking for your PIN.
                  <br /><span style={{ color: 'var(--ink-3)' }}>Anyone who can unlock this phone will be able to open your church.</span>
                </div>
                <div style={{ display: 'flex', gap: 9, marginTop: 11 }}>
                  <button onClick={() => { setDpOffer(false); ctx.toast('Alerts will only arrive while this phone is unlocked in TrinityOne'); }} style={{ flex: 1, padding: 11, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Not now</button>
                  <button onClick={acceptStayOpen} style={{ flex: 1, padding: 11, borderRadius: 12, border: 'none', background: 'var(--sage)', color: '#fff', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Stay open 30 days</button>
                </div>
              </div>
            ) : null}
          </React.Fragment>
        ) : null}

        <p style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.55, margin: '10px 6px 0' }}>
          {native
            ? 'Serving reminders show on this device even when the app is closed. For message alerts while the app is closed, turn on “Alerts while closed” (on iPhone, a wake-up signal through Apple — never your messages; on Android, this phone checks now and then). Announcement alerts arrive when the app is open.'
            : 'Notifications arrive even when TrinityOne is closed, as long as your device allows them. Direct messages never include the message text.'}
        </p>
        <button onClick={() => ctx.openHelp && ctx.openHelp('notifications')} style={{ marginTop: 16, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
          padding: '12px 0', borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5, boxShadow: 'var(--shadow)' }}>
          <Icon name="book" size={16} color="var(--ink-2)" /> How notifications work
        </button>
      </div>
    </Overlay>
  );
}

// ── Currency: pick the currency giving amounts are shown in (sats stay the real unit) ──
function CurrencyScreen({ open, onClose, ctx }) {
  const LN = window.TrinityLN;
  const [code, setCode] = useX(() => (LN ? LN.curCode() : 'USD'));
  React.useEffect(() => { if (open && LN) setCode(LN.curCode()); }, [open]);
  const currencies = (LN && LN.currencies && LN.currencies()) || [];
  const pick = (c) => { if (LN) LN.setCurrency(c); setCode(c); ctx.toast('Showing amounts in ' + c); };
  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px 12px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, letterSpacing: '-.4px' }}>Currency</h1>
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '14px 18px 30px' }}>
        <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.55, margin: '0 0 16px' }}>
          Choose the currency you’d like to see giving amounts in. TrinityOne never holds your money — when giving is switched on, it goes from your own wallet straight to your church. This only changes the label amounts are shown with.
        </p>
        <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, overflow: 'hidden', boxShadow: 'var(--shadow)' }}>
          {currencies.map((c, i) => {
            const on = c.code === code;
            return (
              <button key={c.code} onClick={() => pick(c.code)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 13, padding: '14px 16px', border: 'none', borderTop: i ? '1px solid var(--line-2)' : 'none', background: on ? 'var(--clay-soft)' : 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', color: 'var(--ink)' }}>
                <div style={{ width: 38, height: 38, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? 'color-mix(in oklab, var(--clay) 16%, var(--surface))' : 'var(--surface-2)', color: on ? 'var(--clay-ink)' : 'var(--ink-2)', fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 16 }}>{c.symbol}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14.5 }}>{c.label}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 1 }}>{c.code}</div>
                </div>
                {on ? <Icon name="check" size={18} stroke={3} color="var(--clay)" /> : null}
              </button>
            );
          })}
        </div>
        <p style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.5, margin: '14px 6px 0' }}>Conversion rates are approximate and for display only.</p>
      </div>
    </Overlay>
  );
}

// ── Search as a page (note 3 — moved off the tab bar) ──
function SearchOverlay({ open, onClose, ctx }) {
  return (
    <Overlay open={open} onClose={onClose}>
      {open ? <SearchScreen ctx={ctx} onBack={onClose} /> : null}
    </Overlay>
  );
}

Object.assign(window, { dpBootNotifications, NotificationsScreen, NotifSettingsScreen, CurrencyScreen, ListenScreen, SearchOverlay });
