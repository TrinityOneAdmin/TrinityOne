// app/notif-popover.jsx is prepended into EVERY test that loads Today (~84 files) and is a classic script shared with ~45 others in the page.
// Two promises, both measured here:
//  1. its top level is INERT: loading it with nothing but React (no window), then again with `window: {}`, throws nothing and defines the names;
//  2. NO TOP-LEVEL NAME IT DECLARES IS DECLARED AGAIN in any other script of index.html. A duplicate const/let/class across classic scripts is a
//     SyntaxError in the browser that takes out the later script (screens-extras.jsx would go, and with it the Notifications page). Checked two ways:
//     (a) grep for top-level DECLARATIONS `^(const|let|var|function|class) NAME\b` in every other app/*.jsx;
//     (b) every script of index.html, in order, vendor included, concatenated and PARSED with vm.Script (the browser's own rule for the page).
//     The instrument is proved by planting a duplicate and watching it fail.
// Run: node --test scripts/the-notification-list-file-is-inert-and-declares-nothing-twice.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadScreen, compileScreen, miniReact } from './render-jsx-screen.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const FILE = 'app/notif-popover.jsx';
const NAMES = ['relTimeNotif', 'NOTIF_ICON', 'NOTIF_ACCENT', 'NOTIF_DOW', 'NOTIF_MON', 'notifWhen', 'NotifRow', 'notifReadNetSeen', 'notifItemsOf', 'notifOpenRow', 'NotifDetailBody', 'NotifSections'];

test('loaded with only React, and again with window:{}, the file throws nothing and does nothing', () => {
  const { React } = miniReact();
  const fns = ['notifItemsOf', 'notifOpenRow', 'NotifSections', 'NotifDetailBody', 'notifWhen', 'relTimeNotif'];
  const bare = loadScreen(FILE, fns, { React });
  assert.ok(fns.every(n => typeof bare[n] === 'function'));
  const win = {};
  loadScreen(FILE, fns, { React, window: win });
  assert.deepEqual(NAMES.filter(n => !/^NOTIF_(DOW|MON)$/.test(n) && !(n in win)), [], 'the guarded window assignment misses a name the page relies on');
});

const topLevelDecls = (src) => new Set([...src.matchAll(/^(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]));
const declsOf = (rel) => topLevelDecls(readFileSync(join(ROOT, rel), 'utf8'));

test('none of the names this file declares is declared at top level in any other app script (grep)', () => {
  const mine = declsOf(FILE);
  for (const n of NAMES) assert.ok(mine.has(n), n + ' is not declared in ' + FILE + ' (re-anchor)');
  const clashes = [];
  for (const f of readdirSync(join(ROOT, 'app')).filter(f => f.endsWith('.jsx') && 'app/' + f !== FILE)) {
    const d = declsOf('app/' + f);
    for (const n of mine) if (d.has(n)) clashes.push(f + ': ' + n);
  }
  assert.deepEqual(clashes, [], 'a top-level name is declared in two scripts');
});

// every local script of index.html in page order, the way the browser would run them
function pageScripts() {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const out = [];
  for (const m of html.matchAll(/<script\b([^>]*)>/g)) {
    const a = m[1], src = (a.match(/\bsrc="([^"]+)"/) || [])[1];
    if (!src || /^https?:/.test(src) || /type="module"/.test(a)) continue;
    const jsx = /\.jsx$/.test(src);
    out.push({ src, code: jsx ? compileScreen(src) : readFileSync(join(ROOT, src.split('?')[0]), 'utf8') });
  }
  return out;
}
// the page's rule: all classic scripts share ONE global lexical scope, so concatenate and parse (never run)
const parsePage = (scripts) => { try { new vm.Script(scripts.map(s => '/* ' + s.src + ' */\n' + s.code).join('\n;\n'), { filename: 'page.js' }); return null; } catch (e) { return e; } };

test('every script of index.html, in order, vendor included, parses as one page with no duplicate declaration', () => {
  const scripts = pageScripts();
  assert.ok(scripts.some(s => s.src === FILE) && scripts.some(s => s.src === 'app/screens-extras.jsx') && scripts.length > 40, 'the page list is not what this test expects: ' + scripts.length);
  assert.ok(scripts.findIndex(s => s.src === FILE) < scripts.findIndex(s => s.src === 'app/screens-today.jsx'), 'notif-popover.jsx must load before screens-today.jsx');
  const e = parsePage(scripts);
  assert.equal(e, null, 'the page does not parse: ' + (e && e.message));
});

test('the instrument: a planted duplicate (a second const NOTIF_DOW in screens-extras) is caught by the same parse', () => {
  const scripts = pageScripts();
  const i = scripts.findIndex(s => s.src === 'app/screens-extras.jsx');
  scripts[i] = { ...scripts[i], code: scripts[i].code + '\nconst NOTIF_DOW = [];\n' };
  const e = parsePage(scripts);
  assert.ok(e && /already been declared/.test(e.message), 'a planted duplicate parsed: this check cannot see duplicates (' + (e && e.message) + ')');
});
