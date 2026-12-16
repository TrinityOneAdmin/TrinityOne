// app.jsx — TrinityOne root: nav, theme, shared state, overlays, tweaks
const { useState: useA, useEffect: useAE, useRef: useAR } = React;

// ── reading-plan daily reminder (app/reminders.jsx syncPlans) ──
// How many plans the member is actually IN and has not finished: church plans they have not removed, discover
// plans they follow, plans they added from a file. Finishing or removing the last one takes this to 0, which
// cancels the nudge. (Not "has any progress": that never drops, so the nudge would outlive the plan.)
function plrStartedCount(builtIn, churchPlans, filePlans, followed, hidden, progress) {
  const arr = (x) => (Array.isArray(x) ? x : []);   // a corrupt backup entry must never throw in the app root
  builtIn = arr(builtIn); churchPlans = arr(churchPlans); filePlans = arr(filePlans); followed = arr(followed); hidden = arr(hidden); progress = (progress && typeof progress === 'object') ? progress : {};
  const done = (id) => ((progress || {})[id] || []).length;
  const len = (p) => (typeof p.len === 'number' ? p.len : (p.days || []).length);
  const live = (p) => !(len(p) && done(p.id) >= len(p));
  const ok = (p) => p && p.id && Array.isArray(p.days);
  const fileIds = new Set((filePlans || []).filter(ok).map(p => p.id));
  // a church plan merely SITTING in My Plans (shared, never opened) is not an engaged plan: it counts only once a day is done
  const ch = (churchPlans || []).filter(p => ok(p) && !(hidden || []).includes(p.id) && !fileIds.has(p.id) && done(p.id) > 0);
  const fl = (filePlans || []).filter(ok);
  const bi = (builtIn || []).filter(p => ok(p) && (followed || []).includes(p.id) && !fileIds.has(p.id) && !ch.some(c => c.id === p.id));
  return ch.concat(fl, bi).filter(live).length;
}
// May the one-time "daily nudge?" offer show? Only on an ACTIVE start, only once, only if they have not opted in.
function plrShouldAsk(asked, prefs, hasNotif) {
  return !!hasNotif && !asked && !(prefs && prefs.plans);
}
function PlanReminderPrompt({ open, time, onSet, onNo }) {
  const b = (primary) => ({ width: '100%', padding: 14, borderRadius: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 15,
    border: primary ? 'none' : '1px solid var(--line)', background: primary ? 'var(--clay)' : 'var(--surface)', color: primary ? 'var(--on-clay)' : 'var(--ink-2)' });
  return (
    <BottomSheet open={!!open} onClose={onNo} z={75}>
      <div data-plan-reminder-prompt="" style={{ textAlign: 'center', padding: '6px 4px 4px' }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 21, fontWeight: 700 }}>Keep it going?</div>
        <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '8px 0 18px' }}>Want a gentle daily nudge at {time} to do your reading?</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          <button data-plan-reminder-set="" onClick={onSet} style={b(true)}>Set a reminder</button>
          <button data-plan-reminder-no="" onClick={onNo} style={b(false)}>No thanks</button>
        </div>
      </div>
    </BottomSheet>
  );
}

// `on` = the text colour that sits ON the accent fill. a11y (audit 2026-07-24): white on every DARK-mode
// accent measured 2.16-2.69:1 — below even the 3:1 large-text floor — and dark mode is disproportionately
// chosen by low-vision users. A dark ink on those same accents measures 6.18-7.70:1.
// WCAG relative luminance → pick dark ink or white for text sitting on this colour.
// AUDIT-2026-07-30 P3. A congregation reconnecting in one instant is a self-inflicted denial of service.
//
// Measured against a real relay with a 12k-message corpus, twelve groups, twelve subscriptions per member:
//
//     idle                                median  25ms   max     29ms
//     5 members reconnect  (60 REQs)      median  26ms   max  1,926ms
//     20 members reconnect (240 REQs)     median  26ms   max  7,096ms
//
// (The audit reported 10,157ms as the five-member figure. My reproduction says the MEDIAN is flat and it is the
// WORST CASE that blows out — the relay is not stalled for everyone, but any write arriving mid-burst waits
// behind the whole queue. Same mechanism, different shape from the one written down.)
//
// The relay is single-threaded, so 240 REQs are simply served in turn, ~30ms each. Nothing is broken; the queue
// is just long. The cheapest real fix is not to make the queue faster but to stop it forming.
//
// `visibilitychange` was already gated to once per 2.5s. `online` and `trinity-reconnect` were NOT — they fired
// immediately, with no debounce and no spread. Fifty phones on one church WiFi that blips would therefore all
// reconnect on the same tick. This schedules those over a random window instead.
//
// Deliberately NOT applied to foregrounding: someone who has just opened the app is watching the screen, and
// delaying their refresh to protect the relay would trade a real annoyance for a hypothetical one. Those are
// naturally spread anyway — people open their phones at different moments; a WiFi router does not.
function makeReconnectScheduler(bump, opts) {
  const o = opts || {};
  const debounceMs = o.debounceMs == null ? 2500 : o.debounceMs;
  const jitterMs = o.jitterMs == null ? 3000 : o.jitterMs;
  const rand = o.rand || Math.random;
  const timer = o.setTimeout || ((f, ms) => setTimeout(f, ms));
  const clear = o.clearTimeout || ((t) => clearTimeout(t));
  const now = o.now || (() => Date.now());
  // -Infinity, not 0: the first reconnect after start-up must never be swallowed as "a moment ago".
  let last = -Infinity, pending = null;
  const drop = () => { if (pending) { clear(pending); pending = null; } };
  const run = () => { drop(); last = now(); bump(); };
  const api = {
    // ADVISORY signals: "it might be worth refreshing". Safe to collapse, safe to delay.
    //   immediate=true  — the member foregrounded the app and is watching the screen.
    //   immediate=false — a radio or router event, spread across the congregation.
    fire(immediate) {
      const t = now();
      if (t - last < debounceMs) return false;      // already reconnected a moment ago
      // A foreground refresh SUPERSEDES a pending jittered one rather than queueing behind it. The debounce
      // check above still applies; what must not happen is the member waiting out someone else's jitter
      // window, which is what the "foregrounding is immediate" comment always claimed and did not do.
      if (immediate || jitterMs <= 0) { run(); return true; }
      if (pending) return false;                     // one already scheduled — never queue a second
      // `last` is set when the bump actually RUNS, not here. Recording it at scheduling time made the
      // guaranteed gap `debounceMs - jitter`, which is zero at the top of the window — two complete
      // teardown-and-re-subscribe cycles in the same millisecond, the storm this exists to prevent.
      pending = timer(run, Math.floor(rand() * jitterMs));
      return true;
    },
    // MANDATORY rebuild. Never debounced, never jittered, never swallowed.
    //
    // src/fellowship.src.js reconnectAll() fires `trinity-reconnect` as the LAST step of a teardown it has
    // ALREADY performed — every church-doc hub closed, the shared-subscription registry emptied, pool.close()
    // on every relay socket. This is the only thing that rebuilds them. Putting it behind the same debounce as
    // an advisory refresh meant a member who unlocked within 2.5s of foregrounding was left on an app that
    // never updated again, with no error anywhere.
    //
    // The rule: a signal that REPAIRS state must not share a gate with signals that merely REFRESH it.
    force() { run(); return true; },
    // A SOCKET COMING BACK IS NOT AN ORDINARY ADVISORY SIGNAL, AND THE DEBOUNCE MUST NOT EAT IT.
    // Sim 2026-10-02, item 18. `fire(false)` drops anything that arrives within debounceMs of the last run, on the
    // reasoning that the run just made already covers it. That is true of a radio blip and false here: every REQ
    // that run sent went out BEFORE this socket existed — onto a socket the relay had already killed (a half-open
    // one only finds out when the first write is answered with a reset), or to a relay that was not back yet.
    // So the subscriptions it opened are dead, the new socket has none, and the church-doc hubs stay silent. Seen
    // in a headless browser against a real relay restart: foreground, socket returns 100ms later, signal dropped,
    // services and rotas never arrive.
    // Outside the window this is exactly fire(false) — jittered, collapsed, one run for a congregation. Inside it,
    // one run is deferred to the end of the window instead of being thrown away; the debounce still bounds the
    // rate (never more than one run per window), it just stops discarding the one run that was needed.
    returned() {
      const t = now();
      if (t - last >= debounceMs) return api.fire(false);
      if (pending) return false;                      // a run is already due, and it goes out after this socket exists
      pending = timer(run, debounceMs - (t - last));
      return true;
    },
    cancel() { drop(); },
  };
  return api;
}

function _readableOn(hex) {
  try {
    const h = String(hex).replace('#', '');
    const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6);
    const c = (full.match(/../g) || []).map(x => parseInt(x, 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return L > 0.42 ? '#2A1B12' : '#fff';
  } catch (e) { return '#fff'; }
}
// TEXT-SIZED accent, computed (not hand-tuned per accent, so it also holds for any hex a church picks): start from the colour we want as text and
// move it toward black (light mode) or white (dark mode) in small steps until it reaches 4.6:1 (WCAG AA is 4.5:1) against the worst paper/surface it sits on.
// A colour that already passes is returned unchanged. Used for --clay-text (the Library's install-from-a-file line).
// ALPHA IS IGNORED, on purpose: #rgba and #rrggbbaa are read as their opaque colour (the 4th / 7th-8th digits are dropped). Text is judged and drawn opaque.
function _hexRgb(hex) {
  const h = String(hex).replace('#', '');
  const full = h.length === 3 || h.length === 4 ? h.slice(0, 3).split('').map(c => c + c).join('') : h.slice(0, 6);
  const m = full.match(/../g);
  return m && m.length === 3 ? m.map(x => parseInt(x, 16)) : [194, 90, 56];
}
function _rgbHex(rgb) { return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }
function _lum(rgb) { const c = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
function _ratio(a, b) { const x = _lum(a), y = _lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
function _rgbHsl(rgb) {
  const [r, g, b] = rgb.map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function _hslRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map(n => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
}
function _clayText(baseHex, dark) {
  try {
    const base = _hexRgb(baseHex);
    if (dark) {
      // dark: RAISE LIGHTNESS in HSL, keeping hue and saturation, so a very dark brand (navy) stays navy-blue instead of going grey (mixing toward white would)
      const bg = [33, 27, 19], [h, s, l0] = _rgbHsl(base);
      for (let l = l0; l <= 1.0001; l += 0.01) { const hex = _rgbHex(_hslRgb(h, s, Math.min(1, l))); if (_ratio(_hexRgb(hex), bg) >= 4.6) return hex; }   // ROUND to the hex first, then judge the colour that will really be drawn
      return '#ffffff';
    }
    const bg = [244, 238, 226];                                   // light: --paper #F4EEE2; darken toward black until it reads
    for (let i = 0; i <= 25; i++) {
      const k = i * 0.04, hex = _rgbHex(base.map(v => v * (1 - k)));   // rounded to the hex first, then judged
      if (_ratio(_hexRgb(hex), bg) >= 4.6) return hex;
    }
    return '#000000';
  } catch (e) { return dark ? '#fff' : '#000'; }
}
// the church-brand ink: the brand colour mixed 14% toward black, as --clay-ink is (there in oklab, here in sRGB: close enough for a start colour that is then corrected)
function _brandInk(hex) { const c = _hexRgb(hex); return _rgbHex(c.map(v => v * 0.86)); }
const ACCENTS = {
  clay:   { light: { c: '#C25A38', i: '#A8462A', s: '#F3DECF', d: '#9C4327', on: '#fff' }, dark: { c: '#E68A66', i: '#EE9E7E', s: '#43271B', d: '#C2613B', on: '#2A1B12' } },
  indigo: { light: { c: '#5360D6', i: '#3E49B8', s: '#E2E3F7', d: '#3A43A0' , on: '#fff' }, dark: { c: '#8E97EE', i: '#A6ADF2', s: '#262A52', d: '#5A63C0' , on: '#2A1B12' } },
  teal:   { light: { c: '#1F9488', i: '#147A70', s: '#D2EEEA', d: '#136B62' , on: '#fff' }, dark: { c: '#52C2B4', i: '#6FD0C3', s: '#16403B', d: '#2E9488' , on: '#2A1B12' } },
  berry:  { light: { c: '#C24B7A', i: '#A53A65', s: '#F6D8E4', d: '#9C3A60' , on: '#fff' }, dark: { c: '#E681A8', i: '#EE9BBC', s: '#4A2333', d: '#C25C84' , on: '#2A1B12' } },
};
const READ_FONTS = {
  Newsreader: "'Newsreader', Georgia, serif",
  Lora: "'Newsreader', Georgia, serif",
};

// ── persisted settings (replaces the design-tool tweaks panel) ──
const SETTINGS_DEFAULTS = { dark: false, accent: 'clay', readScale: 1 };
const WALLET_ENABLED = false;   // pilot: the in-app self-custodial wallet (balance/add/withdraw) is parked — members give from their own external wallet. Flip to true when the wallet is intentionally in scope.
function lsGet(key, fallback){ try{ const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }catch(e){ return fallback; } }
// A LOCKED PHONE MUST NOT WRITE THE CHURCH BACK TO DISK. AUDIT-2026-07-29, found on a device: the
// locked-boot wipe ran correctly and the caches reappeared within seconds, because the subscriptions behind
// these callbacks keep running while locked and re-persist through here. The engine's own caches are guarded
// at their six write points; this is the same rule for the app's, at the one place they all pass through.
// Any key naming a church or a member is refused while there is no signing key on the phone — everything
// else (reader settings, the church list, the member's own data) writes exactly as before.
const _IDENT_KEY = /(npub1[02-9ac-hj-np-z]{20,}|[0-9a-f]{64})/i;
function lsCanWrite(key){ try{ return !_IDENT_KEY.test(String(key)) || !!(window.Fellowship && window.Fellowship.myPubkey); }catch(e){ return true; } }
// The reset a CONFIRMED block triggers: drop the blocked church (local forget only — a blocked phone cannot usefully
// tombstone itself and the church already knows), re-point the active church, and send the person to "follow a church"
// exactly as a first run or a leave does. Top-level and dependency-injected so a test can run the real code.
function _applyBlockedReset(cpHex, d) {
  const F = d.F;
  if (!cpHex || !F) return false;
  const same = (c) => { try { return F.toPub(c.npub || c.id) === cpHex; } catch (e) { return false; } };
  const gone = d.churches.filter(same);
  const remaining = d.churches.filter(c => !same(c));
  gone.forEach(c => { try { F.forgetChurch(c.npub || c.id); } catch (e) {} });
  d.setChurches(cs => cs.filter(c => !same(c)));
  const next = (remaining.find(c => c.npub) || remaining[0] || {}).id || null;
  d.setActiveChurch(next); d.lsSet('trinityone.activeChurch', next);
  if (!(remaining.find(c => c.id === next) || {}).npub) d.openFollow();   // same test as promptFollowChurch
  // { error: true } so this lingers long enough to READ (6s, not the 1.9s tick) and draws a shield, not a
  // green check — losing access is not a success. The sentence carries no failure word, so toastKind() would
  // otherwise class it 'ok'. Owner, 2026-10-14: the reset message flashed by before it could be read.
  d.toast('Your church has removed your access, so this phone no longer follows it.', { error: true });
  try { F.ackAmBlocked(); } catch (e) {}
  return true;
}
function lsSet(key, val){ if(!lsCanWrite(key)) return; try{ localStorage.setItem(key, JSON.stringify(val)); }catch(e){} }
// ── where the reader was ──
// 2026-09-21, owner on the Pixel after an update: "it didn't keep my reading position". It never did — the
// reader opened at John 1 on every launch. The place is written under the translation it was read in, so a
// second translation with a different set of books (a New Testament alone, say) does not inherit a book it
// cannot open; and a saved place is only trusted back if that book is still installed in the translation
// that loads, else the reader starts where it always did. A verse is kept when the reader arrived at one.
const READ_LOC_KEY = (version) => 'trinityone.readLoc.' + String(version || '');
// The last few places read, most recent first, one per book+chapter, capped at 5 — the "Keep reading" list on
// Today. Pure: takes the stored list and the new place, returns the new list. Anything malformed is dropped.
const READ_HISTORY_MAX = 5;
const READ_HISTORY_KEY = (version) => 'trinityone.readHistory.' + String(version || '');
// B6 ?push=msgs: the background reader's PRE-SYNC cursor records, snapshotted at script evaluation —
// before this session's hub saves or DM-seen writes can advance them — so the notification tap can tell
// which conversations are newer than what the reader counted against (fellowship.src.js writes these;
// bg-entry.js readerCursor reads the same three). Sinces only, nothing else is kept.
const _pushPreCursors = (() => {
  const out = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (/^trinityone\.(docshub|memhub|dmseen)\./.test(k || '')) { try { out[k] = (JSON.parse(localStorage.getItem(k)) || {}).since || 0; } catch (e) {} }
    }
  } catch (e) {}
  return out;
})();
function pushReadHistory(list, loc) {
  const ok = (e) => e && Number.isInteger(Number(e.book)) && Number.isInteger(Number(e.chap)) && Number(e.chap) >= 1;
  if (!ok(loc)) return Array.isArray(list) ? list : [];
  const entry = loc.verse ? { book: Number(loc.book), chap: Number(loc.chap), verse: loc.verse } : { book: Number(loc.book), chap: Number(loc.chap) };
  const rest = (Array.isArray(list) ? list : []).filter(e => ok(e) && !(Number(e.book) === entry.book && Number(e.chap) === entry.chap));
  return [entry].concat(rest).slice(0, READ_HISTORY_MAX);
}
function resolveStartLoc(saved, books, maxChapter, fallback) {
  const s = saved && typeof saved === 'object' ? saved : null;
  if (!s) return fallback;
  const book = Number(s.book), chap = Number(s.chap);
  if (!Number.isInteger(book) || !Number.isInteger(chap) || chap < 1) return fallback;
  let installed = []; try { installed = books() || []; } catch (e) { return fallback; }
  if (!installed.includes(book)) return fallback;
  let max = 0; try { max = Number(maxChapter(book)); } catch (e) {}
  if (Number.isFinite(max) && max >= 1 && chap > max) return fallback;
  const verse = Number(s.verse);
  return Number.isInteger(verse) && verse >= 1 ? { book, chap, verse } : { book, chap };
}
// WHEN THE ACTIVE TRANSLATION CHANGES, where should the reader open? If the book you're on exists in the target
// translation, return null — carry the current passage so comparing translations stays on the same verse. If it
// does NOT (a story collection, whose reserved book is >= 1001; or a partial / NT-only translation that lacks this
// book), return where you last left off in the target (its per-version saved loc), validated + clamped to that
// translation by resolveStartLoc, else a safe fallback (its default location if that book exists there, else its
// first book). Pure + lifted for the keep-reading-spot test.
function locOnVersionSwitch(loc, vbooks, savedLoc, maxChapter, defaultLoc) {
  if (!vbooks || !vbooks.length) return null;
  if (loc && vbooks.indexOf(loc.book) >= 0) return null;
  const fb = (defaultLoc && vbooks.indexOf(defaultLoc.book) >= 0) ? defaultLoc : { book: vbooks[0], chap: 1 };
  return resolveStartLoc(savedLoc, () => vbooks, maxChapter, fb);
}
// perf #10: merge a delivered kind-0 church profile into the church list, returning the SAME array reference when
// nothing actually changed. The old callbacks did `cs.map(...)` unconditionally → a fresh array on every profile
// re-delivery (incl. per-relay + reconnect), which re-ran the ~9 church-doc subscription effects keyed on `churches`
// — a teardown/reopen storm at startup. Compares scalars by === and object fields (features/rules) by value.
function _mergeChurchProfile(cs, id, p){
  const i = cs.findIndex(x => x.id === id); if (i < 0) return cs;
  const x = cs[i];
  const next = { ...x, name: p.name || x.name,
    channel: p.channel != null ? p.channel : x.channel, audioFeed: p.audioFeed != null ? p.audioFeed : x.audioFeed,
    lnaddr: p.lud16 != null ? p.lud16 : x.lnaddr, giving: p.giving != null ? p.giving : x.giving,
    picture: p.picture != null ? p.picture : x.picture, banner: p.banner != null ? p.banner : x.banner,
    bannerFade: p.bannerFade != null ? p.bannerFade : x.bannerFade, accent: p.accent != null ? p.accent : x.accent, titleColor: p.titleColor != null ? p.titleColor : x.titleColor,
    mainColor: p.mainColor != null ? p.mainColor : x.mainColor,   // the church's MAIN colour (2026-11-12); churchMainColor() validates it at every render
    cardColor: p.cardColor != null ? p.cardColor : x.cardColor,
    features: p.features != null ? p.features : x.features, rules: p.rules != null ? p.rules : x.rules,
    initials: (p.name || x.name || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase() };
  const same = (a, b) => a === b || (a && b && typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));
  let changed = false; for (const k in next) if (!same(next[k], x[k])) { changed = true; break; }
  if (!changed) return cs;
  const out = cs.slice(); out[i] = next; return out;
}
// BEGIN global-bookmark-tags
// Rename (newTag = text) or delete (newTag = null) ONE tag on EVERY bookmark that carries it. Writes through MD.put,
// the same path as ctx.setBookmarkTags; only bookmarks whose tags actually change are written. Tags are stored
// trimmed + lower-cased (as BookmarkTagEditor does), compared as text; renaming onto a tag the bookmark already has
// merges them (no duplicate). Returns how many bookmarks were changed.
function retagBookmarks(MD, oldTag, newTag) {
  const o = String(oldTag == null ? '' : oldTag);
  const n = newTag == null ? null : String(newTag).trim().toLowerCase();
  if (!o || n === '' || n === o) return 0;
  let changed = 0;
  MD.list('bookmarks').forEach(b => {
    const cur = Array.isArray(b.tags) ? b.tags.filter(Boolean).map(String) : [];
    if (cur.indexOf(o) < 0) return;
    const mapped = n == null ? cur.filter(t => t !== o) : cur.map(t => (t === o ? n : t));
    MD.put('bookmarks', { ...b, tags: mapped.filter((t, i) => mapped.indexOf(t) === i) });
    changed++;
  });
  return changed;
}
// END global-bookmark-tags
function useSettings(){
  const [s, setS] = useA(() => Object.assign({}, SETTINGS_DEFAULTS, lsGet('trinityone.settings', {})));
  const set = (k, v) => setS(prev => { const n = { ...prev, [k]: v }; lsSet('trinityone.settings', n); return n; });
  return [s, set];
}
// subscribe a component to the engine (module load / active-version changes)
function useBible(){
  const [, force] = useA(0);
  useAE(() => window.Bible.subscribe(() => force(x => x + 1)), []);
  return window.Bible;
}

// ── share verse card ──
// The verse as shareable text. The share/save buttons on this card used to be decorative — they toasted
// "Saved to Photos" / "Card ready to share" and did nothing at all. Sharing the words is what a member
// actually wants, and unlike rendering the card to an image it needs no extra library.
function verseShareText(v) { if (!v) return ''; const t = String(v.text || '').trim(); const r = String(v.ref || '').trim(); return r ? (t + '\n\n' + r) : t; }
function verseShareUrl(v) {
  if (!v || !v.text) return '';
  var FS = window.Fellowship, relays = FS && FS.relays;
  if (!relays || !relays.length) return '';
  var base = String(relays[0]).replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/relay\/?$/, '').replace(/\/+$/, '');
  if (!base) return '';
  var p = new URLSearchParams(); p.set('r', String(v.ref || '')); var tt = String(v.text || ''); p.set('t', tt.length > 220 ? tt.slice(0, 220) : tt); if (v.version) p.set('v', v.version);
  return base + '/v?' + p.toString();
}
function verseShareFull(v) { var t = verseShareText(v); var u = verseShareUrl(v); return u ? t + '\n\n' + u : t; }
// ShareCard and CARD_STYLES live in app/share-app.jsx (loaded before this file), where a test can draw them.

// ── devotional overlay ──
function DevotionalView({ open, onClose, ctx }) {
  const d = window.TrinityData.DEVOTIONAL;
  const cardC = (typeof churchCardColor === 'function') ? churchCardColor(ctx.church) : null;
  const onCard = cardC ? churchOnColor(cardC) : '#fff';
  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', background: cardC ? churchCardGradient(cardC, 160) : 'linear-gradient(160deg, #6BA17C, #3C6E57)', color: onCard, position: 'relative', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', right: -24, top: -10, opacity: .18 }}><Icon name="sun" size={150} stroke={1.3} color={onCard} /></div>
        <div style={{ padding: '10px 18px 24px', position: 'relative' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <button onClick={onClose} aria-label="Close this devotional" style={{ width: 40, height: 40, borderRadius: 13, border: 'none', background: 'rgba(255,255,255,.2)',
              color: onCard, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="chevL" size={20} color={onCard} /></button>
            <button onClick={() => ctx.openShareSheet({ type: 'devotional', title: d.title, ref: d.ref, series: d.series, excerpt: (d.body && d.body[0]) || '' })}
              aria-label="Share this devotional"
              style={{ width: 40, height: 40, borderRadius: 13, border: 'none', background: 'rgba(255,255,255,.2)',
              color: onCard, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="share" size={18} color={onCard} /></button>
          </div>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', opacity: .9, marginTop: 16 }}>{d.series} · {d.day}</div>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 29, fontWeight: 700, margin: '6px 0 8px', lineHeight: 1.08 }}>{d.title}</h1>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, background: 'rgba(255,255,255,.2)', padding: '5px 12px', borderRadius: 999, fontSize: 13, fontWeight: 700 }}>
            <Icon name="read" size={15} color={onCard} /> {d.ref} · {d.read}</div>
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '22px 22px 30px' }}>
        {d.body.map((para, i) => (
          <p key={i} style={{ fontFamily: 'var(--font-read)', fontSize: 18.5, lineHeight: 1.66, color: 'var(--ink)', margin: '0 0 16px', textWrap: 'pretty' }}>{para}</p>
        ))}
        <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 20, padding: 20, marginTop: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--clay)', fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
            <Icon name="pen" size={16} /> REFLECT</div>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 18, lineHeight: 1.55, color: 'var(--ink)', margin: '0 0 14px', fontStyle: 'italic' }}>{d.prompt}</p>
          <button onClick={() => { onClose(); ctx.go('library'); ctx.toast('Opening journal'); }} style={{
            border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', padding: '11px 18px', borderRadius: 13,
            fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Write a reflection</button>
        </div>
        <button onClick={() => { onClose(); ctx.toast('Day 4 complete · streak 13'); }} style={{
          width: '100%', marginTop: 16, padding: 15, borderRadius: 16, border: '1.5px solid var(--clay)', background: 'transparent',
          color: 'var(--clay)', fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Icon name="check" size={18} stroke={2.4} /> Mark complete</button>
      </div>
    </Overlay>
  );
}

// ── empty state: choose / download a Bible module ──
// while the first Bible downloads, sit with a word about waiting (KJV, public domain)
const PATIENCE_VERSES = [
  { t: 'But they that wait upon the LORD shall renew their strength; they shall mount up with wings as eagles; they shall run, and not be weary.', r: 'Isaiah 40:31' },
  { t: 'Rest in the LORD, and wait patiently for him.', r: 'Psalm 37:7' },
  { t: 'Be still, and know that I am God.', r: 'Psalm 46:10' },
  { t: 'Wait on the LORD: be of good courage, and he shall strengthen thine heart.', r: 'Psalm 27:14' },
  { t: 'Let us run with patience the race that is set before us.', r: 'Hebrews 12:1' },
  { t: 'In your patience possess ye your souls.', r: 'Luke 21:19' },
];

// Is this failure really "no connection"? Don't ask navigator.onLine: in the Capacitor WebView it stays TRUE
// with the radio physically off (verified on-device 2026-07-19, airplane mode), which made the offline hint
// below unreachable in the APK — a member with no signal got a raw technical error instead of being told to
// connect. Treat a network-SHAPED failure as the signal instead. That's also truer on the web, where onLine is
// `true` behind a captive portal or against a dead host while nothing can actually load.
const NETWORK_ERROR_RE = /failed to fetch|load failed|networkerror|net::|err_(internet|network|name|connection|address|timed)|timed? ?out|connection (refused|reset|closed)|unable to resolve/i;
const looksOffline = (error) =>
  (typeof navigator !== 'undefined' && navigator.onLine === false) || NETWORK_ERROR_RE.test(String(error || ''));

function EmptyState({ loading, error, onBrowse }) {
  const [verse] = useA(() => PATIENCE_VERSES[Math.floor(Math.random() * PATIENCE_VERSES.length)]);
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '0 34px', animation: 'trinityFade .5s ease both' }}>
      <div style={{ width: 76, height: 76, borderRadius: 24, background: 'linear-gradient(155deg, var(--clay), var(--clay-deep))',
        display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'var(--shadow-lg)', marginBottom: 22 }}>
        <Icon name="read" size={38} color="#fff" />
      </div>
      {loading ? (
        <React.Fragment>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 20, lineHeight: 1.5, color: 'var(--ink)', margin: '0 0 10px', maxWidth: 460, textWrap: 'pretty' }}>“{verse.t}”</p>
          <div style={{ fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: 700, color: 'var(--clay)', letterSpacing: '.3px', marginBottom: 26 }}>{verse.r}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--ink-3)', fontWeight: 700, fontSize: 14 }}>
            <div style={{ width: 18, height: 18, borderRadius: 999, border: '2.5px solid var(--clay-soft)', borderTopColor: 'var(--clay)', animation: 'trinitySpin .8s linear infinite' }} /> Bringing in your Bible…
          </div>
        </React.Fragment>
      ) : (
        <React.Fragment>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 27, fontWeight: 700, margin: '0 0 8px', letterSpacing: '-.4px' }}>A quiet place to read.</h1>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 17, lineHeight: 1.55, color: 'var(--ink-2)', margin: '0 0 26px', textWrap: 'pretty' }}>
            Add a translation to begin — the Berean Standard Bible downloads in moments, or browse 1,000+ more.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 13 }}>
            <button onClick={onBrowse} style={{
              display: 'inline-flex', alignItems: 'center', gap: 10, border: 'none', cursor: 'pointer',
              background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 16,
              padding: '15px 26px', borderRadius: 16, boxShadow: 'var(--shadow-lg)' }}>
              <Icon name="plus" size={20} color="#fff" /> Browse translations
            </button>
            <button onClick={() => window.Bible.pickFile()} style={{
              border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-2)',
              fontFamily: 'var(--font-ui)', fontWeight: 600, fontSize: 14 }}>
              or install a Bible from a file
            </button>
          </div>
        </React.Fragment>
      )}
      {error ? <p style={{ color: 'var(--clay-ink)', fontSize: 13, marginTop: 18, fontWeight: 600, lineHeight: 1.5 }}>
        {looksOffline(error)
          ? 'You appear to be offline. Connect to the internet and your Bible will download automatically.'
          : error}
      </p> : null}
      <p style={{ fontFamily: 'var(--font-ui)', fontSize: 12.5, color: 'var(--ink-3)', marginTop: 26 }}>Everything stays on this device — nothing is uploaded.</p>
    </div>
  );
}

// ── "Halo" boot splash: logo reveal, auto-dismiss (tap to skip) ──
function Splash({ onDone, ready }) {
  const [minDone, setMinDone] = useA(false);
  const [fading, setFading] = useA(false);
  useAE(() => {
    const a = setTimeout(() => setMinDone(true), 1900);   // let the logo animation finish before we allow dismissal
    const b = setTimeout(() => setFading(true), 4500);    // hard cap — never hang the splash even if data is slow
    return () => { clearTimeout(a); clearTimeout(b); };
  }, []);
  useAE(() => { if (ready && minDone) setFading(true); }, [ready, minDone]);   // dismiss once the church's cards are loaded
  useAE(() => { if (fading) { const t = setTimeout(onDone, 450); return () => clearTimeout(t); } }, [fading]);   // play the fade, then remove
  return (
    <div className={"to-splash" + (fading ? " sp-fade" : "")} onClick={() => setFading(true)}>
      <svg className="sp-mark" viewBox="0 0 100 100" aria-label="TrinityOne">
        <path className="sp-arc a1" d="M81.2 67.9 A36 36 0 0 1 31.3 80.7" />
        <path className="sp-arc a2" d="M18.8 68.0 A36 36 0 0 1 32.7 18.4" />
        <path className="sp-arc a3" d="M49.9 14.0 A36 36 0 0 1 86.0 50.8" />
        <circle className="sp-spark" cx="50" cy="50" r="6.5" />
      </svg>
      <div className="sp-wm">Trinity<span className="one">One</span></div>
      <div className="sp-tag">Read · Gather · Share</div>
      <div className="sp-sub">Study Bible</div>
    </div>
  );
}

// The featured (pinned) sermon as it should be SHOWN: the pin document, with the title taken from the church's
// current sermon list when that list holds the same sermon. Only the title is overlaid: a sermon edited in the
// console keeps its id, sha256 and hosts (a re-upload is a new sermon), so the title is the one field that goes
// stale in the pin. A pin whose sermon is not in the list (not arrived yet, or removed) is shown as pinned.
// Callers: App's `pinnedSermon` below (the Today card, the bell entry); nothing else.
function featuredSermonNow(pin, sermons) {
  if (!pin || !pin.sha256) return pin;
  const cur = (sermons || []).find(x => x && x.id === pin.id && x.title);
  return cur && cur.title !== pin.title ? { ...pin, title: cur.title } : pin;
}

// A NETWORK'S PUBLIC PROFILE, AS THE MEMBER APP MAY USE IT (Networks, member step 1, 2026-11-19).
// `e` is a raw kind-0 event from Fellowship.subscribeNetworkProfile; `networkPub` is the hex key the church's network:<pub> document named.
// Answers { name, shortName, at } or null. ONLY a profile signed by that very key counts: a network's title on a member's screen must not be
// something a stranger (or a relay answering with somebody else's kind-0) can choose. `short_name` is the tab title the network steward set
// (console: Network identity -> Short name); it is capped here as well as where it is written, at 16 characters.
// Callers: App's network-profile effect only.
// How long the network child gate waits before asking again after an 'unknown' (see App's minorStanding effect). Two retries, then the
// next reconnect (connTick) asks again.
const NET_STANDING_RETRY_MS = [3000, 12000];

function netProfileOf(e, networkPub) {
  if (!e || e.kind !== 0 || !networkPub || e.pubkey !== networkPub) return null;
  let c = null; try { c = JSON.parse(e.content || ''); } catch { return null; }
  if (!c || typeof c !== 'object') return null;
  return { name: netClipText(c.name, 80, 240), shortName: netClipText(c.short_name, 16, 64), at: e.created_at || 0 };
}
// The name-cleaning regex (see netClipText), built once. Same text as Steward.netShortName and the console field.
function netClipRe() {
  if (netClipRe._re) return netClipRe._re;
  let re;
  try {
    // Unicode property escapes need Chrome 64+. Built from a STRING inside try, never written as a regex literal: a literal the engine cannot
    // parse is a SyntaxError for the WHOLE file (the packaged builds ship this text as-is), a string just throws here and we fall back.
    re = new RegExp('(\\u{1F3F4}\\u{E0067}\\u{E0062}(?:\\u{E0065}\\u{E006E}\\u{E0067}|\\u{E0073}\\u{E0063}\\u{E0074}|\\u{E0077}\\u{E006C}\\u{E0073})\\u{E007F})|(?![\\u200C\\u200D\\uFE0F])[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u2800\\p{Default_Ignorable_Code_Point}\\p{Cf}]', 'gu');
  } catch (e) {
    // the same sets as explicit ranges, no \p and no u flag (astral ranges as surrogate pairs)
    re = new RegExp('(\\uD83C\\uDFF4\\uDB40\\uDC67\\uDB40\\uDC62(?:\\uDB40\\uDC65\\uDB40\\uDC6E\\uDB40\\uDC67|\\uDB40\\uDC73\\uDB40\\uDC63\\uDB40\\uDC74|\\uDB40\\uDC77\\uDB40\\uDC6C\\uDB40\\uDC73)\\uDB40\\uDC7F)|(?![\\u200C\\u200D\\uFE0F])(?:[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u00AD\\u034F\\u0600-\\u0605\\u061C\\u06DD\\u070F\\u0890\\u0891\\u08E2\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\u2800\\u3164\\uFE00-\\uFE0F\\uFEFF\\uFFA0\\uFFF0-\\uFFFB]|\\uD804[\\uDCBD\\uDCCD]|\\uD82F[\\uDCA0-\\uDCA3]|\\uD834[\\uDD73-\\uDD7A]|\\uD80D[\\uDC30-\\uDC3F]|[\\uDB40-\\uDB43][\\uDC00-\\uDFFF])', 'g');
  }
  return (netClipRe._re = re);
}
// A network-chosen string made safe to show as one short line: zero-width and bidi-control characters removed (they let a name look like
// another, or reverse the text around it -- C0/C1 controls (except tab/newline, which become a space), U+00AD, U+034F, U+061C, U+115F, U+1160, U+180E, U+200B, U+200E-200F, U+202A-202E, U+2060-206F, U+2800, U+3164, U+FE00-FE0E (variation selectors; U+FE0F is KEPT, it is the emoji form), U+FEFF, U+FFA0 and every other Default_Ignorable_Code_Point / Cf character (tag characters, interlinear annotation, musical and hieroglyph format controls included); ONLY the England, Scotland and Wales flags (U+1F3F4 + tags gbeng/gbsct/gbwls + U+E007F) are KEPT; any other flag-shaped run loses its tag characters, stray tag characters are not; U+200C/200D are KEPT: they join emoji sequences and some scripts), whitespace collapsed, then capped at `n`
// user-perceived characters (grapheme clusters via Intl.Segmenter where the WebView has it, else code points). The same rule as the console's
// Steward.netShortName. Callers: netProfileOf.
function netClipText(v, n, units) {
  const s = String(v == null ? '' : v).replace(netClipRe(), (m, flag) => flag || '').replace(/\s+/g, ' ').trim();
  let parts = null;
  try { if (typeof Intl !== 'undefined' && Intl.Segmenter) parts = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), x => x.segment); } catch (e) { parts = null; }
  // and a CODE-UNIT ceiling as well: one grapheme can be any length (zalgo, a long ZWJ chain), so `n` graphemes alone bound nothing
  let out = '';
  for (const g of (parts || Array.from(s)).slice(0, n)) { if (out.length + g.length > (units || 64)) break; out += g; }
  return out.trim();
}

function App() {
  const [t, setTweak] = useSettings();
  const Bible = useBible();
  const tabParam = new URLSearchParams(location.search).get('tab');
  // 4 tabs (today/read/chat/library); Plans is a view inside Read, Search is an overlay
  const [readView, setReadView] = useA(tabParam === 'plans' ? 'plans' : 'bible');  // 'bible' | 'plans'
  const [searchOpen, setSearchOpen] = useA(tabParam === 'search');
  const [tab, setTab] = useA(() => {
    if (tabParam === 'plans') return 'read';
    return ['today', 'read', 'chat', 'library'].includes(tabParam) ? tabParam : 'today';
  });
  const [toastMsg, setToastMsg] = useA('');
  const toastTimer = useAR();

  // reading location + active version (lifted so Today/Search can navigate)
  const [loc, setLoc] = useA(null);
  const [planRead, setPlanRead] = useA(null);   // { plan, day } while the reader was opened FROM a plan day; PlanReadBar shows only while the reader is still on that day's passage
  // On boot the reader opens where this member left off in the translation that loaded (resolveStartLoc,
  // above), else at the translation's default. Every later navigation — the reader's own controls, gotoRef
  // from Search / a plan / the notes panel, openPlanDay — goes through setLoc after this and so wins over the
  // saved place, and is itself the next place saved.
  useAE(() => {
    if (!Bible.loaded || loc) return;
    setLoc(resolveStartLoc(lsGet(READ_LOC_KEY(Bible.activeVersion), null), () => Bible.books(), (b) => Bible.maxChapter(b), Bible.defaultLoc()));
  }, [Bible.loaded]);
  // Written on every change of place (a chapter turned, a book picked, a verse arrived at) — never on a
  // scroll — and again for the newly active translation when the member switches, so whichever loads first
  // next launch finds the same place.
  useAE(() => {
    if (!loc || !Bible.activeVersion) return;
    lsSet(READ_LOC_KEY(Bible.activeVersion), loc.verse ? { book: loc.book, chap: loc.chap, verse: loc.verse } : { book: loc.book, chap: loc.chap });
    lsSet(READ_HISTORY_KEY(Bible.activeVersion), pushReadHistory(lsGet(READ_HISTORY_KEY(Bible.activeVersion), []), loc));
  }, [loc, Bible.activeVersion]);
  // deep-links: ?group=<id> opens a chat room, ?plan=<id> opens a plan
  useAE(() => {
    const sp = new URLSearchParams(location.search);
    if (!Bible.loaded) return;
    const gid = sp.get('group'); if (gid) { const g = window.TrinityData.GROUPS.find(x => x.id === gid) || { id: gid, name: gid, accent: 'var(--clay)', members: 0, prayer: /prayer/i.test(gid) }; setGroup(g); }
    const pid = sp.get('plan'); if (pid) { const p = window.TrinityData.PLANS.find(x => x.id === pid); if (p) setPlan(p); }
    if (sp.get('share')) setShareSheet(window.TrinityData.VOTD);
    const dm = sp.get('dm'); if (dm === 'inbox') setDmInbox(true); else if (dm) setDmPeer(dm);
    // B6: ?push=msgs — the Direct Mode notification tap (DirectPushWorker.postGeneric). The SAME navigation
    // as dm=inbox above; then, if exactly ONE conversation carries messages newer than the reader's
    // pre-sync cursor (_pushPreCursors — what the posted count was counted against), land in that
    // conversation instead. Entirely in-app, post-unlock, like every other launch param in this effect; a
    // new, distinct param name, consumed only here, so follow/invite/dm handlers never see it.
    if (sp.get('push') === 'msgs') {
      setDmPeer(null); dmPeerRef.current = null; setDmInbox(true);
      try {
        const F = window.Fellowship;
        const cp = F && typeof F.subscribeDMs === 'function' && typeof F.churchPub === 'string' ? F.churchPub : '';
        const cur = cp ? Math.max(_pushPreCursors['trinityone.docshub.' + cp] || 0, _pushPreCursors['trinityone.memhub.' + cp] || 0, _pushPreCursors['trinityone.dmseen.' + cp] || 0) : 0;
        if (cur > 0) {
          let latest = [];
          const off = F.subscribeDMs((convos) => { latest = convos || []; });
          setTimeout(() => {
            try { if (off) off(); } catch (e) {}
            const fresh = latest.filter(c => c && c.peer && (c.lastTs || 0) > cur);
            // move only while the member is still on the inbox this tap opened — never yank them off a screen
            if (fresh.length === 1 && dmInboxRef.current && !dmPeerRef.current) { setDmInbox(false); setDmPeer(fresh[0].peer); dmPeerRef.current = fresh[0].peer; }
          }, 2500);
        }
      } catch (e) {}
    }
  }, [Bible.loaded]);
  const version = Bible.activeVersion;

  // shared study state -- now owned by window.MyData (local store, swappable to encrypted Nostr).
  // Seed/migrate once, then re-render whenever the user's data changes.
  const MD = window.MyData;
  const [mdv, setMdv] = useA(0);
  useAE(() => {
    MD.seedIfEmpty(window.TrinityData);
    const off = MD.on(() => setMdv(x => x + 1));
    return off;
  }, []);
  // legacy-shaped projections the reader/screens already consume (keyed by "book.chap.verse")
  const highlights = Object.fromEntries(MD.list('highlights').map(h => [h.ref, h.color]));   // {ref: color}
  const notes = Object.fromEntries(MD.list('notes').map(n => [n.ref, n.text]));               // {ref: text}
  const bookmarks = MD.list('bookmarks').flatMap(b => b.refs || [b.ref]);                        // [ref] — passage bookmarks expand to per-verse entries
  const planProgress = MD.settings.get('plans', {});                                           // planId -> [done days]
  const planLast = MD.settings.get('plansLast', {});                                           // planId -> ms timestamp of the last day marked done
  const devoProgress = MD.settings.get('devos', {});                                            // devoId -> [done days]
  const plansFollowed = MD.settings.get('plansFollowed', []);                                   // discover-plan ids the member added to My Plans
  const plansHidden = MD.settings.get('plansHidden', []);                                       // church-plan ids the member removed from My Plans
  const myPlansList = MD.settings.get('myPlans', []);                                           // plans the member added from a file (app/plan-upload.jsx); device-only, rides the backup


  // overlays
  const [share, setShare] = useA(null);
  const [shareSheet, setShareSheet] = useA(null);   // verse share chooser (image / send to group)
  const [devo, setDevo] = useA(false);
  const [plan, setPlan] = useA(null);
  const [journal, setJournal] = useA(null);
  const [wordOv, setWordOv] = useA(null);
  const [wordHist, setWordHist] = useA([]);   // ids the docked study has moved on from (derivation links push, Back pops)
  const [wordOvVerse, setWordOvVerse] = useA(null);   // { book, chap, v } where the word was tapped (the docked panel shows the original form)
  // desktop only: the member can hide the study pane; remembered on this device. Opening a word study shows it again.
  const [studyPanelOff, _setStudyOff] = useA(() => { try { return localStorage.getItem('trinityone.study-panel-off') === '1'; } catch { return false; } });
  const setStudyPanelOff = (off) => { if (off) { setWordOv(null); setWordOvVerse(null); setWordHist([]); } _setStudyOff(!!off); try { localStorage.setItem('trinityone.study-panel-off', off ? '1' : '0'); } catch {} };
  const [video, setVideo] = useA(null);
  const extraParam = new URLSearchParams(location.search).get('extra');  // 'notif' | 'listen'
  // BLOCKED => RESET TO "FOLLOW A CHURCH" (owner, 2026-10-14), not a dead-end banner. The signal is the engine's
  // CONFIRMED flip (a church-signed blocklist that names this phone's own key) — never a bare "blocked:" refusal
  // string, which several unrelated relay messages share. The handler reads the LATEST render's state through a ref.
  const blockedResetRef = React.useRef(null);
  useAE(function() {
    var F = window.Fellowship; if (!F || !F.subscribeAmBlocked) return;
    return F.subscribeAmBlocked(function(flag, cpHex) { if (flag && blockedResetRef.current) blockedResetRef.current(cpHex); });
  }, []);
  const [notif, setNotif] = useA(extraParam === 'notif');   // notifications overlay
  const [notifSettings, setNotifSettings] = useA(extraParam === 'notifsettings'); // notification settings overlay
  const [currencyOpen, setCurrencyOpen] = useA(extraParam === 'currency'); // currency picker overlay
  const [listen, setListen] = useA(extraParam === 'listen'); // audio Listen overlay
  const [audioBibles, setAudioBibles] = useA(false);   // Audio Bibles download library
  const [audioIncoming, setAudioIncoming] = useA(null); // an audio Bible handed over by "Open with" ({head, reader}); app/install-bible.jsx
  // AUDIO BIBLES AT START-UP (app/audio-store.jsx): the sweep removes what a killed import or remove left behind, then on
  // Android World English moves into app file storage a chapter at a time. Never throws, never blocks the first paint.
  useAE(() => { try { const S = window.TrinityAudioStore; if (S && typeof S.boot === 'function') Promise.resolve(S.boot()).catch(() => {}); } catch (e) {} }, []);
  const concordParam = new URLSearchParams(location.search).get('concord');  // '1' = index, or a Strong's id (e.g. G5457)
  const [concord, setConcord] = useA(concordParam === '1');   // concordance index overlay
  const [allUses, setAllUses] = useA(/^[GH]\d/.test(concordParam || '') ? concordParam : null);  // per-lemma "all uses" (Strong's id)
  // library drill-ins
  const bookParam = new URLSearchParams(location.search).get('book');     // a BOOK_TEXT id, e.g. pilgrim
  const moduleParam = new URLSearchParams(location.search).get('mod');    // a MODULES id, e.g. books
  const collParam = new URLSearchParams(location.search).get('coll');     // a COLLECTIONS id, e.g. highlights|prayer
  const [module, setModule] = useA(() => window.TrinityData.MODULES.find(m => m.id === moduleParam) || null);
  const [collection, setCollection] = useA(() => window.TrinityData.COLLECTIONS.find(c => c.id === collParam) || null);  // saved-items collection overlay
  const [book, setBook] = useA(() => (window.TrinityData.MODULE_ITEMS.books || []).find(b => b.id === bookParam) || null);
  const [journalEditor, setJournalEditor] = useA(null);  // null | {} (new) | entry (edit)
  const journalEntries = MD.list('journal');
  const storeParam = new URLSearchParams(location.search).get('store'); // 'featured' | 'language'
  const [store, setStore] = useA(!!storeParam);
  const [storeView, setStoreView] = useA(null);   // 'featured' | 'language' when opened programmatically
  const [storeCat, setStoreCat] = useA(null);      // limit the store to one catalog category (e.g. 'dictionaries')
  const helpParam = new URLSearchParams(location.search).get('help');   // index | backup | <articleId>
  const [help, setHelp] = useA(helpParam || null);
  const idParam = new URLSearchParams(location.search).get('id');   // profile|recovery|invite|relays|newid|member
  const followParam = new URLSearchParams(location.search).get('follow');   // follow a church by its npub
  const inviteParam = new URLSearchParams(location.search).get('invite')     // a steward/guardian invite: adopt a ready-made identity + join
    || (() => { try { return new URLSearchParams((location.hash || '').replace(/^#/, '')).get('invite'); } catch (e) { return null; } })();   // SECURITY-AUDIT-2026-07-18: also accept the seed from the URL fragment (#invite=), which never hits the server; ?invite= still accepted for old links
  const churchParam = new URLSearchParams(location.search).get('church');   // '1' / 'follow' opens the switcher
  const dmParam = new URLSearchParams(location.search).get('dm');   // inbox | <peer pubkey> (verification deep-link)
  const servingParam = new URLSearchParams(location.search).get('serving');   // '1' opens the Serving overlay
  const pushParam = new URLSearchParams(location.search).get('push');   // 'msgs': the Direct Mode notification tap lands on the messages (B6)
  const deepLinked = storeParam || tabParam || helpParam || concordParam || bookParam || moduleParam || collParam || churchParam || extraParam || idParam || followParam || inviteParam || dmParam || servingParam || pushParam;   // any deep-link skips splash/onboarding
  const [showSplash, setShowSplash] = useA(!deepLinked);
  const [bootReady, setBootReady] = useA(false);   // true once the church's core data has arrived — holds the splash until the cards are ready
  const onboardParam = new URLSearchParams(location.search).get('onboard');
  const [showOnboarding, setShowOnboarding] = useA(
    onboardParam === '1' || (!lsGet('trinityone.onboarded', false) && (!deepLinked || !!followParam))   // a FOLLOW link is the moment a NEW member sets up → show the wizard. An INVITE link (guardian→child, or a steward's Set up accounts slip) adopts a handed-over, already-named identity, so it must NOT re-onboard. An already-onboarded profile always skips it.
  );
  // identity surfaces (ProfileSheet hub + the focused sheets)
  const [profile, setProfile] = useA(idParam === 'profile');
  const [memberInDM, setMemberInDM] = useA(false);   // the card was opened from inside the DM thread with that same person
  const [member, setMember] = useA(null);   // the pubkey of the member whose card is open (was a dev-only MEMBERS.River object; ?id=member no longer seeds one)
  const [idSheet, setIdSheet] = useA(['recovery', 'invite', 'relays'].includes(idParam) ? idParam : null);
  const [newId, setNewId] = useA(idParam === 'newid');
  const [walletSheet, setWalletSheet] = useA(false);   // member wallet hub (balance + add + withdraw)
  const [confirmExit, setConfirmExit] = useA(false);   // hardware-back on Today -> confirm before close
  const [idTick, forceId] = useA(0);           // bumps on identity / profile changes (also re-runs subs that need myPubkey)
  // Optional community PIN: when a PIN is set and not entered this session the identity is locked, the
  // church side is hidden, and the app presents as a plain Bible reader. Tracked live off the identity.
  // LOCKED-NESS IS NOT A ONE-SHOT READING. This sampled TrinityIdentity.isLocked() once, synchronously, at
  // first render — and on native the identity module can still be loading then, so the guard fell through to
  // FALSE, the front-door gate never rendered, and the app opened as if unlocked while holding no identity at
  // all. It then read the relay anonymously. For months that was invisible, because kind-0 was public and
  // every name still resolved; closing that hole (AUDIT-2026-07-27) turned a silent failure into a
  // congregation of nameless people on a screen that looked completely normal. Found on a real phone
  // 2026-07-28. The second clause is the load-bearing one: a PIN blob exists and yet no identity has
  // materialised means we ARE locked, whatever a half-initialised module reports.
  const lockNow = () => {
    const ID = window.TrinityIdentity;
    if (!ID) return false;                                   // module not ready — the poll below re-checks
    if (ID.isLocked && ID.isLocked()) return true;
    if (ID.hasPin && ID.hasPin() && !(window.Fellowship && window.Fellowship.myPubkey)) return true;
    return false;
  };
  const [commLocked, setCommLocked] = useA(lockNow);
  const [commSec, setCommSec] = useA(false);   // the Community-lock sheet (set up / unlock / turn off)
  const [gateEscaped, setGateEscaped] = useA(false);   // "read the Bible without unlocking" — hides the front-door gate for this session (identity stays locked)
  useAE(() => {
    const refreshLock = () => setCommLocked(lockNow());
    const h = () => { forceId(x => x + 1); refreshLock(); };
    window.addEventListener('trinity-identity', h);
    window.addEventListener('trinity-identity-lock', h);
    window.addEventListener('trinity-profiles', h);
    window.addEventListener('trinity-join-state', h);   // a join was accepted / queued / dropped — ctx.joinSent & co are read at render
    // …and re-check for the first few seconds regardless of whether any of those events fire. The events are
    // the fast path; this is the one that catches a module that finished loading after we first looked, which
    // is exactly the case that shipped the app open with no identity. Bounded, then it stops.
    let n = 0;
    const t = setInterval(() => { refreshLock(); if (++n >= 20) clearInterval(t); }, 400);
    return () => { clearInterval(t); window.removeEventListener('trinity-identity', h); window.removeEventListener('trinity-identity-lock', h); window.removeEventListener('trinity-profiles', h); window.removeEventListener('trinity-join-state', h); };
  }, []);
  // forensic hygiene: at a locked boot, wipe any community caches left on disk from a previous session.
  //
  // AUDIT-2026-07-28 F7. This ran ONCE on mount with an empty dependency list, so it read the FIRST-RENDER
  // value of commLocked — the very sample the effect above exists because it is unreliable ("this is the one
  // that catches a module that finished loading after we first looked, which is exactly the case that shipped
  // the app open with no identity"). The lock GATE was fixed to re-check for eight seconds; the wipe beside it
  // was left reading the initial guess, so on the one boot it was written for it did not run at all.
  //
  // Confirmed on a real locked boot (Pixel, 2026-07-29): trinityone.memhub / .members / .membercount /
  // .docshub for the church were all still on disk after the app had settled at the PIN screen.
  //
  // Keyed on commLocked now, and re-armed when it clears, so a mid-session lock wipes too — that is the same
  // path clearCommunityCache's own _k0Seen.clear() was added for.
  const wipedForLock = useAR(false);
  useAE(() => {
    if (!commLocked) { wipedForLock.current = false; return; }   // unlocked → arm again for the next lock
    if (wipedForLock.current) return;
    // RETRY UNTIL THE ENGINE IS THERE, and mark it done only when it actually ran. My first version set the
    // flag before checking window.Fellowship, so a run that arrived before vendor/fellowship.js finished
    // loading recorded itself as "wiped" and never tried again — and keying on commLocked makes that EARLIER
    // render more likely, not less. The device caught it: 11 church-keyed caches still on disk at a locked
    // boot. Returning without the flag is not enough either, because commLocked does not change again, so
    // this effect would never re-fire. Hence a bounded poll.
    let stopped = false;
    const attempt = () => {
      if (stopped || wipedForLock.current) return true;
      // ⚠ A GUESS IS NOT A LOCK, AND THIS USED TO ACT ON ONE. `commLocked` is seeded from lockNow() at
      // FIRST RENDER, and lockNow's first clause is `isLocked()` = `hasEnc() && !sessionMnemonic`. On a
      // "remember me" boot sessionMnemonic arrives only after a SecureStorage round trip, so for one render
      // the app believes a member who never locked IS locked — and this effect destroyed every church cache
      // on them. Offline, the congregation then paints empty with nothing saying why.
      // Item 7 of the 14-day audit, 2026-09-14, and it CORRECTS bf25f49's message and comment, which named
      // the second clause (`hasPin() && !myPubkey`). The first clause is the one that fires.
      // Waiting costs nothing: `settled` is set the moment init() finishes, whichever branch it took, and
      // the bounded poll below is already here for exactly this kind of not-ready-yet. A genuinely locked
      // boot still wipes — one poll later, before anything has been served.
      const ID = window.TrinityIdentity;
      if (!ID || !ID.settled) return false;
      if (!(window.Fellowship && window.Fellowship.clearCommunityCache)) return false;
      wipedForLock.current = true;
      try { window.Fellowship.clearCommunityCache(); } catch (e) {}
      return true;
    };
    if (attempt()) return;
    const t = setInterval(() => { if (attempt()) clearInterval(t); }, 300);
    // ⚠ WHEN THE BUDGET RUNS OUT, WIPE ANYWAY — "we could not find out" is not "the phone is unlocked".
    // `settled` waits on init(), which on a locked boot awaits a SecureStorage read. That read is UNBOUNDED,
    // and this repo has measured a sleeping screen deferring native calls for MINUTES. So a phone whose
    // store answers late used to reach the end of this budget having done nothing, and `commLocked` never
    // changes again while it stays locked — meaning a SEIZED, LOCKED PHONE KEPT EVERY CONGREGATION CACHE.
    // That is AUDIT-2026-07-28 F7, the defect this whole effect exists for, reintroduced by the fix for its
    // opposite. Raised by the audit of 5951edd; the owner's call, 2026-09-15.
    //
    // THE TWO COSTS ARE NOT EQUAL, which is what decides it. Wiping a member who was not really locked costs
    // them a re-download of cached church data — annoying, and everything they own (journal, notes, outbox,
    // their own words, the Bible) is on the keep-list and untouched. NOT wiping a seized phone costs a
    // congregation its member list, its groups and its care notes, to whoever is holding it. This product's
    // stated threat model is lawful compulsion and seizure. So the timeout falls TOWARDS the wipe.
    const give = setTimeout(() => {
      clearInterval(t);
      if (stopped || wipedForLock.current) return;
      if (!(window.Fellowship && window.Fellowship.clearCommunityCache)) return;   // nothing to call: a later boot wipes
      wipedForLock.current = true;
      try { window.Fellowship.clearCommunityCache(); } catch (e) {}
    }, 20000);
    return () => { stopped = true; clearInterval(t); clearTimeout(give); };
  }, [commLocked]);
  // the in-app wallet is the member's, always-on (rides on their key) — boot it once so the balance is
  // ready everywhere (profile hub, Giving tab), independent of any church's giving switch.
  useAE(() => { if (WALLET_ENABLED && window.TrinityWallet) window.TrinityWallet.init().catch(() => {}); }, []);
  // App links (AUDIT-2026-07-24). The manifest now claims https://app.trinityone.church/join, so tapping an
  // invite opens the APP rather than the browser — but Android hands us the URL as an intent, and every join
  // param in this file is read from location.search at mount. Without this the app would open on a blank
  // first-run and silently drop the invite, which is worse than the browser path it replaced.
  //
  // We re-enter the app with just the join params in the query, which reloads the local page and lets the
  // EXISTING follow/invite/name/relay handling run unchanged — no second implementation to keep in sync.
  useAE(() => {
    // AUDIT 2026-07-25. `invite` is NOT here, deliberately: it carries a 12-word seed and `?invite=` triggers
    // importMnemonic(), i.e. it REPLACES the device identity. Nothing in the product ever builds /join?invite= —
    // inviteUrlFor() puts the seed in the URL FRAGMENT at the root path precisely so it never persists — so the
    // only party who could produce one is an attacker, and the app-link made it a single tap into the native app
    // rather than a browser tab. `relayname` IS here: a self-hosted church behind a free tunnel gets a new URL
    // each restart, so a printed invite's ?relay= goes stale and the stable name is the only recovery. Dropping
    // it made the app path strictly worse than the browser path it replaced (member joins, sees nothing, ever).
    const JOIN_KEYS = ['follow', 'name', 'relay', 'relayname', 'c'];
    const APP_HOSTS = ['app.trinityone.church', 'trinityone.church'];   // must mirror the manifest's claimed hosts EXACTLY (scripts/qr-links-open-the-app.test.mjs runs both sides)
    const safeQuery = (url) => {
      let u; try { u = new URL(url); } catch (e) { return null; }
      // Scheme + host, not just path. MainActivity is exported and Capacitor hands us getData() from ANY launch
      // intent with no host check, so without this any installed app could fire a crafted intent at us with zero
      // permissions and no user interaction, and have it treated as a real invite.
      if (u.protocol !== 'https:' || !APP_HOSTS.includes(u.host)) return null;
      // The paths here mirror the manifest's claims, nothing more. pathPrefix="/join" also matches the real
      // assets /join.html and /join.js — accept those too, or tapping a /join.html invite opens the app and
      // silently discards the invite, the exact failure this feature exists to remove. The ROOT path is
      // claimed (and so accepted) on the APP host only: every member-side QR — invite-a-friend (joinLinkFor),
      // the guardian→child handoff and the Set up accounts slips (…#invite=) — encodes `/?follow=…` there.
      // The marketing apex's root is NOT claimed, so it is NOT accepted: a crafted intent must get exactly
      // what a real tapped link gets, which for trinityone.church/ is nothing.
      const isJoin = /^\/join(\.html|\.js)?\/?$/.test(u.pathname);
      const isRoot = u.pathname === '/' && u.host === 'app.trinityone.church';
      if (!isJoin && !isRoot) return null;
      const out = new URLSearchParams();
      for (const k of JOIN_KEYS) {
        const v = u.searchParams.get(k);
        if (!v) continue;
        if (k === 'relay' && !/^wss:\/\//i.test(v)) continue;   // encrypted transport only (NOT a trust check)
        out.set(k, v);
      }
      if (!out.get('follow')) return null;
      // A handed-over account (guardian→child handoff, Set up accounts slip) carries its 12-word seed in the
      // URL FRAGMENT — #invite=…, never the query (SECURITY-AUDIT-2026-07-18: a fragment never crosses the
      // wire). Re-entering the app without it turned a scanned slip into a plain join and silently dropped
      // the handed account — worse than the browser path this replaces. Carry it through REBUILT, not passed
      // through: only the `invite` key, re-encoded, so a crafted fragment can smuggle nothing else. The query
      // key `?invite=` stays refused (AUDIT 2026-07-25) — nothing in the product builds it. Adoption on the
      // other side is NOT silent: app.jsx confirms with the member before importMnemonic (L4, 2026-07-06),
      // same dialog a browser-opened slip gets.
      let frag = '';
      try {
        const inv = new URLSearchParams((u.hash || '').replace(/^#/, '')).get('invite');
        if (inv) frag = '#invite=' + encodeURIComponent(inv);
      } catch (e) {}
      return { q: out.toString(), frag };
    };
    // B6: the Direct Mode notification tap. DirectPushWorker.postGeneric sets ACTION_VIEW + exactly this
    // URI (https://app.trinityone.church/?push=msgs), so it arrives here like any launch URL — on a cold
    // start through getLaunchUrl (replay-deduped below), on a warm app through appUrlOpen. Same scheme+host
    // refusal as an invite (any installed app can fire a crafted intent at MainActivity); the token is
    // static and NOTHING else is read off the URL — no count, no sender, no church.
    const pushQuery = (url) => {
      let u; try { u = new URL(url); } catch (e) { return null; }
      if (u.protocol !== 'https:' || !APP_HOSTS.includes(u.host)) return null;   // merge: App Links replaced APP_HOST with the claimed-hosts list
      return u.searchParams.get('push') === 'msgs' ? 'push=msgs' : null;
    };
    // `replay` = this URL came from getLaunchUrl(), which keeps returning the SAME url after we navigate, so it
    // must be de-duplicated or the app reload-loops on a cold start. An appUrlOpen event is the opposite: it
    // fires because the member just tapped a link THIS INSTANT, so it must always be honoured.
    // Found by testing on hardware: tap an invite, skip setup (which discards the deferred join), tap the same
    // invite again — and nothing happened at all, because the dedupe had already consumed it. No message, no
    // wizard, no church. The member's only escape was to force-quit the app.
    const apply = (url, replay) => {
      const r = safeQuery(url);
      // an invite/join link (with its fragment), or the notification's bare push=msgs token (B6)
      const q = r ? r.q : pushQuery(url);
      if (!q) return;
      const frag = (r && r.frag) || '';
      // getLaunchUrl keeps returning the same URL after we reload, so remember what we've handled or the app
      // reload-loops forever on a cold start from a link. Store a HASH, never the URL: a link can carry
      // credential-grade material, and this slot is never cleared (SECURITY-AUDIT-2026-07-06 L3 moved the seed
      // out of persisted storage for exactly this reason). Keep the last few so tapping link A then link B
      // doesn't re-apply A on the next load.
      const h = (() => { let x = 5381; for (let i = 0; i < url.length; i++) x = ((x << 5) + x + url.charCodeAt(i)) | 0; return String(x); })();
      try {
        const seen = (sessionStorage.getItem('trinityone.handledLinks') || '').split(',').filter(Boolean);
        if (replay && seen.includes(h)) return;   // only the launch-URL replay is de-duplicated
        if (!seen.includes(h)) sessionStorage.setItem('trinityone.handledLinks', [...seen, h].slice(-5).join(','));
      } catch (e) {}
      const cur = location.search.replace(/^\?/, '');
      if (cur === q && (location.hash || '') === frag) return;   // already showing this invite
      // location.search assignment would drop (or mangle) the fragment, so navigate explicitly. Two slips can
      // share every query param and differ only in #invite= — a hash-only change does NOT reload the page, so
      // the mount-time invite reader would never see the second seed; force the reload in that one case.
      const hashOnly = cur === q;
      location.href = location.pathname + '?' + q + frag;
      if (hashOnly) { try { location.reload(); } catch (e) {} }
    };
    let remove = null;
    try {
      const AppP = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (AppP) {
        if (AppP.getLaunchUrl) Promise.resolve(AppP.getLaunchUrl()).then(r => { if (r && r.url) apply(r.url, true); }).catch(() => {});
        if (AppP.addListener) Promise.resolve(AppP.addListener('appUrlOpen', (e) => { if (e && e.url) apply(e.url, false); }))
          .then(h => { remove = (h && h.remove) ? () => h.remove() : null; }).catch(() => {});
      }
    } catch (e) {}
    return () => { if (remove) { try { remove(); } catch (e) {} } };
  }, []);
  // INSTALL A BIBLE FROM A FILE (app/install-bible.jsx). `ifs` is the one sheet's state: null (closed), or
  // {phase:'confirm', url} / {phase:'installing'} / {phase:'result', result}. Two producers, both below:
  //   · the engine, for a file the member PICKED (Bible.pickFile announces installing, then the result);
  //   · the Android intent, for a file ANOTHER APP sent — which only opens the confirm step.
  const [ifs, setIfs] = useA(null);
  useAE(() => {
    const B = window.Bible;
    if (!B || typeof B.onFileInstall !== 'function') return undefined;
    const off = B.onFileInstall((ev) => {
      if (!ev) return;
      if (ev.phase === 'installing') setIfs({ phase: 'installing' });
      else if (ev.phase === 'result') setIfs({ phase: 'result', result: ev.result });
      else if (ev.phase === 'link-refused') setIfs({ phase: 'result', result: { ok: false, reason: 'link-refused' } });
      else if (ev.phase === 'quarantined') setIfs((prev) => {
        // several saved files can be refused in one boot, one event each: the sheet names ALL of them
        const had = prev && prev.result && prev.result.reason === 'quarantined' ? (prev.result.names || [prev.result.name]) : [];
        const names = had.includes(ev.name) ? had : [...had, ev.name];
        return { phase: 'result', result: { ok: false, reason: 'quarantined', name: names[0], names } };
      });
    });
    // a stored file the boot restore refused to open (unsafe) BEFORE we were listening: told once, here
    try { const names = typeof B.takeQuarantineNotices === 'function' ? B.takeQuarantineNotices() : []; if (names && names.length) setIfs({ phase: 'result', result: { ok: false, reason: 'quarantined', name: names[0], names: [...names] } }); } catch (e) {}
    // a ?module= link that was refused before the app was listening
    try { if (typeof B.takeLinkNotice === 'function' && B.takeLinkNotice()) setIfs({ phase: 'result', result: { ok: false, reason: 'link-refused' } }); } catch (e) {}
    return off;
  }, []);
  // "Open with TrinityOne": a SECOND listener beside the join one above, for a disjoint scheme (the join
  // handler accepts only https on our own host; this accepts only content:). It opens the CONFIRM step and reads
  // nothing; getLaunchUrl() is the cold-start path and is de-duplicated across relaunches in localStorage.
  useAE(() => {
    let remove = null;
    try {
      const AppP = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (AppP) {
        if (AppP.getLaunchUrl) Promise.resolve(AppP.getLaunchUrl()).then(r => { if (r && r.url) handleIncomingFile(r.url, true, setIfs); }).catch(() => {});
        if (AppP.addListener) Promise.resolve(AppP.addListener('appUrlOpen', (e) => { if (e && e.url) handleIncomingFile(e.url, false, setIfs); }))
          .then(h => { remove = (h && h.remove) ? () => h.remove() : null; }).catch(() => {});
      }
    } catch (e) {}
    return () => { if (remove) { try { remove(); } catch (e) {} } };
  }, []);
  // connTick bumps when the app returns to the foreground or the network reconnects. Relay WebSockets
  // drop while a phone is backgrounded, and a dropped socket silently misses live pushes — so we tear
  // down and re-establish the church subscriptions on resume, which re-queries and catches up anything
  // published while we were away (fixes "new devotionals/events don't appear until I reload").
  const [connTick, bumpConn] = useA(0);
  // A SCREEN'S "TRY AGAIN" IS A FOREGROUNDING, so it goes through the same scheduler as one (ctx.reconnectNow).
  // Device round 2026-10-01: what brought the Family sheet back after airplane mode was Home + reopen — the
  // `visibilitychange` below — so a control on the sheet does exactly that, with the scheduler's debounce, and
  // not something weaker. (Fellowship.relayStatus() looked like a cure on the phone once; it opens throwaway
  // sockets outside the pool and cannot re-subscribe anything — the timing of that run fits the 90-second beat.)
  const reconnectNowRef = useAR(null);
  useAE(() => {
    let last = Date.now();
    // force the church-doc hubs to re-fetch too (bumpConn alone can't reopen a hub the chat/care screens hold open)
    const refetch = () => { try { const F = window.Fellowship; if (F && F.refetchChurchDocs) F.refetchChurchDocs(); } catch (e) {} };
    // P3: one scheduler for every reconnect signal, so the debounce is shared. A phone that foregrounds AND
    // fires `online` in the same second must reconnect once, not twice.
    const sched = makeReconnectScheduler(() => { bumpConn(x => x + 1); refetch(); });
    reconnectNowRef.current = () => sched.fire(true);   // the member asked, and is watching → no delay
    const onVis = () => { if (document.visibilityState === 'visible') sched.fire(true); };   // user is watching → no delay
    const onOnline = () => { sched.fire(false); };   // radio/router event → spread across the congregation
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onVis);
    // Fellowship fires this after a PIN unlock: it has dropped the stale (anonymous) relay sockets, so we
    // must re-run the church subscriptions to reopen them — now authenticated with the just-derived key.
    // NOT onOnline: a PIN unlock has already torn every socket down, so this must never be debounced away.
    // force() already runs the bump callback, which refetches. Calling refetch() again here doubled the
    // church-doc fetch at the exact moment every subscription is being rebuilt — measured on device (a single
    // unlock produced two refetches). Harmless but backwards, on the one path that is already the most
    // expensive thing the app does.
    const onReconnectNeeded = () => { sched.force(); };
    // A RETURNING SOCKET IS A DIFFERENT SIGNAL, so it gets a different event.
    //
    // `trinity-reconnect` means "reconnectAll() has already torn everything down and only you can rebuild it"
    // — mandatory, never collapsed. A socket coming back means nothing of ours was torn down at all, and it
    // arrives once per relay: three canonical relays plus the church's own, every time a flaky link flaps.
    // Through force() that is a full teardown and re-subscribe of ~15 effects PER RELAY PER FLAP, several with
    // no `since` — a full backlog re-download on a thin pipe. And reconnectAll() closes every socket itself,
    // so each one returning would fire it again: one unlock, N forced rebuilds. That is the storm the
    // scheduler exists to prevent, and reconnect-storm.test.mjs is right to insist the two never share a
    // handler — an earlier version of this branch overloaded the one event name and that test caught it.
    // So: its own event, on the advisory path. Mirrors the console's `steward-relay-returned`.
    const onRelayReturned = () => { sched.returned(); };
    window.addEventListener('trinity-relay-returned', onRelayReturned);
    window.addEventListener('trinity-reconnect', onReconnectNeeded);
    // Native resume: web visibilitychange/focus are unreliable in the Android WebView, so RETURNING to a
    // backgrounded app often didn't re-subscribe — a steward's change (chat tags, groups, care) then never
    // appeared until a force-close+reopen. The App plugin's appStateChange is the reliable native foreground
    // signal; on resume we re-run the church subscriptions (a cheap since-cursor re-fetch) so updates land.
    let appRemove = null;
    try {
      const AppP = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (AppP && AppP.addListener) {
        Promise.resolve(AppP.addListener('appStateChange', (s) => { if (s && s.isActive) sched.fire(true); }))
          .then(h => { appRemove = (h && h.remove) ? () => h.remove() : null; }).catch(() => {});
      }
    } catch (e) {}
    // perf #2: the 90s tick used to bump connTick UNCONDITIONALLY, tearing down + reopening ~15 subscription
    // effects every 90s (several with no `since` → full-backlog re-download over the funnel) even on a healthy
    // socket. Now it only bumps when a relay we opened has actually DROPPED (relaysHealthy() === false) — the same
    // gate the steward console already uses. A real drop (e.g. a deploy restart) still re-subscribes to recover;
    // the foreground/online events above still fire immediately (those are real reconnect signals, not a blind timer).
    // A REFUSED PROOF IS NOT AN UNHEALTHY SOCKET, and this beat's own health check is what hid it. Under a
    // skewed clock the relay refuses the AUTH and LEAVES THE SOCKET OPEN, so relaysHealthy() is true and this
    // returned immediately — for ever. nostr-tools caches relay.authPromise, so nothing re-signs on that
    // connection: correcting the clock does not help, and neither does any amount of waiting. Measured on a
    // phone 2026-09-04: eleven minutes at zero drift, eleven polls, still locked out; only closing the socket
    // recovered it. reconnectAll() is exactly that close-and-re-challenge, so ask for it here — before the
    // health check, and at most once a minute so a genuinely blocked key cannot make this a reconnect loop.
    let lastAuthRetry = 0;
    const retryIfRefused = () => {
      const F = window.Fellowship;
      if (!F || !F.authState || !F.reconnectAll) return false;
      let st = null; try { st = F.authState(); } catch (e) { return false; }
      if (!st || !st.failed) return false;
      // MEASURE BEFORE RECONNECTING, because the relay will not tell us why it refused. A wrong clock and a
      // BLOCKED key produce byte-identical refusals with the socket left open (gateway.mjs:5382 — one
      // condition, one else-branch; proved against the real gateway 2026-09-05). Re-challenging cures the
      // first and is useless for the second, so doing it blind turns every phone a church has removed into
      // a permanent ninety-second teardown loop against the relay that removed them — and reconnectAll()
      // closes every socket and re-runs nine subscriptions, which is the storm app.jsx warns about above.
      if (!st.skewAt) { try { F.measureRelaySkew && F.measureRelaySkew(); } catch (e) {} return true; }
      if (!(F.clockLooksWrong && F.clockLooksWrong())) return true;   // refused, but not by the clock — say so, do not loop
      // A MONOTONIC CLOCK, because the fault we are recovering from IS the wall clock. Date.now() put
      // `lastAuthRetry` fifteen minutes in the future while the phone was skewed; the moment the clock was
      // corrected BACKWARDS the difference went negative and stayed under the cooldown, so the retry was
      // suppressed for exactly as long as the original skew — the recovery could not fire during the only
      // window it was needed. Measured on the Oppo 2026-09-05: forcing the same two calls by hand recovered
      // the connection immediately, while the timer sat blocked. performance.now() does not move when the
      // system clock is set.
      const mono = () => { try { return performance.now(); } catch (e) { return Date.now(); } };
      if (mono() - lastAuthRetry < 60000) return true;
      lastAuthRetry = mono();
      try { F.measureRelaySkew && F.measureRelaySkew(); } catch (e) {}   // re-measure: the clock may have been put right
      try { F.reconnectAll(); } catch (e) {}
      return true;
    };
    window.addEventListener('focus', retryIfRefused);
    window.addEventListener('online', retryIfRefused);
    const beat = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const F = window.Fellowship;
      if (retryIfRefused()) return;   // refused proof → re-challenge, whatever the socket looks like
      if (F && F.relaysHealthy && F.relaysHealthy()) return;   // healthy → skip the storm
      sched.fire(false);   // P3: a relay restart drops EVERY member at once — jitter this one especially
    }, 90000);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', onOnline); window.removeEventListener('focus', onVis); window.removeEventListener('focus', retryIfRefused); window.removeEventListener('online', retryIfRefused); window.removeEventListener('trinity-reconnect', onReconnectNeeded); window.removeEventListener('trinity-relay-returned', onRelayReturned); if (appRemove) { try { appRemove(); } catch (e) {} } clearInterval(beat); sched.cancel(); reconnectNowRef.current = null; };
  }, []);
  // multi-church: groups + giving funds are scoped to the active church
  const [activeChurch, setActiveChurch] = useA(() => lsGet('trinityone.activeChurch', (window.TrinityData.CHURCHES[0] || {}).id || null));
  // THE HOME-SCREEN WIDGET'S CHURCH SETTINGS GO WHEN THE CHURCH DOES (audit F1). Leaving, switching church and a
  // confirmed block all move activeChurch — on whatever tab the member is on, not only Today — so the widget's
  // stored npub/relays are dropped here; Today writes the new church's when it is next shown (if allowed).
  const widgetChurchRef = useAR(activeChurch);
  useAE(() => {
    if (widgetChurchRef.current === activeChurch) return;
    widgetChurchRef.current = activeChurch;
    try { if (window.TrinityIdentity && window.TrinityIdentity.widgetForgetChurch) window.TrinityIdentity.widgetForgetChurch(); } catch (e) {}
  }, [activeChurch]);
  // churches the member follows persist across reloads (a scanned QR / pasted npub should stick).
  // Stored set = the real followed churches (npub ids); merged with the built-in sample churches.
  const [churchesStored, setChurches] = useA(() => {
    const base = window.TrinityData.CHURCHES;
    const followed = (lsGet('trinityone.followedChurches', []) || []).filter(f => f && f.id && !base.find(b => b.id === f.id));
    return [...base, ...followed];
  });
  // `churchesStored` is what is kept on the phone; `churches` is what every screen and every lookup sees. A network entry is not listed,
  // cannot be switched to, and cannot be the active church (the heal effect below falls back to a real church exactly as it does for any
  // id not in the list).
  // A NETWORK IS NEVER A CHURCH TO A MEMBER (owner 2026-11-19): entries an older build auto-added (kind 'network') stay on the phone but are
  // never listed, switched to or made active, whatever the switch says. Network content reaches a member through What's happening instead.
  const churches = React.useMemo(() => churchesStored.filter(c => c.kind !== 'network'), [churchesStored]);
  // persist the followed (real, npub-id) churches — incl. names resolved from the relay — on any change
  useAE(() => { try { lsSet('trinityone.followedChurches', churchesStored.filter(c => typeof c.id === 'string' && c.id.indexOf('npub1') === 0)); } catch (e) {} }, [churchesStored]);
  // on load, refresh each followed church's name/groups from the relay (names may have changed)
  useAE(() => {
    if (!(window.Fellowship && window.Fellowship.subscribeChurchProfile)) return;
    const followed = churches.filter(c => typeof c.id === 'string' && c.id.indexOf('npub1') === 0);
    // a followed church publishes across the whole shared pool — make sure every community node is in
    // the member's relay set (backfills for people who joined before extra nodes existed). addRelay
    // dedupes, so this is safe to run every load. Relays still only land once a church is/was joined.
    if (followed.length && window.Fellowship.addRelay) {
      const pool = window.Fellowship.CANONICAL_RELAYS || (window.Fellowship.CANONICAL_RELAY ? [window.Fellowship.CANONICAL_RELAY] : []);
      pool.forEach(r => window.Fellowship.addRelay(r));
    }
    const offs = followed.map(c =>
      window.Fellowship.subscribeChurchProfile(c.npub || c.id, (p) => {
        if (!p) return;
        setChurches(cs => _mergeChurchProfile(cs, c.id, p));
      }));
    return () => offs.forEach(o => { try { o && o(); } catch (e) {} });
  }, []);
  const [churchSwitcher, setChurchSwitcher] = useA(churchParam === '1' || churchParam === 'follow');
  const [churchSwitcherMode, setChurchSwitcherMode] = useA(churchParam === 'follow' ? 'follow' : 'list');
  // A 12-word restore that recovered the account but found NO church sets this flag and reloads (a church on
  // its own relay is invisible to a fresh install). Open the scanner straight away so "scan your church's code"
  // is the very next thing they see, rather than an app with no church and no explanation.
  // Second half of AUDIT-2026-07-26 CRITICAL 2: do not BURN the one-shot while the wizard is covering the
  // screen. This effect ran at mount regardless, so on a device that still looked un-onboarded it deleted the
  // flag under the wizard and the scanner the member had just asked for never opened — on any launch, not only
  // the lost-words one. Wait until the wizard is out of the way, then spend it.
  useAE(() => {
    if (showOnboarding) return;
    let want = false;
    try { want = localStorage.getItem('trinityone.openFollow') === '1'; } catch (e) {}
    if (!want) return;
    try { localStorage.removeItem('trinityone.openFollow'); } catch (e) {}   // one-shot: never trap them in it
    setChurchSwitcherMode('follow'); setChurchSwitcher(true);
  }, [showOnboarding]);
  // first-run prompt to follow a church — skippable (closing it lands them in the Bible). Only nudges
  // if they're not already following a real church (deep-linked joiners skip onboarding entirely).
  blockedResetRef.current = (cpHex) => _applyBlockedReset(cpHex, {
    F: window.Fellowship, churches: churchesStored, setChurches, setActiveChurch, lsSet, toast,
    openFollow: () => { setChurchSwitcherMode('follow'); setChurchSwitcher(true); },
  });
  const promptFollowChurch = () => {
    const followsReal = !!(churches.find(c => c.id === activeChurch) || {}).npub;
    if (!followsReal) { setChurchSwitcherMode('follow'); setChurchSwitcher(true); }
  };
  // The first-run wizard's way out. toRead=false is the long-standing "Skip setup for now" (follow-a-church sheet,
  // then the tour). toRead=true is the web-only "Just read the Bible" on the welcome screen: straight to the
  // Read tab on the Bible, NO follow sheet (owner 2026-12-08). A pending ?follow= link is honoured on both.
  const finishFirstRunSkip = (toRead) => {
    try { lsSet('trinityone.onboarded', true); } catch (e) {}
    setShowOnboarding(false); memberTourAsk('onboarding');
    const pf = pendingFollowRef.current; pendingFollowRef.current = null;
    if (pf) followChurch(pf); else if (!toRead) promptFollowChurch();
    if (toRead) { setReadView('bible'); setTab('read'); }
  };
  // follow a real church by its npub (the steward shares it via QR/link/code): add it + make it
  // active, and resolve its name from the relay. The church's real groups (published by its console)
  // then load in chat. Accepts a bare npub OR anything containing one (a ?follow= link). Returns
  // false if no valid npub is found, else an unsubscribe fn.
  // CODES WHOSE "IS THIS A CHURCH?" ANSWER HAS NOT COME BACK YET. followChurch puts a church in the list and makes
  // it active BEFORE checkChurch answers, and the membership heartbeat below is keyed on the active church — so it
  // announced membership to a code that was not a church (a member's own code, a mistyped one) on the very render
  // that followed it. The relay refuses those, but the phone still signed and queued the request and retried it.
  // The heartbeat stays out of a church while it is in here. Sim item 20, 2026-10-02.
  const unconfirmedChurches = React.useRef(new Set());
  // THE FIRST-RUN TOUR (app/member-tour.jsx). Asked for on the first-run transitions only — the setup screen
  // finishing, an invite adopting an account on a phone never set up, a church being joined — never on boot, so a
  // member upgrading from an earlier version is not shown it. Absent where the tour file did not load.
  const memberTourAsk = (why) => { try { if (window.memberTourStart) window.memberTourStart(why); } catch (e) {} };
  const memberTourJoin = () => { try { if (window.memberTourJoined) window.memberTourJoined(); } catch (e) {} };
  const followChurch = (raw, opts) => {
    const m = String(raw || '').match(/npub1[0-9a-z]{20,}/);
    if (!m) return false;
    const npub = m[0];
    // RE-FOLLOW GUARD (manual retry): a church that confirmed a block of this key stays recorded so an AUTOMATIC
    // re-follow (opts.auto) can't bounce this phone between onboarding and the block. A DELIBERATE follow — the
    // Follow sheet, an invite link the member opened, onboarding (none pass opts.auto) — is the member choosing to
    // rejoin: clear the note and let it through. If they are still blocked the relay refuses and the reset fires
    // again, a user-driven cycle, not a loop. See _isBlockedChurch / _forgetBlockedChurch in the engine.
    if (window.Fellowship && window.Fellowship.isBlockedChurch && window.Fellowship.isBlockedChurch(npub)) {
      if (opts && opts.auto) { toast('That church has removed you, so it can’t be followed again from this phone. Speak to a steward.', { error: true }); return false; }
      try { window.Fellowship.forgetBlockedChurch && window.Fellowship.forgetBlockedChurch(npub); } catch (e) {}
    }
    // NETWORKS SWITCH: a code that is a network this phone already knows (a stored entry tagged kind 'network') is refused.
    // An unknown network npub is not recognisable here; it falls to checkChurch below, which finds no church for it.
    if (churchesStored.some(c => c.id === npub && c.kind === 'network')) { toast(window.NETWORKS_ENABLED === true ? 'That code is for a network of churches, not a church' : 'Networks aren’t available yet'); return false; }   /* switch off: the message it always gave */
    // UX #1: validate the bech32 CHECKSUM before following. The regex matches shape only, so a mistyped code (one
    // wrong char) previously passed and we'd follow a phantom church stuck showing the placeholder name "Church".
    // toPub returns null on a bad checksum → reject here so the Follow sheet shows its "couldn't find that church" error.
    if (window.Fellowship && window.Fellowship.toPub && !window.Fellowship.toPub(npub)) return false;
    const F = window.Fellowship;
    let _adoption = null;   // the invite relay's proof, which the church check below waits for
    if (F && F.addRelay) {
      // always connect to the whole shared pool (the church publishes across all of it), so a member
      // gets every community node for redundancy — not just the single relay carried in their link.
      const pool = F.CANONICAL_RELAYS || (F.CANONICAL_RELAY ? [F.CANONICAL_RELAY] : []);
      pool.forEach(r => F.addRelay(r));
      // C5: AN ADDRESS CARRIED IN AN INVITE IS A CANDIDATE FOR VERIFICATION, NEVER AN INSTRUCTION.
      //
      // This used to add ?relay= on sight (wss:// checked, nothing else) and then resolve ?relayname=
      // against a directory the invite itself could nominate. So a code taped up at a church door could
      // start this phone publishing its owner's DMs — and their child's care request — to a machine of the
      // code's author's choosing, with nothing on screen changing.
      //
      // The decision lives in the ENGINE, not here: the app's .jsx files ship unbundled, so a `false && ` in front of
      // a condition leaves every word of it in place and any text-matching test still passes (CLAUDE.md
      // rule 3). adoptInviteRelays() runs the C2 possession proof at the address and admits it only if the
      // key it proves is one this church's own signature (or the canonical pin, or this origin) vouches for.
      // It is deliberately not awaited — following a church must not wait on a network probe — and it fires
      // `trinity-relay-refused` with anything it turned away so the refusal can be shown where the person is.
      if (F.adoptInviteRelays) { try { _adoption = F.adoptInviteRelays(npub, raw); } catch (e) {} }
    }
    const alreadyFollowed = churches.find(c => c.id === npub);
    // AN EXPLICIT FOLLOW ENDS A LEAVE — the only thing that does (owner 2026-10-27). While a Leave is queued or
    // was delivered this launch, the engine refuses every membership announce for this church
    // (announceMembership's guard), so this must run BEFORE any announce below. An automatic re-follow
    // (opts.auto) is not the member choosing to come back and does not clear it.
    let _wasLeaving = false;
    if (!(opts && opts.auto) && F && F.clearLeaving) { try { _wasLeaving = !!F.clearLeaving(npub); } catch (e) {} }
    if (_wasLeaving) bumpLeave(x => x + 1);
    // Marked BEFORE setActiveChurch below: the heartbeat effect runs on the render that follows it.
    if (!alreadyFollowed && window.Fellowship && window.Fellowship.checkChurch) unconfirmedChurches.current.add(npub);
    // The first-run tour's Community part is now wanted — recorded at once, so an app closed before the church
    // check below answers still has it to come. It runs only once the church lets this person in (tourAdmitted,
    // below); for a code that turns out not to be a church nothing ever admits, so nothing runs. This is the only
    // call: the church check's branches below are all `!alreadyFollowed` too, so they no longer repeat it.
    if (!alreadyFollowed) memberTourJoin();
    setChurches(cs => cs.find(c => c.id === npub) ? cs : [...cs, { id: npub, npub, name: 'Church', initials: 'CH', accent: 'var(--clay)', tagline: '', sub: 'Followed', verified: false, members: 0 }]);
    setActiveChurch(npub); lsSet('trinityone.activeChurch', npub);
    // M-9: do NOT announce membership until we confirm this npub is actually a church. A valid npub that
    // isn't a church (a steward's personal code, a friend's) used to be followed as "Church" with a signed
    // membership document published — owner decision 2026-09-03: show "not found" instead. But NEVER say
    // "not found" just because a relay didn't answer (thin link).
    if (!alreadyFollowed && window.Fellowship && window.Fellowship.checkChurch) {
      const _check = async (attempt) => {
        try {
          // The church's own box may be the only relay holding its join policy, and it reaches the relay list
          // only once the invite's address has been proved. Ask before that and a self-hosted church reads as
          // "not found". Following still does not wait on it — only this check does.
          if (_adoption) { try { await _adoption; } catch (e) {} }
          const result = await window.Fellowship.checkChurch(npub);
          if (result === 'church') {
            unconfirmedChurches.current.delete(npub);
            if (window.Fellowship.announceMembership) window.Fellowship.announceMembership(npub);
          } else if (result === 'not-found') {
            unconfirmedChurches.current.delete(npub);
            setChurches(cs => cs.filter(c => c.id !== npub));
            setActiveChurch(ac => {
              if (ac !== npub) return ac;
              const rem = churches.filter(c => c.id !== npub);
              const next = (rem.find(c => c.npub) || rem[0] || {}).id || null;
              lsSet('trinityone.activeChurch', next);
              return next;
            });
            toast('No church found for that code.');
          } else if (attempt < 3) {
            // 'unknown' — a relay didn't answer. Retry after a delay, but never say "not found".
            setTimeout(() => _check(attempt + 1), 10000);
          } else {
            // After 3 retries of 'unknown' nobody has said "not a church" -- and a relay that never answered is not
            // "not found" (owner, 2026-09-03). A REAL church on a thin link must still get its join request, so
            // stop holding the heartbeat back and send it now, as the heartbeat did before the gate existed.
            unconfirmedChurches.current.delete(npub);
            if (window.Fellowship.announceMembership) window.Fellowship.announceMembership(npub);
          }
        } catch (e) { unconfirmedChurches.current.delete(npub); }
      };
      _check(0);
    } else if (!alreadyFollowed) {
      // Fallback when checkChurch is not available (stale bundle)
      if (window.Fellowship && window.Fellowship.announceMembership) window.Fellowship.announceMembership(npub);
    } else if (_wasLeaving && window.Fellowship && window.Fellowship.announceMembership) {
      // Still on the phone because the Leave had not gone yet, and they have followed again: they are staying.
      // The church is already confirmed (it is in the list), so announce now.
      window.Fellowship.announceMembership(npub);
    }
    if (!(window.Fellowship && window.Fellowship.subscribeChurchProfile)) return () => {};
    const _stopProfile = window.Fellowship.subscribeChurchProfile(npub, (p) => {
      if (!p) return;
      setChurches(cs => _mergeChurchProfile(cs, npub, p));
    });
    // FEDERATION Phase 2: also read the church's signed NIP-65 relay-list and adopt the (enforcing) relays it
    // declares — so relay moves/additions are followed without a new invite link. Additive + fail-closed.
    const _stopRelays = window.Fellowship.subscribeChurchRelays ? window.Fellowship.subscribeChurchRelays(npub) : () => {};
    return () => { try { _stopProfile && _stopProfile(); } catch (e) {} try { _stopRelays && _stopRelays(); } catch (e) {} };
  };
  // leave a church: tombstone the membership (steward sees them drop) + stop following locally
  // THE ONE THAT MUST NEVER BE OPTIMISTIC. Leaving used to drop the church from this device whether or not
  // the relay was ever told — so the member believed they had left, while the church's own records, its
  // rota and its directory still had them, and nothing on either side would ever correct it. Audit #6.
  const leaveChurch = async (npub) => {
    const F = window.Fellowship;
    if (F && F.leaveMembership) {
      let told = null;
      leavingNow.current.add(npub);
      try { told = await F.leaveMembership(npub); } catch (e) { told = null; }
      leavingNow.current.delete(npub);
      // ⚠ `told.ok`, NEVER `if (told)`. leaveMembership answers with an OBJECT now and an object is always
      // truthy, so truth-testing it would drop the church from this phone over a tombstone nobody accepted —
      // the exact optimism audit #6 removed. (Same trap as markSafe in chunk 1.)
      // NO SIGNAL: THE LEAVE IS QUEUED (owner 2026-10-27). The church stays on this phone, marked "Leaving…",
      // until the tombstone is delivered — then the engine fires `trinity-left` and the listener below drops it.
      // Not "you've left" (it has not gone), not "couldn't tell your church" (it will be told).
      if (told && told.queued) {
        bumpLeave(x => x + 1);
        // …unless storage refused the queue entry (full phone): then it lives only until the app closes. Say so.
        if (told.unsaved) toast('Leaving… but this phone couldn’t save that, so it is lost if the app closes before you have signal. Keep the app open, or try again.', { error: true });
        else toast('Leaving… this will finish when you have signal.');
        return 'queued';
      }
      if (!(told && told.ok)) {
        // "YOU'RE STILL A MEMBER THERE" IS FALSE IN THE ONE DIRECTION THAT MATTERS. Nobody answering inside
        // the ack window is not a refusal: the tombstone is signed, on the wire, and the church may already
        // have honoured it. Telling someone who has chosen to leave that they are still in it — sometimes for
        // the reasons an unfollow button exists for — is the worst way for this line to be wrong. We still do
        // NOT drop the church locally, because we cannot confirm it went; leaving again is a no-op if it did.
        toast(told && told.reason === 'unconfirmed'
          ? 'We couldn’t confirm your church was told — it may well have been. You’re still following them here; try again in a moment.'
          : 'Couldn’t tell your church you’ve left — you’re still a member there. Try again when you have signal.', { error: true });
        return false;
      }
    }
    const remaining = churches.filter(c => c.id !== npub);
    setChurches(cs => cs.filter(c => c.id !== npub));   // from the STORED list, so a hidden network is not dropped by leaving a church
    if (activeChurch === npub) {
      const next = (remaining.find(c => c.npub) || remaining[0] || {}).id || null;
      setActiveChurch(next); lsSet('trinityone.activeChurch', next);
    }
    toast('You’ve left the church');
    return true;
  };
  // A QUEUED LEAVE, DELIVERED LATER — this launch or a later one. leavingNow holds a church while leaveChurch is
  // itself waiting on leaveMembership: a Leave that goes at once is reported THERE, so the listener stays quiet
  // for it and the member is told once. leaveTick re-renders the "Leaving…" rows whenever the queue moves.
  const leavingNow = React.useRef(new Set());
  const [leaveTick, bumpLeave] = useA(0);
  useAE(() => {
    const F = window.Fellowship;
    const offQ = (F && F.onOutbox) ? F.onOutbox(() => bumpLeave(x => x + 1)) : () => {};
    const onLeft = (e) => {
      const cp = e && e.detail && e.detail.cp; if (!cp) return;
      const gone = churches.find(c => { try { return F && F.toPub && F.toPub(c.id) === cp; } catch (x) { return false; } });
      if (!gone || leavingNow.current.has(gone.id)) return;
      setChurches(cs => cs.filter(c => c.id !== gone.id));
      setActiveChurch(ac => {
        if (ac !== gone.id) return ac;
        const rem = churches.filter(c => c.id !== gone.id);
        const next = (rem.find(c => c.npub) || rem[0] || {}).id || null;
        lsSet('trinityone.activeChurch', next);
        return next;
      });
      toast('You’ve left the church');
    };
    const onRefused = (e) => {
      const cp = e && e.detail && e.detail.cp; if (!cp) return;
      const c = churches.find(x => { try { return F && F.toPub && F.toPub(x.id) === cp; } catch (y) { return false; } });
      if (!c || leavingNow.current.has(c.id)) return;   // leaveChurch reports its own refusal
      bumpLeave(x => x + 1);
      toast('Your church refused the Leave — you’re still a member there. Ask a steward.', { error: true });
    };
    window.addEventListener('trinity-left', onLeft);
    window.addEventListener('trinity-leave-refused', onRefused);
    return () => { try { offQ(); } catch (x) {} window.removeEventListener('trinity-left', onLeft); window.removeEventListener('trinity-leave-refused', onRefused); };
  }, [churches]);
  // membership heartbeat: refresh the member event on launch so quiet members (who read but never
  // post) don't look inactive, and so an uninstalled app stops refreshing and ages out. Throttled ~12h.
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !(F && F.announceMembership)) return;
    // Not until followChurch has heard that this code IS a church (see unconfirmedChurches).
    if (unconfirmedChurches.current.has(np)) return;
    let last = 0; try { last = Number(localStorage.getItem('trinityone.hb:' + np) || 0); } catch {}
    if (Date.now() - last < 12 * 3600 * 1000) return;
    // ON A PIN-LOCKED BOOT THIS FIRES WITH NO KEY, every time: the lock wiped hb:<npub>, so the 12-hour check
    // above passes, and announceMembership has nothing to sign with. It used to return quietly and nothing
    // ever re-ran (this effect is keyed on activeChurch, which does not change on unlock). It now records a
    // join intent bound to the locked identity, which the unlock keeps — see JOININTENT_KEY in
    // fellowship.src.js. The falsy return below keeps the stamp unwritten, so the next launch tries again
    // until one lands. 2026-09-06.
    // MARK DONE ON SUCCESS, NOT ON ATTEMPT. announceMembership is async and used to be called un-awaited, with
    // the 12-hour heartbeat stamp written regardless — so a failed announce set the clock anyway and the member
    // stayed invisible to their church for half a day. It is now queued in the outbox as well, so a failure is
    // retried rather than lost, but the stamp must still only mean "this landed". UX audit 2026-08-04.
    const beat = () => { Promise.resolve(F.announceMembership(np)).then(ok => { if (ok && lsCanWrite('trinityone.hb:' + np)) { try { localStorage.setItem('trinityone.hb:' + np, String(Date.now())); } catch {} } }).catch(() => {}); };
    if (F.ready && F.ready.then) F.ready.then(beat).catch(() => {}); else beat();
  }, [activeChurch]);
  const pendingFollowRef = React.useRef(null);   // S2: a follow link opened before onboarding — defer the join+announce until the wizard completes (consent-first)
  // …and the NAME on that same slip. A bulk invite carries who this is (?name=), and the wizard used to
  // start with an empty box regardless — so a church that printed 200 named slips got 200 members called
  // Anonymous, which is the opposite of what migrate.html promises the pastor.
  // Read at FIRST RENDER, not in an effect: the wizard mounts before the URL effect below runs, and a ref
  // written afterwards never re-renders it — so the box stayed empty however correctly the name was
  // captured. useRef's initialiser runs once, which is exactly the timing this needs.
  const pendingNameRef = React.useRef(null);
  if (pendingNameRef.current === null) {
    let n = '';
    try { if (!lsGet('trinityone.onboarded', false)) n = (new URLSearchParams(location.search).get('name') || '').slice(0, 40).trim(); } catch (e) {}
    pendingNameRef.current = n;
  }
  useAE(() => {
    if (!inviteParam && !followParam) return;
    let cleanup;
    (async () => {
      // SECURITY-AUDIT-2026-07-06 L3: capture the invite context, then scrub the URL IMMEDIATELY — before the
      // confirm dialog and the multi-second awaits below. Previously the scrub ran only at the very END and was
      // skipped entirely if the user cancelled the overwrite confirm, so the cleartext BIP-39 seed lingered in
      // the address bar / history / bookmarks (and could leak via Referer on the next request).
      const _search = (typeof location !== 'undefined' && location.search) || '';
      const _inviteSeed = inviteParam ? decodeURIComponent(inviteParam) : '';
      let _nameP = ''; try { _nameP = new URLSearchParams(_search).get('name') || ''; } catch (e) {}
      try { const u = new URL(location.href); ['invite', 'follow', 'relay', 'name'].forEach(k => u.searchParams.delete(k)); let hash = u.hash; try { if (/[#&]invite=/.test(hash)) { const hp = new URLSearchParams(hash.replace(/^#/, '')); hp.delete('invite'); const hs = hp.toString(); hash = hs ? '#' + hs : ''; } } catch (e) {} const q = u.searchParams.toString(); history.replaceState(null, '', u.pathname + (q ? '?' + q : '') + hash); } catch (e) {}   // SECURITY-AUDIT-2026-07-18: also strip #invite= from the fragment
      // a steward invite hands the recipient a ready-made anonymous identity — adopt it first, then join
      if (inviteParam && window.TrinityIdentity && window.TrinityIdentity.importMnemonic) {
        // SECURITY-AUDIT-2026-07-06 L4: a seed-carrying `?invite=`/`#invite=` is a HANDED-OVER account — the
        // guardian→child handoff, or a steward's "Set up accounts" slip; whoever made the link knows the key.
        // (Friend invites are follow-only join links
        // that mint the joiner's own key.) Adopting a handed key is deliberate, so CONFIRM in BOTH cases — so a
        // crafted link can never silently take over a device, whether replacing an existing identity OR seeding a
        // fresh phone. This closes the old gap where a fresh device adopted an invite seed with no prompt.
        const _ID = window.TrinityIdentity;
        const _curNpub = (_ID && ((_ID.current && _ID.current.npub) || _ID.npub)) || '';
        const _msg = _curNpub
          ? ('This link will REPLACE your current TrinityOne identity with a different one.\n\nCurrent: ' + _curNpub.slice(0, 18) + '…\n\nOnly continue if someone you trust gave you this link to set up a specific account (e.g. a steward or parent setting up an account for you). Otherwise cancel.\n\nContinue?')
          : ('This link sets up a TrinityOne account that someone ELSE created — its key is known to whoever made the link (this is how a steward or parent sets up an account for you). Only continue if you were handed this link directly and trust them.\n\nIf you weren’t expecting this, cancel.\n\nContinue?');
        if (!window.confirm(_msg)) { return; }   // bail the entire follow+name flow too
        const before = (window.Fellowship && window.Fellowship.myPubkey) || '';
        const _freshPhone = !lsGet('trinityone.onboarded', false);   // never set up: this IS its first run
        try {
          await window.TrinityIdentity.importMnemonic(_inviteSeed);
          try { lsSet('trinityone.onboarded', true); } catch (e) {}
          if (_freshPhone) memberTourAsk('invite');
          // wait for the fellowship transport to re-derive its signing key from the new identity,
          // so membership is announced (and chat is signed) as the invited identity, not the old one
          for (let i = 0; i < 25; i++) { await new Promise(r => setTimeout(r, 100)); const now = window.Fellowship && window.Fellowship.myPubkey; if (now && now !== before) break; }
        } catch (e) {}
      }
      const src = (followParam || '') + _search;   // captured before the scrub — still carries ?relay= etc. for followChurch
      if (/npub1[0-9a-z]{20,}/.test(src)) {
        // S2: on a not-yet-onboarded device a PLAIN follow link defers its join+announce until the wizard
        // completes — so opening a link never publishes a membership doc before the person consents/names.
        // (An invite link already adopted a consented, handed-over identity above — guardian→child, or a
        // steward's Set up accounts slip — so it joins now.)
        if (followParam && !inviteParam && !lsGet('trinityone.onboarded', false)) pendingFollowRef.current = src;
        else { const off = followChurch(src); if (typeof off === 'function') cleanup = off; }
      }
      // a bulk-invite slip carries the person's name (?name=) so the steward's directory shows it without
      // anyone typing. Set it ONLY for a fresh scanner with no name yet — never overwrite an existing name.
      if (_nameP) {
        const want = _nameP.slice(0, 40).trim();   // _nameP came from URLSearchParams.get() — already decoded; decoding again broke names with a literal '%'
        for (let i = 0; i < 20 && want; i++) {
          await new Promise(r => setTimeout(r, 150));
          const cur = window.Fellowship && window.Fellowship.myProfile;
          if (!cur) continue;
          if (cur.name) break;                                   // existing/named user — leave them alone
          try { saveIdentity({ name: want }); } catch (e) {}
          break;
        }
      }
      // (the URL was already scrubbed at the top of this effect — L3)
    })();
    return () => { if (cleanup) cleanup(); };
  }, []);
  // SELF-HEAL a dangling active church. Every church subscription resolves the active church by
  // `churches.find(c => c.id === activeChurch)`, and when that finds nothing it quietly passes null — so the
  // app subscribes to NOTHING while the header still shows a church name and every list renders empty with no
  // error anywhere. leaveChurch() re-points it on the in-app path, but nothing repaired it when the stored id
  // went stale by any other route (a restored backup, a church dropped from the list, hand-edited storage), and
  // it never recovered on its own — the member just had a permanently empty app that looked fine.
  // Found on the test phone: the stored id named a church no longer followed and every subscription read 0.
  useAE(() => {
    // NULL COUNTS TOO. This read `if (!activeChurch || …) return` — so it healed a DANGLING id but skipped a
    // MISSING one, which is the commoner case: a member who follows a church by code or link can end up with
    // no active church at all. Everything then resolves through
    // `churches.find(c => c.id === activeChurch)` → undefined, and the entire serving subsystem — groups,
    // events, rotas, teams, the group-events strip — subscribes to nothing and renders confident empty states
    // ("St Aidan's hasn't opened any chat rooms yet", "no socials or events yet", "0 people") while CHAT keeps
    // working, because chat resolves its church by a different route. Measured on 2026-08-17: a simulated
    // group leader with activeChurch=null, one followed church, eight groups live on the relay, and an empty
    // Serving screen; several other actors reported the same church as empty for their whole run.
    if (activeChurch && churches.find(c => c.id === activeChurch)) return;    // resolves fine — nothing to do
    const next = (churches.find(c => c.npub) || churches[0] || {}).id || null;
    if (!next || next === activeChurch) return;                               // no better option; don't loop
    console.warn('[trinity] active church', activeChurch, 'is not in the followed list — falling back to', next);
    setActiveChurch(next); lsSet('trinityone.activeChurch', next);
  }, [activeChurch, churches]);
  // RESTORE, SECOND HALF. The restore pane cannot look up the member's churches itself — at that moment the
  // key is seconds old, no relay connection has settled and nothing has authenticated, so the member's own
  // (gated) docs come back empty. It leaves `restorePending` instead and we finish the job HERE, from the
  // running app, once there is a healthy connection — the state in which the same lookup measurably works.
  // Symptom this fixes: a restored member whose phone received a church's message notification while the app
  // insisted they belonged to no church. The relay knew; the app had asked before it could prove who it was.
  //
  // AUDIT-2026-07-26 CRITICAL 4 — how the first version of this became a broadcast station, measured at 12
  // profile republishes a minute to every member of the church, forever, on the phone that had just come back
  // from nothing and on the worst connection it will ever have. Four compounding mistakes, all fixed here:
  //   • it read `restorePending` ONCE at mount and never again, so clearing the flag on success stopped nothing;
  //   • setInterval does not await an async callback, so up to ~6 recoveries ran concurrently, each holding a
  //     live 2-filter REQ for the member's entire authored corpus;
  //   • it called saveIdentity() on every pass with no comparison, and setProfile published a fresh kind-0
  //     each time — self-sustaining, because recoverIdentity subscribes to the member's own kind-0 and so
  //     re-found the name it had just written. It could never converge to "nothing to do";
  //   • its one guard, relaysHealthy(), answered true when nothing was connected (fixed in fellowship.src.js).
  // Now: a bounded, backing-off chain of single-flight attempts (a recursive timeout cannot overlap itself),
  // stopping the moment the job is done. If it runs out of attempts the FLAG STAYS SET, so the next launch —
  // or the next real reconnect, which re-runs this effect via connTick — picks the job up again.
  useAE(() => {
    const readPending = () => { try { return localStorage.getItem('trinityone.restorePending') === '1'; } catch (e) { return false; } };
    if (!readPending()) return;
    const F = window.Fellowship;
    if (!F || !F.recoverIdentityRetry) return;
    let stop = false, t = null, tries = 0, waits = 0;
    const DELAYS = [0, 4000, 8000, 15000, 30000, 60000, 120000];   // ~4 minutes of trying, then leave it for next launch
    const clear = () => { if (t) { clearTimeout(t); t = null; } };
    const halt = () => { stop = true; clear(); };
    const schedule = (ms) => { if (stop) return; clear(); t = setTimeout(run, ms); };
    // EXHAUSTED, ON A CONNECTION THAT WORKED, IS AN ANSWER. The flag used to be left armed whenever nothing
    // came back, so the whole four-minute chain re-ran on every launch for ever. That was survivable while the
    // name lived in kind-0 (almost every restore found something), but Stage 2 removed it: a member who
    // belonged to no church has nothing to recover, by definition, and would have re-run this for the life of
    // the install. The dead-connection case that the flag exists for is handled separately below — we only get
    // here after relaysHealthy() said yes and we asked seven times over four minutes. AUDIT-2026-07-27.
    const next = () => {
      if (tries >= DELAYS.length) { try { localStorage.removeItem('trinityone.restorePending'); } catch (e) {} halt(); return; }
      schedule(DELAYS[tries++]);
    };
    const run = async () => {
      if (stop) return;
      if (!readPending()) return halt();      // another route (the restore pane, an earlier pass) already finished
      if (!F.myPubkey || !(F.relaysHealthy && F.relaysHealthy())) {
        // not connected yet — that is not a failed attempt, so don't spend one; just look again shortly.
        if (waits++ < 30) schedule(4000); else halt();
        return;
      }
      let found = { churches: [], name: '' };
      try { found = await F.recoverIdentityRetry(3, 3000); } catch (e) { found = { churches: [], name: '' }; }
      if (stop) return;
      // Adopt a recovered name ONLY when it isn't already ours. saveIdentity → setProfile publishes a kind-0 to
      // every relay and it reaches the whole church, so an unconditional call here is the storm above.
      const mine = ((F.myProfile || {}).name || '').trim();
      if (found.name && found.name.trim() && found.name.trim() !== mine) { try { saveIdentity({ name: found.name }); } catch (e) {} }
      if (found.churches.length) {
        const list = found.churches.map(cp => { const np = F.toNpub ? F.toNpub(cp) : cp; return { id: np, npub: np, name: '', initials: '', sub: 'Followed' }; });
        setChurches(prev => [...prev, ...list.filter(l => !prev.find(p => p.id === l.id))]);
        setActiveChurch(list[0].id);
        try { lsSet('trinityone.activeChurch', list[0].id); } catch (e) {}
      }
      // Done once we recovered something. Otherwise leave the flag set — a member who restored on a dead
      // connection is retried on the next launch rather than silently left church-less forever.
      if (found.churches.length || found.name) { try { localStorage.removeItem('trinityone.restorePending'); } catch (e) {} return halt(); }
      next();
    };
    next();
    return () => { halt(); };
  }, [connTick]);
  // scope outgoing chat to the active church, so its steward sees who's participating (Members)
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    if (window.Fellowship && window.Fellowship.setChurch) window.Fellowship.setChurch(np || null);
  }, [activeChurch, churches, connTick]);
  // reading plans the active church shares (steward console publishes them) -> shown in Plans
  const [churchPlans, setChurchPlans] = useA([]);
  // ── lazy load: paint Today + community essentials first, then fire heavier non-essential subscriptions
  // (member directory, plans, events, safeguarding, networks) ~1.2s later so they don't contend with first
  // paint for the single relay connection — the measured first-load cost is the connect + initial fetch.
  const [lazyReady, setLazyReady] = useA(false);
  useAE(() => { const t = setTimeout(() => setLazyReady(true), 1200); return () => clearTimeout(t); }, []);
  useAE(() => {
    if (!lazyReady) return;
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    if (!np || !(window.Fellowship && window.Fellowship.subscribeChurchPlans)) { setChurchPlans([]); return; }
    return window.Fellowship.subscribeChurchPlans(np, setChurchPlans);
  }, [activeChurch, churches, connTick, lazyReady]);
  // live member count for the active church (so the switcher doesn't read "0 members")
  useAE(() => {
    if (!lazyReady) return;
    const c = churches.find(x => x.id === activeChurch);
    if (!c || !c.npub || !(window.Fellowship && window.Fellowship.subscribeChurchMemberCount)) return;
    // Only bump `churches` when the count ACTUALLY changed — returning a fresh array on every roster tick
    // re-ran all ~9 church-doc effects keyed on `churches` (a teardown/reopen storm). On the slower web build
    // that churn raced the Care-settings delivery and lost, so the Care tab never appeared there (fine on APK).
    return window.Fellowship.subscribeChurchMemberCount(c.npub, (n) => setChurches(cs => {
      const cur = cs.find(x => x.id === activeChurch);
      if (!cur || cur.members === n) return cs;   // unchanged → same reference → no effect churn
      return cs.map(x => x.id === activeChurch ? { ...x, members: n } : x);
    }));
  }, [activeChurch, connTick, lazyReady]);
  // prefetch the People directory at app load (not when the screen opens) so it's ready before the
  // member taps "People" — the roster streams in the background while they read elsewhere.
  const [churchPeople, setChurchPeople] = useA([]);
  const [churchPeopleLoading, setChurchPeopleLoading] = useA(false);
  useAE(() => {
    if (!lazyReady) return;
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    if (!np || !(window.Fellowship && window.Fellowship.subscribeChurchMembers)) { setChurchPeople([]); setChurchPeopleLoading(false); return; }
    setChurchPeopleLoading(true);
    const t = setTimeout(() => setChurchPeopleLoading(false), 9000);   // safety: stop "loading" even on a slow relay
    const off = window.Fellowship.subscribeChurchMembers(np, (m, done) => { setChurchPeople(m); if (done) { setChurchPeopleLoading(false); clearTimeout(t); } });
    return () => { clearTimeout(t); if (off) off(); };
  }, [activeChurch, connTick, lazyReady]);
  // devotionals the active church shares (text/Markdown reflections)
  const [churchDevos, setChurchDevos] = useA([]);
  const [openDevo, setOpenDevo] = useA(null);   // a church devotional opened for reading
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    if (!np || !(window.Fellowship && window.Fellowship.subscribeChurchDevotionals)) { setChurchDevos([]); return; }
    setChurchDevos(lsGet('trinityone.devos.' + np, []));   // paint instantly from cache so the devotional card doesn't pop in mid-load
    return window.Fellowship.subscribeChurchDevotionals(np, d => { setChurchDevos(d); lsSet('trinityone.devos.' + np, d); });
  }, [activeChurch, churches, connTick]);
  // the church's featured/pinned sermon (a steward pushes it) → a Today card + a notification
  // THE PIN IS A SNAPSHOT: it carries the title as it was the moment a steward pressed pin, so an edited sermon
  // kept its OLD name on this Today card and in the bell (sim 2026-10-02, finding 34). The title that counts is
  // the one in the church's sermon list (the same list Watch & Listen shows), so the card is the pin overlaid
  // with that — see featuredSermonNow below. The list is shared with those screens (one REQ), not a new one.
  const [pinnedSermonRaw, setPinnedSermon] = useA(null);
  const [featuredSermonList, setFeaturedSermonList] = useA([]);
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    if (!np || !(window.Fellowship && window.Fellowship.subscribePinnedSermon)) { setPinnedSermon(null); return; }
    return window.Fellowship.subscribePinnedSermon(np, setPinnedSermon);
  }, [activeChurch, churches, connTick]);
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    if (!np || !(window.Fellowship && window.Fellowship.subscribeSermons)) { setFeaturedSermonList([]); return; }
    return window.Fellowship.subscribeSermons(np, (l) => setFeaturedSermonList(l || []));
  }, [activeChurch, churches, connTick]);
  const pinnedSermon = React.useMemo(() => featuredSermonNow(pinnedSermonRaw, featuredSermonList), [pinnedSermonRaw, featuredSermonList]);
  // ── Care / Meal trains: open needs the church shared that a member can sign up to help with ──
  const [careSettings, setCareSettings] = useA({ enabled: false, visibility: 'all', openedBy: 'steward', adminGroupId: '' });
  const [careNeeds, setCareNeeds] = useA([]);
  const [careSlots, setCareSlots] = useA([]);
  const [careSkips, setCareSkips] = useA([]);
  const [careAvail, setCareAvail] = useA([]);   // members who've flipped "I'm here to help"
  const [optCare, setOptCare] = useA({});   // optimistic care fill/clear ('needId|iso' -> 'fill'|'clear') so "I'll help" flips instantly
  const careNpRef = React.useRef(null);
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !F || !F.subscribeMealsSettings) { setCareSettings({ enabled: false, visibility: 'all', openedBy: 'steward', adminGroupId: '' }); setCareNeeds([]); setCareSlots([]); setCareSkips([]); setCareAvail([]); setBootReady(true); careNpRef.current = null; return; }
    const churchChanged = careNpRef.current !== np;
    careNpRef.current = np;
    // On a CHURCH CHANGE, paint from this church's cache (or empty). On a mere RECONNECT (same church), do NOT
    // reset to empty defaults — that reset, on a cold cache, is what made the care banner/card flash off-then-on.
    // On reconnect, refresh from cache only when it actually holds data; otherwise leave the sticky-sub state be.
    if (churchChanged) {
      setCareSettings(lsGet('trinityone.care.s.' + np, { enabled: false, visibility: 'all', openedBy: 'steward', adminGroupId: '' }));
      setCareNeeds(lsGet('trinityone.care.n.' + np, []));
      setCareSlots(lsGet('trinityone.care.sl.' + np, []));
      setCareSkips(lsGet('trinityone.care.sk.' + np, []));
      setCareAvail(lsGet('trinityone.care.av.' + np, []));
    } else {
      const cs = lsGet('trinityone.care.s.' + np, null); if (cs) setCareSettings(cs);
      const cn = lsGet('trinityone.care.n.' + np, null); if (cn) setCareNeeds(cn);
      const csl = lsGet('trinityone.care.sl.' + np, null); if (csl) setCareSlots(csl);
      const csk = lsGet('trinityone.care.sk.' + np, null); if (csk) setCareSkips(csk);
      const cav = lsGet('trinityone.care.av.' + np, null); if (cav) setCareAvail(cav);
    }
    setBootReady(true);   // reveal the app off the cache paint — don't gate first paint on the relay round-trip (cards still refresh when the subs deliver)
    const subs = [
      F.subscribeMealsSettings(np, s => { setCareSettings(s); lsSet('trinityone.care.s.' + np, s); setBootReady(true); }),
      // SECURITY-AUDIT-2026-07-20 S-7: this cached the DECRYPTED needs — recipient name, free-text notes,
      // the address the UI asks for — straight back into cleartext localStorage. That took the data off the
      // wire and put it on the device, where a seized or shared phone reads it, and where the community-PIN
      // lock does not wipe it. Cache only the half that is public anyway, so the slot grid still paints
      // offline; the identifying fields come back when the care key does.
      F.subscribeCareNeeds(np, n => {
        setCareNeeds(n);
        const safe = (n || []).map(x => ({ id: x.id, _by: x._by, type: x.type, dates: x.dates, meals: x.meals, dayMeals: x.dayMeals, startDate: x.startDate, endDate: x.endDate, ts: x.ts, _sealed: true }));
        lsSet('trinityone.care.n.' + np, safe);
      }),
      F.subscribeCareSlots(np, x => { setCareSlots(x); lsSet('trinityone.care.sl.' + np, x); }),
      F.subscribeCareSkips(np, x => { setCareSkips(x); lsSet('trinityone.care.sk.' + np, x); }),
      F.subscribeCareAvail && F.subscribeCareAvail(np, x => { setCareAvail(x); lsSet('trinityone.care.av.' + np, x); }),
    ];
    return () => subs.forEach(u => { try { u && u(); } catch {} });
  }, [activeChurch, churches, connTick]);
  // ── serving & events: the member is driven by the requests the church p-tags to them ──
  const [servReqs, setServReqs] = useA([]);     // serving requests addressed to me ("can you serve?")
  const [servReplies, setServReplies] = useA({}); // my replies: { requestId: 'accept'|'decline'|'swap' }
  // SWAP ASKS (owner, 2026-10-02: the member's app asks the named teammate directly). `swapTraffic.asks` are asks
  // OTHER members addressed to ME; `swapTraffic.answers` are teammates' answers to MY asks, by my request id.
  // `servSwapTo` is who each of my own swap asks named, by request id. Deliberately NOT cached to localStorage:
  // they are a record of who asked whom, and they repaint from the relay within a second.
  const [swapTraffic, setSwapTraffic] = useA({ asks: [], answers: {} });
  const [servSwapTo, setServSwapTo] = useA({});
  const [churchEvents, setChurchEvents] = useA([]);
  const [myRsvps, setMyRsvps] = useA({});       // { eventId: 'going'|'maybe'|'no' }
  // THE LAST RSVP ATTEMPT THAT DID NOT COME BACK CONFIRMED, per event: { verdict, next }. A REF, not state:
  // it must survive the re-render the subscription causes without causing one of its own, and setRsvp has to
  // read it synchronously on the very next tap. See setRsvp below for what it is for.
  const rsvpUnsureRef = useAR({});
  const [openServing, setOpenServing] = useA(servingParam === '1');
  const [servingTab, setServingTab] = useA('serving');   // which Serving tab to land on (e.g. 'care' from the cared-for banner)
  const [careFocus, setCareFocus] = useA(null);          // a care need id to auto-open when Serving → Care opens (deep-link from the banner)
  const [eventOv, setEventOv] = useA(null);   // focused event-detail sheet
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub || '';
    const F = window.Fellowship; if (!F) return;
    // cache-first: paint my serving requests / replies / RSVPs so the "You're serving" card + RSVP state
    // don't flash blank while the network subs catch up.
    setServReqs(lsGet('trinityone.serv.reqs.' + np, []));
    setServReplies(lsGet('trinityone.serv.replies.' + np, {}));
    setMyRsvps(lsGet('trinityone.serv.rsvps.' + np, {}));
    setSwapTraffic({ asks: [], answers: {} }); setServSwapTo({});
    const subs = [];
    if (F.subscribeSwapTraffic) subs.push(F.subscribeSwapTraffic(x => setSwapTraffic(x || { asks: [], answers: {} })));
    if (F.subscribeMyServingRequests) subs.push(F.subscribeMyServingRequests(x => { setServReqs(x); lsSet('trinityone.serv.reqs.' + np, x); }));
    if (F.subscribeMyReqReplies) subs.push(F.subscribeMyReqReplies((x, extra) => { setServReplies(x); setServSwapTo((extra && extra.swapTo) || {}); lsSet('trinityone.serv.replies.' + np, x); }));
    if (F.subscribeMyRsvps) subs.push(F.subscribeMyRsvps(x => { setMyRsvps(x); lsSet('trinityone.serv.rsvps.' + np, x); }));
    return () => subs.forEach(u => { try { u && u(); } catch {} });
  }, [activeChurch, idTick, connTick]);
  // paint events from cache IMMEDIATELY (not behind the lazy gate), then lazy-subscribe for fresh
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    setChurchEvents(np ? lsGet('trinityone.serv.events.' + np, []) : []);
  }, [activeChurch, churches]);
  useAE(() => {
    if (!lazyReady) return;
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    if (!np || !(window.Fellowship && window.Fellowship.subscribeChurchEvents)) return;
    return window.Fellowship.subscribeChurchEvents(np, x => { setChurchEvents(x); lsSet('trinityone.serv.events.' + np, x); });
  }, [activeChurch, churches, connTick, lazyReady]);
  // The church's LICENSED Bibles (NLT, NIV, ... through the church's own API key). The key goes straight into the engine and is never put in
  // React state or localStorage; leaving the church (or removing the list) takes the licensed translations out of the reader again.
  useAE(() => {
    if (!lazyReady) return;
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    if (!np || !window.Fellowship || !window.Fellowship.subscribeChurchBibleApi || !Bible.setLicensed) { if (Bible.setLicensed) Bible.setLicensed(null); return; }
    const un = window.Fellowship.subscribeChurchBibleApi(np, cfg => Bible.setLicensed(cfg));
    return () => { try { un && un(); } catch {} };
  }, [activeChurch, churches, connTick, lazyReady]);
  // the church's published rota/rosters/services — lets a member see who else is on the team that
  // day, who they can ask to swap, and a month view of services + events.
  const [churchRotas, setChurchRotas] = useA([]);
  // The church's choice of who may SEE the rota. 'church' — the open default — is the value for every
  // church that has never touched the setting, and the value we keep if the relay never answers: the
  // relay is what enforces this, so the app guessing 'restricted' would hide a screen nobody restricted.
  const [rotaVis, setRotaVis] = useA('church');
  const [churchRosters, setChurchRosters] = useA([]);
  const [churchServices, setChurchServices] = useA([]);
  const [churchRunsheets, setChurchRunsheets] = useA([]);   // per-service order-of-service + songs
  const [churchTeams, setChurchTeams] = useA([]);   // team groups (for names/icons in rota-derived serving)
  const [churchGroups, setChurchGroups] = useA([]); // all groups/rooms/teams (for group-leader event posting)
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    if (!np || !window.Fellowship) { setRotaVis('church'); setChurchRotas([]); setChurchRosters([]); setChurchServices([]); setChurchRunsheets([]); setChurchTeams([]); setChurchGroups([]); return; }
    // paint from cache first so the serving cards (rota / services / run sheets / teams) don't flash blank
    // while the network sub catches up — the same cache-first trick the Care cards already use.
    setChurchRotas(lsGet('trinityone.serv.rotas.' + np, []));
    setChurchRosters(lsGet('trinityone.serv.rosters.' + np, []));
    setChurchServices(lsGet('trinityone.serv.services.' + np, []));
    setChurchRunsheets(lsGet('trinityone.serv.runsheets.' + np, []));
    { const cg = lsGet('trinityone.serv.groups.' + np, []); setChurchGroups(cg); setChurchTeams(cg.filter(g => g && g.kind === 'team')); }
    const F = window.Fellowship, subs = [];
    if (F.subscribeChurchRotas) subs.push(F.subscribeChurchRotas(np, x => { setChurchRotas(x); lsSet('trinityone.serv.rotas.' + np, x); }));
    if (F.subscribeRotaSettings) subs.push(F.subscribeRotaSettings(np, s => setRotaVis((s && s.visibility) || 'church')));
    if (F.subscribeChurchRosters) subs.push(F.subscribeChurchRosters(np, x => { setChurchRosters(x); lsSet('trinityone.serv.rosters.' + np, x); }));
    if (F.subscribeChurchServices) subs.push(F.subscribeChurchServices(np, x => { setChurchServices(x); lsSet('trinityone.serv.services.' + np, x); }));
    if (F.subscribeChurchRunsheets) subs.push(F.subscribeChurchRunsheets(np, x => { setChurchRunsheets(x); lsSet('trinityone.serv.runsheets.' + np, x); }));
    if (F.subscribeChurchGroups) subs.push(F.subscribeChurchGroups(np, (gs) => { const g = gs || []; setChurchGroups(g); setChurchTeams(g.filter(x => x && x.kind === 'team')); lsSet('trinityone.serv.groups.' + np, g); }));
    return () => subs.forEach(u => { try { u && u(); } catch {} });
  }, [activeChurch, churches, connTick]);
  // ── CHILDREN'S CHECK-IN: THE REGISTER, FOR SOMEBODY CLEARED TO WORK THE DOOR ────────────────────────────
  // Slice 3 of reference/SCOPE-CHECKIN-SURFACES-2026-09-09.md, read half. Feeds the Kids tab in
  // ServingScreen; see Fellowship.subscribeCheckinRegister for the whole chain and what each field means.
  //
  // NOT CACHED IN localStorage, unlike its neighbours above, and that is the one deliberate difference. Those
  // paint from cache so a serving card does not flash blank. THIS one must not: a stale register is a leader
  // reading names and pickup codes for a room that has moved on, and the four states this screen exists to
  // tell apart ("no key yet" / "cannot open" / "another session" / a real row) are all about what is true on
  // this phone RIGHT NOW. The docs hub already persists the ciphertext, so a cold start is not a blank
  // screen — it is the same reader over the same corpus, which is the honest kind of fast.
  //
  // `defaults` MATTERS: cleared:false with no keys is what makes the tab absent, so a church switch or a
  // signed-out phone must land back on it rather than keep the last church's answer.
  const CK_NONE = { cleared: false, lapsed: false, notYet: false, withdrawn: false, from: null, until: null, lifetime: '', sessions: [], keysHeld: 0, unreadable: 0, foreign: 0, settled: false };
  // THE PARENT'S HALF, at rest. `settled:false` so the card can tell "nothing has arrived yet" from "nothing
  // is there", exactly as CK_NONE above does for the worker's.
  const MYKIDS_NONE = { children: [], askAtDesk: 0, settled: false };
  // ── THE ONE FACT BOTH CHECK-IN SUBSCRIPTIONS BELOW DEPEND ON: does this phone hold its signing key yet ──
  //
  // Both readers return a DEAD no-op without one (`if (!me || !sk) { cb(EMPTY); return () => {}; }`), so on a
  // PIN-locked boot — which is every member the wizard talked into a PIN — they register no handler at all and
  // the screen stays empty until something re-runs the effect.
  //
  // WHY NOT `idTick`, which is the obvious answer and was the first one written here. Two measured reasons,
  // both from the 2026-09-11 audit of that attempt:
  //   1. IT IS TOO EARLY. `idTick` bumps on `trinity-identity` — but deriveFromIdentity (src/fellowship.src.js)
  //      IS that event's listener, and it AWAITS exportMnemonic() (a native SecureStorage read, which this repo
  //      has measured as deferred for minutes on a sleeping screen) BEFORE assigning `sk`. So the re-run that
  //      `trinity-identity` triggers still finds no key and registers the same dead no-op. What actually
  //      rescues it is the LATER `trinity-profiles` dispatch, after `sk` is set — which idTick also listens to,
  //      so the fix worked while the reason given for it was wrong.
  //   2. IT IS FAR TOO NOISY. `trinity-profiles` fires once per arriving kind-0 and once per opened sealed
  //      name, so in a church of N members idTick bumps N times — N teardown/re-register cycles of the docs
  //      hub plus N replays of its buffered slice, on the two screens where a blank is a safeguarding lie.
  //      This codebase has paid for that churn twice already (_mergeChurchProfile's "teardown/reopen storm",
  //      and the setChurches guard whose churn raced Care-settings delivery and lost).
  //
  // So depend on the ANSWER, not on the notifications. `keyReady` is read at render, flips false->true exactly
  // once, and the render that observes the flip is the one idTick's `trinity-profiles` bump causes — the tick
  // is still the wake-up, it is just no longer the dependency. Same read as `myServPub` further down.
  const keyReady = !!(window.Fellowship && window.Fellowship.myPubkey);
  const [checkinRegister, setCheckinRegister] = useA(CK_NONE);
  useAE(() => {
    if (!lazyReady) return;
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !F || !F.subscribeCheckinRegister) { setCheckinRegister(CK_NONE); return; }
    return F.subscribeCheckinRegister(np, setCheckinRegister);
    // `keyReady` IS LOAD-BEARING — see the note above it for what it is and why it is not `idTick`. Without
    // it nothing re-runs this effect when the key lands: connTick USUALLY does the job (unlock ->
    // deriveFromIdentity -> reconnectAll -> `trinity-reconnect` -> connTick), but that reconnect is
    // CONDITIONAL — src/fellowship.src.js's deriveFromIdentity runs it only `if (wasKeyless && sk)` AND some
    // church-doc hub is already open. Unlock before any hub has opened and connTick never moves, so this
    // effect keeps the dead no-op it registered at mount for the rest of the session.
    //
    // ⚠ THIS IS NOT THE FIX FOR THE 2026-09-11 TWO-PHONE BLOCKER (a parent's screen not updating while the
    // app is open) and must not be recorded as one. At step 3 of
    // reference/DEVICE-VERIFICATION-two-phone-2026-09-11.md that phone was showing a child CORRECTLY — its
    // handler was registered and past the guard — and a second child eight seconds later never arrived, which
    // no re-subscribe can explain. scripts/a-parents-open-screen-is-told-live.test.mjs excludes the relay's
    // live fanout for the filters it tests, and NOT for the `since` cursor a returning phone actually sends.
    // The blocker is open.
  }, [activeChurch, churches, connTick, lazyReady, keyReady]);
  // MY OWN CHILDREN AT TODAY'S SESSION — STEP 2 of the parent surface, and the other half of check-in in
  // this app. `checkinRegister` above is the WORKER's view and needs a clearance and a session key;
  // THIS ONE NEEDS NEITHER AND IS FOR EVERY PARENT. It emits { children, askAtDesk, settled }, where
  // `children` are only ever the records whose guardian copy THIS PHONE'S OWN KEY opened — see
  // Fellowship.subscribeMyChildrenCheckins for the two conditions and why both are required.
  const [myChildren, setMyChildren] = useA(MYKIDS_NONE);
  useAE(() => {
    if (!lazyReady) return;
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !F || !F.subscribeMyChildrenCheckins) { setMyChildren(MYKIDS_NONE); return; }
    return F.subscribeMyChildrenCheckins(np, setMyChildren);
    // `keyReady` for the same reason as the register above, including the warning about what it does NOT fix.
  }, [activeChurch, churches, connTick, lazyReady, keyReady]);
  // A WORKER CHECKS A CHILD IN — slice B. The raw session key never enters React; this hands the record to
  // Fellowship.writeCheckin, which seals it under the key the reader unwrapped and publishes it. Returns the
  // { ok, reason } the screen shows LOUDLY on failure (§8), or { ok:false } when the app is not ready.
  const checkinAdd = async (rec) => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !F || !F.writeCheckin) return { ok: false, reason: 'unavailable' };
    return F.writeCheckin(np, rec);
  };
  // A PARENT SAYS "WE ARE HERE" — §3b of reference/PLAN-CHECKIN-NO-TYPING-2026-09-11.md, and the FIRST
  // product caller Fellowship.writeArrival has ever had. It signs `checkinarrival:<sid>:<ownpub>`, carries no
  // child's name and no key material, and the relay gates it at all four doors. Returns { ok, reason }, and
  // the screen must word all THREE outcomes — `refused` is settled, `unconfirmed` means nobody answered and
  // the arrival may well be on the worker's screen already (device finding F1, 2026-09-11).
  const checkinArrive = async (rec) => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !F || !F.writeArrival) return { ok: false, reason: 'unavailable' };
    return F.writeArrival(np, rec);
  };
  // slice C: a worker releases a child. The CODE MATCH is on the screen (KidsRow); this only writes the
  // release document the match (or a manual release) produces. Returns { ok, reason }.
  const checkinRelease = async (rec) => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !F || !F.releaseCheckin) return { ok: false, reason: 'unavailable' };
    return F.releaseCheckin(np, rec);
  };
  // safeguarding: is THIS member a child for the active church, and who's cleared to contact youth.
  // Used to show a child only child-safe groups and to gate DMs (the relay enforces both regardless).
  // minorsKnown starts FALSE, and that is the whole point: an empty minors list is not the same answer as
  // "this church has no children", and the care-request triage on this phone must not read it as one.
  const [safeguard, setSafeguard] = useA({ minors: [], approved: [], guardians: {}, isMinor: false, minorsKnown: false });
  useAE(() => {
    if (!lazyReady) return;
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !F || !F.subscribeChurchSafeguard) { setSafeguard({ minors: [], approved: [], guardians: {}, isMinor: false, minorsKnown: false }); return; }
    return F.subscribeChurchSafeguard(np, setSafeguard);
  }, [activeChurch, churches, connTick, lazyReady]);
  const [assumeMinor, setAssumeMinor] = useA(false);
  // WHICH CHURCH `assumeMinor` HAS ACTUALLY BEEN ANSWERED FOR (sim A2 #9). `assumeMinor` itself starts FALSE and
  // must keep doing so — `_eventVisibleToMe` below reads it, and starting it true would hide events from every
  // adult on every boot — which means `false` cannot tell "the engine says adult" from "the engine has not
  // answered yet". This does: it holds the active church's id once the effect below has settled (answer OR
  // failure) for it, so a church switch needs no explicit reset (the stored id simply stops matching). It is the
  // id, not the npub, so this adds no new `churches.find(...)` resolution site (scripts/active-church-heal pins
  // the count of those).
  const [assumeKnownFor, setAssumeKnownFor] = useA('');
  useAE(() => {
    let live = true;
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !F || !F.assumeMinor) return;
    Promise.resolve(F.assumeMinor(np))
      .then(v => { if (live) { setAssumeMinor(!!v); setAssumeKnownFor(activeChurch); } })
      .catch(() => { if (live) { setAssumeMinor(true); setAssumeKnownFor(activeChurch); } });
    return () => { live = false; };
  }, [activeChurch, churches, safeguard.isMinor]);
  const iAmMinor = safeguard.isMinor || assumeMinor;
  // THREE ANSWERS for the screens that must not word themselves for an adult while the app is still finding out
  // who is holding the phone (sim A2 #8, #9):
  //   'minor' — the church has told this phone, in this person's own sealed clearance, that they are a child
  //   'maybe' — we have not heard yet, OR the engine assumes a child (safeguarding is in use here and nothing says
  //             this member is an adult). `safeguard.isMinor` alone is false for the whole of that window, so a child
  //             was shown the ADULT care card until their clearance landed.
  //   'adult' — the engine has answered for THIS church and the answer is "not a child"
  // With no church there is nothing to decide, so it is 'adult'. Additive: nothing that reads `safeguard.isMinor`
  // changed.
  const minorState = safeguard.isMinor ? 'minor' : ((activeChurch && assumeKnownFor !== activeChurch) || assumeMinor) ? 'maybe' : 'adult';
  // safeguarding: pick up STEWARD-INITIATED guardian links addressed to me (a church-signed, encrypted notice)
  // so a child a steward linked me to appears in my family view even though I never set it up on this device.
  useAE(() => {
    if (!lazyReady) return;
    const F = window.Fellowship;
    if (!F || !F.subscribeGuardianNotices) return;
    return F.subscribeGuardianNotices();
    // `keyReady` (whole-branch audit, 2026-10-01): with no key the subscription registers nothing, and connTick
    // re-runs this only when an unlock's reconnect fires — which needs a church-doc hub already open (see the
    // note on keyReady above). Unlock before one opens and the parent's notices are never read this session;
    // with the saved stamp the Family sheet then says "Couldn't reach your church" all session.
  }, [connTick, lazyReady, keyReady]);
  // joining: whether the active church gates joining behind steward approval, and whether I'm still pending
  const [joinState, setJoinState] = useA({ approval: false, isAdmitted: true, isPending: false });
  // FOR THE FIRST-RUN TOUR (app/member-tour.jsx, audit M1). Was this person still waiting for approval when the app
  // started? Read once, from the join answer cached for the active church (written below; offline fallback reads
  // the same key) — such a person is not an upgrading member and still has the Community part to come.
  const [tourPendingAtBoot] = useA(() => {
    let c = null; try { c = JSON.parse(localStorage.getItem('trinityone.joinstate.' + activeChurch) || 'null'); } catch (e) {}
    return !!(c && c.isPending && !c.removed);
  });
  const joinChurchRef = React.useRef(null);
  useAE(() => {
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    const F = window.Fellowship;
    if (!np || !F || !F.subscribeChurchJoin) { setJoinState({ approval: false, isAdmitted: true, isPending: false, loaded: true, churchId: activeChurch }); joinChurchRef.current = null; return; }
    // show a neutral loading until the sub resolves — stops the community flashing before a pending join resolves.
    // reset only on an actual church change, not a mere reconnect (connTick), else the tab would blink each reconnect.
    if (joinChurchRef.current !== activeChurch) { setJoinState({ approval: false, isAdmitted: true, isPending: false, loaded: false, churchId: activeChurch }); joinChurchRef.current = activeChurch; }
    const WAS_KEY = 'trinityone.wasadmitted.' + activeChurch;
    const unsub = F.subscribeChurchJoin(np, (s) => {
      // REMOVED IS NOT PENDING. A member who was once admitted and is now pending has been taken OUT — blocked,
      // or dropped from the admitted list — not left waiting for a first approval. Shown the newcomer's
      // "your request has been sent, a steward usually lets people in within a day", a removed member waits
      // for a day that never comes, and for a safeguarding removal that is precisely the wrong message. The
      // signal is local and certain: this church once told us isAdmitted, and now does not. A brand-new
      // applicant never saw isAdmitted true.
      let wasAdmitted = false; try { wasAdmitted = lsGet(WAS_KEY) === '1'; } catch (e) {}
      if (s.isAdmitted) { wasAdmitted = true; try { lsSet(WAS_KEY, '1'); } catch (e) {} }
      // NOT WHEN WE COULD NOT ASK. `admitted` is a gated read, so a refused NIP-42 proof empties it — and
      // every term here is then true for exactly the member this is supposed to protect: one this phone HAS
      // seen admitted. Under a skewed clock that made Chat announce "You're no longer in this church — your
      // access has been removed", which is worse than the "waiting to be let in" the Today card was fixed
      // for, and it was being cached to localStorage as the offline answer. Found by audit, 2026-09-05.
      const removed = !!(wasAdmitted && s.approval && !s.isAdmitted && !s.authFailed);
      // churchId: WHICH church this answer is about. The community menu's "Invite someone" is shown only when it
      // matches the church on screen, so a stale "open" from the previous church can never paint for one render (L1).
      setJoinState({ ...s, removed, loaded: true, churchId: activeChurch });
      // Cache this church's LAST-KNOWN real join state, so an offline reopen can show the TRUTH (pending stays
      // pending, admitted stays admitted) instead of a hardcoded "you're in".
      // Cache only what we were ABLE to establish. Caching an unreachable read makes the wrong answer
      // survive the reconnect that would have corrected it.
      if (!s.authFailed) lsSet('trinityone.joinstate.' + activeChurch, { approval: !!s.approval, isAdmitted: !!s.isAdmitted, isPending: !!s.isPending, removed });
    });
    // OFFLINE FALLBACK: if the relay never answers (offline / hostile network / relay down), don't spin forever —
    // and DON'T pretend the member is admitted (the old fallback hardcoded isAdmitted:true, so a brand-new member
    // on a dead relay was shown the full community as if they'd joined). Restore this church's last-known state if
    // we have one (+ offline flag); otherwise mark it `unknown` so Chat shows an honest "can't reach — still
    // trying", not a fake community. connTick (foreground/online) re-runs this effect; ctx.retryConnection forces it.
    const offlineT = setTimeout(() => setJoinState(js => {
      if (js && js.loaded) return js;
      let cached = null; try { cached = JSON.parse(localStorage.getItem('trinityone.joinstate.' + activeChurch) || 'null'); } catch (e) {}
      return cached ? { ...cached, loaded: true, offline: true, churchId: activeChurch } : { approval: false, isAdmitted: false, isPending: false, loaded: true, offline: true, unknown: true, churchId: activeChurch };
    }), 6000);
    return () => { clearTimeout(offlineT); if (typeof unsub === 'function') unsub(); };
  }, [activeChurch, churches, connTick]);
  // tell the member the moment they're approved (pending → admitted), within the same church session
  const approvedToastedRef = React.useRef(false);   // once per church — the join sub flickers isPending on reconnect, which was re-toasting
  useAE(() => {
    // persist the "already welcomed" flag per church — the in-memory ref reset every launch, and the join sub
    // flickers pending→admitted on each reconnect, which re-fired the toast. localStorage = once, ever.
    const key = activeChurch ? 'trinityone.approvedToast.' + activeChurch : null;
    let already = approvedToastedRef.current;
    if (!already && key) { try { already = localStorage.getItem(key) === '1'; } catch (e) {} }
    // NO LONGER REQUIRES HAVING WATCHED THE TRANSITION. This also demanded `wasPendingRef.current` — the
    // app had to be open and to have SEEN the pending state before admission landed. A steward takes up to
    // a day, and the help tells the member closing the app is fine ("If you close it, nothing is lost").
    // So the common case — approved while the app was shut — reopened to a church that simply worked, with
    // nothing ever saying they were in. Measured 2026-09-07: an admitted member's screen carried no
    // admission notice at all; the waiting card had just disappeared. Meanwhile the help promises "Leave
    // the app open and you will see it happen", which the app then did not do for anyone who did not.
    //
    // Safe to fire on the standing state rather than the edge, because isAdmitted is a POSITIVE signal:
    // it means "my key is on the church's admitted list", read live. A refused or ungated read comes back
    // EMPTY (fellowship.src.js carries that note), so this can be falsely NEGATIVE but never falsely
    // positive — which is the direction that matters. It cannot congratulate someone who is not in.
    //
    // Repeats are still prevented by the persisted per-church flag below, which is what actually made the
    // old ref necessary; the ref alone reset on every launch.
    if (joinState.approval && joinState.isAdmitted && !joinState.isPending && !already) {
      const nm = (churches.find(c => c.id === activeChurch) || {}).name || 'your church';
      toast('You’re approved — welcome to ' + nm + '!');
      approvedToastedRef.current = true;
      try { if (key) localStorage.setItem(key, '1'); } catch (e) {}
    }
  }, [joinState.isPending, joinState.isAdmitted, joinState.approval]);
  React.useEffect(() => { try { if (typeof dpBootNotifications === 'function') dpBootNotifications(); } catch (e) {} }, []);
  React.useEffect(() => { approvedToastedRef.current = false; }, [activeChurch]);   // reset on church switch
  // Has the ACTIVE church let this person in? For the first-run tour's Community part only (audit M1). Two positive
  // answers, neither falsely positive: my key is on the admitted list (isAdmitted — the approved toast above relies
  // on it), or the church's trusted policy needs no approval (openKnown, default-deny in the engine). `loaded` is
  // required: the initial state says isAdmitted:true before anything has been asked. isPending alone is not used —
  // the policy is last-document-wins and can briefly read "no approval" before it arrives.
  const tourAdmitted = (() => {
    const js = joinState || {};
    const np = (churches.find(c => c.id === activeChurch) || {}).npub;
    return !!(np && js.loaded && js.churchId === activeChurch && !js.removed && !js.isPending && (js.isAdmitted || js.openKnown));
  })();
  // events posted by group leaders (members the church empowered) — merged into the church's events
  const [groupEvents, setGroupEvents] = useA([]);
  // depend on STABLE string keys (npub + sorted group-ids), not the array refs — else this re-subscribes on
  // nearly every render and the events list blinks empty→full→empty (the "event keeps reappearing" flicker).
  const _geNp = (churches.find(c => c.id === activeChurch) || {}).npub;
  const _geGidsKey = churchGroups.map(g => g.id).filter(Boolean).sort().join(',');
  useAE(() => {
    if (!lazyReady) return;
    const F = window.Fellowship; const gids = _geGidsKey ? _geGidsKey.split(',') : [];
    if (!_geNp || !F || !F.subscribeGroupEvents || !gids.length) { setGroupEvents([]); return; }
    return F.subscribeGroupEvents(_geNp, gids, setGroupEvents);
  }, [_geNp, _geGidsKey, connTick, lazyReady]);
  // ── NETWORKS IN THE MEMBER APP (owner decisions 2026-11-19, reference/DOMAIN.md "Network content in the member app") ──
  // A network is NEVER a church here: no switcher entry, no "view the network". Its content reaches a member three ways only:
  //   · a tab inside What's happening (ctx.netTabs, drawn by ServingScreen), titled with the network's custom SHORT NAME;
  //   · one quiet line + a dot on the What's happening card while an update is unread (ctx.netLine);
  //   · its events inside Events / Calendar, tagged, with no RSVP (merged into ctx.churchEvents below, only while the church's
  //     own calendar feature is on).
  // Everything is behind NETWORKS_ENABLED (app/data.jsx): with it off no network is even looked up.
  // The networks the active church has joined (it publishes network:<networkPub>). TAGGED WITH THE CHURCH IT WAS READ FOR (audit of 590fa968):
  // the engine's address reader never emits on an empty answer, so after a switch to a church in no network the list from the PREVIOUS church
  // would stay on screen for ever. A list read for another church is simply not used.
  const _netNp = (churches.find(c => c.id === activeChurch) || {}).npub || '';
  const [churchNetsFor, setChurchNetsFor] = useA({ cp: '', list: [] });
  useAE(() => {
    if (!lazyReady) return;
    const np = _netNp;
    if (window.NETWORKS_ENABLED !== true || !np || !(window.Fellowship && window.Fellowship.subscribeChurchNetworks)) { /* NETWORKS SWITCH (app/data.jsx): off = a member follows no network */ setChurchNetsFor({ cp: np, list: [] }); return; }
    setChurchNetsFor({ cp: np, list: [] });
    return window.Fellowship.subscribeChurchNetworks(np, (list) => setChurchNetsFor({ cp: np, list: Array.isArray(list) ? list : [] }));
  }, [_netNp, connTick, lazyReady]);
  const churchNetworks = (churchNetsFor.cp && churchNetsFor.cp === _netNp) ? churchNetsFor.list : [];
  // CHILD GUARD (owner 2026-10-21, re-confirmed 2026-11-18): the church's MARKINGS are trusted -- an unmarked member is an adult and is served,
  // exactly as the relay's netReader serves by marking (minorOf). The only client guard is: nothing until this church has ANSWERED.
  // Fellowship.minorStanding answers 'marked' | 'unmarked' | 'unknown' (src/fellowship.src.js _minorStanding). It is NOT assumeMinor:
  // assumeMinor also says "true" for a lookup that failed AND for an unmarked member of a church that uses safeguarding (the feed's
  // assume-a-child policy), and it cannot tell those apart. So: unknown / failed / not yet settled -> not cleared (no subscription, nothing
  // painted); settled 'unmarked' -> cleared; 'marked' or the church's own clearance saying child (safeguard.isMinor) -> never.
  // STEP-2 SEAM (child-friendly posts, DOMAIN.md 2026-11-18): when a church opts in, a marked child will be served only posts tagged
  // "Suitable for children". That changes THIS line (and filters the posts by their tag) -- nothing on the screens decides it.
  // The answer is KEYED BY CHURCH AND BY WHO IS HOLDING THE PHONE (audit of 131b7e4f, F2): an identity swapped without a reload must never
  // inherit the last person's 'unmarked'. 'unknown' is RETRIED on a short backoff (NET_STANDING_RETRY_MS), still fail-closed in between,
  // so an adult is not left blank until the next reconnect on a cold boot where the relay had not authenticated yet.
  const _netMe = (window.Fellowship && window.Fellowship.myPubkey) || '';
  const _netStandKey = _netNp && _netMe ? _netNp + '|' + _netMe : '';
  const [netStanding, setNetStanding] = useA({ key: '', v: 'unknown' });
  useAE(() => {
    let live = true, timer = null;
    const key = _netStandKey, np = _netNp, F = window.Fellowship;
    if (window.NETWORKS_ENABLED !== true || !key || !F || typeof F.minorStanding !== 'function') { setNetStanding({ key, v: 'unknown' }); return; }
    const ask = (attempt) => {
      let q; try { q = F.minorStanding(np); } catch (e) { q = Promise.reject(e); }
      Promise.resolve(q).then(v => (v === 'marked' || v === 'unmarked') ? v : 'unknown', () => 'unknown').then(v => {
        if (!live) return;
        setNetStanding({ key, v });
        if (v === 'unknown' && attempt < NET_STANDING_RETRY_MS.length) timer = setTimeout(() => { if (live) ask(attempt + 1); }, NET_STANDING_RETRY_MS[attempt]);
      });
    };
    ask(0);
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [_netStandKey, safeguard.isMinor, connTick]);
  const netCleared = window.NETWORKS_ENABLED === true && !!_netStandKey && netStanding.key === _netStandKey && netStanding.v === 'unmarked' && !safeguard.isMinor;
  // The network's PUBLIC profile (kind-0): its name and the short name its steward chose for the members' tab. Only a profile SIGNED BY THE
  // NETWORK KEY counts (netProfileOf): a name is the one thing a stranger could try to put on this tab.
  const [netProfiles, setNetProfiles] = useA({});   // networkPub -> { name, shortName, at }
  const _netProfKey = churchNetworks.map(n => n.networkPub).sort().join(',');
  useAE(() => {
    const F = window.Fellowship;
    if (!netCleared || !_netProfKey || !(F && F.subscribeNetworkProfile)) return;
    const offs = churchNetworks.map(n => F.subscribeNetworkProfile(n.npub, (e) => {
      const p = netProfileOf(e, n.networkPub); if (!p) return;
      setNetProfiles(m => (m[n.networkPub] && m[n.networkPub].at > p.at) ? m : ({ ...m, [n.networkPub]: p }));
    }));
    return () => offs.forEach(o => { try { o && o(); } catch {} });
  }, [_netProfKey, netCleared]);   // eslint-disable-line
  const _netTitle = (pub) => { const p = netProfiles[pub] || {}; return p.shortName || p.name || 'Network'; };
  // The network's announcements + events, SEALED in two hops (subscribeNetworkContent): 'locked' until the church's re-seal of the ring has
  // reached this phone -- "waiting for your church", never an error. Keyed church|network, so a church switch never shows one church's state
  // for another's.
  const _actNpub = (churches.find(c => c.id === activeChurch) || {}).npub || '';
  const [netContentBy, setNetContentBy] = useA({});   // '<churchNpub>|<networkPub>' -> { state, announcements, events }
  useAE(() => {
    const F = window.Fellowship;
    if (!netCleared || !_actNpub || !_netProfKey || !(F && F.subscribeNetworkContent)) return;
    const subs = churchNetworks.map(n => F.subscribeNetworkContent(n.npub, _actNpub, (r) => setNetContentBy(m => ({ ...m, [_actNpub + '|' + n.networkPub]: {
      state: r && r.state === 'ready' ? 'ready' : 'locked',
      announcements: ((r && r.announcements) || []).map(p => ({ ...p, _networkPub: n.networkPub })),
      events: ((r && r.events) || []).map(e => ({ ...e, _networkPub: n.networkPub })),
    } }))));
    return () => subs.forEach(o => { try { o && o(); } catch {} });
  }, [_netProfKey, netCleared, _actNpub, connTick]);   // eslint-disable-line
  // Per-device "read" mark, one per church+network: the newest update this member has looked at on the Network tab.
  // localStorage['trinityone.netSeen'] = { '<churchNpub>|<networkPub>': <created_at> }. Writer: markNetTabSeen (ServingScreen's Network tab).
  const [netSeen, setNetSeen] = useA(() => { try { return JSON.parse(localStorage.getItem('trinityone.netSeen') || '{}') || {}; } catch { return {}; } });
  const netTabs = !netCleared ? [] : churchNetworks.map(n => {
    const c = netContentBy[_actNpub + '|' + n.networkPub];
    const title = _netTitle(n.networkPub);
    const prof = netProfiles[n.networkPub] || {};
    const announcements = ((c && c.announcements) || []).map(a => ({ ...a, _network: title })).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const events = ((c && c.events) || []).map(e => ({ ...e, _network: title }));
    const seenAt = Number(netSeen[_actNpub + '|' + n.networkPub] || 0);
    return { networkPub: n.networkPub, npub: n.npub, key: 'net:' + n.networkPub, title, name: prof.name || title, state: c ? c.state : 'loading', announcements, events,
      unread: announcements.filter(a => (a.ts || 0) > seenAt) };
  });
  const netEvents = netTabs.flatMap(t => t.events);
  const netAnnouncements = netTabs.flatMap(t => t.announcements).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  // The ONE line on the What's happening card: the newest unread update across this church's networks (only from the last 60 days, so a
  // fresh install is not greeted by a months-old post). null = nothing unread = no line and no dot.
  const netLine = (() => {
    const cut = Math.floor(Date.now() / 1000) - 60 * 24 * 3600;
    let best = null;
    for (const t of netTabs) for (const a of t.unread) if ((a.ts || 0) > cut && (!best || (a.ts || 0) > (best.ts || 0))) best = { ...a, tabKey: t.key, title: t.title };
    return best;
  })();
  const markNetTabSeen = (networkPub) => {
    const t = netTabs.find(x => x.networkPub === networkPub); if (!t || !_actNpub) return;
    const top = t.announcements.reduce((m, a) => Math.max(m, a.ts || 0), 0);
    const k = _actNpub + '|' + networkPub;
    if (!top || top <= Number(netSeen[k] || 0)) return;
    const next = { ...netSeen, [k]: top };
    setNetSeen(next);
    try { localStorage.setItem('trinityone.netSeen', JSON.stringify(next)); } catch {}
  };
  // broadcast-channel posts from the church (kind-1 in its broadcast groups) — surfaced as notifications
  const [broadcastMsgs, setBroadcastMsgs] = useA([]);
  useAE(() => {
    const F = window.Fellowship;
    const bcIds = churchGroups.filter(g => g.kind === 'broadcast').map(g => g.id);
    if (!F || !F.subscribeGroups || !bcIds.length) { setBroadcastMsgs([]); return; }
    const seen = new Set();
    const off = F.subscribeGroups(bcIds, (gid, e) => {
      if (seen.has(e.id)) return; seen.add(e.id);
      let text = e.content || ''; try { const j = JSON.parse(text); if (j && (j.text || j.ref)) text = j.text || j.ref; } catch (err) {}
      setBroadcastMsgs(prev => prev.some(x => x.id === e.id) ? prev : [...prev, { id: e.id, gid, text, ts: e.created_at }]);
    });
    return off;
  }, [activeChurch, churchGroups, connTick]);

  // ── unified notifications feed: church resources + broadcasts + network announcements ──
  const _churchNameFor = (churches.find(c => c.id === activeChurch) || {}).name || 'Your church';
  // serving requests span EVERY followed church (one cross-church subscription), so the bell names the church
  // that SENT each one (item.church = hex), not the active church. Broadcasts/devos/events stay on _churchNameFor.
  const _servChurchNameFor = (cp) => {
    const F = window.Fellowship;
    if (!cp) return _churchNameFor;
    const c = F && F.toPub ? churches.find(x => { try { return x.npub && F.toPub(x.npub) === cp; } catch (e) { return false; } }) : null;
    return (c && c.name) || 'Your church';
  };
  const NOTIF_WINDOW = 60 * 24 * 3600;   // only surface things from the last ~60 days
  const _nowSec = Math.floor(Date.now() / 1000);
  const _childSafeGroupIds = React.useMemo(() => { const s = new Set(); churchGroups.forEach(g => { if (g && g.childsafe) s.add(g.id); }); return s; }, [churchGroups]);
  const _eventVisibleToMe = (e) => !iAmMinor || !e.groupId || _childSafeGroupIds.has(e.groupId);
  // PER-CHURCH FEATURE VISIBILITY (church.features; default-on). A feature hidden in the console must not leak
  // back through the notifications bell: calendar hides the "New event" rows (and their openEvent deep link),
  // resources hides the reading-plan, devotional and sermon rows. Serving/broadcast/network rows are a
  // different feature (rota has its own card; those are unaffected). Read off the active church, unset = on.
  const _notifFeat = ((churches.find(c => c.id === activeChurch) || {}).features) || {};
  const _notifCalOn = _notifFeat.calendar !== false;
  const _notifResOn = _notifFeat.resources !== false;
  const notifications = React.useMemo(() => {   // P8: recompute only when a notification source changes, not every render
    const out = [];
    netAnnouncements.forEach(a => out.push({ id: 'net:' + a.id, kind: 'network', group: a._network || 'Network', text: a.text, ts: a.ts, detail: true, networkPub: a._networkPub }));
    broadcastMsgs.forEach(m => out.push({ id: 'bc:' + m.id, kind: 'notice', group: _churchNameFor, text: m.text, ts: m.ts, groupObj: churchGroups.find(g => g.id === m.gid) || null }));
    // the feature-gated church-resource rows (devotional / sermon / reading plan / event) — built by
    // notifFeatureRows in screens-extras.jsx so the gate is point-of-use testable (App() cannot be rendered).
    notifFeatureRows({ churchDevos, pinnedSermon, churchPlans, churchEvents, churchName: _churchNameFor, eventVisible: _eventVisibleToMe, calOn: _notifCalOn, resOn: _notifResOn }).forEach(x => out.push(x));
    // asked to serve / put on the rota (sim 2026-10-02 #49) - built by notifServingItems in screens-extras.jsx
    const _d0 = new Date(); const _todayIso = _d0.getFullYear() + '-' + String(_d0.getMonth() + 1).padStart(2, '0') + '-' + String(_d0.getDate()).padStart(2, '0');
    notifServingItems(servReqs, _todayIso, _servChurchNameFor).forEach(x => out.push(x));
    return out.filter(n => n.ts && (_nowSec - n.ts) < NOTIF_WINDOW).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 40);
  }, [netAnnouncements, broadcastMsgs, churchDevos, pinnedSermon, churchPlans, churchEvents, churchGroups, safeguard, assumeMinor, _churchNameFor, servReqs, churches, _notifCalOn, _notifResOn]);   // eslint-disable-line
  // unread tracking (drives the bell badge); "seen" = newest ts the user has opened the panel at
  const [netSeenTs, setNetSeenTs] = useA(() => { try { return Number(localStorage.getItem('trinityone.net-seen') || 0); } catch { return 0; } });
  // A network update read on its Network tab (markNetTabSeen) is read here too: the bell does not keep counting what the member has seen.
  const netUnread = notifications.filter(n => (n.ts || 0) > netSeenTs && !(n.kind === 'network' && n.networkPub && (n.ts || 0) <= Number(netSeen[_actNpub + '|' + n.networkPub] || 0))).length;
  const markNetSeen = () => { const top = notifications[0] && notifications[0].ts; if (top && top > netSeenTs) { setNetSeenTs(top); try { localStorage.setItem('trinityone.net-seen', String(top)); } catch {} } };

  // ── "something new" on the Serving & events card ──────────────────────────────────────────────────────────
  // ONE MARK PER CHURCH. A member can belong to more than one, so this is keyed by the church's npub — the
  // same key the event cache above uses (`trinityone.serv.events.<npub>`) — and switching church swaps the
  // mark rather than sharing it.
  //
  //   localStorage['trinityone.servingSeen.<npub>']
  //     absent  -> first run: stamp NOW, show nothing
  //     '<sec>' -> the newest publish time this member has been shown
  //
  // Readers: this block; servingNewCount() in app/screens-today.jsx, via `ctx.servingSeenTs`.
  // Writers: this block only — the baseline effect below and markServingSeen(), which ctx.openServing() calls.
  //
  // WHAT IS COUNTED IS DECIDED ON THE SCREEN, from `ctx.churchEvents` — see the long note above
  // servingNewCount in app/screens-today.jsx for why it must be what this member is SERVED and never what the
  // church published.
  //
  // FIRST RUN STAMPS, IT DOES NOT COUNT. The baseline is NOW rather than the newest event in hand, because the
  // subscriptions land after this effect runs: stamping the newest of a list that is still empty would stamp 0
  // and then badge the church's whole back catalogue the moment it arrived. Someone joining a church with
  // fifty events on its calendar must see nothing, and NOW is the only value that is true before the data has
  // turned up.
  const servSeenNpub = (churches.find(c => c.id === activeChurch) || {}).npub || '';
  const servSeenKey = servSeenNpub ? 'trinityone.servingSeen.' + servSeenNpub : null;
  const [servSeenTs, setServSeenTs] = useA(null);
  useAE(() => {
    if (!servSeenKey) { setServSeenTs(null); return; }
    let v = null;
    try { const raw = localStorage.getItem(servSeenKey); v = (raw == null) ? null : (Number(raw) || 0); } catch { v = null; }
    if (v == null) { v = Math.floor(Date.now() / 1000); try { localStorage.setItem(servSeenKey, String(v)); } catch {} }
    setServSeenTs(v);
  }, [servSeenKey]);
  // Stamp PAST everything currently visible, so opening the card really does clear it. The rule for WHAT to
  // stamp lives next to the rule for what to count, in servingSeenStamp() in app/screens-today.jsx, so the two
  // halves cannot drift apart; this passes it the three source lists unexpanded (expandEvents copies `ts`
  // onto every occurrence, so the maximum is the same either way) and writes the answer.
  const markServingSeen = () => {
    if (!servSeenKey) return;
    const top = servingSeenStamp([...churchEvents.filter(_eventVisibleToMe), ...groupEvents, ...netEvents], Math.floor(Date.now() / 1000));
    try { localStorage.setItem(servSeenKey, String(top)); } catch {}
    setServSeenTs(top);
  };
  // derive serving items from requests + my replies (local date, not UTC)
  const _now = new Date();
  const todayStr = _now.getFullYear() + '-' + String(_now.getMonth() + 1).padStart(2, '0') + '-' + String(_now.getDate()).padStart(2, '0');
  const myServPub = (window.Fellowship && window.Fellowship.myPubkey) || '';
  // the church's published ROTAS are the source of truth for "I'm serving" — derive my slots from them,
  // then layer on any "can you serve?" request + my reply. (Before, this was request-only, so a member
  // placed on a published rota saw nothing until a request happened to arrive.)
  const _reqFor = (sid, tid, rid) => servReqs.find(r => !r.cancelled && r.serviceId === sid && r.teamId === tid && r.roleId === rid);
  // 'locked': I answered, but my reply is sealed under a church key this phone does not hold yet. Show the slot
  // as asked-and-waiting rather than guessing which answer it was; the real verdict replaces it when the key lands.
  const _verdict = (q) => { if (!q) return 'none'; const v = servReplies[q.id]; return (!v || v === 'locked') ? 'pending' : v; };
  const _teamMeta = (id) => churchTeams.find(g => g.id === id) || {};
  const _roleName = (tid, rid) => { const r = churchRosters.find(x => x.team === tid); const role = r && (r.roles || []).find(ro => ro.id === rid); return role ? role.name : ''; };
  const myRotaSlots = [];
  if (myServPub) for (const rota of churchRotas) {
    if (!rota.published || !rota.assign) continue;
    const svc = churchServices.find(s => s.id === rota.service);
    if (!svc || (svc.date || '') < todayStr) continue;
    for (const key in rota.assign) {
      const who = rota.assign[key]; if (!who || who.pub !== myServPub) continue;
      const [tid, rid] = key.split('::'); const tm = _teamMeta(tid); const q = _reqFor(rota.service, tid, rid);
      myRotaSlots.push({ id: 'rota:' + rota.service + ':' + key, req: q || null, serviceId: rota.service, teamId: tid, roleId: rid, teamName: tm.name || 'Serving', icon: tm.icon || 'hand', accent: tm.accent || 'var(--clay)', role: _roleName(tid, rid), date: svc.date, time: svc.time, service: svc.name, _verdict: _verdict(q) });
    }
  }
  myRotaSlots.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  // teams I'm ON THE ROSTER for (eligible to serve), even if not yet scheduled onto a published rota —
  // so a member who's been added to a team sees it, instead of a bare "you're not on the rota yet".
  const myRosterTeams = myServPub ? churchRosters
    .filter(r => (r.people || []).some(p => p.pub === myServPub))
    .map(r => { const tm = _teamMeta(r.team); return { id: r.team, name: tm.name || 'Serving team', icon: tm.icon || 'hand', accent: tm.accent || 'var(--clay)' }; }) : [];
  // pending "can you serve?" asks not yet answered (these take priority over a plain rota placement)
  // A LOCKED request has no date, role or team until the church's name key opens it — keep it anyway. The date
  // test dropped it (`'' >= today` is false), so a request this phone had received reached NO screen, and the
  // "Locked" row built for exactly this case could never appear (audit 2026-09-30, finding 5).
  //
  // …and only the ACTIVE church's. The request feed spans every church this member belongs to, but a church's
  // name key only loads while it is the active one — so church B's locked request sat on church A's screens
  // promising to open, and never did there (audit of d86fbac, #2). `church` on a request is the church's hex key.
  const _activeCp = (() => { try { const c = churches.find(x => x.id === activeChurch); return (c && c.npub && window.Fellowship && window.Fellowship.toPub) ? (window.Fellowship.toPub(c.npub) || '') : ''; } catch (e) { return ''; } })();
  const _lockedHere = (r) => !!(r && r._locked && _activeCp && r.church === _activeCp);
  const servPending = servReqs.filter(r => !r.cancelled && !servReplies[r.id] && (_lockedHere(r) || (!r._locked && (r.date || '') >= todayStr)));
  const _pendKey = new Set(servPending.map(r => r.serviceId + '|' + r.teamId + '|' + r.roleId));
  const servConfirmed = myRotaSlots.filter(s => s._verdict !== 'decline' && s._verdict !== 'swap' && !_pendKey.has(s.serviceId + '|' + s.teamId + '|' + s.roleId));
  const servDeclined = myRotaSlots.filter(s => s._verdict === 'decline' || s._verdict === 'swap');
  // Swap asks other members sent ME, for THIS church, not yet answered by me and not already past. The child rule
  // (a child sees an ask only from a cleared adult or their parent) is applied where it is drawn, in
  // ServingScreen, so that deleting the screen's check cannot leave it enforced somewhere nobody looks.
  const swapAsks = (swapTraffic.asks || []).filter(a => a && a.church === _activeCp && !servReplies['swapans~' + a.id] && ((a.slot && a.slot.date) || '') >= todayStr);
  const servNext = servConfirmed[0] || null;
  // schedule local reminders for confirmed slots (the day before) + register web-push (PWA)
  // THE DEPS DID NOT INCLUDE WHAT servConfirmed IS MADE OF. It derives from churchRotas/Services/Rosters/
  // Teams, none of which were listed, so publishing a rota — the thing the screen promises a reminder for —
  // never re-ran the scheduler. And for a member with no serving request, servReqs never changes identity
  // after mount (its subscription's oneose is deliberately sticky), so nothing re-ran it at all: the first
  // pass saw an empty list, returned before ensurePerm(), and notification permission was never requested.
  // Do NOT hoist ensurePerm above that guard — reminders.jsx documents why it sits where it does; fixing the
  // deps is what makes the prompt happen. AUDIT-2026-08-29.
  // …AND THEN THE FIX FOR THAT RAN IT ON EVERY RENDER. `servConfirmed` is rebuilt in the component body, so
  // it is a new array identity each time and React compares deps with Object.is — the effect fired on every
  // toast, every arriving message, every tab change. sync() re-asks for notification permission until it is
  // GRANTED (reminders.jsx: `perm` is only ever set true on a grant), so a member who declined was asked
  // again and again, and on the granted path it re-read and re-parsed localStorage on the app's root every
  // render, on the low-end hardware this product targets. Measured: 26 renders, 26 permission prompts.
  //
  // Depend on a stable DESCRIPTION of the slots instead of the array holding them. It changes exactly when
  // the scheduler's input changes — which is what publishing a rota does, through myRotaSlots — and not when
  // React merely re-renders. AUDIT-2026-08-29.
  const servKey = servConfirmed.map(s => s.serviceId + '|' + s.teamId + '|' + s.roleId + '|' + (s.date || '')).join(',');
  // reminders.jsx has no ctx: name the church on the local notification only for a member of 2+ real churches
  // (a confirmed slot is always the ACTIVE church). Same gate as svChurchLabel.
  const _remChurch = churches.filter(c => c && c.npub).length >= 2 ? ((churches.find(c => c.id === activeChurch) || {}).name || '') : '';
  useAE(() => { if (window.TrinityReminders) window.TrinityReminders.sync(servConfirmed.map(s => _remChurch ? { ...s, churchName: _remChurch } : s)); }, [servKey, _remChurch]);   // eslint-disable-line react-hooks/exhaustive-deps

  // READING-PLAN DAILY NUDGE. The started set IS MD-reactive (it moves with plans / plansFollowed / plansHidden /
  // myPlans); the prefs are NOT (localStorage, not MD), so each prefs change calls plrSyncPlansNow explicitly:
  // the opt-in sheet, the Settings toggle and the time presets. This effect covers only the started set changing.
  const plrCount = plrStartedCount((window.TrinityData || {}).PLANS, churchPlans, myPlansList, plansFollowed, plansHidden, planProgress);
  const [plrAsk, setPlrAsk] = useA(false);
  const plrSyncPlansNow = async () => {
    const R = window.TrinityReminders, N = window.TrinityNotif;
    if (R && R.syncPlans) await R.syncPlans(plrCount, N && N.get ? N.get().planTime : undefined);
  };
  useAE(() => { plrSyncPlansNow(); }, [plrCount]);   // eslint-disable-line react-hooks/exhaustive-deps
  useAE(() => { const R = window.TrinityReminders; if (R && R.onPlanNudgeTap) R.onPlanNudgeTap(() => { setReadView('plans'); setTab('read'); }); }, []);
  // the one-time offer, from an ACTIVE start only (adding a plan, or a first day marked done) -- never from a plan that merely appears
  const plrNotePlanStart = () => {
    const N = window.TrinityNotif;
    if (!plrShouldAsk(MD.settings.get('plansReminderAsked', false), N && N.get ? N.get() : null, !!N)) return;
    setPlrAsk(true);
  };
  const plrAnswer = async (yes) => {
    MD.settings.set('plansReminderAsked', true);
    setPlrAsk(false);
    if (!yes) return;
    const N = window.TrinityNotif;
    try { await N.set({ plans: true }); } catch (e) {}
    await plrSyncPlansNow();
  };
  useAE(() => { const pk = window.Fellowship && window.Fellowship.myPubkey; if (pk && window.TrinityReminders && window.TrinityReminders.registerPush) window.TrinityReminders.registerPush(pk); }, [servReqs, activeChurch]);
  // fellowship (chat + giving)
  const [group, setGroup] = useA(null);
  const [dmPeer, setDmPeer] = useA(null);   // direct-message thread with a pubkey
  const [dmInbox, setDmInbox] = useA(false); // direct-message conversation list
  const [people, setPeople] = useA(false);  // church People directory
  const [walletSats, setWalletSats] = useA(window.TrinityData.WALLET.sats);
  const [giving, setGiving] = useA(window.TrinityData.GIVING_HISTORY);
  const [funds, setFunds] = useA(window.TrinityData.FUNDS);   // giving funds (stewards can add)

  // The app fills the whole browser by default. The scaled phone-frame mockup is opt-in via ?frame=1
  // (for demos / marketing screenshots) and never applies to the native app, an installed PWA, or a
  // phone-sized viewport. (Full-screen also sidesteps the APK blank screen, where a webview booting
  // with innerHeight 0 made the fit() scale go negative.)
  const framePreview = (typeof location !== 'undefined') && /[?&]frame=1(?:&|$)/.test(location.search);
  const fullscreen = (typeof window !== 'undefined') && (!framePreview || (
    !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) ||
    !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    !!(window.navigator && window.navigator.standalone) ||
    window.innerWidth <= 500
  ));
  // wide desktop browser → left-sidebar layout (reactive to resize). The gate is `fullscreen && vw >= 900`, so a tablet or
  // foldable running the native app at >= 900px wide ALSO gets the desktop layout; only narrower native windows stay phone-first.
  const [vw, setVw] = useA(typeof window !== 'undefined' ? window.innerWidth : 1200);
  useAE(() => { const f = () => setVw(window.innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  const desktop = fullscreen && vw >= 900;
  // scaling to viewport (desktop preview only)
  const wrapRef = useAR();
  useAE(() => {
    if (fullscreen) { if (wrapRef.current) wrapRef.current.style.transform = 'none'; return; }
    const fit = () => {
      const W = 392, H = 846, m = 24;
      const sc = Math.min(1, (window.innerWidth - m) / W, (window.innerHeight - m) / H);
      if (wrapRef.current) wrapRef.current.style.transform = `scale(${sc})`;
    };
    fit(); window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [fullscreen]);

  // Hardware/browser back: dismiss the topmost overlay/sheet, else return to Today, else allow exit.
  // Uses history + popstate (no native plugin) — on Android the webview's default back fires popstate
  // when there's a history entry; we keep a "guard" entry so back has something to pop and stays in-app.
  const tabRef = useAR(); tabRef.current = tab;

  // ── Community unread dot: an app-level watcher (runs on any tab) so a new church message lights a
  // dot on the Community tab even when you're elsewhere. "Seen" = newest message ts when you last
  // opened Community. Group posts only (DMs are a follow-on). ──
  const [chatUnread, setChatUnread] = useA(false);
  const [dmUnread, setDmUnread] = useA(false);
  const chatNewestTs = useAR(0);
  const dmNewestTs = useAR(0);
  const dmInboxRef = useAR(false); dmInboxRef.current = dmInbox;
  const dmPeerRef = useAR(null);   // which conversation is OPEN — the inbox had this, a single chat did not
  const dmThreadsRef = useAR([]);  // latest feed, readable from the read-markers without re-creating them
  const chatSeenKey = activeChurch ? 'trinityone.chatTabSeen.' + activeChurch : null;
  const dmSeenKey = () => { const me = window.Fellowship && window.Fellowship.myPubkey; return me ? 'trinityone.dmSeen.' + me : null; };
  const markChatSeen = () => {
    if (chatSeenKey) { try { localStorage.setItem(chatSeenKey, String(chatNewestTs.current || Math.floor(Date.now() / 1000))); } catch {} }
    setChatUnread(false);
  };
  // READ MEANS ONE CONVERSATION, NOT ALL OF THEM.
  //
  // There used to be a single "seen" time for the whole inbox, stamped with the newest incoming message
  // across every thread. Once opening a conversation began stamping it, opening a chat with ALICE marked
  // BOB's unread message as seen and cleared the dot — and Bob's message had never been on screen. There is
  // no per-thread marker anywhere, so nothing would ever surface it again. That is worse than the dot it was
  // meant to fix: a lit dot is a nuisance, a silently swallowed "can you collect my prescription" is not.
  //
  // So: one time per correspondent. The dot lights when ANY conversation holds something newer than ITS OWN
  // mark, and opening a conversation marks only that one.
  //
  // MIGRATION. The old single value becomes a FLOOR for every conversation, so nothing already stamped comes
  // back as unread on the day a member upgrades. Note what that does and does not say: already STAMPED, not
  // already READ. A message swallowed by the old bug was stamped without ever being shown, and stays
  // swallowed — nothing on the device records the difference. Those messages are lost today regardless, and
  // without the floor every member's dot would light with nothing new to find.
  const dmSeenPeerKey = (peer) => { const me = window.Fellowship && window.Fellowship.myPubkey; return (me && peer) ? 'trinityone.dmSeen.' + me + '.' + peer : null; };
  const dmSeenFloor = () => { const dk = dmSeenKey(); if (!dk) return 0; try { return Number(localStorage.getItem(dk) || 0); } catch { return 0; } };
  const dmSeenFor = (peer) => {
    const pk = dmSeenPeerKey(peer); let v = 0;
    if (pk) { try { v = Number(localStorage.getItem(pk) || 0); } catch { v = 0; } }
    return Math.max(v, dmSeenFloor());
  };
  // Mark ONE conversation read, at the time of its newest incoming message — not at "now", which would also
  // swallow anything that arrives in the same second.
  const markDmSeenFor = (peer, ts) => {
    const pk = dmSeenPeerKey(peer); if (!pk) return;
    try { localStorage.setItem(pk, String(ts || Math.floor(Date.now() / 1000))); } catch {}
    setDmUnread(dmThreadsRef.current.some(c => c && c.peer !== peer && !(c.preview || '').startsWith('You: ') && (c.lastTs || 0) > dmSeenFor(c.peer)));
  };
  // Opening the INBOX still marks everything read — deliberately, and this is the one decision the plan had
  // to make. The inbox SHOWS every conversation's latest line as it opens, so "you have seen these" is true
  // there in a way it is not when opening a single chat. Stamping nothing instead would bring back the
  // original complaint: a dot that survives looking straight at the messages.
  const markDmSeen = () => {
    // Stamp each conversation at ITS OWN newest message, and never touch the old inbox-wide value again.
    // The old code fell back to `now` when the feed had not delivered yet — so opening the inbox in the first
    // seconds after launch stamped the present moment over everything, and any message older than that was
    // swallowed for good. The floor is a migration artefact and nothing more; writing to it can only lose
    // messages. Found by a test, not by reading.
    for (const c of (dmThreadsRef.current || [])) {
      const pk = dmSeenPeerKey(c && c.peer);
      if (pk && c && c.lastTs) { try { localStorage.setItem(pk, String(c.lastTs)); } catch {} }
    }
    setDmUnread(false);
  };
  useAE(() => {
    const F = window.Fellowship;
    const ch = churches.find(c => c.id === activeChurch);
    chatNewestTs.current = 0; setChatUnread(false);
    if (!F || !ch || !ch.npub || !F.subscribeChurchGroups || !F.subscribeGroups) return;
    let getSeen = () => { try { return Number(localStorage.getItem('trinityone.chatTabSeen.' + ch.npub) || 0); } catch { return 0; } };
    let groupSub = null;
    const off = F.subscribeChurchGroups(ch.npub, (groups) => {
      const ids = (groups || []).map(g => g.id).filter(Boolean);
      try { groupSub && groupSub(); } catch {}
      if (!ids.length) return;
      groupSub = F.subscribeGroups(ids, (gid, e) => {
        if (!e || e.pubkey === F.myPubkey) return;                 // ignore my own posts
        if (e.created_at > chatNewestTs.current) {
          chatNewestTs.current = e.created_at;
          if (tabRef.current === 'chat') markChatSeen();           // already looking → keep it clear
          else if (e.created_at > getSeen()) setChatUnread(true);  // new since last visit → dot
        }
      });
    });
    return () => { try { off && off(); } catch {} try { groupSub && groupSub(); } catch {} };
  }, [activeChurch, idTick]);   // eslint-disable-line react-hooks/exhaustive-deps
  // ── DM unread dot: incoming direct messages also light the Community tab. "Seen" = newest incoming
  // DM ts when you last opened Community (keyed by my pubkey, since DMs aren't church-scoped). ──
  const [dmThreads, setDmThreads] = useA([]);   // shared with the Chat list — see below
  useAE(() => {
    const F = window.Fellowship;
    dmNewestTs.current = 0; setDmUnread(false);
    if (!F || !F.subscribeDMs) return;
    const off = F.subscribeDMs((convos) => {
      // …and hand the same list to the Chat screen and the inbox, so there is ONE feed rather than three.
      //
      // STICKY. Re-subscribing starts from an empty map, so during the replay this callback fires with
      // PARTIAL lists — and on every foreground the Private messages section would visibly shrink and
      // reorder, which is "my conversation has gone", the exact thing that section was added to stop. Keep
      // what we have until the replay has at least as much as before. (The church-group list solves this the
      // same way; its comment calls it "don't blank on a reconnect's EOSE".)
      setDmThreads(prev => { const next = ((convos || []).length >= (prev || []).length ? (convos || []) : prev); dmThreadsRef.current = next || []; return next; });
      // newest INCOMING message across all conversations (skip ones where I sent last → "You: ")
      let newest = 0;
      for (const c of (convos || [])) {
        if (c && c.lastTs > newest && !(c.preview || '').startsWith('You: ')) newest = c.lastTs;
      }
      if (newest > dmNewestTs.current) dmNewestTs.current = newest;
      // PER CONVERSATION, both ways. A message arriving while the INBOX is open counts as seen — it is on
      // screen. A message arriving while THAT PERSON'S conversation is open counts as seen too, which the old
      // code had no way to express: it checked the inbox and nothing else, so reading a chat live re-lit the
      // very dot this is meant to clear. Everything else lights the dot for its own conversation only.
      for (const c of (convos || [])) {
        if (!c || !c.peer || (c.preview || '').startsWith('You: ')) continue;
        const open = dmInboxRef.current || dmPeerRef.current === c.peer;
        if (open && (c.lastTs || 0) > dmSeenFor(c.peer)) markDmSeenFor(c.peer, c.lastTs);
      }
      setDmUnread((convos || []).some(c => c && c.peer && !(c.preview || '').startsWith('You: ')
        && (c.lastTs || 0) > dmSeenFor(c.peer)));
    });
    return () => { try { off && off(); } catch {} };
  // RECOVERS LIKE EVERYTHING ELSE. This was `[idTick]` — identity only — while every reconnect signal in the
  // app (foreground, online, a returning socket, native resume, the 90s beat) arrives as `connTick`. So after
  // one dropped socket this feed was dead for the session: no new conversations, no previews, no unread dot.
  // The comment that used to sit here claimed subscribeDMs "re-fetches on its own reconnect handling"; the
  // thirty-line comment on subscribeDMs says the opposite, from a measurement on a real device.
  // `activeChurch` belongs here too: the subscription reads the church's relay list once, at subscribe time,
  // so without it a member who switches church keeps listening to the relays of the one they left.
  // The cost is real and deliberate: two filters of 1000, so up to 2000 encrypted messages replayed and
  // decrypted on every FOREGROUND, not merely every dropped socket. A stale inbox is the worse outcome.
  }, [idTick, connTick, activeChurch]);   // eslint-disable-line react-hooks/exhaustive-deps
  // opening Community clears the dot + records what we've now seen
  useAE(() => { if (tab === 'chat') markChatSeen(); }, [tab]);   // eslint-disable-line react-hooks/exhaustive-deps
  useAE(() => {
    const guard = () => { try { history.pushState({ trinity: 1 }, ''); } catch (e) {} };
    guard();   // seed one entry so the first back press is intercepted, not an app exit
    // shared back logic: close a layer, else go to Today, else signal "we're already on Today"
    const goBack = () => {
      if (window.trinityGoBack && window.trinityGoBack()) return true;   // closed an overlay/sheet
      if (tabRef.current !== 'today') { setTab('today'); return true; }  // any other tab -> Today
      return false;                                                     // on Today with nothing open
    };
    const onPop = () => { if (goBack()) guard(); };
    window.addEventListener('popstate', onPop);
    // native hardware back (Capacitor): popstate isn't reliable in the Android webview, so use the
    // App plugin's backButton — Read/Community/Library go to Today; on Today, confirm before exit.
    let nativeSub = null;
    const Cap = window.Capacitor;
    if (Cap && Cap.Plugins && Cap.Plugins.App) {
      try {
        Cap.Plugins.App.addListener('backButton', () => {
          if (goBack()) return;
          setConfirmExit(true);
        }).then(h => { nativeSub = h; }).catch(() => {});
      } catch (e) {}
    }
    return () => { window.removeEventListener('popstate', onPop); if (nativeSub && nativeSub.remove) try { nativeSub.remove(); } catch (e) {} };
  }, []);

  // real identity object for the ProfileSheet/onboarding (derived from the live identity + profile)
  const identity = (() => {
    const cur = (window.TrinityIdentity && window.TrinityIdentity.current) || window.TrinityData.CHAT_IDENTITY || {};
    const FS = window.Fellowship;
    const name = (FS && FS.myProfile && FS.myProfile.name) || '';
    let avatar = { kind: 'monogram', color: cur.color || '#5E8C6A' };
    // displayFor reads profiles[myPubkey], which every kind-0 reader replaces as our own profile lands, so it is
    // the FRESHEST copy of the bio. myProfile can lag it (a restored phone, before our kind-0 arrives) - an
    // empty seed there used to let a name-only Save wipe the real bio. myProfile is only the fallback.
    let freshAbout = '', aboutKnown = false, freshPin = null;
    if (FS && FS.myPubkey && FS.displayFor) { const d = FS.displayFor(FS.myPubkey); if (d && d.av) avatar = d.av; if (d && typeof d.about === 'string') freshAbout = d.about; if (d && d.aboutKnown) aboutKnown = true; if (d && d.pinnedVerse) freshPin = d.pinnedVerse; }
    // stewards run their church from the separate Steward console — ordinary members aren't stewards,
    // so the member app hides steward-only tools (e.g. the invite generator).
    // handle '' = the member has chosen NO name (2026-07-30). It used to fall back to 'Anonymous', which
    // handed them a name they never picked; displayFor() now supplies 'Member' at the display layer.
    // about = the member's own one-line bio, from the same stored profile as the name ('' when none)
    // '' from a kind-0 we HAVE seen means the bio was cleared (maybe on another device): do not bring the old one back from myProfile.
    const about = aboutKnown ? freshAbout : (freshAbout || ((FS && FS.myProfile && typeof FS.myProfile.about === 'string') ? FS.myProfile.about : ''));
    // the pinned verse follows the bio's rule: a kind-0 we HAVE seen is the truth (none there = unpinned); until then myProfile.
    const pinnedVerse = aboutKnown ? freshPin : (freshPin || ((FS && FS.myProfile && FS.myProfile.pinnedVerse) || null));
    return { name, about, pinnedVerse, avatar, npub: cur.npub || '', handle: cur.handle || '', nip05: (FS && FS.myProfile && FS.myProfile.nip05) || '', hidden: !!(FS && FS.myProfile && FS.myProfile.hidden), steward: false };
  })();
  // saving a profile publishes name + mark to the user's key (kind-0). Patch only the fields supplied, so
  // a directory-visibility toggle (hidden only) never blanks the name, and vice-versa.
  const saveIdentity = (patch) => {
    const FS = window.Fellowship;
    if (!(FS && FS.setProfile)) return;
    const meta = {};
    if (patch.name != null) meta.name = String(patch.name).trim();
    if (patch.avatar != null) meta.av = patch.avatar;
    if (patch.hidden != null) meta.hidden = !!patch.hidden;
    // The bio travels only when the caller supplied one: setProfile reads a MISSING `about` as "keep what is
    // stored", and '' as "clear it". So a name-only save or a directory toggle never touches the bio.
    if (patch.about != null) meta.about = String(patch.about).trim();
    // The pinned verse: undefined = keep what is stored, null = REMOVE it (so this is `!== undefined`, not `!= null`).
    if (patch.pinnedVerse !== undefined) meta.pinnedVerse = patch.pinnedVerse;
    // RETURN IT. Audit 2026-09-02 #18. This swallowed the result, so identity.jsx toasted "Profile saved"
    // over a publish nobody accepted — and a member whose display name never reached the relay goes on
    // appearing as Anonymous to their whole church while their own screen shows the name they typed.
    // setProfile may withhold up to ~6s before resolving, so the confirmation is now LATE rather than wrong.
    return FS.ready.then(() => FS.setProfile(meta)).catch(() => null);
  };

  // toast(text) keeps working exactly as it did — that is what ~120 call sites pass, and they keep the tick.
  // toast(text, { error: true }) marks it as a failure: no tick, and it stays up long enough to READ. A
  // failure sentence in this app is often 20-30 words ("you're still a member there", "write the words down
  // instead"), and 1.9s is not enough for any of them. Audit 2026-09-02 #12.
  const toast = (msg, opts) => {
    // toastKind (ui.jsx) also reads a plain string that is plainly a failure as one - sim 2026-10-02 #52
    const bad = !!(opts && opts.error) || toastKind(msg) === 'error';
    setToastMsg(bad ? { text: msg, kind: 'error' } : msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(''), bad ? 6000 : 1900);
  };
  window.trinityToast = toast;   // a few non-React globals (e.g. the audio engine) surface notices through this
  // A REFUSED INVITE RELAY IS SAID OUT LOUD (closed-network plan C5). A printed slip naming a box the church
  // has not enrolled otherwise produces an unexplained nothing — the member scans it, the church appears, and
  // the address it carried is dropped in silence. Which is exactly how the ROADMAP-NOTES §6 divergence became
  // invisible. adoptInviteRelays fires this with everything it turned away.
  useAE(() => {
    const onRefused = (e) => {
      const n = ((e && e.detail && e.detail.urls) || []).length;
      if (n) toast(n === 1 ? 'That church’s relay isn’t in the TrinityOne network yet' : 'Those relays aren’t in the TrinityOne network yet');
    };
    window.addEventListener('trinity-relay-refused', onRefused);
    return () => window.removeEventListener('trinity-relay-refused', onRefused);
  }, []);
  useAE(() => {
    const onPending = (e) => {
      const n = ((e && e.detail && e.detail.urls) || []).length;
      if (n) toast(n === 1 ? 'Still reaching your church\'s relay — we\'ll keep trying' : 'Still reaching those relays — we\'ll keep trying');
    };
    window.addEventListener('trinity-relay-pending', onPending);
    return () => window.removeEventListener('trinity-relay-pending', onPending);
  }, []);

  const ctx = {
    dark: t.dark,
    toggleDark: () => setTweak('dark', !t.dark),
    accent: t.accent, setAccent: (a) => setTweak('accent', a),
    // 'plans'/'bible' aren't top-level tabs — they're the Read tab's two views, so route them there
    go: (t) => { if (t === 'plans') { setReadView('plans'); setTab('read'); } else if (t === 'bible') { setReadView('bible'); setTab('read'); } else setTab(t); },
    toast,
    loc, setLoc, version,
    // A member's deliberate pick of the active translation. Switching INTO a story collection (reserved book
    // >= 1001) must LAND ON A STORY, not an empty chapter: a story version has no Genesis, so leaving loc on a
    // real-Bible book paints the "not in this version" screen. Real Bibles are untouched — the reset fires only
    // when the picked version is kind "story" AND loc is not already on a story book. gotoRef/the return pill
    // (screens-read.jsx) set loc themselves AFTER this, so a story-ref jump into a real Bible still wins.
    setVersion: (v) => {
      Bible.setActive(v);
      // Keep your place when the book you're on isn't in the translation you switch to (a kids story collection, or
      // a partial / NT-only translation): reopen THIS translation's own last spot. A null means the book exists in
      // both, so carry the current passage (BSB John 3 -> KJV John 3). gotoRef / the "Back to story" pill set loc
      // AFTER this, so a story-ref jump or return-to-story still wins.
      const next = locOnVersionSwitch(loc, Bible.books(v) || [], lsGet(READ_LOC_KEY(v), null), (b) => Bible.maxChapter(b), Bible.defaultLoc && Bible.defaultLoc());
      if (next) setLoc(next);
    },
    gotoRef: (book, chap, verse) => { setPlanRead(null); setLoc({ book, chap, verse }); setReadView('bible'); setTab('read'); },
    // A PASSAGE BOOKMARK (Library, Study panel): the range travels IN the location, like a plan day ("John 3:16-21"),
    // and ReadScreen's loc-driven inArrived() lights every verse. It used to hand a pendingPassage to ReadScreen, which
    // applied it with setSel; the arrival effect re-fires on any dep change (e.g. version) and clears sel, leaving only
    // the first verse lit on a device. Same-chapter only: verses of other chapters in refs are not part of the range.
    selectPassageBookmark: (refs) => {
      const m = /^(\d+)\.(\d+)\.(\d+)$/.exec((refs || [])[0]); if (!m) return;
      const book = +m[1], chap = +m[2];
      const vs = refs.map(r => { const x = /^(\d+)\.(\d+)\.(\d+)$/.exec(r); return x && +x[1] === book && +x[2] === chap ? +x[3] : null; }).filter(v => v != null);
      const first = Math.min(...vs), last = Math.max(...vs);
      const at = { book, chap, verse: first }; if (last > first) at.verseEnd = last;
      setPlanRead(null); setLoc(at); setReadView('bible'); setTab('read');
    },
    addModule: () => Bible.pickFile(),
    // "bibles" scopes the name: a commentary or a dictionary may legitimately be called KJV too, and
    // this sheet only ever means the translation. Without it, removeModule resolved the name against
    // whichever record was written first and could delete the commentary instead.
    removeTranslation: (abbr) => Bible.removeModule(abbr, 'bibles'),
    openStore: (view, category) => { setStoreView(view || null); setStoreCat(category || null); setStore(true); }, closeStore: () => setStore(false),
    openGroup: (g) => { setOpenServing(false); setPeople(false); setDmInbox(false); setDmPeer(null); setGroup(g); },
    desktop, openGroupId: group && group.id,
    // THE RECONNECT SIGNAL, HANDED TO THE SCREENS. Fourteen subscription effects in this file list connTick
    // in their deps precisely so a dropped socket is re-subscribed on resume. The two in screens-chat.jsx —
    // the group list's last-message previews, and the messages in an open room — were never wired to it, and
    // they are the two a member watches. Measured 2026-08-16: background the app, publish three messages, come
    // back. The relay holds seven; the list still says four, and a message published a minute later never
    // arrives either. relaysHealthy() answers true throughout (the socket did come back — the REQ did not), so
    // the 90-second safety net skips as designed and nothing ever recovers. The room heals only if you close
    // and reopen it, which is why the same room reads "stale" to someone sitting still and "fine" to someone
    // wandering. See FINDINGS-2026-08-16 item 2.
    connTick,
    // …and the member's own "Try again": the foreground path above (re-subscribe everything + re-fetch the church
    // docs), through the shared scheduler so repeated taps cannot storm the relay. See reconnectNowRef.
    reconnectNow: () => { try { const f = reconnectNowRef.current; if (f) f(); } catch (e) {} },
    // OPENING A CONVERSATION IS READING IT. The dot used to clear only when the paper-plane INBOX was opened,
    // which was fine while that was the only way in. It is not any more: the Chat list now lists recent
    // conversations directly, and that is deliberately the route for people who never found the paper plane —
    // so the dot would have stayed lit for exactly the members the list was added for. (The same hole existed
    // via People → their name → Message, and this closes that too.)
    openDM: (peer) => { setGroup(null); setOpenServing(false); setPeople(false); setDmInbox(false); setDmPeer(peer); dmPeerRef.current = peer;
      const c = (dmThreadsRef.current || []).find(x => x && x.peer === peer);
      markDmSeenFor(peer, c && c.lastTs); }, openDMInbox: () => { setGroup(null); setOpenServing(false); setPeople(false); setDmPeer(null); setDmInbox(true); markDmSeen(); }, openPeople: () => { setGroup(null); setOpenServing(false); setDmInbox(false); setDmPeer(null); setPeople(true); },
    dmUnread,   // drives the dot on the Community "Direct messages" (paper-plane) button
    dmThreads,  // the same feed, so the Chat list does not open a second one
    walletSats, setWalletSats, giving, setGiving,
    funds, addFund: (f) => setFunds(fs => [...fs, { ...f, id: f.id || ('fund' + Date.now()), church: activeChurch }]),
    churchNpub: activeChurch,
    readView, setReadView,
    openReader: () => { setReadView('bible'); setTab('read'); },
    openPlans: () => { setReadView('plans'); setTab('read'); },
    openSearch: () => setSearchOpen(true),
    openShare: (v) => setShare(v),
    openShareSheet: (v) => setShareSheet(v),
    // "Pin to my profile" in the verse share sheet: the same save path as the profile screen; resolves like saveIdentity.
    pinVerse: (v) => saveIdentity({ pinnedVerse: v }),
    // share arbitrary text via the OS share sheet (native or web), falling back to clipboard
    shareText: async (text, title, url) => {
      const t = (text || '').trim(); if (!t) return;
      const Cap = window.Capacitor, P = Cap && Cap.Plugins;
      try {
        if (P && P.Share && Cap.isNativePlatform && Cap.isNativePlatform()) { await P.Share.share({ title: title || 'TrinityOne', text: t, ...(url ? { url } : {}) }); return; }
        if (navigator.share) { await navigator.share({ text: t, ...(url ? { title: title || 'TrinityOne', url } : {}) }); return; }
      } catch (e) { if (e && e.name === 'AbortError') return; }
      try { if (navigator.clipboard) { await navigator.clipboard.writeText(t); toast('Copied — paste it anywhere'); } } catch (e) {}
    },
    openHelp: (initial) => setHelp(initial || 'index'),
    // Help → "Take the tour again": close Help and the profile hub it was opened from, then replay the tour where
    // the person is. The tour waits for any other sheet to close by itself.
    replayTour: window.memberTourStart ? () => { setHelp(null); setProfile(false); memberTourAsk('replay'); } : undefined,
    openDevotional: () => setDevo(true),
    openPlan: (p) => setPlan(p),
    openPlanDay: (plan, day) => {
      const loc = Bible.parseRef(day.ref);
      if (!loc || !Bible.books().includes(loc.book)) { toast(day.ref + ' isn’t in this translation'); return; }
      // planRead is tied to THIS location object (and this church): any other way of moving the reader makes a new object, so the bar goes away
      const at = { book: loc.book, chap: loc.chap, verse: loc.verse };
      if (loc.verseEnd) at.verseEnd = loc.verseEnd;   // "John 3:16-21": the reader highlights the whole range, not just verse 16
      setPlanRead({ plan, day, loc: at, church: activeChurch }); setLoc(at); setReadView('bible'); setTab('read');
    },
    openJournal: (j) => setJournal(j),
    openVideo: (v) => setVideo(v),
    pinnedSermon,   // the church's featured sermon (or null) → Today card
    playSermon: async (s) => {   // play a self-hosted sermon from a Today card / notification (audio → mini-player, video → player)
      const FS = window.Fellowship;
      const hosts = (s.hosts && s.hosts.length) ? s.hosts : (s.host ? [s.host] : []);
      const cname = (churches.find(c => c.id === activeChurch) || {}).name || 'Your church';
      if (!hosts.length || !s.sha256 || !FS) { toast('This sermon is unavailable'); return; }
      if (String(s.mime || '').startsWith('video')) { setVideo({ id: s.id, title: s.title, _sermon: true, sha256: s.sha256, hosts, mime: s.mime, enc: s.enc }); return; }
      try {
        const np = (churches.find(c => c.id === activeChurch) || {}).npub;
        const dec = s.enc && FS.mediaDecryptor ? await FS.mediaDecryptor(np) : null;
        if (s.enc && !dec) { toast('This encrypted sermon needs the church media key'); return; }
        const src = await FS.fetchSermon({ sha256: s.sha256, hosts, mime: s.mime, enc: s.enc }, { mime: s.mime || 'audio/mpeg', decrypt: dec });
        // queue = the church's audio sermons, newest first (the order subscribeSermons delivers), so Next plays the
        // next OLDER sermon; the others download only when their turn comes. A pin not in the list plays alone.
        const mine = { id: s.id, title: s.title, subtitle: cname, src, album: cname };
        const audioList = (featuredSermonList || []).filter(x => x && !String(x.mime || '').startsWith('video'));
        const queue = audioList.some(x => x.id === s.id) ? audioList.map(x => x.id === s.id ? mine : window.sermonAudioTrack(x, { subtitle: cname, churchNpub: np, toast })) : [mine];
        window.TrinityAudio.play(mine, queue);
      } catch (e) { toast('Couldn’t load: ' + (e.message || 'error'), { error: true }); }
    },
    openWord: (id, verse) => { setWordOvVerse(verse || null); setWordHist([]); setWordOv(id); if (studyPanelOff) setStudyPanelOff(false); },
    studyPanelOff, setStudyPanelOff,
    openConcordance: () => setConcord(true),
    openAllUses: (id) => setAllUses(id),
    openNotifications: () => setNotif(true),
    openNotifSettings: () => setNotifSettings(true),
    openCurrency: () => setCurrencyOpen(true),
    openListen: () => setListen(true),
    openAudioBibles: () => setAudioBibles(true),
    openAudioBiblesWith: (stream) => { setAudioIncoming(stream); setAudioBibles(true); },   // "Open with" handed us an audio Bible
    // identity surfaces
    openProfile: () => setProfile(true),
    openMember: (pk, opts) => { const me = window.Fellowship && window.Fellowship.myPubkey; if (typeof pk === 'string' && pk && pk !== me) { setMemberInDM(!!(opts && opts.inDMWith === pk)); setMember(pk); } },
    openRecovery: () => setIdSheet('recovery'),
    // optional community PIN
    openCommunitySecurity: () => setCommSec(true),
    commLocked, hasCommunityPin: !!(window.TrinityIdentity && window.TrinityIdentity.hasPin && window.TrinityIdentity.hasPin()),
    openInvite: () => setIdSheet('invite'),
    openShareApp: () => setIdSheet('shareapp'),
    openRelays: () => setIdSheet('relays'),
    openMovePhone: () => setIdSheet('movephone'),
    openConnectBrowser: () => setIdSheet('connectbrowser'),
    // U1: restore has a permanent home now. It used to live ONLY inside the first-run wizard, which
    // "Skip setup for now" hides for ever by writing trinityone.onboarded.
    openRestore: () => setIdSheet('restore'),
    openWallet: () => { if (WALLET_ENABLED) setWalletSheet(true); },
    openNewIdentity: () => setNewId(true),
    // library drill-ins
    openModule: (m) => setModule(m),
    openCollection: (c) => setCollection(c),
    openBook: (b) => setBook(b),
    // multi-church
    churches, activeChurch,
    // LOCKED ⇒ NO CHURCH ON SCREEN. With a PIN set and not yet entered, the app is supposed to present as a
    // plain Bible reader. It did not: Today still drew the church's name and its serving cards, so a seized or
    // borrowed phone announced which congregation its owner belongs to before anyone typed anything — verified
    // in a browser, on a cold boot, with the gate up AND after "read the Bible without unlocking".
    // Nulling here is the single point every church-derived screen reads, so the header, the serving cards and
    // the care/safety subscriptions all fall away together rather than one string at a time.
    //
    // What this does NOT do: the phone still STORES the church list and its cached documents in the clear, so
    // anyone examining the device finds the church regardless. This defeats a glance — a checkpoint, someone
    // picking the phone up — and nothing more. The claim that a locked app reveals no church belongs to the
    // encrypt-at-rest work, not to this. AUDIT-2026-07-27.
    church: commLocked ? null : (churches.find(c => c.id === activeChurch) || churches[0] || null),
    openChurchSwitcher: (mode) => { setChurchSwitcherMode(mode === 'follow' ? 'follow' : 'list'); setChurchSwitcher(true); },
    setActiveChurch: (id) => { setActiveChurch(id); lsSet('trinityone.activeChurch', id); },
    addChurch: (c) => { setChurches(cs => cs.find(x => x.id === c.id) ? cs : [...cs, c]); setActiveChurch(c.id); lsSet('trinityone.activeChurch', c.id); },
    followChurch,   // follow a real church by npub (from a scanned/pasted invite); false if invalid
    leaveChurch,    // leave a church: tombstone membership + unfollow locally
    // the church's Leave is queued, waiting for signal: its row says "Leaving…" and offers no second Leave
    leaveQueued: (id) => { void leaveTick; try { return !!(window.Fellowship && window.Fellowship.leaveQueued && window.Fellowship.leaveQueued(id)); } catch (e) { return false; } },
    activeChurchId: activeChurch,
    // ---- user-owned data: everything routes through window.MyData (local now, Nostr later) ----
    myData: MD,
    journalEntries,
    newJournal: () => setJournalEditor({}),
    editJournal: (entry) => setJournalEditor(entry),
    deleteJournal: (id) => MD.remove('journal', id),
    saveJournal: (entry) => MD.put('journal', entry),
    readScale: t.readScale,
    highlights, setHighlight: (k, c) => { if (c) MD.put('highlights', { id: k, ref: k, color: c }); else MD.remove('highlights', k); },
    notes, setNote: (k, txt) => { if (txt) MD.put('notes', { id: k, ref: k, text: txt }); else MD.remove('notes', k); },
    bookmarks,
    bookmarkItems: MD.list('bookmarks'),
    allBookmarkTags: [...new Set(MD.list('bookmarks').flatMap(b => b.tags || []))].sort(),
    setBookmarkTags: (ref, tags) => {
      const existing = MD.list('bookmarks').find(b => b.ref === ref || b.id === ref);
      if (existing) MD.put('bookmarks', { ...existing, tags: tags.filter(Boolean) });
    },
    renameBookmarkTag: (oldTag, newTag) => retagBookmarks(MD, oldTag, newTag),
    deleteBookmarkTag: (tag) => retagBookmarks(MD, tag, null),
    toggleBookmark: (k) => { if (MD.has('bookmarks', k)) { MD.remove('bookmarks', k); return false; } else { MD.put('bookmarks', { id: k, ref: k }); return true; } },
    addPassageBookmark: (keys, rangeLabel) => { const id = 'p:' + keys.join('+'); MD.put('bookmarks', { id, ref: keys[0], refs: keys, rangeLabel }); return id; },
    removePassageBookmark: (id) => { MD.remove('bookmarks', id); },
    hasPassageBookmark: (keys) => { const id = 'p:' + keys.join('+'); return MD.has('bookmarks', id); },
    planProgress,
    planLast,
    planRead,
    planChurch: activeChurch,
    devoProgress,
    churchPlans: churchPlans.map(p => (typeof p.len === 'number') ? p : { ...p, len: (p.days || []).length }),
    myPlans: Array.isArray(myPlansList) ? myPlansList : [],
    addMyPlan: (plan) => { const r = upfAddMyPlan(MD.settings, plan); if (r && r.ok) plrNotePlanStart(); return r; },
    plansStartedCount: plrCount,
    syncPlanReminders: () => plrSyncPlansNow(),
    deleteMyPlan: (id) => upfDeleteMyPlan(MD.settings, id),
    churchDevos,
    churchPeople, churchPeopleLoading,   // prefetched at app load so the People screen is instant
    myPubkey: (window.Fellowship && window.Fellowship.myPubkey) || null,
    openChurchDevo: (d) => setOpenDevo(d),
    // serving & events (church's own + aggregated from its network)
    servPending, servConfirmed, servDeclined, servNext, myRosterTeams,
    // swap: asks to me, answers to my asks, who my own asks named, and how I answer one (see answerSwap below)
    swapAsks, swapAnswers: swapTraffic.answers || {}, servSwapTo, iAmMinor,
    answerSwap: async (ask, yes) => {
      const F = window.Fellowship;
      if (!(F && F.answerSwapAsk) || !ask) return false;
      const np = (churches.find(c => c.id === activeChurch) || {}).npub;
      // `sent && sent.ok`, never `if (sent)` — an object is always truthy (the markSafe trap), as in respondServing.
      const sent = await F.answerSwapAsk(ask.church || np, ask, !!yes);
      if (!(sent && sent.ok)) {
        toast(sent && sent.reason === 'unconfirmed'
          ? 'We couldn’t confirm your answer reached them — it may well have. Tap the same button again; it won’t change what you said.'
          : 'Couldn’t send your answer. Try again when you have signal.', { error: true });
        return false;
      }
      setServReplies(m => ({ ...m, ['swapans~' + ask.id]: yes ? 'swapyes' : 'swapno' }));
      return true;
    },
    churchEvents: (() => { const visible = churchEvents.filter(_eventVisibleToMe); const seen = new Set(visible.map(e => e.id).filter(Boolean)); const all = [...visible, ...groupEvents.filter(e => !seen.has(e.id)), ...(_notifCalOn ? netEvents : [])];   /* network events obey the church's own calendar switch (they stay in the Network tab) */ return window.expandEvents ? window.expandEvents(all, new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10), 180) : all; })(),   // expand recurring church meetings into occurrences
    myRsvps,
    netAnnouncements, netUnread, markNetSeen, notifications,
    netTabs, netLine, markNetTabSeen,   // Networks (member step 1): the What's happening tab(s), the card's one line + dot, and its read mark
    servingSeenTs: servSeenTs, markServingSeen,   // the Serving & events card's "something new" mark (see the block above)
    churchRotas, churchRosters, churchServices, churchRunsheets, churchGroups, rotaVis,
    // Care / Meal trains: settings + open needs + everyone's fills/skips, plus this member's sign-up actions.
    // Only meaningful when care.settings.enabled; the Today card and Care screen render off this.
    care: {
      settings: careSettings,
      needs: careNeeds,
      slots: (() => {
        const mp = (window.Fellowship && window.Fellowship.myPubkey || '').toLowerCase();
        let m = (careSlots || []).filter(s => !(optCare[(s.needId || '') + '|' + (s.isoDate || '') + '|' + (s.meal || '')] === 'clear' && (s.pubkey || '').toLowerCase() === mp));
        for (const k in optCare) { if (optCare[k] !== 'fill') continue; const p = k.split('|'); if (!m.some(s => s.needId === p[0] && s.isoDate === p[1] && (s.meal || '') === (p[2] || '') && (s.pubkey || '').toLowerCase() === mp)) m.push({ needId: p[0], isoDate: p[1], meal: p[2] || '', pubkey: mp }); }
        return m;
      })(),
      skips: careSkips,
      myPub: (window.Fellowship && window.Fellowship.myPubkey) || '',
      // ⚠ "WE COULDN'T TELL" IS NOT "IT FAILED", AND SAYING THE WRONG ONE COSTS A FAMILY A MEAL.
      // These three read `if (r)` over a writer that returned null for all three failures at once, so a
      // sign-up nobody had ACKNOWLEDGED — signed, on the wire, very often landing a second later — was
      // reported as "you're NOT signed up". Two people then cook the same Tuesday, or the one who really
      // had it stands down. That is the opposite lie from the usual one and it is worse: a wrong failure
      // message sends somebody to redo work that was already done.
      // `fillCareSlot`/`clearCareSlot` now answer { ok, reason } (reason from the shared `_pubReason`), and
      // both write a FIXED d-tag — `careslot:<careId>:<iso>` — so pressing the same button again replaces
      // the same document. "Tap it again" is therefore true and can never double a sign-up.
      // ⚠ AND THE OPTIMISTIC MARK STAYS ON 'unconfirmed'. Rolling it back would repaint the day as empty
      // under a sign-up that probably landed, which is the same lie again, one layer down.
      fill: (careId, iso, note, meal) => { const _k = careId + '|' + iso + '|' + (meal || ''); setOptCare(o => ({ ...o, [_k]: 'fill' })); return window.Fellowship.fillCareSlot(careId, iso, note, meal).then(r => { if (r && r.ok) toast('Thank you — you’re signed up'); else if (r && r.reason === 'unconfirmed') toast('We couldn’t confirm that reached your church — it may well have. Close the app and open this again to see whether you are signed up.', { error: true }); else { setOptCare(o => { const n = { ...o }; delete n[_k]; return n; }); toast('That didn’t reach your church — you’re NOT signed up. Try again in a moment.', { error: true }); } return r; }); },
      clearFill: (careId, iso, meal) => { const _k = careId + '|' + iso + '|' + (meal || ''); setOptCare(o => ({ ...o, [_k]: 'clear' })); return window.Fellowship.clearCareSlot(careId, iso, meal).then(r => { if (r && r.ok) toast('Removed'); else if (r && r.reason === 'unconfirmed') toast('We couldn’t confirm that reached your church — it may well have. Close the app and open this again to see whether you are still down for that day.', { error: true }); else { setOptCare(o => { const n = { ...o }; delete n[_k]; return n; }); toast('That didn’t reach your church — you’re still down for that day.', { error: true }); } return r; }); },
      // update the "what I'm bringing" note on an already-filled slot — same fillCareSlot doc, no "signed up" toast
      setNote: (careId, iso, note, meal) => window.Fellowship.fillCareSlot(careId, iso, note, meal).then(r => { if (r && r.ok) return r; toast(r && r.reason === 'unconfirmed' ? 'We couldn’t confirm that note reached your church — it may well have. You can send it again.' : 'That note didn’t reach your church — nobody else can see it yet.', { error: true }); return r; }),
      // ⚠ `skip` WAS THE ONE CARE CONTROL THAT SAID NOTHING EITHER WAY, and `if (!r)` — the check every
      // sibling on this object uses — would NOT have caught it. Those all return null when the publish
      // fails; markCareSkip returns the EVENT either way and records the outcome on `_delivered`, so a
      // truthiness test is true on failure. Same shape as markSafe's, found the same day.
      // PROVED by rendering CareNeedRow and pressing the button: a refused skip and a delivered one produced
      // byte-identical screens, no toast, no alert. It survived the sims and the owner's own use because the
      // send never failed there — and scripts/a-care-action-that-failed-says-so-on-screen.test.mjs, written
      // for exactly this class, covered fill / clearFill / setNote / clearSkip and omitted this one until now.
      // THE HARM is the thing the feature exists to prevent: the family says "not this day", it lands
      // nowhere, the day still reads as needed, and somebody cooks a meal nobody wanted.
      // ⚠ WORDING IS SIDE-NEUTRAL ON PURPOSE. Both the RECIPIENT ("I’m covered") and a care-team manager
      // ("Skip") press this button, so it cannot say "they" — to the recipient, they ARE the they.
      skip: (careId, iso, reason, skipEnc, author) => window.Fellowship.markCareSkip(careId, iso, reason, skipEnc, author)
        .then(r => { if (!r || r._delivered === false) toast('That didn’t reach your church — that day may still show as needing someone.', { error: true }); return r; }),
      // `r && r.ok`, never `if (r)` — clearCareSkip answers an object now and an object is always truthy.
      // Three outcomes: "that day is still marked as one to skip" is false over an undo nobody merely
      // acknowledged, and it makes the recipient ask again for help they have already asked for.
      clearSkip: (careId, iso, skipEnc, author) => window.Fellowship.clearCareSkip(careId, iso, skipEnc, author).then(r => { if (r && r.ok) return r; toast(r && r.reason === 'unconfirmed' ? 'We couldn’t confirm that reached your church — it may well have. Tap Undo again if the day still shows as skipped; it won’t do any harm.' : 'That didn’t reach your church — that day is still marked as one to skip.', { error: true }); return r; }),
      // "I'm here to help": the list of members who are available, plus this member's own signal actions
      avail: careAvail,
      // `r && r.ok`, never `if (r)` — both answer an object now and an object is always truthy, so a plain
      // truthiness test would thank a member for a listing the church never received. The failure wording
      // lives on the card in app/screens-today.jsx (CareAvailability), which is where a member is looking.
      setAvail: (tags, note, dates) => window.Fellowship.setCareAvail(tags, note, dates).then(r => { if (r && r.ok) toast('You’re listed — thank you for being ready to help'); return r; }),
      clearAvail: () => window.Fellowship.clearCareAvail().then(r => { if (r && r.ok) toast('You’re off the list'); return r; }),
    },
    // safeguarding: this member's child status + whether a DM with a given peer is permitted (relay-enforced too)
    safeguard,
    minorState,   // 'minor' | 'maybe' | 'adult' — see where it is derived, above `_eventVisibleToMe`'s inputs
    // Children's check-in, the WORKER's read view (Serving → Kids). Nothing to do with `safeguard.cleared`,
    // which is the youth-contact clearance from trinityone/clearance: — these are two independent decisions a
    // church makes, and a churchwarden sim on 2026-09-10 found that doing one and believing you had done the
    // other is the likeliest mistake in this whole feature. This one is trinityone/checkinperm: plus a session
    // key, and the relay requires BOTH.
    checkinRegister,
    checkinAdd,   // slice B: a worker checks a child in — Fellowship.writeCheckin, returns { ok, reason }
    checkinRelease,   // slice C: a worker releases a child (code match on screen) — Fellowship.releaseCheckin
    checkinArrive,    // §3b: a parent says "we're here" — Fellowship.writeArrival, returns { ok, reason }
    // …AND THE PARENT'S HALF. Their own children at today's session, with the pickup code the worker will
    // ask for — { children, askAtDesk, settled }. There is deliberately NO parent release control anywhere
    // beside it: a parent checking their own child out routes straight round the pickup code.
    myChildren,
    joinState,   // { approval, isAdmitted, isPending, offline, unknown, authFailed, openKnown, churchId } for the active church
    // How far this phone's clock is from the relay's, in whole minutes, when we have actually MEASURED it.
    // Undefined means we could not measure (an older relay does not report its clock, and the HTTP Date
    // header is not CORS-safelisted so a phone cannot read it cross-origin) — the screen then says the clock
    // is the usual cause instead of asserting a number it does not have.
    // clockIsWrong is the MEASURED verdict, not an inference from the refusal — see the note in
    // fellowship.src.js above clockLooksWrong(). Without it the screen blames the clock for a ban.
    clockIsWrong: (() => { try { return !!(window.Fellowship.clockLooksWrong && window.Fellowship.clockLooksWrong()); } catch (e) { return false; } })(),
    clockSkewMins: (() => { try { const sk = (window.Fellowship.authState && window.Fellowship.authState().skewSec) || 0;
      return Math.abs(sk) >= 60 ? Math.round(Math.abs(sk) / 60) : undefined; } catch (e) { return undefined; } })(),
    clockSkewAhead: (() => { try { return ((window.Fellowship.authState && window.Fellowship.authState().skewSec) || 0) > 0; } catch (e) { return false; } })(),
    // RE-ANNOUNCE, not just re-subscribe. "Check again" used to re-run the READ subscription only, so a member
    // whose join announce never landed could tap it for ever and remain invisible — the one action offered on
    // the one screen where they are stuck. Now it re-sends the thing that makes them visible, then re-reads.
    // Is the join announce still sitting in the outbox? The pending screen must not claim "sent" while it is.
    joinQueued: (() => { try { const np = (churches.find(c => c.id === activeChurch) || {}).npub; return !!(np && window.Fellowship.joinQueued && window.Fellowship.joinQueued(np)); } catch (e) { return false; } })(),
    // …and whether we stopped trying. Distinct from joinQueued: "still trying" is patience, "we gave up" is
    // an action the member has to take. Both used to render as "has been sent, sit tight".
    joinFailed: (() => { try { const np = (churches.find(c => c.id === activeChurch) || {}).npub; return !!(np && window.Fellowship.joinFailed && window.Fellowship.joinFailed(np)); } catch (e) { return false; } })(),
    // …and the POSITIVE fact: a relay accepted this identity's announce. Device pass 2026-09-06: with the two
    // above both false the screen said "has been sent" — over a join that was never attempted (the phone was
    // PIN-locked when it followed). An empty queue is not evidence of sending; only this is.
    joinSent: (() => { try { const np = (churches.find(c => c.id === activeChurch) || {}).npub; return !!(np && window.Fellowship.joinSent && window.Fellowship.joinSent(np)); } catch (e) { return false; } })(),
    // …and the promise a locked phone made: the join is asked for and will go the moment the PIN is entered.
    // Shown as exactly that — never as "sent", never silently as "not sent".
    joinIntent: (() => { try { const np = (churches.find(c => c.id === activeChurch) || {}).npub; return !!(np && window.Fellowship.joinIntent && window.Fellowship.joinIntent(np)); } catch (e) { return false; } })(),
    // SAY THAT IT TRIED. This did the work — re-announce, re-subscribe — and showed nothing at all, so the
    // one control on the waiting-for-approval screen looked broken while working perfectly. Reported
    // independently by a member of the pilot and by a simulated 71-year-old on the same afternoon, in almost
    // the same words: "I pressed it twice, nothing happened, I'd have pressed it twenty times." Each of those
    // presses really did republish a join request. A control that acts silently is indistinguishable from a
    // dead one, and this is the screen where a member is already unsure whether they have been forgotten.
    retryConnection: () => {
      try {
        const np = (churches.find(c => c.id === activeChurch) || {}).npub;
        if (np) {
          if (window.Fellowship.retryJoin) window.Fellowship.retryJoin(np);
          if (window.Fellowship.announceMembership) window.Fellowship.announceMembership(np);
        }
        const t = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        toast('Asked your church again at ' + t + ' — you\u2019ll see it here as soon as a steward lets you in.');
      } catch (e) { try { toast('Couldn\u2019t reach your church just now — check your connection and try again.'); } catch (e2) {} }
      bumpConn(x => x + 1);
    },
    // steward rule: this church asks members to use a real first + last name (two words)
    requireFullName: !!(((churches.find(c => c.id === activeChurch) || {}).rules) || {}).fullName,
    // AUDIT-2026-07-27. This used to read the church's list of children to decide whether to offer a DM. That
    // list is no longer served to ordinary members — it was a cleartext roll of a congregation's minors, one
    // self-signed publish away from any stranger — so `safeguard.minors` is empty for everyone but stewards.
    //
    // What survives, and why it is enough: the RELAY enforces safeguarding on both read and write
    // (safeguardAllows), so nothing here is load-bearing for safety. This is a UI courtesy, and it still works
    // in the direction that matters most — a CHILD's own app knows it is a child (from its sealed clearance)
    // and knows which adults are cleared, so it never offers a child an unsafe conversation.
    //
    // The direction we deliberately gave up is an ordinary adult locally knowing that a peer is a child: that
    // knowledge IS the list, and no design lets an unapproved adult have it without leaking it. Those DMs are
    // refused by the relay, and the send path reports that honestly rather than failing silently.
    canDMPeer: (peer) => {
      const approved = safeguard.approved || [], guardians = safeguard.guardians || {};
      const me = (window.Fellowship && window.Fellowship.myPubkey) || null;
      const churchPub = (window.Fellowship && window.Fellowship.churchPub) || null;
      if (peer && peer === churchPub) return true;   // anyone may message the church/steward
      // A child's device is never served the church's guardians map (it names every child in the congregation),
      // so `guardians[me]` was permanently empty here and a child could not message their own parent — while
      // the parent, not being a minor, could message them. Asymmetric, and it routed the child to "church
      // leaders" in exactly the case where they most need their family. The church now seals the child's OWN
      // confirmed parents into their clearance doc; myGuardians carries it. UX audit 2026-08-04.
      //
      // It must come from the CHURCH. A guardreq: doc is authored by the claimed parent and proves only
      // authorship, so trusting one would let any adult declare themselves a child's parent.
      const mine = safeguard.myGuardians || [];
      const linked = !!(peer && me && (mine.includes(peer)
        || ((guardians[peer] || []).includes(me)) || ((guardians[me] || []).includes(peer))));
      if (linked) return true;   // v2: a parent may always message their own child (and vice versa)
      if (safeguard.isMinor && !(peer && approved.includes(peer))) return false;   // a child may only DM a cleared adult
      // A steward still holds the list, so keep the old check for them — it costs nothing and keeps the
      // console-side experience unchanged.
      const minors = safeguard.minors || [];
      if (minors.length && peer && minors.includes(peer) && !(me && approved.includes(me))) return false;
      return true;
    },
    // groups this member may post events for (the steward named them a leader)
    myLeaderGroups: churchGroups.filter(g => (g.leaders || []).includes((window.Fellowship && window.Fellowship.myPubkey) || '')),
    publishGroupEvent: (groupId, ev) => { const np = (churches.find(c => c.id === activeChurch) || {}).npub; return window.Fellowship.publishGroupEvent(np, groupId, ev); },
    churchNetworks: netTabs.map(t => ({ networkPub: t.networkPub, npub: t.npub, name: t.title, tabKey: t.key })),   // the Community 'Part of' chip: only what the Network tab shows, and it opens that tab
    openServing: (tab, focus) => { setGroup(null); setPeople(false); setDmInbox(false); setDmPeer(null); setServingTab(typeof tab === 'string' ? tab : 'serving'); setCareFocus(focus || null); setOpenServing(true); markServingSeen(); if (desktop) setTab('chat'); },   // opening the overlay is what clears the card's "something new" mark — every route in, not only the Today card, and never on launch or a timer
    servingTab, careFocus,
    openEvent: (e) => setEventOv(e),
    respondServing: async (item, verdict, swapTo) => {
      const np = (churches.find(c => c.id === activeChurch) || {}).npub;
      // item may be a request, or a rota-derived slot that carries its matching request in .req
      const reqId = (item.req && item.req.id) || (typeof item.id === 'string' && item.id.indexOf('rota:') !== 0 ? item.id : null);
      // RETURN FALSE WHEN NOTHING WAS SENT. Every caller used to toast its own success line immediately after
      // calling this, so the honest message below was painted over by "Taken off — thanks for letting us
      // know" or "Asked your leader" a frame later. Measured on a device 2026-08-19: a member on a published
      // rota with no matching request tapped "I'm away", saw the thank-you, and the relay received nothing.
      // The caller cannot know that without an answer, so give it one.
      // …unless one has arrived and this phone cannot open it yet. Then the leader DID send it, and telling the
      // member to ask for a re-publish sends every volunteer back to the steward over nothing.
      if (!reqId && servReqs.some(_lockedHere)) { toast('Your church’s request is still opening on this phone — try again in a moment.'); return false; }
      if (!reqId) { toast('Your leader hasn’t sent a request for this yet — ask them to re-publish the rota.'); return false; }
      // AWAIT IT, AND SAY SO IF IT DID NOT GO. respondToServingRequest answers `{ ok, reason }` (it returned
      // `null` until 2026-09-16, which is what the next note is about).
      // This fired and forgot, so "Yes, I can serve" was recorded on the member's own screen and nowhere
      // else — the rota keeps showing the slot unfilled and they believe they have answered. Audit #6.
      if (!(window.Fellowship && window.Fellowship.respondToServingRequest)) return false;
      // ⚠ `sent && sent.ok`, NEVER `if (sent)` — respondToServingRequest answers an OBJECT now and an object
      // is always truthy, so a plain truthiness test would take the SUCCESS arm on every failure. (The
      // markSafe trap; it is the reason this line and the engine changed in the same commit.)
      // AND THE THREE-WAY SPLIT. `null` used to mean all three failures at once, so a member whose reply
      // nobody had ACKNOWLEDGED was told "you're still shown as not having replied" — and, believing the
      // church never heard, went and arranged cover for a Sunday she was already down for. Answering again
      // is safe: the verdict arrives already decided and goes to the fixed d-tag `reqreply:<requestId>`, so
      // a second press writes the same answer to the same document. (Unlike setEventRsvp, this is not a
      // toggle and cannot reverse itself.)
      // ANSWER THE CHURCH THAT ASKED. The request feed spans every church this member belongs to, so the request
      // on screen may be church B's while church A is active; sending to the active church put the answer where
      // B never reads it, while the member believed they had replied (audit of 660f063, #3). A request carries
      // its church's hex key (`church`, from the author or its ['church'] tag); respondToServingRequest takes hex.
      const reqObj = item.req || (typeof item.id === 'string' && item.id.indexOf('rota:') !== 0 ? item : null);
      // A SWAP carries the slot it is about, so the named teammate's phone can say what is being asked; nothing
      // else needs it, and it is built from `item` alone (a request and a rota slot both carry these fields).
      const slotInfo = verdict === 'swap' ? { serviceId: item.serviceId, teamId: item.teamId, roleId: item.roleId, teamName: item.teamName, role: item.role, date: item.date, time: item.time, service: item.service } : undefined;
      const sent = await window.Fellowship.respondToServingRequest((reqObj && reqObj.church) || np, reqId, verdict, swapTo, slotInfo);
      if (!(sent && sent.ok)) {
        toast(sent && sent.reason === 'unconfirmed'
          ? 'We couldn’t confirm your answer reached your church — it may well have. Tap the same button again; it won’t change what you said.'
          : 'Couldn’t send your answer — you’re still shown as not having replied. Try again when you have signal.', { error: true });
        return false;
      }
      setServReplies(m => ({ ...m, [reqId]: verdict }));
      return true;
    },
    // PRESSING THE ANSWER YOU ALREADY GAVE WITHDRAWS IT — deliberately, and worth keeping: there has to be
    // some way to say "actually, ignore me". But the common press is a CONFIRMATION, not a withdrawal.
    // Priyanka: "It already said You're going. I tapped Going to confirm — and it wiped my answer." She then
    // had to work out for herself that pressing it again put it back. Losing an answer is a fine thing to
    // allow and a terrible thing to do silently, so say what happened.
    //
    // ⚠ …AND AFTER A FAILED ATTEMPT THE TOGGLE MUST NOT BE RECOMPUTED FROM `myRsvps`. 2026-09-15, chunk 2.
    // This is the same complaint as Priyanka's, one turn of the screw worse, and it costs her the answer she
    // was trying to confirm. She taps Going. It LANDS, but nobody acknowledges inside the ack window, so she
    // is told it failed. The subscription then echoes the RSVP back and quietly sets myRsvps[event] = 'going'.
    // She taps the same button again to make sure — and `myRsvps[eventId] === verdict` is now true, so the app
    // computes a WITHDRAWAL and publishes 'none'. Two taps meaning "yes" and she is marked not going.
    // So: when the last attempt for THIS event and THIS button did not come back confirmed, REPEAT it rather
    // than deriving a new meaning from state that attempt may have desynced. Repeating is safe — the doc is
    // replaceable at a fixed d-tag — and it is the only reading that makes "you can send it again" true.
    // A DIFFERENT button clears the hold and toggles normally, because that tap says something new.
    //
    // ⚠ AND NOTHING RETRIES BY ITSELF. A retry of a toggle is not the same action twice: it recomputes, and
    // can publish the opposite of what was asked. The member taps; the wording says what the tap will do.
    setRsvp: async (eventId, verdict) => {
      const np = (churches.find(c => c.id === activeChurch) || {}).npub;
      const held = rsvpUnsureRef.current[eventId];
      const repeat = !!held && held.verdict === verdict;
      const next = repeat ? held.next : (myRsvps[eventId] === verdict ? null : verdict);
      const cleared = next === null;
      if (!(window.Fellowship && window.Fellowship.setEventRsvp)) return false;
      const sent = await window.Fellowship.setEventRsvp(np, eventId, next || 'none');
      // `sent.ok`, never `if (sent)` — an object is always truthy and a failure would take the success arm,
      // recording an answer the church never confirmed. (The markSafe trap, chunk 1.)
      if (!(sent && sent.ok)) {
        rsvpUnsureRef.current[eventId] = { verdict, next };   // what this tap MEANT, so the next one repeats it
        toast(sent && sent.reason === 'unconfirmed'
          ? 'We couldn’t confirm your answer reached your church — it may well have. Tap the same button again to send it again; it won’t withdraw it.'
          : 'Couldn’t send your answer — the church hasn’t been told. Try again when you have signal.', { error: true });
        return false;
      }
      delete rsvpUnsureRef.current[eventId];
      setMyRsvps(m => ({ ...m, [eventId]: next }));
      if (cleared) toast('Answer withdrawn — tap again if you meant to keep it');
      // A CONFIRMED answer is acknowledged (E11). Only here, after `sent.ok` — a send that merely fired, or failed, took the arm above.
      else toast(next === 'going' ? 'You’re going — your church has your answer' : next === 'maybe' ? 'Marked maybe — your church has your answer' : 'Marked not coming — your church has your answer');
      return true;   // CONFIRMED only (sent.ok) — EventDetail closes its card on this; every other path above returns false
    },
    // RETURN the promise. This dropped it, so even a handler that awaited could not learn that the church
    // had refused the write — which is how a pending member's "I'm away" became a success toast over nothing.
    setUnavailableDates: (dates) => {
      const np = (churches.find(c => c.id === activeChurch) || {}).npub;
      if (!(window.Fellowship && window.Fellowship.setUnavailable)) return Promise.reject(new Error('not ready'));
      return window.Fellowship.setUnavailable(np, dates);
    },
    getUnavailableDates: () => {
      const np = (churches.find(c => c.id === activeChurch) || {}).npub;
      if (!(window.Fellowship && window.Fellowship.getUnavailable)) return [];
      return window.Fellowship.getUnavailable(np);
    },
    // ⚠ ASK THE CHURCH, DO NOT TRUST THE PHONE'S COPY. `getUnavailableDates` reads a LOCAL MIRROR that an
    // ordinary wipe destroys — and because every save REPLACES the whole array, a blank sheet plus one new
    // date deletes every date the member had already given, from the ROTA, silently. Measured by audit
    // 2026-09-14. The document is addressable at the member's own key and signed by them, so their phone can
    // just fetch it.
    // Answers { dates, complete }. `complete` is not decoration: a read nobody answered must never be
    // rendered as "you have told them nothing", or saving over it destroys the church's record — the same
    // shape as the relay doc-wipe (B0).
    readUnavailableDates: () => {
      const np = (churches.find(c => c.id === activeChurch) || {}).npub;
      if (!np || !(window.Fellowship && window.Fellowship.readUnavailable)) return Promise.resolve({ dates: [], complete: false });
      return window.Fellowship.readUnavailable(np);
    },
    togglePlanDay: (pid, day) => {
      const prev = MD.settings.get('plans', {});
      const set = new Set(prev[pid] || []); set.has(day) ? set.delete(day) : set.add(day);
      const adding = set.has(day);
      MD.settings.set('plans', { ...prev, [pid]: [...set].sort((a, b) => a - b) });
      // remember WHEN a day was last marked done (not on undo) so Today's "Keep it going" shows the plan read most recently
      if (adding) MD.settings.set('plansLast', { ...MD.settings.get('plansLast', {}), [pid]: Date.now() });
      if (adding && !(prev[pid] || []).length) plrNotePlanStart();   // first day ever marked done on this plan
    },
    toggleDevoDay: (did, day) => {
      const prev = MD.settings.get('devos', {});
      const set = new Set(prev[did] || []); set.has(day) ? set.delete(day) : set.add(day);
      MD.settings.set('devos', { ...prev, [did]: [...set].sort((a, b) => a - b) });
    },
    plansFollowed,
    plansHidden,
    // add/remove a plan from "My Plans". Church plans are followed by default, so removing one hides it
    // (recorded in plansHidden); discover plans are opt-in (recorded in plansFollowed). Re-addable either way.
    setPlanInMine: (id, inMine, isChurch) => {
      // a plan the member added from a file is never merely un-followed: it is deleted (ctx.deleteMyPlan), or left alone
      if ((MD.settings.get('myPlans', []) || []).some(p => p && p.id === id)) { if (!inMine) upfDeleteMyPlan(MD.settings, id); return; }
      const key = isChurch ? 'plansHidden' : 'plansFollowed';
      const prev = MD.settings.get(key, []);
      // plansHidden stores the REMOVED church plans, so its membership is inverted vs. plansFollowed
      const present = isChurch ? !inMine : inMine;
      const next = present ? [...new Set([...prev, id])] : prev.filter(x => x !== id);
      MD.settings.set(key, next);
      if (inMine) plrNotePlanStart();
    },
  };

  // back button: close the topmost open overlay/sheet (returns true if it closed one). Kept current
  // each render so the popstate handler always sees live state. Order ~ visual z (most modal first).
  window.trinityGoBack = () => {
    const st = window.__trinityBackStack;
    if (st && st.length) { st[st.length - 1].close(); return true; }
    const layers = [
      [wordOv, () => setWordOv(null)], [member, () => setMember(null)], [profile, () => setProfile(false)],
      [commSec, () => setCommSec(false)],
      [idSheet, () => setIdSheet(null)], [searchOpen, () => setSearchOpen(false)], [listen, () => setListen(false)], [audioBibles, () => setAudioBibles(false)],
      [notif, () => setNotif(false)], [allUses, () => setAllUses(null)], [concord, () => setConcord(false)],
      [video, () => setVideo(null)], [book, () => setBook(null)], [collection, () => setCollection(null)],
      [module, () => setModule(null)], [journalEditor, () => setJournalEditor(null)], [journal, () => setJournal(null)],
      [eventOv, () => setEventOv(null)], [openServing, () => setOpenServing(false)], [openDevo, () => setOpenDevo(null)], [plan, () => setPlan(null)],
      [devo, () => setDevo(false)], [shareSheet, () => setShareSheet(null)], [share, () => setShare(null)],
      [dmPeer, () => { setDmPeer(null); dmPeerRef.current = null; }], [dmInbox, () => setDmInbox(false)], [people, () => setPeople(false)], [group, () => setGroup(null)],
    ];
    for (const [open, close] of layers) { if (open) { close(); return true; } }
    return false;
  };

  // apply accent vars
  const acc = ACCENTS[t.accent] || ACCENTS.clay;
  const ap = t.dark ? acc.dark : acc.light;
  // a church's brand accent (a hex the steward set) overrides the personal accent theme so the
  // member's app takes on the church's colour. The clay family is derived from the one hex.
  const ca = (ctx.church && typeof ctx.church.accent === 'string' && /^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(ctx.church.accent.trim())) ? ctx.church.accent.trim() : null;
  const brand = ca ? {
    '--clay': ca,
    // A church picks an arbitrary hex, so the readable text colour on it has to be computed, not assumed —
    // white on a pale brand colour is exactly the failure this audit found in dark mode.
    '--on-clay': _readableOn(ca),
    '--clay-ink': `color-mix(in oklab, ${ca} 86%, #000)`,
    '--clay-soft': t.dark ? `color-mix(in oklab, ${ca} 30%, #16120c)` : `color-mix(in oklab, ${ca} 16%, #fff)`,
    '--clay-deep': `color-mix(in oklab, ${ca} 74%, #000)`,
  } : null;
  const rootStyle = {
    '--clay': ap.c, '--clay-ink': ap.i, '--clay-soft': ap.s, '--clay-deep': ap.d, '--on-clay': ap.on || '#fff',
    ...(brand || {}),
    // text-sized accent for the Library's install-from-a-file line (--clay-text): a church's brand colour when it has one, else the member's accent.
    // Light = the brand's ink (accent's ink), dark = the colour itself; _clayText then darkens/lightens it only as far as 4.5:1 needs.
    '--clay-text': _clayText(ca ? (t.dark ? ca : _brandInk(ca)) : (t.dark ? ap.c : ap.i), t.dark),
    '--read-scale': t.readScale,
  };

  // ONE value for "the reader (not the Plans list) is what the Read tab shows", used at THREE sites: the screens.read
  // choice just below, the desktop reader branch (reader + docked study panel) and the overlay WordStudySheet guard.
  // With Resources switched off the Plans list does not exist, so readView==='plans' still lands in the reader.
  const resourcesOn = !(ctx.church && ctx.church.features && ctx.church.features.resources === false);
  // DESKTOP PLANS SHEET (2026-12-08): on a desktop BROWSER (never the native app, which can be >= 900px on a tablet) the Plans view is a floating
  // sheet over the reader instead of a page that replaces it. Derived from readView, so EVERY way into Plans (toolbar, More menu, ?tab=plans, ctx.go,
  // ctx.openPlans, the nudge tap) opens it and every exit that sets readView 'bible' (openPlanDay, gotoRef, openReader ...) closes it. Computed HERE,
  // after resourcesOn, which is declared later in App(), and put on ctx below the literal.
  const _native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const plansSheet = !!(desktop && !_native && tab === 'read' && readView === 'plans' && resourcesOn && Bible.loaded);
  ctx.plansSheet = plansSheet;
  const readerShown = tab === 'read' && (readView === 'bible' || plansSheet || !resourcesOn);

  // A word study lives ONLY in the docked study panel (ctx.openWord is called from the desktop reader alone). When that panel goes away (another tab,
  // the Plans list, a window under 900px) the study is dropped; it must never reappear as a sheet over something else.
  useAE(() => { if (wordOv && !(desktop && readerShown)) { setWordOv(null); setWordOvVerse(null); setWordHist([]); } });
  // the tapped verse belongs to the chapter it was tapped in: once the chapter changes the panel stops claiming it
  useAE(() => { if (wordOvVerse && loc && (loc.book !== wordOvVerse.book || loc.chap !== wordOvVerse.chap)) setWordOvVerse(null); });

  const screens = {
    today: <TodayScreen ctx={ctx} />,
    // A missing Bible now costs you the READER, not the whole app. Until 2026-07-27 the entire product was
    // wrapped in `Bible.loaded ? … : <EmptyState/>`, so a module download that failed or had not finished took
    // Today, Community, groups, Care and the emergency safety check with it. The empty state belongs here.
    read: !Bible.loaded ? <EmptyState loading={Bible.loading} error={Bible._error} onBrowse={() => setStore(true)} />
      : !readerShown ? <PlansScreen ctx={ctx} /> : <ReadScreen ctx={ctx} />,
    chat: <ChatScreen ctx={ctx} />,
    library: <LibraryScreen ctx={ctx} />,
  };

  // per-church feature toggles: the active church can hide whole tabs (steward → Congregation features).
  // Unset = on. Today always shows. Maps: read→Bible, chat→Community, library→Library.
  const cf = (ctx.church && ctx.church.features) || {};
  // community PIN: while locked, the Community tab is hidden — the app is just a Bible reader until the PIN is entered
  const tabOn = { today: true, read: cf.read !== false, chat: cf.community !== false && !commLocked, library: cf.library !== false };
  const visibleTabs = TABS.filter(t => tabOn[t.id]);
  // if the steward turned off the tab you're on (or it's PIN-locked), fall back to Today. When the reason
  // is the lock, surface the unlock sheet so a deep-link into Community still leads somewhere.
  useAE(() => { if (!tabOn[tab]) { if (tab === 'chat' && commLocked) setCommSec(true); setTab('today'); } }, [tabOn.read, tabOn.chat, tabOn.library, tab, commLocked]);

  return (
    <div ref={wrapRef} className={cx('trinity', t.dark && 'dark', desktop && 'desktop')} style={{ ...rootStyle, ...(fullscreen ? { position: 'fixed', inset: 0 } : { transformOrigin: 'center center' }) }}>
      <PhoneFrame bare={fullscreen}>
        {/* The app no longer waits for a Bible to exist. This was `Bible.loaded ? <the entire app> :
            <EmptyState/>`, so a failed or not-yet-finished module download cost the member Today, Community,
            their groups, Care AND the emergency safety check — everything — and left a reader empty state as
            the whole product. For a congregation that uses this to ask for help, losing the app because a
            3 MB download failed is disproportionate. The Read tab still shows EmptyState on its own (see
            screens-read), which is where a missing Bible actually belongs. AUDIT-2026-07-27. */}
        {(
          <React.Fragment>
            <UpdateBanner ctx={ctx} />
            {desktop ? (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', overflow: 'hidden' }}>
                <DesktopNav active={tab} onChange={(t) => { setOpenServing(false); setTab(t); }} tabs={visibleTabs} unread={{ chat: chatUnread || dmUnread }} onProfile={commLocked ? undefined : () => ctx.openProfile()} profileAv={identity.avatar} profileName={identity.name} />
                {/* content column + THE player on its own row beneath it (desktop has no tab-bar dock; the player
                    takes layout space here, so it covers neither the sidebar nor any pane's controls) */}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                <div style={{ flex: 1, minHeight: 0, display: 'flex', position: 'relative' }}>
                {tab === 'chat' && ctx.church && ctx.church.npub ? (
                  <div style={{ flex: 1, display: 'flex', minWidth: 0, background: 'var(--paper)' }}>
                    <div style={{ width: 372, flexShrink: 0, position: 'relative', borderRight: '1px solid var(--line)' }}>{screens.chat}</div>
                    <div style={{ flex: 1, position: 'relative', minWidth: 0 }}>
                      {group ? <ChatRoom group={group} open={true} onClose={() => setGroup(null)} ctx={ctx} docked />
                       : openServing ? <ServingScreen open={true} docked onClose={() => setOpenServing(false)} ctx={ctx} />
                       : people ? <PeopleScreen open={true} docked onClose={() => setPeople(false)} ctx={ctx} />
                       : dmPeer ? <DMThread peer={dmPeer} open={true} docked onClose={() => { setDmPeer(null); dmPeerRef.current = null; }} ctx={ctx} />
                       : dmInbox ? <DMInbox open={true} docked onClose={() => setDmInbox(false)} ctx={ctx} />
                       : (
                        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, color: 'var(--ink-3)', textAlign: 'center', padding: 24 }}>
                          <Icon name="chat" size={46} stroke={1.4} color="var(--ink-3)" />
                          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18, color: 'var(--ink-2)' }}>Pick a conversation</div>
                          <div style={{ fontSize: 13.5, maxWidth: 260, lineHeight: 1.5 }}>Choose a group, room, Serving, People or messages on the left to open it here.</div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : readerShown ? (
                  <div inert={plansSheet ? '' : undefined} style={{ flex: 1, display: 'flex', minWidth: 0, background: 'var(--paper)' }}>
                    <div style={{ flex: 1, display: 'flex', justifyContent: 'center', minWidth: 0, borderRight: studyPanelOff ? 'none' : '1px solid var(--line)' }}>
                      {/* the reader fills the area (its toolbar spans it; ReadScreen caps the TEXT column itself). Only the empty state, which has no
                          column of its own, keeps the old 760 cap. */}
                      <div style={{ position: 'relative', width: '100%', maxWidth: Bible.loaded ? 'none' : 760 }}>{screens.read}</div>
                    </div>
                    {studyPanelOff ? null : <div style={{ width: Math.min(560, Math.max(320, Math.round(vw * 0.28))), flexShrink: 0, position: 'relative', background: 'var(--surface)' }}>
                      {wordOv ? <WordStudySheet id={wordOv} verse={wordOvVerse} open={true} onClose={() => { setWordOv(null); setWordHist([]); }} docked
                          onWord={(id) => { setWordHist(h => [...h, wordOv]); setWordOv(id); }} canBack={wordHist.length > 0} onBack={() => { setWordOv(wordHist[wordHist.length - 1]); setWordHist(h => h.slice(0, -1)); }} />
                        : loc ? <CommentaryPanel loc={loc} label={Bible.bookName(loc.book) + ' ' + loc.chap} open={true} onClose={() => {}} onHide={() => setStudyPanelOff(true)} ctx={ctx} docked />
                        : null}
                    </div>}
                  </div>
                ) : (
                  <div style={{ flex: 1, display: 'flex', justifyContent: (desktop && tab === 'today') ? 'flex-start' : 'center', minWidth: 0, background: 'var(--paper)' }}>
                    <div style={{ position: 'relative', width: '100%', maxWidth: tab === 'library' ? 'none' : (tab === 'today' ? ((desktop && vw >= 1600) ? 1540 : 1180) : 920) }}>{screens[tab]}</div>
                  </div>
                )}
                {plansSheet ? <DesktopPlansSheet ctx={ctx} /> : null}
                </div>
                <div style={{ flexShrink: 0, background: 'var(--paper)' }}><MiniPlayer ctx={ctx} inline /></div>
                </div>
              </div>
            ) : (
              <React.Fragment>
                <div style={{ position: 'absolute', inset: 0 }}>{screens[tab]}</div>
                <MiniPlayer ctx={ctx} />
                {/* app-wide safety dock: on any tab but Today (Today shows the full banner with a note field) */}
                {tab !== 'today' && <SafetyDock ctx={ctx} onOpenToday={() => setTab('today')} />}
                <TabBar active={tab} onChange={setTab} tabs={visibleTabs} unread={{ chat: chatUnread || dmUnread }} onProfile={commLocked ? undefined : () => ctx.openProfile()} profileAv={identity.avatar} profileName={identity.name} />
              </React.Fragment>
            )}

            {/* overlays */}
            <ShareCard verse={share} open={!!share} onClose={() => setShare(null)} ctx={ctx} />
            <VerseShareSheet payload={shareSheet} open={!!shareSheet} onClose={() => setShareSheet(null)} ctx={ctx} />
            <DevotionalView open={devo} onClose={() => setDevo(false)} ctx={ctx} />
            <PlanDetail plan={plan} open={!!plan} onClose={() => setPlan(null)} ctx={ctx} />
            <ChurchDevoView devo={openDevo} open={!!openDevo} onClose={() => setOpenDevo(null)} ctx={ctx} />
            <ServingScreen open={openServing && !desktop} onClose={() => setOpenServing(false)} ctx={ctx} />
            <EventDetail event={eventOv} open={!!eventOv} onClose={() => setEventOv(null)} ctx={ctx} />
            <JournalView entry={journal} open={!!journal} onClose={() => setJournal(null)} ctx={ctx} />
            <JournalEditor entry={journalEditor} open={!!journalEditor} onClose={() => setJournalEditor(null)} ctx={ctx} />
            <ModuleView module={module} open={!!module} onClose={() => setModule(null)} ctx={ctx} />
            <CollectionView coll={collection} open={!!collection} onClose={() => setCollection(null)} ctx={ctx} />
            <BookReader book={book} open={!!book} onClose={() => setBook(null)} ctx={ctx} />
            <VideoPlayer video={video} open={!!video} onClose={() => setVideo(null)} ctx={ctx} />
            <ConcordanceIndex open={concord} onClose={() => setConcord(false)} ctx={ctx} />
            <AllUsesView id={allUses} open={!!allUses} onClose={() => setAllUses(null)} ctx={ctx} />
            <NotificationsScreen open={notif} onClose={() => setNotif(false)} ctx={ctx} />
            <PlanReminderPrompt open={plrAsk} time={(window.TrinityNotif && window.TrinityNotif.get().planTime) || '08:00'} onSet={() => plrAnswer(true)} onNo={() => plrAnswer(false)} />
            <NotifSettingsScreen open={notifSettings} onClose={() => setNotifSettings(false)} ctx={ctx} />
            <CurrencyScreen open={currencyOpen} onClose={() => setCurrencyOpen(false)} ctx={ctx} />
            <ListenScreen open={listen} onClose={() => setListen(false)} ctx={ctx} />
            <AudioBiblesScreen open={audioBibles} onClose={() => setAudioBibles(false)} ctx={ctx} incoming={audioIncoming} onIncomingTaken={() => setAudioIncoming(null)} />
            <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} ctx={ctx} />
            {/* identity: hub + focused sheets (designer layout, real backend) */}
            <ProfileSheet open={profile} onClose={() => setProfile(false)} identity={identity} onSave={saveIdentity} ctx={ctx} />
            <MemberCard pubkey={member} open={!!member} onClose={() => setMember(null)} ctx={ctx} inDMWithThem={memberInDM} />
            <RecoverySheet open={idSheet === 'recovery'} onClose={() => setIdSheet(null)} ctx={ctx} />
            <CommunitySecuritySheet open={commSec} onClose={() => setCommSec(false)} ctx={ctx} />
            <InviteSheet open={idSheet === 'invite'} onClose={() => setIdSheet(null)} identity={identity} ctx={ctx} />
            <ShareAppSheet open={idSheet === 'shareapp'} onClose={() => setIdSheet(null)} ctx={ctx} />
            <RelaysSheet open={idSheet === 'relays'} onClose={() => setIdSheet(null)} ctx={ctx} />
            <MovePhoneSheet open={idSheet === 'movephone'} onClose={() => setIdSheet(null)} ctx={ctx} />
            {window.ConnectBrowserSheet ? <ConnectBrowserSheet open={idSheet === 'connectbrowser'} onClose={() => setIdSheet(null)} ctx={ctx} /> : null}
            <NewIdentitySheet open={newId} identity={identity} onClose={() => setNewId(false)} onCreate={saveIdentity} ctx={ctx} />
            {WALLET_ENABLED && window.WalletSheet ? <WalletSheet open={walletSheet} onClose={() => setWalletSheet(false)} ctx={ctx} /> : null}
            <ChatRoom group={group} open={!!group && !desktop} onClose={() => setGroup(null)} ctx={ctx} />
            <DMInbox open={dmInbox && !desktop} onClose={() => setDmInbox(false)} ctx={ctx} />
            <DMThread peer={dmPeer} open={!!dmPeer && !desktop} onClose={() => { setDmPeer(null); dmPeerRef.current = null; }} ctx={ctx} />
            <PeopleScreen open={people && !desktop} onClose={() => setPeople(false)} ctx={ctx} />
            <ChurchSwitcher open={churchSwitcher} onClose={() => setChurchSwitcher(false)} ctx={ctx} initialMode={churchSwitcherMode}
              churches={churches} activeId={activeChurch}
              onPick={(id) => { ctx.setActiveChurch(id); setChurchSwitcher(false); if (profile) { setProfile(false); setTab('today'); } }}
              onFollowed={() => { setChurchSwitcher(false); toast('Now following — loading church…'); if (profile) { setProfile(false); setTab('today'); } }} />

            <Toast msg={toastMsg} />
            {/* A2: the member app's only "that didn't work" surface. Self-contained — it listens for
                trinity-feature-failed itself, so nothing else here has to know about it. */}
            <FeatureTrouble />
          </React.Fragment>
        )}

        {/* module store — available in both the loaded and first-run states */}
        <ModuleStore open={store} onClose={() => setStore(false)} ctx={ctx} category={storeCat}
          initialView={storeView || (storeParam === 'language' ? 'language' : 'featured')} />

        {/* install-a-Bible-from-a-file sheet: mounted here so it answers in the loaded AND first-run states, over the store */}
        <InstallFromFileSheet state={ifs} onInstall={() => { if (ifs && ifs.url) ifsRunInstall(ifs.url, setIfs, { onAudio: (stream) => ctx.openAudioBiblesWith(stream) }); }} onClose={() => setIfs(null)} ctx={ctx} />

        <HelpCenter open={!!help} onClose={() => setHelp(null)} initial={help} ctx={ctx} />

        {/* the first-run tour and reader tips (app/member-tour.jsx). Handed the tab only to READ it — never a way to
            change it — and App's own reasons to wait. */}
        {window.MemberTourHost ? <MemberTourHost page={tab} inChurch={!!(churches.find(c => c.id === activeChurch) || {}).npub}
          admitted={tourAdmitted} pendingAtBoot={tourPendingAtBoot}
          hold={showSplash || showOnboarding || (commLocked && !gateEscaped) || churchSwitcher || !!help || profile} /> : null}

        {confirmExit ? (
          <div onClick={() => setConfirmExit(false)} style={{ position: 'absolute', inset: 0, zIndex: 120, background: 'rgba(20,15,10,.5)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 28 }}>
            <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 320, background: 'var(--surface)', borderRadius: 22, border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', padding: 24, textAlign: 'center', animation: 'trinityScale .2s ease both' }}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 19, marginBottom: 6 }}>Close TrinityOne?</div>
              <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5, margin: '0 0 20px' }}>You can reopen it any time — you’ll pick up right where you left off.</p>
              <div style={{ display: 'flex', gap: 10 }}>
                <button onClick={() => setConfirmExit(false)} style={{ flex: 1, padding: 13, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Stay</button>
                <button onClick={() => { const C = window.Capacitor; if (C && C.Plugins && C.Plugins.App) C.Plugins.App.exitApp(); else setConfirmExit(false); }} style={{ flex: 1, padding: 13, borderRadius: 14, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Close</button>
              </div>
            </div>
          </div>
        ) : null}

        {showSplash ? <Splash onDone={() => setShowSplash(false)} ready={bootReady} /> : null}
        {/* Front-door PIN gate: over the whole app on open when a PIN is set and this session isn't unlocked.
            Not during the splash or first-run onboarding (there's no PIN yet then). */}
        {!showSplash && !showOnboarding && commLocked && !gateEscaped
          ? <PinUnlockGate onUnlocked={(r) => { setCommLocked(false); setGateEscaped(false); if (r && r.rememberFailed) ctx.toast('Unlocked — but this phone couldn’t save “stay open”, so it will ask for your PIN next time.'); }} onReadBible={() => setGateEscaped(true)} /> : null}
        {/* "Read the Bible without unlocking" leaves the app running with NO identity — which is the state
            that looked completely normal and made the missing gate invisible for months. Say so, permanently,
            and keep the way back one tap away. An empty church and a broken one must never look the same. */}
        {!showSplash && !showOnboarding && commLocked && gateEscaped ? (
          <div onClick={() => setGateEscaped(false)} role="button" tabIndex={0}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setGateEscaped(false); }}
            style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 88, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              padding: '10px 14px', background: 'color-mix(in oklab, var(--clay) 14%, var(--surface))',
              borderTop: '1px solid color-mix(in oklab, var(--clay) 35%, transparent)', cursor: 'pointer' }}>
            <Icon name="lock" size={14} color="var(--clay)" />
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>Your account is locked — Bible only.</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--clay)' }}>Unlock</span>
          </div>
        ) : null}
        {!showSplash && showOnboarding ? <IdentityOnboarding open={true} identity={identity} suggestedName={pendingNameRef.current} followChurch={followChurch}
          onSave={(p) => { saveIdentity(p); try { lsSet('trinityone.onboarded', true); } catch (e) {} setShowOnboarding(false); memberTourAsk('onboarding'); const pf = pendingFollowRef.current; pendingFollowRef.current = null; if (pf) followChurch(pf); else promptFollowChurch(); }}
          onSkip={() => finishFirstRunSkip(false)} onJustRead={() => finishFirstRunSkip(true)} /> : null}
        {/* U1: the SAME restore flow, opened from settings rather than only from first-run. Deliberately its
            OWN handlers: this member is already set up, so it must not re-write trinityone.onboarded or
            re-prompt them to follow a church — it just closes when they are done. followChurch IS passed:
            that is not a re-prompt, it is the scan route honouring a slip that names a church (decided with
            the Set up accounts feature — a slip scanned from Settings behaves exactly as on a fresh phone). */}
        {idSheet === 'restore' ? <IdentityOnboarding open={true} identity={identity} initialRestore followChurch={followChurch}
          onSave={(p) => { saveIdentity(p); setIdSheet(null); }}
          onSkip={() => setIdSheet(null)} /> : null}
      </PhoneFrame>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  // Without this, ANY error thrown during render unmounts the whole tree and leaves a white screen
  // with no message and no way back — the failure class this project calls its worst.
  <TrinityErrorBoundary><App /></TrinityErrorBoundary>
);
