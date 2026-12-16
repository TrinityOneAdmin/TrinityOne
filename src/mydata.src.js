// mydata.src.js -- user-owned data (bundled -> vendor/mydata.js).
//
// SPINE: the user's key is their portable database. Two backends behind ONE interface
// (getDoc/putDoc): LocalBackend (synchronous on-device working copy) and NostrBackend, which
// WRAPS the local copy and adds encrypted publish + multi-device sync on top -- so the API
// above the backend line, and every screen, are unchanged. Per the approved proposal
// (reference/proposal-mydata-nostr-backend.md): uniform NIP-78 (kind 30078) docs, NIP-44
// encryption for private types (notes/journal/prayer), item-merge + tombstone reconciliation,
// key from window.TrinityIdentity, relays from window.Fellowship. Relays are sync; the local
// copy stays authoritative. Web ephemeral identity -> local-only (sync no-ops gracefully).
import { SimplePool } from 'nostr-tools/pool';
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { privateKeyFromSeedWords } from 'nostr-tools/nip06';
import { v2 as nip44 } from 'nostr-tools/nip44';

// ---------------------------------------------------------------------------
// Backend interface (the swap point). LOCAL implementation only this slice.
//   getDoc(key) -> value | null        putDoc(key, value) -> void
// A "doc" is a whole collection (an array) or the settings object. The future
// NostrBackend maps each doc key to a replaceable event (kind 30078, d=key),
// encrypting private docs -- same two methods, async-capable later.
// ---------------------------------------------------------------------------
function LocalBackend(ns) {
  var prefix = ns + ':';
  return {
    kind: 'local',
    getDoc: function (key) {
      try { var v = localStorage.getItem(prefix + key); return v == null ? null : JSON.parse(v); }
      catch (e) { return null; }
    },
    putDoc: function (key, value) {
      try { localStorage.setItem(prefix + key, JSON.stringify(value)); } catch (e) {}
    },
  };
}

// ---------------------------------------------------------------------------
// NostrBackend: wraps a LocalBackend `cache` and syncs it to relays.
//   - getDoc(key)        -> from the cache (synchronous, unchanged behavior)
//   - putDoc(key, value) -> write cache (sync) + track tombstones + queue an encrypted publish
//   - startSync(onChange)-> derive the key, pull + reconcile, then publish local up (migration)
// Each synced doc is a replaceable NIP-78 event (kind 30078, addressed by a `d` tag).
// ---------------------------------------------------------------------------
function NostrBackend(cache) {
  var KIND = 30078;
  // docKey -> { d: tag, priv: encrypt with NIP-44 }
  // SECURITY-AUDIT-2026-07-20 C1 (CRITICAL): highlights/bookmarks/settings used to publish priv:false —
  // signed, timestamped, PLAINTEXT, fanned out to every relay in the pool. accept() requires isMember to
  // write a kind-30078, so the AUTHORS of these docs are BY CONSTRUCTION the church's members: one
  // anonymous REQ for #d=trinityone/highlights returned a list of every member pubkey (plus which verses
  // each highlighted, and when). That is the same arrest list the 07-13 roster gate removed, re-exposed
  // through a d-tag nobody thought of as sensitive. settings compounded it by carrying plansFollowed —
  // church-published plan ids, which bind a pubkey to a SPECIFIC congregation.
  // Nothing is lost by encrypting: pull() only ever reads authors:[pub] — your own docs — and no other
  // code in the tree subscribes to these d-tags. The relay-side default-deny gate (ea203ec) is the other
  // half of this fix; encrypting here means a non-enforcing relay in the pool can't leak them either.
  // Personal documents (highlights, bookmarks, notes, journal, prayer, settings) SYNC across the member's
  // devices, encrypted (NIP-44, self-sealed; the relay admits author-only reads). Owner decision 2026-12-15
  // REVERSES D1 (2026-09-27, device-only). chatseen is also wiped at lock and restores from here.
  // NOTE the key shapes: the five list types are 'data/' + type; settings is the bare key 'settings'.
  var SYNC = {
    'data/chatseen':    { d: 'trinityone/chatseen',    priv: true },
    'data/highlights':  { d: 'trinityone/highlights',  priv: true },
    'data/bookmarks':   { d: 'trinityone/bookmarks',   priv: true },
    'data/notes':       { d: 'trinityone/notes',       priv: true },
    'data/journal':     { d: 'trinityone/journal',     priv: true },
    'data/prayer':      { d: 'trinityone/prayer',      priv: true },
    'settings':         { d: 'trinityone/settings',    priv: true },
    // Device registry: a FLAT MAP keyed by device id (never an array) so the map reconcile merges per device.
    'devices':          { d: 'trinityone/devices',     priv: true },
  };
  var D_TO_KEY = {};
  Object.keys(SYNC).forEach(function (k) { D_TO_KEY[SYNC[k].d] = k; });

  var pool = new SimplePool();
  // The pool reports EOSE for a relay it could NOT connect to (it closes the sub, and a close counts as EOSE),
  // so "EOSE seen" alone would call an offline phone reconciled. A real connection is the discriminator.
  var _connects = 0;
  pool.onRelayConnectionSuccess = function () { _connects++; };
  var sk = null, pub = null, ck = null;
  // REVIEW-2026-07-20 B2 (data loss): this backend owns its OWN SimplePool, separate from Fellowship's, and
  // never set an auth handler — so it could not answer a NIP-42 challenge. That was harmless while these
  // docs were world-readable, but the relay's read gate is now default-deny and the only rule that serves
  // them is "you may read your own events", which REQUIRES auth. Without this the pull() below silently
  // returns zero events and startSync then republishes the local view over the relay's copy — so a second
  // device, or one that had been cleared, would overwrite the richer remote notes/journal/highlights.
  // Did the pool answer a NIP-42 challenge during the current pull()? If it did but we still received
  // nothing, the pull is INCONCLUSIVE (a default-deny replay may still be in flight), and pushing the local
  // view up would risk overwriting the richer remote — see pull()/startSync below.
  var _pullAuthed = false;
  var _onPullAuth = null;   // pull() installs a hook so a challenge landing after EOSE can extend its window
  pool.automaticallyAuth = function () {
    return async function (authEvent) {
      if (!sk) throw new Error('mydata: no key');
      _pullAuthed = true;
      if (_onPullAuth) { try { _onPullAuth(); } catch (e) {} }
      return finalizeEvent(authEvent, sk);
    };
  };
  var timers = {};
  var onChange = function () {};

  // ADMISSION (RELAY-ADMISSION.md, CLAUDE.md rule 10): these marks say WHICH ROOMS a member reads, so they go
  // only to relays that PROVED they run our software. That is Fellowship.churchRelays() -- the same gated set
  // the member's own wallet backup uses -- NOT the raw candidate list `Fellowship.relays`, and NOT the old
  // hardcoded ws://127.0.0.1:7447 fallback (a relay nobody had proved, and not even a real one on a phone).
  // May be EMPTY (nothing proved yet: cold boot, or no verified relay). Then nothing is dialled: publish()
  // does nothing (local stays authoritative) and pull() reports INCONCLUSIVE, so startSync does not push over
  // a remote copy it never read. `_deferred` remembers it, and 'trinity-relays-verified' re-runs the sync.
  var _deferred = false;
  // True once a pull in THIS session (for this identity) actually reached a proved relay and saw it finish
  // (EOSE or events). Reset at every startSync. publish() refuses to run before it.
  var _reconciled = false;
  var _pulling = null;
  // Sync indicators (Phase 3): read by syncStatus(), announced by 'trinity-mydata-sync'.
  var _syncing = false, _lastSyncTime = 0, _lastPushTime = 0, _touchedKeys = [];
  function fire(name, detail) {
    try { if (typeof window !== 'undefined' && window.dispatchEvent && typeof CustomEvent === 'function') window.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) {}
  }
  // ONE pull at a time: startSync and a publish that finds itself unreconciled share it.
  function sharedPull() {
    if (!_pulling) _pulling = pull().then(function (r) { _pulling = null; return r; }, function (e) { _pulling = null; throw e; });
    return _pulling;
  }
  function reconcileThen(then) {
    sharedPull().then(function () { if (_reconciled) then(); }, function () {});
  }
  function relays() {
    try { var f = window.Fellowship; var r = f && f.churchOwnProvedRelays && f.churchOwnProvedRelays(); return Array.isArray(r) ? r : []; }
    catch (e) { return []; }
  }
  function tombKey(key) { return 'tomb/' + key; }
  function tombAtKey(key) { return 'tombat/' + key; }
  function idset(arr) { var s = new Set(); (arr || []).forEach(function (it) { if (it && it.id != null) s.add(it.id); }); return s; }
  function encode(key, payload) { var j = JSON.stringify(payload); return SYNC[key].priv ? nip44.encrypt(j, ck) : j; }
  // Read BOTH shapes, write only the encrypted one. Members already have plaintext highlights/bookmarks/
  // settings docs sitting on relays from before they were made private; a decrypt-only reader would throw
  // on those and silently drop the member's own data. A NIP-44 ciphertext is base64 and never starts with
  // '{', so the payload is self-identifying. The next publish() rewrites the doc encrypted, so this
  // tolerance ages out on its own — same read-old/write-new migration as the NIP-04→NIP-44 DM change.
  function decode(key, content) {
    var s = String(content || '');
    var plain = s.charAt(0) === '{';   // legacy cleartext payload
    var j = (SYNC[key].priv && !plain) ? nip44.decrypt(s, ck) : s;
    return JSON.parse(j);
  }

  function schedulePublish(key) {
    if (!sk || !SYNC[key]) return;
    clearTimeout(timers[key]);
    timers[key] = setTimeout(function () { publish(key); }, 800);
  }
  function publish(key) {
    if (!sk || !SYNC[key]) return;
    var doc = cache.getDoc(key);
    if (doc == null) return;
    var tombAt = cache.getDoc(tombAtKey(key)) || {};
    var payload = Array.isArray(doc) ? { items: doc, deleted: cache.getDoc(tombKey(key)) || [], deletedAt: Object.keys(tombAt).length ? tombAt : undefined } : { settings: doc };
    var evt = finalizeEvent({ kind: KIND, created_at: Math.floor(Date.now() / 1000), tags: [['d', SYNC[key].d]], content: encode(key, payload) }, sk);
    var targets = relays();
    if (!targets.length) { _deferred = true; return; }   // nothing proved yet: dial nobody, keep the local copy
    // NEVER REPLACE THE RELAY'S COPY FROM A LOCAL STATE THAT HAS NOT BEEN RECONCILED THIS SESSION. A map doc
    // (chatseen) is one replaceable event: publishing {one room} wipes every other room's read state on every
    // device. The locked boot empties chatseen on the assumption that startSync restores it, but the boot pull
    // is skipped when no relay was proved yet, and the retry event is not guaranteed. So the write itself checks:
    // reconcile first (join the pull in flight, or start one), then publish the merged result.
    if (!_reconciled) {
      _deferred = true;
      reconcileThen(function () { publish(key); });
      return;
    }
    try { Promise.any(pool.publish(targets, evt)).then(function () { _lastPushTime = Date.now(); fire('trinity-mydata-sync', { kind: 'push' }); }).catch(function () {}); } catch (e) { /* offline: local stays authoritative */ }
  }

  // merge a remote payload into the local cache; returns true if local changed
  function reconcile(key, payload) {
    if (payload && ('items' in payload)) {
      var local = cache.getDoc(key) || [];
      var tomb = new Set((cache.getDoc(tombKey(key)) || []).concat(payload.deleted || []));
      var localTombAt = cache.getDoc(tombAtKey(key)) || {};
      var remoteTombAt = (payload.deletedAt && typeof payload.deletedAt === 'object') ? payload.deletedAt : {};
      var tombAt = {};
      Object.keys(localTombAt).forEach(function (id) { tombAt[id] = localTombAt[id]; });
      Object.keys(remoteTombAt).forEach(function (id) {
        if (!tombAt[id] || remoteTombAt[id] > tombAt[id]) tombAt[id] = remoteTombAt[id];
      });
      var byId = new Map();
      local.concat(payload.items || []).forEach(function (it) {
        if (!it || it.id == null) return;
        if (tomb.has(it.id)) {
          var delTime = tombAt[it.id];
          if (delTime != null && (it.ts || 0) > delTime) {
            tomb.delete(it.id); delete tombAt[it.id];
          } else {
            return;
          }
        }
        var ex = byId.get(it.id);
        if (!ex || (it.ts || 0) >= (ex.ts || 0)) byId.set(it.id, it);
      });
      var merged = Array.from(byId.values());
      var before = JSON.stringify(cache.getDoc(key)) + '|' + JSON.stringify(cache.getDoc(tombKey(key)));
      cache.putDoc(key, merged);
      cache.putDoc(tombKey(key), Array.from(tomb));
      cache.putDoc(tombAtKey(key), tombAt);
      var localChanged = (JSON.stringify(merged) + '|' + JSON.stringify(Array.from(tomb))) !== before;
      // converge: if our merged view differs from what the relay had, republish
      var remoteSame = JSON.stringify(merged) === JSON.stringify(payload.items || []) &&
                       JSON.stringify(Array.from(tomb)) === JSON.stringify(payload.deleted || []) &&
                       JSON.stringify(tombAt) === JSON.stringify(remoteTombAt);
      if (!remoteSame) schedulePublish(key);
      return localChanged;
    }
    // MAP-SHAPED payload (as opposed to the list shape above). The wire field stays named `settings` for
    // backwards compatibility — every already-published map doc on every relay uses it — but the CACHE KEY is
    // now the key we were actually passed.
    //
    // It used to be hardcoded to the literal 'settings' and ignored `key`, which was invisible while
    // `settings` was the only map-shaped doc. The moment a second one existed (chatseen, 2026-07-30) its
    // remote copy would have been merged into SETTINGS and the doc it belonged to would never have restored —
    // silently, because reconcile returns a boolean and nothing downstream compares keys. Found before
    // shipping the second one, by reading this branch rather than trusting it.
    if (payload && payload.settings) {
      var cur = cache.getDoc(key) || {};
      var next;
      if (key === 'devices') {
        // Per-device merge: each entry is keyed by deviceId. For this device's own entry, local wins
        // (our heartbeat is freshest). For OTHER devices, take whichever has the newer lastSeen —
        // so a rename or remove from another device persists instead of being overwritten.
        var myDevId = null;
        try { myDevId = localStorage.getItem('trinityone.deviceId'); } catch (e) {}
        next = {};
        var allIds = {};
        Object.keys(payload.settings).forEach(function (id) { allIds[id] = true; });
        Object.keys(cur).forEach(function (id) { allIds[id] = true; });
        Object.keys(allIds).forEach(function (id) {
          var remote = payload.settings[id];
          var local = cur[id];
          if (!local) { next[id] = remote; }
          else if (!remote) { next[id] = local; }
          else { next[id] = (remote.lastSeen || '') >= (local.lastSeen || '') ? remote : local; }
        });
      } else {
        next = Object.assign({}, payload.settings, cur); // local wins (never lose a local pref)
      }
      cache.putDoc(key, next);
      if (JSON.stringify(next) !== JSON.stringify(payload.settings)) schedulePublish(key);
      return JSON.stringify(next) !== JSON.stringify(cur);
    }
    return false;
  }

  function pull() {
    var targets = relays();
    if (!targets.length) { _deferred = true; return Promise.resolve({ touched: false, inconclusive: true }); }
    return new Promise(function (resolve) {
      _syncing = true; fire('trinity-mydata-sync', { kind: 'start' });
      var touchedKeys = new Set();
      var touched = false, done = false, eosed = false, evCount = 0, closed = false, idleT = null;
      _pullAuthed = false;
      var connects0 = _connects;
      // Resolve a RESULT, not just `touched`: `inconclusive` = we answered a challenge but received nothing,
      // which under default-deny can mean the replay was still in flight rather than the remote being empty.
      var finish = function () { if (done) return; done = true; _onPullAuth = null; if ((eosed || evCount > 0) && _connects > connects0) _reconciled = true; _syncing = false; _touchedKeys = Array.from(touchedKeys); if ((eosed || evCount > 0) && _reconciled) _lastSyncTime = Date.now(); if (touched) onChange(); fire('trinity-mydata-sync', { kind: 'pull' }); if (touchedKeys.size) fire('trinity-mydata-remote', { keys: _touchedKeys.slice() }); resolve({ touched: touched, inconclusive: _pullAuthed && evCount === 0 }); };
      var closeNow = function () { if (closed) return; closed = true; clearTimeout(idleT); try { sub.close(); } catch (e) {} finish(); };
      var scheduleClose = function (ms) { if (closed) return; clearTimeout(idleT); idleT = setTimeout(closeNow, ms); };
      // A challenge that lands AFTER the first (unauth) EOSE means the replay is coming — hold the sub open.
      _onPullAuth = function () { if (eosed) scheduleClose(4000); };
      var sub = pool.subscribeMany(targets, [{ kinds: [KIND], authors: [pub], '#d': Object.keys(D_TO_KEY) }], {
        onevent: function (e) {
          evCount++;
          var dTag = (e.tags.find(function (t) { return t[0] === 'd'; }) || [])[1];
          var key = D_TO_KEY[dTag];
          if (key) try {
            if (reconcile(key, decode(key, e.content))) { touched = true; if (key !== 'devices') touchedKeys.add(key); }   // the registry changes on every heartbeat: it must not raise the "Updated from another device" toast
            // C1: a legacy CLEARTEXT copy is still sitting on the relay. reconcile() only republishes when
            // the merged view differs, so an unchanged doc would leave the plaintext (and the membership
            // signal it carries) there indefinitely. Force one encrypted rewrite over the top of it.
            if (SYNC[key].priv && String(e.content || '').charAt(0) === '{') schedulePublish(key);
          }
          catch (err) { console.warn('[mydata] reconcile failed', dTag, err); }
          if (eosed) scheduleClose(1500);   // replayed events are arriving post-EOSE — keep the window rolling
        },
        // REVIEW-2026-07-20 B2, second half: closing on EOSE races NIP-42. Under default-deny the relay
        // withholds our docs from the unauthenticated REQ, sends EOSE, THEN challenges — and its post-AUTH
        // replay only walks subscriptions that are still open. A fixed 1.5s hold gambled on that replay
        // (2+ RTTs + a signature) landing in time, which it doesn't on the 2G links this targets. Instead:
        // hold short if events already came, generously if none have (the auth replay is still in flight),
        // roll the window on every replayed event, and cap at 8s.
        oneose: function () { eosed = true; scheduleClose(evCount ? 1200 : 3500); },
      });
      setTimeout(closeNow, 8000); // hard cap — resolve even if a relay never sends EOSE or the replay never lands
    });
  }

  return {
    kind: 'nostr',
    // True once, if a sync was skipped for want of a proved relay; the caller re-runs startSync.
    takeDeferred: function () { var d = _deferred; _deferred = false; return d; },
    getDoc: function (key) { return cache.getDoc(key); },
    // Re-pull with the identity already loaded (does NOT re-derive keys, unlike startSync).
    resync: function () {
      if (!sk) return Promise.resolve(false);
      return sharedPull().then(function (r) {
        if (_reconciled && !(r && r.inconclusive)) Object.keys(SYNC).forEach(function (k) { if (cache.getDoc(k) != null) schedulePublish(k); });
        return true;
      }).catch(function () { return false; });
    },
    syncStatus: function () {
      var perType = {};
      ['highlights', 'bookmarks', 'notes', 'journal', 'prayer'].forEach(function (t) {
        var d = cache.getDoc('data/' + t);
        perType[t] = { count: Array.isArray(d) ? d.length : 0, label: SCHEMA[t].label };
      });
      perType.settings = { count: null, label: 'Settings' };
      return { syncing: _syncing, lastSync: _lastSyncTime, lastPush: _lastPushTime, deferred: _deferred, reconciled: _reconciled, perType: perType };
    },
    putDoc: function (key, value) {
      if (SYNC[key] && Array.isArray(value)) {
        var prev = cache.getDoc(key) || [];
        var nextIds = idset(value);
        var removed = [];
        idset(prev).forEach(function (id) { if (!nextIds.has(id)) removed.push(id); });
        if (removed.length) {
          var tomb = cache.getDoc(tombKey(key)) || [];
          var tombAt = cache.getDoc(tombAtKey(key)) || {};
          var ts = Date.now();
          removed.forEach(function (id) { tombAt[id] = ts; });
          cache.putDoc(tombKey(key), Array.from(new Set(tomb.concat(removed))));
          cache.putDoc(tombAtKey(key), tombAt);
        }
        var reAdded = [];
        nextIds.forEach(function (id) {
          var tomb = cache.getDoc(tombKey(key)) || [];
          if (tomb.indexOf(id) !== -1) reAdded.push(id);
        });
        if (reAdded.length) {
          var tb = cache.getDoc(tombKey(key)) || [];
          var tba = cache.getDoc(tombAtKey(key)) || {};
          cache.putDoc(tombKey(key), tb.filter(function (id) { return reAdded.indexOf(id) === -1; }));
          reAdded.forEach(function (id) { delete tba[id]; });
          cache.putDoc(tombAtKey(key), tba);
        }
      }
      cache.putDoc(key, value);
      schedulePublish(key);
    },
    // derive key, pull + reconcile, then publish local docs up (migration). false = local-only.
    startSync: function (notify) {
      onChange = notify || function () {};
      var ID = window.TrinityIdentity;
      var ready = (ID && ID.ready) ? Promise.resolve(ID.ready) : Promise.resolve();
      return ready.then(function () {
        return ID && ID.exportMnemonic ? ID.exportMnemonic() : null;
      }).then(function (mnemonic) {
        if (!mnemonic) return false; // no persistent identity (e.g. web ephemeral) -> local only
        sk = privateKeyFromSeedWords(mnemonic);
        pub = getPublicKey(sk);
        _reconciled = false;   // a new identity (or a re-kick) has reconciled nothing yet
        ck = nip44.utils.getConversationKey(sk, pub);
        return sharedPull().then(function (r) {
          // The local→remote migration push (encrypt legacy cleartext / seed a fresh relay). Skip it when
          // the pull was INCONCLUSIVE — we authenticated but received nothing, which under default-deny can
          // mean the replay was still in flight, not that the remote is empty. Republishing the local view
          // then would overwrite the richer remote notes/journal/highlights (the B2 data-loss). A genuinely
          // empty remote (open relay, or an authed pull whose replay completed with nothing) still pushes,
          // and any later local edit publishes normally regardless.
          if (!(r && r.inconclusive)) { Object.keys(SYNC).forEach(function (k) { if (cache.getDoc(k) != null) schedulePublish(k); }); }
          return true;
        });
      }).catch(function (e) { console.warn('[mydata] startSync failed', e); return false; });
    },
  };
}

// ---------------------------------------------------------------------------
// Schema: each TYPE is a list of items { id, visibility, ts, ...payload }.
// ---------------------------------------------------------------------------
var SCHEMA = {
  highlights: { label: 'Highlights',       icon: 'marker',   visibility: 'public'  },
  bookmarks:  { label: 'Bookmarks',        icon: 'bookmark', visibility: 'public'  },
  notes:      { label: 'Notes',            icon: 'pen',      visibility: 'private' },
  journal:    { label: 'Journal',          icon: 'pen',      visibility: 'private' },
  prayer:     { label: 'Prayer list',      icon: 'pray',     visibility: 'private' },
};
var TYPES = Object.keys(SCHEMA);

function MyDataStore(backend) {
  var listeners = new Set();
  function emit(type) {
    listeners.forEach(function (fn) { try { fn(type); } catch (e) {} });
    try { window.dispatchEvent(new CustomEvent('trinity-mydata', { detail: { type: type } })); } catch (e) {}
  }
  function docKey(type) { return 'data/' + type; }
  function read(type) { var d = backend.getDoc(docKey(type)); return Array.isArray(d) ? d : []; }
  function write(type, items) { backend.putDoc(docKey(type), items); emit(type); }
  function defVis(type) { return (SCHEMA[type] && SCHEMA[type].visibility) || 'private'; }

  var MAX_DEVICES = 50;
  function _detectPlatform() {
    var ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    if (/Android/i.test(ua)) return 'Android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
    var browser = /Chrome/i.test(ua) ? 'Chrome' : /Firefox/i.test(ua) ? 'Firefox' : /Safari/i.test(ua) ? 'Safari' : 'Browser';
    var os = /Mac/i.test(ua) ? 'macOS' : /Windows/i.test(ua) ? 'Windows' : /Linux/i.test(ua) ? 'Linux' : '';
    return os ? browser + ' on ' + os : browser;
  }

  var api = {
    backend: backend,
    schema: SCHEMA,
    types: TYPES,

    // subscribe to any change; returns an unsubscribe fn
    on: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },

    // ---- collection items ----
    list: function (type) { return read(type); },
    get: function (type, id) { return read(type).filter(function (it) { return it.id === id; })[0] || null; },
    count: function (type) { return read(type).length; },
    has: function (type, id) { return read(type).some(function (it) { return it.id === id; }); },

    // upsert by id (id auto-assigned if absent)
    put: function (type, item) {
      var items = read(type);
      var id = item.id != null ? item.id : ('it' + Date.now() + Math.random().toString(36).slice(2, 6));
      var existing = items.filter(function (it) { return it.id === id; })[0];
      var next = Object.assign({}, existing || {}, item, {
        id: id,
        visibility: item.visibility || (existing && existing.visibility) || defVis(type),
        ts: Date.now(),
      });
      var out = existing
        ? items.map(function (it) { return it.id === id ? next : it; })
        : [next].concat(items);
      write(type, out);
      return next;
    },
    remove: function (type, id) {
      write(type, read(type).filter(function (it) { return it.id !== id; }));
    },
    setVisibility: function (type, id, visibility) {
      write(type, read(type).map(function (it) { return it.id === id ? Object.assign({}, it, { visibility: visibility }) : it; }));
    },
    clear: function (type) { write(type, []); },

    // ---- app settings (a single key/value doc) ----
    // Named-document access, for member data that is NOT one of the SCHEMA list types. Added for the chat
    // unread marks (F17, 2026-07-30): they need the backend's encrypted publish + restore, but they are a MAP
    // rather than a list of {id, ts} items, so none of put/remove/setVisibility above fits them.
    //
    // It MUST go through `backend`, not the local cache: backend.putDoc is what schedules the encrypted
    // publish. Writing to localStorage directly would keep working on the device and quietly sync nothing —
    // which is precisely the trap this passthrough exists to close (caught before shipping, by checking
    // whether the store actually exposed these rather than assuming it did).
    getDoc: function (key) { return backend.getDoc(key); },
    // Sync indicators (additive). Absent backends (local-only) report null / false.
    syncStatus: function () { return backend.syncStatus ? backend.syncStatus() : null; },
    syncNow: function () { return backend.resync ? backend.resync() : Promise.resolve(false); },
    onSync: function (fn) {
      var h = function (e) { try { fn(e && e.detail); } catch (err) {} };
      window.addEventListener('trinity-mydata-sync', h);
      return function () { window.removeEventListener('trinity-mydata-sync', h); };
    },
    // ---- device registry (flat map keyed by device id; see SYNC['devices']) ----
    devices: {
      id: function () {
        var did = null;
        try { did = localStorage.getItem('trinityone.deviceId'); } catch (e) {}
        if (!did) {
          did = Array.from(crypto.getRandomValues(new Uint8Array(6))).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
          try { localStorage.setItem('trinityone.deviceId', did); } catch (e) {}
        }
        return did;
      },
      heartbeat: function () {
        var doc = Object.assign({}, backend.getDoc('devices') || {});
        var myId = api.devices.id();
        var isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
        var now = new Date().toISOString();
        var existing = doc[myId];
        doc[myId] = {
          type: isNative ? 'phone' : 'browser',
          label: existing ? existing.label : (isNative ? 'Phone' : 'Browser'),
          platform: _detectPlatform(),
          firstSeen: existing ? existing.firstSeen : now,
          lastSeen: now
        };
        var ids = Object.keys(doc);
        if (ids.length > MAX_DEVICES) {
          ids.sort(function (a, b) { return (doc[b].lastSeen || '').localeCompare(doc[a].lastSeen || ''); });
          ids.slice(MAX_DEVICES).forEach(function (id) { delete doc[id]; });
        }
        backend.putDoc('devices', doc);
      },
      list: function () {
        var doc = backend.getDoc('devices') || {};
        return Object.keys(doc).map(function (id) { return Object.assign({ id: id }, doc[id]); });
      },
      remove: function (deviceId) {
        var doc = Object.assign({}, backend.getDoc('devices') || {});
        delete doc[deviceId];
        backend.putDoc('devices', doc);
      },
      rename: function (deviceId, label) {
        var doc = Object.assign({}, backend.getDoc('devices') || {});
        if (!doc[deviceId]) return;
        doc[deviceId] = Object.assign({}, doc[deviceId], { label: label, lastSeen: new Date().toISOString() });
        backend.putDoc('devices', doc);
      },
      myId: function () { return api.devices.id(); }
    },

    putDoc: function (key, value) { backend.putDoc(key, value); emit(key); },
    settings: {
      all: function () { return backend.getDoc('settings') || {}; },
      get: function (k, fb) { var s = backend.getDoc('settings') || {}; return Object.prototype.hasOwnProperty.call(s, k) ? s[k] : fb; },
      set: function (k, v) { var s = backend.getDoc('settings') || {}; s[k] = v; backend.putDoc('settings', s); emit('settings'); },
    },

    // ---- one-time seed + migration (so collections look populated, then are real/owned) ----
    // Imports the app's sample collections + any pre-MyData localStorage the user already had.
    seedIfEmpty: function (D) {
      if (backend.getDoc('seeded')) return false;
      var migrated = false;
      // 1) migrate pre-existing on-device data (highlights/notes/bookmarks/journal/plans)
      try {
        var oldHi = JSON.parse(localStorage.getItem('trinityone.highlights') || 'null');
        if (oldHi) { Object.keys(oldHi).forEach(function (ref) { api.put('highlights', { id: ref, ref: ref, color: oldHi[ref] }); }); migrated = true; }
        var oldNo = JSON.parse(localStorage.getItem('trinityone.notes') || 'null');
        if (oldNo) { Object.keys(oldNo).forEach(function (ref) { api.put('notes', { id: ref, ref: ref, text: oldNo[ref] }); }); migrated = true; }
        var oldBm = JSON.parse(localStorage.getItem('trinityone.bookmarks') || 'null');
        if (Array.isArray(oldBm)) { oldBm.forEach(function (ref) { api.put('bookmarks', { id: ref, ref: ref }); }); migrated = true; }
        var oldJr = JSON.parse(localStorage.getItem('trinityone.journal') || 'null');
        if (Array.isArray(oldJr)) { oldJr.forEach(function (e) { api.put('journal', e); }); migrated = true; }
        var oldPl = JSON.parse(localStorage.getItem('trinityone.plans') || 'null');
        if (oldPl) api.settings.set('plans', oldPl);
      } catch (e) {}
      // 2) (removed) we no longer seed the design's SAMPLE collections. A real member must start empty —
      //    not with highlights/notes/bookmarks they never made. Only genuine pre-MyData on-device data
      //    (step 1) is migrated. `migrated`/`D` are retained for back-compat with callers.
      void migrated;
      backend.putDoc('seeded', true);
      emit(null);
      // publish freshly-seeded/migrated docs up if the backend syncs
      if (backend.startSync) Object.keys(SCHEMA).forEach(function (t) { backend.putDoc('data/' + t, read(t)); });
      return true;
    },
  };

  // start sync if the backend supports it (NostrBackend); re-pull on identity change
  if (backend.startSync) {
    var kick = function () { return backend.startSync(function () { emit(null); }); };
    api.ready = kick();
    window.addEventListener('trinity-identity', function () { kick(); });
    // A member's own documents are REFUSED by the relay until their church has admitted them (accept()
    // requires effective membership even for these church-untagged personal docs). Publishing here is
    // fire-and-forget, so those refusals were invisible, and the only retry was this kick at startup — which
    // meant anything written while waiting for approval stayed on the device alone until the app was next
    // restarted. Someone journalling while they wait is exactly someone with something on their mind, so the
    // window mattered. Admission is the moment the refusal stops being true; retry then, not at next boot.
    window.addEventListener('trinity-admitted', function () { kick(); });
    // The gate proves relays AFTER boot. A sync skipped because none was proved yet re-runs when one is.
    window.addEventListener('trinity-relays-verified', function () { if (backend.takeDeferred && backend.takeDeferred()) kick(); });
    // Device registry heartbeat: after every completed PULL (not push — a heartbeat publishes, and a push
    // event would loop). Fires on re-kicks too, unlike api.ready, which only reflects the first sync.
    window.addEventListener('trinity-mydata-sync', function (e) {
      try {
        if (!(e && e.detail && e.detail.kind === 'pull')) return;
        var st = api.syncStatus();
        if (st && !st.syncing && st.reconciled) api.devices.heartbeat();
      } catch (err) {}
    });
  } else {
    api.ready = Promise.resolve(false);
  }
  return api;
}

window.MyData = MyDataStore(NostrBackend(LocalBackend('trinityone.mydata')));
