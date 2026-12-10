// stew-meals.jsx — Steward console surface for the Meal trains / practical-care module.
// Two top-level components (mirrors Finance):
//   • DashMeals       — the console tab (need list, slot grid, signups)
//   • DashMealsPanel  — the enable ROW in Settings → Congregation → Features → Extras (it was a
//                        card of its own until it was folded in there; it renders no Panel of its own now)
// Copy is care-framed deliberately (warm, calls into pastoral care, NOT slot-management).
// Read-only here on the steward side for slot fills + skips — members fill from their app.

const MEALS_TYPES = [
  ['meals',     'Meals',     'gift'],
  ['rides',     'Rides',     'calCheck'],
  ['moving',    'Moving',    'users'],
  ['errands',   'Errands',   'check'],
  ['diy',       'DIY',       'hand'],
  ['visits',    'Visits',    'heart'],
  ['childcare', 'Childcare', 'child'],
  ['other',     'Other',     'sparkle'],
];
const MEALS_TYPE_LABEL = Object.fromEntries(MEALS_TYPES.map(t => [t[0], t[1]]));
// A request can name several kinds of help — one situation, one request (2026-08-23). Older requests carry
// only `type`, so read `types` and fall back. Showing the first kind alone is how a steward triaging Verity's
// "a lift AND my shop" saw a request for a lift and closed it when the lift was covered.
const mealsTypeLabel = (r) => {
  const ts = (Array.isArray(r && r.types) && r.types.length ? r.types : [r && r.type]).filter(Boolean);
  const names = ts.map(t => MEALS_TYPE_LABEL[t]).filter(Boolean);
  return names.length ? names.join(' \u00b7 ') : 'Help';
};
const MEALS_TYPE_ICON  = Object.fromEntries(MEALS_TYPES.map(t => [t[0], t[2]]));
// Does THIS device hold the church care key? Distinguishes "the key hasn't synced here yet" (fixable) from
// "we have the key and this need still won't open" (sealed with a lost key generation — unrecoverable).
const _hasCareKey = () => { try { return !!(window.Steward && window.Steward.hasCareKey && window.Steward.hasCareKey()); } catch (e) { return false; } };
// Which sealed-state copy to show. The decision is lifted into the meals bundle (StewardMeals.careSealState) so a
// test drives the EXACT distinction against shipped code (rule 1/3) rather than matching JSX text. A `_seed` row
// is a public-subset placeholder still waiting on the relay — it must NOT get the "recreate this need" advice that
// a genuinely-unrecoverable sealed need gets. Fallback mirrors the bundle so a load-order gap degrades safely.
const _sealState = (need) => { try { if (window.StewardMeals && window.StewardMeals.careSealState) return window.StewardMeals.careSealState(need, _hasCareKey()); } catch (e) {} return !need || !need._sealed ? 'open' : (need._seed ? 'syncing' : (_hasCareKey() ? 'unrecoverable' : 'needs-key')); };
// A need is `_sealed` when its name/notes couldn't be decrypted — see _hasCareKey above for the two causes.
// Say that plainly instead of showing the no-name fallback, which would read as a real nameless need.
const needTitle = (need) => need._sealed ? 'Details hidden' : (need.displayLabel || 'A member in our church');
const MEALS_DIET = ['Vegetarian', 'Vegan', 'Carnivore', 'Pescatarian', 'Keto', 'Gluten-free', 'Dairy-free', 'Nut-free'];

const mealsFld = { width: '100%', boxSizing: 'border-box', height: 44, padding: '0 13px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', outline: 'none', fontSize: 14.5, color: 'var(--ink)', fontFamily: 'var(--font-ui)' };
const mealsLbl = { fontSize: 11.5, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.5px', margin: '0 0 6px' };
const recipRow = { display: 'block', width: '100%', textAlign: 'left', padding: '11px 14px', border: 'none', borderBottom: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 14.5, color: 'var(--ink)' };
// searchable recipient picker — the church directory can grow large, so don't render a giant <select>
function RecipientPicker({ members, value, onChange }) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  // Not somebody still waiting to join, not the blocked (sim A2 #7) — but whoever is already chosen stays listed.
  const pickable = window.useStewardPickableMembers ? window.useStewardPickableMembers(members || [], value ? [value] : []) : (members || []);
  const list = pickable.filter(m => m && m.pubkey);
  const sel = list.find(m => m.pubkey === value);
  const ql = q.trim().toLowerCase();
  const shown = ql ? list.filter(m => (m.name || '').toLowerCase().includes(ql) || m.pubkey.toLowerCase().includes(ql)) : list;
  if (!open) return (
    <button onClick={() => { setOpen(true); setQ(''); }} style={{ ...mealsFld, marginBottom: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', textAlign: 'left' }}>
      <span style={{ color: value ? 'var(--ink)' : 'var(--ink-3)' }}>{value ? (sel ? (sel.name || (sel.pubkey.slice(0, 8) + '…')) : 'Linked member') : 'Not linked — tap to link someone'}</span>
      <Icon name="chevR" size={15} color="var(--ink-3)" />
    </button>
  );
  return (
    <div style={{ marginBottom: 6, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface)', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px', height: 42, borderBottom: '1px solid var(--line)' }}>
        <Icon name="study" size={15} color="var(--ink-3)" />
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search the church…" style={{ flex: 1, border: 'none', background: 'none', outline: 'none', fontSize: 14.5, fontFamily: 'var(--font-ui)', color: 'var(--ink)' }} />
      </div>
      <div className="no-scrollbar" style={{ maxHeight: 220, overflowY: 'auto' }}>
        <button onClick={() => { onChange(''); setOpen(false); }} style={recipRow}>Not linked — just a label above</button>
        {shown.map(m => <button key={m.pubkey} onClick={() => { onChange(m.pubkey); setOpen(false); }} style={{ ...recipRow, fontWeight: m.pubkey === value ? 700 : 600, color: m.pubkey === value ? 'var(--clay-ink)' : 'var(--ink)' }}>{m.name || (m.pubkey.slice(0, 12) + '…')}</button>)}
        {!shown.length ? <div style={{ padding: '12px 14px', fontSize: 13, color: 'var(--ink-3)' }}>No one matches “{q}”.</div> : null}
      </div>
    </div>
  );
}

// enumerate ISO dates start..end (inclusive); guards against bad input
function mealsDateRange(startISO, endISO) {
  const out = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startISO || '') || !/^\d{4}-\d{2}-\d{2}$/.test(endISO || '')) return out;
  const s = new Date(startISO + 'T00:00:00Z'), e = new Date(endISO + 'T00:00:00Z');
  if (isNaN(s) || isNaN(e) || e < s) return out;
  for (let d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out.length > 90 ? out.slice(0, 90) : out;   // cap at ~3 months so a typo doesn't render 5000 rows
}
function mealsFmtDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return iso || '';
  const d = new Date(iso + 'T00:00:00Z');
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

// ────────────────────────────────────────────────────────────────────────────────
// Settings → Care enable card
// ────────────────────────────────────────────────────────────────────────────────
// The offer made when practical care is switched on. Pre-written, editable, and easy to decline — see setAll.
// It posts to the broadcast group (what "New post" defaults to), because this is news for the whole church and
// not for one room.
function AnnounceCareModal({ onClose }) {
  const groups = window.useStewardGroups ? window.useStewardGroups() : [];
  const broadcast = (groups || []).find(g => g.kind === 'broadcast');
  const [text, setText] = React.useState(
    'We\u2019ve switched on practical care in the church app.\n\n' +
    'If you need a hand \u2014 a meal, a lift, an errand, a visit \u2014 open Today and tap \u201cAsk for help\u201d. ' +
    'It goes privately to the care team; nobody else sees it.\n\n' +
    'And if you can offer a hand, the same place lets you say what you\u2019re willing to help with.');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const dlgRef = useStewDialog(() => { if (!busy) onClose(); });
  // POST IT SOMEWHERE MEMBERS ACTUALLY READ. This fell back to the string 'announce' when a church had no
  // broadcast room — and nothing listens to that. Members subscribe to rooms they know about, so the relay
  // accepted the event, this sheet closed as though it had worked, and not one person could ever receive it.
  // The ordinary composer already falls back to the church's first room; this now does the same, and if the
  // church has no rooms at all there is nothing to post to and the offer is not made.
  const target = broadcast ? broadcast.id : ((groups || [])[0] || {}).id || '';
  const post = async () => {
    if (busy || !text.trim() || !target) return;
    setBusy(true); setErr('');
    try {
      // publishPost resolves FALSE when every relay rejects it rather than throwing, so awaiting alone would
      // have closed this sheet on a failure exactly as it closes on a success.
      const ok = await window.Steward.publishPost(text.trim(), target);
      if (!ok) throw new Error('Every relay refused it \u2014 nothing was posted. Check your connection and try again.');
      onClose();
    }
    catch (e) { setErr((e && e.message) || 'Couldn\u2019t post \u2014 check your connection and try again.'); setBusy(false); }
  };
  return (
    <div onClick={() => { if (!busy) onClose(); }} style={{ position: 'fixed', overflowY: 'auto', inset: 0, zIndex: 96, background: 'rgba(40,32,24,.45)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'safe center', justifyContent: 'center', padding: 24 }}>
      <div ref={dlgRef} role="dialog" aria-modal="true" aria-label="Tell your church about practical care" tabIndex={-1} onClick={e => e.stopPropagation()} style={{ width: 480, maxWidth: '94%', maxHeight: '86vh', overflowY: 'auto', background: 'var(--surface)', borderRadius: 20, border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 6 }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, background: 'color-mix(in oklab, var(--clay) 14%, var(--surface))', color: 'var(--clay-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="heart" size={20} color="currentColor" /></div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 20 }}>Tell your church?</div>
        </div>
        <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.55, margin: '0 0 14px' }}>Practical care is on. <b>Members already using the app are told nothing</b> — it simply appears — so the people who most need it are the least likely to find it. Post this, edit it, or say not now.</p>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={8} aria-label="What to post" style={{ width: '100%', boxSizing: 'border-box', padding: '11px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 14, fontFamily: 'var(--font-ui)', lineHeight: 1.5, resize: 'vertical', outline: 'none' }} />
        {err ? <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 12.5, color: 'var(--clay-ink)', margin: '12px 0 0', lineHeight: 1.45 }}><Icon name="alert" size={15} color="var(--clay)" /><span>{err}</span></div> : null}
        {!target ? <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 12.5, color: 'var(--ink-2)', margin: '12px 0 0', lineHeight: 1.45 }}><Icon name="alert" size={15} color="var(--clay)" /><span>Your church has no chat room yet, so there is nowhere to post this. Make one under Groups first.</span></div> : null}
        <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
          <button onClick={() => { if (!busy) onClose(); }} disabled={busy} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 13, fontSize: 14, opacity: busy ? 0.5 : 1 }}>Not now</button>
          <button onClick={post} disabled={busy || !text.trim() || !target} className="sk-btn sk-btn--clay" style={{ flex: 1, padding: 13, fontSize: 14, opacity: (busy || !text.trim() || !target) ? 0.55 : 1 }}><Icon name="send" size={15} color="var(--on-clay)" /> {busy ? 'Posting\u2026' : 'Post to the church'}</button>
        </div>
      </div>
    </div>
  );
}
function DashMealsPanel({ church }) {
  const s = window.useMealsSettings ? window.useMealsSettings() : { enabled: false, visibility: 'all', openedBy: 'steward', adminGroupId: '' };
  const groups = window.useStewardGroups ? window.useStewardGroups() : [];
  const teamGroups = (groups || []).filter(g => g && (g.kind === 'team' || g.kind === 'group'));
  const members = window.useStewardMembers ? window.useStewardMembers() : [];
  const blockedKeys = new Set(((window.useStewardBlocked ? window.useStewardBlocked() : []) || []).map(p => String(p || '').toLowerCase()));   // never offered in a picker — sim finding 14
  const rosters = window.useStewardRosters ? window.useStewardRosters() : [];
  // care-team membership lives on the ROSTER (publishRoster people) — that's what the relay (careAdmin) and the
  // member CareCard (onCareRoster) both read. So manage it with the same RosterModal the Rota page uses.
  const careRoster = rosters.find(r => r.team === s.adminGroupId);
  const teamPeople = (careRoster && careRoster.people) || [];
  // Only a person LINKED to an app account can be recognised by anything — the relay's careAdmin grant is
  // keyed on their pubkey, and careteam:<cp> is a list of pubkeys. An off-app volunteer on the roster is a
  // name on a rota and nothing more, so counting them here would let the panel report a care team that no
  // part of the product can act on. Counting them is what let a team of names read as staffed.
  const teamLinked = teamPeople.filter(p => p && p.pub);
  const on = !!s.enabled;
  // Keep the care-team RECIPIENT roster (careteam:<cp>) published so a member's "ask for help" seals to exactly
  // the care team. Re-publish only when the team's membership actually changes (deduped, not every render).
  const _careTeamPub = React.useRef('');
  const careLocked = !!(careRoster && careRoster._locked);
  React.useEffect(() => {
    if (!on) return;
    // NEVER FROM A ROSTER THIS CONSOLE CANNOT READ (the roster wipe, 2026-10-12): a locked roster arrives as an empty
    // team, and publishing from it would seal every member's ask for help to the church alone.
    if (careLocked) return;
    const pubs = teamPeople.map(p => p && p.pub).filter(Boolean);
    const key = pubs.slice().sort().join(',');
    if (key === _careTeamPub.current) return;
    // REMEMBERED ONLY ONCE IT LANDED (re-audit of 0eb3cf9): set before publishing, a false — the children list
    // could not be read, or the write failed — was never tried again by this panel.
    let sent = null; try { sent = window.StewardMeals.publishCareTeam(pubs, { team: s.adminGroupId }); } catch (e) {}
    Promise.resolve(sent).then((ok) => { if (ok) _careTeamPub.current = key; }, () => {});
  }, [on, careLocked, teamPeople.map(p => p && p.pub).join(',')]);
  // SWITCHING IT ON IS NOT THE SAME AS ANYONE KNOWING. Verity and Callum both had to be told, out of band,
  // that this existed and where to find it; Miriam's own words about a feature she never noticed were "I never
  // saw an option for that". The church already has a way to tell everyone — a post reaches every member's
  // app — and nothing connected the two.
  //
  // It OFFERS. It does not post. A steward who flips this at eleven at night to see what it looks like has not
  // decided to announce anything, and "our church now offers practical care" is their news to break, in their
  // own words, at a time of their choosing. The words are written for them and are theirs to edit.
  //
  // Only on the way ON. "We have withdrawn practical care" is not an announcement any church wants sent on
  // its behalf.
  const [announceOn, setAnnounceOn] = React.useState(false);
  const setAll = (next) => {
    const turningOn = next.enabled === true && !on;
    const r = window.StewardMeals.setEnabled(next.enabled !== undefined ? next.enabled : on, {
      visibility:   next.visibility   !== undefined ? next.visibility   : s.visibility,
      openedBy:     next.openedBy     !== undefined ? next.openedBy     : s.openedBy,
      adminGroupId: next.adminGroupId !== undefined ? next.adminGroupId : s.adminGroupId,
    });
    if (turningOn) setAnnounceOn(true);
    return r;
  };
  // create a Care team group right here, select it, and open member assignment (no trip to Groups first)
  const [editTeam, setEditTeam] = React.useState(null);
  const [creating, setCreating] = React.useState(false);
  const selectedTeam = (teamGroups || []).find(g => g.id === s.adminGroupId);
  // open the roster editor for a NOT-YET-published team; the group is created only when the steward Saves
  // (RosterModal calls publishCareTeam below), so Cancel leaves nothing behind.
  const createCareTeam = () => setEditTeam({ id: null, _new: true, name: 'Care team', kind: 'team' });
  const publishCareTeam = async () => {   // called by RosterModal on Save — publish the group only now, then select it
    if (!(window.Steward && window.Steward.publishGroup)) return null;
    const g = await Promise.resolve(window.Steward.publishGroup({ name: 'Care team', kind: 'team', visibility: 'invite', members: [] }));
    if (g && g.id) setAll({ adminGroupId: g.id });
    return g;
  };
  const toggleBtn = (active, onClick, label) => (
    // role + aria-checked, like every toggle in stew-dashboard.jsx. Without them a screen reader reads this as
    // an unlabelled button with no state: someone using one could not tell whether practical care was on or
    // off, only that there was something here to press. Found in the accessibility sweep, 2026-08-27.
    <button onClick={(e) => { e.stopPropagation(); onClick(); }} aria-label={label} role="switch" aria-checked={!!active} title={label} style={{ width: 48, height: 28, borderRadius: 999, border: 'none', cursor: 'pointer', flexShrink: 0, background: active ? 'var(--sage)' : 'var(--line)', position: 'relative', transition: 'background .2s' }}>
      <span style={{ position: 'absolute', top: 3, left: active ? 23 : 3, width: 22, height: 22, borderRadius: 999, background: '#fff', transition: 'left .2s', boxShadow: '0 1px 3px rgba(0,0,0,.25)' }} />
    </button>
  );
  // A ROW IN "Congregation features → Extras", not a card of its own. It was a Panel holding one switch and a
  // note saying what practical care is; the note said it above the row, and the row's own second line — the
  // line a steward reads while deciding — said only "turn on to start opening needs". They are one sentence
  // now, on the row, and the card chrome is gone.
  return (
    <React.Fragment>
      {announceOn ? <AnnounceCareModal onClose={() => setAnnounceOn(false)} /> : null}
            {/* THE ROW IS THE TARGET. This toggle is a 48x28 button at the far right and the words naming it had
          no handler, so the obvious press did nothing. Rev. Miriam, session 3: "clicking the words
          'Practical care (Meal trains)' and clicking the 'Off — turn on to…' line under them does nothing
          at all; only the little switch itself responds, and I could not land on it." Care stayed off,
          which was the thing she most wanted for her congregation that week.
          I had already fixed this pattern in three other files and missed this one, because I audited by
          role="switch" and this file uses a plain <button> as its toggle. */}
<div onClick={() => setAll({ enabled: !on })} style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 11, padding: '11px 13px', borderRadius: 11, border: '1px solid var(--line)', background: on ? 'color-mix(in oklab, var(--sage) 10%, var(--surface))' : 'var(--surface-2)' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14.5 }}>Practical care (Meal trains)</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 1, lineHeight: 1.45 }}>{on ? 'On — a “Care” tab is in your sidebar, and members see open needs in their app.' : 'Off — meals, rides, errands and visits when someone’s unwell, grieving, or has a new baby. Turn on to start opening needs; members fill the dates.'}</div>
        </div>
        {toggleBtn(on, () => setAll({ enabled: !on }), 'Toggle practical care')}
      </div>
      {on ? <React.Fragment>
        <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 12, border: '1px solid var(--line)' }}>
          <div style={mealsLbl}>WHO SEES OPEN NEEDS?</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {[['all', 'The whole church'], ['team', 'Only the care team']].map(([k, lbl]) => (
              <button key={k} onClick={() => setAll({ visibility: k })} style={{ flex: 1, padding: '9px 12px', borderRadius: 10, border: '1px solid var(--line)', background: s.visibility === k ? 'var(--clay)' : 'var(--surface)', color: s.visibility === k ? '#fff' : 'var(--ink)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>{lbl}</button>
            ))}
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6, lineHeight: 1.45 }}>{s.visibility === 'team' ? 'Only the care-team group below sees needs — gentler where guilt-pressure is the concern.' : 'Every member sees needs — best for turnout.'}</div>
          {s.visibility === 'team' && (!s.adminGroupId || teamLinked.length === 0) ? <div style={{ marginTop: 8, padding: '9px 11px', borderRadius: 10, background: 'color-mix(in oklab, var(--clay) 10%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 35%, transparent)', fontSize: 12, color: 'var(--clay-ink)', lineHeight: 1.45 }}>⚠ {s.adminGroupId ? 'Your care team has nobody on it yet' : 'No care team is selected below'} — with this setting <b>no one will see open needs</b>. {s.adminGroupId ? 'Tap “Members” to add people' : 'Pick or create a care team'}, or switch to “The whole church.”</div> : null}
        </div>
        <div style={{ marginTop: 8, padding: '10px 12px', borderRadius: 12, border: '1px solid var(--line)' }}>
          <div style={mealsLbl}>WHO CAN OPEN A NEED?</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {[['steward', 'Stewards + care team'], ['member', 'Any member']].map(([k, lbl]) => (
              <button key={k} onClick={() => setAll({ openedBy: k })} style={{ flex: 1, padding: '9px 12px', borderRadius: 10, border: '1px solid var(--line)', background: s.openedBy === k ? 'var(--clay)' : 'var(--surface)', color: s.openedBy === k ? '#fff' : 'var(--ink)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>{lbl}</button>
            ))}
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 6, lineHeight: 1.45 }}>{s.openedBy === 'member' ? 'Anyone can open a need — for themselves or someone else.' : 'Stewards + the care team open needs — keeps triage pastoral.'}</div>
        </div>
        <div style={{ marginTop: 8, padding: '10px 12px', borderRadius: 12, border: '1px solid var(--line)' }}>
          <div style={mealsLbl}>CARE-TEAM GROUP</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5, marginBottom: 8 }}>This group can also open and manage needs. Pick an existing group, or create a care team.</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select value={s.adminGroupId || ''} onChange={e => setAll({ adminGroupId: e.target.value })} style={{ ...mealsFld, flex: 1 }}>
              <option value="">— None (stewards only) —</option>
              {teamGroups.map(g => <option key={g.id} value={g.id}>{g.name || g.id}</option>)}
            </select>
            {selectedTeam ? <button onClick={() => setEditTeam(selectedTeam)} className="sk-btn sk-btn--ghost" style={{ padding: '9px 13px', fontSize: 13, flexShrink: 0 }}><Icon name="users" size={15} color="currentColor" /> Members</button> : null}
          </div>
          {/* SAY IT WHEN THE TEAM IS EMPTY, in every visibility. "Stewards + care team" is the default for
              who may open a need, and that grant is the relay's careAdmin — which reads the roster's LINKED
              people. A care team with nobody on it therefore does nothing at all, and until now the only
              warning was on the one visibility setting most churches don't pick. */}
          {selectedTeam && teamLinked.length === 0 ? <div style={{ marginTop: 8, padding: '9px 11px', borderRadius: 10, background: 'color-mix(in oklab, var(--clay) 10%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 35%, transparent)', fontSize: 12, color: 'var(--clay-ink)', lineHeight: 1.45 }}>⚠ <b>Nobody is on “{selectedTeam.name || 'this team'}” yet</b>{teamPeople.length ? ' who has the app' : ''} — so it can’t open or manage needs, and “ask for help” won’t reach it. Tap <b>Members</b>{teamPeople.length ? ' and link each person to their app account.' : ' to add people.'}</div> : null}
          <button onClick={createCareTeam} disabled={creating} style={{ marginTop: 10, display: 'inline-flex', alignItems: 'center', gap: 7, border: '1px dashed var(--line)', background: 'var(--surface-2)', color: 'var(--clay-ink)', borderRadius: 11, padding: '9px 14px', fontSize: 13, fontWeight: 700, cursor: creating ? 'default' : 'pointer', fontFamily: 'var(--font-ui)', opacity: creating ? 0.6 : 1 }}>
            <Icon name="plus" size={15} color="currentColor" /> {creating ? 'Creating…' : 'Create a care team'}</button>
        </div>
        {editTeam ? <RosterModal team={editTeam} roster={rosters.find(r => r.team === editTeam.id)} members={(members || []).filter(m => !(m && m.pubkey && blockedKeys.has(String(m.pubkey).toLowerCase())))} onCreate={publishCareTeam} onClose={() => setEditTeam(null)} /> : null}
      </React.Fragment> : null}
    </React.Fragment>
  );
}
window.DashMealsPanel = DashMealsPanel;

// ────────────────────────────────────────────────────────────────────────────────
// Main console tab
// ────────────────────────────────────────────────────────────────────────────────
// Emergency "mark as safe" roll-call — start a check (church/steward/care-team), then watch who's safe / needs
// help / hasn't responded. Responses are encrypted to us; we decrypt them here for the roll call.
function SafetyCheckPanel() {
  const members = window.useStewardMembers ? window.useStewardMembers() : [];
  const dir = window.useStewardDirectory ? window.useStewardDirectory() : {};
  const [check, setCheck] = React.useState(null);
  const [responses, setResponses] = React.useState([]);
  const [open, setOpen] = React.useState(false);   // is the safety-check MODAL open? Whether a check is LIVE comes only from `check` (the subscription), never from this
  const [msg, setMsg] = React.useState('Are you safe? Please let us know.');
  const [busy, setBusy] = React.useState(false);
  const [sendErr, setSendErr] = React.useState('');   // SECURITY-AUDIT-2026-07-18: surface a failed send so the steward doesn't believe the church was alerted when it wasn't
  // WHO READS THE REPLIES. Chosen here, at the moment the check is started, and sealed into the check itself
  // so a member's app can seal its answer to exactly that audience. Default: stewards. The church key is always
  // a reader too (see startSafetyCheck) — a reply only one volunteer's phone can open is one that vanishes with
  // that phone, and this is the feature where that is most likely.
  const [audience, setAudience] = React.useState('stewards');
  const [endErr, setEndErr] = React.useState('');   // a FAILED END, kept apart from sendErr so it can never surface in the "Start a safety check" composer
  const [confirmEnd, setConfirmEnd] = React.useState(false);   // ending a LIVE check is deliberate, never a stray "close"
  React.useEffect(() => { if (!(window.Steward && window.Steward.subscribeSafetyCheck)) return; const u = window.Steward.subscribeSafetyCheck(setCheck); return () => { try { u(); } catch (e) {} }; }, []);
  React.useEffect(() => { if (!check || !(window.Steward && window.Steward.subscribeSafetyResponses)) { setResponses([]); return; } const u = window.Steward.subscribeSafetyResponses(check.id, setResponses); return () => { try { u(); } catch (e) {} }; }, [check && check.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = pk => (dir[pk] && dir[pk].name) || ((members.find(m => m.pubkey === pk) || {}).name) || (pk ? pk.slice(0, 8) + '…' : '?');
  const start = async () => {
    if (busy) return; setBusy(true); setSendErr('');
    let ok = null; try { ok = await window.Steward.startSafetyCheck(msg, audience); } catch (e) {}
    setBusy(false);
    // SECURITY-AUDIT-2026-07-18: only dismiss the composer on a real ACK; on failure keep it open and TELL the
    // steward, so a silent all-relays-down failure can't masquerade as "everyone was alerted".
    // The modal stays open on success: `check` is then set, so the same modal turns into the live roll-call.
    if (!ok) setSendErr("Couldn't send — you may be offline or every relay is unreachable. Nobody was alerted. Try again.");
  };
  // ENDING A SAFETY CHECK IS THE MOMENT A CHURCH STOPS LOOKING FOR PEOPLE. Audit 2026-09-02 #17.
  // This swallowed the result and closed the confirm regardless, so a steward whose "end" never reached a
  // relay believed the roll-call was over while it was still live on every member's phone — and members who
  // had not answered were still being counted as unaccounted for. `start()` twelve lines above already
  // reports this way; this is the same treatment for the other end of it.
  const closeCheck = async () => {
    if (busy) return;
    setBusy(true); setEndErr('');
    let ev = null;
    try { ev = await window.Steward.closeSafetyCheck(check && check.id); } catch (e) { ev = null; }
    setBusy(false);
    if (ev) { setConfirmEnd(false); setEndErr(''); }   // the modal closes when the subscription reports the check gone (effect below)
    else setEndErr("Couldn\u2019t end the check \u2014 it may not have reached any relay. It is still live, and members are still being asked to mark themselves safe.");
  };
  // Dedicated effect, NOT folded into the check-keyed effects above/below: both return early on !check, so they
  // would never fire when a check ENDS (check -> null). This one runs on every change of check id, including to none.
  React.useEffect(() => { setEndErr(''); }, [check && check.id]);
  // The check ENDED (this steward's End, another steward's, or expiry): close the modal rather than let it flip to the
  // composer with nothing live. A null -> id change (a send that succeeded) keeps check truthy, so the modal stays
  // open and turns into the live roll-call. A dormant mount, or opening the composer, is not an id change.
  React.useEffect(() => { if (!check) setOpen(false); }, [check && check.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Closing the modal is NOT ending the check: nothing here calls closeSafetyCheck. Only closeCheck() above does, on a button press.
  const closeModal = () => { setOpen(false); setSendErr(''); setConfirmEnd(false); };
  const openModal = () => { setSendErr(''); setOpen(true); };
  const dlgRef = useStewDialog(closeModal, open);

  const blockedKeys = new Set(((window.useStewardBlocked ? window.useStewardBlocked() : []) || []).map(p => String(p || '').toLowerCase()));   // a blocked person is in NO bucket of the roll-call
  const isBlocked = (pk) => blockedKeys.has(String(pk || '').toLowerCase());
  const roster = (members || []).filter(m => m && m.pubkey && !isBlocked(m.pubkey));
  const byPk = {}; (responses || []).forEach(r => { byPk[r.pubkey] = r; });
  const safe = [], help = [], noResp = [];
  roster.forEach(m => { const r = byPk[m.pubkey]; if (!r) noResp.push({ pubkey: m.pubkey, name: m.name || nameOf(m.pubkey) }); else if (r.status === 'help') help.push({ ...r, name: m.name || nameOf(m.pubkey) }); else safe.push({ ...r, name: m.name || nameOf(m.pubkey) }); });
  // a response from someone not in the current directory (sync lag / just-joined) — name it honestly rather than showing raw hex
  (responses || []).forEach(r => { if (!isBlocked(r.pubkey) && !roster.find(m => m.pubkey === r.pubkey)) { const nm = (dir[r.pubkey] && dir[r.pubkey].name) || ((members.find(m => m.pubkey === r.pubkey) || {}).name) || null; (r.status === 'help' ? help : safe).push({ ...r, name: nm || 'A member (not in your directory)' }); } });

  const stat = (n, label, tone) => <div style={{ flex: 1, textAlign: 'center', padding: '10px 6px', borderRadius: 12, background: 'var(--surface-2)' }}><div style={{ fontSize: 26, fontWeight: 800, color: tone, fontFamily: 'var(--font-display)' }}>{n}</div><div style={{ fontSize: 11.5, color: 'var(--ink-3)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px' }}>{label}</div></div>;
  const nameRow = (p, tone) => <div key={p.pubkey} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '7px 0', borderTop: '1px solid var(--line)', fontSize: 13.5 }}><span style={{ fontWeight: 600, color: tone || 'var(--ink)' }}>{p.name}{p.note ? <span style={{ color: 'var(--ink-3)', fontWeight: 400 }}> — {p.note}</span> : ''}</span></div>;
  const rollList = { maxHeight: 288, overflowY: 'auto', marginTop: 2 };   // a whole-church roll-call can be long — cap height + scroll rather than a giant DOM list

  const live = !!check;
  // THE ONLY PERSISTENT ELEMENT ON THE CARE PAGE. When a check is live the button says so, to the eye (clay dot + "live")
  // and to a screen reader (aria-label), because the roll-call itself is behind a modal a steward may have closed.
  const liveLabel = 'Safety check — live' + (help.length ? ', ' + help.length + ' need help' : '');
  const openBtn = (
    <div style={{ margin: '18px 0 20px' }}>
      <button onClick={openModal} className="sk-btn sk-btn--ghost" aria-haspopup="dialog" aria-label={live ? liveLabel : undefined} data-live={live ? 'true' : undefined}
        style={{ padding: '7px 12px', fontSize: 13, gap: 7, ...(live ? { borderColor: 'var(--clay)', color: 'var(--clay-deep, #b4462f)' } : null) }}
        title={live ? 'A safety check is live — open the roll-call' : 'Ask everyone to mark themselves safe after a raid/disaster — replies are encrypted to you'}>
        <Icon name="shield" size={15} color="currentColor" /> Safety check
        {live ? <span data-live-marker="true" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 800 }}><span style={{ width: 8, height: 8, borderRadius: 999, background: 'var(--clay)', flexShrink: 0 }} /> live</span> : null}
      </button>
    </div>
  );
  const closeBtn = <button onClick={closeModal} aria-label="Close" title="Close" className="sk-btn sk-btn--ghost" style={{ padding: '6px 11px', fontSize: 12.5, whiteSpace: 'nowrap' }}>Close</button>;

  const composer = (
    <div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: 14.5, fontFamily: 'var(--font-display)' }}>Start a safety check</div>
        <div style={{ fontSize: 12, color: 'var(--ink-2)', margin: '3px 0 0', lineHeight: 1.45 }}>Ask everyone to mark themselves safe after a raid/disaster. Replies are encrypted to you.</div>
      </div>
      <textarea value={msg} onChange={e => setMsg(e.target.value)} rows={2} maxLength={280} style={{ width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 14, color: 'var(--ink)', fontFamily: 'var(--font-ui)', resize: 'vertical', lineHeight: 1.4, marginTop: 10 }} />
      {sendErr ? <div role="alert" style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 700, margin: '8px 0 0', lineHeight: 1.45 }}>{sendErr}</div> : null}
      {/* Who may read the replies. Stated as a consequence, not a label — "I need help" is the most sensitive
          thing this product carries, and the steward is choosing who sees it. */}
      <div style={{ marginTop: 12 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 6 }}>Who can read the replies</div>
        <div style={{ display: 'flex', gap: 8 }}>
          {[['stewards', 'Your stewards'], ['care', 'Care team only']].map(([k, label]) => (
            <button key={k} onClick={() => setAudience(k)} aria-pressed={audience === k}
              style={{ flex: 1, padding: '9px 10px', borderRadius: 11, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: 700,
                border: '1px solid ' + (audience === k ? 'var(--clay)' : 'var(--line)'),
                background: audience === k ? 'color-mix(in oklab, var(--clay) 10%, var(--surface))' : 'var(--surface)',
                color: audience === k ? 'var(--clay-ink)' : 'var(--ink-2)' }}>{label}</button>
          ))}
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 7, lineHeight: 1.45 }}>
          {audience === 'care'
            ? 'Only your care team will be able to open the answers — including anyone who says they need help. You will too, as the church key holder.'
            : 'Every steward will be able to open the answers, including anyone who says they need help. You will too, as the church key holder.'}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
        <button onClick={closeModal} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 10 }}>Cancel</button>
        <button onClick={start} disabled={busy} className="sk-btn sk-btn--clay" style={{ flex: 2, padding: 10 }}>{busy ? 'Sending…' : 'Send to everyone'}</button>
      </div>
    </div>
  );

  const liveView = check ? (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 15, fontFamily: 'var(--font-display)', color: 'var(--clay-deep, #b4462f)' }}>Safety check is live</div>
          <div style={{ fontSize: 13, color: 'var(--ink)', marginTop: 3 }}>{check.message}</div>
        </div>
        {confirmEnd ? (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
            <span style={{ fontSize: 12, color: 'var(--ink-2)', whiteSpace: 'nowrap' }}>End for everyone?</span>
            <button onClick={() => { setConfirmEnd(false); setEndErr(''); }} className="sk-btn sk-btn--ghost" style={{ padding: '6px 10px', fontSize: 12.5 }}>Keep live</button>
            <button onClick={closeCheck} disabled={busy} className="sk-btn sk-btn--clay" style={{ padding: '6px 10px', fontSize: 12.5 }}>End check</button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
            {closeBtn}
            <button onClick={() => setConfirmEnd(true)} className="sk-btn sk-btn--ghost" style={{ padding: '8px 12px', fontSize: 13, whiteSpace: 'nowrap' }}>End check</button>
          </div>
        )}
      </div>
      {endErr ? <div role="alert" style={{ fontSize: 12.5, color: 'var(--clay-ink)', fontWeight: 700, margin: '8px 0 0', lineHeight: 1.45 }}>{endErr}</div> : null}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        {stat(help.length, 'Need help', 'var(--clay-deep, #b4462f)')}
        {stat(safe.length, 'Safe', 'var(--sage, #4f7a5e)')}
        {stat(noResp.length, 'No reply', 'var(--ink-3)')}
      </div>
      {help.length > 0 && <div style={{ marginTop: 12 }}><div style={{ fontSize: 11.5, fontWeight: 800, color: 'var(--clay-deep, #b4462f)', textTransform: 'uppercase', letterSpacing: '.4px' }}>Need help</div><div style={rollList}>{help.map(p => nameRow(p, 'var(--clay-deep, #b4462f)'))}</div></div>}
      {safe.length > 0 && <div style={{ marginTop: 12 }}><div style={{ fontSize: 11.5, fontWeight: 800, color: 'var(--sage, #4f7a5e)', textTransform: 'uppercase', letterSpacing: '.4px' }}>Safe</div><div style={rollList}>{safe.map(p => nameRow(p))}</div></div>}
      {noResp.length > 0 && <div style={{ marginTop: 12 }}><div style={{ fontSize: 11.5, fontWeight: 800, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '.4px' }}>No reply yet</div><div style={rollList}>{noResp.map(p => nameRow(p, 'var(--ink-3)'))}</div></div>}
    </div>
  ) : null;

  return (
    <div>
      {openBtn}
      {open ? (
        <div onClick={closeModal} style={{ position: 'fixed', overflowY: 'auto', inset: 0, zIndex: 200, display: 'flex', alignItems: 'safe center', justifyContent: 'center', padding: 18, background: 'color-mix(in oklab, var(--ink) 34%, transparent)', backdropFilter: 'blur(3px)', animation: 'lumenFade .18s ease both' }}>
          <div ref={dlgRef} role="dialog" aria-modal="true" aria-label={check ? 'Safety check is live' : 'Start a safety check'} tabIndex={-1} onClick={e => e.stopPropagation()}
            style={{ width: 560, maxWidth: '100%', maxHeight: '92%', overflowY: 'auto', boxSizing: 'border-box', padding: 16, borderRadius: 22, background: 'var(--paper)', border: '1px solid var(--clay)', boxShadow: '0 24px 70px rgba(0,0,0,.28)', animation: 'lumenScale .22s cubic-bezier(.2,.8,.3,1.1) both' }}>
            {check ? liveView : composer}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Console-side "Ask for help" triage: incoming requests → Set up help (a need) / Message (shared thread) /
// Dismiss. Mirrors the members-app care-admin view; the owner console decrypts via the church key.
function StewCareChat({ reqId, requesterPub, title, onClose }) {
  const [msgs, setMsgs] = React.useState([]);
  const [text, setText] = React.useState('');
  const [err, setErr] = React.useState('');
  const [menuMsg, setMenuMsg] = React.useState(null);
  const [dotsMsg, setDotsMsg] = React.useState(null);   // the ⋯ (Reply-only) popup, separate from the right-click menu
  // SWIPE TO REPLY (APK) — the shared TrinityReplyKit (app/reply-kit.jsx); one row is dragged at a time.
  const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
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
  React.useEffect(() => { let u = null; try { u = window.StewardMeals.subscribeCareChat(reqId, setMsgs); } catch (e) {} return () => { try { u && u(); } catch (e) {} }; }, [reqId]);
  React.useEffect(() => { try { endRef.current && endRef.current.scrollIntoView({ block: 'end' }); } catch (e) {} }, [msgs.length]);
  const send = async () => {
    const t = text.trim(); if (!t) return;
    const opts = {};
    if (replyTo) opts.replyTo = replyTo.id;
    setText(''); setReplyTo(null); setErr('');
    let ok = null; try { ok = await window.StewardMeals.sendCareChat(reqId, requesterPub, t, Object.keys(opts).length ? opts : undefined); } catch (e) {}
    if (!ok) { setText(t); setErr('Couldn\u2019t send \u2014 we couldn\u2019t confirm who this conversation reaches. Check your connection and try again.'); }
  };
  const react = async (msgId, emoji) => { setMenuMsg(null); try { await window.StewardMeals.sendCareChat(reqId, requesterPub, '', { reaction: emoji, replyTo: msgId }); } catch (e) {} };
  const startReply = (m) => { setMenuMsg(null); setDotsMsg(null); setReplyTo(m); try { inputRef.current && inputRef.current.focus(); } catch (e) {} };
  const textMsgs = msgs.filter(m => m.text);
  const reactionsByMsg = {};
  msgs.filter(m => m.reaction && m.replyTo).forEach(m => { if (!reactionsByMsg[m.replyTo]) reactionsByMsg[m.replyTo] = []; reactionsByMsg[m.replyTo].push(m.reaction); });
  const canReply = (m) => !!m && !!m.id;
  const swipe = (m) => isNative && canReply(m)
    ? TrinityReplyKit.handlers(swipeSt, (v) => setSwipeAt(v ? { id: m.id, dx: v } : (p => p.dx ? { id: '', dx: 0 } : p)), () => startReply(m))
    : {};
  const msgById = {};
  textMsgs.forEach(m => { msgById[m.id] = m; });
  React.useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  (typeof useStewModalOpen === 'function' ? useStewModalOpen : () => React.useEffect(() => {}, []))(true);
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(40,32,24,.42)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={e => { e.stopPropagation(); setMenuMsg(null); }} role="dialog" aria-modal="true" aria-label="Care conversation" style={{ width: 440, maxWidth: '92%', height: '70vh', display: 'flex', flexDirection: 'column', background: 'var(--surface)', borderRadius: 20, border: '1px solid var(--line)', overflow: 'hidden' }}>
        <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}><Icon name="heart" size={17} color="var(--clay)" /><div style={{ flex: 1, fontWeight: 800, fontSize: 15 }}>{title || 'Care conversation'}</div><button onClick={onClose} aria-label="Close this conversation" title="Close this conversation" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex' }}><Icon name="x" size={18} color="currentColor" /></button></div>
        <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 7 }}>
          {textMsgs.length === 0 ? <div style={{ margin: 'auto', color: 'var(--ink-3)', fontSize: 13 }}>No messages yet.</div> : null}
          {textMsgs.map(m => {
            const rxns = reactionsByMsg[m.id];
            const quoted = m.replyTo && msgById[m.replyTo];
            const copy = () => { try { navigator.clipboard.writeText(m.text); } catch {} };
            return (
            <div key={m.id} {...swipe(m)} style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', maxWidth: '80%', position: 'relative', ...(isNative ? TrinityReplyKit.style(swipeAt.id === m.id ? swipeAt.dx : 0) : {}) }}>
              {swipeAt.id === m.id ? TrinityReplyKit.cue(swipeAt.dx) : null}
              {quoted ? TrinityReplyKit.quote({ variant: 'line', size: 11, maxWidth: '100%', text: quoted.text ? quoted.text.slice(0, 80) : '' }) : (m.replyTo ? TrinityReplyKit.quote({ variant: 'line', size: 11, missing: true }) : null)}
              <div onContextMenu={e => { e.preventDefault(); setMenuMsg(menuMsg === m.id ? null : m.id); }} style={{ padding: '8px 12px', borderRadius: 13, background: m.mine ? 'var(--clay)' : 'var(--surface-2)', color: m.mine ? '#fff' : 'var(--ink)', fontSize: 14, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.text}</div>
              {canReply(m) ? (
                <button onClick={() => setDotsMsg(dotsMsg === m.id ? null : m.id)} title="Message actions" aria-label="Message actions" aria-haspopup="menu" aria-expanded={dotsMsg === m.id}
                  {...TrinityReplyKit.dotsProps(isNative, 24, { position: 'absolute', top: -6, [m.mine ? 'left' : 'right']: -30, border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 999, width: 24, height: 24, cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center' })}><Icon name="dots" size={14} /></button>
              ) : null}
              {/* REPLY ONLY. The ⋯ offers Reply and nothing else on purpose: reactions and Copy stay on the right-click menu as before.
                  It DROPS FROM THE ⋯ BUTTON (top: 20, just under the 24px button at top:-6), its near edge pinned to the dots'
                  side (the bubble's INNER edge: left:'100%' for the other person, right:'100%' for mine) and grows inward. It
                  used to open at `top: 100%` (the bubble's BOTTOM): on a tall message that is far below the dots, detached from
                  its own message — the defect fixed in the member app (app/screens-chat.jsx). menuIntoView scrolls it into the
                  sheet and clamps it back into the viewport in both axes. */}
              {dotsMsg === m.id ? (
                <div data-reply-menu="down" ref={menuIntoView} onClick={e => e.stopPropagation()} style={{ position: 'absolute', top: 20, [m.mine ? 'right' : 'left']: '100%', zIndex: 10, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 12, boxShadow: 'var(--shadow-lg)', padding: 5, minWidth: 130 }}>
                  <button onClick={() => startReply(m)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', border: 'none', background: 'none', cursor: 'pointer', padding: '8px 10px', borderRadius: 8, fontSize: 13, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="reply" size={14} color="var(--ink-2)" /> Reply</button>
                </div>
              ) : null}
              {rxns ? <div style={{ display: 'flex', gap: 2, flexWrap: 'wrap', margin: '2px 5px 0', justifyContent: m.mine ? 'flex-end' : 'flex-start' }}>{rxns.map((r, i) => <span key={i} style={{ fontSize: 13, lineHeight: 1 }}>{r}</span>)}</div> : null}
              {menuMsg === m.id ? <div onClick={e => e.stopPropagation()} style={{ position: 'absolute', bottom: '100%', [m.mine ? 'right' : 'left']: 0, marginBottom: 4, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: 6, display: 'flex', flexDirection: 'column', gap: 2, zIndex: 10, minWidth: 140 }}>
                <div style={{ display: 'flex', gap: 4, padding: '4px 6px' }}>{REACTIONS.map(emoji => <button key={emoji} onClick={() => react(m.id, emoji)} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: 18, padding: '2px 3px', borderRadius: 8 }}>{emoji}</button>)}</div>
                <button onClick={() => startReply(m)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 10px', border: 'none', background: 'none', cursor: 'pointer', borderRadius: 8, fontSize: 13, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="reply" size={14} color="var(--ink-2)" /> Reply</button>
                <button onClick={() => { copy(); setMenuMsg(null); }} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 10px', border: 'none', background: 'none', cursor: 'pointer', borderRadius: 8, fontSize: 13, fontWeight: 600, color: 'var(--ink)', textAlign: 'left' }}><Icon name="copy" size={14} color="var(--ink-2)" /> Copy</button>
              </div> : null}
            </div>);
          })}
          <div ref={endRef} />
        </div>
        {err ? <div role="alert" style={{ fontSize: 12.5, lineHeight: 1.45, padding: '10px 14px', borderTop: '1px solid color-mix(in oklab, var(--clay) 26%, var(--line))', background: 'color-mix(in oklab, var(--clay) 10%, var(--surface))', color: 'var(--ink)' }}>{err}</div> : null}
        {replyTo ? TrinityReplyKit.bar({ variant: 'console', who: replyTo.mine ? 'yourself' : 'them', text: replyTo.text ? replyTo.text.slice(0, 60) : '', onCancel: () => setReplyTo(null) }) : null}
        <div style={{ display: 'flex', gap: 8, padding: 12, borderTop: replyTo ? 'none' : '1px solid var(--line)' }}>
          <input ref={inputRef} value={text} maxLength={4000} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} placeholder="Write a message…" style={{ flex: 1, padding: '10px 13px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 14, outline: 'none' }} />
          <button onClick={send} aria-label="Send this reply" title="Send this reply" className="sk-btn sk-btn--clay" style={{ padding: '0 16px' }}><Icon name="send" size={16} color="var(--on-clay)" /></button>
        </div>
      </div>
    </div>
  );
}
function StewApproveSheet({ req, who, onClose, onDone }) {
  // Calendar days must never round-trip through UTC — local-midnight parse + toISOString renders the PREVIOUS
  // day east of Greenwich (BST), which published needs dated yesterday (already expired → invisible).
  const _pad = (n) => String(n).padStart(2, '0');
  const localToday = () => { const x = new Date(); return x.getFullYear() + '-' + _pad(x.getMonth() + 1) + '-' + _pad(x.getDate()); };
  const dayRange = (a, b) => { const out = []; try { const [y1, m1, d1] = a.split('-').map(Number); const [y2, m2, d2] = b.split('-').map(Number); let t = Date.UTC(y1, m1 - 1, d1); const end = Date.UTC(y2, m2 - 1, d2); for (let i = 0; i < 90 && t <= end; i++) { out.push(new Date(t).toISOString().slice(0, 10)); t += 86400000; } } catch (x) {} return out; };
  const today = localToday();
  // DO NOT GUESS THE DAY — and this is the sheet a steward actually uses; the member app has its own copy,
  // and fixing only that one would have left the real path exactly as it was.
  // These started on today, so a request whose own words say "Hospital appointment Thursday" was set up for
  // today, the vicar left the box alone, and the volunteer was booked to drive her on the Sunday. She could
  // not correct it afterwards. Nothing here can know which day is meant — the day is in the asker's sentence,
  // in English — so it must not pretend to. Empty makes the steward read what they asked for.
  const [start, setStart] = React.useState('');
  const [end, setEnd] = React.useState('');
  const [notes, setNotes] = React.useState(req.note || '');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  // A NEED WITH NO DAYS CANNOT BE SIGNED UP FOR, so this sheet must not be able to open one. dayRange()
  // returns [] for a blank or unparseable start date — "".split('-') gives NaN, Date.UTC(NaN…) is NaN, and
  // `NaN <= end` is false, so the loop never runs and the catch never fires. The button was disabled only
  // while busy, so the steward published an empty need and the list then reported it as covered.
  // This is the path that produced the one in the simulation of 2026-08-19 (R3-5): the main need form has
  // always refused an empty day list, but a steward converting a member's request into a need comes through
  // HERE, and here there was no guard at all.
  const dates = start ? dayRange(start, (!end || end < start) ? start : end) : [];
  const submit = async () => {
    // This sheet ALREADY refuses a need with no days, and says so on screen — see the line below the date
    // boxes. That guard was written when the boxes were pre-filled, so it could never fire; now that the day
    // has to be chosen it is the thing that catches an empty one. Nothing new is needed here, and a second
    // message would only say the same thing twice.
    if (!dates.length) return;
    setBusy(true); setErr('');
    let ok = null; try { ok = await window.StewardMeals.approveCareRequest(req, { dates, notes, who }); } catch (x) {}
    setBusy(false);
    if (!ok) { setErr('Couldn’t set this up — it didn’t reach the church, so nothing has changed. Try again in a moment.'); return; }
    onDone(ok);
  };
  // REGISTER AS A MODAL. Full-viewport overlay, so the console's error banner has to know it is up in order
  // to get out of the way of its heading — see the long note in WizShell for why this is written as an
  // expression rather than a bare call or a named helper.
  (typeof useStewModalOpen === 'function' ? useStewModalOpen : () => React.useEffect(() => {}, []))(true);
  const fld = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 14 };
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(40,32,24,.42)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: 420, maxWidth: '92%', background: 'var(--surface)', borderRadius: 20, border: '1px solid var(--line)', padding: 24 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 19 }}>Set up help</div>
        <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '6px 0 14px', lineHeight: 1.5 }}>Opens a need the church can sign up for. Pick the dates.</p>
        {!dates.length ? <div style={{ fontSize: 12.5, color: 'var(--clay-deep, #b4462f)', margin: '0 0 10px', lineHeight: 1.45 }}>Pick the days first — a need with no days is one nobody can sign up to.</div> : null}
        {err ? <div role="alert" style={{ fontSize: 12.5, color: 'var(--clay-deep, #b4462f)', margin: '0 0 10px', lineHeight: 1.45 }}>{err}</div> : null}
        <div style={{ display: 'flex', gap: 10 }}>
          <div style={{ flex: 1 }}><div style={mealsLbl}>FROM</div><input aria-label="From" type="date" value={start} onChange={e => setStart(e.target.value)} style={fld} /></div>
          <div style={{ flex: 1 }}><div style={mealsLbl}>TO</div><input aria-label="To" type="date" value={end} min={start} onChange={e => setEnd(e.target.value)} style={fld} /></div>
        </div>
        <div style={{ ...mealsLbl, marginTop: 12 }}>NOTES</div>
        <textarea value={notes} onChange={e => setNotes(e.target.value)} style={{ ...fld, minHeight: 64, resize: 'vertical' }} />
        <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
          <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ flex: 1, padding: 11 }}>Cancel</button>
          <button onClick={submit} disabled={busy || !dates.length} className="sk-btn sk-btn--clay" style={{ flex: 2, padding: 11, opacity: (busy || !dates.length) ? 0.5 : 1 }}>{busy ? 'Setting up…' : 'Open the need'}</button>
        </div>
      </div>
    </div>
  );
}
function StewCareRequests() {
  const church = window.useStewardChurch ? window.useStewardChurch() : {};   // re-subscribe once the church key is ready (subscribe no-ops while churchPub is null)
  const members = window.useStewardMembers ? window.useStewardMembers() : [];
  const nameOf = (pk) => { const m = (members || []).find(x => (x.pubkey || '').toLowerCase() === String(pk || '').toLowerCase()); return (m && m.name) || ''; };
  const [reqs, setReqs] = React.useState([]);
  const [approving, setApproving] = React.useState(null);
  const [closing, setClosing] = React.useState(null);    // request id awaiting "yes, close it"
  const [closeErr, setCloseErr] = React.useState('');
  // "The need went up, the request did not close" is neither a success nor a failure, and it is the ONLY
  // state in which a steward must go back and do something. It gets its own line rather than the per-row
  // closeErr, which renders on every row at once.
  const [halfDone, setHalfDone] = React.useState('');
  const [chatting, setChatting] = React.useState(null);
  // RE-SUBSCRIBE AFTER A RELAY COMES BACK. This listed only [church.npub], so a socket that dropped and
  // returned left the list frozen at whatever it held when the connection died. Measured 2026-09-04: with
  // the relay stopped mid-operation and restarted, the console showed a care request as STILL NEEDING
  // "Set up help" while simultaneously showing the need it had already created from it — the relay held the
  // carereqstatus that closed it, and a reload was the only cure. A steward reading that screen sets the
  // same help up twice. The Overview banner beside this already carries _ovConn for exactly this reason
  // (app/stew-dashboard.jsx:2112); this is the same fix, and useStewardConn is the same source of truth.
  // A REQUEST STAYS ON THIS LIST WHILE ITS THREAD HAS A MESSAGE NOBODY HAS ANSWERED (sim item 24). It used to
  // leave the moment "Set up help" or Close wrote its status, and took its only Message button with it — so a
  // member who went on writing after that was heard by nobody. `newMessage` is decided by the engine
  // (careThreadAttention): set up or closed, the ASKER has written since, and no team reply follows.
  const _careConn = window.useStewardConn ? window.useStewardConn() : 0;
  React.useEffect(() => { let u = null; try { u = window.StewardMeals.subscribeCareRequests(list => setReqs((list || []).filter(r => r.status === 'open' || r.newMessage))); } catch (e) {} return () => { try { u && u(); } catch (e) {} }; }, [church.npub, _careConn]);
  // A YOUNG PERSON'S REQUEST IS NOT ORDINARY CARE, AND MUST NOT SIT IN THE SAME LIST.
  // Owner, 2026-08-26: children's care must be "separate to other standard care requests".
  //
  // The relay already refuses to serve one of these to anybody the church has not cleared, and the child's
  // phone seals it to nobody else — so a request appearing here at all means this console is entitled to it.
  // What is left is the console's own honesty: shown among a dozen meal trains and lifts it reads as one more
  // errand, and the control beside it — "Set up help" — publishes a NEED, which the whole congregation reads
  // and signs up to. That is how a child's private disclosure becomes a notice board item with their name on.
  const _sg = window.useStewardSafeguard ? window.useStewardSafeguard() : { minors: [], approved: [], minorsKnown: false };
  const _minors = new Set((_sg.minors || []).map(x => String(x || '').toLowerCase()));
  // FAIL CLOSED WHILE WE DO NOT YET KNOW WHO THE CHILDREN ARE. Audit 2026-09-02 #3.
  //
  // This asked the minors list a question it could not yet answer. The lists arrive over a subscription, so
  // for the first moments of every console mount `_minors` is EMPTY — and an empty set answers "no" to
  // "is this from a child?" exactly as confidently as a loaded one does. A request arriving in that window
  // was filed with the adults, under the "Set up help" button, and that button publishes a NEED the whole
  // congregation reads and signs up to. That is a child's private disclosure turned into a notice board item
  // with their name on it, and nothing about the screen looked wrong.
  //
  // `minorsKnown` and NOT `loaded`: `loaded` requires the minors DOCUMENT, which a church that has never
  // marked a child never publishes, so gating on it would put every request in the confidential section for
  // ever in exactly those churches — the care module silently switched off. See subscribeSafeguard.
  // FAIL CLOSED ON ABSENT, not open. This read `!== false`, so a payload with no `minorsKnown` key counted
  // as "known" — and the hook's own pre-subscription default was exactly such a payload, so on first paint
  // every request was classed by an empty minors list. That is the bug this gate exists to stop, still
  // happening. `=== true` is the only reading that is safe when the answer is missing.
  // ALSO FAIL CLOSED FOR A SCOPED DELEGATE WHO IS NOT SHOWN THE CHILDREN LIST. `minorsKnown` turns true for a
  // care-only steward on EOSE-while-authenticated with an EMPTY minors set (the relay withholds minors: from a
  // steward who lacks Safeguarding), which would file a child's request with the adults and offer "Set up help" —
  // publishing a congregation-wide NEED with the child's name on it. readyToHelpCanSeeChildren (the same helper
  // StewReadyToHelp uses) returns true only when this console can positively say who the children are; on anything
  // less, every request is held confidential. Users of the helper listed at its definition.
  const _canSeeChildren = readyToHelpCanSeeChildren(_sg, window.Steward);
  const isChild = (r) => !_canSeeChildren || _minors.has(String(r && r.from || '').toLowerCase());
  const childReqs = reqs.filter(isChild), adultReqs = reqs.filter(r => !isChild(r));
  // THE CHAT MODAL OUTLIVES THE LIST. A reply makes the request's newest message the team's, which takes a returned
  // row OFF the list — and with it, when it was the last row, this whole component, and so the conversation the
  // steward was in the middle of typing. Hold the component open while a conversation is.
  if (!reqs.length && !chatting) return null;
  const renderRow = (r, child) => (
        <div key={r.id} style={{ padding: 14, borderRadius: 14, background: 'var(--surface)', border: '1.5px solid color-mix(in oklab, var(--clay) 32%, var(--line))', marginBottom: 9 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
            <div style={{ width: 34, height: 34, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay-ink)' }}><Icon name={MEALS_TYPE_ICON[r.type] || 'heart'} size={18} /></div>
            <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 14.5 }}>{mealsTypeLabel(r)}{r.forSelf === false && r.forName ? ' · for ' + r.forName : (nameOf(r.from) ? ' · for ' + nameOf(r.from) : '')}</div><div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{r.status === 'open' ? 'Asked for help' : (r.status === 'approved' ? 'Wrote again — help is already set up' : 'Wrote again — you had closed this request')}</div></div>
          </div>
          {closeErr && closing === null ? <div role="alert" style={{ fontSize: 12.5, color: 'var(--clay-ink)', marginBottom: 6 }}>{closeErr}</div> : null}
          {r.sealed ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontStyle: 'italic' }}>Details hidden — this device can’t open the seal.</div> : r.note ? <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{r.note}</div> : null}
          <div style={{ display: 'flex', gap: 8, marginTop: 11, flexWrap: 'wrap' }}>
            {!r.sealed && !child && r.status !== 'approved' ? <button onClick={() => setApproving(r)} className="sk-btn sk-btn--clay" style={{ padding: '8px 13px', fontSize: 13 }}><Icon name="check" size={14} color="var(--on-clay)" /> Set up help</button> : null}
            <button onClick={() => setChatting({ reqId: r.id, requesterPub: r.from, title: mealsTypeLabel(r) })} className="sk-btn sk-btn--ghost" style={{ padding: '8px 13px', fontSize: 13 }}><Icon name="chat" size={14} color="currentColor" /> Message</button>
            {/* CLOSING SOMEBODY'S REQUEST FOR HELP IS NOT AN UNDO-ABLE TAP. Audit 2026-09-02 #17.
                One press ended a member's request outright, with no confirmation and no check that it
                landed. On a CHILD's row the wording avoids "care team" deliberately — a young person's
                request is not seen by the rota (DOMAIN.md), and copy that implies otherwise is the error
                this section exists to prevent. */}
            {r.status !== 'open'
              /* A RETURNED THREAD HAS NO "CLOSE — NOT NEEDED": that would tell the asker "closed" over help that is
                 already set up. "Seen" re-writes the SAME status with a fresh stamp, which is what takes the row
                 off the list until they write again. Replying does the same, by itself. */
              ? <button onClick={() => {
                  setCloseErr('');
                  Promise.resolve(window.StewardMeals.setCareRequestStatus(r.id, r.from, { status: r.status, needId: r.needId }))
                    .then((ok) => { if (!ok) setCloseErr('Couldn’t mark that as seen — the relay didn’t accept it, so it will stay here.'); })
                    .catch(() => setCloseErr('Couldn’t mark that as seen — the relay could not be reached.'));
                }} className="sk-btn sk-btn--ghost" style={{ padding: '8px 13px', fontSize: 13 }}>Seen — no reply needed</button>
              : closing === r.id
              ? <React.Fragment>
                  <button onClick={() => {
                    setClosing(null);
                    Promise.resolve(window.StewardMeals.declineCareRequest(r))
                      .then((ok) => { if (!ok) setCloseErr('Couldn’t close that request — the relay didn’t accept it, so it is still open.'); })
                      .catch(() => setCloseErr('Couldn’t close that request — the relay could not be reached.'));
                  }} className="sk-btn sk-btn--clay" style={{ padding: '8px 13px', fontSize: 13 }}>{child ? 'Yes, close this young person’s request' : 'Yes, close it'}</button>
                  <button onClick={() => setClosing(null)} className="sk-btn sk-btn--ghost" style={{ padding: '8px 13px', fontSize: 13 }}>Keep it open</button>
                </React.Fragment>
              : <button onClick={() => { setCloseErr(''); setClosing(r.id); }} className="sk-btn sk-btn--ghost" style={{ padding: '8px 13px', fontSize: 13 }}>Close — not needed</button>}
          </div>
        </div>
      );
  return (
    <div style={{ marginBottom: 16 }}>
      {halfDone ? <div role="alert" style={{ fontSize: 12.5, color: 'var(--clay-deep, #b4462f)', lineHeight: 1.5, margin: '0 0 10px', padding: '9px 12px', borderRadius: 12, border: '1px solid color-mix(in oklab, var(--clay) 30%, var(--line))' }}>{halfDone}</div> : null}
      {childReqs.length ? (
        <div style={{ marginBottom: 14 }}>
          <div style={{ ...mealsLbl, color: 'var(--clay-deep, #b4462f)' }}>{_canSeeChildren ? 'FROM A YOUNG PERSON · ' + childReqs.length + ' · CONFIDENTIAL' : 'CHECKING WHO THESE ARE FROM · ' + childReqs.length + ' · HELD CONFIDENTIAL'}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5, margin: '0 0 9px', padding: '9px 12px', borderRadius: 12, background: 'color-mix(in oklab, var(--clay) 7%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 22%, var(--line))' }}>
            Only people on your <b>cleared list</b> can see these, and nobody on the care rota sees them unless they are cleared too. Reply privately below. There is no “set up help” here on purpose: that publishes a need the whole church reads and signs up to, which is not somewhere a young person’s request belongs. Handle it under your safeguarding policy.
          </div>
          {childReqs.map(r => renderRow(r, true))}
        </div>
      ) : null}
      {adultReqs.length ? (
        <div>
          <div style={{ ...mealsLbl, color: 'var(--clay-deep, #b4462f)' }}>REQUESTS FOR HELP · {adultReqs.length}</div>
          {adultReqs.map(r => renderRow(r, false))}
        </div>
      ) : null}
      {approving ? <StewApproveSheet req={approving} who={approving.forSelf ? (nameOf(approving.from) || 'A member') : (approving.forName || 'A member')} onClose={() => setApproving(null)} onDone={(res) => { setApproving(null); setHalfDone(res && res.stillOpen ? 'Help is set up — but we couldn’t mark that request as dealt with, so it still shows below. Close it yourself once you’re back online.' : ''); }} /> : null}
      {chatting ? <StewCareChat reqId={chatting.reqId} requesterPub={chatting.requesterPub} title={chatting.title} onClose={() => setChatting(null)} /> : null}
    </div>
  );
}

// WHO HAS SIGNED UP, PER OPEN NEED. The Overview banner counted requests and the need detail named people only
// once a steward opened it, so a steward never saw WHO had answered. Pure: needs, slots, a name lookup and today.
// Returns [{ needId, title, names }] for each still-running need that has at least one sign-up, names distinct.
// Users: the Overview strip in app/stew-dashboard.jsx (window.careSignupSummary) and MealsNeedCard below.
function careSignupSummary(needs, slots, nameOf, today) {
  const out = [];
  for (const n of (needs || [])) {
    if (!n || (n.endDate && today && n.endDate < today)) continue;
    const seen = new Set(), names = [];
    for (const sl of (slots || [])) {
      if (!sl || sl.needId !== n.id || !sl.pubkey || seen.has(sl.pubkey)) continue;
      seen.add(sl.pubkey); names.push(nameOf(sl.pubkey));
    }
    if (names.length) out.push({ needId: n.id, title: needTitle(n), names });
  }
  return out;
}
window.careSignupSummary = careSignupSummary;

// Per-meal unit coverage for a care need — shared by every CONSOLE view (careOpenNeeds, MealsNeedCard,
// MealsNeedDetail) so the invite flow, the card count and the schedule read coverage the SAME per-meal way the
// member's CareNeedRow does. A meals day splits into its meals; any other need is one unit per day (''). A LEGACY
// no-meal slot ('') covers the whole day. openDaysFrom(today): days with any meal still unclaimed and not skipped.
function careUnitCoverage(need, slots, skips) {
  const dates = (Array.isArray(need.dates) && need.dates.length) ? [...need.dates].sort() : mealsDateRange(need.startDate, need.endDate);
  const skippedDates = new Set((skips || []).filter(s => s && s.needId === need.id).map(s => s.isoDate));
  const mealsOf = (iso) => (need.type === 'meals') ? ((need.dayMeals && need.dayMeals[iso] && need.dayMeals[iso].length) ? need.dayMeals[iso] : (Array.isArray(need.meals) ? need.meals : [])) : [];
  const unitsOf = (iso) => { const ms = mealsOf(iso); return ms.length ? ms : ['']; };
  const takenUnit = (iso, m) => (slots || []).some(s => s && s.needId === need.id && s.isoDate === iso && ((s.meal || '') === m || (s.meal || '') === ''));
  const openDaysFrom = (today) => dates.filter(d => !skippedDates.has(d) && (!today || d >= today) && unitsOf(d).some(m => !takenUnit(d, m)));
  return { dates, skippedDates, unitsOf, takenUnit, openDaysFrom };
}

// THE NEEDS A HELPER CAN BE INVITED TO: still running, readable (a sealed need has no name to put in an invite),
// and with at least one day nobody has taken or skipped. Pure. [{ id, title, type, openCount, openDays }] (openDays = the open ISO dates, ascending as the need lists them).
function careOpenNeeds(needs, slots, skips, today) {
  const out = [];
  for (const n of (needs || [])) {
    if (!n || n._sealed || (n.endDate && today && n.endDate < today)) continue;
    const open = careUnitCoverage(n, slots, skips).openDaysFrom(today);
    if (open.length) out.push({ id: n.id, title: needTitle(n), type: mealsTypeLabel(n), openCount: open.length, openDays: open });
  }
  return out;
}
window.careOpenNeeds = careOpenNeeds;

// INVITE A HELPER TO A NEED. A plain private message that NAMES the need and asks — it signs nobody onto anything
// (no slot is written; they sign up themselves, which is their consent). Honest result, because the message is
// the only thing this does: Steward.sendDM answers the event when it reached a relay, `{_queued:true}` when it
// is waiting to send, and null when nothing was sent (no key / encrypt failed); it can also throw.
//   -> { ok:true }  sent;   { ok:true, queued:true }  waiting for a connection;   { ok:false }  NOT sent.
// A caller must say "invited" only for ok && !queued. Users: StewReadyToHelp.
//
// WITH A DAY (2026-10-16, care matching): `day` is one ISO date from need.openDays. The message then names that day
// and rides the DM envelope's optional `co:{n,d}` (sendDM's 4th argument, meta.careOffer) so the member's thread
// can draw a one-tap "Accept this day". The sentence in the body still carries every fact, so an older build shows
// the words. Without `day` the call is byte-for-byte what it was (two arguments to sendDM).
async function careInvite(sendDM, person, need, day) {
  const first = String(person && person.name || '').trim().split(/\s+/)[0];
  if (day && need && need.id) {
    const dl = careDayLabel(day);
    const offerBody = (first ? 'Hi ' + first + ', thank you' : 'Thank you') + ' for offering to help. Could you help with ' + need.title + ' (' + need.type + ') on ' + dl + '? Tap “Accept this day” below to sign yourself up, or open Care in the app. No pressure either way.';
    let r2 = null;
    try { r2 = await sendDM(person.pubkey, offerBody, null, { careOffer: { needId: need.id, isoDate: day } }); } catch (e) { return { ok: false }; }
    if (!r2) return { ok: false };
    return r2._queued ? { ok: true, queued: true } : { ok: true };
  }
  const body = (first ? 'Hi ' + first + ', thank you' : 'Thank you') + ' for offering to help. We have a need you might be able to help with: ' + need.title + ' (' + need.type + '), ' + need.openCount + ' ' + (need.openCount === 1 ? 'day' : 'days') + ' still open. If you can, open Care in the app and sign up for a day that suits you. No pressure either way.';
  let r = null;
  try { r = await sendDM(person.pubkey, body); } catch (e) { return { ok: false }; }
  if (!r) return { ok: false };
  return r._queued ? { ok: true, queued: true } : { ok: true };
}
window.careInvite = careInvite;

// "Tue 20 Oct" for an ISO date (UTC-parsed so the weekday never shifts with the viewer's timezone).
function careDayLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][dt.getUTCDay()] + ' ' + (+m[3]) + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m[2] - 1];
}
// THE DAYS TO OFFER A HELPER: a need's open days, those inside the helper's "when I'm free" window first. If the
// helper gave a window and some days fall in it, ONLY those are offered (the others would be asking them for a
// day they said they cannot do); if none fall in it, all open days are offered rather than none. Pure.
function careOfferDays(need, dates) {
  const days = (need && need.openDays) || [];
  if (!dates || !dates.from || !dates.to) return days;
  const inside = days.filter(d => d >= dates.from && d <= dates.to);
  return inside.length ? inside : days;
}

const CARE_AVAIL_LABEL = { meals: 'Meals', rides: 'Rides', moving: 'Moving', errands: 'Errands', diy: 'DIY', visits: 'Visits', childcare: 'Childcare', prayer: 'Prayer', other: 'Other' };
const careAvailLabel = (t) => CARE_AVAIL_LABEL[t] || (String(t || '').charAt(0).toUpperCase() + String(t || '').slice(1));

// READY TO HELP — members who tapped "I'm here to help" in the member app. A standing list: no steward surface
// read it before. Collapsed by default, with a count. A CHILD IS NEVER LISTED (the member app filters minors out
// of the same list for the same reason: being listed invites contact) — and while the children list has not
// arrived the whole section stays empty, because an empty minors set answers "no" as confidently as a loaded one.
// A blocked member is not listed either. The name key may not have arrived (the reader then yields nothing and
// the section is simply absent — never an empty-looking list drawn as "nobody is ready").
// CAN THIS CONSOLE POSITIVELY SAY WHO THE CHILDREN ARE? Fails closed. `minorsKnown` is not enough for a SCOPED
// delegate: the relay withholds minors: from a steward who lacks Safeguarding (and is not a care admin), yet
// minorsKnown still turns true for them on EOSE-while-authenticated, with an EMPTY set — which then answers
// "no children" and lists a child. So a scoped steward without the safeguarding cap must have RECEIVED the minors
// document (minorsDocSeen). Owner console and unscoped steward (caps null) and a safeguarding steward are served it
// (or honestly have none), so for them minorsKnown stands. `S` is window.Steward. Users: StewReadyToHelp, StewCareRequests.
function readyToHelpCanSeeChildren(sg, S) {
  if (!sg || sg.minorsKnown !== true) return false;
  if (!S || !S.actingChurch) return true;                                   // owner console
  const caps = S.myStewardCaps ? S.myStewardCaps() : undefined;
  if (caps === null) return true;                                           // unscoped steward
  if (Array.isArray(caps) && caps.indexOf('safeguarding') >= 0) return true;
  return sg.minorsDocSeen === true;                                         // scoped without Safeguarding: only a document we hold
}
function StewReadyToHelp() {
  const allowed = (typeof stewCapState === 'function') ? stewCapState('care').allowed : true;
  const avail = window.useMealsAvail ? window.useMealsAvail() : [];
  const dir = window.useStewardDirectory ? window.useStewardDirectory() : {};
  const sg = window.useStewardSafeguard ? window.useStewardSafeguard() : { minors: [], minorsKnown: false };
  const blocked = new Set((window.useStewardBlocked ? window.useStewardBlocked() : []).map(p => String(p || '').toLowerCase()));
  const needs = window.useMealsNeeds ? window.useMealsNeeds() : [];
  const slots = window.useMealsSlots ? window.useMealsSlots() : [];
  const skips = window.useMealsSkips ? window.useMealsSkips() : [];
  const [open, setOpen] = React.useState(false);
  const [picking, setPicking] = React.useState(null);   // pubkey whose "which need?" picker is showing
  const [status, setStatus] = React.useState({});       // pubkey -> { kind: 'ok'|'queued'|'err'|'busy', text }
  if (!allowed || sg.minorsKnown !== true) return null;
  // A SCOPED DELEGATE who cannot be shown the children list: say so, list nothing, count nothing.
  if (!readyToHelpCanSeeChildren(sg, window.Steward)) {
    if (!(avail && avail.length)) return null;
    return <div style={{ marginTop: 14, padding: '10px 14px', borderRadius: 14, border: '1px solid var(--line)', fontSize: 13, color: 'var(--ink-3)', fontFamily: 'var(--font-ui)' }}>Can’t check which members are children here — this list is hidden. Ask a safeguarding steward.</div>;
  }
  const minors = new Set((sg.minors || []).map(x => String(x || '').toLowerCase()));
  const rows = (avail || []).filter(a => a && a.pubkey && !minors.has(String(a.pubkey).toLowerCase()) && !blocked.has(String(a.pubkey).toLowerCase()));
  if (!rows.length) return null;
  const nameOf = (pub) => (dir && dir[pub] && dir[pub].name) || (pub.slice(0, 6) + '…' + pub.slice(-4));
  const openNeeds = careOpenNeeds(needs, slots, skips, window.todayISO ? window.todayISO() : (typeof todayISO === 'function' ? todayISO() : ''));
  const invite = (a, need, day) => {
    setPicking(null);
    setStatus(st => ({ ...st, [a.pubkey]: { kind: 'busy', text: 'Sending…' } }));
    const person = { pubkey: a.pubkey, name: (dir && dir[a.pubkey] && dir[a.pubkey].name) || '' };
    return Promise.resolve(careInvite((pk, body, rt, meta) => (meta ? window.Steward.sendDM(pk, body, rt, meta) : window.Steward.sendDM(pk, body)), person, need, day)).then(r => {
      setStatus(st => ({ ...st, [a.pubkey]: r.ok && !r.queued ? { kind: 'ok', text: 'Invited — they were sent a message and can sign up themselves' }
        : r.ok ? { kind: 'queued', text: 'Not delivered yet — it will send when the connection returns' }
        : { kind: 'err', text: 'Not sent — nothing was delivered. Try again, or use Message.' } }));
    });
  };
  const onInvite = (a) => { if (!openNeeds.length) return; if (openNeeds.length === 1) { const ds = careOfferDays(openNeeds[0], a.dates); if (ds.length === 1) return invite(a, openNeeds[0], ds[0]); } setPicking(p => p === a.pubkey ? null : a.pubkey); };
  const dm = (a) => { const m = (dir && dir[a.pubkey]) || {}; window.dispatchEvent(new CustomEvent('steward-open-dm', { detail: { pubkey: a.pubkey, npub: m.npub, name: nameOf(a.pubkey), nip05: m.nip05 } })); };
  return (
    <div style={{ marginTop: 14, borderRadius: 14, border: '1px solid color-mix(in oklab, var(--sage) 26%, var(--line))', background: 'color-mix(in oklab, var(--sage) 6%, var(--surface))' }}>
      <button onClick={() => setOpen(o => !o)} aria-expanded={open} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', cursor: 'pointer', padding: '12px 14px', border: 'none', background: 'none', fontFamily: 'var(--font-ui)' }}>
        <Icon name="heart" size={16} color="var(--sage)" />
        <span style={{ flex: 1, fontWeight: 700, fontSize: 14.5, color: 'var(--ink)' }}>Ready to help · {rows.length}</span>
        <Icon name="chevR" size={15} color="var(--ink-3)" />
      </button>
      {open ? (
        <div style={{ padding: '0 14px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {rows.map(a => (
            <div key={a.pubkey} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '9px 11px', borderRadius: 11, background: 'var(--surface)', border: '1px solid var(--line)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 150px', minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)', overflowWrap: 'anywhere' }}>{nameOf(a.pubkey)}</div>
                {(a.tags || []).length ? <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 4 }}>{a.tags.map(t => <span key={t} style={{ fontSize: 11.5, padding: '2px 8px', borderRadius: 99, background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--ink-2)' }}>{careAvailLabel(t)}</span>)}</div> : null}
                {a.dates && a.dates.from && a.dates.to ? <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 4 }}>free {careDayLabel(a.dates.from)}{a.dates.to !== a.dates.from ? ' – ' + careDayLabel(a.dates.to) : ''}</div> : null}
                {a.note ? <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 4, lineHeight: 1.45 }}>{a.note}</div> : null}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5, flexShrink: 0 }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={() => dm(a)} className="sk-btn sk-btn--ghost" style={{ padding: '7px 11px', fontSize: 13 }}><Icon name="chat" size={14} color="currentColor" /> Message</button>
                  <button onClick={() => onInvite(a)} disabled={!openNeeds.length || (status[a.pubkey] && status[a.pubkey].kind === 'busy')} title={openNeeds.length ? 'Ask them to help with an open need' : 'No open needs'} className="sk-btn sk-btn--ghost" style={{ padding: '7px 11px', fontSize: 13, opacity: openNeeds.length ? 1 : 0.5 }}>Invite to a need</button>
                </div>
                {!openNeeds.length ? <span style={{ fontSize: 11.5, color: 'var(--ink-3)', textAlign: 'right', lineHeight: 1.35 }}>No open needs yet — Start care to open one</span> : null}
              </div>
            </div>
            {picking === a.pubkey ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '2px 0 4px' }}>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 700 }}>Which need?</div>
                {openNeeds.map(n => (
                  <div key={n.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <button onClick={() => invite(a, n)} className="sk-btn sk-btn--ghost" style={{ padding: '8px 11px', fontSize: 13, textAlign: 'left' }}>{n.title} · {n.type} · {n.openCount} open</button>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', paddingLeft: 6 }}>
                      {careOfferDays(n, a.dates).slice(0, 14).map(d => <button key={d} onClick={() => invite(a, n, d)} title={'Offer ' + careDayLabel(d) + ' — they can accept it in one tap'} className="sk-btn sk-btn--ghost" style={{ padding: '5px 9px', fontSize: 12 }}>Offer {careDayLabel(d)}</button>)}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {status[a.pubkey] ? <div role="status" style={{ fontSize: 12.5, lineHeight: 1.45, color: status[a.pubkey].kind === 'err' ? 'var(--clay-deep, #b4462f)' : status[a.pubkey].kind === 'ok' ? 'var(--sage-ink)' : 'var(--ink-2)' }}>{status[a.pubkey].text}</div> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
window.StewReadyToHelp = StewReadyToHelp;

function DashMeals() {
  const needs = window.useMealsNeeds ? window.useMealsNeeds() : [];
  const slots = window.useMealsSlots ? window.useMealsSlots() : [];
  const skips = window.useMealsSkips ? window.useMealsSkips() : [];
  const [editing, setEditing] = React.useState(null);   // null | 'new' | <need>
  const [openId, setOpenId]   = React.useState(null);
  const today = todayISO();
  const live    = (needs || []).filter(n => !n.endDate || n.endDate >= today);
  // "Recently closed" is capped at 5 below, and subscribeNeeds sorts OLDEST-first — so slicing straight off that
  // order showed the five oldest and hid the ones that just closed (a need that closed today fell off the list
  // entirely). Sort most-recently-ended first so the cap keeps the RECENT ones, as the heading promises.
  const pastNeeds = (needs || []).filter(n => n.endDate && n.endDate < today).sort((a, b) => (b.endDate || '').localeCompare(a.endDate || '') || (b.ts || 0) - (a.ts || 0));
  const detail = openId ? (needs || []).find(n => n.id === openId) : null;
  return (
    <div className="stew-tab">
      <div className="stew-head">
        <div>
          <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 800 }}>Care</h2>
          <p style={{ margin: '4px 0 0', color: 'var(--ink-2)', fontSize: 13.5 }}>Open a need; the church signs up to help. Meals, rides, errands, visits, childcare.</p>
        </div>
      </div>

      <SafetyCheckPanel />

      <StewCareRequests />

      <StewReadyToHelp />

      {!detail && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14, marginBottom: 6 }}>
          <button onClick={() => setEditing('new')} className="sk-btn sk-btn--clay" style={{ padding: '10px 14px', fontSize: 14 }}><Icon name="plus" size={15} color="var(--on-clay)" /> Start care</button>
        </div>
      )}

      {detail ? (
        <MealsNeedDetail need={detail} slots={slots.filter(s => s.needId === detail.id)} skips={skips.filter(s => s.needId === detail.id)} onClose={() => setOpenId(null)} onEdit={() => setEditing(detail)} />
      ) : (live.length === 0 && pastNeeds.length === 0) ? (
        <MealsEmpty />
      ) : (
        <React.Fragment>
          {live.length > 0 && <div style={{ marginTop: 16 }}>
            <div style={mealsLbl}>OPEN NEEDS</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {live.map(n => <MealsNeedCard key={n.id} need={n} slots={slots.filter(s => s.needId === n.id)} skips={skips.filter(s => s.needId === n.id)} onOpen={() => setOpenId(n.id)} />)}
            </div>
          </div>}
          {pastNeeds.length > 0 && <div style={{ marginTop: 22 }}>
            <div style={mealsLbl}>RECENTLY CLOSED</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, opacity: 0.7 }}>
              {pastNeeds.slice(0, 5).map(n => <MealsNeedCard key={n.id} need={n} slots={slots.filter(s => s.needId === n.id)} skips={skips.filter(s => s.needId === n.id)} onOpen={() => setOpenId(n.id)} />)}
            </div>
          </div>}
        </React.Fragment>
      )}

      {editing ? <MealsNeedModal need={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(saved) => { setEditing(null); if (saved && saved.id) setOpenId(saved.id); }} onDeleted={() => { setEditing(null); setOpenId(null); }} /> : null}
    </div>
  );
}
window.DashMeals = DashMeals;

// ────────────────────────────────────────────────────────────────────────────────
function MealsEmpty() {
  return (
    <div style={{ marginTop: 30, padding: 28, borderRadius: 18, border: '1px dashed var(--line)', background: 'var(--surface-2)', textAlign: 'center' }}>
      <div style={{ width: 56, height: 56, borderRadius: 16, background: 'color-mix(in oklab, var(--sage) 14%, var(--surface))', color: 'var(--sage-ink)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
        <Icon name="heart" size={26} color="var(--sage)" />
      </div>
      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>Nobody on the care list yet.</div>
      <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.55, marginTop: 6, maxWidth: 380, margin: '6px auto 0' }}>When someone's unwell or has a new baby, start a care need — the church will see it and sign up.</div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────────
// WHAT THE CARD SAYS ABOUT COVER. "Covered" was decided by "nothing is open" alone, and a need with no days
// has nothing open — so a need nobody could sign up to reported itself, in the done colour, as fully handled,
// on the same row that said "· 0 days". A steward in the simulation of 2026-08-19 published one and walked
// away. No days means the need is UNFINISHED, not finished: say so, and never in the done colour.
function mealsCoverLabel(dayCount, openCount) {
  if (!(dayCount > 0)) return { text: 'no days yet', tone: 'empty' };
  if (!(openCount > 0)) return { text: 'covered', tone: 'done' };
  return { text: openCount + ' open', tone: 'open' };
}

function MealsNeedCard({ need, slots, skips, onOpen }) {
  const _cov = careUnitCoverage(need, slots, skips);
  const dates = _cov.dates;
  // per-meal: a day only counts covered when EVERY meal it needs is taken, so a half-covered meals day no longer
  // reads as "covered" on the card. open = days with any meal still open.
  const open = _cov.openDaysFrom(null);
  const filledCount = dates.length - open.length;
  const cover = mealsCoverLabel(dates.length, open.length);
  const coverTone = { done: 'var(--sage)', open: 'var(--ink)', empty: 'var(--clay-deep, #b4462f)' };
  return (
    <button onClick={onOpen} className="sk-card" style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '14px 16px', textAlign: 'left', cursor: 'pointer', width: '100%', border: '1px solid var(--line)', borderRadius: 14, background: 'var(--surface)', fontFamily: 'var(--font-ui)' }}>
      <div style={{ width: 44, height: 44, borderRadius: 12, background: 'color-mix(in oklab, var(--sage) 14%, var(--surface))', color: 'var(--sage-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <Icon name={MEALS_TYPE_ICON[need.type] || 'heart'} size={20} color="var(--sage)" />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 15, color: need._sealed ? 'var(--ink-3)' : 'var(--ink)', fontStyle: need._sealed ? 'italic' : 'normal' }}>{needTitle(need)}</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 2 }}>{mealsTypeLabel(need)} · {dates.length} day{dates.length === 1 ? '' : 's'}</div>
      </div>
      <div style={{ textAlign: 'right' }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: coverTone[cover.tone] }}>{filledCount}/{dates.length}</div>
        <div style={{ fontSize: 11, color: cover.tone === 'empty' ? 'var(--clay-deep, #b4462f)' : 'var(--ink-3)' }}>{cover.text}</div>
      </div>
      <Icon name="chevR" size={16} color="var(--ink-3)" />
    </button>
  );
}

// ────────────────────────────────────────────────────────────────────────────────
function MealsNeedDetail({ need, slots, skips, onClose, onEdit }) {
  const dates = (Array.isArray(need.dates) && need.dates.length) ? [...need.dates].sort() : mealsDateRange(need.startDate, need.endDate);
  const skipByDate = Object.fromEntries(skips.map(s => [s.isoDate, s]));
  const slotsByDate = {};
  for (const s of slots) { (slotsByDate[s.isoDate] = slotsByDate[s.isoDate] || []).push(s); }
  const directory = window.useStewardDirectory ? window.useStewardDirectory() : {};
  const nameOf = (pub) => (directory && directory[pub] && directory[pub].name) || (pub ? (pub.slice(0, 6) + '…' + pub.slice(-4)) : 'A member');
  // Narrow (phone APK + narrow browser) stacks each meal as two lines; the desktop console keeps the one-row,
  // four-column layout. Same shared hook, same guarded call as app/stew-schedule.jsx (the bundle concatenates
  // these files, so `useStewNarrow` may not be in scope in every load order).
  const narrow = (typeof useStewNarrow === 'function') ? useStewNarrow() : false;
  // steward can mark a day "covered" (block it) for a recipient who isn't on the app — optimistic, then publish
  const [optSkip, setOptSkip] = React.useState({});
  const isSkipped = (iso) => (iso in optSkip) ? optSkip[iso] : !!skipByDate[iso];
  // ⚠ THE OPTIMISTIC TICK MUST BE PUT BACK WHEN THE WRITE DOES NOT LAND. This set `optSkip` and then fired
  // and forgot, so a refused skipDay/unskipDay left the day reading "Covered" for ever — and the console
  // DOES raise a banner for a failed publish (`steward-publish-error` -> the dashboard's listener), which
  // made it worse rather than better: the banner said the change failed and the row went on saying it
  // succeeded, and the row is the one a steward acts on. Found beside the member-app sibling in
  // app/app.jsx's `care.skip`, 2026-09-15.
  // DELETE the key rather than flipping it back: absence falls through to `skipByDate[iso]`, which is what
  // the relay actually holds, so the row re-reads the truth instead of a second guess of ours.
  const doSkip = (iso, on) => {
    setOptSkip(o => ({ ...o, [iso]: on }));
    if (!window.StewardMeals) return;
    const revert = () => setOptSkip(o => { const n = { ...o }; delete n[iso]; return n; });
    // resolve-null AND reject are both handled: the guards in steward-meals.src.js return Promise.resolve(null)
    // for a bad id or date, while the publish path rejects.
    Promise.resolve(on ? window.StewardMeals.skipDay(need.id, iso) : window.StewardMeals.unskipDay(need.id, iso))
      .then(r => { if (!r) revert(); }, revert);
  };
  const MEAL_SHORT = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner' };
  const dayMealsOf = (iso) => { const dm = need.dayMeals || {}; const base = Array.isArray(need.meals) ? need.meals : []; return (dm[iso] && dm[iso].length) ? dm[iso] : base; };
  return (
    <div style={{ marginTop: 14 }}>
      <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ padding: '7px 11px', fontSize: 13 }}><Icon name="chevL" size={14} color="currentColor" /> All needs</button>
      <div style={{ marginTop: 12, padding: '18px 18px 14px', borderRadius: 18, border: '1px solid var(--line)', background: 'var(--surface)' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
          <div style={{ width: 54, height: 54, borderRadius: 14, background: 'color-mix(in oklab, var(--sage) 14%, var(--surface))', color: 'var(--sage-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Icon name={MEALS_TYPE_ICON[need.type] || 'heart'} size={24} color="var(--sage)" />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 21, color: need._sealed ? 'var(--ink-3)' : 'var(--ink)', fontStyle: need._sealed ? 'italic' : 'normal' }}>{needTitle(need)}</div>
            <div style={{ fontSize: 13, color: 'var(--ink-2)', marginTop: 3 }}>{mealsTypeLabel(need)} · {dates.length} day{dates.length === 1 ? '' : 's'}</div>
          </div>
          {/* Sealed = we couldn't decrypt this need's name/notes. Two VERY different causes, and telling them
              apart matters: no key on this device is a sync problem that fixes itself, whereas holding the key
              and still failing means THIS need was sealed with a key nobody has — unrecoverable, so don't send
              the steward to Members forever chasing a sync that will never help. */}
          {need._sealed
            ? <span style={{ fontSize: 12, color: 'var(--ink-3)', maxWidth: 150, textAlign: 'right', lineHeight: 1.4 }}>{{ syncing: 'Syncing details…', unrecoverable: 'Can’t be opened — recreate this need', 'needs-key': 'Open Members to sync the care key, then edit' }[_sealState(need)]}</span>
            : <button onClick={onEdit} className="sk-btn sk-btn--ghost" style={{ padding: '7px 11px', fontSize: 13 }}><Icon name="pen" size={14} color="currentColor" /> Edit</button>}
        </div>
        {need._sealed
          ? <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 11, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 13, lineHeight: 1.5, color: 'var(--ink-2)' }}>{(() => { const st = _sealState(need); return (
              st === 'unrecoverable'
              ? <React.Fragment>This need’s name, notes and recipient were sealed with a key that no longer exists, so they <b>can’t be recovered</b> — this device holds your church’s care key and still can’t open them. The schedule below still works; to restore the details, close this need and open it again.</React.Fragment>
              : st === 'syncing'
              ? <React.Fragment>The name, notes and recipient are still loading from the relay. The schedule below works now; the details will fill in on their own — there’s nothing to fix.</React.Fragment>
              : <React.Fragment>The name, notes and recipient of this need are encrypted for the member’s privacy, and this device doesn’t hold the church’s care key yet. The schedule below still works. Open <b>Members</b> once so the key can sync.</React.Fragment>); })()}</div>
          : (need.notes ? <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 11, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>{need.notes}</div> : null)}
      </div>

      <div style={{ ...mealsLbl, marginTop: 22 }}>SCHEDULE</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {dates.length === 0 ? (
          <div style={{ padding: 18, borderRadius: 12, border: '1px dashed var(--line)', color: 'var(--ink-2)', textAlign: 'center', fontSize: 13.5 }}>Add a start and end date to lay out the schedule.</div>
        ) : dates.map(iso => {
          const skipped = isSkipped(iso);
          const fills = slotsByDate[iso] || [];
          // The date head and the covered-day summary, shared by both layouts. The summary stays ONLY on a
          // covered day: such a day renders "Covered ..." and NO per-meal rows, so it is the only place the
          // covered meals are listed. On a normal day the per-meal rows below already carry each meal's name,
          // so repeating it under the date was a duplicate (the owner's second complaint) and is dropped.
          const dateHead = <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', textDecoration: skipped ? 'line-through' : 'none' }}>{mealsFmtDate(iso)}</div>;
          const daySummary = need.type === 'meals' && skipped ? <div style={{ fontSize: 10.5, color: 'var(--ink-3)', fontWeight: 600 }}>{dayMealsOf(iso).map(m => MEAL_SHORT[m]).join(' · ')}</div> : null;
          const skipBtn = fills.length === 0 ? <button onClick={() => doSkip(iso, !skipped)} className="sk-btn sk-btn--ghost" style={{ padding: '5px 10px', fontSize: 12, flexShrink: 0 }}>{skipped ? 'Undo' : 'Skip'}</button> : null;
          // The day's content: the per-meal rows (meals need), or the fills / "Open" / "Covered" lines. The
          // per-meal row is where the responsive split bites: on NARROW it wraps so the helper name shares the
          // first line (no rigid width:120 column) and the dish note drops onto its own full-width line; on WIDE
          // it keeps the one-row four-column layout exactly as the desktop console has always had it.
          const content = skipped ? <span><Icon name="x" size={12} color="var(--ink-3)" /> Covered{skipByDate[iso] && skipByDate[iso].reason ? ' — ' + skipByDate[iso].reason : ''}</span>
            : (need.type === 'meals' && dayMealsOf(iso).length) ? <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{dayMealsOf(iso).map(m => { const mf = fills.filter(f => (f.meal || '') === m || (f.meal || '') === ''); return <div key={m} style={{ display: 'flex', flexWrap: narrow ? 'wrap' : 'nowrap', gap: narrow ? '4px 10px' : 10, alignItems: 'baseline' }}><span style={{ fontWeight: 700, color: 'var(--ink)', width: 76, flexShrink: 0 }}>{MEAL_SHORT[m] || m}:</span><span style={{ width: 84, flexShrink: 0 }}>{mf.length ? <span style={{ color: 'var(--sage-ink)', fontWeight: 600 }}>Covered</span> : <span style={{ color: 'var(--ink-3)' }}>Open</span>}</span><span style={narrow ? { flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--ink)' } : { width: 120, flexShrink: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--ink)' }}>{mf.map(f => nameOf(f.pubkey)).join(', ')}</span>{(!narrow || mf.some(f => f.note)) ? <span style={narrow ? { flexBasis: '100%', minWidth: 0, color: 'var(--ink-2)' } : { flex: 1, minWidth: 0, color: 'var(--ink-2)' }}>{mf.map(f => f.note).filter(Boolean).join(', ')}</span> : null}</div>; })}</div>
            : fills.length === 0 ? <span style={{ color: 'var(--ink-3)' }}>Open</span>
            : fills.map((f, i) => <span key={i} style={{ marginRight: 10 }}><Icon name="check" size={12} color="var(--sage)" /> {nameOf(f.pubkey)}{f.note ? ' (' + f.note + ')' : ''}</span>);
          // NARROW (phone APK + narrow browser): the day is a VERTICAL STACK — the date is its own header line
          // (Skip/Undo pinned top-right, flex-start so it is not stretched into a full-width bar), the meal
          // rows full-width beneath. The old side-by-side [date width:104 | meals] row squeezed the meals
          // column below the 310px its non-shrinking children needed, so they spilled off the right edge and
          // pushed the whole page sideways. WIDE (desktop console): the original side-by-side layout, unchanged.
          return narrow ? (
            <div key={iso} style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 13px', borderRadius: 11, border: '1px solid var(--line)', background: skipped ? 'var(--surface-2)' : 'var(--surface)', opacity: skipped ? 0.55 : 1 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 11 }}>
                <div style={{ minWidth: 0 }}>{dateHead}{daySummary}</div>
                {skipBtn}
              </div>
              <div style={{ minWidth: 0, fontSize: 13, color: 'var(--ink-2)' }}>{content}</div>
            </div>
          ) : (
            <div key={iso} style={{ display: 'flex', alignItems: 'flex-start', gap: 11, padding: '12px 13px', borderRadius: 11, border: '1px solid var(--line)', background: skipped ? 'var(--surface-2)' : 'var(--surface)', opacity: skipped ? 0.55 : 1 }}>
              <div style={{ width: 104, flexShrink: 0 }}>{dateHead}{daySummary}</div>
              <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--ink-2)' }}>{content}</div>
              {skipBtn}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────────
function MealsNeedModal({ need, onClose, onSaved, onDeleted }) {
  // REGISTER AS A MODAL. Full-viewport overlay, so the console's error banner has to know it is up in order
  // to get out of the way of its heading — see the long note in WizShell for why this is written as an
  // expression rather than a bare call or a named helper.
  (typeof useStewModalOpen === 'function' ? useStewModalOpen : () => React.useEffect(() => {}, []))(true);
  const isEdit = !!need;
  const today = todayISO();
  const [label, setLabel]   = React.useState(need ? need.displayLabel : '');
  const [type, setType]     = React.useState(need ? need.type : 'meals');
  // additive day picker — each day is added individually (not a contiguous range), e.g. Tue + Thu + Sun
  const [dates, setDates] = React.useState(need ? (Array.isArray(need.dates) && need.dates.length ? [...need.dates].sort() : mealsDateRange(need.startDate, need.endDate)) : []);
  const [pick, setPick]   = React.useState('');
  const addDate = () => { if (pick && !dates.includes(pick)) setDates(d => [...d, pick].sort()); setPick(''); };
  // Add a whole contiguous RANGE at once (owner 2026-10-16) — easier than tapping each day; days stay
  // individually removable and non-contiguous sets still work via "Add day".
  const [rangeFrom, setRangeFrom] = React.useState('');
  const [rangeTo, setRangeTo]     = React.useState('');
  const rangeOk = !!rangeFrom && !!rangeTo && rangeFrom <= rangeTo;
  const addRange = () => { if (!rangeOk) return; const span = mealsDateRange(rangeFrom, rangeTo); setDates(d => [...new Set([...d, ...span])].sort()); setRangeFrom(''); setRangeTo(''); };
  // Optional per-slot drop-off TIMES. Key "<iso>:<meal>" for a meals need, "<iso>" day-level otherwise.
  const [slotTimes, setSlotTimes] = React.useState(need && need.slotTimes && typeof need.slotTimes === 'object' ? { ...need.slotTimes } : {});
  const setTimeFor = (key, v) => setSlotTimes(st => { const n = { ...st }; if (v) n[key] = v; else delete n[key]; return n; });
  // removing a day drops its drop-off times too, so a stale time never rides along on the published need.
  const removeDate = (d) => { setDates(ds => ds.filter(x => x !== d)); setSlotTimes(st => Object.fromEntries(Object.entries(st).filter(([k]) => k.split(':')[0] !== d))); };
  const [notes, setNotes]   = React.useState(need ? need.notes : '');
  const [recipient, setRecipient] = React.useState(need ? need.recipient : '');
  const [diet, setDiet] = React.useState(need && Array.isArray(need.dietary) ? need.dietary : []);
  const toggleDiet = (d) => setDiet(ds => ds.includes(d) ? ds.filter(x => x !== d) : [...ds, d]);
  // meals (meals-only): a per-need default set (universal) + per-day overrides. A day with no override
  // inherits the default; toggling a meal on a day row creates an override. Always keep ≥1 meal selected.
  const MEAL_KINDS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner']];
  const [meals, setMeals] = React.useState(need && Array.isArray(need.meals) && need.meals.length ? need.meals : ['dinner']);
  const toggleMeal = (m) => setMeals(ms => ms.includes(m) ? (ms.length > 1 ? ms.filter(x => x !== m) : ms) : MEAL_KINDS.map(k => k[0]).filter(k => ms.includes(k) || k === m));
  const [dayMeals, setDayMeals] = React.useState(need && need.dayMeals && typeof need.dayMeals === 'object' ? { ...need.dayMeals } : {});
  const effMeals = (iso) => (dayMeals[iso] && dayMeals[iso].length) ? dayMeals[iso] : meals;
  const toggleDayMeal = (iso, m) => setDayMeals(dm => { const cur = (dm[iso] && dm[iso].length) ? dm[iso] : meals; const next = cur.includes(m) ? (cur.length > 1 ? cur.filter(x => x !== m) : cur) : MEAL_KINDS.map(k => k[0]).filter(k => cur.includes(k) || k === m); return { ...dm, [iso]: next }; });
  const members = window.useStewardMembers ? window.useStewardMembers() : [];
  const blockedKeys = new Set(((window.useStewardBlocked ? window.useStewardBlocked() : []) || []).map(p => String(p || '').toLowerCase()));   // never offered in a picker — sim finding 14
  // zero-audience guard (task 18): a team-visibility need with an empty care team reaches nobody
  const mealsS = window.useMealsSettings ? window.useMealsSettings() : {};
  const careRosters = window.useStewardRosters ? window.useStewardRosters() : [];
  const careTeamPeople = ((careRosters || []).find(r => r && r.team === mealsS.adminGroupId) || {}).people || [];
  // COUNT WHO CAN ACTUALLY RECEIVE, NOT WHO IS LISTED. A roster row is { id, name, pub } and `pub` is empty
  // for anyone the steward typed by hand instead of linking to their app account. A need is sealed per
  // recipient, so an unlinked row can never be given a key and is inert. Counting rows meant six tidy names
  // satisfied this guard while the need reached nobody — measured on a real church 2026-08-18, where the
  // care team showed six and exactly one had an account. The two warnings further down this file already
  // test `teamLinked`; this one did not, which is why it failed silently in the place it mattered most.
  const zeroAudience = mealsS.visibility === 'team' && (!mealsS.adminGroupId || careTeamPeople.filter(p => p && p.pub).length === 0);
  const [busy, setBusy]     = React.useState(false);
  const [err, setErr]       = React.useState('');
  const [confirmClose, setConfirmClose] = React.useState(false);
  const canSave = label.trim().length > 0 && dates.length > 0 && !busy;
  const save = async () => {
    if (!canSave) return;
    setBusy(true); setErr('');
    try {
      const saved = await window.StewardMeals.publishNeed({
        id: need ? need.id : undefined,
        displayLabel: label.trim(), type, dates, notes: notes.trim(),
        recipient: (recipient || '').trim(),
        dietary: type === 'meals' ? diet : [],
        meals: type === 'meals' ? meals : [], dayMeals: type === 'meals' ? dayMeals : {}, slotTimes,
      });
      // The sheet closed on a refused publish, so a steward who had just typed a family's name and dates was
      // returned to a needs list they believed carried it. publishNeed now answers null for that.
      if (!saved) { setErr('Couldn’t save this — it didn’t reach the church, so nothing has changed. Try again in a moment.'); setBusy(false); return; }
      onSaved && onSaved(saved);
    } catch (e) { setErr((e && e.message) || 'Save failed.'); setBusy(false); }
  };
  const remove = async () => {
    if (!isEdit) return;
    setConfirmClose(true);
  };
  const doRemove = async () => {
    setConfirmClose(false);
    setBusy(true);
    try { await window.StewardMeals.removeNeed(need.id); onDeleted && onDeleted(); }
    catch (e) { setErr((e && e.message) || 'Could not close.'); setBusy(false); }
  };
  return (
    // ⚠ THE DIALOG ROLE BELONGS ON THE PANEL, NEVER ON THE BACKDROP, and this was the one place in the
    // console it sat on the backdrop. Two things go wrong when it does, and the second is the serious one:
    //   · to a screen reader the modal "is" the whole viewport, dim included, rather than the card;
    //   · every rule that selects a dialog panel then lands on a `position: fixed; inset: 0` element.
    //     Measured 2026-09-17 at 730x328: steward.html's reserved-space rules shortened this OVERLAY, so the
    //     dim stopped 90px short of the bottom of the screen, the console behind it in that strip became
    //     tappable while "Start care" was open — a modality break, and this overlay has no click-to-close —
    //     and the overlay scrolled as well as the card inside it.
    // Moved to the card, which is where every other console dialog has always had it.
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(20,15,8,.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '5vh 16px', zIndex: 70 }}>
      <div role="dialog" aria-modal="true" aria-label={isEdit ? 'Edit care need' : 'Start care'} style={{ width: 'min(540px, 100%)', maxHeight: '90vh', overflow: 'auto', background: 'var(--surface)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <div style={{ width: 36, height: 36, borderRadius: 11, background: 'color-mix(in oklab, var(--sage) 14%, var(--surface))', color: 'var(--sage-ink)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="heart" size={18} color="var(--sage)" /></div>
          <div style={{ flex: 1, fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 19 }}>{isEdit ? 'Edit care need' : 'Start care'}</div>
          <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ padding: '7px 11px', fontSize: 13 }} title="Close" aria-label="Close"><Icon name="x" size={14} color="currentColor" /></button>
        </div>

        <div style={mealsLbl}>WHO IS THIS FOR?</div>
        <input aria-label="Who is this for?" type="text" value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. Sarah Jones, or “a family in our church”" autoFocus style={{ ...mealsFld, marginBottom: 6 }} />
        <div style={{ fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.45, marginBottom: 14 }}>You decide what reads right. A real name brings the church closer; a discreet label protects dignity. Up to you.</div>

        <div style={mealsLbl}>WHAT KIND OF CARE?</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
          {MEALS_TYPES.map(([k, lbl, ic]) => (
            <button key={k} onClick={() => setType(k)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 13px', borderRadius: 10, border: '1px solid var(--line)', background: type === k ? 'var(--clay)' : 'var(--surface)', color: type === k ? '#fff' : 'var(--ink)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>
              <Icon name={ic} size={13} color={type === k ? '#fff' : 'var(--ink-2)'} /> {lbl}
            </button>
          ))}
        </div>

        {type === 'meals' ? (
          <React.Fragment>
            <div style={mealsLbl}>MEALS NEEDED</div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
              {MEAL_KINDS.map(([mk, mlbl]) => { const on = meals.includes(mk); return (
                <button key={mk} onClick={() => toggleMeal(mk)} style={{ flex: 1, padding: '9px 8px', borderRadius: 10, border: '1px solid ' + (on ? 'var(--clay)' : 'var(--line)'), background: on ? 'var(--clay)' : 'var(--surface)', color: on ? '#fff' : 'var(--ink-2)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>{on ? '✓ ' : ''}{mlbl}</button>
              ); })}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.45, marginBottom: 14 }}>Which meals this task needs by default — you can fine-tune individual days below.</div>
            <div style={mealsLbl}>DIETARY NEEDS (OPTIONAL)</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
              {MEALS_DIET.map(d => { const onD = diet.includes(d); return (
                <button key={d} onClick={() => toggleDiet(d)} style={{ padding: '7px 11px', borderRadius: 999, border: '1px solid ' + (onD ? 'var(--sage)' : 'var(--line)'), background: onD ? 'color-mix(in oklab, var(--sage) 15%, var(--surface))' : 'var(--surface)', color: onD ? 'var(--sage-ink)' : 'var(--ink-2)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>{onD ? '✓ ' : ''}{d}</button>
              ); })}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.45, marginBottom: 14 }}>Helpers see these so they cook right. Add anything else (allergies, etc.) in the notes below.</div>
          </React.Fragment>
        ) : null}

        <div style={mealsLbl}>WHICH DAYS?</div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input type="date" value={pick} min={today} onChange={e => setPick(e.target.value)} style={{ ...mealsFld, flex: 1 }} />
          <button onClick={addDate} disabled={!pick || dates.includes(pick)} className="sk-btn sk-btn--ghost" style={{ padding: '0 15px', fontSize: 13.5, flexShrink: 0, opacity: (pick && !dates.includes(pick)) ? 1 : 0.5 }}><Icon name="plus" size={14} color="currentColor" /> Add day</button>
        </div>
        {/* add a whole run of days at once — owner 2026-10-16. Each added day is still removable below. */}
        <div style={{ display: 'flex', gap: 7, alignItems: 'center', marginBottom: dates.length ? 10 : 8 }}>
          <span style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600, flexShrink: 0 }}>or a range</span>
          <input aria-label="Range from" type="date" value={rangeFrom} min={today} onChange={e => setRangeFrom(e.target.value)} style={{ ...mealsFld, flex: 1, height: 40, fontSize: 13, padding: '0 10px' }} />
          <span style={{ fontSize: 12, color: 'var(--ink-3)', flexShrink: 0 }}>to</span>
          <input aria-label="Range to" type="date" value={rangeTo} min={rangeFrom || today} onChange={e => setRangeTo(e.target.value)} style={{ ...mealsFld, flex: 1, height: 40, fontSize: 13, padding: '0 10px' }} />
          <button onClick={addRange} disabled={!rangeOk} className="sk-btn sk-btn--ghost" style={{ padding: '0 13px', fontSize: 13, flexShrink: 0, opacity: rangeOk ? 1 : 0.5 }}>Add</button>
        </div>
        {dates.length ? (type === 'meals' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
            {dates.map(d => (
              <div key={d} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '7px 8px 8px 11px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 700, fontSize: 12.5, width: 86, flexShrink: 0 }}>{mealsFmtDate(d)}</span>
                  <div style={{ display: 'flex', gap: 4, flex: 1 }}>
                    {MEAL_KINDS.map(([mk, mlbl]) => { const on = effMeals(d).includes(mk); return (
                      <button key={mk} onClick={() => toggleDayMeal(d, mk)} title={mlbl} style={{ flex: 1, padding: '6px 2px', borderRadius: 8, border: '1px solid ' + (on ? 'var(--sage)' : 'var(--line)'), background: on ? 'color-mix(in oklab, var(--sage) 15%, var(--surface))' : 'var(--surface)', color: on ? 'var(--sage-ink)' : 'var(--ink-3)', fontWeight: 700, fontSize: 11, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>{mlbl[0]}</button>
                    ); })}
                  </div>
                  <button onClick={() => removeDate(d)} title="Remove this day" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', padding: 3, flexShrink: 0, display: 'flex' }}><Icon name="x" size={14} color="currentColor" /></button>
                </div>
                {/* optional per-meal drop-off time (owner 2026-10-16) — one input per meal this day needs */}
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', paddingLeft: 2 }}>
                  {effMeals(d).map(mk => { const mlbl = (MEAL_KINDS.find(k => k[0] === mk) || [mk, mk])[1]; return (
                    <label key={mk} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--ink-3)', fontWeight: 700 }}>
                      {mlbl} by
                      <input aria-label={'Drop-off time for ' + mlbl + ' on ' + d} type="time" value={slotTimes[d + ':' + mk] || ''} onChange={e => setTimeFor(d + ':' + mk, e.target.value)} style={{ height: 32, padding: '0 7px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 12, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
                    </label>
                  ); })}
                  <span style={{ fontSize: 10.5, color: 'var(--ink-4, var(--ink-3))' }}>drop-off (optional)</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
            {dates.map(d => (
              <div key={d} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 8px 7px 11px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)' }}>
                <span style={{ fontWeight: 700, fontSize: 12.5, flex: 1, minWidth: 0 }}>{mealsFmtDate(d)}</span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--ink-3)', fontWeight: 700 }}>by
                  <input aria-label={'Time on ' + d} type="time" value={slotTimes[d] || ''} onChange={e => setTimeFor(d, e.target.value)} style={{ height: 32, padding: '0 7px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 12, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
                </label>
                <button onClick={() => removeDate(d)} title="Remove this day" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', padding: 3, flexShrink: 0, display: 'flex' }}><Icon name="x" size={14} color="currentColor" /></button>
              </div>
            ))}
          </div>
        )) : null}
        <div style={{ fontSize: 12, color: dates.length ? 'var(--ink-3)' : 'var(--clay-ink)', marginBottom: 14, lineHeight: 1.45 }}>{dates.length ? `${dates.length} day${dates.length === 1 ? '' : 's'} of care — add single days or a range, set an optional drop-off time, and tap ✕ to remove a day.` : 'Add each day care is needed — single days or a range; they don’t have to be in a row.'}</div>

        <div style={mealsLbl}>LINK THEIR ACCOUNT (OPTIONAL)</div>
        <RecipientPicker members={(members || []).filter(m => !(m && m.pubkey && blockedKeys.has(String(m.pubkey).toLowerCase())))} value={recipient} onChange={setRecipient} />
        <div style={{ fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.45, marginBottom: 14 }}>If the person uses the app, link them — then <b>they alone</b> can tick off days they’re already covered, so the church doesn’t double up. Leave unlinked if they’re not on the app.</div>

        <div style={mealsLbl}>NOTES (OPTIONAL)</div>
        <textarea aria-label="Notes (optional)" value={notes} onChange={e => setNotes(e.target.value)} rows={3} placeholder="Any context the church needs to help well — allergies, drop-off times, the address, who not to ring after 9pm…" style={{ ...mealsFld, height: 'auto', minHeight: 88, padding: '11px 13px', resize: 'vertical' }} />

        {err ? <div style={{ fontSize: 13, color: 'var(--clay-ink)', fontWeight: 600, marginTop: 12 }}>{err}</div> : null}

        {zeroAudience ? (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 14, padding: '10px 12px', borderRadius: 11, background: 'color-mix(in oklab, var(--clay) 9%, var(--surface))', border: '1px solid color-mix(in oklab, var(--clay) 32%, transparent)', fontSize: 12.5, color: 'var(--clay-ink)', lineHeight: 1.45 }}>
            <span style={{ flexShrink: 0 }}>⚠</span>
            <span>Care is set to <b>care-team only</b>, but {mealsS.adminGroupId ? 'the care team has no members yet' : 'no care team is chosen'} — so <b>no one will see this need</b>. Add people to the care team (Care → Settings), or switch care to “the whole church”.</span>
          </div>
        ) : null}

        <div style={{ display: 'flex', gap: 9, marginTop: 18, justifyContent: 'flex-end' }}>
          {isEdit ? <button onClick={remove} disabled={busy} className="sk-btn sk-btn--ghost" style={{ padding: '10px 14px', fontSize: 13.5, color: 'var(--clay-ink)' }}><Icon name="trash" size={14} color="var(--clay)" /> Close need</button> : null}
          <div style={{ flex: 1 }} />
          <button onClick={onClose} className="sk-btn sk-btn--ghost" style={{ padding: '10px 14px', fontSize: 13.5 }}>Cancel</button>
          <button onClick={save} disabled={!canSave} className="sk-btn sk-btn--clay" style={{ padding: '10px 16px', fontSize: 14, opacity: canSave ? 1 : 0.5 }}><Icon name="check" size={14} color="var(--on-clay)" /> {isEdit ? 'Save changes' : 'Open this need'}</button>
        </div>
      </div>
      {confirmClose ? <window.SkConfirm icon="x" title="Close this care need?" body="Members will no longer see it." confirmLabel="Close" onConfirm={doRemove} onCancel={() => setConfirmClose(false)} /> : null}
    </div>
  );
}
