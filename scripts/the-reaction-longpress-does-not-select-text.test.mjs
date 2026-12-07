// Long-pressing a reaction pill must not leave the Android WebView's native text selection running.
// Run: node --test scripts/the-reaction-longpress-does-not-select-text.test.mjs
//
// Point-of-use (CLAUDE.md rule 1): the REAL ReactionsRow is sliced from app/screens-chat.jsx, run, and its
// rendered pill's handlers are invoked. No text-matching of the source (rule 3).
// Users of ReactionsRow (rule 2): ONE caller, Bubble (app/screens-chat.jsx), once per message.
// The real WebView suppression is only confirmable on a device (rule 6); this proves the handlers do the work.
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
  const removeAllRanges = []; 
  const window = { getSelection: () => ({ removeAllRanges: () => removeAllRanges.push(1) }), Fellowship: { displayFor: () => ({ handle: 'x' }) } };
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
  return { pill, draw, timers, removeAllRanges, reacted, states };
}

test('pill pointerdown calls preventDefault (suppresses the native long-press selection)', () => {
  const { pill } = build();
  let prevented = 0;
  pill().props.onPointerDown({ preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
});

test('tap on the pill still reacts', () => {
  const { pill, reacted } = build();
  pill().props.onClick();
  assert.deepEqual(reacted, ['👍']);
});

test('when the long-press fires, the popover opens and any stray selection is cleared', () => {
  const { pill, draw, timers, removeAllRanges, states } = build();
  pill().props.onPointerDown({ preventDefault() {} });
  assert.equal(timers.length, 1);
  timers[0]();
  assert.equal(states[0], '👍', 'popover state set');
  assert.equal(removeAllRanges.length, 1, 'selection cleared');
  draw();
});
