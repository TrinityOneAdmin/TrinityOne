// Long-pressing a reaction pill must not start the Android WebView's native text selection.
// Run: node --test scripts/the-reaction-longpress-does-not-select-text.test.mjs
//
// WHY CSS, not JS: React attaches touch/pointer listeners PASSIVELY, so e.preventDefault() in an
// onPointerDown is a no-op in the WebView (see the swipe notes in app/screens-chat.jsx and app/reply-kit.jsx:
// "preventDefault() cannot do this job — the CSS has to"). The lever is `user-select`, and the Android
// System WebView honours the -webkit- prefixed form; the one working example at app/screens-today.jsx:647
// pairs userSelect + WebkitUserSelect for exactly this reason. So the pill, the who-reacted popover, and the
// reactions-row container must each carry WebkitUserSelect:'none'.
//
// Point-of-use (CLAUDE.md rules 1 & 3): the REAL ReactionsRow is sliced from app/screens-chat.jsx, run, and
// the RENDERED element's style is read — no text-matching of the source. If the -webkit- prefix is dropped,
// test 1 reds. Users of ReactionsRow (rule 2): ONE caller, Bubble (app/screens-chat.jsx), once per message.
// The real WebView suppression is only confirmable on a device (rule 6); this locks the CSS in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { fnBody } from './test-slice.mjs';

const CHAT = readFileSync(new URL('../app/screens-chat.jsx', import.meta.url), 'utf8');
const jsx = (src) => transformSync(src, { loader: 'jsx', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Frag' }).code;
const h = (type, p, ...kids) => ({ type, props: { ...(p || {}), children: kids.flat(Infinity) } });
const flat = (n, out = []) => { if (Array.isArray(n)) n.forEach(x => flat(x, out)); else if (n && typeof n === 'object') { out.push(n); flat(n.props.children, out); } return out; };

function build() {
  const states = []; let idx = 0; const timers = [];
  const React = { Fragment: 'Frag',
    useState(init) { const i = idx++; if (i >= states.length) states.push(init);
      return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v; }]; },
    useEffect() {}, useRef: (v) => ({ current: v }) };
  const window = { getSelection: () => null, Fellowship: { displayFor: () => ({ handle: 'x' }) } };
  const setTimeout_ = (fn) => { timers.push(fn); return timers.length; };
  const scope = { React, h, Frag: 'Frag', useC: React.useState, useCR: React.useRef, Icon: () => null, window,
    setTimeout: setTimeout_, clearTimeout: () => {}, REACT_EMOJIS: [], ReactionWho: () => null };
  const names = Object.keys(scope);
  const mod = new Function(...names, jsx(fnBody(CHAT, 'function ReactionsRow(', 'ReactionsRow')) + '\nreturn ReactionsRow;')(...names.map(n => scope[n]));
  const reacted = [];
  const props = { summary: [{ emoji: '👍', count: 3, mine: false }], onReact: (e) => reacted.push(e), pickerOpen: false,
    onOpenPicker() {}, live: true, me: false, reactors: { pk: { content: '👍', ts: 1 } } };
  const draw = () => { idx = 0; return mod(props); };
  const pill = () => flat(draw()).find(n => n.type === 'button' && n.props.onPointerDown);
  return { pill, draw, timers, reacted, states };
}

test('the reaction pill carries WebkitUserSelect:none (the -webkit- prefix the WebView needs to suppress long-press selection)', () => {
  const { pill } = build();
  const st = pill().props.style;
  assert.equal(st.userSelect, 'none', 'pill userSelect');
  assert.equal(st.WebkitUserSelect, 'none', 'pill is MISSING the -webkit- prefix — the WebView will still select on long-press');
});

test('the reactions-row container is a no-select zone (a press just off a pill cannot start selection)', () => {
  const { draw } = build();
  assert.equal(draw().props.style.WebkitUserSelect, 'none', 'row container missing WebkitUserSelect:none');
});

test('tap on the pill still reacts', () => {
  const { pill, reacted } = build();
  pill().props.onClick();
  assert.deepEqual(reacted, ['👍']);
});

test('a long-press still opens the who-reacted popover (the feature is intact)', () => {
  const { pill, timers, states } = build();
  pill().props.onPointerDown();
  assert.equal(timers.length, 1, 'long-press timer armed');
  timers[0]();
  assert.equal(states[0], '👍', 'popover opened for the pressed emoji');
});
