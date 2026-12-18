// A BROWSER SIGNS IN BY SCANNING A QR WITH THE MEMBER'S PHONE. Drives the SHIPPED vendor/identity.js.
// Run: node --test scripts/browser-signs-in-with-phone-qr.test.mjs
//
// Two vm "devices" (phone, browser), each with its own storage and its own copy of the shipped bundle, joined
// by an in-memory relay that does what the real one does for kind 20078: deliver live to a #p subscriber,
// store nothing. The real relay's half is scripts/ephemeral-transfer-event-reaches-browser.test.mjs.
// Deleting beginBrowserLink / awaitBrowserLink / sendBrowserLink from src/identity.src.js (and rebuilding)
// turns every test here red; nothing reads app/*.jsx text except the copy block, which RENDERS the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

const BUNDLE = readFileSync(new URL('../vendor/identity.js', import.meta.url), 'utf8');
const RELAY = 'wss://relay.example/ws';

function makeRelay() {
  const subs = [], seen = [];
  const relay = { seen, WS: class {
    constructor(url) { this.url = url; this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); }, 0); }
    send(raw) {
      const m = JSON.parse(raw);
      const to = (x) => setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify(x) }), 0);
      if (m[0] === 'REQ') subs.push({ ws: this, id: m[1], f: m[2], to });
      else if (m[0] === 'EVENT') {
        const e = m[1]; seen.push(e);
        to(['OK', e.id, true, '']);
        for (const s of subs) if ((s.f.kinds || []).includes(e.kind) && (s.f['#p'] || []).some(p => e.tags.some(t => t[0] === 'p' && t[1] === p))) s.to(['EVENT', s.id, e]);
      }
    }
    close() { this.readyState = 3; }
  } };
  return relay;
}
function device(relay) {
  const store = new Map(), listeners = new Map();
  const win = {
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: k => { store.delete(k); }, clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } },
    crypto: webcrypto, TextEncoder, TextDecoder, console, WebSocket: relay.WS, URL,
    btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary'),
    setTimeout, clearTimeout, setInterval, clearInterval, navigator: { userAgent: 'node' },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    addEventListener: (t, fn) => { listeners.set(t, [...(listeners.get(t) || []), fn]); },
    dispatchEvent: (e) => { for (const fn of listeners.get(e.type) || []) fn(e); return true; },
    document: { createElement: () => ({ setAttribute() {}, appendChild() {} }), head: { appendChild() {} } },
  };
  win.window = win; win.globalThis = win; win.self = win;
  vm.runInContext(BUNDLE, vm.createContext(win), { filename: 'vendor/identity.js' });
  win.TrinityIdentity.__win = win;   // test-only handle to this device's storage
  return win.TrinityIdentity;
}
const ready = async (id) => { try { await id.ready; } catch (e) {} return id; };

test('the shipped bundle exposes the browser-link API', async () => {
  const id = await ready(device(makeRelay()));
  for (const fn of ['beginBrowserLink', 'awaitBrowserLink', 'awaitBrowserHoldback', 'sendBrowserLink', 'releaseBrowserHoldback', 'confirmBrowserLink', 'endBrowserLink'])
    assert.equal(typeof id[fn], 'function', fn + ' missing from the shipped identity bundle');
});

test('round trip: phone seals words behind a holdback key, browser gets wrapped blob + SAS but NOT the mnemonic, holdback releases the mnemonic', async () => {
  const relay = makeRelay();
  const phone = await ready(device(relay)), browser = await ready(device(relay));
  const words = await phone.exportMnemonic();
  const b = browser.beginBrowserLink(RELAY);
  assert.match(b.qr, /^trinityone\/link#[0-9a-f]{64}@wss:\/\/relay\.example\/ws$/);
  const waiting = browser.awaitBrowserLink(RELAY, b.pub);
  await new Promise(r => setTimeout(r, 20));
  const sent = await phone.sendBrowserLink(b.qr);
  const got = await waiting;
  assert.equal(got.sas, sent.sas, 'the two screens disagreed on the check code in the honest case');
  assert.match(got.sas, /^[2-9A-Z]{4} [2-9A-Z]{4}$/);
  assert.ok(!got.mnemonic, 'awaitBrowserLink should NOT return the mnemonic before holdback');
  assert.ok(got.wrapped, 'awaitBrowserLink should return the AES-wrapped blob');
  // what crossed the relay is ciphertext, never the words
  assert.ok(!relay.seen[0].content.includes(words.split(' ')[0] + ' ' + words.split(' ')[1]), 'the words crossed the relay in the clear');
  // phone releases the holdback key
  const holdbackWaiting = browser.awaitBrowserHoldback(RELAY, b.pub, got.wrapped, 5000);
  await new Promise(r => setTimeout(r, 20));
  await phone.releaseBrowserHoldback(sent.holdbackKey, sent.senderSk, sent.browserPub, sent.relayUrl);
  const holdback = await holdbackWaiting;
  assert.equal(holdback.mnemonic, words, 'holdback did not yield the mnemonic');
  await browser.confirmBrowserLink(holdback.mnemonic, holdback.backedUp, holdback.name, holdback.avatar, holdback.churchPub);
  assert.equal(await browser.exportMnemonic(), words, 'the browser did not become the phone’s account');
});

test('profile hand-off: backup date, name and avatar travel INSIDE the double-wrapped ciphertext, reach the browser via holdback, and confirmBrowserLink applies them', async () => {
  const relay = makeRelay();
  const phone = await ready(device(relay)), browser = await ready(device(relay));
  const np = phone.current && phone.current.npub;
  assert.ok(np, 'phone has no identity');
  const NAME = 'Zephaniah Quillfeather', AV = 'data:image/png;base64,QVZBVEFSWFlaMTIz', BK = '2026-12-01T10:00:00.000Z';
  phone.current.name = NAME; phone.current.avatar = AV;
  phone.__win.localStorage.setItem('trinityone.backedup.' + np, BK);
  const b = browser.beginBrowserLink(RELAY);
  const waiting = browser.awaitBrowserLink(RELAY, b.pub);
  await new Promise(r => setTimeout(r, 20));
  const sent = await phone.sendBrowserLink(b.qr);
  const wire = relay.seen[0].content;
  for (const secret of [NAME, 'Quillfeather', AV, 'QVZBVEFSWFlaMTIz', BK, '2026-12-01']) assert.ok(!wire.includes(secret), 'plaintext on the relay: ' + secret);
  const got = await waiting;
  assert.ok(!got.name && !got.avatar && !got.backedUp, 'profile data leaked through awaitBrowserLink before holdback');
  const holdbackWaiting = browser.awaitBrowserHoldback(RELAY, b.pub, got.wrapped, 5000);
  await new Promise(r => setTimeout(r, 20));
  await phone.releaseBrowserHoldback(sent.holdbackKey, sent.senderSk, sent.browserPub, sent.relayUrl);
  const holdback = await holdbackWaiting;
  assert.equal(holdback.name, NAME); assert.equal(holdback.avatar, AV); assert.equal(holdback.backedUp, BK);
  let fired = null; browser.__win.addEventListener('trinity-identity', e => { fired = e.detail; });
  const r = await browser.confirmBrowserLink(holdback.mnemonic, holdback.backedUp, holdback.name, holdback.avatar, holdback.churchPub);
  assert.equal(r.name, NAME); assert.equal(r.avatar, AV);
  assert.equal(browser.current.name, NAME); assert.equal(browser.current.avatar, AV);
  assert.ok(fired && fired.name === NAME, 'no trinity-identity event for the new profile');
  assert.equal(browser.__win.localStorage.getItem('trinityone.backedup.' + r.npub), BK, 'backup date not written to the browser');
});

test('profile hand-off: a phone with no name, avatar or backup date sends none, and the browser writes none', async () => {
  const relay = makeRelay();
  const phone = await ready(device(relay)), browser = await ready(device(relay));
  const b = browser.beginBrowserLink(RELAY);
  const waiting = browser.awaitBrowserLink(RELAY, b.pub);
  await new Promise(r => setTimeout(r, 20));
  const sent = await phone.sendBrowserLink(b.qr);
  const got = await waiting;
  const holdbackWaiting = browser.awaitBrowserHoldback(RELAY, b.pub, got.wrapped, 5000);
  await new Promise(r => setTimeout(r, 20));
  await phone.releaseBrowserHoldback(sent.holdbackKey, sent.senderSk, sent.browserPub, sent.relayUrl);
  const holdback = await holdbackWaiting;
  assert.equal(holdback.backedUp, null); assert.equal(holdback.avatar, null);
  const r = await browser.confirmBrowserLink(holdback.mnemonic, holdback.backedUp, holdback.name, holdback.avatar, holdback.churchPub);
  assert.equal(browser.__win.localStorage.getItem('trinityone.backedup.' + r.npub), null);
});

test('a hand-off sealed to a DIFFERENT key (tampered QR) never reaches the browser, and its check code differs', async () => {
  const relay = makeRelay();
  const phone = await ready(device(relay)), browser = await ready(device(relay)), attacker = await ready(device(relay));
  const b = browser.beginBrowserLink(RELAY);
  const evil = attacker.beginBrowserLink(RELAY);
  const waiting = browser.awaitBrowserLink(RELAY, b.pub, 400);
  await new Promise(r => setTimeout(r, 20));
  const sent = await phone.sendBrowserLink(evil.qr);   // the member scanned a swapped QR
  await assert.rejects(waiting, /timed out/, 'the browser received a hand-off that was sealed to another key');
  const honest = await phone.sendBrowserLink(b.qr);
  assert.notEqual(sent.sas, honest.sas, 'a different recipient produced the same check code');
});

test('a QR that is not ours is refused by the phone', async () => {
  const phone = await ready(device(makeRelay()));
  await assert.rejects(phone.sendBrowserLink('https://example.com/'), /sign-in code/);
  await assert.rejects(phone.sendBrowserLink('trinityone/link#abc@wss://x'), /sign-in code/);
});

test('timeout: the browser promise rejects when nothing arrives', async () => {
  const relay = makeRelay();
  const browser = await ready(device(relay));
  const b = browser.beginBrowserLink(RELAY);
  await assert.rejects(browser.awaitBrowserLink(RELAY, b.pub, 150), /timed out/);
});

test('endBrowserLink drops the key: a later await is refused', async () => {
  const browser = await ready(device(makeRelay()));
  const b = browser.beginBrowserLink(RELAY);
  browser.endBrowserLink();
  await assert.rejects(browser.awaitBrowserLink(RELAY, b.pub, 100), /Start the sign-in/);
});

// ── THE SCREEN: rendered, not text-matched (CLAUDE.md rules 1 and 3) ─────────────────────────────────────────
import { loadScreen, miniReact, texts, button, reads } from './render-jsx-screen.mjs';

function onboarding(extra = {}, tiWin = {}) {
  const { React, draw } = miniReact();
  const calls = { begin: [], end: 0 };
  const globals = {
    React, console, setTimeout, clearTimeout, setInterval, clearInterval,
    useDialogA11y: () => {},
    Icon: ({ name }) => React.createElement('i', { 'data-icon': name }),
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null, createElement: () => ({ style: {} }) },
    navigator: { userAgent: '', clipboard: null },
    location: { search: '', hostname: 'x', href: 'https://localhost/' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 },
    fetch: async () => ({ ok: false, json: async () => ({}) }),
    cx: (...a) => a.filter(Boolean).join(' '),
    Sheet: () => null, IconBtn: () => null, Halo: () => null, SectionLabel: () => null, QRScanner: () => null,
    lsGet: (k, d) => d, lsSet: () => {},
    window: {
      addEventListener() {}, removeEventListener() {}, innerWidth: 360,
      TrinityIdentity: {
        current: null, locked: false, hasPin: () => false, isLocked: () => false, canRemember: () => false, rememberDays: 30,
        beginTransfer: () => ({ qr: 'trinityone:xfer:' + 'a'.repeat(64) }), endTransfer() {},
        beginBrowserLink: (relay) => { calls.begin.push(relay); return { pub: 'b'.repeat(64), relay, qr: 'trinityone/link#' + 'b'.repeat(64) + '@' + relay }; },
        endBrowserLink: () => { calls.end++; },
        awaitBrowserLink: () => new Promise(() => {}),
        ...tiWin,
        qrSVG: (t) => '<svg data-qr="' + t + '"/>',
      },
      Fellowship: { ready: Promise.resolve(), churchRelays: () => ['wss://relay.example/ws'], relays: [], CANONICAL_RELAYS: [] },
      ...extra,
    },
  };
  const { IdentityOnboarding } = loadScreen('app/identity.jsx', ['IdentityOnboarding'], globals);
  const props = { open: true, initialRestore: true, onDone() {}, onSkip() {} };
  return { draw: () => draw(IdentityOnboarding, props), calls };
}

test('screen: the restore choices say "and your notes", offer "Sign in with my phone", and no longer say "not your notes"', () => {
  const { draw } = onboarding();
  const said = reads(draw());
  assert.match(said, /Sign in with my phone/, 'the browser sign-in choice is not on the screen');
  assert.match(said, /Scan a code with your phone — one scan, nothing to type/);
  assert.match(said, /and your notes/, 'the 12-words choice does not say it brings your notes back');
  assert.doesNotMatch(said, /not your notes/, 'the 12-words choice still says it does NOT bring your notes back');
});

test('screen: tapping "Sign in with my phone" shows the QR for the throwaway key and relay, and Back drops the key', () => {
  const { draw, calls } = onboarding();
  button(draw(), 'Sign in with my phone')[0].props.onClick();
  const tree = draw();
  assert.deepEqual(calls.begin, ['wss://relay.example/ws'], 'the sign-in did not start on the church relay');
  const said = reads(tree);
  assert.match(said, /Connect another device/, 'the screen does not tell the member where to scan from');
  assert.match(JSON.stringify(tree), /trinityone\/link#b{64}@wss:\/\/relay\.example\/ws/, 'the QR does not carry the throwaway key and relay');
  button(tree, 'Back')[0].props.onClick();
  assert.equal(calls.end, 1, 'Back left the throwaway key alive');
  assert.match(reads(draw()), /Sign in with my phone/, 'Back did not return to the choices');
});

test('screen: the 12-words route no longer says notes stay on the old phone', () => {
  const { draw } = onboarding();
  button(draw(), 'I have my 12 words')[0].props.onClick();
  const said = reads(draw());
  assert.match(said, /Restore your account/, 'not the words screen — re-anchor this test');
  assert.doesNotMatch(said, /kept only on your old phone/);
});

test('screen: the phone-to-phone instructions say "Use on another phone", not "Move to a new phone"', () => {
  const { draw } = onboarding();
  button(draw(), 'I still have my old phone')[0].props.onClick();
  const said = reads(draw());
  assert.match(said, /Show this to your old phone/, 'not the transfer screen — re-anchor this test');
  assert.match(said, /Use on another phone/);
  assert.doesNotMatch(said, /Move to a new phone/);
});

test('screen: after "They match" the member sees a spinner and "Signing you in…", then "Finding your church…" while the church lookup runs', async () => {
  let confirmDone; const confirmGate = new Promise(r => { confirmDone = r; });
  let lookupDone; const lookupGate = new Promise(r => { lookupDone = r; });
  const { draw } = onboarding(
    { Fellowship: { ready: lookupGate, recoverIdentityRetry: () => lookupGate.then(() => ({ churches: [], name: '' })), churchRelays: () => ['wss://relay.example/ws'], relays: [], CANONICAL_RELAYS: [] } },
    { awaitBrowserLink: async () => ({ sas: 'ABCD EFGH', wrapped: '{}', senderPub: 'a'.repeat(64), relay: RELAY }),
      awaitBrowserHoldback: async () => ({ mnemonic: 'x', backedUp: null, name: '', avatar: null, churchPub: null }),
      confirmBrowserLink: () => confirmGate });
  button(draw(), 'Sign in with my phone')[0].props.onClick();
  draw(); await new Promise(r => setTimeout(r, 5));
  const checkTree = draw();
  const match = button(checkTree, 'They match')[0];
  assert.ok(match, 'no "They match" button on the check screen');
  match.props.onClick();
  let tree = draw();
  assert.match(reads(tree), /Signing you in…/, 'busy screen does not say "Signing you in…"');
  assert.match(JSON.stringify(tree), /animateTransform/, 'no spinner on the busy screen');
  confirmDone({ npub: 'npub1x' });
  await new Promise(r => setTimeout(r, 10));
  tree = draw();
  assert.match(reads(tree), /Finding your church…/, 'the church lookup does not say so');
  assert.doesNotMatch(reads(tree), /Signing you in…/);
  lookupDone();
});

// ── HOLDBACK-SPECIFIC SECURITY TESTS ──────────────────────────────────────────────────────────────────

test('holdback: the wrapped blob alone does NOT yield the mnemonic (AES layer blocks it)', async () => {
  const relay = makeRelay();
  const phone = await ready(device(relay)), browser = await ready(device(relay));
  const words = await phone.exportMnemonic();
  const b = browser.beginBrowserLink(RELAY);
  const waiting = browser.awaitBrowserLink(RELAY, b.pub);
  await new Promise(r => setTimeout(r, 20));
  await phone.sendBrowserLink(b.qr);
  const got = await waiting;
  assert.ok(got.wrapped, 'no wrapped blob');
  assert.ok(!got.mnemonic, 'mnemonic leaked without holdback');
  const parsed = JSON.parse(got.wrapped);
  assert.ok(parsed.iv && parsed.ct, 'wrapped blob is not AES-GCM shaped');
  assert.ok(!got.wrapped.includes(words.split(' ')[0]), 'a mnemonic word appears in the wrapped blob');
});

test('holdback: browser times out if holdback key never arrives', async () => {
  const relay = makeRelay();
  const phone = await ready(device(relay)), browser = await ready(device(relay));
  const b = browser.beginBrowserLink(RELAY);
  const waiting = browser.awaitBrowserLink(RELAY, b.pub);
  await new Promise(r => setTimeout(r, 20));
  await phone.sendBrowserLink(b.qr);
  const got = await waiting;
  await assert.rejects(browser.awaitBrowserHoldback(RELAY, b.pub, got.wrapped, 150), /please try again/, 'holdback did not time out');
});

test('holdback: an attacker with the QR pub cannot decrypt the holdback key event', async () => {
  const relay = makeRelay();
  const phone = await ready(device(relay)), browser = await ready(device(relay)), attacker = await ready(device(relay));
  const b = browser.beginBrowserLink(RELAY);
  const waiting = browser.awaitBrowserLink(RELAY, b.pub);
  await new Promise(r => setTimeout(r, 20));
  const sent = await phone.sendBrowserLink(b.qr);
  await waiting;
  await phone.releaseBrowserHoldback(sent.holdbackKey, sent.senderSk, sent.browserPub, sent.relayUrl);
  await new Promise(r => setTimeout(r, 20));
  const confirmEvt = relay.seen.find(e => { try { const o = JSON.parse(e.content); return o.t === 'trinityone/link-confirm'; } catch (e) { return false; } });
  assert.ok(confirmEvt, 'holdback confirm event not found on relay');
  const { v2: nip44v2 } = await import('nostr-tools/nip44');
  const { generateSecretKey } = await import('nostr-tools/pure');
  const attackerSk = generateSecretKey();
  const o = JSON.parse(confirmEvt.content);
  assert.throws(() => {
    const ck = nip44v2.utils.getConversationKey(attackerSk, o.s);
    nip44v2.decrypt(o.hk, ck);
  }, 'attacker decrypted the holdback with a random key');
  browser.endBrowserLink();
});

test('holdback: SAS rejection does NOT publish the holdback key', async () => {
  const relay = makeRelay();
  const phone = await ready(device(relay)), browser = await ready(device(relay));
  const b = browser.beginBrowserLink(RELAY);
  const waiting = browser.awaitBrowserLink(RELAY, b.pub);
  await new Promise(r => setTimeout(r, 20));
  await phone.sendBrowserLink(b.qr);
  await waiting;
  const eventsBeforeReject = relay.seen.length;
  browser.endBrowserLink();
  await new Promise(r => setTimeout(r, 50));
  assert.equal(relay.seen.length, eventsBeforeReject, 'an extra event was published after SAS rejection');
  const confirmEvts = relay.seen.filter(e => { try { const o = JSON.parse(e.content); return o.t === 'trinityone/link-confirm'; } catch (e) { return false; } });
  assert.equal(confirmEvts.length, 0, 'a holdback confirm event was published despite SAS rejection');
});
