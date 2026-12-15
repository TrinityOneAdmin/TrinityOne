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
  return win.TrinityIdentity;
}
const ready = async (id) => { try { await id.ready; } catch (e) {} return id; };

test('the shipped bundle exposes the browser-link API', async () => {
  const id = await ready(device(makeRelay()));
  for (const fn of ['beginBrowserLink', 'awaitBrowserLink', 'sendBrowserLink', 'confirmBrowserLink', 'endBrowserLink'])
    assert.equal(typeof id[fn], 'function', fn + ' missing from the shipped identity bundle');
});

test('round trip: the phone seals its words, the browser opens them, both show the same check code, and the browser becomes that account', async () => {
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
  assert.equal(got.mnemonic, words);
  // what crossed the relay is ciphertext addressed to the throwaway key, ephemeral kind, never the words
  assert.equal(relay.seen.length, 1);
  assert.equal(relay.seen[0].kind, 20078);
  assert.ok(!relay.seen[0].content.includes(words.split(' ')[0] + ' ' + words.split(' ')[1]), 'the words crossed the relay in the clear');
  await browser.confirmBrowserLink(got.mnemonic);
  assert.equal(await browser.exportMnemonic(), words, 'the browser did not become the phone’s account');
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
