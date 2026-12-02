// POINT-OF-USE (CLAUDE.md 1 & 3): the finance summary shows four stat tiles, each with a "Year to date" label.
//   Run: node --test scripts/the-finance-stat-tiles-have-trend-labels.test.mjs
// Renders the REAL DashFinanceBook through scripts/console-screens.mjs and reads the rendered tree (never the .jsx text).
// Callers of the sliced code: app/stew-finance.jsx (DashFinanceBook summary).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConsole, fakeReact, fakeBrowser, fakeSteward, nodes } from './console-screens.mjs';

const FL = new Function(readFileSync(new URL('../vendor/finance-ledger.js', import.meta.url), 'utf8') + '\nreturn FinanceLedger;')();
const toItems = (docs) => docs.map(d => {
  if (d.t === 'settings') return { ...d, id: 'settings' };
  if (d.t === 'account') return { ...d, id: 'account:' + d.id };
  if (d.t === 'fund') return { ...d, id: 'fund:' + d.id };
  if (d.t === 'journal') return { ...d, id: 'journal:' + d.seq };
  return d;
});

test('the four summary stat tiles each carry a data-fin-trend label', () => {
  const fr = fakeReact();
  let encSubCb = null;
  const Steward = fakeSteward({ actingChurch: '', pubkey: '', encSubscribe: (_p, cb) => { encSubCb = cb; return () => {}; }, encPublish: async () => true, relayAuthed: () => true });
  const { window } = fakeBrowser({ Steward });
  window.FinanceLedger = FL;
  const mods = loadConsole({ React: fr.React, window, expr: '{ DashFinanceBook }' });
  let tree = null;
  const draw = () => { fr.reset(); tree = mods.DashFinanceBook(); fr.flush(); return tree; };
  draw();
  assert.ok(encSubCb, 'encSubscribe not wired');
  const b = FL.createBook({ baseCurrency: 'GBP', decimals: 2 });
  FL.addAccount(b, { id: 'bank', code: '1000', name: 'Bank', type: 'asset' });
  encSubCb(toItems(FL.bookToDocs(b)));
  draw();
  const tiles = nodes(tree).filter(n => n.props && n.props['data-fin-stat'] !== undefined);
  assert.ok(tiles.length >= 4, 'expected >=4 stat tiles, got ' + tiles.length);
  for (const t of tiles) {
    const trend = nodes(t).filter(n => n.props && n.props['data-fin-trend'] !== undefined);
    assert.equal(trend.length, 1, 'each tile needs one data-fin-trend');
  }
});
