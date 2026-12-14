// screens-read.jsx — the Bible reader, wired to the live module engine (window.Bible)
const { useState: useS, useEffect: useE, useRef: useR } = React;

// Tap-to-enlarge lightbox for a reader illustration (story hero / study-note map). Full-screen overlay: the image
// fits the screen by default; tapping the IMAGE toggles actual-size (the overlay scrolls/pans, so a 1100px map
// gives real extra detail on a phone); tapping the backdrop, the ✕, or Escape closes. src is already a validated
// data: URI (storyImage / getCommentary ran _safeImg); re-guarded here through window.safeImgUrl as belt-and-braces.
function ImageLightbox({ src, alt, onClose }) {
  const [t, setT] = React.useState({ s: 1, x: 0, y: 0 });   // transform: scale + pan
  const g = React.useRef({ pts: new Map(), d0: 0, s0: 1, moved: false });
  React.useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const safe = (window.safeImgUrl ? window.safeImgUrl(String(src || '')) : src) || '';
  if (!safe) return null;
  const clamp = (o) => {
    const s = Math.max(1, Math.min(6, o.s));
    if (s === 1) return { s: 1, x: 0, y: 0 };               // at rest the image is centred, never panned
    const mx = (s - 1) * (window.innerWidth || 360) * 0.6, my = (s - 1) * (window.innerHeight || 640) * 0.6;
    return { s, x: Math.max(-mx, Math.min(mx, o.x)), y: Math.max(-my, Math.min(my, o.y)) };
  };
  const down = (e) => {
    g.current.pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); g.current.moved = false;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
    if (g.current.pts.size === 2) {
      const [a, b] = [...g.current.pts.values()];
      g.current.d0 = Math.hypot(a.x - b.x, a.y - b.y) || 1; g.current.s0 = t.s;
    }
  };
  const move = (e) => {
    const p = g.current.pts.get(e.pointerId); if (!p) return;
    const px = e.clientX, py = e.clientY;
    if (g.current.pts.size >= 2) {                           // pinch → zoom
      g.current.pts.set(e.pointerId, { x: px, y: py });
      const [a, b] = [...g.current.pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      g.current.moved = true;
      setT((o) => clamp({ ...o, s: g.current.s0 * (d / g.current.d0) }));
    } else if (t.s > 1) {                                    // one finger while zoomed → pan
      const dx = px - p.x, dy = py - p.y;
      g.current.pts.set(e.pointerId, { x: px, y: py });
      if (Math.abs(dx) + Math.abs(dy) > 2) g.current.moved = true;
      setT((o) => clamp({ ...o, x: o.x + dx, y: o.y + dy }));
    } else { g.current.pts.set(e.pointerId, { x: px, y: py }); }
  };
  const up = (e) => {
    const wasMoved = g.current.moved;
    g.current.pts.delete(e.pointerId);
    if (!wasMoved && g.current.pts.size === 0) setT((o) => (o.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }));
  };
  const zoomed = t.s > 1;
  return ReactDOM.createPortal(
    <div onClick={() => { if (!zoomed) onClose(); }} role="dialog" aria-modal="true" aria-label={alt || 'Illustration'}
      style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(12,9,6,.93)', display: 'flex', alignItems: 'safe center', justifyContent: 'safe center', overflow: 'hidden', padding: 12, animation: 'trinityFade .2s ease both' }}>
      <img src={safe} alt={alt || ''} draggable={false}
        onClick={(e) => e.stopPropagation()} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        style={{ maxWidth: '96vw', maxHeight: '90vh', width: 'auto', height: 'auto', objectFit: 'contain', borderRadius: 6, boxShadow: '0 8px 40px rgba(0,0,0,.5)', touchAction: 'none', userSelect: 'none', cursor: zoomed ? 'zoom-out' : 'zoom-in', transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, transformOrigin: 'center center', transition: g.current.pts.size ? 'none' : 'transform .18s ease' }} />
      {/* Caption shows only at rest — once zoomed/panned it would float over the image and hide it. */}
      {alt && !zoomed ? <div onClick={(e) => e.stopPropagation()} style={{ position: 'fixed', left: 0, right: 0, bottom: 0, padding: '10px 16px calc(env(safe-area-inset-bottom,0px) + 12px)', background: 'linear-gradient(transparent, rgba(0,0,0,.55))', color: 'rgba(255,255,255,.92)', font: '13px/1.4 var(--font-ui)', textAlign: 'center', pointerEvents: 'none' }}>{alt}</div> : null}
      <button type="button" aria-label="Close" onClick={onClose}
        style={{ position: 'fixed', top: 'calc(env(safe-area-inset-top,0px) + 10px)', right: 14, width: 44, height: 44, borderRadius: 22, border: 'none', background: 'rgba(0,0,0,.45)', color: '#fff', fontSize: 20, lineHeight: 1, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 61 }}>✕</button>
    </div>,
    document.body
  );
}

const HL_COLORS = [
  { id: 'yellow', v: 'var(--hl-yellow)' },
  { id: 'green', v: 'var(--hl-green)' },
  { id: 'pink', v: 'var(--hl-pink)' },
  { id: 'blue', v: 'var(--hl-blue)' },
  { id: 'clay', v: 'var(--hl-clay)' },
];

// ── ONE NAME FOR A VERSE'S NOTE ──────────────────────────────────────────────────────────────────────────
// A note is stored under a key. The verse card has always written "book.chap.verse" (Bible.refKey — "43.1.51"),
// but the Study panel's own "New note" button wrote "John 1:1" and the panel only listed keys that began with
// "John 1:" — so a note made on a verse never appeared in the panel (sim 2026-10-02, item 36), and a note made
// in the panel never showed on its verse. BOTH forms are on real phones (a note is never deleted by an update),
// so the READERS accept both and the WRITERS use the one canonical form. Nothing is migrated in bulk: an old
// note is folded into its verse when it is read, and the old key is dropped only when that verse's note is
// next saved, after its text has been carried over.
//   noteKeyOf(ref)     "John 1:51" | "43.1.51" -> "43.1.51"; anything it cannot place comes back unchanged
//   notesByVerse(raw)  { rawKey: text } -> { canonicalKey: text }. If a verse has a note under BOTH forms and
//                      the texts differ, both are kept (canonical first) rather than one silently hiding the other
//   legacyKeysFor(raw, key)  the raw keys that are the SAME verse as `key` but spelt the other way
//   verseRefLabel(ref) "43.1.51" -> "John 1:51" for display; any other text is returned as it is
function noteKeyOf(ref) {
  const s = String(ref == null ? '' : ref);
  if (/^\d+\.\d+\.\d+$/.test(s)) return s;
  try { const p = Bible.parseRef(s); if (p && p.verse != null) return Bible.refKey(p, p.verse); } catch (e) {}
  return s;
}
function notesByVerse(raw) {
  const keys = Object.keys(raw || {}), out = {};
  keys.forEach(k => { if (noteKeyOf(k) === k) out[k] = raw[k]; });
  keys.forEach(k => {
    const c = noteKeyOf(k); if (c === k) return;
    if (!(c in out)) out[c] = raw[k];
    else if (out[c] !== raw[k] && out[c].indexOf(raw[k]) < 0) out[c] = out[c] + '\n\n' + raw[k];
  });
  return out;
}
function legacyKeysFor(raw, key) { return Object.keys(raw || {}).filter(k => k !== key && noteKeyOf(k) === key); }
function verseRefLabel(ref) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(ref == null ? '' : ref));
  if (!m) return ref;
  try { return Bible.refLabel({ book: +m[1], chap: +m[2] }, +m[3]); } catch (e) { return ref; }
}

// A VERSE THAT OPENS WITH A HEADING. The engine's USFM parser hangs a heading (with its parallel reference, and a
// Psalm's title) on the END of the verse before it — but at the start of a chapter there is none, so it goes at
// the START of verse 1's html (the shipped BSB: 1,189 verses, John 1:1 and Psalm 3:1 among them). VerseRow printed
// the number first, so on the phone the "1" sat alone ABOVE the headings (device round 2026-10-01). This splits
// off that leading run — line breaks, whitespace and whole heading / parallel-reference spans (nested spans
// allowed) — so the number can follow it. Returns [lead, body]; lead is '' when the verse does not open with a
// heading, and an unbalanced span leaves everything in the body, as before. Nothing moves between verses.
function splitVerseLead(html) {
  const s = String(html || '');
  const isHead = (cls) => /(^|\s)(sec|parref)(\s|$)/.test(cls);
  let i = 0, sawHead = false;
  while (i < s.length) {
    const rest = s.slice(i);
    const gap = rest.match(/^(?:\s+|<br\s*\/?>|<span class="pp"><\/span>)/i);
    if (gap) { i += gap[0].length; continue; }
    const open = rest.match(/^<span class="([^"]*)">/);
    if (!open || !isHead(open[1])) break;
    const re = /<(\/?)span\b[^>]*>/gi;
    re.lastIndex = i;
    let depth = 0, end = -1, m;
    while ((m = re.exec(s))) { if (!m[1]) depth++; else if (--depth === 0) { end = re.lastIndex; break; } }
    if (end < 0) return ['', s];
    i = end; sawHead = true;
  }
  return sawHead ? [s.slice(0, i), s.slice(i)] : ['', s];
}
// The end-of-string mirror of splitVerseLead. The USFM parser hangs a section heading (and its parallel reference)
// on the END of the verse before it (Philippians 4:9 ends with "The Generosity of the Philippians"), AND it hangs a
// plain paragraph break (a <br> + <span class="pp">, e.g. at the end of Nehemiah 2:19) there too. Either way that
// trailing run ends up inside the bookmarked verse's html, and the inline clay bar (box-decoration-break: clone)
// was drawn down over it — over the heading, OR, for a bare paragraph break, over the whole first lines of the NEXT
// (unbookmarked) verse, because a block-level .pp inside an inline span bleeds the left border past the verse.
// So peel the WHOLE trailing run of gaps (<br>, whitespace, pp) and heading / parallel-reference spans off the body,
// whether or not it contains a heading, and render it OUTSIDE the bar (which keeps the paragraph gap but stops the
// bleed). Returns [body, trail]; trail is '' when the verse ends in its own text. body + trail === html always; an
// unbalanced span leaves everything in the body. A break or heading in the MIDDLE of a verse (neither prefix nor
// suffix) is not peeled: rare, and out of scope here.
function splitVerseTrail(html) {
  const s = String(html || '');
  const isHead = (cls) => /(^|\s)(sec|parref)(\s|$)/.test(cls);
  let i = 0, stretch = -1;   // stretch = where the current trailing run of gaps/headings began (-1 = in verse body)
  while (i < s.length) {
    const rest = s.slice(i);
    const gap = rest.match(/^(?:\s+|<br\s*\/?>|<span class="pp"><\/span>)/i);
    if (gap) { if (stretch < 0) stretch = i; i += gap[0].length; continue; }
    const open = rest.match(/^<span class="([^"]*)">/);
    if (open) {
      const re = /<(\/?)span\b[^>]*>/gi;
      re.lastIndex = i;
      let depth = 0, end = -1, m;
      while ((m = re.exec(s))) { if (!m[1]) depth++; else if (--depth === 0) { end = re.lastIndex; break; } }
      if (end < 0) return [s, ''];
      if (isHead(open[1])) { if (stretch < 0) stretch = i; }   // a heading continues the trailing run
      else stretch = -1;                                       // a non-heading span is verse body
      i = end; continue;
    }
    stretch = -1; i += 1;   // any other character is verse body
  }
  return (stretch >= 0) ? [s.slice(0, stretch), s.slice(stretch)] : [s, ''];
}
// ── one verse: real markup HTML, tappable Strong's superscripts, highlight + selection ──
function VerseRow({ n, html, hl, note, bookmarked, bmIcon, selected, reading, onSelect, onWord, tour }) {
  // a heading the verse opens with is drawn BEFORE its number (see splitVerseLead), still inside this verse's row
  const [lead, body] = splitVerseLead(html);
  return (
    <span id={'rv-' + n} data-tour={tour} style={{
      position: 'relative',
    }}>
      <span
        onClick={(e) => {
          const sup = e.target.closest && e.target.closest('sup.st');
          if (sup) { e.stopPropagation(); onWord((sup.dataset.s || '').split(',')[0], n); }
          else { onSelect(n); }
        }}
        style={{
          cursor: 'pointer', borderRadius: 4,
          // selection/reading is a highlight, NOT an outline — an inline verse wraps across lines, and an
          // outline fragments into a separate oval per line. box-decoration-break: clone keeps the tint
          // continuous across the wrap so it reads as one highlighted verse.
          background: selected ? 'color-mix(in oklab, var(--clay) 30%, transparent)' : (reading ? 'color-mix(in oklab, var(--clay) 16%, transparent)' : 'transparent'),
          WebkitBoxDecorationBreak: 'clone', boxDecorationBreak: 'clone',
          transition: 'background .2s',
        }}>
        {lead ? <span dangerouslySetInnerHTML={{ __html: window.sanitizeHtml(lead) }} /> : null}
        <sup style={{
          fontFamily: 'var(--font-ui)', fontSize: '.58em', fontWeight: 700,
          color: bookmarked ? 'var(--clay)' : 'var(--ink-3)', marginRight: 3, verticalAlign: 'super',
          position: 'relative', top: '-.1em',
        }}>{n}</sup>
        {bmIcon ? <Icon name="bookmark" size={12} color="var(--clay)" fill style={{ verticalAlign: 'super', marginRight: 3, position: 'relative', top: '-.1em' }} /> : null}
        <span style={hl ? {
          background: hl, borderRadius: 3, padding: '1px 1px',
          WebkitBoxDecorationBreak: 'clone', boxDecorationBreak: 'clone',
        } : null} dangerouslySetInnerHTML={{ __html: window.sanitizeHtml(body) }} />
        {note ? <Icon name="note" size={14} color="var(--gold)" style={{ verticalAlign: 'middle', marginLeft: 4 }} /> : null}
      </span>{' '}
    </span>
  );
}

// ── header ──
const ONE_ROW_MIN = 680;   // reader column width (px) assumed to fit the one-row toolbar until the real width has been MEASURED for the book/version on screen (see ReadScreen: `need`)
function ReadHeader({ ctx, loc, version, isStory, storyTitle, onBook, onChapter, onVersion, onSettings, compare, onCompare, cmpAbbr, onCompareVersion, onListen, narrating, canListen, oneRow, desktopBar }) {
  if (ctx.desktop && desktopBar) return <ReadHeaderDesktop ctx={ctx} loc={loc} version={version} isStory={isStory} storyTitle={storyTitle} bookNum={desktopBar.bookNum} onBook={onBook} onChapter={onChapter} onVersion={onVersion} onSettings={onSettings} compare={compare} onCompare={onCompare} cmpAbbr={cmpAbbr} onCompareVersion={onCompareVersion} onListen={onListen} narrating={narrating} canListen={canListen} plan={desktopBar.plan} abbr={desktopBar.abbr} onMore={desktopBar.onMore} moreOpen={desktopBar.moreOpen} />;
  const d = !!ctx.desktop && oneRow !== false;   // computer: ONE row (the same elements, moved, never a second toolbar)
  const sq = { width: 36, height: 36 };
  const on = { width: 36, height: 36, background: 'var(--clay)', color: 'var(--on-clay)', borderColor: 'var(--clay)' };
  const tabs = <ReadPlansTabs ctx={ctx} compact={d} />;
  const search = <IconBtn name="search" size={18} onClick={() => ctx.openSearch()} style={sq} />;
  const listen = canListen ? <IconBtn name="headphones" data-tour="listen" size={18} onClick={onListen} style={narrating ? on : sq} /> : null;
  const cmp = <IconBtn name="compare" size={18} onClick={onCompare} style={compare ? on : sq} />;
  const sliders = <IconBtn name="sliders" size={18} onClick={onSettings} style={sq} />;
  const studyOff = !!ctx.studyPanelOff;
  const study = ctx.desktop && ctx.setStudyPanelOff ? <IconBtn name="comment" data-tour="study" size={18} aria-label={studyOff ? 'Show study panel' : 'Hide study panel'} title={studyOff ? 'Show study panel' : 'Hide study panel'} onClick={() => ctx.setStudyPanelOff(!studyOff)} style={studyOff ? sq : on} /> : null;
  const bookBtn = <button onClick={onBook} style={{
          display: 'flex', alignItems: 'center', gap: 5, border: 'none', cursor: 'pointer', flexShrink: d ? 0 : 1, minWidth: 0,
          background: 'var(--surface)', boxShadow: 'var(--shadow)', borderRadius: 12, padding: '9px 13px',
          fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, color: 'var(--ink)', whiteSpace: 'nowrap',
        }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{loc.book}</span><Icon name="chevD" size={14} stroke={2.2} color="var(--ink-3)" style={{ flexShrink: 0 }} /></button>;
  const chapBtn = <button onClick={(ev) => onChapter(ev.currentTarget.getBoundingClientRect())} style={{
          display: 'flex', alignItems: 'center', gap: 4, border: 'none', cursor: 'pointer', flexShrink: 0,
          background: 'var(--surface)', boxShadow: 'var(--shadow)', borderRadius: 12, padding: '9px 13px',
          fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, color: 'var(--ink)', whiteSpace: 'nowrap',
        }}>{loc.ch}<Icon name="chevD" size={14} stroke={2.2} color="var(--ink-3)" /></button>;
  const verBtn = <button data-tour="version" onClick={onVersion} style={{
          display: 'flex', alignItems: 'center', gap: 4, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', flexShrink: d ? 0 : 1, minWidth: 0,
          borderRadius: 12, padding: '9px 12px', fontWeight: 700, fontSize: 13, color: 'var(--clay)',
          boxShadow: 'var(--shadow)', maxWidth: d ? 'none' : 150, whiteSpace: 'nowrap',
        }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{version}</span><Icon name="chevD" size={13} stroke={2.2} color="var(--clay)" style={{ flexShrink: 0 }} /></button>;
  const cmpBtn = compare && cmpAbbr ? <button data-tour="compare-version" onClick={onCompareVersion} style={{
          display: 'flex', alignItems: 'center', gap: 4, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', flexShrink: d ? 0 : 1, minWidth: 0,
          borderRadius: 12, padding: '9px 12px', fontWeight: 700, fontSize: 13, color: 'var(--sage)',
          boxShadow: 'var(--shadow)', maxWidth: d ? 'none' : 150, whiteSpace: 'nowrap',
        }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{cmpAbbr}</span><Icon name="chevD" size={13} stroke={2.2} color="var(--sage)" style={{ flexShrink: 0 }} /></button> : null;
  // A story collection is ONE book named like its version — so Book+Chapter collapse to a single Story pill
  // (current story title, tap → the story list via onChapter). Real Bibles keep Book + Chapter. Used at both
  // the one-row (desktop) and two-row (phone) layouts below.
  const storyBtn = <button onClick={(ev) => onChapter(ev.currentTarget.getBoundingClientRect())} style={{
          display: 'flex', alignItems: 'center', gap: 5, border: 'none', cursor: 'pointer', flexShrink: d ? 0 : 1, minWidth: 0,
          background: 'var(--surface)', boxShadow: 'var(--shadow)', borderRadius: 12, padding: '9px 13px',
          fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, color: 'var(--ink)', whiteSpace: 'nowrap',
        }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{storyTitle}</span><Icon name="chevD" size={14} stroke={2.2} color="var(--ink-3)" style={{ flexShrink: 0 }} /></button>;
  const navBtns = isStory ? storyBtn : <React.Fragment>{bookBtn}{chapBtn}</React.Fragment>;
  return (
    <div data-read-bar={d ? 'one-row' : 'two-row'} style={{
      position: 'absolute', top: 0, left: 0, right: 0, zIndex: 20, paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)',
      background: 'color-mix(in oklab, var(--paper) 88%, transparent)',
      backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
      borderBottom: '1px solid var(--line-2)',
    }}>
      {d ? (
        <div data-read-toolbar="one-row" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px 8px', boxSizing: 'border-box' }}>
          <div style={{ flexShrink: 0 }}>{tabs}</div>
          {navBtns}{verBtn}{cmpBtn}
          <div style={{ flex: 1, minWidth: 4 }} />
          {search}{listen}{cmp}{sliders}{study}
        </div>
      ) : (<React.Fragment>
      {/* row 1 — Bible/Plans tabs share the line with the action icons */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px 0' }}>
        <div style={{ flex: 1, minWidth: 0 }}>{tabs}</div>
        {search}{listen}{cmp}{sliders}{study}
      </div>
      {/* row 2 — book / chapter / version selectors get the full width to breathe */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px 11px' }}>
        {navBtns}{verBtn}{cmpBtn}
        <div style={{ flex: 1, minWidth: 4 }} />
      </div>
      </React.Fragment>)}
    </div>
  );
}

// ── THE DESKTOP READ TOOLBAR (ctx.desktop only; the phone keeps ReadHeader above, byte for byte) ─────────────────────────────────────────────
// A readable short name for each book, SBL-style, used ONLY where the full name does not fit (the two-row toolbar at the narrow end of the
// desktop gate). Indexed by book id - 1, the same order as Bible.BOOK_NAMES (66 books, then the deuterocanon). Falls back to the full name for an
// id this table does not know. The owner reviews this list.
const READER_SHORT_BOOK_NAMES = [
  'Gen', 'Exod', 'Lev', 'Num', 'Deut', 'Josh', 'Judg', 'Ruth',
  '1 Sam', '2 Sam', '1 Kgs', '2 Kgs', '1 Chr', '2 Chr', 'Ezra', 'Neh',
  'Esth', 'Job', 'Ps', 'Prov', 'Eccl', 'Song', 'Isa', 'Jer',
  'Lam', 'Ezek', 'Dan', 'Hos', 'Joel', 'Amos', 'Obad', 'Jonah',
  'Mic', 'Nah', 'Hab', 'Zeph', 'Hag', 'Zech', 'Mal', 'Matt',
  'Mark', 'Luke', 'John', 'Acts', 'Rom', '1 Cor', '2 Cor', 'Gal',
  'Eph', 'Phil', 'Col', '1 Thess', '2 Thess', '1 Tim', '2 Tim', 'Titus',
  'Phlm', 'Heb', 'James', '1 Pet', '2 Pet', '1 John', '2 John', '3 John',
  'Jude', 'Rev',
  'Tob', 'Jdt', 'Add Esth', 'Wis', 'Sir', 'Bar',
  'Let Jer', 'Pr Azar', 'Sus', 'Bel',
  '1 Macc', '2 Macc', '1 Esd', '2 Esd', 'Pr Man',
  'Ps 151', '3 Macc', '4 Macc',
];
function readerShortBookName(book, full) { return READER_SHORT_BOOK_NAMES[book - 1] || full; }

// WHICH TOOLBAR, decided by MEASURED widths only (no flip-flop: the measured widths are of the measure row's clones, which are drawn the same in every
// mode, so what the toolbar shows never changes what is measured). `avail` = the reader column; `M` = { pill, ver, cmp, icon, tabs } natural widths;
// `o` = { cmp, listen, plans, study } which of the optional items exist. One row = 24 padding + the 4px spacer + 8 per item + the items.
//  - everything fits                      -> one row, all items, no More
//  - the FLOOR (pill, version, compare chip, Study, More) fits -> one row; the rest join in priority order (search, compare, text size, listen,
//    Bible|Plans tabs) while they fit; whatever is left goes into More
//  - the floor does not fit               -> the two-row toolbar (the phone's rows)
function readerBarPlan(avail, M, o) {
  const need = (ws) => 24 + 4 + ws.reduce((t, w) => t + w + 8, 0);
  const fixed = [M.pill, M.ver].concat(o.cmp ? [M.cmp] : [], o.study ? [M.icon] : []);
  const ladder = [['search', M.icon], ['compare', M.icon], ['sliders', M.icon]].concat(o.listen ? [['listen', M.icon]] : [], o.plans ? [['tabs', M.tabs]] : []);
  const all = ladder.map(x => x[0]);
  if (need(fixed.concat(ladder.map(x => x[1]))) <= avail) return { mode: 'one', shown: all, more: false };
  const base = fixed.concat([M.icon]);   // + the More button
  if (need(base) > avail) return { mode: 'two', shown: all, more: false };
  const ws = base.slice(), shown = [];
  for (const [k, w] of ladder) { if (need(ws.concat([w])) > avail) break; ws.push(w); shown.push(k); }
  return { mode: 'one', shown, more: true };
}
// ROW 2 of the two-row toolbar: the full book name if the row has room for it, else the short name AND a tighter row (padding 12 -> 8, gap 8 -> 6,
// chip padding 12 -> 9), which is what clears 1 Thessalonians / Song of Solomon + compare at 900px.
function readerRow2Plan(avail, M, o) {
  const ws = [M.pill, M.ver].concat(o.cmp ? [M.cmp] : []);
  return { abbr: 24 + 4 + ws.reduce((t, w) => t + w + 8, 0) > avail };
}
// the book pill + version chip + compare chip, drawn LIVE (handlers, tour anchors) or as the measure row's inert clones (`measure`: none of those)
function readerBarParts(o) {
  const m = !!o.measure;
  const chev = (c, s) => <Icon name="chevD" size={s || 14} stroke={2.2} color={c} style={{ flexShrink: 0 }} />;
  const txt = { fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, color: 'var(--ink)', whiteSpace: 'nowrap' };
  const label = o.abbr ? o.bookShort : o.bookFull;
  const chip = (anchor, color, text, onClick) => (
    <button type="button" tabIndex={m ? -1 : undefined} data-tour={m ? undefined : anchor} onClick={m ? undefined : onClick} style={{
      display: 'flex', alignItems: 'center', gap: 4, border: '1px solid var(--line)', cursor: 'pointer', background: 'var(--surface)', flexShrink: 0,
      borderRadius: 12, padding: o.tight ? '9px 9px' : '9px 12px', fontWeight: 700, fontSize: 13, color, boxShadow: 'var(--shadow)', whiteSpace: 'nowrap',
    }}><span>{text}</span>{chev(color, 13)}</button>);
  // A STORY COLLECTION is one book named like its version -> a single story-title button (tap -> the story list),
  // never Book|Chapter. Mirrors the phone header's storyBtn so the desktop toolbar shows e.g. "Noah's Ark", not
  // "<Collection> | 3". isStory/storyTitle are threaded from ReadHeader -> ReadHeaderDesktop.
  const storyPill = (
    <span data-m={m ? 'pill' : undefined} style={{ display: 'flex', alignItems: 'stretch', flexShrink: 0, background: 'var(--surface)', boxShadow: 'var(--shadow)', borderRadius: 12 }}>
      <button type="button" tabIndex={m ? -1 : undefined} onClick={m ? undefined : (ev) => o.onChapter(ev.currentTarget.getBoundingClientRect())}
        style={{ display: 'flex', alignItems: 'center', gap: 5, border: 'none', cursor: 'pointer', background: 'transparent', flexShrink: 0, borderRadius: 12, padding: '9px 13px', ...txt }}>
        <span>{o.storyTitle}</span>{chev('var(--ink-3)')}
      </button>
    </span>);
  const pill = o.isStory ? storyPill : (
    <span data-m={m ? 'pill' : undefined} style={{ display: 'flex', alignItems: 'stretch', flexShrink: 0, background: 'var(--surface)', boxShadow: 'var(--shadow)', borderRadius: 12 }}>
      <button type="button" tabIndex={m ? -1 : undefined} onClick={m ? undefined : o.onBook} title={!m && o.abbr ? o.bookFull : undefined} aria-label={!m && o.abbr ? o.bookFull : undefined}
        style={{ display: 'flex', alignItems: 'center', gap: 5, border: 'none', cursor: 'pointer', background: 'transparent', flexShrink: 0, borderRadius: '12px 0 0 12px', padding: '9px 10px 9px 13px', ...txt }}>
        <span>{label}</span>{chev('var(--ink-3)')}
      </button>
      <button type="button" tabIndex={m ? -1 : undefined} onClick={m ? undefined : (ev) => o.onChapter(ev.currentTarget.getBoundingClientRect())}
        style={{ display: 'flex', alignItems: 'center', gap: 4, border: 'none', borderLeft: '1px solid var(--line)', cursor: 'pointer', background: 'transparent', flexShrink: 0, borderRadius: '0 12px 12px 0', padding: '9px 13px 9px 10px', ...txt }}>
        {o.ch}{chev('var(--ink-3)')}
      </button>
    </span>);
  return { pill, ver: chip('version', 'var(--clay)', o.version, o.onVersion), cmp: o.cmpAbbr ? chip('compare-version', 'var(--sage)', o.cmpAbbr, o.onCompareVersion) : null };
}
// the live toolbar. `plan` = readerBarPlan's answer (mode, which ladder items are in the bar, whether More exists); `abbr` = readerRow2Plan's.
function ReadHeaderDesktop({ ctx, loc, version, isStory, storyTitle, bookNum, onBook, onChapter, onVersion, onSettings, compare, onCompare, cmpAbbr, onCompareVersion, onListen, narrating, canListen, plan, abbr, onMore, moreOpen }) {
  const sq = { width: 36, height: 36 };
  const on = { width: 36, height: 36, background: 'var(--clay)', color: 'var(--on-clay)', borderColor: 'var(--clay)' };
  const one = plan.mode === 'one';
  const inBar = (k) => !one || plan.shown.indexOf(k) >= 0;
  const studyOff = !!ctx.studyPanelOff;
  const parts = readerBarParts({ isStory, storyTitle, bookFull: loc.book, bookShort: readerShortBookName(bookNum, loc.book), abbr: !one && abbr, tight: !one && abbr, ch: loc.ch, version, cmpAbbr,
    onBook, onChapter, onVersion, onCompareVersion });
  const tabs = <ReadPlansTabs ctx={ctx} compact={one} />;
  const search = <IconBtn name="search" size={18} onClick={() => ctx.openSearch()} style={sq} />;
  const listen = canListen ? <IconBtn name="headphones" data-tour="listen" size={18} onClick={onListen} style={narrating ? on : sq} /> : null;
  const cmp = <IconBtn name="compare" size={18} onClick={onCompare} style={compare ? on : sq} />;
  const sliders = <IconBtn name="sliders" size={18} onClick={onSettings} style={sq} />;
  const study = ctx.setStudyPanelOff ? <IconBtn name="comment" data-tour="study" size={18} title={studyOff ? 'Show study panel' : 'Hide study panel'} onClick={() => ctx.setStudyPanelOff(!studyOff)} style={studyOff ? sq : on} /> : null;
  const moreBtn = one && plan.more ? <IconBtn name="dots" size={18} data-read-more="" aria-haspopup="menu" aria-expanded={!!moreOpen} title="More" onClick={(e) => onMore(e.currentTarget.getBoundingClientRect())} style={moreOpen ? on : sq} /> : null;
  const barStyle = {
    position: 'absolute', top: 0, left: 0, right: 0, zIndex: 20, paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)',
    background: 'color-mix(in oklab, var(--paper) 88%, transparent)', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)', borderBottom: '1px solid var(--line-2)',
  };
  if (one) return (
    <div data-read-bar="one-row" style={barStyle}>
      <div data-read-toolbar="one-row" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px 8px', boxSizing: 'border-box' }}>
        {inBar('tabs') ? <div style={{ flexShrink: 0 }}>{tabs}</div> : null}
        {parts.pill}{parts.ver}{parts.cmp}
        <div style={{ flex: 1, minWidth: 4 }} />
        {inBar('search') ? search : null}{inBar('listen') ? listen : null}{inBar('compare') ? cmp : null}{inBar('sliders') ? sliders : null}{study}{moreBtn}
      </div>
    </div>);
  return (
    <div data-read-bar="two-row" style={barStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px 0' }}>
        <div style={{ flex: 1, minWidth: 0 }}>{tabs}</div>
        {search}{listen}{cmp}{sliders}{study}
      </div>
      <div data-read-row2="" style={{ display: 'flex', alignItems: 'center', gap: abbr ? 6 : 8, padding: abbr ? '10px 8px 11px' : '10px 12px 11px' }}>
        {parts.pill}{parts.ver}{parts.cmp}
        <div style={{ flex: 1, minWidth: 4 }} />
      </div>
    </div>);
}
// The measure row: inert, hidden clones of the toolbar's pieces at their natural width, in a 0x0 clipped box that is a SIBLING of the bar (never inside
// [data-read-bar], so it cannot add to the bar's scrollWidth or match a `[data-read-bar] button` query). The tabs clone is plain spans (no onClick at
// all: a hidden real ReadPlansTabs would still answer .click()). The icon clone is a real IconBtn with its aria-label and title removed.
function ReadMeasureRow({ innerRef, ctx, loc, version, cmpAbbr, isStory, storyTitle }) {
  const parts = readerBarParts({ measure: true, isStory, storyTitle, bookFull: loc.book, bookShort: loc.book, ch: loc.ch, version, cmpAbbr, abbr: false });
  const resourcesOn = !(ctx.church && ctx.church.features && ctx.church.features.resources === false);
  const tab = (ic, label) => <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '4px 12px', borderRadius: 10, fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5 }}><Icon name={ic} size={16} stroke={1.8} />{label}</span>;
  return (
    <div data-read-measure="" aria-hidden="true" inert="" style={{ position: 'absolute', left: 0, top: 0, width: 0, height: 0, overflow: 'hidden', contain: 'strict', pointerEvents: 'none', visibility: 'hidden' }}>
      <div ref={innerRef} style={{ display: 'flex', width: 'max-content', whiteSpace: 'nowrap', pointerEvents: 'none' }}>
        <div data-m="tabs" style={{ display: 'flex', gap: 4, padding: 2, borderRadius: 13, border: '1px solid var(--line)', flexShrink: 0 }}>{tab('read', 'Bible')}{resourcesOn ? tab('plans', 'Plans') : null}</div>
        {parts.pill}
        <span data-m="ver" style={{ display: 'flex', flexShrink: 0 }}>{parts.ver}</span>
        {parts.cmp ? <span data-m="cmp" style={{ display: 'flex', flexShrink: 0 }}>{parts.cmp}</span> : null}
        <span data-m="icon" style={{ display: 'flex', flexShrink: 0 }}><IconBtn name="search" size={18} tabIndex={-1} aria-label={undefined} title={undefined} style={{ width: 36, height: 36 }} /></span>
      </div>
    </div>);
}
// "More": the toolbar items that did not fit, as a small menu. Rendered by ReadScreen as a sibling of the scroller (the header's backdrop-filter would make
// a position:fixed backdrop inside it cover only the header), positioned from the More button's rect like the chapter/verse menu.
function ReadMoreMenu({ open, anchor, onClose, rows, onLost }) {
  const panelRef = useR(null);
  useBackLayer(open && !!anchor, onClose);
  useDialogA11y(open && !!anchor, panelRef, onClose);
  // useDialogA11y hands focus back to the button that opened the menu; if that button has gone (a resize took More out of the bar) put focus somewhere real
  useE(() => {
    if (!open || !anchor) return;
    const from = document.activeElement;
    return () => { setTimeout(() => { const ae = document.activeElement; if (!from || !document.body.contains(from) || !ae || ae === document.body || !document.body.contains(ae)) onLost && onLost(); }, 0); };
  }, [open, !!anchor]);
  // open: the first row takes focus (useDialogA11y itself only focuses the panel)
  useE(() => { if (!open || !anchor) return; const t = setTimeout(() => { const b = panelRef.current && panelRef.current.querySelector('button'); if (b) try { b.focus(); } catch (e) {} }, 90); return () => clearTimeout(t); }, [open, !!anchor]);
  if (!open || !anchor) return null;
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 360;
  const left = Math.max(8, Math.min(anchor.right - 220, vw - 228));
  return (
    <React.Fragment>
      <div data-read-more-backdrop="" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
      <div ref={panelRef} role="menu" aria-label="More" tabIndex={-1} data-read-more-menu="" style={{ position: 'fixed', top: anchor.bottom + 6, left, width: 220, zIndex: 41, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 16, boxShadow: 'var(--shadow-lg)', padding: 6, animation: 'trinityRise .16s ease both' }}>
        {rows.map(r => (
          <button key={r.key} type="button" role="menuitem" data-more-row={r.key} onClick={() => { onClose(); r.fn(); }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 11, padding: '10px 12px', border: 'none', borderRadius: 11, cursor: 'pointer', textAlign: 'left',
            background: r.on ? 'color-mix(in oklab, var(--clay) 14%, var(--surface))' : 'transparent', color: 'var(--ink)', fontFamily: 'var(--font-ui)', fontWeight: 600, fontSize: 14 }}>
            <Icon name={r.icon} size={18} />{r.label}{r.on ? <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--clay)', fontWeight: 700 }}>On</span> : null}
          </button>))}
      </div>
    </React.Fragment>);
}

// ── verse action sheet ──
function ActionSheet({ label, ctx, open, onClose, onColor, curColor, onNote, onCross, onCommentary, bookmarked, hasNote, multi }) {
  const isMulti = (multi || 1) > 1;   // several verses selected → only Copy + Share apply (the rest are per-verse)
  const acts = isMulti ? [
    { ic: 'bookmark', label: bookmarked ? 'Saved' : 'Bookmark', fn: ctx._bm, active: bookmarked },
    { ic: 'copy', label: 'Copy', fn: ctx._copy },
    { ic: 'share', label: 'Share', fn: ctx._share },
    { ic: 'book', label: 'Define', fn: ctx._define },
  ] : [
    { ic: 'bookmark', label: bookmarked ? 'Saved' : 'Bookmark', fn: ctx._bm, active: bookmarked },
    { ic: 'copy', label: 'Copy', fn: ctx._copy },
    { ic: 'share', label: 'Share', fn: ctx._share },
    { ic: 'book', label: 'Define', fn: ctx._define },
    ...(hasNote ? [{ ic: 'pen', label: 'Share note', fn: ctx._shareNote }] : []),
  ];
  return (
    <BottomSheet open={open} onClose={onClose} passthrough>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 14 }}>
        <div style={{ minWidth: 0, flexShrink: 1 }}>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>{isMulti ? multi + ' verses selected' : 'Verse selected'}</div>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</div>
        </div>
        <div data-testid="verse-extent" style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 12, flexShrink: 0 }}>
          <button onClick={ctx._shrink} disabled={!isMulti} title="Remove the last verse" style={{ width: 34, height: 34, borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', fontSize: 20, fontWeight: 700, lineHeight: 1, cursor: isMulti ? 'pointer' : 'default', opacity: isMulti ? 1 : 0.4, fontFamily: 'var(--font-ui)' }}>−</button>
          <button onClick={ctx._extend} title="Add the next verse" style={{ width: 34, height: 34, borderRadius: 999, border: '1px solid var(--clay)', background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay)', fontSize: 20, fontWeight: 700, lineHeight: 1, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>+</button>
        </div>
        <div style={{ flex: 1 }} />
        <IconBtn name="x" onClick={onClose} />
      </div>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 9 }}>Highlight</div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
        {HL_COLORS.map(c => (
          <button key={c.id} onClick={() => onColor(curColor === c.v ? null : c.v)}
            aria-label={(curColor === c.v ? 'Remove ' : 'Highlight ') + c.id}
            title={(curColor === c.v ? 'Remove ' : 'Highlight ') + c.id} style={{
            width: 33, height: 33, borderRadius: 999, background: c.v, cursor: 'pointer',
            border: curColor === c.v ? '2.5px solid var(--ink)' : '2px solid var(--line)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>{curColor === c.v ? <Icon name="check" size={13.5} stroke={2.6} color="var(--ink)" /> : null}</button>
        ))}
        <button onClick={() => onColor(null)} style={{
          width: 33, height: 33, borderRadius: 999, background: 'var(--surface-2)', cursor: 'pointer',
          border: '2px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)',
        }}><Icon name="x" size={13.5} /></button>
      </div>
      {/* 4 tiles sit in one row; 3 or 5 (with "Share note") keep the three-column grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(' + (acts.length === 4 ? 4 : 3) + ',1fr)', gap: 10 }}>
        {acts.map(a => (
          <button key={a.label} onClick={a.fn} style={{
            border: '1px solid var(--line)', background: a.active ? 'var(--clay-soft)' : 'var(--surface-2)',
            borderRadius: 16, padding: '10.5px 4.5px', cursor: 'pointer', display: 'flex',
            flexDirection: 'column', alignItems: 'center', gap: 5, color: a.active ? 'var(--clay-ink)' : 'var(--ink)',
          }}>
            <Icon name={a.ic} size={15.75} fill={a.active} /><span style={{ fontSize: 9, fontWeight: 600 }}>{a.label}</span>
          </button>
        ))}
      </div>
    </BottomSheet>
  );
}

// ── original language (STEPBible TAGNT / TAHOT, optional download-on-demand modules; CC BY 4.0) ──
// "Show the original (download)": finds the catalogue's original module for this language and installs it through the
// same installModule every other module uses. Never automatic. The engine notifies subscribers when it lands.
function OriginalOffer({ lang }) {
  const [st, setSt] = useS('idle');
  const go = async () => {
    setSt('busy');
    try {
      const cat = await window.Bible.getCatalog();
      let item = null;
      for (const c of ((cat && cat.categories) || [])) for (const it of (c.items || [])) if (it.kind === 'original' && String(it.lang).toLowerCase() === lang) item = it;
      if (!item) throw new Error('not in the catalogue');
      await window.Bible.installModule(item);
      setSt('idle');
    } catch (err) { setSt('failed'); }
  };
  return (
    <div data-testid="original-offer">
      <button onClick={go} disabled={st === 'busy'} style={{ border: '1px solid var(--clay)', background: 'var(--clay-soft)', color: 'var(--clay-ink)', borderRadius: 999, padding: '8px 14px', fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>
        {st === 'busy' ? 'Downloading…' : 'Show the original (download)'}
      </button>
      {st === 'failed' ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 6 }}>Couldn't download it. It needs a connection the first time.</div> : null}
    </div>
  );
}
// the licence pill, like WordNet's: a small button, the full text behind a tap
function OriginalLicencePill() {
  const [open, setOpen] = useS(false);
  const list = window.Bible.originalList ? window.Bible.originalList() : [];
  const licence = (list[0] && list[0].license) || 'STEPBible.org CC BY';
  const full = 'Original-language text and tagging: STEPBible.org (Tyndale House, Cambridge), licensed CC BY 4.0. ' + licence;
  return (
    <div style={{ marginTop: 10 }}>
      <button data-testid="original-licence-pill" onClick={() => setOpen(o => !o)} aria-expanded={open} title={full} style={{ border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-3)', borderRadius: 999, padding: '2px 9px', fontSize: 10.5, fontWeight: 600, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>STEPBible licence</button>
      {open ? <div data-testid="original-licence-text" style={{ fontFamily: 'var(--font-ui)', fontSize: 10.5, lineHeight: 1.45, color: 'var(--ink-3)', marginTop: 8 }}>{full}</div> : null}
    </div>
  );
}
// The verse's original words (STEPBible), each opening its lexicon entry. This is the second page of the
// Define sheet (swipe right from the English meanings).

// ── plain-English morphology (STEPBible tags Greek with Robinson codes, Hebrew with OpenScriptures codes) ──
// "V-AAI-3S" -> "verb · aorist · active · indicative · 3rd person · singular"; "N-NSF" -> "noun · nominative ·
// singular · feminine". A reader who doesn't know the codes can read the grammar. Unknown pieces fall back to the
// raw code rather than inventing a meaning.
const GK_POS = { N: 'noun', A: 'adjective', T: 'article', V: 'verb', P: 'personal pronoun', R: 'relative pronoun', C: 'reciprocal pronoun', D: 'demonstrative pronoun', K: 'correlative pronoun', I: 'interrogative pronoun', X: 'indefinite pronoun', F: 'reflexive pronoun', S: 'possessive pronoun', Q: 'correlative pronoun', ADV: 'adverb', CONJ: 'conjunction', COND: 'conditional', PRT: 'particle', PREP: 'preposition', INJ: 'interjection', ARAM: 'Aramaic word', HEB: 'Hebrew word', 'N-PRI': 'proper noun', 'A-NUI': 'numeral' };
const GK_CASE = { N: 'nominative', G: 'genitive', D: 'dative', A: 'accusative', V: 'vocative' };
const GK_NUM = { S: 'singular', P: 'plural' };
const GK_GEN = { M: 'masculine', F: 'feminine', N: 'neuter' };
const GK_TENSE = { P: 'present', I: 'imperfect', F: 'future', A: 'aorist', X: 'perfect', Y: 'pluperfect', R: 'perfect' };
const GK_VOICE = { A: 'active', M: 'middle', P: 'passive', E: 'middle or passive', D: 'deponent', O: 'deponent', N: 'deponent' };
const GK_MOOD = { I: 'indicative', S: 'subjunctive', O: 'optative', M: 'imperative', N: 'infinitive', P: 'participle' };
const ORD = { '1': '1st person', '2': '2nd person', '3': '3rd person' };
function greekMorph(code) {
  const parts = code.split('-');
  const pos = parts[0];
  if (pos === 'V') {
    const out = ['verb'];
    // STEP prefixes 2nd-aorist/perfect/future with a digit (V-2API-3S): it is not a tense letter, drop it
    const tvm = (parts[1] || '').replace(/^\d/, '');
    if (GK_TENSE[tvm[0]]) out.push(GK_TENSE[tvm[0]]);
    if (GK_VOICE[tvm[1]]) out.push(GK_VOICE[tvm[1]]);
    const mood = tvm[2]; if (GK_MOOD[mood]) out.push(GK_MOOD[mood]);
    const tail = parts[2] || '';
    if (mood === 'P') { if (GK_CASE[tail[0]]) out.push(GK_CASE[tail[0]]); if (GK_NUM[tail[1]]) out.push(GK_NUM[tail[1]]); if (GK_GEN[tail[2]]) out.push(GK_GEN[tail[2]]); }
    else if (mood !== 'N') { if (ORD[tail[0]]) out.push(ORD[tail[0]]); if (GK_NUM[tail[1]]) out.push(GK_NUM[tail[1]]); }
    return out.join(' · ');
  }
  const base = GK_POS[code] || GK_POS[pos];
  let cng = parts[1] || '';
  const out = [];
  if (base) out.push(base);
  // pronouns lead with a person digit (P-1NS, P-2DP): say it, then read case/number/gender after it
  if (/^[1-3]/.test(cng) && /^[PSRCDKQIXF]$/.test(pos)) { out.push(ORD[cng[0]]); cng = cng.slice(1); }
  if (GK_CASE[cng[0]]) out.push(GK_CASE[cng[0]]);
  if (GK_NUM[cng[1]]) out.push(GK_NUM[cng[1]]);
  if (GK_GEN[cng[2]]) out.push(GK_GEN[cng[2]]);
  return out.length ? out.join(' · ') : (base || code);
}
const HEB_POS = { N: 'noun', V: 'verb', A: 'adjective', P: 'pronoun', R: 'preposition', C: 'conjunction', D: 'adverb', T: 'particle', S: 'suffix' };
const HEB_GEN = { m: 'masculine', f: 'feminine', c: 'common', b: 'both' };
const HEB_NUM = { s: 'singular', p: 'plural', d: 'dual' };
const HEB_STATE = { a: 'absolute', c: 'construct', d: 'determined' };
const HEB_STEM = { q: 'qal', N: 'niphal', p: 'piel', P: 'pual', h: 'hiphil', H: 'hophal', t: 'hithpael' };
const HEB_ASPECT = { p: 'perfect', q: 'perfect', i: 'imperfect', w: 'sequential', h: 'cohortative', j: 'jussive', v: 'imperative', r: 'participle', s: 'passive participle', a: 'infinitive absolute', c: 'infinitive construct' };
function hebrewMorphSeg(seg) {
  const pos = seg[0];
  const base = HEB_POS[pos];
  if (!base) return seg;
  const out = [base];
  if (pos === 'N') { if (HEB_GEN[seg[2]]) out.push(HEB_GEN[seg[2]]); if (HEB_NUM[seg[3]]) out.push(HEB_NUM[seg[3]]); if (HEB_STATE[seg[4]]) out.push(HEB_STATE[seg[4]]); }
  else if (pos === 'V') { if (HEB_STEM[seg[1]]) out.push(HEB_STEM[seg[1]]); if (HEB_ASPECT[seg[2]]) out.push(HEB_ASPECT[seg[2]]); if (ORD[seg[3]]) out.push(ORD[seg[3]]); if (HEB_GEN[seg[4]]) out.push(HEB_GEN[seg[4]]); if (HEB_NUM[seg[5]]) out.push(HEB_NUM[seg[5]]); }
  else if (pos === 'A') { if (HEB_GEN[seg[2]]) out.push(HEB_GEN[seg[2]]); if (HEB_NUM[seg[3]]) out.push(HEB_NUM[seg[3]]); }
  return out.join(' · ');
}
// Display form: the same decode with the technical Greek verb terms explained in brackets, so a reader who has never
// met "aorist" or "optative" can still read the line. Hebrew keeps morphText as is (its terms differ in meaning).
function morphPlain(code, lang) {
  const t = morphText(code, lang);
  if (lang === 'hebrew') return t;
  const GLOSS = { pluperfect: 'pluperfect (finished before another past event)', imperfect: 'imperfect (ongoing past)', perfect: 'perfect (finished, with a lasting result)', aorist: 'aorist (simple past)', optative: 'optative (a wish or possibility)', subjunctive: 'subjunctive (possible or intended)', middle: 'middle (done to or for oneself)' };
  return t.replace(/\b(pluperfect|imperfect|perfect|aorist|optative|subjunctive|middle(?! or))\b/g, m => GLOSS[m]);
}
function morphText(code, lang) {
  code = String(code || '').trim();
  if (!code) return '';
  if (lang === 'hebrew') return code.replace(/^[HA]/, '').split('/').map(s => hebrewMorphSeg(s)).filter(Boolean).join('  +  ');
  return greekMorph(code);
}
// Does an original word's English gloss answer to the English word the reader picked? Loose: an exact token or a
// shared stem ("loved" finds gloss "loved"/"love", "nations" finds "nation"). It only LINKS the pill to its word;
// it never gates showing the verse — a miss just shows the whole verse.
const _normW = s => String(s || '').toLowerCase().replace(/[^a-z']/g, '');
const _stemW = s => _normW(s).replace(/('s|ing|edly|ed|es|eth|est|en|ly|s)$/, '');
function glossMatchesPill(gloss, pill) {
  const p = _normW(pill), ps = _stemW(pill);
  if (!p) return false;
  return String(gloss || '').split(/\s+/).some(tok => { const t = _normW(tok); return t && (t === p || (ps.length >= 3 && _stemW(t) === ps)); });
}

// The original words of the selected passage, as the Define sheet's second page. When the reader has picked an
// English word pill, the matching original word(s) LEAD with full details (form, transliteration, English gloss,
// plain-English grammar) so the English and original sides line up; the rest of the verse follows. With no pill
// (dictionary not installed) or no match, the whole verse shows. Each word opens its full lexicon entry.
// `verses` = the passage's verses [{book,chap,v}]; `pill` = the picked English word (or null). Language from the
// first verse (OT book <= 39 -> Hebrew, else Greek). On a tagged Bible the exact word for a tapped superscript is
// still one tap away in WordStudySheet.
function OriginalWords({ verses, pill, onWord }) {
  const [, force] = useS(0);
  useE(() => (window.Bible.subscribe ? window.Bible.subscribe(() => force(x => x + 1)) : undefined), []);
  const B = window.Bible;
  const list = (verses || []).filter(Boolean);
  const lang = list.length && list[0].book <= 39 ? 'hebrew' : 'greek';
  const installed = B.hasOriginal ? B.hasOriginal(lang) : false;
  const all = list.flatMap(vv => (B.getOriginal ? B.getOriginal(vv.book, vv.chap, vv.v, lang) : []).map(w => ({ vv, w })));
  if (!all.length) {
    return installed
      ? <p style={{ fontFamily: 'var(--font-read)', fontSize: 16, color: 'var(--ink-2)', padding: '8px 0 16px' }}>No original text for this passage.</p>
      : <div data-testid="define-original" style={{ padding: '4px 0 12px' }}>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 16, color: 'var(--ink-2)', margin: '0 0 12px' }}>The {lang === 'hebrew' ? 'Hebrew' : 'Greek'} text is an optional download.</p>
          <OriginalOffer lang={lang} />
        </div>;
  }
  const matched = pill ? all.filter(x => glossMatchesPill(x.w.g, pill)) : [];
  const sidOf = w => { const m = /^([GH])0*(\d+)/i.exec(String(w.s || '')); return m ? m[1].toUpperCase() + m[2] : ''; };
  const head = (x, big) => {
    const w = x.w, mt = morphPlain(w.m, lang);
    return <React.Fragment>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ fontFamily: 'var(--font-read)', fontSize: big ? 30 : 24, fontWeight: 500 }}>{w.w}</span>
        <span style={{ fontFamily: 'var(--font-read)', fontSize: big ? 16 : 15, fontStyle: 'italic', color: 'var(--ink-2)' }}>{w.t}</span>
        {list.length > 1 ? <span style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 600, marginLeft: 'auto' }}>{'v' + x.vv.v}</span> : null}
      </div>
      {w.g ? <div style={{ fontFamily: 'var(--font-read)', fontSize: 16.5, color: 'var(--ink-2)', marginTop: 2 }}>{w.g}</div> : null}
      {mt ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontFamily: 'var(--font-ui)', marginTop: 3 }}>{mt}</div> : null}
    </React.Fragment>;
  };
  // Pill matched: the matched word(s) with the full lexicon definition LISTED INLINE beneath each — the original
  // side now mirrors the English side (pick a word, read its meaning) without opening a second sheet.
  if (matched.length) {
    return (
      <div data-testid="define-original">
        <div data-testid="define-original-head" style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 10 }}>{'"' + pill + '" in the original'}</div>
        {matched.map((x, i) => (
          <div key={i} data-testid="define-original-word" style={{ marginBottom: 18 }}>
            {head(x, true)}
            <div style={{ marginTop: 6 }}><LexDetail id={sidOf(x.w)} onWord={onWord} showLemma /></div>
          </div>
        ))}
        <OriginalLicencePill />
      </div>
    );
  }
  // No pill (dictionary not installed) or no match: the whole verse, each word tappable into its lexicon entry.
  return (
    <div data-testid="define-original">
      {pill ? <div data-testid="define-original-head" style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-2)', marginBottom: 9 }}>{'There is no one-word match for "' + pill + '" in the original. Here is the whole verse:'}</div> : null}
      {all.map((x, i) => { const sid = sidOf(x.w); return (
        <button key={i} data-testid="define-original-word" disabled={!sid} onClick={() => sid && onWord && onWord(sid, x.vv.v)} style={{
          display: 'block', width: '100%', textAlign: 'left', border: '1px solid var(--line)', background: 'var(--surface-2)',
          color: 'var(--ink)', borderRadius: 14, padding: '11px 14px', marginBottom: 8, cursor: sid ? 'pointer' : 'default' }}>
          {head(x, false)}
        </button>
      ); })}
      <OriginalLicencePill />
    </div>
  );
}

// ── word study (real lexicon via window.Bible.lex) ──
// The lexicon definition for a Strong's id: the short gloss, the full definition, the derivation (with tappable
// cross-references), the KJV usage and the occurrence count. Shared by WordStudySheet (its sheet body) and the
// Define sheet's original page (listed inline UNDER the word the English pill matched), so the two never drift.
// `onWord(id)` follows a derivation cross-reference. Returns null with no id.
function LexDetail({ id, onWord, showLemma }) {
  const e = id ? window.Bible.lex(id) : null;
  if (!e) return null;
  if (e.missing) return (
    <p style={{ fontFamily: 'var(--font-read)', fontSize: 17, lineHeight: 1.6, color: 'var(--ink-2)', margin: '18px 0 6px', textWrap: 'pretty' }}>
      No entry in the built-in lexicon for this number. A dictionary module from the Library would supply the full definition.
    </p>
  );
  return (
    <React.Fragment>
      {e.short ? (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--clay-soft)', color: 'var(--clay-ink)',
          padding: '6px 12px', borderRadius: 999, fontSize: 13, fontWeight: 700, margin: '16px 0 14px' }}>
          <Icon name="sparkle" size={15} stroke={2} /> {e.short}
        </div>
      ) : <div style={{ height: 16 }} />}
      {showLemma && e.lemma ? (
        <div data-testid="lex-lemma" style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, color: 'var(--ink-2)', margin: '-4px 0 10px' }}>
          Dictionary form: <span style={{ fontSize: 20, fontWeight: 500, color: 'var(--ink)' }}>{e.lemma}</span>{e.translit ? <span style={{ fontStyle: 'italic' }}>{'  ' + e.translit}</span> : null}
        </div>
      ) : null}
      <p style={{ fontFamily: 'var(--font-read)', fontSize: 18, lineHeight: 1.6, color: 'var(--ink)', margin: '0 0 16px', textWrap: 'pretty' }}>{e.def || e.gloss}</p>
      {e.deriv ? (
        <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 14, padding: '11px 14px', marginBottom: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 3 }}>Derivation</div>
          <div style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.5, color: 'var(--ink-2)' }}>
            {/* turn each Strong's cross-reference (G3956 / H1234) into a tappable link to that entry */}
            {e.deriv.split(/([GH]\d{1,5})/).map((part, i) => (
              /^[GH]\d{1,5}$/.test(part) && onWord && !window.Bible.lex(part).missing
                ? <span key={i} onClick={() => onWord(part, id)} style={{ color: 'var(--clay)', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline', textDecorationColor: 'color-mix(in oklab, var(--clay) 45%, transparent)', textUnderlineOffset: 2 }}>{part}</span>
                : part
            ))}
          </div>
        </div>
      ) : null}
      {e.kjv ? (
        <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 14, padding: '11px 14px', marginBottom: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 3 }}>KJV translates it</div>
          <div style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.5, color: 'var(--ink-2)' }}>{e.kjv}</div>
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 10 }}>
        {e.occ ? (
          <div style={{ flex: 1, background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 16, padding: '13px 15px' }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700, color: 'var(--clay)' }}>{e.occ}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-2)', fontWeight: 600 }}>occurrences in scripture</div>
          </div>
        ) : null}
        {/* a LABEL for which language this word is from — not a control (nothing happens on tap), so it is drawn flat */}
        <div data-testid="lex-root-label" style={{ flex: 1, background: 'transparent', border: '1px dashed var(--line)', color: 'var(--ink-2)', borderRadius: 16,
          fontWeight: 700, fontSize: 14, fontFamily: 'var(--font-ui)', display: 'flex',
          flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center', padding: '13px 15px', gap: 2 }}>
          <Icon name="study" size={18} color="var(--ink-3)" /> {e.lang === 'HEBREW' ? 'Hebrew' : 'Greek'} root
        </div>
      </div>
    </React.Fragment>
  );
}

function WordStudySheet({ id, open, onClose, docked, onWord, canBack, onBack, verse }) {
  const e = id ? window.Bible.lex(id) : null;
  const [, force] = useS(0);
  useE(() => (open && window.Bible.subscribe ? window.Bible.subscribe(() => force(x => x + 1)) : undefined), [open]);
  // `verse` = { book, chap, v }: where the tap happened. Without it (the app-level sheet) there is no original to show.
  const origLang = e && /^H/i.test(String(e.id)) ? 'hebrew' : 'greek';
  const origWords = open && e && verse && window.Bible.getOriginal ? window.Bible.getOriginal(verse.book, verse.chap, verse.v, origLang, e.id) : [];
  const origOffer = open && e && verse && !origWords.length && window.Bible.hasOriginal && !window.Bible.hasOriginal(origLang);
  return (
    <BottomSheet open={open} onClose={onClose} docked={docked}>
      {e ? <div style={{ paddingBottom: 6 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
            {canBack ? <IconBtn name="chevL" onClick={onBack} title="Back to the previous definition" /> : null}
            <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, color: 'var(--clay)', fontWeight: 700, letterSpacing: '.5px' }}>STRONG'S {e.id} · {e.lang}</div>
            {e.missing
              ? <div style={{ fontFamily: 'var(--font-read)', fontSize: 30, fontWeight: 500, lineHeight: 1.1, marginTop: 6 }}>{e.id}</div>
              : <React.Fragment>
                  <div style={{ fontFamily: 'var(--font-read)', fontSize: 38, fontWeight: 500, lineHeight: 1.1, marginTop: 4 }}>{e.lemma}</div>
                  <div style={{ fontSize: 16, color: 'var(--ink-2)', fontStyle: 'italic', fontFamily: 'var(--font-read)' }}>{e.translit} · <span style={{ fontStyle: 'normal', fontFamily: 'var(--font-ui)', fontSize: 13 }}>{e.pos}</span></div>
                </React.Fragment>}
            </div>
          </div>
          {/* docked (the desktop study panel): the panel has its own X that HIDES the panel, so this control must not look like one: it goes back to the commentary */}
          {docked ? <button type="button" aria-label="Back to commentary" title="Back to commentary" data-word-back-to-commentary="" onClick={onClose} style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 4, height: 40, padding: '0 12px 0 8px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', cursor: 'pointer', boxShadow: 'var(--shadow)', fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' }}><Icon name="chevL" size={18} />Commentary</button>
            : <IconBtn name="x" onClick={onClose} />}
        </div>
        {origWords.length ? (
          <div data-testid="original-words" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 14, padding: '11px 14px', marginTop: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 3 }}>In this verse</div>
            {origWords.map((w, i) => (
              <div key={i} data-testid="original-word" style={{ marginTop: i ? 8 : 0 }}>
                <span style={{ fontFamily: 'var(--font-read)', fontSize: 24, fontWeight: 500 }}>{w.w}</span>
                <span style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, fontStyle: 'italic', color: 'var(--ink-2)' }}>{w.t ? '  ' + w.t : ''}</span>
                {w.m ? <div style={{ fontSize: 12.5, color: 'var(--ink-3)', fontFamily: 'var(--font-ui)' }}>{morphPlain(w.m, origLang)}</div> : null}
              </div>
            ))}
            <OriginalLicencePill />
          </div>
        ) : origOffer ? <div style={{ marginTop: 14 }}><OriginalOffer lang={origLang} /></div> : null}
        <LexDetail id={e.id} onWord={onWord} />
      </div> : null}
    </BottomSheet>
  );
}

// ── define (the one word-study sheet; English meanings + the original-language words of the passage) ──
// Works on ANY English text, tagged or not — it is the path for BSB, which has no Strong's numbers. Two pages
// sit under the word pills and swipe left/right: ENGLISH (the WordNet/Webster meaning of the picked word) is the
// default, and the ORIGINAL page (STEPBible Greek/Hebrew for the selected verses) is a swipe to the right. The
// per-word Strong's path still lives in WordStudySheet (tapping a tagged superscript opens the exact word);
// this sheet is the home for the plain-English meaning and the verse-level original.
const POS_NAME = { n: 'noun', v: 'verb', adj: 'adjective', adv: 'adverb' };
function DefineSheet({ label, text, verses, open, onClose, onWord }) {
  const [, force] = useS(0);
  const [pick, setPick] = useS(0);
  const [page, setPage] = useS(0);             // 0 = English meaning, 1 = original language; the pager scrolls between them
  const [licOpen, setLicOpen] = useS(false);   // the WordNet licence is a pill; tapping it shows the full text (the attribution stays reachable)
  const scroller = useR(null);
  useE(() => (window.Bible.subscribe ? window.Bible.subscribe(() => force(x => x + 1)) : undefined), []);
  useE(() => { if (open) { setPick(0); setPage(0); try { if (scroller.current) scroller.current.scrollLeft = 0; } catch (e) {} } }, [open, text]);
  const B = window.Bible;
  // Opening the sheet again after a failed download is a deliberate retry (a retry on every render would loop).
  useE(() => { if (open && B.worddefsState && B.worddefsState() === 'failed') B.retryWorddefs(); }, [open]);
  const words = open && B.defineText ? B.defineText(text).slice(0, 80) : [];
  const state = B.worddefsState ? B.worddefsState() : 'ready';
  const cur = words.length ? words[Math.min(pick, words.length - 1)] : null;
  const licence = (cur && cur.license) || (B.worddefsLicense && B.worddefsLicense()) || '';   // the licence of the dictionary that ANSWERED, not just the first one loaded
  const sourceLabel = (cur && cur.label) || 'WordNet';
  const note = { fontFamily: 'var(--font-read)', fontSize: 16, color: 'var(--ink-2)', padding: '8px 0 16px', lineHeight: 1.5 };
  const vlist = (verses || []).filter(Boolean);
  const origLabel = vlist.length && vlist[0].book <= 39 ? 'Hebrew' : 'Greek';       // the page-two tab reads the passage's testament
  const goPage = (i) => { setPage(i); try { const el = scroller.current; if (el && el.scrollTo) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' }); else if (el) el.scrollLeft = i * el.clientWidth; } catch (e) {} };
  const onScroll = () => { try { const el = scroller.current; if (el && el.clientWidth) setPage(Math.round(el.scrollLeft / el.clientWidth)); } catch (e) {} };
  const englishBody = (
    <React.Fragment>
      {words.length ? (
        <div data-testid="define-senses">
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
            {cur.word}{cur.head !== cur.word ? <span style={{ color: 'var(--ink-3)', fontWeight: 600 }}>{' → ' + cur.head}</span> : null}
          </div>
          {cur.senses.map((s, i) => (
            <p key={i} style={{ fontFamily: 'var(--font-read)', fontSize: 16.5, lineHeight: 1.5, color: 'var(--ink)', margin: '0 0 9px' }}>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: 11.5, fontWeight: 700, color: 'var(--clay)', textTransform: 'uppercase', letterSpacing: '.4px' }}>{(POS_NAME[s.pos] || s.pos) + ' · '}</span>{s.gloss}
            </p>
          ))}
        </div>
      ) : state === 'failed' ? (
        <div style={note}>
          <p style={{ margin: '0 0 12px' }}>Couldn't download the dictionary. It needs a connection the first time; after that it works offline.</p>
          <button onClick={() => B.retryWorddefs && B.retryWorddefs()} style={{ border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', padding: '10px 18px', borderRadius: 13, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Try again</button>
        </div>
      ) : state !== 'ready' ? (
        <p style={note}>Downloading dictionary…</p>
      ) : (
        <p style={note}>No common words to define in this passage.</p>
      )}
      {licence ? (
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
          <button data-testid="define-licence-pill" data-source={sourceLabel} onClick={() => setLicOpen(o => !o)} aria-expanded={licOpen} title={licence} style={{ border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-3)', borderRadius: 999, padding: '2px 9px', fontSize: 10.5, fontWeight: 600, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>{sourceLabel + ' licence'}</button>
          {licOpen ? <div data-testid="define-licence-text" style={{ fontFamily: 'var(--font-ui)', fontSize: 10.5, lineHeight: 1.45, color: 'var(--ink-3)', marginTop: 8 }}>{licence}</div> : null}
        </div>
      ) : null}
    </React.Fragment>
  );
  const seg = (on) => ({ flex: 1, border: '1px solid ' + (on ? 'var(--clay)' : 'var(--line)'), background: on ? 'var(--clay)' : 'var(--surface-2)',
    color: on ? 'var(--on-clay)' : 'var(--ink-2)', borderRadius: 999, padding: '6px 12px', fontSize: 12.5, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer' });
  return (
    <BottomSheet open={open} onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <div><div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>Define a word</div>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>{label}</div></div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      {words.length ? (
        <div data-testid="define-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 7, maxHeight: 128, overflowY: 'auto', marginBottom: 14 }}>
          {words.map((w, i) => {
            const on = cur === w;
            return <button key={w.word} onClick={() => setPick(i)} aria-pressed={on} style={{
              border: '1px solid ' + (on ? 'var(--clay)' : 'var(--line)'), background: on ? 'var(--clay)' : 'var(--surface-2)',
              color: on ? 'var(--on-clay)' : 'var(--ink)', borderRadius: 999, padding: '7px 13px', fontSize: 14, fontWeight: 600,
              fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>{w.word}</button>;
          })}
        </div>
      ) : null}
      {vlist.length ? (
        <React.Fragment>
          <div data-testid="define-pager-tabs" style={{ display: 'flex', gap: 7, marginBottom: 12 }}>
            <button onClick={() => goPage(0)} aria-selected={page === 0} style={seg(page === 0)}>In English</button>
            <button onClick={() => goPage(1)} aria-selected={page === 1} style={seg(page === 1)}>{'In the original (' + origLabel + ')'}</button>
          </div>
          <div ref={scroller} onScroll={onScroll} data-testid="define-pager" style={{ display: 'flex', overflowX: 'auto', scrollSnapType: 'x mandatory', scrollbarWidth: 'none', margin: '0 -2px' }}>
            <div data-testid="define-page-english" style={{ flex: '0 0 100%', scrollSnapAlign: 'start', padding: '0 2px', boxSizing: 'border-box' }}>{englishBody}</div>
            <div data-testid="define-page-original" style={{ flex: '0 0 100%', scrollSnapAlign: 'start', padding: '0 2px', boxSizing: 'border-box' }}>
              <OriginalWords verses={vlist} pill={cur ? cur.word : null} onWord={onWord} />
            </div>
          </div>
        </React.Fragment>
      ) : englishBody}
    </BottomSheet>
  );
}

// ── cross refs (built-in study notes; shown for John 1 where seeded) ──
function CrossRefSheet({ loc, v, label, open, onClose, ctx }) {
  const seeded = loc && loc.book === 43 && loc.chap === 1;
  const refs = (seeded && v != null && window.TrinityData.CROSSREFS[v]) || [];
  return (
    <BottomSheet open={open} onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div><div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>Cross references</div>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>{label}</div></div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      {refs.length ? refs.map((r, i) => (
        <div key={i} onClick={() => {
          const t = window.Bible.parseRef(r.ref);
          if (t) { onClose(); ctx.gotoRef(t.book, t.chap, t.verse); }
        }} style={{
          padding: '14px 0', borderTop: i ? '1px solid var(--line)' : 'none', cursor: 'pointer',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontWeight: 700, color: 'var(--clay)', fontSize: 14 }}>{r.ref}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
              <button onClick={(e) => { e.stopPropagation(); ctx.openShareSheet({ ref: r.ref, text: r.text, version: 'KJV' }); }} aria-label={'Share ' + r.ref} style={{ width: 36, height: 36, margin: '-6px 0', border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}><Icon name="share" size={15} /></button>
              <Icon name="chevR" size={16} color="var(--ink-3)" />
            </div>
          </div>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 16, lineHeight: 1.5, color: 'var(--ink)', margin: '5px 0 0' }}>{r.text}</p>
        </div>
      )) : <p style={{ color: 'var(--ink-2)', fontFamily: 'var(--font-read)', fontSize: 16, padding: '8px 0 16px' }}>No cross references for this verse yet.</p>}
    </BottomSheet>
  );
}

// ── commentary (built-in study notes; seeded for John 1) ──
function CommentarySheet({ loc, label, open, onClose }) {
  const C = window.TrinityData.COMMENTARY;
  const seeded = false;   // no seeded sample commentary — a real .cmt.mybible module would populate this
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="82%">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <div><div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>{C.source}</div>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>{label} · Commentary</div></div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      {seeded ? C.blocks.map((b, i) => (
        <div key={i} style={{ marginBottom: 18 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 9, marginBottom: 5 }}>
            <span style={{ fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12, color: 'var(--on-clay)', background: 'var(--clay)', padding: '3px 9px', borderRadius: 8 }}>v{b.v}</span>
            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16 }}>{b.title}</span>
          </div>
          <p style={{ fontFamily: 'var(--font-read)', fontSize: 16.5, lineHeight: 1.62, color: 'var(--ink)', margin: 0, textWrap: 'pretty' }}>{b.text}</p>
        </div>
      )) : <p style={{ color: 'var(--ink-2)', fontFamily: 'var(--font-read)', fontSize: 16, padding: '8px 0 16px' }}>No commentary module is loaded for this passage. A MySword commentary (<span style={{ fontFamily: 'var(--font-ui)', fontSize: 13 }}>.cmt.mybible</span>) would appear here.</p>}
    </BottomSheet>
  );
}

// ── note editor ──
function NoteEditor({ label, open, onClose, value, onSave }) {
  const [text, setText] = useS(value || '');
  useE(() => { setText(value || ''); }, [value, open]);
  return (
    <BottomSheet open={open} onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <div><div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>Note on</div>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>{label}</div></div>
        <button onClick={() => onSave(text)} style={{ border: 'none', background: 'var(--clay)', color: 'var(--on-clay)',
          padding: '10px 18px', borderRadius: 13, fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Save</button>
      </div>
      <textarea autoFocus value={text} onChange={e => setText(e.target.value)} placeholder="What is God showing you here?" style={{
        width: '100%', minHeight: 150, border: '1px solid var(--line)', borderRadius: 16, background: 'var(--surface-2)',
        padding: 15, fontFamily: 'var(--font-read)', fontSize: 17, lineHeight: 1.5, color: 'var(--ink)', resize: 'none', outline: 'none',
      }} />
    </BottomSheet>
  );
}

// ── version / translation sheet (loaded modules + add another) ──
// ── translations manager: switch · remove · add (Read owns "what loads") ──
function AbbrTile({ abbr, on }) {
  return (
    <div style={{ width: 46, height: 46, borderRadius: 12, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: `color-mix(in oklab, var(--clay) ${on ? 22 : 12}%, var(--surface))`, color: 'var(--clay)' }}>
      <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: (abbr || '').length > 3 ? 12 : 13.5, letterSpacing: '-.3px' }}>{abbr}</span>
    </div>
  );
}
// Licensed (online) translations — the church's own API key; see engine.js "LICENSED". These two are pure so a test can run them.
// The member is never told WHY a licensed chapter failed (a bad or expired key reads the same as an outage): offline is the one
// reason they can act on.
function licensedMessage(state) {
  if (state === 'loading') return 'Loading…';
  if (state === 'offline') return 'This translation requires an internet connection';
  if (state === 'unavailable') return 'This translation is temporarily unavailable';
  return '';
}
function splitLicensed(versions) {
  const all = versions || [];
  return { local: all.filter(v => v.kind !== 'licensed'), licensed: all.filter(v => v.kind === 'licensed') };
}
function LicensedNotice({ state, version, onRetry }) {
  const msg = licensedMessage(state);
  return (
    <div data-licensed-state={state} role={state === 'loading' ? 'status' : 'alert'} style={{ textAlign: 'center', padding: state === 'loading' ? '28px 20px' : '40px 20px', color: 'var(--ink-2)' }}>
      <div style={{ fontSize: state === 'loading' ? 13.5 : 15, lineHeight: 1.55, marginBottom: state === 'loading' ? 0 : 18, opacity: state === 'loading' ? .7 : 1 }}>{state === 'loading' ? 'Loading ' + version + '…' : msg}</div>
      {state !== 'loading' && onRetry ? <button onClick={onRetry} style={{ padding: '10px 20px', borderRadius: 10, background: 'var(--clay)', color: 'var(--on-clay)', border: 'none', fontWeight: 700, fontSize: 14, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>Try again</button> : null}
    </div>
  );
}
function VersionSheet({ open, onClose, version, onPick, onAdd, ctx }) {
  const [, force] = React.useState(0);
  const [cat, setCat] = React.useState(null);
  React.useEffect(() => window.Bible.subscribe(() => force(x => x + 1)), []);
  React.useEffect(() => { if (open && !cat) window.Bible.getCatalog().then(setCat); }, [open, cat]);

  const allVersions = window.Bible.versions();   // [{abbr,name,kind}] — what's loaded now
  const { local: installed, licensed: licensedVers } = splitLicensed(allVersions);
  const owned = new Set(allVersions.map(v => v.abbr));
  const bibles = cat ? (((cat.categories || []).find(c => c.id === 'bibles') || {}).items || []) : [];
  const available = bibles.filter(b => !owned.has(b.abbr) && !(window.Bible.isInstalled(b.url) && window.Bible.isLoaded(b.url)));

  // AWAIT IT, AND BELIEVE THE ANSWER. This toasted "Removed BSB" the instant it was tapped, over a call it
  // never waited for — the same defect the Library's Installed tier had (small-fixes-round4 V2). A removal
  // can genuinely fail: the bytes may refuse to delete, or the module may still be downloading, and in both
  // cases it is still on the phone and still in the list. ctx.removeTranslation returns removeModule's
  // promise (app.jsx), so the honest answer is one await away.
  const remove = async (e, abbr) => {
    e.stopPropagation();
    let ok = false;
    try { ok = await ctx.removeTranslation(abbr); } catch (err) { ok = false; }
    ctx.toast(ok ? 'Removed ' + abbr : "Couldn't remove " + abbr);
  };
  const add = (item) => {
    ctx.toast('Adding ' + item.abbr + '…');
    window.Bible.installModule(item).then((res) => {
      const abbr = (res && res.abbr) || item.abbr;
      const jumped = !!(res && res.kind === 'bible');
      if (jumped) ctx.setVersion(abbr);   // jump the reader straight to the new translation (a story collection is not switched in here)
      ctx.toast(abbr + (jumped ? ' — now reading' : ' — added'));
    }).catch(() => ctx.toast("Couldn't add " + item.abbr));
  };

  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="84%">
      <div style={{ marginBottom: 4 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 21, fontWeight: 700 }}>Translations</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>What loads when you read · tap to switch</div>
      </div>

      <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.4px', color: 'var(--ink-3)', textTransform: 'uppercase', margin: '18px 0 9px' }}>In your reader</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {installed.map(m => {
          const on = m.abbr === version;
          return (
            <div key={m.abbr} onClick={() => onPick(m.abbr)} style={{
              display: 'flex', alignItems: 'center', gap: 12, padding: 11, borderRadius: 15, cursor: 'pointer',
              background: on ? 'color-mix(in oklab, var(--clay) 9%, var(--surface))' : 'var(--surface)',
              border: on ? '1.5px solid color-mix(in oklab, var(--clay) 40%, var(--line))' : '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
              <AbbrTile abbr={m.abbr} on={on} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>{m.name}</div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.abbr}{m.kind === 'story' ? ' · Story' : (m.kind && m.kind !== 'bible' ? ' · ' + m.kind : '')}</div>
              </div>
              {on ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0, fontSize: 11, fontWeight: 800, letterSpacing: '.3px', color: 'var(--on-clay)', background: 'var(--clay)', padding: '5px 11px', borderRadius: 999 }}>
                  <Icon name="check" size={13} stroke={2.6} color="#fff" /> READING</span>
              ) : (
                <button onClick={(e) => remove(e, m.abbr)} aria-label={'Remove ' + m.name} style={{
                  flexShrink: 0, width: 36, height: 36, borderRadius: 11, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-3)', cursor: 'pointer' }}>
                  <Icon name="trash" size={17} color="var(--ink-3)" /></button>
              )}
            </div>
          );
        })}
      </div>

      {licensedVers.length ? (
        <React.Fragment>
          <div data-licensed-section="" style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.4px', color: 'var(--ink-3)', textTransform: 'uppercase', margin: '22px 0 9px' }}>Licensed translations</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {licensedVers.map(m => {
              const on = m.abbr === version;
              return (
                <div key={m.abbr} data-licensed-row={m.abbr} onClick={() => onPick(m.abbr)} style={{
                  display: 'flex', alignItems: 'center', gap: 12, padding: 11, borderRadius: 15, cursor: 'pointer',
                  background: on ? 'color-mix(in oklab, var(--clay) 9%, var(--surface))' : 'var(--surface)',
                  border: on ? '1.5px solid color-mix(in oklab, var(--clay) 40%, var(--line))' : '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
                  <AbbrTile abbr={m.abbr} on={on} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>{m.name}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>{m.abbr} · Online</div>
                  </div>
                  {on ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0, fontSize: 11, fontWeight: 800, letterSpacing: '.3px', color: 'var(--on-clay)', background: 'var(--clay)', padding: '5px 11px', borderRadius: 999 }}>
                    <Icon name="check" size={13} stroke={2.6} color="#fff" /> READING</span> : null}
                </div>
              );
            })}
          </div>
        </React.Fragment>
      ) : null}

      {available.length ? (
        <React.Fragment>
          <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.4px', color: 'var(--ink-3)', textTransform: 'uppercase', margin: '22px 0 9px' }}>Add a translation</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {available.map(item => {
              const busy = window.Bible.isInstalling(item.url);
              return (
                <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 11, borderRadius: 15, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
                  <AbbrTile abbr={item.abbr} on={false} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15 }}>{item.name}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{[item.lang, item.size].filter(Boolean).join(' · ')}</div>
                  </div>
                  <button onClick={() => add(item)} disabled={busy} style={{
                    flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 13px', borderRadius: 11,
                    border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 13, fontFamily: 'var(--font-ui)', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
                    {busy ? 'Adding…' : <React.Fragment><Icon name="plus" size={15} stroke={2.4} color="#fff" /> Add</React.Fragment>}</button>
                </div>
              );
            })}
          </div>
        </React.Fragment>
      ) : null}

      <button onClick={() => { onClose(); ctx.openStore('language'); }} style={{
        width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9, marginTop: 16,
        padding: '13px 14px', borderRadius: 14, border: 'none', background: 'var(--clay)',
        cursor: 'pointer', color: '#fff', fontWeight: 700, fontSize: 14.5, fontFamily: 'var(--font-ui)' }}>
        <Icon name="globe" size={18} color="#fff" /> Browse all translations (1,000+)
      </button>
      <button onClick={onAdd} style={{
        width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9, marginTop: 10,
        padding: '13px 14px', borderRadius: 14, border: '1px dashed var(--line)', background: 'var(--surface-2)',
        cursor: 'pointer', color: 'var(--clay)', fontWeight: 700, fontSize: 14, fontFamily: 'var(--font-ui)' }}>
        <Icon name="plus" size={18} /> Install a Bible from a file
      </button>
    </BottomSheet>
  );
}

// ── reader settings (size, serif, Strong's, theme) ──
function SettingsSheet({ open, onClose, scale, setScale, serif, setSerif, showStrongs, setShowStrongs, ctx }) {
  const aOpts = window.AUDIO_BIBLE_OPTIONS || { translations: [], readers: [] };
  const [voice, setVoice] = React.useState(() => { const c = window.getAudioChoice ? window.getAudioChoice() : { translation: 'BSB', reader: 'david' }; return c.translation + '/' + c.reader; });
  // re-read the saved choice each time the sheet opens: an audio Bible removed in Library since then falls back to Berean Standard
  React.useEffect(() => { if (open && window.getAudioChoice) { const c = window.getAudioChoice(); setVoice(c.translation + '/' + c.reader); } }, [open]);
  const [vt, vr] = voice.split('/');
  // the audio Bibles to choose from: Berean Standard, World English, and the member's own (screens-audio.jsx)
  const aChoices = window.audioBibleChoices ? window.audioBibleChoices() : aOpts.translations.map(t => ({ id: t.id, name: t.name }));
  const pickAudio = (t, r) => {
    const v = t + '/' + r; lsSet('trinityone.audioVoice', v); setVoice(v);
    // if a chapter is loaded, reload it in the newly-chosen voice/translation so the change is audible now
    const cur = window.TrinityAudio && window.TrinityAudio.current;
    const m = cur && /^bible:(\d+):(\d+)$/.exec(cur.id || '');
    if (m && window.playBibleChapter) window.playBibleChapter(+m[1], +m[2]);
  };
  const aBtn = (on) => ({ flex: 1, padding: '11px', borderRadius: 13, cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5, border: on ? '2px solid var(--clay)' : '1px solid var(--line)', background: on ? 'var(--clay-soft)' : 'var(--surface-2)', color: on ? 'var(--clay-ink)' : 'var(--ink-2)' });
  return (
    <BottomSheet open={open} onClose={onClose}>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, marginBottom: 16 }}>Reading</div>
      <div style={{ marginBottom: 18 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 9 }}>Text size</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontFamily: 'var(--font-read)', fontSize: 15 }}>A</span>
          <input type="range" min="0.85" max="1.45" step="0.05" value={scale} onChange={e => setScale(parseFloat(e.target.value))}
            style={{ flex: 1, accentColor: 'var(--clay)' }} />
          <span style={{ fontFamily: 'var(--font-read)', fontSize: 26 }}>A</span>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
        {[['Serif', true], ['Sans', false]].map(([lbl, val]) => (
          <button key={lbl} onClick={() => setSerif(val)} style={{
            flex: 1, padding: '13px', borderRadius: 14, cursor: 'pointer',
            border: serif === val ? '2px solid var(--clay)' : '1px solid var(--line)',
            background: serif === val ? 'var(--clay-soft)' : 'var(--surface-2)',
            color: serif === val ? 'var(--clay-ink)' : 'var(--ink-2)', fontWeight: 700, fontSize: 15,
            fontFamily: val ? 'var(--font-read)' : 'var(--font-ui)',
          }}>{lbl}</button>
        ))}
      </div>
      <button onClick={() => setShowStrongs(!showStrongs)} style={{
        width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '14px 16px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface-2)',
        cursor: 'pointer', color: 'var(--ink)', marginBottom: 18,
      }}>
        <span style={{ fontWeight: 600, fontSize: 15 }}>Show Strong's numbers</span>
        <div style={{ width: 46, height: 28, borderRadius: 999, background: showStrongs ? 'var(--clay)' : 'var(--line)', position: 'relative', transition: 'background .2s' }}>
          <div style={{ position: 'absolute', top: 3, left: showStrongs ? 21 : 3, width: 22, height: 22, borderRadius: 999, background: '#fff', transition: 'left .2s', boxShadow: '0 1px 3px rgba(0,0,0,.2)' }} />
        </div>
      </button>

      {aOpts.readers.length ? (
        <div style={{ marginBottom: 18 }}>
          {/* A LIST, one full-width row per audio Bible (built-ins + the member's own READY sets), so five or more fit a
              360 px phone: the old single row of buttons could hold two. Each row carries its own caption. */}
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 9 }}>Audio Bible</div>
          <div role="radiogroup" aria-label="Audio Bible" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 13 }}>
            {aChoices.map(c => (
              <button key={c.id} role="radio" aria-checked={vt === c.id} onClick={() => pickAudio(c.id, vr)}
                style={{ ...aBtn(vt === c.id), width: '100%', boxSizing: 'border-box', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 3, padding: '11px 14px' }}>
                <span style={{ overflowWrap: 'anywhere' }}>{c.name}</span>
                <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--ink-3)', lineHeight: 1.45 }}>{c.caption || ''}</span>
              </button>
            ))}
          </div>
          {vt === 'BSB' ? (
            <React.Fragment>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 9 }}>Voice</div>
              <div style={{ display: 'flex', gap: 8 }}>
                {aOpts.readers.map(r => <button key={r.id} onClick={() => pickAudio(vt, r.id)} style={{ ...aBtn(vr === r.id), padding: '10px' }}>{r.name}</button>)}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 9, lineHeight: 1.45 }}>Applies the next time you tap Listen.</div>
            </React.Fragment>
          ) : null}
        </div>
      ) : null}

      <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, margin: '4px 0 14px' }}>Theme</div>
      <button onClick={ctx.toggleDark} style={{
        width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '14px 16px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface-2)',
        cursor: 'pointer', color: 'var(--ink)', marginBottom: 14,
      }}>
        <span style={{ fontWeight: 600, fontSize: 15, display: 'flex', alignItems: 'center', gap: 9 }}><Icon name={ctx.dark ? 'moon' : 'sun'} size={18} /> Dark mode</span>
        <div style={{ width: 46, height: 28, borderRadius: 999, background: ctx.dark ? 'var(--clay)' : 'var(--line)', position: 'relative', transition: 'background .2s' }}>
          <div style={{ position: 'absolute', top: 3, left: ctx.dark ? 21 : 3, width: 22, height: 22, borderRadius: 999, background: '#fff', transition: 'left .2s', boxShadow: '0 1px 3px rgba(0,0,0,.2)' }} />
        </div>
      </button>
      <div style={{ display: 'flex', gap: 12, paddingBottom: 4 }}>
        {[['clay', '#C25A38'], ['indigo', '#5360D6'], ['teal', '#1F9488'], ['berry', '#C24B7A']].map(([id, col]) => (
          <button key={id} onClick={() => ctx.setAccent(id)} style={{
            width: 46, height: 46, borderRadius: 999, background: col, cursor: 'pointer',
            border: ctx.accent === id ? '3px solid var(--ink)' : '2px solid var(--line)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>{ctx.accent === id ? <Icon name="check" size={18} stroke={2.6} color="#fff" /> : null}</button>
        ))}
      </div>

      {/* When the community is PIN-locked, the main settings (opened from the Community tab) are unreachable —
         so this is the always-visible UNLOCK. When unlocked, the control lives in Settings → Community privacy. */}
      {ctx.commLocked ? (
        <React.Fragment>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700, margin: '22px 0 14px' }}>Church community</div>
          <button onClick={() => ctx.openCommunitySecurity && ctx.openCommunitySecurity()} style={{
            width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '14px 16px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface-2)',
            cursor: 'pointer', color: 'var(--ink)', marginBottom: 6,
          }}>
            <span style={{ fontWeight: 600, fontSize: 15, display: 'flex', alignItems: 'center', gap: 9 }}><Icon name="lock" size={18} /> Unlock community</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--clay)' }}>Locked</span>
          </button>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.45, marginBottom: 4 }}>Enter your PIN to open the church community. Your Bible and study stay open either way.</div>
        </React.Fragment>
      ) : null}
    </BottomSheet>
  );
}

// ── book + chapter picker (live across the loaded module) ──
function BookPicker({ open, onClose, onPick, version }) {
  const B = window.Bible.bookMeta(version);
  const [book, setBook] = useS(null);   // selected book (showing chapters)
  const [chap, setChap] = useS(null);   // selected chapter (showing verses)
  useE(() => { if (!open) { setBook(null); setChap(null); } }, [open]);
  const groups = [['ot', 'OLD TESTAMENT'], ['nt', 'NEW TESTAMENT'], ['ap', 'APOCRYPHA'], ['story', 'STORIES']].filter(([g]) => B.some(b => b.group === g));
  const back = () => { if (chap) setChap(null); else if (book) setBook(null); else onClose(); };
  const title = chap ? `${book.name} ${chap}` : book ? book.name : 'Books';
  const cellBtn = { aspectRatio: '1', borderRadius: 13, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontWeight: 700, fontSize: 15, color: 'var(--ink)', fontFamily: 'var(--font-display)' };
  // verse count for the chosen book+chapter (from the active version)
  const verseCount = (book && chap) ? ((window.Bible.getVerses(book.num, chap, version) || []).length || 1) : 0;
  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 16px 12px' }}>
          <IconBtn name={book || chap ? 'chevL' : 'x'} onClick={back} />
          <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700 }}>{title}</h1>
          {chap ? <div style={{ marginLeft: 'auto' }}><button onClick={() => onPick(book.num, chap, 1)} style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 12, padding: '8px 13px', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13, color: 'var(--clay)' }}>Whole chapter</button></div> : null}
        </div>
      </div>
      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '0 16px 24px' }}>
        {!book ? groups.map(([g, title]) => (
          <div key={g} style={{ marginBottom: 18 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '4px 0 10px' }}>{title}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {B.filter(b => b.group === g).map(b => (
                <button key={b.num} onClick={() => { setBook(b); if (b.ch === 1) setChap(1); }} style={{
                  padding: '12px 16px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)',
                  cursor: 'pointer', fontWeight: 600, fontSize: 15, color: 'var(--ink)', fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)',
                }}>{b.name}</button>
              ))}
            </div>
          </div>
        )) : !chap ? (
          <React.Fragment>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '4px 0 10px' }}>CHAPTER</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 9 }}>
              {Array.from({ length: book.ch }, (_, i) => i + 1).map(c => (
                book.chapterLabels
                  ? <button key={c} onClick={() => setChap(c)} style={{ ...cellBtn, gridColumn: '1 / -1', aspectRatio: 'auto', padding: '12px 14px', textAlign: 'left', fontSize: 14.5 }}>{book.chapterLabels[c - 1] || c}</button>
                  : <button key={c} onClick={() => setChap(c)} style={cellBtn}>{c}</button>
              ))}
            </div>
          </React.Fragment>
        ) : (
          <React.Fragment>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-3)', letterSpacing: '.6px', margin: '4px 0 10px' }}>VERSE</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 9 }}>
              {Array.from({ length: verseCount }, (_, i) => i + 1).map(v => (
                <button key={v} onClick={() => onPick(book.num, chap, v)} style={cellBtn}>{v}</button>
              ))}
            </div>
          </React.Fragment>
        )}
      </div>
    </Overlay>
  );
}

// ── compact chapter + verse dropdown, anchored under the header's chapter pill ──
// Lets you swap chapter/verse within the current book without opening the full book picker.
function ChapterVerseMenu({ open, onClose, anchor, loc, version, onPick }) {
  const Bible = window.Bible;
  const [pick, setPick] = useS(loc.chap);   // chapter whose verses are listed below
  useE(() => { if (open) setPick(loc.chap); }, [open, loc.chap]);
  // ANDROID BACK CLOSES IT, like every <BottomSheet>/<Overlay> (app/ui.jsx useBackLayer). Hand-rolled, this popover
  // was on no back-stack, so Back fell through to "any other tab -> Today" and threw the reader out of the Bible
  // with the popover still meant to be open. Device round 2026-10-01, twice. Before the early return: it is a hook.
  useBackLayer(open && !!anchor, onClose);
  if (!open || !anchor) return null;
  const nCh = Bible.maxChapter(loc.book, version) || 1;
  const nV = ((Bible.getVerses(loc.book, pick, version) || []).length) || 1;
  // A story collection numbers its stories as chapters — list the story TITLES here instead of a
  // 1..N number grid (the same labels the full Books overlay shows). storyTitle() is "" for a real
  // Bible, so this is null for every real translation and the render below is unchanged for them.
  const storyLabels = (typeof Bible.storyTitle === 'function' && Bible.storyTitle(version, 1))
    ? Array.from({ length: nCh }, (_, i) => Bible.storyTitle(version, i + 1) || ('Story ' + (i + 1)))
    : null;
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 360;
  const left = Math.max(8, Math.min(anchor.left, vw - 296));
  const cell = (active) => ({ aspectRatio: '1', borderRadius: 10, border: '1px solid var(--line)', background: active ? 'var(--clay)' : 'var(--surface-2)', color: active ? '#fff' : 'var(--ink)', cursor: 'pointer', fontWeight: 700, fontSize: 13.5, fontFamily: 'var(--font-display)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 });
  const hd = { fontSize: 11, fontWeight: 700, letterSpacing: '.5px', color: 'var(--ink-3)' };
  return (
    <React.Fragment>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
      <div className="no-scrollbar" style={{ position: 'fixed', top: anchor.bottom + 6, left, width: 288, maxHeight: '62vh', overflowY: 'auto', zIndex: 41,
        background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 16, boxShadow: 'var(--shadow-lg)', padding: 13, animation: 'trinityRise .16s ease both' }}>
        {storyLabels ? (
          <React.Fragment>
            <div style={{ ...hd, margin: '2px 0 8px' }}>STORY</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 6 }}>
              {storyLabels.map((t, i) => (
                <button key={i + 1} onClick={() => { setPick(i + 1); onPick(i + 1); onClose(); }}
                  style={{ ...cell(i + 1 === pick), aspectRatio: 'auto', padding: '11px 13px', textAlign: 'left', justifyContent: 'flex-start', fontSize: 13.5, fontWeight: 600, fontFamily: 'var(--font-ui)', lineHeight: 1.3 }}>{t}</button>
              ))}
            </div>
          </React.Fragment>
        ) : (
          <React.Fragment>
            <div style={{ ...hd, margin: '2px 0 8px' }}>CHAPTER</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', gap: 6 }}>
              {Array.from({ length: nCh }, (_, i) => i + 1).map(c => (
                <button key={c} onClick={() => { setPick(c); onPick(c); }} style={cell(c === pick)}>{c}</button>
              ))}
            </div>
            <div style={{ ...hd, margin: '15px 0 8px' }}>VERSE</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', gap: 6 }}>
              {Array.from({ length: nV }, (_, i) => i + 1).map(v => (
                <button key={v} onClick={() => { onPick(pick, v); onClose(); }} style={cell(false)}>{v}</button>
              ))}
            </div>
          </React.Fragment>
        )}
      </div>
    </React.Fragment>
  );
}

// ── main read screen ──
// ── commentary slide-out: a tab pinned to the right edge of the reader that swipes/taps in ──
function CommentaryEdge({ open, onToggle }) {
  if (open) return null;
  return (
    <button data-tour="study" onClick={onToggle} aria-label="Open study panel" style={{
      position: 'absolute', right: 0, top: '40%', zIndex: 18, border: 'none', cursor: 'pointer',
      background: 'var(--clay)', color: 'var(--on-clay)', padding: '13px 5px 13px 7px', borderRadius: '13px 0 0 13px',
      boxShadow: '0 6px 18px rgba(34,28,16,.18)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7,
    }}>
      <Icon name="comment" size={17} color="#fff" />
      <span style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', fontSize: 10, fontWeight: 800, letterSpacing: '1px', fontFamily: 'var(--font-ui)' }}>STUDY</span>
    </button>
  );
}
// A cross-reference preview: read the verse in place, then choose to open it in the reader (owner 2026-10-14,
// consistent with the Library page's preview-then-jump). Text comes from the active translation if it has that
// chapter loaded; a same-chapter range shows all its verses. Never fabricates — an empty result says so.
function XrefPreviewSheet({ refStr, open, onClose, onGo, onShare, version }) {
  const loc = refStr ? window.Bible.parseRef(refStr) : null;
  let text = '';
  if (loc) {
    try {
      const rows = window.Bible.getVerses(loc.book, loc.chap, version) || [];
      const from = loc.verse || 1, to = loc.verseEnd || from;
      text = rows.filter(r => r.v >= from && r.v <= to).map(r => r.text).join(' ');
    } catch (e) { text = ''; }
  }
  return (
    <BottomSheet open={open} onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>Cross reference</div>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 700 }}>{refStr || ''}</div>
        </div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      {!loc ? (
        <p style={{ color: 'var(--ink-2)', fontFamily: 'var(--font-read)', fontSize: 16, padding: '6px 0 14px' }}>Couldn’t read that reference.</p>
      ) : (
        <React.Fragment>
          {text
            ? <p style={{ fontFamily: 'var(--font-read)', fontSize: 17, lineHeight: 1.6, color: 'var(--ink)', margin: '4px 0 16px', textWrap: 'pretty' }}>{text}</p>
            : <p style={{ color: 'var(--ink-2)', fontFamily: 'var(--font-read)', fontSize: 15, padding: '4px 0 14px' }}>Open it in the reader to read the full verse.</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => onGo(loc)} style={{
              flex: 1, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', padding: '12px 18px',
              borderRadius: 13, fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'var(--font-ui)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <Icon name="book" size={16} color="currentColor" /> Open in reader
            </button>
            {onShare ? <button onClick={() => onShare({ ref: refStr, text: text || '', version: text ? (version || '') : '' })} aria-label={'Share ' + refStr} style={{
              border: 'none', background: 'var(--surface-2)', color: 'var(--ink-2)', padding: '12px 14px',
              borderRadius: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="share" size={18} />
            </button> : null}
          </div>
        </React.Fragment>
      )}
    </BottomSheet>
  );
}

// Plain text of ONE commentary entry, for sharing. The input is the SANITISED html (the caller runs
// window.sanitizeHtml first), never the raw module html. Capped well under any send limit (the relay's frame
// limit is 1 MiB and nip44 plaintext 65535 bytes; nothing in the client caps a message) so a long entry cannot
// fail to send; the source and licence are added by the sheet AFTER this, so they are never the part cut off.
function commentaryPlainText(html, max) {
  let t = String(html || '').replace(/<\s*sup\b[^>]*>/gi, ' ').replace(/<\s*\/\s*sup\s*>(?=[A-Za-z])/gi, ' ').replace(/<\s*\/\s*(p|div|blockquote)\s*>/gi, '\n\n').replace(/<\s*(br|\/li|hr)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '');
  t = t.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  t = t.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const cap = max || 4000, mark = '\u2026 [shortened]';
  if (t.length <= cap) return t;
  if (cap <= mark.length) return mark.slice(0, Math.max(0, cap));
  let cut = cap - mark.length;
  const c = t.charCodeAt(cut - 1);
  if (c >= 0xD800 && c <= 0xDBFF) cut--;   // never split an emoji's surrogate pair
  return t.slice(0, cut).replace(/\s+$/, '') + mark;
}

// Should the share sheet warn that this commentary's copyright may not allow sharing? Only a commentary the
// member IMPORTED themselves can (the engine marks it; bundled and catalogue modules are vetted and some, like
// Matthew Henry, have no licence column at all). Warn when its licence is empty, or claims rights without an
// open-licence marker. A warning only; sharing still works.
function commentaryLicenceWarns(license, imported) {
  if (!imported) return false;
  const l = String(license || '').trim();
  if (!l) return true;
  // Any RESTRICTIVE marker warns and wins over an open one ("public domain ... (c) ... all rights reserved").
  // "no copyright" is a claim of freedom, not a restriction. (No lookbehind: older iOS WebViews reject it.)
  const claim = l.replace(/\b(no|not under|out of|without)\s+copyright\b/gi, '');
  if (/all rights reserved|do not distribute|not for (re)?distribution|not to be (shared|redistributed|copied|distributed)|(personal|private) (use|study) only|used by permission|copyright|\u00A9/i.test(claim)) return true;
  if (/\(c\)\s*(\d{4}|[A-Z])/.test(claim)) return true;   // "(c) 1995" / "(c) Acme", never the list item "(a)(b)(c)"
  return false;
}

// THE SHORT CREDIT a commentary carries when it is shared INTO A GROUP inside the app (owner 2026-11-17). The full
// module notice is long; CC BY-SA 4.0 §3(a) still asks for the creator, the copyright notice, the licence and a
// note that this is an adaptation, and a church-wide room may well count as "the public" - so groups keep a credit,
// just the shortest one that still says all four. Only a catalogue module we have read the notice of gets one
// (matched on its abbr AND on the notice itself, so an abbr collision cannot borrow it). An IMPORTED module keeps
// its own notice untouched - we never shorten a notice we have not vetted, and its copyright warning relies on it.
// "Share outside the app" always sends the full notice; a direct message sends none (owner).
const COMMENTARY_INAPP_CREDITS = {
  OSN: { needs: [/Mission Mutual/, /CC BY-SA 4\.0/], credit: '— Aquifer Open Study Notes © Mission Mutual, adapted from Tyndale Open Study Notes · CC BY-SA 4.0',
    // the module's own Details notice, as shipped - what a re-share OUT of the app carries (commentaryFullCredit)
    full: 'Aquifer Open Study Notes © Mission Mutual · CC BY-SA 4.0 · an adaptation of Tyndale Open Study Notes © 2023 Tyndale House Publishers, also CC BY-SA 4.0' },
};
// The reverse, for a share OUT of the app (audit 2026-11-17, M1): a received commentary card carries the SHORT
// credit; outside the app the owner's rule is the full notice. Any other credit (an imported module's own notice,
// an unknown one) is returned unchanged. Called by chatCardOutsideText in app/screens-chat.jsx.
function commentaryFullCredit(credit) {
  const c = String(credit || '');
  for (const k of Object.keys(COMMENTARY_INAPP_CREDITS)) { const e = COMMENTARY_INAPP_CREDITS[k]; if (e.credit === c && e.full) return e.full; }
  return c;
}
function commentaryInAppCredit(abbr, license, imported) {
  const l = String(license || '');
  if (imported) return l;
  const k = String(abbr || '');
  const known = Object.prototype.hasOwnProperty.call(COMMENTARY_INAPP_CREDITS, k) ? COMMENTARY_INAPP_CREDITS[k] : null;
  if (known && known.needs.every(re => re.test(l))) return known.credit;
  return l;
}

// Make scripture references in commentary prose tappable. Commentary refs are PLAIN TEXT (sanitizeHtml keeps only
// class + data-s and drops <a>), so this runs AFTER window.sanitizeHtml on the sanitised string: it splits on
// tags with a CAPTURING group (tag pieces are re-emitted verbatim, so no markup is ever touched or written
// into) and wraps matches in <span class="comm-ref" data-ref="John 3:16"> - no href; a delegated onClick on
// .commentary-body reads data-ref. Names come from the engine's own BOOK_NAMES (+ the Psalm / Song of Songs
// aliases its NAME_TO_NUM accepts); every candidate is validated by the engine's parseRef; no book numbers here.
// Conservative: a match needs a book name or a "v"+digits token. Bare "verse 16" is NOT linked (it mis-resolves
// inside "chapter 3 verse 16"). A chapter-only ref ("John 3") links and previews with verse undefined: accepted.
// No regex lookbehind (older iOS WebViews throw at parse time): the preceding character is a captured group.
function linkifyCommentaryRefs(html, curBook, curChap) {
  var B = window.Bible;
  if (typeof html !== 'string' || html.length > 200000 || !B || !B.BOOK_NAMES || !B.parseRef || !B.bookName) return html;
  var esc = function (x) { return String(x).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  var names = B.BOOK_NAMES.concat(['Psalm', 'Song of Songs']).slice().sort(function (a, b) { return b.length - a.length; })
    .map(function (n) { return n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'); });
  var RNG = '(?:\\s*[-\u2013]\\s*\\d{1,3})?';
  // ABBREVIATED book names ("Gen. 1:1", "1 Cor. 13:4", "Rom 8"): matched as a capitalised 3+ letter token (optionally
  // after 1/2/3) then a chapter; resolved by PREFIX against the engine's BOOK_NAMES: exact full name wins, else the
  // token must prefix EXACTLY ONE name (so "Phil." - Philippians/Philemon - and "Jud." are skipped), else not linked.
  var resolveAbbr = function (tok) {
    var m = /^([123])?\s?([A-Za-z]+)$/.exec(tok); if (!m) return 0;
    var num = m[1] || '', w = m[2].toLowerCase(), hit = 0, count = 0;
    if (w.length < 3) return 0;
    for (var i = 0; i < B.BOOK_NAMES.length; i++) {
      var nm = B.BOOK_NAMES[i].toLowerCase(), nn = /^[123] /.test(nm) ? nm.charAt(0) : '', rest = nn ? nm.slice(2) : nm;
      if (nn !== num) continue;
      if (rest === w) return i + 1;
      if (rest.indexOf(w) === 0) { hit = i + 1; count++; }
    }
    return count === 1 ? hit : 0;
  };
  var re = new RegExp('(^|[^A-Za-z0-9])((?:' + names.join('|') + ')\\s+\\d{1,3}(?::\\d{1,3}' + RNG + ')?|vv?\\.?\\s*(\\d{1,3})' + RNG + '|((?:[123]\\s?)?[A-Z][A-Za-z]{2,})\\.?\\s+(\\d{1,3}(?::\\d{1,3}' + RNG + ')?))(?!\\d)', 'g');
  var haveCur = typeof curBook === 'number' && isFinite(curBook) && typeof curChap === 'number' && isFinite(curChap);
  var left = 60;
  return html.split(/(<[^>]*>)/).map(function (piece, i) {
    if (i % 2 === 1 || !piece || left <= 0) return piece;   // odd pieces are the captured tags
    return piece.replace(re, function (all, pre, ref, vn, abTok, abTail) {
      var canon = null;
      if (abTok !== undefined) {
        var bn = resolveAbbr(abTok);
        if (bn) {
          var aloc = B.parseRef(B.bookName(bn) + ' ' + abTail.replace(/\s+/g, '').replace(/\u2013/g, '-'));
          if (aloc && aloc.book === bn) canon = B.bookName(aloc.book) + ' ' + aloc.chap + (aloc.verse ? ':' + aloc.verse + (aloc.verseEnd ? '-' + aloc.verseEnd : '') : '');
        }
      } else if (vn === undefined) {
        var loc = B.parseRef(ref.replace(/\s+/g, ' '));
        if (loc && loc.book) canon = B.bookName(loc.book) + ' ' + loc.chap + (loc.verse ? ':' + loc.verse + (loc.verseEnd ? '-' + loc.verseEnd : '') : '');
      } else if (haveCur) {
        canon = B.bookName(curBook) + ' ' + curChap + ':' + ref.replace(/^vv?\.?\s*/, '').replace(/\s+/g, '');
        if (!B.parseRef(canon)) canon = null;
      }
      if (!canon || left <= 0) return all;
      left--;
      return pre + '<span class="comm-ref" data-ref="' + esc(canon) + '">' + ref + '</span>';
    });
  }).join('');
}

function CommentaryPanel({ loc, label, open, onClose, ctx, docked, syncRef, readerVerse, onHide }) {
  const shareCommentary = (b, srcBlk) => ctx.openShareSheet({ type: 'commentary', ref: label + (b.v ? ':' + b.v + (b.vTo && b.vTo > b.v ? '-' + b.vTo : '') : ''), source: srcBlk.name || srcBlk.abbr || '', text: commentaryPlainText(window.sanitizeHtml(b.html)), license: srcBlk.license || '', credit: commentaryInAppCredit(srcBlk.abbr, srcBlk.license, srcBlk.imported), warnLicence: commentaryLicenceWarns(srcBlk.license, srcBlk.imported) });
  const panelScrollRef = useR(null);
  // Scroll the cross-ref list so verse N's group sits near the top — how the panel "follows" the reader.
  const scrollToVerse = (v) => {
    const sc = panelScrollRef.current; if (!sc || v == null) return;
    const el = sc.querySelector('#xr-' + v); if (!el) return;
    try { sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 10; } catch (e) {}
  };
  const [view, setView] = useS('commentary');   // 'commentary' | 'notes' | 'crossrefs' | 'bookmarks'
  const [commSrc, setCommSrc] = useS(null);      // null = default to first, or abbr of chosen source
  const [commDrop, setCommDrop] = useS(false);   // commentary source dropdown open
  const [commAll, setCommAll] = useS([]);        // all installed commentary modules (from commentaryList)
  const [comm, setComm] = useS([]);              // commentary content for this chapter (from getCommentary)
  const [xrefs, setXrefs] = useS({});            // this chapter's cross-references: { verse: [displayRef, …] }
  const [xrefPreview, setXrefPreview] = useS(null);   // a cross-reference being previewed before jumping to it
  const [zoomImg, setZoomImg] = useS(null);           // a study-note illustration (map) being viewed enlarged
  const [xrefOpen, setXrefOpen] = useS({});           // verse -> show all its cross-refs (past the first 4)
  // The cross-reference SOURCE picker (mirrors the commentary picker). 'all' is the merge; any other value is
  // a source abbr. Persisted in localStorage; resolved against the live crossrefList() on every read, so a
  // removed source falls back (to TSK if installed, else the first installed) without a reload.
  const [xrSrc, setXrSrc] = useS('TSK');         // resolved from lsGet in the Cross refs effect below, which alone reads it
  const [xrDrop, setXrDrop] = useS(false);       // cross-ref source dropdown open
  const [xrAll, setXrAll] = useS([]);            // all installed cross-ref sources (from crossrefList)
  const [composing, setComposing] = useS(false); const [cText, setCText] = useS(''); const [cVerse, setCVerse] = useS('1');
  // Written under the SAME key the verse card uses, so the note shows on its verse as well as in this list. A
  // verse that already has a note gets this one added under it, never replaced by it.
  const saveNewNote = () => {
    const v = Math.max(1, parseInt(cVerse, 10) || 1);
    if (cText.trim()) {
      const k = Bible.refKey(loc, v), had = notesByVerse(ctx.notes)[k];
      ctx.setNote(k, had ? had + '\n\n' + cText.trim() : cText.trim());
      legacyKeysFor(ctx.notes, k).forEach(l => ctx.setNote(l, ''));
    }
    setComposing(false); setCText('');
  };
  // A COMMENTARY REMOVED WHILE THIS PANEL IS OPEN HAS TO LEAVE IT. getCommentary() reads the engine's live
  // `commentaries` map, but the rows were copied into state by an effect that only re-ran on a new chapter
  // or a new translation — so a module uninstalled from the Library went on being read here, out of a copy,
  // until the reader happened to turn the page. engine.js notify()s on every install and every removal
  // (VersionSheet listens the same way), so re-read on that too. Returning the unsubscriber matters: this
  // effect re-runs on every chapter change.
  useE(() => {
    if (!open) return;
    const read = () => {
      try {
        const c = window.Bible.getCommentary ? window.Bible.getCommentary(loc.book, loc.chap) : [];
        setComm(Array.isArray(c) ? c : []);
        const all = window.Bible.commentaryList ? window.Bible.commentaryList(ctx.version) : [];
        setCommAll(Array.isArray(all) ? all : []);
      } catch (e) { setComm([]); }
    };
    read();
    return window.Bible.subscribe ? window.Bible.subscribe(read) : undefined;
  }, [open, loc.book, loc.chap, ctx.version]);
  // Cross references: read ONLY when the tab is open, so the ~3 MB module downloads on first use, not on
  // every panel open. getCrossRefs() lazily installs the default set and fires notify() when it lands, so
  // subscribe() re-reads and the empty list fills in. Not version-dependent — cross-refs are translation-agnostic.
  useE(() => {
    if (!open || view !== 'crossrefs') return;
    setXrefOpen({});   // a new chapter collapses every group back to its first few
    const read = () => {
      try {
        const list = window.Bible.crossrefList ? window.Bible.crossrefList() : [];
        setXrAll(list);
        // Resolve the active source against what is installed NOW. 'all' is always valid (the merge); any
        // other abbr must still be present, or we fall back to TSK / the first installed and REWRITE the
        // stored value so the UI reflects the fallback. removeModule notify()s, so this re-runs on removal.
        let want = lsGet('trinityone.crossrefSource', 'TSK');
        if (want !== 'all' && !list.some(s => s.abbr === want)) {
          want = list.some(s => s.abbr === 'TSK') ? 'TSK' : ((list[0] && list[0].abbr) || 'TSK');
          lsSet('trinityone.crossrefSource', want);
        }
        setXrSrc(want);
        setXrefs(window.Bible.getCrossRefs ? window.Bible.getCrossRefs(loc.book, loc.chap, want) : {});
      } catch (e) { setXrefs({}); }
    };
    read();
    return window.Bible.subscribe ? window.Bible.subscribe(read) : undefined;
  }, [open, view, loc.book, loc.chap]);
  // Switch source: persist, re-read this chapter from the new source. The choice sticks across chapters and
  // restarts because it is read back from localStorage in the effect above.
  const pickXrSource = (abbr) => {
    lsSet('trinityone.crossrefSource', abbr);
    setXrSrc(abbr); setXrDrop(false);
    try { setXrefs(window.Bible.getCrossRefs ? window.Bible.getCrossRefs(loc.book, loc.chap, abbr) : {}); } catch (e) { setXrefs({}); }
  };
  // Follow the reader: register the scroll handler and align to the reader's current verse whenever the Cross
  // refs tab is shown or its list fills. On a phone the panel is an overlay, so this aligns on open; when the
  // panel is docked beside the reader, the reader's onScroll calls the same handler live.
  useE(() => {
    if (!open || view !== 'crossrefs') { if (syncRef) syncRef.current = null; return; }
    if (syncRef) syncRef.current = scrollToVerse;
    const v = readerVerse ? readerVerse() : null;
    if (v != null) { scrollToVerse(v); setTimeout(() => scrollToVerse(v), 60); }
    return () => { if (syncRef) syncRef.current = null; };
  }, [open, view, loc.book, loc.chap, xrefs]);
  // SWIPE-TO-CLOSE ONLY COUNTS WHEN THE SWIPE IS MOSTLY SIDEWAYS. This measured the finger's rightward travel
  // alone: end more than 56px right of where it started and the panel closed. A long thumb-scroll down these
  // notes is rarely vertical — 60px of drift over 400px of scrolling counted as a swipe, and the panel slid
  // away mid-read (owner, on the phone, 2026-09-20). The reader's own page-turn swipe (onSwipeEnd below) has
  // always required the sideways distance to beat the vertical by SWIPE_DOMINANCE; this now asks the same.
  const sx = useR(null);
  // the reader's own notes for this chapter. Keys are "book.chap.verse" (see noteKeyOf: older notes spelt
  // "John 1:4" are folded in), shown as "John 1:4".
  const prefix = loc.book + '.' + loc.chap + '.';
  const chapNotes = notesByVerse(ctx.notes);
  const myNotes = Object.keys(chapNotes).filter(k => k.indexOf(prefix) === 0 && /^\d+$/.test(k.slice(prefix.length)))
    .map(k => ({ ref: k, v: parseInt(k.slice(prefix.length), 10) || 0, text: chapNotes[k] }))
    .sort((a, b) => a.v - b.v);
  // THE MEMBER'S BOOKMARKS (every chapter, not just this one), read from ctx.bookmarkItems — the item list the
  // verse card's Bookmark button toggles. Single-verse keys are "book.chap.verse"; an older spelling like
  // "John 1:4" is folded in by noteKeyOf. Passage bookmarks (id starts with "p:") appear as one entry with
  // their rangeLabel. Sorted in reading order by first verse. `raw` is the key/id as stored, so removing hands
  // toggleBookmark / removePassageBookmark exactly what was put there. A key that cannot be placed is left out.
  const myMarks = (() => {
    const seen = {}, out = [];
    // Tags live on ctx.bookmarkItems. Matched on id/ref, the stored key, so an old-spelling bookmark still
    // finds its tags. Missing/odd data means no chips, never a crash.
    const tagsByKey = {};
    (ctx.bookmarkItems || []).forEach(it => {
      if (!(it && Array.isArray(it.tags))) return;
      const k = it.id || it.ref;
      if (!k) return;
      const have = tagsByKey[k] || (tagsByKey[k] = []);
      it.tags.filter(Boolean).forEach(t => { if (have.indexOf(t) < 0) have.push(t); });
      // Also index by canonical ref so an old-spelling single-verse bookmark can find its tags
      if (it.ref) {
        const ck = noteKeyOf(it.ref), have2 = tagsByKey[ck] || (tagsByKey[ck] = []);
        it.tags.filter(Boolean).forEach(t => { if (have2.indexOf(t) < 0) have2.push(t); });
      }
    });
    (ctx.bookmarkItems || []).forEach(item => {
      if (!item) return;
      if (item.refs && item.refs.length > 1) {
        // passage bookmark — one entry for the whole range
        const firstRef = item.refs[0];
        const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(firstRef));
        if (!m || seen[item.id]) return;
        seen[item.id] = 1;
        // Mark each individual verse ref as seen so the fallback pass does not create separate entries
        item.refs.forEach(r => { seen[noteKeyOf(r)] = 1; });
        const tags = [...new Set((tagsByKey[item.id] || []).concat(tagsByKey[item.ref] || []))];
        out.push({ raw: item.id, key: item.id, b: +m[1], c: +m[2], v: +m[3],
          label: item.rangeLabel || verseRefLabel(firstRef),
          refs: item.refs,
          tags, isPassage: true, editable: true });
      } else {
        // single-verse bookmark
        const raw = item.ref;
        if (!raw) return;
        const c = noteKeyOf(raw), m = /^(\d+)\.(\d+)\.(\d+)$/.exec(c);
        if (!m || seen[c]) return;
        seen[c] = 1;
        const tags = [...new Set((tagsByKey[item.id || item.ref] || []).concat(tagsByKey[c] || []))];
        out.push({ raw, key: c, b: +m[1], c: +m[2], v: +m[3],
          label: verseRefLabel(c),
          tags, isPassage: false, editable: true });
      }
    });
    // Fallback: any ref in ctx.bookmarks not yet seen (backward compat when bookmarkItems is sparse/empty)
    (ctx.bookmarks || []).forEach(raw => {
      const c = noteKeyOf(raw), m = /^(\d+)\.(\d+)\.(\d+)$/.exec(c);
      if (!m || seen[c]) return;
      seen[c] = 1; out.push({ raw, key: c, b: +m[1], c: +m[2], v: +m[3],
        label: verseRefLabel(c),
        tags: tagsByKey[c] || [], isPassage: false });
    });
    return out.sort((x, y) => (x.b - y.b) || (x.c - y.c) || (x.v - y.v));
  })();
  // TAG FILTER on the Bookmarks tab — the same shared TagFilterMenu as Library > Bookmarks (app/ui.jsx). The list
  // offered is the union of the tags on these bookmarks, sorted; [] ticked = all, several = OR. Per view, not persisted.
  // A tick is kept only while some bookmark still carries that tag, so (with no search box here) a filter can never
  // match nothing — every offered tag is on a drawn bookmark — and the tab needs no "no matches" state.
  const [markTagSel, setMarkTagSel] = useS([]);
  // Edit the tags on an EXISTING bookmark (distinct from ReadScreen's create-time tagPick): editTagRef = the bm.raw being edited.
  const [editTagRef, setEditTagRef] = useS(null);
  const markTags = [...new Set(myMarks.flatMap(bm => bm.tags.map(String)))].sort();
  const markTicked = markTagSel.filter(t => markTags.indexOf(t) >= 0);
  // A tick whose tag has gone is forgotten, not just hidden, so it cannot come back if the tag returns later.
  if (markTicked.length !== markTagSel.length) setMarkTagSel(markTicked);
  const shownMarks = markTicked.length ? myMarks.filter(bm => bm.tags.some(t => markTicked.indexOf(String(t)) >= 0)) : myMarks;
  const commActive = commSrc || (comm[0] && comm[0].abbr) || (commAll[0] && commAll[0].abbr);
  const xrActiveName = xrSrc === 'all' ? 'All sources' : ((xrAll.find(s => s.abbr === xrSrc) || {}).name || xrSrc);
  // Tabs never squish: TWO ROWS OF TWO (a 2x2 grid, data-tab-grid), every tab the same generous width and always
  // reachable without sideways scrolling, and a count is a small BADGE (data-tab-count) rather than a "· N" text suffix.
  const seg = (k, lbl, n) => (
    <button onClick={() => setView(k)} data-tab={k} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, whiteSpace: 'nowrap', padding: '9px 12px', borderRadius: 10, border: 'none', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12, background: view === k ? 'var(--clay)' : 'transparent', color: view === k ? '#fff' : 'var(--ink-2)' }}>
      {lbl}
      {n ? <span data-tab-count={n} aria-label={n + ' saved'} style={{ minWidth: 17, height: 17, padding: '0 5px', borderRadius: 999, boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10.5, fontWeight: 800, lineHeight: 1, background: view === k ? 'rgba(255,255,255,.28)' : 'color-mix(in oklab, var(--clay) 18%, var(--surface))', color: view === k ? '#fff' : 'var(--clay)' }}>{n}</span> : null}
    </button>
  );
  return (
    <React.Fragment>
      {open && !docked ? <div onClick={onClose} style={{ position: 'absolute', inset: 0, zIndex: 24, background: 'rgba(20,15,10,.32)', animation: 'trinityFade .25s ease both' }} /> : null}
      <div
        onTouchStart={(e) => { sx.current = (e.touches && e.touches.length === 1) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }}
        onTouchCancel={() => { sx.current = null; }}
        onTouchEnd={(e) => {
          const s = sx.current; sx.current = null;
          if (docked || !s || !e.changedTouches || !e.changedTouches.length) return;
          const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
          if (dx > 56 && dx > Math.abs(dy) * 1.7) onClose();   // right, and mostly right — a scroll that drifts is not a swipe
        }}
        className={docked ? 't1-study' : undefined}
        style={docked
          ? { position: 'absolute', inset: 0, background: 'var(--surface)', display: 'flex', flexDirection: 'column' }
          : { position: 'absolute', top: 0, right: 0, bottom: 0, zIndex: 25, width: 'min(440px, 88%)', background: 'var(--surface)', borderLeft: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', transform: open ? 'translateX(0)' : 'translateX(101%)', transition: 'transform .32s cubic-bezier(.32,.72,0,1)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ paddingTop: docked ? 16 : 'calc(env(safe-area-inset-top, 0px) + 8px)', flexShrink: 0, borderBottom: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '8px 14px 8px' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>Study</div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700, lineHeight: 1.1 }}>{label}</div>
            </div>
            {docked ? (onHide ? <IconBtn name="x" data-study-close="" title="Close study panel" onClick={onHide} /> : null) : <IconBtn name="chevR" onClick={onClose} />}
          </div>
          <div style={{ display: 'flex', gap: 3, padding: '0 14px 10px' }}>
            <div data-tab-grid="2x2" className={docked ? 't1-study-tabs' : undefined} style={{ display: 'grid', ...(docked ? null : { gridTemplateColumns: '1fr 1fr' }), gap: 3, flex: 1, minWidth: 0, background: 'var(--surface-2)', borderRadius: 12, padding: 3 }}>{seg('commentary', 'Commentary')}{seg('crossrefs', 'Cross refs')}{seg('notes', 'Notes', myNotes.length)}{seg('bookmarks', 'Bookmarks', myMarks.length)}</div>
          </div>
          {view === 'crossrefs' && xrAll.length >= 2 ? (
            <div data-source-pin="crossrefs" style={{ padding: '0 14px 10px' }}>
            
              <div style={{ position: 'relative', marginBottom: 0 }}>
                <button onClick={() => setXrDrop(!xrDrop)} style={{
                  width: '100%', padding: '10px 13px', borderRadius: 12, border: '1px solid var(--line)',
                  background: 'var(--surface-2)', color: 'var(--ink)', fontFamily: 'var(--font-ui)',
                  fontWeight: 700, fontSize: 14, cursor: 'pointer', textAlign: 'left',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                }}>
                  <span>{xrActiveName}</span>
                  <Icon name={xrDrop ? 'chevU' : 'chevD'} size={16} />
                </button>
                {xrDrop ? <React.Fragment>
                  <div onClick={() => setXrDrop(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 41,
                    marginTop: 4, background: 'var(--surface)', border: '1px solid var(--line)',
                    borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: '6px 0',
                    maxHeight: '50vh', overflowY: 'auto', animation: 'trinityRise .16s ease both'
                  }}>
                    {[{ abbr: 'all', name: 'All sources' }].concat(xrAll.map(s => ({ abbr: s.abbr, name: s.name + ' · ' + s.abbr }))).map(s => (
                      <button key={s.abbr} onClick={() => pickXrSource(s.abbr)} style={{
                        width: '100%', padding: '11px 15px', border: 'none', cursor: 'pointer', textAlign: 'left',
                        background: s.abbr === xrSrc ? 'color-mix(in oklab, var(--clay) 18%, var(--surface))' : 'transparent',
                        color: 'var(--ink)', fontFamily: 'var(--font-ui)', fontWeight: s.abbr === xrSrc ? 700 : 500,
                        fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                      }}>
                        <span>{s.name}</span>
                        {s.abbr === xrSrc ? <div style={{ width: 18, height: 18, borderRadius: 9, border: '2px solid var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ width: 10, height: 10, borderRadius: 5, background: 'var(--clay)' }} /></div> : <div style={{ width: 18, height: 18, borderRadius: 9, border: '2px solid var(--line)' }} />}
                      </button>
                    ))}
                  </div>
                </React.Fragment> : null}
              </div>
            
            </div>
          ) : null}
          {docked && view === 'commentary' && commAll.length === 1 ? <div data-source-static="commentary" style={{ margin: '0 14px 10px', padding: '10px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 14 }}>{commAll[0].name}</div> : null}
          {docked && view === 'crossrefs' && xrAll.length === 1 ? <div data-source-static="crossrefs" style={{ margin: '0 14px 10px', padding: '10px 13px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 14 }}>{xrAll[0].name}</div> : null}
          {view === 'commentary' && commAll.length > 1 ? (
            <div data-source-pin="commentary" style={{ padding: '0 14px 10px' }}>
<div style={{ position: 'relative', marginBottom: 0 }}>
                <button onClick={() => setCommDrop(!commDrop)} style={{
                  width: '100%', padding: '10px 13px', borderRadius: 12, border: '1px solid var(--line)',
                  background: 'var(--surface-2)', color: 'var(--ink)', fontFamily: 'var(--font-ui)',
                  fontWeight: 700, fontSize: 14, cursor: 'pointer', textAlign: 'left',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                }}>
                  <span>{(commAll.find(s => s.abbr === commActive) || commAll[0] || {}).name}</span>
                  <Icon name={commDrop ? 'chevU' : 'chevD'} size={16} />
                </button>
                {commDrop ? <React.Fragment>
                  <div onClick={() => setCommDrop(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 41,
                    marginTop: 4, background: 'var(--surface)', border: '1px solid var(--line)',
                    borderRadius: 14, boxShadow: 'var(--shadow-lg)', padding: '6px 0',
                    maxHeight: '50vh', overflowY: 'auto', animation: 'trinityRise .16s ease both'
                  }}>
                    {commAll.map(s => <button key={s.abbr} onClick={() => { setCommSrc(s.abbr); setCommDrop(false); }} style={{
                      width: '100%', padding: '11px 15px', border: 'none', cursor: 'pointer', textAlign: 'left',
                      background: s.abbr === commActive ? 'color-mix(in oklab, var(--clay) 18%, var(--surface))' : 'transparent',
                      color: 'var(--ink)', fontFamily: 'var(--font-ui)', fontWeight: s.abbr === commActive ? 700 : 500,
                      fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                    }}>
                      <span>{s.name}</span>
                      {s.abbr === commActive ? <div style={{ width: 18, height: 18, borderRadius: 9, border: '2px solid var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ width: 10, height: 10, borderRadius: 5, background: 'var(--clay)' }} /></div> : <div style={{ width: 18, height: 18, borderRadius: 9, border: '2px solid var(--line)' }} />}
                    </button>)}
                  </div>
                </React.Fragment> : null}
              </div>
            
            </div>
          ) : null}
        </div>
        <div ref={panelScrollRef} className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 18px 30px', background: 'var(--paper)' }}>
          {view === 'crossrefs' ? (() => {
            const active = xrSrc;
            const activeName = active === 'all' ? 'All sources' : ((xrAll.find(s => s.abbr === active) || {}).name || active);
            const lic = window.Bible.crossrefLicense ? window.Bible.crossrefLicense(active) : '';
            // The source picker — shown only with two or more installed sources, exactly like the commentary
            // picker. An "All sources" row keeps today's combined view; every other row names a source + abbr.
            return <React.Fragment>
              {Object.keys(xrefs).length ? (
                <React.Fragment>
                  {Object.keys(xrefs).map(n => parseInt(n, 10)).sort((a, b) => a - b).map(v => (
                    <div key={v} id={'xr-' + v} style={{ marginBottom: 16 }}>
                      <span style={{ fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 11.5, color: 'var(--on-clay)', background: 'var(--clay)', padding: '3px 9px', borderRadius: 8, display: 'inline-block', marginBottom: 8 }}>{label}:{v}</span>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {(xrefOpen[v] ? xrefs[v] : xrefs[v].slice(0, 4)).map((r, i) => (
                          <button key={i} onClick={() => setXrefPreview(r)} style={{
                            border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink)', cursor: 'pointer',
                            padding: '7px 12px', borderRadius: 999, fontFamily: 'var(--font-ui)', fontWeight: 600, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            {r}<Icon name="chevR" size={13} color="var(--ink-3)" />
                          </button>
                        ))}
                        {xrefs[v].length > 4 ? (
                          <button onClick={() => setXrefOpen(o => ({ ...o, [v]: !o[v] }))} style={{
                            border: '1px dashed color-mix(in oklab, var(--clay) 45%, var(--line))', background: 'color-mix(in oklab, var(--clay) 6%, var(--surface))', color: 'var(--clay-ink)', cursor: 'pointer',
                            padding: '7px 12px', borderRadius: 999, fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            {xrefOpen[v] ? 'Show fewer' : `${xrefs[v].length - 4} more`}
                            <Icon name={xrefOpen[v] ? 'chevU' : 'chevD'} size={14} color="var(--clay)" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                  {lic ? (
                    <div style={{ fontFamily: 'var(--font-ui)', fontSize: 10.5, lineHeight: 1.45, color: 'var(--ink-3)', marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}>{lic}</div>
                  ) : null}
                </React.Fragment>
              ) : (
                <div style={{ textAlign: 'center', padding: '40px 16px', color: 'var(--ink-3)' }}>
                  <div style={{ width: 52, height: 52, borderRadius: 15, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><Icon name="link" size={24} /></div>
                  <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink)', marginBottom: 6 }}>{lic ? `No cross references for ${label}` : 'Gathering cross references…'}</div>
                  <p style={{ fontSize: 14, lineHeight: 1.55, maxWidth: 280, margin: '0 auto' }}>{lic ? `This chapter has none in ${activeName} yet.` : 'Fetching the cross-reference set the first time — a moment on a new phone, then it is saved.'}</p>
                </div>
              )}
            </React.Fragment>;
          })() : view === 'bookmarks' ? (
            myMarks.length ? <React.Fragment>
              {markTags.length ? <div style={{ marginBottom: 10 }}><TagFilterMenu tags={markTags} selected={markTicked} onChange={setMarkTagSel} /></div> : null}
              {shownMarks.map(bm => (
              <div key={bm.key} data-bookmark={bm.key} style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px 4px 14px', borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)' }}>
                <button onClick={() => { onClose(); if (bm.isPassage && bm.refs && ctx.selectPassageBookmark) { ctx.selectPassageBookmark(bm.refs); } else { ctx.gotoRef && ctx.gotoRef(bm.b, bm.c, bm.v); } }} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6, padding: '10px 0', border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 14.5, color: 'var(--ink)' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 9 }}><Icon name="bookmark" size={15} color="var(--clay)" fill /> {bm.label}</span>
                  {bm.tags.length ? <span data-bookmark-tags style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxWidth: '100%' }}>
                    {bm.tags.map(t => <span key={String(t)} data-bookmark-tag={String(t)} style={{ padding: '2px 9px', borderRadius: 999, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay)', fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-ui)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{String(t)}</span>)}
                  </span> : null}
                </button>
                {bm.editable ? <button onClick={() => setEditTagRef(bm.raw)} data-bookmark-edit-tags={bm.key} aria-label={'Edit tags ' + bm.label} title="Edit tags" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', padding: 8 }}><Icon name="pen" size={16} /></button> : null}
                <button onClick={() => bm.isPassage ? ctx.removePassageBookmark(bm.raw) : ctx.toggleBookmark(bm.raw)} aria-label={'Remove bookmark ' + bm.label} title="Remove bookmark" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', padding: 8 }}><Icon name="x" size={16} /></button>
              </div>
              ))}
              {editTagRef != null ? (() => {
                const editing = myMarks.find(bm => bm.raw === editTagRef);
                return <BookmarkTagEditor key={String(editTagRef)} initial={editing ? editing.tags : []} allTags={ctx.allBookmarkTags || []}
                  onDone={(tags) => { ctx.setBookmarkTags(editTagRef, tags); setEditTagRef(null); ctx.toast && ctx.toast('Tags updated'); }} />;
              })() : null}
            </React.Fragment> : (
              <div style={{ textAlign: 'center', padding: '40px 16px', color: 'var(--ink-3)' }}>
                <div style={{ width: 52, height: 52, borderRadius: 15, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><Icon name="bookmark" size={24} /></div>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink)', marginBottom: 6 }}>No bookmarks yet</div>
                <p style={{ fontSize: 14, lineHeight: 1.55, maxWidth: 270, margin: '0 auto' }}>Tap a verse, then <b>Bookmark</b>. The verses you save gather here.</p>
              </div>
            )
          ) : view === 'notes' ? (
            <React.Fragment>
              {composing ? (
                <div style={{ marginBottom: 14, padding: 13, borderRadius: 14, background: 'var(--surface)', border: '1.5px solid var(--clay)', boxShadow: 'var(--shadow)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 9 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--clay)' }}>{label}:</span>
                    <input value={cVerse} onChange={e => setCVerse(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" style={{ width: 52, height: 34, borderRadius: 9, border: '1px solid var(--line)', background: 'var(--surface-2)', textAlign: 'center', fontSize: 14, fontFamily: 'var(--font-ui)', color: 'var(--ink)', outline: 'none' }} />
                    <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>verse</span>
                  </div>
                  <textarea value={cText} onChange={e => setCText(e.target.value)} autoFocus placeholder="Your note…" rows={4} style={{ width: '100%', boxSizing: 'border-box', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface-2)', padding: '10px 12px', fontFamily: 'var(--font-read)', fontSize: 16, lineHeight: 1.5, color: 'var(--ink)', outline: 'none', resize: 'vertical' }} />
                  <div style={{ display: 'flex', gap: 9, marginTop: 9 }}>
                    <button onClick={() => { setComposing(false); setCText(''); }} style={{ flex: 1, padding: 10, borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)' }}>Cancel</button>
                    <button onClick={saveNewNote} disabled={!cText.trim()} style={{ flex: 1, padding: 10, borderRadius: 11, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', opacity: cText.trim() ? 1 : 0.55 }}>Save note</button>
                  </div>
                </div>
              ) : (
                <button onClick={() => { setComposing(true); setCVerse(String((loc && loc.verse) || 1)); }} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '11px', borderRadius: 12, border: '1px dashed color-mix(in oklab, var(--clay) 45%, var(--line))', background: 'color-mix(in oklab, var(--clay) 5%, var(--surface))', color: 'var(--clay-ink)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', marginBottom: 14 }}><Icon name="plus" size={16} color="var(--clay)" /> New note</button>
              )}
            {myNotes.length ? myNotes.map(n => (
              <div key={n.ref} onClick={() => { onClose(); ctx.gotoRef && ctx.gotoRef(loc.book, loc.chap, n.v); }} style={{ marginBottom: 12, padding: 13, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow)', cursor: 'pointer' }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--clay)', marginBottom: 4 }}>{label}:{n.v}</div>
                <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink)', margin: 0, textWrap: 'pretty' }}>{n.text}</p>
              </div>
            )) : (
              <div style={{ textAlign: 'center', padding: '40px 16px', color: 'var(--ink-3)' }}>
                <div style={{ width: 52, height: 52, borderRadius: 15, background: 'color-mix(in oklab, var(--gold) 14%, var(--surface))', color: 'var(--gold)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><Icon name="note" size={24} /></div>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink)', marginBottom: 6 }}>No notes here yet</div>
                <p style={{ fontSize: 14, lineHeight: 1.55, maxWidth: 270, margin: '0 auto' }}>Tap <b>New note</b> to jot a thought. Your notes for {label} gather here.</p>
              </div>
            )}
            </React.Fragment>
          ) : comm.length || commAll.length ? (() => {
            const active = commSrc || (comm[0] && comm[0].abbr) || (commAll[0] && commAll[0].abbr);
            const filtered = active ? comm.filter(s => s.abbr === active) : comm;
            return <React.Fragment>
            {filtered.length ? filtered.map((srcBlk, si) => (
            <div key={si} style={{ marginBottom: 22 }}>
              {srcBlk.rows.map((b, i) => (
                <div key={i} style={{ marginBottom: 14, ...(docked ? { display: 'flow-root' } : null) }}>
                  {docked ? <React.Fragment>
                    <span style={{ fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 11.5, color: 'var(--on-clay)', background: 'var(--clay)', padding: '3px 9px', borderRadius: 8, display: 'inline-block', float: 'left', margin: '2px 10px 2px 0' }}>{b.v && b.vTo && b.vTo > b.v ? `v${b.v}–${b.vTo}` : (b.v ? `v${b.v}` : 'Note')}</span>
                    {ctx && ctx.openShareSheet ? <button type="button" aria-label="Share this commentary" title="Share this commentary" onClick={() => shareCommentary(b, srcBlk)} style={{ float: 'right', width: 44, height: 44, margin: '-11px -12px -11px 8px', border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}><Icon name="share" size={16} /></button> : null}
                  </React.Fragment> : (<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 11.5, color: 'var(--on-clay)', background: 'var(--clay)', padding: '3px 9px', borderRadius: 8, display: 'inline-block' }}>{b.v && b.vTo && b.vTo > b.v ? `v${b.v}–${b.vTo}` : (b.v ? `v${b.v}` : 'Note')}</span>
                  {ctx && ctx.openShareSheet ? <button type="button" aria-label="Share this commentary" title="Share this commentary" onClick={() => ctx.openShareSheet({ type: 'commentary', ref: label + (b.v ? ':' + b.v + (b.vTo && b.vTo > b.v ? '-' + b.vTo : '') : ''), source: srcBlk.name || srcBlk.abbr || '', text: commentaryPlainText(window.sanitizeHtml(b.html)), license: srcBlk.license || '', credit: commentaryInAppCredit(srcBlk.abbr, srcBlk.license, srcBlk.imported), warnLicence: commentaryLicenceWarns(srcBlk.license, srcBlk.imported) })} style={{ width: 44, height: 44, margin: '-11px -12px -11px 0', position: 'relative', zIndex: 1, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}><Icon name="share" size={16} /></button> : null}
                  </div>)}
                  <div className="commentary-body" style={{ fontFamily: 'var(--font-read)', fontSize: 16, lineHeight: 1.6, color: 'var(--ink)' }} onClick={(e) => { const el = e.target && e.target.closest && e.target.closest('[data-ref]'); if (el) { e.preventDefault(); e.stopPropagation(); setXrefPreview(el.getAttribute('data-ref')); } }} dangerouslySetInnerHTML={{ __html: linkifyCommentaryRefs(window.sanitizeHtml(b.html), loc.book, loc.chap) }} />
                  {/* Optional study-note illustration (e.g. a map). getCommentary has already validated b.image to a
                      data:image/<raster> URI via _safeImg; rendered as a CONTROLLED <img>, never dangerouslySetInnerHTML. */}
                  {b.image && b.image.src ? (
                    <img src={window.safeImgUrl ? window.safeImgUrl(b.image.src) : b.image.src} alt={b.image.alt || ''} loading="lazy"
                      onClick={() => setZoomImg({ src: b.image.src, alt: b.image.alt || '' })} title="Tap to enlarge"
                      style={{ display: 'block', width: '100%', maxWidth: 620, height: 'auto', margin: '10px auto 0', borderRadius: 10, boxShadow: 'var(--shadow)', cursor: 'zoom-in' }} />
                  ) : null}
                </div>
              ))}
              {srcBlk.license ? (
                <div style={{ fontFamily: 'var(--font-ui)', fontSize: 10, lineHeight: 1.4, color: 'var(--ink-3)', marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line)' }}>{srcBlk.license}</div>
              ) : null}
            </div>
          )) : (
              <div style={{ textAlign: 'center', padding: '30px 16px', color: 'var(--ink-3)' }}>
                <div style={{ fontFamily: 'var(--font-ui)', fontSize: 14 }}>No content for this chapter</div>
              </div>
            )}
          </React.Fragment>; })() : (
            <div style={{ textAlign: 'center', padding: '40px 16px', color: 'var(--ink-3)' }}>
              <div style={{ width: 52, height: 52, borderRadius: 15, background: 'color-mix(in oklab, var(--clay) 12%, var(--surface))', color: 'var(--clay)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}><Icon name="comment" size={26} /></div>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 16, color: 'var(--ink)', marginBottom: 6 }}>Nothing here for {label}</div>
              <p style={{ fontSize: 14, lineHeight: 1.55, maxWidth: 280, margin: '0 auto' }}>Install a commentary from the Library, or switch to a Bible with study notes (e.g. Geneva) — its footnotes show up here.</p>
            </div>
          )}
        </div>
      </div>
      {zoomImg ? <ImageLightbox src={zoomImg.src} alt={zoomImg.alt} onClose={() => setZoomImg(null)} /> : null}
      <XrefPreviewSheet refStr={xrefPreview} open={!!xrefPreview} version={ctx.version}
        onClose={() => setXrefPreview(null)}
        onGo={(t) => { setXrefPreview(null); onClose(); ctx.gotoRef(t.book, t.chap, t.verse); }}
        onShare={(s) => { setXrefPreview(null); ctx.openShareSheet(s); }} />
    </React.Fragment>
  );
}

function ReadScreen({ ctx }) {
  // ONE constant for how far the reader's text sits below the top: the scroller's padding is H, its scroll-padding H+8 and the
  // top-verse tracking line H+18. Phone: 122 / 130 / 140 (unchanged). Desktop: the one-row toolbar is 54px tall.
  // The one-row toolbar needs ~680px of reader column (measured at 1280: ~680px of controls, gaps and padding, John + BSB). Below ONE_ROW_MIN the
  // desktop falls back to the phone's two rows, and H goes back to 122 with it. `colW` is the reader column, measured, never the viewport.
  const [colW, setColW] = useS(null);
  const Bible = window.Bible;
  const loc = ctx.loc || Bible.defaultLoc() || { book: 43, chap: 1 };
  const version = ctx.version;
  const [compare, setCompare] = useS(false);
  // WHICH TOOLBAR (desktop): readerBarPlan(), a pure function of the reader column (`colW`) and the MEASURED natural widths `M` of the toolbar's pieces
  // (the measure row, drawn the same whatever toolbar is showing, so the answer cannot flip-flop). Until the first measurement lands (first paint only)
  // ONE_ROW_MIN stands in. One row -> H 54; two rows -> H 122, the phone's.
  const [M, setM] = useS(null);
  const measRef = useR(null);
  const [moreAnchor, setMoreAnchor] = useS(null);   // the More button's rect while its menu is open
  const _plansOn = !(ctx.church && ctx.church.features && ctx.church.features.resources === false);
  // ONE decision for "the compare-version chip exists", used by the one-row ladder, the measure row and the toolbar, so the three cannot disagree. On a desktop it
  // exists whenever compare is on, even with one Bible installed (its sheet is where a second one is added), on the phone as on a computer.
  const _hasCmp = !!compare;
  const _all = ['search', 'compare', 'sliders', 'listen', 'tabs'];
  const barPlan = (ctx.desktop && colW != null && M) ? readerBarPlan(colW, M, { cmp: _hasCmp, listen: true, plans: _plansOn, study: !!ctx.setStudyPanelOff })
    : { mode: (!!ctx.desktop && (colW == null || colW >= ONE_ROW_MIN)) ? 'one' : 'two', shown: _all, more: false };
  const oneRow = !!ctx.desktop && barPlan.mode === 'one';
  const row2 = (ctx.desktop && colW != null && M) ? readerRow2Plan(colW, M, { cmp: _hasCmp }) : { abbr: false };
  const H = oneRow ? 54 : 122;
  const [cmpSide, setCmpSide] = useS(null);
  const [scale, setScale] = useS(() => lsGet('trinityone.readerScale', 1.08));
  const [storyZoom, setStoryZoom] = useS(null);   // a story illustration being viewed enlarged (tap to enlarge)
  const [serif, setSerif] = useS(() => lsGet('trinityone.readerSerif', true));
  const [showStrongs, setShowStrongs] = useS(() => lsGet('trinityone.readerStrongs', true));
  const [sel, setSel] = useS([]);   // selected verse numbers — multi-select to copy/share a passage together
  // ⚠ THE VERSE THE READER ARRIVED AT IS NOT A SELECTION (sim item 37, 2026-10-02). Opening the reader on
  // "Continue reading", or jumping from Today / Search / the book picker, lands on a verse. That used to be
  // written straight into `sel` — painted as selected, but with no card open, so nothing told the reader
  // anything was held. The next tap then made a two-verse selection ("Psalms 3:1,3") and Highlight, Copy,
  // Share and Note acted on a verse they never chose. The arrival verse is only MARKED (the light "you are
  // here" tint, and scrolled to); it joins `sel` only if the reader taps it themselves. Any tap forgets it.
  const [arrived, setArrived] = useS(null);
  // ── A PASSAGE THAT CROSSES A CHAPTER LINE ──────────────────────────────────────────────────────────────
  // The reader paints ONE chapter, so `sel` is verse numbers in the chapter now on screen and stays that
  // way. Pressing + at the last verse of a chapter rolls the reader into the next one (the owner:
  // "chapter markings are sometimes a pain anyway"); the verses already chosen are parked HERE, oldest
  // first, and the reference line, Copy and Share read straight across the join.
  //   · each entry keeps its `sel` in TAP ORDER, so − can hand the earlier chapter back exactly as it was;
  //   · `joined` marks a chapter the + ran off the END of, which is what lets the label collapse
  //     "John 1:19-51" + "John 2:1" into "John 1:19-2:1" rather than listing both;
  //   · tapping any verse empties this — that is a new passage, not a longer one.
  const [carry, setCarry] = useS([]);        // [{ book, chap, sel: [...tap order], joined }]
  // Set by + / − at the moment THEY move the reader, so the arriving-chapter effect below knows not to
  // throw away the selection they just built. Anything else that moves the reader (a swipe, the footer,
  // the book picker, Search, Today) leaves it null and the selection is cleared as it always was.
  const rollRef = useR(null);
  const [sheet, setSheet] = useS(new URLSearchParams(location.search).get('sheet') || null);
  // word-study history: a stack of Strong's ids so following a cross-reference can be walked back
  const _initWord = new URLSearchParams(location.search).get('word') || null;
  const [wordStack, setWordStack] = useS(_initWord ? [_initWord] : []);
  const wordId = wordStack.length ? wordStack[wordStack.length - 1] : null;
  const [cvAnchor, setCvAnchor] = useS(null);   // header chapter-pill rect for the chapter/verse dropdown
  const [commentaryOpen, setCommentaryOpen] = useS(false);
  // ── story-collection cross-refs ("In the Bible") ──────────────────────────────────────────────────────
  // When a story collection is the active version its chapter carries cross-references (Bible.storyRefs).
  // Tapping one leaves the collection (which has no Genesis) and opens the verse in a real Bible, remembering
  // where to return. `storyReturn` = { story:<collection abbr>, chap:<story chapter>, name:<collection name> }
  // while the member is away in a Bible; the "Back to …" pill restores it. lastRealRef tracks the last real
  // Bible read, so the jump lands in the translation the member was using.
  const [storyReturn, setStoryReturn] = useS(null);
  const lastRealRef = useR(null);
  // ── bookmark tag picker ──
  const [tagPick, setTagPick] = useS(null);       // ref being tagged, or null
  const [pickTags, setPickTags] = useS([]);        // currently selected tags in picker
  const [newTag, setNewTag] = useS('');
  // ── narration (Listen): read the chapter aloud with the device's speech engine (offline, no audio files) ──
  const [narrateState, setNarrateState] = useS('idle');   // idle | playing | paused
  const [narrateV, setNarrateV] = useS(null);              // verse number currently being spoken
  const scrollRef = useR();
  // watch the scroller (the reader column) once it exists; it may mount after the first render (Bible still loading)
  const colObs = useR({ el: null, ro: null });
  (React.useLayoutEffect || useE)(() => {   // (the sim's mini-React has no useLayoutEffect)
    const el = ctx.desktop ? scrollRef.current : null;
    if (colObs.current.el === el) return;
    if (colObs.current.ro) colObs.current.ro.disconnect();
    colObs.current = { el, ro: null };
    if (!el) { setColW(null); return; }
    const measure = () => setColW(Math.round(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === 'function') { colObs.current.ro = new ResizeObserver(measure); colObs.current.ro.observe(el); }
  });
  useE(() => () => { if (colObs.current.ro) colObs.current.ro.disconnect(); }, []);
  // measure the toolbar's pieces (natural widths from the measure row) after every render, and again when the web fonts have loaded (Sora swaps in late).
  // setM keeps the OLD object unless a width moved by more than 1px, so this cannot loop.
  const measureBar = () => {
    const root = measRef.current; if (!root) return;
    const g = (k) => { const e = root.querySelector('[data-m="' + k + '"]'); return e ? Math.ceil(e.getBoundingClientRect().width) : 0; };
    const n = { pill: g('pill'), ver: g('ver'), cmp: g('cmp'), icon: g('icon'), tabs: g('tabs') };
    setM(p => (p && Object.keys(n).every(k => Math.abs(p[k] - n[k]) <= 1)) ? p : n);
  };
  (React.useLayoutEffect || useE)(() => { if (ctx.desktop) measureBar(); });
  useE(() => {
    if (!ctx.desktop || typeof document === 'undefined' || !document.fonts || !document.fonts.ready) return;
    let live = true; document.fonts.ready.then(() => { if (live) measureBar(); });
    return () => { live = false; };
  }, [ctx.desktop]);
  // the More menu closes when the column changes width or More leaves the bar
  useE(() => { setMoreAnchor(null); }, [colW]);
  useE(() => { if (moreAnchor && !(oneRow && barPlan.more)) setMoreAnchor(null); });
  // Cross-reference panel follows the reader: track the verse at the top of the reader, and let the panel
  // register a "scroll your list to verse N" callback so it can align to where the reader is (owner 2026-10-14).
  const topVerseRef = useR(null);
  const panelSyncRef = useR(null);
  const syncRaf = useR(null);
  const readerTopVerse = () => {
    const sc = scrollRef.current; if (!sc) return null;
    const line = sc.getBoundingClientRect().top + H + 18;   // just below the sticky header
    let v = null;
    const els = sc.querySelectorAll('[id^="rv-"]');
    for (let i = 0; i < els.length; i++) {
      if (els[i].getBoundingClientRect().top <= line) v = parseInt(els[i].id.slice(3), 10); else break;
    }
    return v;
  };
  const onReaderScroll = () => {
    if (syncRaf.current) return;
    syncRaf.current = requestAnimationFrame(() => {
      syncRaf.current = null;
      const v = readerTopVerse();
      if (v != null) { topVerseRef.current = v; if (commentaryOpen && panelSyncRef.current) try { panelSyncRef.current(v); } catch (e) {} }
    });
  };
  const synth = (typeof window !== 'undefined' && window.speechSynthesis) || null;
  const stopNarration = () => { if (synth) try { synth.cancel(); } catch (e) {} setNarrateState('idle'); setNarrateV(null); };
  // stop speaking when the passage changes or the screen unmounts
  useE(() => () => { if (synth) try { synth.cancel(); } catch (e) {} }, []);
  useE(() => { lsSet('trinityone.readerScale', scale); }, [scale]);
  useE(() => { lsSet('trinityone.readerSerif', serif); }, [serif]);
  useE(() => { lsSet('trinityone.readerStrongs', showStrongs); }, [showStrongs]);
  // arriving on a specific verse (from Today / Search / Book picker): select it + scroll it into view
  useE(() => {
    const roll = rollRef.current; rollRef.current = null;   // consumed here whether it matches or not
    // A roll-over already set `sel` and `carry` for THIS chapter in the same handler that called setLoc.
    // Every other arrival is a fresh place in the Bible: one verse or none, and nothing carried.
    if (!(roll && roll.book === loc.book && roll.chap === loc.chap)) { setSel([]); setCarry([]); setArrived(loc.verse || null); }
    const sc = scrollRef.current; if (!sc) return;
    if (loc.verse) {
      var go = function() {
        var s = scrollRef.current; if (!s) return;
        var el = s.querySelector('#rv-' + loc.verse); if (!el) return;
        el.scrollIntoView({ block: 'start', behavior: 'instant' });
      };
      go();
      setTimeout(go, 100);
      setTimeout(go, 350);
      setTimeout(go, 600);
    } else { sc.scrollTop = 0; }
  }, [loc.book, loc.chap, loc.verse, version]);
  // The verses a plan day / link arrived on. A range ("John 3:16-21") carries loc.verseEnd and lights all of it;
  // `arrived` is still the single first verse, and goes null on any tap, which clears the whole range.
  const inArrived = (v) => arrived != null && (String(arrived) === String(v)
    || (!!loc.verseEnd && Number(arrived) === Number(loc.verse) && Number(v) >= Number(arrived) && Number(v) <= Number(loc.verseEnd)));

  // perf #7: memoize the SQL+regex verse parse — the whole Read screen re-renders on any App state change (every
  // relay event, the periodic tick), and getVerses re-queried + re-parsed the chapter (and the compare pane) each time.
  // A LICENSED translation's text arrives later (engine licensedEnsure -> cache -> notify): licRev is what makes the memos below read the cache again.
  const licRev = Bible.licensedRev || 0;
  const verses = React.useMemo(() => Bible.getVerses(loc.book, loc.chap, version), [loc.book, loc.chap, version, licRev]);
  const [, licForce] = useS(0);
  const licNow = !!(Bible.isLicensed && Bible.isLicensed(version));
  useE(() => {
    if (!licNow) return undefined;
    if (Bible.isLicensed(version)) Bible.licensedEnsure(version, loc.book, loc.chap);
    return Bible.subscribe(() => licForce(x => x + 1));
  }, [licNow, version, loc.book, loc.chap]);
  const licSt = Bible.licensedState ? Bible.licensedState(version, loc.book, loc.chap) : null;
  const vlist = Bible.versions();
  // 2026-12-08: on a desktop the compare-version chip is shown even with ONE Bible installed (cmpAbbr is then the same version), so the member can still
  // open its sheet and add a translation. 2026-12-09: the phone does the same.
  const cmpAbbr = compare === true ? ((vlist.find(v => v.abbr !== version) || {}).abbr || version) : compare;
  const cmpVerses = React.useMemo(() => cmpAbbr ? Bible.getVerses(loc.book, loc.chap, cmpAbbr) : [], [loc.book, loc.chap, cmpAbbr, licRev]);
  const cmpLic = !!(compare && cmpAbbr && cmpAbbr !== version && Bible.isLicensed && Bible.isLicensed(cmpAbbr));
  useE(() => { if (cmpLic) Bible.licensedEnsure(cmpAbbr, loc.book, loc.chap); }, [cmpLic, cmpAbbr, loc.book, loc.chap]);
  const cmpIdx = React.useMemo(() => { const m = {}; cmpVerses.forEach(v => { const ids = String(v.v).split('-'); ids.forEach(id => { m[id] = v; }); }); return m; }, [cmpVerses]);

  const bname = Bible.bookName(loc.book);
  const labelOf = (v) => Bible.refLabel(loc, v);
  // recorded Audio Bible (public-domain narration) for the open chapter — plays through the persistent player
  const audio = useTrinityAudio();
  const audioOnThis = !!(audio.track && audio.track.id === ('bible:' + loc.book + ':' + loc.chap));
  const listenChapter = () => { if (audioOnThis) window.TrinityAudio.toggle(); else if (window.playBibleChapter) window.playBibleChapter(loc.book, loc.chap); };
  const keyOf = (v) => Bible.refKey(loc, v);
  // every reader of a verse's note below goes through THIS map, so a note kept under the older "John 1:4" key
  // is on its verse, in its editor and in Share note, exactly like one made from the verse card
  const notes = notesByVerse(ctx.notes);

  // ── story-collection "In the Bible" refs + switch-and-return ──────────────────────────────────────────
  const activeKind = (vlist.find(v => v.abbr === version) || {}).kind;
  const isStory = activeKind === 'story';
  const collName = isStory ? ((vlist.find(v => v.abbr === version) || {}).name || version) : null;
  // the current story's cross-references, via the public engine accessor the chip row renders (point of use)
  const chapRefs = isStory ? Bible.storyRefs(version, loc.chap) : [];
  // remember the last REAL Bible read, so a story-ref jump lands in the member's own translation
  useE(() => { const v = vlist.find(x => x.abbr === version); if (v && v.kind !== 'story') lastRealRef.current = version; }, [version]);
  // tap a story cross-reference: remember the story to return to, switch to a real Bible, open the verse.
  const openStoryRef = (refStr) => {
    const t = Bible.parseRef(refStr);
    if (!t || !t.book) return;
    const vers = Bible.versions();
    const last = lastRealRef.current && vers.find(v => v.abbr === lastRealRef.current && v.kind !== 'story');
    const real = last ? lastRealRef.current : (vers.find(v => v.kind !== 'story') || {}).abbr;
    if (!real) { ctx.toast('Add a Bible translation to open references'); return; }
    setStoryReturn({ story: version, book: loc.book, chap: loc.chap, name: collName || version });
    ctx.setVersion(real);                       // switch active to the real Bible; gotoRef below runs after and sets the verse, so it wins
    ctx.gotoRef(t.book, t.chap, t.verse);       // then land on the verse
  };
  // the "Back to <collection>" pill: return to the story we left
  const backToStory = () => {
    if (!storyReturn) return;
    ctx.setVersion(storyReturn.story);                          // switch active back to the collection
    ctx.setLoc({ book: storyReturn.book, chap: storyReturn.chap });   // restore its own reserved book + chapter
    setStoryReturn(null);
  };

  const close = () => setSheet(null);
  // tap a verse to select (opens the action sheet); tap the same verse again to deselect.
  // tap a verse to toggle it in/out of the selection — pick several to copy/share as one passage
  const selectVerse = (n) => {
    const has = sel.some(x => String(x) === String(n));
    const next = has ? sel.filter(x => String(x) !== String(n)) : [...sel, n];
    setSel(next); setCarry([]); setArrived(null); setSheet(next.length ? 'action' : null);
    if (next.length) {
      const v = next[next.length - 1];
      setTimeout(() => { const el = scrollRef.current && scrollRef.current.querySelector('#rv-' + v); if (el) try { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) {} }, 80);
    }
  };
  // ✕ (and the Back button) on the verse card CANCELS the selection, not just the card. It used to close the
  // card and leave the verses selected and unseen, so the next tap added to them (sim item 37). Copy and
  // Share still use plain `close` — they finish the job and have never cleared the selection.
  const dismiss = () => { setSel([]); setCarry([]); setArrived(null); setSheet(null); };
  const [wordVerse, setWordVerse] = useS(null);   // { book, chap, v, from } where the Strong's was opened, so its original form can be found
  // ON A COMPUTER a tap on a Strong's number opens the word study in the DOCKED study panel (ctx.openWord also brings back a hidden pane);
  // the sheet is the phone's. A Define-sheet tap (from === 'define') keeps the sheet: its Back returns to the Define sheet.
  const openWord = (id, n, from) => {
    if (ctx.desktop && !from && typeof ctx.openWord === 'function') { ctx.openWord(id, n == null ? null : { book: loc.book, chap: loc.chap, v: n, from: null }); return; }
    setWordStack([id]); setWordVerse(n == null ? null : { book: loc.book, chap: loc.chap, v: n, from: from || null }); setSheet('word');
  };            // fresh lookup (tapping a verse's Strong's number)
  const pushWord = (id) => { setWordStack(s => [...s, id]); };                    // follow a cross-reference, keeping history
  const backWord = () => setWordStack(s => s.length > 1 ? s.slice(0, -1) : s);    // return to the previous definition

  const selSorted = [...new Set((sel || []).map(Number))].filter(Boolean).sort((a, b) => a - b);
  const sel0 = selSorted[0];                       // anchor verse for per-verse actions (note / bookmark / highlight)
  // THE WHOLE PASSAGE, oldest chapter first: the carried chapters (if the reader rolled a + past a chapter
  // line) and then the one on screen. When nothing has been carried this is a single entry and everything
  // below reduces to exactly what it computed before.
  const passage = [...carry, { book: loc.book, chap: loc.chap, sel }]
    .map(s => ({ book: s.book, chap: s.chap, joined: !!s.joined, verses: [...new Set((s.sel || []).map(Number))].filter(Boolean).sort((a, b) => a - b) }))
    .filter(s => s.verses.length);
  // How many verses the reader is holding ALTOGETHER. This drives the card's two arms, and it has to count
  // the carried ones: a rolled-over passage whose on-screen part is one verse is still a passage, and the
  // per-verse arm (Note / Bookmark / Highlight / Cross-refs, all anchored on `sel0` in THIS chapter) would
  // otherwise be offered for a selection whose first verse is in a chapter that is no longer on screen.
  const multi = passage.reduce((n, s) => n + s.verses.length, 0);
  const passageKeys = passage.flatMap(p => p.verses.map(v => Bible.refKey({ book: p.book, chap: p.chap }, v)));
  const selRow = verses.find(x => String(x.v) === String(sel0));
  // ── THE REFERENCE LINE ────────────────────────────────────────────────────────────────────────────────
  // Collapse the passage into contiguous runs, then name them. Two verses join one run when they are
  // neighbours in the same chapter, OR when the earlier chapter was rolled off the END by a + and the next
  // one begins at its first selected verse — which is exactly what the roll-over produces. So
  // "John 3:16-18,20" still reads that way, and a rolled passage reads "John 1:19-2:1" rather than naming
  // both halves.
  const runs = [];
  passage.forEach((s, si) => {
    const prv = si > 0 ? passage[si - 1] : null;
    s.verses.forEach((v) => {
      const last = runs[runs.length - 1], here = { book: s.book, chap: s.chap, verse: v };
      const sameChapterNeighbour = last && last.to.book === s.book && last.to.chap === s.chap && last.to.verse === v - 1;
      const acrossTheChapterLine = last && prv && prv.joined && v === s.verses[0]
        && last.to.book === prv.book && last.to.chap === prv.chap
        && last.to.verse === prv.verses[prv.verses.length - 1];
      if (sameChapterNeighbour || acrossTheChapterLine) last.to = here; else runs.push({ from: here, to: here });
    });
  });
  const rangeRef = (() => {
    let cb = null, cc = null, out = '';
    const piece = (p) => { let t = ''; if (p.book !== cb) t += Bible.bookName(p.book) + ' '; if (p.book !== cb || p.chap !== cc) t += p.chap + ':'; cb = p.book; cc = p.chap; return t + p.verse; };
    runs.forEach((r, i) => {
      if (i) out += ',';
      out += piece(r.from);
      if (r.to.verse !== r.from.verse || r.to.chap !== r.from.chap || r.to.book !== r.from.book) out += '-' + piece(r.to);
    });
    return out;
  })();
  // The text of the whole passage. A carried chapter is NOT in `verses` (that memo holds the chapter on
  // screen only), so its words are fetched when Copy or Share actually asks — never on every draw, which is
  // what the perf note on the `verses` memo above is about. Callers: _copy, _share (and nothing else).
  const passageText = () => { const useCmp = compare && cmpSide === 'right'; const ver = useCmp ? cmpAbbr : version; return passage.map(s => {
    const rows = (s.book === loc.book && s.chap === loc.chap) ? (useCmp ? cmpVerses : verses) : (Bible.getVerses(s.book, s.chap, ver) || []);
    return s.verses.map(v => { const r = rows.find(x => String(x.v) === String(v)); return r ? r.text : ''; }).filter(Boolean).join(' ');
  }).filter(Boolean).join(' '); };
  const sheetCtx = {
    toast: ctx.toast,
    _bm: () => {
      if (multi > 1) {
        // passage bookmark
        if (ctx.hasPassageBookmark(passageKeys)) {
          ctx.removePassageBookmark('p:' + passageKeys.join('+'));
          ctx.toast('Passage bookmark removed');
        } else {
          const id = ctx.addPassageBookmark(passageKeys, rangeRef);
          const item = ctx.bookmarkItems.find(b => b.id === id);
          setPickTags(item && item.tags ? [...item.tags] : []);
          setNewTag('');
          setTagPick(id);
        }
      } else {
        const k = keyOf(sel0);
        const wasBookmarked = ctx.bookmarks.includes(k);
        ctx.toggleBookmark(k);
        if (wasBookmarked) { ctx.toast('Bookmark removed'); }
        else {
          // initialise tag picker with the bookmark's current tags (empty for a new bookmark)
          const item = ctx.bookmarkItems.find(b => b.ref === k);
          setPickTags(item && item.tags ? [...item.tags] : []);
          setNewTag('');
          setTagPick(k);
        }
      }
    },
    _copy: () => { const ver = (compare && cmpSide === 'right') ? cmpAbbr : version; try { navigator.clipboard && navigator.clipboard.writeText(rangeRef + ' (' + ver + ') — ' + passageText()).catch(() => {}); } catch (e) {} close(); ctx.toast(multi > 1 ? 'Passage copied' : 'Copied to clipboard'); },
    _share: () => { close(); ctx.openShareSheet({ ref: rangeRef, text: passageText(), version: (compare && cmpSide === 'right') ? cmpAbbr : version }); },
    _define: () => setSheet('define'),
    _shareNote: () => { close(); ctx.openShareSheet({ type: 'note', ref: labelOf(sel0), text: selRow ? selRow.text : '', version, note: notes[keyOf(sel0)] || '' }); },
    // GROW THE PASSAGE ONE VERSE AT A TIME, from inside the sheet. There used to be TWO buttons here, "+
    // before" and "+ after", and the comment that lived on this line said they were needed because "the
    // backdrop blocks tapping more verses". That backdrop was removed on 2026-06-27 (6958ae7 made this sheet
    // `passthrough`, so the chapter stays scrollable and every verse stays tappable behind it) and the
    // comment outlived it by fifteen months. A reader who wants an earlier verse taps it in the text; the
    // one thing they cannot do by tapping is keep going past the bottom of the screen, so ONE + is enough.
    // ⚠ AND AT THE LAST VERSE IT ROLLS ON INTO THE NEXT CHAPTER. Until 2026-09-16 this was an enabled,
    // full-opacity button that ignored the press there. The owner chose "carry the selection and move the
    // view with it": the reader is taken to the next chapter, its first verse joins the passage, and the
    // verses already chosen stay in it (parked in `carry`). `Bible.step` is the SAME function the swipe
    // handler turns pages with, so a + off the end of a book lands where a swipe would — and at the very
    // end of the Bible it returns null and we say so out loud, in the swipe's own words.
    _extend: () => {
      const nx = (selSorted[selSorted.length - 1] || 0) + 1;
      if (verses.some(x => Number(x.v) === nx)) { setSel([...sel, nx]); return; }
      if (!selSorted.length) return;
      // only the END of the chapter rolls over. A number missing from the middle (a version that omits a
      // verse) is a gap, not an end, and there the + does what it always did: nothing.
      const maxV = verses.reduce((m, x) => Math.max(m, Number(x.v) || 0), 0);
      if (nx <= maxV) return;
      const nl = Bible.step(loc, 1);
      if (!nl) { ctx.toast('That\u2019s the last chapter of the Bible'); return; }
      const rows = Bible.getVerses(nl.book, nl.chap, version) || [];
      if (!rows.length) return;                      // no text for the next chapter in this version
      const first = Number(rows[0].v);
      rollRef.current = { book: nl.book, chap: nl.chap };
      setCarry([...carry, { book: loc.book, chap: loc.chap, sel, joined: true }]);
      setSel([first]);
      ctx.setLoc({ book: nl.book, chap: nl.chap, verse: first });
    },
    // ⚠ MINUS TAKES BACK THE LAST VERSE ADDED — NOT THE HIGHEST-NUMBERED ONE, WHICH IS WHAT IT USED TO DO.
    // `sel` is in TAP ORDER (selectVerse appends, _extend appends); `selSorted` is only for display and for
    // the reference label. Removing `selSorted`'s maximum meant that a reader who tapped verse 5 and then
    // tapped verse 4 was left holding VERSE 4 when they pressed minus — minus deleted the verse they had
    // actually chosen and kept the one they were undoing. Worse, Note / Bookmark / Highlight all attach to
    // the LOWEST selected verse (`sel0` above), so that reader could annotate verse 4 having never
    // deliberately selected it. Dropping the last entry of `sel` makes minus a true undo of the last tap.
    // …and it undoes a ROLL-OVER the same way: the + that crossed the chapter line moved the reader, so the
    // − that takes it back must move them BACK and hand over the selection they had, in the order they made
    // it. Anything less leaves a reader holding verses they never chose in a chapter they never asked for —
    // and Note / Bookmark / Highlight attach to the LOWEST selected verse, so that is silent and wrong.
    _shrink: () => {
      if (sel.length > 1 && selSorted.length > 1) { setSel(sel.slice(0, -1)); return; }
      if (!carry.length) return;
      const back = carry[carry.length - 1];
      const to = back.sel.reduce((m, v) => Math.max(m, Number(v) || 0), 0);
      rollRef.current = { book: back.book, chap: back.chap };
      setCarry(carry.slice(0, -1));
      setSel(back.sel);
      ctx.setLoc({ book: back.book, chap: back.chap, verse: to || undefined });
    },
  };

  // speak the whole chapter, verse by verse — highlights + scrolls to each verse as it's read
  const startNarration = () => {
    if (!synth) { ctx.toast('Your device can’t read aloud here'); return; }
    try { synth.cancel(); } catch (e) {}
    const list = verses || [];
    if (!list.length) return;
    if (window.TrinityAudio && window.TrinityAudio.pause) window.TrinityAudio.pause();   // narration and the audio player never talk over each other
    setNarrateState('playing');
    list.forEach((row, i) => {
      const u = new SpeechSynthesisUtterance(String(row.text || '').replace(/\s+/g, ' ').trim());
      u.rate = 0.95; u.lang = 'en-US';
      u.onstart = () => {
        setNarrateV(row.v);
        const el = scrollRef.current && scrollRef.current.querySelector('#rv-' + row.v);
        if (el && el.scrollIntoView) try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
      };
      if (i === list.length - 1) u.onend = () => { setNarrateState('idle'); setNarrateV(null); };
      try { synth.speak(u); } catch (e) {}
    });
  };
  const toggleNarration = () => {
    if (!synth) { ctx.toast('Your device can’t read aloud here'); return; }
    if (narrateState === 'idle') startNarration();
    else if (narrateState === 'playing') { try { synth.pause(); } catch (e) {} setNarrateState('paused'); }
    else { if (window.TrinityAudio && window.TrinityAudio.pause) window.TrinityAudio.pause(); try { synth.resume(); } catch (e) {} setNarrateState('playing'); }
  };
  // a fresh passage cancels any in-progress narration
  useE(() => { stopNarration(); }, [loc.book, loc.chap, version]);
  // THE READER TIPS (app/member-tour.jsx): a chapter is on screen, so "Tap a verse" and the header tips may be
  // offered. The tips themselves only ever appear for an anchor this screen really drew.
  useE(() => { try { if (window.memberTourReader) window.memberTourReader(); } catch (e) {} }, [loc.book, loc.chap, version, verses.length]);

  const prev = Bible.step(loc, -1), next = Bible.step(loc, 1);

  // ── swipe left/right to change chapter, the way MySword does it ────────────────────────────────────────
  // These turn to EXACTLY the `prev` / `next` above — the same two values the footer buttons use — so a
  // swipe and a button press cannot drift apart. `step()` already rolls into the neighbouring book; at the
  // very ends of the Bible it returns null and the swipe says so out loud rather than doing nothing.
  //
  // Reading is VERTICAL, and that governs everything here:
  //   · nothing calls preventDefault(), so the page scrolls exactly as it did before;
  //   · a second finger cancels the gesture outright, so pinch-zoom is never interfered with;
  //   · the drag must travel SWIPE_MIN across AND beat its own vertical travel by SWIPE_DOMINANCE, so a
  //     scroll — or a diagonal nudge during one — is not a chapter turn;
  //   · a drag that leaves text selected is somebody copying a verse, not turning a page. Tapping a verse
  //     is a click and never reaches here at all, because a click after a drag this long is suppressed.
  // No animation is introduced, so there is no transition for prefers-reduced-motion to suppress.
  //
  // Nothing here collides with the reader's other horizontal gesture. CommentaryPanel closes on a swipe
  // right, but only while it is OPEN, and while it is open its own backdrop (absolute, inset 0, z-index 24)
  // covers the scripture so no touch reaches this element at all. The STUDY tab (CommentaryEdge) is a
  // sibling of this container, not a child, so a drag begun on that tab is simply not a chapter turn.
  // How far a finger must travel ACROSS the page to be a chapter turn, and by how much it must beat its own
  // vertical travel. 60px is a deliberate gesture on a 360px screen; 1.7 keeps a diagonal scroll out. Kept
  // inside the component on purpose: app/*.jsx are CLASSIC SCRIPTS sharing one global scope, and a duplicate
  // top-level name across two of them blanks the whole APK.
  const SWIPE_MIN = 60, SWIPE_DOMINANCE = 1.7;
  const swipe = useR(null);
  const onSwipeStart = (e) => {
    if (!e.touches || e.touches.length !== 1) { swipe.current = null; return; }
    swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onSwipeMove = (e) => { if (e.touches && e.touches.length > 1) swipe.current = null; };
  const onSwipeEnd = (e) => {
    const s = swipe.current; swipe.current = null;
    if (!s || (e.touches && e.touches.length) || !e.changedTouches || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * SWIPE_DOMINANCE) return;
    try { const t = window.getSelection && window.getSelection(); if (t && String(t).trim()) return; } catch (err) {}
    const to = dx < 0 ? next : prev;                 // left -> forwards, right -> backwards
    if (to) ctx.setLoc(to);
    else if (ctx.toast) ctx.toast(dx < 0 ? 'That\u2019s the last chapter of the Bible' : 'That\u2019s the very beginning of the Bible');
  };
  const readFont = serif ? 'var(--font-read)' : 'var(--font-ui)';
  const rs = ctx.readScale || 1;
  const baseSize = (serif ? 21 : 18) * scale * rs;

  return (
    <div style={{ position: 'absolute', inset: 0 }}>
      <ReadHeader oneRow={oneRow} desktopBar={ctx.desktop ? { bookNum: loc.book, plan: barPlan, abbr: !oneRow && row2.abbr, onMore: (rect) => setMoreAnchor(rect), moreOpen: !!moreAnchor } : null} ctx={ctx} loc={{ book: bname, ch: loc.chap }} version={version}
        isStory={isStory} storyTitle={isStory ? (Bible.storyTitle(version, loc.chap) || ('Story ' + loc.chap)) : null}
        onBook={() => setSheet('book')} onChapter={(rect) => { setCvAnchor(rect); setSheet('cv'); }} onVersion={() => setSheet('version')}
        onSettings={() => setSheet('settings')} compare={!!compare} onCompare={() => { setCompare(c => c ? false : true); setCmpSide(null); }}
        cmpAbbr={_hasCmp ? cmpAbbr : null} onCompareVersion={() => setSheet('cmpVersion')}
        onListen={listenChapter} narrating={audioOnThis && audio.playing} canListen={true} />
      {ctx.desktop ? <ReadMeasureRow innerRef={measRef} ctx={ctx} loc={{ book: bname, ch: loc.chap }} version={version} cmpAbbr={_hasCmp ? cmpAbbr : null} isStory={isStory} storyTitle={isStory ? (Bible.storyTitle(version, loc.chap) || ('Story ' + loc.chap)) : null} /> : null}

      <div ref={scrollRef} className="no-scrollbar" tabIndex={ctx.desktop ? -1 : undefined} onScroll={onReaderScroll}
        onTouchStart={onSwipeStart} onTouchMove={onSwipeMove} onTouchEnd={onSwipeEnd} onTouchCancel={() => { swipe.current = null; }}
        style={{ position: 'absolute', inset: 0, overflowY: 'auto', overflowX: 'hidden', padding: 'calc(env(safe-area-inset-top, 0px) + ' + H + 'px) 18px ' + ((typeof planReadBarShown === 'function' && planReadBarShown(ctx, loc)) ? 184 : 116) + 'px', scrollPaddingTop: 'calc(env(safe-area-inset-top, 0px) + ' + (H + 8) + 'px)', overflowAnchor: 'none' }}>
        {/* desktop: the text is ONE centred column (compare: wider, two columns). The column is capped HERE, not by a wrapper in app.jsx, so the
            toolbar can span the whole reading area. 724 = the 760 the wrapper used to be, less the scroller's 18px each side: same text width as before. */}
        <div data-reader-column="" style={{ animation: 'trinityFade .4s ease both', ...(ctx.desktop ? { maxWidth: compare ? 1080 : 724, margin: '0 auto' } : null) }}>
          <div style={{ textAlign: 'center', marginTop: ctx.desktop ? 14 : 0, marginBottom: ctx.desktop ? 11 : (isStory ? 12 : 22) }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--clay)', letterSpacing: '1.5px', textTransform: 'uppercase' }}>{bname}</div>
            <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 27, fontWeight: 700, margin: '6px 0 0', letterSpacing: '-.4px' }}>{isStory ? (Bible.storyTitle(version, loc.chap) || ('Story ' + loc.chap)) : ('Chapter ' + loc.chap)}</h1>
            <div style={{ width: 40, height: 3, borderRadius: 2, background: 'var(--clay)', margin: ctx.desktop ? '7px auto 0' : '14px auto 0', opacity: .5 }} />
            {/* Optional PD story illustration. Bible.storyImage validates to a data:image/<raster> URI (no remote
                fetch, no beacon) — rendered here as a CONTROLLED element, never via dangerouslySetInnerHTML. */}
            {isStory ? (() => {
              const im = (typeof Bible.storyImage === 'function') ? Bible.storyImage(version, loc.chap) : null;
              return (im && im.src) ? (
                <img src={window.safeImgUrl ? window.safeImgUrl(im.src) : im.src} alt={im.alt || ''} loading="lazy"
                  onClick={() => setStoryZoom({ src: im.src, alt: im.alt || '' })} title="Tap to enlarge"
                  style={{ display: 'block', width: 'min(320px, 82%)', height: 'auto', margin: '16px auto 0', borderRadius: 10, boxShadow: 'var(--shadow)', cursor: 'zoom-in' }} />
              ) : null;
            })() : null}
            {storyZoom ? <ImageLightbox src={storyZoom.src} alt={storyZoom.alt} onClose={() => setStoryZoom(null)} /> : null}
          </div>

          {licSt && licSt.state !== 'ok' ? <LicensedNotice state={licSt.state} version={version} onRetry={() => Bible.licensedEnsure(version, loc.book, loc.chap)} />
          : verses.length === 0 ? (() => {
            // The Bible may lack the whole BOOK (a partial file) or only THIS CHAPTER of a book it has (a draft, a portion, a USFM that
            // starts at chapter 2). Both must say so and offer a way in: a blank page under a chapter heading says nothing at all.
            // The button goes to a passage the Bible REALLY has (engine passageFor: this chapter, else this book's first chapter
            // with text, else the first book's). It used to fall back to `firstChapter(books[0]) || 1`, so in a Bible whose
            // books held no text it offered "Go to <the page you are on>" (2026-11-18). No passage anywhere: no button, and
            // the page says the Bible has no text, which is the truth a member can act on.
            const bks = Bible.books(version);
            const hasBook = bks.includes(loc.book);
            const at = Bible.passageFor ? Bible.passageFor(version, loc) : null;
            const target = at && !(at.book === loc.book && at.chap === loc.chap) ? at : null;
            const noText = !at && bks.length > 0;
            return (
            <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--ink-2)' }}>
              <div style={{ fontSize: 15, lineHeight: 1.55, marginBottom: 18 }}>{noText ? version + ' has no text TrinityOne can read' : hasBook ? bname + ' ' + loc.chap + ' isn\'t in ' + version : bname + ' isn\'t in ' + version}</div>
              {target && <button onClick={() => ctx.setLoc({ book: target.book, chap: target.chap })}
                style={{ padding: '10px 20px', borderRadius: 10, background: 'var(--clay)', color: 'var(--on-clay)', border: 'none', fontWeight: 700, fontSize: 14, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>
                Go to {Bible.bookName(target.book)} {target.chap}
              </button>}
            </div>
            );
          })()
          : !compare ? (
            <p className={cx('reader-body', !showStrongs && 'hide-strong')}
              style={{ fontFamily: readFont, fontSize: baseSize, lineHeight: 1.5, color: 'var(--ink)', margin: 0, textWrap: 'pretty' }}>
              {(() => {
                // Group contiguous bookmarked verses into wrapper spans with a continuous left bar.
                // Non-bookmarked verses render individually as before.
                const els = [];
                let run = [], runStart = -1;
                const renderVerse = (row, i, bm, isFirst) => (
                  <VerseRow key={row.v} n={row.v} html={row.html} tour={i === 0 ? 'verse' : undefined}
                    hl={ctx.highlights[keyOf(row.v)]} note={notes[keyOf(row.v)]} bookmarked={bm}
                    bmIcon={bm && isFirst}
                    selected={selSorted.some(v => String(v) === String(row.v))} reading={(narrateState !== 'idle' && String(narrateV) === String(row.v)) || inArrived(row.v)} onSelect={selectVerse} onWord={openWord} />
                );
                // the bar wraps heading-free verse BODIES only; a heading a bookmarked verse opens or ends with is drawn
                // OUTSIDE the bar and ends the run (see splitVerseTrail)
                const flush = () => {
                  if (!run.length) return;
                  els.push(
                    <span key={'bm-run-' + runStart} style={{
                      borderLeft: '2px solid var(--clay)',
                      paddingLeft: 6,
                      marginLeft: -8,
                      paddingTop: '0.3em', paddingBottom: '0.3em',
                      WebkitBoxDecorationBreak: 'clone',
                      boxDecorationBreak: 'clone',
                    }}>
                      {run}
                    </span>
                  );
                  run = []; runStart = -1;
                };
                const outside = (key, h) => els.push(<span key={key} dangerouslySetInnerHTML={{ __html: window.sanitizeHtml(h) }} />);
                verses.forEach((row, i) => {
                  const k = keyOf(row.v);
                  const bm = ctx.bookmarks.includes(k);
                  if (bm) {
                    const [lead, rest] = splitVerseLead(row.html);
                    const [core, trail] = splitVerseTrail(rest);
                    if (lead) { flush(); outside('bm-lead-' + i, lead); }
                    if (!run.length) runStart = i;
                    // the icon lands on the first body of each (possibly restarted) run
                    run.push(renderVerse({ ...row, html: core }, i, true, run.length === 0));
                    if (trail) { flush(); outside('bm-trail-' + i, trail); }
                  } else {
                    flush();
                    els.push(renderVerse(row, i, false, false));
                  }
                });
                flush();
                return els;
              })()}
            </p>
          ) : (
            <div>
              {verses.map((row, i) => {
                const isSel = selSorted.some(v => String(v) === String(row.v));
                return (
                <div key={row.v} id={'rv-' + row.v} style={{ display: 'flex', gap: 0, padding: '11px 0', borderBottom: '1px solid var(--line-2)', cursor: 'pointer', borderRadius: 6 }}>
                  <div onClick={() => { const already = sel.some(x => String(x) === String(row.v)); setCmpSide('left'); if (already && cmpSide !== 'left') return; selectVerse(row.v); }} style={{ flex: 1, padding: '2px 6px', borderRadius: 4, transition: 'background .15s',
                    background: isSel && (!cmpSide || cmpSide === 'left') ? 'color-mix(in oklab, var(--clay) 30%, transparent)' : 'transparent' }}>
                    <p style={{ fontFamily: readFont, fontSize: 16 * scale * rs, lineHeight: 1.55, margin: 0, color: 'var(--ink)' }}><sup style={{ fontFamily: 'var(--font-ui)', fontSize: '.65em', fontWeight: 700, color: 'var(--ink-3)', marginRight: 3, verticalAlign: 'super', position: 'relative', top: '-.1em' }}>{row.v}</sup>{row.text}</p>
                  </div>
                  <div style={{ width: 1, flexShrink: 0, background: 'var(--line-2)', margin: '2px 0' }} />
                  <div onClick={() => { const already = sel.some(x => String(x) === String(row.v)); setCmpSide('right'); if (already && cmpSide !== 'right') return; selectVerse(row.v); }} style={{ flex: 1, padding: '2px 6px', borderRadius: 4, transition: 'background .15s',
                    background: isSel && cmpSide === 'right' ? 'color-mix(in oklab, var(--sage) 30%, transparent)' : 'transparent' }}>
                    <p style={{ fontFamily: readFont, fontSize: 16 * scale * rs, lineHeight: 1.55, margin: 0, color: 'var(--ink-2)' }}><sup style={{ fontFamily: 'var(--font-ui)', fontSize: '.65em', fontWeight: 700, color: 'var(--ink-3)', marginRight: 3, verticalAlign: 'super', position: 'relative', top: '-.1em' }}>{row.v}</sup>{cmpIdx[String(row.v)] ? cmpIdx[String(row.v)].text : ''}</p>
                  </div>
                </div>
                );
              })}
            </div>
          )}

          {/* "In the Bible": the current story's cross-references, as tappable chips — story collections only */}
          {isStory && chapRefs.length > 0 && (
            <div style={{ marginTop: 28, paddingTop: 20, borderTop: '1px solid var(--line-2)' }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.4px', color: 'var(--ink-3)', textTransform: 'uppercase', marginBottom: 11 }}>In the Bible</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {chapRefs.map((r, i) => (
                  <button key={r + '-' + i} onClick={() => openStoryRef(r)}
                    style={{ padding: '7px 13px', borderRadius: 999, border: '1px solid var(--clay)', background: 'color-mix(in oklab, var(--clay) 10%, var(--surface))', color: 'var(--clay)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5, cursor: 'pointer' }}>{r}</button>
                ))}
              </div>
            </div>
          )}

          {licSt && licSt.state === 'ok' && licSt.copyright ? <div data-licensed-copyright="" style={{ marginTop: 22, fontSize: 11.5, lineHeight: 1.5, color: 'var(--ink-3)' }}>{licSt.copyright}</div> : null}

          {/* footer nav (the phone; a computer has the floating pager) */}
          {ctx.desktop ? null : <div style={{ display: 'flex', gap: 10, marginTop: 26 }}>
            <button disabled={!prev} onClick={() => prev && ctx.setLoc(prev)} style={{ ...navBtnStyle, opacity: prev ? 1 : .4 }}>
              <Icon name="chevL" size={16} /> {prev ? Bible.refLabel(prev) : 'Start'}
            </button>
            <button disabled={!next} onClick={() => next && ctx.setLoc(next)} style={{ ...navBtnStyle, color: 'var(--clay)', fontWeight: 700, opacity: next ? 1 : .4 }}>
              {next ? Bible.refLabel(next) : 'End'} <Icon name="chevR" size={16} />
            </button>
          </div>}
        </div>
        {/* room for the floating player: a box, not var() padding — see ScreenScroll in screens-today.jsx */}
        <div aria-hidden="true" data-player-room="" style={{ height: 'max(0px, calc(var(--trinity-player-h, 0px) - 116px))' }} />
      </div>
      {/* the plan bar FLOATS above the tab bar, outside the scroller (the scroller's bottom padding makes room) */}
      {typeof PlanReadBar === 'function' ? <PlanReadBar ctx={ctx} loc={loc} /> : null}
      {/* DESKTOP: a small floating chapter pager (replaces the footer nav). Below the sheets and the header, above the plan bar; hidden while a sheet or menu is open. */}
      {ctx.desktop && !sheet && !moreAnchor && !ctx.plansSheet ? (() => {
        const nCh = Bible.maxChapter(loc.book, version) || 1;
        const pb = { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: 999, border: 'none', background: 'transparent', color: 'var(--ink)', cursor: 'pointer', padding: 0 };
        const lab = (d, t) => t ? (d + ' chapter: ' + Bible.refLabel(t)) : (d === 'Previous' ? 'Start of the Bible' : 'End of the Bible');
        return (
          <div data-reader-pager="" style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: (typeof planReadBarShown === 'function' && planReadBarShown(ctx, loc)) ? 96 : 20, zIndex: 15, display: 'flex', alignItems: 'center', gap: 4, padding: '4px 8px', borderRadius: 999,
            background: 'var(--surface)', border: '1px solid var(--line)', boxShadow: 'var(--shadow-lg)', fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)' }}>
            <button type="button" disabled={!prev} aria-label={lab('Previous', prev)} title={lab('Previous', prev)} onClick={() => prev && ctx.setLoc(prev)} style={{ ...pb, opacity: prev ? 1 : .35 }}><Icon name="chevL" size={16} /></button>
            <span style={{ padding: '0 6px', whiteSpace: 'nowrap' }}>{bname} {loc.chap} · {loc.chap} of {nCh}</span>
            <button type="button" disabled={!next} aria-label={lab('Next', next)} title={lab('Next', next)} onClick={() => next && ctx.setLoc(next)} style={{ ...pb, opacity: next ? 1 : .35, color: 'var(--clay)' }}><Icon name="chevR" size={16} /></button>
          </div>);
      })() : null}

      {/* Return affordance: set after a story cross-reference was tapped and the member is now in a real Bible.
          Floats above the tab bar; tapping it switches back to the collection and the story chapter it left. */}
      {storyReturn && !isStory && (
        <button onClick={backToStory}
          style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 92px)', zIndex: 40,
                   display: 'flex', alignItems: 'center', gap: 6, padding: '10px 18px', borderRadius: 999, border: 'none',
                   background: 'var(--clay)', color: 'var(--on-clay)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5, boxShadow: 'var(--shadow)', cursor: 'pointer' }}>
          <Icon name="chevL" size={15} /> Back to {storyReturn.name}
        </button>
      )}

      <ActionSheet label={rangeRef} multi={multi} ctx={sheetCtx} open={sheet === 'action'} onClose={dismiss}
        curColor={passageKeys.length && passageKeys.every(k => ctx.highlights[k] === ctx.highlights[passageKeys[0]]) ? ctx.highlights[passageKeys[0]] : null}
        onColor={(c) => { passageKeys.forEach(k => ctx.setHighlight(k, c)); setSel([]); setCarry([]); setArrived(null); setSheet(null); }}
        bookmarked={multi > 1 ? ctx.hasPassageBookmark(passageKeys) : ctx.bookmarks.includes(keyOf(sel0))} hasNote={!!notes[keyOf(sel0)]}
        onNote={() => setSheet('note')} onCross={() => setSheet('cross')} onCommentary={() => { close(); setCommentaryOpen(true); }} />
      <WordStudySheet id={wordId} verse={wordVerse} open={sheet === 'word'} onClose={wordVerse && wordVerse.from === 'define' ? () => setSheet('define') : close} onWord={pushWord} canBack={wordStack.length > 1 || (wordVerse && wordVerse.from === 'define')} onBack={wordStack.length > 1 ? backWord : wordVerse && wordVerse.from === 'define' ? () => setSheet('define') : backWord} />
      <DefineSheet label={rangeRef} text={sheet === 'define' ? passageText() : ''} verses={sheet === 'define' ? passage.flatMap(p => p.verses.map(v => ({ book: p.book, chap: p.chap, v }))) : []} open={sheet === 'define'} onClose={() => setSheet('action')} onWord={(sid, sourceOrV) => {
          if (typeof sourceOrV === 'string' && /^[GH]\d/i.test(sourceOrV)) {
            setWordStack([sourceOrV, sid]);
            setWordVerse(prev => prev ? { ...prev, from: 'define' } : null);
            setSheet('word');
          } else {
            openWord(sid, sourceOrV, 'define');
          }
        }} />
      <CrossRefSheet loc={loc} v={sel0} label={labelOf(sel0)} open={sheet === 'cross'} onClose={() => setSheet('action')} ctx={ctx} />
      {ctx.desktop ? null : <CommentaryEdge open={commentaryOpen} onToggle={() => setCommentaryOpen(o => !o)} />}
      {ctx.desktop ? null : <CommentaryPanel loc={loc} label={bname + ' ' + loc.chap} open={commentaryOpen} onClose={() => setCommentaryOpen(false)} ctx={ctx} syncRef={panelSyncRef} readerVerse={() => topVerseRef.current} />}
      <NoteEditor label={labelOf(sel0)} open={sheet === 'note'} value={notes[keyOf(sel0)]} onClose={() => setSheet('action')}
        onSave={(t) => { const k = keyOf(sel0); ctx.setNote(k, t); legacyKeysFor(ctx.notes, k).forEach(l => ctx.setNote(l, '')); setSheet('action'); ctx.toast('Note saved'); }} />
      <VersionSheet open={sheet === 'version'} onClose={close} version={version} ctx={ctx} onPick={(k) => { ctx.setVersion(k); close(); }} onAdd={() => { close(); ctx.addModule(); }} />
      <VersionSheet open={sheet === 'cmpVersion'} onClose={close} version={cmpAbbr} ctx={ctx} onPick={(k) => { setCompare(k); close(); }} onAdd={() => { close(); ctx.addModule(); }} />
      <SettingsSheet open={sheet === 'settings'} onClose={close} scale={scale} setScale={setScale}
        serif={serif} setSerif={setSerif} showStrongs={showStrongs} setShowStrongs={setShowStrongs} ctx={ctx} />
      <BookPicker open={sheet === 'book'} onClose={close} version={version}
        onPick={(book, c, v) => { close(); ctx.setLoc({ book, chap: c, verse: v || undefined }); }} />
      {ctx.desktop ? (() => {
        const hidden = (k) => !(barPlan.shown.indexOf(k) >= 0);
        const rows = [];
        if (_plansOn && hidden('tabs')) rows.push({ key: 'plans', icon: 'plans', label: 'Plans', fn: () => ctx.setReadView('plans') });
        if (hidden('listen')) rows.push({ key: 'listen', icon: 'headphones', label: 'Listen', on: audioOnThis && audio.playing, fn: listenChapter });
        if (hidden('sliders')) rows.push({ key: 'sliders', icon: 'sliders', label: 'Text size', fn: () => setSheet('settings') });
        if (hidden('compare')) rows.push({ key: 'compare', icon: 'compare', label: 'Compare', on: !!compare, fn: () => { setCompare(c => c ? false : true); setCmpSide(null); } });
        if (hidden('search')) rows.push({ key: 'search', icon: 'search', label: 'Search', fn: () => ctx.openSearch() });
        return <ReadMoreMenu open={!!moreAnchor} anchor={moreAnchor} onClose={() => setMoreAnchor(null)} rows={rows} onLost={() => { try { const mb = document.querySelector('[data-read-more]'); (mb || scrollRef.current).focus(); } catch (e) {} }} />;
      })() : null}
      <ChapterVerseMenu open={sheet === 'cv'} onClose={close} anchor={cvAnchor} loc={loc} version={version}
        onPick={(c, v) => { ctx.setLoc({ book: loc.book, chap: c, verse: v || undefined }); if (v != null) close(); }} />

      {/* bookmark tag picker — shown after toggling a bookmark ON */}
      {tagPick ? (() => {
        const dismissTagPick = () => { ctx.setBookmarkTags(tagPick, pickTags); setTagPick(null); ctx.toast('Bookmarked'); };
        const addNewTag = () => { const t = newTag.trim().toLowerCase(); if (t && !pickTags.includes(t)) setPickTags([...pickTags, t]); setNewTag(''); };
        const allTags = ctx.allBookmarkTags.filter(t => !pickTags.includes(t));
        return (
          <React.Fragment>
            <div onClick={dismissTagPick} style={{ position: 'fixed', inset: 0, zIndex: 52, background: 'rgba(20,15,10,.32)', animation: 'trinityFade .16s ease both' }} />
            <div style={{ position: 'fixed', left: 16, right: 16, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 80px)', zIndex: 53, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', padding: '18px 18px 14px', animation: 'trinityRise .16s ease both', maxHeight: '60vh', overflowY: 'auto' }}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17, marginBottom: 2 }}>Tag this bookmark</div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 14 }}>(optional)</div>
              {pickTags.length > 0 || allTags.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                  {pickTags.map(t => (
                    <button key={t} onClick={() => setPickTags(pickTags.filter(x => x !== t))} style={{ padding: '6px 14px', borderRadius: 999, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <Icon name="check" size={12} stroke={2.4} color="var(--on-clay)" />{t}</button>
                  ))}
                  {allTags.map(t => (
                    <button key={t} onClick={() => setPickTags([...pickTags, t])} style={{ padding: '6px 14px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-2)', fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>{t}</button>
                  ))}
                </div>
              ) : null}
              <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                <input value={newTag} onChange={e => setNewTag(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addNewTag(); }}
                  placeholder="New tag" style={{ flex: 1, minWidth: 0, height: 40, padding: '0 12px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface-2)', outline: 'none', fontSize: 14, fontWeight: 600, color: 'var(--ink)', fontFamily: 'var(--font-ui)' }} />
                <button onClick={addNewTag} disabled={!newTag.trim()} style={{ padding: '0 16px', height: 40, borderRadius: 11, border: 'none', background: newTag.trim() ? 'var(--clay)' : 'var(--surface-2)', color: newTag.trim() ? 'var(--on-clay)' : 'var(--ink-3)', fontWeight: 700, fontSize: 13, fontFamily: 'var(--font-ui)', cursor: newTag.trim() ? 'pointer' : 'default' }}>Add</button>
              </div>
              <button onClick={dismissTagPick} style={{ width: '100%', padding: '12px 0', borderRadius: 13, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)', fontWeight: 700, fontSize: 15, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>Done</button>
            </div>
          </React.Fragment>
        );
      })() : null}

      {/* narration control bar — appears while the chapter is being read aloud */}
      {narrateState !== 'idle' ? (
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 64, zIndex: 30, display: 'flex', justifyContent: 'center', padding: '0 16px', pointerEvents: 'none' }}>
          <div style={{ pointerEvents: 'auto', display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderRadius: 999, background: 'var(--clay)', color: 'var(--on-clay)', boxShadow: 'var(--shadow-lg)', animation: 'trinityRise .24s ease both', maxWidth: '100%' }}>
            <Icon name="headphones" size={18} color="#fff" />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, opacity: .85, fontWeight: 600 }}>Reading aloud</div>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{bname} {loc.chap}{narrateV ? ':' + narrateV : ''}</div>
            </div>
            <button onClick={toggleNarration} aria-label={narrateState === 'playing' ? 'Pause' : 'Resume'} style={{ width: 40, height: 40, borderRadius: 999, border: 'none', background: 'rgba(255,255,255,.22)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name={narrateState === 'playing' ? 'pause' : 'play'} size={18} color="#fff" /></button>
            <button onClick={stopNarration} aria-label="Stop" style={{ width: 40, height: 40, borderRadius: 999, border: 'none', background: 'rgba(255,255,255,.22)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="x" size={18} color="#fff" /></button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const navBtnStyle = {
  flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
  padding: '13px', borderRadius: 15, border: '1px solid var(--line)', background: 'var(--surface)',
  cursor: 'pointer', color: 'var(--ink-2)', fontWeight: 600, fontSize: 14, fontFamily: 'var(--font-ui)', boxShadow: 'var(--shadow)',
};

Object.assign(window, { ReadScreen, verseRefLabel, WordStudySheet, DefineSheet, OriginalWords });
