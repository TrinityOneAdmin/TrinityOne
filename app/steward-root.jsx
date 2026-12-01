// steward-root.jsx — real entry for the TrinityOne steward surfaces.
// Renders the handoff's stew-* components as navigable pages (NOT on the design canvas).
// Phase B: wired to window.Steward (real church key + Nostr publishing on the self-hosted relay).
const { useState: useSt, useEffect: useStE } = React;

// WHICH APP THIS PAGE IS. finance.html loads finance-mode.js first, which sets window.TRINITY_APP = 'finance';
// steward.html sets nothing, so every reader below falls back to the steward console exactly as before.
// READERS (rule 2): initChurch (?adopt= ignored), StewardWelcome (the finance welcome), StewardRoot (last slot →
// FinanceShell, UpdateBanner variant, no ?showcase). It is a choice of SCREEN only — what a key may do is the
// relay's decision (stewardCan, scripts/gateway.mjs), never this flag's.
function stewIsFinanceApp() { return typeof window !== 'undefined' && window.TRINITY_APP === 'finance'; }
window.stewIsFinanceApp = stewIsFinanceApp;

// bumps whenever the console's active identity switches (church <-> a network), so every data hook
// below re-subscribes against the now-active pubkey. (The header toggle calls setActiveIdentity.)
function useStewardIdv() {
  const [v, setV] = useSt(0);
  useStE(() => {
    const f = () => setV(x => x + 1);
    window.addEventListener('steward-identity', f);
    return () => window.removeEventListener('steward-identity', f);
  }, []);
  return v;
}
window.useStewardIdv = useStewardIdv;

// reconnect recovery: a relay WebSocket drops while the console is backgrounded AND every time the relay
// restarts (which happens on every deploy) — and a dropped socket silently misses live events, so the console
// shows stale data (e.g. a sermon uploaded elsewhere doesn't appear). Mirror the member app's connTick: bump on
// return-to-foreground / network-online / a 90s heartbeat, so every subscription tears down + re-subscribes and
// catches up. Kept SEPARATE from the identity version so it drives re-subscribe WITHOUT changing the cache key
// (no blank flash on reconnect — the last-known value stays painted while the fresh sub refreshes it).
// ONE shared reconnect ticker for the whole console (not one per hook — a dashboard mounts ~20 subscription hooks,
// which would otherwise each register 3 listeners + a 90s timer). It bumps a monotonic counter ONLY when a relay
// this console opened has actually dropped (relaysHealthy() === false) — so a healthy socket never fires the
// full-corpus re-query storm; a real drop (every deploy restarts the relay) re-subscribes everything once to recover.
//
// AND IT ONLY RE-QUERIES WHEN A RELAY HAS ACTUALLY COME BACK. HANDOFF-2026-07-31 audit.
//
// relaysHealthy() is now honest about a relay that has dropped (before, it could never say so — that was the
// bug). But "unhealthy" is not a condition that always clears: relays() is multi-entry by default — the
// canonical pair, plus any relay the steward added, plus named-relay tunnel URLs that src/steward.src.js says
// go dead as a matter of routine. One durably unreachable entry beside a perfectly healthy primary leaves it
// false FOR EVER, and bumping on "false" then re-downloads the entire church every 90 seconds and on every
// return-to-foreground, permanently, over exactly the metered and censored links this product is for.
//
// Backing off was the first attempt and it was wrong: the reset condition ("everything healthy") is
// unreachable in precisely the configuration the backoff was written for, so it settled at four full-corpus
// re-queries an hour for ever AND made a genuine drop wait up to fifteen minutes to recover. Measured.
//
// Opening a socket is cheap. Re-querying the whole church is not. So: probe the relays that are down, and
// re-subscribe ONLY if one actually reconnected. A relay that is never coming back now costs one failed
// connect attempt per heartbeat and nothing else. A relay that returns — the deploy-restart case, which is
// the common one — is picked up on the next tick and re-subscribed exactly once.
const _connListeners = new Set();
let _connWired = false, _connLast = 0, _connBusy = false;
// A RELAY ADMITTED AFTER THE STREAMS OPENED IS A REASON TO RE-SUBSCRIBE (a new church's keys, 2026-10-02).
// Every stream the dashboard holds — the church's name, its members, groups, stewards, the blocklist — is opened
// over relayList(), the PROVED set, when its screen mounts. On a device that has never proved a relay (a brand-new
// church on a new device: the dashboard mounts the moment the key is made) that set is EMPTY at mount, an empty
// subscription answers with an empty list, and nothing opened the real stream afterwards: the gate announces the
// admission (`steward-relay-returned`) and this ticker found nothing wrong — the relay never dropped, it was just
// admitted late, so relaysHealthy() said yes. Measured 2026-10-02 on a fresh relay, church made through the real
// screens: the Overview read "Your Church" for as long as it stayed open, and the key distributor (which will not
// mint without the church's name) never ran, so the console held no name key, no care key and could seal nothing.
// Opening a tab cured it (a fresh hook, opened over the by-then proved set).
//
// So the ticker remembers the set the streams were opened over — taken when the first REAL stream opens (_connNoteOpen),
// and again at every re-subscribe — and a relay in the set now that was not in it then is a reason to re-subscribe,
// through the same path a dropped socket takes. A relay LEAVING the set is not (that is the ticker's own business).
// An established church boots with its relays already proved, so the set at mount is the set now: nothing happens.
// This opens nothing and admits nothing: it re-opens streams over relays the gate has already admitted.
let _connSeen = null;   // Set of relay urls, or null before the first hook mounts
function _connRelayUrls() { try { const l = window.Steward && window.Steward.relayList && window.Steward.relayList(); return Array.isArray(l) ? l.map(String) : []; } catch (e) { return []; } }
function _connNoteRelays() { _connSeen = new Set(_connRelayUrls()); }
// …AND A STREAM THAT OPENS LATER, OVER A SMALLER SET, NARROWS IT (2026-11-18, the helper who never got the books).
// The snapshot above is taken when the ticker re-subscribes, but the gate can take a relay OUT of the set after that and
// before the dashboard's streams open. Measured on a brand-new church (owner console, real wizard): the box was admitted
// at 14376 ms, the ticker noted {box}, the gate dropped it at 14383, the roster / blocklist / books-key / check-in-key
// streams opened at 15231 over NOTHING, and when the box was re-admitted at 17386 this ticker compared it with the
// snapshot, found nothing new, and never re-opened them. The owner's console then never heard its own roster change and
// never read the books-key envelope, so it never minted one and an approved Finance helper sat on "Waiting for the
// books" until the owner reloaded. So every stream that opens (makeSub, below) drops from the snapshot whatever is not
// in the set it actually opened over; a relay admitted after that reads as grown, and the streams are re-opened over
// it. Nothing is opened or admitted here — this only forgets a relay the streams were never told about.
function _connStreamOpened() {
  if (_connSeen === null) return;
  const now = new Set(_connRelayUrls());
  for (const u of [..._connSeen]) if (!now.has(u)) _connSeen.delete(u);
}
function _connRelayGrew() {
  if (_connSeen === null) return false;
  return _connRelayUrls().some(u => !_connSeen.has(u));
}
// TAKEN ONCE, WHEN THE FIRST REAL STREAM OPENS — not when the first useStewardConn() hook mounts (2026-11-18, round-2
// "a new church's console shows 'Your Church' until a reload"). Since b8aae006 that first hook is
// useStewardStewardedChurches, mounted in StewardRoot on the WELCOME screen, before any church exists. On a console used
// before on this box the welcome screen's relays() already holds the box (a cached same-origin proof), so the snapshot
// was {box}; the new church's streams then opened over [] (the box's /config does not host a seconds-old church), the
// wizard's registration put the box back, and the ticker compared with {box}, saw nothing new and re-opened nothing.
// Measured: scripts/a-new-church-on-a-used-console-shows-its-name.test.mjs. Called by makeSub when it opens a new shared
// stream and by useStewardChurch before the church-name stream. ONCE, deliberately not an intersection: a stream opened
// on every tab change would otherwise shrink the snapshot and turn a relay's brief absence into a full re-query of the
// church (audit B-F3). The re-subscribe paths still reset it to the whole current set.
function _connNoteOpen() { if (_connSeen === null) _connNoteRelays(); }
const _CONN_FLOOR_MS = 20000;    // don't hammer the probe on rapid foreground/visibility churn
const _CONN_FLOOR_BACK_MS = 3000;   // …but a socket already back is re-subscribed sooner (see _maybeBumpConn)
function _stewardHealthy() { try { return !window.Steward || !window.Steward.relaysHealthy || window.Steward.relaysHealthy(); } catch (e) { return true; } }
// A CALL THE FLOOR TURNS AWAY IS DEFERRED, NOT DROPPED, AND A PROBE THAT FOUND NOTHING IS ASKED AGAIN — a few
// times (device round 2026-10-01). Foregrounding the console on the Oppo left it unable to approve anyone for
// 20–70 s: the first look came before the radio and the relay were back (or before the console had even seen
// its sockets close), and every later signal inside the 20-second floor was thrown away, so the next look was
// the 90-second beat. Bounded per episode (`_connMisses`, reset by each new signal and by health): a relay that
// is never coming back still costs one connect attempt per beat after the first few, as the note above requires.
let _connRetryT = null, _connRetryAt = 0, _connMisses = 0;
const _CONN_RETRIES = 3;
let _connNativeFg = null;   // Capacitor's appStateChange, when it has spoken: the WebView's own visibility is unreliable
function _connFg() { return _connNativeFg !== null ? _connNativeFg : (typeof document === 'undefined' || document.visibilityState === 'visible'); }
function _connLater(ms) {
  const at = Date.now() + Math.max(250, ms);
  // ONE PENDING AT A TIME — THE SOONER ONE. A socket back seconds after a failed probe asks for a look in ~3 s; the
  // probe's own retry was 20 s away, and keeping that one instead is the 20-second wait this exists to remove.
  if (_connRetryT && _connRetryAt <= at) return;
  if (!_connRetryT && _connMisses >= _CONN_RETRIES) return;   // …and a few per episode
  if (_connRetryT) { try { clearTimeout(_connRetryT); } catch (e) {} } else _connMisses++;
  _connRetryAt = at;
  _connRetryT = setTimeout(() => { _connRetryT = null; if (_connFg()) _maybeBumpConn(); }, at - Date.now());
}
// a NEW reason to look — a resume, a drop, a socket back, the network back — starts a fresh episode
function _connKick() { _connMisses = 0; if (_connFg()) _maybeBumpConn(); }
async function _maybeBumpConn() {
  if (_connBusy) return;
  // SELF-HEAL A STALLED LOGIN FIRST (2026-11-10). relaysHealthy() only asks "is the socket up?", so a socket
  // that is up but never completed NIP-42 (key locked when challenged, or a refused/timed-out login nostr-tools
  // then caches for the connection's life) passes the grew/healthy early-return below and is NEVER recovered —
  // the console sits logged out, serving empty private reads, until a manual reload. The engine knows whether a
  // login FAILED (vs is merely in flight) and applies the clock-vs-ban guard; mirror the member app's beat order
  // (app/app.jsx: retryIfRefused before the health check).
  try {
    const St = window.Steward;
    if (St && St.healStuckLogin) {
      const heal = await St.healStuckLogin();
      if (heal === 'closed') {   // the stale sockets were torn down → re-subscribe so they reopen and re-challenge
        _connNoteRelays();
        try { St.feedRenew && St.feedRenew(); } catch (e) {}   // the church feed asks again BEFORE the hooks re-subscribe to it
        _connListeners.forEach(fn => { try { fn(x => x + 1); } catch (e) {} });
        try { St.markResubscribed(); } catch (e) {}
        _connMisses = 0; return;
      }
      // heal === 'held' — a login failure we are deliberately NOT re-challenging this tick (a clock-fine refusal,
      // or the 60s teardown bound). healStuckLogin acts on the connected-but-REFUSING socket; it must NOT return
      // here, because reconnectDownRelays() below acts on the DISJOINT set of relays that are DOWN. A different
      // relay that would authenticate can be down while this one merely refuses — returning would never reopen it,
      // leaving the console stuck at "Checking…". So 'held' falls through to the grew/_stewardHealthy/down-probe
      // path; only 'closed' early-returns (it has already re-subscribed above).
    }
  } catch (e) {}
  const grew = _connRelayGrew();                                  // a relay admitted since the streams opened — see _connSeen
  if (!grew && _stewardHealthy()) { _connMisses = 0; return; }    // nothing we depend on is missing
  // A SOCKET IS ALREADY BACK (REPLACED, below): re-subscribing fixes it and then stops, so the 20-second floor —
  // which is there to keep foreground churn from hammering the PROBE — does not hold it up; a 3-second one keeps a
  // flapping link from re-querying the church more often than that. Device round 2026-10-01: the beat's probe
  // failed with the radio still off, the radio came back a few seconds later, and the socket a publish opened
  // then waited out the rest of the floor (20.6 s measured) before anything re-subscribed or logged in.
  let replaced = grew;   // the socket is up and listening to nothing it has not been told about: the same remedy
  try { replaced = replaced || !!window.Steward.relaysReplaced(); } catch (e) {}
  const floor = replaced ? _CONN_FLOOR_BACK_MS : _CONN_FLOOR_MS;
  if (_connLast && Date.now() - _connLast < floor) { _connLater(_connLast + floor - Date.now()); return; }
  _connBusy = true;
  _connLast = Date.now();
  try {
    // TWO DIFFERENT BROKEN STATES, and they need different answers. Conflating them is how this went wrong
    // twice — first by re-querying on any unhealthy signal (a storm), then by re-querying only when a relay
    // came back from DOWN (which never fires for the commonest fault). AUDIT-4.
    //
    //   REPLACED — the socket is UP but our subscriptions died with the old one, because a drop destroys them
    //              and the next ordinary read or write silently re-opens the connection. Nothing is listening
    //              and nothing has re-authenticated. Re-subscribe immediately: it fixes itself and then stops,
    //              so there is no storm to guard against.
    //   DOWN     — the relay is unreachable. Probe it cheaply and re-subscribe ONLY if it actually came back.
    //              A relay that is never coming back must cost one connect attempt per heartbeat, no more.
    let back = false;
    if (!replaced) {
      // BOUNDED. _connBusy is the re-entry guard for the console's ONLY reconnect ticker — 90s heartbeat,
      // visibilitychange, focus, online — and holding it across an await that never settles disables
      // reconnection for the whole session. AUDIT-3 measured the probe still pending at 12s against a socket
      // that accepted and then said nothing. The probe bounds itself too; this is the backstop, because a
      // guard that can latch must never depend on someone else's timeout.
      try {
        back = await Promise.race([
          window.Steward.reconnectDownRelays(),
          new Promise(r => setTimeout(() => r(false), 15000)),
        ]);
      } catch (e) {}
    }
    // Re-subscribing issues the gated REQs that provoke the relay's NIP-42 challenge, so this is also what
    // unlocks writing again after a drop.
    if (replaced || back) {
      _connNoteRelays();   // the streams about to be rebuilt open over the set as it is NOW
      // A NEW GENERATION OF THE CHURCH FEED (src/steward.src.js, _corpusSub): fresh requests on the new sockets, an empty
      // store — BEFORE the hooks re-subscribe, so they join the new generation instead of replaying the old one.
      try { window.Steward.feedRenew && window.Steward.feedRenew(); } catch (e) {}
      _connListeners.forEach(fn => { try { fn(x => x + 1); } catch (e) {} });
      // Record which sockets the rebuilt subscriptions live on. Only this counts — a bare successful connect
      // does not, because one-shot reads produce those too and leave nothing listening (AUDIT-5).
      try { window.Steward.markResubscribed(); } catch (e) {}
      _connMisses = 0;
    } else _connLater(_CONN_FLOOR_MS);   // nothing came back yet: look again soon
  } finally { _connBusy = false; }
}
function _wireStewardConn() {
  if (_connWired || typeof document === 'undefined') return; _connWired = true;
  // NO snapshot here: the first hook to mount can be the welcome screen's (see _connNoteOpen).
  const onVis = () => { if (document.visibilityState === 'visible' && Date.now() - _connLast > 2500) _connKick(); };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('online', _connKick);
  // A KEY JUST ARRIVED (unlock). Sockets opened while the key was locked never signed in; _loginCheck forgot
  // them (it deletes a locked socket from _loginWatched) and ensureRelay will not re-run for an already-open
  // socket — so nothing re-challenges them on its own. Kick the ticker: healStuckLogin() now sees sk present and
  // closes those stale sockets so a fresh one logs in. Harmless on lock (sk null → healStuckLogin returns 'ok').
  window.addEventListener('steward-key', () => setTimeout(_connKick, 300));
  window.addEventListener('focus', onVis);
  // A FROZEN PAGE THAT RESUMES (Page Lifecycle), a page restored from the back-forward cache, and the native
  // foreground signal — the WebView's visibilitychange is not reliable on Android (app.jsx says the same and
  // listens for appStateChange too).
  document.addEventListener('resume', _connKick);
  window.addEventListener('pageshow', _connKick);
  try {
    const AppP = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (AppP && AppP.addListener) AppP.addListener('appStateChange', (st) => { _connNativeFg = !!(st && st.isActive); if (_connNativeFg) _connKick(); });
  } catch (e) {}
  // THE ENGINE SAYS WHEN A SOCKET COMES BACK OR DROPS (src/steward.src.js, _watchSocket / the ensureRelay door),
  // whichever path saw it. A beat later, so the pool has finished its own bookkeeping for that socket.
  window.addEventListener('steward-relay-dropped', () => setTimeout(_connKick, 1500));
  window.addEventListener('steward-relay-returned', () => setTimeout(_connKick, 500));
  setInterval(() => { if (document.visibilityState === 'visible') _maybeBumpConn(); }, 90000);   // insurance for a silently-dropped socket that no foreground event caught
}
function useStewardConn() {
  const [c, setC] = useSt(0);   // a real drop bumps this via the shared listener set → effects keyed on it re-subscribe
  useStE(() => { _wireStewardConn(); _connListeners.add(setC); return () => _connListeners.delete(setC); }, []);
  return c;
}
window.useStewardConn = useStewardConn;

// live church data from the relay. Nearly every hook here is the same shape — subscribe to a data stream,
// re-render when the active identity changes — so they're built from ONE factory instead of copy-paste.
// makeSub(getObj, method, makeInit) returns such a hook: guarded (a missing engine/method is a no-op),
// lazy per-instance initial value, re-subscribes on identity change. The handful that don't fit (custom
// callback, derived, polling, two-effect) stay hand-written below.
(function () {   // factory scope — keeps makeSub / S / MA / ME / _subCache out of the shared global scope
// PERF (2026-07-07): each console tab unmounts when you leave it, so a plain useState hook resets to empty and
// re-fetches from the relay on every navigation — over the Cloudflare tunnel that's a ~0.5s blank-then-reload on
// every page switch. Keep the last value each subscription delivered in a module-level cache (keyed by method +
// active identity) so a re-mounted tab paints its last-known data INSTANTLY, then the re-subscribe refreshes it
// silently in the background. Nothing is lost across navigation; only a genuine change re-renders.
const _subCache = {};
// PERF (audit 2026-07-24): this opened a fresh relay subscription per hook CALL, not per stream —
// useStewardMembers() is called at 20 sites, useStewardGroups() at 10, and every concurrently-mounted one
// re-streamed the church's whole document corpus (these filters carry no limit and no since-cursor). On a
// 2G link that made the console effectively unusable for a real church. The callers all want the SAME data,
// so hold one live subscription per (stream, identity, connection) and fan it out to every listener; close it
// when the last one unmounts. Ref-counted rather than leaked, and unchanged in behaviour: every listener still
// gets every delivery, and a late subscriber is handed the latest value immediately instead of waiting for the
// next one. (The deeper fix is porting the member app's _docsHub — cursors + one socket — but this is the
// contained 90% and does not touch the data layer.)
const _subShared = {};
function makeSub(getObj, method, makeInit) {
  return function () {
    const idv = useStewardIdv();
    const conn = useStewardConn();                                                       // reconnect → re-subscribe
    // CACHE BY THE CHURCH, NOT JUST BY A COUNTER. `idv` only bumps on a `steward-identity` event, and
    // restoring a key does not fire one — so after a restore the screen repainted from the PREVIOUS church's
    // cached lists, marked as loaded, while the key underneath was a different church. A steward who then
    // pressed "Clear for youth" published one church's cleared adults into the other church's record, with
    // today's date on all of them, and the relay went on to let those people contact children in a church that
    // had never cleared them. Even where `idv` does bump, a mounted screen keeps painting the old value until
    // the new stream delivers, which is the same few seconds with the same click in it.
    //
    // Naming the church in the key closes both without relying on anyone remembering to fire an event: a
    // different church simply cannot read this entry. Falls back to the counter alone before a church is
    // known, which is the pre-existing behaviour for a console with no church loaded.
    const _who = (getObj() && (getObj().actingChurch || getObj().churchPub)) || '';
    const key = method + '|' + idv + '|' + _who;                                          // identity + WHICH CHURCH (stable across reconnects → no blank flash)
    const [v, setV] = useSt(() => (key in _subCache ? _subCache[key] : makeInit()));   // paint last-known instantly
    useStE(() => {
      const o = getObj(); if (!o || !o[method]) return undefined;
      const skey = key + '|' + conn;                                                     // a reconnect must genuinely re-subscribe
      let entry = _subShared[skey];
      if (!entry) {
        entry = { listeners: new Set(), unsub: null, last: undefined };
        _subShared[skey] = entry;
        _connStreamOpened();   // this stream opens over relayList() as it is NOW — see _connStreamOpened
        entry.unsub = o[method]((val) => { _subCache[key] = val; entry.last = val; for (const fn of [...entry.listeners]) { try { fn(val); } catch (e) {} } });
      }
      entry.listeners.add(setV);
      if (entry.last !== undefined) setV(entry.last);                                    // joined late — don't wait for the next delivery
      return () => {
        entry.listeners.delete(setV);
        if (!entry.listeners.size) { try { entry.unsub && entry.unsub(); } catch (e) {} delete _subShared[skey]; }
      };
    }, [idv, conn, _who]);   // re-subscribe on identity change, reconnect, OR once the church becomes known
    // `_who` belongs in that list because it is part of the key. Without it, a list that starts loading in the
    // moment before the church key is ready is filed under a blank church and never re-filed — and the
    // "has this loaded?" check, which looks under the REAL church, then answers no for ever. Measured on the
    // live console: the member list reported as never loaded while twenty-five members were on the screen.
    // That answer gates the waiting-to-join queue, so a church's join requests would quietly read as none.
    return v;
  };
}
// A cache key is written ONLY when the relay actually delivers, so its presence is the "this stream has
// loaded" signal. Exposed because an empty list is ambiguous: on a hard reload "nobody is admitted yet"
// and "the admitted list hasn't arrived" look identical, and a screen that concludes from the wrong one
// raises a false alarm for the second or two before the real data lands. Read it in a component that also
// holds the matching subscription — that hook's re-render on first delivery is what makes this flip.
// Must build the key EXACTLY as makeSub does, church included. When the church was added to the key and this
// was left behind, it stopped matching anything and quietly answered "this stream has never loaded" for every
// stream — and its callers gate whether a pending-members list is trustworthy, so the console would have
// treated a fully-loaded roster as unknown. A helper that silently always says no is worse than no helper.
window.stewardStreamLoaded = function (method, idv) {
  const S0 = window.Steward;
  const who = (S0 && (S0.actingChurch || S0.churchPub)) || '';
  return (method + '|' + idv + '|' + who) in _subCache;
};
// AUTHENTICATED-SETTLE GATE for the admitted + blocked roster (2026-11-10 — the console showed plausible-but-
// WRONG counts while LOGGED OUT). stewardStreamLoaded (above) flips true on ANY delivery, including the empty
// answer a logged-out console is served, so screens painted "0 members / everyone waiting" as truth. This is the
// honest gate: pass the admitted + blocked LISTS as the hooks return them (each carries its freshness stamp),
// and it is true only once BOTH have settled on a GENUINE authenticated read (Steward.listIsFresh). A FLOORED
// settle (a relay is down — one answered, others merely disconnected) is trusted UNLESS its EMPTY admitted read
// would collapse a roster the on-disk seed says is non-empty (decision 2b-A: corroborate). True under tests / no
// engine, preserving the old permissive behaviour where there is no Steward to ask.
window.rosterReadyFrom = function (admittedList, blockedList) {
  const S = window.Steward;
  if (!S || !S.listIsFresh) return true;
  if (!(S.listIsFresh(admittedList) && S.listIsFresh(blockedList))) return false;
  const complete = !S.listComplete || (S.listComplete(admittedList) && S.listComplete(blockedList));
  if (!complete && !(admittedList && admittedList.length)) {
    let seedLen = 0; try { seedLen = S.admittedSeed ? (S.admittedSeed() || []).length : 0; } catch (e) {}
    if (seedLen > 0) return false;   // a relay-down empty read collapsing a KNOWN-non-empty roster → not ready
  }
  return true;
};

const S = () => window.Steward, MA = () => window.StewardManna, ME = () => window.StewardMeals;

window.useStewardFunds = makeSub(S, 'subscribeFunds', () => []);
window.useStewardGroups = makeSub(S, 'subscribeGroups', () => []);
window.useStewardCategories = makeSub(S, 'subscribeCategories', () => []);
window.useStewardPlans = makeSub(S, 'subscribePlans', () => []);
window.useStewardDevotionals = makeSub(S, 'subscribeDevotionals', () => []);
window.useStewardPlanning = makeSub(S, 'subscribePlanningDocs', () => []);
window.useStewardRotas = makeSub(S, 'subscribeRotas', () => []);
// 'church' is the initial value as well as the fallback: a church that never touched this setting has no
// document, and the toolbar must not flash "stewards only" at a steward while the relay is still answering.
window.useStewardRotaSettings = makeSub(S, 'subscribeRotaSettings', () => ({ visibility: 'church' }));
window.useStewardRosters = makeSub(S, 'subscribeRosters', () => []);
window.useStewardServices = makeSub(S, 'subscribeServices', () => []);
window.useStewardRunsheets = makeSub(S, 'subscribeRunsheets', () => []);
window.useStewardCheckins = makeSub(S, 'subscribeCheckins', () => []);
// WHO THE CHURCH HAS CLEARED FOR CHILDREN'S CHECK-IN. The first reader the check-in permission boundary has
// ever had: until this line, `grep` over app/ for grantCheckinPermission / revokeCheckinPermission /
// subscribeCheckinPermissions returned NOTHING, and a well-tested engine nobody is required to consult is
// not a feature (CLAUDE.md rule 1).
window.useStewardCheckinPermissions = makeSub(S, 'subscribeCheckinPermissions', () => []);
// AND THE SESSION-KEY ENVELOPES — the issuer's ONLY source for the key a Sunday already has.
//
// THE FIRST PRODUCT CALLER subscribeCheckinSessionKeys has ever had. Until this line `grep -rl
// subscribeCheckinSessionKeys app/` returned nothing, so `issueCheckinSessionKeys` had no settled source for
// its `existing` argument and could not be wired at all without creating the re-mint race
// (reference/SCOPE-CHECKIN-SEALING-2026-09-10.md, piece 3).
//
// ⚠ WHAT THIS HOOK IS NOT. Its rows arriving is NOT the signal that says it is safe to issue. makeSub writes
// its cache — and so flips stewardStreamLoaded() — on the FIRST delivery, and this subscription emits on
// every event as well as on EOSE. One envelope out of a year's worth would therefore report "loaded" while
// the rest are still in flight, and the issuer run on that list rotates the key of every session it has not
// heard about yet. The gate is window.Steward.checkinSessionKeysSettled(), which is set only on an
// AUTHENTICATED end-of-stored-events, and the engine refuses to issue without it regardless of any caller.
window.useStewardCheckinSessionKeys = makeSub(S, 'subscribeCheckinSessionKeys', () => []);
window.useStewardEvents = makeSub(S, 'subscribeEvents', () => []);
window.useStewardRooms = makeSub(S, 'subscribeRooms', () => []);
window.useStewardBookings = makeSub(S, 'subscribeBookings', () => []);
window.useStewardUnavail = makeSub(S, 'subscribeUnavail', () => ({}));
window.useStewardRsvps = makeSub(S, 'subscribeRsvps', () => ({}));
window.useStewardRequestReplies = makeSub(S, 'subscribeRequestReplies', () => []);
window.useStewardRequests = makeSub(S, 'subscribeRequests', () => []);
window.useStewardBlocked = makeSub(S, 'subscribeBlocked', () => []);
window.useStewardStewards = makeSub(S, 'subscribeStewards', () => []);
window.usePendingStewards = makeSub(S, 'subscribeStewardRequests', () => []);
// the owner's remembered answers to those requests (declined/approved/removed), sealed to the church key on the relay
window.useHandledStewardRequests = makeSub(S, 'subscribeHandledStewardRequests', () => ({}));
// minorsKnown:false IN THE DEFAULT, and it is the whole point of the flag. This default is what every
// screen sees on its FIRST PAINT, before subscribeSafeguard has called back. Without the key here, a
// consumer asking "is it known?" gets `undefined` and has to guess — and both consumers guessed the unsafe
// way, so a child's care request was still shown as an adult's at cold start and check-in still claimed
// the church had marked nobody. Found by the batch 3-7 audit, 2026-09-03: the batch 4 fix did not actually
// work until this line changed. An empty list plus "not known" is the honest starting state.
window.useStewardSafeguard = makeSub(S, 'subscribeSafeguard', () => ({ minors: [], approved: [], expiry: {}, minorsKnown: false, minorsDocSeen: false }));
window.useStewardGuardianRequests = makeSub(S, 'subscribeGuardianRequests', () => []);
window.useStewardGuardians = makeSub(S, 'subscribeGuardians', () => ({ links: {}, closed: {} }));
window.useStewardJoinPolicy = makeSub(S, 'subscribeJoinPolicy', () => false);
window.useStewardAdmitted = makeSub(S, 'subscribeAdmitted', () => []);
window.useStewardReseats = makeSub(S, 'subscribeReseats', () => []);   // [{old,new,at}] — members who came back on a new key
window.useStewardStats = makeSub(S, 'subscribeStats', () => ({ events: 0, announcements: 0 }));
window.useStewardActivity = makeSub(S, 'subscribeActivity', () => []);
// Manna — optional money-out / disbursement module
window.useMannaSettings = makeSub(MA, 'subscribeSettings', () => ({ enabled: (window.StewardManna && window.StewardManna.cachedEnabled) ? window.StewardManna.cachedEnabled() : false }));
window.useMannaFunds = makeSub(MA, 'subscribeFunds', () => []);
window.useMannaRequests = makeSub(MA, 'subscribeRequests', () => []);
window.useMannaVouches = makeSub(MA, 'subscribeVouches', () => []);
window.useMannaTestimony = makeSub(MA, 'subscribeTestimony', () => []);
window.useMannaRecords = makeSub(MA, 'subscribeRecords', () => []);
// Meals / Care — optional practical-care module
window.useMealsSettings = makeSub(ME, 'subscribeSettings', () => ({ enabled: (window.StewardMeals && window.StewardMeals.cachedEnabled) ? window.StewardMeals.cachedEnabled() : false }));
window.useMealsNeeds = makeSub(ME, 'subscribeNeeds', () => []);
window.useMealsSlots = makeSub(ME, 'subscribeSlots', () => []);
window.useMealsSkips = makeSub(ME, 'subscribeSkips', () => []);
window.useMealsAvail = makeSub(ME, 'subscribeCareAvail', () => []);   // members who tapped "I'm here to help" (sealed; opens once the name key lands)
})();

// ── hooks that don't fit the factory (custom callback / derived / polling / two-effect) ──
function useStewardNetworks() {
  const [networks, setNetworks] = useSt([]);
  const conn = useStewardConn();
  useStE(() => window.Steward.subscribeNetworks(setNetworks), [conn]);   // re-subscribe after a relay restart / reconnect
  return networks;
}
window.useStewardNetworks = useStewardNetworks;

// churches whose owner-signed roster lists OUR key — we can act as their steward (phase 2b).
//
// OPENED ONLY FOR AN UNLOCKED KEY, AND CLOSED WITH IT (2026-11-13, bug B). b8aae006 mounted this hook at the ROOT
// so the helper's pending screen gives way the instant a grant lands — but the root renders while the PIN screen
// is still up, so the subscription dialled the relay BEFORE unlock. Its broad read covers withheld documents, the
// relay challenged, a locked console cannot sign, and the login was marked failed. After unlock the heal tore that
// socket down and the console re-subscribed everything twice ~500 ms apart: >100 frames in one second, the relay
// rate-limited the name-key grow, and new joiners were never keyed. So:
//   - `enabled` OPENS AND CLOSES IT: the caller says whether the console is open. The root passes
//     has && !locked && !needsPin, so the read waits for unlock and a lock closes it. (IdentitySwitcher, the
//     other caller, mounts only inside the unlocked dashboard and keeps the default.)
//   - `me` is WHICH key it is open for (Steward.churchPub, followed on steward-key). The engine's subscription
//     captures churchPub when it opens, so a key change must close it and open a fresh one for the new key, or
//     it keeps discovering for the OLD key. Both are effect deps;
//   - the list returned is the one fetched for the CURRENT key only, never a previous key's.
function useStewardStewardedChurches(enabled = true) {
  const conn = useStewardConn();
  const ownKey = () => { try { return (window.Steward && window.Steward.churchPub) || ''; } catch (e) { return ''; } };
  const [me, setMe] = useSt(ownKey);
  useStE(() => {
    const f = () => setMe(ownKey());
    window.addEventListener('steward-key', f); f();
    return () => window.removeEventListener('steward-key', f);
  }, []);
  const on = !!enabled;
  const [got, setGot] = useSt({ me: '', list: [] });
  useStE(() => {
    if (!on || !window.Steward.subscribeStewardedChurches) return undefined;
    return window.Steward.subscribeStewardedChurches(list => { setGot({ me, list }); try { window.dispatchEvent(new CustomEvent('steward-networks')); } catch {} });
  }, [conn, on, me]);   // re-subscribe after a relay drop/restart; close on lock; reopen for a new key
  return (on && got.me === me) ? got.list : [];
}
window.useStewardStewardedChurches = useStewardStewardedChurches;

// people in this church's chat — seeded from the local roster cache so Members paints on first render
function useStewardMembers() {
  const idv = useStewardIdv();
  const conn = useStewardConn();
  const [members, setMembers] = useSt(() => { try { return JSON.parse(localStorage.getItem('trinityone.steward.members.' + ((window.Steward && window.Steward.churchPub) || '')) || '[]') || []; } catch { return []; } });
  // …AND WHEN THE CHURCH CHANGES WITHOUT A SWITCH EVENT (a key restore), like makeSub's `_who`. The key enrolment
  // uses this list only while it is stamped with the current church (Steward.listIsCurrent), so a stream that
  // never re-opened for the restored church would leave nobody enrolled until a reload.
  const _who = (window.Steward && (window.Steward.actingChurch || window.Steward.churchPub)) || '';
  useStE(() => window.Steward.subscribeMembers(setMembers), [idv, conn, _who]);   // re-subscribe after a relay drop/restart
  return members;
}
window.useStewardMembers = useStewardMembers;

// WHO MAY BE OFFERED IN A PICKER (sim A2 #7). `useStewardMembers` returns every member doc the relay has ever
// served — including people still waiting for approval and people who were blocked — and it MUST keep doing so:
// key recipients, counts, name lookups and the pending list itself all need the full list. But a list a steward
// CHOOSES FROM must not offer somebody they have not admitted (they could be put in a group, made a leader or a
// steward, linked as a child's parent, cleared to work with children, rostered, or named as a care recipient
// before anyone has said they belong). So this is the picker's view: not blocked, and — only when the church
// requires approval AND the admitted/blocked streams have actually arrived — admitted. Before they arrive nobody
// is assumed pending (on a hard reload those sets are briefly empty); the cost is that a slow link shows a
// waiting person for a moment, the same trade the member-count makes (useRealMemberCount in stew-dashboard.jsx,
// which states the same rule and is NOT changed here).
//   from — the list to filter (a picker's own prop or a narrower list); omitted = the whole member list
//   keep — pubkeys that stay visible whatever: the people ALREADY in the thing being edited (a group's
//          members, its leaders, the linked member), so a steward can still un-tick or see them
// CALLERS (rule 2): NewGroupModal, EditGroupMembersModal, GroupLeadersModal, DashStewardsPanel, GuardianLinkModal,
// ClearPersonModal (stew-dashboard.jsx); RosterModal (stew-schedule.jsx — reached from DashRota and from
// DashMealsPanel); RecipientPicker (stew-meals.jsx). Nothing else: the other useStewardMembers readers are not pickers.
function useStewardPickableMembers(from, keep) {
  const all = from || (window.useStewardMembers ? window.useStewardMembers() : []);
  const admittedList = window.useStewardAdmitted ? window.useStewardAdmitted() : [];
  const blockedList = window.useStewardBlocked ? window.useStewardBlocked() : [];
  const admitted = new Set(admittedList);
  const blocked = new Set(blockedList.map(p => String(p || '').toLowerCase()));
  const joinApproval = window.useStewardJoinPolicy ? window.useStewardJoinPolicy() : false;
  // AUTHENTICATED-SETTLE GATE (2026-11-10): see window.rosterReadyFrom — replaces the loose stewardStreamLoaded
  // flag that flipped true on a logged-out console's empty read (which hid every pickable member, or showed
  // still-pending people as pickable).
  const rosterLoaded = window.rosterReadyFrom ? window.rosterReadyFrom(admittedList, blockedList) : true;
  const keepSet = new Set(keep || []);
  return (all || []).filter(m => m && m.pubkey && (keepSet.has(m.pubkey)
    || (!blocked.has(String(m.pubkey).toLowerCase()) && !(joinApproval && rosterLoaded && !admitted.has(m.pubkey)))));
}
window.useStewardPickableMembers = useStewardPickableMembers;

// pubkey -> member, for name lookups (derived from the members list)
function useStewardDirectory() {
  const members = useStewardMembers();
  return React.useMemo(() => {
    const map = {};
    (members || []).forEach(m => { if (m && m.pubkey) map[m.pubkey] = m; });
    return map;
  }, [members]);
}
window.useStewardDirectory = useStewardDirectory;

// live relay status (re-probed every 10s) + the church's footprint count on the relay
function useStewardRelays() {
  const [status, setStatus] = useSt([]);
  useStE(() => {
    let alive = true;
    const probe = () => window.Steward.relayStatus().then(s => { if (alive) setStatus(s); }).catch(() => {});
    // same as the member app: don't dial sockets on a timer while the tab is hidden (see screens-chat.jsx)
    probe(); const t = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState === 'visible') probe(); }, 30000);
    window.addEventListener('steward-relays', probe);
    return () => { alive = false; clearInterval(t); window.removeEventListener('steward-relays', probe); };
  }, []);
  return status;
}
window.useStewardRelays = useStewardRelays;

// HOW FAR OUT THIS CONSOLE'S CLOCK IS, against the relays that store what it writes. Measure only — stage 1
// of reference/SCOPE-RELAY-CORRECTED-TIME-2026-09-26.md. Nothing here corrects a timestamp; the engine side
// (src/steward.src.js, above _blobBase) says the same at more length.
//
// Re-measured when a relay comes back, because that is when the answer can change and when the engine is
// already awake, and on a slow timer so a console left open overnight is not showing this morning's number.
// Five minutes, not thirty seconds: each measurement dials every candidate relay for a signed proof.
// CALLER (rule 2): DashRelaysCard in app/stew-dashboard.jsx. Nothing else reads it.
function useStewardClockSkew() {
  const [skew, setSkew] = useSt(null);
  useStE(() => {
    let alive = true;
    const read = () => { try { const s = window.Steward.relaySkew ? window.Steward.relaySkew() : null; if (alive && s) setSkew(s); } catch (e) {} };
    const measure = () => {
      try {
        const p = window.Steward.measureRelaySkew ? window.Steward.measureRelaySkew() : null;
        if (p && typeof p.then === 'function') p.then(read, read); else read();
      } catch (e) { read(); }
    };
    measure();
    const t = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState === 'visible') measure(); }, 300000);
    window.addEventListener('steward-relay-returned', measure);
    return () => { alive = false; clearInterval(t); window.removeEventListener('steward-relay-returned', measure); };
  }, []);
  return skew;
}
window.useStewardClockSkew = useStewardClockSkew;

// the active identity's own profile (name etc.) + npub — church, or a network when toggled
function useStewardChurch() {
  const idv = useStewardIdv();
  const conn = useStewardConn();
  const [p, setP] = useSt({});
  useStE(() => { setP({}); }, [idv]);   // clear on identity switch ONLY (not on a reconnect — avoids a blank church-name flash)
  useStE(() => { _connNoteOpen(); return window.Steward.subscribeProfile(setP); }, [idv, conn]);   // (re)subscribe on identity change OR relay drop/restart
  // any instance that receives the kind-0 broadcasts it, so every view stays in sync even if this
  // instance's own relay sub mounted before the church's relays were ready.
  useStE(() => { const f = (e) => { if (e.detail) setP(e.detail); }; window.addEventListener('steward-profile', f); return () => window.removeEventListener('steward-profile', f); }, [idv]);
  return { name: (p && p.name) || '', nip05: (p && p.nip05) || '', channel: (p && p.channel) || '', audioFeed: (p && p.audioFeed) || '', lud16: (p && p.lud16) || '', giving: !!(p && p.giving), picture: (p && p.picture) || '', banner: (p && p.banner) || '', bannerFade: (p && typeof p.bannerFade === 'number') ? p.bannerFade : undefined, accent: (p && p.accent) || '', mainColor: (p && typeof p.mainColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.mainColor)) ? p.mainColor : '', cardColor: (p && typeof p.cardColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.cardColor)) ? p.cardColor : '', titleColor: (p && p.titleColor) || '', features: (p && p.features) || {}, rules: (p && p.rules) || {}, short_name: (p && typeof p.short_name === 'string') ? p.short_name : '', npub: window.Steward.npub || '', isNetwork: window.Steward.isViewingNetwork ? window.Steward.isViewingNetwork() : false };
}
window.useStewardChurch = useStewardChurch;

// load the church key if this device already has one. A fresh install has NO key — it shows the
// welcome screen (Start a new church / Restore a church) instead of silently minting one, so the
// steward chooses. "Start a new church" (seedNewChurch) no longer seeds any groups: a church gets only the
// rooms its steward ticked in the wizard, and none at all if they skipped that step.
function initChurch() {
  const params = new URLSearchParams(location.search);
  // SECURITY-AUDIT-2026-07-06 H7: ?churchkey= is a DEV-ONLY test hook that overwrites the church key in
  // localStorage. Ungated, a crafted same-origin link ("tap to restore your church") could load an attacker
  // seed and — via the forced PIN step — overwrite the real encrypted key, permanently destroying an
  // un-backed-up church identity. Gate to localhost, and never overwrite an existing key (mirrors ?adopt).
  // NOT in a packaged app (Capacitor APK, Tauri program): its hostname is also "localhost" (tauri://localhost,
  // https://localhost), but it is a release build, not a dev box. Fails closed if the export is ever missing.
  const packaged = (typeof window.Steward.packagedOrigin !== 'function') || !!window.Steward.packagedOrigin();
  // NOR IN THE FINANCE APP (desktop plan §10): it is for helpers only, so it must never be a door a church key walks in
  // by — not even on a dev box, where finance.html is served from localhost exactly like the Steward console.
  const isDevHost = !packaged && !stewIsFinanceApp() && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const inject = params.get('churchkey');                 // test hook: load a known church key (dev only)
  if (inject && isDevHost && !window.Steward.hasKey) { window.Steward.init(inject); return; }
  const adopt = params.get('adopt');                      // QR/link handoff: adopt a church on launch
  // NOT IN THE FINANCE APP (T1Finance plan §3.6 / M1). A hand-over link carries a CHURCH key, and the finance app is
  // for helpers only — it must never be the door a church key walks in by. The param is still scrubbed below.
  // adoptChurch is ASYNC since 2026-11-20 (network-words refusal reads the relays first). This door is
  // HEADLESS — a refusal here lands on the normal landing as a message (sessionStorage for a pre-mount
  // resolution, the event for a late one); any other failure stays silent exactly as before.
  if (adopt && !stewIsFinanceApp() && !window.Steward.hasKey) {
    Promise.resolve().then(() => window.Steward.adoptChurch(adopt)).then(() => {
      try { localStorage.setItem('trinityone.steward.wizard.done', '1'); } catch {}
    }).catch((e) => {
      if (!(e && e.networkKey)) return;
      const msg = String((e && e.message) || '');
      try { sessionStorage.setItem('trinityone.steward.adoptrefused', msg); } catch (x) {}
      try { window.dispatchEvent(new CustomEvent('steward-adopt-refused', { detail: { message: msg } })); } catch (x) {}
    });
  }
  // Scrub the seed-bearing params from the URL immediately — a church seed must never persist in history,
  // bookmarks, Referer, or the service-worker cache (see sw.js SENSITIVE_QS). Mirrors app.jsx's member-seed scrub.
  if (params.has('churchkey') || params.has('adopt') || params.has('church')) {
    try { const u = new URL(location.href); ['churchkey', 'adopt', 'church'].forEach(k => u.searchParams.delete(k)); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash); } catch (e) {}
  }
  window.Steward.init();                                  // load the saved key if there is one (no auto-create)
  // NOT IN THE FINANCE APP (T1Finance audit F2). These two ACT with whatever key is loaded — selfRegister registers the
  // own key with the relay (/config), autoSyncIfRedundant publishes the church's relay list — and on the web
  // finance.html shares storage with steward.html, so that key can be a CHURCH key. The finance app only ever acts as
  // a helper; registering or re-syncing a church is the Steward console's job.
  const finApp = stewIsFinanceApp();
  if (!finApp && window.Steward.hasKey && window.Steward.selfRegister) window.Steward.selfRegister('').catch(() => {});
  // D2: once the console is up with a key, if the church already runs >=2 separate relay boxes, turn on cross-relay
  // sync automatically (deferred so it never competes with boot). Single-box churches are left alone + nudged.
  if (!finApp && window.Steward.hasKey && window.Steward.autoSyncIfRedundant) setTimeout(() => { try { window.Steward.autoSyncIfRedundant(); } catch {} }, 5000);
}

// "Start a new church": mint a fresh key, register it, and seed the sample chat groups once (real
// signed events members can read). Self-register proves key ownership to the pool relays (no token).
function seedNewChurch() {
  window.Steward.createKey();
  // NOT selfRegister('') — that call cannot succeed and never could. The relay refuses a NEW nameless
  // self-registration on purpose (gateway H4: a nameless row is unidentifiable in the operator's dashboard
  // for ever, which is how one box ended up with 37 bare npubs), and this call site is the one its comment
  // names. So the church stayed unregistered through its whole first minute, and every founding document
  // was refused with "not a member or not permitted for this group" until the wizard set a name and
  // stew-dashboard re-registered. Measured on a fresh church, one console: 10 refused writes (R5-5).
  // Registration now happens where the name exists; publishes wait for it (see publish() in steward.src.js).
  // Positive marker: THIS device just created THIS church, so the first-run wizard is definitely wanted.
  // The wizard used to infer "new church" from `church.name` still being empty 1.8s after mount — a guess that
  // is wrong on a slow relay, and since the wizard now publishes meetings, an established church that tripped
  // it gained permanently duplicated Sunday Service / Midweek events (they carry fresh ids, so they cannot
  // replace the real ones). Also clear `done`: creating a new church should run setup even on a device that
  // has been through it before. AUDIT 2026-07-25.
  try { localStorage.setItem('trinityone.steward.newchurch', '1'); localStorage.removeItem('trinityone.steward.wizard.done'); } catch (e) {}
  // NO GROUPS ARE IMPOSED ON A NEW CHURCH. This used to publish five starter rooms the moment the church
  // registered — announce, men, women, youth, prayer — silently, with no UI and no choice, taking their names
  // from window.SK, the design MOCK-UP object that also holds "Grace Chapel" and "Pastor John".
  //
  // The wizard SEPARATELY asks the steward to pick starter groups, and neither seeder knew about the other.
  // Round 9 measured the result on one church, 86 seconds apart on the relay: nine groups where three were
  // offered, with three exact duplicate pairs sharing a blurb — Announcements/Whole Church, Prayer Wall/Prayer,
  // Men's Life Group/Life Group. The seeder deliberately waits for registration (correctly — firing at key-mint
  // got all five refused), which is precisely why it lands WHILE the steward is still in the wizard, so the
  // picker cannot see what already exists.
  //
  // Members did not read the extra rooms as clutter. They read them as statements about themselves:
  //   Bea, 73: "I'm on the list for Youth and for Men's Life Group. I am a 73-year-old woman."
  //   Samuel:  "I'm a man and Women's Bible Study is listed under Your groups and I can read it."
  // Neither was in any group — open rooms carry no members field — but nothing on screen distinguishes an open
  // room from one you were put in.
  //
  // A church that skips the groups step now gets none, which the Groups page already handles properly:
  // "No groups yet — create your church's first chat room (or a team on the Rota page)."
  // The steward's choices are the only source of groups. Removed 2026-08-21 on the owner's decision.
}

// first-run choice for a fresh install: start a new church, or restore one (scan a handoff QR / paste
// the phrase). Once a key exists the StewardRoot swaps to the console (steward-key event re-renders).
function StewardWelcome() {
  const [mode, setMode] = useSt('choose');   // choose | restore | scanning | steward
  const [phrase, setPhrase] = useSt('');
  const [err, setErr] = useSt('');
  const [code, setCode] = useSt('');         // this device's "become a steward" code (steward path)
  const [npub, setNpub] = useSt('');
  const [showQR, setShowQR] = useSt(false);
  const [copied, setCopied] = useSt(false);
  // The helper (delegate) path mirrors a member joining: scan/enter the church's invite -> a request is sent ->
  // wait to be approved. `invite` is the pasted invite, `reqSent` the calm waiting state, `showCode` the
  // de-emphasised fallback that still lets a camera-less pair go the other way (give the owner your code).
  const [invite, setInvite] = useSt('');
  const [scanInvite, setScanInvite] = useSt(false);
  const [reqMsg, setReqMsg] = useSt('');
  const [reqSent, setReqSent] = useSt(false);
  const [showCode, setShowCode] = useSt(false);
  // THE NAME THE OWNER WILL SEE on this request — typed by the person, prefilled from their own steward name if this
  // console has one (a brand-new helper has none). requestSteward seals it to the church and refuses an empty one.
  const [myName, setMyName] = useSt(() => (window.Steward && window.Steward.ownStewardName && window.Steward.ownStewardName()) || '');
  // TWO STEPS (owner 2026-11-12): the invite first — scanned or pasted, never blocked for want of a name — then, only
  // for an invite that checks out, "Your name" and Send. `nameFor` is the checked invite waiting on step 2.
  const [nameFor, setNameFor] = useSt('');
  const onInvite = (payload) => {
    setScanInvite(false);
    const chk = window.Steward.checkStewardInvite(payload);
    if (!chk || !chk.ok) { setReqMsg((chk && chk.error) || 'That doesn’t look like a church invite.'); return; }
    setReqMsg(''); setNameFor(String(payload));
  };
  const sendRequest = () => {
    setReqMsg('');
    Promise.resolve(window.Steward.requestSteward(nameFor, myName)).then(r => {
      if (r && r.ok) { setNameFor(''); setReqSent(true); setReqMsg(''); }
      else setReqMsg((r && r.error) || 'Couldn’t send the request — check your connection and try again.');
    });
  };
  const adopt = (payload) => {
    setErr('');
    // adoptChurch is ASYNC since 2026-11-20 (network-words refusal) — a sync try around it catches nothing.
    Promise.resolve().then(() => window.Steward.adoptChurch(payload)).then(() => {
      // a restored church already exists (name, groups) — don't run the new-church setup wizard
      try { localStorage.setItem('trinityone.steward.wizard.done', '1'); } catch {}
      if (!stewIsFinanceApp() && window.Steward.selfRegister) window.Steward.selfRegister('').catch(() => {});
    }).catch((e) => { setMode('restore'); setErr((e && e.message) || 'That code or phrase isn’t valid.'); });
  };
  // A HEADLESS ?adopt= refusal (network words in a link) has no screen of its own: it lands here on the
  // normal landing. One-shot sessionStorage covers a refusal that resolved before this mounted; the event
  // covers one that resolves after. Sim 2026-11-20 D2.
  React.useEffect(() => {
    let m = ''; try { m = sessionStorage.getItem('trinityone.steward.adoptrefused') || ''; if (m) sessionStorage.removeItem('trinityone.steward.adoptrefused'); } catch (e) {}
    if (m) { setMode('restore'); setErr(m); }
    const h = (e) => { const t = (e && e.detail && e.detail.message) || ''; if (t) { setMode('restore'); setErr(t); } };
    window.addEventListener('steward-adopt-refused', h);
    return () => window.removeEventListener('steward-adopt-refused', h);
  }, []);
  // "Help run a church": mint an identity quietly (no church registration) and show its steward code, so a
  // newcomer can become a steward without first creating their own church. They give the code to the owner.
  const becomeSteward = () => {
    const r = window.Steward.createKeyQuiet ? window.Steward.createKeyQuiet() : null;
    if (!r) return;
    try { localStorage.setItem('trinityone.steward.wizard.done', '1'); } catch {}
    setCode(r.code); setNpub(r.npub); setMode('steward');
  };
  const [pinVal, setPinVal] = useSt('');
  const [pinBusy, setPinBusy] = useSt(false);
  const [pinVis, setPinVis] = useSt(false);
  // a steward key can act for a church → encrypt it at rest behind a PIN before entering the console.
  const finishWithPin = async () => {
    if (pinVal.length < 8) { setErr('Use at least 8 characters. Best is one generated by a password manager; a passphrase of four random words works well too.'); return; }   // AUDIT-2026-07-30: raised 6→8 (six digits is ~10^6 — roughly half a minute on one GPU from a copied blob, even at PBKDF2-600k)
    setPinBusy(true);
    try { await window.Steward.setPin(pinVal); } catch (e) {}
    setPinBusy(false);
    window.Steward.enterConsole();
  };
  const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());   // camera scan is app-only; the webapp uses the paste/code paths
  // THE FINANCE APP'S WELCOME (T1Finance plan §3.5 + M3). Two doors and no others: "Help with a church's books" — the
  // SAME invite → name → request path as "Help run a church" below — and "Restore my helper words", the same 12-word
  // restore (adopt) this screen already has. No "Start a new church", no hand-over QR: the finance app is for helpers.
  // A restored key that turns out to be a CHURCH key is NOT harmless — it is that church's key on this device — but
  // the finance app does not act with it: FinanceShell opens the books only for a delegated identity
  // (Steward.isDelegated()) and shows "not linked to a church yet" otherwise; this restore, initChurch and the waiting
  // screen do not self-register it or re-sync its relays in this app (audit F2); and the finance Settings sheet can
  // neither remove the key nor take its PIN off (audit F1). It still sits on the device, behind its PIN, as it would in
  // the Steward console.
  const fin = stewIsFinanceApp();
  const view = (fin && mode === 'scanning') ? 'restore' : mode;   // the hand-over scanner is never a finance door
  const card = { width: 'min(440px, 92vw)', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 22, boxShadow: 'var(--shadow-lg)', padding: 28 };
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'radial-gradient(120% 80% at 50% -10%, var(--gold-tint, #f6edda), var(--paper))' }}>
      <div style={card}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, marginBottom: 18, textAlign: 'center' }}>
          <Halo size={40} color="var(--ink)" spark="var(--clay)" />
          <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 22, letterSpacing: '-.3px', margin: 0 }}>{fin ? 'TrinityOne Finance' : 'Steward console'}</h1>
          <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>{fin
            ? (view === 'choose' ? 'Keep a church’s books. The church’s owner invites you and approves you.' : (view === 'steward' || view === 'steward-pin') ? 'Helping with a church’s books.' : 'Restore your helper sign-in from its 12 words.')
            : (view === 'choose' ? 'Set up a new church, take over an existing one, or help run one.' : (view === 'steward' || view === 'steward-pin') ? 'Helping run an existing church.' : 'Restore a church from another steward.')}</div>
        </div>

        {view === 'choose' && fin ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            <button onClick={becomeSteward} className="sk-btn sk-btn--clay" style={{ padding: '14px 16px', fontSize: 15, justifyContent: 'center' }}><Icon name="shield" size={17} color="var(--on-clay)" /> Help with a church’s books</button>
            <button onClick={() => { setErr(''); setMode('restore'); }} className="sk-btn sk-btn--ghost" style={{ padding: '14px 16px', fontSize: 15, justifyContent: 'center' }}><Icon name="refresh" size={17} color="currentColor" /> Restore my helper words</button>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', textAlign: 'center', marginTop: 4, lineHeight: 1.5 }}>Enter the invite the church’s owner gives you, and they approve you. No key is shared.</div>
          </div>
        ) : view === 'choose' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            <button onClick={seedNewChurch} className="sk-btn sk-btn--clay" style={{ padding: '14px 16px', fontSize: 15, justifyContent: 'center' }}><Icon name="plus" size={17} color="var(--on-clay)" /> Start a new church</button>
            {/* First-class, not buried under "Restore a church". "How do I add the church from my workstation
                to the phone?" was asked by the person who built it — the handoff QR and this scanner both
                existed, and nothing named the thing anyone actually wants to do. Native only, because it
                needs a camera. AUDIT-2026-07-28. */}
            {isNative ? <button onClick={() => { setErr(''); setMode('scanning'); }} className="sk-btn sk-btn--ghost" style={{ padding: '14px 16px', fontSize: 15, justifyContent: 'center' }}><Icon name="qr" size={17} color="currentColor" /> My church is on another device</button> : null}
            <button onClick={() => { setErr(''); setMode('restore'); }} className="sk-btn sk-btn--ghost" style={{ padding: '14px 16px', fontSize: 15, justifyContent: 'center' }}><Icon name="refresh" size={17} color="currentColor" /> Restore a church</button>
            <button onClick={becomeSteward} className="sk-btn sk-btn--ghost" style={{ padding: '14px 16px', fontSize: 15, justifyContent: 'center' }}><Icon name="shield" size={17} color="currentColor" /> Help run a church</button>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', textAlign: 'center', marginTop: 4, lineHeight: 1.5 }}>“Help run a church” — scan or enter the invite the church’s owner shows you, and they approve you. No key is shared.</div>
          </div>
        ) : view === 'steward' ? (
          scanInvite ? (
            <div>
              <StewQRScanner onResult={onInvite} onCancel={() => setScanInvite(false)} />
              <button onClick={() => setScanInvite(false)} className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13, marginTop: 12, width: '100%', justifyContent: 'center' }}>Enter the invite instead</button>
            </div>
          ) : nameFor && !reqSent ? (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 7 }}>YOUR NAME</div>
              <input value={myName} onChange={e => { setMyName(e.target.value); setReqMsg(''); }} onKeyDown={e => { if (e.key === 'Enter') sendRequest(); }} aria-label="Your name" maxLength={60} autoComplete="name" autoFocus placeholder="Your name" style={{ width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 11, background: 'var(--surface-2)', padding: '11px 13px', fontSize: 14, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none' }} />
              {reqMsg ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 8, lineHeight: 1.45 }}>{reqMsg}</div> : null}
              <button onClick={sendRequest} className="sk-btn sk-btn--clay" style={{ padding: '12px 16px', fontSize: 14.5, width: '100%', justifyContent: 'center', marginTop: 12 }}>Send</button>
              <button onClick={() => { setNameFor(''); setReqMsg(''); }} className="sk-btn sk-btn--ghost" style={{ padding: '10px 16px', fontSize: 13, width: '100%', justifyContent: 'center', marginTop: 8 }}>Back</button>
            </div>
          ) : reqSent ? (
            <div>
              {/* CALM WAITING STATE. Stage 1 already auto-lands this console in the church the moment the owner
                  approves (see subscribeStewardedChurches); nothing here yanks them mid-session. */}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center', padding: '8px 4px 2px' }}>
                <div style={{ width: 54, height: 54, borderRadius: 16, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={26} color="currentColor" /></div>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 18 }}>Request sent</div>
                <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>Waiting for the church to approve you — it’ll appear here, and the church will show up in your switcher (top-left). You can set a PIN and carry on while you wait.</div>
              </div>
              <button onClick={() => { setErr(''); setMode('steward-pin'); }} className="sk-btn sk-btn--clay" style={{ padding: '12px 16px', fontSize: 14.5, width: '100%', justifyContent: 'center', marginTop: 16 }}>Set a PIN & continue <Icon name="chevR" size={15} color="var(--on-clay)" /></button>
              <button onClick={() => { try { location.reload(); } catch (e) {} }} className="sk-btn sk-btn--ghost" style={{ padding: '10px 16px', fontSize: 13, width: '100%', justifyContent: 'center', marginTop: 8 }}>Start over</button>
            </div>
          ) : (
            <div>
              {/* THE PATH, mirroring a member entering a joining code: scan or paste the church's invite, and the
                  owner approves you. The reciprocal "give the owner your code" is kept only as a quiet fallback. */}
              <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.55, marginBottom: 12 }}>Scan or enter the <b>invite</b> the church’s owner shows you. They’ll approve you, and that church then appears here in your switcher. This shares only your public ID — never a key.</div>
              {isNative ? <button onClick={() => { setReqMsg(''); setScanInvite(true); }} className="sk-btn sk-btn--clay" style={{ padding: '13px 16px', fontSize: 14.5, width: '100%', justifyContent: 'center', marginBottom: 12 }}><Icon name="qr" size={16} color="var(--on-clay)" /> Scan the church’s invite</button> : null}
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 7 }}>{isNative ? 'OR PASTE THE INVITE' : 'PASTE THE INVITE THE OWNER SENT YOU'}</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input value={invite} onChange={e => { setInvite(e.target.value); setReqMsg(''); }} onKeyDown={e => { if (e.key === 'Enter' && invite.trim()) onInvite(invite); }} aria-label="Church invite code" spellCheck={false} autoCapitalize="none" placeholder="Paste the church invite…" style={{ flex: 1, minWidth: 0, boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 11, background: 'var(--surface-2)', padding: '11px 13px', fontSize: 13.5, fontFamily: 'var(--mono)', color: 'var(--ink)', outline: 'none' }} />
                <button onClick={() => onInvite(invite)} disabled={!invite.trim()} className="sk-btn sk-btn--clay" style={{ padding: '10px 14px', fontSize: 13.5, opacity: invite.trim() ? 1 : 0.5, flexShrink: 0 }}>Next</button>
              </div>
              {reqMsg ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 8, lineHeight: 1.45 }}>{reqMsg}</div> : null}
              {/* de-emphasised reciprocal path, for a pair with no camera at the owner's end */}
              <button onClick={() => setShowCode(v => !v)} className="sk-btn sk-btn--ghost" style={{ padding: '8px 12px', fontSize: 12, width: '100%', justifyContent: 'center', marginTop: 14 }}>{showCode ? 'Hide my code' : 'No invite? Give the owner your code instead'}</button>
              {showCode ? <div style={{ marginTop: 10 }}>
                <div style={{ padding: '12px 14px', borderRadius: 12, background: 'color-mix(in oklab, var(--gold) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 26%, var(--line))', marginBottom: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--ink-3)' }}>Your steward name</div>
                  <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20, color: 'var(--ink)' }}>{(window.Steward.stewardName && window.Steward.stewardName(npub)) || '—'}</div>
                </div>
                <SkKey value={npub || '—'} label="your steward code" />
                <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <button onClick={() => { copyText(code); setCopied(true); setTimeout(() => setCopied(false), 1400); }} className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13 }}><Icon name={copied ? 'check' : 'receipt'} size={14} color="currentColor" /> {copied ? 'Copied' : 'Copy code'}</button>
                  <button onClick={() => setShowQR(s => !s)} className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13 }}><Icon name="qr" size={14} color="currentColor" /> {showQR ? 'Hide QR' : 'Show QR'}</button>
                </div>
                {showQR && window.Steward.qrSVG ? <div role="img" aria-label="Your steward code QR" style={{ width: 184, height: 184, margin: '12px auto 0', background: '#fff', borderRadius: 12, padding: 8, boxSizing: 'border-box' }} dangerouslySetInnerHTML={{ __html: window.Steward.qrSVG(code) }} /> : null}
              </div> : null}
              <button onClick={() => { setErr(''); setMode('steward-pin'); }} className="sk-btn sk-btn--ghost" style={{ padding: '11px 16px', fontSize: 13.5, width: '100%', justifyContent: 'center', marginTop: 14 }}>Set a PIN & continue <Icon name="chevR" size={15} color="currentColor" /></button>
              {fin ? null : <div style={{ fontSize: 11.5, color: 'var(--ink-3)', textAlign: 'center', marginTop: 8, lineHeight: 1.5 }}>You can find the invite box again anytime under Settings → Helpers → Help run a church.</div>}
            </div>
          )
        ) : view === 'steward-pin' ? (
          <div>
            <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.55, marginBottom: 14 }}>Set a PIN to protect this device. Your steward key can act for a church, so it’s <b>encrypted on this device</b> and this unlocks it — a lost or shared phone can’t act as a church without it. Use at least 8 characters: a generated password from a password manager is best, or four random words you can picture together.</div>
            <div style={{ position: 'relative' }}>
              <input type={pinVis ? 'text' : 'password'} aria-label="Choose a console PIN or passphrase" value={pinVal} onChange={e => { setPinVal(e.target.value); setErr(''); }} autoFocus placeholder="At least 8 — a generated password is best" autoComplete="new-password" onKeyDown={e => { if (e.key === 'Enter' && pinVal.length >= 8 && !pinBusy) finishWithPin(); }} style={{ width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface-2)', padding: '12px 44px 12px 14px', fontSize: 15, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none', letterSpacing: pinVis ? 'normal' : '2px' }} />
              <button type="button" aria-label={pinVis ? 'Hide PIN' : 'Show PIN'} onClick={() => setPinVis(v => !v)} style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', padding: 8, color: 'var(--ink-3)' }}><Icon name={pinVis ? 'eyeOff' : 'eye'} size={18} /></button>
            </div>
            {err ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 7 }}>{err}</div> : null}
            <button onClick={finishWithPin} disabled={pinVal.length < 8 || pinBusy} className="sk-btn sk-btn--clay" style={{ padding: '12px 16px', fontSize: 14.5, width: '100%', justifyContent: 'center', marginTop: 14, opacity: (pinVal.length >= 8 && !pinBusy) ? 1 : 0.5 }}><Icon name="lock" size={16} color="var(--on-clay)" /> {pinBusy ? 'Setting…' : 'Set PIN & enter'}</button>
            <button onClick={() => { setErr(''); setMode('steward'); }} className="sk-btn sk-btn--ghost" style={{ padding: '10px 16px', fontSize: 13.5, width: '100%', justifyContent: 'center', marginTop: 8 }}><Icon name="chevL" size={15} color="currentColor" /> Back</button>
            {/* SECURITY-AUDIT-2026-06-25 Critical-2: Skip is gone — PIN is mandatory.
                A back-button bypass is caught: needsPin is module state and still true on the next render.
                A REFRESH is NOT, and the old comment here claimed otherwise. A reload rebuilds the module,
                needsPin resets to false, and an unpersisted seed goes with it — which is exactly the key
                loss found on a phone on 2026-08-04. Do not rely on this screen surviving a reload; the
                protection is that nothing on the restore paths reloads, plus lock()'s needsPin guard. */}
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', textAlign: 'center', marginTop: 8, lineHeight: 1.5 }}>You can change this later under Settings → Master key → Church key → Console lock.</div>
          </div>
        ) : view === 'scanning' ? (
          <div>
            <StewQRScanner onResult={adopt} onCancel={() => setMode('restore')} />
            <button onClick={() => setMode('restore')} className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13, marginTop: 12, width: '100%', justifyContent: 'center' }}>Enter the phrase instead</button>
          </div>
        ) : (
          <div>
            {isNative && !fin ? <button onClick={() => { setErr(''); setMode('scanning'); }} className="sk-btn sk-btn--clay" style={{ padding: '13px 16px', fontSize: 14.5, width: '100%', justifyContent: 'center', marginBottom: 14 }}><Icon name="qr" size={16} color="var(--on-clay)" /> Scan the handoff QR</button> : null}
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 7 }}>{fin ? 'YOUR 12 HELPER WORDS' : isNative ? 'OR PASTE THE 12-WORD PHRASE' : 'PASTE THE 12-WORD PHRASE'}</div>
            <textarea value={phrase} onChange={e => setPhrase(e.target.value)} rows={3} aria-label={fin ? 'Your 12 helper words' : "Your church's 12-word recovery phrase"} placeholder="word one  word two  word three …" style={{ width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface-2)', padding: '11px 13px', fontSize: 13.5, fontFamily: 'var(--mono)', color: 'var(--ink)', outline: 'none', resize: 'vertical', lineHeight: 1.6 }} />
            {err ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 6 }}>{err}</div> : null}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button onClick={() => adopt(phrase)} disabled={!phrase.trim()} className="sk-btn sk-btn--clay" style={{ padding: '10px 14px', fontSize: 14, opacity: phrase.trim() ? 1 : 0.5 }}><Icon name="refresh" size={15} color="var(--on-clay)" /> {fin ? 'Restore' : 'Restore church'}</button>
              <button onClick={() => { setErr(''); setMode('choose'); }} className="sk-btn sk-btn--ghost" style={{ padding: '10px 14px', fontSize: 14 }}>Back</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
window.StewardWelcome = StewardWelcome;

// THE PERSISTENT "WAITING FOR APPROVAL" SCREEN for a helper (delegate). StewardWelcome's reqSent card is only the
// moment right after sending; once this console holds a key it goes to the dashboard, so a helper who had sent a
// request and not yet been approved used to land on an empty console with no sign they were waiting. StewardRoot
// shows THIS instead whenever Steward.pendingStewardRequest() reports an outstanding request with no granted church
// (see src/steward.src.js — it reads the SAME pending-church key the grant clears, so it can never fake approval).
function StewardAwaitingApproval({ church }) {
  const name = (church && church.name) || '';
  const cp = (church && church.church) || '';
  const [withdrawing, setWithdrawing] = React.useState(false);
  const [withdrawErr, setWithdrawErr] = React.useState('');
  // Retract the helper's OWN STEWARDREQ via the engine, which publishes the SAME tombstone the on-grant path does
  // and clears PENDING_CHURCH_KEY ONLY on a truthy publish (see src/steward.src.js withdrawStewardRequest). We exit
  // the waiting screen (reload -> pendingStewardRequest() now null -> entry screen) ONLY when the retract actually
  // landed; a failed publish keeps the request and shows the error, so nothing ever reports a false "withdrawn".
  const withdraw = () => {
    setWithdrawErr(''); setWithdrawing(true);
    return Promise.resolve(window.Steward.withdrawStewardRequest && window.Steward.withdrawStewardRequest(cp))
      .then((r) => {
        if (r && r.ok) { try { location.reload(); } catch (e) {} return; }
        setWithdrawing(false);
        setWithdrawErr((r && r.error) || 'Could not withdraw your request. Please try again.');
      })
      .catch(() => { setWithdrawing(false); setWithdrawErr('Could not withdraw your request. Please try again.'); });
  };
  const card = { width: 'min(440px, 92vw)', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 22, boxShadow: 'var(--shadow-lg)', padding: 28 };
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'radial-gradient(120% 80% at 50% -10%, var(--gold-tint, #f6edda), var(--paper))' }}>
      <div style={card}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center' }}>
          <div style={{ width: 54, height: 54, borderRadius: 16, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={26} color="currentColor" /></div>
          <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20, margin: 0, letterSpacing: '-.3px' }}>{'Waiting for ' + (name || 'the church') + ' to approve you'}</h1>
          <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>{stewIsFinanceApp()
            ? 'Your request to help has been sent. The moment the church’s owner approves you, its books open here. You can close the app and come back; nothing is lost.'
            : 'Your request to help has been sent. The moment the church’s owner approves you, this console opens on that church — it’ll also appear in your switcher (top-left). You can close the app and come back; nothing is lost.'}</div>
        </div>
        <button onClick={() => { try { if (!stewIsFinanceApp() && window.Steward.selfRegister) window.Steward.selfRegister(''); } catch (e) {} try { location.reload(); } catch (e) {} }} className="sk-btn sk-btn--ghost" style={{ padding: '10px 16px', fontSize: 13, width: '100%', justifyContent: 'center', marginTop: 16 }}><Icon name="refresh" size={15} color="currentColor" /> Check again</button>
        <button onClick={withdraw} disabled={withdrawing} className="sk-btn sk-btn--ghost" style={{ padding: '10px 16px', fontSize: 13, width: '100%', justifyContent: 'center', marginTop: 10, color: 'var(--danger, #b4232a)' }}><Icon name="x" size={15} color="currentColor" /> {withdrawing ? 'Withdrawing…' : 'Withdraw request'}</button>
        {withdrawErr ? <div style={{ fontSize: 12.5, color: 'var(--danger, #b4232a)', textAlign: 'center', marginTop: 10, lineHeight: 1.5 }}>{withdrawErr}</div> : null}
      </div>
    </div>
  );
}
window.StewardAwaitingApproval = StewardAwaitingApproval;

// A HELPER THE CHURCH HAS REMOVED, AND WHO HAS NOTHING ELSE TO RUN (owner device test 2026-11-13: "the church resets to
// 'your church' — it should tell the user they were removed and lead them back to the start a church screen").
// StewardRoot shows this in place of the empty console only when Steward.removedNotices() holds a removal — written by
// the engine after a SIGNED removal was read, never from a slow or failed read (subscribeStewardedChurches, noteGone) —
// AND Steward.removedLeavesNothing() says this console's own key is blank (never named or registered here) with no other
// church, no LATEST request still waiting (PENDING — that console gets the banner over its waiting screen) and no network
// key behind it. Continue clears the notice, and discards that key only when Steward.removedDiscardsKey() agrees (re-checked
// by acknowledgeRemoval): this device minted it as a bare helper key AND no older request to any church is on its books.
// With no key StewardRoot shows the start screen; any other key is kept. A console with anything else left gets the
// dismissible banner, whose Dismiss never deletes.
function removedNames(notes) {
  const names = (notes || []).map(n => (n && n.name) || '').filter(Boolean);
  return names.length ? names.join(' and ') : '';
}
function StewardRemoved({ notes }) {
  const name = removedNames(notes);
  // Continue discards the key ONLY when this device minted it as a bare helper key (audit of 496b8b21, MEDIUM 1). Any other
  // key — one from before that mark existed, or a real church that has not loaded here yet — is kept, and the words say so.
  const discards = !!(window.Steward.removedDiscardsKey && window.Steward.removedDiscardsKey());
  const [busy, setBusy] = useSt(false);
  // THE FINANCE APP'S OWN WORDS (audit F5). Its removal notice says what is true there: the books leave this device
  // (_finBookDrop / _finBookClear in the engine), and what was already copied off it cannot be called back.
  const fin = stewIsFinanceApp();
  const go = () => {
    setBusy(true);
    Promise.resolve(window.Steward.acknowledgeRemoval && window.Steward.acknowledgeRemoval()).catch(() => {}).then(() => setBusy(false));
  };
  const card = { width: 'min(440px, 92vw)', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 22, boxShadow: 'var(--shadow-lg)', padding: 28 };
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'radial-gradient(120% 80% at 50% -10%, var(--gold-tint, #f6edda), var(--paper))' }}>
      <div style={card} role="alertdialog" aria-labelledby="stew-removed-title">
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, textAlign: 'center' }}>
          <div style={{ width: 54, height: 54, borderRadius: 16, background: 'color-mix(in oklab, var(--clay) 14%, var(--surface))', color: 'var(--clay-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="shield" size={26} color="currentColor" /></div>
          <h1 id="stew-removed-title" style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20, margin: 0, letterSpacing: '-.3px' }}>{name ? 'You’ve been removed from ' + name : 'You’ve been removed as a helper'}</h1>
          <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>{fin
            ? (name ? 'The owner of ' + name : 'The church’s owner') + ' has removed you as a helper, so this app can no longer open that church’s books. Its books have been taken off this device — but anything already copied off it can’t be taken back. What you recorded while helping stays with the church.'
            : (name ? 'The owner of ' + name : 'The church’s owner') + ' has removed you as a helper, so this console can no longer open that church. What you did while helping stays with the church.'}</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.55 }}>{fin
            ? (discards
              ? 'Continuing clears this helper sign-in from this device and goes back to the start. If the church wants you back, ask again with Help with a church’s books.'
              : 'Continuing keeps this app’s sign-in on this device.')
            : (discards
              ? 'This console has no church of its own, so it goes back to the start, where you can start a church or ask to help run one. Continuing clears this helper sign-in from this device; if the church wants you back, ask again with Help run a church.'
              : 'Continuing keeps this console’s sign-in on this device, so nothing stored here is lost.')}</div>
        </div>
        <button onClick={go} disabled={busy} className="sk-btn sk-btn--clay" style={{ padding: '12px 16px', fontSize: 14.5, width: '100%', justifyContent: 'center', marginTop: 18, opacity: busy ? .6 : 1 }}>{busy ? 'One moment…' : 'Continue'}</button>
      </div>
    </div>
  );
}
window.StewardRemoved = StewardRemoved;

const SURFACES = [
  { key: 'console',   label: 'Console',     ic: 'sliders' },
  { key: 'relay',     label: 'Suite',       ic: 'globe' },
  { key: 'extension', label: 'Extension',   ic: 'lock' },
  { key: 'phone',     label: 'Phone mode',  ic: 'today' },
  { key: 'custody',   label: 'Key custody', ic: 'shield' },
];

// fixed-size desktop frame for the surfaces that fill their container
function Frame({ w, h, children }) {
  return (
    <div style={{ width: w, height: h, maxWidth: '100%', maxHeight: '100%', borderRadius: 18, overflow: 'hidden',
      background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)' }}>{children}</div>
  );
}

function SegBtn({ on, onClick, children, icon }) {
  return (
    <button onClick={onClick} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, border: 'none', cursor: 'pointer',
      padding: '8px 13px', borderRadius: 9, fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13,
      background: on ? 'var(--surface)' : 'transparent', color: on ? 'var(--clay)' : 'var(--ink-2)',
      boxShadow: on ? 'var(--shadow-sm)' : 'none', transition: 'all .15s' }}>
      {icon ? <Icon name={icon} size={15} color={on ? 'var(--clay)' : 'var(--ink-3)'} /> : null}{children}
    </button>
  );
}

// SECURITY-AUDIT-2026-06-25 Critical-2: Forced PIN-setup modal. Shown the moment a fresh church key
// is created (no PIN yet → plaintext only in memory) OR an existing plaintext seed is found in
// localStorage on init (legacy install, needs migration). PIN is now MANDATORY — no Skip. The
// modal blocks every other surface until the steward sets one, which atomically replaces any
// plaintext seed in KEY_LS with the AES-GCM/PBKDF2-encrypted form in ENC_LS.
// THIS IS THE UNIVERSAL GATE, and it stays. The setup wizard asks for a PIN too, and the obvious tidy-up is
// to delete this weaker duplicate — but the wizard only runs for a brand-new, not-yet-named church that has
// never dismissed it. A console restored from 12 words, a steward adopted onto an existing church, a network
// console, or anyone who dismissed the wizard once, all reach the dashboard without it. Removing this would
// open those consoles with the church key UNENCRYPTED and nothing would ever ask.
// So it was brought up to the wizard's standard instead: a confirm field, the same length floor, and the same
// refusal of bare digits. The wizard's own step now steps aside when a PIN already exists, so a new church is
// still only asked once. AUDIT-2026-07-28.
function StewardForcedPin() {
  const [pin, setPin] = useSt('');
  const [pin2, setPin2] = useSt('');
  const [busy, setBusy] = useSt(false);
  const [err, setErr] = useSt('');
  const [pinVis, setPinVis] = useSt(false);
  // WHICH ROUTE BROUGHT US HERE decides what the footer may promise. On "Start a new church" this gate fires
  // before the wizard has shown the recovery words, so "recover the church via your 12-word phrase" pointed at
  // something the steward had not seen (console audit 2026-09-19 §A5). The create path sets this flag one line
  // by seedNewChurch() above; every other route — restore, adopt, an old install —
  // arrives with the phrase already in the steward's hands.
  let newChurch = false;
  try { newChurch = localStorage.getItem('trinityone.steward.newchurch') === '1'; } catch (e) {}
  // THE WAY BACK (owner, 2026-09-22: "We still need a back or cancel button at this stage"). "Inescapable"
  // below was written against RELOAD, which destroys a memory-only seed; a Back that discards or keeps ON
  // PURPOSE is a different thing. Three routes reach this screen and they are told apart by what is on disk:
  //   • a legacy plaintext seed in `trinityone.steward.church-key` (init() found it and is forcing the
  //     migration) — NO Back. That seed IS the church; leaving here would leave it unencrypted;
  //   • an encrypted key already on the device (hasPinLock) — a restore/adopt over an existing church. Back =
  //     "Keep my current church": the restored seed is dropped, the previous ciphertext was never touched
  //     (cd67c7a), so the console locks and the old PIN opens the old church;
  //   • nothing on disk — a new church, or a restore on a fresh device. Back = "Go back — nothing has been
  //     created yet": the seed is dropped and the setup choices come back.
  // The engine half is Steward.discardUnsavedKey(), which refuses the legacy case again on its own.
  let legacy = false, previous = false;
  try { legacy = !!localStorage.getItem('trinityone.steward.church-key'); } catch (e) {}
  try { previous = !!(window.Steward.hasPinLock && window.Steward.hasPinLock()); } catch (e) {}
  const back = legacy ? null : previous ? 'keep' : 'fresh';
  const goBack = () => {
    if (busy || !back) return;
    let ok = false;
    try { ok = !!(window.Steward.discardUnsavedKey && window.Steward.discardUnsavedKey()); } catch (e) {}
    if (!ok) { setErr('Couldn’t go back from here — set a PIN to continue.'); return; }
    // `newchurch` is the create path's marker for the first-run wizard; the church it marked no longer exists.
    if (back === 'fresh') { try { localStorage.removeItem('trinityone.steward.newchurch'); } catch (e) {} }
    // the discard fired steward-key with hasKey false: StewardRoot re-renders into the setup choices, or the
    // unlock screen when a previous church is on the device.
  };
  const submit = async () => {
    if (busy) return;
    // Same rule as the wizard: six minimum, digits fine. See the note there — the stricter version locked
    // people out because the unlock keyboard did not follow it. AUDIT-2026-07-28.
    if ((pin || '').length < 8) { setErr('Use at least 8 characters — a generated password, or a passphrase of four random words.'); return; }
    if (pin !== pin2) { setErr('The two entries don’t match.'); return; }
    setBusy(true); setErr('');
    // AUDIT-2026-07-28 F19. This await had no try/catch, and `busy` disables the only button on the screen.
    // setPin does real work that can throw — crypto.subtle.encrypt, key derivation, and a localStorage write
    // that fails on a full quota — and this gate was deliberately inescapable: no cancel, no back, the console
    // renders nothing else until a PIN exists. So ONE rejection left the steward staring at a permanently
    // disabled "Setting…" button with no way forward and no way out, and nothing said why. Reset the button
    // on every path, and say what actually happened. (Since 2026-09-22 there IS a Back on two of the three
    // routes — see `back` above — and it is disabled while this runs; the legacy-migration route still has none.)
    let ok = false, why = '';
    try { ok = await window.Steward.setPin(pin); }
    catch (e) { why = (e && e.message) ? ' (' + String(e.message).slice(0, 80) + ')' : ''; }
    if (!ok) {
      setBusy(false);
      // NEVER advise a reload here. This fires while the seed may exist ONLY in memory (after createKey,
      // restoreKey or removeLock), so reloading is the one action that destroys the church outright — and it
      // was the product's own advice until 2026-08-04. Say "stay on this screen" instead, which is the truth.
      setErr(why
        ? 'Something went wrong setting the PIN' + why + '. Try again — and stay on this screen, the church key is not saved until a PIN is set.'
        : 'That wasn’t accepted — use at least 8 characters, then try again.');
      setPin(''); setPin2('');
      return;
    }
    // success: window.Steward.needsPin becomes false, the steward-needs-pin event fires, StewardRoot re-renders into the console.
  };
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'radial-gradient(120% 80% at 50% -10%, var(--gold-tint, #f6edda), var(--paper))' }}>
      <div style={{ width: 'min(440px, 92vw)', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 22, boxShadow: 'var(--shadow-lg)', padding: 28, textAlign: 'center' }}>
        <Halo size={40} color="var(--ink)" spark="var(--clay)" />
        <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 21, margin: '12px 0 4px' }}>{stewIsFinanceApp() ? 'Set a PIN' : 'Set a console PIN'}</h1>
        {/* ONE SENTENCE EACH (owner, 2026-09-10: less instructional copy on screen). The page it names is
            Settings → Church key — "Settings → Security" is the delegates' page, and this gate is the owner's.
            The fuller why lives in the help article "Your church’s recovery phrase". */}
        <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55, marginBottom: 18, textAlign: 'left' }}>
          This PIN encrypts the church key on this device, so a stolen phone or copied browser storage holds
          nothing usable without it — change it any time under <b>Settings → Church key</b>.
          {/* AUDIT-2026-07-30. The old copy said "digits are fine" and set the floor at six. Six digits is a
              million possibilities — about half a minute on one gaming GPU once the encrypted file has been
              copied, because an attacker guessing offline never meets this screen's lockout. The honest ask is
              a generated password; a four-random-word passphrase is the memorable equivalent. Deliberately NOT
              "must contain a digit and a symbol": that rule produces Church#01 and rejects a real passphrase. */}
          <div style={{ marginTop: 10 }}>
            <b>Use a password manager to generate one</b> if you can, or pick four random words you can picture together.
          </div>
        </div>
        <div style={{ position: 'relative' }}>
          <input type={pinVis ? 'text' : 'password'} aria-label={stewIsFinanceApp() ? 'Choose a PIN or passphrase' : 'Choose a console PIN or passphrase'} value={pin} autoFocus onChange={e => { setPin(e.target.value); setErr(''); }} onKeyDown={e => { if (e.key === 'Enter') submit(); }}
            placeholder="At least 8 — a generated password is best" autoComplete="new-password"
            style={{ width: '100%', boxSizing: 'border-box', height: 50, textAlign: 'center', fontSize: 18, border: `1px solid ${err ? 'var(--clay)' : 'var(--line)'}`, borderRadius: 13, background: 'var(--surface-2)', color: 'var(--ink)', outline: 'none', fontFamily: 'var(--font-ui)', paddingRight: 44 }} />
          <button type="button" aria-label={pinVis ? 'Hide PIN' : 'Show PIN'} onClick={() => setPinVis(v => !v)} style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', padding: 8, color: 'var(--ink-3)' }}><Icon name={pinVis ? 'eyeOff' : 'eye'} size={18} /></button>
        </div>
        <input type={pinVis ? 'text' : 'password'} aria-label={stewIsFinanceApp() ? 'Repeat the PIN or passphrase' : 'Repeat the console PIN or passphrase'} value={pin2} onChange={e => { setPin2(e.target.value); setErr(''); }} onKeyDown={e => { if (e.key === 'Enter') submit(); }}
          placeholder="Type it again" autoComplete="new-password"
          style={{ width: '100%', boxSizing: 'border-box', height: 50, marginTop: 10, textAlign: 'center', fontSize: 18, border: `1px solid ${err ? 'var(--clay)' : 'var(--line)'}`, borderRadius: 13, background: 'var(--surface-2)', color: 'var(--ink)', outline: 'none', fontFamily: 'var(--font-ui)', paddingRight: 44 }} />
        {err ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 8 }}>{err}</div> : null}
        <button onClick={submit} disabled={!pin || !pin2 || busy} className="sk-btn sk-btn--clay" style={{ width: '100%', justifyContent: 'center', padding: '13px', fontSize: 15, marginTop: 14, opacity: (pin && pin2 && !busy) ? 1 : .5 }}><Icon name="lock" size={16} color="var(--on-clay)" /> {busy ? 'Setting…' : 'Set PIN & enter'}</button>
        {back ? (
          <button onClick={goBack} disabled={busy} className="sk-btn sk-btn--ghost" style={{ width: '100%', justifyContent: 'center', padding: '10px 16px', fontSize: 13.5, marginTop: 8 }}>
            <Icon name="chevL" size={15} color="currentColor" /> {back === 'keep' ? 'Keep my current church' : 'Go back — nothing has been created yet'}
          </button>
        ) : null}
        {back === 'keep' ? (
          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6, lineHeight: 1.5 }}>Drops the phrase you just entered; the church already on this device is unchanged.</div>
        ) : null}
        <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 11, lineHeight: 1.5 }}>
          {newChurch
            ? 'Required — your church’s recovery words come next; they are the way back in if you forget this PIN.'
            : 'Required — if you forget this PIN, the church’s 12-word recovery phrase restores it on any device.'}
        </div>
      </div>
    </div>
  );
}
window.StewardForcedPin = StewardForcedPin;

// PIN unlock gate — shown when the church key is encrypted at rest and not yet unlocked this session
function StewardUnlock() {
  // SECURITY-AUDIT-2026-07-18: throttle on-device PIN guessing (grab-and-guess). After 5 misses, impose an
  // escalating cooldown persisted across reloads so a reload can't reset it. NB this defends the on-device
  // attacker; offline brute-force of a copied blob is bounded by PIN length + PBKDF2-600k, not by this guard.
  const GUARD_KEY = 'trinityone.steward.pinguard';
  const readGuard = () => { try { return JSON.parse(localStorage.getItem(GUARD_KEY) || '{}') || {}; } catch { return {}; } };
  const [pin, setPin] = useSt('');
  const [busy, setBusy] = useSt(false);
  const [err, setErr] = useSt('');
  // "Stay open for 30 days" lives in the engine (makeStayOpen, src/steward.src.js): the steward APK keeps it in
  // the hardware store, a browser is not offered it at all. It used to be the PIN in plaintext in localStorage.
  // stayAvail: the box is shown only where the engine can keep it. stayOpen: TICKED when a live record exists
  // for this church, so the box tells the truth after a lock instead of always starting unticked.
  const [stayAvail, setStayAvail] = useSt(false);
  const [stayOpen, setStayOpen] = useSt(false);
  // Has the steward themselves ticked or unticked the box? The box is only ever DELETED over by a touched untick:
  // an untouched box that merely drew unticked (a store that answered null, a submit before status resolved) says
  // nothing about what the steward wants, and used to delete a live 30-day record.
  const stayTouched = React.useRef(false);
  const [waitLeft, setWaitLeft] = useSt(() => { const g = readGuard(); return Math.max(0, Math.ceil(((g.until || 0) - Date.now()) / 1000)); });
  const [lostKey, setLostKey] = useSt(false);
  // A typed PIN has PRIORITY over the automatic stay-open replay. `auto` records whether the replay owns `busy`
  // (auto.on), lets submit() cancel it (auto.cancel) and wait for a call already in flight (auto.inflight), so
  // unlockStayOpen and unlock(pin) never overlap in the engine. Cancelling NEVER deletes the record.
  const auto = React.useRef({ on: false, cancel: null, inflight: null }).current;
  const [autoBusy, setAutoBusy] = useSt(false);
  const [pinVis, setPinVis] = useSt(false);   // the device-bound key is gone — offer the way out, not a retry loop
  // Read the real stay-open state, and replay it. The engine replays on a cold start AND after an idle lock
  // (lock('idle') re-arms it). When the Keystore does not answer ('retry') the record is KEPT: try again with a
  // short backoff and whenever the app comes back to the foreground, then fall to the PIN prompt, deleting nothing.
  useStE(() => {
    let live = true, stopped = false, timer = null, tries = 0, running = false, retrying = false;
    const S = window.Steward;
    const dead = () => !live || stopped;
    const setAuto = (v) => { auto.on = v; setAutoBusy(v); };
    const release = () => { setAuto(false); setBusy(false); };
    const BACKOFF = [1000, 2000, 4000, 8000];
    const stop = () => { if (timer) { clearTimeout(timer); timer = null; } };
    auto.cancel = () => { stopped = true; stop(); retrying = false; auto.on = false; };
    const attempt = () => {
      if (dead() || running) return Promise.resolve();
      running = true; stop();
      const call = Promise.resolve(S.unlockStayOpen());
      auto.inflight = call;
      return call.then(ok => {
        running = false;
        if (dead()) return;
        retrying = ok === 'retry';
        if (ok === true) { auto.on = false; try { localStorage.removeItem(GUARD_KEY); } catch (e) {} return; }
        if (ok === 'retry') {
          if (tries < BACKOFF.length) { timer = setTimeout(attempt, BACKOFF[tries++]); return; }
          release(); return;   // budget spent: the PIN prompt, record untouched
        }
        release();
        if (ok === false) setStayOpen(false);   // the engine deleted a record that would not open this church
      }).catch(() => { running = false; if (!dead()) release(); });
    };
    const onVis = () => {
      if (dead() || !S.stayOpenStatus || document.visibilityState !== 'visible' || !retrying) return;
      tries = 0; setAuto(true); setBusy(true); attempt();
    };
    document.addEventListener('visibilitychange', onVis);
    Promise.resolve(S.stayOpenStatus ? S.stayOpenStatus() : null).then(st => {
      if (dead() || !st) return;
      // st.unknown: the store did not answer. Draw the box TICKED (a record is probably there) and go down the
      // retry/backoff path - never the "no record" path.
      const live = !!(st.active || st.unknown);
      setStayAvail(!!st.available); setStayOpen(!!(st.available && live));
      if (!st.available || !live || !S.unlockStayOpen) return;
      setAuto(true); setBusy(true);
      return attempt();
    }).catch(() => { if (!dead()) release(); });
    return () => { live = false; stop(); auto.cancel = null; document.removeEventListener('visibilitychange', onVis); };
  }, []);
  useStE(() => { if (waitLeft <= 0) return; const t = setInterval(() => { const g = readGuard(); const left = Math.max(0, Math.ceil(((g.until || 0) - Date.now()) / 1000)); setWaitLeft(left); if (left <= 0) { setErr(''); clearInterval(t); } }, 500); return () => clearInterval(t); }, [waitLeft > 0]);   // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    if (!pin || (busy && !auto.on)) return;
    const g0 = readGuard();
    if ((g0.until || 0) > Date.now()) { setErr('Too many attempts — wait a moment.'); return; }
    // A typed PIN beats the automatic replay: stop it for good on this mount (it deletes nothing), and let a
    // call already in flight finish first so the two never overlap in the engine.
    const flight = auto.on ? auto.inflight : null;
    if (auto.cancel) auto.cancel();
    setAutoBusy(false);
    setBusy(true); setErr('');
    if (flight) {
      try { await flight; } catch (e) {}
      if (window.Steward.hasKey) return;   // the replay opened it while we waited: nothing left to unlock
    }
    const ok = await window.Steward.unlock(pin);   // fires steward-key on success → StewardRoot re-renders
    if (ok) {
      try { localStorage.removeItem(GUARD_KEY); } catch {}
      // ticked → keep it (native only; the engine refuses elsewhere); unticked → delete any record.
      // An UNTICK that could not delete the record answers false (the engine reads the removal back); try once
      // more rather than leave a key in the Keystore that the steward just asked us to remove.
      try {
        if (window.Steward.setStayOpen) {
          const want = stayAvail && stayOpen;
          // Only a ticked box saves, and only a box the steward UNTICKED deletes. Untouched + unticked means "the
          // screen did not know" (null read, or submitted before status resolved): leave the record alone.
          if (want) await window.Steward.setStayOpen(pin, true);
          else if (stayTouched.current) {
            const done = await window.Steward.setStayOpen(pin, false);
            if (done === false && window.Steward.clearStayOpen) await window.Steward.clearStayOpen();
          }
        }
      } catch (e) {}
      return;
    }
    // AUDIT-2026-07-30. The stored key is bound to THIS browser (a key it can use but never read). If that
    // browser profile is gone — reinstalled, site data cleared, a different machine — the blob cannot be
    // opened by any passphrase. Saying "wrong PIN" there would send the steward round the retry loop for ever
    // while the real answer (restore from your 12 words) is never offered. It is also not a failed attempt, so
    // it must not count towards the lockout.
    // The Keystore did not answer when we tried to settle an interrupted key operation, so we cannot tell
    // whether a key is even here. unlock() returns TRUE in that state without clearing `locked`, which left
    // this button stuck on "Unlocking…" for ever with nothing said — the dead end an interrupted "remove
    // this church" walked straight into. Name it, and point away from the one action that could destroy a
    // key that may still be present.
    if (window.Steward.keyStoreStuck) {
      setBusy(false); setPin('');
      setLostKey(true);
      setErr(stewIsFinanceApp()
        ? 'This device’s secure storage isn’t responding, so the app can’t tell whether a church key is stored here. Restart the app to try again — and if it keeps happening, restore from your 12 words rather than setting up a new church, which would replace a key that may still be there.'
        : 'This computer’s secure storage isn’t responding, so the console can’t tell whether a church key is stored here. Restart the console to try again — and if it keeps happening, restore from your 12 words rather than setting up a new church, which would replace a key that may still be there.');
      return;
    }
    if (window.Steward.unlockStoreMiss === true) {   // === true: only the engine’s own flag
      // The secure store gave back nothing while a church key is on this device: not a wrong PIN, so no lockout.
      setBusy(false); setPin('');
      setErr('Secure storage didn’t answer — try again.');
      return;
    }
    if (window.Steward.deviceKeyLost) {
      setBusy(false); setPin('');
      setLostKey(true);
      setErr('This computer no longer recognises the stored key — it was cleared, or this is a different browser. Your passphrase is fine; nothing is wrong with it. Use “Restore this church” below and enter your 12 words.');
      setBusy(false); setPin('');
      return;
    }
    const fails = (g0.fails || 0) + 1;
    const until = fails >= 5 ? Date.now() + Math.min(30 * Math.pow(2, fails - 5), 3600) * 1000 : 0;   // 30s,60s,120s… cap 1h from the 5th miss
    try { localStorage.setItem(GUARD_KEY, JSON.stringify({ fails, until })); } catch {}
    setBusy(false); setPin('');
    if (until > Date.now()) { setWaitLeft(Math.ceil((until - Date.now()) / 1000)); setErr('Too many attempts — locked briefly.'); }
    else setErr('Wrong PIN — try again.' + (fails >= 3 ? ' (' + fails + ' tries)' : ''));
  };
  const blocked = waitLeft > 0;
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, background: 'radial-gradient(120% 80% at 50% -10%, var(--gold-tint, #f6edda), var(--paper))' }}>
      <div style={{ width: 'min(380px, 92vw)', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 22, boxShadow: 'var(--shadow-lg)', padding: 28, textAlign: 'center' }}>
        <Halo size={40} color="var(--ink)" spark="var(--clay)" />
        <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 21, margin: '12px 0 4px' }}>{stewIsFinanceApp() ? 'Locked' : 'Console locked'}</h1>
        <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5, marginBottom: 18 }}>Enter the PIN to unlock this church on this device.</div>
        <div style={{ position: 'relative' }}>
          <input type={pinVis ? 'text' : 'password'} aria-label={stewIsFinanceApp() ? 'Your PIN or passphrase' : 'Your console PIN or passphrase'} value={pin} autoFocus disabled={blocked} onChange={e => { setPin(e.target.value); setErr(''); }} onKeyDown={e => { if (e.key === 'Enter' && !blocked) submit(); }}
            placeholder="Your PIN or passphrase" autoComplete="off"
            style={{ width: '100%', boxSizing: 'border-box', height: 50, textAlign: 'center', letterSpacing: pinVis ? 'normal' : 6, fontSize: 20, border: `1px solid ${err ? 'var(--clay)' : 'var(--line)'}`, borderRadius: 13, background: 'var(--surface-2)', color: 'var(--ink)', outline: 'none', fontFamily: 'var(--font-ui)', opacity: blocked ? .6 : 1, paddingRight: 44 }} />
          <button type="button" aria-label={pinVis ? 'Hide PIN' : 'Show PIN'} onClick={() => setPinVis(v => !v)} style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', padding: 8, color: 'var(--ink-3)' }}><Icon name={pinVis ? 'eyeOff' : 'eye'} size={18} /></button>
        </div>
        {err ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 8 }}>{err}{blocked ? ' (' + waitLeft + 's)' : ''}</div> : null}
        {stayAvail ? (
          <label style={{ width: '100%', display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 14, cursor: 'pointer', textAlign: 'left' }}>
            <input type="checkbox" aria-label="Stay open for 30 days" checked={stayOpen} onChange={e => { stayTouched.current = true; setStayOpen(e.target.checked); }} style={{ marginTop: 2, width: 18, height: 18, flexShrink: 0 }} />
            <span style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--ink-2)' }}>
              Stay open for <b>30 days</b>.<br />
              <span style={{ color: 'var(--clay-ink)', fontWeight: 600 }}>Anyone who can unlock this phone can open {stewIsFinanceApp() ? 'this app' : 'this console'} and act as the church, even after it locks itself.</span>
            </span>
          </label>
        ) : null}
        <button onClick={submit} disabled={!pin || (busy && !autoBusy) || blocked} className="sk-btn sk-btn--clay" style={{ width: '100%', justifyContent: 'center', padding: '13px', fontSize: 15, marginTop: 14, opacity: (!pin || (busy && !autoBusy) || blocked) ? .5 : 1 }}>{blocked ? 'Locked — wait ' + waitLeft + 's' : (busy && !(autoBusy && pin) ? (autoBusy ? 'Reopening…' : 'Unlocking…') : 'Unlock')}</button>
        {autoBusy ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 8 }}>Reopening automatically — or type your PIN to unlock now.</div> : null}
        {/* AUDIT-2026-07-30. The lost-device-key message used to say 'Use "I have my 12 words"' — a control that
            exists only in the MEMBER app. The console's equivalent is called "Restore a church" and lives on
            StewardWelcome, which steward-root.jsx renders ONLY when no key blob exists. So while locked, the
            unlock screen was the only thing on screen and this message pointed at a button that could not be
            reached from it. A steward with their 12 words on paper and a perfectly intact church had no way
            back except clearing site data by hand, which nothing told them.
            Shown only in that state, so the ordinary locked screen keeps its single obvious action. */}
        {lostKey ? (
          <button onClick={async () => {
              // the sealed children lists for the church being replaced must not outlive it (fix/child-safety-leaks)
              try { window.Steward.forgetChildrenLists && window.Steward.forgetChildrenLists(); } catch (e) {}
              try { localStorage.removeItem('trinityone.steward.church-key.enc'); } catch (e) {}
              // a stay-open record for the church being replaced must not outlive it (init() re-checks too)
              try { if (window.Steward.clearStayOpen) await Promise.race([window.Steward.clearStayOpen(), new Promise(r => setTimeout(r, 3000))]); } catch (e) {}
              location.reload();
            }}
            className="sk-btn sk-btn--ghost" style={{ width: '100%', justifyContent: 'center', padding: '11px 16px', fontSize: 13.5, marginTop: 10 }}>
            Restore this church with my 12 words
          </button>
        ) : null}
      </div>
    </div>
  );
}

// Which update check this page runs (app/update-check.jsx UPDATE_VARIANTS). 'finance-desktop' — the desktop finance
// program's own manifest and download-page banner — ONLY when the page is packaged (window.Steward.packagedOrigin,
// read off location) AND carries the desktop build stamp; the stamp alone is never enough (it is a plain global).
// Users: StewardRoot only.
function stewUpdateVariant(fin) {
  const S = window.Steward;
  const packaged = !!(S && typeof S.packagedOrigin === 'function' && S.packagedOrigin());
  if (packaged && window.TRINITY_BUILD && window.TRINITY_BUILD.app === 'finance-desktop') return 'finance-desktop';
  return fin ? 'finance' : 'steward';
}

function StewardRoot() {
  const params = new URLSearchParams(location.search);
  const fin = stewIsFinanceApp();                    // finance.html: the last slot is the books (FinanceShell), see below
  const showcase = !fin && params.get('showcase') === '1';   // ?showcase=1 = the design gallery (reference); never in the finance app, which does not load its surfaces
  const [surface, setSurface] = useSt(SURFACES.some(s => s.key === params.get('surface')) ? params.get('surface') : 'console');
  // There is ONE setup wizard: the first-run flow inside StewDashboard, gated on
  // `trinityone.steward.wizard.done`. A second, divergent wizard (StewWizard, reachable only via ?setup=1 with
  // no church key) used to live in stew-console.jsx — two flows for the same job, and the meetings step ended
  // up in the one nobody ran, so real churches finished setup with an empty calendar. Deleted 2026-07-25.
  // a fresh install has no church key → welcome; an encrypted key → unlock gate; otherwise → console.
  const [ks, setKs] = useSt(() => ({ has: !!window.Steward.hasKey, locked: !!window.Steward.locked }));
  useStE(() => { const f = () => setKs({ has: !!window.Steward.hasKey, locked: !!window.Steward.locked }); window.addEventListener('steward-key', f); return () => window.removeEventListener('steward-key', f); }, []);
  // (A restored / adopted / "help run a church" identity is kept OUT of the setup wizard by the restore paths
  // themselves, which set `trinityone.steward.wizard.done` — StewDashboard gates its first-run wizard on that
  // flag directly. This used to need a second nudge here to flip consoleView away from the old StewWizard;
  // with that wizard gone the nudge had nothing to set, and its call survived only because the surrounding
  // try/catch silently swallowed the ReferenceError. Removed rather than left lying.)
  // SECURITY-AUDIT-2026-06-25 Critical-2: needsPin gates the entire console behind a forced PIN modal
  // whenever a freshly-created or legacy-plaintext seed has not been encrypted yet. Tracks both the
  // dedicated steward-needs-pin event AND steward-key (because createKey() fires steward-key after
  // marking needsPin).
  const [needsPin, setNeedsPin] = useSt(() => !!window.Steward.needsPin);
  useStE(() => {
    const f = () => setNeedsPin(!!window.Steward.needsPin);
    window.addEventListener('steward-needs-pin', f);
    window.addEventListener('steward-key', f);
    return () => { window.removeEventListener('steward-needs-pin', f); window.removeEventListener('steward-key', f); };
  }, []);
  // K2. A key adopted from a LEGACY breadcrumb — the bare '1' that pre-dates the direction-aware one — came
  // from an operation whose direction the device cannot recover. Both an interrupted removal and an
  // interrupted PIN-set left that breadcrumb, and on the old build they left identical localStorage, so there
  // is nothing to read that tells them apart. The engine keeps the key, which is the only safe half (a
  // deleted key is a church that no longer exists; an orphaned ciphertext is an at-rest exposure the next
  // removal clears). But if the interrupted operation WAS a removal, the steward has their church back and
  // was told nothing. They know which it was even though the console does not — so ask them.
  const [resumed, setResumed] = useSt(() => !!window.Steward.keyResumedUnknown);
  useStE(() => {
    const f = () => setResumed(!!window.Steward.keyResumedUnknown);
    window.addEventListener('steward-key-resumed', f);
    return () => window.removeEventListener('steward-key-resumed', f);
  }, []);

  // A HELPER STILL WAITING TO BE APPROVED. Driven by the stewarded-churches subscription (so the screen gives way
  // to the console the instant the grant lands) and Steward.pendingStewardRequest(), which reports an outstanding
  // request with no granted church. Null for an owner and for an approved helper, so this only ever replaces the
  // empty console a pure, not-yet-approved helper would otherwise see.
  const stewardedChurches = window.useStewardStewardedChurches ? window.useStewardStewardedChurches(ks.has && !ks.locked && !needsPin) : [];   // NOT before unlock: see the hook. `!ks.locked` is REDUNDANT today (lock() clears hasKey, and a locked boot never sets it) — kept on purpose so the gate reads the same as awaitingReq below and stays closed if `has` ever stops implying unlocked
  const awaitingReq = (ks.has && !ks.locked && !needsPin && !stewardedChurches.length && window.Steward.pendingStewardRequest)
    ? window.Steward.pendingStewardRequest() : null;
  // A REMOVAL THIS CONSOLE HAS BEEN TOLD ABOUT (see StewardRemoved). Re-read on the engine's own event, on a key or
  // identity change, and whenever the stewarded list changes (a church that comes back takes its notice with it).
  const readRemoved = () => { let r = []; try { r = window.Steward.removedNotices ? window.Steward.removedNotices() : []; } catch (e) { r = []; } return Array.isArray(r) ? r : []; };
  const [removedNotes, setRemovedNotes] = useSt(readRemoved);
  useStE(() => {
    const f = () => setRemovedNotes(readRemoved());
    const evs = ['steward-removed', 'steward-key', 'steward-identity'];
    evs.forEach(t => window.addEventListener(t, f)); f();
    return () => evs.forEach(t => window.removeEventListener(t, f));
  }, [stewardedChurches.join(',')]);
  const removedOpen = ks.has && !ks.locked && !needsPin && removedNotes.length > 0;
  const removedFull = removedOpen && !!(window.Steward.removedLeavesNothing && window.Steward.removedLeavesNothing());

  // idle auto-lock: when a PIN is set, forget the key after 10 min of no activity (re-prompt on return)
  useStE(() => {
    if (!ks.has || !window.Steward.hasPinLock || !window.Steward.hasPinLock()) return;
    let t; const reset = () => { clearTimeout(t); t = setTimeout(() => window.Steward.lock('idle'), 10 * 60 * 1000); };
    const evs = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'];
    evs.forEach(e => window.addEventListener(e, reset, { passive: true })); reset();
    return () => { clearTimeout(t); evs.forEach(e => window.removeEventListener(e, reset)); };
  }, [ks.has]);

  // ── Real product: steward.html IS the console, full-window ──
  if (!showcase) {
    return (
      <div className="stew-root" style={{ height: '100%' }}>
        {resumed && ks.has && !ks.locked && !needsPin ? (
          <div role="status" style={{ padding: '10px 14px', background: 'color-mix(in oklab, var(--gold) 14%, var(--surface))', borderBottom: '1px solid color-mix(in oklab, var(--gold) 32%, transparent)', fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <span style={{ flex: 1 }}>
              {fin ? <React.Fragment>
                This device finished an interrupted change to its stored key, and cannot tell which change it was.
                <b> If you meant to remove it from this device</b>, do that in the Steward console, or uninstall this app. Otherwise nothing is wrong and you can dismiss this.
              </React.Fragment> : <React.Fragment>
              This device finished an interrupted change to its stored church key, and cannot tell which change it was.
              <b> If you meant to remove this church from this device, do it again</b> — Settings → Master key → Hand over the church → Remove this church from this device. Otherwise nothing is wrong and you can dismiss this.
              </React.Fragment>}
            </span>
            <button onClick={() => { try { window.Steward.keyResumedUnknown = false; } catch (e) {} setResumed(false); }}
              style={{ flexShrink: 0, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', borderRadius: 9, padding: '5px 11px', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5 }}>Dismiss</button>
          </div>
        ) : null}
        {window.UpdateBanner ? <UpdateBanner variant={stewUpdateVariant(fin)} /> : null}
        {removedOpen && !removedFull ? (
          <div role="status" data-stew-removed-banner="1" style={{ padding: '10px 14px', background: 'color-mix(in oklab, var(--clay) 10%, var(--surface))', borderBottom: '1px solid color-mix(in oklab, var(--clay) 28%, transparent)', fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <span style={{ flex: 1 }}><b>{removedNames(removedNotes) ? 'You’ve been removed from ' + removedNames(removedNotes) + '.' : 'You’ve been removed as a helper from a church.'}</b> {fin ? 'Its owner removed you as a helper, so this app can no longer open its books. Its books have been taken off this device — but anything already copied off it can’t be taken back.' : 'Its owner removed you as a helper, so this console can no longer open it.'}</span>
            <button onClick={() => { try { if (window.Steward.dismissRemovalNotice) window.Steward.dismissRemovalNotice(); } catch (e) {} }}
              style={{ flexShrink: 0, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', borderRadius: 9, padding: '5px 11px', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5 }}>Dismiss</button>
          </div>
        ) : null}
        {ks.locked ? <StewardUnlock />
          : !ks.has ? <StewardWelcome />
          : needsPin ? <StewardForcedPin />
          : removedFull ? <StewardRemoved notes={removedNotes} />
          : awaitingReq ? <StewardAwaitingApproval church={awaitingReq} />
          // ONE GATE CHAIN, TWO LAST SLOTS (T1Finance plan §3.3). Everything above — unlock, welcome, forced PIN, the
          // removal screen, waiting for approval — is the same for both apps; only the console itself differs. The
          // finance app NEVER falls back to the full console: with its shell missing it says so and shows nothing else.
          : fin ? (window.FinanceShell ? <window.FinanceShell /> : <div role="alert" style={{ padding: 28, color: 'var(--ink-2)' }}>The finance screen did not load. Close the app and open it again.</div>)
          : <StewDashboard initial={params.get('tab') || 'overview'} />}
      </div>
    );
  }

  // ── ?showcase=1: the design gallery of every surface (kept for reference) ──
  let body = null;
  if (surface === 'console') body = <Frame w={1180} h={800}><StewDashboard initial={params.get('tab') || 'overview'} /></Frame>;
  else if (surface === 'relay') body = <Frame w={1180} h={760}><RelayNodeApp initial={params.get('relay') === 'setup' ? 'setup' : 'running'} /></Frame>;
  else if (surface === 'extension') body = params.get('ext') === 'home' ? <StewExtensionHome /> : <StewExtensionRequest />;
  else if (surface === 'phone') body = <StewPhone initial={params.get('phone') || 'home'} />;
  else if (surface === 'custody') body = <Frame w={1180} h={624}><CustodyExplainer /></Frame>;

  const seg = { display: 'inline-flex', gap: 4, padding: 4, borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)' };
  return (
    <div className="stew-root" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 14, padding: '12px 20px', background: 'var(--surface)', borderBottom: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <Halo size={24} color="var(--ink)" spark="var(--clay)" />
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 16 }}>Trinity<span style={{ color: 'var(--clay)' }}>One</span></span>
          <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.5px', color: 'var(--ink-3)', border: '1px solid var(--line)', borderRadius: 6, padding: '2px 6px' }}>SHOWCASE</span>
        </div>
        <div style={{ flex: 1 }} />
        <div style={seg}>
          {SURFACES.map(s => <SegBtn key={s.key} on={s.key === surface} icon={s.ic} onClick={() => setSurface(s.key)}>{s.label}</SegBtn>)}
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 28, background: '#efece6' }}>
        {body}
      </div>
    </div>
  );
}

initChurch();   // set the church key + start seeding BEFORE any component subscribes to funds
ReactDOM.createRoot(document.getElementById('root')).render(
  // Without this, ANY error thrown during render unmounts the whole tree and leaves a white screen
  // with no message and no way back — the failure class this project calls its worst.
  <TrinityErrorBoundary><StewardRoot /></TrinityErrorBoundary>
);
