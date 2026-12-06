// Shared fixture: the REAL CommentaryPanel (app/screens-read.jsx) drawn through the repo's mini-React, with
// engine.js's OWN parseRef / BOOK_NAMES / bookName lifted (not re-written). Not a test file.
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';
import { loadScreen, miniReact } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const ENGINE = readFileSync(ROOT + 'engine.js', 'utf8');
export const engineRefs = (() => {
  const preamble = ENGINE.slice(ENGINE.indexOf('const BOOK_NAMES = ['), ENGINE.indexOf('function parseRef(str){'));
  const src = preamble + fnBody(ENGINE, 'function parseRef(str){') + '\nreturn { BOOK_NAMES, bookName, parseRef };';
  return new Function(src)();
})();

const Stub = n => { const f = function () { return null; }; Object.defineProperty(f, 'name', { value: n }); return f; };

export function panel({ commentary = [], commList = [], xrList = [], loc = { book: 43, chap: 3 }, verseText = {} } = {}) {
  const gotoCalls = [];
  const { React, draw } = miniReact();
  const { Icon } = loadScreen('app/icons.jsx', ['Icon'], { React, window: {} });
  const win = {
    Bible: {
      ...engineRefs,
      getCommentary: () => commentary, commentaryList: () => commList, subscribe: () => () => {},
      crossrefList: () => xrList, getCrossRefs: () => ({}), crossrefLicense: () => '',
      refKey: (l, v) => l.book + '.' + l.chap + '.' + v,
      getVerses: (book, chap) => verseText[book + '.' + chap] || [],
    },
    sanitizeHtml: h => h, innerWidth: 360,
  };
  const globals = {
    React, window: win, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null },
    navigator: { userAgent: '', clipboard: null }, location: { search: '' },
    setTimeout, clearTimeout, setInterval, clearInterval, console, URLSearchParams,
    SpeechSynthesisUtterance: class {},
    Icon, cx: (...a) => a.filter(Boolean).join(' '),
    lsGet: (k, d) => d, lsSet: () => {},
    useTrinityAudio: () => ({ track: null, playing: false }),
    Overlay: Stub('Overlay'), ReadPlansTabs: Stub('ReadPlansTabs'),
    BottomSheet: ({ open, children }) => (open ? React.createElement('div', {}, children) : null),
    Sheet: Stub('Sheet'), Modal: Stub('Modal'), Pill: Stub('Pill'), Row: Stub('Row'),
    IconBtn: Stub('IconBtn'), Halo: Stub('Halo'), SectionLabel: Stub('SectionLabel'),
  };
  const screen = loadScreen('app/screens-read.jsx', ['CommentaryPanel', 'linkifyCommentaryRefs'], globals);
  const ctx = { notes: {}, setNote() {}, gotoRef: (book, chap, verse) => gotoCalls.push({ book, chap, verse }), version: 'BSB' };
  const props = { loc, label: engineRefs.bookName(loc.book) + ' ' + loc.chap, open: true, onClose() {}, ctx, docked: true };
  const render = () => draw(screen.CommentaryPanel, props);
  render();                      // effects run, state set
  return { tree: render(), render, gotoCalls, win, linkify: screen.linkifyCommentaryRefs };
}
