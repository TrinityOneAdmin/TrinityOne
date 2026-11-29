// POINT-OF-USE (CLAUDE.md 1 & 3): typing in the transactions search box narrows the rendered rows.
// Renders the REAL DashFinanceBook through scripts/console-screens.mjs and reads the rendered tree.
// Callers of the sliced code: app/stew-finance.jsx (DashFinanceBook).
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
  const pub = [];
  let encSubCb = null;
  const Steward = fakeSteward({
    actingChurch: '',
    encSubscribe: (_p, cb) => { encSubCb = cb; return () => {}; },
    encPublish: async (d, body) => { pub.push({ d, body }); return true; },
    relayAuthed: () => true,
  });
  const { window } = fakeBrowser({ Steward });
  window.FinanceLedger = FL;
  const mods = loadConsole({ React: fr.React, window, expr: '{ DashFinanceBook }' });
  let tree = null;
  const draw = () => { fr.reset(); tree = mods.DashFinanceBook(); fr.flush(); return tree; };
  const feed = (docs) => { if (!encSubCb) draw(); assert.ok(encSubCb, 'encSubscribe not wired'); encSubCb(toItems(docs)); draw(); };
  return { fr, pub, window, draw, feed, get tree() { return tree; } };
}


function bookDocs() {
  const b = FL.createBook({ baseCurrency: 'GBP', decimals: 2 });
  FL.addAccount(b, { id: 'bank', code: '1000', name: 'Bank', type: 'asset' });
  FL.addAccount(b, { id: 'giving', code: '4000', name: 'Giving', type: 'income' });
  FL.addAccount(b, { id: 'rent', code: '5000', name: 'Rent', type: 'expense' });
  FL.post(b, { date: '2026-01-01', memo: 'sunday offering', postings: [{ account: 'bank', dir: 'dr', amount: 5000 }, { account: 'giving', fund: 'general', dir: 'cr', amount: 5000 }] });
  FL.post(b, { date: '2026-01-02', memo: 'hall hire january', postings: [{ account: 'rent', fund: 'general', dir: 'dr', amount: 1234 }, { account: 'bank', dir: 'cr', amount: 1234 }] });
  FL.post(b, { date: '2026-01-03', memo: 'youth donation', postings: [{ account: 'bank', dir: 'dr', amount: 700 }, { account: 'giving', fund: 'general', dir: 'cr', amount: 700 }] });
  return FL.bookToDocs(b);
}
const txList = (tree) => nodes(tree).find(n => n.props && 'data-fin-tx-list' in n.props);
const has = (tree, s) => texts(tree).some(t => t.includes(s));
const txHas = (tree, s) => { const tl = txList(tree); return tl ? has(tl, s) : false; };
const searchBox = (tree) => nodes(tree).find(n => n.type === 'input' && n.props.type === 'text' && /Search/.test(n.props.placeholder || ''));

test('typing a memo in the search box leaves only the matching transaction on screen', () => {
  const h = setup(); h.feed(bookDocs());
  assert.ok(nodes(h.tree).some(n => n.props && 'data-fin-tx-filters' in n.props), 'no filter bar rendered');
  for (const m of ['sunday offering', 'hall hire january', 'youth donation']) assert.ok(txHas(h.tree, m), m + ' missing before search');
  const box = searchBox(h.tree);
  assert.ok(box, 'no search input');
  box.props.onChange({ target: { value: 'hall hire' } });
  h.draw();
  assert.ok(txHas(h.tree, 'hall hire january'), 'the matching row vanished');
  assert.ok(!txHas(h.tree, 'sunday offering'), 'a non-matching row is still showing');
  assert.ok(!txHas(h.tree, 'youth donation'), 'a non-matching row is still showing');
});

test('a search that matches nothing says so', () => {
  const h = setup(); h.feed(bookDocs());
  searchBox(h.tree).props.onChange({ target: { value: 'zzzzqqq' } });
  h.draw();
  assert.ok(has(h.tree, 'No transactions match your filters.'));
  assert.ok(!has(h.tree, 'No transactions yet'));
});
