// THE CONSOLE'S "LICENSED TRANSLATIONS" SECTION IS ON THE SCREEN — POINT OF USE (CLAUDE.md rules 1 and 3).
//   Run: node --test scripts/bible-api-console-section-renders.test.mjs
// DashLicensedBibles and DashResources are sliced out of the shipped app/stew-dashboard.jsx, compiled and RENDERED through the
// mini React; the handlers a finger would trigger are called and the drawn tree is read. Nothing matches text in app/*.jsx.
// SABOTAGE (each reds the named tests): delete the `btn('bibles', ...)` tab or the `<DashLicensedBibles />` branch in DashResources
// (test 1); delete the Validate button's validateKey call (2, 3); drop the radio (3); make Save call publishBibleApi with the
// wrong shape or not at all (4); delete the onboarding explainer block (5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadComponent, Stub, settle } from './console-component-rig.mjs';
import { miniReact, find, texts } from './render-jsx-screen.mjs';

const said = (t) => texts(t).join(' | ');
const flush = async () => { await settle(); await settle(); };
const T = [{ id: 'NLT', providerBibleId: 'b1', name: 'New Living Translation', abbreviation: 'NLT' }, { id: 'NIV', providerBibleId: 'b2', name: 'New International Version', abbreviation: 'NIV' }];

async function section({ saved = null, validate = async () => ({ valid: true, translations: T }), publish = async () => ({ ok: 1 }) } = {}) {
  const { React, draw } = miniReact(); const calls = [];
  const Steward = { subscribeBibleApi: (cb) => { cb(saved); return () => {}; }, lastSaveFailure: () => '',
    publishBibleApi: (...a) => { calls.push(['publish', ...a]); return publish(...a); }, removeBibleApi: () => { calls.push(['remove']); return Promise.resolve(true); } };
  const BibleProviders = { providers: { 'api-bible': { id: 'api-bible', name: 'API.Bible', validateKey: (k) => { calls.push(['validate', k]); return validate(k); } } } };
  const mod = await loadComponent('app/stew-dashboard.jsx', ['function DashLicensedBibles() {'], { React, window: { Steward, BibleProviders } });
  let tree = draw(mod.DashLicensedBibles, {});
  const paint = () => (tree = draw(mod.DashLicensedBibles, {}));
  paint();
  const btn = (re) => find(tree, n => n.type === 'button' && re.test(texts({ kids: n.kids }).join(' ').trim()))[0];
  const keyInput = () => find(tree, n => n.type === 'input' && n.props['aria-label'] === 'API key')[0];
  return { calls, tree: () => tree, paint, btn, keyInput, type: (v) => { keyInput().props.onChange({ target: { value: v } }); paint(); },
    validateNow: async () => { btn(/^Validate$/).props.onClick(); paint(); await flush(); paint(); } };
}

test('Resources has a Bibles tab and choosing it puts the section on the screen', async () => {
  const { React, draw } = miniReact();
  const mod = await loadComponent('app/stew-dashboard.jsx', ['function DashResources({ initialView, onViewConsumed } = {}) {'], {
    React, window: {}, Icon: Stub('Icon'), BulkUploadModal: Stub('BulkUploadModal'), DashPlans: Stub('DashPlans'), DashDevotionals: Stub('DashDevotionals'),
    DashVersePrompt: Stub('DashVersePrompt'), DashPlanning: Stub('DashPlanning'), DashSermons: Stub('DashSermons'), DashLicensedBibles: Stub('DashLicensedBibles') });
  // RESOURCES_VIEWS is a top-level const the slice does not carry; the app file defines it, so supply the shipped list by evaluating the same literal.
  const src = (await import('node:fs')).readFileSync(new URL('../app/stew-dashboard.jsx', import.meta.url), 'utf8');
  assert.ok(/RESOURCES_VIEWS = \[[^\]]*'bibles'/.test(src), 'control: bibles is not in RESOURCES_VIEWS');
  globalThis.RESOURCES_VIEWS = ['plans', 'devotionals', 'media', 'verse', 'planning', 'bibles'];
  let tree = draw(mod.DashResources, {});
  const tab = find(tree, n => n.type === 'button' && texts({ kids: n.kids }).join(' ').trim() === 'Bibles');
  assert.equal(tab.length, 1, 'no "Bibles" tab on the Resources page');
  assert.equal(find(tree, n => n.type && n.type.name === 'DashLicensedBibles').length, 0, 'control: section shown before the tab was chosen');
  tab[0].props.onClick(); tree = draw(mod.DashResources, {});
  assert.equal(find(tree, n => n.type && n.type.name === 'DashLicensedBibles').length, 1, 'the Bibles tab does not render the Licensed Translations section');
});

test('first visit: onboarding explainer, a DISABLED API.Bible provider dropdown, a key field and a Validate button', async () => {
  const s = await section();
  assert.match(said(s.tree()), /Add licensed Bible translations/); assert.match(said(s.tree()), /api\.bible/);
  assert.match(said(s.tree()), /The free plan includes 3 copyrighted translations/);
  const sel = find(s.tree(), n => n.type === 'select')[0];
  assert.ok(sel && sel.props.disabled, 'provider dropdown missing or not disabled'); assert.match(said(s.tree()), /API\.Bible/);
  assert.ok(s.keyInput(), 'no key input'); assert.ok(s.btn(/^Validate$/), 'no Validate button');
  assert.equal(find(s.tree(), n => n.type === 'input' && n.props.type === 'checkbox').length, 0, 'translations shown before a key was validated');
});

test('Validate calls the provider with the typed key, then lists the translations as checkboxes with a Default radio each', async () => {
  const s = await section();
  s.type('abc123'); await s.validateNow();
  assert.deepEqual(s.calls.filter(c => c[0] === 'validate'), [['validate', 'abc123']]);
  assert.equal(find(s.tree(), n => n.type === 'input' && n.props.type === 'checkbox').length, 2);
  assert.equal(find(s.tree(), n => n.type === 'input' && n.props.type === 'radio').length, 2);
  assert.match(said(s.tree()), /New Living Translation/);
});

test('a key that cannot be checked shows "Could not reach API.Bible…" and no translations', async () => {
  const s = await section({ validate: async () => ({ valid: false, error: 'network' }) });
  s.type('abc'); await s.validateNow();
  assert.match(said(s.tree()), /Could not reach API\.Bible\. Check your connection and try again\./);
  assert.equal(find(s.tree(), n => n.type === 'input' && n.props.type === 'checkbox').length, 0);
});
test('a key API.Bible refuses says so, distinct from the network message', async () => {
  const s = await section({ validate: async () => ({ valid: false, error: 'badkey' }) });
  s.type('nope'); await s.validateNow(); assert.match(said(s.tree()), /did not accept that key/);
});
test('while checking, a status line is shown', async () => {
  let release; const s = await section({ validate: () => new Promise((r) => { release = r; }) });
  s.type('abc'); s.btn(/^Validate$/).props.onClick(); s.paint();
  assert.match(said(s.tree()), /Checking your key/); release({ valid: true, translations: T }); await flush();
});

test('Save publishes exactly the ticked translations, key and default through Steward.publishBibleApi', async () => {
  const s = await section();
  s.type('  abc123 '); await s.validateNow();
  assert.equal(s.btn(/^Save$/).props.disabled, true, 'Save enabled with nothing ticked');
  const boxes = () => find(s.tree(), n => n.type === 'input' && n.props.type === 'checkbox');
  boxes()[1].props.onChange(); s.paint();               // tick NIV only
  find(s.tree(), n => n.type === 'input' && n.props.type === 'radio' && n.props['aria-label'] === 'Default: New International Version')[0].props.onChange(); s.paint();
  s.btn(/^Save$/).props.onClick(); s.paint(); await flush(); s.paint();
  const p = s.calls.filter(c => c[0] === 'publish');
  assert.equal(p.length, 1, 'Save did not publish');
  assert.deepEqual(p[0][1], { provider: 'api-bible', key: 'abc123', translations: [{ id: 'NIV', providerBibleId: 'b2', name: 'New International Version', abbreviation: 'NIV', default: true }] });
  assert.match(said(s.tree()), /Saved\./);
});
test('a Save the relay refused says NOT saved', async () => {
  const s = await section({ publish: async () => null });
  s.type('k'); await s.validateNow();
  find(s.tree(), n => n.type === 'input' && n.props.type === 'checkbox')[0].props.onChange(); s.paint();
  s.btn(/^Save$/).props.onClick(); s.paint(); await flush(); s.paint();
  assert.match(said(s.tree()), /Not saved/); assert.doesNotMatch(said(s.tree()), /Saved\. Members/);
});

test('with a saved list: shows it, collapses the explainer behind "How does this work?", and Remove calls removeBibleApi', async () => {
  const s = await section({ saved: { provider: 'api-bible', hasKey: true, translations: [{ id: 'NLT', providerBibleId: 'b1', name: 'New Living Translation', default: true }] } });
  assert.match(said(s.tree()), /New Living Translation \| +\(default\)/);
  assert.doesNotMatch(said(s.tree()), /Add licensed Bible translations/, 'explainer still open after a key is saved');
  assert.ok(s.btn(/How does this work\?/));
  assert.equal(s.keyInput(), undefined, 'key field shown before Change');
  s.btn(/^Remove$/).props.onClick(); await flush();
  assert.deepEqual(s.calls.filter(c => c[0] === 'remove'), [['remove']]);
});
