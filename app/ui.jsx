// ui.jsx — TrinityOne shared UI primitives. Exports several to window.
// Alias the hooks (not bare useState/useEffect/useRef): as a classic script this file's top-level
// consts are shared globals, so land-grabbing the canonical names would collide with the idiomatic
// `const { useState } = React;` in any other .jsx and blank the APK. Every other .jsx aliases too.
const { useState: useU, useEffect: useUE, useRef: useUR } = React;

function cx(...a) { return a.filter(Boolean).join(' '); }

// THE CHURCH'S MAIN COLOUR (owner 2026-11-12). A church has two colours: ACCENT (buttons, links, highlights —
// unchanged) and MAIN, which paints the church's own surfaces: the header when there is no banner, the badge
// when there is no picture, and the verse-of-the-day / featured-sermon cards. It arrives on the UNTRUSTED
// relay-published kind-0 profile, so only a strict #RRGGBB is accepted (never url()/var()/expressions — the
// anti-beacon rule safeCssColor exists for); anything else is null and every surface keeps today's look.
function churchMainColor(church) {
  const v = church && church.mainColor;
  return (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) ? v : null;
}
// Dark or white text on a church colour — the same relative-luminance rule as app.jsx _readableOn.
function churchOnColor(hex) {
  try {
    const c = (String(hex).replace('#', '').slice(0, 6).match(/../g) || []).map(x => parseInt(x, 16) / 255)
      .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return L > 0.42 ? '#2A1B12' : '#fff';
  } catch (e) { return '#fff'; }
}
// A MAIN-colour card fill, deepening toward the bottom the way the clay cards do.
function churchMainGradient(hex, deg) {
  return `linear-gradient(${deg}deg, ${hex} 0%, color-mix(in oklab, ${hex} 62%, #16120c) 100%)`;
}
// THE CHURCH'S CARD COLOUR (owner 2026-11-19). A third colour that paints the devotional, reading plan
// and verse-prompt cards. Falls back to sage green when unset. Same strict #RRGGBB rule as mainColor.
function churchCardColor(church) {
  const v = church && church.cardColor;
  return (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) ? v : null;
}
function churchCardGradient(hex, deg) {
  return `linear-gradient(${deg}deg, ${hex} 0%, color-mix(in oklab, ${hex} 62%, #16120c) 100%)`;
}
window.churchMainColor = churchMainColor; window.churchOnColor = churchOnColor; window.churchMainGradient = churchMainGradient; window.churchCardColor = churchCardColor; window.churchCardGradient = churchCardGradient;

// Name-clash disambiguation: identity is the pubkey, names are free-text labels, so two members
// (or churches) can share a name. Build a labeller over a list that appends a discriminator ONLY to
// the colliding names — a verified @handle if there is one, else a short key tag — so the common
// case stays clean and duplicates are always tellable apart (also a quiet guard against copycats).
function makeNameDisambiguator(list, getName, getHandle, getKey) {
  const norm = (s) => String(s || '').trim().toLowerCase();
  const counts = {};
  (list || []).forEach((e) => { const n = norm(getName(e)); if (n) counts[n] = (counts[n] || 0) + 1; });
  const shortKey = (k) => { k = String(k || ''); return k.length > 14 ? k.slice(0, 10) + '…' + k.slice(-4) : k; };
  return (e) => {
    const name = getName(e) || '';
    if (!name || (counts[norm(name)] || 0) < 2) return name;       // unique here → show plain
    const h = getHandle ? getHandle(e) : '';
    const disc = h ? '@' + String(h).split('@')[0] : shortKey(getKey ? getKey(e) : '');
    return disc ? name + ' · ' + disc : name;
  };
}

// ── Warm status bar ──
function StatusBar() {
  return (
    <div style={{
      position: 'absolute', top: 0, left: 0, right: 0, zIndex: 30,
      height: 54, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '0 30px', paddingTop: 14, color: 'var(--ink)',
      fontFamily: 'var(--font-ui)', pointerEvents: 'none',
    }}>
      <span style={{ fontSize: 15, fontWeight: 700, letterSpacing: '.2px' }}>9:41</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <svg width="18" height="11" viewBox="0 0 18 11" fill="currentColor"><rect x="0" y="7" width="3" height="4" rx=".6"/><rect x="4.5" y="4.6" width="3" height="6.4" rx=".6"/><rect x="9" y="2.3" width="3" height="8.7" rx=".6"/><rect x="13.5" y="0" width="3" height="11" rx=".6"/></svg>
        <svg width="16" height="11" viewBox="0 0 16 11" fill="currentColor"><path d="M8 2.6c2.1 0 4 .8 5.4 2.2l1-1A9 9 0 0 0 8 1 9 9 0 0 0 1.6 3.8l1 1A7.5 7.5 0 0 1 8 2.6Z"/><path d="M8 6c1.1 0 2.1.4 2.9 1.2l1-1A6 6 0 0 0 8 4.4 6 6 0 0 0 4.1 6.2l1 1A4.2 4.2 0 0 1 8 6Z"/><circle cx="8" cy="9.4" r="1.3"/></svg>
        <svg width="25" height="12" viewBox="0 0 25 12"><rect x="0.5" y="0.5" width="21" height="11" rx="3" fill="none" stroke="currentColor" strokeOpacity=".35"/><rect x="2" y="2" width="17" height="8" rx="1.6" fill="currentColor"/><rect x="23" y="4" width="1.5" height="4" rx=".75" fill="currentColor" fillOpacity=".5"/></svg>
      </div>
    </div>
  );
}

// ── Device bezel ──
function PhoneFrame({ children, bare }) {
  // bare = a real device (native app / installed PWA / phone-sized viewport): fill the screen,
  // no mockup bezel / notch / fake status bar — the OS provides those.
  if (bare) {
    return (
      <div style={{
        position: 'absolute', inset: 0, overflow: 'hidden',
        background: 'var(--paper)', color: 'var(--ink)',
        fontFamily: 'var(--font-ui)', WebkitFontSmoothing: 'antialiased',
      }}>
        {children}
      </div>
    );
  }
  return (
    <div style={{
      width: 392, height: 846, borderRadius: 54, padding: 5,
      background: 'linear-gradient(150deg, #2b2b2e, #0d0d0f 60%)',
      boxShadow: '0 50px 90px rgba(40,30,20,.32), 0 0 0 1.5px rgba(0,0,0,.5), inset 0 0 3px rgba(255,255,255,.2)',
      position: 'relative',
    }}>
      <div style={{
        width: '100%', height: '100%', borderRadius: 49, overflow: 'hidden',
        position: 'relative', background: 'var(--paper)', color: 'var(--ink)',
        fontFamily: 'var(--font-ui)', WebkitFontSmoothing: 'antialiased',
      }}>
        <div style={{
          position: 'absolute', top: 11, left: '50%', transform: 'translateX(-50%)',
          width: 116, height: 34, borderRadius: 20, background: '#000', zIndex: 40,
        }} />
        <StatusBar />
        {children}
      </div>
    </div>
  );
}

// ── Floating tab bar ──
const TABS = [
  { id: 'today', label: 'Today', icon: 'today' },
  { id: 'read', label: 'Read', icon: 'read' },
  { id: 'chat', label: 'Community', icon: 'chat' },
  { id: 'library', label: 'Library', icon: 'library' },
];
function TabBar({ active, onChange, unread = {}, tabs = TABS, onProfile, profileAv, profileName }) {
  return (
    <div style={{
      position: 'absolute', left: 12, right: 12, bottom: 'max(12px, env(safe-area-inset-bottom))', zIndex: 25,
      height: 66, borderRadius: 26, display: 'flex', alignItems: 'center',
      justifyContent: 'space-around', padding: '0 6px',
      background: 'color-mix(in oklab, var(--surface) 82%, transparent)',
      backdropFilter: 'blur(20px) saturate(160%)', WebkitBackdropFilter: 'blur(20px) saturate(160%)',
      border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)',
    }}>
      {tabs.map(t => {
        const on = active === t.id;
        return (
          <button key={t.id} data-tour={'tab-' + t.id} onClick={() => onChange(t.id)} style={{
            border: 'none', background: 'none', cursor: 'pointer',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
            padding: '6px 4px', flex: 1, color: on ? 'var(--clay)' : 'var(--ink-3)',
            transition: 'color .2s', position: 'relative',
          }}>
            <div style={{ position: 'relative', transform: on ? 'translateY(-1px)' : 'none', transition: 'transform .25s cubic-bezier(.34,1.56,.64,1)' }}>
              <Icon name={t.icon} size={23} stroke={on ? 2.1 : 1.8} />
              {unread[t.id] && !on ? <span style={{ position: 'absolute', top: -2, right: -5, width: 9, height: 9, borderRadius: 999, background: 'var(--clay)', border: '2px solid var(--surface)' }} /> : null}
            </div>
            <span style={{ fontSize: 10.5, fontWeight: on ? 700 : 500, letterSpacing: '.1px' }}>{t.label}</span>
          </button>
        );
      })}
      {/* You & settings — reachable from every tab (hidden while the community is PIN-locked, so a locked
         phone still reads as a plain Bible app). Opens the identity/settings hub. */}
      {onProfile ? (
        <button data-tour="tab-you" onClick={onProfile} title="You & settings" style={{
          border: 'none', background: 'none', cursor: 'pointer',
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
          padding: '6px 4px', flex: 1, color: 'var(--ink-3)', position: 'relative',
        }}>
          <div style={{ lineHeight: 0 }}><UserAvatar av={profileAv} name={profileName} size={24} /></div>
          <span style={{ fontSize: 10.5, fontWeight: 500, letterSpacing: '.1px' }}>You</span>
        </button>
      ) : null}
    </div>
  );
}

// ── Desktop left sidebar nav (replaces the floating TabBar on a wide screen) ──
function DesktopNav({ active, onChange, unread = {}, tabs = TABS, onProfile, profileAv, profileName }) {
  return (
    <div style={{
      width: 240, flexShrink: 0, height: '100%', boxSizing: 'border-box',
      display: 'flex', flexDirection: 'column', padding: '20px 14px',
      background: 'var(--surface)', borderRight: '1px solid var(--line)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '2px 10px 20px' }}>
        <Halo size={26} color="var(--ink)" spark="var(--clay)" />
        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 19, letterSpacing: '-.3px' }}>Trinity<span style={{ color: 'var(--clay)' }}>One</span></span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {tabs.map(t => {
          const on = active === t.id;
          return (
            <button key={t.id} data-tour={'tab-' + t.id} onClick={() => onChange(t.id)} style={{
              display: 'flex', alignItems: 'center', gap: 13, padding: '11px 13px', borderRadius: 13,
              border: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 15, fontWeight: on ? 700 : 600,
              background: on ? 'color-mix(in oklab, var(--clay) 12%, var(--surface))' : 'transparent',
              color: on ? 'var(--clay)' : 'var(--ink-2)', transition: 'background .15s, color .15s', textAlign: 'left',
            }}>
              <Icon name={t.icon} size={21} stroke={on ? 2.1 : 1.8} color={on ? 'var(--clay)' : 'var(--ink-3)'} /> {t.label}
              {unread[t.id] && !on ? <span style={{ marginLeft: 'auto', width: 8, height: 8, borderRadius: 999, background: 'var(--clay)' }} /> : null}
            </button>
          );
        })}
      </div>
      <div style={{ flex: 1 }} />
      {/* You & settings — same hub as mobile; hidden while PIN-locked */}
      {onProfile ? (
        <button data-tour="tab-you" onClick={onProfile} title="You & settings" style={{
          display: 'flex', alignItems: 'center', gap: 11, padding: '10px 12px', borderRadius: 13, marginBottom: 4,
          border: 'none', cursor: 'pointer', background: 'transparent', color: 'var(--ink-2)',
          fontFamily: 'var(--font-ui)', fontSize: 14.5, fontWeight: 700, textAlign: 'left',
        }}>
          <UserAvatar av={profileAv} name={profileName} size={26} /> You &amp; settings
        </button>
      ) : null}
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '1.5px', textTransform: 'uppercase', color: 'var(--ink-3)', padding: '10px 13px' }}>Read · Gather · Share</div>
    </div>
  );
}
window.DesktopNav = DesktopNav;

// ── Bible / Plans segmented toggle (the Read tab holds both views) ──
function ReadPlansTabs({ ctx, style = {}, compact = false }) {
  const v = ctx.readView || 'bible';
  // The Plans tab is the `resources` feature (reading plans & devotionals); a steward can hide it from the
  // member app in Settings → Congregation → Features. Default-on (unset means on). app.jsx forces the Bible
  // view when resources is off, so this just removes the way back to Plans.
  const resourcesOn = !(ctx.church && ctx.church.features && ctx.church.features.resources === false);
  return (
    <div style={{ display: 'flex', gap: 4, padding: compact ? 2 : 4, borderRadius: 13, background: 'var(--surface-2)', border: '1px solid var(--line)', ...style }}>
      {[['bible', 'Bible', 'read'], ...(resourcesOn ? [['plans', 'Plans', 'plans']] : [])].map(([id, label, ic]) => {
        const on = v === id;
        return (
          <button key={id} {...(id === 'plans' ? { 'data-read-plans': '' } : null)} onClick={() => ctx.setReadView(id)} style={{
            flex: compact ? 'none' : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: compact ? '4px 12px' : '8px',
            borderRadius: 10, border: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5,
            background: on ? 'var(--surface)' : 'transparent', color: on ? 'var(--clay)' : 'var(--ink-2)',
            boxShadow: on ? 'var(--shadow-sm)' : 'none', transition: 'all .2s',
          }}><Icon name={ic} size={16} stroke={on ? 2.1 : 1.8} />{label}</button>
        );
      })}
    </div>
  );
}
window.ReadPlansTabs = ReadPlansTabs;

// ── Bottom sheet ──
// ── global back-stack ──
// Every open BottomSheet / Overlay registers its close handler here, so the Android hardware back
// button (wired in app.jsx) dismisses the topmost layer instead of exiting the app.
const _backStack = (window.__trinityBackStack = window.__trinityBackStack || []);
function useBackLayer(open, onClose) {
  const ref = useUR(onClose);
  ref.current = onClose;
  useUE(() => {
    if (!open) return;
    const entry = { close: () => { try { ref.current && ref.current(); } catch (e) {} } };
    _backStack.push(entry);
    return () => { const i = _backStack.indexOf(entry); if (i >= 0) _backStack.splice(i, 1); };
  }, [open]);
}
// returns true if it closed a layer; app.jsx falls back to tab nav / exit when it returns false
window.trinityGoBack = function () {
  if (_backStack.length) { _backStack[_backStack.length - 1].close(); return true; }
  return false;
};
// a11y: keyboard Escape closes the topmost open layer — the desktop/keyboard equivalent of the hardware
// back button. Delegates to window.trinityGoBack() (app.jsx overrides it with its own overlay-state list;
// ui.jsx's version reads _backStack) — whichever is live closes the topmost modal and returns true. Only
// swallow the key when something actually closed. Registered once (ui.jsx loads once).
if (typeof document !== 'undefined' && !window.__t1EscWired) {
  window.__t1EscWired = true;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && window.trinityGoBack && window.trinityGoBack()) e.preventDefault();
  });
}
// a11y: dialog focus management for a modal panel. On open, remember what had focus and move focus onto the
// panel container (NOT its first input — auto-focusing an input would pop the mobile soft-keyboard on every
// sheet open, a regression for this touch-first audience); trap Tab within the panel; on close, restore focus
// to where it was. panelRef points at the panel element (which must carry tabIndex={-1}).
// `onClose` is optional so existing callers keep working; when given, Escape closes the dialog. The console's
// useStewDialog has always done this and the member app's twin never did — so a keyboard user could open a
// sheet and have no way out without a pointer.
// ACCESSIBLE NAME for a dialog. Every BottomSheet/Overlay supports a `label`, and not one of the 59 call
// sites passes it — so with a screen reader they all announce as a bare "dialog". Rather than hand-label 59
// sites (and watch them drift as copy changes), derive the name from the sheet's own first line of text when
// no explicit label is given. An explicit label always wins.
// Load the QR decoder only when a scanner actually opens. It is ~251 KB and was parsed on every cold start of
// every member's phone for a feature most people use once. Resolves true when window.jsQR is usable.
let _jsqrPromise = null;
function ensureJsQR() {
  if (typeof window.jsQR === 'function') return Promise.resolve(true);
  if (_jsqrPromise) return _jsqrPromise;
  _jsqrPromise = new Promise((resolve) => {
    try {
      const s = document.createElement('script');
      s.src = 'vendor/jsqr.js';
      s.onload = () => resolve(typeof window.jsQR === 'function');
      s.onerror = () => { _jsqrPromise = null; resolve(false); };
      document.head.appendChild(s);
    } catch (e) { _jsqrPromise = null; resolve(false); }
  });
  return _jsqrPromise;
}
window.ensureJsQR = ensureJsQR;
function useAutoDialogLabel(active, panelRef, label) {
  const [auto, setAuto] = useU('');
  useUE(() => {
    if (!active || label) return;
    const t = setTimeout(() => {
      const p = panelRef.current; if (!p) return;
      const line = (p.innerText || '').split('\n').map(x => x.trim()).filter(Boolean)[0] || '';
      if (line) setAuto(line.slice(0, 60));
    }, 80);   // after the panel has rendered its content
    return () => clearTimeout(t);
  }, [active, label]);
  return label || auto || undefined;
}
function useDialogA11y(active, panelRef, onClose) {
  const prevFocus = useUR(null);
  useUE(() => {
    if (!active) return;
    prevFocus.current = (typeof document !== 'undefined') ? document.activeElement : null;
    // move focus onto the panel — but NOT if the modal already moved focus inside itself (e.g. a search/compose
    // sheet that deliberately autofocuses its input); stealing that would drop the caret + hide the keyboard.
    const t = setTimeout(() => { const p = panelRef.current; if (p && !p.contains(document.activeElement)) { try { p.focus(); } catch (e) {} } }, 60);
    const onKey = (e) => {
      if (e.key === 'Escape' && onClose) { e.stopPropagation(); onClose(); return; }
      if (e.key !== 'Tab') return;
      const p = panelRef.current; if (!p) return;
      const nodes = p.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])');
      if (!nodes.length) { e.preventDefault(); p.focus(); return; }
      const first = nodes[0], last = nodes[nodes.length - 1], a = document.activeElement;
      if (e.shiftKey && (a === first || a === p)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    };
    const p = panelRef.current; if (p) p.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); if (p) p.removeEventListener('keydown', onKey); const pf = prevFocus.current; if (pf && pf.focus) { try { pf.focus(); } catch (e) {} } };
  }, [active]);
}

function BottomSheet({ open, onClose, children, maxHeight = '78%', pad = true, z = 50, docked, passthrough, label }) {
  // docked = rendered inside a desktop side panel (e.g. reader study panel): fill the pane, no
  // backdrop/slide/handle, no backstack.
  useBackLayer(open && !docked, onClose);
  const [mounted, setMounted] = useU(open);
  const panelRef = useUR(null);
  useUE(() => { if (open) setMounted(true); }, [open]);
  // a11y: a passthrough sheet leaves the page behind interactive (e.g. verse-select over the Bible), so it is
  // NOT a modal dialog — don't trap focus or mark aria-modal there. All other sheets are true modals.
  const modal = !docked && !passthrough;
  useDialogA11y(open && modal, panelRef, onClose);
  const _label = useAutoDialogLabel(open && modal, panelRef, label);
  // SWIPE DOWN TO DISMISS (the grey handle used to be decoration only). A drag counts only when it is
  // predominantly VERTICAL and DOWNWARD, and starts with every scrolled ancestor (inside the panel) at its top —
  // so inner scrolling, horizontal swipes and upward drags are untouched. Past 80px, or a quick flick, closes.
  const [dragY, setDragY] = useU(0);
  const gest = useUR(null);
  const scrolledDown = (el, root) => { for (; el && el !== root; el = el.parentElement) { if (el.scrollTop > 0) return true; } return false; };
  const onTS = (e) => { const t = e.touches && e.touches[0]; if (!t) return; gest.current = { x: t.clientX, y: t.clientY, t: Date.now(), on: false, dead: scrolledDown(e.target, panelRef.current) }; };
  const onTM = (e) => {
    const g = gest.current, t = e.touches && e.touches[0]; if (!g || g.dead || !t) return;
    const dy = t.clientY - g.y, dx = t.clientX - g.x;
    if (!g.on) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) { g.dead = true; return; }   // horizontal: not ours
      if (dy < -10) { g.dead = true; return; }                                          // upward: not ours
      if (dy > 10 && dy > Math.abs(dx) * 1.5) g.on = true; else return;
    }
    setDragY(Math.max(0, dy));
  };
  const onTE = (e) => {
    const g = gest.current; gest.current = null; if (!g || !g.on) return;
    const t = e.changedTouches && e.changedTouches[0]; const dy = t ? t.clientY - g.y : 0;
    const flick = dy > 30 && dy / Math.max(1, Date.now() - g.t) > 0.6;
    setDragY(0);
    if (dy > 80 || flick) onClose && onClose();
  };
  const onTC = () => { gest.current = null; setDragY(0); };
  if (!mounted && !open) return null;
  if (docked) {
    return (
      <div className="no-scrollbar" style={{ position: 'absolute', inset: 0, overflow: 'auto', background: 'var(--surface)', padding: pad ? '18px 20px' : 0 }}>
        {children}
      </div>
    );
  }
  return (
    // passthrough = no dimming backdrop + the wrapper ignores pointer events, so the page behind (e.g. the Bible
    // while selecting verses with the +/− card) stays scrollable + tappable. Only the sheet panel is interactive.
    <div style={{ position: 'absolute', inset: 0, zIndex: z, pointerEvents: (open && !passthrough) ? 'auto' : 'none' }}>
      {!passthrough && <div onClick={onClose} style={{
        position: 'absolute', inset: 0, background: 'rgba(20,14,8,.42)',
        opacity: open ? 1 : 0, transition: 'opacity .28s',
      }} />}
      <div ref={panelRef} {...(modal ? { role: 'dialog', 'aria-modal': 'true' } : {})} aria-label={_label} tabIndex={-1} onTransitionEnd={() => { if (!open) setMounted(false); }} onTouchStart={onTS} onTouchMove={onTM} onTouchEnd={onTE} onTouchCancel={onTC} style={{
        position: 'absolute', left: 0, right: 0, bottom: 0,
        maxWidth: 500, marginLeft: 'auto', marginRight: 'auto',   // centered column on a wide screen; full-width on a phone (maxWidth > viewport)
        background: 'var(--surface)', borderRadius: '30px 30px 0 0',
        maxHeight, display: 'flex', flexDirection: 'column',
        boxShadow: '0 -10px 40px rgba(20,14,8,.22)',
        transform: open ? (dragY ? 'translateY(' + dragY + 'px)' : 'translateY(0)') : 'translateY(102%)',
        transition: dragY ? 'none' : 'transform .34s cubic-bezier(.32,.72,0,1)',
        paddingBottom: 14, pointerEvents: 'auto', outline: 'none',
      }}>
        <div style={{ display: 'flex', justifyContent: 'center', padding: '11px 0 4px', flexShrink: 0 }}>
          <div style={{ width: 38, height: 5, borderRadius: 3, background: 'var(--ink-3)', opacity: .4 }} />
        </div>
        <div className="no-scrollbar" style={{ overflow: 'auto', padding: pad ? '4px 20px 8px' : 0 }}>
          {children}
        </div>
      </div>
    </div>
  );
}

// ── Full overlay (slides up, opaque) ──
function Overlay({ open, onClose, children, docked, label, compact = false }) {
  // docked = rendered inside a desktop pane (e.g. two-pane chat): fill the pane, no slide/backstack.
  useBackLayer(open && !docked, onClose);
  const [mounted, setMounted] = useU(open);
  const panelRef = useUR(null);
  useUE(() => { if (open) setMounted(true); }, [open]);
  useDialogA11y(open && !docked, panelRef, onClose);   // a11y: focus-trap + return-focus + Escape (a docked overlay is an inline pane, not a modal)
  const _label = useAutoDialogLabel(open && !docked, panelRef, label);
  if (!mounted && !open) return null;
  if (docked) {
    return (
      <div style={{ position: 'absolute', inset: 0, background: 'var(--paper)', display: 'flex', flexDirection: 'column' }}>
        {children}
      </div>
    );
  }
  if (compact) {
    // compact = a centred modal (desktop web app) instead of the full-height page. The box needs a DEFINITE height:
    // its content (ScreenScroll + sheets) is position:absolute; inset:0, so a height:auto box would collapse to 0.
    // The BOX carries panelRef/role (useDialogA11y + useAutoDialogLabel work through panelRef.current), not the backdrop.
    return (
      <div onClick={onClose} onTransitionEnd={(e) => { if (!open && e.target === e.currentTarget) setMounted(false); }} style={{
        position: 'fixed', inset: 0, zIndex: 55, background: 'rgba(20,14,8,.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        opacity: open ? 1 : 0, pointerEvents: open ? 'auto' : 'none',
        transition: 'opacity .2s ease',
      }}>
        <div ref={panelRef} role="dialog" aria-modal="true" aria-label={_label} tabIndex={-1} onClick={(e) => e.stopPropagation()} style={{
          position: 'relative', overflow: 'hidden', width: 'min(600px, 94vw)', height: 'min(760px, 82vh)', maxHeight: '94vh',
          borderRadius: 18, background: 'var(--paper)', boxShadow: '0 24px 64px rgba(0,0,0,.35)', outline: 'none',
        }}>
          {children}
        </div>
      </div>
    );
  }
  return (
    <div ref={panelRef} role="dialog" aria-modal="true" aria-label={_label} tabIndex={-1} onTransitionEnd={() => { if (!open) setMounted(false); }} style={{
      position: 'absolute', inset: 0, zIndex: 55, background: 'var(--paper)',
      transform: open ? 'translateY(0)' : 'translateY(100%)',
      transition: 'transform .4s cubic-bezier(.32,.72,0,1)',
      display: 'flex', flexDirection: 'column', alignItems: 'center', outline: 'none',
    }}>
      {/* desktop: centre the content at a readable width instead of stretching full-width (no-op on mobile) */}
      <div style={{ width: '100%', maxWidth: 860, flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {children}
      </div>
    </div>
  );
}

// ── Small bits ──
// A sensible accessible name per icon, so an icon-only button is never announced as just "button". 56 of 58
// call sites pass no title — these are the close/back controls of nearly every full-screen surface, so with a
// screen reader Giving announced as "dialog … button … button". An explicit title still wins.
const ICON_LABELS = {
  chevL: 'Back', chevR: 'Forward', chevU: 'Collapse', chevD: 'Expand', x: 'Close', plus: 'Add',
  share: 'Share', trash: 'Delete', pen: 'Edit', check: 'Confirm', search: 'Search', bell: 'Notifications',
  qr: 'Show QR code', link: 'Copy link', chat: 'Message', send: 'Send', settings: 'Settings', user: 'Profile',
  refresh: 'Refresh', download: 'Download', play: 'Play', pause: 'Pause', heart: 'Care', calendar: 'Calendar',
  // Added 2026-09-05. These five were in use with no entry here and no `title` at the call site, so IconBtn
  // rendered aria-label={undefined} and a screen reader announced them as "button" — five 40x40 targets with
  // no name, in the Bible reader, the book reader and a chat room's privacy note. The test
  // every-icon-button-has-a-name.test.mjs now fails when a sixth appears.
  bookmark: 'Bookmark', compare: 'Compare translations', headphones: 'Listen', shield: 'Who can see this room',
  sliders: 'Reading settings',
  // Added 2026-12-09: the study-panel toggle (speech-bubble) and the overflow menu (kebab). Both pass a
  // `title` at every call site today, but every-icon-button-has-a-name renders IconBtn titleless, so the
  // map must still name them, or TalkBack announces a bare "button".
  comment: 'Study notes', dots: 'More options',
};
// A BACK ARROW SAYS "Back". Sim round 2026-10-02 #53 (Grace): "unlabelled back arrows" - a bare chevron on a
// 40px square, on every full-screen surface, with the word only for a screen reader. A person who has not met
// the app's conventions has to guess what it does, and on a phone the arrow is also the smallest target on the
// screen. The back control now draws its word beside the arrow and is as tall as before. The accessible name is
// unchanged. A caller that truly has no room can pass `iconOnly`.
function IconBtn({ name, onClick, size = 20, badge, style = {}, stroke = 1.9, title, iconOnly, ...rest }) {
  const _name = title || ICON_LABELS[name] || undefined;
  const withWord = name === 'chevL' && !iconOnly;
  return (
    <button onClick={onClick} title={title} aria-label={_name} {...rest} style={{
      width: withWord ? 'auto' : 40, minWidth: 40, height: 40, borderRadius: 14, border: '1px solid var(--line)',
      background: 'var(--surface)', color: 'var(--ink)', cursor: 'pointer',
      display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative',
      boxShadow: 'var(--shadow)', flexShrink: 0, ...(withWord ? { gap: 2, padding: '0 13px 0 7px', fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 600 } : null), ...style,
    }}>
      <Icon name={name} size={size} stroke={stroke} />
      {withWord ? <span>Back</span> : null}
      {badge ? <span style={{
        position: 'absolute', top: -4, right: -4, minWidth: 16, height: 16, padding: '0 4px',
        borderRadius: 8, background: 'var(--clay)', color: 'var(--on-clay)', fontSize: 10, fontWeight: 700,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>{badge}</span> : null}
    </button>
  );
}

function Chip({ children, active, onClick, accent = 'var(--clay)' }) {
  return (
    <button onClick={onClick} style={{
      border: active ? `1.5px solid ${accent}` : '1px solid var(--line)',
      background: active ? 'color-mix(in oklab, ' + accent + ' 12%, var(--surface))' : 'var(--surface)',
      color: active ? accent : 'var(--ink-2)', cursor: 'pointer',
      padding: '7px 14px', borderRadius: 999, fontSize: 13, fontWeight: 600,
      fontFamily: 'var(--font-ui)', whiteSpace: 'nowrap', flexShrink: 0,
      transition: 'all .18s',
    }}>{children}</button>
  );
}

function SectionLabel({ children, action, onAction, collapsed, onToggle }) {
  // onToggle (optional) adds a fold chevron: down when open, up when folded. Callers that pass none are unchanged.
  const label = typeof children === 'string' ? children : 'section';
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', margin: '0 0 12px' }}>
      <h2 style={{
        margin: 0, fontFamily: 'var(--font-display)', fontWeight: 700,
        fontSize: 19, color: 'var(--ink)', letterSpacing: '-.2px',
      }}>{children}</h2>
      <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {action ? <button onClick={onAction} style={{
          border: 'none', background: 'none', color: 'var(--clay)', fontWeight: 600,
          fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)',
        }}>{action}</button> : null}
        {onToggle ? <button onClick={onToggle} aria-expanded={!collapsed} aria-label={(collapsed ? 'Expand ' : 'Collapse ') + label} style={{
          border: 'none', background: 'none', cursor: 'pointer', padding: 4, color: 'var(--ink-3)', display: 'flex',
        }}><Icon name={collapsed ? 'chevU' : 'chevD'} size={18} color="currentColor" /></button> : null}
      </span>
    </div>
  );
}

// ── Toast ──
// A TICK IS A CLAIM. Audit 2026-09-02 #12.
//
// Every toast drew a green check, including the failures — so "Couldn't send your answer", "Couldn't copy —
// write the words down instead" and "you're still a member there" all arrived under a success mark, and a
// 30-word explanation of what went wrong then vanished in 1.9 seconds. The icon is the first thing read and
// it was contradicting the sentence beside it.
//
// `msg` still accepts a plain string, which is what all ~120 existing callers pass, and that keeps its tick.
// A caller that knows better passes { text, kind: 'error' }. Failures also stay up longer — see app.jsx's
// toast(), where the dwell time now follows the kind: nobody can read a sentence that long in 1.9s.
// WHICH KIND IS THIS TOAST? Sim round 2026-10-02 #52: the opt-in `{ error: true }` above was adopted by the
// handful of sites written after the audit, and the other ~120 plain-string callers kept their green tick -
// including "Couldn't send - nothing was sent" and "Backup failed". Rather than hope every future caller
// remembers, a plain string that reads as a failure is treated as one. An explicit kind always wins in both
// directions: { kind: 'error' } is an error whatever it says, and an object with any other kind is not
// second-guessed. The patterns are the words this app's own failure sentences are built from.
const TOAST_FAILURE_WORDS = /(couldn[’']?t|could not|didn[’']?t|did not|can[’']?t|cannot|isn[’']?t|aren[’']?t|wasn[’']?t|won[’']?t|hasn[’']?t|failed|failure|not (sent|saved|shared|signed up|available|delivered|installed)|nothing was sent|no church found|invalid|unavailable|try again|refused|went wrong)/i;
function toastKind(msg) {
  if (!msg) return 'ok';
  if (typeof msg === 'object') return msg.kind === 'error' ? 'error' : 'ok';
  return TOAST_FAILURE_WORDS.test(String(msg)) ? 'error' : 'ok';
}
function Toast({ msg }) {
  if (!msg) return null;
  const isObj = msg && typeof msg === 'object';
  const text = isObj ? msg.text : msg;
  const bad = toastKind(msg) === 'error';
  if (!text) return null;
  return (
    <div role={bad ? 'alert' : 'status'} style={{
      position: 'absolute', bottom: 92, left: 16, right: 16, marginInline: 'auto', width: 'fit-content', maxWidth: 'calc(100% - 32px)',
      zIndex: 80, pointerEvents: 'none', background: 'var(--ink)', color: 'var(--paper)',
      padding: '11px 18px', borderRadius: 14, fontSize: 13.5, fontWeight: 600, lineHeight: 1.35, textAlign: 'center',
      fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow-lg)',
      animation: 'trinityScale .3s ease both', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
    }}>
      <Icon name={bad ? 'shield' : 'check'} size={16} stroke={2.4} color={bad ? 'var(--clay)' : 'var(--sage)'} style={{ flexShrink: 0 }} /><span>{text}</span>
    </div>
  );
}

// ── Something didn't load ──
// ARCHITECTURE-AUDIT-2026-07-30 A2. The steward console has had a failure banner for a while; the member app
// had no way to report a failure at all, so a handler that threw produced an EMPTY screen rather than a
// broken one — "this church has no groups" and "that code crashed" looked identical. That is how the
// member-restore bug survived for its whole life.
//
// Deliberately NOT the technical message. A member cannot act on "TypeError: x is undefined", and on the
// connections this product is built for a scary string is worse than useless. They get one plain sentence and
// something to try; the detail stays in window.Fellowship.recentFailures() for whoever is holding the phone
// with a debugger. Auto-clears, and dismissible — it must never sit on top of the app permanently.
//
// Separate from Toast on purpose: Toast draws a tick, and a tick over a failure is a lie.
function FeatureTrouble() {
  const [show, setShow] = React.useState(false);
  React.useEffect(() => {
    let t = null;
    const onFail = () => {
      setShow(true);
      clearTimeout(t);
      t = setTimeout(() => setShow(false), 12000);
    };
    window.addEventListener('trinity-feature-failed', onFail);
    return () => { clearTimeout(t); window.removeEventListener('trinity-feature-failed', onFail); };
  }, []);
  if (!show) return null;
  return (
    <div role="status" aria-live="polite" style={{
      position: 'absolute', bottom: 92, left: 16, right: 16, marginInline: 'auto', maxWidth: 'calc(100% - 32px)',
      zIndex: 61, background: 'var(--clay-soft, #f7ece2)', color: 'var(--ink)',
      border: '1px solid color-mix(in oklab, var(--clay) 40%, transparent)',
      padding: '11px 14px', borderRadius: 14, fontSize: 13, fontWeight: 600, lineHeight: 1.4,
      fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow-lg)',
      display: 'flex', alignItems: 'flex-start', gap: 9,
    }}>
      <Icon name="bolt" size={16} color="var(--clay)" style={{ flexShrink: 0, marginTop: 1 }} />
      <span style={{ flex: 1 }}>Some of your church information didn’t load. Pull down to refresh, or try again shortly.</span>
      <button onClick={() => setShow(false)} aria-label="Dismiss"
        style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: 'var(--ink-3)', fontWeight: 800, fontSize: 15, lineHeight: 1, flexShrink: 0 }}>×</button>
    </div>
  );
}

// ── TAG FILTER: a "Tags ▾" button that opens a small menu of tick boxes, one per tag (owner, 2026-11-12) ──
// ONE control for bookmarks in BOTH places — the Study panel's Bookmarks tab (screens-read.jsx CommentaryPanel)
// and Library > Bookmarks (screens-library.jsx CollectionView). Multi-select, OR: an item shows if it carries ANY
// ticked tag; nothing ticked shows everything (each caller filters its own rows). `selected` is owned by the caller (per view,
// not persisted). Draws nothing when there are no tags. Closes on a tap outside (a transparent backdrop under the
// menu) and on Escape — caught natively on the wrapper so it does not also close the Overlay/dialog around it.
function TagFilterMenu({ tags, selected, onChange, label = 'Filter by tag' }) {
  const [open, setOpen] = useU(false);
  const wrapRef = useUR(null), btnRef = useUR(null);
  const close = () => { setOpen(false); try { btnRef.current && btnRef.current.focus(); } catch (e) {} };
  useUE(() => {
    const w = wrapRef.current;
    if (!open || !w || !w.addEventListener) return;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    w.addEventListener('keydown', onKey);
    // move focus into the menu so the keyboard user lands on the first tick box
    try { const first = w.querySelector('[data-tag-option]'); if (first) first.focus(); } catch (e) {}
    return () => w.removeEventListener('keydown', onKey);
  }, [open]);
  if (!tags || !tags.length) return null;
  const sel = (selected || []).filter(t => tags.indexOf(t) >= 0);
  const n = sel.length;
  const toggle = (t) => onChange(sel.indexOf(t) >= 0 ? sel.filter(x => x !== t) : sel.concat([t]));
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && open) { if (e.stopPropagation) e.stopPropagation(); close(); return; }
    if (!open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    try {
      const opts = Array.prototype.slice.call(e.currentTarget.querySelectorAll('[data-tag-option]'));
      if (!opts.length) return;
      e.preventDefault();
      const i = opts.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (i + 1) % opts.length : (i <= 0 ? opts.length - 1 : i - 1);
      opts[next].focus();
    } catch (err) {}
  };
  return (
    <div ref={wrapRef} data-tag-filter onKeyDown={onKeyDown} style={{ position: 'relative', maxWidth: '100%' }}>
      <button ref={btnRef} type="button" data-tag-filter-button aria-haspopup="true" aria-expanded={open}
        aria-label={n ? label + ', ' + n + ' ticked' : label} onClick={() => setOpen(o => !o)} style={{
          display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 999, cursor: 'pointer',
          border: n ? '1.5px solid var(--clay)' : '1px solid var(--line)',
          background: n ? 'color-mix(in oklab, var(--clay) 12%, var(--surface))' : 'var(--surface-2)',
          color: n ? 'var(--clay)' : 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap' }}>
        {n ? 'Tags · ' + n : 'Tags'}<Icon name={open ? 'chevU' : 'chevD'} size={14} color="currentColor" />
      </button>
      {open ? <div data-tag-filter-backdrop onClick={close} style={{ position: 'fixed', inset: 0, zIndex: 40, background: 'transparent' }} /> : null}
      {open ? (
        <div data-tag-filter-menu role="group" aria-label={label} style={{
          position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 41, boxSizing: 'border-box',
          minWidth: 'min(200px, 100%)', maxWidth: '100%', width: 'max-content', maxHeight: 280, overflowY: 'auto',
          padding: 6, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '4px 8px 6px' }}>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-3)', fontFamily: 'var(--font-ui)' }}>{label}</span>
            <button type="button" data-tag-filter-clear onClick={() => onChange([])} disabled={!n} style={{
              border: 'none', background: 'none', padding: '2px 4px', cursor: n ? 'pointer' : 'default', color: n ? 'var(--clay)' : 'var(--ink-3)',
              opacity: n ? 1 : 0.55, fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12 }}>Clear</button>
          </div>
          {tags.map(t => {
            const on = sel.indexOf(t) >= 0;
            return (
              <button key={String(t)} type="button" role="checkbox" aria-checked={on} data-tag-option={String(t)} onClick={() => toggle(t)} style={{
                display: 'flex', alignItems: 'center', gap: 10, width: '100%', boxSizing: 'border-box', padding: '9px 8px', borderRadius: 9,
                border: 'none', background: on ? 'color-mix(in oklab, var(--clay) 8%, var(--surface))' : 'transparent', cursor: 'pointer',
                textAlign: 'left', fontFamily: 'var(--font-ui)', fontWeight: 600, fontSize: 13.5, color: 'var(--ink)' }}>
                <span aria-hidden="true" style={{ width: 18, height: 18, flexShrink: 0, borderRadius: 5, boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  border: on ? 'none' : '1.5px solid var(--line)', background: on ? 'var(--clay)' : 'var(--surface)', color: 'var(--on-clay)' }}>
                  {on ? <Icon name="check" size={12} stroke={3} color="currentColor" /> : null}
                </span>
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{String(t)}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

// ── BOOKMARK TAG EDITOR: edit / rename / remove the tags on an EXISTING bookmark (2026-12-06) ──
// Same look as the create-time picker in ReadScreen (screens-read.jsx) but bound to its own state, so it can be drawn
// from the Study panel's Bookmarks tab (CommentaryPanel) AND Library > Bookmarks (CollectionView). It never writes:
// Done / tapping outside hands the final array to onDone(tags), and the caller persists it through the ONE existing
// path ctx.setBookmarkTags. A selected tag: tap = remove; pen = rename in place on THIS bookmark only (the text box
// takes the old text, Save swaps it where it stood; renaming onto a tag already on the bookmark merges the two).
function BookmarkTagEditor({ initial, allTags, onDone, title = 'Edit tags' }) {
  const [tags, setTags] = useU(() => [...new Set((initial || []).map(String).filter(Boolean))]);
  const [txt, setTxt] = useU('');
  const [renaming, setRenaming] = useU(null);
  const offered = (allTags || []).map(String).filter(t => tags.indexOf(t) < 0);
  const commit = () => {
    const t = txt.trim().toLowerCase();
    if (!t) return;
    if (renaming != null) {
      const next = tags.map(x => (x === renaming ? t : x));
      setTags(next.filter((x, i) => next.indexOf(x) === i));
      setRenaming(null);
    } else if (tags.indexOf(t) < 0) setTags([...tags, t]);
    setTxt('');
  };
  const done = () => onDone(tags);
  return (
    <React.Fragment>
      <div data-edit-tags-backdrop onClick={done} style={{ position: 'fixed', inset: 0, zIndex: 52, background: 'rgba(20,15,10,.32)' }} />
      <div data-edit-tags-sheet style={{ position: 'fixed', left: 16, right: 16, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 80px)', zIndex: 53, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', padding: '18px 18px 14px', maxHeight: '60vh', overflowY: 'auto' }}>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, marginBottom: 14 }}>{title}</div>
        {tags.length > 0 || offered.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
            {tags.map(t => (
              <span key={t} style={{ display: 'inline-flex', alignItems: 'center', borderRadius: 999, background: renaming === t ? 'var(--clay-ink, var(--clay))' : 'var(--clay)', color: 'var(--on-clay)' }}>
                <button data-edit-tag={t} onClick={() => { setTags(tags.filter(x => x !== t)); if (renaming === t) { setRenaming(null); setTxt(''); } }} aria-label={'Remove tag ' + t} style={{ padding: '6px 6px 6px 14px', border: 'none', background: 'none', color: 'inherit', fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Icon name="check" size={12} stroke={2.4} color="var(--on-clay)" />{t}</button>
                <button data-edit-tag-rename={t} onClick={() => { setRenaming(t); setTxt(t); }} aria-label={'Rename tag ' + t} style={{ padding: '6px 11px 6px 4px', border: 'none', background: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex' }}><Icon name="pen" size={12} color="var(--on-clay)" /></button>
              </span>
            ))}
            {offered.map(t => (
              <button key={t} data-edit-tag-offer={t} onClick={() => setTags([...tags, t])} style={{ padding: '6px 14px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-2)', fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>{t}</button>
            ))}
          </div>
        ) : null}
        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <input data-edit-tag-input value={txt} onChange={e => setTxt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') commit(); }}
            placeholder={renaming != null ? 'Rename tag' : 'New tag'} style={{ flex: 1, minWidth: 0, height: 40, padding: '0 12px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface-2)', outline: 'none', fontSize: 14, fontWeight: 600, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
          <button data-edit-tag-add onClick={commit} disabled={!txt.trim()} style={{ padding: '0 16px', height: 40, borderRadius: 11, border: 'none', background: txt.trim() ? 'var(--clay)' : 'var(--surface-2)', color: txt.trim() ? 'var(--on-clay)' : 'var(--ink-3)', fontWeight: 700, fontSize: 13, fontFamily: 'var(--font-ui)', cursor: txt.trim() ? 'pointer' : 'default' }}>{renaming != null ? 'Save' : 'Add'}</button>
        </div>
        <button data-edit-tags-done onClick={done} style={{ width: '100%', padding: '12px 0', borderRadius: 13, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 15, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>Done</button>
      </div>
    </React.Fragment>
  );
}

Object.assign(window, { cx, makeNameDisambiguator, PhoneFrame, TabBar, BottomSheet, Overlay, IconBtn, Chip, SectionLabel, Toast, toastKind, useBackLayer, FeatureTrouble, TagFilterMenu, BookmarkTagEditor });
