// AFTER A CHURCH SWITCH, AN EMPTY ANSWER FROM THE NEW CHURCH MUST REACH THE SCREEN AND CLEAR THE OLD CHURCH'S CARDS.
//   Run: node --test scripts/a-church-switch-empty-eose-clears-the-previous-churchs-cards.test.mjs
//
// THE DEFECT (fix 037b775b). Nine subscribers ended with `oneose() { eosed = true; if (byId.size) emit(); }`. A
// church with NO content of that type leaves byId empty at EOSE, so emit() never ran and the previous church's
// plans/devotionals/groups/categories/care/events stayed in React state, labelled with the new church's name.
// The fix is `oneose() { eosed = true; emit(); }`; each emit() already refuses an empty emission BEFORE eosed, so
// a reconnect or a cold connect never blanks the screen early.
//
// POINT OF USE (CLAUDE.md rules 1 and 3). The SHIPPED bundle vendor/fellowship.js is read, each subscriber is
// lifted by its own name, and the hub it registers with (_onChurchDocs, or pool.subscribeMany for
// subscribeGroupEvents) is replaced by a recorder so the test can deliver what the relay delivers: events, then EOSE.
// Reverting any ONE handler to `if (byX.size) emit()` turns exactly that subscriber's test red (the sabotage
// below is scoped to the enclosing method, CLAUDE.md "Sabotage must be scoped").
//
// Handlers covered (CLAUDE.md rule 2), all nine that 037b775b changed:
//   subscribeChurchGroups, subscribeChurchCategories, subscribeChurchPlans, subscribeChurchDevotionals,
//   _subChurchAddr (services/rotas/rosters/events readers), subscribeCareNeeds, _subCareTagged (slots/skips),
//   subscribeCareAvail, subscribeGroupEvents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fnBody } from './test-slice.mjs';

const BUNDLE = process.env.EOSE_BUNDLE_OVERRIDE ? readFileSync(process.env.EOSE_BUNDLE_OVERRIDE, 'utf8') : readFileSync(new URL('../vendor/fellowship.js', import.meta.url), 'utf8');
const CH = 'c'.repeat(64), STEW = 'd'.repeat(64);
const tick = () => new Promise(r => setTimeout(r, 15));

const HELPERS = ['_coalesce', '_seedFromCache', '_absorbById', '_forgetById', '_reduceAll', '_pickWinner', '_reduceVersions', 'scheduleVisible']
  .map(n => fnBody(BUNDLE, '\n  function ' + n + '(', n)).join('\n');

// Lift ONE subscriber method out of the shipped bundle and run it with a recording hub.
function lift(name, args) {
  const method = fnBody(BUNDLE, '\n    ' + name + '(', name).trim();
  let handler = null, subOpts = null;
  const stubs = {
    toPub: () => CH, loadDocCache: () => [], saveDocCache() {}, scheduleNextReveal: () => null,
    _churchVoice: () => true, _tombstoneTargets: () => [], _groupEventTrusted: () => true,
    _openChurchDoc: (_cp, c) => JSON.parse(c || '{}'), _noteGroupLeaders() {}, _evExceptions: () => ({}),
    _onChurchDocs: (_cp, h) => { handler = h; return () => {}; },
    groupReadRelays: () => [],
    pool: { subscribeMany: (_r, _f, o) => { subOpts = o; return { close() {} }; } },
    window: { addEventListener() {}, removeEventListener() {} },
    NET: 'trinityone', GROUP_D: 'trinityone/group:', CATEGORY_D: 'trinityone/category:', PLAN_D: 'trinityone/plan:',
    DEVO_D: 'trinityone/devo:', MEALS_SETTINGS_D: 'trinityone/meals-settings', ROSTER_PFX: 'trinityone/roster:', CARE_D: 'trinityone/care:', CAREAVAIL_D: 'trinityone/careavail:', pub: 'e'.repeat(64),
  };
  const keys = Object.keys(stubs);
  const scope = new Proxy(stubs, {
    has: (t, k) => (k in t) || !(String(k) in globalThis),
    get: (t, k) => { if (k === Symbol.unscopables) return undefined; if (k in t) return t[k]; throw new ReferenceError('lifted ' + name + ' needs `' + String(k) + '` - add a stub'); },
  });
  void keys;
  const api = new Function('__s', 'with (__s) {\n' + HELPERS + '\nconst o = { ' + method + ' };\nreturn o; }')(scope);
  const emits = [];
  const stop = api[name](...args(emits));
  const h = () => handler || subOpts;
  assert.ok(h(), name + ': the subscriber never registered with the hub - the rig is not reaching it');
  return { emits, h, stop };
}

// [method name, how to call it, a church-voice tombstone that makes emit() run with nothing in the set]
const tomb = (d, extra = []) => ({ kind: 30078, created_at: 100, pubkey: CH, tags: [['d', d], ['deleted', '1'], ...extra], content: '' });
const CASES = [
  ['subscribeChurchGroups',     (e) => ['npub', (l) => e.push(l)],                          tomb('trinityone/group:x')],
  ['subscribeChurchCategories', (e) => ['npub', (l) => e.push(l)],                          tomb('trinityone/category:x')],
  ['subscribeChurchPlans',      (e) => ['npub', (l) => e.push(l)],                          tomb('trinityone/plan:x')],
  ['subscribeChurchDevotionals',(e) => ['npub', (l) => e.push(l)],                          tomb('trinityone/devo:x')],
  ['_subChurchAddr',            (e) => ['npub', 'trinityone/service:', (c) => c, (l) => e.push(l)], tomb('trinityone/service:x')],
  ['subscribeCareNeeds',        (e) => ['npub', (l) => e.push(l)],                          tomb('trinityone/care:x')],
  ['_subCareTagged',            (e) => ['npub', 'trinityone/careslot:', (c) => c, (l) => e.push(l)], tomb('trinityone/careslot:n:2026-01-01')],
  ['subscribeCareAvail',        (e) => ['npub', (l) => e.push(l)],                          tomb('trinityone/careavail:' + CH)],
  ['subscribeGroupEvents',      (e) => ['npub', ['g1'], (l) => e.push(l)],                  tomb('trinityone/event:x', [['t', 'g1']])],
];

for (const [name, args, tombstone] of CASES) {
  test(name + ': an empty EOSE after connecting EMITS [] (clears the old church), but nothing is emitted before EOSE', async () => {
    const r = lift(name, args);
    // Before EOSE: something makes the subscriber try to emit an empty set (a church-voice tombstone for an id it
    // does not hold). It must stay silent - blank-on-connect is the thing the internal guard exists to stop.
    r.emits.length = 0;
    r.h().onevent(tombstone, tombstone.tags[0][1]);
    await tick();
    assert.deepEqual(r.emits, [], name + ': an empty result was emitted BEFORE EOSE (the cold-connect blank is back)');
    // EOSE with nothing: the consumer must hear [] so a previous church's cards go.
    r.h().oneose();
    await tick();
    assert.ok(r.emits.length >= 1, name + ': EOSE with an empty set emitted NOTHING, so the previous church\'s cards would stay on screen');
    assert.deepEqual(r.emits[r.emits.length - 1], [], name + ': the post-EOSE emission was not the empty list');
    r.stop && r.stop();
  });
}
