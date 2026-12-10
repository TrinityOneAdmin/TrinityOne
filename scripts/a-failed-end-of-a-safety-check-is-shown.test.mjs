// A FAILED "END CHECK" MUST BE SEEN, AND THE CHECK MUST STAY LIVE.
// Run: node --test scripts/a-failed-end-of-a-safety-check-is-shown.test.mjs
//
// Ending a live safety check that no relay accepts used to set an error that nothing rendered: the steward
// pressed End, End again, and the screen looked unchanged while the check stayed live on every member's phone.
// The old test (care-and-finance-controls-ask-and-report) only proved the message was handed to a setter.
// These render the real SafetyCheckPanel out of app/stew-meals.jsx and read the tree back (CLAUDE.md rule 1/3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScreen, miniReact, texts, find, button } from './render-jsx-screen.mjs';

function screen(closeResult) {
  const { React, draw } = miniReact();
  const subs = { check: null };
  const globals = {
    React, console, setTimeout, clearTimeout,
    Icon: function Icon() { return null; },
    localStorage: { getItem: () => null, setItem() {} },
    window: {
      useStewardMembers: () => [],
      useStewardDirectory: () => ({}),
      Steward: {
        subscribeSafetyCheck: (cb) => { subs.check = cb; cb({ id: 'c1', message: 'Are you safe?' }); return () => {}; },
        subscribeSafetyResponses: (id, cb) => { cb([]); return () => {}; },
        closeSafetyCheck: async () => closeResult,
      },
    },
  };
  const { SafetyCheckPanel } = loadScreen('app/stew-meals.jsx', ['SafetyCheckPanel'], globals);
  const render = () => draw(SafetyCheckPanel, {});
  return { render, subs };
}

const alerts = (tree) => find(tree, n => n.props && n.props.role === 'alert').map(n => texts(n).join(' ')).join(' | ');

// Mount, press "End check", then press the confirming "End check" and wait for the result.
async function pressEnd(render) {
  render();
  let tree = render();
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

test('a failed end shows an alert saying the check is still live, in the live view', async () => {
  const { render } = screen(null);
  const tree = await pressEnd(render);
  assert.match(alerts(tree), /still live/i, 'the steward pressed End on a check no relay accepted and saw nothing');
  assert.ok(button(tree, 'Keep live').length, 'the confirm row should stay open on failure');
});

// The plan wanted "fail, then Minimise, alert still on the bar". The shipped UI cannot do that: after a failed end the
// confirm row stays open and REPLACES the Minimise button, and "Keep live" clears the error. So the only way to
// minimise-with-error does not exist, and this test pins what IS true: nothing on the failed screen can hide the alert.
test('after a failed end the alert cannot be minimised away (Minimise is not offered, the alert stays)', async () => {
  const { render } = screen(null);
  const tree = await pressEnd(render);
  assert.equal(button(tree, 'Minimise').length, 0, 'Minimise is offered over an un-ended check with an error showing');
  assert.match(alerts(tree), /still live/i);
  assert.equal(button(tree, 'Expand').length, 0);
});

test('CONTROL: a successful end shows no alert', async () => {
  const { render } = screen({ id: 'evt' });
  const tree = await pressEnd(render);
  assert.equal(alerts(tree), '', 'a successful end reported an error');
  assert.equal(button(tree, 'Keep live').length, 0, 'the confirm row should close on success');
});

test('an end failure does not leak into the Start composer once the check is over', async () => {
  const { render, subs } = screen(null);
  let tree = await pressEnd(render);
  assert.match(alerts(tree), /still live/i);
  subs.check(null);
  tree = render();
  const open = button(tree, 'Safety check')[0] || find(tree, n => n.type === 'button')[0];
  open.props.onClick();
  tree = render();
  assert.match(texts(tree).join(' '), /Start a safety check/, 'composer did not open — re-anchor this test');
  assert.doesNotMatch(texts(tree).join(' '), /end the check|still live/i);
  assert.equal(alerts(tree), '');
});

// "Keep live" is the deliberate dismissal: the steward chose not to end the check, so the end-failure
// alert goes and the live view returns to its Minimise/End row. Proves app/stew-meals.jsx line 415's
// onClick clears endErr (CLAUDE.md rule 4 — the commit claims this, so a test must drive it).
test('pressing "Keep live" after a failed end clears the alert and reopens the Minimise/End row', async () => {
  const { render } = screen(null);
  let tree = await pressEnd(render);
  assert.match(alerts(tree), /still live/i, 'precondition: the failed-end alert should be showing');
  const keep = button(tree, 'Keep live')[0];
  assert.ok(keep, 'no "Keep live" button to press — re-anchor this test');
  keep.props.onClick();
  tree = render();
  assert.equal(alerts(tree), '', 'Keep live did not clear the end-failure alert');
  assert.equal(button(tree, 'Keep live').length, 0, 'the confirm row should close on Keep live');
  assert.ok(button(tree, 'Minimise').length, 'the live view should return to its Minimise/End row');
});
