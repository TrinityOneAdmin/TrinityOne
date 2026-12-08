// reminders.jsx — local "you're serving" reminders for confirmed rota slots.
// On the APK: @capacitor/local-notifications (fires even when the app is closed).
// On the web: the Notifications API (best-effort while a tab is alive). Exposes window.TrinityReminders.
(function () {
  const LS = 'trinityone.reminders.scheduled';   // { notifId: true } already-scheduled
  const cap = () => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications) || null;
  const load = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch { return {}; } };
  const save = (o) => { try { localStorage.setItem(LS, JSON.stringify(o)); } catch {} };

  // ── notification preferences (which kinds the member wants) — read by the settings UI, the reminder
  // scheduler, and the push registration (categories are forwarded to the relay so it filters there). ──
  const NPREFS = 'trinityone.notif';
  const NDEFAULTS = { enabled: true, dm: true, announce: true, serving: true, reminders: true, plans: false, planTime: '08:00' };
  function getPrefs() { try { return { ...NDEFAULTS, ...(JSON.parse(localStorage.getItem(NPREFS) || '{}')) }; } catch { return { ...NDEFAULTS }; } }
  function savePrefs(p) { try { localStorage.setItem(NPREFS, JSON.stringify(p)); } catch {} }
  function hashId(s) { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return (h % 2000000000) + 1; }
  // 18:00 the day before the slot (local time)
  function remindAt(dateStr) { try { const d = new Date(dateStr + 'T00:00'); d.setDate(d.getDate() - 1); d.setHours(18, 0, 0, 0); return d; } catch { return null; } }

  let perm = false;
  async function ensurePerm() {
    const LN = cap();
    if (LN) { try { const r = await LN.requestPermissions(); perm = r.display === 'granted'; } catch { perm = false; } return perm; }
    if (typeof Notification !== 'undefined') { try { perm = (await Notification.requestPermission()) === 'granted'; } catch { perm = false; } }
    return perm;
  }

  const webTimers = {};
  async function cancelAll() {
    const LN = cap();
    const done = load();
    const ids = Object.keys(done).map(Number).filter(Boolean);
    if (LN && ids.length) { try { await LN.cancel({ notifications: ids.map(id => ({ id })) }); } catch {} }
    Object.keys(webTimers).forEach(k => { clearTimeout(webTimers[k]); delete webTimers[k]; });
    save({});
  }
  async function sync(slots) {
    const prefs = getPrefs();
    if (!prefs.enabled || !prefs.reminders) { await cancelAll(); return; }
    slots = (slots || []).filter(s => s && s.date);
    const LN = cap();
    const done = load();
    const now = Date.now();
    const wantIds = new Set();
    slots.forEach(s => { const at = remindAt(s.date); if (at && at.getTime() > now) wantIds.add(hashId(s.id || (s.date + s.role))); });
    const staleIds = Object.keys(done).map(Number).filter(id => id && !wantIds.has(id));
    if (staleIds.length) {
      if (LN) { try { await LN.cancel({ notifications: staleIds.map(id => ({ id })) }); } catch {} }
      staleIds.forEach(id => { delete done[id]; if (webTimers[id]) { clearTimeout(webTimers[id]); delete webTimers[id]; } });
      save(done);
    }
    if (!slots.length) return;
    if (!perm) { const ok = await ensurePerm(); if (!ok) return; }

    if (LN) {
      const toSchedule = [];
      slots.forEach(s => {
        const at = remindAt(s.date); if (!at || at.getTime() <= now) return;
        const id = hashId(s.id || (s.date + s.role)); if (done[id]) return;
        toSchedule.push({ id, title: 'You’re serving tomorrow', body: `${s.teamName || 'Serving'} · ${s.role || ''}${s.time ? ' at ' + s.time : ''}${s.churchName ? ' · ' + s.churchName : ''}`, schedule: { at }, smallIcon: 'ic_stat_icon' });
        done[id] = true;
      });
      if (toSchedule.length) { try { await LN.schedule({ notifications: toSchedule }); save(done); } catch (e) { /* leave unsaved so we retry */ } }
      return;
    }

    // web fallback: schedule a timer while this tab is alive (covers near-term reminders)
    slots.forEach(s => {
      const at = remindAt(s.date); if (!at) return;
      const id = hashId(s.id || (s.date + s.role)); const ms = at.getTime() - now;
      if (ms <= 0 || ms > 1000 * 60 * 60 * 24 * 20) return;     // setTimeout caps ~24.8 days
      if (webTimers[id]) return;
      webTimers[id] = setTimeout(() => { try { new Notification('You’re serving tomorrow', { body: `${s.teamName || 'Serving'} · ${s.role || ''}${s.time ? ' at ' + s.time : ''}${s.churchName ? ' · ' + s.churchName : ''}` }); } catch (e) {} }, ms);
      done[id] = true;
    });
    save(done);
  }

  // ── reading-plan daily nudge: ONE repeating local notification, its OWN store and id, so nothing here can
  // cancel a serving reminder and cancelAll() above can never cancel this. Default OFF (opt-in). ──
  const PLANS_LS = 'trinityone.reminders.plans';       // { id, time } while scheduled
  const PLAN_NOTIF_ID = 2100000001;                    // serving ids are (h % 2e9)+1, so this can never collide
  const loadPlans = () => { try { return JSON.parse(localStorage.getItem(PLANS_LS) || 'null'); } catch { return null; } };
  async function cancelPlans() {
    const LN = cap();
    if (LN) { try { await LN.cancel({ notifications: [{ id: PLAN_NOTIF_ID }] }); } catch {} }
    try { localStorage.removeItem(PLANS_LS); } catch {}
  }
  function planClock(time) { const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || '')); const h = m ? +m[1] : 8, mi = m ? +m[2] : 0; return { hour: h > 23 ? 8 : h, minute: mi > 59 ? 0 : mi }; }
  async function syncPlans(startedCount, time) {
    const p = getPrefs();
    if (!p.enabled || !p.plans || !startedCount) { await cancelPlans(); return; }
    time = time || p.planTime || '08:00';
    const cur = loadPlans();
    if (cur && cur.time === time) return;                       // already scheduled at this time
    if (!perm) { if (!(await ensurePerm())) return; }           // asked ONLY here, when there is a plan to remind about
    const LN = cap();
    if (!LN) return;                                            // web: no reliable daily repeat from a closed tab, so none is faked
    if (cur) await cancelPlans();
    const { hour, minute } = planClock(time);
    try {
      await LN.schedule({ notifications: [{ id: PLAN_NOTIF_ID, title: 'Your reading plan', body: 'Time for today’s reading', schedule: { on: { hour, minute }, repeats: true }, smallIcon: 'ic_stat_icon' }] });
      localStorage.setItem(PLANS_LS, JSON.stringify({ id: PLAN_NOTIF_ID, time }));
    } catch (e) { /* leave unsaved so the next sync retries */ }
  }
  // tapping the nudge opens Plans (native only; registered once)
  let tapWired = false;
  function onPlanNudgeTap(fn) {
    const LN = cap();
    if (tapWired || !LN || !LN.addListener || typeof fn !== 'function') return;
    tapWired = true;
    try { LN.addListener('localNotificationActionPerformed', (e) => { if (e && e.notification && e.notification.id === PLAN_NOTIF_ID) fn(); }); } catch (e) { tapWired = false; }
  }

  // ---- web push registration (PWA only; Capacitor uses local notifications) ----
  function b64ToU8(base64) {
    const pad = '='.repeat((4 - base64.length % 4) % 4);
    const s = (base64 + pad).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(s); const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  let pushDone = '', lastPubkey = '';
  const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  // drop this device's push subscription (master toggle off): tell the relay, then unsubscribe locally
  async function unsubscribePush() {
    pushDone = '';
    if (isNative() || !('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return;
      const auth = (window.Fellowship && window.Fellowship.signAuth) ? await window.Fellowship.signAuth(sub.endpoint) : null;
      try { await fetch('/push/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint, auth }) }); } catch {}
      try { await sub.unsubscribe(); } catch {}
    } catch (e) { /* best-effort */ }
  }
  // subscribe (or refresh) this device's push, forwarding the member's category prefs to the relay.
  // force=true re-sends even if already registered (used when prefs change). Native uses local notifs.
  async function registerPush(pubkey, force) {
    if (pubkey) lastPubkey = pubkey;
    pubkey = pubkey || lastPubkey;
    if (!pubkey) return;
    if (isNative()) return;                                          // native: local notifs, no web-push
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    const prefs = getPrefs();
    if (!prefs.enabled) { await unsubscribePush(); return; }         // master toggle off → no push
    if (pushDone === pubkey && !force) return;
    try {
      // NEVER ASK FROM HERE. This runs as soon as the app has a key — on first launch, before the person has
      // joined a church, before they have done anything at all — so the very first thing a new member saw was
      // a browser asking to send them notifications about a congregation they had not joined yet. Reported
      // from a real phone on 2026-07-28.
      // It also spends the one chance we get: a reflexive "Block" is close to permanent, since recovering it
      // means digging into browser site settings, and Chrome penalises sites that prompt with no user gesture.
      // Registration now happens only if permission has ALREADY been granted. The asking belongs where the
      // person opts in — the notifications toggle in Settings (screens-extras.jsx) already does it correctly,
      // at the moment they ask for it. `sync()` may still prompt, but only when there are confirmed serving
      // slots to remind them about, which is a reason they can see.
      if (Notification.permission !== 'granted') return;
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const vapid = await fetch('/push/vapid').then(r => r.json()).catch(() => null);
        if (!vapid || !vapid.publicKey) return;
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(vapid.publicKey) });
      }
      // prove control of the key (NIP-98), bound to this endpoint, so the relay won't accept a
      // subscription registered under someone else's pubkey
      const auth = (window.Fellowship && window.Fellowship.signAuth) ? await window.Fellowship.signAuth(sub.endpoint) : null;
      const cats = { dm: !!prefs.dm, announce: !!prefs.announce, serving: !!prefs.serving };
      await fetch('/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sub, auth, prefs: cats }) });
      pushDone = pubkey;
    } catch (e) { /* push not available — local reminders still work */ }
  }

  window.TrinityReminders = { sync, ensurePerm, registerPush, syncPlans, cancelPlans, onPlanNudgeTap };
  // settings hook: read/update prefs; a change re-syncs the push subscription with the relay
  window.TrinityNotif = {
    get: getPrefs,
    permission: () => (typeof Notification !== 'undefined' ? Notification.permission : 'default'),
    ensurePerm,
    isNative,
    async set(patch) {
      const p = { ...getPrefs(), ...patch };
      savePrefs(p);
      try { await registerPush(null, true); } catch {}
      if (!p.enabled || !p.reminders) { try { await cancelAll(); } catch {} }
      if (!p.enabled || !p.plans) { try { await cancelPlans(); } catch {} }
      return p;
    },
  };
})();
