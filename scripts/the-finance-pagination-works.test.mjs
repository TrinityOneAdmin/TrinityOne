// POINT-OF-USE (CLAUDE.md 1 & 3): with more than 50 transactions the list paginates (Page 1 of 2, Next shows page 2).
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
  for (let i = 1; i <= 55; i++) {
    const memo = 'gift' + String(i).padStart(3, '0');
    FL.post(b, { date: '2026-01-01', memo, postings: [{ account: 'bank', dir: 'dr', amount: 100 + i }, { account: 'giving', fund: 'general', dir: 'cr', amount: 100 + i }] });
  }
  return FL.bookToDocs(b);
}
const txList = (tree) => nodes(tree).find(n => n.props && 'data-fin-tx-list' in n.props);
const has = (tree, s) => texts(tree).some(t => t.includes(s));
const txHas = (tree, s) => { const tl = txList(tree); return tl ? has(tl, s) : false; };
const nextBtn = (tree) => nodes(tree).find(n => n.type === 'button' && (n.kids || []).includes('Next'));

test('55 transactions paginate: Page 1 of 2, then Next shows the remaining 5', () => {
  const h = setup(); h.feed(bookDocs());
  assert.ok(nodes(h.tree).some(n => n.props && 'data-fin-tx-pagination' in n.props), 'no pagination controls');
  assert.ok(texts(h.tree).join('').includes('Page 1 of 2'), 'not on Page 1 of 2');
  assert.ok(txHas(h.tree, 'gift055') && txHas(h.tree, 'gift006'), 'page 1 should hold the newest 50 (gift055..gift006)');
  assert.ok(!txHas(h.tree, 'gift005'), 'page 1 shows an entry that belongs on page 2');
  nextBtn(h.tree).props.onClick();
  h.draw();
  assert.ok(texts(h.tree).join('').includes('Page 2 of 2'), 'Next did not reach page 2');
  assert.ok(txHas(h.tree, 'gift005') && txHas(h.tree, 'gift001'), 'page 2 missing the oldest entries');
  assert.ok(!txHas(h.tree, 'gift055'), 'page 2 still shows page-1 entries');
});
