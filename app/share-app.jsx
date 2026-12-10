// share-app.jsx — "pass it on": hand the TrinityOne app to someone nearby with no relay, link, or internet on
// THEIR side. The app shares its own APK through the OS share sheet (Quick Share / Bluetooth / Signal / Files).
// A Bible or commentary is shared SEPARATELY, one file at a time, from Library → Installed (InstalledBrowser in
// screens-library.jsx); the recipient installs the APK, then installs the module with Library → Bibles → "Have a Bible file? Install it" (or by opening the file with TrinityOne, Android).
//
// EVERY SHARE IS ONE FILE. The app and a Bible used to go out together as one two-file share
// (ACTION_SEND_MULTIPLE, typed */*). Signal's multi-file path keeps only images and videos, so it was left with
// nothing and closed its share screen without a word — the member picked Signal and nothing was sent (read from
// Signal's source, not proved here). A single file goes as ACTION_SEND instead. Whether Signal then takes an .apk,
// a .zip or a .mybible is a DEVICE check, not something this code or its tests establish.
//
// THE TYPE THE OTHER APP SEES. On native it is NOT ours to choose: @capacitor/share (SharePlugin.java
// getMimeType) takes it from the file name's extension via Android's MimeTypeMap, and falls back to */* when
// that has no answer. So .apk → package-archive and .zip → application/zip, but a .mybible / .bbl.mybible file
// (no Android type for "mybible") and any name MimeTypeMap will not parse — e.g. one containing a space, as an
// imported file's name can — go out as */*. shareOneFile's `mime` is used on the WEB path only.
//
// v1 is pure JS (CapacitorHttp fetch + Filesystem + @capacitor/share, all already used). Module bytes come from
// the engine's own cache (window.Bible.exportModule); the import side persists via Bible's file input.

const SHAREAPP_APK_URL = 'https://app.trinityone.church/trinityone.apk';   // canonical member APK
const SHAREAPP_APK_FILE = 'TrinityOne.apk';

// chunked base64 — String.fromCharCode(...wholeArray) overflows the call stack on a 16MB APK.
function shareAppToBase64(u8) {
  let s = ''; const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  return btoa(s);
}

// SHARE EXACTLY ONE FILE. Returns 'shared' | 'dismissed' | 'failed'.
//   opts: { bytes | uri, filename, mime, title, dialogTitle, onOpen, text, slot }   — `mime` is used on web only
//   (see the header); `onOpen()` is called just before the share sheet itself is asked for (after any file write)
// `text` (optional, added 2026-11-16 for the verse card): words to go WITH the file. Without it — the APK and
// module shares — nothing below changes: the share carries the file alone, for the reason in the next paragraph.
// With it, native passes `text` to @capacitor/share (6.0.4 SharePlugin.java: one file + text and no url is ONE
// ACTION_SEND with EXTRA_TEXT and EXTRA_STREAM, its type taken from the file — shareFiles() sets it after the
// text/plain), and web passes it to navigator.share beside the file. A caller passing text accepts that Quick
// Share / Bluetooth may then send only the text. Never pass a url here: a link brings back the link preview.
// On the web WITH text, a refusal is said honestly: a browser that refuses the share (NotAllowedError — e.g. the
// tap's permission ran out) gets "tap Share again", and a download says the words were not included.
// Native: `bytes` are written to CACHE (the dir the app's FileProvider exposes) to get a uri; then ONE file goes
// to the share sheet, with no url, and no text unless the caller passed `text` (see above; passing text makes
// Quick Share / Bluetooth send only the text). Backing out of the sheet is not a failure: the plugin rejects "Share canceled" and that is 'dismissed',
// with no toast. Anything else that fails says "Couldn't share {name}" — the plugin's own text goes to the log,
// not in front of the member.
// A copy this function WROTE (from `bytes`; never a `uri` it was handed, so never the APK's cache-once copy) is
// deleted at once ONLY if the share FAILED — then nothing was handed a uri. A 'shared' OR a 'dismissed' copy is
// kept until the start of the NEXT share IN THE SAME `slot` (default 'module'; the verse card uses 'verse', so a
// verse card never deletes a module copy a Bluetooth transfer may still be reading, nor the other way round):
// Quick Share and Bluetooth hand the file to a background transfer
// that reads it AFTER the share sheet has returned, and "Share canceled" does not prove nothing is reading it —
// the Android chooser reports it for a pick that opens an overlay, such as the Quick Share sheet. At most one such
// copy per slot is therefore left in CACHE (and the OS may clear CACHE itself); the pointer is in memory, so a restart
// forgets it.
// ACCEPTED, NOT FIXED (audit of 9e6c3b5c, LOW 2): sharing module B deletes A's copy, so if a slow Bluetooth
// transfer of A is still running when B is shared, A's transfer can be cut short. Keeping every copy instead
// would pile them up on a low-storage phone; the member can share A again.
// Web / PWA: navigator.share with one File where the browser can, otherwise a download.
// The file name a shared verse card carries: its reference, made safe ("1 John 3:16-18" -> "1-John-3-16-18.png").
// Letters, marks and digits of any script are kept; ':' '.' dashes '/' '\\' and spaces become '-'; anything else goes.
// Empty or nothing left -> 'TrinityOne-verse.png'. At most 60 characters (no surrogate pair split).
function shareCardFilename(ref) {
  let n = String(ref == null ? '' : ref);
  try { n = n.normalize('NFC'); } catch (e) {}
  n = n.replace(/[:.\u2013\u2014\u2012\u2212\/\\\s]/g, '-').replace(/[^\p{L}\p{M}\p{N}\u200C\u200D-]/gu, '').replace(/-{2,}/g, '-');
  // cut at 60 by grapheme (an accent stays with its letter); no Intl.Segmenter -> by code point
  let parts;
  try { parts = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(n), (x) => x.segment); } catch (e) { parts = Array.from(n); }
  n = parts.slice(0, 60).join('').replace(/^[-\u200C\u200D]+|[-\u200C\u200D]+$/g, '');
  // a Windows reserved device name (with or without an extension) cannot be a file name there
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(n)) n = 'Verse-' + n;
  return (n || 'TrinityOne-verse') + '.png';
}
let shareAppLegacyCleared = false;   // the legacy root-level verse card was cleared this session
const shareAppLastCopy = {};   // slot -> CACHE path of the last copy shared or dismissed (deleted at the next one in that slot)
async function shareOneFile(opts, ctx) {
  const o = opts || {};
  const Cap = window.Capacitor, P = Cap && Cap.Plugins;
  const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const toast = (m) => { try { ctx && ctx.toast && ctx.toast(m); } catch (e) {} };
  const name = o.title || o.filename || 'this file';

  if (!native) {
    if (!o.bytes) { toast('Couldn’t share ' + name); return 'failed'; }
    const withText = typeof o.text === 'string' && o.text !== '';
    try {
      const file = new File([o.bytes], o.filename, { type: o.mime || 'application/octet-stream' });
      if (navigator.canShare && navigator.canShare(withText ? { files: [file], text: o.text } : { files: [file] })) {
        try { try { o.onOpen && o.onOpen(); } catch (e) {} await navigator.share(withText ? { files: [file], title: name, text: o.text } : { files: [file], title: name }); return 'shared'; }
        catch (e) {
          if (e && e.name === 'AbortError') return 'dismissed';
          if (withText && e && e.name === 'NotAllowedError') { toast('The browser didn\u2019t open the share \u2014 tap Share again'); return 'failed'; }
        }
      }
    } catch (e) {}
    try {
      const href = URL.createObjectURL(new Blob([o.bytes], { type: o.mime || 'application/octet-stream' }));
      const a = document.createElement('a'); a.href = href; a.download = o.filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(href); } catch (e) {} }, 60000);
      toast('Downloading ' + o.filename + (withText ? ' \u2014 the words were not included' : ' — share the file from your device'));
      return 'shared';
    } catch (e) { toast('Couldn’t share ' + name); return 'failed'; }
  }

  if (!(P && P.Share && P.Filesystem)) { toast('Sharing isn’t available on this device'); return 'failed'; }
  let uri = o.uri || null;
  let wrote = null;
  const slot = o.slot || 'module';
  const drop = (path) => { try { Promise.resolve(P.Filesystem.deleteFile({ path, directory: 'CACHE' })).catch(() => {}); } catch (e) {} };
  if (!uri) {
    const last = shareAppLastCopy[slot];
    // `cacheDir` (the verse card only): the copy goes in that CACHE sub-folder, and the whole folder is cleared first, so a
    // copy a PREVIOUS app session left behind (the pointer below is in memory) is cleared too. Without it: as before.
    const cdir = typeof o.cacheDir === 'string' && o.cacheDir ? o.cacheDir : '';
    const rel = cdir ? cdir + '/' + o.filename : o.filename;
    if (cdir) {
      // awaited, so the write below cannot be undone by a delete still running (errors swallowed: no folder yet is normal).
      // A delete leaves a transfer that already has the old file open still readable (accepted, as drop() below).
      try { await P.Filesystem.rmdir({ path: cdir, directory: 'CACHE', recursive: true }); } catch (e) {}
      // once per app session: the pre-folder builds wrote a fixed root-level 'TrinityOne-verse.png' that nothing else clears
      if (!shareAppLegacyCleared) { shareAppLegacyCleared = true; try { await P.Filesystem.deleteFile({ path: 'TrinityOne-verse.png', directory: 'CACHE' }); } catch (e) {} }
    }
    else if (last && last !== rel) drop(last);
    shareAppLastCopy[slot] = null;
    try {
      const w = await P.Filesystem.writeFile(cdir ? { path: rel, data: shareAppToBase64(o.bytes), directory: 'CACHE', recursive: true } : { path: rel, data: shareAppToBase64(o.bytes), directory: 'CACHE' });
      uri = w && w.uri;
      if (uri) wrote = rel;
    } catch (e) { uri = null; }
    if (!uri) { toast('Couldn’t get ' + name + ' ready to share — is the phone full?'); return 'failed'; }
  }
  let result;
  try {
    try { o.onOpen && o.onOpen(); } catch (e) {}
    const args = { title: name, files: [uri], dialogTitle: o.dialogTitle || ('Share ' + name) };
    if (typeof o.text === 'string' && o.text !== '') args.text = o.text;
    await P.Share.share(args);
    result = 'shared';
  } catch (e) {
    const msg = String((e && (e.message || e.errorMessage)) || e || '');
    if (/share cancel+ed/i.test(msg)) result = 'dismissed';
    else {
      try { console.warn('shareOneFile: ' + (o.filename || name) + ' — ' + msg); } catch (e2) {}
      toast('Couldn’t share ' + name);
      result = 'failed';
    }
  }
  // Accepted (audit N2): re-sharing the SAME module after a dismiss, and having that attempt fail, deletes the copy
  // the first (Quick Share overlay) attempt may still be reading — the write overwrote it under the same name.
  if (wrote) { if (result === 'failed') drop(wrote); else shareAppLastCopy[slot] = wrote; }
  return result;
}
window.shareOneFile = shareOneFile;

// WHICH INSTALLED MODULES ARE OFFERED A SHARE: ONLY WHAT THE RECIPIENT CAN IMPORT. An allowlist — anything not
// named here is false. The recipient installs with installFromBytes (engine.js), which runs the engine's loadModuleBytes and takes
// a MySword SQLite DB, a zip of one or of USFM books, a USFM file, or a cross-reference JSON.
//   · a catalogue Bible or commentary (.zip / .mybible / .cmt.mybible.zip) — imports on every pilot build;
//   · a record under imported/ — it exists only because the same import accepted that very file once
//     (installFromBytes records it, after saving the bytes, once loadModuleBytes accepted it). Bibles, commentaries and dictionaries only.
// Offered too: a story collection (.json) — it imports like any file. NOT offered: OTHER JSON — dictionaries /
// word definitions / original-language data (the import refuses them), cross-
// references (only builds from 2026-11-03 import them — owner: not in v1), devotionals (no module bytes), and a
// record with no or an unknown category.
function isShareableModule(r) {
  if (!r || typeof r.url !== 'string' || !r.url) return false;
  if (r.quarantined) return false;   // a file the app refused to open must never be handed on
  const cat = r.category;
  if (r.url.indexOf('imported/') === 0) return cat === 'bibles' || cat === 'commentaries' || cat === 'dictionaries';
  // a story collection is a .json but DOES import (loadModuleBytes/installFromBytes accept it), so it is shared;
  // every other .json (dictionaries, word-defs, original-language, cross-references) the import refuses, so it is not.
  if (/\.json$/i.test(r.url)) return r.kind === 'story' || r.kind === 'story-collection' || r.storyBook >= 1001;
  return cat === 'bibles' || cat === 'commentaries';
}
window.isShareableModule = isShareableModule;

// AN iPHONE CANNOT INSTALL WHAT THIS SHARES. The file is the Android APK and iOS has no way to install an app
// from a file, so on iOS the app-share is not offered at all (identity.jsx hides the row, ShareAppSheet renders
// nothing) and this refuses as a last guard. Owner: that includes an iPhone or iPad in Safari or on the Home
// Screen, where Capacitor says 'web'. So:
//   · the iOS app: getPlatform() === 'ios' (isNativePlatform() is true on iOS AND Android, so ask by name);
//   · iOS web: "iPhone" / "iPad" / "iPod" in the user agent or navigator.platform;
//   · iPadOS 13+, which by default reports itself as a Mac ("Macintosh" UA, platform "MacIntel"): a Mac with a
//     touch screen of more than one point. A real Mac reports maxTouchPoints 0, so a Mac desktop still sees it.
function shareAppOnIos() {
  try {
    const Cap = window.Capacitor;
    const p = Cap && Cap.getPlatform ? Cap.getPlatform() : '';
    if (p === 'ios') return true;
    // THE ANDROID APP IS NEVER iOS, whatever its user agent says: the WebView's UA carries the device model, and an
    // Android tablet such as Chuwi's "HiPad X" contains "iPad" (audit of a7d5f406, N1).
    if (p === 'android') return false;
    const nav = (typeof navigator !== 'undefined' && navigator) || window.navigator || {};
    const ua = String(nav.userAgent || ''), plat = String(nav.platform || '');
    // Whole words only, so "HiPad" in an Android browser's UA is not an iPad.
    if (/\b(iPhone|iPad|iPod)\b/.test(ua) || /^(iPhone|iPad|iPod)/.test(plat)) return true;
    // Accepted (audit N4, unverified): an Android browser in "desktop site" mode that reported MacIntel with touch
    // points would be taken for an iPad here and lose the row — web only; Chrome reports Linux.
    if (plat === 'MacIntel' && Number(nav.maxTouchPoints || 0) > 1) return true;
    return false;
  } catch (e) { return false; }
}
window.shareAppOnIos = shareAppOnIos;

// Share the APK (cache-once), alone, via the OS share sheet.
async function shareTrinityOneApp(ctx, onStatus) {
  const Cap = window.Capacitor, P = Cap && Cap.Plugins;
  const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const say = (m) => { try { onStatus && onStatus(m); } catch (e) {} };
  if (shareAppOnIos()) { ctx && ctx.toast && ctx.toast('The app can’t be passed on from an iPhone — share a Bible from your Library instead'); return { ok: false, where: 'ios' }; }

  // web / installed PWA: a download is the on-device equivalent
  if (!native) {
    try { const a = document.createElement('a'); a.href = SHAREAPP_APK_URL; a.download = SHAREAPP_APK_FILE; document.body.appendChild(a); a.click(); a.remove(); } catch (e) {}
    ctx && ctx.toast && ctx.toast('Downloading the app — share the file from your device');
    return { ok: true, where: 'download' };
  }
  if (!(P && P.Share && P.Filesystem)) { ctx && ctx.toast && ctx.toast('Sharing isn’t available on this device'); return { ok: false }; }

  // the APK — cache-once in CACHE (the dir the app's FileProvider exposes), then re-share offline
  let apkUri = null;
  try {
    try { const st = await P.Filesystem.stat({ path: SHAREAPP_APK_FILE, directory: 'CACHE' }); if (st && st.size > 1000000) apkUri = st.uri; } catch (e) {}
    if (!apkUri) {
      say('Preparing the app…');
      const res = await fetch(SHAREAPP_APK_URL);                 // CapacitorHttp makes this cross-origin fetch work
      if (!res.ok) throw new Error('download failed (' + res.status + ')');
      const u8 = new Uint8Array(await res.arrayBuffer());
      if (u8.length < 1000000) throw new Error('the downloaded file looks wrong');
      const w = await P.Filesystem.writeFile({ path: SHAREAPP_APK_FILE, data: shareAppToBase64(u8), directory: 'CACHE' });
      apkUri = w.uri;
    }
  } catch (e) {
    say('');
    ctx && ctx.toast && ctx.toast('Couldn’t prepare the share — connect to the internet once, then try again');
    return { ok: false, error: String((e && e.message) || e) };
  }
  say('');
  const r = await shareOneFile({ uri: apkUri, filename: SHAREAPP_APK_FILE, mime: 'application/vnd.android.package-archive',
    title: 'TrinityOne', dialogTitle: 'Share the TrinityOne app' }, ctx);
  return { ok: r !== 'failed', where: r };
}
window.shareTrinityOneApp = shareTrinityOneApp;

function ShareAppSheet({ open, onClose, ctx }) {
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState('');
  const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  // is there a BIBLE on this phone that can be passed on separately? The pointer opens Library → Installed scoped
  // to Bibles, so a shareable commentary or dictionary alone would land the member on a list with no Share.
  const hasModule = React.useMemo(() => {
    try { const m = (window.Bible && window.Bible.installedMap && window.Bible.installedMap()) || {}; return Object.values(m).some(r => isShareableModule(r) && r.category === 'bibles'); } catch (e) { return false; }
  }, [open]);
  const go = async () => { if (busy) return; setBusy(true); try { await shareTrinityOneApp(ctx, setStatus); } finally { setBusy(false); setStatus(''); } };
  const toLibrary = () => { onClose && onClose(); ctx && ctx.openStore && ctx.openStore('installed', 'bibles'); };
  if (shareAppOnIos()) return null;   // nothing here an iPhone can use — the "Choose a Bible" pointer goes with it
  return (
    <BottomSheet open={open} onClose={onClose} maxHeight="82%" z={60}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 700 }}>Share the app</div>
        <IconBtn name="x" onClick={onClose} />
      </div>
      <p style={{ fontFamily: 'var(--font-read)', fontSize: 15.5, lineHeight: 1.55, color: 'var(--ink-2)', margin: '4px 0 16px', textWrap: 'pretty' }}>
        Pass TrinityOne to someone next to you — over <b>Quick Share</b> or <b>Bluetooth</b>. No link, no app store, no internet on their phone.</p>

      {native && hasModule ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.45 }}>
          <div style={{ flex: 1, minWidth: 0 }}>Want them to have a Bible too? Send it separately from your Library.</div>
          <button onClick={toLibrary} style={{ flexShrink: 0, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--clay)', borderRadius: 11, padding: '8px 12px', cursor: 'pointer', fontFamily: 'var(--font-ui)', fontWeight: 700, fontSize: 12.5 }}>Choose a Bible</button>
        </div>
      ) : null}

      <div style={{ display: 'flex', gap: 11, padding: '12px 14px', borderRadius: 14, background: 'var(--surface-2)', border: '1px solid var(--line)', marginBottom: 16, fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5 }}>
        <Icon name="shield" size={18} color="var(--sage)" /><div>They may need to allow “install from unknown sources” the first time — normal for an app passed hand to hand. A Bible you send them separately goes in with <b>Library → Bibles → Have a Bible file? Install it</b>.</div>
      </div>
      <button onClick={go} disabled={busy} style={{ width: '100%', padding: 15, borderRadius: 15, border: 'none', background: 'var(--sage)', color: '#fff', fontWeight: 700, fontSize: 15, cursor: busy ? 'default' : 'pointer', fontFamily: 'var(--font-ui)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: busy ? 0.75 : 1 }}>
        <Icon name="share" size={17} color="#fff" /> {busy ? (status || 'Preparing…') : 'Share the app'}</button>
      <p style={{ fontSize: 12, color: 'var(--ink-3)', textAlign: 'center', marginTop: 10, lineHeight: 1.45 }}>The first share downloads the app to your phone once; after that it works offline.</p>
    </BottomSheet>
  );
}
window.ShareAppSheet = ShareAppSheet;

// ── the "Share as image" card ──
// Moved here from app/app.jsx (2026-11-16) so a test can draw the real component; this file loads before
// app.jsx in index.html, and nothing else references ShareCard or CARD_STYLES. verseShareText / verseShareUrl
// are app.jsx globals, read only when a button is pressed (after every script has loaded).
// Header top: env(safe-area-inset-top) + 8px like the other overlays. It was + 50px, which on Android (where the
// WebView already sits below the status bar, inset 0) left a 50px empty band above the header.
// ── THE CARD AS A PICTURE (2026-11-16) ──
// "Share as image" used to send text plus a /v link, and the messenger then showed the WEBSITE's link preview
// (the /v page's og:image), not the card. Now the card is drawn on a canvas and the PNG is shared as ONE file
// through shareOneFile, with the verse words beside it (owner: image + words, NO link — the link is what
// brings the website preview back; accepted that Quick Share / Bluetooth may then drop the image).
// 1080 wide whatever the phone's width; 1350 tall (4:5), growing to 1920 (9:16) for long text — see
// shareCardLayout. The on-screen preview IS this picture.
const SHARECARD_SPARKLE = ['M12 3.5c.7 4 1.8 5.1 5.8 5.8-4 .7-5.1 1.8-5.8 5.8-.7-4-1.8-5.1-5.8-5.8 4-.7 5.1-1.8 5.8-5.8Z',
  'M18.5 14.5c.3 1.7.8 2.2 2.5 2.5-1.7.3-2.2.8-2.5 2.5-.3-1.7-.8-2.2-2.5-2.5 1.7-.3 2.2-.8 2.5-2.5Z'];

// ── GRAIN (2026-12-04): a subtle stipple noise for a craft-paper feel ──
// A seeded PRNG (mulberry32) so the same card redrawn looks the same — the preview IS the shared image.
function shareCardGrain(cx, W, H, color, alpha) {
  if (!alpha) return;
  const S = 192;
  const oc = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(S, S) : document.createElement('canvas');
  if (!oc) return;
  oc.width = S; oc.height = S;
  const ox = oc.getContext('2d');
  if (!ox) return;
  ox.fillStyle = color;
  var seed = 0x5EED | 0;
  for (let i = 0; i < 1400; i++) {
    seed = (seed + 0x6D2B79F5) | 0; var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; var r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    seed = (seed + 0x6D2B79F5) | 0; t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; var r2 = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    seed = (seed + 0x6D2B79F5) | 0; t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; var r3 = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    ox.globalAlpha = 0.25 + r3 * 0.55;
    var sz = 2.2 + r3 * 2.0;
    ox.beginPath(); ox.arc(r * S, r2 * S, sz, 0, Math.PI * 2); ox.fill();
  }
  cx.save();
  cx.globalAlpha = alpha;
  cx.fillStyle = cx.createPattern(oc, 'repeat');
  cx.fillRect(0, 0, W, H);
  cx.restore();
}

function shareCardGrainFill(cx, path, fill, grainCol, grainAlpha, bounds, seed) {
  cx.save();
  cx.fillStyle = fill;
  cx.fill(path);
  if (grainAlpha > 0 && grainCol && typeof cx.clip === 'function') {
    cx.clip(path);
    cx.fillStyle = grainCol;
    var s = seed | 0, count = Math.min(500, Math.max(30, Math.round(bounds.w * bounds.h * 0.003)));
    for (var i = 0; i < count; i++) {
      s = (s + 0x6D2B79F5) | 0; var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; var rx = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      s = (s + 0x6D2B79F5) | 0; t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; var ry = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      s = (s + 0x6D2B79F5) | 0; t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; var rz = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      cx.globalAlpha = grainAlpha * (0.3 + rz * 0.7);
      var dot = new Path2D(); dot.arc(bounds.x + rx * bounds.w, bounds.y + ry * bounds.h, 1.5 + rz * 2.5, 0, Math.PI * 2);
      cx.fill(dot);
    }
  }
  cx.restore();
}

// ── STENCILS (2026-11-30): the big faint motif bleeding off the top-right corner ──
// Each draw(cx, W, H, color, alpha, box) strokes ONE motif, outline only, round caps and joins, deterministic (no
// Math.random). `box` {x, y, size} overrides the default placement (the picker chips draw the same code small).
// All shapes are on a 0..100 grid; the line is 1.3 units on a 24-unit grid, as the sparkle's, scaled to the box.
// Without Path2D nothing is drawn (the card is still a valid picture).
function shareCardStencilScope(cx, W, color, alpha, box, dflt, body) {
  if (typeof Path2D === 'undefined') return;
  const b = box || { x: W - dflt.xr, y: dflt.y, size: dflt.size };
  cx.save(); cx.globalAlpha = alpha; cx.translate(b.x, b.y); cx.scale(b.size / 100, b.size / 100);
  cx.strokeStyle = color; cx.lineWidth = 1.3 * 100 / 24; cx.lineCap = 'round'; cx.lineJoin = 'round';
  try { body(); } finally { cx.restore(); }
}
function shareCardPoly(pts, close) {
  const p = new Path2D(); pts.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]))); if (close) p.closePath(); return p;
}
function shareCardCircle(x, y, r) { const p = new Path2D(); p.arc(x, y, r, 0, Math.PI * 2); return p; }
// a leaf from (0,0) to (len,0); `scallops` > 0 gives it a toothed edge (holly)
function shareCardLeaf(len, wid, scallops) {
  const p = new Path2D(); p.moveTo(0, 0);
  if (!scallops) { p.quadraticCurveTo(len / 2, -wid, len, 0); p.quadraticCurveTo(len / 2, wid, 0, 0); return p; }
  for (let i = 0; i < scallops; i++) {
    const a = len * i / scallops, b = len * (i + 1) / scallops, w = wid * Math.sin(Math.PI * (i + 0.5) / scallops);
    p.quadraticCurveTo((a + b) / 2, -w * 1.5, b, i + 1 < scallops ? -w * 0.45 : 0);
  }
  for (let i = scallops - 1; i >= 0; i--) {
    const a = len * i / scallops, b = len * (i + 1) / scallops, w = wid * Math.sin(Math.PI * (i + 0.5) / scallops);
    p.quadraticCurveTo((a + b) / 2, w * 1.5, a, i > 0 ? w * 0.45 : 0);
  }
  return p;
}
function shareCardStar5(x0, y0, r) {
  const pts = [];
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.42 : r; pts.push([x0 + rr * Math.cos(a), y0 + rr * Math.sin(a)]); }
  return shareCardPoly(pts, true);
}
// the original sparkle, the old call exactly: sparkle(W - 360, -64, 420, fg, alpha, 1.3)
function shareCardDrawStars(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D !== 'function') return;
  if (box) {
    cx.save(); cx.globalAlpha = alpha; cx.translate(box.x, box.y); cx.scale(box.size / 24, box.size / 24);
    cx.strokeStyle = color; cx.lineWidth = 1.3; cx.lineCap = 'round'; cx.lineJoin = 'round';
    for (const d of SHARECARD_SPARKLE) cx.stroke(new Path2D(d));
    cx.restore();
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [45, 0.55], b: [50, 0.12], c: [230, 0.30] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const X = W * 0.72, Y = H * 0.22;
  const makestar = (x, y, r, pts) => {
    const s = new Path2D();
    for (let i = 0; i < pts * 2; i++) { const a = -Math.PI / 2 + i * Math.PI / pts, rr = i % 2 ? r * 0.42 : r; s[i ? 'lineTo' : 'moveTo'](x + rr * Math.cos(a), y + rr * Math.sin(a)); }
    s.closePath(); return s;
  };
  const sr = H * 0.11;
  shareCardGrainFill(cx, makestar(X, Y, sr, 8), pal.a, pal.grain, 0.12, { x: X - sr, y: Y - sr, w: sr * 2, h: sr * 2 }, 0x57A1);
  for (let i = 0; i < 4; i++) {
    const a = -Math.PI / 4 + i * Math.PI / 2, len = H * 0.25;
    const beam = new Path2D();
    beam.moveTo(X + sr * 0.5 * Math.cos(a - 0.06), Y + sr * 0.5 * Math.sin(a - 0.06));
    beam.lineTo(X + len * Math.cos(a), Y + len * Math.sin(a));
    beam.lineTo(X + sr * 0.5 * Math.cos(a + 0.06), Y + sr * 0.5 * Math.sin(a + 0.06));
    beam.closePath();
    cx.save(); cx.globalAlpha = A * 0.25; cx.fillStyle = pal.a; cx.fill(beam); cx.restore();
  }
  for (const [sx, sy, sz] of [[X - W * 0.14, H * 0.11, 16], [X + W * 0.08, H * 0.07, 12], [X - W * 0.20, H * 0.38, 10],
    [X + W * 0.12, H * 0.40, 14], [X - W * 0.10, H * 0.55, 9], [X + W * 0.06, H * 0.58, 11],
    [X - W * 0.24, H * 0.68, 7], [X + W * 0.15, H * 0.70, 10]]) {
    cx.save(); cx.globalAlpha = A * 0.45; cx.fillStyle = pal.b; cx.fill(makestar(sx, sy, sz, 4)); cx.restore();
  }
  const hills = new Path2D();
  hills.moveTo(W * 0.32, H * 1.05); hills.quadraticCurveTo(W * 0.50, H * 0.78, W * 0.65, H * 0.83);
  hills.quadraticCurveTo(W * 0.82, H * 0.74, W * 1.0, H * 0.80); hills.lineTo(W * 1.05, H * 1.05); hills.closePath();
  shareCardGrainFill(cx, hills, pal.c, pal.grain, 0.08, { x: W * 0.32, y: H * 0.74, w: W * 0.73, h: H * 0.31 }, 0xBE71);
  cx.restore();
}
const SHARECARD_STENCIL_BOX = { xr: 420, y: -70, size: 500 };
function shareCardDrawCross(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      cx.stroke(shareCardPoly([[42, 8], [58, 8], [58, 30], [78, 30], [78, 46], [58, 46], [58, 92], [42, 92], [42, 46], [22, 46], [22, 30], [42, 30]], true));
    });
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [22, 0.38], b: [42, 0.42], c: [18, 0.28] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const X = W * 0.72, hw = W * 0.048, R = hw * 0.6;
  const top = H * 0.08, bot = H * 0.88, armMid = H * 0.32, armH = hw * 1.1, armT = armMid - armH, armB = armMid + armH, armL = X - W * 0.15, armR = X + W * 0.15;
  for (let g = 3; g >= 0; g--) {
    const gr = H * 0.12 + g * H * 0.06, glow = new Path2D();
    glow.arc(X, (armT + armB) / 2, gr, 0, Math.PI * 2);
    cx.save(); cx.globalAlpha = A * 0.06; cx.fillStyle = pal.b; cx.fill(glow); cx.restore();
  }
  const cr = new Path2D();
  cr.moveTo(X - hw, top + R); cr.quadraticCurveTo(X - hw, top, X, top); cr.quadraticCurveTo(X + hw, top, X + hw, top + R);
  cr.lineTo(X + hw, armT); cr.lineTo(armR - R, armT); cr.quadraticCurveTo(armR, armT, armR, armT + R);
  cr.lineTo(armR, armB - R); cr.quadraticCurveTo(armR, armB, armR - R, armB); cr.lineTo(X + hw, armB);
  cr.lineTo(X + hw, bot - R); cr.quadraticCurveTo(X + hw, bot, X, bot); cr.quadraticCurveTo(X - hw, bot, X - hw, bot - R);
  cr.lineTo(X - hw, armB); cr.lineTo(armL + R, armB); cr.quadraticCurveTo(armL, armB, armL, armB - R);
  cr.lineTo(armL, armT + R); cr.quadraticCurveTo(armL, armT, armL + R, armT); cr.lineTo(X - hw, armT);
  cr.closePath();
  shareCardGrainFill(cx, cr, pal.a, pal.grain, 0.10, { x: armL, y: top, w: armR - armL, h: bot - top }, 0xCB01);
  cx.save(); cx.strokeStyle = pal.a; cx.lineWidth = 2; cx.globalAlpha = A * 0.25; cx.stroke(cr); cx.restore();
  const vert = new Path2D(); vert.moveTo(X, top + R + 6); vert.lineTo(X, bot - R - 6);
  const horz = new Path2D(); horz.moveTo(armL + R + 6, (armT + armB) / 2); horz.lineTo(armR - R - 6, (armT + armB) / 2);
  cx.save(); cx.strokeStyle = pal.c; cx.lineWidth = 1.5; cx.globalAlpha = A * 0.15; cx.stroke(vert); cx.stroke(horz); cx.restore();
  const mound = new Path2D();
  mound.moveTo(X - W * 0.20, H * 1.02); mound.quadraticCurveTo(X, H * 0.84, X + W * 0.20, H * 1.02); mound.closePath();
  shareCardGrainFill(cx, mound, pal.c, pal.grain, 0.08, { x: X - W * 0.20, y: H * 0.84, w: W * 0.40, h: H * 0.18 }, 0xCB0F);
  cx.restore();
}
function shareCardDrawBible(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      const lp = new Path2D(); lp.moveTo(50, 28); lp.quadraticCurveTo(22, 26, 12, 38); lp.lineTo(12, 78); lp.quadraticCurveTo(22, 66, 50, 68); cx.stroke(lp);
      const rp = new Path2D(); rp.moveTo(50, 28); rp.quadraticCurveTo(78, 26, 88, 38); rp.lineTo(88, 78); rp.quadraticCurveTo(78, 66, 50, 68); cx.stroke(rp);
      cx.stroke(shareCardPoly([[50, 28], [50, 68]], false));
      cx.stroke(shareCardPoly([[24, 46], [44, 46]], false));
      cx.stroke(shareCardPoly([[24, 54], [44, 54]], false));
      cx.stroke(shareCardPoly([[56, 46], [76, 46]], false));
      cx.stroke(shareCardPoly([[56, 54], [76, 54]], false));
    });
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [22, 0.38], b: [45, 0.12], c: [350, 0.42] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const X = W * 0.72, Y = H * 0.68, bw = W * 0.19, bh = H * 0.22, spine = 10;
  const coverL = new Path2D();
  coverL.moveTo(X - 2, Y - bh * 0.05); coverL.quadraticCurveTo(X - bw * 0.6, Y - bh * 0.12, X - bw, Y + bh * 0.08);
  coverL.lineTo(X - bw, Y + bh); coverL.quadraticCurveTo(X - bw * 0.6, Y + bh * 0.82, X - 2, Y + bh * 0.90); coverL.closePath();
  shareCardGrainFill(cx, coverL, pal.a, pal.grain, 0.10, { x: X - bw - 5, y: Y - bh * 0.15, w: bw + 10, h: bh * 1.2 }, 0xB1B1);
  const coverR = new Path2D();
  coverR.moveTo(X + 2, Y - bh * 0.05); coverR.quadraticCurveTo(X + bw * 0.6, Y - bh * 0.12, X + bw, Y + bh * 0.08);
  coverR.lineTo(X + bw, Y + bh); coverR.quadraticCurveTo(X + bw * 0.6, Y + bh * 0.82, X + 2, Y + bh * 0.90); coverR.closePath();
  shareCardGrainFill(cx, coverR, pal.a, pal.grain, 0.10, { x: X - 5, y: Y - bh * 0.15, w: bw + 10, h: bh * 1.2 }, 0xB1B2);
  const pageL = new Path2D();
  pageL.moveTo(X - 4, Y + bh * 0.02); pageL.quadraticCurveTo(X - bw * 0.55, Y - bh * 0.04, X - bw + 12, Y + bh * 0.12);
  pageL.lineTo(X - bw + 12, Y + bh - 10); pageL.quadraticCurveTo(X - bw * 0.55, Y + bh * 0.80, X - 4, Y + bh * 0.84); pageL.closePath();
  shareCardGrainFill(cx, pageL, pal.b, pal.grain, 0.06, { x: X - bw + 8, y: Y - bh * 0.06, w: bw - 8, h: bh * 0.92 }, 0xB1B3);
  const pageR = new Path2D();
  pageR.moveTo(X + 4, Y + bh * 0.02); pageR.quadraticCurveTo(X + bw * 0.55, Y - bh * 0.04, X + bw - 12, Y + bh * 0.12);
  pageR.lineTo(X + bw - 12, Y + bh - 10); pageR.quadraticCurveTo(X + bw * 0.55, Y + bh * 0.80, X + 4, Y + bh * 0.84); pageR.closePath();
  shareCardGrainFill(cx, pageR, pal.b, pal.grain, 0.06, { x: X, y: Y - bh * 0.06, w: bw - 8, h: bh * 0.92 }, 0xB1B4);
  for (let i = 0; i < 7; i++) {
    const ly = Y + bh * (0.18 + i * 0.09), lw = bw * (0.55 - i * 0.02);
    const ll = new Path2D(); ll.moveTo(X - bw + 24, ly); ll.quadraticCurveTo(X - bw * 0.4, ly - 3, X - 8, ly - 1);
    const lr = new Path2D(); lr.moveTo(X + 8, ly - 1); lr.quadraticCurveTo(X + bw * 0.4, ly - 3, X + bw - 24, ly);
    cx.save(); cx.strokeStyle = pal.a; cx.lineWidth = 1.5; cx.globalAlpha = A * 0.12; cx.stroke(ll); cx.stroke(lr); cx.restore();
  }
  const spn = new Path2D(); spn.moveTo(X, Y - bh * 0.02); spn.lineTo(X, Y + bh * 0.88);
  cx.save(); cx.strokeStyle = pal.a; cx.lineWidth = 2; cx.globalAlpha = A * 0.3; cx.stroke(spn); cx.restore();
  const ribbon = new Path2D();
  ribbon.moveTo(X + bw * 0.25, Y + bh * 0.05); ribbon.quadraticCurveTo(X + bw * 0.3, Y + bh * 1.1, X + bw * 0.22, Y + bh * 1.25);
  ribbon.lineTo(X + bw * 0.28, Y + bh * 1.15); ribbon.quadraticCurveTo(X + bw * 0.35, Y + bh * 1.1, X + bw * 0.32, Y + bh * 0.05);
  ribbon.closePath();
  shareCardGrainFill(cx, ribbon, pal.c, pal.grain, 0.10, { x: X + bw * 0.20, y: Y + bh * 0.03, w: bw * 0.18, h: bh * 1.25 }, 0xB1BF);
  cx.restore();
}
function shareCardDrawDove(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      cx.lineWidth = 1.5; cx.lineCap = 'round'; cx.lineJoin = 'round';
      // single filled silhouette — flying dove facing right, wings spread upward
      const d = new Path2D();
      // start at tail, trace the entire outline clockwise
      d.moveTo(10, 60);
      // tail — slender, two tapering feathers
      d.bezierCurveTo(6, 56, 4, 50, 6, 44);
      d.bezierCurveTo(10, 48, 14, 48, 16, 44);
      d.bezierCurveTo(14, 40, 14, 36, 18, 34);
      // back, up toward wing
      d.bezierCurveTo(22, 36, 26, 40, 30, 40);
      // wing — sweeps up with scalloped feather tips
      d.bezierCurveTo(26, 32, 18, 22, 10, 12);
      d.bezierCurveTo(14, 12, 18, 14, 20, 16);
      d.bezierCurveTo(20, 10, 24, 6, 30, 4);
      d.bezierCurveTo(30, 8, 32, 12, 36, 14);
      d.bezierCurveTo(38, 8, 42, 4, 48, 4);
      d.bezierCurveTo(46, 8, 46, 14, 48, 18);
      // wing leading edge back down to body
      d.bezierCurveTo(52, 14, 56, 16, 58, 22);
      d.bezierCurveTo(58, 28, 56, 34, 54, 38);
      // neck and head
      d.bezierCurveTo(58, 36, 64, 34, 68, 32);
      d.bezierCurveTo(74, 30, 78, 32, 78, 36);
      d.bezierCurveTo(78, 40, 74, 42, 70, 42);
      // beak
      d.lineTo(82, 44); d.lineTo(70, 48);
      // throat, breast, belly back to tail
      d.bezierCurveTo(66, 48, 60, 46, 56, 46);
      d.bezierCurveTo(48, 48, 36, 54, 24, 58);
      d.bezierCurveTo(18, 61, 14, 62, 10, 60);
      d.closePath();
      cx.fill(d); cx.stroke(d);
      // eye
      cx.save(); cx.fillStyle = color; cx.globalAlpha = 0.3;
      cx.beginPath(); cx.arc(72, 36, 1.5, 0, Math.PI * 2); cx.fill(); cx.restore();
      // olive branch from beak
      const br = new Path2D(); br.moveTo(82, 44); br.quadraticCurveTo(88, 52, 86, 62); cx.stroke(br);
      for (const [lx, ly, la] of [[86, 50, -0.4], [87, 56, 0.5], [85, 61, -0.3]]) {
        cx.save(); cx.translate(lx, ly); cx.rotate(la);
        const lf = new Path2D(); lf.ellipse(0, 0, 3.5, 1.5, 0, 0, Math.PI * 2); cx.stroke(lf); cx.restore();
      }
    });
    return;
  }
  var from = shareCardStencilHex(k);
  var pal = shareCardStencilPalette(from, { a: [210, 0.25], b: [220, 0.15], c: [85, 0.35] });
  var A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  var X = W * 0.28, Y = H * 0.72;
  var s = W / 280;
  // main silhouette — one filled path, the entire dove outline
  var d = new Path2D();
  d.moveTo(X - s * 56, Y + s * 14);
  // tail — slender, two tapering feathers
  d.bezierCurveTo(X - s * 64, Y + s * 6, X - s * 68, Y - s * 8, X - s * 60, Y - s * 22);
  d.bezierCurveTo(X - s * 54, Y - s * 14, X - s * 46, Y - s * 12, X - s * 42, Y - s * 18);
  d.bezierCurveTo(X - s * 50, Y - s * 30, X - s * 52, Y - s * 42, X - s * 44, Y - s * 50);
  // back up to wing base
  d.bezierCurveTo(X - s * 36, Y - s * 44, X - s * 24, Y - s * 38, X - s * 16, Y - s * 40);
  // wing — sweeping up-left with scalloped feather tips
  d.bezierCurveTo(X - s * 24, Y - s * 56, X - s * 38, Y - s * 78, X - s * 56, Y - s * 100);
  d.bezierCurveTo(X - s * 48, Y - s * 98, X - s * 40, Y - s * 92, X - s * 36, Y - s * 86);
  d.bezierCurveTo(X - s * 40, Y - s * 100, X - s * 32, Y - s * 112, X - s * 22, Y - s * 118);
  d.bezierCurveTo(X - s * 20, Y - s * 110, X - s * 16, Y - s * 102, X - s * 10, Y - s * 96);
  d.bezierCurveTo(X - s * 12, Y - s * 108, X - s * 4, Y - s * 118, X + s * 6, Y - s * 120);
  d.bezierCurveTo(X + s * 4, Y - s * 112, X + s * 4, Y - s * 102, X + s * 8, Y - s * 94);
  // wing leading edge curves back down
  d.bezierCurveTo(X + s * 16, Y - s * 100, X + s * 24, Y - s * 94, X + s * 28, Y - s * 82);
  d.bezierCurveTo(X + s * 30, Y - s * 70, X + s * 26, Y - s * 56, X + s * 20, Y - s * 44);
  // neck curving up to head
  d.bezierCurveTo(X + s * 30, Y - s * 46, X + s * 46, Y - s * 52, X + s * 58, Y - s * 56);
  d.bezierCurveTo(X + s * 68, Y - s * 60, X + s * 78, Y - s * 58, X + s * 80, Y - s * 50);
  d.bezierCurveTo(X + s * 82, Y - s * 42, X + s * 76, Y - s * 36, X + s * 68, Y - s * 36);
  // beak
  d.lineTo(X + s * 94, Y - s * 28);
  d.lineTo(X + s * 68, Y - s * 24);
  // throat, breast, belly back to tail
  d.bezierCurveTo(X + s * 60, Y - s * 22, X + s * 44, Y - s * 20, X + s * 28, Y - s * 14);
  d.bezierCurveTo(X + s * 8, Y - s * 4, X - s * 16, Y + s * 10, X - s * 34, Y + s * 16);
  d.bezierCurveTo(X - s * 44, Y + s * 18, X - s * 52, Y + s * 18, X - s * 56, Y + s * 14);
  d.closePath();
  shareCardGrainFill(cx, d, pal.a, pal.grain, 0.12, { x: X - s * 76, y: Y - s * 125, w: s * 174, h: s * 150 }, 0xD0E1);
  // subtle wing interior shading
  var wi = new Path2D();
  wi.moveTo(X - s * 10, Y - s * 42);
  wi.bezierCurveTo(X - s * 20, Y - s * 60, X - s * 34, Y - s * 82, X - s * 48, Y - s * 96);
  wi.bezierCurveTo(X - s * 36, Y - s * 90, X - s * 22, Y - s * 78, X - s * 10, Y - s * 64);
  wi.bezierCurveTo(X, Y - s * 52, X + s * 6, Y - s * 46, X + s * 6, Y - s * 42);
  wi.closePath();
  shareCardGrainFill(cx, wi, pal.b, pal.grain, 0.06, { x: X - s * 52, y: Y - s * 100, w: s * 60, h: s * 62 }, 0xD0E3);
  // eye
  cx.save(); cx.fillStyle = pal.grain === '#ffffff' ? '#cccccc' : '#333333'; cx.globalAlpha = A * 0.7;
  cx.beginPath(); cx.arc(X + s * 72, Y - s * 50, s * 3, 0, Math.PI * 2); cx.fill(); cx.restore();
  // olive branch from beak
  var branch = new Path2D();
  branch.moveTo(X + s * 94, Y - s * 28); branch.quadraticCurveTo(X + s * 104, Y - s * 10, X + s * 98, Y + s * 8);
  cx.save(); cx.strokeStyle = pal.c; cx.lineWidth = 2; cx.lineCap = 'round'; cx.globalAlpha = A * 0.7; cx.stroke(branch); cx.restore();
  for (var lt = 0.25; lt <= 0.8; lt += 0.275) {
    var lx = X + s * (94 + lt * 10), ly = Y - s * 28 + lt * s * 36;
    var la = lt < 0.5 ? -0.5 : 0.5;
    var leaf = new Path2D(); leaf.ellipse(lx, ly, s * 8, s * 3, la, 0, Math.PI * 2);
    shareCardGrainFill(cx, leaf, pal.c, pal.grain, 0.10, { x: lx - s * 10, y: ly - s * 10, w: s * 20, h: s * 20 }, 0xD0E7 + Math.round(lt * 100));
  }
  // soft glow
  cx.save(); cx.globalAlpha = A * 0.05; cx.fillStyle = pal.b;
  cx.beginPath(); cx.arc(X, Y - s * 30, s * 80, 0, Math.PI * 2); cx.fill(); cx.restore();
  cx.restore();
}
function shareCardDrawHolly(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      for (const deg of [-125, -55]) { cx.save(); cx.translate(50, 72); cx.rotate(deg * Math.PI / 180); cx.stroke(shareCardLeaf(52, 13, 5)); cx.restore(); }
      for (const [x, y] of [[44, 74], [56, 74], [50, 82]]) cx.stroke(shareCardCircle(x, y, 5));
    });
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [145, 0.40], b: [355, 0.50], c: [25, 0.30] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const X = W * 0.72, Y = H * 0.18;
  const drawLeaf = (ox, oy, ang, len, seed) => {
    cx.save(); cx.translate(ox, oy); cx.rotate(ang);
    const lf = new Path2D(), hw = len * 0.22;
    lf.moveTo(0, 0);
    for (let i = 0; i < 5; i++) {
      const t = (i + 0.5) / 5, lx = len * t, s = Math.sin(t * Math.PI);
      lf.lineTo(lx - len * 0.06, hw * s); lf.lineTo(lx + len * 0.04, hw * s * 0.7);
    }
    lf.lineTo(len, 0);
    for (let i = 4; i >= 0; i--) {
      const t = (i + 0.5) / 5, lx = len * t, s = Math.sin(t * Math.PI);
      lf.lineTo(lx + len * 0.04, -hw * s * 0.7); lf.lineTo(lx - len * 0.06, -hw * s);
    }
    lf.closePath();
    shareCardGrainFill(cx, lf, pal.a, pal.grain, 0.10, { x: -10, y: -hw - 5, w: len + 20, h: hw * 2 + 10 }, seed);
    const vein = new Path2D(); vein.moveTo(4, 0); vein.lineTo(len - 4, 0);
    cx.save(); cx.strokeStyle = pal.c; cx.lineWidth = 2; cx.globalAlpha = A * 0.4; cx.stroke(vein); cx.restore();
    cx.restore();
  };
  drawLeaf(X, Y, -2.3, H * 0.28, 0xAF01);
  drawLeaf(X, Y, -0.8, H * 0.26, 0xAF02);
  drawLeaf(X - W * 0.05, Y + H * 0.08, -2.6, H * 0.22, 0xAF03);
  drawLeaf(X + W * 0.02, Y + H * 0.06, -0.4, H * 0.24, 0xAF04);
  for (const [bx, by, br] of [[X - 8, Y + H * 0.02, 22], [X + 16, Y - 6, 20], [X - 20, Y - 14, 18],
    [X + 6, Y + H * 0.04, 24], [X - 4, Y - 20, 16]]) {
    const berry = new Path2D(); berry.arc(bx, by, br, 0, Math.PI * 2);
    shareCardGrainFill(cx, berry, pal.b, pal.grain, 0.10, { x: bx - br, y: by - br, w: br * 2, h: br * 2 }, 0xBE00 + bx);
    const hi = new Path2D(); hi.arc(bx - br * 0.25, by - br * 0.25, br * 0.2, 0, Math.PI * 2);
    cx.save(); cx.globalAlpha = A * 0.3; cx.fillStyle = '#ffffff'; cx.fill(hi); cx.restore();
  }
  cx.restore();
}
function shareCardDrawTree(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      cx.stroke(shareCardPoly([[50, 18], [70, 42], [30, 42]], true));
      cx.stroke(shareCardPoly([[50, 32], [80, 62], [20, 62]], true));
      cx.stroke(shareCardPoly([[50, 48], [90, 84], [10, 84]], true));
      cx.stroke(shareCardPoly([[44, 84], [56, 84], [56, 94], [44, 94]], true));
      cx.stroke(shareCardStar5(50, 9, 7));
      for (const [x, y] of [[50, 36], [42, 56], [58, 62], [32, 76], [52, 74], [70, 78]]) cx.stroke(shareCardCircle(x, y, 2.6));
    });
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [135, 0.38], b: [25, 0.35], c: [5, 0.45] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const X = W * 0.72, tw = W * 0.18;
  const tiers = [[H * 0.16, H * 0.38, tw * 0.55], [H * 0.30, H * 0.56, tw * 0.78], [H * 0.44, H * 0.76, tw]];
  for (let i = 0; i < tiers.length; i++) {
    const [top, bot, hw] = tiers[i];
    const tri = new Path2D(); tri.moveTo(X, top); tri.lineTo(X + hw, bot); tri.lineTo(X - hw, bot); tri.closePath();
    shareCardGrainFill(cx, tri, pal.a, pal.grain, 0.10, { x: X - hw, y: top, w: hw * 2, h: bot - top }, 0x7EE0 + i);
  }
  const trunk = new Path2D();
  trunk.moveTo(X - tw * 0.15, H * 0.76); trunk.lineTo(X - tw * 0.18, H * 0.90);
  trunk.lineTo(X + tw * 0.18, H * 0.90); trunk.lineTo(X + tw * 0.15, H * 0.76); trunk.closePath();
  shareCardGrainFill(cx, trunk, pal.b, pal.grain, 0.10, { x: X - tw * 0.18, y: H * 0.76, w: tw * 0.36, h: H * 0.14 }, 0x7FFF);
  const star = shareCardStar5(X, H * 0.13, H * 0.04);
  cx.save(); cx.fillStyle = pal.c; cx.fill(star); cx.restore();
  for (const [ox, oy, r] of [[X - tw * 0.18, H * 0.34, 10], [X + tw * 0.25, H * 0.36, 12], [X - tw * 0.35, H * 0.50, 11],
    [X + tw * 0.10, H * 0.48, 13], [X - tw * 0.50, H * 0.66, 10], [X + tw * 0.40, H * 0.64, 12],
    [X, H * 0.55, 9], [X - tw * 0.15, H * 0.70, 11], [X + tw * 0.55, H * 0.72, 10]]) {
    const orb = new Path2D(); orb.arc(ox, oy, r, 0, Math.PI * 2);
    cx.save(); cx.fillStyle = pal.c; cx.globalAlpha = A * 0.6; cx.fill(orb); cx.restore();
  }
  cx.restore();
}
function shareCardDrawFish(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      const a = new Path2D(); a.moveTo(6, 50); a.quadraticCurveTo(44, 12, 82, 50); a.lineTo(96, 66); cx.stroke(a);
      const b = new Path2D(); b.moveTo(6, 50); b.quadraticCurveTo(44, 88, 82, 50); b.lineTo(96, 34); cx.stroke(b);
      cx.stroke(shareCardPoly([[96, 34], [92, 50], [96, 66]], false));
      cx.stroke(shareCardCircle(24, 47, 2.6));
    });
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [195, 0.35], b: [210, 0.25], c: [220, 0.30] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const X = W * 0.68, Y = H * 0.78, fw = W * 0.30, fh = H * 0.16;
  const bod = new Path2D();
  bod.moveTo(X - fw * 0.42, Y);
  bod.bezierCurveTo(X - fw * 0.15, Y - fh, X + fw * 0.30, Y - fh * 0.95, X + fw * 0.42, Y);
  bod.bezierCurveTo(X + fw * 0.30, Y + fh * 0.95, X - fw * 0.15, Y + fh, X - fw * 0.42, Y);
  shareCardGrainFill(cx, bod, pal.a, pal.grain, 0.10, { x: X - fw * 0.45, y: Y - fh - 5, w: fw * 0.9, h: fh * 2 + 10 }, 0xF15A);
  const tail = new Path2D();
  tail.moveTo(X + fw * 0.38, Y); tail.lineTo(X + fw * 0.58, Y - fh * 0.7);
  tail.quadraticCurveTo(X + fw * 0.46, Y, X + fw * 0.58, Y + fh * 0.7); tail.closePath();
  shareCardGrainFill(cx, tail, pal.b, pal.grain, 0.10, { x: X + fw * 0.36, y: Y - fh * 0.75, w: fw * 0.24, h: fh * 1.5 }, 0xF15B);
  const dfin = new Path2D();
  dfin.moveTo(X - fw * 0.05, Y - fh * 0.85); dfin.bezierCurveTo(X + fw * 0.08, Y - fh * 1.3, X + fw * 0.18, Y - fh * 1.2, X + fw * 0.12, Y - fh * 0.75);
  dfin.closePath();
  cx.save(); cx.fillStyle = pal.b; cx.globalAlpha = A * 0.6; cx.fill(dfin); cx.restore();
  const eye = new Path2D(); eye.arc(X - fw * 0.22, Y - fh * 0.15, fh * 0.14, 0, Math.PI * 2);
  cx.save(); cx.fillStyle = pal.c; cx.fill(eye); cx.restore();
  const pupil = new Path2D(); pupil.arc(X - fw * 0.22, Y - fh * 0.15, fh * 0.06, 0, Math.PI * 2);
  cx.save(); cx.globalAlpha = A * 0.3; cx.fillStyle = '#ffffff'; cx.fill(pupil); cx.restore();
  for (const [sx, sy] of [[X - fw * 0.05, Y - fh * 0.3], [X + fw * 0.08, Y - fh * 0.15], [X + fw * 0.20, Y - fh * 0.1],
    [X - fw * 0.05, Y + fh * 0.2], [X + fw * 0.10, Y + fh * 0.25], [X + fw * 0.22, Y + fh * 0.1]]) {
    const sc = new Path2D(); sc.arc(sx, sy, fh * 0.18, 0.4, Math.PI - 0.4);
    cx.save(); cx.strokeStyle = pal.b; cx.lineWidth = 2; cx.globalAlpha = A * 0.35; cx.stroke(sc); cx.restore();
  }
  for (let w = 0; w < 3; w++) {
    const wy = H * 0.62 + w * H * 0.08;
    const wave = new Path2D(); wave.moveTo(W * 0.35, wy);
    for (let i = 0; i < 6; i++) wave.quadraticCurveTo(W * 0.35 + (i * 2 + 1) * W * 0.055, wy + (i % 2 ? -12 : 12), W * 0.35 + (i * 2 + 2) * W * 0.055, wy);
    cx.save(); cx.strokeStyle = pal.c; cx.lineWidth = 3; cx.globalAlpha = A * (0.3 - w * 0.08); cx.stroke(wave); cx.restore();
  }
  cx.restore();
}
function shareCardDrawCrown(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      [[28, 0, 0], [30, 2, -1.5], [32, -2, 1.5]].forEach(([r, dx, dy]) => cx.stroke(shareCardCircle(50 + dx, 50 + dy, r)));
      for (let j = 0; j < 12; j++) {
        const a = j * Math.PI / 6 + 0.1, len = 9 + 4 * Math.sin(j * 7), tilt = 0.35 * Math.sin(j * 7 + 1);
        const x0 = 50 + 31 * Math.cos(a), y0 = 50 + 31 * Math.sin(a);
        cx.stroke(shareCardPoly([[x0, y0], [x0 + len * Math.cos(a + tilt), y0 + len * Math.sin(a + tilt)]], false));
      }
    });
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [42, 0.50], b: [350, 0.45], c: [270, 0.30] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const X = W * 0.72, cw = W * 0.14, bandT = H * 0.18, bandB = H * 0.28;
  const band = new Path2D();
  band.moveTo(X - cw, bandT); band.quadraticCurveTo(X, bandT - 8, X + cw, bandT);
  band.lineTo(X + cw, bandB); band.quadraticCurveTo(X, bandB - 8, X - cw, bandB); band.closePath();
  shareCardGrainFill(cx, band, pal.a, pal.grain, 0.10, { x: X - cw, y: bandT - 10, w: cw * 2, h: bandB - bandT + 20 }, 0xC701);
  const peaks = [[X - cw * 0.8, bandT, X - cw * 0.65, H * 0.22], [X - cw * 0.3, bandT - 4, X - cw * 0.2, H * 0.14],
    [X, bandT - 6, X, H * 0.08], [X + cw * 0.3, bandT - 4, X + cw * 0.2, H * 0.14], [X + cw * 0.8, bandT, X + cw * 0.65, H * 0.22]];
  for (let i = 0; i < peaks.length; i++) {
    const [bx, by, tx, ty] = peaks[i], pw = cw * 0.12;
    const pk = new Path2D();
    pk.moveTo(bx - pw, by); pk.bezierCurveTo(bx - pw * 0.5, (by + ty) / 2, tx - pw * 0.8, ty + 8, tx, ty);
    pk.bezierCurveTo(tx + pw * 0.8, ty + 8, bx + pw * 0.5, (by + ty) / 2, bx + pw, by); pk.closePath();
    shareCardGrainFill(cx, pk, pal.a, pal.grain, 0.10, { x: tx - pw * 2, y: ty - 2, w: pw * 4 + Math.abs(bx - tx), h: by - ty + 4 }, 0xC710 + i);
    const ball = new Path2D(); ball.arc(tx, ty - 6, 8, 0, Math.PI * 2);
    shareCardGrainFill(cx, ball, pal.a, pal.grain, 0.10, { x: tx - 8, y: ty - 14, w: 16, h: 16 }, 0xC720 + i);
  }
  for (const jx of [X - cw * 0.5, X - cw * 0.15, X + cw * 0.15, X + cw * 0.5]) {
    const jw = new Path2D(); jw.ellipse(jx, (bandT + bandB) / 2, 10, 7, 0, 0, Math.PI * 2);
    cx.save(); cx.fillStyle = pal.b; cx.globalAlpha = A * 0.6; cx.fill(jw); cx.restore();
  }
  const cjw = new Path2D(); cjw.ellipse(X, (bandT + bandB) / 2, 14, 10, 0, 0, Math.PI * 2);
  cx.save(); cx.fillStyle = pal.b; cx.globalAlpha = A * 0.7; cx.fill(cjw); cx.restore();
  const cr = new Path2D(); cr.moveTo(X, H * 0.04); cr.lineTo(X, H * 0.08);
  cr.moveTo(X - 10, H * 0.055); cr.lineTo(X + 10, H * 0.055);
  cx.save(); cx.strokeStyle = pal.a; cx.lineWidth = 3; cx.stroke(cr); cx.restore();
  for (let i = 0; i < 4; i++) {
    const ax = X - cw * 0.6 + i * cw * 0.4, aw = cw * 0.35;
    const ar = new Path2D(); ar.moveTo(ax, bandB - 4); ar.quadraticCurveTo(ax + aw / 2, bandB + 20, ax + aw, bandB - 4);
    cx.save(); cx.fillStyle = pal.c; cx.globalAlpha = A * 0.3; cx.fill(ar); cx.restore();
  }
  cx.restore();
}
function shareCardDrawFlames(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      for (const [x, h] of [[24, 66], [50, 90], [76, 66]]) {
        const top = 94 - h, w = 12, p = new Path2D(); p.moveTo(x, top);
        p.bezierCurveTo(x + w, top + h * 0.45, x + w, 94, x, 94); p.bezierCurveTo(x - w, 94, x - w, top + h * 0.45, x, top); cx.stroke(p);
        const q = new Path2D(); q.moveTo(x, top + h * 0.5); q.bezierCurveTo(x + 6, top + h * 0.68, x + 6, 90, x, 90); q.bezierCurveTo(x - 6, 90, x - 6, top + h * 0.68, x, top + h * 0.5); cx.stroke(q);
      }
    });
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [25, 0.55], b: [5, 0.50], c: [50, 0.48] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const X = W * 0.72;
  const drawFlame = (fx, fbot, fh, fw, seed) => {
    const ftop = fbot - fh;
    const outer = new Path2D(); outer.moveTo(fx, ftop);
    outer.bezierCurveTo(fx + fw, ftop + fh * 0.4, fx + fw * 0.9, fbot, fx, fbot);
    outer.bezierCurveTo(fx - fw * 0.9, fbot, fx - fw, ftop + fh * 0.4, fx, ftop);
    shareCardGrainFill(cx, outer, pal.a, pal.grain, 0.10, { x: fx - fw, y: ftop - 5, w: fw * 2, h: fh + 10 }, seed);
    const ih = fh * 0.55, iw = fw * 0.5, it = ftop + fh * 0.35;
    const inner = new Path2D(); inner.moveTo(fx, it);
    inner.bezierCurveTo(fx + iw, it + ih * 0.4, fx + iw, fbot - 4, fx, fbot - 4);
    inner.bezierCurveTo(fx - iw, fbot - 4, fx - iw, it + ih * 0.4, fx, it);
    shareCardGrainFill(cx, inner, pal.c, pal.grain, 0.08, { x: fx - iw, y: it - 3, w: iw * 2, h: fbot - it + 6 }, seed + 1);
  };
  drawFlame(X, H * 0.88, H * 0.62, W * 0.072, 0xF1A1);
  drawFlame(X - W * 0.11, H * 0.88, H * 0.42, W * 0.052, 0xF1A3);
  drawFlame(X + W * 0.11, H * 0.88, H * 0.42, W * 0.052, 0xF1A5);
  drawFlame(X - W * 0.19, H * 0.88, H * 0.28, W * 0.038, 0xF1A7);
  drawFlame(X + W * 0.19, H * 0.88, H * 0.28, W * 0.038, 0xF1A9);
  cx.restore();
}
function shareCardDrawPalm(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      const P = [[50, 96], [40, 52], [56, 8]];
      const at = (t) => { const u = 1 - t; return [u * u * P[0][0] + 2 * u * t * P[1][0] + t * t * P[2][0], u * u * P[0][1] + 2 * u * t * P[1][1] + t * t * P[2][1],
        Math.atan2(2 * u * (P[1][1] - P[0][1]) + 2 * t * (P[2][1] - P[1][1]), 2 * u * (P[1][0] - P[0][0]) + 2 * t * (P[2][0] - P[1][0]))]; };
      const s = new Path2D(); s.moveTo(P[0][0], P[0][1]); s.quadraticCurveTo(P[1][0], P[1][1], P[2][0], P[2][1]); cx.stroke(s);
      for (let i = 0; i < 6; i++) { const [x, y, ang] = at(0.28 + i * 0.13), len = 30 - i * 3;
        for (const side of [-1, 1]) { cx.save(); cx.translate(x, y); cx.rotate(ang + side * 0.95); cx.stroke(shareCardLeaf(len, 3.2, 0)); cx.restore(); } }
    });
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [140, 0.38], b: [30, 0.35], c: [155, 0.35] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const P = [[W * 0.32, H * 1.02], [W * 0.42, H * 0.50], [W * 0.22, H * 0.06]];
  const at = (t) => { const u = 1 - t; return [u * u * P[0][0] + 2 * u * t * P[1][0] + t * t * P[2][0], u * u * P[0][1] + 2 * u * t * P[1][1] + t * t * P[2][1],
    Math.atan2(2 * u * (P[1][1] - P[0][1]) + 2 * t * (P[2][1] - P[1][1]), 2 * u * (P[1][0] - P[0][0]) + 2 * t * (P[2][0] - P[1][0]))]; };
  const stemP = new Path2D();
  stemP.moveTo(P[0][0] - 6, P[0][1]); stemP.quadraticCurveTo(P[1][0] - 6, P[1][1], P[2][0] - 3, P[2][1]);
  stemP.lineTo(P[2][0] + 3, P[2][1]); stemP.quadraticCurveTo(P[1][0] + 6, P[1][1], P[0][0] + 6, P[0][1]); stemP.closePath();
  shareCardGrainFill(cx, stemP, pal.b, pal.grain, 0.10, { x: P[1][0] - 10, y: P[2][1], w: P[0][0] - P[1][0] + 20, h: P[0][1] - P[2][1] }, 0xDA01);
  for (let i = 0; i < 8; i++) {
    const [lx, ly, ang] = at(0.15 + i * 0.10), len = H * 0.14 * (1 - i * 0.06);
    for (const side of [-1, 1]) {
      cx.save(); cx.translate(lx, ly); cx.rotate(ang + side * 0.75);
      const lf = new Path2D(); lf.moveTo(0, 0);
      lf.quadraticCurveTo(len * 0.4, side * 10, len, side * 2); lf.quadraticCurveTo(len * 0.4, side * -4, 0, 0);
      shareCardGrainFill(cx, lf, pal.a, pal.grain, 0.08, { x: -5, y: -15, w: len + 10, h: 30 }, 0xDA10 + i * 2 + (side > 0 ? 1 : 0));
      cx.restore();
    }
  }
  cx.restore();
}
function shareCardDrawWheat(cx, W, H, color, alpha, box, k) {
  if (typeof Path2D === 'undefined') return;
  if (box) {
    shareCardStencilScope(cx, W, color, alpha, box, SHARECARD_STENCIL_BOX, () => {
      cx.stroke(shareCardPoly([[50, 96], [50, 22]], false));
      for (let i = 0; i < 5; i++) { for (const side of [-1, 1]) {
        cx.save(); cx.translate(50, 34 + i * 11); cx.rotate(side * -30 * Math.PI / 180);
        const q = new Path2D(); q.ellipse(side * 9, 0, 9, 3.6, 0, 0, Math.PI * 2); cx.stroke(q); cx.restore(); } }
      const t = new Path2D(); t.ellipse(50, 14, 4, 9, 0, 0, Math.PI * 2); cx.stroke(t);
    });
    return;
  }
  const from = shareCardStencilHex(k);
  const pal = shareCardStencilPalette(from, { a: [45, 0.50], b: [35, 0.40], c: [20, 0.35] });
  const A = Math.min(alpha * 3.2, 0.72);
  cx.save(); cx.globalAlpha = A;
  const X = W * 0.30;
  for (let si = 0; si < 3; si++) {
    const ox = X + (si - 1) * W * 0.055, curve = (si - 1) * W * 0.035;
    const sbot = H * 0.92, stop = H * 0.15;
    const stalk = new Path2D();
    stalk.moveTo(ox - 3, sbot); stalk.quadraticCurveTo(ox + curve * 0.3 - 3, (sbot + stop) / 2, ox + curve - 2, stop + H * 0.15);
    stalk.lineTo(ox + curve + 2, stop + H * 0.15); stalk.quadraticCurveTo(ox + curve * 0.3 + 3, (sbot + stop) / 2, ox + 3, sbot); stalk.closePath();
    shareCardGrainFill(cx, stalk, pal.b, pal.grain, 0.08, { x: ox + Math.min(0, curve) - 5, y: stop + H * 0.14, w: Math.abs(curve) + 12, h: sbot - stop - H * 0.13 }, 0xEA01 + si);
    const hx = ox + curve, hy0 = stop + H * 0.12;
    for (let j = 0; j < 6; j++) {
      const ky = hy0 - j * H * 0.028;
      for (const side of [-1, 1]) {
        cx.save(); cx.translate(hx, ky); cx.rotate(side * 25 * Math.PI / 180);
        const kern = new Path2D(); kern.ellipse(side * H * 0.022, 0, H * 0.025, H * 0.010, side * 0.2, 0, Math.PI * 2);
        shareCardGrainFill(cx, kern, pal.a, pal.grain, 0.10, { x: -H * 0.05, y: -H * 0.015, w: H * 0.10, h: H * 0.03 }, 0xEA20 + si * 20 + j * 2 + (side > 0 ? 1 : 0));
        cx.restore();
      }
    }
    const awn = new Path2D(); awn.moveTo(hx, hy0 - H * 0.17); awn.quadraticCurveTo(hx + curve * 0.3, hy0 - H * 0.22, hx + curve * 0.2, hy0 - H * 0.25);
    cx.save(); cx.strokeStyle = pal.b; cx.lineWidth = 2; cx.stroke(awn); cx.restore();
  }
  const tie = new Path2D();
  tie.moveTo(X - W * 0.06, H * 0.74); tie.quadraticCurveTo(X, H * 0.72, X + W * 0.06, H * 0.74);
  tie.lineTo(X + W * 0.06, H * 0.77); tie.quadraticCurveTo(X, H * 0.75, X - W * 0.06, H * 0.77); tie.closePath();
  shareCardGrainFill(cx, tie, pal.c, pal.grain, 0.10, { x: X - W * 0.06, y: H * 0.72, w: W * 0.12, h: H * 0.06 }, 0xEAFF);
  cx.restore();
}
var SHARECARD_STENCILS = [
  { id: 'stars', label: 'Stars', draw: shareCardDrawStars },
  { id: 'cross', label: 'Cross', draw: shareCardDrawCross },
  { id: 'bible', label: 'Bible', draw: shareCardDrawBible },
  { id: 'dove', label: 'Dove', draw: shareCardDrawDove },
  { id: 'holly', label: 'Holly', draw: shareCardDrawHolly },
  { id: 'tree', label: 'Tree', draw: shareCardDrawTree },
  { id: 'fish', label: 'Fish', draw: shareCardDrawFish },
  { id: 'crown', label: 'Crown', draw: shareCardDrawCrown },
  { id: 'flames', label: 'Flames', draw: shareCardDrawFlames },
  { id: 'palm', label: 'Palm', draw: shareCardDrawPalm },
  { id: 'wheat', label: 'Wheat', draw: shareCardDrawWheat },
  { id: 'none', label: 'None', draw: null },
];
function shareCardStencilById(id) { return SHARECARD_STENCILS.find((s) => s.id === id) || SHARECARD_STENCILS[0]; }

// ── A COLOUR OF THE MEMBER'S OWN (2026-11-30) ──
const SHARECARD_HEX = /^#[0-9a-f]{6}$/i;
function shareCardLum(hex) {
  const f = (i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(1) + 0.7152 * f(3) + 0.0722 * f(5);
}
function shareCardDarker(hex, k) {
  const c = (i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k)).toString(16).padStart(2, '0');
  return '#' + c(1) + c(3) + c(5);
}
function shareCardHexToHsl(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6;
  return [h * 360, s, l];
}
function shareCardHslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return '#' + [f(0), f(8), f(4)].map(v => v.toString(16).padStart(2, '0')).join('');
}
function shareCardComplement(hex) {
  const [h, s, l] = shareCardHexToHsl(hex);
  return shareCardHslToHex((h + 150) % 360, Math.min(s * 0.7, 0.45), Math.max(0.35, Math.min(0.65, l)));
}
function shareCardStencilHex(k) {
  if (k && k.cv && k.cv.from) {
    var f = k.cv.from;
    if (f[0] && /^#[0-9a-f]{6}$/i.test(f[0])) return f[0];
    if (f[1] && /^#[0-9a-f]{6}$/i.test(f[1])) return f[1];
  }
  return '#C25A38';
}
function shareCardStencilPalette(hex, theme) {
  const [h, , l] = shareCardHexToHsl(hex);
  const dark = l < 0.35;
  const adj = ((h / 360) - 0.5) * 8;
  const t = theme || { a: [272, 0.32], b: [42, 0.50], c: [158, 0.35] };
  return {
    a: shareCardHslToHex(t.a[0] + adj, t.a[1], dark ? 0.60 : l > 0.65 ? 0.42 : 0.48),
    b: shareCardHslToHex(t.b[0] + adj, t.b[1], dark ? 0.58 : l > 0.65 ? 0.48 : 0.50),
    c: shareCardHslToHex(t.c[0] + adj, t.c[1], dark ? 0.32 : 0.18),
    grain: dark ? '#ffffff' : '#000000',
  };
}
// A CARD_STYLES-shaped style from one or two hex colours. The words are white or dark, whichever has the better
// contrast against the (average) background. A bad `fromHex` gives the first preset (clay); a bad `toHex` is 18% darker.
function shareCardCustomStyle(fromHex, toHex) {
  if (typeof fromHex !== 'string' || !SHARECARD_HEX.test(fromHex)) return CARD_STYLES[0];
  const from = fromHex.toLowerCase();
  const to = typeof toHex === 'string' && SHARECARD_HEX.test(toHex) ? toHex.toLowerCase() : shareCardDarker(from, 0.18);
  const L = (shareCardLum(from) + shareCardLum(to)) / 2;
  const DARK = '#221C16', cw = 1.05 / (L + 0.05), cd = (L + 0.05) / (shareCardLum(DARK) + 0.05);
  const t = cw >= cd ? '#ffffff' : DARK;
  const comp = shareCardComplement(from);
  const grainCol = L > 0.5 ? shareCardDarker(from, 0.4) : '#ffffff';
  return { id: 'custom', bg: 'linear-gradient(155deg, ' + from + ', ' + to + ')', fg: t, serif: true, custom: { from, to },
    cv: { from: [from, from], to: [to, to], fg: [t, t], mark: [comp, comp], ref: [t, t], grain: [grainCol, 0.04] } };
}

// ── THE MEMBER'S CHOICE, REMEMBERED ──
// { styleId: a CARD_STYLES id or 'custom', custom: { from, to } | null, stencil: a stencil id }
const SHARECARD_PREF_KEY = 'trinityone.shareCardStyle';
const SHARECARD_PREF_DEFAULT = { styleId: 'clay', custom: null, stencil: 'stars' };
function shareCardNormPref(raw) {
  const d = { ...SHARECARD_PREF_DEFAULT };
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return d;
  const stencil = SHARECARD_STENCILS.some((s) => s.id === raw.stencil) ? raw.stencil : d.stencil;
  if (raw.styleId === 'custom') {
    if (typeof raw.from === 'string' && SHARECARD_HEX.test(raw.from)) {
      const to = typeof raw.to === 'string' && SHARECARD_HEX.test(raw.to) ? raw.to.toLowerCase() : null;
      return { styleId: 'custom', custom: { from: raw.from.toLowerCase(), to }, stencil };
    }
    return { ...d, stencil };
  }
  return { styleId: CARD_STYLES.some((c) => c.id === raw.styleId) ? raw.styleId : d.styleId, custom: null, stencil };
}
function shareCardLoadPref(storage) {
  try { const s = storage && storage.getItem(SHARECARD_PREF_KEY); return shareCardNormPref(s ? JSON.parse(s) : null); } catch (e) { return { ...SHARECARD_PREF_DEFAULT }; }
}
function shareCardSavePref(storage, pref) {
  try {
    storage.setItem(SHARECARD_PREF_KEY, JSON.stringify({ v: 1, styleId: pref.styleId, from: pref.custom ? pref.custom.from : null, to: pref.custom ? pref.custom.to : null, stencil: pref.stencil }));
    return true;
  } catch (e) { return false; }
}
// the style a pref stands for
function shareCardStyleOf(pref) {
  if (pref.styleId === 'custom' && pref.custom) return shareCardCustomStyle(pref.custom.from, pref.custom.to);
  return CARD_STYLES.find((c) => c.id === pref.styleId) || CARD_STYLES[0];
}

// A card colour as the canvas can use it. `var(--x)` is resolved by a probe <span> inside `probe` (the card on
// screen; <body> if there is none), so a church's own accent — set on the app's root element, not on <html> —
// is the colour drawn.
// Whatever comes back is put through the canvas's own parser; anything it refuses gives `fallback`.
function shareCardColor(cx, value, fallback, probe) {
  let v = value;
  const host = probe || (typeof document !== 'undefined' && document.body);
  try {
    if (/^var\(--[\w-]+\)$/.test(v) && host && host.appendChild && typeof getComputedStyle === 'function') {
      // with the fallback inside var(), an undefined property gives the fallback, not the inherited text colour
      const sp = document.createElement('span'); sp.style.color = v.slice(0, -1) + ', ' + fallback + ')'; host.appendChild(sp);
      const c = getComputedStyle(sp).color; try { sp.remove(); } catch (e) {}
      if (c) v = c;
    }
  } catch (e) {}
  try { cx.fillStyle = '#010203'; cx.fillStyle = v; const got = cx.fillStyle; if (got && got !== '#010203') return got; } catch (e) {}
  return fallback;
}

// A word as the characters a reader sees (grapheme clusters), so a long word is never broken inside an emoji
// sequence (family / skin tone / flag) or between a letter and its accent. Code points where Intl.Segmenter is missing.
function shareCardGraphemes(word) {
  try { if (typeof Intl !== 'undefined' && Intl.Segmenter) return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word), x => x.segment); }
  catch (e) {}
  return Array.from(word);
}
// Right-to-left text (Hebrew, Arabic…): decided by the first letter with a direction, as a browser does.
function shareCardIsRtl(text) {
  const m = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF]|[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.exec(String(text || ''));
  return !!(m && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(m[0]));
}

// Words into lines no wider than `max`, measured with `measure(text)`. A single word wider than the line is
// broken between graphemes. A newline in the text starts a new line; a blank line is kept, once.
function shareCardWrap(measure, text, max) {
  const out = [];
  const paras = String(text).split(/\r?\n/).map(x => x.trim());
  paras.forEach((p, i) => {
    if (!p) { if (out.length && out[out.length - 1] !== '' && i < paras.length - 1) out.push(''); return; }
    out.push(...shareCardWrapLine(measure, p, max));
  });
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
}
function shareCardWrapLine(measure, text, max) {
  const lines = []; let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const tryLine = line ? line + ' ' + word : word;
    if (measure(tryLine) <= max) { line = tryLine; continue; }
    if (line) lines.push(line);
    if (measure(word) <= max) { line = word; continue; }
    line = '';
    for (const ch of shareCardGraphemes(word)) { if (measure(line + ch) > max && line) { lines.push(line); line = ch; } else line += ch; }
  }
  if (line) lines.push(line);
  return lines;
}

// Keep the first `n` lines, the last ending in an ellipsis that still fits the width.
function shareCardClip(measure, lines, n, max) {
  if (lines.length <= n) return lines;
  const out = lines.slice(0, Math.max(1, n));
  // a cut that lands just after a blank line (a paragraph break) must not leave a lone "…" under it
  while (out.length > 1 && !out[out.length - 1]) out.pop();
  let last = out[out.length - 1];
  while (last && measure(last + '…') > max) last = last.slice(0, -1);
  out[out.length - 1] = last.replace(/\s+$/, '') + '…';
  return out;
}

// WHERE EVERYTHING GOES — pure, so a test can run it with any `measure(text, font)`.
// The card is 1080 wide. In order, until it fits:
//   1. the words' font steps down from 64px to 36px on a 1080 x 1350 (4:5) card;
//   2. the card grows taller in steps, up to 1080 x 1920 (9:16), trying every size again at each height;
//   3. only then is text cut, ending in an ellipsis, and `truncated` is true — the full words still go beside
//      the picture. With thoughts, they keep at least about a third of the room, and at least two lines.
// Thoughts (`comment`) sit under the reference in the UI font, at about 0.62 of the words' size (30px at least).
const SHARECARD_GEOM = { W: 1080, PAD: 104, MARK: 84, GAP1: 56, GAP2: 60, REF: 44, GAP3: 72, FOOT: 60,
  HEIGHTS: [1350, 1440, 1536, 1632, 1728, 1824, 1920], VLH: 1.4, CLH: 1.45 };
function shareCardFontSpec(size, cSize) {
  return { verse: '500 ' + size + 'px Newsreader, Georgia, serif', comment: '400 ' + cSize + 'px Sora, system-ui, sans-serif' };
}
function shareCardLayout(measure, quote, comment) {
  const G = SHARECARD_GEOM, max = G.W - 2 * G.PAD;
  const hasC = !!(comment && String(comment).trim());
  const rtl = shareCardIsRtl(quote), cRtl = hasC && shareCardIsRtl(comment);
  const cSizeFor = (size) => Math.max(30, Math.round(size * 0.62));
  const fixed = G.MARK + G.GAP1 + G.GAP2 + G.REF + (hasC ? G.GAP3 : 0);
  const wrapAt = (size) => {
    const f = shareCardFontSpec(size, cSizeFor(size));
    return { f, lines: shareCardWrap(t => measure(t, f.verse), quote, max),
      cLines: hasC ? shareCardWrap(t => measure(t, f.comment), comment, max) : [] };
  };
  const need = (size, w) => fixed + w.lines.length * size * G.VLH + w.cLines.length * cSizeFor(size) * G.CLH;
  const sizes = [64, 60, 56, 52, 48, 44, 40, 36];
  const memo = {};
  const wrap = (s) => memo[s] || (memo[s] = wrapAt(s));
  for (const H of G.HEIGHTS) {
    const room = H - 2 * G.PAD - G.FOOT;
    let lo = 0, hi = sizes.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const w = wrap(sizes[mid]);
      if (need(sizes[mid], w) <= room) { best = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    if (best >= 0) {
      const size = sizes[best], w = wrap(size);
      return { W: G.W, H, size, cSize: cSizeFor(size), fonts: w.f, lines: w.lines, cLines: w.cLines, truncated: false, rtl, cRtl };
    }
  }
  // nothing fits at 1080 x 1920, 36px: cut
  const H = G.HEIGHTS[G.HEIGHTS.length - 1], size = 36, cSize = cSizeFor(size), w = memo[size] || wrapAt(size);
  const room = H - 2 * G.PAD - G.FOOT - fixed, vlh = size * G.VLH, clh = cSize * G.CLH;
  let cN = w.cLines.length, vN = w.lines.length;
  if (hasC) {
    const cMin = Math.min(cN, Math.max(2, Math.floor(room * 0.34 / clh)));
    if (vN * vlh + cN * clh > room) {
      vN = Math.min(vN, Math.floor((room - cMin * clh) / vlh));
      cN = Math.min(cN, Math.floor((room - vN * vlh) / clh));
    }
  } else vN = Math.floor(room / vlh);
  return { W: G.W, H, size, cSize, fonts: w.f,
    lines: shareCardClip(t => measure(t, w.f.verse), w.lines, vN, max),
    cLines: hasC ? shareCardClip(t => measure(t, w.f.comment), w.cLines, cN, max) : [], truncated: true, rtl, cRtl };
}

// Wait (briefly) for the card's fonts, so the canvas does not draw in the fallback serif.
let _fontsDone = false;
async function shareCardFonts() {
  if (_fontsDone || shareCardFontsIn()) { _fontsDone = true; return; }
  try {
    const f = document.fonts; if (!f || !f.load) return;
    const all = Promise.all(['500 64px Newsreader', '700 32px Sora', '400 32px Sora'].map(x => Promise.resolve(f.load(x)).catch(() => null)));
    await Promise.race([all, new Promise(r => setTimeout(r, 2500))]);
    if (shareCardFontsIn()) _fontsDone = true;
  } catch (e) {}
}

function shareCardFontsEager() {
  if (_fontsDone) return;
  shareCardFonts().then(() => { if (shareCardFontsIn()) _fontsDone = true; });
}
window.shareCardFontsEager = shareCardFontsEager;

// Are the card's fonts in? false if the drawing went ahead on the timeout, with the fallback fonts.
function shareCardFontsIn() {
  try { const f = document.fonts; if (!f || !f.check) return true; return ['500 64px Newsreader', '700 32px Sora', '400 32px Sora'].every(x => f.check(x)); }
  catch (e) { return true; }
}

// Draw the card for `verse` in style `st` (a CARD_STYLES entry). Returns { bytes (PNG), layout, fontsOk }. Throws if the
// canvas cannot produce one. `comment`: the member's thoughts, drawn under the reference ('' for none).
let _layoutCache = { key: '', layout: null };
// `opts` (optional): { stencil: a stencil id or entry (default 'stars'), color: the motif's colour (default the card's text colour) }.
async function shareCardRender(verse, st, probe, comment, opts) {
  await shareCardFonts();
  const fontsOk = shareCardFontsIn();
  const G = SHARECARD_GEOM;
  const quote = '“' + String(verse.text || '').trim() + '”';
  const ref = String(verse.ref || '').trim() + ' · ' + (verse.version || 'WEB');
  const cv = document.createElement('canvas');
  const cx = cv.getContext('2d');
  if (!cx) throw new Error('no 2d canvas');
  const lk = [quote, String(comment || '').trim(), fontsOk].join('\u0001');
  let L;
  if (_layoutCache.key === lk) {
    L = _layoutCache.layout;
  } else {
    L = shareCardLayout((t, f) => { cx.font = f; return cx.measureText(t).width; }, quote, String(comment || '').trim());
    _layoutCache = { key: lk, layout: L };
  }
  const W = L.W, H = L.H, PAD = G.PAD;
  cv.width = W; cv.height = H;
  const k = st.cv;
  const col = (pair) => shareCardColor(cx, pair[0], pair[1], probe);
  const fg = col(k.fg), mark = col(k.mark), refCol = col(k.ref);
  if (k.to) {
    // 155deg, as the CSS card: from the top-left-ish corner to the bottom-right-ish one
    const a = (155 - 90) * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a);
    const half = (Math.abs(W * dx) + Math.abs(H * dy)) / 2;
    const g = cx.createLinearGradient(W / 2 - dx * half, H / 2 - dy * half, W / 2 + dx * half, H / 2 + dy * half);
    g.addColorStop(0, col(k.from)); g.addColorStop(1, col(k.to));
    cx.fillStyle = g;
  } else cx.fillStyle = col(k.from);
  cx.fillRect(0, 0, W, H);
  if (k.grain) shareCardGrain(cx, W, H, k.grain[0], k.grain[1]);
  if (k.border) { cx.strokeStyle = col(k.border); cx.lineWidth = 4; cx.strokeRect(2, 2, W - 4, H - 4); }
  const sparkle = (x, y, size, color, alpha, lw) => {
    if (typeof Path2D !== 'function') return;
    cx.save(); cx.globalAlpha = alpha; cx.translate(x, y); cx.scale(size / 24, size / 24);
    cx.strokeStyle = color; cx.lineWidth = lw; cx.lineCap = 'round'; cx.lineJoin = 'round';
    for (const d of SHARECARD_SPARKLE) cx.stroke(new Path2D(d));
    cx.restore();
  };
  const stn = opts && opts.stencil ? (typeof opts.stencil === 'string' ? shareCardStencilById(opts.stencil) : opts.stencil) : SHARECARD_STENCILS[0];
  if (stn && typeof stn.draw === 'function') stn.draw(cx, W, H, (opts && opts.color) || mark, k.border ? 0.10 : 0.22, null, k);

  const vlh = L.size * G.VLH, clh = L.cSize * G.CLH;
  const block = G.MARK + G.GAP1 + L.lines.length * vlh + G.GAP2 + G.REF + (L.cLines.length ? G.GAP3 + L.cLines.length * clh : 0);
  let y = Math.max(PAD, Math.min((H - block) / 2, H - PAD - G.FOOT - block));
  sparkle(PAD, y, G.MARK, mark, 1, 1.8);
  y += G.MARK + G.GAP1;
  // right-to-left text (Hebrew…) is set from the right edge, and so is its reference
  const side = (r) => { cx.textAlign = r ? 'right' : 'left'; try { cx.direction = r ? 'rtl' : 'ltr'; } catch (e) {} return r ? W - PAD : PAD; };
  cx.fillStyle = fg; cx.textBaseline = 'top';
  cx.font = L.fonts.verse;
  let x = side(L.rtl);
  for (const ln of L.lines) { cx.fillText(ln, x, y + (vlh - L.size) / 2); y += vlh; }
  y += G.GAP2;
  cx.font = '700 44px Sora, system-ui, sans-serif'; cx.fillStyle = refCol;
  cx.globalAlpha = k.border ? 1 : 0.9; cx.fillText(ref, x, y); cx.globalAlpha = 1;
  side(false);
  y += G.REF;
  if (L.cLines.length) {
    // the thoughts: a short rule, then the UI font — the member's words, set apart from Scripture's
    cx.fillStyle = refCol; cx.globalAlpha = 0.45; cx.fillRect(PAD, y + G.GAP3 / 2 - 2, 96, 4); cx.globalAlpha = 1;
    y += G.GAP3;
    cx.font = L.fonts.comment; cx.fillStyle = fg; cx.globalAlpha = 0.88;
    const cxX = side(L.cRtl);
    for (const ln of L.cLines) { if (ln) cx.fillText(ln, cxX, y + (clh - L.cSize) / 2); y += clh; }
    cx.globalAlpha = 1; side(false);
  }
  cx.font = '700 34px Sora, system-ui, sans-serif'; cx.fillStyle = fg; cx.globalAlpha = 0.5; side(false); cx.textAlign = 'right';
  cx.fillText('TRINITYONE', W - 70, H - 70 - 34); cx.globalAlpha = 1; cx.textAlign = 'left';

  const blob = await new Promise((res) => { try { cv.toBlob(res, 'image/png'); } catch (e) { res(null); } });
  if (!blob) throw new Error('the canvas made no PNG');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), layout: L, fontsOk };
}
// The PNG bytes alone (the card with no thoughts).
async function shareCardPng(verse, st, probe, opts) { return (await shareCardRender(verse, st, probe, '', opts)).bytes; }

// THE SHARE BUTTON: the card as a PNG plus the verse words (verseShareText, app/app.jsx — words and reference,
// no link) and the member's own thoughts, if any (`verse.shareThoughts`, from VerseShareSheet's "Add thoughts"). If the picture cannot be made, the words alone go, still with no link, and the member is told.
// `opts.ready`: PNG bytes ShareCard drew when the card opened (or the style changed). With them, nothing is
// awaited before the share sheet is asked for — a browser only allows navigator.share close to the tap, and
// the font wait + toBlob could outlast that. Without them the card is drawn now (slower, still correct).
// `opts.render`: the { stencil, color } passed on to shareCardRender when the card has to be drawn now.
// `opts.stillOpen()`: false once the member has closed the card while it was being drawn — then nothing opens.
// The share's title (Android EXTRA_SUBJECT; an email's subject) is the reference, not a made-up label.
async function shareCardShare(verse, st, probe, ctx, opts) {
  const o = opts || {};
  // the member's thoughts ("Add thoughts" in VerseShareSheet) go under the verse, as the group/DM sends put them.
  // ONLY `shareThoughts`, a field nothing but VerseShareSheet's "Share as image" button sets — never `comment`,
  // which a RECEIVED chat verse carries with its SENDER's thoughts (evtToMsg keeps every field of the event):
  // reading that would send someone else's words, maybe a child's, out of the app under this member's name.
  const thoughts = String(verse.shareThoughts || '').trim();
  const text = verseShareText(verse) + (thoughts ? '\n\n' + thoughts : '');
  let bytes = o.ready || null;
  if (!bytes) {
    try { bytes = (await shareCardRender(verse, st, probe, thoughts, o.render)).bytes; }
    catch (e) { try { console.warn('shareCardPng: ' + ((e && e.message) || e)); } catch (e2) {} }
    if (o.stillOpen && !o.stillOpen()) return 'closed';
  }
  if (!bytes) {
    try { ctx.toast && ctx.toast('Couldn\'t make the picture \u2014 sharing the words'); } catch (e) {}
    return ctx.shareText(text, 'A verse for you');
  }
  const title = String(verse.ref || '').trim() || 'A verse';
  return window.shareOneFile({ bytes, filename: shareCardFilename(verse.ref), cacheDir: 'verse-card', mime: 'image/png', title, dialogTitle: 'Share this verse', slot: 'verse' }, ctx);
}

// RECENTLY SHARED (Today card): the last verse card this member really sent, kept as a small descriptor so Today can
// draw it again. Device-only (MyData.settings is not synced). OWN thoughts only (`shareThoughts`), never `comment`,
// for the reason given in shareCardShare above.
function shareCardRecordRecent(verse, pref, ctx) {
  try {
    const store = window.MyData && window.MyData.settings;
    if (!store || typeof store.set !== 'function' || !verse || !pref) return;
    store.set('recentShare', {
      v: 1, type: 'verse',
      ref: String(verse.ref || ''), text: String(verse.text || ''), version: String(verse.version || ''),
      thoughts: String(verse.shareThoughts || '').trim(),
      styleId: pref.styleId, custom: pref.custom || null, stencil: pref.stencil, ts: Date.now(),
    });
  } catch (e) {}
}
window.shareCardRecordRecent = shareCardRecordRecent;
// Draw a recorded share again. `probe`: an element inside the app root, so a church's own accent is the colour drawn.
async function shareCardRenderFromDescriptor(desc, probe) {
  if (!desc || desc.type !== 'verse') return null;
  const verse = { ref: desc.ref, text: desc.text, version: desc.version, shareThoughts: desc.thoughts || '' };
  const pref = { styleId: desc.styleId, custom: desc.custom || null, stencil: desc.stencil };
  const st = shareCardStyleOf(pref);
  const r = await shareCardRender(verse, st, probe || null, desc.thoughts || '', { stencil: desc.stencil });
  return { bytes: r.bytes, layout: r.layout };
}
window.shareCardRenderFromDescriptor = shareCardRenderFromDescriptor;

// `cv`: the same look for the canvas — [colour, fallback] pairs; a var(--x) is resolved on the card on screen.
const CARD_STYLES = [
  { id: 'clay', bg: 'linear-gradient(155deg, var(--clay), var(--clay-deep))', fg: '#fff', serif: true,
    cv: { from: ['var(--clay)', '#C25A38'], to: ['var(--clay-deep)', '#9C4327'], fg: ['#fff', '#fff'], mark: ['#fff', '#fff'], ref: ['#fff', '#fff'] } },
  { id: 'sage', bg: 'linear-gradient(155deg, #6BA17C, #3C6E57)', fg: '#fff', serif: true,
    cv: { from: ['#6BA17C', '#6BA17C'], to: ['#3C6E57', '#3C6E57'], fg: ['#fff', '#fff'], mark: ['var(--clay)', '#C25A38'], ref: ['#fff', '#fff'] } },
  { id: 'paper', bg: 'var(--surface)', fg: 'var(--ink)', serif: true, bordered: true,
    cv: { from: ['var(--surface)', '#FFFDF8'], fg: ['var(--ink)', '#221C16'], mark: ['var(--clay)', '#C25A38'], ref: ['var(--clay)', '#C25A38'], border: ['var(--line)', 'rgba(34,28,22,0.10)'] } },
  { id: 'night', bg: 'linear-gradient(155deg, #2a2218, #16120c)', fg: '#F3ECDC', serif: true,
    cv: { from: ['#2a2218', '#2a2218'], to: ['#16120c', '#16120c'], fg: ['#F3ECDC', '#F3ECDC'], mark: ['var(--clay)', '#C25A38'], ref: ['#F3ECDC', '#F3ECDC'] } },
  { id: 'cream', bg: 'linear-gradient(155deg, #F0E8DD, #E4D8C8)', fg: '#3D3228', serif: true,
    cv: { from: ['#F0E8DD', '#F0E8DD'], to: ['#E4D8C8', '#E4D8C8'], fg: ['#3D3228', '#3D3228'], mark: ['#9C6B4A', '#9C6B4A'], ref: ['#6B5D4F', '#6B5D4F'], grain: ['#8B7355', 0.04] } },
  { id: 'lavender', bg: 'linear-gradient(155deg, #C8B8D0, #A890B8)', fg: '#2E1F3A', serif: true,
    cv: { from: ['#C8B8D0', '#C8B8D0'], to: ['#A890B8', '#A890B8'], fg: ['#2E1F3A', '#2E1F3A'], mark: ['#8B6E5A', '#8B6E5A'], ref: ['#3D2E46', '#3D2E46'], grain: ['#5C4668', 0.04] } },
  { id: 'honey', bg: 'linear-gradient(155deg, #E8D0A0, #D4B478)', fg: '#3D2E18', serif: true,
    cv: { from: ['#E8D0A0', '#E8D0A0'], to: ['#D4B478', '#D4B478'], fg: ['#3D2E18', '#3D2E18'], mark: ['#6B5D3A', '#6B5D3A'], ref: ['#5C4E38', '#5C4E38'], grain: ['#7A6530', 0.04] } },
];
const shareCardNextGen = (g) => (g < 2 ? g + 1 : g);   // the font redraw counter: at most 2 per opening
// One chip of the pattern strip: a 52px square with the motif drawn small, its name under it. The whole button is the
// hit target (wider than 44px, and 52 + label tall).
function ShareStencilChip({ stencil, selected, onPick }) {
  const ref = React.useRef(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || !el.getContext) return;
    try {
      let col = '#7a6e60';
      try { col = getComputedStyle(el).color || col; } catch (e) {}
      const cx = el.getContext('2d'); if (!cx) return;
      cx.clearRect(0, 0, el.width, el.height);
      const k = el.width / 52;
      cx.save(); cx.scale(k, k);
      if (stencil.draw) stencil.draw(cx, 52, 52, col, 0.85, { x: 4, y: 4, size: 44 });
      else { cx.strokeStyle = col; cx.globalAlpha = 0.6; cx.lineWidth = 2.4; cx.lineCap = 'round'; cx.beginPath(); cx.arc(26, 26, 13, 0, Math.PI * 2); cx.moveTo(17, 35); cx.lineTo(35, 17); cx.stroke(); }
      cx.restore();
    } catch (e) {}
  }, [stencil]);
  return (
    <button aria-label={'Pattern: ' + stencil.label} aria-pressed={selected} onClick={onPick} style={{
      flexShrink: 0, width: 56, background: 'none', border: 0, padding: 0, cursor: 'pointer', scrollSnapAlign: 'start',
      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, fontFamily: 'var(--font-ui)' }}>
      <span style={{ width: 52, height: 52, borderRadius: 14, boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface)',
        border: selected ? '2.5px solid var(--clay)' : '1px solid var(--line)' }}>
        <canvas ref={ref} width={104} height={104} aria-hidden="true" style={{ width: 48, height: 48, color: 'var(--ink-2)' }} />
      </span>
      <span style={{ fontSize: 10.5, color: selected ? 'var(--ink)' : 'var(--ink-3)', fontWeight: selected ? 700 : 500 }}>{stencil.label}</span>
    </button>
  );
}
function shareCardStorage() { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } }
function ShareCard({ verse, open, onClose, ctx }) {
  const [pref, setPref] = React.useState(() => shareCardLoadPref(shareCardStorage()));   // { styleId, custom, stencil }; remembered
  const prefRef = React.useRef(pref);
  prefRef.current = pref;
  const pickTimer = React.useRef(null);
  const [busy, setBusy] = React.useState(false);
  const [png, setPng] = React.useState(null);   // { key, bytes, url, truncated } drawn ahead of the tap; or { key, failed }
  const cardRef = React.useRef(null);
  const busyRef = React.useRef(false);          // a ref, not `busy`: two taps before a redraw both see busy=false
  const [fontGen, setFontGen] = React.useState(0);   // bumped when the fonts arrive after a fallback-font drawing
  const openRef = React.useRef(open);
  openRef.current = open;
  const pngRef = React.useRef(null);
  pngRef.current = png;
  // A PICTURE DRAWN BEFORE THE FONTS ARRIVED (the 2.5s wait ran out — a slow first start) IS DRAWN AGAIN WHEN THEY
  // DO, so what is shared is not in the fallback serif. At most twice per opening (fontGen goes back to 0 each time
  // the card opens), so a font that keeps failing cannot loop. Two ways in: the fonts' 'loadingdone' event, and a
  // re-check right after a picture is saved — the fonts can finish between the drawing's own check and the save,
  // and then the only event fires while there is no picture yet to redraw.
  React.useEffect(() => {
    const f = typeof document !== 'undefined' && document.fonts;
    if (!open || !f || !f.addEventListener) return;
    const again = () => { const p = pngRef.current; if (p && p.fontsOk === false && shareCardFontsIn()) setFontGen(shareCardNextGen); };
    f.addEventListener('loadingdone', again);
    return () => { try { f.removeEventListener('loadingdone', again); } catch (e) {} };
  }, [open]);
  // the member's last choice is what the card opens with (not always clay + stars); nothing is written here, only on a tap
  React.useEffect(() => { if (open) setPref(shareCardLoadPref(shareCardStorage())); }, [open]);
  React.useEffect(() => () => { try { clearTimeout(pickTimer.current); } catch (e) {} }, []);
  const choose = (next) => { setPref(next); shareCardSavePref(shareCardStorage(), next); };
  // the colour input fires on every drag; the card is redrawn (and the choice saved) once it has been still for 150ms
  const [picked, setPicked] = React.useState('#C25A38');
  const pickColour = (hex) => {
    setPicked(hex);
    try { clearTimeout(pickTimer.current); } catch (e) {}
    pickTimer.current = setTimeout(() => choose({ ...prefRef.current, styleId: 'custom', custom: { from: hex.toLowerCase(), to: null } }), 150);
  };
  // the preview's blob URL is let go when the card closes, and when ShareCard itself goes away; closing also resets
  // the font-redraw counter, so the next opening gets its own two
  React.useEffect(() => {
    if (open) return;
    setFontGen(0);
    const p = pngRef.current;
    if (p) { try { p.url && URL.revokeObjectURL(p.url); } catch (e) {} setPng(null); }
  }, [open]);
  React.useEffect(() => () => { const p = pngRef.current; try { p && p.url && URL.revokeObjectURL(p.url); } catch (e) {} }, []);
  const styleKey = pref.styleId + (pref.styleId === 'custom' && pref.custom ? pref.custom.from + (pref.custom.to || '') : '');
  const pngKey = open && verse ? [styleKey, pref.stencil, verse.ref, verse.version, verse.text, verse.shareThoughts || '', fontGen].join('\u0001') : '';
  // DRAW THE PICTURE AS SOON AS THE CARD OPENS (and again when the style changes), so the tap shares at once.
  React.useEffect(() => {
    if (!pngKey) return;
    let live = true;
    Promise.resolve().then(() => shareCardRender(verse, shareCardStyleOf(prefRef.current), cardRef.current, verse.shareThoughts || '', { stencil: prefRef.current.stencil }))
      .then((r) => {
        if (!live) return;
        let url = null;
        try { url = URL.createObjectURL(new Blob([r.bytes], { type: 'image/png' })); } catch (e) {}
        setPng((prev) => { try { prev && prev.url && URL.revokeObjectURL(prev.url); } catch (e) {} return { key: pngKey, bytes: r.bytes, url, truncated: r.layout.truncated, fontsOk: r.fontsOk }; });
        if (r.fontsOk === false && shareCardFontsIn()) setFontGen(shareCardNextGen);
      }, (e) => { try { console.warn('shareCardRender: ' + ((e && e.message) || e)); } catch (e2) {} if (live) setPng({ key: pngKey, failed: true }); });
    return () => { live = false; };
  }, [pngKey]);
  if (!verse) return null;
  const s = shareCardStyleOf(pref);
  const ready = !!(png && png.key === pngKey);
  const share = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      const result = await shareCardShare(verse, s, cardRef.current, ctx, { ready: ready && png.bytes ? png.bytes : null, stillOpen: () => openRef.current, render: { stencil: pref.stencil } });
      if (result === 'shared') shareCardRecordRecent(verse, pref, ctx);
    }
    finally { busyRef.current = false; setBusy(false); }
  };
  return (
    <Overlay open={open} onClose={onClose}>
      <div style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)', display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 16px' }}>
          <IconBtn name="chevL" onClick={onClose} />
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>Share verse</span>
          {/* Both share buttons send the card as a picture plus the verse words, and no link (shareCardShare). */}
          <IconBtn name="share" title="Share this verse" onClick={share} />
        </div>
        {/* THE PREVIEW IS THE PICTURE THAT WILL BE SHARED (2026-11-16): the PNG, scaled to fit whatever room the phone
            has (object-fit contain), so a 320px phone and a 9:16 card both show the whole card. The hidden <div> is
            where the card's colours are read (shareCardColor), inside the app's church-coloured root. */}
        <div ref={cardRef} aria-hidden="true" style={{ display: 'none' }} />
        <div style={{ flex: 1, minHeight: 0, position: 'relative', margin: '8px 26px' }}>
          {ready && png.url ? (
            <img src={png.url} alt={'Card: ' + (verse.ref || '')} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%',
              objectFit: 'contain', filter: 'drop-shadow(0 6px 18px rgba(0,0,0,.18))' }} />
          ) : (
            <div aria-label={'Card for ' + (verse.ref || '')} style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'var(--ink-3)', fontSize: 14, fontFamily: 'var(--font-ui)', textAlign: 'center', padding: 20 }}>
              {ready && png.failed ? 'Couldn\u2019t draw the card \u2014 Share sends the words' : 'Drawing the card\u2026'}</div>
          )}
        </div>
        {ready && png.truncated ? (
          <div style={{ padding: '0 26px', fontSize: 12.5, color: 'var(--ink-3)', textAlign: 'center' }}>{'The card shows the start \u2014 all the words go with it.'}</div>
        ) : null}
        <div style={{ padding: '4px 26px 8px' }}>
          <div style={{ display: 'flex', gap: 12, overflowX: 'auto', scrollSnapType: 'x mandatory', padding: '2px 2px 10px', marginBottom: 6, WebkitOverflowScrolling: 'touch' }}>
            {CARD_STYLES.map((c, i) => (
              <button key={c.id} aria-label={'Card style ' + (i + 1)} onClick={() => choose({ ...pref, styleId: c.id, custom: null })} style={{
                width: 46, height: 46, borderRadius: 14, background: c.bg, cursor: 'pointer',
                border: pref.styleId === c.id ? '2.5px solid var(--clay)' : '1px solid var(--line)', flexShrink: 0,
              }} />
            ))}
            {/* any colour of the member's own: the native picker under a swatch (the words turn white or dark by themselves) */}
            <label style={{ position: 'relative', width: 46, height: 46, borderRadius: 14, flexShrink: 0, cursor: 'pointer', boxSizing: 'border-box', overflow: 'hidden',
              background: pref.styleId === 'custom' && pref.custom ? 'linear-gradient(155deg, ' + pref.custom.from + ', ' + shareCardCustomStyle(pref.custom.from, pref.custom.to).custom.to + ')'
                : 'conic-gradient(#e0533d, #e8b93c, #5fae62, #3fa7c9, #6c5fd0, #d35fa3, #e0533d)',
              border: pref.styleId === 'custom' ? '2.5px solid var(--clay)' : '1px solid var(--line)' }}>
              <input type="color" aria-label="Pick your own card colour" value={pref.styleId === 'custom' && pref.custom ? pref.custom.from : picked}
                onChange={(e) => pickColour(e.target.value)}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', border: 0, padding: 0 }} />
            </label>
          </div>
          <div role="group" aria-label="Card pattern" style={{ display: 'flex', gap: 10, overflowX: 'auto', scrollSnapType: 'x mandatory', padding: '2px 2px 10px', marginBottom: 6, WebkitOverflowScrolling: 'touch' }}>
            {SHARECARD_STENCILS.map((t) => (
              <ShareStencilChip key={t.id} stencil={t} selected={pref.stencil === t.id} onPick={() => choose({ ...pref, stencil: t.id })} />
            ))}
          </div>
          <button onClick={share} disabled={busy} style={{
            width: '100%', padding: 15, borderRadius: 16, border: 'none', background: 'var(--clay)', color: 'var(--on-clay)',
            fontWeight: 700, fontSize: 15.5, cursor: 'pointer', fontFamily: 'var(--font-ui)', marginBottom: 14,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          }}><Icon name="share" size={18} color="#fff" /> {busy ? 'Preparing\u2026' : 'Share this verse'}</button>
        </div>
      </div>
    </Overlay>
  );
}
