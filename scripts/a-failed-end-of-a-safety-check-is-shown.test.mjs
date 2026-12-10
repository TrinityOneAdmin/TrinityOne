// THE SAFETY CHECK IS A MODAL; A LIVE CHECK IS ALWAYS VISIBLE ON THE CARE PAGE; A FAILED END / SEND IS SEEN.
// Run: node --test scripts/a-failed-end-of-a-safety-check-is-shown.test.mjs
//
// History: ending a live safety check that no relay accepts used to set an error nothing rendered (2026-12-10 fix).
// 2026-12-10 (later): the inline composer / live panel / minimised bar became ONE "Safety check" button on the Care
// page plus a MODAL. A live check is shown on that button (clay dot + "live" + aria-label); the roll-call and the
// End check control live in the modal. Closing the modal is NOT ending the check.
// These render the real SafetyCheckPanel out of app/stew-meals.jsx, with the REAL useStewDialog out of
// app/stew-modal.jsx, and read the tree back (CLAUDE.md rule 1/3). Nothing here text-matches the .jsx source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find, button } from './render-jsx-screen.mjs';

// opts: check (the check the subscription yields on mount, or null), closeResult (what closeSafetyCheck returns),
// startResult (what startSafetyCheck returns; truthy also makes the subscription yield a new live check).
function screen(opts = {}) {
  const { React, draw } = miniReact();
  const subs = { check: null };
  const calls = { close: [], start: [] };
  const backs = [];   // the Capacitor backButton listeners the real hook registers while a dialog is open
  const keydown = [];
  const win = {
    Capacitor: { Plugins: { App: { addListener: (ev, fn) => { const e = { ev, fn }; backs.push(e); return { remove: () => { const i = backs.indexOf(e); if (i >= 0) backs.splice(i, 1); } }; } } } },
    dispatchEvent() {}, addEventListener() {}, removeEventListener() {},
    useStewardMembers: () => opts.members || [],
    useStewardBlocked: () => opts.blocked || [],
    useStewardDirectory: () => ({}),
    Steward: {
      subscribeSafetyCheck: (cb) => { subs.check = cb; cb(opts.check || null); return () => {}; },
      subscribeSafetyResponses: (id, cb) => { cb(opts.responses || []); return () => {}; },
      closeSafetyCheck: async (id) => { calls.close.push(id); return opts.closeResult; },
      startSafetyCheck: async (msg, aud) => { calls.start.push([msg, aud]); if (opts.startResult) subs.check({ id: 'n1', message: msg }); return opts.startResult; },
    },
  };
  const doc = { addEventListener: (ev, fn) => { if (ev === 'keydown') keydown.push(fn); }, activeElement: null };
  const modal = loadScreen('app/stew-modal.jsx', ['useStewDialog'], { React, window: win, document: doc, CustomEvent: function () {}, setTimeout: () => 0, clearTimeout: () => {} });
  const globals = { React, console, setTimeout, clearTimeout, Icon: function Icon() { return null; }, localStorage: { getItem: () => null, setItem() {} }, window: win, useStewDialog: modal.useStewDialog, document: doc, CustomEvent: function () {} };
  const { SafetyCheckPanel } = loadScreen('app/stew-meals.jsx', ['SafetyCheckPanel'], globals);
  const render = () => draw(SafetyCheckPanel, {});
  const back = () => { for (const e of backs.filter(x => x.ev === 'backButton')) e.fn(); };
  const escape = () => keydown.forEach(fn => fn({ key: 'Escape', preventDefault() {} }));
  render();                       // mount: the subscription effect runs
  return { render, subs, calls, back, escape };
}

const alerts = (tree) => find(tree, n => n.props && n.props.role === 'alert').map(n => texts(n).join(' ')).join(' | ');
const dialogs = (tree) => find(tree, n => n.props && n.props.role === 'dialog');
const openButton = (tree) => button(tree, 'Safety check')[0];
const isLive = (tree) => {
  const b = openButton(tree);
  return !!b && b.props['data-live'] === 'true' && /live/i.test(b.props['aria-label'] || '') && find(b, n => n.props && n.props['data-live-marker']).length === 1;
};
const LIVE = { id: 'c1', message: 'Are you safe?' };

// Open the modal from the Care page button.
function openModal(render) {
  render();
  const b = openButton(render());
  assert.ok(b, 'no "Safety check" button on the Care page — re-anchor this test');
  b.props.onClick();
  return render();
}
// With a live check: open the modal, press "End check", then the confirming "End check", and wait for the result.
async function pressEnd(render) {
  let tree = openModal(render);
  const first = button(tree, 'End check')[0];
  assert.ok(first, 'no "End check" button on the live view — re-anchor this test');
  first.props.onClick();
  tree = render();
  assert.match(texts(tree).join(' '), /End for everyone\?/, 'the confirm row did not open — re-anchor this test');
  const confirm = button(tree, 'End check')[0];
  assert.ok(confirm, 'no confirming "End check" button — re-anchor this test');
  await confirm.props.onClick();
  return render();
}

// ── the button on the Care page ───────────────────────────────────────────────────────────────────────────────
test('dormant: the Care page shows a "Safety check" button, no dialog and no live marker', () => {
  const { render } = screen();
  const tree = render();
  assert.ok(openButton(tree), 'no Safety check button');
  assert.equal(dialogs(tree).length, 0, 'a dialog is open before anyone pressed the button');
  assert.equal(isLive(tree), false);
  assert.equal(find(tree, n => n.props && n.props['data-live-marker']).length, 0);
});

test('dormant: pressing the button opens the composer in a dialog', () => {
  const { render } = screen();
  const tree = openModal(render);
  assert.equal(dialogs(tree).length, 1, 'the button did not open a dialog');
  assert.equal(dialogs(tree)[0].props['aria-modal'], 'true');
  assert.equal(dialogs(tree)[0].props['aria-label'], 'Start a safety check');
  assert.match(texts(tree).join(' '), /Start a safety check/);
  assert.ok(button(tree, 'Send to everyone').length, 'no Send button in the composer');
});

test('live: the button carries the live marker and label WHILE THE MODAL IS CLOSED, and no dialog is open', () => {
  const { render } = screen({ check: LIVE });
  render();
  const tree = render();
  assert.equal(dialogs(tree).length, 0, 'the modal opened by itself');
  assert.ok(isLive(tree), 'a live check is not shown on the Care page button — a steward could forget it is running');
  assert.match(openButton(tree).props['aria-label'], /Safety check .* live/);
});

test('live: pressing the button opens the live roll-call with End check', () => {
  const { render } = screen({ check: LIVE });
  const tree = openModal(render);
  assert.equal(dialogs(tree).length, 1);
  assert.equal(dialogs(tree)[0].props['aria-label'], 'Safety check is live');
  assert.match(texts(tree).join(' '), /Safety check is live/);
  assert.match(texts(tree).join(' '), /Are you safe\?/);
  assert.ok(button(tree, 'End check').length, 'no End check control in the live modal');
  assert.doesNotMatch(texts(tree).join(' '), /Start a safety check/, 'the composer shows over a live check');
});

// ── dismissing is NOT ending ──────────────────────────────────────────────────────────────────────────────────
test('"Close" dismisses the modal, the check stays live on the button, and closeSafetyCheck is NOT called', () => {
  const { render, calls } = screen({ check: LIVE });
  let tree = openModal(render);
  const close = button(tree, 'Close')[0];
  assert.ok(close, 'no Close button on the live modal');
  close.props.onClick();
  tree = render();
  assert.equal(dialogs(tree).length, 0, 'Close did not dismiss the modal');
  assert.ok(isLive(tree), 'dismissing the modal hid the live check');
  assert.deepEqual(calls.close, [], 'dismissing the modal ended the check');
});

test('backdrop, Escape and Android Back each dismiss the modal without ending the check', () => {
  for (const how of ['backdrop', 'escape', 'back']) {
    const { render, calls, back, escape } = screen({ check: LIVE });
    let tree = openModal(render);
    if (how === 'backdrop') {
      const backdrop = find(tree, n => n.props && n.props.role === 'dialog')[0];
      assert.ok(backdrop);
      // the backdrop is the dialog's parent: it is the element whose onClick closes
      const parent = find(tree, n => n.kids && n.kids.some(k => k && k.props && k.props.role === 'dialog'))[0];
      assert.ok(parent && typeof parent.props.onClick === 'function', 'no backdrop click handler');
      parent.props.onClick();
    } else if (how === 'escape') escape();
    else back();
    tree = render();
    assert.equal(dialogs(tree).length, 0, how + ' did not dismiss the modal');
    assert.ok(isLive(tree), how + ' hid the live check');
    assert.deepEqual(calls.close, [], how + ' ended the check');
  }
});

test('a click INSIDE the dialog does not reach the backdrop (it would dismiss the modal)', () => {
  const { render } = screen({ check: LIVE });
  const tree = openModal(render);
  let stopped = 0;
  dialogs(tree)[0].props.onClick({ stopPropagation: () => { stopped++; } });
  assert.equal(stopped, 1);
});

// ── sending ───────────────────────────────────────────────────────────────────────────────────────────────────
test('a failed send keeps the composer open, shows the error, and says nobody was alerted', async () => {
  const { render, calls } = screen({ startResult: null });
  let tree = openModal(render);
  await button(tree, 'Send to everyone')[0].props.onClick();
  tree = render();
  assert.equal(calls.start.length, 1);
  assert.equal(dialogs(tree).length, 1, 'the composer closed over a failed send');
  assert.match(alerts(tree), /Nobody was alerted/);
  assert.equal(isLive(tree), false, 'a failed send claims a check is live');
});

test('a successful send turns the SAME modal into the live roll-call', async () => {
  const { render } = screen({ startResult: { id: 'evt' } });
  let tree = openModal(render);
  await button(tree, 'Send to everyone')[0].props.onClick();
  tree = render();
  assert.equal(dialogs(tree).length, 1, 'the modal closed on a successful send');
  assert.equal(dialogs(tree)[0].props['aria-label'], 'Safety check is live');
  assert.ok(button(tree, 'End check').length);
  assert.ok(isLive(tree), 'the button does not show the new check as live');
  assert.equal(alerts(tree), '');
});

test('a stale "couldn’t send" alert is gone when the composer is reopened', async () => {
  const { render } = screen({ startResult: null });
  let tree = openModal(render);
  await button(tree, 'Send to everyone')[0].props.onClick();
  tree = render();
  assert.match(alerts(tree), /Nobody was alerted/);
  button(tree, 'Cancel')[0].props.onClick();
  tree = render();
  assert.equal(dialogs(tree).length, 0);
  tree = openModal(render);
  assert.equal(alerts(tree), '', 'the old send failure came back on reopen');
});

// ── ending ────────────────────────────────────────────────────────────────────────────────────────────────────
test('a failed end shows an alert saying the check is still live, in the live modal', async () => {
  const { render, calls } = screen({ check: LIVE, closeResult: null });
  const tree = await pressEnd(render);
  assert.equal(calls.close.length, 1, 'the End press never reached closeSafetyCheck');
  assert.match(alerts(tree), /still live/i, 'the steward pressed End on a check no relay accepted and saw nothing');
  assert.ok(button(tree, 'Keep live').length, 'the confirm row should stay open on failure');
  assert.equal(dialogs(tree).length, 1, 'the modal closed over a failed end');
  assert.ok(isLive(tree), 'the check stopped looking live after a failed end');
});

// Re-anchored from "Minimise is not offered…". There is no Minimise any more. What must stay true: nothing on the failed
// screen offers a way to dismiss the alert short of "Keep live", and dismissing the whole modal leaves the check live,
// still marked on the button, with the failure still there on reopen.
test('after a failed end there is no Minimise/Expand, the modal can be closed, the check stays live and the alert is still there on reopen', async () => {
  const { render, calls, back } = screen({ check: LIVE, closeResult: null });
  let tree = await pressEnd(render);
  assert.equal(button(tree, 'Minimise').length, 0);
  assert.equal(button(tree, 'Expand').length, 0);
  assert.match(alerts(tree), /still live/i);
  back();
  tree = render();
  assert.equal(dialogs(tree).length, 0);
  assert.ok(isLive(tree), 'closing the modal after a failed end hid the live check');
  assert.equal(calls.close.length, 1, 'closing the modal called closeSafetyCheck again');
  tree = openModal(render);
  assert.match(alerts(tree), /still live/i, 'the failed-end alert vanished when the modal was reopened');
});

test('CONTROL: a successful end shows no alert, and once the subscription reports the check gone the modal closes and the button is dormant', async () => {
  const { render, subs, calls } = screen({ check: LIVE, closeResult: { id: 'evt' } });
  let tree = await pressEnd(render);
  assert.deepEqual(calls.close, ['c1']);
  assert.equal(alerts(tree), '', 'a successful end reported an error');
  assert.equal(button(tree, 'Keep live').length, 0, 'the confirm row should close on success');
  subs.check(null);
  render();
  tree = render();
  assert.equal(dialogs(tree).length, 0, 'the modal stayed open after the check ended');
  assert.equal(isLive(tree), false);
  assert.ok(openButton(tree), 'the dormant button is gone');
  assert.equal(dialogs(tree).length, 0);
});

test('a check that ends from the SUBSCRIPTION while the modal is open closes the modal (it does not flip to the composer)', () => {
  const { render, subs } = screen({ check: LIVE });
  let tree = openModal(render);
  assert.equal(dialogs(tree)[0].props['aria-label'], 'Safety check is live');
  subs.check(null);   // another steward ended it, or it expired
  tree = render();
  tree = render();
  assert.equal(dialogs(tree).length, 0, 'the live modal flipped to a composer with nothing live');
  assert.equal(isLive(tree), false);
  assert.doesNotMatch(texts(tree).join(' '), /Start a safety check/);
});

test('an end failure does not leak into the Start composer once the check is over', async () => {
  const { render, subs } = screen({ check: LIVE, closeResult: null });
  let tree = await pressEnd(render);
  assert.match(alerts(tree), /still live/i);
  subs.check(null);
  render();
  tree = render();
  assert.equal(dialogs(tree).length, 0);
  openButton(tree).props.onClick();
  tree = render();
  assert.match(texts(tree).join(' '), /Start a safety check/, 'composer did not open — re-anchor this test');
  assert.doesNotMatch(texts(tree).join(' '), /end the check|still live/i);
  assert.equal(alerts(tree), '');
});

// "Keep live" is the deliberate dismissal: the steward chose not to end the check, so the end-failure alert goes and
// the live view returns to its Close / End check row.
test('pressing "Keep live" after a failed end clears the alert and reopens the Close/End row', async () => {
  const { render } = screen({ check: LIVE, closeResult: null });
  let tree = await pressEnd(render);
  assert.match(alerts(tree), /still live/i, 'precondition: the failed-end alert should be showing');
  const keep = button(tree, 'Keep live')[0];
  assert.ok(keep, 'no "Keep live" button to press — re-anchor this test');
  keep.props.onClick();
  tree = render();
  assert.equal(alerts(tree), '', 'Keep live did not clear the end-failure alert');
  assert.equal(button(tree, 'Keep live').length, 0, 'the confirm row should close on Keep live');
  assert.ok(button(tree, 'Close').length, 'the live view should return to its Close/End row');
  assert.ok(button(tree, 'End check').length);
});

test('closing the modal while "End for everyone?" is showing does not leave it showing on reopen', () => {
  const { render, escape } = screen({ check: LIVE });
  let tree = openModal(render);
  button(tree, 'End check')[0].props.onClick();
  tree = render();
  assert.match(texts(tree).join(' '), /End for everyone\?/);
  escape();
  tree = render();
  assert.equal(dialogs(tree).length, 0);
  tree = openModal(render);
  assert.doesNotMatch(texts(tree).join(' '), /End for everyone\?/, 'reopening landed straight on the end confirmation');
});

// ── blocked people are in NO bucket of the roll-call (owner decision 2026-12-10) ─────────────────────────────
const PK = (c) => c.repeat(64);
const BAD = PK('b'), GOOD = PK('a'), STRANGER = PK('c');
const MEMBERS = [{ pubkey: GOOD, name: 'Gwen Goodfriend' }, { pubkey: BAD, name: 'Barry Blocked' }];
const rollText = (o) => texts(openModal(screen({ check: LIVE, ...o }).render)).join(' ');

test('blocked: a blocked member with no reply is not in No reply; a non-blocked one is', () => {
  const t = rollText({ members: MEMBERS, blocked: [BAD] });
  assert.match(t, /Gwen Goodfriend/);
  assert.doesNotMatch(t, /Barry Blocked/);
});

test('blocked: a blocked member who replied "help" or "safe" is shown in no bucket', () => {
  for (const status of ['help', 'safe']) {
    const t = rollText({ members: MEMBERS, blocked: [BAD], responses: [{ pubkey: BAD, status, note: 'xyzzy' }] });
    assert.doesNotMatch(t, /Barry Blocked|xyzzy/, 'blocked member shown with status ' + status);
  }
});

test('blocked: a blocked responder not in the directory is not listed as "A member (not in your directory)"', () => {
  const t = rollText({ members: MEMBERS, blocked: [BAD, STRANGER.toUpperCase()], responses: [{ pubkey: STRANGER, status: 'help', note: 'xyzzy' }] });
  assert.doesNotMatch(t, /not in your directory|xyzzy/);
});

test('blocked CONTROL: with nobody blocked the same members and replies DO appear', () => {
  const t = rollText({ members: MEMBERS, blocked: [], responses: [{ pubkey: BAD, status: 'help', note: 'xyzzy' }, { pubkey: STRANGER, status: 'help', note: 'plugh' }] });
  assert.match(t, /Barry Blocked/);
  assert.match(t, /xyzzy/);
  assert.match(t, /not in your directory/);
  assert.match(t, /Gwen Goodfriend/);
});
