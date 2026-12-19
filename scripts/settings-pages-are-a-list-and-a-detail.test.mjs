// EVERY SETTINGS PAGE IS REACHABLE, HOLDS EXACTLY ONE SUBJECT, AND NO PANEL IS ORPHANED.
// Run: node --test scripts/settings-pages-are-a-list-and-a-detail.test.mjs
//
// 2026-09-09 replaced the four Settings tabs (Church / Features / Network & relays / Security) with a list of
// pages and one page at a time — reference/DECISION-SETTINGS-LIST-AND-DETAIL-2026-09-09.md — and split the
// Relays card, measured at over 1000px doing eight jobs, into five pages of its own.
//
// THE FAILURE THIS FILE EXISTS FOR IS SILENT. Moving fifteen panels off four tabs and onto sixteen pages is
// fifteen chances to drop one: a card left off every page simply never renders, and nothing on screen, in the
// console, or in any other test says so — the page it should have been on looks finished. A card put on TWO
// pages is the same shape of mistake in reverse, and on the two that share a component (Congregation features
// and Rules & privacy both come out of DashFeaturesPanel) it is the likely one.
//
// So the test is exhaustive rather than a spot check: it walks SETTINGS_GROUPS — the real array the real
// navigation is built from — opens every page in it, and reconciles the panels it finds against the complete
// list of panels that existed BEFORE the change. Every one must appear, and appear once.
//
// CLAUDE.md rule 3: app/stew-dashboard.jsx ships UNBUNDLED, so `false && ` in front of a condition leaves
// every word of it in place and a text-matching assertion still passes. Nothing here matches text in
// app/*.jsx. The screen is compiled with the same esbuild the build uses, the REAL DashSettings and the REAL
// Panel are rendered through the miniature React in scripts/render-jsx-screen.mjs, and every assertion reads
// the tree that comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileScreen, miniReact, find, texts } from './render-jsx-screen.mjs';
import { fnBody } from './test-slice.mjs';

const ROOT = new URL('../', import.meta.url).pathname;

const JS = compileScreen('app/stew-dashboard.jsx');

// Everything app/stew-dashboard.jsx takes from OUTSIDE itself. A name it needs that is not here is a
// ReferenceError at the point of use — deliberately, because a silently-stubbed global is how a test ends up
// asserting about something that is not the code. Every settings component under test is the real one; the
// stubs are furniture from other app files and the browser.
function consoleWith(React, over = {}) {
  const store = new Map(over.storage || []);
  // `allOpen`: a steward who has stored "nothing shut" (`[]`). The groups start SHUT by default since
  // 2026-09-22 (only the open page's group shows its rows), so a test that needs the whole list as its
  // control says so here rather than relying on the old default.
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : (over.allOpen && /\.setgroups\./.test(k) ? '[]' : null)),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const win = {
    NETWORKS_ENABLED: over.networks === undefined ? true : over.networks,   // the NETWORKS SWITCH (app/stew-data.jsx): on, because this file counts/opens the Network page; OFF is asserted in settings-cards-sit-in-authored-stacks and settings-pages-are-a-list-and-a-detail
    useStewardChurch: () => ({ name: 'Grace Church', npub: 'npub1grace', features: {}, rules: {} }),
    useStewardIdv: () => 0,
    useStewardRelays: () => (over.relays || []), useStewardNetworks: () => [], useStewardRosters: () => [],
    useStewardMembers: () => [{ pubkey: 'm1' }], useStewardGroups: () => [],
    useStewardAdmitted: () => [], useStewardJoinPolicy: () => false,
    useStewardStats: () => ({}), useStewardActivity: () => [], useStewardRequests: () => [],
    usePendingStewards: () => (over.pendingStewards || []),
    Steward: {
      isDelegated: () => !!over.delegated, hasKey: true, hasPinLock: () => false,
      whereChurchLives: () => 'community',
      relays: () => [], relayStatus: () => ({}), networks: () => [], publishProfile: () => {},
      npub: 'npub1grace', becomeStewardPayload: () => 'steward-invite-payload', qrSVG: () => '',
      joinUrl: () => 'https://app.example/join#x', inviteCode: () => 'ABC123', joinCode: () => 'ABC123',
      // a fixed destination, so "Copy your history to <relay>" has a title this test can name
      ownRelay: () => 'wss://relay.grace.example/relay',
      backupState: async () => ({ boxes: 1, online: 1, syncOn: false }),
      addRelay: () => '', removeRelay: () => {}, rememberRelayName: () => {},
      selfRegister: async () => ({}),
      ...(over.steward || {}),
    },
    addEventListener() {}, removeEventListener() {},
    dispatchEvent() { return true; },
    innerWidth: over.innerWidth || 1200,
    localStorage,
  };
  const globals = {
    React, window: win,
    location: { host: 'relay.grace.example', hostname: 'relay.grace.example' },
    navigator: { userAgent: '' },
    document: { addEventListener() {}, removeEventListener() {} },
    localStorage, setTimeout, clearTimeout, setInterval, clearInterval, console,
    fetch: async () => ({ ok: false, json: async () => ({}) }),
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    Icon: function Icon() { return null; },
    Halo: function Halo() { return null; },
    SkBadge: function SkBadge() { return null; },
    SkKey: function SkKey() { return null; },
    SkQR: function SkQR() { return null; },
    SkPill: function SkPill() { return null; },
    SK_TINT: { clay: { bg: 'var(--clay-soft)', fg: 'var(--clay-ink)' }, sage: { bg: 'var(--sage-soft)', fg: 'var(--sage-ink)' }, gold: { bg: 'var(--gold-tint)', fg: '#8a6717' }, ink: { bg: 'var(--surface-2)', fg: 'var(--ink-2)' } },
    DashMealsPanel: function DashMealsPanel() { return null; },
    DashMannaPanel: function DashMannaPanel() { return null; },
    StewVersion: function StewVersion() { return null; },
    NetworkAnnounceComposer: function NetworkAnnounceComposer() { return null; },
    DismissibleNote: function DismissibleNote(p) { return p.children; },
    ConsoleChrome: function ConsoleChrome(p) { return p.children; },
    StewHelpButton: function StewHelpButton() { return null; },
    StewHelpLink: function StewHelpLink() { return null; },   // app/stew-help.jsx; the relay card links its guide (2026-09-21)
    WizMeetings: function WizMeetings() { return null; },
    _wizMeetingId: () => 'evt1',   // app/stew-console.jsx; the setup wizard's meetings editor reaches for it
    useStewDialog: () => ({ current: null }),
    churchHandle: () => 'grace',
    stewCapState: () => ({ allowed: false }),
  };
  const names = Object.keys(globals);
  const want = ['DashSettings', 'DashOverview', 'StewSetupWizard', 'StewDashboard', 'Panel', 'SETTINGS_GROUPS', 'SETTINGS_PAGE_ALIASES', 'settingsPageFor'];
  const mod = new Function(...names, JS + '\nreturn { ' + want.join(', ') + ' };')(...names.map(k => globals[k]));
  for (const n of want.slice(0, 5)) {
    assert.equal(typeof mod[n], 'function', `${n} is not a component any more — re-anchor this test`);
  }
  assert.ok(Array.isArray(mod.SETTINGS_GROUPS), 'SETTINGS_GROUPS is not the array the navigation is built from — re-anchor this test');
  return mod;
}

// Draw one settings page and hand back the tree, the drawer, and the page catalogue.
function settings(pageKey, over = {}) {
  const { React, draw } = miniReact();
  const mod = consoleWith(React, over);
  const render = () => draw(mod.DashSettings, { initialSection: pageKey, onSectionConsumed() {} });
  render();                                    // the first draw queues the effects…
  return { mod, render, tree: render() };      // …the second sees what they loaded
}

// EVERY CARD ON THE PAGE, read off the rendered tree as "which Panel was mounted, with which title" — never
// its text, which is what rule 3 forbids. Panel is the one place a card's title becomes a heading, so a card
// that is not a Panel is not a card.
const cardsOn = (tree) => find(tree, n => typeof n.type === 'function' && n.type.name === 'Panel')
  .map(n => String(n.props.title));

// The page region the detail is rendered into, and the rows of the list.
const region = (tree) => find(tree, n => n.type === 'section' && n.props['aria-label']);
const rows = (tree) => find(tree, n => n.type === 'button' && /(^| )set-item( |$)/.test(String((n.props || {}).className || '')));
const openRow = (tree) => rows(tree).find(b => b.props['aria-current'] === 'page');

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// CONTROL — if this fails, every assertion below is meaningless.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('CONTROL: the real DashSettings renders a list of pages and one page beside it', () => {
  const s = settings(null, { allOpen: true });   // re-based 2026-09-22: the fresh default shows one group's rows
  assert.ok(rows(s.tree).length >= 15, `the settings list rendered ${rows(s.tree).length} rows`);
  assert.equal(region(s.tree).length, 1, 'no page is open beside the list in a browser');
  assert.deepEqual(cardsOn(settings('relays').tree), ['Relays'],
    'the Relays page no longer renders the Relays card — re-anchor this test');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// 1. EVERY PAGE IN THE LIST IS REACHABLE, AND RENDERS A BODY OF ITS OWN.
//    Walked from SETTINGS_GROUPS itself, so a page added to the navigation without a body fails here rather
//    than opening blank — which is how a list-and-detail fails, and it fails looking finished.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function catalogue(over = {}) {
  const { React } = miniReact();
  const mod = consoleWith(React, over);
  const visible = mod.SETTINGS_GROUPS
    .map(([g, items]) => [g, items.filter(p => (over.delegated ? !p.owner : !p.delegate))])
    .filter(([, items]) => items.length);
  return { groups: visible, pages: visible.reduce((a, [, items]) => a.concat(items), []), aliases: mod.SETTINGS_PAGE_ALIASES };
}

test('the list is grouped the way the mockup groups it', () => {
  assert.deepEqual(catalogue().groups.map(([g]) => g), ['Church', 'Congregation', 'Infrastructure', 'Master key', 'Helpers'],
    'the settings groups are not Church / People / Infrastructure / Master key / Helpers. The single Security ' +
    'group split in two on 2026-11-05 — Master key (Church key + the full-key handover) and Helpers (the ' +
    'everyday revocable sharing) — so the handover sits a group away from Helpers and cannot be stumbled onto');
});

for (const p of catalogue().pages) {
  test(`the ${p.k} page is reachable, and renders at least one card of its own`, () => {
    const s = settings(p.k);
    const open = openRow(s.tree);
    assert.ok(open, `opening the ${p.k} page marked no row in the list as the open one`);
    const r = region(s.tree);
    assert.equal(r.length, 1, `the ${p.k} page rendered no detail region`);
    assert.equal(r[0].props['aria-label'], p.n,
      `the ${p.k} page's region is named "${r[0].props['aria-label']}" and the list calls it "${p.n}"`);
    const cards = cardsOn(s.tree);
    assert.ok(cards.length >= 1,
      `the ${p.k} page ("${p.n}") is in the list and renders NO card. A page with no body is the way this ` +
      'layout fails: the list looks complete and the page opens empty');
  });
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// 2. NO PANEL IS ORPHANED, AND NONE IS ON TWO PAGES.
//    The reconciliation. WAS_ON_A_TAB is every panel Settings rendered before the change; SPLIT_OUT is what
//    the Relays card became. Both lists together must be exactly the set of panels the sixteen pages render,
//    with nothing left over on either side.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const WAS_ON_A_TAB = [
  // Church tab
  'Church identity', 'Church branding', 'Video & audio', 'Backup & data',
  // Features tab
  'Congregation features', 'Rules & privacy', 'Chat message tags',
  // Network & relays tab
  'Network', 'Run your own relay box', 'Relays',
  // Master key group, owner (the handover panel's title became "Hand over the church" on 2026-11-05)
  'Church key', 'Hand over the church',
  // Helpers group, owner
  'Helpers', 'Help run a church',
];
// What the Relays card's other seven jobs became. "A relay is refusing our posts" is deliberately NOT here:
// it is a fault, not a page, and it stays a banner on Relays — see the refusal test in
// scripts/relay-refusal-banner-and-retry-stay-together.test.mjs.
const SPLIT_OUT = ['Add a relay', 'Copy your history to relay.grace.example', 'Keep your relays in sync'];
// The owner's by-line (VoiceSetup) sat at the top of the Delegated stewards card until 2026-09-22; it is about
// the owner, not the delegates, so it is a page of its own now. One card, one job: it appears exactly once.
const MOVED_OUT = ['Your name as a steward'];
// Pages added AFTER the 2026-09-09 split, each with the change that added it. A card here is a deliberate
// addition, not an orphan — and it still has to be on exactly one page like every other.
const ADDED_SINCE = [
  'Your website',   // feat/church-website-feeds, 2026-09-22: the public calendar feed's switch and address (owner-only)
  'Community relays',   // e71c384b (relaySeek B1, 2026-11): public-pool auto-discovery switch, on Move or copy history — help-data.jsx:541 sends stewards there
  'Bring your data in',   // feat/import-surfaces, 2026-12: Settings -> Import (DashImportPage), which opens DataImportModal
];

test('every panel that was on a tab is now on exactly one page, and nothing is left over', () => {
  const seen = new Map();   // panel title -> [pages it appears on]
  for (const p of catalogue().pages) {
    for (const title of cardsOn(settings(p.k).tree)) {
      if (!seen.has(title)) seen.set(title, []);
      seen.get(title).push(p.k);
    }
  }
  const want = [...WAS_ON_A_TAB, ...SPLIT_OUT, ...MOVED_OUT, ...ADDED_SINCE].sort();
  const got = [...seen.keys()].sort();

  const orphaned = want.filter(t => !seen.has(t));
  assert.deepEqual(orphaned, [],
    'these panels are on NO page: ' + orphaned.join(', ') + '. Each of them was on a Settings tab before ' +
    '2026-09-09 and a steward could reach it. A panel left off every page does not error, does not warn and ' +
    'does not appear — the page it belonged on simply looks finished without it.');

  const twice = [...seen.entries()].filter(([, on]) => on.length > 1);
  assert.deepEqual(twice, [],
    'these panels are on more than one page: ' + twice.map(([t, on]) => `${t} (${on.join(', ')})`).join('; ') +
    '. One card, one job, one page — two copies of a switch are two places to change it and one of them is ' +
    'always the stale one.');

  assert.deepEqual(got, want,
    'the set of panels across every settings page is not the set this change set out to place. Anything in ' +
    '`got` and not in `want` is a card nobody accounted for; add it to WAS_ON_A_TAB, SPLIT_OUT or ADDED_SINCE only after ' +
    'checking it is meant to be there.');
});

test('a delegated steward gets the one page they are allowed, and none of the owner-only ones', () => {
  const cat = catalogue({ delegated: true });
  // Since 2026-11-05 the delegate's one notice page ('access') lives in the Helpers group (the Master-key group
  // is entirely owner-only, so a delegate never sees it at all). 'access' stays grouped with 'delegated' on
  // purpose: a delegate deep-linking 'security' (aliased to 'delegated') falls back through this group to the
  // one page of it they can see — the notice — rather than onto an unrelated page.
  assert.deepEqual(cat.groups.find(([g]) => g === 'Helpers')[1].map(p => p.k), ['access'],
    'a delegated steward’s Helpers group is not the single notice page. The church key, the handoff, the ' +
    'steward roster and the blocklist belong to whoever holds the key, and the relay enforces that — a ' +
    'delegate pressing those controls gets a failed publish and no explanation');
  assert.deepEqual(cardsOn(settings('access', { delegated: true }).tree), ['Security'],
    'the delegate’s notice page does not render the notice');
  // 'website' joined the owner-only set on 2026-09-22: the relay accepts the share: document from the church key
  // alone, so a delegate's switch would flip nothing (audit of 7ffcfaf, finding 5: this was claimed and untested).
  for (const k of ['key', 'stewards', 'delegated', 'become', 'history', 'website']) {
    assert.equal(cat.pages.some(p => p.k === k), false, `the owner-only ${k} page is in a delegate’s list`);
  }
});

// "MOVE OR COPY HISTORY" IS OWNER-ONLY TOO, AND THE RELAY IS WHY.
// AUDIT-steward-doc-rules-round4-2026-09-22, finding F3. d126298 left this page open to a delegate on the
// stated ground that its "Copy across" card was still usable by one. It is not: `cloneFromRelay` authorises
// both ends with `_nip98`, which signs with THIS console's own key, and the relay's `_exportAuth` ends
// `return cp && ev.pubkey === cp ? cp : null`. So the page offered a delegate one padlocked card and one
// unmarked button that answers 401 and blames them for choosing the wrong relay.
//
// The gate is LIFTED OUT OF scripts/gateway.mjs AND RUN here, in the same row as the screen: without it
// this test asserts only "somebody typed owner: true", and the reason — which is the half that was wrong
// last time — would again be nothing but prose ([[comments-can-satisfy-assertions]]).
test('…and "Move or copy history" is gone too, because the relay refuses a delegate at both ends', () => {
  const GW = readFileSync(new URL('../scripts/gateway.mjs', import.meta.url), 'utf8');
  const scope = { verifyEvent: () => true, CHURCH_PUBS: new Set(['c'.repeat(64)]), Buffer, JSON, Date, Math, URL, Set };
  const proxy = new Proxy(scope, {
    has: (t, k) => (k in t) || !(String(k) in globalThis),
    get: (t, k) => { if (k === Symbol.unscopables) return undefined; if (k in t) return t[k];
      throw new ReferenceError('the lifted _exportAuth needs `' + String(k) + '` — add a stub'); },
  });
  const body = fnBody(GW, 'function _exportAuth(req, host, path) {', '_exportAuth in the shipped relay');
  const _exportAuth = new Function('scope', `with (scope) { ${body}; return _exportAuth; }`)(proxy);
  // Exactly what _nip98 mints: kind 27235, tags u / method / church, signed by THIS console's key.
  const ask = (signer, path, method) => _exportAuth({ headers: { authorization: 'Nostr ' + Buffer.from(JSON.stringify({
    kind: 27235, pubkey: signer, created_at: Math.floor(Date.now() / 1000), content: '', sig: 'x',
    tags: [['u', 'https://relay.example' + path], ['method', method], ['church', 'c'.repeat(64)]],
  })).toString('base64') } }, 'relay.example', path);

  for (const [path, method] of [['/export', 'GET'], ['/export-media', 'GET'], ['/import', 'POST']]) {
    assert.equal(ask('5'.repeat(64), path, method), null,
      `THE PREMISE HAS CHANGED: ${path} now admits a delegated steward's own key, so this page may belong ` +
      'back in a delegate’s list — re-take the decision rather than deleting this row.');
    assert.equal(ask('c'.repeat(64), path, method), 'c'.repeat(64),
      `re-anchor: ${path} refuses the CHURCH KEY as well, so the row above proves nothing about delegates`);
  }
  // The screen half. A delegate deep-linked to it must land somewhere real, never on nothing.
  assert.equal(catalogue({ delegated: true }).pages.some(p => p.k === 'history'), false,
    'a delegated steward is still offered "Move or copy history", where both cards need the church key');
  const r = region(settings('history', { delegated: true }).tree);
  assert.equal(r.length, 1, 'a delegate deep-linked to Move or copy history rendered no page at all');
  assert.notEqual(r[0].props['aria-label'], 'Move or copy history',
    'the page is filtered out of the list and still opens by deep link — the list and the detail disagree');
  // …and the OWNER still has it, with both cards. Without this the row would pass over a page deleted for
  // everybody, which would take cross-relay sync and the clone away from the one console that can use them.
  assert.equal(catalogue().pages.some(p => p.k === 'history'), true, 'the owner console lost the page entirely');
  // 3 since e71c384b (relaySeek B1): "Community relays" joined the two split-out cards — help-data.jsx:541
  // sends stewards to this page for it.
  assert.equal(cardsOn(settings('history').tree).length, 3,
    'the owner’s Move or copy history page no longer renders its cards: ' + JSON.stringify(cardsOn(settings('history').tree)));
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// 3. POSITIONS ARE AUTHORED, NEVER COMPUTED — the rule the old .sk-cols test protected, carried forward.
//    The cards on a page are the ones written into that page, in that order, as DIRECT children of the page.
//    Nothing between them may decide where they sit.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('the cards on a page are its own direct children, in the order they are written', () => {
  // "Move or copy history" is the only page with several cards, so it is the only one where an order exists
  // to get wrong — and it is the one that came out of a split, which is when order gets lost. "Community
  // relays" (e71c384b, relaySeek B1) is authored LAST: the automatic discovery switch comes after the two
  // deliberate, manual moves it supplements.
  assert.deepEqual(cardsOn(settings('history').tree),
    ['Copy your history to relay.grace.example', 'Keep your relays in sync', 'Community relays'],
    'the cards on Move or copy history are not in the authored order. Copying a history onto a relay ' +
    'comes before keeping two relays in step, because you cannot do the second until the first has happened');
  const r = region(settings('history').tree)[0];
  // React fragments create no DOM, so what the flex column actually receives is what boxes() returns.
  const boxes = (n) => {
    const out = [];
    for (const k of (n.kids || [])) {
      if (k == null || k === false || typeof k === 'string' || typeof k === 'number') continue;
      if (k.type === 'Fragment') out.push(...boxes(k));
      else out.push(k);
    }
    return out;
  };
  const kids = boxes(r).filter(k => typeof k.type === 'function' || (k.type === 'div' || k.type === 'section'));
  for (const k of kids) {
    assert.notEqual(k.props && k.props.className, 'sk-cols',
      'a settings page is packing its cards into a grid again. .set-page is a flex COLUMN: a grid that packs ' +
      'decides the reading order, the Tab order and the split point from the card heights, and all three then ' +
      'move whenever a card grows');
  }
});

test('the page is the container the density rules measure, and the list is a sibling of it', () => {
  const s = settings('relays');
  const r = region(s.tree)[0];
  assert.equal(r.props.className, 'set-page',
    'the settings page is not .set-page, so the @container rules in steward.html have nothing to measure and ' +
    'every card falls back to the roomy phone spacing in a browser');
  const shell = find(s.tree, n => n.type === 'div' && /(^| )set-shell( |$)/.test(String((n.props || {}).className || '')));
  assert.equal(shell.length, 1, 'there is no .set-shell around the list and the page');
  const inShell = (shell[0].kids || []).length;
  assert.ok(inShell >= 1, 'the shell has no children');
  assert.doesNotMatch(String(shell[0].props.className), /set-shell--one/,
    'a browser is being given the phone’s one-column shell');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// 4. EVERY DEEP LINK LANDS ON THE RIGHT PAGE — both ends of it.
//    "A signature change has TWO caller lists." The keys DashSettings accepts are one end; the screens that
//    pass them are the other, and each of those is DRIVEN here rather than read.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const LANDS_ON = [
  // what the shipped callers pass, after 2026-09-09
  ['relays', 'Relays', 'Overview’s relay stat card, and the setup wizard’s "Relays & settings"'],
  ['delegated', 'Helpers', 'Overview’s "N people want to help steward" banner'],
  ['key', 'Church key', 'the sidebar’s "lock with a PIN" link'],
  // the keys that named TABS until 2026-09-09. A saved link, or a screen nobody updated, must still land on
  // a real page. 'features' and 'network' are page keys as well as old tab keys, and the PAGE wins — see the
  // invariant asserted below.
  ['church', 'Church identity', 'the old Church tab, which is not a page key'],
  ['features', 'Features', 'the old Features tab, which is also a page key'],
  ['network', 'Network', 'the old Network & relays tab, which is also a page key'],
  ['security', 'Helpers', 'the old Security tab, which is not a page key'],
  // merged into identity 2026-11-12; a saved link to the old Branding page must open a page, not a blank panel
  ['branding', 'Church identity', 'the old Branding page, merged into identity 2026-11-12'],
];

for (const [key, page, who] of LANDS_ON) {
  test(`a deep link to "${key}" opens ${page} (${who})`, () => {
    const r = region(settings(key).tree);
    assert.equal(r.length, 1, `a deep link to "${key}" opened no page at all`);
    assert.equal(r[0].props['aria-label'], page,
      `a deep link to "${key}" opened "${r[0].props['aria-label']}". Before this change it named a TAB; a key ` +
      'that resolves to nothing lands the steward on a blank panel, which is what the old ' +
      "`initialSection === 'relays' ? 'network'` alias existed to prevent.");
  });
}

// The LANDS_ON row for "branding" cannot tell the alias from the fallback: with the alias deleted, 'branding'
// is in no group, so settingsPageFor falls through to pages[0] — which is ALSO identity. That row would pass
// over a missing alias. This one runs the REAL settingsPageFor with the page list reversed, so identity is
// NOT the fallback: only the alias can bring "branding" to identity here. (Chosen 2026-11-12 over asserting
// the table's value, which is not behaviour.)
test('a deep link to the old Branding page reaches identity through the alias, not by falling through', () => {
  const cat = catalogue();
  const { React } = miniReact();
  const mod = consoleWith(React);
  const reversed = cat.pages.slice().reverse();
  assert.notEqual(reversed[0].k, 'identity', 're-anchor: identity is still the fallback page, so this proves nothing');
  assert.equal(mod.settingsPageFor('nowhere-at-all', cat.groups, reversed), reversed[0].k,
    're-anchor: an unknown key no longer falls back to pages[0], so the control below is not the one written');
  assert.equal(mod.settingsPageFor('branding', cat.groups, reversed), 'identity',
    'a saved link to the old Branding page no longer resolves to Church identity — the alias is gone');
});

test('the identity page carries both the identity card and the branding card', () => {
  assert.deepEqual(cardsOn(settings('identity').tree), ['Church identity', 'Church branding'],
    'the Church identity page does not render the identity card then the branding card — the merged Branding ' +
    'page lost its card, or the order changed');
});

test('there is no Branding row in the list', () => {
  assert.equal(catalogue().pages.some(p => p.k === 'branding'), false, 'SETTINGS_GROUPS still has a Branding page');
  const s = settings(null, { allOpen: true });
  const labels = rows(s.tree).map(b => texts(b).join(' '));
  assert.ok(labels.length >= 15, `re-anchor: the list rendered ${labels.length} rows`);
  assert.equal(labels.some(t => /^\s*Branding\b/.test(t)), false,
    'the rendered settings list still has a Branding row: ' + JSON.stringify(labels.filter(t => /Branding/.test(t))));
  assert.ok(labels.some(t => /Church identity/.test(t)), 're-anchor: no Church identity row was found in the list');
});

test('no alias shadows a page of the same name', () => {
  // THE BUG THIS CAUGHT, before it shipped. Three of the four old tab keys — 'features', 'network', 'relays' —
  // are page keys too. With the alias map consulted first, `network: 'relays'` rewrote every link to the
  // Network PAGE into a link to Relays, and nothing could open Network at all: a page in the list, with a
  // body, that no deep link could reach.
  const cat = catalogue();
  const shadowed = Object.keys(cat.aliases).filter(k => cat.pages.some(p => p.k === k));
  assert.deepEqual(shadowed, [],
    'these aliases have the same name as a page: ' + shadowed.join(', ') + '. An alias is for a key that is ' +
    'NOT a page; one that shares a page\'s name makes that page unreachable by link, silently.');
  for (const [from, to] of Object.entries(cat.aliases)) {
    assert.ok(cat.pages.some(p => p.k === to) || cat.groups.some(([, items]) => items.some(p => p.k === to)),
      `the alias ${from} points at "${to}", which is not a page key at all`);
  }
});

test('a delegate deep-linked to an owner-only page lands on the notice, never on nothing', () => {
  // Overview's steward-requests banner sends whoever is looking at it to Delegated stewards, and a delegate
  // may not have that page. Round 7: a steward followed that banner and found "no such page exists".
  const r = region(settings('delegated', { delegated: true }).tree);
  assert.equal(r.length, 1, 'a delegate following the steward-requests banner reached no page at all');
  assert.equal(r[0].props['aria-label'], 'Security',
    'a delegate deep-linked to an owner-only page landed on "' + r[0].props['aria-label'] + '" rather than the ' +
    'notice explaining what they may do here');
});

test('Overview’s relay card and steward-requests banner pass the page keys those pages answer to', () => {
  const { React, draw } = miniReact();
  const mod = consoleWith(React, { pendingStewards: [{ pubkey: 'p1' }, { pubkey: 'p2' }] });
  const asked = [];
  const tree = draw(mod.DashOverview, { onTab() {}, onNewPost() {}, onSettings: (s) => asked.push(s) });
  const relayCard = find(tree, n => n.props && typeof n.props.onClick === 'function' && n.props.label === 'Your relay');
  assert.equal(relayCard.length, 1, 'Overview’s "Your relay" stat card is gone — re-anchor this test');
  relayCard[0].props.onClick();

  const banner = find(tree, n => n.type === 'button' && texts(n).join(' ').includes('to help steward'));
  assert.equal(banner.length, 1, 'Overview’s steward-requests banner did not render — re-anchor this test');
  banner[0].props.onClick();

  assert.deepEqual(asked, ['relays', 'delegated'],
    'Overview deep-links Settings with ' + JSON.stringify(asked) + '. Those strings have to be page keys ' +
    'from SETTINGS_GROUPS (or one of the four aliased tab keys), and the pages they land on are asserted above.');
  for (const k of asked) {
    assert.ok(catalogue().pages.some(p => p.k === k) || Object.prototype.hasOwnProperty.call(catalogue().aliases, k),
      `Overview passes "${k}", which is neither a page nor an alias — it would land on the default page`);
  }
});

test('the setup wizard’s "Relays & settings" shortcut asks for the Relays page, not just the Settings tab', () => {
  // The shortcut only renders on the wizard's LAST step, and reaching that step means publishing through five
  // others. So the step is SEEDED, the way scripts/connect-by-name-names-the-church.test.mjs seeds the field
  // it drives — and scoped the same way, because a mis-aimed seed reports exactly what a blind test reports:
  // `React.useState(0)` occurs exactly ONCE inside StewSetupWizard and it is `step`. Everything the assertion
  // below reads is the real component's real output.
  const src = readFileSync(join(ROOT, 'app/stew-dashboard.jsx'), 'utf8');
  const at = src.indexOf('function StewSetupWizard(');
  assert.notEqual(at, -1, 'StewSetupWizard is gone from app/stew-dashboard.jsx — re-anchor this test');
  const body = src.slice(at, src.indexOf('\nfunction ', at + 1));
  const zeros = body.match(/React\.useState\(0\)/g) || [];
  assert.equal(zeros.length, 1,
    `React.useState(0) occurs ${zeros.length} times inside StewSetupWizard, so seeding the step could be ` +
    'aiming at some other piece of state — re-anchor this test rather than guessing');
  assert.ok(body.includes('const [step, setStep] = React.useState(0)'),
    'the wizard’s step is no longer the useState(0) this test seeds — re-anchor it');

  const { React: R, draw } = miniReact();
  const React = { ...R, useState: (init) => (init === 0 ? [6, () => {}] : R.useState(init)) };
  const mod = consoleWith(React);
  const asked = [];
  const tabs = [];
  const tree = draw(mod.StewSetupWizard, {
    church: { name: 'Grace Church' }, onDone() {}, onTab: (t) => tabs.push(t),
    onSettings: (s) => asked.push(s), onInvite() {}, onNewPost() {},
  });
  assert.match(texts(tree).join(' '), /You’re all set/,
    'seeding the step did not reach the wizard’s last step, so the shortcut below is not the one on screen');
  const shortcut = find(tree, n => n.type === 'button' && texts(n).join(' ').includes('Relays & settings'));
  assert.equal(shortcut.length, 1, 'the wizard’s "Relays & settings" shortcut is gone — re-anchor this test');
  shortcut[0].props.onClick();
  assert.deepEqual(asked, ['relays'],
    'the wizard’s "Relays & settings" shortcut asked for ' + JSON.stringify(asked) + ' instead of the Relays ' +
    'page. Its own words say "Manage relays, video & audio in Settings", and the page Settings opens by ' +
    'default is Church identity — so without a page key this shortcut lands somewhere it did not promise');
  assert.deepEqual(tabs, [],
    'the shortcut still falls through to onTab(\'settings\') even though it was handed a page to open');
});

test('the sidebar’s "lock with a PIN" link opens the Church key page, with the PIN dialog on it', () => {
  // Driven through the REAL StewDashboard, because the link is in its sidebar and the page it lands on is
  // decided by openSettings → DashSettings. Both halves of the deep link run.
  const { React, draw } = miniReact();
  const mod = consoleWith(React);
  const first = draw(mod.StewDashboard, {});
  const link = find(first, n => n.type === 'span' && typeof n.props.onClick === 'function'
    && texts(n).join(' ').includes('lock with a PIN'));
  assert.equal(link.length, 1, 'the sidebar’s "lock with a PIN" link is gone — re-anchor this test');
  link[0].props.onClick();
  draw(mod.StewDashboard, {});                    // Settings mounts here and its one-shot effect queues…
  const after = draw(mod.StewDashboard, {});      // …and this draw is the one that shows what it did
  const r = find(after, n => n.type === 'section' && n.props['aria-label']);
  assert.equal(r.length, 1, 'following "lock with a PIN" opened no settings page');
  assert.equal(r[0].props['aria-label'], 'Church key',
    'following "lock with a PIN" landed on "' + r[0].props['aria-label'] + '". The console lock is folded ' +
    'into the Church key card, so any other page is a dead end');
  const dlg = find(after, n => n.props && n.props.role === 'dialog');
  assert.ok(dlg.length >= 1,
    'the one-shot "pin" intent no longer opens the PIN dialog. The link is the only way into locking this ' +
    'console from the sidebar, and without a PIN the church key sits unencrypted on this computer');
});

// ── NETWORKS SWITCH OFF: a deep link to "network" must land somewhere sensible, never blank ──────────────
test('NETWORKS OFF: a deep link to "network" opens another page with cards of its own, not a blank and not the Network page', () => {
  const s = settings('network', { networks: false });
  assert.equal(region(s.tree).length, 1, 'the deep link to "network" opened no page at all');
  assert.ok(cardsOn(s.tree).length >= 1, 'the deep link to "network" landed on a page with no cards (a blank detail)');
  assert.ok(!cardsOn(s.tree).includes('Network'), 'the Network card is drawn with the switch off');
  const cur = openRow(s.tree);
  assert.ok(cur, 'no row in the list is marked as the open page');
  assert.ok(!rows(s.tree).some(r => /Belong to a group of churches/.test(JSON.stringify(r.props.children))), 'the Network row is in the list with the switch off');
  // It lands on the first page of the Network page's own group (Infrastructure): Relays. That is the designed
  // fallback, and it is the ONE Relays page (the fix-it control lives there once), not a second copy of it.
  assert.deepEqual(cardsOn(s.tree), cardsOn(settings('relays', { networks: false }).tree), 'the "network" deep link did not land on the plain Relays page');
});

// 2026-11-12: the group "People" became "Congregation" and the item "Congregation features" became "Features".
// Help articles quote that path as text. help-data.jsx is DATA (an object literal assigned to window.HelpData),
// so it is EXECUTED here, not text-matched; the expected path is derived from the real SETTINGS_GROUPS.
test('every help article that names the Features page quotes the path the navigation really has', () => {
  const win = {};
  new Function('window', readFileSync(join(ROOT, 'app/help-data.jsx'), 'utf8'))(win);
  const strings = [];
  (function walk(v) { if (typeof v === 'string') strings.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); })(win.HelpData);
  const { groups } = catalogue();
  const group = groups.find(([, items]) => items.some(p => p.k === 'features'));
  assert.ok(group, 're-anchor: no group holds the features page');
  const item = group[1].find(p => p.k === 'features');
  const want = `Settings → ${group[0]} → ${item.n}`;
  const quoting = strings.filter(s => s.includes('Settings → ') && /Features|Congregation features/.test(s));
  assert.ok(quoting.length >= 3, `expected the three help passages that point at the Features page, found ${quoting.length}`);
  for (const s of quoting) assert.ok(s.includes(want), `help says a path that is not the navigation's "${want}": ${s.slice(0, 140)}`);
  assert.ok(!strings.some(s => /Settings → People/.test(s)), 'a help article still sends the steward to Settings → People');
});
