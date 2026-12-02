// MAKE URLS IN CHAT MESSAGES CLICKABLE. One shared place for "find the links in this text".
//
// ONE GLOBAL NAME: `TrinityLinkify` (classic scripts share a global scope; a colliding top-level name blanks the
// app). Loaded by index.html BEFORE reply-kit.jsx and screens-chat.jsx.
// NO REGEX LOOKBEHIND on purpose: older iOS WebViews throw a SyntaxError at parse time for it, which would blank
// the whole app. The "not after @ / . / -" rule is a captured prefix character instead.
//
// split(text)  -> [{t:'text'|'url', v, href?}]   pure; joining every `v` gives back `text` exactly.
// render(text) -> React nodes (strings and <a>); a non-string comes back unchanged.
// open(url)    -> opens it (Capacitor Browser if the app ever ships it, else window.open).
//
// SAFETY: only http/https survive `new URL()`; a link carrying a user:password@ is shown as plain text (so
// "https://good.com@evil.com" is never drawn as a link to good.com); no raw-HTML injection anywhere — React
// escapes the text and the attribute. At most 20 links per message; a text over 5000 chars is not scanned.
//
// Users (CLAUDE.md rule 2): [screens-chat.jsx] Bubble plain text · Bubble flagged-notice text ·
// verse-card comment (NOT the scripture) · ChatCardThoughts · commentary note card's `note` (NOT its quoted text) ·
// DMThread plain-text bubble · [screens-today.jsx] Care conversation bubble.
// Deliberately NOT linkified: devotional title/excerpt, poll question/options, scripture text, card previews,
// the steward console (it has its own copies of the chat components).
var TrinityLinkify = (function () {
  var MAX_URLS = 20, MAX_LEN = 5000;
  var TLD = 'com|org|net|edu|gov|io|co|uk|church|info|app|me|tv|ly|be|us|au|ca|nz|ie';
  // group 1 = the one character before the link (or start of text), which must not be a word char, @ . / -
  // group 2 = the link. Branch 1: scheme or www. Branch 2: bare domain on the TLD allowlist, then an optional path.
  var RE_SRC = '(^|[^\\w@./-])(' +
    '(?:https?:\\/\\/|www\\.)[^\\s<>]+' +
    '|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:' + TLD + ')(?![a-z0-9@-])(?::\\d+)?(?:[\\/?#][^\\s<>]*)?' +
    ')';

  function trim(u) {
    for (;;) {
      var c = u.charAt(u.length - 1);
      if (!c) return u;
      if (c === ')') {
        var o = (u.match(/\(/g) || []).length, cl = (u.match(/\)/g) || []).length;
        if (cl > o) { u = u.slice(0, -1); continue; }
        return u;
      }
      if ('.,;:!?\'"]}'.indexOf(c) !== -1) { u = u.slice(0, -1); continue; }
      return u;
    }
  }
  function hrefOf(v) {
    try {
      var h = /^https?:\/\//i.test(v) ? v : 'https://' + v;
      var u = new URL(h);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (u.username || u.password) return null;
      if (!u.hostname) return null;
      return u.href;
    } catch (e) { return null; }
  }

  function split(text) {
    if (typeof text !== 'string' || !text) return [];
    if (text.length > MAX_LEN) return [{ t: 'text', v: text }];
    var out = [], pos = 0, n = 0, m, re = new RegExp(RE_SRC, 'gi');
    function pushText(s) {
      if (!s) return;
      var last = out[out.length - 1];
      if (last && last.t === 'text') last.v += s; else out.push({ t: 'text', v: s });
    }
    while (n < MAX_URLS && (m = re.exec(text)) !== null) {
      var start = m.index + m[1].length;
      var raw = m[2], v = trim(raw);
      var href = v ? hrefOf(v) : null;
      var end = start + v.length;
      if (!href) { re.lastIndex = start + raw.length; continue; }
      pushText(text.slice(pos, start));
      out.push({ t: 'url', v: v, href: href });
      n++; pos = end; re.lastIndex = end;
    }
    pushText(text.slice(pos));
    return out;
  }

  function open(url) {
    try {
      var B = typeof Capacitor !== 'undefined' && Capacitor && Capacitor.Plugins && Capacitor.Plugins.Browser;
      if (B && typeof B.open === 'function') { B.open({ url: url }); return; }
    } catch (e) { /* fall through to the web path */ }
    try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (e) { /* nothing more to do */ }
  }

  function render(text) {
    if (typeof text !== 'string') return text;
    var segs = split(text);
    return segs.map(function (s, i) {
      if (s.t !== 'url') return s.v;
      return (
        <a key={i} href={s.href} target="_blank" rel="noopener noreferrer nofollow"
          onClick={function (e) { if (e && e.stopPropagation) e.stopPropagation(); if (e && e.preventDefault) e.preventDefault(); open(s.href); }}
          style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: 2, textDecorationThickness: '1.5px', fontWeight: 600, wordBreak: 'break-all', overflowWrap: 'anywhere' }}>
          {s.v}
        </a>
      );
    });
  }

  return { split: split, render: render, open: open };
})();
