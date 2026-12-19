// recur.jsx — expand a church's REGULAR MEETINGS into concrete calendar occurrences. A recurring meeting is
// defined ONCE ({ recur:'weekly'|'fortnightly'|'monthly', day:0-6, time, ... anchored at `date` }); the calendar
// shows it as if each occurrence existed, so a church's rhythm (Sunday service, midweek) auto-populates without
// creating hundreds of one-off events. One-off events (no `recur`, a fixed `date`) pass through unchanged.
// Shared by the member app + the steward console (loaded in both shells). Pure — no I/O.
(function () {
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // "WHICH WEEK" OF A MONTHLY MEETING. nth 1-5 is the 1st…5th such weekday; nth -1 (NTH_LAST) is the LAST one in
  // the month — the 4th in some months and the 5th in others, which no fixed number can say (owner decision
  // 2026-10-01: a monthly meeting started on the 29th-31st defaults to "last <weekday>", not a 5th that skips
  // most months). -1 is the iCalendar spelling too (RRULE BYDAY=-1FR), so scripts/public-calendar.mjs writes it
  // straight through. AN OLDER APP reads -1 as "not 1-5": its calendar shows the 1st weekday (as for a missing
  // nth), an older CONSOLE labels the meeting "undefined FRI" / "undefined Friday", and re-saving it in an older
  // console's edit dialog turns "Last" into the 1st for good (its publishEvent drops -1 to null). Any other
  // spelling of "last" does the same, so every device must update together (release note).
  // Returns a local Date AT NOON, or null when the month has no such weekday (a 5th that does not exist).
  //
  // NOON, NOT MIDNIGHT, THROUGHOUT THIS FILE. Where a clock change happens AT midnight (Santiago, Beirut, the
  // Azores) that day has no 00:00: `new Date(y, m, d)` and `setDate()` land on 01:00 instead, and a date reached
  // by walking day by day across it stays at 01:00 — past a window end of 00:00 on the same day, so an
  // occurrence falling exactly ON the last day of the window was dropped (re-audit of ffcdcfe, finding 3:
  // start 2026-08-10, 1st Monday, Until 2026-09-07 published nothing in America/Santiago). A clock change
  // moves noon by an hour at most, never onto another day, so every instant here is a calendar day's noon.
  const NTH_LAST = -1;
  function nthWeekdayOfMonth(y, m, day, nth) {
    if (nth === NTH_LAST) {
      const d = new Date(y, m + 1, 0, 12);          // the month's last day
      while (d.getDay() !== day) d.setDate(d.getDate() - 1);
      return d;
    }
    const d = new Date(y, m, 1, 12);
    while (d.getDay() !== day) d.setDate(d.getDate() + 1);
    d.setDate(d.getDate() + 7 * ((nth || 1) - 1));
    return d.getMonth() === m ? d : null;
  }

  function expandEvents(events, fromISO, days) {
    const out = [];
    const from = new Date((fromISO || iso(new Date())) + 'T12:00:00'); from.setHours(12, 0, 0, 0);   // noon — see above
    const to = new Date(from); to.setDate(to.getDate() + (days || 60));
    const inRange = (d) => d >= from && d <= to;
    for (const e of (events || [])) {
      if (!e) continue;
      if (!e.recur) { out.push({ ...e }); continue; }   // one-off — always kept (finite; consumers filter/sort by date)
      // A SERIES WITH A DATE THAT IS NOT YYYY-MM-DD IS SKIPPED, NOT WALKED. "2026-10-13T19:30" made an Invalid
      // Date, every step below compared NaN against the weekday for ever, and the calendar hung — the member
      // app's subscribeChurchEvents passes a relay document's date through unchecked (audit of 812948b, item 3).
      // A `day` that no weekday can equal (7, 2.5, '2') spun the same loops, so it falls back to the anchor's
      // own weekday, as scripts/public-calendar.mjs does for the feed.
      if (e.date && !(/^\d{4}-\d{2}-\d{2}$/.test(e.date) && !isNaN(new Date(e.date + 'T12:00:00')))) continue;
      const anchor = e.date ? new Date(e.date + 'T12:00:00') : new Date(from);
      const day = (Number.isInteger(e.day) && e.day >= 0 && e.day <= 6) ? e.day : anchor.getDay();
      // PER-OCCURRENCE EXCEPTIONS (calendar-pilot-2026-11-05, items 2+4). The series doc may carry an
      // `exceptions` map keyed by an occurrence's CANONICAL ISO date (the date this walk would naturally
      // produce) -> { skip:true } to drop that single week, or { date:'<newIso>' } to relocate it to another
      // day (the time is unchanged — it rides on the whole `{ ...e }`). The one function serves both the member
      // app (app/app.jsx ctx.churchEvents) and the console (DashCalendar), so a moved/skipped week honours
      // everywhere the moment it lands. BACK-COMPAT: no `exceptions` => `applyOcc` returns the canonical date
      // untouched, which is byte-for-byte today's behaviour. The entries are re-validated here rather than
      // trusted — the writers (src/steward.src.js _evExceptions and its twin) normalise on the way in, but a
      // hand-edited or legacy doc must never spin a loop or relocate to a non-date. `occDate` is stamped on
      // every occurrence so a SECOND drag keys its new exception by the canonical date, not the moved one.
      const exmap = (e.exceptions && typeof e.exceptions === 'object' && !Array.isArray(e.exceptions)) ? e.exceptions : null;
      const untilDate = (e.until && /^\d{4}-\d{2}-\d{2}$/.test(e.until)) ? new Date(e.until + 'T12:00:00') : null;
      const applyOcc = (isoD) => {
        const ex = exmap ? exmap[isoD] : null;
        if (ex && typeof ex === 'object') {
          if (ex.skip === true) return null;                                                   // #4 skip this week
          if (typeof ex.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ex.date)) return ex.date;   // #2 move this week
        }
        return isoD;
      };
      if (e.recur === 'monthly') {
        const nth = (typeof e.nth === 'number' && ((e.nth >= 1 && e.nth <= 5) || e.nth === NTH_LAST)) ? e.nth : 1;
        let m = new Date(from.getFullYear(), from.getMonth(), 1, 12);
        while (m <= to) {
          const occ = nthWeekdayOfMonth(m.getFullYear(), m.getMonth(), day, nth);
          if (occ && inRange(occ) && occ >= anchor && (!untilDate || occ <= untilDate)) { const canon = iso(occ); const nd = applyOcc(canon); if (nd) out.push({ ...e, date: nd, occDate: canon, seriesDate: e.date, recurring: true }); }
          m = new Date(m.getFullYear(), m.getMonth() + 1, 1, 12);
        }
      } else {                                          // weekly / fortnightly
        const step = e.recur === 'fortnightly' ? 14 : 7;
        let cur = new Date(Math.max(from.getTime(), anchor.getTime())); cur.setHours(12, 0, 0, 0);
        while (cur.getDay() !== day) cur.setDate(cur.getDate() + 1);
        if (step === 14) { const weeks = Math.round((cur - anchor) / (7 * 864e5)); if (weeks % 2 !== 0) cur.setDate(cur.getDate() + 7); }   // stay in phase with the anchor
        for (; cur <= to && (!untilDate || cur <= untilDate); cur.setDate(cur.getDate() + step)) if (cur >= anchor) { const canon = iso(cur); const nd = applyOcc(canon); if (nd) out.push({ ...e, date: nd, occDate: canon, seriesDate: e.date, recurring: true }); }
      }
    }
    return out.sort((a, b) => ((a.date || '') + (a.time || '')).localeCompare((b.date || '') + (b.time || '')));
  }

  // THE WINDOW A MONTH-GRID CALENDAR MUST EXPAND. A grid you can page to any month must expand recurring
  // occurrences for the MONTH IT IS SHOWING, not a fixed horizon from "today". DashCalendar expanded only 120
  // days ahead, so a recurring series whose occurrences fell beyond that — e.g. an April weekly created in
  // December, ~121 days out — never generated for the grid even when you navigated to April, while the member
  // app (180 days) and one-off events (kept regardless, above) both showed it, and stewards made duplicates
  // thinking it had failed. Returns { fromISO, days } covering the whole {y,m} month, to hand straight to
  // expandEvents. The window is driven by the viewed month, so it is independent of the system clock. Pure.
  function calMonthWindow(view) {
    const now = new Date();
    const y = (view && Number.isInteger(view.y)) ? view.y : now.getFullYear();
    const m = (view && Number.isInteger(view.m)) ? view.m : now.getMonth();
    const fromISO = y + '-' + String(m + 1).padStart(2, '0') + '-01';
    const days = new Date(y, m + 1, 0).getDate() + 1;   // whole month; +1 so an occurrence on the last day is inside [from, to]
    return { fromISO, days };
  }

  window.expandEvents = expandEvents;
  window.calMonthWindow = calMonthWindow;
  window.RECUR_DOW = DOW;

  // EVENT COVER FOCAL POINT + ZOOM — the pure render math, shared by every surface an event image shows on
  // (steward console, member app, and — through its own copy — the public widget). An event doc may carry an
  // `imgPos` ({x,y} as PERCENTS 0-100) and an `imgZoom` (a scale >= 1); a steward sets them with the same
  // drag-to-reposition / slide-to-zoom gesture the church banner uses. BACK-COMPAT IS THE DEFAULT: no imgPos
  // and no imgZoom (every event created before this feature) resolves to centre + scale 1, which is byte-for-
  // byte the `objectFit:'cover'` look every event image had before — objectPosition defaults to '50% 50%' in
  // CSS, so the returned style with no transform is identical to a bare `objectFit:'cover'`. Lifted and run by
  // scripts/an-event-image-honours-its-focal-point.test.mjs (CLAUDE.md rule 1/3: no text-matching this file).
  function eventImgStyle(pos, zoom) {
    const num = (v, d) => (typeof v === 'number' && isFinite(v)) ? v : d;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const x = clamp(num(pos && pos.x, 50), 0, 100);
    const y = clamp(num(pos && pos.y, 50), 0, 100);
    const z = clamp(num(zoom, 1), 1, 6);
    const style = { objectFit: 'cover', objectPosition: x + '% ' + y + '%' };
    if (z !== 1) { style.transform = 'scale(' + z + ')'; style.transformOrigin = x + '% ' + y + '%'; }
    return style;
  }
  window.eventImgStyle = eventImgStyle;
  // THE canonical "what calendar day is it here?" for both shells (this file loads in each).
  // `new Date().toISOString().slice(0,10)` is the UTC day and is WRONG for a calendar date: east of Greenwich
  // it is yesterday for part of every evening, west of it, tomorrow. That shipped real bugs — a care need
  // published dated yesterday (already expired, invisible), and the kids check-in roll emptying mid-service
  // when the UTC day rolled over. Use this for anything a human would call "today"; toISOString is fine only
  // for timestamps and export filenames.
  window.todayISO = () => iso(new Date());
})();
