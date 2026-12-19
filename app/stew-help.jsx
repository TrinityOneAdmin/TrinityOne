// stew-help.jsx — in-app Help for the STEWARD CONSOLE (steward.html).
//
// Until 2026-09-07 the console shipped no help at all: index.html loads help-data / help-illustrations /
// screens-help / screens-help-main, steward.html loaded none of them, and the only guidance a steward could
// reach was two links out to STEWARD-GUIDE.md on GitHub. This is the smallest useful version: article copy
// from the one shared source (app/help-data.jsx — so a sentence fixed there is fixed everywhere), the same
// block renderer, text-size stepper and read-aloud (app/screens-help.jsx), shown in a console dialog.
// The articles it asks for are now mostly the console's OWN — see the note over STEW_HELP_IDS below.
//
// Deliberately NOT loaded: app/screens-help-main.jsx. Its BackupWalkthrough reads window.TrinityIdentity,
// which the console does not have.
//
// The file MUST be named stew-*.jsx: scripts/sync-web.sh strips app/stew-*.js out of the member web build,
// and scripts/build-steward-apk.sh derives the steward APK's file list from steward.html, so the name is
// what makes packaging work without a list to maintain.
//
// Globals this file takes from elsewhere (all loaded before it in steward.html):
//   React, Icon (icons.jsx), useStewDialog (stew-modal.jsx),
//   window.HelpData (help-data.jsx), window.HelpIllo (help-illustrations.jsx),
//   window.HelpBlock / window.useReadAloud / window.TextSizeStepper / window.articleToSpeech (screens-help.jsx).
// Top-level names DECLARED here — kept unique across the console's single global scope on purpose (a
// duplicate top-level name in classic scripts blanks the whole app): STEW_HELP_IDS, stewHelpArticles,
// StewardHelp, StewHelpButton, StewHelpLink.

// The console-relevant articles, in reading order, by id. An id that is not in HelpData is skipped rather
// than rendered blank — and scripts/steward-help.test.mjs asserts every one of these resolves.
//
// SIX OF THESE ARE THE CONSOLE'S OWN (2026-09-08). The first version of this file listed the MEMBER articles
// verbatim — 'words', 'restore', 'steward', 'scams', 'family-safety', 'giving-records' — under a line
// promising "the same words your members can read in their app". Sharing the words is worth having and two
// still do it: 'console' and 'how-it-works' are the same subject whoever is reading. The other six are
// addressed to a member and a steward reads them as being about the CHURCH, which is a different object with
// different consequences. 'words' is the clearest: a member who loses theirs loses one account; a steward who
// loses the church's has no church to go back to, and no way to move it onto a new key. 'restore' also named
// a member Help button that does not exist in this console, and 'steward' ("Help from a steward") is written
// to the person being helped — who, here, is the reader's member, not the reader.
const STEW_HELP_IDS = ['console', 'console-relay', 'console-high-risk-relays', 'console-giving-records', 'console-care', 'console-family-safety', 'console-checkin', 'console-import', 'console-steward', 'console-words', 'console-restore', 'console-scams', 'how-it-works'];

function stewHelpArticles() {
  const all = (window.HelpData && Array.isArray(window.HelpData.articles)) ? window.HelpData.articles : [];
  return STEW_HELP_IDS.map(id => all.find(a => a && a.id === id)).filter(a => a && Array.isArray(a.blocks));
}

// The dialog. CkModal's shape (stew-dashboard.jsx): dimmed backdrop closes on click, the PANEL carries
// role=dialog + the useStewDialog ref (Escape closes the topmost dialog, Tab is trapped, focus returns to
// the trigger). Two views inside: the list of guides, and one guide open.
// `initialId` OPENS ONE GUIDE STRAIGHT AWAY (2026-09-10), which is what StewHelpLink below is for. It
// defaults to null, so StewHelpButton's call is unchanged and still lands on the list of guides. The Back
// control is unaffected: a deep-linked guide still has the whole list one tap behind it.
function StewardHelp({ onClose, initialId }) {
  const dlgRef = useStewDialog(onClose);
  const [openId, setOpenId] = React.useState(initialId || null);
  const [scale, setScale] = React.useState(1);
  const ra = window.useReadAloud ? window.useReadAloud() : { supported: false, speaking: false, speak() {}, stop() {} };
  const articles = stewHelpArticles();
  const article = openId ? articles.find(a => a.id === openId) : null;
  // Hardware back on the phone closes the dialog — the console's dialog stack (stew-modal.jsx _stewBackSync,
  // through useStewDialog above) — and the browser's Back does too (popstate), so a steward is never trapped
  // behind a guide with no way out but the X.
  React.useEffect(() => {
    try { history.pushState({ stewhelp: 1 }, ''); } catch (e) {}
    const onPop = () => onClose();
    window.addEventListener('popstate', onPop);
    return () => { window.removeEventListener('popstate', onPop); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const back = () => { ra.stop(); setOpenId(null); };
  const Illo = window.HelpIllo;
  const HelpBlock = window.HelpBlock;
  const Stepper = window.TextSizeStepper;
  const fs = scale;
  return (
    <div onClick={onClose} style={{ position: 'fixed', overflowY: 'auto', inset: 0, zIndex: 200, display: 'flex', alignItems: 'safe center', justifyContent: 'center', padding: 18, background: 'color-mix(in oklab, var(--ink) 34%, transparent)', backdropFilter: 'blur(3px)', animation: 'lumenFade .18s ease both' }}>
      <div ref={dlgRef} role="dialog" aria-modal="true" aria-label="Help" tabIndex={-1} onClick={e => e.stopPropagation()} style={{ width: 640, maxWidth: '100%', maxHeight: '92%', display: 'flex', flexDirection: 'column', borderRadius: 22, background: 'var(--paper)', border: '1px solid var(--line)', boxShadow: '0 24px 70px rgba(0,0,0,.28)', overflow: 'hidden', animation: 'lumenScale .22s cubic-bezier(.2,.8,.3,1.1) both' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px 6px' }}>
          {article ? (
            <button onClick={back} aria-label="Back to all guides" title="Back to all guides" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, minWidth: 40, minHeight: 40, boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}><Icon name="chevL" size={16} /></button>
          ) : null}
          <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 18, margin: 0, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{article ? article.title : 'Help'}</h2>
          {Stepper ? <Stepper scale={scale} setScale={setScale} /> : null}
          <button onClick={onClose} aria-label="Close help" title="Close" style={{ border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: 9, minWidth: 40, minHeight: 40, boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}><Icon name="x" size={14} /></button>
        </div>
        <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 18px 22px' }}>
          {article ? (
            <div>
              <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 14 }}>
                {Illo ? <Illo name={article.illo} size={72} /> : null}
                <p style={{ fontFamily: 'var(--font-read)', fontSize: 17 * fs, lineHeight: 1.5, color: 'var(--ink-2)', margin: 0 }}>{article.summary}</p>
              </div>
              {ra.supported ? (
                <button onClick={() => ra.speaking ? ra.stop() : ra.speak(window.articleToSpeech ? window.articleToSpeech(article) : article.title)}
                  aria-pressed={ra.speaking} title={ra.speaking ? 'Stop reading aloud' : 'Read this guide aloud'}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 7, marginBottom: 16, padding: '8px 13px', borderRadius: 999, border: '1px solid var(--line)', background: ra.speaking ? 'var(--clay)' : 'var(--surface)', color: ra.speaking ? 'var(--on-clay)' : 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                  <Icon name={ra.speaking ? 'x' : 'play'} size={15} color="currentColor" /> {ra.speaking ? 'Stop' : 'Read aloud'}</button>
              ) : null}
              {article.blocks.map((b, i) => <HelpBlock key={i} b={b} fs={fs} />)}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <p style={{ fontFamily: 'var(--font-read)', fontSize: 16 * fs, lineHeight: 1.5, color: 'var(--ink-2)', margin: '0 0 8px' }}>Short guides to running your church on TrinityOne. Written for the person at this desk: the church key in your hands is not the same thing as a member’s own account, and the two go wrong in very different ways.</p>
              {articles.map(a => (
                <button key={a.id} onClick={() => setOpenId(a.id)} data-help-id={a.id} style={{ display: 'flex', alignItems: 'center', gap: 13, padding: '12px 14px', borderRadius: 14, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', textAlign: 'left', fontFamily: 'var(--font-ui)' }}>
                  {Illo ? <Illo name={a.illo} size={44} /> : null}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 15 * fs, color: 'var(--ink)' }}>{a.title}</div>
                    <div style={{ fontSize: 13 * fs, color: 'var(--ink-3)', lineHeight: 1.4, marginTop: 2 }}>{a.summary}{a.minutes ? ' · ' + a.minutes + ' min' : ''}</div>
                  </div>
                  <Icon name="chevR" size={16} color="var(--ink-3)" />
                </button>
              ))}
              {/* REPLAY THE CONSOLE TOUR (app/stew-tour.jsx). Closes Help first; the tour waits for this dialog
                  to be gone before it shows. Absent where the tour file is not loaded. */}
              {typeof window.stewTourStart === 'function' ? (
                <button onClick={() => { onClose(); try { window.stewTourStart('replay'); } catch (e) {} }} data-help-tour="replay"
                  style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 7, marginTop: 6, padding: '9px 13px', minHeight: 40, borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 13.5 * fs, cursor: 'pointer' }}>
                  <Icon name="play" size={14} color="currentColor" /> Take the tour again
                </button>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// The ONE entry point: a Help button that mounts the dialog above. Two shapes, one control.
//
// `compact` IS THE PHONE. On the desktop sidebar this is a labelled row under the identity switcher, which is
// what it has always been. On a 360px phone that row sat full-width and ALONE between the church card and the
// nav, and measured 35px of button plus 9px of gap plus its own 14px bottom margin — 58px of a 730px screen
// spent on one word, in a header that was already eating 309px before any content (UI audit 2026-09-15,
// finding 2). Compact puts the same button in the header row beside Invite code and New post, where there was
// horizontal room going spare.
//
// WHAT DOES NOT CHANGE: the onClick, the dialog it opens, the `title`, and — load-bearing — the accessible
// name. It is `aria-label="Help"` in both shapes, because that is the only name a compact icon button has,
// and scripts/app-boots.test.mjs presses this control by looking that name up.
//
// ⚠ 44px, AND THAT NUMBER IS NOT DECORATION. The first version of this shape measured 35 x 31px — shorter
// than the nav pills the same commit REFUSED to shrink from 32px to 29px on the grounds that a touch target
// must not get smaller. An audit put those two facts side by side. This repo already has the standard,
// browser-measured, in scripts/verse-of-the-day-starts-minimised.test.mjs: "under the 44px a thumb needs".
// Help is the only control that opens the guides, so it meets it. Its three neighbours in that header row
// (Invite code, New post, the settings avatar) measure 31-32px and are UNCHANGED and pre-existing — they are
// not this branch's to fix, and they are recorded here so the next person does not have to re-measure.
function StewHelpButton({ compact = false }) {
  const [open, setOpen] = React.useState(false);
  return (
    <React.Fragment>
      {compact
        ? <button onClick={() => setOpen(true)} aria-label="Help" title="Guides to running your church on TrinityOne"
            className="sk-btn sk-btn--ghost" style={{ padding: '8px 10px', fontSize: 13, minHeight: 44, minWidth: 44 }}>
            <Icon name="book" size={15} color="currentColor" />
          </button>
        : <button data-tour="help" onClick={() => setOpen(true)} aria-label="Help" title="Guides to running your church on TrinityOne" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--ink-2)', cursor: 'pointer', textAlign: 'left', fontWeight: 600, fontSize: 13.5, fontFamily: 'var(--font-ui)', marginBottom: 14 }}>
            <Icon name="book" size={16} color="var(--ink-3)" /> Help
          </button>}
      {open ? <StewardHelp onClose={() => setOpen(false)} /> : null}
    </React.Fragment>
  );
}
// A DEEP LINK TO ONE GUIDE, FROM THE SCREEN THAT GUIDE IS ABOUT.
//
// This is what the console offers in place of a standing explainer, and it arrived with the check-in copy cut
// of 2026-09-10 (owner: *"we need to cut down on the instructional copy in the ui itself. Use tool tips and
// help docs for this kind of information imo."*). The pattern is: one short true sentence where the work
// happens, and the whole story one tap away.
//
// ⚠ IT IS A REAL BUTTON WITH VISIBLE TEXT, and not a `title` tooltip. A tooltip is invisible on a touch
// screen and to a screen reader, and this console has already paid for that once — the pickup code beside a
// child's name was labelled by `title` alone, and a safeguarding lead reading that row said "I couldn't tell
// which one is 'the' pickup code — I'd have read 9079 to a parent, but I was guessing." Anything a steward
// actually needs is on the screen; the tooltip only names the destination.
function StewHelpLink({ id, label }) {
  const [open, setOpen] = React.useState(false);
  return (
    <React.Fragment>
      <button onClick={() => setOpen(true)} title={'Open the guide: ' + label}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: 'none', background: 'none', padding: 0, cursor: 'pointer',
          color: 'var(--clay-ink)', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 'inherit', textDecoration: 'underline', textAlign: 'left' }}>
        <Icon name="book" size={13} color="currentColor" /> {label}
      </button>
      {open ? <StewardHelp initialId={id} onClose={() => setOpen(false)} /> : null}
    </React.Fragment>
  );
}
window.StewardHelp = StewardHelp;
window.StewHelpButton = StewHelpButton;
window.StewHelpLink = StewHelpLink;
