// stew-schedule.jsx — Steward Rota board + Calendar (the coverage board).
// The anti-ChurchSuite centerpiece: pick a service -> teams-as-cards with filled chips vs gold gaps
// -> tap a gap for smart suggestions (free first) -> one-tap assign; Auto-fill, Copy last week, Publish.
// Wired to window.Steward (services/rotas/rosters/events on the church relay). Exports DashRota, DashCalendar.
const { useState: useSch, useEffect: useSchE, useRef: useSchR } = React;

const SCH_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SCH_DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// The toolbar label for each rota-visibility setting. Short enough for the button; the menu carries the
// explanation, and the caveat that this applies from now on rather than retroactively.
const ROTA_VIS_LABEL = { church: 'Everyone', team: 'Serving teams', stewards: 'Stewards only' };
// ONE honest label for a member who has not set a name yet. Owner-approved wording (2026-11-05). The console used
// to fall back to "Anonymous" / "Anon · <last6 of pubkey>", which reads as a chosen pseudonym rather than "not set
// yet" — and the owner deliberately removed pseudonyms. It is centralised WITHIN this file on purpose (CLAUDE.md
// rule 2): the rota/calendar pickers (memDisplay), the RSVP name resolvers (nameFor) and the attendance SORT KEY
// (schAttendanceOrder) all key on the same fallback, so routing them through PENDING_UNNAMED / isNamed() / memPending()
// keeps the sort sentinel and the string from drifting apart. app/stew-dashboard.jsx is a SEPARATE babel script
// (classic <script>, not a module) and cannot see these lexical bindings, nor can the ~57 isolated component-test
// harnesses that slice its components; it therefore repeats the same literal inline at each of its own sites rather
// than depend on a cross-file global that those harnesses would have to provide (and whose absence would blank the
// console on a load-order regression — the silent-blank-app trap). NOTE: the member app's own fallback is 'Member'
// (UNNAMED in src/fellowship.src.js) and the console's DM peer rows keep that same 'Member' fallback — a different,
// already-honest fallback that is NOT touched by this; only the "Anonymous"/"Anon ·" fallbacks are.
const PENDING_UNNAMED = 'Name not set yet';
function isNamed(m) { return !!(m && m.name && String(m.name).trim()); }
function memPending(m) { return isNamed(m) ? m.name : PENDING_UNNAMED; }
const SCH_EVENT_TIME_KEY = 'trinityone.steward.eventTime';
function schLastEventTime() {
  try { const v = localStorage.getItem(SCH_EVENT_TIME_KEY); return /^\d{2}:\d{2}$/.test(v || '') ? v : '19:30'; } catch (e) { return '19:30'; }
}
const SCH_DRAFT_STORE = {};   // church pubkey -> { svcId: assignMap }
const schDraftChurch = () => String((window.Steward && window.Steward.pubkey) || '');
// WHICH PUBLISHED VERSION EACH DRAFT WAS BUILT FROM: church pubkey -> { svcId: { ts, assign } }, where ts is the
// created_at of the published rota the draft started from. A rota is ONE document per service and Publish
// replaces it whole (newest wins), so a draft built from an old copy silently erased whatever another steward
// published since. Kept beside SCH_DRAFT_STORE so it survives leaving the page with the draft it describes.
const SCH_BASE_STORE = {};
const schBases = (church) => (SCH_BASE_STORE[church] = SCH_BASE_STORE[church] || {});
function schDate(s) { try { return new Date(s + 'T00:00'); } catch { return new Date(); } }
function schKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
// HAS THIS SERVICE PASSED — FOR THE ROTA STRIP'S LOOK ONLY (owner decision 2026-11-13). A service is past two hours
// after it STARTS, compared as real timestamps, so a 23:00 service is past at 01:00 the next day, not at midnight. A
// service with no time, or one that cannot be read ("7pm" from an old document), is past from the local midnight that
// ends its day. "7:05" is a valid time. No date: never guessed at (not past). A clock that cannot be read: not past.
// ⚠ THIS IS NOT THE ENGINE'S RULE AND MUST NOT BECOME IT. src/steward.src.js _svcHasHappened (its one caller is
// removeTeam) counts a service as happened from its start MINUTE, so a team removed mid-service keeps that service's
// rota as a record and nobody serving is told they are not needed. The two differ on purpose for every timed service
// between start and start + 2h; scripts/past-rota-services-fade-in-place.test.mjs pins both.
function schSvcPast(s, now) {
  if (!s || !now || typeof now.getTime !== 'function' || isNaN(now.getTime())) return false;
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s.date || ''));
  if (!d) return false;
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(s.time || '').trim());
  const at = (t && +t[1] < 24 && +t[2] < 60)
    ? new Date(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]).getTime() + 2 * 3600e3
    : new Date(+d[1], +d[2] - 1, +d[3] + 1).getTime();
  return now.getTime() >= at;
}
function schParts(s) { const d = schDate(s); return { dow: SCH_DOW[d.getDay()], day: d.getDate(), mon: SCH_MON[d.getMonth()] }; }
function schAddDays(iso, n) { const d = schDate(iso); d.setDate(d.getDate() + n); return schKey(d); }
function schAddMonths(iso, n) { const d = schDate(iso); d.setMonth(d.getMonth() + n); return schKey(d); }
// WHICH WEEK OF THE MONTH a date is, as a monthly repeat's default (owner decision 2026-10-01, DOMAIN.md):
// the same weekday in the same week of the month — 13 Oct 2026 is the 2nd Tuesday, so the 2nd Tuesday of every
// month — except a start on the 29th-31st, which is the LAST such weekday (-1, app/recur.jsx NTH_LAST): a "5th
// Friday" would skip most months.
function schNthOf(iso) { const d = schDate(iso).getDate(); return d >= 29 ? -1 : Math.ceil(d / 7); }
const SCH_NTH_OPTS = [[1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th'], [-1, 'Last']];
// What a dialog will publish for these fields — computed once per render, so the "First:" line, the "no
// date" line, the Save button, the clash note and the save itself all read the same list.
function schPlanned(date, repeat, until, nth) { return !date ? [] : repeat === 'none' ? [date] : schGenDates(date, repeat, until || schAddMonths(date, 3), nth); }
const SCH_NO_DATES = 'No date matches before “Until”.';
function schNthLabel(n) { return n === -1 ? 'Last' : (['1st', '2nd', '3rd', '4th', '5th'][(n || 1) - 1] || '1st'); }
// dates from start (inclusive) stepping weekly/monthly up to and including untilIso. MONTHLY STEPS BY WEEKDAY,
// not by calendar date: the start's weekday, in week `nth` of each month (default schNthOf(start)). Stepping
// the date instead put a Tuesday meeting on Friday 13 Nov, and 31 Jan on 3 Mar. The months after the start
// come from app/recur.jsx's expandEvents — the same walk that paints a recurring meeting — so the one-off
// services and events published here land where a monthly meeting would. EVERY date is an occurrence of the
// rule: when the steward picks a week other than the start date's own (start 13 Oct, the 2nd Tuesday, pick
// "Last"), the first date is the first such week ON OR AFTER the start (27 Oct), never the typed date plus
// the rule — that published 13 Oct AND 27 Oct, two in one month (audit of 484cc00, finding 1). So a monthly
// result can be EMPTY (until before the first occurrence); callers must say so rather than publish nothing.
// UNTIL IS INCLUSIVE, AND AN UNTIL ON OR BEFORE THE START MEANS THE START DAY — the same as weekly, which
// publishes just the start then. So monthly with Until <= start publishes the start if it IS an occurrence of
// the picked week, and nothing if it is not (re-audit of ffcdcfe, finding 1).
function schGenDates(startIso, cadence, untilIso, nth) {
  if (!startIso) return [];
  if (cadence === 'monthly') {
    // AT MOST 400 MONTHS, the 400-date ceiling the weekly walk below has. Without it the walk grew with Until —
    // schPlanned runs on every render, and Until 9999-12-31 cost ~370 ms a call, so every keystroke in the
    // dialog stalled (audit of 812948b, item 1).
    const cap = schAddMonths(startIso, 400);
    let end = (untilIso && untilIso > startIso) ? untilIso : startIso;
    if (end > cap) end = cap;
    const span = Math.round((schDate(end) - schDate(startIso)) / 864e5);
    const series = { id: 'sch', date: startIso, recur: 'monthly', day: schDate(startIso).getDay(), nth: (typeof nth === 'number') ? nth : schNthOf(startIso) };
    return window.expandEvents([series], startIso, span).map(o => o.date).filter(d => d >= startIso && d <= end).slice(0, 400);
  }
  if (cadence === 'fortnightly') {
    // FORTNIGHTLY reuses the same expandEvents walk as monthly (DST-safe, phase-aligned on the anchor's
    // weekday, step 14 — app/recur.jsx), so a one-off series published here lands exactly where a fortnightly
    // meeting would be painted. Same 400-date ceiling as the weekly walk: cap the end at 400 * 14 days so the
    // span (and the per-keystroke cost of schPlanned) cannot grow with Until.
    const cap = schAddDays(startIso, 400 * 14);
    let end = (untilIso && untilIso > startIso) ? untilIso : startIso;
    if (end > cap) end = cap;
    const span = Math.round((schDate(end) - schDate(startIso)) / 864e5);
    const series = { id: 'sch', date: startIso, recur: 'fortnightly', day: schDate(startIso).getDay() };
    return window.expandEvents([series], startIso, span).map(o => o.date).filter(d => d >= startIso && d <= end).slice(0, 400);
  }
  const out = [startIso]; let cur = startIso, guard = 0;
  while (guard++ < 400) { cur = schAddDays(cur, 7); if (!untilIso || cur > untilIso) break; out.push(cur); }
  return out;
}
function teamMeta(t) { return { name: t.name, icon: t.icon || 'hand', accent: t.accent || 'var(--clay)' }; }
// WHOM THIS CONSOLE HOLDS AS BLOCKED, lower-case hex — so no picker on this page offers them (owner, 2026-10-02:
// blocking removes someone from every team). A HOOK (it reads useStewardBlocked): call it at the top of a
// component, unconditionally. Block also takes them off the rosters themselves (blockOffTeamsAndCare); this keeps
// the pickers right while that lands, and for a roster this console could not rewrite.
// Callers: DashRota (auto-fill, pods), AssignModal, RosterModal.
function useSchBlocked() {
  const list = (window.useStewardBlocked ? window.useStewardBlocked() : []) || [];
  return new Set(list.map(p => String(p || '').toLowerCase()));
}
function memDisplay(m) { return memPending(m); }
function sameAssign(a, b) { const k = o => Object.keys(o || {}).filter(x => (o[x] && o[x].name)).sort().map(x => x + '=' + o[x].name + '/' + (o[x].pub || '')).join('|'); return k(a) === k(b); }

// small date block used across the board
// EVERY CALENDAR PUBLISHER CAN NOW REFUSE, AND A REFUSAL MUST REACH THE STEWARD.
//
// Until 2026-09-05 a console with no church name key wrote the document in CLEARTEXT and returned success.
// Measured on the relay that day: 25 of 25 calendar documents in the clear, one rota carrying a real name
// beside a real pubkey. The publishers now refuse instead — but eight of the ten call sites in this file
// dropped the result on the floor, so refusing ALONE would have turned a silent privacy failure into a
// silent data-loss failure: "Published — everyone assigned has been asked" over a rota that was never saved.
// That is the same defect wearing different clothes, and it is the one this codebase repeats most.
//
// So each save below checks. A modal that failed stays OPEN with its content intact, because the steward's
// typing is the thing that would otherwise be lost.
const SCH_NO_KEY = 'Not saved — your church’s key hasn’t arrived yet. Give it a moment and try again.';
// …AND WHEN A RELAY IS WHAT IS HOLDING THE KEY BACK, SAY WHICH (audit of 3bc8905). A church's first name key is
// minted only once every relay of the church has answered, so a proved relay that is down holds it back — for as
// long as it stays down — and "give it a moment" is not true. Steward.keyWaitNote names it; short on purpose.
// …ONLY WHEN THE KEY IS WHAT IS MISSING (audit of 5276297, LOW): a save can come back empty for other reasons, and a
// relay's name on those would send the steward after the wrong thing.
function schNoKey() {
  let why = '';
  // NOT EVERY NULL IS A MISSING KEY (the roster wipe work, 2026-10-12). The calendar publishers record why they
  // refused (Steward.lastSaveFailure): a co-steward's save in the same second was being reported as "your church's
  // key hasn't arrived", which sent people looking for a fault that was not there.
  let fail = '';
  try { const S1 = window.Steward; fail = (S1 && S1.lastSaveFailure) ? String(S1.lastSaveFailure() || '') : ''; } catch (e) { fail = ''; }
  if (fail === 'clash' && (() => { try { return !!(window.Steward && window.Steward.clockLooksWrong && window.Steward.clockLooksWrong()); } catch (e) { return false; } })()) return 'Not saved — a newer copy is already stored and this device’s clock looks wrong. Fix the date and time, then try again.';
  if (fail === 'clash') return 'Not saved — someone saved this a moment ago. Check what they changed, then try again.';
  if (fail === 'locked') return 'Not saved — this console can’t read the saved copy yet, and saving now would overwrite it. Try again shortly.';
  if (fail === 'relay') return 'Not saved — no relay took it. Check your connection and try again.';
  // …AND WHILE THE CONSOLE IS STILL SIGNING IN (a new church's first minutes) SAY SO — nothing is wrong, and "your
  // church's key hasn't arrived" sends a steward looking for a fault. Steward.keysSettingUp is true only until the
  // sign-in and the key read have settled; after that the plainer message below stands.
  try { const S0 = window.Steward; if (S0 && S0.keysSettingUp && S0.keysSettingUp('name')) return 'Setting up your church’s keys… try again in a moment.'; } catch (e) {}
  try { const S = window.Steward; why = (S && S.keyWaitNote && S.nameKeyReady && !S.nameKeyReady()) ? S.keyWaitNote('name') : ''; } catch (e) { why = ''; }
  return why ? 'Not saved — your church’s key hasn’t arrived: ' + why + '.' : SCH_NO_KEY;
}
// THE LAST DATE THIS PRODUCT CAN WRITE DOWN. A year past 9999 leaves ISO 8601's four-digit form: Date's own
// toISOString() switches to the expanded `+010000-01-01`, and the public calendar builder turned that into
// `DTSTART:+01000001T193000`, a string no calendar can read (AUDIT-feeds-round3-2026-09-22 F3). The builder
// is where that is REFUSED — scripts/public-calendar.mjs range-checks the computed occurrence and writes no
// VEVENT for one it cannot represent — and this `max` is the cheaper half: it stops the date picker offering
// a year the rest of the product cannot carry, so a steward who fat-fingers 9999 sees it here first.
const SCH_MAX_DATE = '9999-12-31';
// DISTINCT PAST VALUES a steward can reuse when composing an event, derived from the church's OWN loaded
// events (window.useStewardEvents — the same source the clash check reads), so no new store, no relay read,
// and privacy is inherent (own-church docs only). Three INDEPENDENT lists (owner, 2026-11-05): picking a
// past name must NOT pull in the where/image it once had — each field reuses only its own history. Pure and
// module-scope so the point-of-use test can lift and run it.
function eventHistory(events) {
  const distinct = (xs) => [...new Set((xs || []).map(x => (x == null ? '' : String(x).trim())).filter(Boolean))];
  const list = events || [];
  return {
    names: distinct(list.map(e => e && e.title)),
    wheres: distinct(list.map(e => e && e.where)),
    images: distinct(list.map(e => e && e.image)),
  };
}
function SchAutoInput({ value, onChange, suggestions, placeholder, label, autoFocus, style }) {
  const [open, setOpen] = React.useState(false);
  const skipFirst = React.useRef(!!autoFocus);
  const lc = value.toLowerCase();
  const filtered = (suggestions || []).filter(s => s !== value && (!lc || s.toLowerCase().includes(lc)));
  return (
    <div style={{ position: 'relative' }}>
      <input aria-label={label} value={value} autoFocus={autoFocus}
        onChange={e => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => { if (skipFirst.current) skipFirst.current = false; else setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 200)}
        placeholder={placeholder} style={style} />
      {open && filtered.length ? (
        <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20,
          background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10,
          boxShadow: 'var(--shadow-lg)', maxHeight: 160, overflowY: 'auto', marginTop: 2 }}>
          {filtered.slice(0, 8).map(s => (
            <button key={s}
              onMouseDown={e => { e.preventDefault(); onChange(s); setOpen(false); }}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px',
                border: 'none', background: 'none', cursor: 'pointer', fontSize: 13.5,
                fontFamily: 'var(--font-ui)', color: 'var(--ink)' }}>{s}</button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SchNotSaved({ msg }) {
  if (!msg) return null;
  return (
    <div role="alert" style={{ margin: '10px 0 0', padding: '9px 12px', borderRadius: 10, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 34%, var(--line))', color: 'var(--ink)', fontSize: 13, lineHeight: 1.45 }}>{msg}</div>
  );
}

function SchDateBlock({ dateStr, accent = 'var(--clay)' }) {
  const p = schParts(dateStr);
  return (
    <div style={{ width: 50, flexShrink: 0, textAlign: 'center', borderRadius: 12, padding: '6px 0', background: `color-mix(in oklab, ${accent} 13%, var(--surface))`, border: `1px solid color-mix(in oklab, ${accent} 26%, transparent)` }}>
      <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.4px', textTransform: 'uppercase', color: accent }}>{p.dow}</div>
      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20, lineHeight: 1, color: 'var(--ink)' }}>{p.day}</div>
      <div style={{ fontSize: 9.5, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase' }}>{p.mon}</div>
    </div>
  );
}

const schFld = { width: '100%', boxSizing: 'border-box', height: 44, border: '1px solid var(--line)', borderRadius: 11, background: 'var(--surface-2)', padding: '0 13px', fontSize: 14.5, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none' };
const schLbl = { fontSize: 11, fontWeight: 700, letterSpacing: '1.2px', textTransform: 'uppercase', color: 'var(--ink-3)', margin: '14px 0 6px' };
// `footer`, when given, is a NON-SCROLLING last row under the body. The panel used to be one scrolling box
// with the caller's buttons as its last children: "New event" on the Oppo at 360x730 ended in a clean
// rounded edge with Cancel and "Add event" at y 931 (audit 2026-09-19 §D, 0/340 and 0/350 hittable), and
// nothing on screen said the card scrolled. Now the panel is a flex column capped at maxHeight (never
// `height`, so a short dialog does not grow), the body is the scroll container, and a footer stays inside
// the viewport at any height — including the height steward.html's html[data-stew-banner] rules cap this
// panel to while the error banner is over it. Callers that pass no footer keep their buttons in the body
// and see one difference: the box that scrolls is the body, not the panel — the roster, assign,
// add-a-service, run-sheet, service-detail and edit-event sheets (seven callers, all in this file).
function SchModal({ title, children, onClose, width = 480, footer }) {
  const dlgRef = useStewDialog(onClose);   // a11y: Escape + focus (dialog semantics on the panel below)
  return (
    <div onClick={onClose} style={{ position: 'fixed', overflowY: 'auto', inset: 0, zIndex: 95, background: 'rgba(40,32,24,.42)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'safe center', justifyContent: 'center' }}>
      <div ref={dlgRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onClick={e => e.stopPropagation()} style={{ width, maxWidth: '94%', maxHeight: '90%', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--surface)', borderRadius: 22, border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', outline: 'none' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: footer ? '26px 26px 8px' : 26 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 21, marginBottom: 4 }}>{title}</div>
          {children}
        </div>
        {footer ? <div style={{ flexShrink: 0, padding: '14px 26px 22px', borderTop: '1px solid var(--line)' }}>{footer}</div> : null}
      </div>
    </div>
  );
}

// ── A TEAM HAS TWO MEMBERSHIP LISTS, AND ONLY ONE OF THEM IS THE CARE TEAM ──────────────────────
//
// `group:<id>.members` is the invite-only chat allowlist — the "Invite · N" button on the Groups tab.
// `roster:<id>.people` is who is ON the team: it fills rota slots, and for the church's care team it is
// what the RELAY reads to decide who may open and manage care needs (gateway.mjs careAdmin ->
// ROSTER_PEOPLE), and the only source for the `careteam:<cp>` document a member's "ask for help" is
// sealed to (stew-meals.jsx publishes it from the roster's LINKED people).
//
// Two doors, two documents, one intention. St Brigid's (simulation, 2026-08-16) staffed its care team
// from the Groups tab: the group doc took two members, the roster kept `people: []`, and the care team
// was empty to every part of the product that acts on it — silently, while the console showed
// "Invite · 2" and the care panel showed no warning. Traced against relay.sqlite: group members 2,
// roster people 0. Nothing dropped the people; the steward's work went into the other document.
//
// So whichever door is used now writes BOTH facts. These two functions are that reconciliation, kept
// as plain data-in/data-out so a test can drive the real ones.

// APPLY THE STEWARD'S CHANGE, NOT THEIR WHOLE LIST. Both of these take a DELTA — who was ticked on, who was
// ticked off — and leave everyone else alone.
//
// The first version replaced one list with the other wholesale, and an adversarial review found what that
// costs in both directions:
//   · roster → allowlist: anyone in an invite-only team's CHAT who is not a rota person (a leader, a steward,
//     someone simply in the conversation) was ejected on the next roster save, and for an encrypted team the
//     key rotated away from them. Worse, a roster document that had not arrived yet reads as `people: []`, so
//     Save published `members: []` and locked the whole team out of their own room.
//   · allowlist → roster: `roster:<id>.people` is what the RELAY reads to grant careAdmin — a read grant over
//     every care need and every "ask for help" in the church. Opening "Who's in <care team>" on a church whose
//     two lists had drifted and pressing Save WITHOUT CHANGING ANYTHING promoted every member of that chat
//     room to careAdmin. That is the granting direction running silently on migration, which is precisely the
//     population this branch exists to repair.
// A delta cannot do either: no change in the dialog means no change to the other list.

// The roster's people after the steward ADDED `added` and REMOVED `removed` from the invite allowlist.
// Off-app volunteers have no pubkey and are in no allowlist, so they are never touched; a linked person keeps
// their existing id and team name (pods reference people BY ID, so a fresh one would empty every pod slot
// they fill).
function teamPeopleForAllowlist(people, added, removed, members) {
  const had = people || [];
  const gone = new Set((removed || []).filter(Boolean));
  const kept = had.filter(p => p && !(p.pub && gone.has(p.pub)));
  const have = new Set(kept.map(p => p && p.pub).filter(Boolean));
  const fresh = [...new Set((added || []).filter(Boolean))].filter(pk => !have.has(pk)).map(pk => {
    const m = (members || []).find(x => x && x.pubkey === pk);
    return { id: 'p' + Math.random().toString(36).slice(2, 7), name: memDisplay(m), pub: pk };
  });
  return kept.concat(fresh);
}

// The allowlist after the steward added/removed people on the ROSTER. Additive for the people they linked,
// subtractive only for the ones they actually took off — never a wholesale replacement, for the reasons above.
// An off-app volunteer has no key, so there is nothing to admit; that is also why a care team of off-app names
// is invisible to the relay, and why the care panel warns about exactly that.
function teamAllowlistForPeople(members, added, removed) {
  const gone = new Set((removed || []).filter(Boolean));
  const kept = (members || []).filter(pk => pk && !gone.has(pk));
  const have = new Set(kept);
  return kept.concat([...new Set((added || []).filter(Boolean))].filter(pk => !have.has(pk)));
}

// If this team IS the church's care team, `careteam:<cp>` has to move with it. That document is the list a
// member's "ask for help" is sealed to, and until now it was republished from exactly one place — an effect
// in DashMealsPanel, which only runs while Settings → Features is on screen. So someone taken off the care
// team went on receiving sealed care requests until a steward happened to open that panel, and someone added
// received none. Republish wherever the roster actually changes.
function publishCareTeamFor(teamId, careTeamId, people) {
  if (!teamId || !careTeamId || teamId !== careTeamId) return Promise.resolve(null);
  if (!(window.StewardMeals && window.StewardMeals.publishCareTeam)) return Promise.resolve(null);
  // Its OWN extraction: teamAllowlistForPeople now takes a delta, and quietly reusing it here made this
  // publish the roster objects instead of their pubkeys.
  const pubs = [...new Set((people || []).map(p => p && p.pub).filter(Boolean))];
  try { return Promise.resolve(window.StewardMeals.publishCareTeam(pubs, { team: careTeamId })); } catch (e) { return Promise.resolve(null); }
}

// ── manage a team's roster: the roles it needs + the people who can serve ──
function RosterModal({ team, roster, members: allMembers, onClose, onCreate }) {
  const members = window.useStewardPickableMembers ? window.useStewardPickableMembers(allMembers) : allMembers;
  // TEAM NAME + ICON EDITING (pilot feedback item E). The team's display name and icon are properties
  // of the GROUP doc (publishGroup), not the roster. Editing them here, alongside the roster, keeps the
  // steward in one place. publishGroup is called in save() only when the name or icon changed.
  const [teamName, setTeamName] = useSch(() => team.name || '');
  const [teamIcon, setTeamIcon] = useSch(() => team.icon || 'hand');
  const teamNameChanged = teamName.trim() !== (team.name || '').trim() || teamIcon !== (team.icon || 'hand');
  const [roles, setRoles] = useSch(() => (roster && roster.roles ? roster.roles.map(r => ({ ...r })) : []));
  const [people, setPeople] = useSch(() => (roster && roster.people ? roster.people.map(p => ({ ...p })) : []));
  const [pods, setPods] = useSch(() => (roster && roster.pods ? roster.pods.map(p => ({ ...p, fills: { ...(p.fills || {}) } })) : []));
  const [newRole, setNewRole] = useSch('');
  const [newPerson, setNewPerson] = useSch('');
  const [linkPub, setLinkPub] = useSch('');
  const careTeamId = window.useMealsSettings ? (window.useMealsSettings().adminGroupId || '') : '';   // which team is THE care team
  const blockedR = useSchBlocked();
  // SAVE NOW TAKES A MOMENT, SO IT HAS TO SAY SO. It used to be fire-and-forget and closed instantly, which
  // made a second click impossible. It now awaits up to four publishes with the modal still open and nothing
  // on screen changing — so a steward who sees no response clicks again, and the second run republishes the
  // same replaceable documents within the same second. Newest-wins is to the SECOND, so that write is refused,
  // and it can interleave with the group-key rotation. Guard the button and show the state.
  const [saving, setSaving] = useSch(false);
  const [saveErr, setSaveErr] = useSch('');
  // The allowlist as it stood when this modal opened, so Save can apply what the steward CHANGED rather than
  // replacing the room's membership with the rota.
  const startPubs = useSchR((roster && roster.people ? roster.people : []).map(p => p && p.pub).filter(Boolean));
  // ⚠ WHICH VERSION OF THE ROSTER THIS FORM WAS BUILT FROM, AND WHETHER SOMEONE ELSE HAS WRITTEN SINCE.
  // A roster is ONE document per team and Save REPLACES it whole, so two stewards editing the same team
  // overwrote each other: whoever pressed Save second silently won, and the first one's people and roles were
  // gone with no word to either (sim 2026-10-02, item 17 — the relay held two authors' copies of one team).
  //
  // `roster.ts` is the created_at of the version the console is currently showing; the form copied its
  // contents when it opened, so if that has moved on, what is on this form is out of date. This is DETECTION,
  // not a merge: the steward is told, and must pick — take their version, or knowingly keep theirs. Two edits
  // inside the same second share a timestamp and cannot be told apart; that is the limit of the approach.
  const openedTs = useSchR((roster && roster.ts) || 0);
  const liveTs = (roster && roster.ts) || 0;
  // A ROSTER THIS CONSOLE CANNOT OPEN YET (the roster wipe, 2026-10-12). It reaches here as an empty team, so this
  // form would hold nothing — and Save would publish that nothing over the real team. Say so and offer no Save.
  // When the key lands the same version opens with the same `ts`, so `theirs` never fires: take it in here instead.
  const locked = !!(roster && roster._locked);
  const openedLocked = useSchR(locked);
  const theirs = !locked && !openedLocked.current && !!liveTs && liveTs !== openedTs.current && !saving;
  // Take the roster as it now stands: the form, the pods, and the allowlist baseline Save diffs against.
  const reloadTheirs = () => {
    setRoles(roster && roster.roles ? roster.roles.map(r => ({ ...r })) : []);
    setPeople(roster && roster.people ? roster.people.map(p => ({ ...p })) : []);
    setPods(roster && roster.pods ? roster.pods.map(p => ({ ...p, fills: { ...(p.fills || {}) } })) : []);
    startPubs.current = (roster && roster.people ? roster.people : []).map(p => p && p.pub).filter(Boolean);
    openedTs.current = liveTs; setSaveErr('');
  };
  useSchE(() => { if (openedLocked.current && !locked) { openedLocked.current = false; reloadTheirs(); } }, [locked]);
  const rid = () => 'r' + Math.random().toString(36).slice(2, 7);
  const pid = () => 'p' + Math.random().toString(36).slice(2, 7);
  const addRole = () => { if (!newRole.trim()) return; setRoles(r => [...r, { id: rid(), name: newRole.trim() }]); setNewRole(''); };
  const addPerson = () => {
    let name = newPerson.trim(), pub = '';
    if (linkPub) { const m = (members || []).find(x => x.pubkey === linkPub); if (m) { name = memDisplay(m); pub = m.pubkey; } }
    if (!name) return;
    // don't add the same person twice — dedupe a linked member by pubkey, an unlinked one by name
    const dup = pub ? people.some(p => p.pub && p.pub === pub) : people.some(p => !p.pub && (p.name || '').trim().toLowerCase() === name.toLowerCase());
    if (dup) { setNewPerson(''); setLinkPub(''); return; }
    setPeople(p => [...p, { id: pid(), name, pub }]); setNewPerson(''); setLinkPub('');
  };
  const addPod = () => setPods(ps => [...ps, { id: 'pod' + Math.random().toString(36).slice(2, 7), name: 'Pod ' + String.fromCharCode(65 + ps.length), fills: {} }]);
  const setPodName = (id, name) => setPods(ps => ps.map(p => p.id === id ? { ...p, name } : p));
  const setPodFill = (id, roleId, pid) => setPods(ps => ps.map(p => p.id === id ? { ...p, fills: { ...p.fills, [roleId]: pid } } : p));
  const delPod = (id) => setPods(ps => ps.filter(p => p.id !== id));
  // (When `theirs` is true the ordinary Save button is not rendered at all — the footer offers only
  // "Reload their version" and "Save mine anyway" — so this is only ever reached by an explicit choice.)
  const save = async () => {
    if (saving || locked) return;
    setSaving(true); setSaveErr('');
    let t = team;
    try {
      if (!t.id && onCreate) { t = await onCreate(); if (!t || !t.id) { setSaving(false); onClose(); return; } }   // new team: create it only now, on Save
      // TEAM NAME/ICON CHANGE (pilot feedback item E): publish the group doc with the new name/icon.
      if (teamNameChanged && t.id) {
        const gSaved = await Promise.resolve(window.Steward.publishGroup({ ...t, name: teamName.trim() || t.name, icon: teamIcon }));
        if (!gSaved || !gSaved.id) { setSaving(false); setSaveErr('Could not save the team name. Check your connection and try again.'); return; }
        t = gSaved;   // the returned object has the updated fields for the allowlist logic below
      }
      // publishRoster returns null when the church name key never arrived: the roster is NOT saved, and
      // deliberately not written with everyone's name in the clear. Losing this silently would be worse than
      // the leak — the whole team, its roles and its pods are typed into this modal.
      const rosterSaved = await Promise.resolve(window.Steward.publishRoster(t.id, { roles, people, pods, hidden: !!(roster && roster.hidden) }));
      if (rosterSaved == null) { setSaving(false); setSaveErr(schNoKey()); return; }
      // …and keep the OTHER list in step, so the team the steward just built is also the team that can read
      // its own room. Only invite-only teams have an allowlist, and only the DELTA is applied — see the note
      // above teamPeopleForAllowlist for what a wholesale rewrite here cost.
      if (t.visibility === 'invite') {
        const was = new Set(startPubs.current);
        const now = new Set(people.map(p => p && p.pub).filter(Boolean));
        const added = [...now].filter(pk => !was.has(pk));
        const removed = [...was].filter(pk => !now.has(pk));
        if (added.length || removed.length) {
          const members0 = Array.isArray(t.members) ? t.members : [];
          const want = teamAllowlistForPeople(members0, added, removed);
          const saved = await Promise.resolve(window.Steward.publishGroup({ ...t, visibility: 'invite', members: want }));
          // NO KEY CHANGE OVER AN UNSAVED LIST (round 3a): the relay would still name whoever was taken off, and the key
          // distributor's hold re-reads that list and re-adds them. Say so and stop.
          if (!saved || !saved.id) {
            setSaving(false);
            setSaveErr('The team is saved, but its room’s member list wasn’t, so the room’s key was not changed. Check your connection and press Save again.');
            return;
          }
          // TAKING SOMEONE OFF MUST ROTATE THE KEY, and a rotation that did not happen must not read as one
          // that did. publishGroupKey does not throw on its failure modes — it returns null (no church key,
          // or the relay is unauthenticated) and false (every relay refused) — and it advances this console's
          // own key ring BEFORE publishing. So a swallowed failure leaves the removed member's cached key
          // opening every future message AND the console posting under a key no member holds. The sibling
          // door says this plainly; this one used to say nothing at all.
          if (t.encrypted && window.Steward.publishGroupKey) {
            let r = null;
            try { r = await window.Steward.publishGroupKey(t.id, want, { rotate: removed.length > 0 }); } catch (e) { r = null; }
            if (r === null || r === false) {
              setSaving(false);
              setSaveErr(removed.length
                ? 'The team is saved, but this room’s new key could not be published — anyone you removed CAN STILL READ it until this succeeds. Check your connection and press Save again.'
                : 'The team is saved, but this room’s key could not be updated — the people you added won’t be able to read it yet. Check your connection and press Save again.');
              return;
            }
          }
        }
      }
      await publishCareTeamFor(t.id, careTeamId, people);
    } catch (e) {
      // WITHOUT THIS the button sat on "Saving…", disabled, for ever, and the steward had no idea what landed.
      setSaving(false);
      setSaveErr((e && e.message) || 'Couldn’t save this team — check your connection and try again.');
      return;
    }
    setSaving(false);
    onClose();
  };
  const m = teamMeta(team);
  return (
    <SchModal title={`${teamName || team.name} · roster`} onClose={onClose} width={520}>
      <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5, margin: '6px 0 2px' }}>The roles this team fills each service, and the people who can be put on. Linking a person to a member lets them get reminders and accept on their phone.</p>
      <div style={schLbl}>Team name</div>
      <input value={teamName} onChange={e => setTeamName(e.target.value)} aria-label="Team name" placeholder="e.g. Welcome, Worship, Kids" style={schFld} />
      <div style={schLbl}>Roles</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginBottom: 9 }}>
        {roles.map(r => (
          <span key={r.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 8px 6px 11px', borderRadius: 999, background: `color-mix(in oklab, ${m.accent} 12%, var(--surface))`, border: `1px solid color-mix(in oklab, ${m.accent} 26%, transparent)`, fontSize: 13, fontWeight: 700 }}>
            {r.name}<button onClick={() => setRoles(x => x.filter(y => y.id !== r.id))} title="Remove this role" aria-label={'Remove the role ' + (r.name || 'with no name')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', padding: 6, margin: -3 }}><Icon name="x" size={13} /></button></span>
        ))}
        {roles.length === 0 ? <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>No roles yet.</span> : null}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input value={newRole} onChange={e => setNewRole(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addRole(); }} placeholder="Add a role — e.g. Sound" style={schFld} />
        <button onClick={addRole} title="Add this role to the team" aria-label="Add this role to the team" className="sk-btn sk-btn--ghost" style={{ padding: '0 16px', flexShrink: 0 }}><Icon name="plus" size={15} color="currentColor" /></button>
      </div>
      <div style={schLbl}>People who can serve</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 9 }}>
        {people.map(pp => (
          <div key={pp.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 11px', borderRadius: 11, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
            <div style={{ width: 30, height: 30, borderRadius: 999, flexShrink: 0, background: `linear-gradient(150deg, ${m.accent}, color-mix(in oklab, ${m.accent} 60%, #16120c))`, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 11 }}>{(pp.name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}</div>
            <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{pp.name}</div><div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{pp.pub ? 'On the app · gets reminders' : 'Off-app'}</div></div>
            <button onClick={() => setPeople(x => x.filter(y => y.id !== pp.id))} title="Remove this person from the team" aria-label={'Remove ' + (pp.name || 'this person') + ' from the team'} style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '5px 7px', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex' }}><Icon name="trash" size={14} /></button>
          </div>
        ))}
        {people.length === 0 ? <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>No one added yet.</span> : null}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8 }}>
        <input value={newPerson} onChange={e => setNewPerson(e.target.value)} placeholder="Name" style={schFld} disabled={!!linkPub} />
        <select value={linkPub} onChange={e => setLinkPub(e.target.value)} title="Connect this name to a member so they see their own turns in the app" aria-label="Link this person to a member account" style={schFld}>
          <option value="">…or link a member</option>
          {(members || []).filter(mm => !people.some(p => p.pub && p.pub === mm.pubkey) && !blockedR.has(String(mm.pubkey || '').toLowerCase())).map(mm => <option key={mm.pubkey} value={mm.pubkey}>{memDisplay(mm)}</option>)}
        </select>
        <button onClick={addPerson} title="Add this person to the team" aria-label="Add this person to the team" className="sk-btn sk-btn--ghost" style={{ padding: '0 16px' }}><Icon name="plus" size={15} color="currentColor" /></button>
      </div>
      <div style={schLbl}>Serving pods <span style={{ fontWeight: 500, color: 'var(--ink-3)' }}>— a set of people who serve together; apply one to a service in a tap</span></div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 9 }}>
        {pods.map(pod => (
          <div key={pod.id} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 11, background: 'var(--surface-2)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: roles.length ? 9 : 0 }}>
              <input value={pod.name} onChange={e => setPodName(pod.id, e.target.value)} aria-label="Name of this pod" style={{ ...schFld, fontWeight: 700 }} />
              <button onClick={() => delPod(pod.id)} title="Remove this pod" aria-label={'Remove the pod ' + (pod.name || 'with no name')} style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '7px 9px', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', flexShrink: 0 }}><Icon name="trash" size={14} /></button>
            </div>
            {roles.length === 0 ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Add roles above first, then pick who fills each.</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {roles.map(r => (
                  <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12.5, color: 'var(--ink-2)', width: 96, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                    <select value={pod.fills[r.id] || ''} onChange={e => setPodFill(pod.id, r.id, e.target.value)} aria-label={'Who fills ' + (r.name || 'this role') + ' in ' + (pod.name || 'this pod')} style={{ ...schFld, flex: 1 }}>
                      <option value="">— unassigned —</option>
                      {people.map(pp => <option key={pp.id} value={pp.id}>{pp.name}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        {pods.length === 0 ? <span style={{ fontSize: 13, color: 'var(--ink-3)' }}>No pods yet — make one to roster a group of people together.</span> : null}
      </div>
      <button onClick={addPod} className="sk-btn sk-btn--ghost" style={{ padding: '9px 14px', fontSize: 13 }}><Icon name="plus" size={15} color="currentColor" /> Add a pod</button>

      {locked ? <div role="alert" style={{ fontSize: 13, color: 'var(--clay-ink)', fontWeight: 700, lineHeight: 1.5, marginTop: 18, padding: '10px 12px', borderRadius: 12, background: 'color-mix(in oklab, var(--gold) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 40%, transparent)' }}>Can’t read this team yet</div> : null}
      {theirs ? <div role="alert" style={{ fontSize: 13, color: 'var(--clay-ink)', fontWeight: 700, lineHeight: 1.5, marginTop: 18, padding: '10px 12px', borderRadius: 12, background: 'color-mix(in oklab, var(--gold) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 40%, transparent)' }}>Someone else changed this roster after you opened it. Reload to see their version — or keep yours, which replaces theirs.</div> : null}
      <div style={{ display: 'flex', gap: 10, marginTop: theirs ? 10 : 22 }}>
        <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 12, fontSize: 14 }}>Cancel</button>
        {saveErr ? <div role="alert" style={{ flexBasis: '100%', fontSize: 13, color: 'var(--clay-ink)', fontWeight: 700, lineHeight: 1.5, marginBottom: 10, padding: '10px 12px', borderRadius: 12, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 32%, transparent)' }}>{saveErr}</div> : null}
        {theirs ? (
          <React.Fragment>
            <button onClick={reloadTheirs} className="sk-btn sk-btn--clay" style={{ flex: 1, padding: 12, fontSize: 14 }}><Icon name="refresh" size={16} color="var(--on-clay)" /> Reload their version</button>
            <button onClick={() => save()} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 12, fontSize: 14 }}>Save mine anyway</button>
          </React.Fragment>
        ) : (
          <button onClick={() => save()} disabled={saving || locked} className="sk-btn sk-btn--clay" style={{ flex: 1, padding: 12, fontSize: 14, opacity: (saving || locked) ? 0.6 : 1, cursor: (saving || locked) ? 'default' : 'pointer' }}><Icon name="check" size={16} color="var(--on-clay)" /> {saving ? 'Saving…' : 'Save roster'}</button>
        )}
      </div>
    </SchModal>
  );
}

// ── the assign picker: suggestions for a gap, free-first ──
function AssignModal({ slot, roster, assign, unavail, onAssign, onClear, onClose }) {
  const blockedA = useSchBlocked();
  const m = teamMeta(slot.team);
  const date = slot.service.date;
  // who's already on the rota this service (by pub or name)
  const taken = new Set();
  Object.values(assign || {}).forEach(a => { if (a && a.name) { taken.add('n:' + a.name); if (a.pub) taken.add('p:' + a.pub); } });
  const cur = assign[slot.key];
  const ranked = (roster && roster.people ? roster.people : []).filter(p => !(p && p.pub && blockedA.has(String(p.pub).toLowerCase()))).map(p => {
    const away = p.pub && (unavail[p.pub] || []).includes(date);
    const onRota = taken.has('n:' + p.name) || (p.pub && taken.has('p:' + p.pub));
    const isThis = cur && ((cur.pub && cur.pub === p.pub) || cur.name === p.name);
    return { ...p, away, onRota: onRota && !isThis, isThis, rank: (away ? 2 : (onRota && !isThis) ? 1 : 0) };
  }).sort((a, b) => a.rank - b.rank);
  return (
    <SchModal title={`Assign · ${slot.role.name}`} onClose={onClose} width={460}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ink-2)', margin: '4px 0 14px' }}>
        <div style={{ width: 24, height: 24, borderRadius: 7, background: `color-mix(in oklab, ${m.accent} 15%, var(--surface))`, color: m.accent, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name={m.icon} size={14} /></div>
        {m.name} · {schParts(date).dow} {schParts(date).day} {schParts(date).mon} · {slot.service.time}
      </div>
      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', marginBottom: 9 }}>SUGGESTED — FREE FIRST</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {ranked.length === 0 ? <div style={{ fontSize: 13.5, color: 'var(--ink-3)', padding: '6px 2px' }}>No one in this team's roster yet — add people via “Roster”.</div> : null}
        {ranked.map(p => {
          const stTxt = p.isThis ? 'Assigned here' : p.away ? 'Away' : p.onRota ? 'On rota' : 'Free';
          const stCol = p.isThis ? 'var(--clay)' : p.away ? 'var(--ink-3)' : p.onRota ? '#8a6717' : 'var(--sage)';
          return (
            <button key={p.id} onClick={() => onAssign(p)} disabled={p.away} title={p.away ? 'Away — can’t be assigned right now' : 'Assign this person to the slot'} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: 11, borderRadius: 13, cursor: p.away ? 'not-allowed' : 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', opacity: p.away ? 0.6 : 1,
              border: p.isThis ? '2px solid var(--clay)' : '1px solid var(--line)', background: 'var(--surface)' }}>
              <div style={{ width: 34, height: 34, borderRadius: 999, flexShrink: 0, background: `linear-gradient(150deg, ${m.accent}, color-mix(in oklab, ${m.accent} 60%, #16120c))`, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 12 }}>{(p.name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}</div>
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 14.5 }}>{p.name}</div><div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{p.pub ? 'On the app' : 'Off-app'}</div></div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: stCol }}>{stTxt}</span>
            </button>
          );
        })}
      </div>
      {cur && cur.name ? <button onClick={onClear} className="sk-btn sk-btn--ghost" style={{ width: '100%', padding: 12, marginTop: 16, fontSize: 14 }}><Icon name="x" size={15} color="currentColor" /> Clear this slot</button> : null}
    </SchModal>
  );
}

// `planned` = what the dialog will publish (schPlanned). Empty -> ONE line saying so, and the dialog's Save is
// disabled; a monthly first date that is not the date typed -> "First: Tue 27 Oct". Never both.
function SchRepeatRow({ repeat, setRepeat, until, setUntil, nth, setNth, date, planned, hideUntil }) {
  const none = repeat !== 'none' && !!date && Array.isArray(planned) && !planned.length;
  const firstOn = repeat === 'monthly' && Array.isArray(planned) && planned[0] && planned[0] !== date ? planned[0] : '';   // empty planned -> no First line
  return (
    <React.Fragment>
      <div style={schLbl}>Repeat</div>
      <div style={{ display: 'flex', gap: 7 }}>
        {[['none', 'Once'], ['weekly', 'Weekly'], ['fortnightly', 'Fortnightly'], ['monthly', 'Monthly']].map(([v, l]) => (
          <button key={v} onClick={() => setRepeat(v)} aria-pressed={repeat === v} style={{ flex: 1, padding: '9px 0', borderRadius: 10, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13, border: repeat === v ? '2px solid var(--clay)' : '1px solid var(--line)', background: repeat === v ? 'color-mix(in oklab, var(--clay) 10%, var(--surface))' : 'var(--surface)', color: 'var(--ink)' }}>{l}</button>
        ))}
      </div>
      {repeat === 'monthly' && setNth ? (
        <React.Fragment>
          <div style={schLbl}>Which week</div>
          <select title="Which week of the month this repeats on" aria-label="Which week of the month" value={nth || 1} onChange={e => setNth(+e.target.value)} style={schFld}>
            {SCH_NTH_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {firstOn ? (() => { const p = schParts(firstOn); return <div role="status" style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 6 }}>First: {p.dow} {p.day} {p.mon}</div>; })() : null}
        </React.Fragment>
      ) : null}
      {repeat !== 'none' && !hideUntil ? (<React.Fragment><div style={schLbl}>Until</div><input aria-label="Until" type="date" value={until} onChange={e => setUntil(e.target.value)} style={schFld} /></React.Fragment>) : null}
      {none ? <div role="status" style={{ fontSize: 12.5, color: 'var(--clay-ink)', marginTop: 8, lineHeight: 1.4 }}>{SCH_NO_DATES}</div> : null}
    </React.Fragment>
  );
}

// `edit` = an existing service ({ id, name, date, time, calendarHidden, eventId }): the same form, pre-filled, saving
// ONE publishService with that id (replaces the same document, so the rota, run sheet and requests stay attached).
// A service born from a calendar event keeps its date locked here: the event owns the date, and one event can sit
// behind many services (a series), so a date change belongs on the event.
function SchAddServiceModal({ onClose, edit }) {
  const [name, setName] = useSch(edit ? (edit.name || '') : 'Sunday Gathering');
  const [date, setDate] = useSch(edit ? (edit.date || '') : '');
  const [time, setTime] = useSch(edit ? (edit.time || '10:30') : schLastEventTime);
  const [repeat, setRepeat] = useSch('none');
  const [until, setUntil] = useSch('');
  const [err, setErr] = useSch('');
  // BUSY WHILE IT WAITS. Before the sealing fix these saves published fire-and-forget and closed at once; now
  // they await up to NAME_KEY_WAIT_MS for a late church key, and the button stayed live for all of it — two
  // presses meant two sets of documents with distinct ids, both landing. (Audit of 7a45d4d, finding 4.)
  const [busy, setBusy] = useSch(false);
  // WHICH WEEK, for a monthly repeat: null until the steward picks one, and until then it follows the date
  // (schNthOf) — so changing the date re-seeds it, and an explicit pick is kept.
  const [nthPick, setNthPick] = useSch(null);
  const nth = nthPick == null ? (date ? schNthOf(date) : 1) : nthPick;
  const planned = schPlanned(date, repeat, until, nth);
  const save = async () => {
    if (edit) {
      if (!date || busy) return;
      setBusy(true); setErr('');
      const r = await window.Steward.publishService({ id: edit.id, name: name.trim() || 'Service', date, time, calendarHidden: edit.calendarHidden, eventId: edit.eventId });
      setBusy(false);
      if (r == null) { setErr(schNoKey()); return; }
      onClose(r);
      return;
    }
    if (!date || busy || !planned.length) return;   // no date to add: SchRepeatRow already says so, and Save is disabled
    setBusy(true); setErr('');
    const dates = planned;
    const out = await Promise.all(dates.map(d => window.Steward.publishService({ name: name.trim() || 'Service', date: d, time })));
    setBusy(false);
    if (out.some(r => r == null)) { setErr(schNoKey()); return; }   // stay open: nothing was written
    onClose();
  };
  return (
    <SchModal title={edit ? 'Edit service' : 'Add a service'} onClose={() => onClose()} width={420}>
      <div style={schLbl}>Name</div>
      <input aria-label="Name" value={name} onChange={e => setName(e.target.value)} style={schFld} />
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1 }}><div style={schLbl}>Date</div><input aria-label="Date" type="date" value={date} disabled={!!(edit && edit.eventId)} title={edit && edit.eventId ? 'This service comes from a calendar event — change the date on the event' : undefined} onChange={e => setDate(e.target.value)} style={schFld} /></div>
        <div style={{ width: 130 }}><div style={schLbl}>Time</div><input aria-label="Time" type="time" value={time} onChange={e => setTime(e.target.value)} style={schFld} /></div>
      </div>
      {edit && edit.eventId ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 8, lineHeight: 1.4 }}>This service comes from a calendar event, so its date is changed on the event.</div> : null}
      {edit ? null : <SchRepeatRow repeat={repeat} setRepeat={setRepeat} until={until} setUntil={setUntil} nth={nth} setNth={setNthPick} date={date} planned={planned} />}
      {!edit && repeat !== 'none' && until && until <= date && planned.length === 1 ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', marginTop: 8, lineHeight: 1.4 }}>The “until” date is on or before the start, so only the first service will be added — pick a later date to repeat.</div> : null}
      <div style={{ display: 'flex', gap: 10, marginTop: 22 }}>
        <button onClick={() => onClose()} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 12, fontSize: 14 }}>Cancel</button>
        <button onClick={save} disabled={!date || busy || (!edit && !planned.length)} className="sk-btn sk-btn--clay" style={{ flex: 1, padding: 12, fontSize: 14, opacity: (date && !busy && (edit || planned.length)) ? 1 : 0.55 }}><Icon name={edit ? 'check' : 'plus'} size={16} color="var(--on-clay)" /> {edit ? 'Save changes' : repeat === 'none' ? 'Add service' : 'Add services'}</button>
      </div>
      <SchNotSaved msg={err} />
    </SchModal>
  );
}

// ════════════════════════ ROTA BOARD ════════════════════════
const rsFld = { boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 9, padding: '8px 10px', fontSize: 13.5, fontFamily: 'var(--font-ui)', background: 'var(--surface)', color: 'var(--ink)', outline: 'none' };
function RunsheetModal({ service, sheet, onClose }) {
  const [items, setItems] = useSch(Array.isArray(sheet) && sheet.length ? sheet.map(x => ({ ...x })) : [{ title: '', time: '', who: '', ccli: '' }]);
  const set = (i, k, v) => setItems(prev => prev.map((it, j) => j === i ? { ...it, [k]: v } : it));
  const add = () => setItems(prev => [...prev, { title: '', time: '', who: '', ccli: '' }]);
  const del = (i) => setItems(prev => prev.filter((_, j) => j !== i));
  const move = (i, dir) => setItems(prev => { const a = prev.slice(); const j = i + dir; if (j < 0 || j >= a.length) return prev; const t = a[i]; a[i] = a[j]; a[j] = t; return a; });
  const [err, setErr] = useSch('');
  // Busy while it awaits a late church key — see SchAddServiceModal for the full note.
  const [busy, setBusy] = useSch(false);
  const save = async () => {
    if (busy) return;
    setBusy(true); setErr('');
    const r = await window.Steward.publishRunsheet(service.id, items.filter(it => (it.title || '').trim()));
    setBusy(false);
    if (r == null) { setErr(schNoKey()); return; }   // the whole order of service is in this modal — never drop it
    onClose();
  };
  return (
    <SchModal title={'Run sheet · ' + (service.name || 'Service')} onClose={onClose} width={560}>
      <div style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 0 12px', lineHeight: 1.45 }}>The order of service — items, who's leading each, and songs (add a CCLI #). Anyone serving sees it from their “you’re serving” card.</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.map((it, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'flex-start', padding: 9, borderRadius: 11, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 2 }}>
              <button onClick={() => move(i, -1)} disabled={i === 0} title="Move this item up" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', padding: 0, opacity: i === 0 ? 0.3 : 1 }}><Icon name="chevU" size={14} /></button>
              <button onClick={() => move(i, 1)} disabled={i === items.length - 1} title="Move this item down" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', padding: 0, opacity: i === items.length - 1 ? 0.3 : 1 }}><Icon name="chevD" size={14} /></button>
            </div>
            <input value={it.time || ''} onChange={e => set(i, 'time', e.target.value)} placeholder="time" style={{ ...rsFld, width: 64, flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
              <input value={it.title || ''} onChange={e => set(i, 'title', e.target.value)} placeholder="Item (e.g. Welcome, Song, Sermon)" style={rsFld} />
              <div style={{ display: 'flex', gap: 5 }}>
                <input value={it.who || ''} onChange={e => set(i, 'who', e.target.value)} placeholder="Who's leading" style={{ ...rsFld, flex: 1, minWidth: 0 }} />
                <input value={it.ccli || ''} onChange={e => set(i, 'ccli', e.target.value)} placeholder="CCLI # (songs)" style={{ ...rsFld, width: 108, flexShrink: 0 }} />
              </div>
            </div>
            <button onClick={() => del(i)} title="Remove" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', padding: 4, flexShrink: 0 }}><Icon name="trash" size={15} /></button>
          </div>
        ))}
      </div>
      <button onClick={add} className="sk-btn sk-btn--ghost" style={{ marginTop: 10, padding: '8px 13px', fontSize: 13 }}><Icon name="plus" size={14} color="currentColor" /> Add item</button>
      <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
        <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 11 }}>Cancel</button>
        <button onClick={save} disabled={busy} className="sk-btn sk-btn--clay" style={{ flex: 2, padding: 11, opacity: busy ? 0.55 : 1 }}>{busy ? 'Saving…' : 'Save run sheet'}</button>
      </div>
      <SchNotSaved msg={err} />
    </SchModal>
  );
}
// ── WHAT A SLOT'S REPLY SAYS, AND WHETHER IT COVERS THE SLOT ─────────────────────────────────────────────────
// One rule for every screen that counts cover: the Rota header and team cards, and the Calendar. They counted ANY
// assigned name as filled, so a slot whose only person had said "Can't make it" read "1/1 roles filled · Fully
// covered" in green over a struck-through Declined name (sim round 2026-10-02, Ruth, twice).
//
// rotaSlotVerdict: 'accept' | 'decline' | 'swap' | 'pending' (asked, no reply) | 'locked' (a request that cannot
// be opened yet) | '' (never asked).
//   ⚠ A KEYLESS ASSIGNEE GETS NO VERDICT. An off-app volunteer (a name the steward typed) is never asked, so no
// request is theirs — and matching every request for the slot handed them the PREVIOUS person's "Declined" when a
// steward put the organist in Dan's place (verify-six). `locked` = this person has a request this console cannot
// open yet (the caller works that out — see lockedFor in DashRota).
// Callers: DashRota (slotVerdict -> the slot label, fillAssign, the cover counts), DashCalendar (coverageFor).
function rotaSlotVerdict(requests, replyById, svcId, teamId, roleId, pub, locked) {
  if (!pub) return '';
  const matches = (requests || []).filter(q => q && q.serviceId === svcId && q.teamId === teamId && q.roleId === roleId && (!q.memberPub || q.memberPub === pub));
  if (!matches.length) return locked ? 'locked' : '';
  matches.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return (replyById && replyById[matches[0].id]) || 'pending';
}
// Does this slot count as covered? Only if somebody is on it AND their answer is not "no": declined, asked to swap,
// or blocked by the church (blocking takes someone off every team — owner, 2026-10-02) are all GAPS. "Asked" and
// "opening" still count: not answering yet is not a no.
function rotaSlotCovers(a, verdict) { return !!(a && a.name) && verdict !== 'decline' && verdict !== 'swap' && verdict !== 'blocked'; }

// ════════════════════════ REMOVING A TEAM ════════════════════════
// ONE flow for BOTH screens that offer it (the Groups screen and this Rota page), owner 2026-10-12:
//   ask (strong confirm) -> a few seconds of Undo during which NOTHING is published or sent -> Steward.removeTeam.
// It lives at module level, not in either screen, so leaving the page inside the undo window neither loses the
// removal nor sends it early. The engine (Steward.removeTeam) is the only thing that writes.
const TEAM_UNDO_MS = 9000;
// THE CARE TEAM IS NOT DELETABLE (owner, 2026-10-13; reference/DOMAIN.md "CARE TEAM CANNOT BE DELETED").
// The words are the engine's (Steward.CARE_TEAM_UNDELETABLE) so there is one copy of the copy; the literal
// here is only for a console running an older vendor/steward.js, where it would otherwise be blank.
const CARE_WHY = () => (window.Steward && window.Steward.CARE_TEAM_UNDELETABLE) || 'Every church needs a care team; edit its members instead.';
const TeamRemoval = (() => {
  const subs = new Set();
  let asking = null, pending = null, timer = null, note = '', err = '', gone = new Set(), latest = {};
  const emit = () => subs.forEach(f => { try { f(); } catch (e) {} });
  const today = () => (window.todayISO ? window.todayISO() : '');
  // THE LOCAL WALL CLOCK, for "has this service already happened?" in the engine. A service earlier TODAY
  // counts as past (owner, 2026-10-13), and the engine cannot read this device's clock basis from `today`
  // alone. Local, to match window.todayISO — never a UTC hour against a local date.
  const nowHM = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return p(d.getHours()) + ':' + p(d.getMinutes()); };
  const careId = () => String(latest.careTeamId || '');
  const isCare = (id) => !!(careId() && id === careId());
  const isLocked = (id) => (latest.rosters || []).some(r => r && r.team === id && r._locked);
  // who clearing the upcoming services would reach: the confirm dialog's one-line count
  const impact = (id) => {
    const svcs = new Map((latest.services || []).filter(s => s && s.date && s.date >= today()).map(s => [s.id, s]));
    let services = 0; const people = new Set();
    (latest.rotas || []).forEach(ro => {
      const sid = ro && (ro.service || ro.id); if (!svcs.has(sid)) return;
      const keys = Object.keys(ro.assign || {}).filter(k => k.startsWith(id + '::'));
      if (keys.length) services++;
      keys.forEach(k => { const a = ro.assign[k]; if (a && a.pub) people.add(a.pub); });
    });
    return { services, people: people.size };
  };
  const fire = async () => {
    const t = pending; if (!t) return;
    timer = null; emit();
    let res;
    try { res = await window.Steward.removeTeam(t.id, { ...latest, teamName: t.name, today: today(), nowHM: nowHM() }); } catch (e) { res = { ok: false, reason: 'relay' }; }
    pending = null;
    if (res && res.ok) {
      gone.add(t.id);
      note = 'Removed “' + t.name + '”' + (res.told ? ' · ' + res.told + ' ' + (res.told === 1 ? 'person' : 'people') + ' told' : '') + (res.toldFailed ? ' · ' + res.toldFailed + ' could not be told' : '');
      setTimeout(() => { note = ''; emit(); }, 6000);
    } else {
      // A PARTIAL RUN MUST NOT SAY "NOTHING HAPPENED". Measured: a refused roster tombstone returns
      // { ok:false, reason:'roster' } AFTER the upcoming rotas have been cleared, and this line used to say
      // "it is still there. Nobody was told." — true of the team, false of the rotas, and it sends the steward
      // away believing there is nothing to put right. `rotasCleared` is the engine's own count of rotas it
      // WROTE, so this claims nothing the answer does not carry (and the mirror of this bug, a success screen
      // over nothing written, is in this repo's history too).
      const nClear = (res && res.rotasCleared) || 0;
      const partial = nClear ? ' ' + nClear + ' upcoming ' + (nClear === 1 ? 'service has' : 'services have') + ' already been cleared of the team — run the removal again to finish it.' : '';
      err = res && res.reason === 'care' ? ((res && res.message) || CARE_WHY())
        : res && res.reason === 'locked' ? 'Can’t read “' + t.name + '” yet, so it was not removed. Try again in a moment.'
        : res && res.reason === 'stale' ? 'Somebody else changed an upcoming rota while this was waiting, so “' + t.name + '” was not removed and nobody was told. Try again.' + partial
        : 'Couldn’t remove “' + t.name + '” — the relay didn’t accept it' + (res && res.reason === 'rota' ? ' (an upcoming rota could not be updated)' : '') + ', so the team is still there. Nobody was told.' + partial;
    }
    emit();
  };
  return {
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    setContext(c) { latest = c || {}; },
    state: () => ({ asking, pending, undoable: !!(pending && timer), note, err, gone, careTeamId: careId(), careWhy: CARE_WHY() }),
    ask(team) {
      if (!team || pending) return;
      err = '';
      // NEVER THE CARE TEAM (owner, 2026-10-13). Both screens disable the control; this is the same refusal on
      // the one path they share, so neither screen is the only thing holding it.
      if (isCare(team.id)) { err = CARE_WHY(); emit(); return; }
      if (isLocked(team.id)) { err = 'Can’t read “' + team.name + '” yet, so it can’t be removed. Try again in a moment.'; emit(); return; }
      asking = team; emit();
    },
    dismissAsk() { asking = null; emit(); },
    dismissErr() { err = ''; emit(); },
    confirm() {
      if (!asking) return;
      pending = asking; asking = null; note = '';
      clearTimeout(timer); timer = setTimeout(fire, TEAM_UNDO_MS);
      emit();
    },
    undo() {
      if (!pending || !timer) return;      // too late: it is already being removed
      clearTimeout(timer); timer = null; pending = null; emit();
    },
    impact,
  };
})();
window.TeamRemoval = TeamRemoval;

// Hook: re-render on any change, and keep the engine's view of what the console has READ current.
function useTeamRemoval() {
  const [, tick] = useSch(0);
  useSchE(() => TeamRemoval.subscribe(() => tick(n => n + 1)), []);
  const hook = (n) => (typeof window[n] === 'function' ? window[n]() : []);
  // WHICH TEAM IS THE CARE TEAM. Read here, on the one path both screens share, so each screen gets it without
  // its own hook — and so the engine is handed it (it also asks StewardMeals itself).
  const careTeamId = (typeof window.useMealsSettings === 'function' ? ((window.useMealsSettings() || {}).adminGroupId || '') : '');
  TeamRemoval.setContext({ rosters: hook('useStewardRosters'), rotas: hook('useStewardRotas'), services: hook('useStewardServices'), requests: hook('useStewardRequests'), careTeamId });
  return TeamRemoval.state();
}
window.useTeamRemoval = useTeamRemoval;

// The dialog, the undo bar and the failure line. Rendered by both screens.
function TeamRemovalHost() {
  const st = useTeamRemoval();
  const Confirm = window.SkConfirm;
  const im = st.asking ? TeamRemoval.impact(st.asking.id) : null;
  const bar = { position: 'fixed', left: '50%', bottom: 18, transform: 'translateX(-50%)', zIndex: 230, background: 'var(--ink)', color: 'var(--paper)', borderRadius: 14, boxShadow: 'var(--shadow-lg)', fontSize: 13.5, fontWeight: 600 };
  return (
    <React.Fragment>
      {st.asking && Confirm ? (
        <Confirm icon="trash" tint="var(--clay-ink)" title={'Delete “' + st.asking.name + '” for good?'} confirmLabel="Delete team for good"
          body={'This removes the team and its roster for everyone, and takes it off every upcoming rota. Past services keep their record.'
            + (im && im.people ? '\n\n' + im.people + ' ' + (im.people === 1 ? 'person' : 'people') + ' on ' + im.services + ' upcoming service' + (im.services === 1 ? '' : 's') + ' will be told they are no longer needed.' : '')
            + '\n\nTHIS IS FINAL. You get a few seconds to undo; nothing is changed or sent until they pass.'}
          onConfirm={() => TeamRemoval.confirm()} onCancel={() => TeamRemoval.dismissAsk()} />
      ) : null}
      {st.pending ? (
        <div role="status" style={{ ...bar, display: 'flex', alignItems: 'center', gap: 14, padding: '11px 14px 11px 18px' }}>
          Removing “{st.pending.name}”…
          {st.undoable ? <button onClick={() => TeamRemoval.undo()} style={{ border: 'none', background: 'rgba(255,255,255,.16)', color: '#fff', borderRadius: 9, padding: '6px 13px', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13 }}>Undo</button> : null}
        </div>
      ) : st.note ? <div role="status" style={{ ...bar, padding: '11px 18px' }}>{st.note}</div> : null}
      {st.err ? (
        <div role="alert" style={{ position: 'fixed', left: '50%', bottom: 18, transform: 'translateX(-50%)', zIndex: 231, maxWidth: '92%', display: 'flex', alignItems: 'center', gap: 12, background: 'var(--surface)', border: '1px solid color-mix(in oklab, var(--clay) 40%, var(--line))', padding: '11px 14px', borderRadius: 14, boxShadow: 'var(--shadow-lg)', fontSize: 13, color: 'var(--ink-2)' }}>
          <span style={{ flex: 1 }}>{st.err}</span>
          <button onClick={() => TeamRemoval.dismissErr()} className="sk-btn sk-btn--ghost" style={{ padding: '5px 10px', fontSize: 12 }}>Dismiss</button>
        </div>
      ) : null}
    </React.Fragment>
  );
}
window.TeamRemovalHost = TeamRemovalHost;

function DashRota({ onNewTeam }) {
  const trs = useTeamRemoval();   // a team being removed (or removed) leaves the board at once; Undo brings it back
  const teams = window.useStewardGroups().filter(g => g.kind === 'team' && !trs.gone.has(g.id) && !(trs.pending && trs.pending.id === g.id));
  const rosters = window.useStewardRosters();
  const services = window.useStewardServices();
  const rotas = window.useStewardRotas();
  const members = window.useStewardMembers();
  const unavail = window.useStewardUnavail();
  const requests = window.useStewardRequests();          // "can you serve?" docs we sent
  const blockedRota = useSchBlocked();                     // never auto-filled or applied from a pod (blocking removes them from every team)
  const isBlockedPub = (pub) => !!pub && blockedRota.has(String(pub).toLowerCase());
  const replies = window.useStewardRequestReplies();     // members' accept/decline/swap
  const narrow = (typeof useStewNarrow === 'function') ? useStewNarrow() : false;   // stack the toolbar on phones
  const runsheets = (typeof window.useStewardRunsheets === 'function') ? window.useStewardRunsheets() : [];
  const [runsheetOpen, setRunsheetOpen] = useSch(false);
  // Who may fetch the rota. Defaults to 'church' — the open setting every church had before this existed —
  // both here and in the relay, so a console running against an older relay shows the truth rather than a
  // promise that relay is not keeping.
  const rotaSettings = (typeof window.useStewardRotaSettings === 'function') ? window.useStewardRotaSettings() : { visibility: 'church' };
  // OPTIMISTIC, NEVER A FALSE SUCCESS. A tap flips the visibility / auto-confirm state AT ONCE through this local
  // override so the control does not wait on a relay round-trip — but the WRITE's real result still decides.
  // publishRotaSettings resolves the settings object only when a relay accepted the write, and null when none did
  // (src/steward.src.js). So on a refused write we DROP the override and fall back to what the relay actually holds
  // (the truth) and show the error; the override is also cleared once the subscription catches up. See CLAUDE.md
  // and memory/two-controls-that-report-false-success: a control must not say "saved" when the relay refused.
  const [visOverride, setVisOverride] = useSch(null);   // { visibility, autoConfirm } | null — responsiveness only
  const rotaEff = visOverride || rotaSettings || { visibility: 'church' };
  const rotaVis = (rotaEff && rotaEff.visibility) || 'church';
  // AUTO-CONFIRM SERVING. When the church turns this on, Publish rosters the assigned people as confirmed
  // and does NOT send each of them a "Can you serve?" request they must accept — see sendRequestsFor, which
  // skips the ask when this is set. Default false = today's behaviour (send the requests). A steward cannot
  // forge a member's accept, so this is "skip the ask + treat assigned as confirmed", not a faked acceptance;
  // rota coverage already counts an assigned-but-not-asked slot as filled, so the slot still renders covered.
  const autoConfirm = !!(rotaEff && rotaEff.autoConfirm);
  const [visMenu, setVisMenu] = useSch(false);
  // Escape must close this and focus must come back here. Without the ref, choosing an option dropped focus
  // to <body> and a keyboard steward had to Tab from the top of the console to get anywhere.
  const visBtnRef = useSchR(null);
  const closeVisMenu = () => { setVisMenu(false); try { visBtnRef.current && visBtnRef.current.focus(); } catch (e) {} };

  // verdict for an assigned slot: 'accept' | 'decline' | 'swap' | 'pending' (asked, no reply) | '' (not asked)
  const replyById = {}; replies.forEach(r => { if (r.id) replyById[r.id] = r.v; });
  // A request this console cannot open yet (sealed under a name key that has not arrived) has no service, team
  // or role — only who it was sent to. So for that person we cannot say which slot it is for: say "opening"
  // rather than "not asked", and never re-ask them on the strength of a gap (audit 2026-09-30, finding 6). The
  // engine re-reads it when the key lands, and the real row replaces it.
  // READ THROUGH A REF, not the render's `requests`. publish() awaits the rota landing — up to NAME_KEY_WAIT_MS
  // for a late key — and the key arriving re-reads the locked requests; a send that used the snapshot from
  // before that wait still saw them locked and held back people who were already openable (audit of d86fbac, #5).
  const requestsRef = useSchR(requests); requestsRef.current = requests;
  const lockedFor = (pub) => !!pub && requestsRef.current.some(q => q && q._locked && q.memberPub === pub);
  const slotVerdict = (svcId, teamId, roleId, pub) => isBlockedPub(pub) ? 'blocked'
    : rotaSlotVerdict(requests, replyById, svcId, teamId, roleId, pub, lockedFor(pub));

  // A LOCKED roster (sealed under a name key this console does not hold yet) arrives with empty lists and `_locked`:
  // the team card says "Can't read this team yet" and offers no Roster button, pods or slots to fill from it.
  const rosterFor = (id) => rosters.find(r => r.team === id) || { roles: [], people: [] };
  // TOGGLE A TEAM'S VISIBILITY TO MEMBERS (pilot feedback item F). Flips roster.hidden and republishes.
  // The member-side church rota view filters hidden teams out; personal "you're serving" cards still appear.
  const toggleTeamHidden = (teamId, roster) => {
    if (!teamId || !window.Steward || !window.Steward.publishRoster) return;
    const nextHidden = !roster.hidden;
    window.Steward.publishRoster(teamId, { roles: roster.roles || [], people: roster.people || [], pods: roster.pods || [], hidden: nextHidden });
  };
  // WHO A SWAP ASK NAMED, AND WHAT THEY SAID. The member's 'swap' reply has always carried `swapTo`, and this
  // board has never read it — it only ever showed "Wants swap" (sim 2026-10-02, item 25). Now the member's app
  // also asks that teammate directly, and the teammate's yes arrives as its own reply (`swapans~<requestId>`).
  // This pairs the two, for ONE slot, and is what the steward's one-tap confirm rests on. It answers null unless:
  //   · the newest request for this slot was answered 'swap' BY THE PERSON ON THE SLOT (an answer from anyone
  //     else is not theirs to give), and
  //   · the person it names is on this team's roster (otherwise there is nobody to put in the slot), and
  //   · `yes` is true only for an answer AUTHORED BY THAT TEAMMATE — the author is the one thing nobody can forge,
  //     so a third member writing a "swapyes" for someone else's request changes nothing here.
  const swapInfo = (svcId, teamId, roleId, askerPub) => {
    const matches = requests.filter(q => q && q.serviceId === svcId && q.teamId === teamId && q.roleId === roleId && (!askerPub || !q.memberPub || q.memberPub === askerPub));
    if (!matches.length) return null;
    matches.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const req = matches[0];
    const r = replies.find(x => x && x.id === req.id);
    if (!r || r.v !== 'swap' || !r.swapTo || (askerPub && r.by && r.by !== askerPub)) return null;
    const mate = (rosterFor(teamId).people || []).find(p => p && p.pub && p.pub === r.swapTo) || null;
    const ans = replies.find(x => x && x.id === 'swapans~' + req.id && x.by === r.swapTo) || null;
    return { reqId: req.id, to: r.swapTo, mate, yes: ans ? ans.v === 'swapyes' : null };
  };
  const persisted = (svcId) => rotas.find(r => r.service === svcId) || null;
  const sortedSvcs = services.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  // A CLOCK THAT MOVES WHILE THE PAGE IS OPEN: a chip fades within a minute of its service passing, and at once when
  // a phone is woken or the window comes back. Started ONLY where window.setInterval and window.addEventListener
  // exist — the Node harnesses that render this board have neither, and a real interval there would keep the
  // test process alive for ever.
  const [, setNowTick] = useSch(0);
  useSchE(() => {
    if (typeof window.setInterval !== 'function' || typeof window.addEventListener !== 'function') return undefined;
    const bump = () => setNowTick(n => n + 1);
    const timer = window.setInterval(bump, 60000);
    window.addEventListener('focus', bump);
    window.addEventListener('visibilitychange', bump);
    return () => {
      try { if (typeof window.clearInterval === 'function') window.clearInterval(timer); } catch (e) {}
      try { if (typeof window.removeEventListener === 'function') { window.removeEventListener('focus', bump); window.removeEventListener('visibilitychange', bump); } } catch (e) {}
    };
  }, []);
  const nowD = new Date();
  // WHICH SERVICE THE BOARD OPENS ON: the first one not past, else the last. Judged against the moment services
  // FIRST arrived, held in a ref, and never against the ticking clock: with nothing tapped, every per-service action
  // (Assign, Copy last week, Auto-fill, Publish, the conflict checks) acts on this service, so a minute tick that
  // moved it at start + 2h would land a steward's next pick on the wrong service (audit of the plan, doAssign).
  // Services that arrive later are judged against the same moment.
  // ONLY SERVICES WITH A READABLE DATE ARE CANDIDATES. schSvcPast calls an undated service "not past" (never guessed
  // at), and an undated one sorts first, so without this filter an old record with no date (publishService has
  // written date '' before) became the opening service — a "NaN" chip that Assign, Auto-fill and Publish then acted
  // on (audit of 4c47c063, M1). With no dated service at all, the last one, as before.
  const openAt = useSchR(0);
  // A CHURCH SWITCH STARTS THE CHOICE AGAIN (re-audit of 59cd37eb, F1). DashRota stays mounted when a steward of two
  // churches switches identity, so the frozen moment, the pinned selection and the once-only scroll all belong to the
  // church they were made for. Reset here, during the render that first sees the new church.
  const churchNow = schDraftChurch();
  const churchSeen = useSchR(churchNow);
  const churchChanged = churchSeen.current !== churchNow;
  if (churchChanged) { churchSeen.current = churchNow; openAt.current = 0; }
  if (!openAt.current && sortedSvcs.length) openAt.current = nowD.getTime();
  const openD = openAt.current ? new Date(openAt.current) : nowD;
  const datedSvcs = sortedSvcs.filter(s => /^\d{4}-\d{2}-\d{2}$/.test(String((s && s.date) || '')));
  const defaultSvc = (datedSvcs.find(s => !schSvcPast(s, openD)) || datedSvcs[datedSvcs.length - 1] || sortedSvcs[sortedSvcs.length - 1] || {}).id;

  const [sel, setSel] = useSch(null);
  // OPEN SCROLLED TO THAT SERVICE. Once months of past services sit on the strip, a phone otherwise opens showing only
  // past chips. Fires ONCE per visit to the page, when the chip first exists (services and teams usually arrive after
  // the first paint), and never once the steward has picked a chip — so a later re-render can't yank the strip while
  // they scroll it. Sets the STRIP's own scrollLeft, chip at the start: scrollIntoView would also scroll the page and
  // every ancestor.
  const stripRef = useSchR(null);
  const stripScrolled = useSchR(false);
  useSchE(() => {
    const id = window._gotoRotaService;
    if (id) { delete window._gotoRotaService; setSel(id); stripScrolled.current = false; }
  });
  if (churchChanged) { stripScrolled.current = false; if (sel) setSel(null); }
  useSchE(() => {
    if (stripScrolled.current) return;
    const target = sel || defaultSvc;
    if (!target) return;
    const strip = stripRef.current;
    if (!strip || !strip.children || typeof strip.getBoundingClientRect !== 'function') return;
    const chip = Array.prototype.find.call(strip.children, c => c.getAttribute && c.getAttribute('data-svc-id') === String(target));
    if (!chip) return;
    stripScrolled.current = true;
    strip.scrollLeft = Math.max(0, strip.scrollLeft + chip.getBoundingClientRect().left - strip.getBoundingClientRect().left);
  }, [defaultSvc, sortedSvcs.length, teams.length > 0, sel]);
  const draftChurch = schDraftChurch();
  const [draft, setDraftState] = useSch(() => ({ ...(SCH_DRAFT_STORE[draftChurch] || {}) }));   // { svcId: assignMap } — local unsaved edits
  const setDraft = (v) => setDraftState(d => { const n = typeof v === 'function' ? v(d) : v; SCH_DRAFT_STORE[draftChurch] = n; return n; });
  const [assignSlot, setAssignSlot] = useSch(null);
  const [rosterTeam, setRosterTeam] = useSch(null);
  const [adding, setAdding] = useSch(false);
  const [editingSvc, setEditingSvc] = useSch(null);   // the service being edited (SchAddServiceModal in edit mode) | null
  const [fillMenu, setFillMenu] = useSch(false);
  const [confirmFill, setConfirmFill] = useSch(null);   // { title, label, msg, action } for the fill / copy / rotate confirm
  const [flash, setFlash] = useSch('');

  // Flip the visibility / auto-confirm immediately (visOverride), then let the real publish decide. On a write no
  // relay accepted (publishRotaSettings resolves null) the override is dropped so the control snaps back to the
  // relay's truth and an error is shown — no control reports "saved" on a refused write. The menu is NOT closed
  // here: the ✓ / switch shows the new state in place, which the previous synchronous closeVisMenu() hid.
  const applyRotaSettings = (patch) => {
    const nextVis = ('visibility' in patch) ? patch.visibility : rotaVis;
    const nextAuto = ('autoConfirm' in patch) ? !!patch.autoConfirm : autoConfirm;
    setVisOverride({ visibility: nextVis, autoConfirm: nextAuto });
    Promise.resolve(window.Steward.publishRotaSettings({ visibility: nextVis, autoConfirm: nextAuto }))
      .then(res => { if (!res) { setVisOverride(null); setFlash('Couldn’t save that setting — check your connection and try again.'); } })
      .catch(() => { setVisOverride(null); setFlash('Couldn’t save that setting — check your connection and try again.'); });
  };
  // Reconcile: once the relay-backed settings catch up to the optimistic override, clear it so the subscription
  // is the single source of truth again.
  useSchE(() => {
    if (!visOverride) return;
    if (rotaSettings && rotaSettings.visibility === visOverride.visibility && !!rotaSettings.autoConfirm === !!visOverride.autoConfirm) setVisOverride(null);
  }, [rotaSettings && rotaSettings.visibility, rotaSettings && rotaSettings.autoConfirm, visOverride]);

  // Seed each service's draft from its published rota the first time we see it, and follow the published rota
  // afterwards while the draft holds nothing of the steward's own. A newer published copy meeting an EDITED draft
  // is left alone here: rotaBehind() below sees it, and Publish refuses until the steward chooses.
  useSchE(() => {
    const bases = schBases(draftChurch);
    let changed = false; const next = { ...draft };
    rotas.forEach(r => {
      const copy = () => ({ ...(r.assign || {}) });
      const b = bases[r.service];
      if (!b) { bases[r.service] = { ts: r.ts || 0, assign: copy() }; if (next[r.service] === undefined) { next[r.service] = copy(); changed = true; } return; }
      if ((r.ts || 0) <= b.ts) return;
      const mine = next[r.service];
      if (mine === undefined || sameAssign(mine, b.assign) || sameAssign(mine, r.assign)) { bases[r.service] = { ts: r.ts || 0, assign: copy() }; next[r.service] = copy(); changed = true; }
    });
    if (changed) setDraft(next);
  }, [rotas]);
  // ⚠ A newer rota has been published for this service than the one the draft was built from, and the draft is not
  // that rota. Publishing the draft would replace the whole document and erase the other steward's change.
  const rotaBehind = (id) => {
    const p = persisted(id), b = schBases(draftChurch)[id], d = draft[id];
    return !!(p && b && d !== undefined && (p.ts || 0) > b.ts && !sameAssign(d, p.assign));
  };
  // …and the same, when the steward has also edited the draft (the case worth interrupting them for).
  const rotaConflict = (id) => { const b = schBases(draftChurch)[id]; return rotaBehind(id) && !!b && !sameAssign(draft[id], b.assign); };
  // Take the published rota as it now stands: the draft and the baseline both.
  const reloadRota = (id) => {
    const p = persisted(id); if (!p) return;
    schBases(draftChurch)[id] = { ts: p.ts || 0, assign: { ...(p.assign || {}) } };
    setDraft(d => ({ ...d, [id]: { ...(p.assign || {}) } }));
  };
  // Knowingly keep the steward's version over theirs: only the baseline moves.
  const keepMine = (id) => { const p = persisted(id); if (p) schBases(draftChurch)[id] = { ts: p.ts || 0, assign: { ...(p.assign || {}) } }; };
  const staleMsg = 'Someone else published this rota after you started. Reload to see theirs, or keep yours, which replaces theirs.';
  const skipNote = (n) => n ? ' - ' + n + ' skipped, changed by someone else (open each, reload)' : '';

  // A selection that is no longer in the list (another church's service after a switch, or a service that went away)
  // falls back to the opening service, never to "Add a service to start building a rota." (re-audit of 59cd37eb, F1).
  const svcId = (sel && sortedSvcs.some(s => s.id === sel)) ? sel : defaultSvc;
  const svc = sortedSvcs.find(s => s.id === svcId);
  const assign = (svcId && draft[svcId] !== undefined) ? draft[svcId] : (persisted(svcId) ? persisted(svcId).assign : {});
  const setAssign = (next) => setDraft(d => ({ ...d, [svcId]: next }));

  // coverage across all teams for this service
  let total = 0, filled = 0;
  teams.forEach(t => { const rs = rosterFor(t.id).roles; total += rs.length; rs.forEach(role => { const a = assign[t.id + '::' + role.id]; if (svcId && rotaSlotCovers(a, a && slotVerdict(svcId, t.id, role.id, a.pub))) filled++; }); });
  const gaps = total - filled;

  const pers = persisted(svcId);
  const isPublished = pers && pers.published && sameAssign(assign, pers.assign);

  // Assigning only edits the draft — the member is NOT asked until you Publish (so you can move people
  // around freely first). Publish then sends a "Can you serve?" to anyone newly assigned.
  // PIN THE SERVICE ON THE FIRST ACTION (audit of 4c47c063, M2; owner 2026-11-13). With nothing tapped, svcId is the
  // OPENING service, which is recomputed from the list on every render — so a service syncing in with an earlier date
  // moved the board, and a pick or a Publish then landed on a service the steward never chose. The first time they act
  // on a service (open a slot, open the Auto-fill menu or the pod menu, apply a pod, Copy last week, Auto-fill, Publish,
  // confirm a swap, reload, run sheet),
  // that service becomes the explicit selection, and only a tap on another chip moves it.
  const pinSel = () => { if (!sel && svcId) setSel(svcId); };
  // THE PICKER WRITES TO THE SERVICE IT WAS OPENED FOR: slot.service is the service on screen when the slot was
  // tapped, not whatever is selected when the person is chosen.
  const slotSvcId = (slot) => (slot && slot.service && slot.service.id) || svcId;
  const openSlot = (slot) => { pinSel(); setAssignSlot(slot); };
  const doAssign = (slot, person) => {
    const id = slotSvcId(slot);
    const next = { ...(assignFor(id) || {}), [slot.key]: { name: person.name, pub: person.pub || '' } };
    setDraft(d => ({ ...d, [id]: next })); setAssignSlot(null);
  };
  const clearSlot = (slot) => {
    const id = slotSvcId(slot);
    const next = { ...(assignFor(id) || {}) }; delete next[slot.key];
    setDraft(d => ({ ...d, [id]: next })); setAssignSlot(null);
  };
  // apply a serving pod: fill this team's role slots from the pod's saved role->person map, in one tap
  const applyPod = (team, pod) => {
    pinSel();
    const r = rosterFor(team.id); const next = { ...assign };
    (r.roles || []).forEach(role => {
      const pid = pod.fills && pod.fills[role.id];
      const person = pid ? (r.people || []).find(p => p.id === pid) : null;
      if (person && !isBlockedPub(person.pub)) next[team.id + '::' + role.id] = { id: person.id, name: person.name, pub: person.pub || '' };
    });
    setAssign(next); setFlash('Applied ' + pod.name); setTimeout(() => setFlash(''), 2000);
  };
  // rotate a team's pods round-robin across UPCOMING services (Pod A,B,C,A…) and publish each, so each
  // pod serves every Nth week automatically. Preserves other teams' assignments on those services.
  const rotatePods = (team) => {
    pinSel();
    const r = rosterFor(team.id); const pods = r.pods || []; if (!pods.length) return 0;
    const today = todayISO();
    const upcoming = (services || []).filter(s => (s.date || '') >= today).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const saves = []; let skipped = 0;
    upcoming.forEach((s, i) => {
      if (rotaBehind(s.id)) { skipped++; return; }   // someone else published since this draft was built: do not replace it
      const pod = pods[i % pods.length];
      const next = { ...(assignFor(s.id) || {}) };   // keep other teams' people
      (r.roles || []).forEach(role => {
        const pid = pod.fills && pod.fills[role.id];
        const person = pid ? (r.people || []).find(p => p.id === pid) : null;
        if (person && !isBlockedPub(person.pub)) next[team.id + '::' + role.id] = { id: person.id, name: person.name, pub: person.pub || '' };
      });
      if (s.id === svcId) setAssign(next);
      saves.push(window.Steward.publishRota({ service: s.id, published: true, assign: next })
        .then(async r => {
          if (r == null) return { rota: null, failed: 0, tried: 0 };
          setDraft(d => ({ ...d, [s.id]: next }));   // this service's draft is now what was published, selected or not, so its echo is not mistaken for someone else's
          const asked = await sendRequestsFor(s.id, s.date, s.time, s.name, next);
          return { rota: r, failed: asked.failed, tried: asked.tried, heldPubs: asked.heldPubs };
        }));
    });
    Promise.all(saves).then(out => {
      const lost = out.filter(r => r.rota == null).length;
      if (lost) { setFlash(schNoKey()); setTimeout(() => setFlash(''), 4000); return; }
      const unasked = out.reduce((n, r) => n + r.failed, 0);
      const rotLead = 'Rotated ' + pods.length + ' pods across ' + (upcoming.length - skipped) + ' service' + (upcoming.length - skipped === 1 ? '' : 's') + skipNote(skipped);
      if (unasked) { setFlash(unaskedFlash(rotLead, unasked, out.reduce((n, r) => n + r.tried, 0), 'Open each service and press Publish')); setTimeout(() => setFlash(''), 6000); return; }
      const rotHeld = new Set(out.flatMap(r => r.heldPubs || [])).size;   // PEOPLE, not slots: one person over four weeks is one
      if (rotHeld) { setFlash(heldFlash(rotLead, rotHeld, 'Open each service and press Publish')); setTimeout(() => setFlash(''), 6000); return; }
      setFlash(rotLead);
      setTimeout(() => setFlash(''), skipped ? 6000 : 2600);
    });
    return upcoming.length;
  };
  // already asked this person for this exact slot? (don't re-send on every publish)
  const alreadyAsked = (sId, tId, rId, pub) => requestsRef.current.some(q => q.serviceId === sId && q.teamId === tId && q.roleId === rId && q.memberPub === pub);
  // ⚠ THIS RETURNS A COUNT, AND EVERY CALLER MUST USE IT. It used to be a plain loop that threw away every
  // answer, so a steward whose requests all failed still read "Published — everyone assigned has been asked".
  // Measured 2026-09-16 by driving this screen with the requests refused: the flash was byte-identical to the
  // one a fully successful publish produces, while the volunteer's own app said "Your leader hasn't sent a
  // request for this yet". Two screens, one true, and nobody on the door.
  // sendServingRequest resolves NULL when no relay accepted (see src/steward.src.js — publish() returns false
  // and it maps that to null), so the engine always knew; only the screen discarded it.
  // Re-sending is safe and is the whole recovery: alreadyAsked reads the request documents the RELAY holds,
  // so an ask that never landed is not there, and pressing Publish again asks exactly the people who were
  // missed and nobody else.
  const sendRequestsFor = async (sId, sDate, sTime, sName, assignMap) => {
    // AUTO-CONFIRM: the church has turned off the accept step, so the assigned people are rostered as
    // confirmed and we send NOTHING — no "Can you serve?" request, and no informational DM either (the
    // simplest honest choice; anything sent here would have to NOT be accept-required, and the rota itself
    // already carries the assignment). This is the single point of use for all three callers (publish,
    // autoFillAhead, rotatePods, confirmSwap): gating here cannot be bypassed by one of them. Returning the
    // same zero-shaped result those callers expect ({tried,failed,held,heldPubs}) makes every flash read as
    // a clean publish with nothing outstanding. When OFF (default) the behaviour below is unchanged.
    if (autoConfirm) return { tried: 0, failed: 0, held: 0, heldPubs: [] };
    const jobs = []; const heldPubs = new Set();
    for (const key in assignMap) {
      const a = assignMap[key]; if (!a || !a.pub) continue;
      const [teamId, roleId] = key.split('::');
      if (alreadyAsked(sId, teamId, roleId, a.pub)) continue;
      // Holding a request to this person that we cannot open yet: it may BE this slot. Do not send a second one;
      // count it as not asked yet, so the flash says so and a later Publish (key in hand) asks exactly if needed.
      if (lockedFor(a.pub)) { heldPubs.add(a.pub); continue; }
      const team = teams.find(t => t.id === teamId); const m = team ? teamMeta(team) : {};
      const role = rosterFor(teamId).roles.find(r => r.id === roleId);
      jobs.push(Promise.resolve(window.Steward.sendServingRequest({ memberPub: a.pub, serviceId: sId, teamId, roleId, role: role ? role.name : '', teamName: m.name || (team && team.name) || 'Team', icon: m.icon, accent: m.accent, date: sDate, time: sTime, service: sName, note: `Can you serve on ${m.name || (team && team.name) || 'the team'} (${role ? role.name : ''})?` })).catch(() => null));
    }
    const out = await Promise.all(jobs);
    const failed = out.filter(r => r == null).length;
    // `held` is NOT a failure: nothing was sent and nothing went wrong — a request to that person is still opening.
    // Counted apart so the flash does not point at an error message that is not there (audit of d86fbac, #5).
    return { tried: out.length, failed, held: heldPubs.size, heldPubs: [...heldPubs] };
  };
  // "2 of 5 couldn't be asked", and what to do about it. One sentence, because it sits in a flash.
  //
  // ⚠ IT MUST NOT NAME A CAUSE. The first draft said "when you have signal" and a review refuted it: this
  // board sits directly under PublishErrorBanner (app/stew-dashboard.jsx), which is fed by the SAME failure
  // and already says the right thing per cause — "this part of the church hasn't been given to you", "open
  // Settings -> Relays", "trying again as-is won't help", "fix the date and time", and only in the fallback
  // case "check the connection". In three of those five, "when you have signal" told the steward the
  // opposite of the banner an inch above it. The banner owns the cause; this line owns the count.
  //
  // ⚠ AND IT MUST NAME THE RIGHT CONTROL. `retry` is passed in because the three callers are reached by
  // three different controls. Only publish() is reached by "Publish rota", and pressing it again re-sends
  // for the SELECTED service only — so on the bulk paths "press Publish again" named a button the steward
  // never pressed and would not have retried the other weeks anyway.
  // `retry` names the control, like unaskedFlash's: on the bulk paths "press Publish" re-sends for the SELECTED
  // service only, so they say to open each service (audit of 660f063, #4).
  const heldFlash = (lead, n, retry) => `${lead}. ${n} ${n === 1 ? 'person has' : 'people have'} an earlier request still opening — ${retry} in a moment to ask them.`;
  const unaskedFlash = (lead, failed, tried, retry) => `${lead}, but ${failed} of ${tried} couldn’t be asked yet. ${retry}; if it keeps failing, the message above says why.`;
  // How many slots each person ALREADY holds, over every service this board knows (drafts included), as a
  // Map of 'n:<name>' -> count. This is what Auto-fill rotates by — see fillAssign.
  const loadOf = () => {
    const m = new Map();
    (services || []).forEach(sv => {
      const a = assignFor(sv.id);
      if (a) Object.values(a).forEach(x => { if (x && x.name) m.set('n:' + x.name, (m.get('n:' + x.name) || 0) + 1); });
    });
    return m;
  };
  // pure: fill the gaps of `base` for a given date, not reusing anyone already on that day.
  //
  // ⚠ IT ROTATES. `load` is the running tally of how many slots each person holds; the one passed by a bulk run
  // is SHARED across every service it fills, so the next service starts from where the last one left off.
  // This used to take `avail[0]` — the first person listed on the roster — every time, so a quarter of weekly
  // services gave that one person a slot every single week and left everybody else on the roster idle (sim
  // 2026-10-02, item 33). Now it takes whoever holds the FEWEST, and breaks ties in roster order, so the first
  // person listed still goes first when everyone is level. Called with no `load` (a single-service fill) it
  // seeds one from what the board already shows, so that fill too lands on whoever has had least.
  const fillAssign = (base, date, svcId, load) => {
    const L = load || {};
    if (!L.counts) L.counts = loadOf();
    const next = { ...base };
    // clear slots whose member declined / asked to swap, so Auto-fill treats them as open — and
    // remember who said no so we don't put them straight back on.
    const noFor = {};
    for (const key in next) {
      const a = next[key]; if (!a || !a.name) continue;
      const [teamId, roleId] = key.split('::');
      const v = svcId ? slotVerdict(svcId, teamId, roleId, a.pub) : '';
      if (v === 'decline' || v === 'swap' || v === 'blocked') { const s = noFor[key] = noFor[key] || new Set(); s.add('n:' + a.name); if (a.pub) s.add('p:' + a.pub); delete next[key]; }
    }
    const used = new Set(Object.values(next).filter(a => a && a.name).map(a => 'n:' + a.name));
    // gather every empty slot + its eligible roster people (not away, not declined)
    const slots = [];
    teams.forEach(t => { const r = rosterFor(t.id); r.roles.forEach(role => {
      const key = t.id + '::' + role.id; if (next[key] && next[key].name) return;
      const no = noFor[key] || new Set();
      const cand = r.people.filter(p => !no.has('n:' + p.name) && !(p.pub && no.has('p:' + p.pub)) && !(p.pub && (unavail[p.pub] || []).includes(date)) && !isBlockedPub(p.pub));
      slots.push({ key, cand });
    }); });
    // fill the MOST-CONSTRAINED slot first (fewest free people), so people shared across teams don't
    // get grabbed by an early team and starve a later one — maximises how many slots get covered.
    while (true) {
      let best = null;
      for (const s of slots) {
        if (next[s.key] && next[s.key].name) continue;
        const avail = s.cand.filter(p => !used.has('n:' + p.name));
        if (!avail.length) continue;
        if (!best || avail.length < best.avail.length) best = { s, avail };
      }
      if (!best) break;
      // sort() is stable, so people with equal load stay in roster order
      const pick = best.avail.slice().sort((a, b) => (L.counts.get('n:' + a.name) || 0) - (L.counts.get('n:' + b.name) || 0))[0];
      next[best.s.key] = { name: pick.name, pub: pick.pub || '' };
      used.add('n:' + pick.name);
      L.counts.set('n:' + pick.name, (L.counts.get('n:' + pick.name) || 0) + 1);
    }
    return next;
  };
  const autoFill = () => { pinSel(); setAssign(fillAssign(assign, svc.date, svc.id)); setFlash('Filled the gaps — including anyone who said no'); setTimeout(() => setFlash(''), 2200); };
  // create + fill: generate weekly services for the period (if missing), then auto-fill & publish each
  //
  // TWO THINGS THIS CAN MEAN, and the menu now says which it is doing (sim 2026-10-02, item 33):
  //   default            CREATE a weekly copy of the service on screen, from its date, for `months`, then fill them
  //   { existingOnly }   create NOTHING: fill the gaps on the services already on the calendar in that window
  // The first used to be the only one, and it clones whatever is on screen — so a one-off (a Christmas service)
  // became a weekly service for a quarter with nothing but the word "weekly" in a confirm box.
  const autoFillAhead = async (months, opts) => {
    pinSel();
    setFillMenu(false);
    const createCopies = !(opts && opts.existingOnly);
    const until = schAddMonths(svc.date, months);
    const dates = createCopies ? schGenDates(svc.date, 'weekly', until) : sortedSvcs.filter(x => x.date >= svc.date && x.date <= until).map(x => x.date);
    const byDate = {}; sortedSvcs.forEach(s => { byDate[s.date] = s; });
    const ensured = [];
    // THE BULK PATH, AND THE ONE THE FIRST PASS OF THIS FIX MISSED (audit of 7a45d4d, finding 1). It was
    // left publishing a rota, ignoring the result, and calling sendRequestsFor unconditionally — which sends
    // an outward DM to every assigned member asking them to serve on a rota that reached no relay. Thirteen
    // services meant thirteen of those and then "Created + filled 13 services". Outward messages over work
    // that did not happen is the worst version of this bug, not a smaller one.
    // WAIT FOR THE KEY ONCE, NOT ONCE PER ROW. Each publisher waits up to NAME_KEY_WAIT_MS on its own, and
    // this loop is sequential, so a quarter of weekly services meant ~13 x 4s = 52 seconds frozen with
    // nothing disabled and no explanation. One readiness check up front turns that into one wait.
    // PROBE BY REWRITING THE SERVICE THAT IS ALREADY ON SCREEN, passing its own id.
    //
    // The first version published a NEW service for dates[0] — and schGenDates returns [startIso, …], so
    // dates[0] IS svc.date, the service the steward is looking at. That created a second "Sunday Gathering"
    // on the same day with a fresh id, the loop then wrote the rota to the duplicate, and every member saw
    // the service twice. Passing svc.id makes this a replaceable rewrite of the same document: it costs one
    // publish, tells us whether the key is there, and changes nothing.
    if (window.Steward.nameKeyReady && !window.Steward.nameKeyReady()) {
      const probe = await window.Steward.publishService({ id: svc.id, name: svc.name, date: svc.date, time: svc.time, calendarHidden: svc.calendarHidden, eventId: svc.eventId });
      if (probe == null) { setFlash(schNoKey()); setTimeout(() => setFlash(''), 4000); return; }
    }
    let lost = 0, unasked = 0, triedAsks = 0, skipped = 0; const heldAsks = new Set();
    const load = { counts: null };   // shared across every service below, so the fill ROTATES — see fillAssign
    for (const dt of dates) {
      if (byDate[dt]) { ensured.push(byDate[dt]); continue; }
      const ns = await window.Steward.publishService({ name: svc.name, date: dt, time: svc.time, calendarHidden: svc.calendarHidden, eventId: svc.eventId });
      if (ns) ensured.push(ns); else lost++;
    }
    for (const s of ensured) {
      if (rotaBehind(s.id)) { skipped++; continue; }   // someone else published since this draft was built: do not replace it
      const filled = fillAssign(assignFor(s.id) || {}, s.date, s.id, load);
      const r = await window.Steward.publishRota({ service: s.id, published: true, assign: filled });
      if (r == null) { lost++; continue; }   // do not ask anyone to serve on a rota that does not exist
      const asked = await sendRequestsFor(s.id, s.date, s.time, s.name, filled);
      unasked += asked.failed; triedAsks += asked.tried; (asked.heldPubs || []).forEach(p => heldAsks.add(p));
      setDraft(d => ({ ...d, [s.id]: filled }));   // as above: every service published, not only the selected one
    }
    if (lost) { setFlash(schNoKey()); setTimeout(() => setFlash(''), 4000); return; }
    const madeLead = `${createCopies ? 'Created + filled' : 'Filled the gaps on'} ${ensured.length - skipped} service${ensured.length - skipped === 1 ? '' : 's'}` + skipNote(skipped);
    if (unasked) { setFlash(unaskedFlash(madeLead, unasked, triedAsks, 'Open each service and press Publish')); setTimeout(() => setFlash(''), 6000); return; }
    if (heldAsks.size) { setFlash(heldFlash(madeLead, heldAsks.size, 'Open each service and press Publish')); setTimeout(() => setFlash(''), 6000); return; }
    setFlash(madeLead); setTimeout(() => setFlash(''), skipped ? 6000 : 2800);
  };
  const assignFor = (id) => (draft[id] !== undefined ? draft[id] : (persisted(id) ? persisted(id).assign : null));
  const copyLastWeek = () => {
    pinSel();
    // most recent earlier service that has any assignments (published OR draft)
    const earlier = sortedSvcs.filter(s => s.id !== svcId && (s.date || '') < (svc.date || '')).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const src = earlier.find(s => { const a = assignFor(s.id); return a && Object.values(a).some(x => x && x.name); });
    if (!src) { setFlash('No earlier rota with people to copy'); setTimeout(() => setFlash(''), 2400); return; }
    setAssign({ ...assignFor(src.id) }); setFlash(`Copied ${schParts(src.date).day} ${schParts(src.date).mon}`); setTimeout(() => setFlash(''), 2200);
  };
  const publish = async () => {
    pinSel();
    if (rotaBehind(svcId)) { setFlash('Not published - ' + staleMsg); setTimeout(() => setFlash(''), 5000); return; }
    const r = await window.Steward.publishRota({ service: svcId, published: true, assign });
    // Do NOT ask people to serve on a rota that was not saved: they would get the request and the rota would
    // not exist. sendRequestsFor is the outward-facing half, so it waits on the publish landing.
    if (r == null) { setFlash(schNoKey()); setTimeout(() => setFlash(''), 4000); return; }
    const asked = await sendRequestsFor(svcId, svc.date, svc.time, svc.name, assign);
    if (asked.failed) { setFlash(unaskedFlash('Published', asked.failed, asked.tried, 'Press Publish again')); setTimeout(() => setFlash(''), 5000); return; }
    if (asked.held) { setFlash(heldFlash('Published', asked.held, 'press Publish again')); setTimeout(() => setFlash(''), 5000); return; }
    // Honest confirmation: with auto-confirm on nobody was asked (they are rostered as confirmed), so the
    // flash must not claim they "have been asked" — that would describe a request this church chose not to send.
    setFlash(autoConfirm ? 'Published — everyone assigned is rostered' : 'Published — everyone assigned has been asked'); setTimeout(() => setFlash(''), 2400);
  };

  // "Publish mine anyway": the steward chose to replace theirs, so from here the draft is based on it.
  const publishMine = () => { keepMine(svcId); return publish(); };

  // PUBLISH ALL UNPUBLISHED DRAFTS (pilot feedback item A). Iterates every upcoming service whose local
  // draft differs from its persisted rota and publishes each. Stale services (another steward changed
  // since this draft was built) are skipped, not silently overwritten — the same guard publish() keeps.
  // Pattern: rotatePods (line ~1109) and autoFillAhead (line ~1270).
  const publishAll = async () => {
    const today = window.todayISO ? window.todayISO() : '';
    const upcoming = sortedSvcs.filter(s => (s.date || '') >= today);
    const dirty = upcoming.filter(s => {
      const d = assignFor(s.id);
      const p = persisted(s.id);
      if (d == null) return false;                               // no draft: nothing to publish
      if (p && p.published && sameAssign(d, p.assign)) return false;  // already published and unchanged
      return true;
    });
    if (!dirty.length) { setFlash('Nothing to publish — every upcoming rota is already up to date'); setTimeout(() => setFlash(''), 2600); return; }
    let published = 0, skipped = 0, lost = 0, unasked = 0, triedAsks = 0;
    const heldAsks = new Set();
    for (const s of dirty) {
      if (rotaBehind(s.id)) { skipped++; continue; }
      const a = assignFor(s.id);
      const r = await window.Steward.publishRota({ service: s.id, published: true, assign: a });
      if (r == null) { lost++; continue; }
      setDraft(d => ({ ...d, [s.id]: a }));
      const asked = await sendRequestsFor(s.id, s.date, s.time, s.name, a);
      unasked += asked.failed; triedAsks += asked.tried; (asked.heldPubs || []).forEach(p => heldAsks.add(p));
      published++;
    }
    if (lost) { setFlash(schNoKey()); setTimeout(() => setFlash(''), 4000); return; }
    const lead = 'Published ' + published + ' service' + (published === 1 ? '' : 's') + skipNote(skipped);
    if (unasked) { setFlash(unaskedFlash(lead, unasked, triedAsks, 'Open each service and press Publish')); setTimeout(() => setFlash(''), 6000); return; }
    if (heldAsks.size) { setFlash(heldFlash(lead, heldAsks.size, 'Open each service and press Publish')); setTimeout(() => setFlash(''), 6000); return; }
    setFlash(lead); setTimeout(() => setFlash(''), skipped ? 6000 : 2600);
  };

  // DELETE A SERVICE (pilot feedback item B). Tombstones the service doc and its rota doc via
  // Steward.removeService + Steward.removeRota. A confirmation dialog (SkConfirm) is required.
  const [confirmDeleteSvc, setConfirmDeleteSvc] = useSch(null);   // { id, name, date } | null
  const [deleteBusy, setDeleteBusy] = useSch(false);
  const deleteService = async (s) => {
    if (!s || !window.Steward) return;
    setDeleteBusy(true);
    await Promise.resolve(window.Steward.removeRota(s.id)).catch(() => null);
    await Promise.resolve(window.Steward.removeService(s.id)).catch(() => null);
    setDeleteBusy(false);
    setDraft(d => { const n = { ...d }; delete n[s.id]; return n; });
    setConfirmDeleteSvc(null);
    if (sel === s.id) setSel(null);   // fall back to the opening service
    setFlash('Removed "' + (s.name || 'Service') + '"'); setTimeout(() => setFlash(''), 2400);
  };

  // ONE TAP TO CONFIRM A SWAP (owner, 2026-10-02: "after the teammate says yes, the steward confirms the swap with
  // one tap"). Puts the teammate on the slot, publishes the rota, and asks them through the ordinary "Can you
  // serve?" request (alreadyAsked is per person, so they have none for this slot yet). It sends nothing if the rota
  // did not save — the same rule publish() keeps — and says so.
  const confirmSwap = async (slot, from, mate) => {
    pinSel();
    if (rotaBehind(svcId)) { setFlash('Not swapped - ' + staleMsg); setTimeout(() => setFlash(''), 5000); return; }
    const next = { ...assign, [slot.key]: { id: mate.id, name: mate.name, pub: mate.pub || '' } };
    setAssign(next);
    const r = await window.Steward.publishRota({ service: svcId, published: true, assign: next });
    if (r == null) { setFlash(schNoKey()); setTimeout(() => setFlash(''), 4000); return; }
    const asked = await sendRequestsFor(svcId, svc.date, svc.time, svc.name, next);
    if (asked.failed) { setFlash(unaskedFlash('Swapped — ' + mate.name + ' is on ' + (slot.role.name || 'the role'), asked.failed, asked.tried, 'Press Publish again')); setTimeout(() => setFlash(''), 5000); return; }
    setFlash('Swapped: ' + mate.name + ' now covers ' + (slot.role.name || 'the role') + ' for ' + from); setTimeout(() => setFlash(''), 3200);
  };

  if (teams.length === 0) {
    return (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <TeamRemovalHost />
        <div style={{ textAlign: 'center', maxWidth: 380 }}>
          <div style={{ width: 56, height: 56, borderRadius: 16, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><Icon name="hand" size={28} /></div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 19, marginBottom: 6 }}>Build your first team</div>
          <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.55, marginBottom: 16 }}>Create a ministry team (Welcome, Worship, Kids…) with the roles it fills. Then add a service and put people on — gaps glow gold so coverage reads at a glance.</p>
          <button onClick={onNewTeam} className="sk-btn sk-btn--clay" style={{ padding: '11px 18px' }}><Icon name="plus" size={16} color="var(--on-clay)" /> New team</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* service strip + fixed add-service button (outside the scroller so it stays reachable) */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, paddingBottom: 14, flexShrink: 0 }}>
        <div ref={stripRef} className="no-scrollbar" onWheel={e => { if (stripRef.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); stripRef.current.scrollLeft += e.deltaY; } }} style={{ flex: 1, minWidth: 0, display: 'flex', gap: 9, overflowX: 'auto' }}>
        {sortedSvcs.map(s => {
          const on = s.id === svcId; const p = schParts(s.date);
          // A PAST SERVICE STAYS WHERE IT IS, FADED, MARKED "Past", AND STILL SELECTABLE. Less faded while selected,
          // so the selected border stays easy to see. THE FADE IS KEPT READABLE: at .75 the smallest text (the
          // --ink-3 month/time line) is 3.19:1 on --surface, and at .85 it is ~3.6:1 on the selected tint; at the
          // first cut's .5 it was 2.05:1 (audit of 4c47c063, L3). The "Past" mark sits outside the fade.
          const past = schSvcPast(s, nowD);
          return (
            <button key={s.id} data-svc-id={s.id} aria-pressed={on} onClick={() => setSel(s.id)} title={past ? 'This service has passed — show its rota' : 'Show this service’s rota'} style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '9px 14px', borderRadius: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)', textAlign: 'left',
              border: on ? '2px solid var(--clay)' : '1px solid var(--line)', background: on ? 'color-mix(in oklab, var(--clay) 8%, var(--surface))' : 'var(--surface)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, opacity: past ? (on ? 0.85 : 0.75) : 1 }}>
              <div style={{ textAlign: 'center', lineHeight: 1 }}><div style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--clay-ink)', textTransform: 'uppercase' }}>{p.dow}</div><div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 17 }}>{p.day}</div></div>
              <div><div style={{ fontWeight: 700, fontSize: 13.5 }}>{s.name}</div><div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{p.mon} · {s.time}</div></div>
              </div>
              {past ? <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: 0.4 }}>Past</span> : null}
            </button>
          );
        })}
        </div>
        <button onClick={() => setAdding(true)} title="Add a service to put people on" style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 7, padding: '9px 14px', borderRadius: 14, cursor: 'pointer', border: '1px dashed var(--line)', background: 'transparent', color: 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13 }}><Icon name="plus" size={15} color="currentColor" /> Service</button>
      </div>

      {!svc ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)', fontSize: 14 }}>Add a service to start building a rota.</div>
      ) : (
        <React.Fragment>
          {/* ONE LINE, and the team cards are not restyled: a past service can still be edited and published. */}
          {schSvcPast(svc, nowD) ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', margin: '0 0 8px' }}>This service has passed</div> : null}
          {/* coverage bar + actions */}
          <div style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'stretch' : 'center', gap: narrow ? 12 : 16, padding: '14px 16px', borderRadius: 16, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0, flex: narrow ? 'none' : 1 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 18 }}>{filled}/{total} <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink-3)' }}>roles filled</span></div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, marginTop: 2, color: gaps ? '#8a6717' : 'var(--sage-ink)' }}>{gaps ? <><Icon name="sparkle" size={13} color="var(--gold)" /> {gaps} gap{gaps > 1 ? 's' : ''} to fill</> : <><Icon name="check" size={13} stroke={2.6} color="var(--sage)" /> Fully covered</>}</div>
              </div>
              <div style={{ flex: 1, height: 8, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden', minWidth: 80 }}><div style={{ width: `${total ? (filled / total) * 100 : 0}%`, height: '100%', background: gaps ? 'linear-gradient(90deg, var(--sage), var(--gold))' : 'var(--sage)', borderRadius: 999, transition: 'width .3s' }} /></div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexShrink: 0, flexWrap: 'wrap', justifyContent: narrow ? 'flex-end' : 'initial' }}>
            <button onClick={copyLastWeek} className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13 }}><Icon name="copy" size={15} color="currentColor" /> Copy last week</button>
            <div style={{ position: 'relative' }}>
              <button onClick={() => { pinSel(); setFillMenu(v => !v); }} title="Let the app suggest people to fill the empty roles" aria-expanded={!!fillMenu} className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13 }}><Icon name="sparkle" size={15} color="currentColor" /> Auto-fill <Icon name="chevD" size={13} color="currentColor" /></button>
              {fillMenu ? (
                <React.Fragment>
                  <div onClick={() => setFillMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
                  <div style={{ position: 'absolute', top: '110%', right: 0, zIndex: 41, width: 292, maxWidth: '86vw', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, boxShadow: 'var(--shadow-lg)', padding: 6 }}>
                    {/* SAY WHAT EACH ENTRY DOES, AND NAME THE SERVICE IT DOES IT TO. The two "Create + fill" entries
                        cloned whichever service was on screen into a weekly series, and said so only as "weekly"
                        inside a confirm box — so a one-off (a Christmas service) could turn into a quarter of
                        weekly services (sim 2026-10-02, item 33). There are now two kinds of entry and the labels
                        keep them apart: FILL fills gaps on services that already exist and creates nothing; ADD
                        WEEKLY COPIES creates new ones from the service on screen. */}
                    {(() => {
                      const when = schParts(svc.date).dow + ' ' + schParts(svc.date).day + ' ' + schParts(svc.date).mon;
                      const nm = svc.name || 'this service';
                      const span = (m) => { const until = schAddMonths(svc.date, m); return { until, existing: sortedSvcs.filter(x => x.date >= svc.date && x.date <= until).length, copies: schGenDates(svc.date, 'weekly', until).length }; };
                      const entries = [['This service only', () => { setFillMenu(false); autoFill(); }, 'Fill the gaps on ' + nm + ', ' + when]];
                      [[1, 'this month', '~4 weeks'], [3, 'this quarter', '~3 months']].forEach(([m, lbl, long]) => {
                        const sp = span(m);
                        entries.push(['Fill existing services — ' + lbl, () => { setFillMenu(false); setConfirmFill({ msg: 'Fill the gaps on the ' + sp.existing + ' service' + (sp.existing === 1 ? '' : 's') + ' already on the calendar over the next ' + long + ', starting ' + when + '? This creates nothing new. It publishes each rota and asks the people assigned to serve.', action: () => autoFillAhead(m, { existingOnly: true }) }); },
                          'The ' + sp.existing + ' service' + (sp.existing === 1 ? '' : 's') + ' already on the calendar. Creates nothing']);
                        entries.push(['Add weekly copies — ' + lbl, () => { setFillMenu(false); setConfirmFill({ msg: 'Add a copy of “' + nm + '” (' + (svc.time || '') + ') EVERY WEEK from ' + when + ' for the next ' + long + ' — ' + sp.copies + ' services in all, any already on the calendar kept — and fill them? This publishes them and asks the people assigned to serve.', action: () => autoFillAhead(m) }); },
                          'Repeats “' + nm + '” every week — adds up to ' + sp.copies + ' services']);
                      });
                      return entries;
                    })().map(([t, go, s]) => (
                      <button key={t} onClick={go} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 11px', borderRadius: 9, border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'var(--font-ui)' }} onMouseDown={e => e.preventDefault()}>
                        <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>{t}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{s}</div>
                      </button>
                    ))}
                  </div>
                </React.Fragment>
              ) : null}
            </div>
            {/* WHO SEES THE ROTA. The wording here is deliberate and must stay honest: rota documents are
                sealed under the church name key that EVERY member holds, so this changes who the relay will
                SEND the rota to from now on — it cannot reach back onto a phone that already downloaded one.
                Real protection against everyone who has not fetched it, and not a wall between members. */}
            <div style={{ position: 'relative' }} onKeyDown={e => { if (e.key === 'Escape' && visMenu) { e.stopPropagation(); closeVisMenu(); } }}>
              {/* NOT aria-haspopup="menu". This popup is two plain buttons: it has no menu roles, the arrow
                  keys a menu implies do nothing, and announcing one promises a keyboard model that is not
                  here. aria-expanded is true and useful; the rest was a claim, so it is gone. */}
              <button ref={visBtnRef} onClick={() => setVisMenu(v => !v)} title="Choose who can see this church's rota" aria-expanded={!!visMenu} aria-label={'Who can see the rota: ' + (ROTA_VIS_LABEL[rotaVis] || ROTA_VIS_LABEL.church) + '. Change this'} className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13 }}>
                <Icon name="users" size={15} color="currentColor" /> {ROTA_VIS_LABEL[rotaVis] || ROTA_VIS_LABEL.church} <Icon name="chevD" size={13} color="currentColor" /></button>
              {visMenu ? (
                <React.Fragment>
                  <div onClick={closeVisMenu} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
                  <div style={{ position: 'absolute', top: '110%', right: 0, zIndex: 41, width: 268, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, boxShadow: 'var(--shadow-lg)', padding: 6 }}>
                    {/* TWO SETTINGS, NOT THREE. A 'stewards only' option was built and then withdrawn by the
                        owner, for a reason worth keeping written down: a member's own "you're serving on
                        Sunday" card is read out of the SAME rota document as the church-wide view (see
                        myRotaSlots in app/app.jsx), and the relay cannot serve half a document — the
                        assignments inside it are sealed, so it cannot tell who is on which row. Refusing the
                        document to ordinary members therefore also stops telling volunteers they are
                        rostered, silently. 'Serving teams' has no such edge: the only people who lose the
                        church-wide view are people who had no slots in it anyway. The relay still HONOURS
                        'stewards' if it ever meets one, so the two surfaces cannot disagree. */}
                    {[['church', 'Everyone in the church', 'Any member can see who is serving'],
                      ['team', 'People on the serving teams', 'Only members on a team roster — they still see their own slots']].map(([v, t, s]) => (
                      <button key={v} aria-pressed={v === rotaVis} onClick={() => { if (v !== rotaVis) applyRotaSettings({ visibility: v }); }} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 11px', borderRadius: 9, border: 'none', background: v === rotaVis ? 'color-mix(in oklab, var(--clay) 10%, transparent)' : 'transparent', cursor: 'pointer', fontFamily: 'var(--font-ui)' }} onMouseDown={e => e.preventDefault()}>
                        <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>{t}{v === rotaVis ? ' ✓' : ''}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{s}</div>
                      </button>
                    ))}
                    <div style={{ fontSize: 11, color: 'var(--ink-3)', lineHeight: 1.45, padding: '7px 11px 4px', borderTop: '1px solid var(--line)', marginTop: 4 }}>
                      Applies from now on, and only on relays that support it. Anyone whose phone already
                      downloaded the rota keeps that copy, and a relay running an older version will go on
                      serving it to everyone.
                    </div>
                    {/* AUTO-CONFIRM SERVING. Off by default (today's behaviour: Publish DMs each assigned
                        person a "Can you serve?" request they accept). On, Publish rosters them as confirmed
                        and asks nobody. This is consent/availability only — it is NOT the safeguarding
                        clearance/check-in gate, which is a separate capability-gated subsystem and is
                        unaffected. Writes the same church-signed settings doc as the visibility choice. */}
                    <button role="switch" aria-checked={autoConfirm} aria-label="Auto-confirm serving: roster assigned people without asking them to accept" onClick={() => applyRotaSettings({ autoConfirm: !autoConfirm })} style={{ display: 'flex', alignItems: 'flex-start', gap: 9, width: '100%', textAlign: 'left', padding: '9px 11px', marginTop: 4, borderRadius: 9, border: 'none', borderTop: '1px solid var(--line)', background: autoConfirm ? 'color-mix(in oklab, var(--clay) 10%, transparent)' : 'transparent', cursor: 'pointer', fontFamily: 'var(--font-ui)' }} onMouseDown={e => e.preventDefault()}>
                      <div style={{ flexShrink: 0, width: 34, height: 20, borderRadius: 999, background: autoConfirm ? 'var(--sage)' : 'var(--line)', position: 'relative', transition: 'background .15s', marginTop: 1 }}>
                        <div style={{ position: 'absolute', top: 2, left: autoConfirm ? 16 : 2, width: 16, height: 16, borderRadius: 999, background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.25)', transition: 'left .15s' }} />
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>Auto-confirm serving{autoConfirm ? ' ✓' : ''}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Roster people without asking them to accept. When off, each assigned person gets a "Can you serve?" request to confirm.</div>
                      </div>
                    </button>
                  </div>
                </React.Fragment>
              ) : null}
            </div>
            <button onClick={() => { pinSel(); setRunsheetOpen(true); }} title="Plan the order of service — items, who leads each, and songs" className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13 }}><Icon name="note" size={15} color="currentColor" /> Run sheet</button>
            <button onClick={publish} className={isPublished ? 'sk-btn' : 'sk-btn sk-btn--clay'} style={{ padding: '9px 15px', fontSize: 13, background: isPublished ? 'var(--sage)' : undefined, color: 'var(--on-clay)' }}>
              <Icon name={isPublished ? 'check' : 'send'} size={15} color="#fff" /> {isPublished ? 'Published' : (pers && pers.published ? 'Publish changes' : 'Publish rota')}</button>
            <button onClick={publishAll} title="Publish every upcoming service that has unpublished changes" className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13 }}><Icon name="send" size={15} color="currentColor" /> Publish all</button>
            <button onClick={() => { pinSel(); setEditingSvc(svc); }} title="Edit this service's name, date or time" className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13 }}><Icon name="pen" size={15} color="currentColor" /> Edit</button>
            <button onClick={() => { pinSel(); setConfirmDeleteSvc(svc); }} title="Remove this service and its rota" className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13 }}><Icon name="trash" size={15} color="currentColor" /> Remove</button>
            </div>
          </div>
          {rotaConflict(svcId) ? <div role="alert" style={{ fontSize: 13, color: 'var(--clay-ink)', fontWeight: 700, lineHeight: 1.5, margin: '0 0 10px', padding: '10px 12px', borderRadius: 12, background: 'color-mix(in oklab, var(--gold) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 40%, transparent)' }}>
            Someone else published this rota after you started. Reload to see theirs - or keep yours, which replaces theirs.
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <button onClick={() => { pinSel(); reloadRota(svcId); }} className="sk-btn" style={{ padding: '7px 12px', fontSize: 12.5 }}>Reload their version</button>
              <button onClick={publishMine} className="sk-btn sk-btn--ghost" style={{ padding: '7px 12px', fontSize: 12.5 }}>Publish mine anyway</button>
            </div>
          </div> : null}
          {runsheetOpen ? <RunsheetModal service={svc} sheet={(runsheets.find(r => r.id === svc.id) || {}).items || []} onClose={() => setRunsheetOpen(false)} /> : null}

          {/* team cards */}
          {/* gridAutoRows: max-content IS THE FIX FOR THE 10px CARDS, and it is easy to delete as a tidy-up.
              Each card below is `overflow: hidden`, which makes it a scroll container, and a scroll container's
              automatic minimum size is ZERO. So with the default `auto` rows this definite-height grid
              (`flex: 1; minHeight: 0`) shared its own height out among the rows instead of letting them
              overflow: on a 360x730 phone with three teams the rows resolved to 10px 10px 10px 96px, in
              landscape to 2px, and `overflow: auto` had nothing to scroll — every Assign button was clipped
              away (UI audit 2026-09-19, p/here/01-46-rota-full.png). Sizing the rows to their content
              restores the overflow, so the grid scrolls and the cards are whole at every size. Not
              `minHeight` on the cards: that grows the cards without growing the tracks, so they overlap.
              Measured in scripts/the-rota-teams-are-reachable-on-the-phone.test.mjs.

              AND A FLOOR ON PHONES. This grid is `flex: 1` of a column that is exactly as tall as <main>; the
              service strip and the summary card above it do not shrink. On a phone held sideways (730x328)
              the console's header takes 207px, <main> has 121px, those two rows already overrun it, and the
              grid's box came out 0px tall — whole cards, no window to see them through. On phones the grid
              therefore keeps at least 120px (a card's header and one Assign slot under the finger); the
              column overflows by that much and <main> scrolls to it. Portrait is untouched by the floor
              (the grid's share there is ~167px on the Oppo) so the flash toast, which sits at the bottom of
              this column, stays on screen where it always was. Desktop keeps the pinned layout. */}
          <div className="no-scrollbar" style={{ flex: 1, minHeight: narrow ? 120 : 0, overflow: 'auto', marginTop: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gridAutoRows: 'max-content', gap: 14, alignContent: 'start' }}>
            {teams.map(t => {
              const m = teamMeta(t); const r = rosterFor(t.id);
              const tFilled = r.roles.filter(role => { const a = assign[t.id + '::' + role.id]; return rotaSlotCovers(a, a && slotVerdict(svc.id, t.id, role.id, a.pub)); }).length;
              return (
                <div key={t.id} style={{ borderRadius: 18, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', overflow: 'hidden' }}>
                  <div style={{ padding: '13px 15px', borderBottom: '1px solid var(--line)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 34, height: 34, borderRadius: 11, background: `color-mix(in oklab, ${m.accent} 16%, var(--surface))`, color: m.accent, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name={m.icon} size={19} /></div>
                      <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}{r.hidden ? <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-3)', marginLeft: 6, textTransform: 'uppercase', letterSpacing: 0.3 }}>Hidden</span> : null}</div><div style={{ fontSize: 11.5, color: r.roles.length && tFilled === r.roles.length ? 'var(--sage-ink)' : 'var(--ink-3)', fontWeight: 600 }}>{tFilled}/{r.roles.length} filled</div></div>
                      <button onClick={() => toggleTeamHidden(t.id, r)} title={r.hidden ? 'Show this team in the member app' : 'Hide this team from the member app'} aria-label={r.hidden ? 'Show ' + m.name + ' in the member app' : 'Hide ' + m.name + ' from the member app'} style={{ border: '1px solid var(--line)', background: r.hidden ? 'color-mix(in oklab, var(--gold) 12%, var(--surface))' : 'var(--surface)', borderRadius: 9, padding: '5px 8px', cursor: 'pointer', color: r.hidden ? '#8a6717' : 'var(--ink-3)', display: 'flex', alignItems: 'center', flexShrink: 0 }}><Icon name={r.hidden ? 'eyeOff' : 'eye'} size={14} color="currentColor" /></button>
                      <button onClick={() => { if (!r._locked) setRosterTeam(t); }} disabled={!!r._locked} title={r._locked ? 'Can’t read this team yet' : 'Manage roster'} style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '5px 10px', cursor: r._locked ? 'default' : 'pointer', opacity: r._locked ? 0.5 : 1, color: 'var(--ink-2)', display: 'flex', alignItems: 'center', gap: 5, fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12, flexShrink: 0 }}><Icon name="users" size={14} /> Roster</button>
                      {/* THE CARE TEAM IS NOT OFFERED FOR DELETION (owner, 2026-10-13), rather than led into a
                          confirm dialog that cannot complete: disabled, with the reason in the tooltip and in the
                          label a screen reader reads. TeamRemoval.ask and Steward.removeTeam refuse it as well. */}
                      <button onClick={() => TeamRemoval.ask(t)} disabled={trs.careTeamId === t.id} title={trs.careTeamId === t.id ? (trs.careWhy || '') : 'Delete team'} aria-label={trs.careTeamId === t.id ? 'Delete team ' + m.name + ' — ' + (trs.careWhy || '') : 'Delete team ' + m.name} style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '5px 8px', cursor: trs.careTeamId === t.id ? 'default' : 'pointer', opacity: trs.careTeamId === t.id ? 0.4 : 1, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', flexShrink: 0 }}><Icon name="trash" size={14} color="currentColor" /></button>
                    </div>
                    {(r.pods && r.pods.length) ? (
                      <select value="" onFocus={pinSel} onMouseDown={pinSel} onChange={e => {
                        const v = e.target.value; e.target.value = '';
                        if (v === '__rotate__') { setConfirmFill({ title: 'Rotate pods?', label: 'Rotate', msg: 'Rotate ' + r.pods.length + ' pods across all upcoming services for ' + m.name + '?\n\nEach pod serves every ' + r.pods.length + ' weeks. This publishes them and asks everyone assigned.', action: () => rotatePods(t) }); }
                        else { const pod = (r.pods || []).find(p => p.id === v); if (pod) applyPod(t, pod); }
                      }} title="Apply a serving pod" style={{ width: '100%', boxSizing: 'border-box', marginTop: 10, border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '7px 9px', cursor: 'pointer', color: 'var(--clay-ink)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, appearance: 'auto' }}>
                        <option value="">Apply a serving pod…</option>
                        {r.pods.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                        {r.pods.length > 1 ? <option value="__rotate__">↻ Rotate across upcoming weeks</option> : null}
                      </select>
                    ) : null}
                  </div>
                  <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {r._locked ? <div role="status" style={{ fontSize: 12.5, color: 'var(--ink-3)', padding: '4px 2px', fontWeight: 600 }}>Can’t read this team yet</div>
                      : r.roles.length === 0 ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', padding: '4px 2px' }}>No roles — add some via <b>Roster</b>.</div> : null}
                    {r.roles.map(role => {
                      const key = t.id + '::' + role.id; const a = assign[key];
                      const slot = { key, service: svc, team: t, role };
                      if (a && a.name) {
                        const verdict = slotVerdict(svc.id, t.id, role.id, a.pub);
                        const vmap = {
                          accept: { fg: 'var(--sage)', bg: 'var(--sage)', soft: 8, line: 32, label: 'Accepted', ic: 'check' },
                          decline: { fg: 'var(--clay)', bg: 'var(--clay)', soft: 9, line: 40, label: 'Declined', ic: 'x' },
                          swap: { fg: '#8a6717', bg: 'var(--gold)', soft: 10, line: 40, label: 'Wants swap', ic: 'swap' },
                          pending: { fg: 'var(--ink-3)', bg: 'var(--ink-3)', soft: 5, line: 20, label: 'Asked', ic: 'clock' },
                          locked: { fg: 'var(--ink-3)', bg: 'var(--ink-3)', soft: 5, line: 20, label: 'Opening…', ic: 'clock' },
                          blocked: { fg: 'var(--clay)', bg: 'var(--clay)', soft: 9, line: 40, label: 'Blocked', ic: 'x' },
                          '': { fg: 'var(--sage)', bg: 'var(--sage)', soft: 8, line: 32, label: '', ic: 'check' },
                        };
                        const sw = verdict === 'swap' ? swapInfo(svc.id, t.id, role.id, a.pub) : null;
                        const swFirst = sw && sw.mate ? (sw.mate.name || '').split(' ')[0] : '';
                        // The label says WHO was asked and what they answered, instead of a bare "Wants swap".
                        const swapLabel = !swFirst ? 'Wants swap' : sw.yes === true ? swFirst + ' said yes' : sw.yes === false ? 'Wants swap — ' + swFirst + ' said no' : 'Wants swap — asked ' + swFirst;
                        const vm = verdict === 'swap' ? { ...vmap.swap, label: swapLabel } : (vmap[verdict] || vmap['']);
                        return (
                          <React.Fragment key={role.id}>
                          <button onClick={() => openSlot(slot)} title="Change who’s on this slot" aria-label={(role.name || 'This role') + ': ' + a.name + (vm.label ? ' — ' + vm.label : '') + '. Change who’s on this slot'} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', borderRadius: 12, cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', border: `1px solid color-mix(in oklab, ${vm.bg} ${vm.line}%, var(--line))`, background: `color-mix(in oklab, ${vm.bg} ${vm.soft}%, var(--surface))` }}>
                            <div style={{ width: 28, height: 28, borderRadius: 999, flexShrink: 0, background: `linear-gradient(150deg, ${m.accent}, color-mix(in oklab, ${m.accent} 60%, #16120c))`, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 10.5 }}>{a.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}</div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 600 }}>{role.name}{vm.label ? <span style={{ color: vm.fg, marginLeft: 6, fontWeight: 700 }}>· {vm.label}</span> : null}</div>
                              <div style={{ fontWeight: 700, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textDecoration: (verdict === 'decline' || verdict === 'blocked') ? 'line-through' : 'none', color: (verdict === 'decline' || verdict === 'blocked') ? 'var(--ink-3)' : 'var(--ink)' }}>{a.name}</div>
                            </div>
                            <Icon name={vm.ic} size={15} stroke={2.4} color={vm.fg} />
                          </button>
                          {sw && sw.mate && sw.yes === true ? (
                            <button onClick={() => confirmSwap(slot, a.name, sw.mate)} aria-label={'Confirm the swap: ' + sw.mate.name + ' takes ' + (role.name || 'this role') + ' from ' + a.name} className="sk-btn sk-btn--clay" style={{ padding: '8px 11px', fontSize: 12.5 }}><Icon name="check" size={14} color="var(--on-clay)" /> Confirm: {sw.mate.name} covers</button>
                          ) : null}
                          </React.Fragment>
                        );
                      }
                      return (
                        <button key={role.id} onClick={() => openSlot(slot)} aria-label={'Assign someone to ' + (role.name || 'this role')} title={'Assign someone to ' + role.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', borderRadius: 12, cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', border: '1.5px dashed color-mix(in oklab, var(--gold) 55%, var(--line))', background: 'color-mix(in oklab, var(--gold) 8%, var(--surface))' }}>
                          <div style={{ width: 28, height: 28, borderRadius: 999, flexShrink: 0, background: 'color-mix(in oklab, var(--gold) 20%, var(--surface))', color: '#8a6717', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="plus" size={15} /></div>
                          <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 600 }}>{role.name}</div><div style={{ fontWeight: 700, fontSize: 13.5, color: '#8a6717' }}>Assign</div></div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {/* always-visible add-team card (the topbar button can scroll out of view) */}
            <button onClick={onNewTeam} style={{ minHeight: 96, borderRadius: 18, border: '1.5px dashed color-mix(in oklab, var(--clay) 45%, var(--line))', background: 'color-mix(in oklab, var(--clay) 5%, var(--surface))', color: 'var(--clay-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 14 }}><Icon name="plus" size={17} color="currentColor" /> New team</button>
          </div>
        </React.Fragment>
      )}

      <TeamRemovalHost />
      {confirmFill ? <SkConfirm icon="refresh" title={confirmFill.title || 'Fill services?'} body={confirmFill.msg} confirmLabel={confirmFill.label || 'Fill'} onConfirm={() => { const a = confirmFill.action; setConfirmFill(null); a(); }} onCancel={() => setConfirmFill(null)} /> : null}
      {confirmDeleteSvc ? <SkConfirm icon="trash" tint="var(--clay-ink)" title={'Remove "' + (confirmDeleteSvc.name || 'Service') + '"?'} body={'This removes the service on ' + (confirmDeleteSvc.date || 'this date') + ' and its rota for everyone. Anyone already asked to serve will not be told automatically.\n\nTHIS CANNOT BE UNDONE.'} confirmLabel={deleteBusy ? 'Removing…' : 'Remove service'} busy={deleteBusy} onConfirm={() => deleteService(confirmDeleteSvc)} onCancel={() => { if (!deleteBusy) setConfirmDeleteSvc(null); }} /> : null}
      {flash ?<div style={{ position: 'absolute', bottom: 8, left: '50%', transform: 'translateX(-50%)', background: 'var(--ink)', color: 'var(--paper)', padding: '9px 16px', borderRadius: 999, fontSize: 13, fontWeight: 700, boxShadow: 'var(--shadow-lg)', zIndex: 80 }}>{flash}</div> : null}
      {assignSlot ? <AssignModal slot={assignSlot} roster={rosterFor(assignSlot.team.id)} assign={assignFor(slotSvcId(assignSlot)) || {}} unavail={unavail} onAssign={(p) => doAssign(assignSlot, p)} onClear={() => clearSlot(assignSlot)} onClose={() => setAssignSlot(null)} /> : null}
      {rosterTeam ? <RosterModal team={rosterTeam} roster={rosterFor(rosterTeam.id)} members={members} onClose={() => setRosterTeam(null)} /> : null}
      {adding ? <SchAddServiceModal onClose={() => setAdding(false)} /> : null}
      {editingSvc ? <SchAddServiceModal edit={editingSvc} onClose={() => setEditingSvc(null)} /> : null}
    </div>
  );
}
window.DashRota = DashRota;

// ════════════════════════ CALENDAR ════════════════════════
// "Not on the website" — one tick, shared by the New event and Edit event dialogs. Shown only when the
// console holds the church key (the relay accepts the opt-out from that key alone). One label and one
// sentence; the switch itself is in Settings → Your website.
// What the banner says when the opt-out could not be recorded. The event is saved; only the tick is not.
const SCH_HELD_MISSED = 'The event is saved, but “Keep private” wasn’t recorded — open the event and tick it again.';
// …and its inverse, for an event scoped to a GROUP: those are OFF the website unless a steward puts one on
// (audit F2, owner 2026-09-22 — the relay withholds an adults-only room's event from the church's own
// children, so it must not reach the website by default). Same row, opposite default and opposite label.
const SCH_SHOWN_MISSED = 'The event is saved, but “Show publicly” wasn’t recorded — open the event and tick it again.';
function SchWebsiteShownRow({ shown, setShown }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, padding: '10px 12px', borderRadius: 11, border: '1px solid var(--line)', background: shown ? 'color-mix(in oklab, var(--gold) 10%, var(--surface))' : 'var(--surface-2)', cursor: 'pointer' }}>
      <input type="checkbox" title="Tick to add this to your public calendar feed" aria-label="Show publicly" checked={!!shown} onChange={ev => setShown(!!ev.target.checked)} style={{ width: 18, height: 18, margin: 0, cursor: 'pointer' }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 13.5 }}>Show publicly</div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.4 }}>Adds this to your public calendar feed, which your website can display.</div>
      </div>
    </label>
  );
}
function SchWebsiteHeldRow({ held, setHeld }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, padding: '10px 12px', borderRadius: 11, border: '1px solid var(--line)', background: held ? 'color-mix(in oklab, var(--gold) 10%, var(--surface))' : 'var(--surface-2)', cursor: 'pointer' }}>
      <input type="checkbox" title="Tick to keep this off your public calendar feed" aria-label="Keep private" checked={!!held} onChange={ev => setHeld(!!ev.target.checked)} style={{ width: 18, height: 18, margin: 0, cursor: 'pointer' }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 13.5 }}>Keep private</div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.4 }}>Members still see it; it stays off your public calendar feed.</div>
      </div>
    </label>
  );
}

// COVER IMAGE FIELD — pick / replace / remove a photo, then DRAG TO REPOSITION and SLIDE TO ZOOM. This is the
// same gesture as the church banner adjuster (app/stew-dashboard.jsx ImageCropModal, "drag to reposition, slide
// to zoom"), reused rather than reinvented — but where the banner BAKES its crop into a fixed-size canvas, this
// STORES the focal point (imgPos {x,y} percents) and zoom (imgZoom scale) on the event and leaves the picture
// whole, so app/recur.jsx eventImgStyle can frame the one image correctly at every size it appears: the card,
// the detail sheet, and the church's public page. No pos/zoom = centre + scale 1 = the old objectFit:'cover'.
//
// Used by BOTH the New event and Edit event forms (CLAUDE.md rule 2: one field, listed users are these two).
// `value` is { image, imgPub, imgPos, imgZoom }; onChange is handed the next whole value. `imgPub` is a smaller
// JPEG variant made here at pick time (360px, q0.6) for the SIZE-CAPPED public copy — the full `image` stays
// 720px for in-app. `history` (optional) offers the church's own past covers as a one-tap reuse.
function SchCoverField({ value, onChange, history }) {
  const v = value || {};
  const image = v.image || '';
  const px = (v.imgPos && typeof v.imgPos.x === 'number') ? v.imgPos.x : 50;
  const py = (v.imgPos && typeof v.imgPos.y === 'number') ? v.imgPos.y : 50;
  const z = (typeof v.imgZoom === 'number' && v.imgZoom > 1) ? v.imgZoom : 1;
  const drag = React.useRef(null);
  const boxRef = React.useRef(null);
  const setPosZoom = (pos, zoom) => onChange({ image, imgPub: v.imgPub || '', imgPos: pos, imgZoom: zoom });
  // apply a (new or reused) full image: centre it, then make the small public variant off-thread of the paint
  const applyImage = (full) => {
    onChange({ image: full, imgPub: '', imgPos: null, imgZoom: 1 });
    const im = new Image();
    im.onload = () => { try { const max = 360, q = 0.6; let w = im.width, h = im.height; if (w > max) { h = Math.round(h * max / w); w = max; } const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(im, 0, 0, w, h); onChange({ image: full, imgPos: null, imgZoom: 1, imgPub: cv.toDataURL('image/jpeg', q) }); } catch (e) {} };
    im.src = full;
  };
  const onFile = (file) => {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => { const img = new Image(); img.onload = () => {
      const max = 720; let w = img.width, h = img.height; if (w > max) { h = Math.round(h * max / w); w = max; }
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(img, 0, 0, w, h);
      let full = ''; try { full = cv.toDataURL('image/jpeg', 0.72); } catch (e) {}
      if (full) applyImage(full);
    }; img.src = r.result; };
    r.readAsDataURL(file);
  };
  const onDown = (e) => { const r = boxRef.current ? boxRef.current.getBoundingClientRect() : { width: 1, height: 1 }; drag.current = { x: e.clientX, y: e.clientY, px, py, w: r.width || 1, h: r.height || 1 }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {} };
  const onMove = (e) => {
    if (!drag.current) return;
    const nx = Math.max(0, Math.min(100, Math.round(drag.current.px - ((e.clientX - drag.current.x) / drag.current.w) * 100)));
    const ny = Math.max(0, Math.min(100, Math.round(drag.current.py - ((e.clientY - drag.current.y) / drag.current.h) * 100)));
    setPosZoom({ x: nx, y: ny }, z);
  };
  const onUp = () => { drag.current = null; };
  return (
    <React.Fragment>
      <div style={schLbl}>Cover image (optional)</div>
      {image ? (
        <React.Fragment>
          <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', marginBottom: 8, border: '1px solid var(--line)' }}>
            <div ref={boxRef} data-cover-adjust="1" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp} style={{ position: 'relative', width: '100%', height: 150, cursor: 'grab', touchAction: 'none', background: 'var(--surface-2)' }}>
              <img src={image} alt="" draggable={false} style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'none', ...(window.eventImgStyle ? window.eventImgStyle({ x: px, y: py }, z) : { objectFit: 'cover' }) }} />
            </div>
            <button onClick={() => onChange({ image: '', imgPub: '', imgPos: null, imgZoom: 1 })} title="Remove this photo" style={{ position: 'absolute', top: 8, right: 8, width: 30, height: 30, borderRadius: 999, border: 'none', background: 'rgba(20,15,10,.6)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="x" size={16} color="#fff" /></button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 2px' }}>
            <Icon name="search" size={15} color="var(--ink-3)" />
            <input type="range" aria-label="Zoom" min="1" max="4" step="0.01" value={z} onChange={e => setPosZoom({ x: px, y: py }, Math.max(1, parseFloat(e.target.value) || 1))} style={{ flex: 1 }} />
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', margin: '6px 2px 2px', lineHeight: 1.4 }}>Drag to reposition, slide to zoom — this is how members and your website will see it.</div>
          <label className="sk-btn sk-btn--ghost" style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '7px 12px', fontSize: 12.5, cursor: 'pointer', marginTop: 2 }}>
            <Icon name="pen" size={14} color="currentColor" /> Replace photo
            <input type="file" accept="image/*" onChange={e => onFile(e.target.files && e.target.files[0])} style={{ display: 'none' }} />
          </label>
        </React.Fragment>
      ) : (
        <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 64, borderRadius: 12, border: '1.5px dashed var(--line)', background: 'var(--surface-2)', cursor: 'pointer', color: 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13 }}>
          <Icon name="plus" size={18} color="var(--ink-3)" /> Add a photo
          <input type="file" accept="image/*" onChange={e => onFile(e.target.files && e.target.files[0])} style={{ display: 'none' }} />
        </label>
      )}
      {history && history.length ? (
        <React.Fragment>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', margin: '8px 2px 6px', lineHeight: 1.4 }}>Or reuse a past cover</div>
          <div role="group" aria-label="Past cover images" style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
            {history.map(src => {
              const on = image === src;
              return (
                <button key={src} type="button" aria-label="Use this past cover image" onClick={() => applyImage(src)} style={{ width: 72, height: 48, padding: 0, borderRadius: 9, overflow: 'hidden', cursor: 'pointer', border: on ? '2px solid var(--clay)' : '1px solid var(--line)', background: 'var(--surface-2)' }}>
                  <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                </button>
              );
            })}
          </div>
        </React.Fragment>
      ) : null}
    </React.Fragment>
  );
}

function SchEventModal({ day, onClose }) {
  const ACCENTS = [['var(--clay)', 'Gathering'], ['var(--sage)', 'Prayer'], ['var(--gold)', 'Social'], ['#5360D6', 'Youth']];
  const allGroups = window.useStewardGroups();   // chat groups + teams the event can belong to
  const existingEvents = window.useStewardEvents ? window.useStewardEvents() : [];   // to gently warn on a same-time clash
  // the church's own past Name/Where/Image values, offered as a pick instead of a retype (see eventHistory)
  const history = React.useMemo(() => eventHistory(existingEvents), [existingEvents]);
  const [title, setTitle] = useSch('');
  const [date, setDate] = useSch(day || '');
  const [time, setTime] = useSch(schLastEventTime);
  const [where, setWhere] = useSch('');
  const [blurb, setBlurb] = useSch('');
  const [accent, setAccent] = useSch('var(--clay)');
  const [group, setGroup] = useSch('');          // '' = whole church; else a group/team id
  const [image, setImage] = useSch('');          // optional cover image (resized data-URL)
  const [imgPub, setImgPub] = useSch('');        // a smaller variant for the SIZE-CAPPED public copy (SchCoverField makes it)
  const [imgPos, setImgPos] = useSch(null);      // cover focal point {x,y} percents, null = centre (the old objectFit:cover look)
  const [imgZoom, setImgZoom] = useSch(1);       // cover zoom (scale >= 1), 1 = no zoom
  const [repeat, setRepeat] = useSch('none');
  const [until, setUntil] = useSch('');
  // "Not on the website" — recorded in the church's share: document, never in the event (the design rejected a
  // per-document flag: it would mix a website decision into what every member reads). Owner-only, because the
  // relay accepts share: from the church key alone; a delegate does not see the tick.
  const [held, setHeld] = useSch(false);
  const [shown, setShown] = useSch(false);   // the inverse tick, for a group-scoped event — see SchWebsiteShownRow
  const canHold = !!(window.Steward.setWebsiteHeld && !(window.Steward.isDelegated && window.Steward.isDelegated()));
  const ownedNets = React.useMemo(() => (window.NETWORKS_ENABLED === true && window.Steward.ownedNetworks ? window.Steward.ownedNetworks() : []), []);   // NETWORKS SWITCH (app/stew-data.jsx)
  const [asPub, setAsPub] = useSch('');          // '' = the church; else an owned network's pub
  const asNetwork = !!asPub;
  const [noRsvp, setNoRsvp] = useSch(false);
  const [alsoRota, setAlsoRota] = useSch(false);   // "Also add to the rota" — creates a matching service for each occurrence
  const [err, setErr] = useSch('');
  // Busy while it awaits a late church key — see SchAddServiceModal for the full note.
  const [busy, setBusy] = useSch(false);
  // Which week of the month for a monthly repeat — follows the date until picked (see SchAddServiceModal).
  const [nthPick, setNthPick] = useSch(null);
  const nth = nthPick == null ? (date ? schNthOf(date) : 1) : nthPick;
  const planned = schPlanned(date, repeat, until, nth);
  const plannedKey = planned.join(',');
  // gentle clash check (task 19): any existing event at the same time on a date THIS SAVE WILL PUBLISH —
  // informational, never blocks Save. It checked the typed date, which a monthly repeat with another week
  // picked does not publish at all (re-audit of ffcdcfe, finding 2).
  const clashes = React.useMemo(() => (planned.length && time) ? (existingEvents || []).filter(e => e && planned.includes(e.date) && e.time === time && (e.title || '').trim()) : [], [existingEvents, plannedKey, time]);
  // A REPEAT IS ONE RECURRING EVENT (recur/day/nth on a single doc), not N one-offs: the calendar expands it,
  // and "Skip just this week" / "Remove series" in SchEventDetail only exist for an event that carries `recur`.
  const isSeries = repeat !== 'none';
  const save = async () => {
    if (!title.trim() || !date || busy || (!isSeries && !planned.length)) return;
    setBusy(true); setErr('');
    // a group is church-scoped, so a network-wide event never belongs to a church group
    const gid = asNetwork ? '' : group;
    const out = isSeries
      ? [await Promise.resolve(window.Steward.publishEvent({ title: title.trim(), date, time, where: where.trim(), blurb: blurb.trim(), accent, image, imgPub, imgPos, imgZoom, groupId: gid, recur: repeat, day: new Date(date + 'T12:00:00').getDay(), ...(repeat === 'monthly' ? { nth } : {}), noRsvp, until }, asPub))]
      : await Promise.all(planned.map(d => window.Steward.publishEvent({ title: title.trim(), date: d, time, where: where.trim(), blurb: blurb.trim(), accent, image, imgPub, imgPos, imgZoom, groupId: gid, noRsvp }, asPub)));
    // THE TICK IS RECORDED AFTER THE EVENT EXISTS, by the id publishEvent minted.
    // A church event only: a network-published event has no share: doc.
    // …AND A TICK THAT DID NOT LAND IS SAID, through the console's existing banner (the event itself is saved,
    // so the dialog closes as usual). The engine refuses the opt-out until it has read the church's share:
    // document — a write built on defaults would drop every existing opt-out (audit of 7ffcfaf).
    if (held && canHold && !asNetwork && !gid) {
      let missed = 0;
      for (const r of out) { if (r && r.id) { let ok = false; try { ok = await window.Steward.setWebsiteHeld(r.id, true); } catch (e) { ok = false; } if (!ok) missed++; } }
      if (missed) { try { window.dispatchEvent(new CustomEvent('steward-write-blocked', { detail: { what: 'website opt-out', message: SCH_HELD_MISSED } })); } catch (e) {} }
    }
    // …and the same for a GROUP event's opposite tick: it reaches the website only because this ran.
    if (shown && canHold && !asNetwork && gid && window.Steward.setWebsiteShown) {
      let missed = 0;
      for (const r of out) { if (r && r.id) { let ok = false; try { ok = await window.Steward.setWebsiteShown(r.id, true); } catch (e) { ok = false; } if (!ok) missed++; } }
      if (missed) { try { window.dispatchEvent(new CustomEvent('steward-write-blocked', { detail: { what: 'website opt-in', message: SCH_SHOWN_MISSED } })); } catch (e) {} }
    }
    // Bail early if the event publish failed — do NOT create orphan rota services.
    if (out.some(r => r == null)) { setBusy(false); setErr(schNoKey()); return; }
    // ALSO ADD TO THE ROTA: for each saved event, create a matching rota service and link the two.
    // A recurring event is ONE document that the calendar expands; the rota has no recurrence, so we create
    // N individual dated services — one per planned occurrence — matching SchAddServiceModal's pattern.
    // Each service carries eventId → the event it was born from; each event is updated with serviceId → the
    // first service created (for a one-off) or left unlinked (for a series, where many services share one event).
    if (alsoRota && !asNetwork) {
      const eventDates = isSeries ? planned : out.filter(r => r && r.id).map(r => r.date);
      const eventId = (out[0] && out[0].id) || '';
      for (const d of eventDates) {
        const svc = await window.Steward.publishService({ name: title.trim(), date: d, time, eventId });
        // For a one-off event, link back from the event to the service (bidirectional).
        if (svc && svc.id && !isSeries && out[0] && out[0].id) {
          await window.Steward.publishEvent({ ...out[0], serviceId: svc.id });
        }
      }
    }
    setBusy(false);
    try { if (/^\d{2}:\d{2}$/.test(time || '')) localStorage.setItem(SCH_EVENT_TIME_KEY, time); } catch (e) {}
    onClose();
  };
  return (
    <SchModal title="New event" onClose={onClose} width={460} footer={
      <React.Fragment>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 12, fontSize: 14 }}>Cancel</button>
          <button onClick={save} disabled={!title.trim() || !date || busy || !planned.length} className="sk-btn sk-btn--clay" style={{ flex: 1, padding: 12, fontSize: 14, opacity: (title.trim() && date && !busy && planned.length) ? 1 : 0.55 }}><Icon name="calPlus" size={16} color="var(--on-clay)" /> {repeat === 'none' ? 'Add event' : 'Add meeting'}</button>
        </div>
        {/* in the footer, not the body: a "not saved" under a scrolled-away body is a failure nobody sees */}
        <SchNotSaved msg={err} />
      </React.Fragment>
    }>
      {ownedNets.length ? (
        <React.Fragment>
          <div style={schLbl}>Publish as</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
            {[{ pub: '', name: 'This church', kind: 'church' }, ...ownedNets.map(n => ({ pub: n.pub, name: n.name, kind: 'network' }))].map(idn => {
              const on = asPub === idn.pub;
              return (
                <button key={idn.pub || 'church'} onClick={() => setAsPub(idn.pub)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 10, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, border: '1px solid ' + (on ? 'var(--clay)' : 'var(--line)'), background: on ? 'color-mix(in oklab, var(--clay) 10%, var(--surface))' : 'var(--surface)', color: on ? 'var(--clay-ink)' : 'var(--ink-2)' }}>
                  <Icon name={idn.kind === 'network' ? 'globe' : 'bank'} size={13} color="currentColor" />{idn.name}</button>
              );
            })}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', margin: '6px 2px 0', lineHeight: 1.4 }}>{asNetwork ? 'Reaches every church in the network.' : 'Only your own congregation sees this.'}</div>
        </React.Fragment>
      ) : null}
      <div style={schLbl}>Title</div>
      <SchAutoInput label="Title" value={title} onChange={setTitle} autoFocus suggestions={history.names} placeholder="e.g. Prayer evening" style={schFld} />
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1 }}><div style={schLbl}>Date</div><input aria-label="Date" type="date" value={date} max={SCH_MAX_DATE} onChange={e => setDate(e.target.value)} style={schFld} /></div>
        <div style={{ width: 130 }}><div style={schLbl}>Time</div><input aria-label="Time" type="time" value={time} onChange={e => setTime(e.target.value)} style={schFld} /></div>
      </div>
      {!isSeries && planned.length > 1 ? <div role="status" style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 6, lineHeight: 1.4 }}>All {planned.length} dates use this time — set it here, once, before you add them.</div> : null}
      {clashes.length ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 9, padding: '9px 12px', borderRadius: 11, background: 'color-mix(in oklab, var(--gold) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 30%, var(--line))', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>
          <Icon name="bell" size={15} color="#8a6717" style={{ flexShrink: 0 }} />
          <span>This is at the same time as <b>{clashes[0].title}</b> on {(() => { const p = schParts(clashes[0].date); return p.dow + ' ' + p.day + ' ' + p.mon; })()}{clashes.length > 1 ? ' and ' + (clashes.length - 1) + ' more' : ''} — just so you know.</span>
        </div>
      ) : null}
      <div style={schLbl}>Where</div>
      <SchAutoInput label="Where" value={where} onChange={setWhere} suggestions={history.wheres} placeholder="e.g. Prayer chapel" style={schFld} />
      <div style={schLbl}>Type</div>
      <div style={{ display: 'flex', gap: 8 }}>
        {ACCENTS.map(([c, lbl]) => <button key={c} onClick={() => setAccent(c)} style={{ flex: 1, padding: '9px 0', borderRadius: 11, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, border: accent === c ? `2px solid ${c}` : '1px solid var(--line)', background: accent === c ? `color-mix(in oklab, ${c} 12%, var(--surface))` : 'var(--surface)', color: 'var(--ink)' }}>{lbl}</button>)}
      </div>
      {!asNetwork ? (
        <React.Fragment>
          <div style={schLbl}>Belongs to</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
            {[{ id: '', name: 'Whole church', icon: 'send' }, ...allGroups].map(g => {
              const on = group === g.id;
              return (
                <button key={g.id || 'all'} onClick={() => setGroup(g.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 10, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, border: '1px solid ' + (on ? 'var(--clay)' : 'var(--line)'), background: on ? 'color-mix(in oklab, var(--clay) 10%, var(--surface))' : 'var(--surface)', color: on ? 'var(--clay-ink)' : 'var(--ink-2)' }}>
                  <Icon name={g.id ? (typeof groupIcon === 'function' ? groupIcon(g) : 'chat') : 'send'} size={13} color="currentColor" />{g.name}</button>
              );
            })}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', margin: '6px 2px 0', lineHeight: 1.4 }}>Group events still show on everyone’s calendar, and appear inside that group’s chat too.</div>
        </React.Fragment>
      ) : null}
      {/* THE WEBSITE TICK SITS HERE, not at the bottom (owner, 2026-09-22). Driven at 1280x1000 it was below
          the cover-image picker and the note box, off the screen, so a steward had to scroll past two
          optional fields to reach the one control that decides whether the event becomes public. "Belongs
          to" is its neighbour because that answer is what decides which of the two ticks is shown at all. */}
      {canHold && !asNetwork ? (group ? <SchWebsiteShownRow shown={shown} setShown={setShown} /> : <SchWebsiteHeldRow held={held} setHeld={setHeld} />) : null}
      {!asNetwork ? <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, padding: '10px 12px', borderRadius: 11, border: '1px solid var(--line)', background: noRsvp ? 'color-mix(in oklab, var(--gold) 10%, var(--surface))' : 'var(--surface-2)', cursor: 'pointer' }}>
        <input type="checkbox" aria-label="No RSVP" checked={!!noRsvp} onChange={ev => setNoRsvp(!!ev.target.checked)} style={{ width: 18, height: 18, margin: 0, cursor: 'pointer' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 13.5 }}>No RSVP</div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.4 }}>Members see the event but can't respond.</div>
        </div>
      </label> : null}
      {!asNetwork ? <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, padding: '10px 12px', borderRadius: 11, border: '1px solid var(--line)', background: alsoRota ? 'color-mix(in oklab, var(--sage) 10%, var(--surface))' : 'var(--surface-2)', cursor: 'pointer' }}>
        <input type="checkbox" aria-label="Also add to the rota" checked={!!alsoRota} onChange={ev => setAlsoRota(!!ev.target.checked)} style={{ width: 18, height: 18, margin: 0, cursor: 'pointer' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 13.5 }}>Also add to the rota</div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.4 }}>{isSeries ? 'Creates a rota service for each date, so you can assign teams.' : 'Creates a matching rota service, so you can assign teams.'}</div>
        </div>
      </label> : null}
      <SchCoverField value={{ image, imgPub, imgPos, imgZoom }} history={history.images} onChange={v => { setImage(v.image); setImgPub(v.imgPub); setImgPos(v.imgPos); setImgZoom(v.imgZoom); }} />
      <div style={schLbl}>Note (optional)</div>
      <textarea aria-label="Note (optional)" value={blurb} onChange={e => setBlurb(e.target.value)} rows={3} placeholder="A short description members will read." style={{ ...schFld, height: 'auto', padding: '11px 13px', lineHeight: 1.5, resize: 'vertical', fontFamily: 'var(--font-ui)' }} />
      <SchRepeatRow repeat={repeat} setRepeat={setRepeat} until={until} setUntil={setUntil} nth={nth} setNth={setNthPick} date={date} planned={planned} />
      {isSeries ? <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 8, lineHeight: 1.4 }}>This event repeats {repeat === 'fortnightly' ? 'every 2 weeks' : repeat === 'monthly' ? 'monthly' : 'weekly'}. You can skip or move individual weeks after it’s created.</div> : null}
    </SchModal>
  );
}

function DashCalendar() {
  const narrow = (typeof useStewNarrow === 'function') ? useStewNarrow() : false;   // stack on phones
  const services = window.useStewardServices();
  const rawEvents = window.useStewardEvents();
  // OPTIMISTIC MOVE OVERLAY (calendar-pilot-2026-11-05, item 2). A drag writes an exception (or, for a one-off,
  // a new date) to the relay, but the echo takes a round-trip; until it lands, apply the pending move LOCALLY so
  // the chip jumps the instant the steward drops it. Each entry is pruned the moment rawEvents reflects it — the
  // series doc now carries exceptions[from].date === to, or a one-off now simply has the new date — so the local
  // overlay never fights a confirmed relay state. `from` is the occurrence's CANONICAL date (recur.jsx occDate),
  // which is also the exceptions key, so a second drag of the same week replaces rather than stacks.
  const [moves, setMoves] = useSch([]);   // { id, from, to, recurring } — and kind:'service' for a service chip
  useSchE(() => {
    setMoves(ms => ms.filter(m => {
      if (m.kind === 'service') { const s = services.find(x => x.id === m.id); return s ? s.date !== m.to : true; }   // kept until the rewritten doc echoes
      const s = rawEvents.find(x => x.id === m.id); if (!s) return true;   // keep until we can see the doc at all
      return m.recurring ? !(s.exceptions && s.exceptions[m.from] && s.exceptions[m.from].date === m.to) : (s.date !== m.to);
    }));
  }, [rawEvents, services]);   // eslint-disable-line
  const rawView = (!moves.length) ? rawEvents : rawEvents.map(ev => {
    const mine = moves.filter(m => m.kind !== 'service' && m.id === ev.id); if (!mine.length) return ev;
    if (ev.recur) { const exceptions = { ...(ev.exceptions || {}) }; mine.forEach(m => { exceptions[m.from] = { date: m.to }; }); return { ...ev, exceptions }; }
    const m = mine.find(x => x.from === ev.date) || mine[mine.length - 1]; return { ...ev, date: m.to };
  });
  // The same pre-echo overlay for SERVICES. A service has no series and no exceptions (SchAddServiceModal's
  // "repeat" writes N independent dated docs), so its pending move is simply "paint it on `to` until the
  // rewritten doc echoes". Both the grid (dayItems) and the Upcoming panel read this view, so they agree.
  const svcView = (!moves.length) ? services : services.map(s => {
    const mine = moves.filter(m => m.kind === 'service' && m.id === s.id); if (!mine.length) return s;
    return { ...s, date: mine[mine.length - 1].to };
  });
  const dragRef = useSchR(null);                  // the chip being dragged: { id, from, shown, recurring }
  const [dragOverKey, setDragOverKey] = useSch(null);
  const rotas = window.useStewardRotas();
  const rosters = window.useStewardRosters();
  const teams = window.useStewardGroups().filter(g => g.kind === 'team');
  const rsvps = window.useStewardRsvps();              // { eventId: { memberPub: 'going'|'maybe'|'no' } }
  // the replies, so a service whose only person said no does not read "1/1 filled" here either (rotaSlotCovers)
  const calRequests = (typeof window.useStewardRequests === 'function') ? window.useStewardRequests() : [];
  const calReplies = (typeof window.useStewardRequestReplies === 'function') ? window.useStewardRequestReplies() : [];
  const calBlocked = useSchBlocked();
  const members = window.useStewardMembers();
  const bookings = (typeof window.useStewardBookings === 'function') ? window.useStewardBookings() : [];
  const rooms = (typeof window.useStewardRooms === 'function') ? window.useStewardRooms() : [];
  const roomName = (id) => { const r = rooms.find(x => x.id === id); return (r && r.name) || 'Room'; };
  const nameFor = (pub) => { const m = members.find(x => x.pubkey === pub); return memPending(m); };
  const rsvpSummary = (eventId) => {
    return schRsvpGroups(rsvps, eventId, nameFor);
  };
  const today = new Date();
  const [view, setView] = useSch({ y: today.getFullYear(), m: today.getMonth() });
  // Expand recurring meetings (the church's rhythm) into concrete dated occurrences for the MONTH BEING SHOWN,
  // so paging to any month — near or far, past or future — populates it. A fixed horizon from today (the old
  // 120-day window) silently dropped any series whose occurrences fell beyond it: an April weekly created in
  // December (~121 days out) never generated for the grid even when you navigated to April, while the member
  // app (180 days) and one-off events (kept regardless by expandEvents) both showed it — so stewards made
  // duplicates. The window now follows `view`, so it is clock-independent. See recur.jsx calMonthWindow.
  const _calWin = window.calMonthWindow ? window.calMonthWindow(view)
    : { fromISO: new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10), days: 120 };
  const events = window.expandEvents ? window.expandEvents(rawView, _calWin.fromISO, _calWin.days) : rawView;
  const [pickedDay, setPickedDay] = useSch(null);
  const [adding, setAdding] = useSch(null);   // day string for new event, or '' for generic
  const [showBookings, setShowBookings] = useSch(true);   // room bookings layer on the calendar
  const [evDetail, setEvDetail] = useSch(null);   // a tapped event → full details (with all RSVP names)
  // THE ORDER OF SERVICE, WHERE SUNDAY IS. TrinityOne has had a Run sheet all along — items, times, who leads
  // each, songs — and the relay serves it to the WHOLE CHURCH by default, not only the rota team. Miriam
  // reported there was "nowhere to put an order of service" and pasted hers into a notice, because it hangs
  // off a service inside Rota and someone holding an order of service looks under Resources, or at Sunday.
  //
  // The event card directly below this one already carries the lesson — "the tap target used to be just the
  // title row, so 'how do I change this?' had no obvious answer" — and the service card beside it was left
  // with no handler at all. Owner, 2026-08-23: "maybe the run sheet should be accessible via the calendar,
  // when a service or event details are?"
  const [svcDetail, setSvcDetail] = useSch(null);        // a tapped service → its run sheet
  const [calRunsheet, setCalRunsheet] = useSch(null);    // …and the editor for it
  const calRunsheets = (typeof window.useStewardRunsheets === 'function') ? window.useStewardRunsheets() : [];

  const coverageFor = (svcId) => {
    const rota = rotas.find(r => r.service === svcId); const assign = rota ? rota.assign : {};
    const calReplyById = {}; (calReplies || []).forEach(x => { if (x && x.id) calReplyById[x.id] = x.v; });
    const calLockedFor = (pub) => !!pub && (calRequests || []).some(q => q && q._locked && q.memberPub === pub);
    let total = 0, filled = 0;
    teams.forEach(t => { const r = rosters.find(x => x.team === t.id) || { roles: [] }; total += r.roles.length; r.roles.forEach(role => {
      const a = assign[t.id + '::' + role.id];
      const v = (a && a.pub && calBlocked.has(String(a.pub).toLowerCase())) ? 'blocked' : (a ? rotaSlotVerdict(calRequests, calReplyById, svcId, t.id, role.id, a.pub, calLockedFor(a.pub)) : '');
      if (rotaSlotCovers(a, v)) filled++;
    }); });
    return { total, filled, published: rota && rota.published };
  };
  const dayItems = (key) => ({
    services: svcView.filter(s => s.date === key && !s.eventId),
    events: events.filter(e => e.date === key),
    bookings: showBookings ? bookings.filter(b => b.date === key).sort((a, b) => (a.start || '').localeCompare(b.start || '')) : [],
  });
  const first = new Date(view.y, view.m, 1);
  const startPad = first.getDay();
  const daysIn = new Date(view.y, view.m + 1, 0).getDate();
  const cells = []; for (let i = 0; i < startPad; i++) cells.push(null); for (let d = 1; d <= daysIn; d++) cells.push(d);
  const monKey = (d) => `${view.y}-${String(view.m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const upcoming = svcView.slice().filter(s => (s.date || '') >= schKey(today)).sort((a, b) => (a.date || '').localeCompare(b.date || '')).slice(0, 6);

  // MOVE ONE OCCURRENCE TO ANOTHER DAY (item 2). A ONE-OFF event changes its own date, as the edit dialog does.
  // A RECURRING occurrence writes exceptions[canonicalDate] = { date:newDate } on the SERIES doc — the anchor is
  // NEVER moved and no other occurrence is touched; removeEvent is NEVER called (that deletes the whole series).
  // The overlay above makes the chip move before the relay echoes. Mouse-only drag is acceptable (owner).
  const onDropDay = (newDate) => {
    const d = dragRef.current; dragRef.current = null; setDragOverKey(null);
    if (!d || !newDate || !window.Steward || newDate === (d.shown || d.from)) return;
    if (d.kind === 'service') {
      // A SERVICE is a flat dated doc: publishService with its own id REPLACES the same document (d-tag
      // SERVICE_D+id), so everything keyed by that id — the rota (rota.service), the run sheet
      // (runsheet:<id>), serving requests/replies, check-in sessions — stays attached; only `date` changes.
      const svc = services.find(x => x.id === d.id); if (!svc) return;
      setMoves(ms => [...ms.filter(m => !(m.kind === 'service' && m.id === d.id)), { kind: 'service', id: d.id, from: d.from, to: newDate }]);
      Promise.resolve(window.Steward.publishService({ id: svc.id, name: svc.name, date: newDate, time: svc.time, calendarHidden: svc.calendarHidden, eventId: svc.eventId }))
        // null = NOT saved (no church key / locked / no relay): drop the overlay so the chip does not pretend.
        .then(r => { if (r == null) setMoves(ms => ms.filter(m => !(m.kind === 'service' && m.id === d.id))); });
      return;
    }
    const series = rawEvents.find(x => x.id === d.id); if (!series) return;
    setMoves(ms => [...ms.filter(m => !(m.id === d.id && m.from === d.from)), { id: d.id, from: d.from, to: newDate, recurring: !!d.recurring }]);
    if (d.recurring) {
      const exceptions = { ...(series.exceptions || {}), [d.from]: { date: newDate } };
      window.Steward.publishEvent({ ...series, exceptions });   // merged exceptions; anchor (series.date) untouched
    } else {
      window.Steward.publishEvent({ ...series, date: newDate });   // a one-off: change its own date
    }
  };

  return (
    <div style={{ position: 'relative', height: narrow ? 'auto' : '100%', display: 'flex', flexDirection: narrow ? 'column' : 'row', gap: 16 }}>
      <div style={{ flex: narrow ? 'none' : 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, flexShrink: 0 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20 }}>{['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][view.m]} {view.y}</div>
          <button onClick={() => setView(v => ({ y: v.m === 0 ? v.y - 1 : v.y, m: v.m === 0 ? 11 : v.m - 1 }))} title="Previous month" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '6px 8px', cursor: 'pointer', display: 'flex' }}><Icon name="chevL" size={16} /></button>
          <button onClick={() => setView(v => ({ y: v.m === 11 ? v.y + 1 : v.y, m: v.m === 11 ? 0 : v.m + 1 }))} title="Next month" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '6px 8px', cursor: 'pointer', display: 'flex' }}><Icon name="chevR" size={16} /></button>
          <div style={{ flex: 1 }} />
          {rooms.length ? <button onClick={() => setShowBookings(v => !v)} title="Show room bookings on the calendar" className="sk-btn sk-btn--ghost" style={{ padding: '8px 11px', fontSize: 12.5, opacity: showBookings ? 1 : 0.55 }}><Icon name="marker" size={14} color="currentColor" /> {showBookings ? 'Rooms on' : 'Rooms off'}</button> : null}
          <button onClick={() => setAdding('')} title="Add a new event to the church calendar" className="sk-btn sk-btn--ghost" style={{ padding: '8px 13px', fontSize: 13 }}><Icon name="calPlus" size={15} color="currentColor" /> New event</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 5, marginBottom: 5, flexShrink: 0 }}>
          {SCH_DOW.map(d => <div key={d} style={{ textAlign: 'center', fontSize: 11, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.4px' }}>{d.toUpperCase()}</div>)}
        </div>
        <div className="no-scrollbar" style={{ flex: narrow ? 'none' : 1, minHeight: 0, overflow: narrow ? 'visible' : 'auto', display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gridAutoRows: narrow ? 'minmax(52px, auto)' : 'minmax(74px, 1fr)', gap: 5 }}>
          {cells.map((d, i) => {
            if (!d) return <div key={i} />;
            const key = monKey(d); const it = dayItems(key); const isToday = key === schKey(today); const isPast = key < schKey(today);
            const has = it.services.length || it.events.length;
            return (
              <button key={i} onClick={() => setPickedDay(key)} title="See what’s on this day"
                onDragOver={ev => { ev.preventDefault(); try { ev.dataTransfer.dropEffect = 'move'; } catch (err) {} if (dragOverKey !== key) setDragOverKey(key); }}
                onDragLeave={() => { if (dragOverKey === key) setDragOverKey(null); }}
                onDrop={ev => { ev.preventDefault(); onDropDay(key); }}
                style={{ textAlign: 'left', padding: 7, borderRadius: 11, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', flexDirection: 'column', gap: 4, overflow: 'hidden',
                opacity: isPast ? 0.4 : 1,
                border: dragOverKey === key ? '2px dashed var(--clay)' : pickedDay === key ? '2px solid var(--clay)' : '1px solid var(--line)', background: dragOverKey === key ? 'color-mix(in oklab, var(--clay) 11%, var(--surface))' : isToday ? 'color-mix(in oklab, var(--clay) 7%, var(--surface))' : 'var(--surface)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: isToday ? 'var(--clay-ink)' : 'var(--ink-2)' }}>{d}</div>
                {it.services.map(s => { const c = coverageFor(s.id); return <div key={s.id} draggable
                  onDragStart={ev => { ev.stopPropagation(); dragRef.current = { kind: 'service', id: s.id, from: s.date, shown: s.date }; try { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(s.id)); } catch (err) {} }}
                  onDragEnd={() => { dragRef.current = null; setDragOverKey(null); }}
                  title={s.calendarHidden ? 'Hidden from member calendar — drag to move' : 'Drag to move this service to another day — its rota moves with it'}
                  style={{ fontSize: 10, fontWeight: 700, padding: '2px 5px', borderRadius: 6, background: 'color-mix(in oklab, var(--clay) 13%, var(--surface))', color: 'var(--clay-ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: 4, cursor: 'grab', opacity: s.calendarHidden ? 0.5 : 1 }}><span style={{ width: 5, height: 5, borderRadius: 999, background: c.total && c.filled === c.total ? 'var(--sage)' : 'var(--gold)' }} />{s.calendarHidden ? <Icon name="eyeOff" size={9} color="var(--ink-3)" /> : null}{s.name}</div>; })}
                {it.events.map(e => <div key={e.id} draggable
                  onDragStart={ev => { ev.stopPropagation(); dragRef.current = { id: e.id, from: e.occDate || e.date, shown: e.date, recurring: !!e.recur }; try { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(e.id)); } catch (err) {} }}
                  onDragEnd={() => { dragRef.current = null; setDragOverKey(null); }}
                  title={e.recur ? 'Drag to move just this week — the rest of the series stays' : 'Drag to move this event to another day'}
                  style={{ fontSize: 10, fontWeight: 700, padding: '2px 5px', borderRadius: 6, background: `color-mix(in oklab, ${e.accent} 13%, var(--surface))`, color: 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'grab' }}>{e.title}</div>)}
                {it.bookings.map(b => <div key={b.id} title={(b.title || 'Booking') + ' · ' + roomName(b.roomId) + (b.start ? ' · ' + b.start + (b.end ? '–' + b.end : '') : '')} style={{ fontSize: 10, fontWeight: 700, padding: '2px 5px', borderRadius: 6, background: 'color-mix(in oklab, var(--sage) 14%, var(--surface))', color: '#345c41', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: 4 }}><Icon name="marker" size={9} color="#345c41" />{b.start ? b.start + ' ' : ''}{roomName(b.roomId)}</div>)}
              </button>
            );
          })}
        </div>
      </div>

      {/* side panel: picked-day detail OR upcoming services */}
      <div style={{ width: narrow ? 'auto' : 300, flexShrink: 0, borderLeft: narrow ? 'none' : '1px solid var(--line)', borderTop: narrow ? '1px solid var(--line)' : 'none', paddingLeft: narrow ? 0 : 16, paddingTop: narrow ? 14 : 0, overflow: narrow ? 'visible' : 'auto' }} className="no-scrollbar">
        {pickedDay ? (() => {
          const it = dayItems(pickedDay); const p = schParts(pickedDay);
          return (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                <SchDateBlock dateStr={pickedDay} />
                <div style={{ flex: 1 }}><div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16 }}>{p.dow} {p.day} {p.mon}</div><div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{it.services.length + it.events.length + it.bookings.length} on this day</div></div>
                <button onClick={() => setPickedDay(null)} title="Close this day" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '5px 7px', cursor: 'pointer', display: 'flex' }}><Icon name="x" size={14} /></button>
              </div>
              {it.services.map(s => { const c = coverageFor(s.id); return (
                <div key={s.id} role="button" tabIndex={0} onClick={() => setSvcDetail(s)}
                  onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setSvcDetail(s); } }}
                  title="Open this service — the order of service and who's on"
                  style={{ padding: 12, borderRadius: 13, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', marginBottom: 9, cursor: 'pointer', textAlign: 'left' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{s.name}</div>{s.calendarHidden ? <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-3)', border: '1px solid var(--line)', borderRadius: 6, padding: '1px 5px', display: 'inline-flex', alignItems: 'center', gap: 3 }}><Icon name="eyeOff" size={10} color="var(--ink-3)" />HIDDEN</span> : null}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 7 }}>{s.time} · {c.filled}/{c.total} filled {c.published ? '· published' : ''}</div>
                  <div style={{ height: 6, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden' }}><div style={{ width: `${c.total ? (c.filled / c.total) * 100 : 0}%`, height: '100%', background: c.total && c.filled === c.total ? 'var(--sage)' : 'var(--gold)' }} /></div>
                </div>
              ); })}
              {/* The WHOLE card opens the event — the tap target used to be just the title row, so "how do I change
                  this?" had no obvious answer. Details, Edit and Remove all live in that one dialog now. */}
              {it.events.map(e => (
                <div key={e.id} role="button" tabIndex={0} onClick={() => setEvDetail(e)}
                  onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setEvDetail(e); } }}
                  title="Open this event — details, edit, remove"
                  style={{ padding: 12, borderRadius: 13, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', marginBottom: 9, cursor: 'pointer', textAlign: 'left', width: '100%', font: 'inherit', color: 'inherit' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}><span style={{ width: 8, height: 8, borderRadius: 999, background: e.accent }} /><div style={{ fontWeight: 700, fontSize: 14 }}>{e.title}</div>{e.recur ? <span style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--ink-3)', border: '1px solid var(--line)', borderRadius: 6, padding: '1px 5px' }}>{e.recur === 'fortnightly' ? '2-WEEKLY' : e.recur === 'monthly' ? (schNthLabel(e.nth).toUpperCase() + ' ' + ['SUN','MON','TUE','WED','THU','FRI','SAT'][e.day || 0]) : 'WEEKLY'}</span> : null}<Icon name="chevR" size={14} color="var(--ink-3)" style={{ marginLeft: 'auto' }} /></div>
                  <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>{e.time}{e.where ? ' · ' + e.where : ''}</div>
                  {e.blurb ? <p style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5, margin: '7px 0 0' }}>{e.blurb}</p> : null}
                  {(() => {
                    if (e.noRsvp) return <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 7 }}>RSVP off</div>;
                    const rs = rsvpSummary(e.id); const total = rs.going.length + rs.maybe.length + rs.no.length;
                    if (!total) return <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 7 }}>No RSVPs yet</div>;
                    return (
                      <div style={{ marginTop: 8, borderTop: '1px solid var(--line-2)', paddingTop: 8 }}>
                        <div style={{ display: 'flex', gap: 12, fontSize: 12, fontWeight: 700 }}>
                          <span style={{ color: 'var(--sage-ink)' }}>{rs.going.length} going</span>
                          {rs.maybe.length ? <span style={{ color: '#8a6717' }}>{rs.maybe.length} maybe</span> : null}
                          {rs.no.length ? <span style={{ color: 'var(--ink-3)' }}>{rs.no.length} can’t</span> : null}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              ))}
              {it.bookings.map(b => (
                <div key={b.id} style={{ padding: 12, borderRadius: 13, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', marginBottom: 9 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}><Icon name="marker" size={14} color="var(--sage)" /><div style={{ fontWeight: 700, fontSize: 14 }}>{b.title || 'Room booking'}</div></div>
                  <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>{roomName(b.roomId)}{(b.start || b.end) ? ' · ' + (b.start || '') + (b.end ? '–' + b.end : '') : ''}{b.note ? ' · ' + b.note : ''}</div>
                </div>
              ))}
              {it.services.length + it.events.length + it.bookings.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 12 }}>Nothing on this day yet.</div> : null}
              <button onClick={() => setAdding(pickedDay)} className="sk-btn sk-btn--ghost" style={{ width: '100%', padding: 11, fontSize: 13.5 }}><Icon name="calPlus" size={15} color="currentColor" /> Add event on this day</button>
            </div>
          );
        })() : (
          <div>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 16, marginBottom: 12 }}>Upcoming services</div>
            {/* THE ROTA'S SERVICES, NOT THE CALENDAR'S EVENTS. The wizard's "regular meetings" (a Sunday Service among
                them) are calendar events; this panel lists the rota's services, which are a different document. It
                read "No upcoming services" directly under a Sunday Service the steward had just created (console
                audit 2026-09-19 §A6), so the empty state now says which list it is talking about. */}
            {upcoming.length === 0 ? <div role="status" style={{ fontSize: 13, color: 'var(--ink-3)' }}>Nothing on the rota yet — services you build on the Rota page appear here.</div> : null}
            {upcoming.map(s => { const c = coverageFor(s.id); return (
              <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: 11, borderRadius: 13, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', marginBottom: 9 }}>
                <SchDateBlock dateStr={s.date} />
                <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{s.name}</div><div style={{ fontSize: 12, color: c.total && c.filled === c.total ? 'var(--sage-ink)' : '#8a6717', fontWeight: 600 }}>{c.filled}/{c.total} filled</div></div>
              </div>
            ); })}
          </div>
        )}
      </div>

      {adding !== null ? <SchEventModal day={adding} onClose={() => setAdding(null)} /> : null}
      {evDetail ? <SchEventDetail event={evDetail} onClose={() => setEvDetail(null)} /> : null}
      {svcDetail ? (() => {
        const c = coverageFor(svcDetail.id);
        const sheet = (calRunsheets.find(r => r.id === svcDetail.id) || {}).items || [];
        const toggleCalHidden = async () => {
          const next = !svcDetail.calendarHidden;
          const r = await window.Steward.publishService({ id: svcDetail.id, name: svcDetail.name, date: svcDetail.date, time: svcDetail.time, calendarHidden: next, eventId: svcDetail.eventId || '' });
          if (r) setSvcDetail({ ...svcDetail, calendarHidden: next });
        };
        return (
          <SchModal title={svcDetail.name || 'Service'} onClose={() => setSvcDetail(null)} width={480}>
            <div style={{ fontSize: 13, color: 'var(--ink-2)', marginBottom: 14 }}>{svcDetail.time}{svcDetail.date ? ' · ' + svcDetail.date : ''} · {c.filled}/{c.total} on the rota{c.published ? ' · published' : ''}</div>
            <button onClick={() => { setCalRunsheet(svcDetail); setSvcDetail(null); }} className="sk-btn sk-btn--clay" style={{ width: '100%', padding: 13, fontSize: 14 }}>
              <Icon name="plans" size={15} color="var(--on-clay)" /> {sheet.length ? 'Order of service · ' + sheet.length + (sheet.length === 1 ? ' item' : ' items') : 'Write the order of service'}
            </button>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, padding: '10px 12px', borderRadius: 11, border: '1px solid var(--line)', background: svcDetail.calendarHidden ? 'color-mix(in oklab, var(--gold) 10%, var(--surface))' : 'var(--surface-2)', cursor: 'pointer' }}>
              <input type="checkbox" aria-label="Hide from member calendar" checked={!!svcDetail.calendarHidden} onChange={toggleCalHidden} style={{ width: 18, height: 18, margin: 0, cursor: 'pointer' }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>Hide from member calendar</div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.4 }}>Members won't see this service on their Calendar tab. It stays on the rota.</div>
              </div>
            </label>
            <p style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5, margin: '12px 0 0' }}>Items, who's leading each, and songs. <b>The people serving on this service</b> see it in What's happening.</p>
          </SchModal>
        );
      })() : null}
      {calRunsheet ? <RunsheetModal service={calRunsheet} sheet={(calRunsheets.find(r => r.id === calRunsheet.id) || {}).items || []} onClose={() => setCalRunsheet(null)} /> : null}
    </div>
  );
}
window.DashCalendar = DashCalendar;

// Edit an event that already exists. Until now the console could only CREATE and REMOVE — so the Sunday
// Service and Midweek the setup wizard publishes could never be corrected, only deleted and rebuilt by hand.
//
// It republishes with the SAME id, so the kind-30078 doc REPLACES the original instead of adding a second one.
// It also carries `recur`, `day`, `groupId`, `accent` and `image` through untouched: a weekly meeting is ONE
// event that expandEvents() paints across the calendar, and dropping either field would silently collapse the
// whole series into a single dated entry. That is also why the compose form's "repeat" (which generates N
// separate dated events) is deliberately NOT offered here — the two recurrence models must not be mixed.
function SchEventEdit({ event, onClose }) {
  const e = event || {};
  const series = !!e.recur;
  const [title, setTitle] = React.useState(e.title || '');
  const [time, setTime] = React.useState(e.time || '');
  const [where, setWhere] = React.useState(e.where || '');
  const [blurb, setBlurb] = React.useState(e.blurb || '');
  const [date, setDate] = React.useState(e.date || '');
  const [day, setDay] = React.useState(typeof e.day === 'number' ? e.day : 0);
  const [recur, setRecur] = React.useState(e.recur || 'weekly');
  const [nth, setNth] = React.useState(typeof e.nth === 'number' ? e.nth : 1);
  const [until, setUntil] = React.useState(e.until || '');
  // COVER IMAGE — this form had NONE: it passed `image: e.image` straight through, so once an event existed its
  // photo (and framing) could never be changed. A (re)picker + the focal/zoom adjuster now live here too.
  const [image, setImage] = React.useState(e.image || '');
  const [imgPub, setImgPub] = React.useState(e.imgPub || '');
  const [imgPos, setImgPos] = React.useState(e.imgPos || null);
  const [imgZoom, setImgZoom] = React.useState(typeof e.imgZoom === 'number' ? e.imgZoom : 1);
  const [noRsvp, setNoRsvp] = React.useState(!!e.noRsvp);
  // "Not on the website" — see SchEventModal. Read from the share: document, written back on save.
  const canHold = !!(window.Steward.setWebsiteHeld && !(window.Steward.isDelegated && window.Steward.isDelegated()));
  const inGroup = !!String(e.groupId || '');   // a group's event is off the website unless ticked on — the inverse tick
  const [held, setHeld] = React.useState(() => !!(canHold && window.Steward.isWebsiteHeld && window.Steward.isWebsiteHeld(e.id)));
  const [shown, setShown] = React.useState(() => !!(canHold && window.Steward.isWebsiteShown && window.Steward.isWebsiteShown(e.id)));
  // WHAT THE TICK READ WHEN THIS DIALOG OPENED — captured once, never updated. If this dialog sits open
  // while another console (or a live update to this one) changes the SAME id's website decision, Save must
  // not republish a value the steward never looked at again (AUDIT-feeds-round6-2026-09-23 F1): before
  // ba19fff, setWebsiteShown(id, true) wrote optIn alone, so a stale "on" tick could not lift an opt-out;
  // now it also clears optOut (that's the fix ba19fff made, correctly, for the case where the STEWARD
  // ticks it), so an untouched, merely-stale tick can silently undo a "take it off our website" made
  // elsewhere during the time this dialog was open. `React.useRef(x).current` only ever takes the value `x`
  // held on the FIRST render — the same value the lazy useState above just computed — so this is the tick's
  // state at open, not at Save.
  const heldAtOpen = React.useRef(held).current;
  const shownAtOpen = React.useRef(shown).current;
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const save = async () => {
    if (!title.trim()) { setErr('Give the event a name.'); return; }
    setBusy(true); setErr('');
    // `date` on a series is its ANCHOR (when the repeat starts), not the occurrence the steward happened to
    // click — expandEvents derives occurrences from it, so passing the clicked date would shift the series.
    const anchor = series ? (e.seriesDate || e.date) : date;
    let r = null;
    try {
      r = await Promise.resolve(window.Steward.publishEvent({
        id: e.id, title: title.trim(), date: anchor, time, where: where.trim(), blurb: blurb.trim(),
        accent: e.accent || '', image, imgPub, imgPos, imgZoom, groupId: e.groupId || '', noRsvp,
        // CARRY THE PER-OCCURRENCE EXCEPTIONS THROUGH (items 2+4): a plain edit must not wipe the weeks a steward
        // has moved or skipped. Only a series has them; a one-off never does. (CLAUDE.md rule 2 round-trip.)
        ...(series ? { recur, day, nth, until, exceptions: e.exceptions || {} } : {}),
        ...(e.serviceId ? { serviceId: e.serviceId } : {}),
      }));
    } catch (x) { r = null; }
    // ONLY WRITE THE TICK WHEN THE STEWARD ACTUALLY TOUCHED IT IN THIS DIALOG (F1 above) — a Save where
    // shown/held still equals what this dialog opened with makes NO write at all, so it cannot overwrite a
    // decision made elsewhere while the dialog sat open.
    const touched = inGroup ? (shown !== shownAtOpen) : (held !== heldAtOpen);
    if (r && canHold && e.id && touched) {   // same as SchEventModal: a tick that did not land is said, not swallowed
      let ok = false;
      try { ok = inGroup ? await window.Steward.setWebsiteShown(e.id, shown) : await window.Steward.setWebsiteHeld(e.id, held); } catch (x) { ok = false; }
      if (!ok) { try { window.dispatchEvent(new CustomEvent('steward-write-blocked', { detail: { what: inGroup ? 'website opt-in' : 'website opt-out', message: inGroup ? SCH_SHOWN_MISSED : SCH_HELD_MISSED } })); } catch (x) {} }
    }
    setBusy(false);
    if (!r) { setErr('Couldn’t save — the relay didn’t accept the change. Your edits are still here.'); return; }
    onClose();
  };
  return (
    <SchModal title={series ? 'Edit meeting' : 'Edit event'} onClose={onClose} width={460}>
      {series ? (
        <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 11, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.45 }}>
          This one repeats — your changes apply to <b>every</b> occurrence, not just this date.
        </div>
      ) : null}
      <div style={schLbl}>Name</div>
      <input aria-label="Name" value={title} onChange={ev => setTitle(ev.target.value)} style={schFld} autoFocus />
      {series ? (
        <React.Fragment>
          <div style={schLbl}>Day</div>
          <select title="Which day of the week" aria-label="Day" value={day} onChange={ev => setDay(+ev.target.value)} style={{ ...schFld, cursor: 'pointer' }}>
            {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => <option key={i} value={i}>{d}</option>)}
          </select>
          <div style={schLbl}>Repeats</div>
          <select title="How often this repeats" aria-label="Repeats" value={recur} onChange={ev => setRecur(ev.target.value)} style={{ ...schFld, cursor: 'pointer' }}>
            <option value="weekly">Weekly</option><option value="fortnightly">Fortnightly</option><option value="monthly">Monthly</option>
          </select>
          {recur === 'monthly' ? (
            <React.Fragment>
              <div style={schLbl}>Which week</div>
              <select title="Which week of the month this repeats on" aria-label="Which week" value={nth} onChange={ev => setNth(+ev.target.value)} style={{ ...schFld, cursor: 'pointer' }}>
                <option value={1}>1st</option><option value={2}>2nd</option><option value={3}>3rd</option><option value={4}>4th</option><option value={5}>5th</option><option value={-1}>Last</option>
              </select>
            </React.Fragment>
          ) : null}
          {series ? <React.Fragment><div style={schLbl}>Until</div><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input aria-label="Until" type="date" value={until} onChange={ev => setUntil(ev.target.value)} style={{ ...schFld, flex: 1 }} />{until ? <button onClick={() => setUntil('')} className="sk-btn sk-btn--ghost" style={{ padding: '8px 10px', fontSize: 12 }}>Clear</button> : null}</div><div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4, lineHeight: 1.4 }}>{until ? 'The series ends after this date.' : 'No end date — the series repeats indefinitely.'}</div></React.Fragment> : null}
        </React.Fragment>
      ) : (
        <React.Fragment>
          <div style={schLbl}>Date</div>
          <input aria-label="Date" type="date" value={date} max={SCH_MAX_DATE} onChange={ev => setDate(ev.target.value)} style={schFld} />
        </React.Fragment>
      )}
      <div style={schLbl}>Time</div>
      <input aria-label="Time" type="time" value={time} onChange={ev => setTime(ev.target.value)} style={schFld} />
      <div style={schLbl}>Where</div>
      <input aria-label="Where" value={where} onChange={ev => setWhere(ev.target.value)} placeholder="Optional" style={schFld} />
      {/* …and in the same place here: above the long optional field, not below it. See SchEventModal. This
          dialog has no "Belongs to" — the scope is fixed once an event exists — so the tick follows Where,
          which is the last field that says what the event IS. */}
      {canHold ? (inGroup ? <SchWebsiteShownRow shown={shown} setShown={setShown} /> : <SchWebsiteHeldRow held={held} setHeld={setHeld} />) : null}
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, padding: '10px 12px', borderRadius: 11, border: '1px solid var(--line)', background: noRsvp ? 'color-mix(in oklab, var(--gold) 10%, var(--surface))' : 'var(--surface-2)', cursor: 'pointer' }}>
        <input type="checkbox" aria-label="No RSVP" checked={!!noRsvp} onChange={ev => setNoRsvp(!!ev.target.checked)} style={{ width: 18, height: 18, margin: 0, cursor: 'pointer' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 13.5 }}>No RSVP</div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.4 }}>Members see the event but can't respond.</div>
        </div>
      </label>
      <SchCoverField value={{ image, imgPub, imgPos, imgZoom }} onChange={v => { setImage(v.image); setImgPub(v.imgPub); setImgPos(v.imgPos); setImgZoom(v.imgZoom); }} />
      <div style={schLbl}>Details</div>
      <textarea aria-label="Details" value={blurb} onChange={ev => setBlurb(ev.target.value)} rows={3} placeholder="Optional" style={{ ...schFld, height: 'auto', padding: '10px 13px', resize: 'vertical', lineHeight: 1.5 }} />
      {err ? <div style={{ marginTop: 10, fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 600 }}>{err}</div> : null}
      <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
        <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 12 }}>Cancel</button>
        <button onClick={save} disabled={busy} className="sk-btn sk-btn--clay" style={{ flex: 1, padding: 12, opacity: busy ? .5 : 1 }}>{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
    </SchModal>
  );
}
window.SchEventEdit = SchEventEdit;

// Full event details, openable from anywhere an event is tapped in the console (calendar, group chat).
// Shows the date/time/place/blurb plus the RSVP breakdown (with names) and a Remove action.
// ════ Message an event's people (2026-10-14) ════
// A steward sends ONE message to everyone invited to an event, or just to those who said they are going. The
// mechanism is a sealed direct message per person (Steward.sendDM): each is NIP-44 encrypted to its own
// recipient, so nobody sees who else received it. RSVPs are untouched (they stay as they are published).
//
// WHO "EVERYONE INVITED" IS. An event belongs to a group (e.groupId) or to the whole church. An INVITE-ONLY
// group has a roster (group.members) — that is its audience. An open group or a church-wide event has no
// roster, so the audience is the church's members (`members` here is the PICKER view, useStewardPickableMembers:
// not blocked, and admitted where the church requires approval). "Just those going" is the RSVPs marked
// 'going', minus anyone on the blocklist. The sender is never messaged.
// Users (rule 2): SchEventMessage (below) only.
function schEventAudience({ event, mode, rsvps, members, groups, blocked, selfPub }) {
  const e = event || {};
  const low = (p) => String(p || '').toLowerCase();
  const block = new Set((blocked || []).map(low));
  const self = low(selfPub);
  const map = (rsvps && rsvps[e.id]) || {};
  let pubs;
  if (mode === 'going') {
    pubs = Object.keys(map).filter(p => map[p] === 'going');
  } else {
    const g = e.groupId ? (groups || []).find(x => x && x.id === e.groupId) : null;
    pubs = (g && g.visibility === 'invite') ? (g.members || []).slice() : (members || []).map(m => m && m.pubkey);
  }
  const seen = new Set(); const out = [];
  for (const p of pubs) { const k = low(p); if (!k || k === self || block.has(k) || seen.has(k)) continue; seen.add(k); out.push(p); }
  return out;
}
// Sends to each person and COUNTS WHAT HAPPENED, because a fan-out that half-failed must not be reported as sent.
// Steward.sendDM answers null when nothing was queued (no key / encrypt failed), the event with `_queued` when the
// message is saved but not yet delivered, and the event when delivered. The three are counted apart.
async function schSendEventMessage({ send, pubs, text, noReply, eventId }) {
  let sent = 0, queued = 0; const failedPubs = [];
  for (const p of pubs) {
    let r = null;
    try { r = await send(p, text, null, { noReply: !!noReply, eventId }); } catch (err) { r = null; }
    if (!r) failedPubs.push(p); else if (r._queued) queued++; else sent++;
  }
  return { tried: pubs.length, sent, queued, failed: failedPubs.length, failedPubs };
}
function schSendSummary(r) {
  if (!r) return '';
  // B6 (2026-10-15): a group-post result is one post, not a fan-out. It must NEVER say "Sent" on a refusal
  // (publishPost resolved null/false — e.g. a sealed room with no key, or the relay rejecting it), so the
  // confirmation only ever follows a real post (CLAUDE.md "fix the control, not the label").
  if (r.groupPost) return r.ok ? 'Posted to the group chat.' : 'Not posted — the group chat would not accept it. Try again.';
  if (!r.failed && !r.queued) return `Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.`;
  const parts = [];
  if (r.sent) parts.push(`${r.sent} sent`);
  if (r.queued) parts.push(`${r.queued} saved and waiting for signal`);
  if (r.failed) parts.push(`${r.failed} NOT sent`);
  return `Not everyone was reached: ${parts.join(', ')}.`;
}
// B6 (2026-10-15): WHEN "everyone invited" IS A GROUP POST. An event tied to a group carries e.groupId. When that
// id matches a group in the list, "everyone invited" IS the people in that room, so the message is ONE post into the
// room (which its members already read, where replies live in the thread) rather than a sealed DM to each person.
// This holds for EVERY kind of group — a plain chat group, a team, or a broadcast channel (since 0c827c93; owner,
// 2026-10-15, confirmed): a team-tied "everyone invited" posts to the team's room ONLY, i.e. to that room's
// members, not as a church-wide DM. Only a church-wide event (no groupId) or a groupId that matches no group in
// the list passed in falls back to the per-person DM fan-out (the function returns null for those).
// Users (rule 2): SchEventMessage only.
function schEventPostGroup({ event, groups }) {
  const e = event || {};
  if (!e.groupId) return null;   // church-wide event: no group to post into, so it stays a DM fan-out
  // Any group the event is tied to is a place to post this announcement — a plain chat group, a serving team's
  // room, or a broadcast channel are all "the group the event lives in". "Everyone invited" means the people in
  // that group (owner, 2026-10-15: "these events are specific to groups, so everyone is invited"). publishPost
  // itself refuses an encrypted room with no key, so a room that genuinely can't take the post surfaces as "not
  // posted" rather than being pre-filtered here.
  return (groups || []).find(x => x && x.id === e.groupId) || null;
}
function SchEventMessage({ event, onClose }) {
  const e = event || {};
  const rsvps = window.useStewardRsvps ? window.useStewardRsvps() : {};
  const pickable = window.useStewardPickableMembers ? window.useStewardPickableMembers() : [];
  const allMembers = window.useStewardMembers ? window.useStewardMembers() : [];
  const groups = window.useStewardGroups ? window.useStewardGroups() : [];
  const blocked = window.useStewardBlocked ? window.useStewardBlocked() : [];
  const [mode, setMode] = React.useState('everyone');
  const [noReply, setNoReply] = React.useState(false);
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState(null);
  const [retry, setRetry] = React.useState(null);   // the people a previous press could not reach
  const [done, setDone] = React.useState(false);    // true ONLY when every person was reached and delivered
  // A clean send says so for a moment, then closes the box. Anything less (failed, or saved-but-waiting) never sets
  // `done`, so the box stays open with the words in it.
  React.useEffect(() => { if (!done) return; const t = setTimeout(() => { if (onClose) onClose(); }, 1800); return () => clearTimeout(t); }, [done]);
  const nameFor = (pub) => { const m = allMembers.find(x => x.pubkey === pub); return memPending(m); };
  const audience = schEventAudience({ event: e, mode, rsvps, members: pickable, groups, blocked, selfPub: window.Steward && window.Steward.pubkey });
  const target = retry || audience;
  // B6: "Everyone invited" posts into the originating chat group (if any); "Just those going" is an RSVP
  // subset and can never be a group post, so it always fans out by DM. `retry` is DM-only too.
  const postGroup = (mode === 'everyone' && !retry) ? schEventPostGroup({ event: e, groups }) : null;
  const dlgRef = window.useStewDialog ? window.useStewDialog(onClose) : null;
  const send = async () => {
    if (busy || !text.trim()) return;
    if (postGroup) {
      // ONE post into the group. publishPost resolves the event (truthy) when a relay accepted it, or
      // null/false when none did / a sealed room had no key — map that to a real failed state, never "Sent".
      setBusy(true);
      let ok = false;
      try { ok = !!(await window.Steward.publishPost(text.trim(), postGroup.id)); } catch (err) { ok = false; }
      setBusy(false); setRetry(null);
      setResult({ groupPost: true, ok, tried: 1, sent: ok ? 1 : 0, queued: 0, failed: ok ? 0 : 1, failedPubs: [] });
      if (ok) { setText(''); setDone(true); }
      return;
    }
    if (!target.length) return;
    setBusy(true);
    const r = await schSendEventMessage({ send: (p, t, rt, meta) => window.Steward.sendDM(p, t, rt, meta), pubs: target, text: text.trim(), noReply, eventId: e.id });
    setBusy(false); setResult(r);
    if (r.failed) setRetry(r.failedPubs); else { setRetry(null); if (!r.queued) setText(''); }
    if (r.tried > 0 && !r.failed && !r.queued && r.sent === r.tried) setDone(true);
  };
  const opt = (on, label, sub, onClick) => (
    <button type="button" aria-pressed={on} onClick={onClick} style={{ flex: 1, textAlign: 'left', padding: '9px 11px', borderRadius: 12, cursor: 'pointer', fontFamily: 'var(--font-ui)', border: '1px solid ' + (on ? 'color-mix(in oklab, var(--clay) 45%, var(--line))' : 'var(--line)'), background: on ? 'color-mix(in oklab, var(--clay) 8%, var(--surface))' : 'var(--surface-2)' }}>
      <div style={{ fontWeight: 700, fontSize: 13 }}>{label}</div><div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>{sub}</div>
    </button>
  );
  return (
    <div onClick={onClose} style={{ position: 'fixed', overflowY: 'auto', inset: 0, zIndex: 310, display: 'flex', alignItems: 'safe center', justifyContent: 'center', padding: 24, background: 'color-mix(in oklab, var(--ink) 34%, transparent)' }}>
      <div ref={dlgRef} role="dialog" aria-modal="true" aria-label="Message attendees" tabIndex={-1} onClick={ev => ev.stopPropagation()} style={{ width: 440, maxWidth: '100%', borderRadius: 22, background: 'var(--paper)', border: '1px solid var(--line)', boxShadow: '0 24px 70px rgba(0,0,0,.28)', padding: 22 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 18 }}>Message about “{e.title || 'this event'}”</div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 3 }}>{postGroup ? 'This posts once into the group’s chat — everyone there sees it and can reply in the thread.' : 'Each person gets their own private message. They cannot see who else received it.'}</div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          {opt(mode === 'everyone', 'Everyone invited', 'The whole audience of this event', () => { setMode('everyone'); setRetry(null); setResult(null); })}
          {opt(mode === 'going', 'Just those going', 'Only people who said Going', () => { setMode('going'); setRetry(null); setResult(null); })}
        </div>
        {/* B6: the replies toggle has no meaning for a group post — replies live in the group thread — so it is
            hidden in that branch (and `noReply` is never read on the publishPost path). */}
        {postGroup ? null : (
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          {opt(!noReply, 'Normal message', 'Arrives as an ordinary message', () => setNoReply(false))}
          {opt(noReply, 'Announcement', 'Labelled as an announcement. They can still reply', () => setNoReply(true))}
        </div>
        )}
        <textarea aria-label="Message" value={text} onChange={ev => setText(ev.target.value)} rows={4} placeholder="Write your message…" style={{ width: '100%', boxSizing: 'border-box', marginTop: 12, padding: '11px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', fontFamily: 'var(--font-ui)', fontSize: 14, color: 'var(--ink)', resize: 'vertical' }} />
        <div role="status" style={{ fontSize: 12.5, color: result && (result.failed || result.queued) ? 'var(--clay-ink)' : 'var(--ink-2)', marginTop: 8, lineHeight: 1.5 }}>
          {result ? <div>{schSendSummary(result)}{done ? ' Closing…' : ''}</div> : null}
          {retry ? <div>Not reached: {retry.map(nameFor).join(', ')}. Press the button to try just them again.</div> : null}
          {!result && !audience.length && !postGroup ? <div>{mode === 'going' ? 'Nobody has said Going yet.' : 'There is nobody to message yet.'}</div> : null}
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
          <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 11, fontSize: 13.5 }}>Close</button>
          <button onClick={send} disabled={busy || done || !text.trim() || (!postGroup && !target.length)} className="sk-btn sk-btn--clay" style={{ flex: 1, padding: 11, fontSize: 13.5 }}>{busy ? (postGroup ? 'Posting…' : 'Sending…') : postGroup ? 'Post to the group' : retry ? `Retry ${retry.length} not reached` : `Send to ${audience.length}`}</button>
        </div>
      </div>
    </div>
  );
}
window.SchEventMessage = SchEventMessage;

// Group an event's RSVPs into display names by answer. Pure: nameFor is passed in.
// Users (rule 2): the Schedule list's rsvpSummary, SchEventDetail. (SchEventMessage keeps its own audience logic.)
function schRsvpGroups(rsvps, eventId, nameFor) {
  const map = (rsvps && rsvps[eventId]) || {}; const out = { going: [], maybe: [], no: [] };
  for (const pub in map) { if (out[map[pub]]) out[map[pub]].push(nameFor(pub)); }
  return out;
}
// Alphabetical, with the people who have no name on file last. nameFor() (above) produces PENDING_UNNAMED for
// those people, so the sentinel MUST be that same constant — not the old "Anonymous" literal — or the unnamed
// rows would sort in alphabetically among the real names instead of dropping to the bottom (CLAUDE.md rule 2).
function schAttendanceOrder(names) {
  const anon = (n) => n === PENDING_UNNAMED ? 1 : 0;
  return (names || []).slice().sort((a, b) => anon(a) - anon(b) || a.localeCompare(b));
}

// The names behind one count chip. A sibling overlay of SchEventDetail, never nested in its animated card.
function SchAttendance({ event, verdict, names, onClose }) {
  const e = event || {};
  const dlgRef = window.useStewDialog ? window.useStewDialog(onClose) : null;
  const label = verdict === 'going' ? 'going' : verdict === 'maybe' ? 'maybe' : 'can’t make it';
  const list = schAttendanceOrder(names);
  return (
    <div onClick={onClose} style={{ position: 'fixed', overflowY: 'auto', inset: 0, zIndex: 310, display: 'flex', alignItems: 'safe center', justifyContent: 'center', padding: 26, background: 'color-mix(in oklab, var(--ink) 34%, transparent)', backdropFilter: 'blur(3px)', animation: 'lumenFade .18s ease both' }}>
      <div ref={dlgRef} role="dialog" aria-modal="true" aria-label={`${list.length} ${label}`} tabIndex={-1} onClick={ev => ev.stopPropagation()} style={{ width: 400, maxWidth: '100%', maxHeight: '90%', display: 'flex', flexDirection: 'column', borderRadius: 22, background: 'var(--paper)', border: '1px solid var(--line)', boxShadow: '0 24px 70px rgba(0,0,0,.28)', overflow: 'hidden', animation: 'lumenScale .22s cubic-bezier(.2,.8,.3,1.1) both', outline: 'none' }}>
        <div style={{ padding: '18px 22px 8px' }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 18 }}>{list.length} {label}</div>
          {e.title ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>{e.title}</div> : null}
        </div>
        <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 22px 12px' }}>
          {list.length ? <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{list.map((n, i) => <li key={i} style={{ fontSize: 14, color: 'var(--ink-2)', padding: '7px 0', borderBottom: '1px solid var(--line-2)' }}>{n}</li>)}</ul> : <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Nobody yet.</div>}
        </div>
        <div style={{ padding: '12px 22px 18px', borderTop: '1px solid var(--line)' }}>
          <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ width: '100%', padding: 11, fontSize: 13.5 }}>Close</button>
        </div>
      </div>
    </div>
  );
}
window.SchAttendance = SchAttendance;

function SchEventDetail({ event, onClose }) {
  const e = event || {};
  const [editing, setEditing] = React.useState(false);
  const [messaging, setMessaging] = React.useState(false);
  const rsvps = window.useStewardRsvps ? window.useStewardRsvps() : {};
  const members = window.useStewardMembers ? window.useStewardMembers() : [];
  const nameFor = (pub) => { const m = members.find(x => x.pubkey === pub); return memPending(m); };
  const [attendance, setAttendance] = React.useState(null);   // 'going' | 'maybe' | 'no' | null: which list is open
  const [confirmAction, setConfirmAction] = React.useState(null);   // { type: 'remove' } | { type: 'skip' } | null
  const rs = schRsvpGroups(rsvps, e.id, nameFor);
  const total = rs.going.length + rs.maybe.length + rs.no.length;
  // Counts only: a church of 200 would make an inline name list a wall of text. The names are one tap away.
  // A chip with nothing behind it is hidden, except "0 going" whenever anyone has answered at all.
  const chip = (verdict, label, color) => {
    const n = rs[verdict].length;
    if (!n && !(verdict === 'going' && total)) return null;
    return <button key={verdict} onClick={() => setAttendance(verdict)} aria-label={`${n} ${label}, show names`} style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 999, padding: '6px 12px', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 12.5, fontWeight: 800, color }}>{n} {label}</button>;
  };
  const dlgRef = useStewDialog(onClose);   // a11y: Escape + focus (dialog semantics on the panel below)
  // SKIP JUST THIS WEEK (calendar-pilot-2026-11-05, item 4). A one-week break on a repeating meeting: write
  // exceptions[canonicalDate] = { skip:true } on the SERIES doc, leaving the anchor and every other occurrence
  // in place. This is NOT removeEvent — that deletes the whole series (the Remove button below says so). `e` is
  // an expanded occurrence, so e.occDate is this week's canonical date (the exceptions key) and e.seriesDate is
  // the anchor the series must keep; the rest of the series fields ride through on { ...e }.
  const skipWeek = () => {
    if (!window.Steward || !e.recur) return;
    setConfirmAction({ type: 'skip' });
  };
  const doSkip = () => {
    const occ = e.occDate || e.date;
    window.Steward.publishEvent({ ...e, date: e.seriesDate || e.date, exceptions: { ...(e.exceptions || {}), [occ]: { skip: true } } });
    onClose();
  };
  // THE EDIT DIALOG REPLACES THIS CARD; IT DOES NOT OPEN INSIDE IT (AUDIT-feeds-round5-2026-09-22 F2).
  // It used to render as the last child of the panel below, and a `position: fixed` overlay does NOT escape
  // an ancestor that has a transform — `animation: lumenScale … both` leaves an identity transform on this
  // card for as long as it is on screen, so the card became the Edit dialog's containing block. Measured in
  // headless chromium at BOTH 1280x1000 and 1100x657: the Edit dialog's own scroll box was 238px tall for
  // 659px of content, and its website tick sat 185px below the fold with the hit test at its centre
  // returning a DIV. Everything past ~240px of that form was off it, "Save changes" included. That is the
  // `todays-sheets-were-trapped-by-an-animation` shape, and no amount of moving the tick UP the form can
  // fix it — a2a0c48 moved it 126px and it was still 185px under. Returned on its own, the Edit dialog is a
  // top-level overlay like the New event dialog and measures the same way.
  //
  // Every hook above runs first, unconditionally, so this early return cannot reorder them.
  if (editing) return <SchEventEdit event={e} onClose={() => { setEditing(false); onClose(); }} />;
  return (
    <React.Fragment>
    {messaging ? <SchEventMessage event={e} onClose={() => setMessaging(false)} /> : null}
    {attendance ? <SchAttendance event={e} verdict={attendance} names={rs[attendance]} onClose={() => setAttendance(null)} /> : null}
    <div onClick={onClose} style={{ position: 'fixed', overflowY: 'auto', inset: 0, zIndex: 300, display: 'flex', alignItems: 'safe center', justifyContent: 'center', padding: 26, background: 'color-mix(in oklab, var(--ink) 34%, transparent)', backdropFilter: 'blur(3px)', animation: 'lumenFade .18s ease both' }}>
      <div ref={dlgRef} role="dialog" aria-modal="true" aria-label={e.title || 'Event'} tabIndex={-1} onClick={ev => ev.stopPropagation()} style={{ width: 440, maxWidth: '100%', maxHeight: '90%', display: 'flex', flexDirection: 'column', borderRadius: 22, background: 'var(--paper)', border: '1px solid var(--line)', boxShadow: '0 24px 70px rgba(0,0,0,.28)', overflow: 'hidden', animation: 'lumenScale .22s cubic-bezier(.2,.8,.3,1.1) both', outline: 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px 4px' }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink-3)' }}>Event</div>
          <button onClick={onClose} title="Close" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '5px 7px', cursor: 'pointer', display: 'flex' }}><Icon name="x" size={14} /></button>
        </div>
        <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 22px 20px' }}>
          {e.image ? <div style={{ width: '100%', height: 160, borderRadius: 14, overflow: 'hidden', marginBottom: 14 }}><img src={e.image} alt="" style={{ width: '100%', height: '100%', display: 'block', ...(window.eventImgStyle ? window.eventImgStyle(e.imgPos, e.imgZoom) : { objectFit: 'cover' }) }} /></div> : null}
          <div style={{ display: 'flex', gap: 13, alignItems: 'flex-start' }}>
            <SchDateBlock dateStr={e.date} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>{e.accent ? <span style={{ width: 8, height: 8, borderRadius: 999, background: e.accent, flexShrink: 0 }} /> : null}<div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20, lineHeight: 1.12 }}>{e.title || 'Event'}</div></div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--ink-3)', fontWeight: 600, marginTop: 5, flexWrap: 'wrap' }}>
                {e.time ? <React.Fragment><Icon name="clock" size={13} color="var(--ink-3)" /> {e.time}</React.Fragment> : null}
                {e.where ? <React.Fragment>{e.time ? <span style={{ opacity: .5 }}>·</span> : null}<Icon name="marker" size={13} color="var(--ink-3)" /> {e.where}</React.Fragment> : null}
                {e.recur ? <React.Fragment><span style={{ opacity: .5 }}>·</span><Icon name="refresh" size={13} color="var(--ink-3)" /> {e.recur === 'fortnightly' ? 'Every 2 weeks' : e.recur === 'monthly' ? (schNthLabel(e.nth) + ' ' + ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][e.day || 0]) : 'Weekly'}</React.Fragment> : null}
                {e.recur && e.until ? <React.Fragment><span style={{ opacity: .5 }}>{'·'}</span> Until {e.until}</React.Fragment> : null}
              </div>
            </div>
          </div>
          {e.blurb ? <p style={{ fontSize: 14.5, lineHeight: 1.6, color: 'var(--ink-2)', margin: '14px 0 0' }}>{e.blurb}</p> : null}
          {e.noRsvp ? <div style={{ marginTop: 16, borderTop: '1px solid var(--line-2)', paddingTop: 12, fontSize: 13, color: 'var(--ink-3)' }}>RSVP is off for this event.</div> : <div style={{ marginTop: 16, borderTop: '1px solid var(--line-2)', paddingTop: 12 }}>
            <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '.4px', textTransform: 'uppercase', color: 'var(--ink-3)' }}>Who’s coming</div>
            {total ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 9 }}>{chip('going', 'going', 'var(--sage)')}{chip('maybe', 'maybe', '#8a6717')}{chip('no', 'can’t make it', 'var(--ink-3)')}</div> : <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 6 }}>No RSVPs yet.</div>}
          </div>}
        </div>
        {/* ONE-WEEK BREAK, for a repeating meeting only: skips THIS occurrence (item 4), not the series. */}
        {e.recur ? <div style={{ padding: '12px 22px 0', display: 'flex' }}>
          <button onClick={skipWeek} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 10, fontSize: 12.5 }}><Icon name="x" size={14} color="currentColor" /> Skip just this week ({e.date})</button>
        </div> : null}
        {e.serviceId ? <div style={{ padding: '8px 22px 0' }}>
          <button onClick={() => { onClose(); window.dispatchEvent(new CustomEvent('steward-goto-rota', { detail: { serviceId: e.serviceId } })); }} className="sk-btn sk-btn--ghost" style={{ width: '100%', padding: 10, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, color: 'var(--clay-ink)' }}><Icon name="users" size={15} color="currentColor" /> View on rota</button>
        </div> : null}
        <div style={{ padding: '12px 22px 18px', borderTop: '1px solid var(--line)', display: 'flex', gap: 10 }}>
          <button onClick={() => setEditing(true)} className="sk-btn sk-btn--clay" style={{ flex: 1, padding: 11, fontSize: 13.5 }}><Icon name="pen" size={15} color="var(--on-clay)" /> Edit</button>
          <button onClick={() => setMessaging(true)} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 11, fontSize: 13.5 }}><Icon name="send" size={15} color="currentColor" /> Message</button>
          {/* The confirm has to say what actually happens: removeEvent() deletes the whole DOC, so on a repeating
              meeting it takes every occurrence with it — "Remove this event" read as "just this date". */}
          <button onClick={() => setConfirmAction({ type: 'remove' })}
            className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 11, fontSize: 13.5, color: 'var(--clay-ink)' }}><Icon name="trash" size={15} color="currentColor" /> {e.recur ? 'Remove series' : 'Remove'}</button>
        </div>
      </div>
    </div>
    {/* The wrapper lifts the confirm ABOVE this card: SkConfirm's own scrim is zIndex 220 and the card's is 300,
        so as a bare sibling it would open underneath. No transform here, so its `position: fixed` still fills the viewport. */}
    {confirmAction ? <div style={{ position: 'relative', zIndex: 310 }}><SkConfirm
      icon={confirmAction.type === 'skip' ? 'x' : 'trash'}
      tint="var(--clay-ink)"
      title={confirmAction.type === 'skip'
        ? `Skip this week?`
        : (e.recur ? `Remove this series?` : `Remove this event?`)}
      body={confirmAction.type === 'skip'
        ? `Skip “${e.title || 'this meeting'}” on ${e.date} only? The rest of the series stays.`
        : (e.recur
          ? `Remove “${e.title || 'this meeting'}” and ALL its repeats, for everyone? This cannot be undone.`
          : `Remove “${e.title || 'this event'}” for everyone? This cannot be undone.`)}
      confirmLabel={confirmAction.type === 'skip' ? 'Skip' : 'Remove'}
      onConfirm={() => { if (confirmAction.type === 'skip') doSkip(); else { window.Steward.removeEvent(e.id); onClose(); } }}
      onCancel={() => setConfirmAction(null)}
    /></div> : null}
    </React.Fragment>
  );
}
window.SchEventDetail = SchEventDetail;

// ════ Rooms: a shared room calendar (steward-booked, with double-booking detection) ════
const roomFld = { width: '100%', boxSizing: 'border-box', height: 44, padding: '0 13px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', outline: 'none', fontSize: 14.5, color: 'var(--ink)', fontFamily: 'var(--font-ui)' };
const roomLbl = { fontSize: 11.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '0 0 6px' };
const bkOverlap = (a, b) => a.roomId === b.roomId && a.date === b.date && a.start && a.end && b.start && b.end && a.start < b.end && b.start < a.end;
const prettyDate = (iso) => { try { return new Date(iso + 'T00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); } catch { return iso; } };

function DashRooms() {
  const rooms = window.useStewardRooms ? window.useStewardRooms() : [];
  const bookings = window.useStewardBookings ? window.useStewardBookings() : [];
  const [newRoom, setNewRoom] = React.useState('');
  const [bkModal, setBkModal] = React.useState(null);
  const [showPast, setShowPast] = React.useState(false);
  const roomById = Object.fromEntries(rooms.map(r => [r.id, r]));
  const today = todayISO();
  const [roomErr, setRoomErr] = React.useState('');
  const [roomBusy, setRoomBusy] = React.useState(false);
  const [pendingRoomDel, setPendingRoomDel] = React.useState(null);   // room to confirm-delete
  const addRoom = async () => {
    const n = newRoom.trim(); if (!n || roomBusy) return;
    setRoomBusy(true); setRoomErr('');
    const r = await window.Steward.publishRoom({ name: n });
    setRoomBusy(false);
    if (r == null) { setRoomErr(schNoKey()); return; }   // keep what they typed
    setNewRoom('');
  };
  const sorted = [...bookings].filter(b => b.roomId && b.date).sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.start || '').localeCompare(b.start || ''));
  const upcoming = sorted.filter(b => b.date >= today);
  const past = sorted.filter(b => b.date < today);
  const list = showPast ? sorted : upcoming;
  // group by date
  const byDate = {}; list.forEach(b => { (byDate[b.date] = byDate[b.date] || []).push(b); });

  return (
    <Panel title="Rooms" action={
      <button onClick={() => setBkModal({})} disabled={!rooms.length} className="sk-btn sk-btn--clay" style={{ padding: '7px 12px', fontSize: 12.5, opacity: rooms.length ? 1 : 0.5 }}><Icon name="plus" size={14} color="var(--on-clay)" /> Book a room</button>
    } style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>

      <DismissibleNote id="rooms-intro" icon="marker" tone="sage" style={{ marginBottom: 14 }}>Your church's bookable spaces and who's using them when. Booking warns you of a <b>clash</b> so the hall is never double-booked.</DismissibleNote>

      <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px', color: 'var(--ink-3)', marginBottom: 8 }}>Spaces</div>
      <div style={{ display: 'flex', gap: 9, marginBottom: 10 }}>
        <input value={newRoom} onChange={e => setNewRoom(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addRoom(); }} placeholder="Add a room — e.g. Main Hall, Room 2, Kitchen" style={roomFld} />
        <button onClick={addRoom} disabled={roomBusy} title="Add this room so it can be booked for events" className="sk-btn sk-btn--clay" style={{ padding: '0 15px', fontSize: 13, opacity: roomBusy ? 0.55 : 1 }}>{roomBusy ? 'Adding…' : 'Add'}</button>
      </div>
      <SchNotSaved msg={roomErr} />
      {rooms.length ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginBottom: 16 }}>
          {rooms.map(r => (
            <span key={r.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '6px 10px', borderRadius: 999, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 13, fontWeight: 700 }}>
              <Icon name="marker" size={13} color="var(--sage)" /> {r.name}
              <button onClick={() => setPendingRoomDel(r)} title="Remove room" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', padding: 0, marginLeft: 2 }}><Icon name="x" size={13} color="currentColor" /></button>
            </span>
          ))}
        </div>
      ) : <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 16 }}>No rooms yet — add your spaces, then book them.</div>}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px', color: 'var(--ink-3)' }}>Bookings</div>
        {past.length ? <button onClick={() => setShowPast(s => !s)} className="sk-btn sk-btn--ghost" style={{ padding: '4px 9px', fontSize: 11.5, marginLeft: 'auto' }}>{showPast ? 'Hide past' : 'Show past · ' + past.length}</button> : null}
      </div>
      <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {Object.keys(byDate).length === 0 ? (
          <div style={{ textAlign: 'center', color: 'var(--ink-3)', padding: '36px 24px' }}>
            <Icon name="calendar" size={26} color="var(--ink-3)" />
            <p style={{ fontSize: 13.5, margin: '10px 0 0' }}>{rooms.length ? 'No bookings yet — tap “Book a room”.' : 'Add a room first, then book it.'}</p>
          </div>
        ) : Object.keys(byDate).map(d => (
          <div key={d}>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: d < today ? 'var(--ink-3)' : 'var(--ink)', marginBottom: 7 }}>{prettyDate(d)}{d === today ? ' · today' : ''}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {byDate[d].map(b => (
                <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
                  <div style={{ width: 96, flexShrink: 0, fontWeight: 700, fontSize: 13.5 }}>{b.start || '—'}{b.end ? '–' + b.end : ''}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.title || 'Booking'}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-3)' }}><Icon name="marker" size={11} color="var(--ink-3)" /> {(roomById[b.roomId] && roomById[b.roomId].name) || 'Unknown room'}{b.note ? ' · ' + b.note : ''}</div>
                  </div>
                  <button onClick={() => setBkModal(b)} title="Edit" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '6px 8px', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', flexShrink: 0 }}><Icon name="pen" size={14} color="currentColor" /></button>
                  <button onClick={() => window.Steward.removeBooking(b.id)} title="Delete" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '6px 8px', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', flexShrink: 0 }}><Icon name="trash" size={14} color="currentColor" /></button>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {bkModal ? <RoomBookingModal bk={bkModal} rooms={rooms} bookings={bookings} onClose={() => setBkModal(null)} /> : null}
      {pendingRoomDel ? <SkConfirm icon="trash" tint="var(--clay-ink)" title={'Remove “' + pendingRoomDel.name + '”?'} body="Its bookings stay but show as an unknown room." confirmLabel="Remove" onConfirm={() => { window.Steward.removeRoom(pendingRoomDel.id); setPendingRoomDel(null); }} onCancel={() => setPendingRoomDel(null)} /> : null}
    </Panel>
  );
}
window.DashRooms = DashRooms;

function RoomBookingModal({ bk, rooms, bookings, onClose }) {
  const [roomId, setRoomId] = React.useState(bk.roomId || (rooms[0] && rooms[0].id) || '');
  const [date, setDate] = React.useState(bk.date || todayISO());
  const [start, setStart] = React.useState(bk.start || '10:00');
  const [end, setEnd] = React.useState(bk.end || '11:00');
  const [title, setTitle] = React.useState(bk.title || '');
  const [note, setNote] = React.useState(bk.note || '');
  const roomById = Object.fromEntries(rooms.map(r => [r.id, r]));
  const cand = { roomId, date, start, end };
  const clashes = (bookings || []).filter(x => x.id !== bk.id && bkOverlap(cand, x));
  const badTime = !!(start && end && end <= start);
  const canSave = roomId && date && start && end && !badTime && !clashes.length && title.trim();
  const [err, setErr] = React.useState('');
  // Busy while it awaits a late church key — see SchAddServiceModal for the full note.
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    if (!canSave || busy) return;
    setBusy(true); setErr('');
    const r = await window.Steward.publishBooking({ id: bk.id, roomId, date, start, end, title, note });
    setBusy(false);
    if (r == null) { setErr(schNoKey()); return; }
    onClose();
  };
  const dlgRef = useStewDialog(onClose);   // a11y: Escape + focus (dialog semantics on the panel below)
  return (
    <div onClick={onClose} style={{ position: 'fixed', overflowY: 'auto', inset: 0, zIndex: 96, display: 'flex', alignItems: 'safe center', justifyContent: 'center', padding: 26, background: 'color-mix(in oklab, var(--ink) 32%, transparent)', backdropFilter: 'blur(3px)', animation: 'lumenFade .18s ease both' }}>
      <div ref={dlgRef} role="dialog" aria-modal="true" aria-label={bk.id ? 'Edit booking' : 'Book a room'} tabIndex={-1} onClick={e => e.stopPropagation()} style={{ width: 460, maxWidth: '100%', maxHeight: '90%', display: 'flex', flexDirection: 'column', borderRadius: 22, background: 'var(--paper)', border: '1px solid var(--line)', boxShadow: '0 24px 70px rgba(0,0,0,.28)', overflow: 'hidden', animation: 'lumenScale .22s cubic-bezier(.2,.8,.3,1.1) both', outline: 'none' }}>
        <div style={{ padding: '20px 24px 6px', fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 19 }}>{bk.id ? 'Edit booking' : 'Book a room'}</div>
        <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 24px' }}>
          <div style={roomLbl}>ROOM</div>
          <select title="Which room this booking is for" aria-label="Room" value={roomId} onChange={e => setRoomId(e.target.value)} style={{ ...roomFld, appearance: 'auto', marginBottom: 12 }}>{rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          <div style={roomLbl}>WHAT FOR</div>
          <input aria-label="What for" autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Youth group, Wedding rehearsal" style={{ ...roomFld, marginBottom: 12 }} />
          <div style={{ display: 'flex', gap: 10 }}>
            <div style={{ flex: 1.2 }}><div style={roomLbl}>DATE</div><input aria-label="Date" type="date" value={date} onChange={e => setDate(e.target.value)} style={roomFld} /></div>
            <div style={{ flex: 1 }}><div style={roomLbl}>FROM</div><input aria-label="From" type="time" value={start} onChange={e => setStart(e.target.value)} style={roomFld} /></div>
            <div style={{ flex: 1 }}><div style={roomLbl}>TO</div><input aria-label="To" type="time" value={end} onChange={e => setEnd(e.target.value)} style={roomFld} /></div>
          </div>
          {badTime ? <div style={{ fontSize: 12.5, color: 'var(--clay-ink)', marginTop: 10 }}>The end time needs to be after the start time.</div> : null}
          {clashes.length ? (
            <div style={{ display: 'flex', gap: 9, padding: '11px 12px', borderRadius: 11, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 28%, var(--line))', marginTop: 12 }}>
              <Icon name="shield" size={15} color="var(--clay)" style={{ flexShrink: 0, marginTop: 1 }} />
              <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.45 }}><b>{(roomById[roomId] || {}).name || 'That room'} is already booked then</b> — {clashes.map(c => (c.title || 'a booking') + ' ' + c.start + '–' + c.end).join('; ')}. Pick another time or room.</div>
            </div>
          ) : null}
          <div style={{ marginTop: 12 }}><div style={roomLbl}>NOTE (OPTIONAL)</div><input aria-label="Note (optional)" value={note} onChange={e => setNote(e.target.value)} placeholder="optional" style={roomFld} /></div>
        </div>
        {!title.trim() ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', padding: '0 24px 4px', lineHeight: 1.4 }}>Add what the room’s for above to book it.</div> : null}
        <div style={{ display: 'flex', gap: 10, padding: '14px 24px 20px' }}>
          <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 12 }}>Cancel</button>
          <button onClick={save} disabled={!canSave || busy} className="sk-btn sk-btn--clay" style={{ flex: 2, padding: 12, opacity: (canSave && !busy) ? 1 : 0.5 }}>{busy ? 'Saving…' : (bk.id ? 'Save' : 'Book it')}</button>
        </div>
        <SchNotSaved msg={err} />
      </div>
    </div>
  );
}
