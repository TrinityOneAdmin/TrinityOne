// POINT-OF-USE (CLAUDE.md 1 & 3): an account name in the Reports tab is a button that jumps to Transactions
// filtered by that account. Renders the REAL DashFinanceBook through scripts/console-screens.mjs.
// Callers of the sliced code: app/stew-finance.jsx (DashFinanceBook, reports tab).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConsole, fakeReact, fakeBrowser, fakeSteward, nodes, texts } from './console-screens.mjs';

import * as _ledger from '../src/finance-ledger.mjs';
import * as _store from '../src/finance-store.mjs';
import * as _statement from '../src/finance-statement.mjs';
import * as _import from '../src/finance-import.mjs';
const FL = { ..._ledger, ..._store, ..._statement, ..._import };

const toItems = (docs) => docs.map(d => {
  if (d.t === 'settings') return { ...d, id: 'settings' };
  if (d.t === 'account') return { ...d, id: 'account:' + d.id };
  if (d.t === 'fund') return { ...d, id: 'fund:' + d.id };
  if (d.t === 'journal') return { ...d, id: 'journal:' + d.seq };
  return d;
});

function setup() {
  const fr = fakeReact();
  let encSubCb = null;
  const tabs = [];
  const Steward = fakeSteward({
    actingChurch: '',
    encSubscribe: (_p, cb) => { encSubCb = cb; return () => {}; },
    encPublish: async () => true,
    relayAuthed: () => true,
  });
  const { window } = fakeBrowser({ Steward });
  window.FinanceLedger = FL;
  const mods = loadConsole({ React: fr.React, window, expr: '{ DashFinanceBook }' });
  let tree = null;
  const draw = () => { fr.reset(); tree = mods.DashFinanceBook({ finTab: 'reports', setFinTab: t => tabs.push(t) }); fr.flush(); return tree; };
  const feed = (docs) => { if (!encSubCb) draw(); assert.ok(encSubCb, 'encSubscribe not wired'); encSubCb(toItems(docs)); draw(); };
  return { tabs, draw, feed, get tree() { return tree; } };
}

function bookDocs() {
  const y = new Date().getFullYear();
  const b = FL.createBook({ baseCurrency: 'GBP', decimals: 2 });
  FL.addAccount(b, { id: 'bank', code: '1000', name: 'Bank', type: 'asset' });
  FL.addAccount(b, { id: 'tithes', code: '4000', name: 'Tithes', type: 'income' });
  FL.addAccount(b, { id: 'utilities', code: '5000', name: 'Utilities', type: 'expense' });
  FL.post(b, { date: y + '-01-02', memo: 'Sunday offering', postings: [{ account: 'bank', dir: 'dr', amount: 50000 }, { account: 'tithes', fund: 'general', dir: 'cr', amount: 50000 }] });
  FL.post(b, { date: y + '-01-03', memo: 'Electric bill', postings: [{ account: 'utilities', fund: 'general', dir: 'dr', amount: 12000 }, { account: 'bank', dir: 'cr', amount: 12000 }] });
  return FL.bookToDocs(b);
}
const has = (tree, s) => texts(tree).some(t => t.includes(s));

test('clicking an account name in the report navigates to the transactions tab', () => {
  const h = setup(); h.feed(bookDocs());
  const btn = nodes(h.tree).find(n => n && n.type === 'button' && texts(n).join('') === 'Tithes');
  assert.ok(btn, 'an income account name in the report should be a clickable button');
  btn.props.onClick({ stopPropagation() {}, preventDefault() {} });
  assert.ok(h.tabs.includes('transactions'), 'click should switch to the transactions tab');
});

test('the report shows statement section headers and a Print button', () => {
  const h = setup(); h.feed(bookDocs());
  assert.ok(has(h.tree, 'Income'), 'no Income heading');
  assert.ok(has(h.tree, 'Expenditure'), 'no Expenditure heading');
  assert.ok(has(h.tree, 'Total expenditure'));
  assert.ok(nodes(h.tree).some(n => n && n.type === 'button' && texts(n).join('') === 'Print'), 'no Print button');
});
