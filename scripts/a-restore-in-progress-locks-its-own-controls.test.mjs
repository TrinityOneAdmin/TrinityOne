// A RESTORE IN PROGRESS LOCKS ITS OWN CONTROLS. Owner: "nothing looked like it was happening at all".
// Run: node --test scripts/a-restore-in-progress-locks-its-own-controls.test.mjs
//
// While a restore ran, the file picker, the this/another-relay selector and the relay URL box all stayed live,
// so a steward could pick a different file or edit the target mid-restore. They are now disabled while
// restoreBusy, the section dims, and a "Restoring..." status line shows phase + done/total.
//
// Users of the changed code (rule 2): DashBackup is rendered by ONE caller (the console's Backup page tab in
// app/stew-dashboard.jsx); the change is local JSX inside it and touches no shared helper.
//
// POINT OF USE (rules 1 and 3): the REAL DashBackup is lifted from app/stew-dashboard.jsx, compiled by esbuild
// and RUN against a recording React (useState answers by declaration order, so restoreBusy can be forced).
// The rendered element tree is then inspected. Deleting a `disabled={restoreBusy}` from the screen fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { fnBody } from './test-slice.mjs';

const DASH = readFileSync(new URL('../app/stew-dashboard.jsx', import.meta.url), 'utf8');
const SRC = fnBody(DASH, 'function DashBackup() {', 'DashBackup');
const NAMES = [...SRC.matchAll(/const \[(\w+), \w+\] = React\.useState/g)].map((m) => m[1]);
const JS = transformSync(SRC, { loader: 'jsx', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment' }).code;

function render(state) {
  let i = 0;
  const React = {
    Fragment: 'frag',
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(9) }),
    useState: (init) => { const n = NAMES[i++]; return [n in state ? state[n] : (typeof init === 'function' ? init() : init), () => {}]; },
    useEffect: () => {}, useRef: () => ({ current: null }), useMemo: (f) => f(), useCallback: (f) => f,
  };
  const names = new Set(['React', 'window', 'document', 'localStorage', 'Icon', 'stewCapState']);
  const scope = new Proxy({}, {
    has: (_, k) => typeof k === 'string' && (!(k in globalThis) || names.has(k)),
    get: (_, k) => k === 'React' ? React : k === 'Icon' ? (() => null) : k === 'stewCapState' ? (() => ({ owner: true })) : k === 'window' ? { Steward: {} } : k === 'localStorage' ? { getItem: () => null, setItem() {} } : k === 'document' ? {} : undefined,
  });
  const DashBackup = new Function('__s', 'with(__s){ return (' + JS.trim().replace(/;$/, '') + '); }')(scope);
  return DashBackup();
}
const walk = (n, out = []) => { if (n && typeof n === 'object') { out.push(n); (n.children || []).forEach((c) => walk(c, out)); } return out; };
const text = (n) => walk(n).flatMap((x) => x.children || []).filter((c) => typeof c === 'string').join('');
const controls = (tree) => {
  const all = walk(tree);
  return {
    pick: all.find((n) => n.type === 'button' && /b\.json/.test(text(n))),
    seg: all.filter((n) => n.type === 'button' && /^(This relay|Another relay)$/.test(text(n))),
    url: all.find((n) => n.type === 'input' && n.props.placeholder === 'https://other-relay.example'),
  };
};
const OPEN = { restoreOpen: true, restoreFile: { name: 'b.json', bytes: new Uint8Array(1) }, restoreTarget: 'other', restoreUrl: 'https://x.example' };

test('names are found in order (the harness itself)', () => assert.ok(NAMES.includes('restoreBusy') && NAMES.includes('restoreProg')));

test('idle: the file picker, selector and URL box are live', () => {
  const c = controls(render({ ...OPEN, restoreBusy: false }));
  assert.ok(c.pick && c.url && c.seg.length === 2, 'controls not found - harness is blind');
  assert.ok(!c.pick.props.disabled && !c.url.props.disabled && c.seg.every((b) => !b.props.disabled));
});

test('restoring: the file picker, both selector buttons and the URL box are disabled', () => {
  const c = controls(render({ ...OPEN, restoreBusy: true, restoreProg: { phase: 'media', done: 3, total: 10 } }));
  assert.ok(c.pick && c.url && c.seg.length === 2, 'controls not found - harness is blind');
  assert.equal(c.pick.props.disabled, true, 'file picker still live mid-restore');
  assert.equal(c.url.props.disabled, true, 'relay URL still editable mid-restore');
  assert.ok(c.seg.every((b) => b.props.disabled === true), 'relay selector still live mid-restore');
});

test('restoring: a status line shows the phase and done/total; idle shows none', () => {
  const busy = text(render({ ...OPEN, restoreBusy: true, restoreProg: { phase: 'media', done: 3, total: 10 } }));
  assert.match(busy, /Restoring/);
  assert.match(busy, /media 3 of 10/);
  assert.doesNotMatch(text(render({ ...OPEN, restoreBusy: false })), /Keep this page open/);
});
