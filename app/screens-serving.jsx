// screens-serving.jsx — member "Serving & Events". Driven by real serving requests the church
// p-tags to this member (Fellowship.subscribeMyServingRequests) + my replies + church events +
// the church's published rota/rosters/services (so I can see who else is on the team that day,
// ask a specific teammate to swap, and view a month of services + events). Exports ServingScreen.
// Entry points: Today + Community.
const { useState: useSv, useEffect: useSvE } = React;

const SV_DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SV_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function svParts(iso) { try { const d = new Date(iso + 'T00:00'); return { dow: SV_DOW[d.getDay()], day: d.getDate(), mon: SV_MON[d.getMonth()] }; } catch { return { dow: '', day: '', mon: '' }; } }
function svInitials(name) { return (name || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase(); }
function svIsoLocal(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function svTodayIso() { return svIsoLocal(new Date()); }
// next n Sundays as LOCAL dates (toISOString shifts to UTC and can land on Saturday in +TZ zones)
function svNextSundays(n) { const out = []; const d = new Date(); d.setHours(0, 0, 0, 0); let guard = 0; while (out.length < n && guard < 60) { if (d.getDay() === 0) { const iso = svIsoLocal(d); out.push({ iso, ...svParts(iso) }); } d.setDate(d.getDate() + 1); guard++; } return out; }
const svIcsEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
async function svDownloadICS(it, churchName) {
  const dt = (it.date || '').replace(/-/g, ''); const [hh, mm] = (it.time || '10:00').split(':');
  const start = dt + 'T' + (hh || '10') + (mm || '00') + '00';
  const ch = String(churchName || '').trim();
  // brand: the calendar is named after the church, and the church leads the event title, so a member's phone
  // calendar reads "Trinity LA — Serving …" rather than a nameless entry.
  const summary = (ch ? ch + ' — ' : '') + 'Serving' + (it.teamName ? ' — ' + it.teamName : '') + (it.role ? ' (' + it.role + ')' : '');
  const p = n => String(n).padStart(2, '0'); const d = new Date();
  const stamp = d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + 'T' + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z';
  const uid = 'trinityone-' + start + '-' + String(it.teamName || 'serving').replace(/\s+/g, '') + '@trinityone.church';
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TrinityOne//Church//EN', 'CALSCALE:GREGORIAN',
    ch ? 'X-WR-CALNAME:' + svIcsEsc(ch) : '',
    'BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + stamp, 'SUMMARY:' + svIcsEsc(summary), 'DTSTART:' + start,
    'DESCRIPTION:' + svIcsEsc((it.service || '') + (ch ? (it.service ? ' · ' : '') + ch : '')),
    'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
  // WRITES NOTHING IN THE APK. `window.open(objectURL)` is inert inside a WebView — measured on the OPPO,
  // 2026-08-29: no throw, no navigation, no new file in Downloads, nothing in logcat — and all three callers
  // toasted success on the next line. app/backup.jsx already learned this ("a no-op inside a WebView, so
  // refuse there rather than claim it worked") and hard-throws; this button, fifteen lines from the comment
  // written to stamp the pattern out, was missed.
  //
  // So reuse the chain that works: Filesystem to DOCUMENTS, else CACHE plus a share sheet, and an honest
  // error when the phone will do neither. Returns the same shape saveFile does; THROWS on failure, which is
  // what makes a caller unable to claim success by accident.
  // A filename a member can recognise in their Downloads or a share sheet.
  const fname = 'serving-' + (it.date || 'event') + '.ics';
  const B = window.TrinityBackup;
  // SAY IT IN CALENDAR WORDS. saveFile's own sentences are backup sentences — "open TrinityOne in a browser
  // to make a backup", 'use "Save to device"' (a button that exists only on the backup card) — and every one
  // of them is reachable from this button. They are parameters now; pass ours. (CLAUDE.md rule 2: the shared
  // helper's four callers are listed above saveFile in app/backup.jsx.)
  if (B && B.saveFile) return B.saveFile(fname, ics, 'share', { mime: 'text/calendar', title: 'Add to your calendar', blurb: 'Open this to add it to your calendar',
    cantWrite: 'This app can’t save the calendar file here. Update the app and try again.',
    cantHand: 'This phone won’t let the app save the file, and it has no way to hand it to your calendar. Update the app and try again.',
    shareFailed: 'Nothing was saved — you closed the sheet before choosing where to send it. Tap "Add to my calendar" again to have another go.' });
  const Cap = window.Capacitor;
  if (Cap && Cap.isNativePlatform && Cap.isNativePlatform()) throw new Error('This app can’t save the file here. Update the app and try again.');
  const u = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  window.open(u, '_blank');
  setTimeout(() => URL.revokeObjectURL(u), 1000);
  return { saved: true, where: 'downloads' };
}

// SAY WHAT ACTUALLY HAPPENED. All three "add to calendar" controls toasted success on the line after a
// call that wrote nothing in the APK. One helper now, so they cannot drift apart again: a share sheet the
// member dismissed is not a save, and a phone that will not write the file has to say so.
async function svAddToCalendar(ctx, it) {
  try {
    const r = await svDownloadICS(it, ctx.church && ctx.church.name);
    // `warn` WINS OVER THE CHEERFUL LINE. saveFile sets it when the phone refused to let the app write the
    // file itself and it had to be handed straight to another app: "if you closed that without saving it, no
    // copy was kept". Three of saveFile's four other callers show that sentence; this one dropped it and
    // said "Downloaded" — the exact claim it exists to contradict.
    if (r && r.warn) { ctx.toast(r.warn); return; }
    // AND "Downloaded" IS ONLY TRUE OF A DOWNLOAD. The native success path returns where:'cloud' (the file is
    // in the phone's Documents folder, not its Downloads), and that was read as a download too.
    const where = r && r.where;
    ctx.toast(where === 'shared' ? 'Saved — choose where to keep it'
      : where === 'downloads' ? 'Downloaded — open the file to add it to your phone’s calendar'
      : 'Saved to your phone — open the file to add the event to your calendar');
  } catch (e) {
    ctx.toast((e && e.message) || 'Couldn’t save the calendar file.');
  }
}

// ── who else is on a service (from the church's published rota + rosters); marks "me" ──
// `skipHidden`: when true, assignments from teams whose roster has `hidden: true` are excluded.
// Used by svChurchRota (the member-facing church-wide rota view) so a steward can hide a team
// (e.g. preaching) from the congregation. NOT used by the personal "you're serving" card path
// (myRotaSlots in app.jsx), so a hidden team's members still see their own serving cards.
function svServiceRoster(ctx, serviceId, skipHidden) {
  const rota = (ctx.churchRotas || []).find(r => r.service === serviceId);
  if (!rota || !rota.assign) return [];
  const rosters = ctx.churchRosters || []; const me = ctx.myPubkey;
  return Object.entries(rota.assign).map(([key, who]) => {
    if (!who || !who.name) return null;
    const [teamId, roleId] = key.split('::');
    const roster = rosters.find(r => r.team === teamId);
    if (skipHidden && roster && roster.hidden) return null;
    const role = roster && (roster.roles || []).find(ro => ro.id === roleId);
    return { name: who.name, pub: who.pub, role: role ? role.name : '', me: !!(me && who.pub === me) };
  }).filter(Boolean);
}
// SUCCESS IS SOMETHING THE APP HAS TO BE TOLD, NOT SOMETHING IT ASSUMES.
//
// Every one of these controls used to call ctx.respondServing(...) and then toast its own cheerful line on
// the next statement, unconditionally. respondServing refuses when the member has no matching "can you
// serve?" request — which is the ordinary case for anyone placed straight onto a published rota — and it
// says so in a toast. That honest message was then immediately overwritten by the caller's success line.
//
// Measured on a device, 2026-08-19: "I'm away — take me off" showed "Taken off — thanks for letting us know"
// and the relay received ZERO events. The member believes the church knows they cannot come. Nobody knows.
// The round of 2026-08-18 fixed the WORDING of the swap toast and left this, the control underneath it.
//
// So: route every response through here. If nothing was sent, respondServing has already explained why, and
// we neither claim success nor close the sheet the member may want to try again from.
// AWAIT IT. respondServing became async when it started reading whether the relay actually took the reply
// (audit 2026-09-02 #6), and a Promise is truthy — so `sent === false` was never true again and this
// helper would have gone back to toasting over every failure, which is the exact bug it was written for.
async function svRespond(ctx, item, verdict, swapTo, okLabel, onSent) {
  const sent = await ctx.respondServing(item, verdict, swapTo);
  if (sent === false) return false;
  let label = okLabel;
  // "I'LL SERVE" AND "I'M AWAY" ARE ONE QUESTION ASKED TWICE. Saying yes to a Sunday the member has marked away
  // used to leave BOTH standing, with no warning (sim 2026-10-02, item 47) — the rota would honour whichever
  // the steward happened to read. Taking a Sunday on takes it off the away list. svClearAway never writes over
  // an away list it could not read, and only an 'accept' reaches it.
  if (verdict === 'accept') {
    const away = await svClearAway(ctx, item && item.date);
    if (away === 'cleared') label = (okLabel ? okLabel + ' — ' : '') + 'you’re no longer marked away that day';
    else if (away === 'still') label = (okLabel ? okLabel + '. ' : '') + 'You’re still marked away that day — open “Set unavailable” to change it';
  }
  if (label) ctx.toast(label);
  if (onSent) onSent();
  return true;
}
// Take ONE date off this member's away list. Answers 'cleared' | 'still' (it is on the list and could not be
// taken off) | 'none' (nothing to do) | 'unknown' (the church did not answer and the phone's copy has nothing).
//
// ⚠ IT READS THE CHURCH FIRST AND WRITES ONLY ON AN ANSWERED READ. The away document is addressable and every
// save REPLACES the whole list, so writing from a list that could not be confirmed deletes the dates the church
// actually holds — the exact failure UnavailSheet is built around (audit 2026-09-14). That guard is repeated
// here rather than assumed: a read nobody answered is "unknown", never "you are not away".
async function svClearAway(ctx, iso) {
  if (!iso || !ctx.readUnavailableDates || !ctx.setUnavailableDates) return 'none';
  let r = null;
  try { r = await ctx.readUnavailableDates(); } catch (e) { r = null; }
  if (!r || !r.complete) {
    let mirror = [];
    try { mirror = (ctx.getUnavailableDates && ctx.getUnavailableDates()) || []; } catch (e) { mirror = []; }
    return mirror.includes(iso) ? 'still' : 'unknown';
  }
  if (!(r.dates || []).includes(iso)) return 'none';
  try { await ctx.setUnavailableDates(r.dates.filter(d => d !== iso)); return 'cleared'; } catch (e) { return 'still'; }
}

// ── the CHURCH'S rota: every upcoming service and who is on it ────────────────────────────────────────────
// svServiceRoster above answers "who is serving WITH ME", and is wired to the member's own next slot only. So
// a member could see their own Sunday and nothing else: no answer to "who is on next week?", and no way to
// see the rota at all unless they were on it. Nine agents in the round of 2026-08-18 went looking for the
// church's rota and none found one.
//
// This needs no new fetch. app.jsx already subscribes to every church rota, roster and service and caches all
// three in localStorage — the documents are on the phone already, which is also why a visibility setting can
// only govern who FETCHES them in future, never who can read a copy already held.
//
// `published` is checked HERE and deliberately: a rota is a draft until a steward publishes it, and a
// congregation must never be shown a draft that still has people penciled in. svServiceRoster does not check
// it (its one caller is the member's own confirmed slot), so this must.
function svChurchRota(ctx) {
  const today = svTodayIso();
  const rotas = ctx.churchRotas || [];
  return (ctx.churchServices || [])
    .filter(s => s && s.id && (s.date || '') >= today)
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || ''))
    .map(s => {
      const rota = rotas.find(r => r.service === s.id);
      return { ...s, people: (rota && rota.published) ? svServiceRoster(ctx, s.id, true) : [] };
    })
    .filter(s => s.people.length);
}

// teammates I could ask to swap (the team's roster people, minus me)
//
// A CHILD IS ONLY OFFERED PEOPLE THEY MAY MESSAGE (owner, 2026-10-02: "a child can only swap with cleared adults or
// their own parent"). ctx.canDMPeer is the app's one answer to "may I reach this person privately" — for a child
// it is true for a cleared adult or a linked parent and false for everyone else — and a swap ask is a private
// message to one person, so it asks the same question. For an ADULT it is true for everyone: an ordinary phone is
// not served the list of children (it would be a roll of the congregation's minors), so it cannot know whom to
// leave out; the child's own phone is where the other half of the rule is enforced (svSwapView).
function svTeamMates(ctx, teamId) {
  const roster = (ctx.churchRosters || []).find(r => r.team === teamId);
  const me = ctx.myPubkey;
  return ((roster && roster.people) || []).filter(p => p && p.name && (!me || p.pub !== me)
    && (!p.pub || typeof ctx.canDMPeer !== 'function' || ctx.canDMPeer(p.pub)));
}
// The name this phone knows a pubkey by: the church's team rosters, which every member reads.
function svNameOf(ctx, pub) {
  if (!pub) return '';
  for (const r of (ctx.churchRosters || [])) { const m = ((r && r.people) || []).find(p => p && p.pub === pub); if (m && m.name) return m.name; }
  return '';
}
// SWAP ASKS AS THIS PHONE MAY SHOW THEM — the ones sent to me, and the answers to the ones I sent.
//
// On a CHILD's phone an ask or an answer is shown only if it comes from someone the child could message (a cleared
// adult or their parent); everything else is hidden and COUNTED, so the screen can say so rather than pretend
// there was nothing (owner, 2026-10-02: "the child's phone hides any swap ask or answer from anyone else and
// says so honestly"). While this phone does not yet know whether it belongs to a child, `ctx.iAmMinor` is the
// conservative reading (isMinor OR assumeMinor), the same one the group list uses. A child phone with no way to
// ask who may reach it hides everything: default-deny.
function svSwapView(ctx) {
  const asks = ctx.swapAsks || [];
  const answers = ctx.swapAnswers || {};
  const minor = !!(ctx.iAmMinor || (ctx.safeguard && ctx.safeguard.isMinor));
  const ok = (pub) => !minor || (typeof ctx.canDMPeer === 'function' && !!ctx.canDMPeer(pub));
  const shown = asks.filter(a => ok(a.from));
  let hiddenAnswers = 0;
  Object.keys(answers).forEach(rid => Object.keys(answers[rid] || {}).forEach(by => { if (!ok(by)) hiddenAnswers++; }));
  return {
    asks: shown,
    hidden: (asks.length - shown.length) + hiddenAnswers,
    // The answer to MY ask `rid` from the ONE person I named (`by`) — never anyone else's, however many there are.
    answerFor: (rid, by) => { const a = by && answers[rid] ? answers[rid][by] : null; return a && ok(by) ? a : null; },
  };
}
// the teams I'm on: those I have a request or a published slot for, AND those whose roster lists me.
//
// IT USED TO READ ONLY THE FIRST HALF, and the Serving screen's big card reads ctx.myRosterTeams (the second).
// A member on a team's roster with nothing scheduled yet therefore saw "You're on the Welcome team" in the
// card and "No teams yet — your leader adds you" in the strip below it, both true to their own source and
// contradicting each other on one screen (sim 2026-10-02, item 48). It was a state inconsistency, not timing.
// One list now answers both: a team the roster puts me on is a team I am on.
function svMyTeams(ctx) {
  const seen = new Map();
  [...(ctx.servPending || []), ...(ctx.servConfirmed || [])].forEach(r => {
    if (r.teamId && !seen.has(r.teamId)) seen.set(r.teamId, { id: r.teamId, name: r.teamName || 'Team', icon: r.icon || 'hand', accent: r.accent || 'var(--clay)' });
  });
  (ctx.myRosterTeams || []).forEach(t => {
    if (t && t.id && !seen.has(t.id)) seen.set(t.id, { id: t.id, name: t.name || 'Team', icon: t.icon || 'hand', accent: t.accent || 'var(--clay)' });
  });
  return [...seen.values()];
}

// "the Welcome team" - but a team already NAMED "Care team" is "the Care team", not "the Care team team".
function svTheTeam(name) {
  const n = String(name == null ? '' : name).trim() || 'Team';
  return 'the ' + (/\bteam$/i.test(n) ? n : n + ' team');
}

// THE TAP THAT OPENS A TEAMMATE'S MEMBER CARD: only for another person's real pubkey (a rota slot with no pubkey is a
// NAME a steward typed, not an account, so there is no card to open) and never your own.
function svMemberTap(ctx, pub) {
  return (typeof pub === 'string' && pub && pub !== (ctx && ctx.myPubkey) && !(window.Fellowship && pub === window.Fellowship.myPubkey) && ctx && typeof ctx.openMember === 'function') ? () => ctx.openMember(pub) : undefined;
}
function ServAvatar({ name, size = 34, accent = 'var(--clay)', me = false, onTap }) {
  const ac = safeCssColor(accent);   // SECURITY-AUDIT-2026-07-06 H2/L6: guard team accent against url() beacon smuggling
  const node = <div style={{ width: size, height: size, borderRadius: 999, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: me ? size * 0.3 : size * 0.36, background: me ? 'var(--ink)' : `linear-gradient(150deg, ${ac}, color-mix(in oklab, ${ac} 62%, #16120c))` }}>{me ? 'You' : svInitials(name)}</div>;
  if (typeof onTap !== 'function' || me) return node;   // absent onTap: exactly the disc it always was
  const go = (e) => { if (e && e.stopPropagation) e.stopPropagation(); onTap(e); };
  return <span role="button" tabIndex={0} aria-label={'View ' + (name || 'member') + '\'s profile'} onClick={go}
    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { if (e.preventDefault) e.preventDefault(); go(e); } }}
    style={{ display: 'inline-flex', lineHeight: 0, flexShrink: 0, borderRadius: 999, cursor: 'pointer' }}>{node}</span>;
}
function ServDateBlock({ iso, accent = 'var(--clay)', tint = true }) {
  const p = svParts(iso);
  const ac = safeCssColor(accent);   // SECURITY-AUDIT-2026-07-06 accent-mopup
  return (
    <div style={{ width: 52, flexShrink: 0, textAlign: 'center', borderRadius: 13, padding: '7px 0', background: tint ? `color-mix(in oklab, ${ac} 13%, var(--surface))` : 'transparent', border: tint ? `1px solid color-mix(in oklab, ${ac} 26%, transparent)` : 'none' }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.5px', textTransform: 'uppercase', color: ac }}>{p.dow}</div>
      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 22, lineHeight: 1, color: 'var(--ink)' }}>{p.day}</div>
      <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase' }}>{p.mon}</div>
    </div>
  );
}
function svPrimary() { return { width: '100%', padding: 16, borderRadius: 15, border: 'none', cursor: 'pointer', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 16, fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9 }; }
function svGhost() { return { flex: 1, padding: 14, borderRadius: 14, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 14, fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }; }

// Which church a serving item is from — shown ONLY to a member who follows 2+ real churches (the
// 2026-09-11 single-church UI stays untouched). Pending asks carry .church (hex); confirmed slots carry none
// and are always the ACTIVE church. '' = show nothing (single church, or the name has not resolved yet).
function svChurchLabel(ctx, item) {
  const real = ((ctx && ctx.churches) || []).filter(c => c && c.npub);
  if (real.length < 2) return '';
  const F = window.Fellowship;
  const cp = item && item.church;
  let c = null;
  if (cp) { if (F && F.toPub) c = real.find(x => { try { return F.toPub(x.npub) === cp; } catch (e) { return false; } }); }
  else c = real.find(x => x.id === ctx.activeChurch);
  return (c && c.name) || '';
}

// Church names (never content) for the sealed requests — '' when single-church / unresolved.
function svLockedChurches(ctx, locked) {
  const names = [];
  (locked || []).forEach(r => { const n = svChurchLabel(ctx, r); if (n && names.indexOf(n) < 0) names.push(n); });
  return names.join(' · ');
}

// One-line church suffix for the Today / chat serving strip: the church name when every waiting request is
// from one church (or for the confirmed slot), "N churches" when they span several (per-request naming is on
// the Serving screen). '' for a single-church member / unresolved.
function svStripChurch(ctx, pendingList, next) {
  if (pendingList && pendingList.length) {
    const names = [];
    pendingList.forEach(r => { const n = svChurchLabel(ctx, r); if (n && names.indexOf(n) < 0) names.push(n); });
    if (names.length > 1) return ' \u00b7 ' + names.length + ' churches';
    return names.length ? ' \u00b7 ' + names[0] : '';
  }
  const n = next ? svChurchLabel(ctx, next) : '';
  return n ? ' \u00b7 ' + n : '';
}

// ── respond to a "can you serve?" request ──
function RespondSheet({ open, req, onClose, onSwap, ctx }) {
  if (!req) return null;
  const acc = safeCssColor(req.accent);   // SECURITY-AUDIT-2026-07-06 accent-mopup
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="80%" z={70}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>Can you serve?</div><IconBtn name="x" onClick={onClose} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 13, padding: 15, borderRadius: 18, background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 14 }}>
        <ServDateBlock iso={req.date} accent={acc} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 3 }}>
            <div style={{ width: 26, height: 26, borderRadius: 8, background: `color-mix(in oklab, ${acc} 15%, var(--surface))`, color: acc, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name={req.icon || 'hand'} size={15} /></div>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16 }}>{req.teamName} · {req.role}</span>
          </div>
          <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>{req.time} · {req.service}</div>
          {svChurchLabel(ctx, req) ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{svChurchLabel(ctx, req)}</div> : null}
        </div>
      </div>
      {req.note ? <div style={{ display: 'flex', gap: 10, padding: 13, borderRadius: 14, background: 'color-mix(in oklab, var(--gold) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 26%, transparent)', marginBottom: 18 }}>
        <ServAvatar name={req.from || 'Church'} size={32} accent="var(--gold)" />
        <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}><b style={{ color: 'var(--ink)' }}>{req.from || 'Your church'}</b> asked: “{req.note}”</div>
      </div> : null}
      <button onClick={() => svRespond(ctx, req, 'accept', '', `You’re serving ${svParts(req.date).dow} ${svParts(req.date).day}`, onClose)} style={svPrimary()}><Icon name="check" size={19} stroke={2.4} color="#fff" /> Yes, I’ll serve</button>
      <div style={{ display: 'flex', gap: 10, marginTop: 11 }}>
        <button onClick={() => onSwap(req)} style={svGhost()}><Icon name="swap" size={17} color="var(--ink)" /> Suggest someone</button>
        <button onClick={() => svRespond(ctx, req, 'decline', '', 'Declined — your leader has been told', onClose)} style={svGhost()}><Icon name="x" size={17} color="var(--ink)" /> Can’t this time</button>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, justifyContent: 'center', marginTop: 16, color: 'var(--ink-3)', fontSize: 12 }}><Icon name="shield" size={14} color="var(--ink-3)" /> Only your team leader sees your reply</div>
    </BottomSheet>
  );
}

// ── ask a specific teammate to swap (falls back to a generic ask if no roster) ──
function SwapSheet({ open, item, onClose, ctx }) {
  const [pick, setPick] = useSv(null);
  useSvE(() => { if (open) setPick(null); }, [open]);
  if (!item) return null;
  const mates = svTeamMates(ctx, item.teamId);
  const doAsk = (pub, label) => svRespond(ctx, item, 'swap', pub || '', label, onClose);
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="82%" z={75}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>Ask someone to swap</div><IconBtn name="x" onClick={onClose} />
      </div>
      <p style={{ fontSize: 13.5, color: 'var(--ink-2)', margin: '0 0 16px', lineHeight: 1.5 }}>
        For <b style={{ color: 'var(--ink)' }}>{svParts(item.date).dow} {svParts(item.date).day} {svParts(item.date).mon}</b> · {item.teamName} · {item.role}. They’ll get a friendly ask — nothing changes until they say yes and your leader confirms.</p>
      {mates.length ? (
        <React.Fragment>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 10 }}>ON YOUR TEAM</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginBottom: 18 }}>
            {mates.map(p => {
              const on = pick && pick.pub === p.pub;
              return (
                <div key={p.pub || p.name} onClick={() => setPick(p)} style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 0, padding: 0, borderRadius: 14, textAlign: 'left', fontFamily: 'var(--font-ui)', border: on ? '2px solid var(--clay)' : '1px solid var(--line)', background: on ? 'color-mix(in oklab, var(--clay) 7%, var(--surface))' : 'var(--surface)', boxShadow: 'var(--shadow)' }}>
                  {/* avatar = sibling of the row's button (no control inside a button); the row's padding moved onto the halves */}
                  <div style={{ display: 'flex', flexShrink: 0, paddingLeft: 12 }}><ServAvatar name={p.name} size={40} accent={item.accent || 'var(--clay)'} onTap={svMemberTap(ctx, p.pub)} /></div>
                  <button onClick={(e) => { if (e && e.stopPropagation) e.stopPropagation(); setPick(p); }} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, padding: '12px 12px 12px 12px', border: 'none', background: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', color: 'inherit' }}>
                  {/* A teammate with no pubkey is a NAME the steward typed, not an account. The swap reply
                      carries swapTo:'' for them — byte-identical to "ask my leader" — so they are never
                      contacted. Saying so here is the difference between a choice and a false promise. */}
                  <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 15 }}>{p.name}</div><div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{p.pub ? `On ${item.teamName}` : 'Not on the app — your leader will be asked instead'}</div></div>
                  {on ? <div style={{ width: 24, height: 24, borderRadius: 999, background: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={15} stroke={2.8} color="var(--on-clay)" /></div>
                    : <div style={{ width: 24, height: 24, borderRadius: 999, border: '2px solid var(--line)' }} />}
                  </button>
                </div>
              );
            })}
          </div>
          {/* Tell the truth in the toast too: an unlinked pick goes to the leader, so claiming we asked the
              person by name is a promise the app cannot keep. */}
          <button onClick={() => pick && doAsk(pick.pub, pick.pub ? `Asked ${pick.name.split(' ')[0]} to swap` : `Asked your leader — ${pick.name.split(' ')[0]} isn’t on the app`)} disabled={!pick} style={{ ...svPrimary(), background: pick ? 'var(--clay)' : 'var(--line)' }}>
            <Icon name="swap" size={18} color="#fff" /> {pick ? (pick.pub ? `Ask ${pick.name.split(' ')[0]} to swap` : 'Ask my leader instead') : 'Choose someone'}</button>
        </React.Fragment>
      ) : (
        <React.Fragment>
          <div style={{ textAlign: 'center', padding: '8px 8px 18px', color: 'var(--ink-3)', fontSize: 13.5, lineHeight: 1.5 }}>No teammates listed yet — your leader can still find cover.</div>
          <button onClick={() => doAsk('', 'Asked your leader for a swap')} style={svPrimary()}><Icon name="swap" size={18} color="#fff" /> Ask my leader for a swap</button>
        </React.Fragment>
      )}
    </BottomSheet>
  );
}

// ── manage a confirmed serving slot ──
function ManageSheet({ open, item, onClose, onSwap, ctx }) {
  if (!item) return null;
  const rows = [
    // CLOSE THE SHEET. The row this replaced ended `onClose()`; reusing the save chain dropped it, so the
    // sheet stayed open over a save that can take up to twelve seconds and the member tapped again — a
    // second file, and on a phone a second share sheet on top of the first. Close first, then save: the
    // toast lands at app level and is visible either way.
    { ic: 'calPlus', t: 'Add to my calendar', s: 'Download an event for your phone', go: () => { onClose(); svAddToCalendar(ctx, item); } },
    { ic: 'swap', t: 'Ask someone to swap', s: 'Send a friendly ask to a teammate', go: () => onSwap(item) },
    { ic: 'calendar', t: 'I’m away — take me off', s: 'Let your leader know you can’t make it', go: () => svRespond(ctx, item, 'decline', '', 'Taken off — thanks for letting us know', onClose) },
  ];
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="68%" z={70}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '4px 2px 16px' }}>
        <div style={{ width: 44, height: 44, borderRadius: 13, background: `color-mix(in oklab, ${safeCssColor(item.accent)} 15%, var(--surface))`, color: safeCssColor(item.accent), display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name={item.icon || 'hand'} size={23} /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>{item.teamName} · {item.role}</div>
          <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>{svParts(item.date).dow} {svParts(item.date).day} {svParts(item.date).mon} · {item.time}</div>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {rows.map(r => (
          <button key={r.t} onClick={r.go} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: 14, borderRadius: 15, cursor: 'pointer', textAlign: 'left', border: '1px solid var(--line)', background: 'var(--surface)', boxShadow: 'var(--shadow)', fontFamily: 'var(--font-ui)' }}>
            <div style={{ width: 38, height: 38, borderRadius: 11, background: 'var(--surface-2)', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name={r.ic} size={19} /></div>
            <div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 14.5 }}>{r.t}</div><div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{r.s}</div></div>
            <Icon name="chevR" size={17} color="var(--ink-3)" />
          </button>
        ))}
      </div>
    </BottomSheet>
  );
}

// ── set unavailable Sundays ──
function UnavailSheet({ open, onClose, ctx }) {
  const [sel, setSel] = useSv([]);
  const [busy, setBusy] = useSv(false);
  const [err, setErr] = useSv('');
  // LOAD WHAT THEY ALREADY SAID. This used to be `setSel([])`, and because the document is addressable —
  // every save replaces the whole array — opening to a blank slate meant that ticking one new Sunday deleted
  // every Sunday given before it. Measured on a real member: 13 + 27 Sep saved, then 20 Sep added, and the
  // stored record became 20 Sep alone. It also made cancelling impossible: you cannot untick what is not shown.
  const [had, setHad] = useSv(false);
  // `known` is what the CHURCH holds: null until the read answers, so the difference between "they hold
  // nothing" and "we could not ask" is visible rather than collapsed into an empty list.
  const [known, setKnown] = useSv(null);
  // ⚠ THE LOCAL COPY PAINTS FIRST, THEN THE CHURCH'S ANSWER CORRECTS IT — and the save is held until that
  // answer lands. The mirror was the ONLY source this sheet ever read, and an ordinary wipe destroys it; a
  // blank sheet plus one new date then REPLACED the church's whole list, deleting every date the member had
  // already given, from the rota, with a success toast. Audit finding, 2026-09-14.
  useSvE(() => {
    if (!open) return;
    const cur = ctx.getUnavailableDates ? ctx.getUnavailableDates() : [];
    setSel(cur); setHad(cur.length > 0); setErr(''); setBusy(false); setKnown(null);
    let live = true;
    Promise.resolve(ctx.readUnavailableDates ? ctx.readUnavailableDates() : { dates: cur, complete: true })
      .then((r) => {
        if (!live || !r) return;
        // ⚠ ONLY AN ANSWERED READ IS ALLOWED TO CHANGE WHAT IS ON SCREEN. A read nobody answered leaves the
        // sheet exactly as the mirror painted it and leaves `known` null, which is what blocks the save
        // below. Treating it as an empty list is the mistake that arms the replace-with-nothing.
        if (!r.complete) return;
        setKnown(r.dates);
        setSel(r.dates); setHad(r.dates.length > 0);
      })
      .catch(() => {});
    return () => { live = false; };
  }, [open]);
  const sundays = svNextSundays(6);
  const toggle = (iso) => setSel(s => s.includes(iso) ? s.filter(x => x !== iso) : [...s, iso]);
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="84%" z={70}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>When are you away?</div><IconBtn name="x" onClick={onClose} />
      </div>
      <p style={{ fontSize: 13.5, color: 'var(--ink-2)', margin: '0 0 16px', lineHeight: 1.5 }}>Tap the Sundays you can’t serve. Your leader won’t put you on the rota for these — no need to explain.</p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginBottom: 18 }}>
        {sundays.map(d => {
          const on = sel.includes(d.iso);
          return (
            <button key={d.iso} onClick={() => toggle(d.iso)} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: 12, borderRadius: 14, cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', border: on ? '2px solid var(--clay)' : '1px solid var(--line)', background: on ? 'color-mix(in oklab, var(--clay) 7%, var(--surface))' : 'var(--surface)', boxShadow: 'var(--shadow)' }}>
              <ServDateBlock iso={d.iso} accent={on ? 'var(--clay)' : 'var(--ink-3)'} tint={false} />
              <div style={{ flex: 1, fontWeight: 700, fontSize: 15 }}>{d.dow} {d.day} {d.mon}</div>
              <div style={{ width: 26, height: 26, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? 'var(--clay)' : 'transparent', border: on ? 'none' : '2px solid var(--line)' }}>{on ? <Icon name="check" size={16} stroke={2.8} color="var(--on-clay)" /> : null}</div>
            </button>
          );
        })}
      </div>
      {err ? <div style={{ marginBottom: 10, padding: '10px 12px', borderRadius: 11, background: 'color-mix(in oklab, var(--clay) 10%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 35%, transparent)', fontSize: 12.5, color: 'var(--clay-ink)', lineHeight: 1.45 }}>⚠ {err}</div> : null}
      {/* AWAIT, THEN SAY SO. This used to toast and close synchronously while the publish ran unwatched, so a
          refused write — a member marking themselves away before their church had approved them — looked
          exactly like a saved one. The sheet now stays OPEN on failure with their ticks intact, so nothing is
          lost and they can try again. Saving an EMPTY list is allowed when they had dates before: that is how
          an unavailability is cancelled, and there was previously no way to do it at all. */}
      <button onClick={async () => {
        if (busy) return;
        // ⚠ REFUSE TO SAVE OVER AN ANSWER WE NEVER GOT. Every save REPLACES the whole list, so writing while
        // this sheet is showing a list it could not confirm deletes whatever the church actually holds. A
        // read that nobody answered is not "you have told them nothing" — that conflation is what turned an
        // ordinary cache wipe into the rota losing two Sundays a member had already given. Audit 2026-09-14.
        if (known === null) {
          setErr('We couldn’t check what your church already has, so nothing was changed — saving now could ' +
                 'wipe dates you’ve already given. Check your connection and open this again.');
          return;
        }
        setBusy(true); setErr('');
        try {
          await ctx.setUnavailableDates(sel);
          // WITHDRAW ANY "I'LL SERVE" FOR A SUNDAY JUST MARKED AWAY. Both used to stand at once with nothing to
          // say so (sim 2026-10-02, item 47). Only an explicit yes is withdrawn (`_verdict === 'accept'`); a
          // slot the member was merely placed on, with no answer from them, is the leader's to move. It goes
          // through svRespond like every other answer, so a failed send is not thanked, and it runs AFTER the
          // away list saved, so a refused save leaves nothing half-done.
          const clash = (ctx.servConfirmed || []).filter(s => s && s._verdict === 'accept' && sel.includes(s.date));
          let withdrawn = 0;
          for (const s of clash) { try { if (await svRespond(ctx, s, 'decline', '')) withdrawn++; } catch (e) {} }   // a throw here must not be reported as "nothing was saved": the away list HAS saved
          const base = sel.length ? `Marked ${sel.length} ${sel.length === 1 ? 'Sunday' : 'Sundays'} away` : 'Cleared — you’re available again';
          const stuck = clash.length - withdrawn;
          ctx.toast(base
            + (withdrawn ? ` — and took you off ${withdrawn} ${withdrawn === 1 ? 'slot' : 'slots'} you’d said yes to` : '')
            + (stuck ? `${withdrawn ? '. But' : ', but'} couldn’t take you off ${stuck === 1 ? 'a slot' : stuck + ' slots'} you’d said yes to — do it from your Serving page` : ''));
          onClose();
        } catch (e) {
          // ⚠ "NOTHING WAS SAVED" IS A CLAIM, AND FOR ONE OF THE THREE OUTCOMES IT IS FALSE.
          // setUnavailable now attaches `reason` to what it throws (`_pubReason`, the shared classifier).
          // When nobody ANSWERED, the document is signed and on the wire and usually lands a moment later —
          // telling a member "nothing was saved" sends them to tell their leader out of band about Sundays
          // the rota already knows. Re-saving is safe: every save replaces the whole list at the fixed d-tag
          // `unavail:<me>` and `sel` has not changed, so pressing Save again writes exactly the same dates.
          // The local mirror is deliberately NOT written on this path, so reopening the sheet asks the church
          // and shows whatever it really holds — which is the right way for a member to settle it.
          setErr((e && e.reason === 'unconfirmed')
            ? 'We couldn’t confirm that reached your church — it may well have. Press Save again to be sure; ' +
              'it writes the same dates, not extra ones. Or close this and open it again to see what your church now has.'
            : 'That didn’t reach your church, so nothing was saved. ' +
              // ctx.joinState, NOT ctx.isPending — there is no such field, and reading it gave every member
              // the connection message even when the real reason was that their church had not admitted them
              // yet, which is the single most common cause of this failure.
              ((ctx.joinState && ctx.joinState.isPending) ? 'You’re still waiting to be approved — try again once you’re in.' : 'Check your connection and try again.'));
          setBusy(false);
        }
      }} disabled={busy || (!sel.length && !had)} style={{ ...svPrimary(), background: (sel.length || had) ? 'var(--clay)' : 'var(--line)', opacity: busy ? 0.6 : 1 }}>
        <Icon name="calCheck" size={18} color="#fff" /> {busy ? 'Saving…' : sel.length ? `Mark ${sel.length} away` : had ? 'Clear all' : 'Choose dates'}</button>
    </BottomSheet>
  );
}

// ════════════════ member month calendar: my serving + church events ════════════════
// Focused detail sheet for one event (opened from anywhere an event is tapped) — full details + RSVP,
// instead of dumping the member at the top of the Serving screen.
function EventDetail({ event, open, onClose, ctx }) {
  const e = event || {};
  const rsvps = ctx.myRsvps || {};
  return (
    // z ABOVE Overlay's 55. This sheet is opened from a group chat's "Upcoming in this group" strip, and a
    // chat room IS an Overlay (ui.jsx, zIndex 55) — so at the default z=50 the sheet mounted UNDERNEATH the
    // room the member was standing in. Measured 2026-08-17: elementFromPoint at the centre of the "Going"
    // button returned the chat composer. The tap looked like a dead control; the member could not RSVP to
    // their own group's event at all, and nothing on screen changed to suggest anything had happened.
    // Every other sheet in this file already passes 70-75 explicitly; this one took the default.
    <BottomSheet open={open} onClose={onClose} z={70}>
      {event ? (
        <div style={{ paddingBottom: 8 }}>
          {e.image ? <div style={{ width: '100%', height: 170, borderRadius: 16, overflow: 'hidden', marginBottom: 14 }}><img src={e.image} alt="" style={{ width: '100%', height: '100%', display: 'block', ...(window.eventImgStyle ? window.eventImgStyle(e.imgPos, e.imgZoom) : { objectFit: 'cover' }) }} /></div> : null}
          <div style={{ display: 'flex', gap: 13 }}>
            <ServDateBlock iso={e.date} accent={e.accent || 'var(--clay)'} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 21, lineHeight: 1.12 }}>{e.title || 'Event'}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, color: 'var(--ink-3)', fontWeight: 600, marginTop: 6, flexWrap: 'wrap' }}>
                {e.time ? <React.Fragment><Icon name="clock" size={14} color="var(--ink-3)" /> {e.time}</React.Fragment> : null}
                {e.where ? <React.Fragment>{e.time ? <span style={{ opacity: .5 }}>·</span> : null}<Icon name="pin" size={14} color="var(--ink-3)" /> {e.where}</React.Fragment> : null}
              </div>
            </div>
          </div>
          {e.blurb ? <p style={{ fontFamily: 'var(--font-read)', fontSize: 16, lineHeight: 1.6, color: 'var(--ink-2)', margin: '14px 0 4px', textWrap: 'pretty' }}>{e.blurb}</p> : null}
          {/* A NETWORK EVENT IS ONE-WAY (owner 2026-11-19): it says where it came from and offers no RSVP. */}
          {/* noRsvp: steward toggled "No RSVP" — hide the buttons entirely, same as a network event. */}
          {(e._network || e.noRsvp) ? (e._network ? <div style={{ marginTop: 14 }}><SvNetFrom e={e} /></div> : null) : <React.Fragment>
          <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.4px', textTransform: 'uppercase', color: 'var(--ink-3)', margin: '18px 0 9px' }}>Will you be there?{(e.recurring || e.seriesDate) ? <span style={{ textTransform: 'none', fontWeight: 600, letterSpacing: 0, color: 'var(--ink-3)' }}> · this repeats, so your answer covers every date</span> : null}</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {[['going', 'Going', 'var(--sage)'], ['maybe', 'Maybe', 'var(--gold)'], ['no', 'Can’t', 'var(--ink-3)']].map(([v, lbl, c]) => {
              const on = rsvps[e.id] === v;
              return <button key={v} onClick={async () => { if (ctx.setRsvp && await ctx.setRsvp(e.id, v)) onClose && onClose(); }} style={{ flex: 1, padding: '13px', borderRadius: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 14.5, border: on ? 'none' : '1px solid var(--line)', background: on ? c : 'var(--surface)', color: on ? (v === 'maybe' ? 'var(--midnight)' : '#fff') : 'var(--ink-2)' }}>{lbl}</button>;
            })}
          </div>
          </React.Fragment>}
        </div>
      ) : null}
    </BottomSheet>
  );
}
window.EventDetail = EventDetail;

const RSVP_WORD = { going: 'You’re going', maybe: 'You said maybe', no: 'You can’t make it' };
function svEventRsvpRow({ e, rsvps, ctx }) {
  if (e && e.noRsvp) return null;
  // ONE ANSWER PER SERIES, SHOWN HONESTLY. A weekly meeting is stored as a single event and expanded into a
  // card per date, but the RSVP doc is keyed on the event id alone (rsvp:<eventId>) — so an answer applies to
  // the WHOLE series, not one night. Members read the per-date cards as per-date RSVP and were surprised when
  // one "Going" lit every future card (25 at once, measured 2026-08-18). Per-occurrence RSVP is a real
  // data-model change (a dated d-tag + the relay's owner check + the read path); until that is built, the
  // truthful thing is to say the answer covers every date. `recurring`/`seriesDate` are set by expandEvents.
  const isSeries = !!(e && (e.recurring || e.seriesDate));
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      {isSeries ? <span style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 600 }}>every time</span> : null}
      <div style={{ flex: 1 }} />
      {/* SAY THE ANSWER IN WORDS. It existed only as a button fill colour, so three members across three
          rounds could not tell what they had chosen — before tapping, after tapping, or after a reload.
          Priyanka: "Going / Maybe / Can't read exactly the same in words." */}
      {/* ONLY THE THREE REAL ANSWERS. Clearing an answer publishes `'none'` (app.jsx: `next || 'none'`), and
          subscribeMyRsvps hydrates that raw value straight back — so a truthy test with "can't make it" as its
          final else stated a POSITIVE answer for someone who had just withdrawn one. Tap Going, tap it again to
          clear, reload: no button lit, and the row saying "You can't make it". The colour-only UI this replaced
          was correct here, which is the trap — the fix has to be at least as right as what it replaces. */}
      {RSVP_WORD[rsvps[e.id]] ? <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', marginRight: 2 }}>
        {RSVP_WORD[rsvps[e.id]]}
      </span> : null}
      {[['going', 'Going'], ['maybe', 'Maybe'], ['no', 'Can’t']].map(([v, lbl]) => {
        const on = rsvps[e.id] === v; const c = v === 'going' ? 'var(--sage)' : v === 'maybe' ? 'var(--gold)' : 'var(--ink-3)';
        return <button key={v} onClick={() => ctx.setRsvp(e.id, v)} aria-pressed={on}
          aria-label={lbl + (on ? ' — your answer' : '')}
          title={on ? 'Your answer: ' + lbl : 'Answer ' + lbl}
          style={{ padding: '7px 12px', borderRadius: 999, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, border: on ? 'none' : '1px solid var(--line)', background: on ? c : 'var(--surface)', color: on ? (v === 'maybe' ? 'var(--midnight)' : '#fff') : 'var(--ink-2)' }}>{lbl}</button>;
      })}
    </div>
  );
}

// Order of service for a serving slot — opened from the "you're serving" card. Read-only for members.
function RunsheetSheet({ open, item, onClose, ctx }) {
  const sheet = item ? (ctx.churchRunsheets || []).find(r => r.service === item.serviceId) : null;
  const items = (sheet && sheet.items) || [];
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="82%" z={72}>
      {item ? (
        <div style={{ paddingBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay)', marginBottom: 4 }}><Icon name="note" size={14} color="var(--clay)" /> ORDER OF SERVICE</div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20 }}>{item.service || 'Service'}</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 14 }}>{svParts(item.date).dow} {svParts(item.date).day} {svParts(item.date).mon}{item.time ? ' · ' + item.time : ''}</div>
          {items.length === 0 ? <div style={{ fontSize: 14, color: 'var(--ink-3)' }}>No run sheet for this service yet.</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              {items.map((it, i) => (
                <div key={i} style={{ display: 'flex', gap: 12, padding: '11px 13px', borderRadius: 13, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-sm)' }}>
                  <div style={{ width: 52, flexShrink: 0, fontSize: 12.5, fontWeight: 700, color: 'var(--ink-3)' }}>{it.time || ''}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14.5 }}>{it.title}{it.ccli ? <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--clay)', marginLeft: 7 }}>CCLI {it.ccli}</span> : null}</div>
                    {it.who ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 1 }}>{it.who}</div> : null}
                    {it.note ? <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 3 }}>{it.note}</div> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </BottomSheet>
  );
}

// compact "Order of service" link shown under a serving slot when its run sheet exists (upcoming list + calendar)
function RunsheetLink({ ctx, it, onOpen }) {
  const has = (ctx.churchRunsheets || []).some(r => r.service === it.serviceId && (r.items || []).length);
  if (!has) return null;
  return (
    <button onClick={() => onOpen(it)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, width: '100%', padding: '9px 12px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--clay)', fontWeight: 700, fontSize: 13, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>
      <Icon name="note" size={14} color="var(--clay)" /> Order of service
    </button>
  );
}

function MyMonth({ ctx, onManage, onRunsheet }) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todayIso = svIsoLocal(today);
  const [view, setView] = useSv(() => ({ y: today.getFullYear(), m: today.getMonth() }));
  const [sel, setSel] = useSv(todayIso);
  const serving = ctx.servConfirmed || [];
  const events = (ctx.churchEvents || []);
  const churchServices = (ctx.churchServices || []).filter(s => !s.calendarHidden);   // hide services the steward marked calendar-hidden
  const rsvps = ctx.myRsvps || {};

  // index by iso date
  const servBy = {}; serving.forEach(s => { (servBy[s.date] = servBy[s.date] || []).push(s); });
  const evBy = {}; events.forEach(e => { if (e.date) (evBy[e.date] = evBy[e.date] || []).push(e); });
  const svcBy = {}; churchServices.forEach(s => { if (s.date) (svcBy[s.date] = svcBy[s.date] || []).push(s); });

  const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const first = new Date(view.y, view.m, 1);
  const lead = (first.getDay() + 6) % 7;                 // Monday-first offset
  const dim = new Date(view.y, view.m + 1, 0).getDate(); // days in month
  const cells = []; for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= dim; d++) cells.push(d);
  while (cells.length % 7) cells.push(null);
  const step = (dir) => { let m = view.m + dir, y = view.y; if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; } setView({ y, m }); };

  const selServ = servBy[sel] || []; const selEv = evBy[sel] || []; const selSvc = svcBy[sel] || [];

  return (
    <React.Fragment>
      {/* month nav */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <button onClick={() => step(-1)} aria-label="Previous month" title="Previous month" style={{ width: 36, height: 36, borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink)' }}><Icon name="chevL" size={18} /></button>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18 }}>{['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][view.m]} {view.y}</div>
        <button onClick={() => step(1)} aria-label="Next month" title="Next month" style={{ width: 36, height: 36, borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink)' }}><Icon name="chevR" size={18} /></button>
      </div>
      {/* grid */}
      <div style={{ borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', padding: '14px 12px', marginBottom: 18 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', marginBottom: 6 }}>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <div key={i} style={{ textAlign: 'center', fontSize: 11, fontWeight: 700, color: 'var(--ink-3)' }}>{d}</div>)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 2 }}>
          {cells.map((d, i) => {
            if (!d) return <div key={i} />;
            const cur = iso(view.y, view.m, d);
            const hasServ = !!servBy[cur]; const hasEv = !!evBy[cur]; const hasSvc = !!svcBy[cur];
            const isToday = cur === todayIso; const isSel = cur === sel;
            return (
              <button key={i} onClick={() => setSel(cur)} style={{ aspectRatio: '1', border: isSel ? '1.5px solid var(--clay)' : '1px solid transparent', borderRadius: 12, cursor: 'pointer', background: isSel ? 'color-mix(in oklab, var(--clay) 9%, var(--surface))' : isToday ? 'var(--surface-2)' : 'transparent', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, fontFamily: 'var(--font-ui)', position: 'relative' }}>
                <span style={{ fontSize: 13.5, fontWeight: isToday || isSel ? 800 : 600, color: isToday ? 'var(--clay)' : 'var(--ink)' }}>{d}</span>
                <span style={{ display: 'flex', gap: 3, height: 6 }}>
                  {hasServ ? <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--sage)' }} /> : null}
                  {hasSvc && !hasServ ? <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--clay)' }} /> : null}
                  {hasEv ? <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--gold)' }} /> : null}
                </span>
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap', marginTop: 12, fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 600 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 7, height: 7, borderRadius: 999, background: 'var(--sage)' }} /> You’re serving</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 7, height: 7, borderRadius: 999, background: 'var(--clay)' }} /> Gathering</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 7, height: 7, borderRadius: 999, background: 'var(--gold)' }} /> Event</span>
        </div>
      </div>
      {/* selected-day detail */}
      <SectionLabel>{svParts(sel).dow} {svParts(sel).day} {svParts(sel).mon}{sel === todayIso ? ' · Today' : ''}</SectionLabel>
      {(selServ.length === 0 && selEv.length === 0 && selSvc.length === 0) ? (
        <div style={{ fontSize: 14, color: 'var(--ink-3)', padding: '6px 2px 4px', lineHeight: 1.5 }}>{(ctx.joinState && ctx.joinState.isPending) ? 'Hidden until you’re approved — not necessarily empty.' : 'Nothing on this day.'}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
          {selSvc.map((s, i) => (
            <div key={'svc' + i} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: 13, borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
              <div style={{ width: 40, height: 40, borderRadius: 12, background: 'color-mix(in oklab, var(--clay) 14%, var(--surface))', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="calCheck" size={20} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>{s.name || 'Gathering'}</div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 1 }}>{s.time || ''}{selServ.some(x => x.date === s.date) ? ' · you’re serving' : ''}</div>
              </div>
            </div>
          ))}
          {selServ.map(it => (
            <div key={it.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <button onClick={() => onManage(it)} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: 13, borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', width: '100%' }}>
              <div style={{ width: 40, height: 40, borderRadius: 12, background: `color-mix(in oklab, ${safeCssColor(it.accent, 'var(--sage)')} 15%, var(--surface))`, color: safeCssColor(it.accent, 'var(--sage)'), display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name={it.icon || 'hand'} size={20} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>Serving · {it.teamName}</div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 1 }}>{it.role} · {it.time}</div>
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#345c41', background: 'var(--sage-soft)', borderRadius: 999, padding: '4px 10px' }}>Confirmed</span>
            </button>
            <RunsheetLink ctx={ctx} it={it} onOpen={onRunsheet} />
            </div>
          ))}
          {selEv.map(e => (
            <div key={(e._networkPub || '') + e.id} style={{ borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', padding: 14 }}>
              <button onClick={() => ctx.openEvent && ctx.openEvent(e)} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4, width: '100%', border: 'none', background: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)' }}>
                <div style={{ width: 34, height: 34, borderRadius: 10, background: 'color-mix(in oklab, var(--gold) 15%, var(--surface))', color: 'var(--gold)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="calendar" size={18} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, lineHeight: 1.1 }}>{e.title}</span>
                    {e._network ? <SvNetFrom e={e} /> : null}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--ink-3)', fontWeight: 600, marginTop: 2 }}><Icon name="clock" size={12} color="var(--ink-3)" /> {e.time}{e.where ? <React.Fragment><span style={{ opacity: .5 }}>·</span> {e.where}</React.Fragment> : null}</div>
                </div>
                <Icon name="chevR" size={16} color="var(--ink-3)" />
              </button>
              {e._network ? null : svEventRsvpRow({ e, rsvps, ctx })}
            </div>
          ))}
        </div>
      )}
    </React.Fragment>
  );
}

// ════════════════ CHILDREN'S CHECK-IN — THE REGISTER A CLEARED WORKER READS ══════════════
// Slice 3 of reference/SCOPE-CHECKIN-SURFACES-2026-09-09.md, READ HALF ONLY. The first member-app surface for
// check-in: nothing in this app has ever read a check-in document. Data comes from
// Fellowship.subscribeCheckinRegister via ctx.checkinRegister — see that function for the chain.
//
// NOT BUILT HERE, and deliberately: the QR on the room door (the room code is still undecided — printed sheet
// versus rotating screen code), a parent checking their own child in (needs the guardian copy, which is not
// sealed yet, and a decision the owner has not taken), and checkout / manual release (slice 4).
//
// IT IS NOT THE BOUNDARY. The relay serves a record to a worker only when they are named in that session's
// envelope AND their clearance is live, and both are enforced on the box. Nothing on this screen may read as
// though it decided anything.
//
// AND IT MUST NEVER IMPLY A CHILD CANNOT BE CHECKED IN. reference/DOMAIN.md: "a ratio outside policy, a helper
// whose clearance has lapsed, a rota with a gap — none of these may stop a child being checked in." This view
// is read-only, so the discipline is that every empty state says what is TRUE and, where there is one, what to
// do — and one of those states is "nothing is wrong, your church has not issued keys yet".
//
// COPY DISCIPLINE, owner 2026-09-10: "cut down on the instructional copy in the ui itself. Use tool tips and
// help docs for this kind of information." So: a short label where the work happens, and the story behind
// ctx.openHelp('checkin-register'). A `title` attribute is NOT the answer — it is invisible on a touch screen
// and to a screen reader, and this product has already paid for that once (a pickup code labelled by `title`
// alone: "I couldn't tell which one is 'the' pickup code — I'd have read 9079 to a parent, but I was
// guessing"). The visible help button is the console's own pattern.
function svWhen(ts) {
  if (!Number.isFinite(ts)) return '';
  try {
    const d = new Date(ts * 1000);
    return SV_DOW[d.getDay()] + ' ' + d.getDate() + ' ' + SV_MON[d.getMonth()];
  } catch (e) { return ''; }
}
// A TIME OF DAY, for "Collected · 12:55". `in` and `out` on a check-in record are EPOCH SECONDS (the console
// writes `out: Math.floor(Date.now() / 1000)` at collection), and the first build of this row printed the
// integer: the Oppo showed "Collected · 1789084514" on 2026-09-11 while the console beside it said
// "out 12:55 AM". Same format as the console's fmtT, so the two screens agree about one collection.
function svClock(ts) {
  // ⚠ `> 0`, NOT JUST isFinite. `Number.isFinite(0)` is true, so `svClock(0)` painted "1:00 AM" and
  // `svClock(-1)` painted "12:59 AM" — an invented time. The ingest is `{ at: e.created_at || 0 }`, so a
  // record with no created_at reached here as 0, and on the check-in screens that time is the ONE thing a
  // worker is told to check against the person in front of her. An empty string falls back to wording that
  // claims nothing. Audit, 2026-09-14. (A real epoch second is ~1.7e9; nothing legitimate is near zero.)
  if (!Number.isFinite(ts) || ts <= 0) return '';
  try { return new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; }
}
// ONE HELP BUTTON, VISIBLE, with real text — the member app's ctx.openHelp deep link, styled as the app's other
// four help buttons are (screens-extras.jsx, the notifications one). Renders nothing if the host gave us no
// openHelp, rather than a dead control.
function KidsHelpLink({ ctx, label }) {
  if (!ctx || typeof ctx.openHelp !== 'function') return null;
  return (
    <button onClick={() => ctx.openHelp('checkin-register')} title={'Open the guide: ' + label}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: 'none', background: 'none', padding: 0, cursor: 'pointer',
        color: 'var(--clay-ink)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 'inherit', textDecoration: 'underline', textAlign: 'left' }}>
      <Icon name="book" size={13} color="currentColor" /> {label}
    </button>
  );
}
// ONE CHILD'S ROW. The pickup code is COVERED until it is asked for — see the note on `shown` in KidsRegister.
//
// CHECKOUT — slice C / §6 rule 5. The worker types the code the PARENT presents and the screen compares it
// to `rec.code`; a failed match is LOUD and writes nothing. The code the parent claims is NEVER shown back
// during entry (that would defeat the match), and the release is a SEPARATE document (ctx.checkinRelease),
// never a rewrite of the church's record (F-B). "Release by hand" records a manual collection distinctly —
// an ordinary Sunday (a dead phone, a grandparent), not an accusation (§7 / §10).
function KidsRow({ rec, ctx, open, onToggle }) {
  const code = String((rec && rec.code) || '');
  const [mode, setMode] = useSv('');            // '' | 'collect'
  const [entry, setEntry] = useSv('');
  const [busy, setBusy] = useSv(false);
  const [err, setErr] = useSv('');
  const release = async (manual) => {
    if (busy) return;
    setBusy(true); setErr('');
    let res;
    // `guardians` RIDES ALONG — STEP 2 of the parent surface. The release is a separate document (F-B: a
    // helper never rewrites the church's record), so a parent learns their child was checked out ONLY from a
    // release they can read; that needs the ['p'] tag and the ['gk'] copy, and both come from the guardians
    // this row names. Without it the parent's screen shows a child present for ever. The reader has already
    // normalised this list to 64-hex (subscribeCheckinRegister's openRec), and the writer normalises again.
    try { res = (ctx && ctx.checkinRelease) ? await ctx.checkinRelease({ session: rec.session, rel: rec.id, manual: !!manual, guardians: rec.guardians }) : { ok: false }; }
    catch (e) { res = { ok: false }; }
    setBusy(false);
    if (res && res.ok) { setMode(''); setEntry(''); }   // the collected row arrives from the relay and folds
    // ⚠ "NOTHING WAS WRITTEN" IS A CLAIM, AND IT WAS FALSE HALF THE TIME. `unconfirmed` means nobody
    // answered in time — the release is signed, on the wire, and may already have landed. Telling a worker
    // it did not save sends her to undo something that already worked. Same rule as the parent's card.
    else if (res && res.reason === 'unconfirmed') setErr('We couldn’t confirm that. They may already be checked out — look at the register before doing it again.');
    else setErr('That did not save — see the desk. Nothing was written.');
  };
  const confirmCode = () => {
    // COMPARED, never displayed to the wrong party; a failed match is LOUD (§6 rule 5).
    if (entry.trim() === code && code) release(false);
    else setErr('That code does not match. The child was NOT checked out.');
  };
  return (
    <div style={{ borderTop: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '11px 13px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, lineHeight: 1.15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rec.childName || 'Name not in this copy'}</div>
          {rec.out ? <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600, marginTop: 2 }}>Collected{svClock(rec.out) ? ' · ' + svClock(rec.out) : ''}{rec.manual ? ' · by hand' : ''}</div> : null}
        </div>
        {rec.out ? null : code ? (
          <button onClick={onToggle} aria-pressed={!!open}
            aria-label={open ? 'Hide the pickup code for ' + (rec.childName || 'this child') : 'Show the pickup code for ' + (rec.childName || 'this child')}
            style={{ flexShrink: 0, minWidth: 84, padding: '7px 11px', borderRadius: 11, border: '1px solid var(--line)', cursor: 'pointer',
              fontFamily: open ? 'var(--font-display)' : 'var(--font-ui)', fontWeight: 800, fontSize: open ? 17 : 13,
              letterSpacing: open ? '1.5px' : 0, background: open ? 'var(--surface-2)' : 'var(--surface)', color: open ? 'var(--ink)' : 'var(--ink-2)' }}>
            {open ? code : 'Show code'}
          </button>
        ) : (
          // A COPY WITH NO CODE IN IT IS NOT A CHILD WITH NO CODE. Say which of the two this is.
          <span style={{ flexShrink: 0, fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>No pickup code for this child</span>
        )}
        {rec.out ? null : (
          <button onClick={() => { setMode(m => (m === 'collect' ? '' : 'collect')); setErr(''); setEntry(''); }} aria-pressed={mode === 'collect'}
            style={{ flexShrink: 0, padding: '7px 11px', borderRadius: 11, border: '1px solid var(--line)', cursor: 'pointer', background: mode === 'collect' ? 'var(--surface-2)' : 'var(--surface)', color: 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13 }}>
            Check out
          </button>
        )}
      </div>
      {/* THE CHECKOUT PANEL. The worker enters the code the PARENT shows and the screen compares it. A
          mismatch is loud and writes nothing; "By hand" records a manual collection when a parent's phone is
          dead.
          ⚠ SAID EXACTLY: the code is not pre-filled or echoed INTO THIS PANEL — but the row's own "Show code"
          toggle above is still one tap away while the panel is open, so this is NOT a claim that a worker
          cannot see the code. It is not meant to be: reference/DOMAIN.md and design §10 — every gate here
          exists to keep OTHER people out of the register, never to police the church's own team. The match is
          a soft check that makes the ordinary pickup hard to get wrong, and "By hand" is the explicit,
          recorded way past it. An earlier version of this comment claimed the code "is not revealed here",
          which was true only of this panel and read as a boundary it is not (CLAUDE.md rule 4). */}
      {mode === 'collect' && !rec.out ? (
        <div style={{ padding: '0 13px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {code ? (
              <input value={entry} onChange={e => { setEntry(e.target.value.replace(/\D/g, '').slice(0, 6)); setErr(''); }} aria-label={'Enter the pickup code for ' + (rec.childName || 'this child')}
                inputMode="numeric" placeholder="Pickup code" style={{ width: 120, padding: '9px 11px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 15, letterSpacing: '2px', textAlign: 'center' }} />
            ) : null}
            {code ? (
              <button onClick={confirmCode} disabled={busy || !entry.trim()}
                aria-label={'Check ' + (rec.childName || 'this child') + ' out with this pickup code'}
                style={{ padding: '9px 13px', borderRadius: 11, border: 'none', cursor: (busy || !entry.trim()) ? 'default' : 'pointer', opacity: (busy || !entry.trim()) ? 0.5 : 1, background: 'var(--sage)', color: 'var(--on-accent, #fff)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13 }}>
                Confirm
              </button>
            ) : null}
            <button onClick={() => release(true)} disabled={busy} aria-label={'Check ' + (rec.childName || 'this child') + ' out by hand, without a code'}
              style={{ padding: '9px 13px', borderRadius: 11, border: '1px solid var(--line)', cursor: busy ? 'default' : 'pointer', background: 'var(--surface)', color: 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13 }}>
              By hand
            </button>
          </div>
          {err ? <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--danger, #b3261e)', lineHeight: 1.3 }}>{err}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
// A NEW PICKUP CODE — four random digits, shown to the worker and delivered to the parent's own phone. It is
// per-record and it is what releases the child, so it is RANDOM (unlike the room code, which names a session
// and admits nobody). Slice B / C.
function svNewCode() { return String(Math.floor(1000 + Math.random() * 9000)); }
// ── A WORKER CHECKS A CHILD IN — slice B, the write half of slice 3. ──────────────────────────────────────
// §7: most children have no phone, so the child is NAMED here at the desk; there is no account and no picker
// of the church's children (a worker's phone does not hold that list — the relay withholds it). She types the
// name, the app pre-fills the pickup code, and ctx.checkinAdd seals + publishes it. NO STICKER: the owner's
// decision of 2026-09-11 is that the code lives on the phones — the parent reads it off their own screen (the
// guardian copy) and the worker off the register — so nothing is written by hand. The code is still SHOWN at
// check-in, because a worker may have to read it aloud to a parent whose phone is dead; that is the same
// fallback the by-hand release exists for.
//
// IT FAILS LOUD (§8). ctx.checkinAdd returns { ok:false } when the relay refused the write or the network
// dropped mid-session; this says so and keeps the child OFF the register rather than showing them checked in
// when the room does not hold them. It never blocks a live worker — a refusal here is the relay's, not ours.
// HOW A PARENT IS NAMED ON THIS SCREEN. `name` is the church's sealed display name, opened on this phone
// like every other member's — and it is '' until that document has arrived. THAT MUST BE SAID, NOT PAPERED
// OVER: the name is what the worker confirms the pairing against, and a screen that quietly substituted a
// key fragment for a name would make an unresolved stranger look like a known family. So an unresolved
// arrival reads "Someone at the door (name not on this phone)" and the confirmation below says the same
// words back, which is an honest prompt to ask rather than a false reassurance.
function svArrivalName(a) {
  const n = String((a && a.name) || '').trim();
  return n;   // '' when the sealed name has not arrived — the two CALLERS word that case, see below
}
// The two places an unresolved parent is worded, kept apart because one is a sentence and one is a label
// inside a question, and a single string cannot read well as both. Neither invents a name: a screen that
// substituted a key fragment would make an unresolved stranger look like a known family.
// ⚠ AN UNRESOLVED ARRIVAL MUST STILL BE TELLABLE FROM ANOTHER ONE. Both of these used to collapse to a
// CONSTANT when the sealed name had not arrived — "Someone's arrived…" on every row, "the person who just
// arrived" in every confirmation. Two families at the door at once and the worker sees two identical rows
// and is asked two identical questions, so the one mitigation the no-typing design rests on ("name both
// sides", reference/PLAN-CHECKIN-NO-TYPING §3b) degrades to wallpaper at exactly the moment it is load-
// bearing: the measured risk is her tapping the wrong row and handing a child's name and pickup code to
// the wrong family. Audit item 12, 2026-09-14.
//
// THE ARRIVAL TIME IS THE DISCRIMINATOR, and it is deliberately not a key fragment. The note these two
// functions already carried is right — "a screen that substituted a key fragment would make an unresolved
// stranger look like a known family" — and a clock time cannot be mistaken for a name. It is also the one
// fact the worker can check against the person in front of her ("were you here just before the service
// started?"). `at` comes off the signed arrival, so it is not ours to invent either.
//
// It is NOT a complete answer and is not dressed up as one: two families arriving inside the same minute
// still read alike, which is why the panel below says so out loud when more than one arrival is unnamed.
function svArrivalLine(a) {
  const n = svArrivalName(a);
  if (n) return n + ' has arrived';
  const t = svClock(a && a.at);
  return t ? 'Someone arrived at ' + t + ' — their name hasn’t reached your phone yet'
           : 'Someone’s arrived — their name hasn’t reached your phone yet';
}
// ⚠ IS THIS QUESTION ACTUALLY ABLE TO TELL THIS FAMILY FROM ANOTHER ONE? Ask about the LABEL, which is what
// the worker reads, not about whether names have resolved. The first version of this counted UNNAMED
// arrivals, and the audit of 2026-09-14 showed that to be wrong in both directions:
//   · it fired on the SCAN path, where the family is picked by the pubkey off a signed arrival and there is
//     nothing to confuse — a warning on the one path carrying a cryptographic guarantee;
//   · it fired for two unnamed arrivals 45 minutes apart, which the clock time added by this very fix makes
//     plainly distinguishable;
//   · and it stayed SILENT for two families whose resolved names are both "Sarah", which is an ordinary
//     Sunday in a church whose sealed display names are first-name-only — two identical rows, one
//     confirmation reading "Milo → Sarah?", and nothing said.
// A warning that fires where there is no ambiguity is one the worker learns to tap through, which is item
// 12's own argument turned on its fix.
// ⚠ ASK WHETHER THE QUESTION CAN IDENTIFY ANYONE — NOT HOW SHE PICKED THE FAMILY.
// This used to be `!pending.bySig && svAmbiguous(...)`: suppressed entirely on the SCAN path, on the
// reasoning that a scan picks the family from a signed document rather than from her reading a row. The
// audit of 2026-09-15 took that apart, and the owner agreed. What is signed is the ARRIVAL; what SELECTS it
// is a pubkey read off a camera, and a QR can be photographed or copied. The design's answer to a forged
// code is precisely this confirmation — "a code naming a family that is not in front of her shows her the
// mismatch in words". THAT ANSWER NEEDS A NAME. With the name unresolved the panel reads "Milo → the person
// who arrived at 9:42?", which identifies nobody — and the warning was off as well, so she had neither.
//
// TWO CASES, ONE QUESTION. A TAP is her reading a row and choosing, so what matters is whether another row
// reads the same. A SCAN carries no reading at all, so what matters is whether the confirmation can name the
// person standing there. Either way: if this question cannot identify anyone, say so.
// It still does NOT cry wolf — a scan with a resolved name is silent, and so is a tap where every row reads
// differently. And it never blocks: design §10, nothing here stops a child reaching a room.
// Answers '' (the question is fine), 'same' (another row reads identically) or 'unnamed' (a scan whose
// family this phone cannot name). Two different situations need two different sentences: "another family
// reads the same" is wrong for a scan, and "their name hasn't reached your phone" is wrong for two
// families who are both called Sarah.
function svUnsure(queue, pending) {
  if (!pending) return '';
  const list = Array.isArray(queue) ? queue.filter(Boolean) : [];
  const me = list.find(a => a.pub === pending.guardian);
  if (!me) return '';
  if (pending.bySig) return svArrivalName(me) ? '' : 'unnamed';   // scanned: can it name the person at all?
  return svAmbiguous(queue, pending.guardian) ? 'same' : '';      // tapped: does another row read the same?
}
function svAmbiguous(queue, pub) {
  const list = Array.isArray(queue) ? queue.filter(Boolean) : [];
  const me = list.find(a => a.pub === pub);
  if (!me) return false;                       // no arrival behind this pairing — nothing to confuse it with
  const mine = svArrivalLabel(me);
  return list.some(a => a.pub !== pub && svArrivalLabel(a) === mine);
}
function svArrivalLabel(a) {
  const n = svArrivalName(a);
  if (n) return n;
  const t = svClock(a && a.at);
  return t ? 'the person who arrived at ' + t : 'the person who just arrived';
}
function KidsAddChild({ ctx, session, arrivals }) {
  const queue = Array.isArray(arrivals) ? arrivals : [];
  const [name, setName] = useSv('');
  const [code, setCode] = useSv(svNewCode);
  const [busy, setBusy] = useSv(false);
  const [msg, setMsg] = useSv(null);          // { ok:bool, text } after a submit
  // WHICH FAMILY THIS CHILD IS BEING CHECKED IN FOR — a pubkey off a SIGNED arrival, or '' for none.
  const [picked, setPicked] = useSv('');
  // …AND THE PAIRING THE WORKER HAS BEEN ASKED TO CONFIRM, held separately so the confirmation can only ever
  // name what was on screen when she was asked.
  const [pending, setPending] = useSv(null);  // { childName, guardian, label, bySig } | null
  // HOW THE FAMILY WAS CHOSEN, which decides whether the confirmation can be ambiguous at all. A SCAN picks
  // the family by the pubkey off a SIGNED arrival — the relay admitted that document from that pubkey's own
  // address — so the pairing is exact however alike two rows look, and warning there teaches the worker to
  // tap through a warning that is always wrong. A TAP is her reading a row and choosing, which is precisely
  // where two identical rows can go wrong. Audit of item 12's fix, 2026-09-14.
  const [bySig, setBySig] = useSv(false);
  // ── SCANNING THE PARENT'S CODE — §3b of reference/PLAN-CHECKIN-NO-TYPING-2026-09-11.md ───────────────────
  const [scanning, setScanning] = useSv(false);
  // QRScanner IS SINGLE-SHOT: its loop calls onResult once and stops rescheduling, relying on the caller to
  // remount it. Same nonce idiom as the sign-in scanner in app/identity.jsx, and without it a second scan
  // after a code that did not match would sit there doing nothing.
  const [scanNonce, setScanNonce] = useSv(0);
  const [scanned, setScanned] = useSv([]);    // the names off the last code that MATCHED a live arrival
  const pickedArrival = queue.find(a => a && a.pub === picked) || null;
  const write = async (childName, guardian) => {
    if (busy) return;
    setBusy(true); setMsg(null);
    let res;
    try { res = (ctx && ctx.checkinAdd) ? await ctx.checkinAdd({ session, childName, code: code.trim(), guardian: guardian || '' }) : { ok: false, reason: 'unavailable' }; }
    catch (e) { res = { ok: false, reason: 'threw' }; }
    setBusy(false);
    setPending(null);
    if (res && res.ok) {
      // A MOMENT, then cleared for the next child, with a fresh code. The row itself appears from the relay.
      setMsg({ ok: true, text: childName + ' checked in. Pickup code ' + code.trim() + '.' });
      setCode(svNewCode());
      // ONE CODE, TWO CHILDREN — §3b. When a scanned family has another child still to go in, the REST of the
      // names stay on screen and THE FAMILY STAYS PICKED, so the second child is one tap and still carries the
      // same signed arrival's guardian tag. Clearing `picked` here unconditionally (as this did before the
      // scan existed, correctly, because there was nothing to carry) would have written Ivy with NO guardian
      // link at all — silently, with the worker having done nothing wrong. Anything else clears exactly as it
      // did yesterday, and the arrival is re-checked against the live queue so a family that has left cannot
      // stay armed.
      const rest = scanned.filter(n => n !== childName);
      if (rest.length && guardian && queue.some(a => a && a.pub === guardian)) { setScanned(rest); setName(rest[0]); }
      else { setScanned([]); setName(''); setPicked(''); setBySig(false); }
    } else {
      // LOUD, and it does NOT clear the form — she tries again or takes the child to the desk.
      // ⚠ BUT NOT LOUDER THAN THE TRUTH. `unconfirmed` means nobody answered inside the ack window, not
      // that the write failed: the record is signed and on the wire and often lands a moment later. Telling
      // her "nothing was written" makes her check the child in AGAIN, which mints a second record and shows
      // the child TWICE on the parent's card. ⚠ CORRECTED by the audit of this fix: both rows carry the SAME
      // code (it is not regenerated on a retry), so either matches at collection — but collecting one leaves
      // the OTHER showing the child as still in the room for the rest of the window. The three answers, and
      // now four: `not-sent` (nothing left the phone) and `refused` (a box read it and said no) are SETTLED
      // and get the plain message; only `unconfirmed` is softened. The parent's card has worded these ways
      // since device finding F1.
      setMsg({ ok: false, text: (res && res.reason === 'unconfirmed')
        ? 'We couldn’t confirm that reached your church — it may well have. Check the register before checking them in again.'
        : 'That did not save — see the desk. Nothing was written.' });
    }
  };
  // ⚠ THE MITIGATION THIS SCREEN EXISTS TO CARRY. Checking in FROM AN ARRIVAL must never be a bare tap.
  // The measured risk, from the review that settled this design: two parents arrive at once, the worker taps
  // the wrong queue row, and a child's NAME and PICKUP CODE — the thing that releases them — go to the wrong
  // family. So an arrival-backed check-in asks for one confirmation that NAMES BOTH SIDES, "Milo → Sarah
  // Henderson?", and writes nothing until she answers it.
  //
  // A CHECK-IN WITH NO ARRIVAL IS UNCHANGED and is NOT confirmed: there is no pairing to confirm, and design
  // §10 is that nothing in this feature blocks a child reaching the room. A family with no app, a flat
  // battery, a grandparent — all still one tap, exactly as yesterday.
  const submit = async () => {
    const nm = name.trim();
    if (!nm || busy) return;
    if (pickedArrival) { setMsg(null); setPending({ childName: nm, guardian: pickedArrival.pub, label: svArrivalLabel(pickedArrival), bySig }); return; }
    await write(nm, '');
  };
  // ⚠ THE LOAD-BEARING RULE OF THE WHOLE NO-TYPING DESIGN, AND IT IS ENFORCED RIGHT HERE.
  //
  // The child's names come off the QR and are therefore UNAUTHENTICATED — exactly as the worker's typing is
  // today, and no worse. What makes that safe is the other half: `picked` is set ONLY to the pubkey of a
  // SIGNED ARRIVAL that is already in this session's queue, so the parent named in the confirmation below is
  // rendered from `svArrivalLabel(pickedArrival)` — a document the relay admitted only from that pubkey's own
  // address — and NEVER from the payload. parseArrivalQR discards every field but `g` and `c` for the same
  // reason: a QR that carried a name could put a stranger's name on a pairing, and this one cannot.
  //
  // SO A PHOTOGRAPHED OR FORGED CODE BUYS NOTHING A PERSON STANDING AT THE DESK DID NOT ALREADY HAVE. It
  // fills a name box. The worker still reads "Milo → Sarah Henderson?" off the signature and still answers
  // it, and a code naming a family that is not in front of her shows her the mismatch in words.
  //
  // AND SCANNING WRITES NOTHING. This sets three pieces of screen state and stops; the existing confirmation
  // and the existing ctx.checkinAdd are untouched below.
  const onScan = (text) => {
    setScanning(false);
    setScanNonce(n => n + 1);
    const F = window.Fellowship;
    // DEFAULT-DENY, AND IT NEVER THROWS. The payload came off a camera; see parseArrivalQR in
    // src/fellowship.src.js for what it refuses and why a throw here would blank the whole app.
    const p = (F && F.parseArrivalQR) ? F.parseArrivalQR(text) : null;
    if (!p) {
      setScanned([]);
      setMsg({ ok: false, text: 'That isn’t a check-in code. Type the child’s name instead.' });
      return;
    }
    // …MATCHED AGAINST THIS SESSION'S ARRIVALS AND NO OTHER'S. `queue` is the arrivals for THIS session — the
    // engine filters by session tag before it ever reaches this screen — so a code from the morning room
    // simply is not in this list and falls through to the line below. The cross-session refusal is that, not
    // a separate check that could be forgotten.
    const hit = queue.find(a => a && a.pub === p.g);
    if (!hit) {
      // CLEAR ANY EARLIER PICK. A failed scan must not leave a stale pairing armed under a fresh name: that
      // would be the "Milo → Sarah Henderson?" mitigation answering about the wrong family. Clearing can only
      // ever REMOVE a guardian tag, never invent one, so it is the safe direction.
      setScanned([]); setPicked(''); setBySig(false); setPending(null);
      setMsg({ ok: false, text: 'Nobody with that code has said they’re at this door. Type the child’s name instead.' });
      return;
    }
    setPicked(hit.pub); setBySig(true); setPending(null); setScanned(p.c); setName(p.c[0]); setMsg(null);
  };
  return (
    <div style={{ borderTop: '1px solid var(--line)', padding: '11px 13px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* THE ARRIVALS QUEUE — who has said they are at the door. A family is NOT dropped once one child is
          in: a parent with two children checks both in from one arrival, and a queue that emptied itself
          after the first would make the second look like a mistake. It says how many so far instead. */}
      {queue.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {queue.map(a => (
            // TAPPING A ROW BY HAND DROPS THE SCANNED NAMES. They belong to the code that picked the family
            // this row may not be — leaving them up would offer one family's children under another's name.
            <button key={a.pub} onClick={() => { setPicked(p => (p === a.pub ? '' : a.pub)); setBySig(false); setPending(null); setMsg(null); setScanned([]); }} aria-pressed={picked === a.pub}
              style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', textAlign: 'left', padding: '9px 11px', borderRadius: 12, cursor: 'pointer',
                border: '1px solid ' + (picked === a.pub ? 'var(--sage)' : 'var(--line)'), background: picked === a.pub ? 'color-mix(in oklab, var(--sage) 12%, var(--surface))' : 'var(--surface)' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14.5, color: 'var(--ink)' }}>{svArrivalLine(a)}</div>
                {a.checkedIn > 0 ? <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600, marginTop: 2 }}>{a.checkedIn === 1 ? '1 child checked in so far' : a.checkedIn + ' children checked in so far'}</div> : null}
              </div>
              <span style={{ flexShrink: 0, fontSize: 12.5, fontWeight: 800, color: picked === a.pub ? 'var(--sage)' : 'var(--ink-3)' }}>{picked === a.pub ? 'Selected' : 'Check in'}</span>
            </button>
          ))}
        </div>
      ) : null}
      {/* SCAN THE PARENT'S CODE — §3b. It fills the name box and picks the family off the SIGNED arrival; it
          writes nothing. QRScanner carries its own no-camera / camera-refused fallback (a paste box), and
          `onManual` makes that a real way through rather than an apology — but the whole control is optional
          anyway: the name box and "Check a child in" below it never move, and a child gets into the room with
          no scan, no code and no app at the other end. DOMAIN.md, "do not block". */}
      {scanning ? (
        <React.Fragment>
          <QRScanner key={scanNonce} onResult={onScan} onCancel={() => setScanning(false)}
            prompt="Point at the parent’s code" onManual={onScan} manualPrompt="Paste the parent’s code" />
          <button onClick={() => setScanning(false)}
            style={{ alignSelf: 'flex-start', padding: '8px 14px', borderRadius: 11, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', color: 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13 }}>
            Type the name instead</button>
        </React.Fragment>
      ) : (
        <button onClick={() => { setScanning(true); setMsg(null); }} disabled={busy}
          style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 7, padding: '8px 14px', borderRadius: 11, border: '1px solid var(--line)', cursor: busy ? 'default' : 'pointer', background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13 }}>
          <Icon name="qr" size={15} /> Scan the parent’s code</button>
      )}
      {/* TWO CHILDREN ON ONE CODE. The first is in the box already; the rest are one tap each, and each one
          still goes through the named confirmation and a pickup code of its own. Nothing chains itself. */}
      {scanned.length > 1 ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 700 }}>On this code:</span>
          {scanned.map(n => (
            <button key={n} onClick={() => { setName(n); setPending(null); setMsg(null); }}
              style={{ padding: '6px 11px', borderRadius: 999, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5,
                border: '1px solid ' + (name === n ? 'var(--sage)' : 'var(--line)'), background: name === n ? 'color-mix(in oklab, var(--sage) 12%, var(--surface))' : 'var(--surface)', color: 'var(--ink)' }}>{n}</button>
          ))}
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        {/* EDITING THE NAME CANCELS A CONFIRMATION THAT IS ALREADY ON SCREEN. `pending` freezes the pairing
            she was asked about, so without this the panel could read "Milo → Sarah Henderson?" over a box
            that now says "Yara" — and whichever she then believed, one of the two is wrong. */}
        <input value={name} onChange={e => { setName(e.target.value); setPending(null); }} placeholder="Child’s name" aria-label="Child’s name"
          style={{ flex: 1, minWidth: 0, padding: '9px 11px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'var(--font-ui)', fontSize: 14.5 }} />
        <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-label="Pickup code"
          inputMode="numeric" style={{ width: 68, padding: '9px 8px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 15, letterSpacing: '1.5px', textAlign: 'center' }} />
      </div>
      {/* THE NAMED PAIRING. Both names, in one sentence, before anything is written. Deleting this panel —
          or letting `submit` write straight through when an arrival is picked — is the mitigation removed,
          and a point-of-use test reddens for exactly that. */}
      {pending ? (
        <div style={{ borderRadius: 14, border: '1px solid var(--sage)', background: 'color-mix(in oklab, var(--sage) 10%, var(--surface))', padding: '11px 13px', display: 'flex', flexDirection: 'column', gap: 9 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 16, lineHeight: 1.25, color: 'var(--ink)' }}>{pending.childName + ' → ' + pending.label + '?'}</div>
          {/* ⚠ AND WHEN THE QUESTION CANNOT DISTINGUISH THEM, SAY SO RATHER THAN LOOK CONFIDENT. With two or
              more arrivals whose names have not reached this phone, "Milo → the person who arrived at 9:42?"
              may name either of them, and a confirmation that reads as certain is worse than none: it
              launders a guess into a checked pairing. It does NOT block — design §10, nothing in this
              feature stops a child reaching a room — it hands the check back to the one person who can
              actually make it, who is standing at the desk. */}
          {svUnsure(queue, pending) === 'same' ? (
            <div style={{ fontSize: 12.5, lineHeight: 1.45, color: 'var(--ink-2)', fontWeight: 600 }}>
              Another family here reads exactly the same on this screen, so this question can’t tell them
              apart. Ask before you tap.
            </div>
          ) : svUnsure(queue, pending) === 'unnamed' ? (
            <div style={{ fontSize: 12.5, lineHeight: 1.45, color: 'var(--ink-2)', fontWeight: 600 }}>
              Their name hasn’t reached your phone, so this question can’t tell you whose code you scanned.
              Ask before you tap.
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button onClick={() => write(pending.childName, pending.guardian)} disabled={busy}
              style={{ padding: '8px 14px', borderRadius: 11, border: 'none', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.5 : 1, background: 'var(--sage)', color: 'var(--on-accent, #fff)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13.5 }}>
              Yes, check in
            </button>
            <button onClick={() => setPending(null)} disabled={busy}
              style={{ padding: '8px 14px', borderRadius: 11, border: '1px solid var(--line)', cursor: busy ? 'default' : 'pointer', background: 'var(--surface)', color: 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13.5 }}>
              No, go back
            </button>
          </div>
        </div>
      ) : null}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <button onClick={submit} disabled={!name.trim() || busy || !!pending}
          style={{ padding: '8px 14px', borderRadius: 11, border: 'none', cursor: (!name.trim() || busy || !!pending) ? 'default' : 'pointer', opacity: (!name.trim() || busy || !!pending) ? 0.5 : 1,
            background: 'var(--sage)', color: 'var(--on-accent, #fff)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13.5 }}>
          {busy ? 'Checking in…' : 'Check a child in'}
        </button>
        {msg ? (
          <span style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.3, color: msg.ok ? 'var(--sage)' : 'var(--danger, #b3261e)' }}>{msg.text}</span>
        ) : null}
      </div>
    </div>
  );
}
function KidsRegister({ ctx }) {
  const reg = (ctx && ctx.checkinRegister) || {};
  const sessions = Array.isArray(reg.sessions) ? reg.sessions : [];
  // ── WHAT A WORKER'S PHONE SHOWS OF A PICKUP CODE ────────────────────────────────────────────────────────
  // ONE CODE AT A TIME, COVERED UNTIL ASKED FOR, and revealing one covers the last. `rec.code` is what
  // releases a child: CheckoutModal in the console matches on it and slice 4 will match on it here. A
  // register that paints every code down the screen is a phone lying face-up on a table in a room full of
  // people, or held up over a shoulder — and a worker needs exactly one of them at a time, for the family in
  // front of them.
  //
  // IT IS NOT A GATE. One tap, no confirmation, no PIN, nothing to fail: DOMAIN.md's "do not block" means this
  // must never be the reason somebody cannot do their job. It resets on its own because this component
  // unmounts when the tab changes, so walking away from the screen covers the code again.
  const [shown, setShown] = useSv('');
  // WHETHER THIS TAB EXISTS AT ALL is decided in ServingScreen from the same three fields; kept here beside
  // the states it selects so the two cannot drift.
  const nothingKnown = !reg.cleared && !reg.notYet && !reg.withdrawn && !(reg.keysHeld > 0);
  if (nothingKnown) return null;
  return (
    <React.Fragment>
      <SectionLabel>Children’s check-in</SectionLabel>

      {/* THE ONE LINE ABOUT MY OWN CLEARANCE. Three states, not two — and the third is not decoration. The
          console shipped this as a binary on 2026-09-10 and told a churchwarden four times over that a
          clearance she had just granted for NEXT SUNDAY had already "Ended". A window entirely in the future
          is not live and has not ended. */}
      {reg.notYet ? (
        <div style={{ borderRadius: 16, background: 'var(--surface-2)', border: '1px solid var(--line)', padding: '12px 14px', marginBottom: 14, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
          <b style={{ color: 'var(--ink)' }}>Your clearance starts {svWhen(reg.from)}.</b>{' '}
          Nothing to do until then.
        </div>
      ) : reg.lapsed ? (
        /* DOMAIN.md: "say a key has expired, do not lock someone out of a room mid-session". So this says it
           and changes nothing — every record this phone can already open stays on the screen below. */
        <div style={{ borderRadius: 16, background: 'var(--surface-2)', border: '1px solid var(--line)', padding: '12px 14px', marginBottom: 14, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
          <b style={{ color: 'var(--ink)' }}>Your clearance ended {svWhen(reg.until)}.</b>{' '}
          New records will stop reaching this phone.
        </div>
      ) : reg.withdrawn ? (
        /* WITHDRAWN. Device finding D3, 2026-09-11: the register stayed on a withdrawn helper's phone through a
           resume and a cold start, and nothing said so. The owner's decision the same day: a withdrawal EMPTIES
           the phone (subscribeCheckinRegister drops the envelope and the records from memory and from the cache),
           and this line says both halves — the clearance is gone, and so is the register. Should anything still
           be held (a record that raced in before the purge), it is listed below as it would be under a lapsed
           clearance; the copy does not claim otherwise. */
        <div style={{ borderRadius: 16, background: 'var(--surface-2)', border: '1px solid var(--line)', padding: '12px 14px', marginBottom: 14, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
          <b style={{ color: 'var(--ink)' }}>Your church has ended your access to children’s check-in.</b>{' '}
          {reg.keysHeld > 0 ? 'What is below is what this phone still held; nothing new will reach it.' : 'The list has been cleared from this phone.'}
        </div>
      ) : null}

      {/* CLEARED — AND LIVE, WHICH IS THE HALF THAT WAS MISSING — AND NO KEY HAS BEEN ISSUED. Today this is the commonest state there is, and NOTHING IS
          WRONG: a console mints session keys only while an owner console is open, so a church whose console
          stays shut has cleared helpers holding no keys. Before this screen existed that state was invisible
          from a phone, and the console's own panel was measured claiming the opposite. */}
      {reg.cleared && reg.keysHeld === 0 ? (
        <div style={{ borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', padding: '15px 16px', fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>
          <b style={{ color: 'var(--ink)' }}>You’re cleared, but this room isn’t ready yet.</b>{' '}
          Your church sets that up — nothing for you to do.
        </div>
      ) : null}

      {/* ONE CARD PER SESSION THIS PHONE HOLDS A KEY FOR. A session with no rows is shown too: "nobody has
          arrived yet" and "you hold no key for this room" are different things, and a card that only appeared
          once it had a child in it could never say the first. */}
      {sessions.map(sn => (
        <div key={sn.session} style={{ borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', overflow: 'hidden', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '13px 14px' }}>
            <div style={{ width: 34, height: 34, borderRadius: 10, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="child" size={18} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, lineHeight: 1.1 }}>{svWhen(sn.from) || 'This session'}</div>
              {/* COUNT WHO IS IN THE ROOM, NOT WHO HAS BEEN THROUGH IT. "1 checked in" over a row reading
                  "Collected" was the header the Oppo showed after the only child had gone home. */}
              <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 600, marginTop: 2 }}>{sn.rows.filter(r => !r.out).length} checked in{sn.rows.some(r => r.out) ? ' · ' + sn.rows.filter(r => r.out).length + ' collected' : ''}</div>
            </div>
            {/* THE ROOM CODE — slice A. A short numeric name for this session, the same number the printed sheet
                shows and a parent types; it CARRIES NO AUTHORITY (roomCode is a digest of the session id and
                nothing secret), so it is shown openly, unlike the per-child pickup code. It lets a worker
                confirm she is looking at the right session and read it aloud. `roomClash` warns when two of the
                sessions this phone holds share four digits, so nobody confirms the wrong room back. */}
            {sn.roomCode ? (
              <div style={{ flexShrink: 0, textAlign: 'right' }}>
                <div style={{ fontSize: 10.5, color: 'var(--ink-3)', fontWeight: 700, letterSpacing: '0.5px', textTransform: 'uppercase' }}>Room code</div>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 18, letterSpacing: '2px', color: 'var(--ink)' }}>{sn.roomCode}</div>
                {sn.roomClash ? <div style={{ fontSize: 10.5, color: 'var(--clay-ink)', fontWeight: 700, marginTop: 1 }}>shared — name the room</div> : null}
              </div>
            ) : null}
          </div>
          {sn.rows.length
            ? sn.rows.map(r => (
                <KidsRow key={r.id} rec={r} ctx={ctx} open={shown === r.id} onToggle={() => setShown(v => (v === r.id ? '' : r.id))} />
              ))
            : <div style={{ borderTop: '1px solid var(--line)', padding: '13px 14px', fontSize: 13.5, color: 'var(--ink-3)', lineHeight: 1.5 }}>Nobody has been checked in yet.</div>}
          {/* CHECK A CHILD IN — slice B. Only when the clearance is LIVE: a lapsed key still shows the register
              (DOMAIN.md, do not lock someone out mid-session) but the relay would refuse a new write, so the
              form is not offered on a clearance that has ended or not started. It never gates a live worker. */}
          {reg.cleared ? <KidsAddChild ctx={ctx} session={sn.session} arrivals={sn.arrivals} /> : null}
        </div>
      ))}

      {/* SERVED, AND THIS PHONE CANNOT OPEN IT. "Refused" and "served but unreadable" are different failures
          and look nothing like each other from a phone — both scope docs say so in those words — so this is
          its own state and it says the register is not empty. A record carries the worker's copy in a ['ck']
          tag only if the console held that session's key when it wrote it; publishCheckin OMITS the copy
          rather than refusing to write, because nothing may block a check-in. */}
      {reg.unreadable > 0 ? (
        <div style={{ borderRadius: 20, background: 'var(--surface-2)', border: '1px solid var(--line)', padding: '14px 16px', marginBottom: 14, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>
          {/* ONE EXPRESSION, NOT THREE NODES. `{n} record{n === 1 ? '' : 's'}` renders correctly and makes
              glued() — the guard that catches the JSX newline trap — report a false junction at "record][s",
              which trains a reader to ignore it. The count and its plural are one string instead. */}
          <b style={{ color: 'var(--ink)' }}>{reg.unreadable + (reg.unreadable === 1 ? ' child is' : ' children are') + ' checked in that you can’t see.'}</b>{' '}
          They were added before you had access. The list isn’t empty.
        </div>
      ) : null}

      {/* A KEY HELD, AND THIS SESSION IS NOT ONE OF THEM. Counted, never opened, never listed — a red-team
          pass on 2026-09-10 found that trying each held key in turn hands a MORNING register to an EVENING
          helper, so a record is only ever offered the key its own session tag names. */}
      {reg.foreign > 0 ? (
        <div style={{ borderRadius: 20, background: 'var(--surface-2)', border: '1px solid var(--line)', padding: '14px 16px', marginBottom: 14, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>
          <b style={{ color: 'var(--ink)' }}>{reg.foreign + (reg.foreign === 1 ? ' child is' : ' children are') + ' in another room.'}</b>{' '}
          You don’t have access to that one.
        </div>
      ) : null}

      {/* ONE HELP LINK, ONCE, AT THE FOOT. It began as one per banner, and the test that resolves the article
          id caught the consequence: a clearance that starts next Sunday is BOTH "not yet" and "no keys", so
          two identical links rendered a few lines apart. One link for the pane is also the shorter answer to
          the copy cull — the states say what is true, and the whole story is one tap away from all of them. */}
      <div style={{ fontSize: 13, color: 'var(--ink-3)', padding: '2px 2px 6px' }}>
        <KidsHelpLink ctx={ctx} label="How check-in works" />
      </div>
    </React.Fragment>
  );
}

// ════════════════════════ MAIN OVERLAY ════════════════════════
// ── NETWORKS IN WHAT'S HAPPENING (member step 1, owner decisions 2026-11-19; reference/DOMAIN.md) ─────────────────────────────────────────
// "🌐 from <short name>": the tag on a network event wherever a member meets it (Events, Calendar, the event sheet). Its NAME is the network's
// short name, read only from a profile the network key signed (app/app.jsx netProfileOf).
function SvNetFrom({ e }) {
  return <span data-testid="net-from" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 700, color: 'var(--clay-ink)', background: 'var(--clay-soft)', borderRadius: 999, padding: '1px 8px', whiteSpace: 'nowrap', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>{'🌐 from '}<bdi>{(e && e._network) || 'Network'}</bdi></span>;   /* <bdi>: a network-chosen name cannot reorder the text around it */
}
function svNetAgo(ts) {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - (ts || 0));
  if (s < 3600) return s < 120 ? 'just now' : Math.floor(s / 60) + ' min ago';
  if (s < 86400) { const h = Math.floor(s / 3600); return h + (h === 1 ? ' hour ago' : ' hours ago'); }
  const d = Math.floor(s / 86400);
  if (d < 14) return d === 1 ? 'yesterday' : d + ' days ago';
  try { return new Date(ts * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); } catch { return d + ' days ago'; }
}
// The tab body: one joined network's home. `t` is one entry of ctx.netTabs (app/app.jsx), which exists only with the Networks switch on, for a
// church that joined, for a member this church has NOT marked a child, and only once that answer has loaded.
function NetworkTab({ t, ctx }) {
  const initials = (String(t.name || t.title || 'N').split(/\s+/).filter(Boolean).map(w => Array.from(w)[0]).join('').slice(0, 2) || 'N').toUpperCase();
  const today = svTodayIso();
  const upcoming = (t.events || []).filter(e => e && (e.date || '') >= today).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const churchName = (ctx.church && ctx.church.name) || '';
  return (
    <div data-testid="network-tab">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <div style={{ width: 44, height: 44, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in oklab, var(--clay) 14%, var(--surface))', color: 'var(--clay)', fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 15 }}>{initials}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, lineHeight: 1.15 }}><bdi>{t.name || t.title}</bdi></div>
          {/* "N churches" is left out: the member app has no honest count of who joined (only the network key can read that). */}
          {churchName ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 600 }}>{churchName} is a member</div> : null}
        </div>
      </div>
      {t.state === 'locked' ? (
        <div data-testid="net-locked" style={{ borderRadius: 18, padding: 16, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 14, lineHeight: 1.5, color: 'var(--ink-2)' }}>
          Waiting for your church to share it with you. Updates from {t.title} will appear here on their own.
        </div>
      ) : t.state !== 'ready' ? (
        <div style={{ fontSize: 14, color: 'var(--ink-3)', padding: '8px 2px' }}>Looking for updates…</div>
      ) : (
        <React.Fragment>
          {/* TODO (Networks step 2): "Pray this week" -- the posts whose label is a prayer label. Labels do not exist yet (they travel
              inside the sealed post, customisable by the network steward), so this section is deliberately absent rather than guessed. */}
          <SectionLabel>Updates</SectionLabel>
          {(t.announcements || []).length ? (
            <div style={{ borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', marginBottom: 22 }}>
              {t.announcements.map((a, i) => (
                <div key={a.id || i} data-testid="net-update" style={{ padding: '13px 15px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 700 }}>{svNetAgo(a.ts)}</div>
                  <div style={{ fontFamily: 'var(--font-read)', fontSize: 15, lineHeight: 1.5, color: 'var(--ink)', marginTop: 3, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.text}</div>
                </div>
              ))}
            </div>
          ) : <div style={{ fontSize: 14, color: 'var(--ink-3)', padding: '4px 2px 22px' }}>No updates yet.</div>}
          <SectionLabel>Coming up</SectionLabel>
          {upcoming.length ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {upcoming.map(e => (
                <button key={e.id} data-testid="net-event" onClick={() => ctx.openEvent && ctx.openEvent(e)} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: 14, borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', color: 'var(--ink)' }}>
                  <ServDateBlock iso={e.date} accent="var(--clay)" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5 }}>{e.title}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 600, marginTop: 2 }}>{[e.where, e.time].filter(Boolean).join(' · ')}</div>
                  </div>
                </button>
              ))}
            </div>
          ) : <div style={{ fontSize: 14, color: 'var(--ink-3)', padding: '4px 2px' }}>Nothing coming up yet.</div>}
          {/* "Churches in the network" comes in step 2 (the directory, with each church's town and a hide option). */}
        </React.Fragment>
      )}
    </div>
  );
}

function ServingScreen({ open, onClose, ctx, docked }) {
  const [tab, setTab] = useSv('serving');
  const [sheet, setSheet] = useSv(null);   // { kind, item }
  const [swapHidden, setSwapHidden] = useSv({});
  const [rosterOpen, setRosterOpen] = useSv(false);
  // Rota cards: only the member's EXPLICIT choices, keyed by service id. The default (first card open) is derived at render.
  const [rotaOpen, setRotaOpen] = useSv({});
  const tabEls = React.useRef({});
  useSvE(() => { if (open) { setTab(ctx.servingTab || 'serving'); setSheet(null); setRosterOpen(false); setRotaOpen({}); } }, [open]);
  // ONE place decides where the strip is scrolled: whenever the selected tab changes, for any reason.
  // The click handler used to own this, so the one path that most needs it never got it — Today's
  // openServing('care') deep link from the "you're being cared for" banner opened with the selected tab
  // off the right edge, which is the exact symptom the scroll was added to fix. block:'nearest' keeps
  // this horizontal; measured, no ancestor and no window scroll moves.
  // MAY I SEE THE CHURCH'S ROTA? The relay is what enforces this; the tab honours it so a member is never
  // offered a screen the relay will refuse to fill. An empty screen with no explanation is the failure class
  // this codebase keeps re-learning — it reads as "the app is broken" or "the church is dead", and it was the
  // single most common report in the round of 2026-08-18.
  //
  // Default open, and open whenever the answer is unknown: every church that predates this setting has no
  // document, and a relay that simply never answers must not be able to hide a rota nobody chose to hide.
  // 'team' is resolved against the rosters the member can already read — the same list the relay gates on.
  const rotaVisibility = ctx.rotaVis || 'church';
  const onAServingRoster = (ctx.churchRosters || []).some(r => ((r && r.people) || []).some(p => p && p.pub && ctx.myPubkey && p.pub === ctx.myPubkey));
  // Only the two KNOWN narrow settings narrow anything; every other value — absent, unrecognised, garbled,
  // or written by a newer console — reads as open, which is exactly how the relay falls back (gateway.mjs,
  // the ROTA_VIS ingest). Written the other way round, as `=== 'church' || …`, an unknown value hid the tab
  // while the relay went on serving the document: the rota would vanish for a reason invisible from either
  // side. That is what the first draft of this line did.
  const canSeeRota = rotaVisibility === 'stewards' ? false : rotaVisibility === 'team' ? onAServingRoster : true;
  // A tab that stops being available while it is OPEN must not leave the screen on a branch that no longer
  // renders — the steward can narrow the rota mid-session, and the member would be left looking at a tab
  // strip with nothing selected. Snap back to Serving, which is always there.
  useSvE(() => { if (open && tab === 'rota' && !canSeeRota) setTab('serving'); }, [open, tab, canSeeRota]);
  useSvE(() => {
    if (!open) return;
    const el = tabEls.current[tab];
    if (!el || !el.scrollIntoView) return;
    try {
      const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: still ? 'auto' : 'smooth' });
    } catch (err) {}
  }, [tab, open]);
  const pending = ctx.servPending || [];
  const swapView = svSwapView(ctx);
  // C-4: a request sealed under a church name key this phone does not hold yet arrives carrying `_locked`
  // and nothing else — no date, role or team. Its card would be empty fields over a Yes/No pair answering a
  // question the member cannot read, so render a count instead. `pending` itself keeps them: the tab badge
  // and the "nothing waiting" state must both still know something IS waiting.
  const pendingOpen = pending.filter(r => !(r && r._locked));
  const pendingLocked = pending.filter(r => r && r._locked);
  const upcoming = ctx.servConfirmed || [];
  const declined = ctx.servDeclined || [];
  const next = ctx.servNext;
  const events = ctx.churchEvents || [];
  const rsvps = ctx.myRsvps || {};
  const myTeams = svMyTeams(ctx);
  const nextRoster = next ? svServiceRoster(ctx, next.serviceId) : [];
  // practical-care commitments: the days I signed up to help, surfaced alongside my serving
  const careMine = (() => {
    const mp = ((ctx.care && ctx.care.myPub) || '').toLowerCase(); if (!mp) return [];
    const needs = (ctx.care && ctx.care.needs) || [];
    return ((ctx.care && ctx.care.slots) || []).filter(s => (s.pubkey || '').toLowerCase() === mp)
      .map(s => ({ iso: s.isoDate, note: s.note || '', need: needs.find(n => n.id === s.needId) })).filter(x => x.need && x.iso)
      .sort((a, b) => (a.iso || '').localeCompare(b.iso || ''));
  })();
  // The Care tab is also the permanent home for a live safety check's "I'm safe / I need help" — which is what
  // lets the Today banner be dismissible. The safety check rides on this same toggle: care off = no check at all.
  const careOn = !!(ctx.care && ctx.care.settings && ctx.care.settings.enabled);
  // A TAB CAN VANISH WHILE YOU ARE STANDING ON IT. A member sitting on Serving -> Care when a steward switches
  // Practical care off kept `tab === 'care'`, found no matching tab, and rendered NOTHING: an empty pane with
  // no tab selected and no clue what to press. Measured on the OPPO, 2026-08-27 — no tab carried aria-selected,
  // none was highlighted, and the only text on screen belonged to the Today screen underneath. It recovers by
  // itself the moment the tab comes back, so the state is stuck rather than corrupt, which is exactly the
  // silent-blank class this project keeps meeting. Fall back to the first tab that still exists.
  // ── AND THE KIDS TAB, WHICH MOST PEOPLE NEVER SEE ────────────────────────────────────────────────────────
  // Slice 3's worker view. It appears only for somebody the church has CLEARED for children's check-in, or
  // whose phone already holds a session key — and its absence is the honest answer for everybody else, not a
  // gap. A parent persona hunted this whole app on 2026-09-10 and found no check-in anywhere, and the finding
  // was that the absence is CORRECT and, critically, that there were no dead ends: no menu item leading
  // nowhere, no empty "No check-ins today" state, nothing implying check-in should be there. A tab that
  // existed for the congregation would be exactly that dead end.
  //
  // THREE FIELDS, one of which is `notYet`, so a clearance granted for NEXT Sunday shows the tab and says so
  // rather than hiding until the morning — and `keysHeld` is in there on its own so a worker whose clearance
  // has since ENDED keeps the tab while their phone still holds a key. DOMAIN.md: do not lock someone out of a
  // room mid-session. KidsRegister derives the same conjunction beside the states it selects.
  //
  // A LAPSED CLEARANCE WITH NO KEYS SHOWS NOTHING, and that is a choice: there is neither anything to read nor
  // anything to do, and a tab reading "ended in June" for the rest of the year is the clutter the copy cull of
  // 2026-09-10 was about.
  const _ckReg = ctx.checkinRegister || {};
  // `withdrawn` keeps the tab too: a withdrawal now empties the phone (owner 2026-09-11), so without it the tab
  // would simply vanish and a worker would read that as the app breaking. The tab stays to say what happened.
  const kidsOn = !!(_ckReg.cleared || _ckReg.notYet || _ckReg.withdrawn || (_ckReg.keysHeld > 0));
  // PER-CHURCH FEATURE VISIBILITY (church.features; default-on). A steward hides serving/rota or events/calendar
  // from the member app in Settings → Congregation → Features. Serving AND Rota ride on `rota`; Events AND
  // Calendar ride on `calendar`. Unset means on, so an existing church is unchanged. Kids and Care keep their
  // own gates (checkin / meals) above.
  const _svFeat = (ctx.church && ctx.church.features) || {};
  const rotaOn = _svFeat.rota !== false;
  const calOn = _svFeat.calendar !== false;
  // NETWORK TAB(S), LAST (Networks member step 1, owner 2026-11-19): one per network this church joined, titled with its short name. ctx.netTabs
  // is empty unless the switch is on, the church joined, and the member is cleared as not a child (app/app.jsx netCleared); the switch is
  // checked here too so a stray ctx can never paint one. NOT gated on `calendar`: a church that hid its calendar still receives its network.
  const _netTabs = window.NETWORKS_ENABLED === true ? (ctx.netTabs || []) : [];
  const _tabs = [...(rotaOn ? [['serving', 'My Serving', 'hand']] : []), ...(rotaOn && canSeeRota ? [['rota', 'Rota', 'users']] : []), ...(kidsOn ? [['kids', 'Kids', 'child']] : []), ...(calOn ? [['events', 'Events', 'calendar']] : []), ...(calOn ? [['calendar', 'Calendar', 'calCheck']] : []), ...(careOn ? [['care', 'Care', 'heart']] : []), ..._netTabs.map(t => [t.key, t.title, 'globe'])];
  // Looking at a network's tab is what marks its updates read (the Today line and the dot go). New arrivals while it is open are marked too.
  const _netOn = _netTabs.find(t => t.key === tab) || null;
  const _netTop = _netOn ? (_netOn.announcements || []).reduce((m, a) => Math.max(m, a.ts || 0), 0) : 0;
  React.useEffect(() => { if (open && _netOn && ctx.markNetTabSeen) ctx.markNetTabSeen(_netOn.networkPub); }, [open, tab, _netTop]);   // eslint-disable-line
  const _tabKeys = _tabs.map(t => t[0]).join(',');
  React.useEffect(() => {
    // ALL GONE IS A REAL STATE NOW. With rota AND calendar both off and no Kids/Care tab, `_tabs` is empty, and
    // the old `setTab(_tabs[0][0])` threw on `undefined[0]`. The render shows a quiet empty state instead; here
    // we simply must not index an empty array. (A church may legitimately run with these off — DOMAIN.md.)
    if (!_tabs.length) return;
    if (_tabs.some(t => t[0] === tab)) return;
    setTab(_tabs[0][0]);
  }, [_tabKeys, tab]);
  const close = () => setSheet(null);

  return (
    <Overlay open={open} onClose={onClose} docked={docked} label="What's happening">
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', background: 'color-mix(in oklab, var(--surface) 92%, transparent)', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)', borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
        {/* ⚠ THE BACK BUTTON MOVED DOWN ONTO THE TAB ROW — owner, 2026-09-12, "the empty header row".
            Removing the title and the church name on 2026-09-11 left this row holding a 38px back button and
            an empty spacer, and it still cost 58px (38 + 8 + 12) of a 360px-wide phone: a whole row of
            content spent on one icon. The button is now the first item of the row below, OUTSIDE that row's
            horizontal scroll, so it stays put while the tabs slide under it.
            The comment that used to live here — why there is no title and no church name — is unchanged and
            still true; it is just recorded on the row that survived. */}
          {/* NO TITLE AND NO CHURCH NAME — owner, 2026-09-11, and both halves have a reason.
              The title said "Serving", and this page stopped being only that: the strip below it now carries
              Serving, Rota, Kids, Events, Calendar and Care, so the heading named one tab out of six and
              read as wrong from the moment Kids shipped. The church name was redundant beside it — a member
              is inside one church, its name is already on the Today screen they came from, and this page is
              reached by tapping "What's happening" there.
              Both cost ~44px of a 360px-wide phone above a strip that already has to scroll sideways, so
              removing them buys a row of content rather than just tidiness.
              ⚠ THE ACCESSIBLE NAME NOW HAS TO BE PASSED EXPLICITLY. `Overlay` falls back to
              useAutoDialogLabel, which reads the panel's FIRST LINE OF TEXT — with the heading gone that is
              the first tab, so a screen reader would announce this dialog as "Serving", which is the exact
              wrong name this change exists to remove. The `label` on Overlay below is that fix and is not
              decoration; scripts/the-serving-page-is-not-only-serving.test.mjs holds it in place. */}
        {/* Four tabs need 399px and a 360px phone offers 320 after padding and gaps, so Care was cut off at
            the right edge — tappable, but its label never readable, and nothing here scrolled. `flex: 1` is
            not the shrink it looks like: a flex item defaults to `min-width: auto`, so these refuse to go
            below their own label width and simply overflowed a container that clipped them.
            The strip therefore scrolls. `1 0 0%` + `min-width: max-content` is the pair that does it without
            a regression: the 0% basis divides free space EQUALLY (a plain `1 0 auto` basis is the label, so
            Calendar came out 16% wider than Care wherever there was room, and the Serving tab's width moved
            whenever its pending badge appeared), while max-content still refuses to shrink a label — which is
            what preserves the overflow this whole change exists for.
            padding-top is 4, not 0: overflow-x makes this a scroll container, which clips paint to the
            padding box, and the focus ring sits 4px above the border box. At 0 the top of the ring was
            sliced off for keyboard and switch users.
            Two more things keep the 14px inset on BOTH ends, each for a different scroll. The right inset is
            a spacer child rather than padding, because a flex scroll container drops its padding-right at the
            end of a swipe. It is 10px, not 14: `gap: 4` applies before it too, and 4 + 10 is the 14 the left
            side gets. scroll-padding covers the other scroll — scrollIntoView aligns the BUTTON to the
            nearest edge and reads straight past a spacer. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        {/* OUTSIDE THE SCROLLER, DELIBERATELY. Inside it the back button would slide away with the tabs and
            a member mid-scroll would have no way out of the page. `flexShrink: 0` because a flex item's
            automatic minimum would otherwise let it be squeezed by six tabs that refuse to shrink.
            Its 38px height is what now sets this row's height, so nothing was lost by deleting the row
            above — the button is the same size, it simply shares a line with something. */}
        <button onClick={onClose} aria-label="Close" title="Close" style={{ width: 38, height: 38, marginLeft: 6, borderRadius: 12, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="chevL" size={22} /></button>
        <div className="no-scrollbar" style={{ flex: 1, minWidth: 0, display: 'flex', gap: 4, padding: '4px 0 12px 8px', overflowX: 'auto', WebkitOverflowScrolling: 'touch', scrollPadding: '0 14px' }}>
          {_tabs.map(([k, lbl, ic]) => {
            const on = tab === k;
            return (
              <button key={k} ref={(el) => { tabEls.current[k] = el; }} onClick={() => setTab(k)} style={{ flex: '1 0 0%', minWidth: 'max-content', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: 10, borderRadius: 12, border: '1px solid var(--line)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5, background: on ? 'var(--clay)' : 'var(--surface)', color: on ? '#fff' : 'var(--ink-2)' }}>
                <Icon name={ic} size={16} color={on ? '#fff' : 'var(--ink-3)'} /> {k.indexOf('net:') === 0 ? <bdi>{lbl}</bdi> : lbl}{k === 'serving' && (pending.length + swapView.asks.length) ? <span style={{ minWidth: 18, height: 18, padding: '0 5px', borderRadius: 999, background: on ? 'rgba(255,255,255,.25)' : 'var(--clay)', color: 'var(--on-clay)', fontSize: 11, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{pending.length + swapView.asks.length}</span> : null}
              </button>
            );
          })}
          <div aria-hidden="true" style={{ flex: '0 0 10px' }} />
        </div>
        </div>
      </div>

      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 28px' }}>
        {_tabs.length === 0 ? (
          <div style={{ fontSize: 14, color: 'var(--ink-3)', padding: '28px 8px', lineHeight: 1.55, textAlign: 'center' }}>
            Nothing to show here yet — your church has not turned on serving, events or the calendar.
          </div>
        ) : tab === 'serving' ? (
          <React.Fragment>
            {pendingLocked.length ? (
              <div style={{ borderRadius: 20, padding: 16, marginBottom: 16, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 13.5, lineHeight: 1.55, color: 'var(--ink-2)' }}>
                <b style={{ color: 'var(--ink)' }}>{pendingLocked.length} request{pendingLocked.length === 1 ? '' : 's'} you can’t open yet.</b>{' '}
                Your church sent {pendingLocked.length === 1 ? 'it' : 'them'} sealed, and this phone is still waiting for the key. {pendingLocked.length === 1 ? 'It' : 'They'} will appear on {pendingLocked.length === 1 ? 'its' : 'their'} own.
                {svLockedChurches(ctx, pendingLocked) ? <div style={{ marginTop: 4, color: 'var(--ink-3)' }}>{svLockedChurches(ctx, pendingLocked)}</div> : null}
              </div>
            ) : null}
            {/* A TEAMMATE ASKED ME TO COVER (owner, 2026-10-02). The ask arrives from the other member's phone, not
                from the church; saying yes tells the asker and the church, and the church confirms the swap with
                one tap. Nothing about the rota changes until then. */}
            {swapView.asks.filter(a => !swapHidden[a.from + '|' + a.id]).map(a => {
              const who = svNameOf(ctx, a.from) || 'A teammate';
              const sl = a.slot || {};
              const cardKey = a.from + '|' + a.id;
              const dismiss = () => setSwapHidden(h => ({ ...h, [cardKey]: true }));
              let _y0 = 0, _dy = 0, _el = null, _armed = false;
              const ts = (e) => { const t = e.touches[0]; _y0 = t.clientY; _dy = 0; _el = e.currentTarget; _armed = false; };
              const tm = (e) => { _dy = e.touches[0].clientY - _y0; if (Math.abs(_dy) > 10) _armed = true; if (_armed && _dy > 0 && _el) { _el.style.transform = 'translateY(' + _dy + 'px)'; _el.style.opacity = Math.max(0, 1 - _dy / 140); } };
              const te = () => { if (_armed && _dy > 70) { if (_el) { _el.style.transition = 'transform .2s, opacity .2s'; _el.style.transform = 'translateY(160px)'; _el.style.opacity = '0'; } setTimeout(dismiss, 200); } else if (_el) { _el.style.transition = 'transform .2s, opacity .2s'; _el.style.transform = ''; _el.style.opacity = ''; } };
              return (
                <div key={cardKey} onTouchStart={ts} onTouchMove={tm} onTouchEnd={te} style={{ borderRadius: 20, padding: 16, marginBottom: 16, background: 'var(--surface)', border: '1.5px solid color-mix(in oklab, var(--gold) 50%, var(--line))', boxShadow: 'var(--shadow)', willChange: 'transform, opacity' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, fontWeight: 800, letterSpacing: '.6px', color: '#8a6717', marginBottom: 12 }}>
                    <Icon name="swap" size={14} color="var(--gold)" /> {who.toUpperCase()} ASKED YOU TO COVER
                    <button onClick={dismiss} aria-label="Dismiss" style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', padding: 2, display: 'flex', color: 'var(--ink-3)' }}><Icon name="x" size={15} color="currentColor" /></button>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 13, marginBottom: 13 }}>
                    <ServDateBlock iso={sl.date} accent="var(--gold)" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16 }}>{sl.teamName || 'Serving'}{sl.role ? ' · ' + sl.role : ''}</div>
                      <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 2 }}>{sl.time}{sl.time && sl.service ? ' · ' : ''}{sl.service}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 9 }}>
                    <button onClick={async () => { const ok = await ctx.answerSwap(a, true); if (ok) ctx.toast('Told ' + who.split(' ')[0] + ' you’ll cover — your leader confirms the swap'); }} style={{ ...svPrimary(), flex: 1, padding: 14, fontSize: 15 }}><Icon name="check" size={19} stroke={2.4} color="#fff" /> Yes, I’ll cover</button>
                    <button onClick={async () => { const ok = await ctx.answerSwap(a, false); if (ok) ctx.toast('Told ' + who.split(' ')[0] + ' you can’t this time'); }} style={{ flexShrink: 0, padding: '0 16px', borderRadius: 15, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Not this time</button>
                  </div>
                </div>
              );
            })}
            {swapView.hidden ? (
              <div style={{ borderRadius: 16, padding: '12px 14px', marginBottom: 16, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 13, lineHeight: 1.5, color: 'var(--ink-2)' }}>
                {swapView.hidden} swap {swapView.hidden === 1 ? 'message was' : 'messages were'} hidden — {swapView.hidden === 1 ? 'it' : 'they'} came from someone you can’t message here.
              </div>
            ) : null}
            {pendingOpen.map(req => (
              <div key={req.id} style={{ borderRadius: 20, padding: 16, marginBottom: 16, background: 'var(--surface)', border: '1.5px solid color-mix(in oklab, var(--gold) 50%, var(--line))', boxShadow: 'var(--shadow)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, fontWeight: 800, letterSpacing: '.6px', color: '#8a6717', marginBottom: 12 }}><Icon name="sparkle" size={14} color="var(--gold)" /> CAN YOU SERVE?</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 13, marginBottom: 13 }}>
                  <ServDateBlock iso={req.date} accent={req.accent || 'var(--clay)'} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}><Icon name={req.icon || 'hand'} size={17} color={req.accent || 'var(--clay)'} /><span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16 }}>{req.teamName} · {req.role}</span></div>
                    <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 2 }}>{req.time} · {req.service}</div>
                    {svChurchLabel(ctx, req) ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{svChurchLabel(ctx, req)}</div> : null}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 9 }}>
                  <button onClick={() => svRespond(ctx, req, 'accept', '', `You’re serving ${svParts(req.date).dow} ${svParts(req.date).day}`)} style={{ ...svPrimary(), flex: 1, padding: 14, fontSize: 15 }}><Icon name="check" size={19} stroke={2.4} color="#fff" /> Yes, I can serve</button>
                  <button onClick={() => setSheet({ kind: 'respond', item: req })} style={{ flexShrink: 0, padding: '0 16px', borderRadius: 15, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Can’t make it</button>
                </div>
                {/* SWAP IS ONE TAP FROM THE REQUEST, NOT BEHIND "CAN'T MAKE IT". It used to be reachable only by
                    pressing "Can't make it" and then "Suggest someone" inside the sheet that opens — so a member
                    who could not come but WANTED to find cover first had to open a decline dialog to do it (sim
                    2026-10-02, item 46). Opens the same SwapSheet; nothing is recorded until they pick someone. */}
                <button onClick={() => setSheet({ kind: 'swap', item: req })} style={{ width: '100%', marginTop: 9, padding: '10px 12px', borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7 }}><Icon name="swap" size={16} color="var(--ink-2)" /> Ask a teammate to swap</button>
              </div>
            ))}

            {careMine.length ? (
              <div style={{ marginBottom: 18 }}>
                <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.5px', color: 'var(--ink-3)', margin: '2px 0 10px' }}>PRACTICAL CARE — YOU’RE HELPING</div>
                {careMine.map((c, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '11px 13px', borderRadius: 16, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', marginBottom: 9 }}>
                    <ServDateBlock iso={c.iso} accent="var(--sage)" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}><Icon name="heart" size={16} color="var(--sage)" /><span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5 }}>{(c.need.type || 'care').replace(/^./, ch => ch.toUpperCase())}</span></div>
                      <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 1 }}>For {c.need.displayLabel || 'a member'}{c.note ? ' · bringing ' + c.note : ''}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {next ? (
              <div style={{ position: 'relative', borderRadius: 24, overflow: 'hidden', marginBottom: 22, color: '#fff', background: 'linear-gradient(155deg, #6BA17C, #3C6E57)', boxShadow: 'var(--shadow-lg)' }}>
                <div style={{ position: 'absolute', right: -28, bottom: -34, opacity: .16 }}><Icon name={next.icon || 'hand'} size={180} stroke={1.3} color="#fff" /></div>
                <div style={{ position: 'relative', padding: '18px 20px 20px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11.5, fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', opacity: .92 }}><Icon name="calCheck" size={15} color="#fff" /> You’re next serving</div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, margin: '14px 0 4px' }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 40, lineHeight: .9, letterSpacing: '-1px' }}>{svParts(next.date).dow} {svParts(next.date).day}</div>
                    <div style={{ paddingBottom: 4 }}><div style={{ fontWeight: 700, fontSize: 15 }}>{svParts(next.date).mon} · {next.time}</div><div style={{ fontSize: 12.5, opacity: .9 }}>{next.service}</div>{svChurchLabel(ctx, next) ? <div style={{ fontSize: 12.5, opacity: .9 }}>{svChurchLabel(ctx, next)}</div> : null}</div>
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: 'rgba(255,255,255,.18)', backdropFilter: 'blur(4px)', padding: '7px 13px', borderRadius: 999, fontSize: 13.5, fontWeight: 700, marginTop: 8 }}><Icon name={next.icon || 'hand'} size={16} color="#fff" /> {next.teamName} · {next.role}</div>

                  {nextRoster.length ? (
                    <React.Fragment>
                      <div onClick={() => setRosterOpen(o => !o)} style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16, padding: 0, width: '100%', cursor: 'pointer' }}>
                        <div style={{ display: 'flex' }}>
                          {nextRoster.slice(0, 5).map((p, i) => (
                            <div key={i} style={{ marginLeft: i ? -10 : 0, borderRadius: 999, boxShadow: '0 0 0 2px #4a7a5c' }}><ServAvatar name={p.name} size={30} me={p.me} accent={next.accent || 'var(--clay)'} onTap={svMemberTap(ctx, p.pub)} /></div>
                          ))}
                        </div>
                        {/* the stacked avatars are SIBLINGS of the toggle button (no control inside a button) */}
                        <button onClick={(e) => { if (e && e.stopPropagation) e.stopPropagation(); setRosterOpen(o => !o); }} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, border: 'none', background: 'none', cursor: 'pointer', padding: 0, color: 'inherit', fontFamily: 'inherit', textAlign: 'left' }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: '#fff', opacity: .95 }}>{nextRoster.length} on the team today</span>
                          <Icon name={rosterOpen ? 'chevU' : 'chevD'} size={16} color="#fff" style={{ marginLeft: 'auto', opacity: .9 }} />
                        </button>
                      </div>
                      {rosterOpen ? (
                        <div style={{ marginTop: 12, borderRadius: 14, background: 'rgba(255,255,255,.14)', overflow: 'hidden' }}>
                          {nextRoster.map((p, i) => (
                            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderTop: i ? '1px solid rgba(255,255,255,.14)' : 'none' }}>
                              <ServAvatar name={p.name} size={28} me={p.me} accent={next.accent || 'var(--clay)'} onTap={svMemberTap(ctx, p.pub)} />
                              <span style={{ fontSize: 13.5, fontWeight: 700, flex: 1 }}>{p.me ? 'You' : p.name}</span>
                              <span style={{ fontSize: 12, opacity: .9 }}>{p.role}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </React.Fragment>
                  ) : null}

                  <div style={{ display: 'flex', gap: 9, marginTop: 16 }}>
                    <button onClick={() => svAddToCalendar(ctx, next)} style={{ flex: 1, padding: 13, borderRadius: 14, border: 'none', cursor: 'pointer', background: '#fff', color: '#3C6E57', fontWeight: 700, fontSize: 14.5, fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7 }}><Icon name="calPlus" size={17} color="#3C6E57" /> Add to calendar</button>
                    <button onClick={() => setSheet({ kind: 'manage', item: next })} style={{ flexShrink: 0, padding: '13px 16px', borderRadius: 14, border: 'none', cursor: 'pointer', background: 'rgba(255,255,255,.2)', color: '#fff', fontWeight: 700, fontSize: 14.5, fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, backdropFilter: 'blur(4px)' }}><Icon name="swap" size={17} color="#fff" /> Change</button>
                  </div>
                  {(ctx.churchRunsheets || []).some(r => r.service === next.serviceId && (r.items || []).length) ? (
                    <button onClick={() => setSheet({ kind: 'runsheet', item: next })} style={{ width: '100%', marginTop: 9, padding: 12, borderRadius: 14, border: '1px solid rgba(255,255,255,.3)', cursor: 'pointer', background: 'rgba(255,255,255,.12)', color: '#fff', fontWeight: 700, fontSize: 14, fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, backdropFilter: 'blur(4px)' }}><Icon name="note" size={16} color="#fff" /> Order of service</button>
                  ) : null}
                </div>
              </div>
            ) : (pending.length === 0 ? (
              (ctx.myRosterTeams || []).length ? (
                <div style={{ padding: '8px 0 4px' }}>
                  <div style={{ borderRadius: 20, padding: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', textAlign: 'center', marginBottom: 16 }}>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginBottom: 12 }}>
                      {(ctx.myRosterTeams || []).slice(0, 4).map(t => (
                        <div key={t.id} style={{ width: 46, height: 46, borderRadius: 14, background: `color-mix(in oklab, ${safeCssColor(t.accent)} 15%, var(--surface))`, color: safeCssColor(t.accent), display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name={t.icon || 'hand'} size={24} /></div>
                      ))}
                    </div>
                    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, color: 'var(--ink)', marginBottom: 5 }}>You’re on {(ctx.myRosterTeams || []).length === 1 ? svTheTeam(ctx.myRosterTeams[0].name) : (ctx.myRosterTeams || []).length + ' teams'}</div>
                    <p style={{ fontSize: 14, lineHeight: 1.5, maxWidth: 280, margin: '0 auto', color: 'var(--ink-2)' }}>No dates scheduled for you yet. When your church puts you on a service, it’ll show up here and we’ll remind you the day before.</p>
                    {(ctx.myRosterTeams || []).length > 1 ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 10 }}>{(ctx.myRosterTeams || []).map(t => t.name).join(' · ')}</div> : null}
                  </div>
                </div>
              ) : (
                <div style={{ textAlign: 'center', padding: '36px 20px', color: 'var(--ink-3)' }}>
                  <div style={{ width: 54, height: 54, borderRadius: 16, background: 'color-mix(in oklab, var(--sage) 14%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}><Icon name="hand" size={26} /></div>
                  <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, color: 'var(--ink)', marginBottom: 5 }}>You’re not on a serving team yet</div>
                  <p style={{ fontSize: 14, lineHeight: 1.5, maxWidth: 260, margin: '0 auto' }}>When your church adds you to a team, it’ll show up here — and we’ll remind you the day before you serve. Meanwhile, check <b>Events</b> for what’s on.</p>
                </div>
              )
            ) : null)}

            {upcoming.length > (next ? 1 : 0) ? <SectionLabel>Your upcoming</SectionLabel> : null}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 22 }}>
              {upcoming.filter(it => !next || it.id !== next.id).map(it => (
                <div key={it.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button onClick={() => setSheet({ kind: 'manage', item: it })} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: 13, borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', width: '100%' }}>
                  <ServDateBlock iso={it.date} accent={it.accent || 'var(--clay)'} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}><Icon name={it.icon || 'hand'} size={16} color={it.accent || 'var(--clay)'} /><span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5 }}>{it.teamName}</span></div>
                    <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 2 }}>{it.role} · {it.time}</div>
                    {svChurchLabel(ctx, it) ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{svChurchLabel(ctx, it)}</div> : null}
                  </div>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: '#345c41', background: 'var(--sage-soft)', borderRadius: 999, padding: '4px 10px' }}>Confirmed</span>
                </button>
                <RunsheetLink ctx={ctx} it={it} onOpen={(x) => setSheet({ kind: 'runsheet', item: x })} />
                </div>
              ))}
            </div>

            {/* quick actions: set unavailable + my teams */}
            <div style={{ display: 'flex', gap: 11 }}>
              <button onClick={() => setSheet({ kind: 'unavail' })} style={{ flex: 1, padding: '15px 12px', borderRadius: 16, border: '1px solid var(--line)', background: 'var(--surface)', boxShadow: 'var(--shadow)', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, fontFamily: 'var(--font-ui)' }}>
                <Icon name="calendar" size={21} color="var(--clay)" /><span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink)' }}>Set unavailable</span></button>
              {myTeams.length ? (
                <div style={{ flex: 1, padding: '13px 14px', borderRadius: 16, border: '1px solid var(--line)', background: 'var(--surface-2)', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ display: 'flex' }}>
                    {myTeams.slice(0, 3).map((t, i) => (
                      <div key={t.id} style={{ marginLeft: i ? -8 : 0, width: 32, height: 32, borderRadius: 10, background: `color-mix(in oklab, ${safeCssColor(t.accent)} 16%, var(--surface))`, color: safeCssColor(t.accent), display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid var(--surface-2)' }}><Icon name={t.icon} size={17} /></div>
                    ))}
                  </div>
                  <div style={{ minWidth: 0 }}><div style={{ fontSize: 12.5, fontWeight: 700 }}>My teams</div><div style={{ fontSize: 11.5, color: 'var(--ink-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{myTeams.map(t => t.name).join(' · ')}</div></div>
                </div>
              ) : (
                <div style={{ flex: 1, padding: '13px 14px', borderRadius: 16, border: '1px solid var(--line)', background: 'var(--surface-2)', display: 'flex', alignItems: 'center', gap: 10, color: 'var(--ink-3)' }}>
                  <Icon name="hand" size={20} color="var(--ink-3)" /><div style={{ fontSize: 12, lineHeight: 1.4 }}>No teams yet — your leader adds you</div>
                </div>
              )}
            </div>

            {/* your replies (declined / swap-asked) — each with an undo, labelled to match the steward */}
            {declined.length ? (
              <React.Fragment>
                <div style={{ marginTop: 22 }}><SectionLabel>Your responses</SectionLabel></div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {declined.map(it => {
                    const isSwap = it._verdict === 'swap';
                    // WHO I ASKED, AND WHAT THEY SAID. The reply names the teammate (ctx.servSwapTo, by request id),
                    // and the teammate's answer arrives on its own document (ctx.swapAnswers).
                    const swapRid = (it.req && it.req.id) || it.id;
                    const askedPub = isSwap ? (ctx.servSwapTo || {})[swapRid] : '';
                    const askedFirst = (svNameOf(ctx, askedPub) || '').split(' ')[0];
                    const swapAnsOk = isSwap && askedPub ? swapView.answerFor(swapRid, askedPub) : null;
                    const statusFg = isSwap ? '#8a6717' : 'var(--ink-3)';
                    const statusBg = isSwap ? 'var(--gold-tint)' : 'var(--surface-2)';
                    return (
                      <div key={it.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 13, borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
                        <ServDateBlock iso={it.date} accent={isSwap ? 'var(--gold)' : 'var(--ink-3)'} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15, color: 'var(--ink-2)' }}>{it.teamName}</span>
                            <span style={{ fontSize: 10.5, fontWeight: 700, color: statusFg, background: statusBg, borderRadius: 999, padding: '2px 8px' }}>{isSwap ? 'Swap asked' : 'Can’t make it'}</span>
                          </div>
                          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 1 }}>{it.role} · {svParts(it.date).dow} {svParts(it.date).day} {svParts(it.date).mon}</div>
                          {isSwap && askedFirst ? <div style={{ fontSize: 12.5, color: swapAnsOk ? (swapAnsOk.yes ? 'var(--sage-ink)' : 'var(--ink-3)') : 'var(--ink-3)', fontWeight: 600, marginTop: 3 }}>{swapAnsOk ? (swapAnsOk.yes ? askedFirst + ' said yes — your leader will confirm' : askedFirst + ' said no') : 'Asked ' + askedFirst + ' — waiting'}</div> : null}
                        </div>
                        {/* ONE STATE SHOWN AT A TIME. A declined row used to carry a "Can't make it" badge AND an
                            "I can serve" button, which reads as two answers given at once (sim 2026-10-02, item
                            44). A decline now shows its state and an UNDO; the undo still records "I'll serve",
                            since that is what taking it back means.
                            A SWAP ASK has two ways out and neither needs the other first: "I'll serve" (keep the
                            slot) and "Can't make it" (give it up). Until now the row offered only the first, so
                            declining after asking for a swap meant pressing "I'll serve" — recording a yes —
                            and then declining (item 46). */}
                        {isSwap ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
                            <button onClick={() => svRespond(ctx, it, 'accept', '', 'Great — you’re back on')} style={{ padding: '9px 13px', borderRadius: 12, border: '1px solid var(--clay)', background: 'color-mix(in oklab, var(--clay) 8%, var(--surface))', color: 'var(--clay-ink)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><Icon name="check" size={15} color="var(--clay)" /> I’ll serve</button>
                            <button onClick={() => svRespond(ctx, it, 'decline', '', 'Declined — your leader has been told')} style={{ padding: '9px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Can’t make it</button>
                          </div>
                        ) : (
                          <button onClick={() => svRespond(ctx, it, 'accept', '', 'Undone — you’re back on')} aria-label="Undo: tell your leader you can serve after all" title="Undo — you can serve after all" style={{ flexShrink: 0, padding: '9px 13px', borderRadius: 12, border: '1px solid var(--clay)', background: 'color-mix(in oklab, var(--clay) 8%, var(--surface))', color: 'var(--clay-ink)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', gap: 6 }}><Icon name="history" size={15} color="var(--clay)" /> Undo</button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </React.Fragment>
            ) : null}
          </React.Fragment>
        ) : (tab === 'rota' && canSeeRota) ? (
          <React.Fragment>
            {/* THE CHURCH'S ROTA, not just mine. Empty here has three different causes and they must not be
                said in the same sentence: not admitted yet, nothing published yet, or the church has chosen
                to keep the rota to the serving teams. Stating any of them as "there is no rota" is the
                mistake the round of 2026-08-18 caught across six screens. */}
            {(() => {
              const svcs = svChurchRota(ctx);
              const pendingNow = !!(ctx.joinState && ctx.joinState.isPending);
              if (!svcs.length) {
                return (
                  <div style={{ textAlign: 'center', padding: '36px 20px', color: 'var(--ink-3)' }}>
                    <div style={{ width: 54, height: 54, borderRadius: 16, background: 'color-mix(in oklab, var(--clay) 14%, var(--surface))', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}><Icon name="users" size={26} /></div>
                    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, color: 'var(--ink)', marginBottom: 5 }}>{pendingNow ? 'Not shared with you yet' : 'No rota published yet'}</div>
                    <p style={{ fontSize: 14, lineHeight: 1.5, maxWidth: 280, margin: '0 auto' }}>{pendingNow
                      ? 'Your church may already have a full rota — it isn’t shared until a steward approves you.'
                      : 'When your church publishes who’s serving, every upcoming service will be listed here.'}</p>
                  </div>
                );
              }
              return (
                <React.Fragment>
                  <SectionLabel>Who’s serving</SectionLabel>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 20 }}>
                    {svcs.map((s, idx) => {
                      const mine = s.people.some(p => p.me);
                      const cardOpen = rotaOpen[s.id] !== undefined ? rotaOpen[s.id] : (idx === 0);
                      return (
                        <div key={s.id} style={{ borderRadius: 18, padding: 14, background: 'var(--surface)', border: mine ? '1.5px solid color-mix(in oklab, var(--clay) 45%, var(--line))' : '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
                          <button type="button" onClick={() => setRotaOpen(m => ({ ...m, [s.id]: !cardOpen }))} aria-expanded={cardOpen} aria-label={(s.name || 'Service') + ' \u2014 ' + (cardOpen ? 'hide who\u2019s serving' : 'show who\u2019s serving')} style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 44, textAlign: 'left', background: 'none', border: 'none', padding: 0, margin: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', marginBottom: cardOpen ? 11 : 0 }}>
                            <ServDateBlock iso={s.date} accent="var(--clay)" />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5 }}>{s.name || 'Service'}</div>
                              <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 2 }}>{s.time || ''}{s.time ? ' · ' : ''}{s.people.length} serving</div>
                            </div>
                            {mine ? <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--on-clay)', background: 'var(--clay)', borderRadius: 999, padding: '4px 10px', flexShrink: 0 }}>You’re on</span> : null}
                            <Icon name="chevR" size={16} color="var(--ink-3)" style={{ flexShrink: 0, transition: 'transform .18s ease', transform: cardOpen ? 'rotate(90deg)' : 'none' }} />
                          </button>
                          {cardOpen ? <div style={{ display: 'flex', flexDirection: 'column' }}>
                            {s.people.map((p, i) => (
                              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                                <ServAvatar name={p.name} size={28} me={p.me} accent="var(--clay)" onTap={svMemberTap(ctx, p.pub)} />
                                <span style={{ fontSize: 13.5, fontWeight: 700, flex: 1, minWidth: 0 }}>{p.me ? 'You' : p.name}</span>
                                <span style={{ fontSize: 12, color: 'var(--ink-3)', textAlign: 'right' }}>{p.role}</span>
                              </div>
                            ))}
                          </div> : null}
                        </div>
                      );
                    })}
                  </div>
                </React.Fragment>
              );
            })()}
          </React.Fragment>
        ) : tab === 'events' ? (
          <React.Fragment>
            <SectionLabel>What’s on</SectionLabel>
            {/* AN EMPTY SCREEN MUST NOT BE STATED AS A FACT ABOUT THE CHURCH. Until a member is admitted the
                relay serves them none of the church's corpus, so this read "No socials or events yet — your
                church will post them here" to people looking at a parish with eighteen services on its
                calendar. Six agents in the round of 2026-08-18 reported the church as empty; only the
                Community tab ever admitted anyone was waiting. The church gate itself is not the problem and
                is not changing — a steward has always approved members — but the app must say which of the
                two it is showing. */}
            {events.length === 0 ? (
              (ctx.joinState && ctx.joinState.isPending)
                ? <div style={{ fontSize: 14, color: 'var(--ink-3)', padding: '8px 2px', lineHeight: 1.5 }}>You’ll see what’s on once a steward lets you in. Your church may already have plenty here — it just isn’t shared until you’re approved.</div>
                : <div style={{ fontSize: 14, color: 'var(--ink-3)', padding: '8px 2px', lineHeight: 1.5 }}>No socials or events yet — your church will post them here.</div>
            ) : null}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* AN EVENT WE CANNOT OPEN IS NOT AN EVENT WITH NO DETAILS. Calendar entries are sealed under the
                  church name key; one that will not open carries `_locked` so the transport does not silently
                  drop it (an empty calendar is indistinguishable from a church with nothing on). But nothing
                  rendered that flag, so a locked entry fell through as an ordinary event with undefined
                  fields: no title, no time, "NaN" where the date should be — and working Going/Maybe/Can't
                  buttons. Seen on a real phone 2026-08-16, and a member RSVP'd to one: "I'm now going to
                  something and I don't know what." */}
              {events.filter(e => e && e._locked).length ? (
                <div style={{ borderRadius: 20, background: 'var(--surface-2)', border: '1px solid var(--line)', padding: '14px 16px', marginBottom: 12, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
                  {/* REAL CHARACTERS, NOT \uXXXX. These are JSX TEXT CHILDREN, where a backslash escape is
                      not an escape at all — it is four literal characters. A simulated member read this banner
                      on 2026-08-17 and saw "you can\u2019t open yet… hasn\u2019t reached… They\u2019ll appear".
                      Escapes only work inside a JS string; in markup text they must be typed. */}
                  <b style={{ color: 'var(--ink)' }}>{events.filter(e => e && e._locked).length} event{events.filter(e => e && e._locked).length === 1 ? '' : 's'} you can’t open yet.</b>{' '}
                  Your church’s key hasn’t reached this phone. They’ll appear once it does — nothing is missing.
                </div>
              ) : null}
              {events.slice().filter(e => !(e && e._locked)).filter(e => (e.date || '') >= svTodayIso()).sort((a, b) => (a.date || '').localeCompare(b.date || '')).map(e => (
                <div key={(e._networkPub || '') + e.id} style={{ borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', overflow: 'hidden' }}>
                  {e.image ? <div style={{ width: '100%', height: 150, overflow: 'hidden' }}><img src={e.image} alt="" style={{ width: '100%', height: '100%', display: 'block', ...(window.eventImgStyle ? window.eventImgStyle(e.imgPos, e.imgZoom) : { objectFit: 'cover' }) }} /></div> : null}
                  <div onClick={() => ctx.openEvent && ctx.openEvent(e)} style={{ display: 'flex', gap: 13, padding: 16, cursor: 'pointer' }}>
                    <ServDateBlock iso={e.date} accent={e._network ? 'var(--clay)' : (e.accent || 'var(--clay)')} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, lineHeight: 1.1 }}>{e.title}</span>
                        {e._network ? <SvNetFrom e={e} /> : null}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5, color: 'var(--ink-3)', fontWeight: 600, marginTop: 3 }}><Icon name="clock" size={13} color="var(--ink-3)" /> {e.time}{e.where ? <React.Fragment><span style={{ opacity: .5 }}>·</span><Icon name="pin" size={13} color="var(--ink-3)" /> {e.where}</React.Fragment> : null}</div>
                      {e.blurb ? <p style={{ fontFamily: 'var(--font-read)', fontSize: 14.5, lineHeight: 1.5, color: 'var(--ink-2)', margin: '9px 0 0', textWrap: 'pretty' }}>{e.blurb}</p> : null}
                    </div>
                  </div>
                  {/* A NETWORK EVENT HAS NO RSVP (owner 2026-11-19): network posts are one-way, so there is no route from it to a member. */}
                  {e._network ? null : <div style={{ padding: '0 16px 14px' }}>{svEventRsvpRow({ e, rsvps, ctx })}</div>}
                </div>
              ))}
            </div>
          </React.Fragment>
        ) : tab === 'kids' ? (
          <KidsRegister ctx={ctx} />
        ) : tab === 'care' ? (
          <React.Fragment>
            <SafetyBanner ctx={ctx} persistent />
            <CareCard ctx={ctx} embedded />
          </React.Fragment>
        ) : tab === 'calendar' ? (
          <MyMonth ctx={ctx} onManage={(it) => setSheet({ kind: 'manage', item: it })} onRunsheet={(it) => setSheet({ kind: 'runsheet', item: it })} />
        ) : _netOn ? (
          <NetworkTab t={_netOn} ctx={ctx} />
        ) : null}
      </div>

      <RespondSheet open={sheet && sheet.kind === 'respond'} req={sheet && sheet.kind === 'respond' ? sheet.item : null} onClose={close} onSwap={(req) => setSheet({ kind: 'swap', item: req })} ctx={ctx} />
      <ManageSheet open={sheet && sheet.kind === 'manage'} item={sheet && sheet.kind === 'manage' ? sheet.item : null} onClose={close} onSwap={(it) => setSheet({ kind: 'swap', item: it })} ctx={ctx} />
      <SwapSheet open={sheet && sheet.kind === 'swap'} item={sheet && sheet.kind === 'swap' ? sheet.item : null} onClose={close} ctx={ctx} />
      <UnavailSheet open={sheet && sheet.kind === 'unavail'} onClose={close} ctx={ctx} />
      <RunsheetSheet open={sheet && sheet.kind === 'runsheet'} item={sheet && sheet.kind === 'runsheet' ? sheet.item : null} onClose={close} ctx={ctx} />
    </Overlay>
  );
}
Object.assign(window, { ServingScreen, KidsRegister });
