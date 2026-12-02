// THE SUMMARY DASHBOARD'S "TO COLLECT" / "TO PAY" CARDS SHOW OPEN MONEY AND NAVIGATE (point-of-use test).
//   Run: node --test scripts/the-finance-dashboard-cards-navigate.test.mjs
// Renders the REAL DashFinanceBook with a lifted tab (finTab='summary' + a spy setFinTab, as the console does) over
// a book with one open invoice and one open bill, then clicks each card and asserts the tab it asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConsole, fakeReact, fakeBrowser, fakeSteward, nodes, texts } from './console-screens.mjs';

const _ledger = await import('../src/finance-ledger.mjs');
const _store = await import('../src/finance-store.mjs');
const _statement = await import('../src/finance-statement.mjs');
const _import = await import('../src/finance-import.mjs');
const _reconcile = await import('../src/finance-reconcile.mjs');
const _reports = await import('../src/finance-reports.mjs');
const _invoice = await import('../src/finance-invoice.mjs');
const _bill = await import('../src/finance-bill.mjs');
const FL = { ..._ledger, ..._store, ..._statement, ..._import, ..._reconcile, ..._reports, ..._invoice, ..._bill };

const toItems = (docs) => docs.map(d => {
  if (d.t === 'settings') return { ...d, id: 'settings' };
  if (d.t === 'account') return { ...d, id: 'account:' + d.id };
  if (d.t === 'fund') return { ...d, id: 'fund:' + d.id };
  if (d.t === 'journal') return { ...d, id: 'journal:' + d.seq };
  return d;
});

function seed({ invoice = true, bill = true } = {}) {
  const b = FL.createBook({ baseCurrency: 'GBP', decimals: 2 });
  FL.addAccount(b, { id: 'bank', code: '1000', name: 'Bank', type: 'asset' });
  FL.addAccount(b, { id: 'hire', code: '4100', name: 'Facility hire', type: 'income' });
  FL.addAccount(b, { id: 'utilities', code: '5000', name: 'Utilities', type: 'expense' });
  FL.addAccount(b, { id: FL.AR_ACCT, code: FL.AR_ACCOUNT.code, name: FL.AR_ACCOUNT.name, type: 'asset' });
  FL.addAccount(b, { id: FL.AP_ACCT, code: FL.AP_ACCOUNT.code, name: FL.AP_ACCOUNT.name, type: FL.AP_ACCOUNT.type });
  const extra = [];
  if (invoice) {
    const inv = { id: 'inv1', number: '2026-014', contact: 'Scouts', issued: '2026-05-01', due: '2026-06-01', lines: [{ desc: 'Hall hire', account: 'hire', fund: 'general', amount: 12300 }] };
    FL.post(b, FL.invoiceIssueEntry(inv));
    extra.push({ t: 'invoice', id: 'invoice:inv1', number: inv.number, contact: inv.contact, lines: inv.lines, issued: inv.issued, due: inv.due });
  }
  if (bill) {
    const bl = { id: 'b1', number: 'INV-4471', supplier: 'British Gas', received: '2026-05-01', due: '2026-06-02', lines: [{ desc: 'Gas', account: 'utilities', fund: 'general', amount: 9500 }] };
    const rcv = FL.post(b, FL.billReceiveEntry(bl));
    extra.push({ t: 'bill', id: 'bill:b1', number: bl.number, supplier: bl.supplier, lines: bl.lines, received: bl.received, due: bl.due, approved: { by: 'cd'.repeat(32), ts: 1 }, receiveSeq: rcv.seq });
  }
  return [...toItems(FL.bookToDocs(b)), ...extra];
}

function render(items) {
  const fr = fakeReact();
  let encSubCb = null;
  const Steward = fakeSteward({ actingChurch: '', encSubscribe: (_p, cb) => { encSubCb = cb; return () => {}; }, encPublish: async () => true, relayAuthed: () => true });
  const { window } = fakeBrowser({ Steward });
  window.FinanceLedger = FL;
  const mods = loadConsole({ React: fr.React, window, expr: '{ DashFinanceBook }' });
  const asked = [];
  const props = { finTab: 'summary', setFinTab: (t) => asked.push(t), finMoreOpen: false, setFinMoreOpen: () => {} };
  let tree = null;
  const draw = () => { fr.reset(); tree = mods.DashFinanceBook(props); fr.flush(); return tree; };
  draw();
  assert.ok(encSubCb, 'encSubscribe was not wired');
  encSubCb(items); draw();
  return { tree: () => tree, asked };
}
const find = (tree, attr) => nodes(tree).find(n => n && n.props && n.props[attr] !== undefined);

test('the To collect and To pay cards are on the summary, show the open totals, and navigate on click', () => {
  const h = render(seed());
  const collect = find(h.tree(), 'data-fin-to-collect'), pay = find(h.tree(), 'data-fin-to-pay');
  assert.ok(collect, 'the To collect card is not on the screen');
  assert.ok(pay, 'the To pay card is not on the screen');
  assert.ok(texts(collect).join(' ').includes('123.00'), 'To collect does not show the £123.00 outstanding');
  assert.ok(texts(pay).join(' ').includes('95.00'), 'To pay does not show the £95.00 outstanding');
  collect.props.onClick({});
  assert.deepEqual(h.asked, ['invoices'], 'clicking To collect did not switch to the invoices tab');
  pay.props.onClick({});
  assert.deepEqual(h.asked, ['invoices', 'bills'], 'clicking To pay did not switch to the bills tab');
});

test('with nothing owed either way the cards are not drawn', () => {
  const h = render(seed({ invoice: false, bill: false }));
  assert.ok(!find(h.tree(), 'data-fin-to-collect') && !find(h.tree(), 'data-fin-to-pay'), 'cards drawn with nothing outstanding');
});
