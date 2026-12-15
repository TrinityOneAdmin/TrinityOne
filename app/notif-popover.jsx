// notif-popover.jsx - the notification LIST pieces, shared by the full-screen Notifications page (app/screens-extras.jsx, NotificationsScreen) and the
// desktop dropdown (NotifPopover, below the lifted pieces). A classic script like header-more.jsx; loaded before screens-today.jsx and screens-extras.jsx.
//
// THE TOP LEVEL OF THIS FILE MUST STAY INERT. scripts/render-jsx-screen.mjs prepends it into every test that loads a screen mentioning one of its
// names (screens-today.jsx mentions NotifPopover, so that is every loader of Today). So: only function declarations and the constants that moved here
// WITH their functions, no React call, no `window` access except the guarded assignment on the last line. A duplicate top-level const/let in
// another app script is a SyntaxError in the transpiled build and takes out that whole script, so the moved names (relTimeNotif, NOTIF_ICON,
// NOTIF_ACCENT, NOTIF_DOW, NOTIF_MON, notifWhen, NotifRow) were MOVED out of screens-extras.jsx, never copied.
//
// Users of everything here: NotificationsScreen (screens-extras.jsx), NotifPopover (below, desktop only), and app.jsx's notification memo does NOT use
// these (it uses notifFeatureRows / notifServingItems, which stay in screens-extras.jsx).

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

// What the page last saw: the newest notification time the member has opened the list at (App's markNetSeen writes it).
function notifReadNetSeen() { try { return Number(localStorage.getItem('trinityone.net-seen') || 0); } catch (e) { return 0; } }

// ctx.notifications (App's memo: already filtered for minors and for the church's feature switches) as rows. `netSeen` decides unread.
function notifItemsOf(ctx, netSeen) {
  return (ctx.notifications || []).map(n => ({ ...n, time: relTimeNotif(n.ts), when: notifWhen(n), unread: (n.ts || 0) > netSeen, accent: NOTIF_ACCENT[n.kind] || 'var(--clay)' }));
}

// A tap on a row. Returns 'closed' after calling `close()` and the ctx action for a row that goes somewhere, or 'detail' (and does nothing) for a row
// with nowhere to go (a network announcement): the caller then shows the full message.
function notifOpenRow(n, ctx, close) {
  if (n.sermon && ctx.playSermon) { close(); ctx.playSermon(n.sermon); return 'closed'; }
  if (n.devo) { close(); ctx.openChurchDevo(n.devo); return 'closed'; }
  if (n.go === 'plans') { close(); ctx.openPlans && ctx.openPlans(); return 'closed'; }
  if (n.go === 'event' && n.event) { close(); ctx.openEvent ? ctx.openEvent(n.event) : (ctx.openServing && ctx.openServing()); return 'closed'; }
  if (n.go === 'serving') { close(); ctx.openServing && ctx.openServing(); return 'closed'; }
  if (n.groupObj && ctx.openGroup) { close(); ctx.openGroup(n.groupObj); return 'closed'; }   // broadcast: open its chat
  if (n.go === 'chat') { close(); ctx.go('chat'); return 'closed'; }
  return 'detail';
}

// The full message of one announcement: its icon, who and when, a back/close button (onBack), and the text.
function NotifDetailBody({ detail, onBack }) {
  return (
    <React.Fragment>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 12 }}>
          <div style={{ width: 42, height: 42, borderRadius: 13, flexShrink: 0, background: `color-mix(in oklab, ${safeCssColor(detail.accent)} 16%, var(--surface))`, color: safeCssColor(detail.accent), display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name={NOTIF_ICON[detail.kind] || 'bell'} size={21} /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>{detail.group}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{detail.kind === 'network' ? 'Network announcement' : 'Announcement'} · {relTimeNotif(detail.ts)}</div>
          </div>
          <button onClick={() => onBack()} style={{ border: 'none', background: 'var(--surface-2)', borderRadius: 999, width: 32, height: 32, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)' }}><Icon name="x" size={17} /></button>
        </div>
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 17, lineHeight: 1.6, color: 'var(--ink)', margin: 0, textWrap: 'pretty', whiteSpace: 'pre-wrap' }}>{detail.text}</p>
    </React.Fragment>
  );
}

// The empty state, then NEW and EARLIER, as direct children of whatever scroll box the caller gives it.
function NotifSections({ items, onRow }) {
  const newItems = items.filter(n => n.unread);
  const earlierItems = items.filter(n => !n.unread);
  return (
    <React.Fragment>
    {!items.length ? (
      <div style={{ textAlign: 'center', padding: '60px 24px', color: 'var(--ink-3)' }}>
        <div style={{ width: 56, height: 56, borderRadius: 16, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><Icon name="bell" size={26} color="var(--ink-3)" /></div>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, color: 'var(--ink-2)' }}>You’re all caught up</div>
        <p style={{ fontSize: 14, lineHeight: 1.5, maxWidth: 250, margin: '6px auto 0' }}>When your church shares a devotional, plan, event, or announcement, it’ll show up here.</p>
      </div>
    ) : null}
    {newItems.length ? <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 10 }}>NEW</div> : null}
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginBottom: 22 }}>
      {newItems.map(n => <NotifRow key={n.id} n={n} ic={NOTIF_ICON[n.kind] || 'bell'} onClick={() => onRow(n)} />)}
    </div>
    {earlierItems.length ? <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 10 }}>EARLIER</div> : null}
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
      {earlierItems.map(n => <NotifRow key={n.id} n={n} ic={NOTIF_ICON[n.kind] || 'bell'} onClick={() => onRow(n)} />)}
    </div>
    </React.Fragment>
  );
}

// THE DESKTOP BELL DROPDOWN. Rendered by TodayScreen ONLY while open on a computer (`ctx.desktop`); a phone never mounts it. It is a non-modal
// dialog hung under the bell (the parent's position:relative wrapper), not a page: no route, no Overlay.
//   · READS ONLY ctx.notifications (App's memo: already filtered for minors and for the church's feature switches; network posts are relay-gated).
//     No other source and no extra filtering here.
//   · UNREAD: opening calls ctx.markNetSeen() (clears the bell's dot) exactly as the full-screen page does, but the NEW/EARLIER split uses the
//     `netSeen` as it was WHEN THIS OPENED (a snapshot), so the member still sees what was new. "Mark all read" advances the snapshot.
//   · A row that goes somewhere closes the dropdown and calls the same ctx function (notifOpenRow); a network announcement opens INLINE here, with a
//     Back button that takes focus; Escape in that view goes back to the list first, a second Escape closes.
//   · CLOSES: Escape/Back (useBackLayer, the app's one back stack - no keydown listener of its own), a press outside (TrinityReplyKit.tapOffHandler on
//     [data-notif-pop], which the bell also carries so a bell press toggles), focus moving out, the X, or a row that navigates.
//   · HEIGHT is measured: from the parent wrapper's bottom to the bottom of the screen's scroll box, max(96, min(560, room)); the body scrolls inside it.
function NotifPopover({ ctx, onClose, onDismiss }) {
  const dismiss = onDismiss || onClose;   // Escape and the X (the parent hands focus back to the bell); `onClose` is every other way out
  const [seen, setSeen] = React.useState(() => notifReadNetSeen());   // the snapshot taken at open
  const [detail, setDetail] = React.useState(null);
  const [maxH, setMaxH] = React.useState(560);
  const root = React.useRef(null);
  const rowFocus = React.useRef(null);     // the row that opened the detail, to hand focus back
  const useLE = React.useLayoutEffect || React.useEffect;
  const items = notifItemsOf(ctx, seen);
  const focusEl = (el) => { try { if (el && el.focus) el.focus({ preventScroll: true }); } catch (e) {} };

  // mark seen on open, like the page
  React.useEffect(() => { if (ctx.markNetSeen) ctx.markNetSeen(); }, []);
  // focus: the first row (else the box itself) on open
  useLE(() => {
    const r = root.current; if (!r || !r.querySelector) return;
    focusEl(r.querySelector('[data-notif-body] button') || r);
  }, []);
  // the detail view: focus its Back button; back to the list: focus the row that opened it
  useLE(() => {
    const r = root.current; if (!r || !r.querySelector) return;
    if (detail) focusEl(r.querySelector('[data-notif-back]'));
    else if (rowFocus.current) { const el = rowFocus.current; rowFocus.current = null; if (el.isConnected !== false) focusEl(el); }
  }, [detail]);
  // measured height
  React.useEffect(() => {
    const measure = () => {
      try {
        const r = root.current, anchor = r && r.parentElement, sc = anchor && anchor.closest && anchor.closest('.no-scrollbar');
        if (!anchor || !sc) return;
        const room = sc.getBoundingClientRect().bottom - anchor.getBoundingClientRect().bottom - 12;
        setMaxH(Math.max(96, Math.min(560, Math.floor(room))));
      } catch (e) {}
    };
    measure();
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', measure);
    return () => { if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('resize', measure); };
  }, []);
  // a press outside closes it, and so does focus moving outside (Tab or Shift+Tab out of it, or out of the bell it hangs from). The bell carries
  // data-notif-pop too, so a press or focus on the bell is "inside". Both are on `document` because the bell is a SIBLING of this box, so a
  // blur handler on the box never sees focus leaving through the bell.
  React.useEffect(() => {
    if (typeof document === 'undefined' || typeof TrinityReplyKit === 'undefined') return undefined;
    const off = TrinityReplyKit.tapOffHandler('[data-notif-pop]', onClose);
    const offFocus = (e) => { const t = e && e.target; if (t && typeof t.closest === 'function' && t.closest('[data-notif-pop]')) return; onClose(); };
    document.addEventListener('pointerdown', off, true);
    document.addEventListener('focusin', offFocus, true);
    return () => { document.removeEventListener('pointerdown', off, true); document.removeEventListener('focusin', offFocus, true); };
  }, []);
  // Escape and Back: the detail goes back to the list first, then it closes
  const backHandler = React.useCallback(() => { if (detail) setDetail(null); else dismiss(); }, [detail]);
  useBackLayer(true, backHandler);

  const onRow = (n) => {
    try { rowFocus.current = (typeof document !== 'undefined' && document.activeElement) || null; } catch (e) {}
    if (notifOpenRow(n, ctx, onClose) === 'detail') setDetail(n);
  };
  const markAll = () => { if (ctx.markNetSeen) ctx.markNetSeen(); ctx.toast('All caught up'); setSeen(Number.MAX_SAFE_INTEGER); };
  const hdrBtn = { border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)' };
  return (
    <div ref={root} id="notif-pop" role="dialog" aria-labelledby="notif-pop-title" data-notif-pop="panel" tabIndex={-1} style={{
      position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 41, width: 'min(380px, calc(100vw - 48px))', maxHeight: maxH,
      display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--surface)', border: '1px solid var(--line)',
      borderRadius: 18, boxShadow: 'var(--shadow-lg)', outline: 'none', textAlign: 'left' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 12px 10px 16px', borderBottom: '1px solid var(--line-2)', flexShrink: 0 }}>
        <h2 id="notif-pop-title" style={{ margin: 0, flex: 1, fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700, letterSpacing: '-.2px' }}>Notifications</h2>
        {!detail && items.length ? <button onClick={markAll} style={{ ...hdrBtn, color: 'var(--clay)', fontWeight: 700, fontSize: 13.5, padding: '6px 4px' }}>Mark all read</button> : null}
        <button onClick={dismiss} aria-label="Close" style={{ ...hdrBtn, width: 32, height: 32, borderRadius: 999, background: 'var(--surface-2)', color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="x" size={17} /></button>
      </div>
      <div data-notif-body="" className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', padding: '12px 12px 14px' }}>
        {detail ? (
          <div>
            <button data-notif-back="" onClick={() => setDetail(null)} aria-label="Back" style={{ ...hdrBtn, display: 'flex', alignItems: 'center', gap: 4, color: 'var(--clay)', fontWeight: 700, fontSize: 13.5, padding: '2px 4px 10px' }}><Icon name="chevL" size={16} />Back</button>
            <NotifDetailBody detail={detail} onBack={() => setDetail(null)} />
          </div>
        ) : <NotifSections items={items} onRow={onRow} />}
      </div>
    </div>
  );
}

if (typeof window !== 'undefined') { Object.assign(window, { NotifPopover, relTimeNotif, NOTIF_ICON, NOTIF_ACCENT, notifWhen, NotifRow, notifReadNetSeen, notifItemsOf, notifOpenRow, NotifDetailBody, NotifSections }); }
