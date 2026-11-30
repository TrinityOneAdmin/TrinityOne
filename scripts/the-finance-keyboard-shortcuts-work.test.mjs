// POINT-OF-USE (CLAUDE.md 1 & 3): the finance keyboard shortcuts work on the REAL DashFinanceBook.
//   Run: node --test scripts/the-finance-keyboard-shortcuts-work.test.mjs
// Renders the shipped component through scripts/console-screens.mjs, fires real keydown events at window, and
// asserts on the rendered tree (Record dialog mounted, shortcuts overlay mounted), never on .jsx text.
// Callers of the sliced code: app/stew-finance.jsx (DashFinanceBook).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConsole, fakeReact, fakeBrowser, fakeSteward, nodes } from './console-screens.mjs';

const FL = new Function(readFileSync(new URL('../vendor/finance-ledger.js', import.meta.url), 'utf8') + '\nreturn FinanceLedger;')();

function setup() {
  const fr = fakeReact();
  let encSubCb = null;
  const Steward = fakeSteward({ actingChurch: '', pubkey: '', encSubscribe: (_p, cb) => { encSubCb = cb; return () => {}; }, encPublish: async () => true, relayAuthed: () => true });
  const { window } = fakeBrowser({ Steward });
  window.FinanceLedger = FL;
  const mods = loadConsole({ React: fr.React, window, expr: '{ DashFinanceBook }' });
  let tree = null;
  const draw = () => { fr.reset(); tree = mods.DashFinanceBook(); fr.flush(); return tree; };
  draw();
  const b = FL.createBook({ baseCurrency: 'GBP', decimals: 2 });
  FL.addAccount(b, { id: 'bank', code: '1000', name: 'Bank', type: 'asset' });
  FL.addAccount(b, { id: 'giving', code: '4000', name: 'Giving', type: 'income' });
  assert.ok(encSubCb, 'encSubscribe not wired');
  encSubCb(FL.bookToDocs(b).map(d => d.t === 'settings' ? { ...d, id: 'settings' } : d.t === 'account' ? { ...d, id: 'account:' + d.id } : d.t === 'fund' ? { ...d, id: 'fund:' + d.id } : d.t === 'journal' ? { ...d, id: 'journal:' + d.seq } : d));
  draw();
  return { window, draw, get tree() { return tree; } };
}
const key = (h, k, target = {}) => { h.window.dispatch('keydown', { key: k, target, preventDefault() {}, metaKey: false, ctrlKey: false }); h.draw(); };
const hasText = (tree, t) => nodes(tree).some(n => n && n.kids && n.kids.some(k => k === t));
const hasRecord = (tree) => nodes(tree).some(n => typeof n.type === 'function' && n.type.name === 'BooksRecord');

test('pressing N opens the Record Transaction dialog', () => {
  const h = setup();
  assert.equal(hasRecord(h.tree), false);
  key(h, 'n');
  assert.equal(hasRecord(h.tree), true);
});

test('N typed into an input does not open the dialog', () => {
  const h = setup();
  key(h, 'n', { tagName: 'INPUT' });
  assert.equal(hasRecord(h.tree), false);
});

test('ArrowRight advances to the next tab, ArrowLeft goes back', () => {
  const h = setup();
  const tabStrip = () => nodes(h.tree).find(n => typeof n.type === 'function' && n.type.name === 'FinTabStrip');
  assert.equal(tabStrip().props.tab, 'transactions', 'default tab should be transactions');
  key(h, 'ArrowRight');
  assert.equal(tabStrip().props.tab, 'reports', 'ArrowRight from transactions should go to reports');
  key(h, 'ArrowLeft');
  assert.equal(tabStrip().props.tab, 'transactions', 'ArrowLeft from reports should go back to transactions');
});

test('pressing ? shows the shortcuts overlay and ? again hides it', () => {
  const h = setup();
  assert.equal(hasText(h.tree, 'Keyboard shortcuts'), false);
  key(h, '?');
  assert.equal(hasText(h.tree, 'Keyboard shortcuts'), true);
  key(h, '?');
  assert.equal(hasText(h.tree, 'Keyboard shortcuts'), false);
});
