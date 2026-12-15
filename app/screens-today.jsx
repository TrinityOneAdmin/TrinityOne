// screens-today.jsx — the home / "Today" dashboard
const { useState: useStateT, useEffect: useEffectT } = React;

// THE ROOM UNDER THE PAGE FOR THE FLOATING PLAYER IS A BOX, NOT PADDING. Measured on the Pixel 10 Pro
// (Android WebView 154), 2026-10-12: a scroll container whose padding-bottom uses var() reports the right
// computed padding and scrollHeight, but its real scroll range ignores the var — `max(96px, var(--x))` scrolled
// as if it were 96px, `calc(0px + var(--x))` as if 0 — so the last card stayed behind the player and no swipe
// could reach it. A plain px padding, or a child box whose HEIGHT uses the var, scroll correctly there. So the
// padding stays fixed and this spacer adds whatever more the player needs (see MiniPlayer: the var is the
// distance from the viewport bottom to the player's top edge + 12px).
function ScreenScroll({ children, top = 56, bottom = 96, style = {} }) {
  const tp = typeof top === 'number' ? top + 'px' : top;   // allow a CSS string (e.g. a safe-area calc)
  return (
    <div className="no-scrollbar" style={{
      position: 'absolute', inset: 0, overflowY: 'auto', overflowX: 'hidden',
      padding: `${tp} 18px ${bottom}px`, ...style,
    }}>{children}<div aria-hidden="true" data-player-room="" style={{ height: `max(0px, calc(var(--trinity-player-h, 0px) - ${bottom}px))` }} /></div>
  );
}

// DESKTOP TWO-COLUMN TODAY (owner layout 2026-12-07). On a phone (`on` false) these render NOTHING of their own: the children
// are the same direct children of ScreenScroll as before, so the phone geometry is unchanged. On desktop it is ONE tree: the
// outer box is a CSS container, and the stylesheet (index.html, `.trinity.desktop .t1-today-*`) turns the inner box into two
// columns only while the Today column is wide enough (container query), one column in today's exact order otherwise. It is
// never two JSX trees: that would remount MyChildrenCard and its subscriptions on every resize.
function TodayCols({ on, children }) {
  if (!on) return <React.Fragment>{children}</React.Fragment>;
  return <div className="t1-today-cq"><div className="t1-today-cols">{children}</div></div>;
}
function TodayCol({ on, side, children }) {
  if (!on) return <React.Fragment>{children}</React.Fragment>;
  return <div className={'t1-today-col t1-today-' + side}>{children}</div>;
}

function ProgressRing({ value, size = 46, stroke = 4, color = 'var(--clay)' }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} style={{ transform: 'rotate(-90deg)', flexShrink: 0 }}>
      <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
      <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={stroke}
        strokeDasharray={c} strokeDashoffset={c * (1 - value)} strokeLinecap="round"
        style={{ transition: 'stroke-dashoffset .6s ease' }} />
    </svg>
  );
}

// ── Care / Meal trains: open needs the member can sign up to help with (Today card) ──
const CARE_TYPE_LABEL = { meals: 'Meals', rides: 'Rides', moving: 'Moving', errands: 'Errands', diy: 'DIY', visits: 'Visits', childcare: 'Childcare', other: 'Other' };
const CARE_TYPE_ICON = { meals: 'gift', rides: 'calCheck', moving: 'users', errands: 'check', diy: 'hand', visits: 'heart', childcare: 'child', other: 'sparkle' };
function careDateRange(start, end) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '')) return [];
  // Parse AND format in UTC ('…T00:00:00Z' + setUTCDate). Parsing as LOCAL midnight and formatting with
  // toISOString rendered the PREVIOUS calendar day everywhere east of Greenwich (BST included) — which shifted
  // a need's whole day list, so a member's "I'll help Tuesday" was recorded against Monday. (Mirrors the
  // steward console's dayList, which already parsed with 'Z'.)
  const s = new Date(start + 'T00:00:00Z');
  const e = /^\d{4}-\d{2}-\d{2}$/.test(end || '') ? new Date(end + 'T00:00:00Z') : s;
  if (isNaN(s) || isNaN(e) || e < s) return [];
  const out = [];
  for (const d = new Date(s); d <= e && out.length < 90; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}
function careFmtDate(iso) { try { return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); } catch { return iso; } }
function careName(pub, myPub) {
  if (pub && myPub && pub.toLowerCase() === myPub.toLowerCase()) return 'You';
  try { const d = window.Fellowship && window.Fellowship.displayFor && window.Fellowship.displayFor(pub); if (d && (d.name || d.handle)) return d.name || d.handle; } catch {}
  return 'A member';
}

// THE MEMBER'S HALF OF THE SAME LIE (see mealsCoverLabel in app/stew-meals.jsx). Cover was decided by
// "nothing is open" alone, and a need with NO DAYS has nothing open — so the congregation was shown "all
// covered" in the done colour for a need nobody could sign up to, because there was nothing to sign up to.
// The expanded row underneath already said "No dates set yet", so the summary contradicted the detail one
// tap away. Simulation 2026-08-19, R3-5: a steward published a Meals need with zero days and both screens
// reported it as handled.
//
// This cannot call the console's helper: app/*.jsx are classic scripts and these two files are in DIFFERENT
// bundles (index.html loads screens-today.js, steward.html loads stew-meals.js). Keep the pair in step by
// hand — and never share a top-level name between bundles that are loaded together.
function careCoverLabel(dayCount, openCount) {
  if (!(dayCount > 0)) return { text: 'no days set yet', done: false };
  if (!(openCount > 0)) return { text: 'all covered', done: true };
  return { text: openCount + ' day' + (openCount === 1 ? '' : 's') + ' still open', done: false };
}

// WHICH DAYS OF A NEED ARE STILL OPEN — one answer, asked by the row ("all covered", "2 days still open") AND by
// the card header that decides whether to say "Someone in the church could use a hand". Sim item 43
// (2026-10-02): the header was drawn for any non-empty list of needs, so a church whose every need was fully
// covered still read "could use a hand. Sign up for a day" over rows that all said "all covered". A day is open
// when nobody has taken it and the care team has not skipped it. `covered` is the same test careCoverLabel
// makes — days exist and none is open — so a need with NO days is NOT covered (nothing to sign up to, nothing
// handled either). Keep this beside careCoverLabel: both are classic-script top-level names in this bundle.
function careNeedDays(need, slots, skips) {
  const dates = (Array.isArray(need.dates) && need.dates.length) ? [...need.dates].sort() : careDateRange(need.startDate, need.endDate);
  const skipSet = new Set((skips || []).filter(k => k.needId === need.id).map(k => k.isoDate));
  // A meals need splits a day into its meals; each (day, meal) is a unit that needs its own helper. Any other
  // need is one unit per day (''). A LEGACY slot with no meal ('') covers EVERY meal of its day, so sign-ups
  // written before per-meal slots still read as covered. `unitsOf`/`takenUnit` are returned so the row and the
  // badge count the same way the coverage does.
  const mealsOf = (iso) => (need.type === 'meals') ? ((need.dayMeals && need.dayMeals[iso] && need.dayMeals[iso].length) ? need.dayMeals[iso] : (Array.isArray(need.meals) ? need.meals : [])) : [];
  const unitsOf = (iso) => { const ms = mealsOf(iso); return ms.length ? ms : ['']; };
  const takenUnit = (iso, m) => (slots || []).some(s => s.needId === need.id && s.isoDate === iso && ((s.meal || '') === m || (s.meal || '') === ''));
  let openUnits = 0, totalUnits = 0;
  for (const d of dates) { if (skipSet.has(d)) continue; for (const m of unitsOf(d)) { totalUnits++; if (!takenUnit(d, m)) openUnits++; } }
  const openDays = dates.filter(d => !skipSet.has(d) && unitsOf(d).some(m => !takenUnit(d, m)));
  return { dates, openDays, openUnits, totalUnits, unitsOf, takenUnit, covered: totalUnits > 0 && openUnits === 0 };
}

// "WHEN I'M FREE" on a member's availability. Both ends blank = no window (null, the doc is written exactly as
// before). Both ends set and from <= to = {from,to}. Anything else (one end only, or from after to) is NOT a
// window and must not be written. Returns { ok, dates }.
function careAvailRange(from, to) {
  const f = String(from || '').trim(), t = String(to || '').trim();
  if (!f && !t) return { ok: true, dates: null };
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(f) || !re.test(t) || f > t) return { ok: false, dates: null };
  return { ok: true, dates: { from: f, to: t } };
}
// A short "free 20–25 Oct" label for a {from,to} window; '' when there is none.
function careAvailRangeLabel(d) {
  if (!d || !d.from || !d.to) return '';
  const M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const p = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? { y: m[1], mo: +m[2] - 1, d: +m[3] } : null; };
  const a = p(d.from), b = p(d.to); if (!a || !b) return '';
  if (d.from === d.to) return 'free ' + a.d + ' ' + M[a.mo];
  if (a.mo === b.mo && a.y === b.y) return 'free ' + a.d + '–' + b.d + ' ' + M[b.mo];
  return 'free ' + a.d + ' ' + M[a.mo] + ' – ' + b.d + ' ' + M[b.mo];
}

function CareNeedRow({ need, slots, skips, care, canManage, expanded, onToggle, canVolunteer }) {
  const myPub = care.myPub || '';
  // PER-MEAL UNITS (owner 2026-10-16). A meals need splits each day into its meals; every (day, meal) is its
  // own claimable unit with its own helper, drop-off time and "what I'm bringing" note. Any other need stays
  // one unit per day (meal ''). careNeedDays owns the unit maths and the legacy rule (a slot with no meal
  // covers the whole day), so the row and the coverage never disagree.
  const { dates, openDays, unitsOf, takenUnit, openUnits, totalUnits } = careNeedDays(need, slots, skips);
  const doneUnits = Math.max(0, totalUnits - openUnits);
  const skipSet = new Set(skips.filter(k => k.needId === need.id).map(k => k.isoDate));
  // slots covering a unit: that meal, or a legacy whole-day slot ('').
  const coversUnit = (iso, meal) => slots.filter(s => s.needId === need.id && s.isoDate === iso && ((s.meal || '') === meal || (s.meal || '') === ''));
  const myFillFor = (iso, meal) => coversUnit(iso, meal).find(x => x.pubkey && x.pubkey.toLowerCase() === myPub.toLowerCase()) || null;
  const dayHasFill = (iso) => unitsOf(iso).some(m => coversUnit(iso, m).length > 0);
  const isRecipient = !!need.recipient && need.recipient === myPub.toLowerCase();
  const cover = careCoverLabel(dates.length, openDays.length);
  const accent = 'var(--sage)';
  const MEAL_SHORT = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner' };
  const mealsFor = (iso) => (need.type === 'meals') ? ((need.dayMeals && need.dayMeals[iso] && need.dayMeals[iso].length) ? need.dayMeals[iso] : (Array.isArray(need.meals) ? need.meals : [])) : [];
  // steward-set optional drop-off time for a unit: keyed "<iso>:<meal>" for a meal, "<iso>" day-level.
  const timeFor = (iso, meal) => (need.slotTimes && (need.slotTimes[meal ? iso + ':' + meal : iso])) || '';
  const fmtTime = (t) => { const m = /^(\d{2}):(\d{2})$/.exec(String(t || '')); if (!m) return ''; let h = +m[1]; const ap = h < 12 ? 'am' : 'pm'; h = h % 12 || 12; return h + (m[2] === '00' ? '' : ':' + m[2]) + ap; };
  // "what I'm bringing" — editable note on the helper's own slot, keyed per unit so Lunch and Dinner differ.
  const [noteDraft, setNoteDraft] = React.useState({});
  const [editing, setEditing] = React.useState({});   // #4: a saved note collapses to the status line; tapping the pencil reopens the input
  const uKey = (iso, meal) => iso + '|' + meal;
  const myNoteFor = (iso, meal) => { const f = myFillFor(iso, meal); return f ? (f.note || '') : ''; };
  // "✓ Saved" must wait for the answer — fillCareSlot returns { ok, reason }, an always-truthy object, so a
  // plain truthiness test would tick over a failure. The note is saved on MY slot's own meal (legacy '' if my
  // slot predates per-meal), so the right document is replaced.
  const saveNote = (iso, meal) => {
    const k = uKey(iso, meal);
    const mine = myFillFor(iso, meal);
    const slotMeal = mine ? (mine.meal || '') : meal;
    const cur = noteDraft[k] !== undefined ? noteDraft[k] : myNoteFor(iso, meal);
    Promise.resolve((care.setNote || care.fill)(need.id, iso, (cur || '').trim(), slotMeal))
      .then(r => { if (r && r.ok) setEditing(e => ({ ...e, [k]: false })); })
      .catch(() => {});
  };
  // one unit (a day's meal, or a whole non-meals day). `showMeal` labels the meal; the day header above owns
  // the date and the recipient's day-level skip.
  const unitRow = (iso, meal, skipped) => {
    const fills = coversUnit(iso, meal);
    const mine = myFillFor(iso, meal);
    const mineFilled = !!mine;
    const t = fmtTime(timeFor(iso, meal));
    const k = uKey(iso, meal);
    return (
      <React.Fragment key={k}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0' }}>
          <div style={{ minWidth: meal ? 78 : 96 }}>
            {meal ? <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)', textDecoration: skipped ? 'line-through' : 'none' }}>{MEAL_SHORT[meal] || meal}</div> : null}
            {t ? <div style={{ fontSize: 10, color: 'var(--ink-3)', fontWeight: 600 }}>by {t}</div> : null}
          </div>
          <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: 'var(--ink-2)' }}>
            {skipped ? <span>{mineFilled ? 'They’re covered — no need, thanks 🙏' : 'Not needed'}</span>
              : fills.length ? fills.map((f, i) => {
                  const isMine = f.pubkey && myPub && f.pubkey.toLowerCase() === myPub.toLowerCase();
                  const fnote = f.note || '';
                  // My own fill shows just the DISH (the "Helping" label beside it already says it's mine) — the
                  // "✓ You" was excess (owner 2026-10-17); the dish is editable (pencil), and nothing shows until I add one.
                  // Others keep their NAME: it is the only thing that says who is covering a meal / ride / errand.
                  return isMine
                    ? (fnote && !editing[k]
                        ? <button key={i} onClick={() => { setNoteDraft(nd => ({ ...nd, [k]: fnote })); setEditing(e => ({ ...e, [k]: true })); }} title="Edit what you’re bringing" style={{ marginRight: 8, display: 'inline-flex', alignItems: 'center', gap: 4, padding: 0, border: 'none', background: 'none', color: 'var(--ink-2)', fontSize: 12.5, fontFamily: 'var(--font-ui)', cursor: 'pointer', textAlign: 'left' }}>{fnote} <Icon name="pen" size={10} color="var(--ink-3)" /></button>
                        : null)
                    : (fnote ? <span key={i} style={{ marginRight: 8 }}>{fnote}</span> : null);   // others: just the dish ("Covered" says it's covered; no name, owner 2026-10-17)
                })
              : <span style={{ color: 'var(--ink-3)' }}>Open</span>}
          </div>
          {/* ONE HELPER PER UNIT. A unit someone else has taken reads as covered and offers no second sign-up,
              so two people never bring the same meal; my own stays cancellable; only a genuinely Open unit
              offers "I'll help". A child (canVolunteer === false) is never offered it. */}
          {!skipped && !isRecipient && (mineFilled
            ? <button onClick={() => care.clearFill(need.id, iso, mine.meal || '')} style={careBtnMine} title="You’re signed up — tap to cancel"><Icon name="check" size={12} color="var(--sage)" stroke={3} /> Helping</button>
            : fills.length
            ? <span style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="check" size={12} color="var(--sage)" /> Covered</span>
            : (canVolunteer === false ? null : <button onClick={() => care.fill(need.id, iso, undefined, meal)} style={careBtnHelp}>I’ll help</button>))}
        </div>
        {mineFilled && !skipped && need.type === 'meals' && (!myNoteFor(iso, meal) || editing[k]) ? (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '2px 0 7px', marginLeft: meal ? 88 : 0 }}>
            <input value={noteDraft[k] !== undefined ? noteDraft[k] : myNoteFor(iso, meal)} onChange={e => { const v = e.target.value; setNoteDraft(nd => ({ ...nd, [k]: v })); }} onBlur={() => saveNote(iso, meal)} onKeyDown={e => { if (e.key === 'Enter') { saveNote(iso, meal); e.currentTarget.blur(); } }} placeholder="What are you bringing?" autoFocus={!!editing[k]} style={{ flex: 1, minWidth: 0, boxSizing: 'border-box', padding: '7px 10px', borderRadius: 9, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 12.5, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
            {/* minimal "enter" affordance — a small tick to save (blur/Enter also save) */}
            <button onClick={() => saveNote(iso, meal)} aria-label="Save" title="Save" style={{ flexShrink: 0, width: 32, height: 32, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}><Icon name="check" size={16} stroke={2.6} color="var(--sage)" /></button>
          </div>
        ) : null}
      </React.Fragment>
    );
  };
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 14, overflow: 'hidden', background: 'var(--surface)' }}>
      <button onClick={onToggle} style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '12px 13px', background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>
        <div style={{ width: 40, height: 40, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in oklab, var(--sage) 15%, var(--surface))', color: accent }}><Icon name={CARE_TYPE_ICON[need.type] || 'heart'} size={19} /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14.5, color: 'var(--ink)' }}>{need.displayLabel || 'A member in our church'}</div>
          <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 1 }}>{careTypeLabel(need)} · {cover.text}</div>
        </div>
        <div style={{ fontSize: 12, fontWeight: 700, color: cover.done ? accent : 'var(--ink-3)' }}>{doneUnits}/{totalUnits}</div>
        <Icon name={expanded ? 'chevD' : 'chevR'} size={16} color="var(--ink-3)" />
      </button>
      {expanded && (
        <div style={{ borderTop: '1px solid var(--line)', padding: '6px 13px 12px' }}>
          {need.notes ? <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5, padding: '8px 0 4px', whiteSpace: 'pre-wrap' }}>{need.notes}</div> : null}
          {need.dietary && need.dietary.length ? (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', padding: '6px 0 2px' }}>
              {need.dietary.map(d => <span key={d} style={{ fontSize: 11, fontWeight: 700, color: 'var(--sage)', background: 'color-mix(in oklab, var(--sage) 13%, var(--surface))', border: '1px solid color-mix(in oklab, var(--sage) 30%, transparent)', borderRadius: 999, padding: '3px 9px' }}>{d}</span>)}
            </div>
          ) : null}
          {dates.length === 0 ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', padding: '8px 0' }}>No dates set yet.</div> : dates.map(iso => {
            const skipped = skipSet.has(iso);
            const units = unitsOf(iso);
            const perMeal = need.type === 'meals' && mealsFor(iso).length > 0;
            const fills = dayHasFill(iso);
            // recipient / care-team day-level control — per DAY, not per meal (owner 2026-10-16)
            const dayCtl = (isRecipient || (canManage && !fills)) ? (skipped
              ? <button onClick={() => care.clearSkip(need.id, iso, need._skipEnc, need._by)} style={careBtnGhost}>Undo</button>
              : <button onClick={() => care.skip(need.id, iso, '', need._skipEnc, need._by)} style={isRecipient ? careBtnHelp : careBtnGhost}>{isRecipient ? (fills ? 'Thanks — I’m covered' : 'I’m covered') : 'Skip'}</button>) : null;
            return (
              <div key={iso} style={{ borderTop: '1px solid color-mix(in oklab, var(--line) 60%, transparent)', opacity: skipped ? 0.55 : 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0 3px' }}>
                  <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 700, color: 'var(--ink)', textDecoration: skipped ? 'line-through' : 'none' }}>{careFmtDate(iso)}</div>
                  {dayCtl}
                </div>
                {perMeal ? units.map(m => unitRow(iso, m, skipped)) : unitRow(iso, '', skipped)}
              </div>
            );
          })}
          {(isRecipient || canManage) ? <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 8, lineHeight: 1.45 }}>{isRecipient ? <React.Fragment>This is for you. Tap <b>I’m covered</b> on any day you don’t need help</React.Fragment> : <React.Fragment>Care team: tap <b>Skip</b> on any day they’re already covered (e.g. if they’re not on the app)</React.Fragment>} — it comes off the list.</div> : null}
          {isRecipient ? <CloseMyNeedButton need={need} /> : null}
        </div>
      )}
    </div>
  );
}
// The person a need is FOR can close the whole thing ("I'm sorted") — not just skip day by day. Without this
// they must ask a steward to stop the church organising around them, which is the opposite of dignified.
function CloseMyNeedButton({ need }) {
  const [state, setState] = React.useState('');   // '' | 'confirm' | 'busy' | 'refused' | 'not-sent' | 'unsure'
  // ⚠ ONE MESSAGE FOR THREE DIFFERENT THINGS, AND IT WAS ONLY TRUE FOR ONE OF THEM.
  // "Your church keeps that with the care team — message them and they'll close it" describes a REFUSAL:
  // the relay's care: gate, when the church does not let members close their own needs. Said over a close
  // nobody had merely ACKNOWLEDGED, it sends somebody who has just told their church they are sorted to go
  // and ask the care team to do a thing that is already done — which is the small indignity this button
  // exists to remove. closeMyCareNeed answers { ok, reason } now (`_pubReason`), so each gets its own words.
  // ⚠ `r && r.ok`, never `if (r)`: the failure object is truthy.
  const close = async () => {
    setState('busy');
    let r = null;
    try { r = await window.Fellowship.closeMyCareNeed(need); } catch (e) { r = null; }
    if (r && r.ok) { setState(''); return; }
    // A falsy answer — the engine's own guards (no key yet, or a need that is not this member's) and a
    // thrown error — keeps the wording that shipped before, deliberately: this change splits the three
    // publish outcomes apart and widens nothing else.
    setState(!r ? 'refused' : r.reason === 'unconfirmed' ? 'unsure' : r.reason === 'not-sent' ? 'not-sent' : 'refused');
  };
  const failNote = (t) => <div role="status" style={{ fontSize: 11.5, color: 'var(--clay-deep, #b4462f)', marginTop: 8, lineHeight: 1.45 }}>{t}</div>;
  if (state === 'unsure') return failNote('We couldn’t confirm that reached your church — it may well have. Close the app and open this again to see; pressing it a second time does no harm.');
  if (state === 'not-sent') return failNote('That didn’t reach your church, so it’s still open. Try again when you have signal.');
  if (state === 'refused') return failNote('Couldn’t close it from here — your church keeps that with the care team. Message them and they’ll close it.');
  if (state === 'confirm' || state === 'busy') return (
    <div style={{ marginTop: 9, padding: '10px 12px', borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
      <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.45, marginBottom: 9 }}>Close this? Your church will stop signing up to help — you can always ask again.</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={close} disabled={state === 'busy'} style={{ ...careBtnHelp, background: 'var(--clay)' }}>{state === 'busy' ? 'Closing…' : 'Yes, close it'}</button>
        <button onClick={() => setState('')} disabled={state === 'busy'} style={careBtnGhost}>Keep it open</button>
      </div>
    </div>
  );
  return <button onClick={() => setState('confirm')} style={{ ...careBtnGhost, marginTop: 9 }}>I’m sorted — close this</button>;
}
const careBtnHelp = { flexShrink: 0, padding: '6px 11px', borderRadius: 9, border: 'none', background: 'var(--sage)', color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font-ui)' };
const careBtnGhost = { flexShrink: 0, padding: '6px 10px', borderRadius: 9, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 600, fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font-ui)' };
const careBtnMine = { flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 2px', border: 'none', background: 'none', color: 'var(--sage)', fontWeight: 700, fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font-ui)' };   // #2: quiet text, not a loud pill

// ── "I'm here to help" availability — a member signals they're glad to help, so anyone who needs
// something is encouraged to ask. Shown only inside the Care tab (embedded).
const CARE_OFFER_TAGS = [['meals', 'Meals'], ['rides', 'Rides'], ['moving', 'Moving'], ['childcare', 'Childcare'], ['diy', 'DIY'], ['visits', 'Visits'], ['prayer', 'Prayer'], ['errands', 'Errands']];
function careOfferLabel(id) { const t = CARE_OFFER_TAGS.find(x => x[0] === id); return t ? t[1] : id; }

function CareAvailRow({ a, ctx, myPub }) {
  const nm = careName(a.pubkey, myPub);
  // COLLAPSED BY DEFAULT (owner 2026-12-06): a long list of helpers is scanned by NAME; the pills, the note and
  // the Message button appear when that one row is opened. Local state, not persisted — the list is transient.
  const [open, setOpen] = React.useState(false);
  const hasDetail = !!((a.tags && a.tags.length) || a.note);
  const canDM = !!(a.pubkey && ctx.openDM && (!ctx.canDMPeer || ctx.canDMPeer(a.pubkey)));
  // the letter-circle opens this member's card: only for another member's real pubkey, never your own
  const careMemberTap = (a.pubkey && a.pubkey !== myPub && typeof ctx.openMember === 'function') ? (e) => { if (e && e.stopPropagation) e.stopPropagation(); ctx.openMember(a.pubkey); } : null;
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 0', borderTop: '1px solid color-mix(in oklab, var(--line) 60%, transparent)' }}>
      {careMemberTap ? <span role="button" tabIndex={0} aria-label={'View ' + nm + '\'s profile'} onClick={careMemberTap} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); careMemberTap(e); } }} style={{ display: 'inline-flex', lineHeight: 0, flexShrink: 0, borderRadius: 999, cursor: 'pointer' }}>
        <div style={{ width: 34, height: 34, borderRadius: 999, flexShrink: 0, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 13 }}>{(nm[0] || '?').toUpperCase()}</div>
      </span> : <div style={{ width: 34, height: 34, borderRadius: 999, flexShrink: 0, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 13 }}>{(nm[0] || '?').toUpperCase()}</div>}
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* The avatar above stays OUTSIDE this button so the profile tap works while collapsed. */}
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={nm + ' \u2014 ' + (open ? 'hide what they offer' : 'show what they offer')} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, padding: 0, border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)' }}>
          <span style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>{nm}</span>
          <Icon name={open ? 'chevU' : 'chevD'} size={17} color="var(--ink-3)" />
        </button>
        {open ? (
          <div>
            {a.tags && a.tags.length ? <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 4 }}>{a.tags.map(t => <span key={t} style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--sage)', background: 'color-mix(in oklab, var(--sage) 13%, var(--surface))', border: '1px solid color-mix(in oklab, var(--sage) 28%, transparent)', borderRadius: 999, padding: '2px 8px' }}>{careOfferLabel(t)}</span>)}</div> : null}
            {a.note ? <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.45, marginTop: 4, whiteSpace: 'pre-wrap' }}>{a.note}</div> : null}
            {!hasDetail ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.45, marginTop: 4 }}>Glad to help — no specifics listed</div> : null}
            {canDM ? <div style={{ marginTop: 8 }}><button onClick={() => ctx.openDM(a.pubkey)} style={careBtnHelp}>Message</button></div> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ── "Ask for help": a member privately asks the care team, via a short form that mirrors the need categories.
// It publishes a sealed request (care-team only) — not a public need. The care team approves it into a need or
// opens a chat. Lives at the top of the Care tab.
// A request can name several kinds of help — one situation, one request. Older requests carry only `type`,
// so read `types` and fall back; never show the first kind alone when the asker chose three.
// The kinds a request named that the need being opened will NOT cover — approve mints one need, from the first.
function careExtraKinds(r) {
  const ts = (Array.isArray(r && r.types) ? r.types : []).filter(Boolean);
  return ts.slice(1).map(t => CARE_TYPE_LABEL[t]).filter(Boolean);
}
// WHO SEES WHICH NEEDS. Pulled out as a plain function on purpose: the previous version of this decision was
// one line reading `if (!amCareTeam)`, and `amCareTeam` does not mean "is on the care team" — it means
// `visibility !== 'team' || onCareRoster`, i.e. "can see everything". So on the DEFAULT whole-church setting
// it was true for every member and the line never ran; and on the team-only setting it combined with the line
// above to leave a recipient with an EMPTY screen, taking away the one place they mark days as covered while
// a banner still told them to go there. A test that asserted the line passed, because the line was exactly
// what I wrote — source text cannot catch a predicate whose name lies. This one is executed by its test.
//
// Two lists, because they are two different jobs:
//   mine   — needs raised FOR me. I must see these: the skip-day controls ("I'm covered on Tuesday") live
//            on them, and the Today banner deep-links here. Never hidden from me.
//   others — needs I could volunteer for. Never includes my own, which is what invited Verity to help herself.
// The care team sees everyone's under `others` for triage; that is `onCareRoster`, the real roster test.
function splitCareNeeds({ needs, today, visibility, onCareRoster, myPub }) {
  const me = String(myPub || '').toLowerCase();
  const recipOf = (n) => String((n && n.recipient) || '').toLowerCase();
  let visible = (needs || []).filter(n => !n.endDate || n.endDate >= today);
  // team-only churches: a member who is not on the roster sees only what concerns them (pre-existing rule)
  if (visibility === 'team' && !onCareRoster) visible = visible.filter(n => !!recipOf(n) && recipOf(n) === me);
  const mine = me ? visible.filter(n => recipOf(n) === me) : [];
  const others = visible.filter(n => !me || recipOf(n) !== me);
  return { mine, others };
}
function careTypeLabel(r) {
  const ts = (Array.isArray(r && r.types) && r.types.length ? r.types : [r && r.type]).filter(Boolean);
  const names = ts.map(t => CARE_TYPE_LABEL[t]).filter(Boolean);
  return names.length ? names.join(' \u00b7 ') : 'Help';
}
const CARE_WHEN = [['once', 'Just once'], ['ongoing', 'For a while'], ['unsure', 'Not sure yet']];
// Same list the console offers when the care team opens a need, so a need reads the same whoever opened it.
const CARE_DIET = ['Vegetarian', 'Vegan', 'Pescatarian', 'Gluten-free', 'Dairy-free', 'Nut-free'];
const CARE_MEALS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner']];
const CARE_URGENCY = [['soon', 'This week'], ['month', 'Soon'], ['norush', 'No rush']];

// The row wraps. On a 360px phone the icon (38) plus "Message" and "Withdraw" (neither shrinks, ~200 together)
// plus padding and gaps leave about 45px for the text, so "You asked for help · Visits" rendered one word per
// line down a column while the buttons kept full width. Seen on the OPPO, 2026-08-27. flex-basis 150px means
// the actions drop to their own line rather than crushing the text; on a wider screen nothing changes.
// `isMinor` is passed in rather than read from a context this component does not receive. For a young person
// none of these lines is true: their request never went to the care rota, it went to the adults their church
// cleared. Naming the care team tells them their words reached a group they did not choose to tell.
function MyRequestRow({ r, onCancel, onMessage, isMinor }) {
  const [busy, setBusy] = React.useState(false);
  // A WITHDRAWAL THAT DID NOT LAND MUST NOT LOOK LIKE ONE. The dialog closed either way and the row stayed
  // put, which reads as "the app is slow" — so the member believes they have withdrawn, stops expecting
  // anyone, and the care team still has an open request they will act on. 2026-09-04 sweep.
  const [failed, setFailed] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);   // Withdraw deletes the request AND its care-team thread — ask first
  const label = careTypeLabel(r);
  const st = r.status || 'open';
  // "Declined" must not read like help is coming. Someone who worked up the courage to ask, and is told the
  // team "has this in hand", waits — and loses the chance to ask someone else. Say it's closed, and make the
  // row a doorway (the Message button sits right beside this) rather than a wall.
  const who = isMinor ? 'Someone at your church' : 'Your care team';
  const sub = st === 'approved' ? who + ' set it up — see Open needs below.'
    : st === 'declined' ? who + ' has closed this one. If you still need help, message them or ask again.'
    : st === 'handled' ? who + ' is on it.'
    // A REQUEST IS READ BY WHOEVER HOLDS A KEY TO IT, AND NOBODY ELSE. Measured on a phone, 2026-08-19: a
    // church with no care team roster sealed this to two people — the church key and the asker — and the row
    // still read "your care team will be in touch". The toast beside it had already been fixed to say who it
    // reached; this line, which stays on screen afterwards, had not. r.recipients counts the envelope's own
    // key list, so two means the leader and you.
    : (r.recipients && r.recipients <= 2) ? 'Sent privately — only your church leader can open this.'
    : (isMinor ? 'Sent privately — someone at your church who can help will be in touch.' : 'Sent privately — your care team will be in touch.');
  const tint = st === 'open' ? 'var(--sage)' : st === 'declined' ? 'var(--ink-3)' : 'var(--sage)';
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 16, background: 'color-mix(in oklab, ' + tint + ' 8%, var(--surface))', border: '1px solid color-mix(in oklab, ' + tint + ' 24%, transparent)', marginBottom: 9 }}>
      <div style={{ width: 38, height: 38, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in oklab, ' + tint + ' 16%, var(--surface))', color: tint }}><Icon name={st === 'open' ? (CARE_TYPE_ICON[r.type] || 'heart') : 'check'} size={19} /></div>
      <div style={{ flex: '1 1 150px', minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>You asked for help{r.type ? ' · ' + label : ''}{!r.forSelf && r.forName ? ' · for ' + r.forName : ''}</div>
        <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 1 }}>{sub}</div>
        {failed ? <div role="alert" style={{ fontSize: 12, color: 'var(--clay-deep, #b4462f)', marginTop: 3, lineHeight: 1.45 }}>That didn’t reach your church — this request is still open. Try again in a moment.</div> : null}
      </div>
      <div style={{ display: 'flex', gap: 6, flexShrink: 0, marginLeft: 'auto' }}>
        {onMessage ? <button onClick={onMessage} title={isMinor ? 'Message the person helping you about this' : 'Message the care team about this'} style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '7px 9px', cursor: 'pointer', color: 'var(--ink-2)', fontSize: 12, fontFamily: 'var(--font-ui)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}><Icon name="chat" size={13} color="currentColor" /> Message</button> : null}
        {st === 'open' ? <button onClick={() => setConfirming(true)} disabled={busy} title="Withdraw this request" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, padding: '7px 10px', cursor: 'pointer', color: 'var(--ink-3)', fontSize: 12, fontFamily: 'var(--font-ui)', fontWeight: 700 }}>{busy ? '…' : 'Withdraw'}</button> : null}
      </div>
      {/* WITHDRAW IS DESTRUCTIVE AND SILENT. It deletes the whole request and the care-team conversation
          attached to it — a simulated 81-year-old lost his appointment details and his thank-you to a one-tap
          Withdraw with no confirm, no undo and no toast. A real dialog, away from the finger that tapped
          Withdraw (not a same-spot second tap — that is the trap the Leave-church change had to avoid), naming
          what goes, with the safe choice first. */}
      {confirming ? (
        <div onClick={() => setConfirming(false)} style={{ position: 'fixed', inset: 0, zIndex: 95, background: 'rgba(20,15,10,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 22 }}>
          <div role="dialog" aria-modal="true" aria-label="Withdraw your request for help" onClick={e => e.stopPropagation()}
            style={{ width: 380, maxWidth: '100%', background: 'var(--surface)', borderRadius: 20, border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', padding: 22 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 18, marginBottom: 10 }}>Withdraw this request?</div>
            <p style={{ fontSize: 14, color: 'var(--ink-2)', lineHeight: 1.55, margin: '0 0 8px' }}>Your ask for help, and the private conversation about it, will be removed. This can’t be undone — you’d start a fresh request.</p>
            <p style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.5, margin: '0 0 18px' }}>If you just don’t need help right now, that’s fine — nobody is troubled by a request you close.</p>
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setConfirming(false)} style={{ flex: 1.2, padding: 12, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Keep it</button>
              <button onClick={async () => { setConfirming(false); setBusy(true); setFailed(false); let ok = null; try { ok = await onCancel(); } catch (e) {} setFailed(!ok); setBusy(false); }} style={{ flex: 1, padding: 12, borderRadius: 12, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Withdraw</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ── Care-team Requests (care-admins only): incoming ask-for-help requests to triage → Approve into a need,
// Message the person, or Decline. Visible only to a member on the care-team roster.
function CareRequestCard({ r, ctx, child, onApprove, onDecline, onSeen, canMessage, onMessage }) {
  // A RETURNED THREAD: set up or closed, and the person has written since (sim item 24). It is on this list only
  // so there is a door to what they said, so it gets no "Close" — that would tell them "closed" over help that
  // is already set up. "Seen" re-writes the SAME status and need with a fresh stamp, which takes the row off until
  // they write again; replying does the same by itself.
  const returned = (r.status || 'open') !== 'open';
  const [busy, setBusy] = React.useState('');
  // Closing somebody's request for help is the one action here that cannot be seen to have worked: the card
  // stays until the relay echoes the change back. Silence therefore reads as success. The console's copy of
  // this card was given the same line on 2026-09-02; this one — the member-app care team — had not been.
  const [failed, setFailed] = React.useState(false);
  const who = r.forSelf ? (careName(r.from, '') || 'a member') : (r.forName || 'someone');
  const when = ({ once: 'Just once', ongoing: 'For a while', unsure: 'Not sure yet' })[r.when] || '';
  const urg = ({ soon: 'This week', month: 'Soon', norush: 'No rush' })[r.urgency] || '';
  return (
    <div style={{ padding: 15, borderRadius: 18, background: 'var(--surface)', border: '1.5px solid color-mix(in oklab, var(--clay) 34%, var(--line))', boxShadow: 'var(--shadow)', marginBottom: 11 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 8 }}>
        <div style={{ width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay)', marginTop: 2 }}><Icon name={CARE_TYPE_ICON[r.type] || 'heart'} size={19} /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, color: 'var(--ink)', lineHeight: 1.25 }}>{careTypeLabel(r)}</div>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink-2)', marginTop: 2 }}>for {who}</div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2 }}>{returned ? (r.status === 'approved' ? 'Wrote again — help is already set up' : 'Wrote again — you had closed this request') : ([when, urg].filter(Boolean).join(' · ') || 'Asked for help')}</div>
        </div>
      </div>
      {r.sealed ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontStyle: 'italic' }}>Details hidden — this device isn’t on the care team’s key list.</div>
        : r.note ? <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5, whiteSpace: 'pre-wrap', padding: '2px 0 4px' }}>{r.note}</div> : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
        {/* NOT FOR A CHILD. "Set up help" publishes a NEED — which the whole congregation reads, signs up to,
            and which carries the person's name. That is the route by which a private disclosure becomes a
            notice-board item, so the control is absent rather than disabled: a greyed button invites a tap and
            reads as a fault. `child` is passed from the caller, and `onApprove` is null there as well, so a
            future edit that forgets one of the two still does not publish a child's words. */}
        {!r.sealed && !child && r.status !== 'approved' ? <button onClick={onApprove} className="care-btn" style={{ width: '100%', padding: '11px', borderRadius: 12, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 800, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><Icon name="check" size={15} color="var(--on-clay)" stroke={2.6} /> Set up help</button> : null}
        <div style={{ display: 'flex', gap: 8 }}>
          {canMessage ? <button onClick={onMessage} style={{ flex: 1, padding: '10px 14px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><Icon name="chat" size={14} color="currentColor" /> Message</button> : null}
          <button onClick={async () => { setBusy('d'); setFailed(false); let ok = null; try { ok = await (returned ? onSeen() : onDecline()); } catch (e) {} setFailed(!ok); setBusy(''); }} disabled={busy === 'd'} style={{ flex: 1, padding: '10px 14px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-3)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', textAlign: 'center' }}>{busy === 'd' ? '…' : (returned ? 'Seen' : 'Close')}</button>
        </div>
      </div>
      {failed ? <div role="alert" style={{ fontSize: 12.5, color: 'var(--clay-deep, #b4462f)', marginTop: 9, lineHeight: 1.45 }}>{returned ? 'That didn’t reach the church — it will stay on your list until it does.' : 'That didn’t reach the church — this request is still open, and the person who asked has not been told anything.'}</div> : null}
    </div>
  );
}

function ApproveNeedSheet({ req, ctx, onClose, onDone }) {
  // Dates are CALENDAR days, so never round-trip them through UTC: `new Date('YYYY-MM-DDT00:00:00')` parses as
  // LOCAL midnight and `.toISOString()` then renders the UTC day — which is the PREVIOUS day everywhere east of
  // Greenwich (BST included). That shipped needs dated yesterday, i.e. already expired and invisible. Build the
  // day list from the date parts in UTC (Date.UTC + toISOString agree), and default from the LOCAL calendar day.
  const _pad = (n) => String(n).padStart(2, '0');
  const localToday = () => { const x = new Date(); return x.getFullYear() + '-' + _pad(x.getMonth() + 1) + '-' + _pad(x.getDate()); };
  const dayRange = (a, b) => { const out = []; try { const [y1, m1, d1] = a.split('-').map(Number); const [y2, m2, d2] = b.split('-').map(Number); let t = Date.UTC(y1, m1 - 1, d1); const end = Date.UTC(y2, m2 - 1, d2); for (let i = 0; i < 90 && t <= end; i++) { out.push(new Date(t).toISOString().slice(0, 10)); t += 86400000; } } catch (e) {} return out; };
  const today = localToday();
  // DO NOT GUESS THE DAY. These started on today, so a request whose own words say "Hospital appointment
  // Thursday" was set up for today, the steward left the box alone, and the volunteer was booked to drive her
  // on the Sunday. She could not correct it afterwards either.
  // Nothing here can know which day she means — the day is in her sentence, in English. So it must not
  // pretend to know. Empty makes the steward look at it, which is the whole of the fix.
  const [start, setStart] = React.useState('');
  const [end, setEnd] = React.useState('');
  const [notes, setNotes] = React.useState(req.note || '');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const submit = async () => {
    if (!start) { setErr('Pick the day this is needed — check what they asked for.'); return; }
    setBusy(true); setErr('');
    const dates = dayRange(start, (!end || end < start) ? start : end);
    let ok = null;
    try { ok = await window.Fellowship.approveCareRequest(req, { dates, notes }); } catch (e2) { setErr((e2 && e2.message) || 'Couldn’t set up the need.'); setBusy(false); return; }
    setBusy(false);
    if (!ok) { setErr('Couldn’t set up the need — try again.'); return; }
    // Two publishes; the second can fail alone. Saying only "Opened as a need" would leave the asker still
    // reading "your care team will be in touch" with no idea it had been set up.
    onDone(ok);
  };
  const fld = { width: '100%', boxSizing: 'border-box', padding: '11px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 14.5, fontFamily: 'var(--font-ui)', outline: 'none' };
  const lbl = { fontSize: 11.5, fontWeight: 800, letterSpacing: '.4px', textTransform: 'uppercase', color: 'var(--ink-3)', margin: '16px 0 8px' };
  return (
    <div onClick={onClose} style={{ position: 'absolute', inset: 0, zIndex: 60, background: 'rgba(34,28,22,.44)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      {/* ⚠ `maxHeight` + `overflowY` ARE LOAD-BEARING, same as AskForHelpForm below. This sheet is hand-rolled
          rather than a <BottomSheet>, so nothing caps it: uncapped on a phone HELD SIDEWAYS (730x360) it
          measured 373px in a 360px space and started at y=-12, with the "Set up help" heading off the top and
          nothing to scroll back up with (scripts/the-hand-rolled-sheets-can-be-answered.test.mjs).
          ⚠ AND THE KEYBOARD CASE IS NOT PROVED BY THAT TEST. This form has date fields and a notes box, so
          the on-screen keyboard WILL be open in normal use, which leaves roughly 400px of height on an
          upright phone — where the sheet measured 398px. A headless browser has no keyboard; that case needs
          the handset. */}
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Set up help" style={{ width: '100%', maxWidth: 460, maxHeight: '88%', overflowY: 'auto', background: 'var(--surface)', borderRadius: '22px 22px 0 0', border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', padding: '22px 20px calc(24px + env(safe-area-inset-bottom))' }}>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 21 }}>Set up help</div>
        {/* SAY WHAT THIS ACTUALLY OPENS. approveCareRequest mints ONE need, from the FIRST kind
            (`type: req.type` — fellowship.src.js). When requests could only name one kind, naming the request
            and naming the need were the same sentence. They stopped being the same the moment a request could
            say "Rides · Errands", and this line was changed to the full list — promising a need for both and
            opening one. The approval also drops the request out of the open queue, so the second kind would
            have vanished silently while the asker's own row read "approved". */}
        <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5, margin: '4px 0 0' }}>Opens a need for <b style={{ color: 'var(--ink)' }}>{CARE_TYPE_LABEL[req.type] || 'help'}</b> the church can sign up for. Pick the dates — you can refine it later in the console.</p>
        {careExtraKinds(req).length ? (
          <p style={{ fontSize: 13, color: 'var(--clay-deep, #b4462f)', lineHeight: 1.5, margin: '8px 0 0', fontWeight: 600 }}>
            They also asked about <b>{careExtraKinds(req).join(' and ')}</b>. That isn’t covered by this need — set it up separately, or message them.
          </p>
        ) : null}
        <div style={{ display: 'flex', gap: 10 }}>
          <div style={{ flex: 1 }}><div style={lbl}>From</div><input type="date" value={start} onChange={e => setStart(e.target.value)} style={fld} /></div>
          <div style={{ flex: 1 }}><div style={lbl}>To</div><input type="date" value={end} min={start} onChange={e => setEnd(e.target.value)} style={fld} /></div>
        </div>
        <div style={lbl}>Notes for the team (optional)</div>
        <textarea value={notes} onChange={e => setNotes(e.target.value)} style={{ ...fld, minHeight: 70, resize: 'vertical', lineHeight: 1.45 }} />
        {err ? <div style={{ fontSize: 13, color: 'var(--clay-deep, #b4462f)', fontWeight: 700, marginTop: 12 }}>{err}</div> : null}
        <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 13, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Cancel</button>
          <button onClick={submit} disabled={busy} style={{ flex: 2, padding: 13, borderRadius: 14, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 800, fontSize: 15, cursor: busy ? 'wait' : 'pointer', fontFamily: 'var(--font-ui)', opacity: busy ? .7 : 1 }}>{busy ? 'Setting up…' : 'Open the need'}</button>
        </div>
      </div>
    </div>
  );
}

// A request's shared care-team↔asker thread. Live (fixes the original "doesn't update till reload"): messages
// come from Fellowship.subscribeCareChat and re-render as they arrive; sending goes through sendCareChat.
function CareChatSheet({ reqId, requesterPub, title, onClose }) {
  const [msgs, setMsgs] = React.useState([]);
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const [menuMsg, setMenuMsg] = React.useState(null);
  const [dotsMsg, setDotsMsg] = React.useState(null);   // the ⋯ (Reply-only) popup, separate from the right-click menu
  // SWIPE TO REPLY — the shared TrinityReplyKit (app/reply-kit.jsx); one row is dragged at a time.
  const swipeSt = React.useRef(null);
  const [swipeAt, setSwipeAt] = React.useState({ id: '', dx: 0 });
  // Keep an open ⋯ menu usable: first reveal it inside the chat's own scroller, then nudge it back inside
  // the viewport in BOTH axes (a wide bubble pushes its far edge past the gutter; a message low in the sheet
  // runs its bottom off-screen). Sibling of app/screens-chat.jsx clampMenuIntoView; inert in the hook-light
  // unit rig (no layout engine — getBoundingClientRect / window absent — so the ref body no-ops there).
  const menuIntoView = React.useCallback((el) => {
    if (!el) return;
    try { if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    try {
      if (typeof window === 'undefined' || typeof el.getBoundingClientRect !== 'function') return;
      el.style.transform = '';
      var docEl = window.document && window.document.documentElement;
      var vw = window.innerWidth || (docEl && docEl.clientWidth) || 0;
      var vh = window.innerHeight || (docEl && docEl.clientHeight) || 0;
      if (!vw || !vh) return;
      var pad = 6, r = el.getBoundingClientRect(), dx = 0, dy = 0;
      if (r.right > vw - pad) dx = (vw - pad) - r.right;
      if (r.left + dx < pad) dx = pad - r.left;
      if (r.bottom > vh - pad) dy = (vh - pad) - r.bottom;
      if (r.top + dy < pad) dy = pad - r.top;
      if (dx || dy) el.style.transform = 'translate(' + Math.round(dx) + 'px, ' + Math.round(dy) + 'px)';
    } catch (e) {}
  }, []);
  const [replyTo, setReplyTo] = React.useState(null);
  const endRef = React.useRef(null);
  const inputRef = React.useRef(null);
  const REACTIONS = ['❤️', '🙏', '👍', '✅'];
  React.useEffect(() => {
    if (!(window.Fellowship && window.Fellowship.subscribeCareChat)) return;
    let unsub = null;
    try { unsub = window.Fellowship.subscribeCareChat(reqId, list => setMsgs(list || [])); } catch (e) {}
    return () => { try { unsub && unsub(); } catch (e) {} };
  }, [reqId]);
  React.useEffect(() => { try { endRef.current && endRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' }); } catch (e) {} }, [msgs.length]);
  const send = async () => {
    const t = text.trim(); if (!t || busy) return;
    const opts = {};
    if (replyTo) opts.replyTo = replyTo.id;
    setText(''); setReplyTo(null); setBusy(true); setErr('');
    let ok = null;
    try { ok = await window.Fellowship.sendCareChat(reqId, requesterPub, t, Object.keys(opts).length ? opts : undefined); } catch (e) {}
    setBusy(false);
    if (!ok) { setText(t); setErr('Couldn\u2019t send \u2014 we couldn\u2019t confirm who this conversation reaches. Check your connection and try again.'); }
  };
  const react = async (msgId, emoji) => {
    setMenuMsg(null);
    try { await window.Fellowship.sendCareChat(reqId, requesterPub, '', { reaction: emoji, replyTo: msgId }); } catch (e) {}
  };
  const startReply = (m) => { setMenuMsg(null); setDotsMsg(null); setReplyTo(m); try { inputRef.current && inputRef.current.focus(); } catch (e) {} };
  const textMsgs = msgs.filter(m => m.text);
  const reactionsByMsg = {};
  msgs.filter(m => m.reaction && m.replyTo).forEach(m => {
    if (!reactionsByMsg[m.replyTo]) reactionsByMsg[m.replyTo] = [];
    reactionsByMsg[m.replyTo].push(m.reaction);
  });
  const canReply = (m) => !!m && !!m.id;
  const swipe = (m) => canReply(m)
    ? TrinityReplyKit.handlers(swipeSt, (v) => setSwipeAt(v ? { id: m.id, dx: v } : (p => p.dx ? { id: '', dx: 0 } : p)), () => startReply(m))
    : {};
  const msgById = {};
  textMsgs.forEach(m => { msgById[m.id] = m; });
  return (
    <div onClick={onClose} style={{ position: 'absolute', inset: 0, zIndex: 65, background: 'rgba(34,28,22,.5)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => { e.stopPropagation(); setMenuMsg(null); }} role="dialog" aria-modal="true" aria-label="Care conversation" style={{ width: '100%', maxWidth: 500, height: '82%', display: 'flex', flexDirection: 'column', background: 'var(--surface)', borderRadius: '22px 22px 0 0', border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '15px 18px', borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
          <Icon name="heart" size={19} color="var(--clay)" />
          <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 17, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title || 'Care conversation'}</div><div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Private — only the people helping you</div></div>
          <button onClick={onClose} aria-label="Close" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', padding: 4, display: 'flex' }}><Icon name="x" size={20} color="currentColor" /></button>
        </div>
        <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {textMsgs.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink-3)', textAlign: 'center', margin: 'auto', maxWidth: 250, lineHeight: 1.5 }}>No messages yet. Anything here stays between you and the people helping you.</div> : null}
          {textMsgs.map(m => {
            const ts = m.at ? (() => { try { return new Date(m.at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { return ''; } })() : '';
            const copy = () => { try { navigator.clipboard.writeText(m.text); } catch {} };
            const rxns = reactionsByMsg[m.id];
            const quoted = m.replyTo && msgById[m.replyTo];
            return (
            <div key={m.id} {...swipe(m)} style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', maxWidth: '82%', position: 'relative', ...TrinityReplyKit.style(swipeAt.id === m.id ? swipeAt.dx : 0) }}>
              {swipeAt.id === m.id ? TrinityReplyKit.cue(swipeAt.dx) : null}
              {!m.mine ? <div style={{ fontSize: 11, color: 'var(--ink-3)', margin: '0 0 2px 11px' }}>{careName(m.from, '')}</div> : null}
              {quoted ? TrinityReplyKit.quote({ variant: 'line', size: 11.5, maxWidth: '100%', text: quoted.text ? quoted.text.slice(0, 80) : '' }) : (m.replyTo ? TrinityReplyKit.quote({ variant: 'line', size: 11.5, missing: true }) : null)}
              <div onContextMenu={e => { e.preventDefault(); setMenuMsg(menuMsg === m.id ? null : m.id); }} onClick={e => { if (menuMsg && menuMsg !== m.id) { setMenuMsg(null); e.stopPropagation(); } }} style={{ padding: '9px 13px', borderRadius: 15, background: m.mine ? 'var(--clay)' : 'var(--surface-2)', color: m.mine ? '#fff' : 'var(--ink)', fontSize: 14.5, lineHeight: 1.4, whiteSpace: 'pre-wrap', wordBreak: 'break-word', userSelect: 'text', WebkitUserSelect: 'text' }}>{TrinityLinkify.render(m.text)}</div>
              {canReply(m) ? (
                <button onClick={() => setDotsMsg(dotsMsg === m.id ? null : m.id)} title="Message actions" aria-label="Message actions" aria-haspopup="menu" aria-expanded={dotsMsg === m.id}
                  {...TrinityReplyKit.dotsProps(true, 30, { position: 'absolute', top: -6, [m.mine ? 'left' : 'right']: -36, border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 999, width: 30, height: 30, cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center' })}><Icon name="dots" size={14} /></button>
              ) : null}
              {/* REPLY ONLY. The ⋯ offers Reply and nothing else on purpose: reactions and Copy stay on the right-click menu as before.
                  It DROPS FROM THE ⋯ BUTTON (top: 26, just under the 30px button at top:-6), its near edge pinned to the dots'
                  side (the bubble's INNER edge: left:'100%' for the other person, right:'100%' for mine) and grows inward. It
                  used to open at `top: 100%` (the bubble's BOTTOM): on a tall message that is far below the dots, detached from
                  its own message — the defect fixed in the member app (app/screens-chat.jsx). menuIntoView scrolls it into the
                  sheet and clamps it back into the viewport in both axes. */}
              {dotsMsg === m.id ? (
                <div data-reply-menu="down" ref={menuIntoView} onClick={e => e.stopPropagation()} style={{ position: 'absolute', top: 26, [m.mine ? 'right' : 'left']: '100%', zIndex: 10, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, boxShadow: 'var(--shadow-lg)', padding: 5, minWidth: 130 }}>
                  <button onClick={() => startReply(m)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', border: 'none', background: 'none', cursor: 'pointer', padding: '8px 10px', borderRadius: 8, fontSize: 13, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="reply" size={14} color="var(--ink-2)" /> Reply</button>
                </div>
              ) : null}
              {rxns ? <div style={{ display: 'flex', gap: 2, flexWrap: 'wrap', margin: '2px 6px 0', justifyContent: m.mine ? 'flex-end' : 'flex-start' }}>{rxns.map((r, i) => <span key={i} style={{ fontSize: 14, lineHeight: 1 }}>{r}</span>)}</div> : null}
              {menuMsg === m.id ? <div onClick={e => e.stopPropagation()} style={{ position: 'absolute', bottom: '100%', [m.mine ? 'right' : 'left']: 0, marginBottom: 4, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: 6, display: 'flex', flexDirection: 'column', gap: 2, zIndex: 10, minWidth: 140 }}>
                <div style={{ display: 'flex', gap: 4, padding: '4px 6px' }}>{REACTIONS.map(emoji => <button key={emoji} onClick={() => react(m.id, emoji)} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 20, padding: '2px 4px', borderRadius: 8 }}>{emoji}</button>)}</div>
                <button onClick={() => startReply(m)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '8px 10px', border: 'none', background: 'none', cursor: 'pointer', borderRadius: 8, fontSize: 13, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="reply" size={14} color="var(--ink-2)" /> Reply</button>
                <button onClick={() => { copy(); setMenuMsg(null); }} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '8px 10px', border: 'none', background: 'none', cursor: 'pointer', borderRadius: 8, fontSize: 13, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="copy" size={14} color="var(--ink-2)" /> Copy</button>
              </div> : null}
              {ts ? <div style={{ fontSize: 10, color: 'var(--ink-3)', textAlign: m.mine ? 'right' : 'left', margin: '2px 11px 0', opacity: .7 }}>{ts}</div> : null}
            </div>
            );
          })}
          <div ref={endRef} />
        </div>
        {err ? <div role="alert" style={{ fontSize: 12.5, lineHeight: 1.45, color: 'var(--ink)', background: 'color-mix(in oklab, var(--clay) 10%, var(--surface))', borderTop: '1px solid color-mix(in oklab, var(--clay) 26%, var(--line))', padding: '10px 14px', flexShrink: 0 }}>{err}</div> : null}
        {replyTo ? TrinityReplyKit.bar({ variant: 'dm', who: replyTo.mine ? 'yourself' : careName(replyTo.from, '') || 'them', text: replyTo.text ? replyTo.text.slice(0, 60) : '', onCancel: () => setReplyTo(null) }) : null}
        <div style={{ display: 'flex', gap: 8, padding: '12px 14px calc(12px + env(safe-area-inset-bottom))', borderTop: replyTo ? 'none' : '1px solid var(--line)', flexShrink: 0 }}>
          <input ref={inputRef} value={text} maxLength={4000} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} placeholder="Write a message…" style={{ flex: 1, minWidth: 0, padding: '11px 14px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 14.5, fontFamily: 'var(--font-ui)', outline: 'none' }} />
          <button onClick={send} disabled={busy || !text.trim()} aria-label="Send" style={{ flexShrink: 0, width: 44, height: 44, borderRadius: 999, border: 'none', background: text.trim() ? 'var(--clay)' : 'var(--surface-2)', color: text.trim() ? '#fff' : 'var(--ink-3)', cursor: text.trim() ? 'pointer' : 'default', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="send" size={18} color="currentColor" /></button>
        </div>
      </div>
    </div>
  );
}

function CareRequests({ ctx }) {
  const care = ctx.care || {};
  const myPub = (care.myPub || '').toLowerCase();
  const s = care.settings || {};
  const isCareAdmin = (() => { const roster = (ctx.churchRosters || []).find(r => r.team === s.adminGroupId); return !!(roster && (roster.people || []).some(p => (p.pub || '').toLowerCase() === myPub)); })();
  // A CLEARED ADULT MUST HAVE SOMEWHERE TO SEE THIS. The console had a children's queue and this screen — the
  // OTHER copy of the same triage, the one on a phone — did not; and this screen only ever opened for a care
  // admin. After the relay was corrected so that clearance GRANTS access, a cleared youth worker who is not on
  // the care rota began receiving children's requests with no screen anywhere that would show them one. That
  // is the same "sent and nobody comes" failure, moved up a layer.
  const isCleared = !!(ctx.safeguard && ctx.safeguard.cleared);
  const [reqs, setReqs] = React.useState([]);
  const [approving, setApproving] = React.useState(null);
  const [chatting, setChatting] = React.useState(null);
  React.useEffect(() => {
    if (!(isCareAdmin || isCleared) || !(window.Fellowship && window.Fellowship.subscribeCareRequests)) return;
    let unsub = null;
    // NOT MY OWN REQUEST. This is the queue of requests I am handling FOR OTHER PEOPLE; the one I made for
    // myself already has its own row, from AskForHelp, a few lines down the same screen. Leaving it here put
    // it through fromChild() below, which answers "yes" for anyone who is not a care admin — so a cleared
    // youth worker who asked for help himself found his own ordinary request filed under "FROM A YOUNG
    // PERSON · CONFIDENTIAL", with the safeguarding explainer above it. Measured on the OPPO, 2026-08-27.
    // Worse than the label: row() passes onApprove = null for anything marked as a child, so it could not be
    // actioned from that screen at all.
    // …but only the one I raised FOR MYSELF. A care admin often files a request on behalf of somebody
    // housebound who is not on the app: that request is authored by the admin, so excluding everything they
    // wrote hid it from the only screen where it can be approved into a need. In a church with a single admin
    // nobody could action it at all. Audit, 2026-08-28. `forSelf` is false only when they picked "Someone
    // else" on the form, and they can always open their own request, so the flag is readable here.
    // A REQUEST STAYS ON THIS LIST WHILE ITS THREAD HAS A MESSAGE NOBODY HAS ANSWERED (sim item 24 — the console's half is
    // 2249380). It used to leave the moment "Set up help" or Close wrote its status, and took its only Message button
    // with it, so a person who went on writing after that was heard by nobody. `newMessage` is decided by the engine
    // (careThreadAttention): set up or closed, the ASKER has written since, and no team reply follows.
    // …but never one I wrote myself: I am not waiting on my own message. A care admin who filed a request for somebody
    // housebound IS its author, so her own follow-ups would otherwise put it back on her own list for ever. Another
    // member of the team still sees it return, because for them the author is somebody else.
    try { unsub = window.Fellowship.subscribeCareRequests(list => setReqs((list || []).filter(r => {
      const mine = String(r.from || '').toLowerCase() === myPub;
      return r.status === 'open' ? !(mine && r.forSelf !== false) : !!(r.newMessage && !mine);
    })), ctx.church && ctx.church.npub); } catch (e) {}
    return () => { try { unsub && unsub(); } catch (e) {} };
    // …and on ctx.connTick. Without it a socket that dropped and returned left this list frozen: the console's
    // twin showed a care request as still needing "Set up help" while the need made from it already existed
    // (measured 2026-09-04), and a care admin reading that sets the same help up twice. screens-chat.jsx
    // carries the same dep for the same reason.
  }, [isCareAdmin, isCleared, myPub, ctx.church && ctx.church.npub, ctx.connTick]);
  // THE CHAT SHEET OUTLIVES THE LIST. A reply makes the request's newest message the team's, which takes a RETURNED
  // row off the list — and with it, when it was the last row, this whole component, and so the conversation the
  // care admin was in the middle of typing (the console's StewCareRequests had the same hole and was fixed first).
  // Hold the component open while a conversation is.
  if (!(isCareAdmin || isCleared) || (!reqs.length && !chatting)) return null;
  // WHICH OF THESE CAME FROM A YOUNG PERSON. A care admin is served the church's list of children and can
  // simply look. A cleared adult who is NOT a care admin is not served that list — and does not need it: the
  // relay serves them a child's request and nothing else, so everything they are holding is one. Reading the
  // absence of the list as "no children here" is what would put a child's disclosure in the ordinary queue,
  // beside the button that publishes it to the whole congregation.
  const _kids = new Set(((ctx.safeguard && ctx.safeguard.minors) || []).map(x => String(x || '').toLowerCase()));
  // Anyone who is not a care admin is served ONLY children's requests by the relay (their clearance is what
  // grants it), so "assume confidential" is the right default for what remains here — but it is a default, not
  // knowledge. My own request is excluded upstream, which is the case it used to get wrong.
  // MY OWN REQUEST IS NEVER FROM A CHILD — I know who I am, whatever list I am or am not served.
  // 78531b1 excluded all of my own requests from this queue; 744e459 rightly narrowed that, because a care
  // admin filing on behalf of somebody housebound must still see it to approve it. But the narrowing only
  // kept back requests I raised FOR MYSELF, and `fromChild` answers "yes" unconditionally for anyone who is
  // not a care admin. So a cleared youth worker asking for help for a neighbour found their own request
  // under "FROM A YOUNG PERSON · CONFIDENTIAL" with the safeguarding explainer — and row() passes
  // onApprove = null for anything marked as a child, so it could not be actioned from the only screen that
  // shows it. Audit, 2026-08-29.
  // FAIL CLOSED WHILE WE DO NOT YET KNOW WHO THE CHILDREN ARE. Audit 2026-09-04.
  //
  // This asked `_kids` a question it could not yet answer. The lists arrive over a subscription, so for the
  // first moments of every launch `_kids` is EMPTY — and an empty set answers "no, not a child" exactly as
  // confidently as a loaded one does. A request arriving in that window was filed with the adults, under
  // "Set up help", and that button publishes a NEED the whole congregation reads and signs up to. That is a
  // young person's private disclosure turned into a notice-board item with their name on it, and nothing on
  // the screen looked wrong.
  //
  // The console's copy of this triage was fixed on 2026-09-03 and this one — the same job, done by a care
  // admin on their PHONE — was left. `minorsKnown` and not "is the list non-empty": a church that has never
  // marked a child never publishes the document, so gating on the list itself would hold every request in the
  // confidential queue for ever in exactly those churches, which is the care module silently switched off.
  // See subscribeChurchSafeguard.
  const _minorsKnown = !!(ctx.safeguard && ctx.safeguard.minorsKnown);
  const fromChild = (r) => {
    if (String(r.from || '').toLowerCase() === myPub) return false;
    if (!isCareAdmin) return true;
    return _minorsKnown ? _kids.has(String(r.from || '').toLowerCase()) : true;
  };
  const childReqs = reqs.filter(fromChild), adultReqs = reqs.filter(r => !fromChild(r));
  const row = (r, child) => <CareRequestCard key={r.id} r={r} ctx={ctx} child={child} onApprove={child ? null : () => setApproving(r)} onDecline={() => window.Fellowship.declineCareRequest(r)} onSeen={() => window.Fellowship.setCareRequestStatus(r.id, r.from, { status: r.status, needId: r.needId })} canMessage={!!(!ctx.canDMPeer || ctx.canDMPeer(r.from))} onMessage={() => setChatting({ reqId: r.id, requesterPub: r.from, title: 'Help · ' + (r.forSelf ? (careName(r.from, '') || 'a member') : (r.forName || 'someone')) })} />;
  return (
    <div style={{ marginBottom: 18 }}>
      {childReqs.length ? (
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay-deep, #b4462f)', margin: '2px 0 8px', display: 'flex', alignItems: 'center', gap: 7 }}><Icon name="shield" size={15} color="var(--clay)" /> {_minorsKnown ? 'FROM A YOUNG PERSON · ' + childReqs.length + ' · CONFIDENTIAL' : 'CHECKING WHO THESE ARE FROM · ' + childReqs.length + ' · HELD CONFIDENTIAL'}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5, margin: '0 0 10px', padding: '9px 12px', borderRadius: 13, background: 'color-mix(in oklab, var(--clay) 7%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 22%, var(--line))' }}>
            {_minorsKnown
              ? 'You are seeing this because your church has cleared you to work with young people. Reply privately below. There is no “set up help” here on purpose — that publishes a need the whole church reads and signs up to. Follow your church’s safeguarding policy.'
              : 'Still checking which of these came from a young person, so all of them are being held here for now. Reply privately below. “Set up help” is not offered until we know — it publishes a need the whole church reads.'}
          </div>
          {childReqs.map(r => row(r, true))}
        </div>
      ) : null}
      {adultReqs.length ? (
        <React.Fragment>
      <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.5px', color: 'var(--clay-deep, #b4462f)', margin: '2px 0 10px', display: 'flex', alignItems: 'center', gap: 7 }}><Icon name="heart" size={15} color="var(--clay)" /> REQUESTS FOR HELP · {adultReqs.length}</div>
      {adultReqs.map(r => row(r, false))}
        </React.Fragment>
      ) : null}
      {approving ? <ApproveNeedSheet req={approving} ctx={ctx} onClose={() => setApproving(null)} onDone={(res) => { setApproving(null); ctx.toast && (res && res.stillOpen
        ? ctx.toast('Opened as a need — but we couldn’t close the request, so it still shows as open. Close it once you’re back online.', { error: true })
        : ctx.toast('Opened as a need')); }} /> : null}
      {chatting ? <CareChatSheet reqId={chatting.reqId} requesterPub={chatting.requesterPub} title={chatting.title} onClose={() => setChatting(null)} /> : null}
    </div>
  );
}

// ── ONE ASK IS ONE ASK, EVEN WHEN THE SEND HAS TO BE REPEATED ────────────────────────────────────────────
//
// A family tapped Send, the relay TOOK the request but did not acknowledge it in time, the sheet said
// "Couldn't send — check your connection and try again", and they tapped Send again. That minted a SECOND
// request, because publishCareRequest used to choose the id's random tail on every call. The care team saw
// two families' worth of need where there was one and organised two meal trains. Measured against a live
// gateway, 2026-09-16.
//
// So the tail is chosen HERE, once, when the sheet OPENS — a care request is an addressable document, and
// two writes at one id leave one document, so a retry REPLACES rather than adds. It is handed to the engine
// as `draftId`; the engine still builds the id (`<asker>-<tail>`) and still refuses anything that is not
// plain hex of the right length, so the relay's ownership rule is untouched.
//
// WHY IT IS WRITTEN DOWN AND NOT JUST HELD IN STATE: a low-memory Android will kill this app while the
// member is staring at a failed send, and a nonce that died with the process would duplicate on the retry
// after the restart — the exact case the fix exists for.
//
// WHY IT IS THROWN AWAY ON CLOSE: closing and reopening the sheet is a person deciding to ask again, and a
// family that genuinely needs to ask twice must be able to — even in identical words. So a deliberate close
// (Cancel, or tapping the backdrop) drops it, and so does a confirmed send. Being killed does neither,
// which is exactly the distinction wanted.
//
// ⚠ RANDOM, NEVER DERIVED FROM WHAT THEY WROTE. The d-tag is in the CLEAR on the relay even though the body
// is sealed, so an id hashed from a short note plus a known member key is guessable — it would let a relay
// operator confirm what somebody asked for help about.
const CARE_DRAFT_KEY = 'trinityone.carereq.draft';
// Per church: the same member may belong to two, and an addressable id belongs to (author, kind, d-tag)
// with no church in it — so one nonce carried across a church switch would overwrite the other church's
// request. The suffix is never read back for anything but this.
const _careDraftKey = () => CARE_DRAFT_KEY + '.' + ((window.Fellowship && window.Fellowship.churchPub) || '');
// ⚠ AND IT EXPIRES. An independent review measured the hole this closes: the tail was dropped only by Cancel,
// by the backdrop, or by a confirmed send — and Android's BACK button closes the Serving page UNDERNEATH this
// sheet, so the sheet's own close never runs and the tail survived for ever. Weeks later the member's next,
// unrelated ask would land at the SAME address and quietly REPLACE a request the care team may already have
// acted on, with neither side told. The unmount cleanup below is the real fix; this age limit is the
// belt-and-braces for every other way out nobody has thought of yet — a church switch with the sheet open,
// the care feature being turned off, a restore. A retry a member makes in the moment is seconds later, never
// hours, so nothing legitimate is lost by forgetting a stale one.
// THIRTY MINUTES, NOT SIX HOURS. Once the unmount cleanup is in, this limit only ever applies to ONE route:
// the app being KILLED, which is the only way out that runs no cleanup. A genuine retry after a kill is
// minutes — a member staring at a failed send reopens the app and tries again. Every extra hour here is an
// hour in which a killed-then-reopened phone could attach an UNRELATED ask to the old request. Six hours was
// the first number written and a re-audit was right that it was twelve times longer than anything legitimate
// needs.
const CARE_DRAFT_MAX_AGE_MS = 30 * 60 * 1000;
function _careDraftId() {
  let k = '', raw = '';
  try { raw = localStorage.getItem(_careDraftKey()) || ''; } catch (e) {}
  const dot = raw.lastIndexOf('.');
  if (dot > 0) {
    const at = Number(raw.slice(dot + 1));
    // A clock that has stepped BACKWARDS must not make a stale tail look fresh, so an age that is not a
    // sane positive number is treated as expired rather than trusted.
    if (Number.isFinite(at) && Date.now() - at >= 0 && Date.now() - at < CARE_DRAFT_MAX_AGE_MS) k = raw.slice(0, dot);
  }
  if (/^[0-9a-f]{16}$/.test(k)) return k;
  const b = new Uint8Array(8);
  try { crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < 8; i++) b[i] = Math.floor(Math.random() * 256); }
  k = Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem(_careDraftKey(), k + '.' + Date.now()); } catch (e) {}
  return k;
}
function _clearCareDraft() { try { localStorage.removeItem(_careDraftKey()); } catch (e) {} }

// WHAT WE MAY HONESTLY TELL SOMEONE WHO HAS JUST ASKED FOR HELP.
// publishCareRequest seals a copy of the request to each recipient it can name, and it names them at send
// time from the church's published care-team roster. When that roster cannot be established — a relay still
// connecting, or one that has not answered the auth challenge, both of which answer EMPTY rather than
// failing — the only key holders are the church leader and the asker. "Sent to your care team" is then a
// false sentence about the one message where being wrong matters most: the person believes several people
// know, and nobody comes. Simulation 2026-08-19, R3-7.
// WHY A CHILD'S REQUEST WAS NOT SENT, in words a worried young person can act on. Never "error", never a
// code, and never anything that reads as their fault. Each one ends with something they can actually do.
const CARE_SEND_REFUSAL = {
  'no-one-cleared': 'Your church hasn’t set up who can help young people yet. Please speak to a leader in person — they can sort this out for you.',
  'unknown-audience': 'We couldn’t check who can help you right now. Try again in a moment, or speak to a leader in person.',
  'unknown-clearance': 'We couldn’t check your account with your church yet. Try again in a moment, or speak to a leader in person.',
  // The relay refuses a request from a build that predates self-naming request ids. Without this the member is
  // told to check their connection, which sends them looking in the wrong place on the one screen where that
  // matters most. This build cannot itself produce that refusal — it always mints a naming id — so it is
  // insurance for the NEXT time the relay has to refuse an old app, not for this change.
  'stale-app': 'Please update the app to ask for help — this version can’t send a request. If you can’t update right now, speak to a leader in person.',
  // NOT SENT, and not the member's connection. Under the closed relay network nothing is published to an
  // address that has not shown it is one of this church's relays, so the request can fail with a perfectly
  // good signal — and "check your connection" would send someone asking for help to stare at their wifi.
  // Say plainly that it did not go, and point them at a person, because that is the route that still works.
  'no-network-relay': 'Your request was NOT sent — we couldn’t reach a relay your church runs. Please speak to a leader in person, and try again later.',
  // ── the three honest outcomes of a publish (_pubReason in src/fellowship.src.js) ────────────────────────
  // NOT a verdict, and the reason this whole change exists. Nobody answered in time; the request is signed,
  // on the wire, and often already stored. "Couldn't send — check your connection" was a false sentence over
  // a perfectly good connection, and it made Send the obvious next tap — which is how one family's ask
  // became two requests and two meal trains. Say what we actually know, and ask them not to re-send yet.
  'unconfirmed': 'We couldn’t confirm that reached your church — it may well have. Don’t send it again yet; check your requests in a moment, or speak to a leader.',
  // SETTLED: nothing left this phone at all.
  'not-sent': 'Your request was NOT sent — it never left this phone. Please speak to a leader in person, and try again when you have a signal.',
  // NO SIGNAL (G2, owner 2026-10-27): every relay was unreachable. NOT queued — offline the care team cannot be
  // established, so a queued copy would be sealed to the wrong people. Said plainly; the sheet stays open with
  // the words in it.
  'no-signal': 'Not sent — no signal. Try again.',
  // SETTLED: a relay read it and said no. Retrying the same words will get the same answer, so point at a person.
  'refused': 'Your church’s relay would not accept this request, so it was NOT sent. Please speak to a leader in person — they can sort this out.',
};
// TRUE ONLY OF THE ONE ANSWER THAT IS NOT A VERDICT. Used to decide whether the sheet may fall back to a
// second, different publish, and whether Send is still the obvious next tap.
const careSendUnconfirmed = (res) => !!(res && res.error === 'unconfirmed');
function careSentWording(res) {
  // A YOUNG PERSON DID NOT WRITE TO THE CARE TEAM. Their request goes to the adults their church has cleared,
  // and telling them otherwise names a group of people they did not choose to tell — unsettling in itself, and
  // untrue. Kept deliberately vague about WHO: a child does not need a roster, they need to know it arrived.
  // An OPENED need is not a message to anybody — it is a public thing people sign up to, and how public
  // depends on the church's own visibility setting. Checked first: a need result carries no teamCount, so the
  // "no care team is set up yet" line below would otherwise claim it went to a church leader.
  if (res && res.need) return res.teamOnly ? 'Opened \u2014 your care team is shown it and can sign up' : 'Opened \u2014 your church can see it and sign up to help';
  if (res && res.toChildAudience) return 'Sent \u2014 someone at your church who can help will see this';
  if (res && res.narrowed) return 'Sent to your church leader \u2014 we couldn\u2019t reach the care team list';
  if (res && !res.teamCount) return 'Sent to your church leader \u2014 no care team is set up yet';
  return 'Sent to your care team';
}
function AskForHelpForm({ ctx, onClose, onSent }) {
  // WHO THIS ACTUALLY REACHES DEPENDS ON WHO IS ASKING, so the sheet must not promise otherwise. A young
  // person's request does not go to the care rota — it goes to the adults their church has cleared to work
  // with young people. Found on a real phone, 2026-08-27: the CARD above this sheet had been made
  // child-aware and the sheet had not, so one screen said "Tell someone at your church" and the sheet
  // directly beneath it said "This goes privately to your care team". Both were mine; I changed one.
  const _isMinor = !!(ctx.safeguard && ctx.safeguard.isMinor);
  // WHEN THE CHURCH HAS SAID MEMBERS MAY OPEN NEEDS, this sheet opens one instead of asking for one. Same
  // button in the same place: a second control to go hunting for is exactly how the care page got lost before.
  // A child never opens a need — the relay says so too — so they keep the private request they always had.
  const _care = ctx.care || {};
  // The church's setting is NECESSARY and never SUFFICIENT. `isMinor` has no cache, defaults to false, and
  // waits on a 1.2s timer plus a relay round-trip, while `openedBy` beside it is restored from localStorage
  // instantly — so restating the rule as `!_isMinor && openedBy === 'member'` showed a CHILD the public-need
  // wording for the first seconds of every cold start. Ask the engine, which distinguishes "not a child" from
  // "we have not heard yet", and start from the private wording until it answers. Never over-promise, then
  // settle; the reverse is the harm.
  const _churchAllowsNeeds = !_isMinor && ((_care.settings && _care.settings.openedBy) === 'member');
  const [_engineAllows, setEngineAllows] = React.useState(false);
  React.useEffect(() => {
    if (!_churchAllowsNeeds) { setEngineAllows(false); return; }
    let live = true;
    Promise.resolve(window.Fellowship && window.Fellowship.canOpenCareNeed ? window.Fellowship.canOpenCareNeed() : false)
      .then(ok => { if (live) setEngineAllows(!!ok); })
      .catch(() => { if (live) setEngineAllows(false); });
    return () => { live = false; };
  }, [_churchAllowsNeeds]);
  const _opensNeed = _churchAllowsNeeds && _engineAllows;
  const _teamOnly = (_care.settings && _care.settings.visibility) === 'team';
  const [dates, setDates] = React.useState([]);
  const [pick, setPick] = React.useState('');
  const addDate = () => { if (pick && !dates.includes(pick)) setDates(d => [...d, pick].sort()); setPick(''); };
  const [more, setMore] = React.useState(false);
  const [meals, setMeals] = React.useState(['dinner']);
  const [diet, setDiet] = React.useState([]);
  const toggleMeal = (m) => setMeals(ms => ms.includes(m) ? (ms.length > 1 ? ms.filter(x => x !== m) : ms) : [...ms, m]);
  const [forSelf, setForSelf] = React.useState(true);
  const [forName, setForName] = React.useState('');
  const [types, setTypes] = React.useState([]);
  const [when, setWhen] = React.useState('');
  const [urgency, setUrgency] = React.useState('');
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  // ⚠ LAZY useState, NOT an effect: the tail has to exist before the first Send, and an effect runs after
  // the draw. One mint per mount, kept for every retry inside this open sheet — see _careDraftId above.
  const [_draftId] = React.useState(_careDraftId);
  // A DELIBERATE CLOSE ENDS THIS ASK. Cancel and the backdrop both come through here so that reopening the
  // sheet is a genuinely new request; only being killed by the system keeps the tail alive.
  const _cancel = () => { _clearCareDraft(); onClose(); };
  // …AND BACK COUNTS AS ONE. Cancel and the backdrop call _cancel; Android's back button does not — it closes
  // the Serving page this sheet lives inside (window.trinityGoBack in app/app.jsx has no entry for this
  // sheet), so onClose never fires and the tail used to survive. Unmounting IS the deliberate close, and it
  // cannot fire when the system kills the app, so the one property worth keeping — a retry after a kill still
  // replaces rather than duplicates — is untouched. A confirmed send clears the tail before this runs.
  React.useEffect(() => () => { _clearCareDraft(); }, []);
  // "We couldn't confirm it" is not "it failed". Once we are in that state Send stops being the obvious next
  // tap — the primary action becomes closing the sheet, and re-sending stays reachable but quiet.
  const [held, setHeld] = React.useState(false);
  const TYPES = Object.keys(CARE_TYPE_LABEL);
  const chip = (active) => ({ padding: '8px 13px', borderRadius: 999, border: '1px solid ' + (active ? 'var(--clay)' : 'var(--line)'), background: active ? 'color-mix(in oklab, var(--clay) 12%, var(--surface))' : 'var(--surface)', color: active ? 'var(--clay-deep, #b4462f)' : 'var(--ink-2)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'inline-flex', alignItems: 'center', gap: 6 });
  const lbl = { fontSize: 11.5, fontWeight: 800, letterSpacing: '.4px', textTransform: 'uppercase', color: 'var(--ink-3)', margin: '18px 0 9px' };
  const submit = async () => {
    if (!types.length) { setErr('Pick what would help.'); return; }
    if (_opensNeed && !dates.length) { setErr('Pick at least one day people can help on.'); return; }
    setBusy(true); setErr('');
    let ok = null;
    try {
      // A NEED IS PUBLIC AND A REQUEST IS NOT. publishCareNeed refuses for a child, and refuses when this
      // church uses safeguarding and has not yet told this phone which this member is. Either way we fall
      // back to the private request — the behaviour that already existed — rather than pressing on or
      // stopping the member from asking at all.
      if (_opensNeed) {
        const r = await window.Fellowship.publishCareNeed({ types, forSelf, forName: forSelf ? '' : forName, note, dates, meals, dietary: diet });
        if (r && !r.error) ok = { ...r, teamOnly: _teamOnly };
        // ⚠ A FALLBACK IS A SECOND PUBLISH, AND A NEED IS PUBLIC. publishCareNeed returned a bare `null` for
        // every failure, including "nobody acknowledged it in time" — and the line below reads falsy as
        // "that did not happen, send the private one instead". Measured 2026-09-16: ONE tap left a PUBLIC
        // need on the relay AND a private care request AND a success toast. The family asked once,
        // privately, and got a public notice as well. That is a privacy failure, not untidiness.
        //
        // So the fallback is allowed only where the need SETTLED as not-happened — every policy refusal
        // ('minor-cannot-open', 'unknown-clearance', 'no-care-key', 'no-dates'), plus 'refused' (a relay
        // read it and said no) and 'not-sent' (nothing left the phone). Never on 'unconfirmed'.
        if (careSendUnconfirmed(r)) {
          setBusy(false); setHeld(true);
          setErr(CARE_SEND_REFUSAL[r.error]);
          return;
        }
      }
      if (!ok) ok = await window.Fellowship.publishCareRequest({ types, forSelf, forName: forSelf ? '' : forName, when, urgency, note, draftId: _draftId });
    } catch (e) {}
    setBusy(false);
    // A REFUSAL IS AN OBJECT TOO. publishCareRequest answers with a reason when it will not send a child's
    // request — it could not tell whether the sender is a child, could not establish who may receive it, or
    // the church has cleared nobody. `if (ok)` read every one of those as success and thanked them for it.
    // …and since 2026-09-16 it also answers with the publish outcome itself ('unconfirmed' | 'not-sent' |
    // 'refused') instead of a bare null, so the sentence below is no longer said over a good connection.
    if (ok && ok.error) { setHeld(careSendUnconfirmed(ok)); setErr(CARE_SEND_REFUSAL[ok.error] || 'Couldn’t send — please try again.'); return; }
    // CONFIRMED. The draft tail has done its job; the next time this sheet opens it is a new ask.
    if (ok) { _clearCareDraft(); onSent(ok); } else setErr('Couldn’t send — check your connection and try again.');
  };
  return (
    <div onClick={_cancel} style={{ position: 'absolute', inset: 0, zIndex: 60, background: 'rgba(34,28,22,.44)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Ask for help" style={{ width: '100%', maxWidth: 460, maxHeight: '88%', overflowY: 'auto', background: 'var(--surface)', borderRadius: '22px 22px 0 0', border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', padding: '22px 20px calc(24px + env(safe-area-inset-bottom))' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
          <Icon name="heart" size={20} color="var(--clay)" />
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 21 }}>Ask for help</div>
        </div>
        <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5, margin: '0 0 4px' }}>{_isMinor
          ? 'This goes privately to the people at your church who can help young people — no one else sees it. Tell them what would help.'
          : _opensNeed
            ? (_teamOnly
              ? 'Your church lets anyone open a need. Your care team is shown this and can sign up to help — but it is not sealed to them, and anyone at your church could read it. Say only what you are happy for the church to read.'
              : 'Your church lets anyone open a need. Everyone at your church will see this and can sign up to help — so say only what you are happy for the church to read.')
            : 'This goes privately to your care team — no one else sees it. Tell them what would help.'}</p>

        <div style={lbl}>Who's this for?</div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setForSelf(true)} style={chip(forSelf)}>Me</button>
          <button onClick={() => setForSelf(false)} style={chip(!forSelf)}>Someone else</button>
        </div>
        {!forSelf ? <input value={forName} onChange={e => setForName(e.target.value)} placeholder="Their name (optional)" style={{ width: '100%', boxSizing: 'border-box', marginTop: 10, padding: '11px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 14.5, fontFamily: 'var(--font-ui)', outline: 'none' }} /> : null}

        <div style={lbl}>What would help? <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600, color: 'var(--ink-3)' }}>Pick as many as you need</span></div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {TYPES.map(t => {
            const on = types.indexOf(t) >= 0;
            return <button key={t} role="checkbox" aria-checked={on} onClick={() => setTypes(on ? types.filter(x => x !== t) : [...types, t])} style={chip(on)}><Icon name={on ? 'check' : CARE_TYPE_ICON[t]} size={14} color="currentColor" /> {CARE_TYPE_LABEL[t]}</button>;
          })}
        </div>

        {_opensNeed ? (
          <React.Fragment>
            <div style={lbl}>Which days? <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 600, color: 'var(--ink-3)' }}>People sign up per day</span></div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input type="date" value={pick} min={todayISO()} onChange={e => setPick(e.target.value)} aria-label="Pick a day people can help on" style={{ flex: 1, boxSizing: 'border-box', padding: '11px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 14.5, fontFamily: 'var(--font-ui)', outline: 'none' }} />
              <button onClick={addDate} disabled={!pick} style={{ ...chip(false), opacity: pick ? 1 : .5, cursor: pick ? 'pointer' : 'default' }}>Add day</button>
            </div>
            {dates.length ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                {dates.map(d => <button key={d} onClick={() => setDates(ds => ds.filter(x => x !== d))} aria-label={'Remove ' + d} style={chip(true)}>{d} <Icon name="x" size={12} color="currentColor" /></button>)}
              </div>
            ) : null}

            {/* EXPANDABLE, not a second screen. Everything below is optional detail the care team can fill in
                afterwards; the need is already usable without it. Dietary sits here rather than in the short
                form only because it is meals-only — it is the one field where an omission actually matters. */}
            <button onClick={() => setMore(v => !v)} aria-expanded={more} style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 7, border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 13, color: 'var(--clay)' }}>
              <Icon name={more ? 'chevD' : 'chevR'} size={14} color="currentColor" /> {more ? 'Fewer details' : 'Add details (optional)'}
            </button>
            {more ? (
              <React.Fragment>
                {types.indexOf('meals') >= 0 ? (
                  <React.Fragment>
                    <div style={lbl}>Which meals?</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {CARE_MEALS.map(([k, l]) => <button key={k} role="checkbox" aria-checked={meals.indexOf(k) >= 0} onClick={() => toggleMeal(k)} style={chip(meals.indexOf(k) >= 0)}>{l}</button>)}
                    </div>
                    <div style={lbl}>Anything they can't eat?</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {CARE_DIET.map(dd => <button key={dd} role="checkbox" aria-checked={diet.indexOf(dd) >= 0} onClick={() => setDiet(ds => ds.indexOf(dd) >= 0 ? ds.filter(x => x !== dd) : [...ds, dd])} style={chip(diet.indexOf(dd) >= 0)}>{dd}</button>)}
                    </div>
                  </React.Fragment>
                ) : <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 12, lineHeight: 1.5 }}>Nothing else to add for this kind of help — your care team can fill in the rest.</div>}
              </React.Fragment>
            ) : null}
          </React.Fragment>
        ) : null}

        <div style={lbl}>When?</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {CARE_WHEN.map(([k, l]) => <button key={k} onClick={() => setWhen(when === k ? '' : k)} style={chip(when === k)}>{l}</button>)}
        </div>

        <div style={lbl}>How urgent?</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {CARE_URGENCY.map(([k, l]) => <button key={k} onClick={() => setUrgency(urgency === k ? '' : k)} style={chip(urgency === k)}>{l}</button>)}
        </div>

        <div style={lbl}>Anything they should know?</div>
        <textarea value={note} onChange={e => setNote(e.target.value)} placeholder="A sentence or two — as much or as little as you like." style={{ width: '100%', boxSizing: 'border-box', minHeight: 84, resize: 'vertical', padding: 12, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 14.5, fontFamily: 'var(--font-ui)', outline: 'none', lineHeight: 1.45 }} />

        {err ? <div style={{ fontSize: 13, color: 'var(--clay-deep, #b4462f)', fontWeight: 700, marginTop: 12 }}>{err}</div> : null}
        {/* ONCE WE CANNOT CONFIRM IT, SEND IS NO LONGER THE OBVIOUS NEXT TAP. The request is probably already
            with the church, so the two controls swap weight: closing becomes the primary action and sending
            again stays reachable but quiet. A re-send from here writes to the SAME id and replaces, so even
            a member who taps it anyway still leaves one request — this is belt as well as braces. */}
        <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
          <button onClick={_cancel} style={held
            ? { flex: 2, padding: 13, borderRadius: 14, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 800, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)' }
            : { flex: 1, padding: 13, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 14.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>{held ? 'Close' : 'Cancel'}</button>
          <button onClick={submit} disabled={busy} style={held
            ? { flex: 1, padding: 13, borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontWeight: 700, fontSize: 14, cursor: busy ? 'wait' : 'pointer', fontFamily: 'var(--font-ui)', opacity: busy ? .7 : 1 }
            : { flex: 2, padding: 13, borderRadius: 14, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 800, fontSize: 15, cursor: busy ? 'wait' : 'pointer', fontFamily: 'var(--font-ui)', opacity: busy ? .7 : 1 }}>{busy ? (_opensNeed ? 'Opening…' : 'Sending…') : held ? 'Send it again' : (_isMinor ? 'Send' : _opensNeed ? 'Open this need' : 'Send to care team')}</button>
        </div>
      </div>
    </div>
  );
}

// AskForHelp lives on the Care page only (owner 2026-10-16 moved care off Today). Both sheets it opens are
// absolute+inset:0 backdrops — the house pattern — and the Care page's overlay is their containing block, so
// they draw full-screen. (On Today, where this used to also render, the card's `animation: trinityFade` left an
// identity transform that trapped those backdrops in a 122px box over the "Practical care" heading — the
// reason the Today copy only ever LINKED to Care. Today now reaches Care through the badged "Care" link on the
// What's happening card instead; see careForMe.)
function AskForHelp({ ctx }) {
  const care = ctx.care || {};
  const myPub = (care.myPub || '').toLowerCase();
  const careOn = !!(care.settings && care.settings.enabled);
  const [mine, setMine] = React.useState([]);
  const [open, setOpen] = React.useState(false);
  const [chatting, setChatting] = React.useState(null);
  // A CHILD IS ASKED A DIFFERENT QUESTION, AND ASKED IT BEFORE THEY TYPE ANYTHING. Their request does not go
  // to the care rota — it goes to the adults the church has cleared to be near young people — so the first
  // thing to find out is whether that church has cleared anybody at all. undefined = still asking, null = we
  // could not find out, [] = nobody, a list = these people.
  //
  // The alternative is what this replaces: a form, a send, a thank-you, and not one person who can read it.
  // For a child working up to telling someone something difficult, that is the worst thing the app can do.
  const isMinor = !!(ctx.safeguard && ctx.safeguard.isMinor);
  // WHILE THE APP IS STILL FINDING OUT WHO IS HOLDING THE PHONE (sim A2 #9), WORD THE CARD FOR NOBODY IN PARTICULAR.
  // `isMinor` is false until this member's own sealed clearance arrives, so a child was shown "Tell your care team
  // what would help" — adult wording — for that window. `ctx.minorState` is 'maybe' for exactly that window (and
  // while the engine assumes a child). The card is never blanked: a hidden ask control is worse than neutral
  // words, so 'maybe' keeps the button and uses the sentence a young person already gets, which names no care
  // team and makes no claim about who reads it. The "nobody is cleared" notice and the audience fetch stay on the
  // CONFIRMED `isMinor`: keying them to 'maybe' would tell an adult who is merely offline that their church "hasn't
  // set up who can help young people".
  const neutralWords = isMinor || ctx.minorState === 'maybe';
  const [audience, setAudience] = React.useState(undefined);
  // WHO IS CLEARED CHANGES WHILE A CHILD IS LOOKING AT THIS SCREEN, and this used to be fetched once.
  // Measured on the OPPO, 2026-08-27: with nobody cleared, a young person is correctly told "your church
  // hasn't set up who can help young people yet — please speak to a leader". They do. The leader clears
  // somebody. The card keeps saying it, and keeps the ask control hidden, until the app is restarted. That is
  // the worst possible moment for a stale screen: the child did the one thing it asked of them and the app
  // still says there is nobody. A joined string, not the array, because subscribeChurchSafeguard emits a
  // fresh identity on every tick and depending on that would refetch forever.
  const _clearedKey = (((ctx.safeguard && ctx.safeguard.approved) || []).join(','));
  React.useEffect(() => {
    if (!isMinor || !ctx.church || !(window.Fellowship && window.Fellowship.childCareAudience)) { setAudience(undefined); return; }
    let live = true;
    window.Fellowship.childCareAudience(ctx.church.npub)
      .then(a => { if (live) setAudience(a); })
      .catch(() => { if (live) setAudience(null); });
    return () => { live = false; };
  }, [isMinor, ctx.church && ctx.church.npub, _clearedKey]);
  React.useEffect(() => {
    if (!ctx.church || !(window.Fellowship && window.Fellowship.subscribeCareRequests)) return;
    let unsub = null;
    try { unsub = window.Fellowship.subscribeCareRequests(list => setMine((list || []).filter(r => (r.from || '').toLowerCase() === myPub)), ctx.church && ctx.church.npub); } catch (e) {}
    return () => { try { unsub && unsub(); } catch (e) {} };
  }, [ctx.church && ctx.church.npub, myPub, ctx.connTick]);   // re-subscribe after a reconnect — see the note above
  if (!careOn) return null;
  return (
    <div style={{ marginBottom: 18 }}>
      {mine.map(r => <MyRequestRow key={r.id} r={r} isMinor={neutralWords} onCancel={() => window.Fellowship.cancelCareRequest(r.id)} onMessage={() => { setChatting({ reqId: r.id, requesterPub: (care.myPub || ''), title: (neutralWords ? 'Your church' : 'Your care team') }); }} />)}
      {chatting ? <CareChatSheet reqId={chatting.reqId} requesterPub={chatting.requesterPub} title={chatting.title} onClose={() => setChatting(null)} /> : null}
      {isMinor && (audience !== undefined) && (!audience || !audience.length) ? (
        // NO FORM. Not a disabled button either — a greyed-out control invites tapping it and reads as a fault
        // with their phone. A plain, calm sentence, and the one thing they can actually do.
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 13, padding: '14px 16px', borderRadius: 18, border: '1px solid var(--line)', background: 'var(--surface)', fontFamily: 'var(--font-ui)' }}>
          <div style={{ width: 42, height: 42, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in oklab, var(--clay) 10%, var(--surface))', color: 'var(--clay)' }}><Icon name="heart" size={22} /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink)' }}>Need a hand?</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 3, lineHeight: 1.5 }}>
              {audience === null
                ? 'We couldn’t check who can help you right now. Please speak to a leader at your church — or try again in a moment.'
                : 'Your church hasn’t set up who can help young people yet. Please speak to a leader at your church — they can sort this out for you.'}
            </div>
          </div>
        </div>
      ) : (
      <button onClick={() => { setOpen(true); }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 13, padding: '14px 16px', borderRadius: 18, border: '1px solid color-mix(in oklab, var(--clay) 28%, var(--line))', background: 'color-mix(in oklab, var(--clay) 7%, var(--surface))', cursor: 'pointer', fontFamily: 'var(--font-ui)', textAlign: 'left' }}>
        <div style={{ width: 42, height: 42, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in oklab, var(--clay) 14%, var(--surface))', color: 'var(--clay)' }}><Icon name="heart" size={22} /></div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink)' }}>Ask for help</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 1, lineHeight: 1.4 }}>{neutralWords ? 'Tell someone at your church what would help — privately.'
              : (care.settings && care.settings.openedBy) === 'member' ? 'Tell your church what would help.'
              : 'Tell your care team what would help — privately.'}</div>
        </div>
        <Icon name="chevR" size={18} color="var(--ink-3)" />
      </button>
      )}
      {open ? <AskForHelpForm ctx={ctx} onClose={() => setOpen(false)} onSent={(res) => { setOpen(false); ctx.toast && ctx.toast(careSentWording(res)); }} /> : null}
    </div>
  );
}

// Collapsible heading for the Care tab. Asking for help and offering help are different frames of mind, and
// interleaving them made the tab read as one undifferentiated list — so each lives under its own heading that
// remembers whether you left it open.
function CareSection({ id, title, sub, icon, count, defaultOpen = false, children }) {
  const KEY = 'trinityone.care.sec.' + id;
  const [open, setOpen] = React.useState(() => { try { const v = localStorage.getItem(KEY); return v === null ? defaultOpen : v === '1'; } catch (e) { return defaultOpen; } });
  const toggle = () => { const v = !open; setOpen(v); try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) {} };
  return (
    <div style={{ marginBottom: 16 }}>
      <button onClick={toggle} aria-expanded={open} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 11, padding: '11px 4px', border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', borderBottom: '1px solid var(--line)' }}>
        <Icon name={icon} size={18} color="var(--clay)" />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink)' }}>{title}{typeof count === 'number' && count > 0 ? <span style={{ color: 'var(--ink-3)', fontWeight: 600 }}> · {count}</span> : null}</span>
          {sub ? <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', marginTop: 1, lineHeight: 1.35 }}>{sub}</span> : null}
        </span>
        <Icon name={open ? 'chevU' : 'chevD'} size={17} color="var(--ink-3)" />
      </button>
      {open ? <div style={{ paddingTop: 14 }}>{children}</div> : null}
    </div>
  );
}

// `part` splits this into its two halves so the Care tab can file them under different headings:
//   'others' — the people who've said they're glad to help (you reach out to THEM when you need a hand)
//   'mine'   — your own "I'm here to help" listing (what you offer the church)
// No prop = both, as before.
function CareAvailability({ ctx, part, startEditing, onDone }) {
  const care = ctx.care || {};
  const myPub = (care.myPub || '').toLowerCase();
  const avail = care.avail || [];
  const mine = avail.find(a => (a.pubkey || '').toLowerCase() === myPub) || null;
  // A child must never be advertised as an available helper (they can't be DM'd anyway, and it's a safeguarding
  // line) — filter minors out of the list even if a stale availability doc survived a later "mark as child".
  const _minors = new Set(((ctx.safeguard && ctx.safeguard.minors) || []).map(x => String(x || '').toLowerCase()));
  const others = avail.filter(a => (a.pubkey || '').toLowerCase() !== myPub && !_minors.has((a.pubkey || '').toLowerCase()));
  const isMinor = !!(ctx.safeguard && ctx.safeguard.isMinor);
  const churchPub = (window.Fellowship && window.Fellowship.churchPub) || '';
  const [editing, setEditing] = React.useState(!!startEditing && !mine);   // the help sheet opens straight on the form when not yet listed
  const [tags, setTags] = React.useState(() => (mine && mine.tags) || []);
  const [note, setNote] = React.useState(() => (mine && mine.note) || '');
  const [dFrom, setDFrom] = React.useState(() => (mine && mine.dates && mine.dates.from) || '');
  const [dTo, setDTo] = React.useState(() => (mine && mine.dates && mine.dates.to) || '');
  const [opt, setOpt] = React.useState(null);   // optimistic listed-state; null = follow the relay
  const listed = opt === null ? !!mine : opt;
  // keep the draft in step with my published availability when I'm not editing; drop the optimistic override once the relay agrees
  React.useEffect(() => { if (!editing) { setTags((mine && mine.tags) || []); setNote((mine && mine.note) || ''); setDFrom((mine && mine.dates && mine.dates.from) || ''); setDTo((mine && mine.dates && mine.dates.to) || ''); } if (opt !== null && !!mine === opt) setOpt(null); }, [mine ? mine.ts : 0, editing]);
  const toggleTag = (id) => setTags(t => t.includes(id) ? t.filter(x => x !== id) : [...t, id]);
  const [custom, setCustom] = React.useState('');
  const addCustom = () => { const v = custom.trim().slice(0, 24); if (v && !tags.includes(v)) setTags(t => [...t, v]); setCustom(''); };
  // DO NOT LIST SOMEBODY WHO WAS NEVER LISTED. Audit 2026-09-02 #18. This flipped the card to "you're
  // listed" before knowing, so a member who volunteered to help and was never recorded believes their
  // church can call on them. `setAvail` already returns the engine's answer (app.jsx:1795).
  // ⚠ `r && r.ok`, never `if (r)` — setCareAvail answers an OBJECT now, and an object is always truthy, so
  // a plain truthiness test would flip the card to "you're listed" on every failure. That is the very bug
  // audit #18 above was written about, re-armed by the shape change.
  // AND THE THIRD OUTCOME. "The church hasn't been told" was said over a listing nobody had merely
  // ACKNOWLEDGED, so a member who HAS offered either gives up or offers again out of band to a church that
  // already has them. On `unconfirmed` the card is left following the relay — setOpt(null) — because that
  // really is what we know: the relay's own answer is the truth, and claiming either state over it would be
  // the same guess in a new direction. Saving again is safe (fixed d-tag `careavail:<churchPub>`).
  const save = () => {
    const range = careAvailRange(dFrom, dTo);
    if (!range.ok) { ctx.toast('Check your dates — “free from” needs to be on or before “free until” (or leave both blank).', { error: true }); return; }
    setEditing(false);
    Promise.resolve(care.setAvail ? care.setAvail(tags, note, range.dates) : null)
      .then((r) => {
        if (r && r.ok) { setOpt(true); if (onDone) onDone(); return; }   // the sheet closes on a CONFIRMED save only; a failed one keeps the typed draft
        setOpt(null);
        ctx.toast(r && r.reason === 'no-key'
          ? 'Your church hasn’t shared its key with this phone yet — try again in a moment.'
          : r && r.reason === 'unconfirmed'
          ? 'We couldn’t confirm that reached your church — it may well have. If the card still says you’re not listed in a moment, save again; it won’t list you twice.'
          : 'Couldn’t list you — the church hasn’t been told. Try again when you have signal.', { error: true });
      })
      .catch(() => { setOpt(null); ctx.toast('Couldn’t list you — the church hasn’t been told.', { error: true }); });
  };
  // COMING OFF THE LIST IS THE SAME PROMISE IN REVERSE, and only the "on" direction was fixed. A member who
  // believes they withdrew, and did not, is still being counted on by everyone reading the list — and this
  // is the control someone uses when they can no longer help. Audit 2026-09-04.
  const turnOff = () => {
    setEditing(false);
    Promise.resolve(care.clearAvail ? care.clearAvail() : null)
      .then((r) => {
        if (r && r.ok) { setOpt(false); setTags([]); setNote(''); if (onDone) onDone(); return; }
        setOpt(null);
        ctx.toast(r && r.reason === 'unconfirmed'
          ? 'We couldn’t confirm that reached your church — it may well have. If the card still says you’re listed in a moment, tap it again; it won’t do any harm.'
          : 'Couldn’t take you off the list — the church hasn’t been told, so people can still see you as ready to help. Try again when you have signal.', { error: true });
      })
      .catch(() => { setOpt(null); ctx.toast('Couldn’t take you off the list — the church hasn’t been told.', { error: true }); });
  };
  const showTags = (mine && mine.tags && mine.tags.length) ? mine.tags : tags;
  const box = { padding: 14, borderRadius: 18, background: 'color-mix(in oklab, var(--gold) 8%, var(--surface))', border: '1px solid color-mix(in oklab, var(--gold) 26%, var(--line))', marginBottom: 14 };
  const chipStyle = (on) => ({ padding: '6px 12px', borderRadius: 999, border: '1px solid ' + (on ? 'var(--sage)' : 'var(--line)'), background: on ? 'color-mix(in oklab, var(--sage) 16%, var(--surface))' : 'var(--surface)', color: on ? 'var(--sage)' : 'var(--ink-2)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' });
  const showOthers = part !== 'mine';
  const showMine = part !== 'others';
  return (
    <div>
      {showOthers && others.length ? (
        <div style={{ padding: 14, borderRadius: 18, background: 'color-mix(in oklab, var(--sage) 7%, var(--surface))', border: '1px solid color-mix(in oklab, var(--sage) 26%, var(--line))', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}><Icon name="heart" size={16} color="var(--sage)" /><div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, color: 'var(--ink)' }}>Ready to help</div></div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>You don’t have to carry things alone. These friends have said they’re glad to help — reach out to one of them, or use “Ask for help” above.</div>
          {others.map(a => <CareAvailRow key={a.pubkey} a={a} ctx={ctx} myPub={myPub} />)}
        </div>
      ) : null}
      {showMine && !isMinor ? (
        <div style={box}>
          {listed && !editing ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 150 }}>
                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)', display: 'flex', alignItems: 'center', gap: 6 }}><Icon name="check" size={14} color="var(--sage)" stroke={3} /> You’re ready to help</div>
                {showTags && showTags.length ? <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 2 }}>{showTags.map(careOfferLabel).join(' · ')}{mine && mine.dates ? ' · ' + careAvailRangeLabel(mine.dates) : ''}</div> : null}
              </div>
              <button onClick={() => setEditing(true)} style={careBtnGhost}>Edit</button>
              <button onClick={turnOff} style={careBtnGhost}>Take a break</button>
            </div>
          ) : editing ? (
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', marginBottom: 8 }}>What can you help with?</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>{CARE_OFFER_TAGS.map(([id, label]) => <button key={id} onClick={() => toggleTag(id)} style={chipStyle(tags.includes(id))}>{label}</button>)}</div>
              {tags.filter(t => !CARE_OFFER_TAGS.some(([id]) => id === t)).length ? (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>{tags.filter(t => !CARE_OFFER_TAGS.some(([id]) => id === t)).map(t => <button key={t} onClick={() => toggleTag(t)} style={chipStyle(true)} title="Remove">{t} ✕</button>)}</div>
              ) : null}
              <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                <input value={custom} onChange={e => setCustom(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } }} placeholder="Add your own…" maxLength={24} style={{ flex: 1, minWidth: 0, boxSizing: 'border-box', padding: '7px 12px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 12.5, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
                <button onClick={addCustom} disabled={!custom.trim()} style={{ ...chipStyle(false), opacity: custom.trim() ? 1 : 0.5 }}>Add</button>
              </div>
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder="Anything to add? e.g. “Weekday evenings are easiest for me”" style={{ width: '100%', boxSizing: 'border-box', padding: '9px 11px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 13, color: 'var(--ink)', fontFamily: 'var(--font-ui)', resize: 'vertical' }} />
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)', margin: '10px 0 4px' }}>When are you free? (optional)</div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input type="date" aria-label="Free from" value={dFrom} onChange={e => setDFrom(e.target.value)} style={{ flex: 1, minWidth: 120, boxSizing: 'border-box', padding: '7px 10px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 13, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
                <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>to</span>
                <input type="date" aria-label="Free until" value={dTo} onChange={e => setDTo(e.target.value)} style={{ flex: 1, minWidth: 120, boxSizing: 'border-box', padding: '7px 10px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 13, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
                {(dFrom || dTo) ? <button onClick={() => { setDFrom(''); setDTo(''); }} style={{ ...careBtnGhost, padding: '6px 10px', fontSize: 12 }}>Clear dates</button> : null}
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button onClick={save} style={{ ...careBtnHelp, padding: '9px 16px', fontSize: 13 }}>{listed ? 'Save' : 'I’m available'}</button>
                <button onClick={() => { setEditing(false); setTags((mine && mine.tags) || []); setNote((mine && mine.note) || ''); setDFrom((mine && mine.dates && mine.dates.from) || ''); setDTo((mine && mine.dates && mine.dates.to) || ''); if (onDone) onDone(); }} style={{ ...careBtnGhost, padding: '9px 14px', fontSize: 13 }}>Cancel</button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 160 }}>
                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>Willing to lend a hand?</div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 2, lineHeight: 1.45 }}>Let your church know you’re here — it makes it easier for someone to ask.</div>
              </div>
              <button onClick={() => setEditing(true)} style={{ ...careBtnHelp, padding: '9px 15px', fontSize: 13 }}>I’m here to help</button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

// careForMe — the single read of "what care is there for THIS member right now", used by the Today "Care"
// link badge on the What's happening card (how many open days they can sign up for). It mirrors CareCard's
// own gating on purpose: the church visibility setting ('team' hides needs from non-team members), the
// care-roster read, and the child filter (a confirmed minor, or the 'maybe' cold-start window before their
// clearance lands, is never offered someone else's need). Access is still enforced inside CareCard and at the
// relay, so a drift between the two can only mis-count the badge, never open a door. `open` counts live needs
// with a day still to take that this member may claim.
function careForMe(ctx) {
  const care = (ctx && ctx.care) || {};
  const s = care.settings || {};
  if (!s.enabled) return { open: 0, mine: 0, onRoster: false };
  const today = todayISO();
  const myPub = (care.myPub || '').toLowerCase();
  const onRoster = (() => {
    const roster = (ctx.churchRosters || []).find(r => r.team === s.adminGroupId);
    return !!(roster && (roster.people || []).some(p => p && (p.pub || '').toLowerCase() === myPub));
  })();
  const split = splitCareNeeds({ needs: care.needs, today, visibility: s.visibility, onCareRoster: onRoster, myPub });
  const minorHere = !!(ctx.safeguard && ctx.safeguard.isMinor);
  const canVolunteer = !minorHere && ctx.minorState !== 'minor' && ctx.minorState !== 'maybe';
  const heldByMe = (n) => (care.slots || []).some(sl => sl && sl.needId === n.id && String(sl.pubkey || '').toLowerCase() === myPub);
  const liveShown = canVolunteer ? split.others : split.others.filter(heldByMe);
  // The badge is a "sign up for a day" invitation, so it counts only when this member MAY volunteer. A child
  // (or the cold-start 'maybe' window) gets 0 even while holding a day — that commitment is shown and
  // cancelled inside CareCard, it is not a new sign-up to advertise on the Today link.
  const open = canVolunteer ? liveShown.filter(n => !careNeedDays(n, care.slots || [], care.skips || []).covered).length : 0;
  return { open, mine: split.mine.length, onRoster };
}

// The "Care" entry on the Today "What's happening" card: a link to the Care page that BOLDS and shows a
// count when there are open needs this member can sign up for (careForMe). It renders here, as its own
// component, so the badge has a point-of-use test; TodayScreen just drops it into the card's subtitle.
function CareLink({ ctx }) {
  const care = (ctx && ctx.care) || {};
  if (!(care.settings && care.settings.enabled)) return null;
  const open = careForMe(ctx).open;
  return (
    <span onClick={(e) => { e.stopPropagation(); ctx.openServing && ctx.openServing('care'); }} style={{ color: 'var(--clay)', fontWeight: open > 0 ? 800 : 600, whiteSpace: 'nowrap' }}> {'·'} Care</span>
  );
}

// The count of open care days a member can sign up for — a clay pill on the "What's happening" card's TITLE
// line (owner 2026-10-16: "put the number of cares up the top of the card"), so it sits beside the heading
// instead of wrapping under the "Care" link below. Hidden when there is nothing open. Same careForMe count as
// CareLink's bolding, so the pill and the bold link agree.
function CareCountBadge({ ctx }) {
  const care = (ctx && ctx.care) || {};
  if (!(care.settings && care.settings.enabled)) return null;
  const open = careForMe(ctx).open;
  if (!(open > 0)) return null;
  return <span title="Open care days you can sign up for" style={{ marginLeft: 7, flexShrink: 0, minWidth: 18, height: 18, padding: '0 5px', borderRadius: 999, background: 'var(--clay)', color: 'var(--on-clay)', fontSize: 11, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{open}</span>;
}

// The "I'm here to help" offer as a floating, labelled button + sheet (owner 2026-12-06). Rendered ONLY from
// CareCard's embedded (Serving > Care) branch. ServingScreen is an Overlay (absolute, z55, transformed), so the
// absolute positioning below is relative to that panel and the button cannot float over another screen.
// ⚠ Desktop (non-docked): Overlay centres a non-positioned maxWidth:860 wrapper, so right:16 sticks to the
// panel edge rather than the column. Check on desktop/device.
// The sheet is hand-rolled like ApproveNeedSheet above (useBackLayer/useDialogA11y are ui.jsx globals).
function CareHelpFab({ ctx }) {
  const [open, setOpen] = React.useState(false);
  return (
    <React.Fragment>
      <button type="button" data-care-help-fab onClick={() => setOpen(true)} aria-label="I’m here to help" style={{ position: 'absolute', right: 'calc(16px + env(safe-area-inset-right, 0px))', bottom: 'calc(20px + env(safe-area-inset-bottom, 0px))', zIndex: 5, display: 'inline-flex', alignItems: 'center', gap: 8, padding: '0 20px', height: 52, borderRadius: 26, border: 'none', background: 'var(--clay)', color: 'var(--on-clay, #fff)', boxShadow: '0 4px 16px rgba(0,0,0,.22)', cursor: 'pointer', fontWeight: 800, fontSize: 14.5, fontFamily: 'var(--font-ui)' }}>
        <Icon name="hand" size={20} color="var(--on-clay, #fff)" />
        <span>I’m here to help</span>
      </button>
      {open ? (
        <div data-care-help-sheet onClick={() => setOpen(false)} style={{ position: 'absolute', inset: 0, zIndex: 60, background: 'rgba(34,28,22,.44)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
          <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="I’m here to help" style={{ width: '100%', maxWidth: 460, maxHeight: '75vh', overflowY: 'auto', background: 'var(--surface)', borderRadius: '22px 22px 0 0', border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', padding: '20px 16px calc(20px + env(safe-area-inset-bottom, 0px))' }}>
            <CareAvailability ctx={ctx} part="mine" startEditing onDone={() => setOpen(false)} />
          </div>
        </div>
      ) : null}
    </React.Fragment>
  );
}

function CareCard({ ctx, embedded }) {
  const care = ctx.care || {};
  // The Care tab's own framing is read by children too, and for them "your care team" is not who receives it.
  const _minorHere = !!(ctx.safeguard && ctx.safeguard.isMinor);
  // The church-level setting only. Enough to stop the section promising privacy it may not deliver; the
  // sheet below asks the engine whether THIS person may actually open one.
  const _needsOpenToMembers = !_minorHere && ((ctx.care && ctx.care.settings && ctx.care.settings.openedBy) === 'member');
  const s = care.settings || {};
  const [openId, setOpenId] = React.useState(() => (embedded && ctx.careFocus) || null);   // deep-link: auto-open the focused need
  if (!s.enabled) return null;
  const today = todayISO();
  const myPub = (care.myPub || '').toLowerCase();
  // visibility 'team' → only the care team (roster of the configured admin group) sees the list;
  // a recipient always sees their own need so they can mark skip-days.
  // on the care team (roster of the configured admin group) → can block out dates for a recipient who isn't on the app
  const onCareRoster = (() => {
    const roster = (ctx.churchRosters || []).find(r => r.team === s.adminGroupId);
    return !!(roster && (roster.people || []).some(p => p && (p.pub || '').toLowerCase() === myPub));
  })();
  // See splitCareNeeds. `mine` is what the church has arranged FOR me — I keep that whatever the setting,
  // because the skip-day controls live on it and the Today banner points here. `live` is what I could
  // volunteer for, which is everyone else's.
  const _split = splitCareNeeds({ needs: care.needs, today, visibility: s.visibility, onCareRoster, myPub });
  const mineNeeds = _split.mine;
  let live = _split.others;
  // A CHILD IS NEVER OFFERED A SIGN-UP FOR SOMEBODY ELSE'S NEED (owner, 2026-10-02; sim A2 #8). Not a confirmed
  // minor, and not the 'maybe' window either (a child on a cold start, before their own clearance has landed —
  // ctx.minorState, app/app.jsx). A shell too old to say has no minorState and behaves as an adult, as before.
  // What they KEEP: needs they already hold a day on (signed up before being marked, or by another route), with
  // "I'll help" off but "You're helping — cancel" on; `mineBlock` below (a need FOR them) is untouched, and so is
  // asking for help. The "If you can help" section goes with the list when nothing is left under it.
  const canVolunteer = !_minorHere && ctx.minorState !== 'minor' && ctx.minorState !== 'maybe';
  const _heldByMe = (n) => (care.slots || []).some(sl => sl && sl.needId === n.id && String(sl.pubkey || '').toLowerCase() === myPub);
  const liveShown = canVolunteer ? live : live.filter(_heldByMe);
  // AND NEVER OFFER SOMEONE THEIR OWN NEED. Verity found her own name, twice, under "Someone in the church
  // could use a hand — sign up for a day". The list was filtered by date alone; the recipient was consulted
  // only on the team-only setting, so on the default whole-church setting the person who asked was invited to
  // help herself. Same shape as the availability list that said "Nobody has listed themselves" to somebody who
  // just had. A list that means "who needs YOUR help" must exclude the person reading it.
  //
  // Only for the volunteer view — the care team still sees everything, including their own, because triage is
  // a different job from signing up.
  // the open-needs block — or, in the embedded Care tab, a gentle empty state (availability still shows above it)
  // WHAT THE CHURCH HAS ARRANGED FOR YOU. Its own block, above the volunteering one — the complaint was never
  // that Verity could see her need, it was that it sat under "Someone in the church could use a hand. Sign up
  // for a day", with her own name on it, inviting her to help herself.
  const mineBlock = mineNeeds.length ? (
    <div style={{ padding: 14, borderRadius: 18, background: 'color-mix(in oklab, var(--clay) 7%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 26%, var(--line))', boxShadow: 'var(--shadow)', marginBottom: 12 }}>
      <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5, marginBottom: 11 }}>Your church is arranging this for you. Tick off any day you’re already covered, so nobody turns up twice.</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {mineNeeds.map(n => <CareNeedRow key={n.id} need={n} slots={care.slots || []} skips={care.skips || []} care={care} canManage={onCareRoster} expanded={openId === n.id} onToggle={() => setOpenId(openId === n.id ? null : n.id)} />)}
      </div>
    </div>
  ) : null;
  // Needs with a day still to take. A fully covered one stays listed (its own row says "all covered") but must
  // not make the header ask for help, nor count towards "If you can help".
  const stillNeedHelp = live.filter(n => !careNeedDays(n, care.slots || [], care.skips || []).covered);
  const needsBlock = liveShown.length ? (
    <div style={{ padding: 14, borderRadius: 18, background: 'color-mix(in oklab, var(--sage) 7%, var(--surface))', border: '1px solid color-mix(in oklab, var(--sage) 26%, var(--line))', boxShadow: 'var(--shadow)' }}>
      <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5, marginBottom: 11 }}>{!canVolunteer ? 'You\'re signed up to help with this. You can cancel a day if you need to.' : stillNeedHelp.length ? 'Someone in the church could use a hand. Sign up for a day — a meal, a ride, an errand.' : 'All covered — every day on these is taken. Thank you.'}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {liveShown.map(n => <CareNeedRow key={n.id} need={n} slots={care.slots || []} skips={care.skips || []} care={care} canManage={onCareRoster} canVolunteer={canVolunteer} expanded={openId === n.id} onToggle={() => setOpenId(openId === n.id ? null : n.id)} />)}
      </div>
    </div>
  ) : !canVolunteer ? null : (
    <div style={{ textAlign: 'center', padding: '36px 24px 8px', color: 'var(--ink-3)' }}>
      <div style={{ width: 56, height: 56, borderRadius: 18, margin: '0 auto 14px', background: 'color-mix(in oklab, var(--sage) 12%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="heart" size={26} stroke={1.5} color="var(--sage)" /></div>
      {/* THIS IS WHAT CALLUM READ WHILE VERITY WAS WAITING. He had listed himself as ready for DIY, Moving and
          Rides; she had asked for a lift and a shop. He saw "No open needs right now — when someone in the
          church needs a hand it'll show up here" three times over fifteen minutes and reasonably concluded
          that nobody did. The request was on the relay the whole time.
          He cannot be told it exists — a care request is sealed to the care team, and who has asked for what
          is not a volunteer's business. But the app can stop asserting the opposite of the truth, and it can
          name the step nobody knew was there: a request reaches the care team first, and only becomes
          something to sign up for once they open it. */}
      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18, color: 'var(--ink)', marginBottom: 6 }}>Nothing to sign up for yet</div>
      <div style={{ fontSize: 14, lineHeight: 1.5, maxWidth: 300, margin: '0 auto' }}>When someone asks for help it goes to the care team first. Once they set it up — a meal, a ride, an errand — it appears here for you to take a day.</div>
    </div>
  );
  // embedded = the Serving "Care" tab: availability module first (offer help + who's ready), then the needs.
  // The Care tab under two headings: asking for help and offering it are different frames of mind, and mixing
  // them read as one long list. (Care-team triage stays above both — it's neither.)
  if (embedded) {
    const readyCount = ((care.avail || []).filter(a => (a.pubkey || '').toLowerCase() !== (care.myPub || '').toLowerCase())).length;
    return (
      <React.Fragment>
        <CareRequests ctx={ctx} />
        <CareSection id="need" icon="heart" title="If you need help" sub={_minorHere ? "Tell someone at your church, or reach someone who’s offered" : _needsOpenToMembers ? "Tell your church, or reach someone who’s offered" : "Ask your care team, or reach someone who’s offered"}>
          <AskForHelp ctx={ctx} />
          <CareAvailability ctx={ctx} part="others" />
          {readyCount === 0 ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.5, padding: '0 2px 4px' }}>{_minorHere ? 'Nobody else has listed themselves as available yet — asking above reaches the people at your church who can help.' : 'Nobody else has listed themselves as available yet — asking your care team above reaches them directly.'}</div> : null}
        </CareSection>
        {mineBlock || needsBlock ? (
          <CareSection id="give" icon="hand" title="Ways to help" sub="Sign up for what's open" count={stillNeedHelp.length}>
            {mineBlock}
            {needsBlock}
          </CareSection>
        ) : null}
        {canVolunteer && !_minorHere ? <React.Fragment><div aria-hidden="true" style={{ height: 84 }} /><CareHelpFab ctx={ctx} /></React.Fragment> : null}
      </React.Fragment>
    );
  }
  // CARE IS NO LONGER RENDERED ON TODAY (owner 2026-10-16). A member reaches it through the "Care" link on the
  // What's happening card, which lights up with a count when there are open days to sign up for (see careForMe
  // and the badge in TodayScreen); a recipient is pointed there by the "Your church is caring for you" banner.
  // This component now only renders inside the Serving "Care" tab (embedded above). A non-embedded render is
  // inert rather than a half-built Today card.
  return null;
}

// Emergency "mark as safe" banner — shown at the very top of Today when the church has an active safety
// check. One tap tells the church you're safe (or that you need help); the response is encrypted to the
// leader who started the check. Deliberately the most prominent thing on the screen while a check is open.
// Shared answered-state for a safety check, so the Today banner and the app-wide dock agree: answering in one
// settles both, and it survives a tab switch / app reopen. Get: safetyAck(id) → 'safe'|'help'|''. Set: safetyAck(id, s).
function safetyAck(id, set) {
  const k = 'trinityone.safetyack.' + id;
  try { if (set === undefined) return localStorage.getItem(k) || ''; localStorage.setItem(k, set); } catch (e) {}
  return set || '';
}

// App-wide safety dock: a slim card that grows out of the bottom nav on ANY tab (the full banner with a note field
// lives on Today). Stays until the member answers or dismisses it. Docks in the same slot the MiniPlayer uses.
function SafetyDock({ ctx, onOpenToday }) {
  const [check, setCheck] = React.useState(null);
  const [answered, setAnswered] = React.useState('');
  const [narrow, setNarrow] = React.useState(false);   // delivered, but not to the audience the check named
  const [dismissed, setDismissed] = React.useState(false);
  const [sending, setSending] = React.useState('');   // '' | 'safe' | 'help' — WHICH reply is in flight, so only that button says Sending…
  const [err, setErr] = React.useState('');
  React.useEffect(() => {
    if (!ctx.church || !(window.Fellowship && window.Fellowship.subscribeSafetyCheck)) return;
    let unsub = null;
    try {
      unsub = window.Fellowship.subscribeSafetyCheck(c => {
        setCheck(c); setErr('');
        setAnswered(c ? (safetyAck(c.id) || '') : '');
        try { setDismissed(!!c && localStorage.getItem('trinityone.safetydockx.' + c.id) === '1'); } catch (e) { setDismissed(false); }
      }, ctx.church && ctx.church.npub);
    } catch (e) {}
    return () => { try { unsub && unsub(); } catch (e) {} };
  }, [ctx.church && ctx.church.npub]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The safety check rides on the practical-care toggle: a church with Care off doesn't run check-ins either.
  // (Care is also where the persistent "I'm safe / I need help" lives, so the two can't be separated.)
  if (!(ctx.care && ctx.care.settings && ctx.care.settings.enabled)) return null;
  if (!check || dismissed) return null;
  // Answered cleanly: the dock has done its job and goes. Answered with a CAVEAT: it has to stay, because
  // the caveat is the whole point — the reply reached the church leader but not yet the team the steward
  // addressed it to, and a member who is told nothing will assume it arrived where they were promised.
  // Setting an error string here used to be the fix; nothing rendered it, because this early return had
  // already fired on `answered`.
  if (answered && !narrow) return null;
  // The safety surfaces deliberately say "your church", never the church's NAME: it keeps the line short
  // enough not to truncate on a narrow screen, and it keeps the congregation unnamed on a lock screen or
  // over someone's shoulder — which matters most to exactly the churches this feature exists for.
  const dismiss = () => { setDismissed(true); try { localStorage.setItem('trinityone.safetydockx.' + check.id, '1'); } catch (e) {} };
  const respond = async (s) => {
    if (sending) return; setSending(s); setErr('');
    // ⚠ markSafe ANSWERS FOUR WAYS NOW, AND `if (res)` WOULD BE WRONG — an object is truthy, so truth-testing
    // it marks a member safe over a send that failed. Read `res.ok`. (A truthy STRING would invert the same
    // way, which is why this is an object: it cannot be got wrong quietly.)
    let res = null;
    try { res = await window.Fellowship.markSafe(check, s, ''); } catch (e) {}
    setSending('');
    if (res && res.ok) { safetyAck(check.id, s); setAnswered(s); if (res.narrowed) setNarrow(true); }
    // NOBODY ANSWERED IN TIME IS NOT A FAILURE TO SEND. The reply is signed and on the wire and may already
    // be with the church. Telling someone in an emergency that nobody knows — when they do — is the worst
    // version of this screen being wrong, and it does NOT clear `answered`, so they can send again if they want.
    else if (res && res.reason === 'unconfirmed') setErr('We couldn’t confirm that reached your church — it may well have. You can send it again.');
    else setErr('Couldn’t send — try again.');
  };
  const btn = (extra) => ({ flex: 1, height: 40, border: 'none', borderRadius: 11, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 14, color: '#fff', ...extra });
  return (
    <div role="alert" style={{
      position: 'absolute', left: 12, right: 12, zIndex: 27,
      bottom: 'calc(max(12px, env(safe-area-inset-bottom)) + 68px)',   // hug the 66px nav pill (2px gap) so it reads as an extension of it
      background: 'color-mix(in oklab, var(--clay-soft) 92%, transparent)',
      backdropFilter: 'blur(20px) saturate(160%)', WebkitBackdropFilter: 'blur(20px) saturate(160%)',
      border: '1.5px solid var(--clay)', borderRadius: 22, boxShadow: 'var(--shadow-lg)',
      padding: '12px 14px 13px', animation: 'trinityFade .35s ease both',
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9 }}>
        <div style={{ marginTop: 1, flexShrink: 0, color: 'var(--clay-deep, #b4462f)' }}><Icon name="shield" size={17} color="currentColor" /></div>
        <div style={{ flex: 1, minWidth: 0 }} onClick={onOpenToday} role="button" title="Open to add a note">
          <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--clay-deep, #b4462f)', fontFamily: 'var(--font-display, var(--font-ui))' }}>Your church is checking you’re safe</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 1, lineHeight: 1.35, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{check.message || 'Are you safe?'}</div>
        </div>
        <button onClick={dismiss} aria-label="Dismiss" style={{ flexShrink: 0, width: 28, height: 28, border: 'none', background: 'none', color: 'var(--ink-3)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8, marginTop: -2, marginRight: -4 }}><Icon name="x" size={17} color="currentColor" /></button>
      </div>
      {narrow ? (
        // Delivered, but not to everyone the steward chose. Name who DID get it and who has not, in that
        // order: a member who has just said "I need help" needs to know someone has it before they need to
        // know who is still missing.
        <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 10, lineHeight: 1.45 }}>
          <b style={{ color: 'var(--clay-deep, #b4462f)' }}>Your church leader has this.</b> Your church’s team list
          hasn’t loaded on this phone yet, so the rest of the team may not see it straight away. Nothing else to do —
          it will reach them when your phone next connects.
        </div>
      ) : (
      <div style={{ display: 'flex', gap: 9, marginTop: 11 }}>
        <button disabled={sending} onClick={() => respond('safe')} style={btn({ background: 'var(--sage, #4f7a5e)' })}>{sending === 'safe' ? 'Sending…' : 'I’m safe'}</button>
        <button disabled={sending} onClick={() => respond('help')} style={btn({ background: 'var(--clay)' })}>{sending === 'help' ? 'Sending…' : 'I need help'}</button>
      </div>
      )}
      {err ? <div style={{ fontSize: 12.5, color: 'var(--clay-deep, #b4462f)', fontWeight: 700, marginTop: 8 }}>{err}</div> : null}
    </div>
  );
}

// `persistent` = this copy is the permanent home (the Care tab), so it ignores the Today dismissal. That's what
// makes the X on Today safe to offer: clearing it there tidies the day's screen without ever costing the member
// their route to say "actually, I need help".
function SafetyBanner({ ctx, persistent }) {
  const [check, setCheck] = React.useState(null);
  const [status, setStatus] = React.useState('');   // '' | 'safe' | 'help' (what I've told them)
  const [note, setNote] = React.useState('');
  const [sending, setSending] = React.useState('');   // '' | 'safe' | 'help' — WHICH reply is in flight, so only that button says Sending…
  const [err, setErr] = React.useState('');   // delivery failed → retry prompt, never a false confirmation
  // The answered state is a MOMENT of confirmation, not a fixture: it used to sit at full height on Today for as
  // long as the check stayed open, pushing the day's content down long after it had said all it had to say. Show
  // the full card briefly, then collapse to a slim line. Escalation stays one tap away in both — someone who
  // marked themselves safe and then isn't must always be able to say so.
  const [collapsed, setCollapsed] = React.useState(false);
  const [narrow, setNarrow] = React.useState(false);   // delivered, but not to the audience the check named
  // The member can clear the collapsed line outright (X), remembered per check like the dock's own dismiss.
  // Note this is the last IN-APP one-tap route to escalate, so it's offered only as a deliberate choice and
  // never applied for them — the ordinary ways to reach the church (DM a steward, Community) are unaffected.
  const [hidden, setHidden] = React.useState(false);
  // Someone who asked for help must never watch their request simply VANISH when the leader closes the
  // check — silent removal reads as "it was dismissed", which is the worst thing to tell a frightened
  // person. So we remember the check we were answering and, if the answer was 'help', keep a closing
  // card until they acknowledge it. (Answering 'safe' needs no send-off: nothing is outstanding.)
  const closedRef = React.useRef('');
  const [closedHelp, setClosedHelp] = React.useState('');
  React.useEffect(() => {
    if (!ctx.church || !(window.Fellowship && window.Fellowship.subscribeSafetyCheck)) return;
    let unsub = null;
    // seed the answered state from storage so the Today banner + the app-wide dock agree (answer once, both settle)
    try {
      unsub = window.Fellowship.subscribeSafetyCheck(c => {
        setCheck(c);
        const ack = c ? (safetyAck(c.id) || '') : '';
        setStatus(ack);
        // already answered before this session (tab switch / reopen) → start collapsed; don't re-confirm
        // something they told us minutes or hours ago.
        setCollapsed(!!ack);
        try { setHidden(!!c && localStorage.getItem('trinityone.safetytodayx.' + c.id) === '1'); } catch (e) { setHidden(false); }
        if (c) { closedRef.current = c.id; setClosedHelp(''); return; }
        // the check just closed (or none is open) — was the last thing we said "I need help"?
        const id = closedRef.current;
        let seen = false;
        try { seen = !!id && localStorage.getItem('trinityone.safetyclosed.' + id) === '1'; } catch (e) {}
        setClosedHelp(id && safetyAck(id) === 'help' && !seen ? id : '');
      }, ctx.church && ctx.church.npub);
    } catch (e) {}
    return () => { try { unsub && unsub(); } catch (e) {} };
  }, [ctx.church && ctx.church.npub]);   // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (!status || collapsed) return;
    const t = setTimeout(() => setCollapsed(true), 5000);
    return () => clearTimeout(t);
  }, [status, collapsed]);
  if (!(ctx.care && ctx.care.settings && ctx.care.settings.enabled)) return null;   // care off → no check-ins (see SafetyDock)
  if (!check) {
    if (!closedHelp) return null;
    const ackClosed = () => { setClosedHelp(''); try { localStorage.setItem('trinityone.safetyclosed.' + closedHelp, '1'); } catch (e) {} };
    return (
      <div role="status" style={{
        borderRadius: 16, padding: 16, marginBottom: 18, animation: 'trinityFade .4s ease both',
        background: 'var(--sage-soft, #dbe7dd)', border: '1px solid var(--sage, #4f7a5e)',
      }}>
        <div style={{ fontWeight: 800, fontSize: 15, color: 'var(--ink)' }}>Your message has been passed on</div>
        <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 3, lineHeight: 1.45 }}>Your church family knows you asked for help, and will be in touch as soon as they can.</div>
        <button onClick={ackClosed} style={{ marginTop: 11, height: 40, padding: '0 15px', border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 11, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5, color: 'var(--ink)' }}>Got it</button>
      </div>
    );
  }
  const respond = async (s) => {
    if (sending) return; setSending(s); setErr('');
    // See the note on the dock's respond(): `res.ok`, never `if (res)`.
    let res = null;
    try { res = await window.Fellowship.markSafe(check, s, note); } catch (e) {}
    setSending('');
    // 'narrow' means delivered, but we could not resolve the audience the steward chose — so it reached
    // the church leader and not (yet) the team it was addressed to. Saying so is the whole point: what
    // this replaces reported a full delivery that never happened.
    const NARROW = 'Sent to your church leader. Your church’s team list hasn’t loaded yet, so they may not see it straight away.';
    if (res && res.ok) { setStatus(s); safetyAck(check.id, s); setCollapsed(false); if (res.narrowed) setNarrow(true); }
    else if (res && res.reason === 'unconfirmed') setErr('We couldn’t confirm that reached your church — it may well have. You can send it again.');
    else setErr('Couldn’t send — check your connection and try again.');
  };
  const wrap = { borderRadius: 16, padding: 16, marginBottom: 18, animation: 'trinityFade .4s ease both' };
  const btn = (extra) => ({ flex: 1, height: 46, border: 'none', borderRadius: 12, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 15, ...extra });
  if (status) {
    const help = status === 'help';
    const tone = help ? 'var(--clay)' : 'var(--sage, #4f7a5e)';
    if (collapsed) {
      if (hidden && !persistent) return null;                    // cleared on Today — but Care always keeps it
      const hide = () => { setHidden(true); try { localStorage.setItem('trinityone.safetytodayx.' + check.id, '1'); } catch (e) {} };
      return (
        <div role="status" style={{
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderRadius: 12, padding: '7px 6px 7px 11px', marginBottom: 14,
          background: help ? 'var(--clay-soft)' : 'var(--sage-soft, #dbe7dd)', border: '1px solid ' + tone,
          animation: 'trinityFade .35s ease both',
        }}>
          <span style={{ flexShrink: 0, display: 'flex', color: tone }}><Icon name={help ? 'shield' : 'check'} size={15} color="currentColor" /></span>
          <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {help ? 'You asked for help' : 'You told your church you’re safe'}
          </span>
          <button onClick={() => respond(help ? 'safe' : 'help')} disabled={sending} style={{
            flexShrink: 0, border: 'none', background: 'none', padding: '5px 4px', cursor: 'pointer',
            fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, color: tone, textDecoration: 'underline',
          }}>{sending ? 'Sending…' : (help ? 'I’m safe' : 'I need help')}</button>
          {/* ⚠ THE ANSWERED ARM MUST SHOW A FAILURE TOO, AND FOR TWO COMMITS IT DID NOT. `respond` calls
              setErr() on every failure, and `err` was rendered ONLY in the un-answered return below — so a
              member who had already said "I'm safe" and then tapped "I need help instead" over a send that
              failed got NOTHING, and the screen went on reading "You told your church you're safe." The
              escalation is the single most important tap on this screen and it was the silent one.
              THIS IS THE THIRD TIME THIS EXACT TRAP HAS BEEN SET HERE — safety-audience.test.mjs records the
              first two in its own words ("the second survived a commit whose own message criticised the
              first"). Audit of bcf1b67, 2026-09-15. */}
          {err ? <span role="alert" style={{ flexBasis: '100%', fontSize: 12, lineHeight: 1.4, fontWeight: 700, color: 'var(--clay-deep, #b4462f)', marginTop: 6 }}>{err}</span> : null}
          {persistent ? null : <button onClick={hide} aria-label="Dismiss" title="Dismiss" style={{
            flexShrink: 0, width: 30, height: 30, border: 'none', background: 'none', cursor: 'pointer',
            color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8,
          }}><Icon name="x" size={15} color="currentColor" /></button>}
        </div>
      );
    }
    return (
      <div role="status" style={{ ...wrap, background: help ? 'var(--clay-soft)' : 'var(--sage-soft, #dbe7dd)', border: '1px solid ' + tone }}>
        <div style={{ fontWeight: 800, fontSize: 15, color: 'var(--ink)' }}>{help ? 'You asked your church for help' : 'You told your church you’re safe'}</div>
        <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 3 }}>{help ? 'Someone will reach out. You can change this if things change.' : 'Thank you. You can change this if things change.'}</div>
        {narrow ? (
          // The reply went, but not to everyone the steward chose — the team list had not reached this phone.
          // This banner is the surface a member actually sees on Today and in Care (the small dock only appears
          // on other tabs), so the caveat has to live here or it is never read. Who DID get it first: someone
          // who has just asked for help needs to know it landed before they need to know who is still missing.
          <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 7, lineHeight: 1.45 }}>
            <b style={{ color: 'var(--clay-deep, #b4462f)' }}>Your church leader has this.</b> Your church’s team list
            hasn’t loaded on this phone yet, so the rest of the team may not see it straight away.
          </div>
        ) : null}
        {err ? <div role="alert" style={{ fontSize: 13.5, color: 'var(--clay-deep, #b4462f)', fontWeight: 700, marginTop: 9 }}>{err}</div> : null}
        <button onClick={() => respond(help ? 'safe' : 'help')} disabled={sending} style={{ marginTop: 11, height: 40, padding: '0 15px', border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 11, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5, color: 'var(--ink)' }}>{help ? 'Actually, I’m safe' : 'I need help instead'}</button>
      </div>
    );
  }
  return (
    <div role="alert" style={{ ...wrap, background: 'var(--clay-soft)', border: '2px solid var(--clay)' }}>
      <div style={{ fontWeight: 800, fontSize: 16.5, color: 'var(--clay-deep, #b4462f)', fontFamily: 'var(--font-display, var(--font-ui))' }}>Your church is checking everyone is safe</div>
      <div style={{ fontSize: 14.5, color: 'var(--ink)', marginTop: 5, lineHeight: 1.45 }}>{check.message || 'Are you safe?'}</div>
      <input value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note (optional)" maxLength={240} style={{ width: '100%', boxSizing: 'border-box', height: 42, padding: '0 13px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', outline: 'none', fontSize: 14, color: 'var(--ink)', fontFamily: 'var(--font-ui)', margin: '12px 0 0' }} />
      <div style={{ display: 'flex', gap: 10, marginTop: 11 }}>
        <button disabled={sending} onClick={() => respond('safe')} style={btn({ background: 'var(--sage, #4f7a5e)', color: '#fff' })}>{sending === 'safe' ? 'Sending…' : 'I’m safe'}</button>
        <button disabled={sending} onClick={() => respond('help')} style={btn({ background: 'var(--clay)', color: 'var(--on-clay)' })}>{sending === 'help' ? 'Sending…' : 'I need help'}</button>
      </div>
      {err ? <div style={{ fontSize: 13.5, color: 'var(--clay-deep, #b4462f)', fontWeight: 700, marginTop: 9 }}>{err}</div> : null}
      <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 9, lineHeight: 1.4 }}>Only the people your church chose for this check can open your reply — not other members. The relay can see that you replied and when, but not what you said.</div>
    </div>
  );
}

// Gentle "secure your account" nudge — shown on Today while the CURRENT identity has no backup recorded (the
// durable per-npub flag RecoverySheet writes). Tapping opens the recovery hub; dismiss snoozes ~3 days so it
// reminds without nagging. This is what makes a skipped backup recoverable-not-fatal (SECURITY-AUDIT-2026-07-18).
function RecoveryNudge({ ctx }) {
  const np = (window.TrinityIdentity && window.TrinityIdentity.current && window.TrinityIdentity.current.npub) || '';
  const SNOOZE_KEY = 'trinityone.backupnudge.snooze';
  // Accept the legacy GLOBAL flag too: the onboarding wizard historically recorded a saved backup under
  // `trinityone.backedup`='true', not the per-npub key this reads — so members who backed up in the wizard
  // were still nagged. Migrate it to the per-npub key on read so it's a one-time fallback.
  const backedUp = (() => { try {
    if (np && localStorage.getItem('trinityone.backedup.' + np)) return true;   // truthy = backed up; the value is now an ISO date (legacy '1' still counts)
    if (np && localStorage.getItem('trinityone.backedup') === 'true') { localStorage.setItem('trinityone.backedup.' + np, '1'); return true; }
    return false;
  } catch (e) { return false; } })();
  const [snoozed, setSnoozed] = React.useState(() => { try { return Date.now() < parseInt(localStorage.getItem(SNOOZE_KEY) || '0', 10); } catch (e) { return false; } });
  if (!np || backedUp || !ctx.openRecovery || snoozed) return null;
  const snooze = (e) => { if (e) e.stopPropagation(); try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + 3 * 24 * 3600 * 1000)); } catch (e2) {} setSnoozed(true); };
  return (
    <div onClick={() => ctx.openRecovery()} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '12px 14px', marginBottom: 14, cursor: 'pointer', borderRadius: 15, border: '1px solid color-mix(in oklab, var(--gold) 34%, var(--line))', background: 'color-mix(in oklab, var(--gold) 10%, var(--surface))', boxShadow: 'var(--shadow)', animation: 'trinityFade .5s ease both' }}>
      <div style={{ width: 34, height: 34, borderRadius: 10, flexShrink: 0, background: 'color-mix(in oklab, var(--gold) 22%, var(--surface))', color: 'var(--clay-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="shield" size={18} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: 13.5, color: 'var(--ink)' }}>Secure your account</div>
        <div style={{ fontSize: 12, color: 'var(--ink-2)', lineHeight: 1.4 }}>Set up recovery so you never lose access if you change phones.</div>
      </div>
      <button onClick={snooze} aria-label="Not now" style={{ flexShrink: 0, width: 30, height: 30, borderRadius: 9, border: 'none', background: 'transparent', color: 'var(--ink-3)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="x" size={16} /></button>
    </div>
  );
}
window.RecoveryNudge = RecoveryNudge;

// SAVED VERSES: the desktop Today rail's card, the member's most recently saved verses, newest first (owner 2026-12-10).
// A bookmark stores the CANONICAL DOTTED KEY ("43.3.16") as id and ref, and Bible.parseRef cannot read that, so the
// key is split here: the label comes from window.verseRefLabel, the text and the tap from {book, chap, verse}. A passage
// bookmark ({refs:[...], rangeLabel}) shows its range label and opens at its first verse. Nothing saved, nothing rendered.
const SAVED_VERSES_CAP = 5;
function SavedVersesCard({ ctx }) {
  const Bible = window.Bible;
  const items = (ctx.bookmarkItems || []).filter(b => b && (b.ref || b.id));
  if (!items.length) return null;
  const readOn = !(ctx.church && ctx.church.features && ctx.church.features.read === false);
  const rows = items.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, SAVED_VERSES_CAP).map(it => {
    const key = String((it.refs && it.refs[0]) || it.ref || it.id);
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(key);
    const loc = m ? { book: +m[1], chap: +m[2], verse: +m[3] } : null;
    const label = it.rangeLabel || (typeof window.verseRefLabel === 'function' ? window.verseRefLabel(key) : key);
    let text = '';
    if (loc && Bible && Bible.loaded) {
      try {
        const lists = (ver) => { try { return !!(Bible.books && Bible.books(ver).includes(loc.book)); } catch { return false; } };
        const verseIn = (ver) => { try { const rows = Bible.getVerses(loc.book, loc.chap, ver); const row = rows && rows.find(v => String(v.v) === String(loc.verse)); return row ? String(row.text) : ''; } catch { return ''; } };
        if (lists(undefined)) { text = verseIn(undefined); }
        else { const vers = (Bible.versions ? Bible.versions() : []) || []; for (const ab of vers) { if (lists(ab)) { text = verseIn(ab); if (text) break; } } }
      } catch (e) { text = ''; }
    }
    const open = () => {
      if (!readOn) return;
      if (loc && Bible && Bible.loaded && Bible.books().includes(loc.book)) ctx.gotoRef(loc.book, loc.chap, loc.verse);
      else ctx.openReader();
    };
    return { id: it.id || key, label, text, open };
  });
  return (
    <div className="t1-saved-verses" style={{ marginBottom: 16, animation: 'trinityFade .5s ease .1s both' }}>
      <SectionLabel>Saved verses</SectionLabel>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map(r => (
          <button key={r.id} onClick={r.open} style={{ textAlign: 'left', border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 14, padding: '11px 13px', cursor: readOn ? 'pointer' : 'default', boxShadow: 'var(--shadow)', color: 'var(--ink)', fontFamily: 'var(--font-ui)' }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)' }}>{r.label}</div>
            {r.text ? <div style={{ fontSize: 13.5, lineHeight: 1.4, marginTop: 3, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{r.text}</div> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

// RECENTLY SHARED: the last verse card the member sent, drawn again from its stored descriptor (share-app.jsx
// shareCardRecordRecent) and shown scaled down; tap opens the share card to send it again. Nothing shared yet, nothing rendered.
// The PNG is re-drawn in an effect and its object URL let go on cleanup; if the canvas cannot draw, a text line stands in.
function RecentShareCard({ ctx }) {
  const rec = (ctx.myData && ctx.myData.settings && ctx.myData.settings.get) ? ctx.myData.settings.get('recentShare', null) : null;
  const render = window.shareCardRenderFromDescriptor;
  const probeRef = React.useRef(null);
  const [img, setImg] = React.useState(null);
  const key = rec ? [rec.ts, rec.styleId, rec.stencil, rec.ref, rec.text, rec.thoughts].join('\u0001') : '';
  React.useEffect(() => {
    if (!rec || typeof render !== 'function') return;
    let live = true, url = null;
    Promise.resolve().then(() => render(rec, probeRef.current)).then((r) => {
      if (!r || !live) return;
      try { url = URL.createObjectURL(new Blob([r.bytes], { type: 'image/png' })); } catch (e) { return; }
      setImg({ url, ratio: r.layout && r.layout.W && r.layout.H ? r.layout.W + ' / ' + r.layout.H : undefined });
    }).catch(() => { if (live) setImg(null); });
    return () => { live = false; if (url) { try { URL.revokeObjectURL(url); } catch (e) {} } };
  }, [key]);
  if (!rec || typeof render !== 'function') return null;
  const caption = rec.ref + ' \u00b7 ' + (rec.version || 'WEB');
  const again = () => ctx.openShare({ ref: rec.ref, text: rec.text, version: rec.version, shareThoughts: rec.thoughts });
  return (
    <div className="t1-recent-share" data-recent-share style={{ marginBottom: 16, animation: 'trinityFade .5s ease .1s both' }}>
      <SectionLabel>Recently shared</SectionLabel>
      <button onClick={again} aria-label={'Share ' + rec.ref + ' again'} style={{ display: 'block', width: '100%', textAlign: 'left', border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 14, padding: 10, cursor: 'pointer', boxShadow: 'var(--shadow)', color: 'var(--ink)', fontFamily: 'var(--font-ui)' }}>
        <div ref={probeRef} aria-hidden="true" style={{ display: 'none' }} />
        {img ? <img src={img.url} alt={'Card: ' + rec.ref} style={{ width: '100%', height: 'auto', aspectRatio: img.ratio, objectFit: 'contain', borderRadius: 12, display: 'block' }} />
          : <div style={{ fontSize: 13.5, lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{rec.text}</div>}
        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)', marginTop: 8 }}>{caption}</div>
      </button>
    </div>
  );
}

function ShareNudge({ ctx }) {
  const SNOOZE_KEY = 'trinityone.share-nudge.snooze';
  const [snoozed, setSnoozed] = React.useState(() => { try { return Date.now() < parseInt(localStorage.getItem(SNOOZE_KEY) || '0', 10); } catch (e) { return false; } });
  if (!ctx.church || snoozed) return null;
  const url = 'https://app.trinityone.church';
  const snooze = (e) => { if (e) e.stopPropagation(); try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + 30 * 24 * 3600 * 1000)); } catch (e2) {} setSnoozed(true); };
  const share = async () => {
    const Cap = window.Capacitor, P = Cap && Cap.Plugins;
    try {
      if (P && P.Share && Cap.isNativePlatform && Cap.isNativePlatform()) { await P.Share.share({ title: 'TrinityOne — a Bible for your church', text: 'A Bible app with your church built in:', url }); return; }
      if (navigator.share) { await navigator.share({ title: 'TrinityOne', text: 'A Bible app with your church built in:', url }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { if (navigator.clipboard) await navigator.clipboard.writeText(url); } catch (e) {}
    ctx.toast && ctx.toast('Link copied');
  };
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 14px', marginTop: 10, borderRadius: 15, border: '1px solid color-mix(in oklab, var(--sage) 28%, var(--line))', background: 'color-mix(in oklab, var(--sage) 8%, var(--surface))', boxShadow: 'var(--shadow)', animation: 'trinityFade .5s ease both' }}>
      <div style={{ width: 36, height: 36, borderRadius: 10, flexShrink: 0, background: 'color-mix(in oklab, var(--sage) 18%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="share" size={18} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--ink)', fontFamily: 'var(--font-display, var(--font-ui))' }}>Pass it on</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.45, marginTop: 3 }}>{'Know someone who’d enjoy a Bible app with their church built in? Share TrinityOne with them.'}</div>
        <button onClick={share} style={{ marginTop: 9, height: 36, padding: '0 16px', borderRadius: 10, border: 'none', background: 'var(--sage)', color: 'var(--on-sage, #fff)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon name="share" size={14} color="var(--on-sage, #fff)" /> Share the app</button>
      </div>
      <button onClick={snooze} aria-label="Not now" style={{ flexShrink: 0, width: 30, height: 30, borderRadius: 9, border: 'none', background: 'transparent', color: 'var(--ink-3)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="x" size={16} /></button>
    </div>
  );
}

// NEVER BADGE SOMETHING THE MEMBER CANNOT THEN OPEN. This counts `ctx.churchEvents` and nothing else, because
// that is the EXACT list the Serving overlay's Events tab renders (app/screens-serving.jsx, `const events =
// ctx.churchEvents || []`) — what the relay served THIS member, not what the church published. Counting from
// the church's corpus instead would put a dot on a rota or a run sheet this member is deliberately not shown
// (rotaVis 'team'/'stewards', enforced by the relay): the dot would open onto nothing, and it would also leak
// that SOMETHING EXISTS to exactly the person the church chose not to show it to.
//
// A `_locked` entry is dropped for the same reason. It is an event sealed under a church name key that has not
// reached this phone: the Events tab can only say "1 event you can't open yet", so it is not something new to
// go and read. (When the key does arrive the whole calendar opens at once, which is a bigger moment than a dot;
// this does not promise a badge for it.)
//
// The member's own actions are structurally absent: an RSVP is a separate document (subscribeMyRsvps) and
// never rewrites the church's event, so `ts` cannot move because of something this member did.
//
// `ts` is the event document's created_at, one document per event (`trinityone/event:<id>`), so a steward
// EDITING an event republishes it with a newer ts and it counts again — "or a change to one". Occurrences of
// a recurring event are expanded from one document and share its id, so they are counted once.
const SERV_NEW_CAP = 9;
// ════════════════ MY OWN CHILDREN, AT TODAY'S SESSION — THE PARENT'S WHOLE SURFACE ══════════════
// STEP 2 of reference/DESIGN-CHECKIN-IN-THE-MEMBER-APP-2026-09-09.md. §4: "the parent shows the code from
// their phone; the worker checks it matches before releasing the child." Data comes from
// Fellowship.subscribeMyChildrenCheckins via ctx.myChildren — see that function for the whole chain and what
// each field is allowed to mean.
//
// ── IT DOES NOT EXIST FOR ANYBODY ELSE, AND THAT IS THE DESIGN ────────────────────────────────────────────
// Renders NULL unless this phone either opened a record of its own or was served one naming it. A parent
// persona hunted this whole app on 2026-09-10 and found no check-in anywhere, and the finding was that the
// absence is CORRECT and, critically, that there were no dead ends: no menu item leading nowhere, no empty
// "No check-ins today" state, nothing implying check-in should be there. A card that greeted the whole
// congregation with "no children checked in" would be exactly that dead end.
//
// ── IT IS NOT A REGISTER ──────────────────────────────────────────────────────────────────────────────────
// The owner, 2026-09-11: *"parents don't have any records surfaced to them… the code must still be shown as
// we designed."* So: their own children, their own codes, and nothing else — no room list, no other family,
// no roll. Every row here came out of a ciphertext sealed to THIS PHONE'S key; there is no list to widen.
//
// ── AND THERE IS NO WAY TO CHECK A CHILD OUT FROM HERE, EVER ──────────────────────────────────────────────
// Not an omission — the point. The pickup code exists so that the person handing a child over is the person
// who brought them; a control on the parent's own phone that released a child would route straight round it.
// The parent SHOWS; the worker MATCHES and writes. Asserted as an absence at the point of use in
// scripts/a-parent-sees-their-own-childs-pickup-code.test.mjs, because an absence is exactly the kind of
// thing a later "helpful" addition undoes.
//
// ── THE CODE IS SHOWN OPENLY, UNLIKE THE WORKER'S SCREEN ──────────────────────────────────────────────────
// KidsRegister covers each code until it is asked for: a worker holds a whole room's codes and her phone can
// be read over a shoulder. A parent holds their OWN child's code and has to hold it up to a volunteer at a
// door. Covering it there would be ceremony that costs a tap at the one moment it is needed.
//
// ⚠ AND IT IS LABELLED IN VISIBLE TEXT, not by `title`. Device finding, 2026-09-11: a pickup code labelled
// by a tooltip alone read as "I couldn't tell which one is 'the' pickup code — I'd have read 9079 to a
// parent, but I was guessing." A `title` is invisible on a touch screen and to a screen reader.
function tdyClock(ts) {
  if (!Number.isFinite(ts)) return '';
  try { return new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; }
}
const MYKIDS_OPEN_KEY = 'trinityone.kids.open';
function MyChildrenCard({ ctx }) {
  // ⚠ BOTH HOOKS SIT ABOVE THE `return null` BELOW, and must stay there. This card returns null for every
  // member who has nothing to do with check-in — which is most of the congregation, every Sunday — so a hook
  // placed after that early return would run on some renders and not others and React would throw on the
  // first child checked in. scripts/no-hook-after-an-early-return.test.mjs is the guard.
  const [open, setOpen] = React.useState(() => { try { const v = localStorage.getItem(MYKIDS_OPEN_KEY); return v === null ? true : v === '1'; } catch (e) { return true; } });
  const [, setTick] = React.useState(0);
  // ⚠ THE ARRIVAL IS HELD HERE, NOT IN THE SECTION THAT DRAWS IT, AND THAT IS NOT TIDINESS.
  // WereHereSection is rendered as `{open ? <WereHereSection/> : null}`, so collapsing this card UNMOUNTS it
  // and React throws its state away. Held down there, the tap that puts the code away — which is the entire
  // point of the fold — was also the tap that erased the record of the arrival. Re-opening then drew the
  // untouched "We're here" button, and a second tap on a relay that happened to be unreachable told a parent
  // "that was turned away, take them to the desk" about an arrival ALREADY ON THE WORKER'S SCREEN. That is
  // device finding F1's harm, reintroduced through a different door; found by audit of 23f7200.
  // This card survives the fold, so the arrival does.
  // ⚠ THE STATE IS THE TRUTH AND THE STORE IS A MIRROR. Reading FROM the store instead would mean a full or
  // refused localStorage leaves a parent with no square AT THE MOMENT OF THE TAP — strictly worse than the
  // bug. `setArrivalOutcome` returns false rather than throwing, and this card carries on regardless.
  // ⚠ `forChurch` AND `forMe` TRAVEL WITH THE ANSWER, and the guard below is why. Without them the card
  // could only ask "is there an answer?", never "whose, and for which church?" — so once anything had been
  // tapped the re-read was dead for the life of the card. Found by audit 2026-09-14.
  const [arr, setArr] = React.useState({ busy: false, res: null, forSession: '', forChurch: '', forMe: '' });
  // ⚠ RE-READ WHENEVER IT BECOMES READABLE, NOT ONCE AT MOUNT — and the difference is the door a parent
  // actually uses. A `useState` initialiser fixed the TAB SWITCH and not the RESTART: reading the store
  // needs both the church npub AND `_mePub()`, and at a cold start neither exists yet. `createRoot().render()`
  // is synchronous, while `deriveFromIdentity` sets `Fellowship.myPubkey` after two awaits — on native a
  // dynamic import of secure storage plus a bridge round trip, which memory records deferred for MINUTES on
  // a sleeping screen. That is exactly the parent's case: phone in a pocket, opened at the door. And
  // `ctx.church` is null while `lockNow()` holds, which it does whenever a PIN is set and the pubkey has not
  // landed. So the initialiser read an empty store and nothing ever looked again. Found by audit 2026-09-13.
  //
  // ⚠ KEYED ON THE TWO VALUES THAT ARRIVE LATE, so this runs the moment either turns up — and again on a
  // CHURCH SWITCH, which does not remount this card (`screens.today` carries no `key`), so a mount-time read
  // would never see the new church's record.
  const npForArr = (ctx && ctx.church && ctx.church.npub) || '';
  const meForArr = (window.Fellowship && window.Fellowship.myPubkey) || '';
  React.useEffect(() => {
    // ⚠ `meForArr` EARNS ITS PLACE IN THE DEPS, NOT IN THIS LINE. Measured: removing it from the guard
    // changes nothing — `arrivalOutcome` goes through `_kidSlot`, which returns '' without a member, so the
    // read already answers null and the state is left alone. Removing it from the DEPS below is what breaks
    // the restart, because nothing then re-runs when identity lands. Kept here as belt-and-braces; if you
    // are looking for the load-bearing half, it is the dependency array.
    if (!npForArr || !meForArr) return;
    let o = null;
    try { const F = window.Fellowship; o = (F && F.arrivalOutcome) ? F.arrivalOutcome(npForArr) : null; } catch (e) { o = null; }
    // ⚠ NEVER CLOBBER THIS PERSON'S OWN LIVE ANSWER — AND NEVER KEEP SOMEBODY ELSE'S.
    // The first half is why the guard exists: a tap in flight is newer than anything on disk, and a late
    // identity event must not overwrite an answer the parent has just given.
    // The second half is what it was missing. It asked only "is there an answer?", so after ANY tap the
    // re-read was dead for the life of the card — and this card is not remounted when the church changes
    // (`screens.today` carries no `key`) or when a second member signs in on the same phone. Measured: the
    // new person was shown a square built from THEIR key for an arrival they never made, with no button
    // left to tap, and the worker scanning it got "nobody with that code has said they're at this door".
    // Now the answer carries whose it is, so "keep" means "keep MINE, for THIS church".
    setArr(cur => {
      // ⚠ THE PERSON HALF IS THE LOAD-BEARING ONE; THE CHURCH HALF IS DEFENSIVE. Measured by sabotage:
      // dropping `forMe` fails the second-person test, dropping `forChurch` fails nothing. That is not
      // because the church case is fine — it is because `landed` already requires the answer's session to
      // be the session in window, and two churches never share a session id, so a kept foreign answer
      // cannot paint a square. It only costs this person their OWN stored answer at the second church, so
      // they tap again and the worker sees a duplicate line. Mild, and worth closing anyway: the guard
      // should mean what it says, and a future change to `landed` must not silently make this load-bearing.
      const mine = cur.forChurch === npForArr && cur.forMe === meForArr;
      if (mine && (cur.busy || cur.res || cur.forSession)) return cur;
      return o ? { busy: false, res: { ok: o.ok, reason: o.reason }, forSession: o.session, forChurch: npForArr, forMe: meForArr }
               : { busy: false, res: null, forSession: '', forChurch: npForArr, forMe: meForArr };
    });
  }, [npForArr, meForArr]);
  const toggle = () => { const v = !open; setOpen(v); try { localStorage.setItem(MYKIDS_OPEN_KEY, v ? '1' : '0'); } catch (e) {} };
  const offers = wereHereOffers(ctx);
  // TWO REASONS TO LOOK AGAIN, AND ONLY ONE OF THEM COSTS ANYTHING. Both moved up from WereHereSection when
  // that became a fold inside this card: a timer INSIDE the fold cannot redraw a card that has already
  // returned null.
  //
  // The LISTENER is always armed and is free: the settings sheet and this card are two React trees over one
  // localStorage, so without it a member could tick "I bring children to church" and find nothing here until
  // the next cold start — the silent-blank shape this codebase keeps paying for.
  //
  // ⚠ THE TIMER IS ARMED ONLY FOR A MEMBER WHO ACTUALLY BRINGS CHILDREN, and that condition is the whole
  // point. This card is mounted on Today for EVERY member of every church — it returns null for almost all
  // of them — so an unconditional interval is a sixty-second wakeup, for ever, on the phone of everybody who
  // has nothing to do with children's work. That is a battery cost for the audience this product is built
  // for, and it also hangs `node --test`: miniReact runs no cleanups, so one live interval keeps the event
  // loop alive and every existing test that renders TodayScreen never exits.
  //
  // ⚠ AND IT IS ARMED ON THE NAMES, NOT ON `offers` — `offers` is already false out of window, so gating the
  // timer on it would be a timer that can only ever run once it is no longer needed, and a service coming
  // into window while the app is open would never appear. `brings` is the honest condition.
  const brings = wereHereNames(ctx).length > 0;
  React.useEffect(() => {
    const h = () => setTick(n => n + 1);
    window.addEventListener('trinity-mykids', h);
    const t = brings ? setInterval(h, WEREHERE_WINDOW_TICK) : 0;
    return () => { window.removeEventListener('trinity-mykids', h); if (t) clearInterval(t); };
  }, [brings]);
  const mine = (ctx && ctx.myChildren) || {};
  const kids = Array.isArray(mine.children) ? mine.children : [];
  const askAtDesk = Number(mine.askAtDesk) || 0;
  // ⚠ WHAT IS LEFT TO ANNOUNCE. `offers` knows only "this member brings children and a service is in window";
  // it does not know that those children are already in a room. Shut, that put "Open this to check Milo and
  // Ivy in" directly under "Your children at church · 2", with both pickup codes behind the fold — one line
  // contradicting the next. Found by audit of 23f7200.
  //
  // MATCHED ON THE NAME, WHICH IS THE ONLY LINK THERE IS: the phone's list is what the member typed and the
  // record's is what a worker confirmed, and nothing joins them but the word. So it is deliberately the SAFE
  // direction — a name that does not match leaves the child listed as still to announce, and the worst case
  // is the offer this already made. A wrongly SUPPRESSED name would be a parent at a door who cannot say
  // they are there, which is worse, and needs an identical name to happen. Rows written by a worker's own
  // phone carry no child name at all (a known gap), so they simply do not match, and fall the safe way.
  // `mine.children` is already time-boxed to MYKIDS_WINDOW around now, so last Sunday cannot suppress this one.
  // ⚠ SCOPED TO THE SESSION IN WINDOW, and the first version was not. `myChildren` spans MYKIDS_WINDOW
  // (26h, chosen to cover a morning and an afternoon off one session), so an unscoped filter counted the
  // NINE O'CLOCK check-in at the ELEVEN O'CLOCK door: measured, 0 arrival buttons at the second service,
  // with the shut-header line gone too, so nothing on screen said check-in was live at all. That is the
  // "parent at a door who cannot say they are there" direction, which DOMAIN.md forbids outright ("do not
  // block"). `landed` three lines below is session-pinned for exactly this reason; this now matches it.
  //
  // ⚠ A ROW WITH NO SESSION NEVER SUPPRESSES. Unknown is not "present". `checkinSessionOf` returns '' when
  // the tag is absent, and `_encCleartextTags` deliberately publishes a sessionless record when a church
  // has more than one service today and the worker picked none.
  //
  // ⚠ LATENT TRAP, recorded because this fix now DEPENDS on it: service documents project only
  // {id,date,time,name}, so the envelope's `svc.session || svc.id` is always `svc.id`, and
  // `arrivalSessionNow` returns `String(s.id)`. The two id spaces agree TODAY. The day a service gains a
  // `session` field they diverge silently — and the symptom is this exact defect coming back.
  const sid = (offers && offers.now && offers.now.session) || '';
  const inARoom = new Set(kids.filter(k => k && !k.out && k.session && k.session === sid).map(k => String(k.childName || '').trim().toLowerCase()).filter(Boolean));
  const stillToBring = offers ? offers.names.filter(n => !inARoom.has(String(n || '').trim().toLowerCase())) : [];
  // NOTHING TO SAY, SO NOTHING IS SAID. Not "no children checked in" — see the dead-end note above. This is
  // also the state of every member of the congregation who has nothing to do with check-in, which is most of
  // them, on every Sunday.
  //
  // ⚠ `offers` IS THE THIRD CONDITION AND IT IS NOT OPTIONAL. A parent walking up to a door has no children
  // checked in yet and nothing at the desk — 0 and 0 — so without it this card is absent at exactly the
  // moment the arrival button inside it is the only thing they want. That is what it was a separate card for
  // until 2026-09-12.
  if (!kids.length && !askAtDesk && !offers) return null;
  return (
    <div style={{ borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', overflow: 'hidden', marginBottom: 22, animation: 'trinityFade .5s ease both' }}>
      {/* COLLAPSIBLE, AND IT OPENS BY DEFAULT — owner request 2026-09-11. Same shape as CareSection above:
          a header button, a chevron, and the choice remembered. The default is the load-bearing part: this
          card exists so a parent can hold a pickup code up at a door, and a code behind one more tap is a
          parent fumbling at the one moment it is needed. So `true` when nothing is stored, and only a member
          who has deliberately closed it gets it closed.
          THE COUNT IS IN THE HEADER FOR THE SAME REASON. Collapsed, this card would otherwise be a title
          with nothing behind it, and a child checked in while it is shut would change nothing a parent could
          see — the silent-blank shape this codebase keeps paying for. The number moves whether it is open or
          not. */}
      <button onClick={toggle} aria-expanded={open}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 11, padding: '13px 15px', border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)' }}>
        <div style={{ width: 34, height: 34, borderRadius: 10, flexShrink: 0, background: 'color-mix(in oklab, var(--sage) 16%, var(--surface))', color: 'var(--sage)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="child" size={18} /></div>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, lineHeight: 1.1, color: 'var(--ink)' }}>
            Your children at church{kids.length ? <span style={{ color: 'var(--ink-3)', fontWeight: 600 }}> · {kids.length}</span> : null}
          </span>
          {/* Shut, with a child the desk holds no copy of, this is the only thing that would tell a parent to
              go and ask. It says so in the header rather than only inside the fold. */}
          {!open && askAtDesk > 0 ? <span style={{ display: 'block', fontSize: 12, color: 'var(--ink-3)', marginTop: 2, lineHeight: 1.35 }}>Ask the worker for {askAtDesk === 1 ? 'a pickup code' : askAtDesk + ' pickup codes'}</span> : null}
          {/* SHUT, WITH A SERVICE IN WINDOW, THIS IS THE ONLY THING ON SCREEN THAT SAYS CHECK-IN IS LIVE — and
              the code is now BEHIND this fold, so a parent who shut it last Sunday would otherwise stand at a
              door looking at a title. Same rule as the line above it: what is behind the fold is said in the
              header, whether the fold is open or not. */}
          {!open && stillToBring.length ? <span style={{ display: 'block', fontSize: 12, color: 'var(--sage)', fontWeight: 700, marginTop: 2, lineHeight: 1.35 }}>Open this to check {stillToBring.join(' and ')} in</span> : null}
        </span>
        <Icon name={open ? 'chevU' : 'chevD'} size={17} color="var(--ink-3)" />
      </button>
      {/* FIRST IN THE FOLD, AND THAT ORDER IS THE WALK: a parent opens this at the door, with nobody checked
          in yet, and the arrival button is what they came for. Once the children are in, the rows below it
          are what they come back to — and by then this section has gone (the arrival window closes) or is
          showing the square the worker asked for. */}
      {/* ⚠ `stillToBring` IS NOT PASSED DOWN, AND THAT IS THE FIX. It was, and an empty list then emptied the
          door control itself — the section returned null and a parent had nothing to tap. The filter exists
          for ONE thing: the shut header must not say "check them in" over their own pickup codes. That is a
          WORDING problem, and it must never be traded against a safety one. The section always offers every
          child this phone knows, so its heading, its aria-label and the square's payload agree by
          construction rather than by three rules that can drift apart. */}
      {open ? <WereHereSection ctx={ctx} arr={arr} setArr={setArr} /> : null}
      {open ? kids.map(k => (
        <div key={k.id} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '11px 15px', borderTop: '1px solid var(--line)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, lineHeight: 1.15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.childName || 'Name not in this copy'}</div>
            {/* COLLECTED — and it arrives as a document a parent can read, never as a record going away. A
                guardian is never served a tombstone, so without the release this row could never change. */}
            {k.out ? <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600, marginTop: 2 }}>Checked out{tdyClock(k.out) ? ' · ' + tdyClock(k.out) : ''}{k.manual ? ' · by hand' : ''}</div> : null}
          </div>
          {k.out ? null : k.code ? (
            <div style={{ flexShrink: 0, textAlign: 'right' }}>
              <div style={{ fontSize: 10.5, color: 'var(--ink-3)', fontWeight: 700, letterSpacing: '0.5px', textTransform: 'uppercase' }}>Pickup code</div>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20, letterSpacing: '2px', color: 'var(--ink)' }}>{k.code}</div>
            </div>
          ) : (
            /* A COPY WITH NO CODE IN IT IS NOT A CHILD WITH NO CODE. The same words the worker's row uses. */
            <span style={{ flexShrink: 0, fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>No pickup code for this child</span>
          )}
        </div>
      )) : null}
      {/* SERVED, AND THIS PHONE HOLDS NO COPY OF IT. The walk-up at the desk, the dead phone, the record
          written before the guardian copy shipped. It says so AT ONCE — subscribeMyChildrenCheckins counts
          this from the first event rather than at EOSE — because a parent standing at a door is the person
          least able to wait on a spinner that never resolves, and a blank screen is the worst of the three
          things this card can be. */}
      {open && askAtDesk > 0 ? (
        <div style={{ borderTop: '1px solid var(--line)', padding: '12px 15px', fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
          Checked in at the desk? Ask the worker for the pickup code.
        </div>
      ) : null}
    </div>
  );
}

// ════════ "WE'RE HERE" — THE PARENT'S HALF OF THE NO-TYPING DESIGN ═════════════════════════════════════
// §3b of reference/PLAN-CHECKIN-NO-TYPING-2026-09-11.md, the accepted design. Two taps at a door: say you
// are here, then hold up the square. The square carries `{ v:1, g:<your pubkey>, c:[names] }` — NO KEY
// MATERIAL AND NO SECRET — and the worker's phone matches `g` against the SIGNED arrivals for her own
// session, so the name she confirms the pairing against is rendered from that signature and never from this
// QR. That is the one rule that makes a photographed or forged square safe, and it lives on HER screen.
//
// ── IT IS NEVER REQUIRED, AND THAT IS DOMAIN.md, NOT A HEDGE ─────────────────────────────────────────────
// "Do not block." A family with no app, a flat battery, a grandparent, a refused arrival, a phone with no
// camera at the other end — every one of those still reaches a worker who types a name, exactly as she did
// yesterday. Nothing on this card is a gate on a child getting into a room.
//
// ── WHY IT IS ABSENT FOR ALMOST EVERYBODY, ALMOST ALWAYS ─────────────────────────────────────────────────
// THREE conditions, all of them: the member ticked "I bring children to church" on their own phone, they
// typed at least one name, and `now` is inside the window of one of their church's own services. On six days
// out of seven, and for most of a congregation on the seventh, this renders NOTHING — the "no dead ends"
// finding from the parent persona of 2026-09-10, which established that the ABSENCE of check-in for people
// with nothing to do with it is correct.
//
// ⚠ WHAT IS DELIBERATELY NOT HERE: the steward's "children's work runs at this service" tick. It would
// decide WHEN this card appears, and it needs a console service editor that DOES NOT EXIST (services can be
// created and deleted, not edited). Without it the card shows for any service in window — and the relay
// still refuses an arrival when that session has no envelope, which the card reports in words. That is the
// honest fallback rather than a button that pretends.
const WEREHERE_WINDOW_TICK = 60000;   // re-ask "are we in window" once a minute; a service starts while the app is open
function WereHereSection({ ctx, arr, setArr }) {
  // ⚠ EVERY HOOK ABOVE THE `return null`, and they must stay there: this section renders nothing for most of
  // the congregation on most days, so a hook below the early return would run on some draws and not others
  // and React would throw the moment a service came into window. scripts/no-hook-after-an-early-return.
  // test.mjs is the guard.
  //
  // ⚠ THE MINUTE TICK IS NOT HERE ANY MORE — it moved to MyChildrenCard when these two became one card
  // (owner, 2026-09-12). It has to live in the component that decides whether there is a card on the screen
  // at all: a timer inside the fold cannot redraw a parent that has already returned null, so a service
  // coming into window while the app is open would have changed nothing a parent could see.
  // ⚠ NO STATE OF ITS OWN, AND THAT IS THE FIX FOR THE WORST THING THE FOLD DID. See the note on `arr` in
  // MyChildrenCard: this component is unmounted by the collapse, so anything it held was thrown away, and
  // a landed arrival came back as an untouched button that could then report itself refused. The card above
  // holds it and hands it down.
  const busy = !!(arr && arr.busy), res = (arr && arr.res) || null, arrivedFor = (arr && arr.forSession) || '';
  const F = window.Fellowship;
  const np = (ctx && ctx.church && ctx.church.npub) || '';
  // THE SAME ARITHMETIC THE CONSOLE MINTS THE KEY WITH AND THE RELAY ADMITS ON — imported, not re-derived,
  // and asked through the one predicate MyChildrenCard opened the card on. A session id IS a service id, and
  // every member is already served every service, so this is computed on this phone from documents it
  // already holds. Nothing is published to make the button appear.
  const offers = wereHereOffers(ctx);
  if (!offers) return null;
  // ⚠ THE NAMES DRAWN HERE ARE WHAT IS LEFT TO ANNOUNCE, not everyone this phone has ever listed. The card
  // computes it (see `stillToBring` there) because it needs the same answer for its shut header, and one
  // predicate with two callers is why `wereHereOffers` exists at all. Falls back to the full list rather
  // than to nothing: a missing prop must never be able to empty a door control.
  const names = offers.names;
  const now = offers.now;
  const landed = res && res.ok && arrivedFor === now.session;
  // "WE COULD NOT CONFIRM" IS NOT "THAT DID NOT SEND", and the difference is the whole of device finding F1
  // (reference/DEVICE-VERIFICATION-two-phone-2026-09-11.md): writeArrival reported {ok:false} TWICE on writes
  // that had SUCCEEDED, because _publishAny throws when nobody answers as well as when a relay refuses. So
  // `unconfirmed` keeps the square on screen and says it may well have arrived. Sending a parent to the desk
  // to report a failure that did not happen is its own harm.
  const unsure = res && !res.ok && res.reason === 'unconfirmed' && arrivedFor === now.session;
  // DRAWN ONLY ONCE THERE IS SOMETHING FOR IT TO MATCH. The worker's phone looks this code up among the live
  // arrivals for her session, so a square shown BEFORE the arrival is written is one she can only ever report
  // as unknown — and rendering the QR every draw is a few hundred modules of work for a picture nobody is
  // looking at. Both reasons point the same way: build it when it is wanted.
  //
  // ⚠ AND IT IS BUILT ONLY WHEN THE FOLD IS OPEN, because the fold is now the only thing between a parent and
  // this square: MyChildrenCard renders nothing of this section while it is shut. That is the whole of the
  // owner's ask — the code no longer sits open on Today for the rest of the morning.
  const qr = (landed || unsure) && F && F.arrivalQR ? F.arrivalQR(np) : '';
  // ⚠ GUARDED, AND NOT BECAUSE IT CAN OVERFLOW TODAY. qrcode-generator throws when a payload will not fit
  // any symbol version, measured at about 2331 bytes at this error-correction level; twelve names of forty
  // characters caps this payload at roughly 1118 even at four bytes a character, so it cannot reach that
  // now. The try/catch makes the safety independent of those two caps rather than conditional on them —
  // the app root is the only error boundary above Today, so a throw here blanks the whole screen, and a cap
  // somebody widens later must not be able to do that. No square is already a state this card words.
  let svg = '';
  try { svg = (qr && window.TrinityIdentity && window.TrinityIdentity.qrSVG) ? window.TrinityIdentity.qrSVG(qr) : ''; }
  catch (e) { svg = ''; }
  const say = async () => {
    if (busy) return;
    setArr({ busy: true, res: null, forSession: '', forChurch: np, forMe: (F && F.myPubkey) || '' });
    let r;
    // A BUTTON THAT DOES NOTHING AND SAYS NOTHING IS THE WORST OF THE THREE THINGS THIS CARD CAN BE. An
    // earlier version returned early when `ctx.checkinArrive` was missing, which on a shell that had not
    // finished loading is a parent tapping at a door with no response at all — "fix the control, not the
    // label", the other way round. A missing transport is a REFUSAL with a reason, worded like any other.
    try { r = (ctx && ctx.checkinArrive) ? await ctx.checkinArrive({ session: now.session }) : { ok: false, reason: 'unavailable' }; }
    catch (e) { r = { ok: false, reason: 'threw' }; }
    const out = r || { ok: false, reason: 'unavailable' };
    setArr({ busy: false, forSession: now.session, res: out, forChurch: np, forMe: (F && F.myPubkey) || '' });
    // WRITTEN ALONGSIDE, NEVER INSTEAD. A refusal is recorded too: "we tried and were turned away" is an
    // answer a parent coming back to this screen needs as much as a success, and re-tapping after a refusal
    // is exactly how the duplicate-arrival confusion starts.
    try { if (F && F.setArrivalOutcome) F.setArrivalOutcome(np, now.session, out); } catch (e) {}
  };
  return (
    <div style={{ borderTop: '1px solid var(--line)' }}>
      {/* THE SECTION STILL NAMES THE CHILDREN, and that is not a duplicate of the header above it. The header
          counts who is ALREADY IN A ROOM; this line names who this phone is about to bring, and on the walk
          up to the door those two lists are different — usually 0 and 2. */}
      <div style={{ padding: '12px 15px 0' }}>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14.5, lineHeight: 1.2, color: 'var(--ink)' }}>Bringing {names.join(' and ')} in?</div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 2, lineHeight: 1.35 }}>Tell the children’s room you’re at the door.</div>
      </div>
      {!landed && !unsure ? (
        <div style={{ padding: '11px 15px 13px', display: 'flex', alignItems: 'center', gap: 11 }}>
          <button onClick={say} disabled={busy}
            style={{ padding: '10px 18px', borderRadius: 12, border: 'none', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.5 : 1, background: 'var(--sage)', color: 'var(--on-accent, #fff)', fontFamily: 'var(--font-ui)', fontWeight: 800, fontSize: 14 }}>
            {busy ? 'Telling them…' : 'We’re here'}</button>
          {/* …AND IT IS ABOUT THE ROOM IN FRONT OF THEM. `arrivedFor` pins every one of these three states to
              the session they were answered for, so a refusal at nine o'clock is not still on screen over the
              eleven o'clock button. A church with two services is the case that makes it visible.
              ⚠ AND IT NAMES THE CLOCK ONLY FOR THE ONE REFUSAL A CLOCK CAN CAUSE. This branch was unreachable
              for as long as `err.refused` was dead code (fixed 2026-09-14), and the moment it started firing
              it began accusing the clock over EVERY refusal vocabulary. `ctx.clockIsWrong` is a MEASURED
              verdict — clockLooksWrong(), five minutes — and it is entirely independent of why the relay
              said no, so a member the church has deliberately BLOCKED, on a phone a few minutes out, read
              "your clock … is why that was turned away". A causal claim we had not established, about the
              one case where the truth is a person, not a setting.
              The comment below justified it with "the relay's refusals are byte-identical from here". That
              was true when it was written and is not now: `res.message` carries the relay's own words, so
              `auth-required` (which IS what a skewed clock produces — NIP-42 fails on it) is distinguishable
              from `blocked`, `invalid`, `restricted`, `error` and `rate-limited`. Named for auth-required,
              no cause named for the rest. Audit of the refusal fix, 2026-09-14.
              ⚠ A REHYDRATED OUTCOME CARRIES NO MESSAGE (setArrivalOutcome keeps ok + reason only), so a
              parent returning to this screen after a restart gets the no-cause wording. That is the right
              way round: it under-claims rather than accusing the wrong thing.

              ⚠ THE THIRD OUTCOME NAMES NO CAUSE IT HAS NOT MEASURED, and this sentence used to. It read
              "Your church hasn't opened a children's room for this service", which is only ONE of at least
              four things `refused` covers: _PUB_REFUSED matches /^(error|blocked|invalid|restricted|
              rate-limited|auth-required)/, so a phone whose clock is more than ten minutes out fails NIP-42
              and gets `auth-required`, an unauthenticated or PIN-locked socket gets `restricted`, and a
              member the church has BLOCKED gets `blocked`. All three rendered as the church's fault.
              That is the mistake scripts/a-refused-proof-does-not-accuse-the-clock-or-the-member.test.mjs
              exists for, one document over: the relay's refusals are byte-identical from here, so the
              MEASURED skew is the only honest discriminator the client has. Same rule, same shape — name
              the clock when it is measured wrong, and otherwise name no cause and point at a person. */}
          {res && !res.ok && arrivedFor === now.session ? (
            <span style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.35, color: 'var(--ink-2)' }}>
              {res.reason !== 'refused'
                ? 'That didn’t reach your church. Take them to the desk — they’ll be checked in there.'
                : (ctx && ctx.clockIsWrong && /^auth-required/i.test(String((res && res.message) || '')))
                  ? 'This phone’s clock is about ' + (ctx.clockSkewMins || 'a few') + ' minutes ' + (ctx.clockSkewAhead ? 'ahead of' : 'behind') + ' your church’s, which is why that was turned away. Take them to the desk — they’ll be checked in there.'
                  : 'That was turned away and we can’t tell why. Take them to the desk — they’ll be checked in there, and whoever runs the room can look into it afterwards.'}
            </span>
          ) : null}
        </div>
      ) : null}
      {landed || unsure ? (
        <div style={{ padding: '11px 15px 13px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 9 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)', lineHeight: 1.4, textAlign: 'center' }}>
            {unsure
              ? 'We couldn’t confirm that reached your church — it may well have. Show this to the children’s worker; if they can’t see you, the desk will check them in.'
              : 'Show this to the children’s worker.'}
          </div>
          {svg ? (
            <div role="img" aria-label={'Check-in code for ' + names.join(' and ')}
              style={{ width: 196, height: 196, background: '#fff', borderRadius: 14, padding: 9, boxSizing: 'border-box' }}
              dangerouslySetInnerHTML={{ __html: svg }} />
          ) : null}
          {/* NO SQUARE IS NOT A DEAD END. A phone with no QR renderer still has a parent standing at a door. */}
          {!svg ? <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.45, textAlign: 'center' }}>This phone can’t draw the code. Give the worker their names and they’ll check them in.</div> : null}
          <div style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.4, textAlign: 'center' }}>It carries their names and nothing else — no password, and nothing that opens anything.</div>
        </div>
      ) : null}
    </div>
  );
}
// The engine's answer, asked through one helper so the card has one thing to stub in a test and one thing to
// delete in a sabotage. Returns { session, name, from, until } or null.
function arrivalNow(F, services) {
  try { return (F && F.arrivalSessionNow) ? F.arrivalSessionNow(services) : null; } catch (e) { return null; }
}

// ⚠ ONE PREDICATE, TWO CALLERS, AND THAT IS WHY IT EXISTS. MyChildrenCard decides whether to render a card at
// all, and WereHereSection decides whether to put an arrival button inside it. Before the two were merged
// (owner, 2026-09-12: the QR "is open, and stays open" — put it inside the fold) they were two cards and
// could not disagree. Now they can: a fold that opens on a condition the section does not share is a parent
// tapping a header to find nothing behind it, which is this codebase's silent-blank shape.
//
// Three conditions, all of them — see the WereHereSection header for why each one is there.
// Returns { names, now } or null. Reads localStorage and the clock; writes nothing.
//
// Split in two because the MINUTE TIMER needs the first half WITHOUT the clock: a timer gated on "is a
// service in window" can only ever start once it is no longer needed. `wereHereNames` is the member's own
// answer — the two conditions they typed — and is what the timer is armed on.
function wereHereNames(ctx) {
  const F = window.Fellowship;
  const np = (ctx && ctx.church && ctx.church.npub) || '';
  const brings = !!(F && F.bringsChildren && np && F.bringsChildren(np));
  const names = (brings && F && F.myChildNames) ? F.myChildNames(np) : [];
  return Array.isArray(names) ? names : [];
}
// A PERSON THE CHURCH HAS MARKED AS A CHILD DOES NOT ANNOUNCE ARRIVAL (owner, 2026-09-30: "blocked fully for now,
// screen AND relay" — and "we may find that teens drop their younger siblings off", so this is ONE LINE to relax,
// here, with its engine twin in writeArrival and its relay twin in gateway.mjs accept()). CONFIRMED isMinor only,
// never ctx.minorState === 'maybe': a parent who cannot announce arrival at a door is the worse failure (this
// file's own header: "never required"), and the relay is the backstop for the unresolved window. It is the
// "marked as a child" mark for chat, NOT the check-in register's — those are two different lists.
function arrivalBlockedForMinor(ctx) { return !!(ctx && ctx.safeguard && ctx.safeguard.isMinor); }
function wereHereOffers(ctx) {
  if (arrivalBlockedForMinor(ctx)) return null;
  const names = wereHereNames(ctx);
  if (!names.length) return null;
  const now = (ctx && ctx.churchServices) ? arrivalNow(window.Fellowship, ctx.churchServices) : null;
  return now ? { names, now } : null;
}

function servingNewCount(ctx, seenTs) {
  // PER-CHURCH FEATURE VISIBILITY (church.features; default-on). The "something new" dot counts church events;
  // if the steward hid `calendar`, there are no event surfaces to open, so nothing counts toward the badge.
  if (ctx && ctx.church && ctx.church.features && ctx.church.features.calendar === false) return 0;
  const seen = Number(seenTs) || 0;
  if (!seen) return 0;   // no mark yet -> nothing is new. A member who joined a church with fifty events on
                         // its calendar this morning is not fifty things behind.
  const ids = new Set();
  for (const e of ((ctx && ctx.churchEvents) || [])) {
    if (!e || e._locked || !e.id) continue;
    if ((Number(e.ts) || 0) > seen) ids.add(e.id);
  }
  return ids.size;
}
const servingNewLabel = (n) => (n > SERV_NEW_CAP ? SERV_NEW_CAP + '+' : String(n));

// THE OTHER HALF OF THE SAME RULE, kept next to it so the two cannot drift apart: given everything this member
// is served (unexpanded — app/app.jsx holds the three source lists) and the current time in seconds, what does
// opening the card stamp? app/app.jsx's markServingSeen() calls this and writes the result; nothing else does.
//
// `now` on its own would leave a document published by a device whose clock runs fast counted for ever — a dot
// that survives being looked straight at. The newest visible ts on its own would not move at all for a member
// with nothing yet, so the mark would stay 0 and the first arrival would badge them. It is the maximum of the
// two. `_locked` entries are skipped because a sealed document carries the PUBLISHING device's created_at,
// which can sit ahead of this phone's clock: letting one set the mark would stamp past things not yet
// published and swallow them when they are.
function servingSeenStamp(events, nowSec) {
  let top = Number(nowSec) || 0;
  for (const e of (events || [])) {
    if (!e || e._locked) continue;
    const ts = Number(e.ts) || 0;
    if (ts > top) top = ts;
  }
  return top;
}

// A mark, not a demand: clay, not red; no sound, no push, no animation. Sits after the card's title.
function ServingNewDot({ n }) {
  if (!n) return null;
  const label = servingNewLabel(n);
  return (
    <span aria-label={(n === 1 ? 'one thing' : label + ' things') + ' the church has posted since you last looked'}
      title="New since you last opened this"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0, marginLeft: 7,
        color: 'var(--clay-ink)', fontSize: 11.5, fontWeight: 800, fontFamily: 'var(--font-ui)',
        verticalAlign: 'middle', lineHeight: 1.4, whiteSpace: 'nowrap' }}>
      <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--clay)', flexShrink: 0 }} />
      {label}
    </span>
  );
}

// THE VERSE CARD'S OWN QUOTE MARKS — only where the verse does not already carry one. Device round 2026-10-01: the
// BSB's Isaiah 40:8 ends with the closing quote of the speech that opens in 40:6, and the card added its own after
// it: "…stands forever.””". Each edge is decided on its own: an opening mark at the start (“ ‘ or a straight ")
// means the card adds no opening; a closing mark at the end (” ’ or ") means it adds no closing. A straight
// apostrophe does not count — at the edge of a verse it is likelier a contraction or possessive than a quote.
function votdQuoteMarks(text) {
  const t = String(text || '').trim();
  return { open: /^[“‘"]/.test(t) ? '' : '“', close: /[”’"]$/.test(t) ? '' : '”' };
}
// ── VERSE OF THE DAY: THE PICK, AS FUNCTIONS — shared by the card and the home-screen widget's table ─────────
// reference/PLAN-phone-widget-2026-11-16.html §4.
//
// The pool index is an ABSOLUTE local-calendar-day ordinal (days since 1970-01-01 of the LOCAL Y/M/D, taken as a
// UTC-midnight so it is stable within a local day at any clock time and under any summer-time change), modulo the
// pool. Owner 2026-12-08. It replaces `day-of-year % len`, which for a pool longer than 366 could only ever reach
// indices 1..366 and repeated on the same date every year. As a side effect the old summer-time 00:00-00:59
// "yesterday" quirk is gone: 00:30 on 1 July is now 1 July's verse, the same as at noon.
function votdDayPick(pool, date) {
  const epochDay = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 864e5);
  const len = pool.length;
  return pool[((epochDay % len) + len) % len];
}
// The pick in the member's active translation when that translation has the verse, else the pool's WEB text.
function votdInTranslation(pick, Bible) {
  // A refs-only pool entry has no `text`: '' (never undefined) until the Bible supplies it, so no consumer prints "undefined".
  let out = { ref: pick.ref, text: pick.text || '', version: 'WEB' };
  if (!Bible || !Bible.parseRef) return out;
  const loc = Bible.parseRef(pick.ref);
  if (!loc) return out;
  // A translation is consulted only when it LISTS this book (Bible.books() is book NUMBERS, as parseRef returns);
  // a draft/portion that lacks the book is skipped rather than read as empty. verseIn('' = active) reads one verse.
  const lists = (version) => { try { return !!(Bible.books && Bible.books(version).includes(loc.book)); } catch (e) { return false; } };
  const verseIn = (version) => {
    try { const rows = Bible.getVerses(loc.book, loc.chap, version); const row = rows && rows.find(v => String(v.v) === String(loc.verse)); return row ? row.text : ''; }
    catch (e) { return ''; }
  };
  // 1) the member's active translation, when loaded and listing this book
  if (Bible.loaded && lists(undefined)) { const t = verseIn(undefined); if (t) return { ref: pick.ref, text: t, version: Bible.activeVersion }; }
  // 2) the pool entry's own baked text (the original ~365 carry a WEB rendering; refs-only entries do not)
  if (pick.text) return { ref: pick.ref, text: pick.text, version: 'WEB' };
  // 3) DEVICE 2026-12-08: a refs-only verse has NO baked text, so when the active translation cannot supply it
  //    (a partial translation was active - a children's story bible with one book made EVERY refs-only verse
  //    render as a bare reference) fall back to any OTHER installed translation that lists and holds the verse,
  //    so the card shows scripture rather than just "Genesis 1:27".
  try {
    const vers = (Bible.versions ? Bible.versions() : []) || [];
    for (const vinfo of vers) {
      const ab = vinfo && (vinfo.abbr || vinfo);
      if (!ab || ab === Bible.activeVersion || !lists(ab)) continue;
      const t = verseIn(ab);
      if (t) return { ref: pick.ref, text: t, version: ab };
    }
  } catch (e) {}
  return out;
}
// The home-screen widget's text for ONE passage of the church's verse prompt, in the member's own translation.
// DEVICE 2026-11-17: a range ("1 Samuel 8:11-18") or a whole chapter ("Numbers 7") got NO text and the widget said
// "Tap to read", because votdInTranslation reads one verse. Here: a same-chapter range = its verses joined; a whole
// chapter = its opening verses; a range into the next chapter = its first verse to the end of that chapter. Capped
// at WIDGET_PASSAGE_MAX characters at a word boundary, ending in "…" (the widget truncates anyway, and this crosses
// the bridge into widget storage). '' when this phone's Bible lacks it — the widget then shows the reference alone.
const WIDGET_PASSAGE_MAX = 600;
function widgetPassageText(ref, Bible) {
  const loc = Bible && Bible.parseRef ? Bible.parseRef(ref) : null;
  if (!loc || !Bible.loaded || !Bible.books().includes(loc.book)) return '';
  const rows = Bible.getVerses(loc.book, loc.chap) || [];
  const num = v => parseInt(v, 10);
  let pick = rows;
  if (loc.verse != null) {
    const intoNextChapter = /[-\u2013\u2014]\s*\d+:\d+/.test(String(ref));
    const end = loc.verseEnd || (intoNextChapter ? Infinity : loc.verse);
    pick = rows.filter(r => num(r.v) >= loc.verse && num(r.v) <= end);
  }
  let out = '';
  for (const r of pick) {
    const t = String((r && r.text) || '').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    out = out ? out + ' ' + t : t;
    if (out.length > WIDGET_PASSAGE_MAX) break;
  }
  if (out.length > WIDGET_PASSAGE_MAX) {
    const cut = out.slice(0, WIDGET_PASSAGE_MAX - 1);
    const sp = cut.lastIndexOf(' ');
    out = (sp > WIDGET_PASSAGE_MAX / 2 ? cut.slice(0, sp) : cut).replace(/[\s,;:.]+$/, '') + '\u2026';
  }
  return out;
}
function votdLocalISO(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
// The widget's table: { 'YYYY-MM-DD': { ref, text, version } } for `days` local days from `from`. Each day is
// evaluated at LOCAL NOON through the card's own votdDayPick, so the widget shows what the card shows (see the
// finding above). `todayPick` (an "Another verse" pick, or null) replaces TODAY only — tomorrow on is the rule.
function votdWidgetDays(pool, Bible, from, days, todayPick) {
  const out = {};
  for (let i = 0; i < days; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, 12, 0, 0);
    const e = votdInTranslation(i === 0 && todayPick ? todayPick : votdDayPick(pool, d), Bible);
    // A refs-only verse before the Bible has loaded has no body: the native widget would draw it blank (WidgetStore
    // reads `text` verbatim). Say "Tap to read" instead — the same words the church-prompt path uses.
    out[votdLocalISO(d)] = e.text ? e : Object.assign({}, e, { text: 'Tap to read' });
  }
  return out;
}
// The native widget plugin (native/trinity-widget), or null on the web / iOS / an APK without it.
function trinityHomeWidget() {
  const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.TrinityWidget;
  return P || null;
}
// Per-session memory of the last verse-prompt probe, per church: { key, at } (audit F6 — probe at most hourly).
const homeWidgetProbed = {};
// Make the stored switch agree with the native provider's real state (audit F4). Shared by Today and the Settings
// switch (app/identity.jsx HomeWidgetToggle). `set` receives the native answer.
function homeWidgetReconcile(W, set) {
  if (!W || !W.status) return;
  try {
    Promise.resolve(W.status()).then(st => {
      if (!st || typeof st.enabled !== 'boolean') return;
      try { localStorage.setItem('trinityone.widget', st.enabled ? '1' : '0'); } catch (e) {}
      set(st.enabled);
    }).catch(() => {});
  } catch (e) {}
}
function homeWidgetIsOn() { try { return localStorage.getItem('trinityone.widget') === '1'; } catch (e) { return false; } }

function TodayScreen({ ctx }) {
  const D = window.TrinityData;
  const Bible = window.Bible;
  // The home-screen widget switch (Settings → HomeWidgetToggle) — re-read when it flips.
  const [widgetOn, setWidgetOn] = React.useState(homeWidgetIsOn);
  React.useEffect(() => { const h = () => setWidgetOn(homeWidgetIsOn()); window.addEventListener('trinity-widget-changed', h); return () => window.removeEventListener('trinity-widget-changed', h); }, []);
  // THE NATIVE SIDE IS THE TRUTH about whether the widget is on (audit F4): the stored flag can be lost (a restore)
  // while the provider is still enabled, and then the widget would sit on a frozen table. Ask once on mount.
  React.useEffect(() => { homeWidgetReconcile(trinityHomeWidget(), setWidgetOn); }, []);
  // U6: the pinned-sermon card can be dismissed (per sermon id, persisted) and stops saying "New" once it ages,
  // so it doesn't hold the prime Today slot forever. A newly-pinned sermon (different id) reappears.
  const [sermonSeen, setSermonSeen] = React.useState(() => { try { return localStorage.getItem('trinityone.sermon-seen') || ''; } catch { return ''; } });
  // Verse of the day — can be turned off entirely from Settings (trinityone.votd-off).
  const [votdOff, setVotdOff] = React.useState(() => { try { return localStorage.getItem('trinityone.votd-off') === '1'; } catch { return false; } });
  React.useEffect(() => { const h = (e) => setVotdOff(!!e.detail); window.addEventListener('votd-off-changed', h); return () => window.removeEventListener('votd-off-changed', h); }, []);
  // STARTS MINIMISED as a compact bar you tap to open (owner, 2026-09-01); the preference
  // persists, and an explicit choice outranks the default. The stored key tells the three cases apart:
  // ABSENT = never touched it (gets the new default, minimised), '0' = chose expanded, '1' = chose minimised.
  // Only the absent case moves, so no member's existing choice is discarded. `!== '0'` and not `!== '1'` is
  // deliberate: an unreadable or unrecognised value falls to the default, never to the old one.
  // DESKTOP (owner 2026-12-07): with no stored choice at all, the computer layout starts OPEN; the phone stays minimised.
  // Only the ABSENT key moves; '0' and '1' are a member's own choice and win on every layout.
  const [votdMin, setVotdMin] = React.useState(() => { try { const v = localStorage.getItem('trinityone.votd-min'); return (v === null && ctx.desktop) ? false : v !== '0'; } catch { return !ctx.desktop; } });
  const toggleVotd = () => setVotdMin(v => { const nv = !v; try { localStorage.setItem('trinityone.votd-min', nv ? '1' : '0'); } catch {} return nv; });
  // This phone's "another verse" pick, { day, ref } — validated where the verse is chosen, below.
  const [votdPick, setVotdPick] = React.useState(() => { try { return lsGet('trinityone.votd-pick', null); } catch (e) { return null; } });
  // "Your church is reading" folds to one line behind a chevron and remembers it (owner 2026-10-15). Its own key:
  // it is NOT the "What's happening" card's dismiss key and does not touch it.
  const [churchReadingFolded, setChurchReadingFolded] = useStateT(() => { try { return lsGet('trinityone.churchReadingFolded', false) === true; } catch (e) { return false; } });
  const toggleChurchReading = () => setChurchReadingFolded(v => { const nv = !v; try { lsSet('trinityone.churchReadingFolded', nv); } catch (e) {} return nv; });

  // ⚠ `now` IS STILL HERE FOR THE VERSE OF THE DAY, WHICH PICKS BY DAY-OF-YEAR. Deleting it with the
  // greeting below blanked the whole Today screen ("now is not defined") — the silent-blank shape, caught by
  // scripts/todays-header-fits-the-phone.test.mjs.
  const now = new Date();
  // ⚠ NO DATE AND NO GREETING. Both were here until 2026-09-12 and the owner asked for them off: a phone
  // already shows the date and the time on its own status bar, an inch above this line, and "Good morning"
  // is two lines of the most valuable space on the screen saying nothing a member did not know. What is left
  // in this column is the one thing only this app can tell them — which church they are looking at.
  // day-streak: +1 per consecutive calendar day the app is opened.
  // ⚠ NOTHING DRAWS `streak` ANY MORE (2026-10-09, see the header row below) — the count is still rolled
  // forward and still persisted, deliberately, because app/help-data.jsx promises a member it is being
  // kept and `trinityone.streak` has no other reader to migrate. Do not delete this as dead code without
  // deciding what happens to that promise; it is state with no surface, not a leftover.
  const [streak, setStreak] = useStateT(() => (lsGet('trinityone.streak', { count: 0 }).count) || 0);
  useEffectT(() => {
    // THE LOCAL DAY, not the UTC one. Both lines here read `toISOString()`, which is the UTC calendar day:
    // east of Greenwich it rolls over during the evening and west of it during the night, so a member could
    // open the app two evenings running and be told their streak had broken, or open it twice in one local
    // day and have it counted twice. Found by audit 2026-09-11 alongside the check-in date bug — the same
    // idiom, a smaller consequence. `todayISO()` is app/recur.jsx's shared helper, already used twice in
    // this file, and the "yesterday" half has to move with it or the comparison straddles two calendars.
    const today = todayISO();
    const s = lsGet('trinityone.streak', { count: 0, last: null });
    if (s.last === today) { setStreak(s.count); return; }
    const y = new Date(Date.now() - 864e5);
    const yest = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
    const count = s.last === yest ? (s.count || 0) + 1 : 1;
    lsSet('trinityone.streak', { count, last: today });
    setStreak(count);
  }, []);

  // verse of the day — rotate by day-of-year; render from the active translation when possible.
  // votdDayPick / votdInTranslation (above TodayScreen) are ALSO what builds the home-screen widget's table, so
  // the card and the widget cannot disagree.
  const dayPick = votdDayPick(D.VOTD_POOL, now);
  // "ANOTHER VERSE" (owner 2026-11-13): a tap swaps in a random pool verse, kept on THIS phone for the rest of
  // the day under trinityone.votd-pick = { day, ref }. The REF is stored, not an index, so a later edit of the
  // pool cannot shift a pick onto a different verse. It is trusted only when it is an object, its day is today
  // (local day) and its ref is still in the pool — anything else (a corrupt value, yesterday's pick, a verse
  // since removed) falls back to the day's verse. Nothing is deleted at midnight; yesterday's pick is ignored.
  const votdToday = (typeof todayISO === 'function') ? todayISO() : '';
  const pickedVerse = (votdPick && typeof votdPick === 'object' && votdToday && votdPick.day === votdToday)
    ? D.VOTD_POOL.find(p => p.ref === votdPick.ref) : null;
  const pick = pickedVerse || dayPick;
  // A random verse DIFFERENT from the one showing (an immediate repeat is skipped; A→B→A is allowed, which is
  // fine for "random"). stopPropagation: the card behind this button opens the verse in the Bible, and this tap
  // must not. If the write fails the pick still holds for this session through state.
  const anotherVerse = (e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    const pool = D.VOTD_POOL;
    if (!pool.some(p => p.ref !== pick.ref)) return;
    // Draw over the whole pool and draw again on the verse showing. Bounded: after 20 draws (only plausible
    // with a broken Math.random) take the next verse along, so a tap always changes the verse and never spins.
    // Day-scoped no-repeat ring (trinityone.votd-recent = { day, refs }, newest last, capped at 20): a draw is also
    // refused when its ref was shown earlier today. Advisory only — the widget reads votd-pick alone.
    let recent = [];
    try { const r = lsGet('trinityone.votd-recent', null); if (r && typeof r === 'object' && r.day === votdToday && Array.isArray(r.refs)) recent = r.refs.filter(x => typeof x === 'string'); } catch (err) {}
    const seen = new Set(recent.concat(pick.ref));
    const cap = Math.min(pool.length - 1, 20);
    let i = -1;
    for (let n = 0; n < 20; n++) { const j = Math.floor(Math.random() * pool.length) % pool.length; if (pool[j] && !seen.has(pool[j].ref)) { i = j; break; } }
    if (i < 0) {   // deterministic: the first verse along from the one showing that is not in the ring
      const at = pool.findIndex(p => p.ref === pick.ref);
      for (let k = 1; k <= pool.length; k++) { const j = (at + k) % pool.length; if (pool[j] && !seen.has(pool[j].ref)) { i = j; break; } }
    }
    if (i < 0) { recent = []; i = (pool.findIndex(p => p.ref === pick.ref) + 1) % pool.length; }   // whole pool seen: start the ring over
    const next = pool[i];
    const val = { day: votdToday, ref: next.ref };
    setVotdPick(val);
    try { lsSet('trinityone.votd-pick', val); } catch (err) {}
    try { lsSet('trinityone.votd-recent', { day: votdToday, refs: recent.concat(pick.ref).slice(-cap) }); } catch (err) {}
  };
  const votd = votdInTranslation(pick, Bible);
  // THE HOME-SCREEN WIDGET'S TABLE (reference/PLAN-phone-widget-2026-11-16.html §4). Only when the member has
  // switched the widget on in Settings (trinityone.widget = '1', HomeWidgetToggle in app/identity.jsx) and only
  // on the APK (the plugin is absent on the web and on iOS). Rewritten whenever what the card shows could have
  // changed: a new day, an "Another verse" pick (today's entry must match the card), a translation change.
  React.useEffect(() => {
    if (!widgetOn) return;
    const W = trinityHomeWidget();
    if (!W || !W.publishVotd) return;
    try { Promise.resolve(W.publishVotd({ days: votdWidgetDays(D.VOTD_POOL, Bible, now, 60, pickedVerse) })).catch(() => {}); } catch (e) {}
  }, [widgetOn, votdToday, votd.ref, votd.text, votd.version]);   // eslint-disable-line
  const votdQ = votdQuoteMarks(votd.text);
  // THE HEART files the verse under a "Favourites" tag, keyed by the CANONICAL key ("43.3.16"), the one the
  // reader and Library match on, not votd.ref ("John 3:16"), which the reader would never light up. Filled =
  // bookmarked AND tagged Favourites. Un-favouriting keeps a bookmark that has other tags, drops one that has none.
  // No resolvable reference, no heart.
  // The verse ACTUALLY SHOWN (votd.ref === pick.ref — the day's verse, or an "Another verse" pick). The widget branch
  // moved the translation lookup into votdInTranslation(), which used to leave this local behind; parse it here.
  const vloc = Bible.parseRef(votd.ref);
  const votdKey = (vloc && vloc.verse != null) ? Bible.refKey(vloc, vloc.verse) : null;
  // An OLD-spelling bookmark ("John 3:16", saved before keys were canonical) is the same verse: match on the
  // canonical form like the reader does, then operate on THAT item's own stored id, never a second copy.
  const votdCanon = (r) => { const s = String(r == null ? '' : r); if (/^\d+\.\d+\.\d+$/.test(s)) return s; try { const q = Bible.parseRef(s); if (q && q.verse != null) return Bible.refKey(q, q.verse); } catch (err) {} return s; };
  const votdItems = votdKey ? (ctx.bookmarkItems || []).filter(b => b && (votdCanon(b.ref) === votdKey || votdCanon(b.id) === votdKey)) : [];
  const votdItem = votdItems.find(b => Array.isArray(b.tags) && b.tags.includes('Favourites')) || votdItems[0] || null;
  const votdId = votdItem ? votdItem.id : votdKey;
  const votdTags = (votdItem && votdItem.tags) || [];
  const votdSaved = !!votdItem && votdTags.includes('Favourites');
  const votdHeart = (e) => {
    e.stopPropagation();
    if (!votdKey) return;
    if (votdSaved) {
      const rest = votdTags.filter(t => t !== 'Favourites');
      if (rest.length) ctx.setBookmarkTags(votdId, rest); else ctx.toggleBookmark(votdId);
      ctx.toast('Removed from Favourites');
    } else {
      if (!votdItem) ctx.toggleBookmark(votdKey);
      ctx.setBookmarkTags(votdId, [...votdTags, 'Favourites']);
      ctx.toast('Added to Favourites');
    }
  };
  // TAPPING THE CARD OPENS THE VERSE IN THE BIBLE (owner 2026-11-17; it used to open the share sheet, which now has
  // its own Share button on the card). The verse ACTUALLY SHOWN (vloc, from votd.ref, so an "Another verse" pick
  // too), at that verse, in the active translation. Same rule as votdInTranslation: when the parse fails, has no
  // verse, no Bible is loaded or the active one lacks the book, open the reader where it is (never a dead tap,
  // never the share sheet). A church that has turned the Bible tab off (features.read === false, the same
  // church.features the tab bar reads) gets NO navigation: gotoRef would set tab 'read' and app.jsx's tab guard
  // would bounce straight back to Today. Owner decision 2026-11-17: then the card tap does nothing.
  const votdReadOn = !(ctx.church && ctx.church.features && ctx.church.features.read === false);
  const openVotd = (e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    if (!votdReadOn) return;
    if (vloc && vloc.verse != null && Bible.loaded && Bible.books().includes(vloc.book)) ctx.gotoRef(vloc.book, vloc.chap, vloc.verse);
    else ctx.openReader();
  };
  const shareVotd = (e) => { if (e && e.stopPropagation) e.stopPropagation(); ctx.openShareSheet(votd); };
  // THE CHURCH'S MAIN COLOUR (owner 2026-11-12) paints the verse-of-the-day and featured-sermon cards. Unset,
  // each card keeps its exact clay gradient and white ink.
  const mainC = (typeof churchMainColor === 'function') ? churchMainColor(ctx.church) : null;
  const onMain = mainC ? churchOnColor(mainC) : '#fff';
  const cardC = (typeof churchCardColor === 'function') ? churchCardColor(ctx.church) : null;
  const onCard = cardC ? churchOnColor(cardC) : '#fff';

  // church verse prompt — a steward pushed a specific verse for all members
  const [versePrompt, setVersePrompt] = React.useState(null);
  const [vpTick, setVpTick] = React.useState(0);
  React.useEffect(() => {
    if (!window.Fellowship || !window.Fellowship.subscribeChurchVersePrompt || !ctx.churchNpub) return;
    return window.Fellowship.subscribeChurchVersePrompt(ctx.churchNpub, setVersePrompt);
  }, [ctx.churchNpub]);

  // resolve active schedule entries — show all verses whose scheduled time has passed
  const vpNow = Math.floor(Date.now() / 1000);
  const vpSchedule = (versePrompt && Array.isArray(versePrompt.schedule)) ? versePrompt.schedule : [];
  let vpVisible = false;
  let vpActiveRef = '';
  let vpActiveNote = '';
  if (vpSchedule.length > 0) {
    const past = vpSchedule.filter(function(s) { return s.at <= vpNow; }).sort(function(a, b) { return a.at - b.at; });
    if (past.length > 0) {
      vpVisible = true;
      vpActiveRef = past.map(function(s) { return s.ref; }).filter(Boolean).join('; ');
      vpActiveNote = past[past.length - 1].note || (versePrompt ? versePrompt.note : '');
    }
  } else if (versePrompt) {
    vpVisible = true;
    vpActiveRef = versePrompt.ref || '';
    vpActiveNote = versePrompt.note || '';
  }

  // timer: reveal the next scheduled entry when its time arrives
  React.useEffect(() => {
    if (!versePrompt || vpSchedule.length === 0) return;
    const future = vpSchedule.filter(function(s) { return s.at > Math.floor(Date.now() / 1000); });
    if (future.length === 0) return;
    const next = future.reduce(function(a, b) { return a.at < b.at ? a : b; });
    const ms = (next.at - Math.floor(Date.now() / 1000)) * 1000 + 500;
    if (ms > 86400000) return;
    const tid = setTimeout(function() { setVpTick(function(n) { return n + 1; }); }, ms);
    return function() { clearTimeout(tid); };
  }, [versePrompt, vpTick]);

  const vpRefs = vpActiveRef ? vpActiveRef.split('; ').filter(Boolean) : [];
  const vpPages = vpRefs.map(function(ref) {
    var text = ref, version = '';
    if (Bible.loaded) {
      var vl = Bible.parseRef(ref);
      if (vl && Bible.books().includes(vl.book)) {
        var vr = Bible.getVerses(vl.book, vl.chap).find(function(v) { return String(v.v) === String(vl.verse); });
        if (vr) { text = vr.text; version = Bible.activeVersion; }
      }
    }
    return { ref: ref, text: text, version: version };
  });
  const [vpIdx, setVpIdx] = React.useState(0);
  const vpTouchRef = React.useRef(null);
  const vpPage = vpPages[vpIdx] || vpPages[0] || null;
  let vpText = vpPage ? vpPage.text : '';
  let vpVersion = vpPage ? vpPage.version : '';

  // continue reading — from the live reading location
  const loc = ctx.loc;
  const contName = loc ? Bible.bookName(loc.book) : 'Genesis';
  const contAbbr = loc ? Bible.bookAbbr(loc.book) : 'Gen';
  const contChap = loc ? loc.chap : 1;
  const contMax = loc ? Bible.maxChapter(loc.book) : 1;
  const contPct = contMax ? contChap / contMax : 0;
  // Keep reading: up to 4 EARLIER places (the live one is the main row), from the history app.jsx writes.
  // Open on a computer (the webapp has the room for it); collapsed on a phone so the card stays compact (owner 2026-12-11).
  const [histOpen, setHistOpen] = React.useState(() => !!ctx.desktop);
  const histOthers = (() => {
    let h = []; try { h = lsGet('trinityone.readHistory.' + String(Bible.activeVersion || ''), []); } catch (e) {}
    if (!Array.isArray(h)) return [];
    return h.filter(e => e && Bible.bookName(e.book) && !(loc && Number(e.book) === Number(loc.book) && Number(e.chap) === Number(loc.chap))).slice(0, 4);
  })();

  // active reading plan — from real persisted progress
  // the plan read MOST RECENTLY (built-in or church-uploaded); ties / no stamp (older data) fall back to most days done; John only when nothing is started
  const _last = ctx.planLast || {};
  const _prog = (p) => (ctx.planProgress[p.id] || []).length;
  const started = (D.PLANS || []).concat(ctx.churchPlans || [], ctx.myPlans || []).filter(p => p && p.days && _prog(p) > 0);
  const plan = started.sort((a, b) => ((_last[b.id] || 0) - (_last[a.id] || 0)) || (_prog(b) - _prog(a)))[0] || null;   // owner 2026-10-19: no built-in fallback - a member who has started no plan sees no plan card
  const pDone = plan ? (ctx.planProgress[plan.id] || []).length : 0;
  const pDoneSet = new Set(plan ? (ctx.planProgress[plan.id] || []) : []);
  // how far along the plan line the marker sits: days done / days in the plan, as a percentage kept inside 0..100
  const planPct = plan && plan.len ? Math.round(Math.min(1, Math.max(0, pDone / plan.len)) * 10000) / 100 : 0;

  // am I being cared for right now? (a live care need names me as the recipient) → gentle banner near the top
  const _care = ctx.care || {};
  const _myPub = (_care.myPub || '').toLowerCase();
  const _careToday = todayISO();
  const myCareNeed = (_care.settings && _care.settings.enabled) ? (_care.needs || []).find(n => n.recipient && n.recipient.toLowerCase() === _myPub && (!n.endDate || n.endDate >= _careToday)) : null;
  const beingCaredFor = !!myCareNeed;
  // the recipient can dismiss the care banner with ✕; it snoozes until the need changes (new id or edited ts)
  const [careDismissTick, setCareDismissTick] = React.useState(0);
  const careBannerDismissed = React.useMemo(() => {
    if (!myCareNeed) return false;
    try { const d = JSON.parse(localStorage.getItem('trinityone.care.bannerDismiss') || 'null'); return !!(d && d.id === myCareNeed.id && d.ts === myCareNeed.ts); } catch { return false; }
  }, [myCareNeed && myCareNeed.id, myCareNeed && myCareNeed.ts, careDismissTick]);
  const dismissCareBanner = (e) => { if (e) e.stopPropagation(); try { if (myCareNeed) localStorage.setItem('trinityone.care.bannerDismiss', JSON.stringify({ id: myCareNeed.id, ts: myCareNeed.ts })); } catch {} if (ctx.toast) ctx.toast('Okay — this comes back if anything about your care changes.'); setCareDismissTick(t => t + 1); };
  const pNext = plan ? (plan.days.find(d => !pDoneSet.has(d.d)) || plan.days[plan.days.length - 1]) : null;

  // PER-CHURCH FEATURE VISIBILITY (church.features; default-on). A steward can hide the serving strip (`rota`)
  // and the reading-plan/devotional cards (`resources`) from the member app in Settings → Congregation
  // features. Unset means on, so an existing church is unchanged. The "What's happening" hub card is the member's
  // entry to the Serving overlay, so it shows while ANY of that overlay's sections is on (rota, calendar, care,
  // kids, a network tab) and hides when none is — an entry to an empty room is clutter. Its subtitle names only
  // the sections that are on. (Supersedes the earlier "deliberately always visible" rule.) The same gating is
  // repeated in ServingEntry (screens-chat.jsx); keep the two in step.
  const _tdFeat = (ctx.church && ctx.church.features) || {};
  const rotaOn = _tdFeat.rota !== false;
  const resourcesOn = _tdFeat.resources !== false;
  const calOn = _tdFeat.calendar !== false;
  const careOn = !!(ctx.care && ctx.care.settings && ctx.care.settings.enabled);
  const _tdReg = ctx.checkinRegister || {};
  const kidsOn = !!(_tdReg.cleared || _tdReg.notYet || _tdReg.withdrawn || (_tdReg.keysHeld > 0));
  const netOn = window.NETWORKS_ENABLED === true && (ctx.netTabs || []).length > 0;
  const anyHappening = rotaOn || calOn || careOn || kidsOn || netOn;
  // THE CHURCH'S PUBLIC VERSE PROMPT ON THE HOME-SCREEN WIDGET (reference/PLAN-phone-widget-2026-11-16.html §4b).
  // The widget fetches /public/<npub>/verse-prompt.json in the background with the app CLOSED, so what this hands
  // it — the church's npub and relay addresses — sits on the phone outside the app's lock. Hence:
  //   · only while the widget is on, a church is followed, the community is unlocked and Resources is on;
  //   · ADDRESSES: only Fellowship.widgetFeedBases(), i.e. relaysForChurch() after the admission gate (rule 10);
  //   · validUntil, which the native side enforces on its own: with no PIN, a week; with a PIN, only while
  //     "remember me" holds (its own expiry) — a PIN member without it gets NO prompt config, because the app
  //     is locked again at its next start and no code runs at that moment to clear the widget;
  //   · probe first: only a 200 configures the background fetch (a church that never switched it on is not
  //     polled), and anything else CLEARS it — which is also what a lock, a leave or a church switch does here.
  const widgetChurch = ctx.churchNpub || '';
  const widgetLocked = !!ctx.commLocked;
  const widgetHasPin = !!ctx.hasCommunityPin;
  const vpRefsKey = versePrompt ? [versePrompt.ref || ''].concat((versePrompt.schedule || []).map(s => (s && s.ref) || '')).join('|') : '';
  // RELAY ADMISSION OFTEN FINISHES AFTER TODAY HAS DRAWN (audit F6/F7): re-run when the admitted set changes, so the
  // widget is configured once a relay is proved, and its addresses are REWRITTEN when one is added or refused.
  const [relaysTick, setRelaysTick] = React.useState(0);
  React.useEffect(() => { const h = () => setRelaysTick(n => n + 1); window.addEventListener('trinity-relays-verified', h); return () => window.removeEventListener('trinity-relays-verified', h); }, []);
  // …and when the widget's church settings were cleared from ELSEWHERE (lock, "Ask for my PIN again", a church switch
  // — TrinityIdentity.widgetForgetChurch), the hourly throttle must not stop Today putting them back (audit re-check
  // R3: church A -> B -> A within the hour left A unwritten). Forget the throttle and run the writer again.
  React.useEffect(() => {
    const h = () => { for (const k of Object.keys(homeWidgetProbed)) delete homeWidgetProbed[k]; setRelaysTick(n => n + 1); };
    window.addEventListener('trinity-widget-forgot-church', h);
    return () => window.removeEventListener('trinity-widget-forgot-church', h);
  }, []);
  React.useEffect(() => {
    const W = trinityHomeWidget();
    if (!W || !W.publishPrompt || !W.clearPrompt) return;
    let cancelled = false;
    // A clear forgets the probe throttle too, so turning the widget back on (or unlocking) probes again at once —
    // except the "not shared anywhere" answer below, which keeps it (no reason to ask again within the hour).
    const clear = (keepThrottle) => { if (!keepThrottle) delete homeWidgetProbed[widgetChurch]; try { Promise.resolve(W.clearPrompt()).catch(() => {}); } catch (e) {} };
    if (!widgetOn || !widgetChurch || widgetLocked || !resourcesOn) { clear(); return; }
    (async () => {
      const F = window.Fellowship;
      const where = (F && F.widgetFeedBases) ? F.widgetFeedBases(widgetChurch) : null;
      const bases = (where && Array.isArray(where.bases)) ? where.bases.filter(b => /^https:\/\//i.test(String(b))) : [];
      if (!where || !where.npub || !bases.length) return;   // nothing admitted yet: write no address, keep what is there
      const nowS = Math.floor(Date.now() / 1000);
      let until = nowS + 7 * 86400;
      if (widgetHasPin) {
        try { until = Number(await window.TrinityIdentity.rememberedUntil()) || 0; } catch (e) { until = 0; }
        if (until <= nowS) { if (!cancelled) clear(); return; }
      }
      // A REFUSAL IS NOT SWALLOWED (2026-11-17): the native side refuses a config it could not keep (bad npub, a
      // validUntil that is not future unix seconds). Forget this hour's throttle so the next run asks again, and say
      // so in the log — before this, a config the native side dropped looked exactly like success.
      // A validUntil the native side cannot bound also CLEARS what it holds (audit L2 of eab4bf9b): a config that
      // cannot be bounded is never kept, and the previous one may name older relay addresses.
      const refused = (e) => {
        const cur = homeWidgetProbed[widgetChurch];
        if (cur && cur.key === probeKey) delete homeWidgetProbed[widgetChurch];
        const msg = (e && e.message) || String(e);
        try { console.warn('[widget] publishPrompt refused:', msg); } catch (_) {}
        if (/bad validUntil/.test(msg) && !cancelled) clear();
      };
      function publish(cached, texts) {
        try { Promise.resolve(W.publishPrompt({ npub: where.npub, bases, validUntil: until, texts, cached })).catch(refused); } catch (e) { refused(e); }
      }
      // The member's own translation for every passage the copy names, so the widget can show the words, not just
      // the reference. A passage this phone's Bible lacks is left out; the widget then shows the reference.
      const textsFor = (cached) => {
        const texts = {};
        const refs = String(cached.ref || '').split('; ').concat((Array.isArray(cached.schedule) ? cached.schedule : []).map(s => (s && s.ref) || ''));
        refs.map(r => String(r || '').trim()).filter(Boolean).forEach(r => { const t = widgetPassageText(r, Bible); if (t) texts[r] = t; });
        return texts;
      };
      const textsKeyOf = (texts) => String(Bible.activeVersion || '') + '|' + JSON.stringify(texts);
      // SMALL PIPES (audit F6): the same church, addresses and prompt are probed at most once an hour per session.
      const probeKey = where.npub + '|' + bases.join(',') + '|' + vpRefsKey;
      const last = homeWidgetProbed[widgetChurch];
      if (last && last.key === probeKey && nowS - last.at < 3600) {
        // DEVICE 2026-11-17: Today first runs BEFORE the Bible module has loaded, so the copy went out with texts {}
        // and this throttle then stopped the rewrite when Bible.loaded flipped — the widget said "Tap to read" for
        // the rest of the hour. The throttle is for the NETWORK: when only the texts would differ (the Bible loaded,
        // or the member changed translation), send ONLY the texts, with no second probe — through publishTexts, which
        // changes nothing but the texts of the stored config for this church (re-audit S1 of d6f0e32c: re-sending the
        // whole config put this session's copy back over a newer or withdrawn one the background job had stored).
        // An APK without publishTexts sends nothing here rather than the whole config.
        if (!last.copy || !W.publishTexts) return;
        const texts = textsFor(last.copy);
        const tk = textsKeyOf(texts);
        if (tk === last.textsKey) return;
        last.textsKey = tk;
        try {
          Promise.resolve(W.publishTexts({ npub: where.npub, texts }))
            .catch((e) => { if (last.textsKey === tk) last.textsKey = ''; try { console.warn('[widget] publishTexts refused:', (e && e.message) || e); } catch (_) {} });
        } catch (e) {}
        return;
      }
      // THE PROBE IS NATIVE (audit re-check R1). On the APK the webview's fetch goes through Capacitor's
      // https://localhost/_capacitor_http_interceptor_ proxy (CapacitorHttp is enabled), so this page can neither
      // refuse a redirect nor tell which address answered. TrinityWidget.probe runs the background job's own GET:
      // https only, no redirects, timed out, size-capped, refs-only. 'absent' = EVERY base answered 404 (audit F8).
      if (!W.probe) return;
      let res = null;
      try { res = await W.probe({ npub: where.npub, bases }); } catch (e) { res = null; }
      if (cancelled) return;
      const outcome = res && res.outcome;
      const cached = (outcome === 'found' && res.copy && typeof res.copy === 'object') ? res.copy : null;
      homeWidgetProbed[widgetChurch] = { key: probeKey, at: nowS };
      // Not shared anywhere -> clear (keep the hourly throttle). Unreachable / unknown -> leave what is there, bounded
      // by its validUntil, and ask again next time.
      if (!cached) { if (outcome === 'absent') clear(true); else delete homeWidgetProbed[widgetChurch]; return; }
      const texts = textsFor(cached);
      homeWidgetProbed[widgetChurch].copy = cached;
      homeWidgetProbed[widgetChurch].textsKey = textsKeyOf(texts);
      publish(cached, texts);
    })();
    return () => { cancelled = true; };
  }, [widgetOn, widgetChurch, widgetLocked, widgetHasPin, resourcesOn, vpRefsKey, Bible.loaded, Bible.activeVersion, relaysTick]);   // eslint-disable-line
  const churchDevo = (ctx.churchDevos || [])[0];   // latest real devotional the church shared (else hide the card)
  // serving: the member's next confirmed slot + any pending "can you serve?" asks
  const servNext = ctx.servNext;
  // (top bar sits just below the status bar; care + serving cards, then the verse — see the ScreenScroll top below)
  const servPendingN = (ctx.servPending || []).length;
  // "You're serving" strip can be dismissed with an X (owner 2026-10-15), snoozed per SLOT: a new or changed slot
  // changes the key and the strip returns. A pending "can you serve?" ask is never dismissable (hiding it = a
  // silent drop). Same key as ServingEntry in screens-chat.jsx so one X clears both surfaces.
  const [servDismissTick, setServDismissTick] = React.useState(0);
  const servKey = servNext ? [servNext.id || '', servNext.date || '', servNext.teamName || '', servNext.role || ''].join('|') : '';
  const servStripDismissed = React.useMemo(() => {
    if (!servKey) return false;
    try { return localStorage.getItem('trinityone.servStripDismiss') === servKey; } catch { return false; }
  }, [servKey, servDismissTick]);
  const dismissServStrip = (e) => { if (e) e.stopPropagation(); try { if (servKey) localStorage.setItem('trinityone.servStripDismiss', servKey); } catch {} setServDismissTick(t => t + 1); };
  // how many things the church has posted, that THIS member is served, since they last opened this card.
  // `ctx.servingSeenTs` is the per-church mark; app/app.jsx stamps it forward from ctx.openServing().
  const servNew = servingNewCount(ctx, ctx.servingSeenTs);
  const fmtServe = (d) => { try { return new Date(d + 'T00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }); } catch { return d; } };

  // THE HEADER CHEVRON (owner decisions 2026-11-16, PLAN-today-header-narrow). The row keeps the TrinityOne logo +
  // wordmark and the bell (with its unread dot); Search, Listen (only a church with an audio feed) and Dark/Light
  // fold behind ONE chevron at EVERY width, for every church. The open/Escape/outside-tap/focus rules are shared
  // with Community and live in app/header-more.jsx. The panel is rendered only while open and sits OUTSIDE the
  // header row (the row's text must stay exactly "TrinityOne" and one line tall: todays-header-fits-the-phone).
  const hm = useHeaderMore();
  // THE BELL IS A DROPDOWN ON A COMPUTER (owner 2026-12-08), and Search and Dark/Light are buttons in the row there, not behind the chevron. Everything
  // new is gated on ctx.desktop: a phone keeps the bell that opens the full-screen page and the chevron that holds Search, Listen and Dark/Light,
  // with exactly the props, tree and styles it had. The dropdown is NotifPopover (app/notif-popover.jsx), rendered only while open.
  // Crossing 900px remounts this screen in the real app (app.jsx draws the desktop shell and the phone shell as different trees), so the dropdown does
  // not survive a resize; the effect below only keeps `notifOpen` from outliving ctx.desktop in a tree that does NOT remount.
  const [notifOpen, setNotifOpen] = React.useState(false);
  const popOpen = notifOpen && !!ctx.desktop;
  React.useEffect(() => { if (!ctx.desktop && notifOpen) setNotifOpen(false); }, [ctx.desktop]);
  const closePop = () => setNotifOpen(false);
  // Escape and the X hand focus back to the bell; a press outside or a row that navigates must not steal it
  const dismissPop = () => { setNotifOpen(false); try { const b = document.querySelector('[data-notif-pop="bell"]'); if (b && b.focus) b.focus({ preventScroll: true }); } catch (e) {} };
  const darkAria = ctx.dark ? 'Switch to light mode' : 'Switch to dark mode';   // one string for the row button and the phone's chevron item
  const hmHasListen = !!(ctx.church && ctx.church.audioFeed);
  const hmShown = !ctx.desktop || hmHasListen;   // on a computer the chevron holds only Listen, so a church without it has no chevron at all

  // Desktop two-column Today: church content left, personal reading right (see TodayCols). One column on a phone, with no
  // church, or when the left column would be empty (no What's happening, no plans/devotionals, verse of the day off).
  // Resources "on" alone fills nothing: the left column only gets the pinned sermon card or the church reading (both drawn below under
  // resourcesOn), so those are what count, not the flag.
  const leftHasResources = resourcesOn && ((ctx.pinnedSermon && ctx.pinnedSermon.sha256 && sermonSeen !== ctx.pinnedSermon.id) || (vpPage && vpVisible));
  const twoCol = !!ctx.desktop && !!ctx.church && !(!anyHappening && !leftHasResources && votdOff);

  return (
    <ScreenScroll top="calc(env(safe-area-inset-top, 0px) + 8px)">
      <SafetyBanner ctx={ctx} />
      <RecoveryNudge ctx={ctx} />
      {/* desktop only: position + z-index so the open dropdown paints above the two columns below (the controls row's own animation makes a stacking context) */}
      <div style={{ marginBottom: 20, ...(ctx.desktop ? { position: 'relative', zIndex: 40 } : null) }}>
      <div style={{ display: 'flex', justifyContent: ctx.desktop ? 'flex-end' : 'space-between', alignItems: 'center', animation: 'trinityFade .5s ease both' }}>
        {/* the sidebar already carries the wordmark on a computer, so the row keeps only its controls there */}
        {!ctx.desktop && <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginRight: 16 }}>
          <svg viewBox="0 0 100 100" aria-label="TrinityOne" style={{ width: 28, height: 28, flexShrink: 0 }}>
            <path d="M81.2 67.9 A36 36 0 0 1 31.3 80.7" fill="none" stroke="var(--ink)" strokeWidth="7" strokeLinecap="round" />
            <path d="M18.8 68.0 A36 36 0 0 1 32.7 18.4" fill="none" stroke="var(--ink)" strokeWidth="7" strokeLinecap="round" />
            <path d="M49.9 14.0 A36 36 0 0 1 86.0 50.8" fill="none" stroke="var(--ink)" strokeWidth="7" strokeLinecap="round" />
            <circle cx="50" cy="50" r="6.5" fill="var(--gold)" />
          </svg>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 16, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--ink)' }}>Trinity<span style={{ color: 'var(--clay)' }}>One</span></div>
        </div>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {(() => {
            // 44px, the same target as the chevron beside it (it was 40)
            const hdrBtn = { width: 44, height: 44, borderRadius: 14, border: '1px solid var(--line)',
              background: 'var(--surface)', color: 'var(--ink)', cursor: 'pointer', boxShadow: 'var(--shadow)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' };
            const unread = (D.NOTIFICATIONS || []).some(n => n.unread) || (ctx.netUnread > 0);
            const dot = unread ? <span style={{ position: 'absolute', top: 11, right: 12, width: 7, height: 7, borderRadius: 999, background: 'var(--clay)', border: '1.5px solid var(--surface)' }} /> : null;
            if (!ctx.desktop) {
              return (
                <button onClick={ctx.openNotifications} aria-label="Notifications" style={hdrBtn}>
                  <Icon name="bell" size={19} />
                  {dot}
                </button>
              );
            }
            return (
              <React.Fragment>
                <span style={{ position: 'relative', display: 'flex' }}>
                  <button onClick={() => setNotifOpen(o => !o)} aria-label="Notifications" aria-haspopup="dialog" aria-expanded={popOpen}
                    aria-controls={popOpen ? 'notif-pop' : undefined} data-notif-pop="bell" style={hdrBtn}>
                    <Icon name="bell" size={19} />
                    {dot}
                  </button>
                  {popOpen ? <NotifPopover ctx={ctx} onClose={closePop} onDismiss={dismissPop} /> : null}
                </span>
                <button onClick={() => ctx.openSearch()} aria-label="Search" title="Search" style={hdrBtn}><Icon name="search" size={19} /></button>
                <button onClick={() => ctx.toggleDark()} aria-label={darkAria} title={darkAria} style={hdrBtn}><Icon name={ctx.dark ? 'sun' : 'moon'} size={19} /></button>
              </React.Fragment>
            );
          })()}
          {hmShown ? <HeaderMoreChevron hm={hm} /> : null}
          {/* NO READING-STREAK PILL. The flame + count sat here until 2026-10-09 and the owner asked for
              it off: they never asked for it in the first place, and it was the fourth control in a row
              that cannot wrap and cannot shrink. Measured on the owner's Oppo (CPH2477, 360 CSS px) the
              flame showed and the number was cut off at the right edge; at a 365-day streak the pill ended
              at x=398 in a 320px viewport. Removing it frees ~56px and the row fits every width this app
              ships on - scripts/todays-header-fits-the-phone.test.mjs measures exactly that.
              THE STREAK COUNT ITSELF IS LEFT ALONE, on purpose. `trinityone.streak` has no other reader
              (checked across app/, scripts/ and relay-app/ on 2026-10-09), so deleting the computation
              would be safe - and would also stop the count accruing, which app/help-data.jsx still
              promises a member ("open the app each day to build a quiet reading streak"). Keeping the
              state and removing only the UI is the smaller change, and leaves the count there for
              whatever surface the owner does ask for. */}
        </div>
      </div>
      {hmShown ? <HeaderMorePanel hm={hm} style={{ marginTop: 12 }} items={[
        ...(ctx.desktop ? [] : [{ id: 'search', label: 'Search', icon: 'search', onPick: () => ctx.openSearch() }]),
        ...(hmHasListen ? [{ id: 'listen', label: 'Listen', icon: 'headphones', onPick: () => ctx.openListen() }] : []),
        // the old control's name, kept whole: "Dark"/"Light" is the visible word (label-in-name), the sun/moon sense is the header's own
        ...(ctx.desktop ? [] : [{ id: 'mode', label: ctx.dark ? 'Light' : 'Dark', ariaLabel: darkAria,
          icon: ctx.dark ? 'sun' : 'moon', onPick: () => ctx.toggleDark(), refocus: true }]),
      ]} /> : null}
      </div>

      {/* MY OWN CHILDREN AT TODAY'S SESSION, FIRST AMONG THE CARDS — a pickup code is needed at a door, now,
          and renders NOTHING for everybody else (see MyChildrenCard).
          ⚠ ONE CARD, NOT TWO, SINCE 2026-09-12. "We're here" and the QR that saves the worker typing the
          names (§3b of PLAN-CHECKIN-NO-TYPING-2026-09-11) used to sit here as a second card of their own,
          which meant the square opened at the door and then stayed open on Today for the rest of the
          morning. It is a section inside MyChildrenCard's fold now — WereHereSection — so the card's own
          collapse puts it away, and the whole of a member's children's-work business is in one place. */}
      <TodayCols on={twoCol}>
      <TodayCol on={twoCol} side="left">
      <MyChildrenCard ctx={ctx} />

      {/* cared-for: someone in the church has a care need open for me — surface it warmly, link to the Care tab */}
      {beingCaredFor && !careBannerDismissed ? (
        <div onClick={() => ctx.openServing('care', myCareNeed && myCareNeed.id)} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', borderRadius: 18, marginBottom: 22, cursor: 'pointer', background: 'color-mix(in oklab, var(--sage) 12%, var(--surface))', border: '1px solid color-mix(in oklab, var(--sage) 30%, var(--line))', boxShadow: 'var(--shadow)', animation: 'trinityFade .5s ease both' }}>
          <div style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, background: 'color-mix(in oklab, var(--sage) 18%, var(--surface))', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="heart" size={20} color="var(--sage)" /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5 }}>Your church is caring for you</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-2)', fontWeight: 600 }}>Tap to see what’s arranged — and tick off any day you’re covered.</div>
          </div>
          <button onClick={dismissCareBanner} aria-label="Dismiss" title="Dismiss — it comes back if the care changes" style={{ flexShrink: 0, width: 40, height: 40, marginRight: -6, borderRadius: 999, border: 'none', background: 'transparent', color: 'var(--ink-3)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, lineHeight: 1 }}>✕</button>
          <Icon name="chevR" size={18} color="var(--ink-3)" />
        </div>
      ) : null}

      {/* Serving (next slot / pending ask) -> opens the Serving overlay.
          Gated on ctx.church, which is null while the app is PIN-locked. The fallback branch below renders
          unconditionally — "Serving & events · RSVP · your rota" — so a locked phone still announced that its
          owner belongs to a church with a rota even after the church's NAME was hidden. Hiding one string is
          not hiding the church. AUDIT-2026-07-27. */}
      {!ctx.church || !anyHappening ? null : (
        <div data-tour="happening" style={{ position: "relative", marginBottom: 22, animation: "trinityFade .5s ease both" }}>
          <div onClick={() => ctx.openServing && ctx.openServing()} style={{ display: "flex", flexDirection: "column", borderRadius: 18, cursor: "pointer", boxShadow: "var(--shadow)", background: "var(--surface)", border: "1px solid var(--line)", overflow: "hidden" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 13, padding: 14 }}>
              <div style={{ width: 46, height: 46, borderRadius: 14, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "color-mix(in oklab, var(--sage) 16%, var(--surface))", color: "var(--sage)" }}><Icon name="calCheck" size={22} stroke={1.8} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* The title and its dot are ONE line (serving-card-says-whats-new.test.mjs catches a 320px wrap).
                    nowrap + ellipsis keeps the dot beside the title; minWidth:0 lets the ellipsis engage. */}
                <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15.5, display: "flex", alignItems: "center", minWidth: 0 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>What{"’"}s happening</span>
                  <ServingNewDot n={servNew} />
                  <NetUnreadDot line={ctx.netLine} />
                  <CareCountBadge ctx={ctx} />
                </div>
                <div style={{ fontSize: 12.5, color: "var(--ink-3)", fontWeight: 600 }}>{['See what\u2019s on', calOn && 'RSVP', rotaOn && 'your rota'].filter(Boolean).join(' \u00b7 ')}<CareLink ctx={ctx} /></div>
              </div>
              <Icon name="chevR" size={18} color="var(--ink-3)" />
            </div>
            {/* SINGLE-LINE SERVING NOTICE (owner 2026-10-14): "You’re serving" / "Can you serve?" folded onto the
                What’s happening card as ONE line under it, not a separate alternate card. Pending is prioritised
                and gold; otherwise the next serving slot. nowrap + ellipsis keeps it to one line. */}
            {rotaOn && (servPendingN || (servNext && !servStripDismissed)) ? (
              <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "9px 14px", borderTop: "1px solid var(--line)",
                background: servPendingN ? "color-mix(in oklab, var(--gold) 9%, var(--surface))" : "color-mix(in oklab, var(--sage) 8%, var(--surface))",
                color: servPendingN ? "#8a6717" : "var(--sage)", fontSize: 12.5, fontWeight: 700, minWidth: 0 }}>
                <Icon name={servPendingN ? "sparkle" : "calCheck"} size={14} color="currentColor" />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{servPendingN
                  ? <React.Fragment>{servPendingN} request{servPendingN > 1 ? "s" : ""} waiting for your reply{typeof svStripChurch === "function" ? svStripChurch(ctx, ctx.servPending, null) : ""}</React.Fragment>
                  : <React.Fragment>You{"’"}re serving {"·"} {servNext.teamName} {"·"} {servNext.role} {"·"} {fmtServe(servNext.date)}{typeof svStripChurch === "function" ? svStripChurch(ctx, null, servNext) : ""}</React.Fragment>}</span>
                {!servPendingN ? <button onClick={dismissServStrip} aria-label="Dismiss" title="Dismiss — it comes back for your next slot" style={{ flexShrink: 0, width: 40, height: 40, margin: "-13px -8px -13px auto", borderRadius: 999, border: "none", background: "transparent", color: "var(--ink-3)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, lineHeight: 1 }}>{"✕"}</button> : null}
              </div>
            ) : null}
            {/* the network's line goes BELOW the serving line: your own church first */}
            <NetUpdateLine line={ctx.netLine} ctx={ctx} />
          </div>
        </div>
      )}

{/* WAITING FOR APPROVAL, SAID ON THE FIRST SCREEN. The waiting page itself is praised by every member
          who reaches it — the problem is that it lives on one tab out of five, and six people across four
          rounds looked at Today first and saw a normal, working app. Bridget, 74: "On my home screen the
          church's name sits at the top with no sign at all that I'm still waiting, so at a glance I'd have
          believed I was already in." Eunice put the tablet down and assumed she had done it wrong. */}
      {/* THREE GUARDS, NOT ONE — this banner shipped with only `isPending` and that was wrong twice over.
          `isPending` is `approval && !isAdmitted`, and `removed` (app.jsx) is `wasAdmitted && approval &&
          !isAdmitted` — so EVERY REMOVED MEMBER IS ALSO PENDING. The Community tab checks `removed` first,
          deliberately (screens-chat.jsx, commit 66d7807, "do not show them the newcomer's 'a steward usually
          lets people in within a day'"). Gating this on isPending alone undid that on the app's FIRST screen:
          someone removed — including for a safeguarding reason — would open the app and read that they were
          waiting to be let in, while Community told them they had been removed. Two tabs, opposite stories,
          and the home screen was the one that lied.
          The second guard is the same three-state split the chat page carries: a join the relay REFUSED is not
          "sent", and "you don't need to do anything else" is the opposite of the truth for it — retrying is the
          only thing that can help. Rather than restate that here and drift, this banner stays quiet for the
          failed and queued cases and points at the page that handles them properly. */}
      {/* A FOURTH GUARD: we must have been ABLE to ask. `isPending` is `approval && !isAdmitted`, and the
          admitted list is a GATED read — if the relay refused our NIP-42 proof it comes back EMPTY, which is
          identical to "not admitted yet". Measured on a phone 2026-09-04: with the clock 15 minutes out, a
          member the church admitted weeks earlier was told her request had been sent and a steward would let
          her in within a day, with a "Check again" that could never succeed. The card below is for someone
          genuinely waiting; the one above it is for someone we could not check. */}
      {ctx.joinState && ctx.joinState.authFailed && !ctx.joinState.isAdmitted ? (
        <div style={{ marginBottom: 22, padding: '14px 16px', borderRadius: 16, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          <div style={{ fontWeight: 800, fontSize: 14.5, marginBottom: 3 }}>Can’t check with your church right now</div>
          <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.45 }}>
            {/* ONLY BLAME THE CLOCK WHEN WE HAVE MEASURED IT. The relay's refusal is identical for a wrong
                clock and for a member the church has BLOCKED, so the confident version of this text was
                telling banned people to check their date settings and promising their posts would send —
                they never will. The measured skew is the only thing that separates the two. */}
            {ctx.clockIsWrong
              ? <React.Fragment>This phone’s clock is about <b>{ctx.clockSkewMins} minutes</b> {ctx.clockSkewAhead ? 'ahead of' : 'behind'} your church’s. Set the date and time to update automatically and this will sort itself out — nothing is lost, and anything you post will send once it reconnects.</React.Fragment>
              : <React.Fragment>Your church’s relay wouldn’t accept this phone. If it doesn’t clear on its own shortly, speak to whoever runs your church.</React.Fragment>}
          </div>
        </div>
      ) : null}
      {ctx.joinState && ctx.joinState.isPending && !ctx.joinState.removed && !ctx.joinFailed && !ctx.joinQueued && !ctx.joinState.authFailed ? (
        <div style={{ marginBottom: 22, padding: '14px 16px', borderRadius: 16, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
          <div style={{ fontWeight: 800, fontSize: 14.5, marginBottom: 3 }}>Waiting to be let in</div>
          <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.45 }}>
            {/* "Has been sent" only when a relay accepted it (ctx.joinSent) — see the pending screen's note.
                This card is what a PIN-locked phone showed while nothing had been sent at all. 2026-09-06. */}
            {ctx.joinSent
              ? <React.Fragment>Your request has been sent{ctx.church && ctx.church.name ? ' to ' + ctx.church.name : ''}. A steward usually lets people in within a day — you don’t need to do anything else.</React.Fragment>
              : ctx.joinIntent
              ? <React.Fragment>You’ll ask to join {(ctx.church && ctx.church.name) || 'this church'} <b>when you unlock</b> this phone — nobody at the church can see the request until then.</React.Fragment>
              : <React.Fragment>Your request to join{ctx.church && ctx.church.name ? ' ' + ctx.church.name : ''} <b>hasn’t been sent yet</b> — nobody at the church can see it. Tap <b>Check again</b> to send it.</React.Fragment>}
          </div>
          <button onClick={() => ctx.go && ctx.go('chat')} style={{ marginTop: 10, padding: '7px 12px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5, color: 'var(--ink)' }}>
            Check again
          </button>
        </div>
      ) : null}

      {/* Practical care is NOT on Today any more (owner 2026-10-16) — it lives on the Care page, reached via
          the "Care" link on the What's happening card above, which shows a count when there are open days to
          sign up for. The "Your church is caring for you" banner above points a recipient there. */}

      {/* Featured sermon — a steward pinned it; tap to play. Dismissable (per id), and "New" softens once it ages.
          Gated on `resources` (owner 2026-10-27: sermons are part of the resources feature). */}
      {resourcesOn && ctx.pinnedSermon && ctx.pinnedSermon.sha256 && sermonSeen !== ctx.pinnedSermon.id ? (() => {
        const ps = ctx.pinnedSermon;
        const fresh = (Date.now() / 1000 - (ps.ts || ps.at || 0)) < 7 * 86400;
        const isVid = String(ps.mime || '').startsWith('video');
        const kind = 'sermon';   // owner 2026-12-07: the featured-sermon card announces a SERMON (audio or video), not an 'audio clip'
        return (
        <div onClick={() => ctx.playSermon(ps)} style={{
          display: 'flex', alignItems: 'center', gap: 14, padding: 15, borderRadius: 20, cursor: 'pointer', marginBottom: 22,
          background: mainC ? churchMainGradient(mainC, 150) : 'linear-gradient(150deg, var(--clay), var(--clay-deep))', color: mainC ? onMain : 'var(--on-clay)', boxShadow: 'var(--shadow-lg)',
          position: 'relative', overflow: 'hidden', animation: 'trinityFade .5s ease both',
        }}>
          <div style={{ position: 'absolute', right: -18, bottom: -22, opacity: .16 }}><Icon name={String(ps.mime || '').startsWith('video') ? 'play' : 'headphones'} size={100} color={onMain} /></div>
          <div style={{ width: 46, height: 46, borderRadius: 13, background: 'rgba(255,255,255,.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon name={isVid ? 'play' : 'headphones'} size={22} color={onMain} />
          </div>
          <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.5px', textTransform: 'uppercase', opacity: .9 }}>{fresh ? ('New ' + kind) : kind}</div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 700, lineHeight: 1.2, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ps.title}</div>
          </div>
          <button onClick={(e) => { e.stopPropagation(); setSermonSeen(ps.id); try { localStorage.setItem('trinityone.sermon-seen', ps.id); } catch {} }} aria-label="Dismiss" style={{ border: 'none', background: 'rgba(255,255,255,.18)', color: onMain, width: 28, height: 28, borderRadius: 999, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, position: 'relative' }}><Icon name="x" size={15} color={onMain} /></button>
        </div>
        );
      })() : null}

      {/* Church verse prompt — steward-pushed verse for the whole congregation. Gated on `resources` (owner
          2026-10-27: the "Your church is reading" card is part of the resources feature). The built-in Verse
          of the Day below is NOT gated — it is a reader feature that works with no church at all. */}
      {resourcesOn && vpPage && vpVisible && churchReadingFolded ? (
        <button type="button" onClick={toggleChurchReading} aria-expanded={false} aria-label="Expand Your church is reading" style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', boxSizing: 'border-box', minHeight: 44, textAlign: 'left', border: 'none', fontFamily: 'var(--font-ui)', padding: '11px 15px', borderRadius: 16, marginBottom: 16, cursor: 'pointer', background: cardC ? churchCardGradient(cardC, 155) : 'linear-gradient(155deg, var(--sage) 0%, var(--sage-ink) 100%)', color: onCard, boxShadow: 'var(--shadow)', animation: 'trinityFade .4s ease both' }}>
          <Icon name="sparkle" size={15} color={onCard} style={{ flexShrink: 0, opacity: .92 }} />
          <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Your church is reading · {vpPage.ref}</div>
          <Icon name="chevD" size={18} color={onCard} style={{ flexShrink: 0, opacity: .92 }} />
        </button>
      ) : null}
      {resourcesOn && vpPage && vpVisible && !churchReadingFolded ? (
        <div
          onTouchStart={(e) => { vpTouchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
          onTouchEnd={(e) => {
            if (!vpTouchRef.current || vpPages.length < 2) return;
            var dx = e.changedTouches[0].clientX - vpTouchRef.current.x;
            var dy = e.changedTouches[0].clientY - vpTouchRef.current.y;
            vpTouchRef.current = null;
            if (Math.abs(dx) < 40 || Math.abs(dy) > Math.abs(dx)) return;
            if (dx < 0) setVpIdx(function(i) { return i < vpPages.length - 1 ? i + 1 : 0; });
            else setVpIdx(function(i) { return i > 0 ? i - 1 : vpPages.length - 1; });
          }}
          style={{
          position: 'relative', borderRadius: 22, overflow: 'hidden',
          background: cardC ? churchCardGradient(cardC, 155) : 'linear-gradient(155deg, var(--sage) 0%, var(--sage-ink) 100%)',
          padding: '20px 20px 16px', color: onCard, marginBottom: 16, boxShadow: 'var(--shadow-lg)',
          animation: 'trinityFade .5s ease both',
        }}>
          <div style={{ position: 'absolute', inset: 0, opacity: .4,
            background: 'radial-gradient(circle at 80% 15%, rgba(255,255,255,.3), transparent 45%)' }} />
          <div style={{ position: 'absolute', right: -20, bottom: -28, opacity: .12 }}>
            <Icon name="book" size={150} stroke={1.2} color={onCard} />
          </div>
          <button type="button" onClick={(e) => { e.stopPropagation(); toggleChurchReading(); }} aria-expanded={true} aria-label="Collapse Your church is reading" title="Collapse" style={{ position: 'absolute', top: 12, right: 12, zIndex: 1, border: 'none', background: 'rgba(255,255,255,.18)', color: onCard, width: 28, height: 28, borderRadius: 999, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="chevU" size={16} color={onCard} /></button>
          <div style={{ position: 'relative', cursor: 'pointer' }} onClick={() => { const vl = Bible.parseRef(vpPage.ref); if (vl) ctx.gotoRef(vl.book, vl.chap, vl.verse); }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', opacity: .88 }}>
              <Icon name="sparkle" size={14} stroke={2} /> Your church is reading
            </div>
            {vpText && vpText !== vpPage.ref ? (
              <p style={{ fontFamily: 'var(--font-read)', fontSize: 20, lineHeight: 1.38, margin: '12px 0 10px', fontWeight: 500, textWrap: 'pretty' }}>
                {votdQuoteMarks(vpText).open}{vpText}{votdQuoteMarks(vpText).close}
              </p>
            ) : null}
            <div style={{ fontWeight: 700, fontSize: 14, letterSpacing: '.2px' }}>{vpPage.ref}{vpVersion ? ' \u00b7 ' + vpVersion : ''}</div>
            {vpActiveNote ? <div style={{ fontSize: 13, opacity: .88, marginTop: 8, lineHeight: 1.45, fontStyle: 'italic' }}>{vpActiveNote}</div> : null}
          </div>
          {vpPages.length > 1 ? (
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 14 }}>
              <button onClick={(e) => { e.stopPropagation(); setVpIdx(function(i) { return i > 0 ? i - 1 : vpPages.length - 1; }); }} style={{ border: 'none', background: 'rgba(255,255,255,.18)', borderRadius: 99, width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: onCard, flexShrink: 0 }}><Icon name="chevL" size={16} color={onCard} /></button>
              <div style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
                {vpPages.map(function(_, i) {
                  return <div key={i} onClick={function(e) { e.stopPropagation(); setVpIdx(i); }} style={{ width: i === vpIdx ? 20 : 8, height: 8, borderRadius: 99, background: i === vpIdx ? onCard : (onCard === '#fff' ? 'rgba(255,255,255,.4)' : 'rgba(42,27,18,.4)'), cursor: 'pointer', transition: 'all .2s ease' }} />;
                })}
              </div>
              <button onClick={(e) => { e.stopPropagation(); setVpIdx(function(i) { return i < vpPages.length - 1 ? i + 1 : 0; }); }} style={{ border: 'none', background: 'rgba(255,255,255,.18)', borderRadius: 99, width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: onCard, flexShrink: 0 }}><Icon name="chevR" size={16} color={onCard} /></button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Verse of the day — minimisable hero (near the reading section); hidden entirely when turned off in Settings */}
      {!votdOff && (votdMin ? (
        <button type="button" data-tour="votd" onClick={toggleVotd} aria-label={'Show the verse of the day \u2014 ' + votd.ref} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', boxSizing: 'border-box', minHeight: 44, textAlign: 'left', border: 'none', fontFamily: 'var(--font-ui)', padding: '11px 15px', borderRadius: 16, marginBottom: 22, cursor: 'pointer', background: mainC ? churchMainGradient(mainC, 150) : 'linear-gradient(150deg, var(--clay), var(--clay-deep))', color: mainC ? onMain : 'var(--on-clay)', boxShadow: 'var(--shadow)', animation: 'trinityFade .4s ease both' }}>
          <Icon name="sparkle" size={15} color={onMain} style={{ flexShrink: 0, opacity: .92 }} />
          <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Verse of the day · {votd.ref}</div>
          <Icon name="chevD" size={18} color={onMain} style={{ flexShrink: 0, opacity: .92 }} />
        </button>
      ) : (
      <div data-votd-card="1" data-tour="votd" onClick={openVotd} style={{
        position: 'relative', borderRadius: 26, overflow: 'hidden', cursor: votdReadOn ? 'pointer' : 'default',
        background: mainC ? churchMainGradient(mainC, 155) : 'linear-gradient(155deg, var(--clay) 0%, var(--clay-deep) 100%)',
        padding: '22px 22px 18px', color: onMain, marginBottom: 22, boxShadow: 'var(--shadow-lg)',
        animation: 'trinityFade .5s ease .05s both',
      }}>
        <div style={{ position: 'absolute', inset: 0, opacity: .5,
          background: 'radial-gradient(circle at 85% 12%, rgba(255,255,255,.28), transparent 42%)' }} />
        <div style={{ position: 'absolute', right: -28, bottom: -34, opacity: .14 }}>
          <Icon name="sun" size={180} stroke={1.2} color={onMain} />
        </div>
        <div style={{ position: 'relative' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 7 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11.5, fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase', opacity: .92 }}>
              <Icon name="sparkle" size={15} stroke={2} /> Verse of the day
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              {/* ANOTHER VERSE: the same 28px disc and ink rule as Minimise, so it stays readable on whatever main
                  colour the church picked. The BUTTON is a 36px transparent hit area (28px is under the touch
                  minimum) pulled in by -4px margins so the row keeps its 28px rhythm. Hidden with a pool of one. */}
              {D.VOTD_POOL.length > 1 ? (
                <button type="button" onClick={anotherVerse} aria-label="Another verse" title="Another verse" style={{ border: 'none', background: 'transparent', color: onMain, width: 36, height: 36, margin: -4, padding: 0, borderRadius: 999, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <span style={{ width: 28, height: 28, borderRadius: 999, background: 'rgba(255,255,255,.18)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="refresh" size={15} color={onMain} /></span>
                </button>
              ) : null}
              <button onClick={(e) => { e.stopPropagation(); toggleVotd(); }} aria-label="Minimise" style={{ border: 'none', background: 'rgba(255,255,255,.18)', color: onMain, width: 28, height: 28, borderRadius: 999, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="chevU" size={16} color={onMain} /></button>
            </div>
          </div>
          {/* A LIVE REGION, so "Another verse" is announced by a screen reader. On a plain wrapper, not on the <p>:
              an unstyled div lets the paragraph's margins collapse through it exactly as before. */}
          <div aria-live="polite">
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 23, lineHeight: 1.38, margin: '14px 0 14px', fontWeight: 500, textWrap: 'pretty' }}>
            {votd.text ? votdQ.open + votd.text + votdQ.close : votd.ref}
          </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            {/* The reference is the keyboard / screen-reader way to the passage (the card itself is a plain tap target,
                not role=button, because it holds three other buttons). Looks exactly like the plain text it replaces.
                Bible tab off: plain text, since there is nowhere to go. */}
            {votdReadOn ? (
              <button type="button" onClick={openVotd} aria-label={'Read ' + votd.ref + ' in the Bible'} style={{ fontWeight: 700, fontSize: 14, letterSpacing: '.2px', border: 'none', background: 'transparent', color: 'inherit', padding: 0, margin: 0, fontFamily: 'inherit', lineHeight: 'inherit', textAlign: 'left', cursor: 'pointer' }}>{votd.ref} · {votd.version}</button>
            ) : (
              <span style={{ fontWeight: 700, fontSize: 14, letterSpacing: '.2px' }}>{votd.ref} · {votd.version}</span>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              {votdKey ? (
                <button type="button" onClick={votdHeart} aria-label={votdSaved ? 'Remove from Favourites' : 'Add to Favourites'} style={{ width: 36, height: 36, borderRadius: 12, background: 'rgba(255,255,255,.18)', border: 'none', padding: 0, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(4px)' }}>
                  <Icon name="heart" size={17} stroke={2} color={onMain} fill={votdSaved} />
                </button>
              ) : null}
              {/* SHARE: was a decorative div that reached the share sheet only by bubbling to the card. The card now opens
                  the Bible, so this is a real button and stops the tap here. Always shown (unlike the heart). */}
              <button type="button" onClick={shareVotd} aria-label="Share this verse" style={{ width: 36, height: 36, borderRadius: 12, background: 'rgba(255,255,255,.18)', border: 'none', padding: 0, cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(4px)' }}>
                <Icon name="share" size={17} stroke={2} color={onMain} />
              </button>
            </div>
          </div>
        </div>
      </div>
      ))}

      </TodayCol>
      <TodayCol on={twoCol} side="right">
            {/* Continue reading */}
      <SectionLabel>Continue reading</SectionLabel>
      <div onClick={() => ctx.openReader()} style={{
        display: 'flex', alignItems: 'center', gap: 14, padding: 14, borderRadius: 20,
        background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)',
        cursor: 'pointer', marginBottom: 22, animation: 'trinityFade .5s ease .1s both',
      }}>
        <div style={{ width: 52, height: 60, borderRadius: 12, background: 'linear-gradient(160deg,#3c6e57,#2c5141)',
          display: 'flex', alignItems: 'flex-end', padding: 7, flexShrink: 0 }}>
          <span style={{ fontFamily: 'var(--font-display)', color: '#fff', fontWeight: 700, fontSize: 12, lineHeight: 1 }}>{contAbbr}</span>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>Where you left off</div>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700, marginTop: 1 }}>{contName} {contChap}</div>
          <div style={{ height: 5, borderRadius: 3, background: 'var(--line)', marginTop: 8, overflow: 'hidden' }}>
            <div style={{ width: `${Math.max(6, contPct * 100)}%`, height: '100%', background: 'var(--clay)', borderRadius: 3 }} />
          </div>
        </div>
        <div style={{ width: 38, height: 38, borderRadius: 999, background: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Icon name="book" size={18} color="#fff" />
        </div>
        {histOthers.length ? (
          <button type="button" aria-label={histOpen ? 'Hide earlier places' : 'Show earlier places'} aria-expanded={histOpen}
            onClick={(e) => { e.stopPropagation(); setHistOpen(!histOpen); }}
            style={{ width: 34, height: 34, borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: 'pointer' }}>
            <Icon name={histOpen ? 'chevU' : 'chevD'} size={16} />
          </button>
        ) : null}
      </div>
      {histOpen && histOthers.length ? (
        <div style={{ marginTop: -14, marginBottom: 22, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {histOthers.map(e => (
            <button type="button" key={e.book + ':' + e.chap} onClick={() => ctx.gotoRef(e.book, e.chap, e.verse)}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 44, padding: '8px 14px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontFamily: 'var(--font-ui)', fontSize: 14.5, fontWeight: 600, cursor: 'pointer', textAlign: 'left' }}>
              <span>{Bible.bookName(e.book)} {e.chap}</span>
              <Icon name="play" size={13} color="var(--clay)" />
            </button>
          ))}
        </div>
      ) : null}

      {/* Plan + (real) devotional cards — the `resources` feature (reading plans & devotionals). A steward can
          hide these from the member app; unset means on. */}
      {resourcesOn && (plan || churchDevo) ? <SectionLabel action="All plans" onAction={() => ctx.go('plans')}>Keep it going</SectionLabel> : null}
      {resourcesOn && (plan || churchDevo) ? <div style={{ display: 'flex', gap: 12, marginBottom: 14, animation: 'trinityFade .5s ease .15s both' }}>
        {plan ? <div onClick={() => ctx.openPlan(plan)} style={{
          flex: 1, padding: 16, borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--line)',
          boxShadow: 'var(--shadow)', cursor: 'pointer',
        }}>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>Reading plan</div>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, lineHeight: 1.15, marginTop: 2 }}>{plan.title}</div>
          {/* ONE LINE, with a marker that sits further along it the more of the plan is done (owner 2026-10-14).
              The 7px side margin is half the marker's width, so the marker never hangs off the card at 0% or 100%. */}
          <div data-plan-line="" style={{ position: 'relative', height: 18, margin: '12px 7px 0' }}>
            <div style={{ position: 'absolute', left: 0, right: 0, top: 8, height: 3, borderRadius: 2, background: 'var(--line)' }} />
            <div data-plan-fill="" style={{ position: 'absolute', left: 0, top: 8, height: 3, borderRadius: 2, background: 'var(--clay)', width: `${planPct}%` }} />
            <div data-plan-marker="" role="img" aria-label={`${pDone} of ${plan.len} days done`} style={{ position: 'absolute', top: 2, left: `${planPct}%`, marginLeft: -7, width: 14, height: 14, borderRadius: 999, background: 'var(--clay)', boxShadow: '0 0 0 3px var(--surface)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="chevR" size={10} stroke={3} color="#fff" />
            </div>
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--clay)', fontWeight: 600, marginTop: 6 }}>Day {pNext.d} of {plan.len}</div>
        </div> : null}
        {churchDevo ? (
          <div onClick={() => ctx.openChurchDevo(churchDevo)} style={{
            flex: 1, padding: 16, borderRadius: 20, background: cardC || 'var(--sage)', cursor: 'pointer',
            color: onCard, position: 'relative', overflow: 'hidden', boxShadow: 'var(--shadow)',
          }}>
            <div style={{ position: 'absolute', right: -20, top: -16, opacity: .18 }}><Icon name="sun" size={110} stroke={1.4} color={onCard} /></div>
            <div style={{ width: 40, height: 40, borderRadius: 12, background: 'rgba(255,255,255,.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="sun" size={22} stroke={2} color={onCard} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, marginTop: 10, opacity: .9 }}>Devotional{churchDevo.ref ? ' · ' + churchDevo.ref : ''}</div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, lineHeight: 1.15, marginTop: 2, position: 'relative' }}>{churchDevo.title}</div>
          </div>
        ) : null}
      </div> : null}

      {twoCol ? <SavedVersesCard ctx={ctx} /> : <RecentShareCard ctx={ctx} />}
      </TodayCol>
      <TodayCol on={twoCol} side="right2">
        {twoCol ? <RecentShareCard ctx={ctx} /> : null}
      {/* Quick row */}
      <div style={{ display: 'flex', gap: 10, animation: 'trinityFade .5s ease .2s both' }}>
        {[
          { ic: 'study', label: 'Search', go: () => ctx.openSearch() },
          { ic: 'pen', label: 'Journal', go: () => ctx.newJournal() },
        ].map(q => (
          <button key={q.label} onClick={q.go} style={{
            flex: 1, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer',
            borderRadius: 16, padding: '13px 6px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
            color: 'var(--ink)', boxShadow: 'var(--shadow)',
          }}>
            <Icon name={q.ic} size={20} /><span style={{ fontSize: 12, fontWeight: 600 }}>{q.label}</span>
          </button>
        ))}
      </div>

      <ShareNudge ctx={ctx} />
      </TodayCol>
      </TodayCols>

      {/* (The "From your network" section that sat here is gone -- owner 2026-11-19: Today stays about your own church. A network gets ONE
          line on the What's happening card above, only while something is unread: NetUpdateLine.) */}
    </ScreenScroll>
  );
}

// ── NETWORKS ON THE WHAT'S HAPPENING CARD (member step 1, owner 2026-11-19) ─────────────────────────────────────────────────────────────
// ONE quiet line, "🌐 <short name> · <newest unread headline> ›", only while a network update is unread, and a dot on the card's title. `line`
// is ctx.netLine (app/app.jsx): null when nothing is unread, and ALWAYS null with the Networks switch off, for a church in no network, for a
// member the church marked a child, or before that answer has loaded. Tapping the line opens What's happening on that network's tab, which
// marks it read (ServingScreen), so the line goes. Callers: TodayScreen's What's happening card, and ServingEntry (screens-chat.jsx).
function NetUpdateLine({ line, ctx }) {
  if (!line || window.NETWORKS_ENABLED !== true) return null;
  const head = String(line.text || '').split('\n').map(x => x.trim()).filter(Boolean)[0] || '';
  const open = (e) => { if (e) e.stopPropagation(); if (ctx && ctx.openServing) ctx.openServing(line.tabKey); };
  return (
    <div role="button" tabIndex={0} data-testid="net-line" onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') open(e); }}
      style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '9px 14px', borderTop: '1px solid var(--line)', fontSize: 12.5, fontWeight: 700, minWidth: 0, cursor: 'pointer',
        background: 'color-mix(in oklab, var(--clay) 7%, var(--surface))', color: 'var(--clay-ink)' }}>
      <span aria-hidden="true" style={{ flexShrink: 0 }}>{'🌐'}</span>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}><bdi>{line.title || 'Network'}</bdi>{' · '}<bdi>{head}</bdi></span>
      <span aria-hidden="true" style={{ marginLeft: 'auto', flexShrink: 0, color: 'var(--ink-3)', fontWeight: 400 }}>{'›'}</span>
    </div>
  );
}
function NetUnreadDot({ line }) {
  if (!line || window.NETWORKS_ENABLED !== true) return null;
  return <span data-testid="net-dot" aria-label={'New from ' + (line.title || 'your network')} title={'New from ' + (line.title || 'your network')}
    style={{ width: 7, height: 7, borderRadius: 999, background: 'var(--clay)', flexShrink: 0, marginLeft: 7, display: 'inline-block' }} />;
}

Object.assign(window, { TodayScreen, ScreenScroll, ProgressRing, SafetyDock, MyChildrenCard, NetUpdateLine, NetUnreadDot });
