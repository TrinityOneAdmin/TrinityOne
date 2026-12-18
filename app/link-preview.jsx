// LINK PREVIEW CARDS shown below URLs in chat messages and DMs.
// ONE GLOBAL NAME: `TrinityLinkPreview` (classic scripts share a global scope).
// Loaded by index.html AFTER linkify.jsx (uses TrinityLinkify.split).
//
// Users (CLAUDE.md rule 2): [screens-chat.jsx] Bubble (group chat; hidden per-room via hidePreview) and
// DMThread (hidden for a minor). Nothing else renders it: not the verse card, not ChatCardThoughts, not
// screens-today.jsx.
// Deliberately NOT shown: steward console (own copies), a minor's DMs, childsafe rooms unless group.linkPreviews === true.
//
// The phone fetches og:image directly on tap (tap-to-reveal). The gateway fetches title/description
// (og:title, og:description) via /link-preview?url=<encoded> with SSRF protection.
var TrinityLinkPreview = (function () {

  var cache = {};
  var listeners = {};

  function fetchPreview(url, origin) {
    if (cache[url]) return cache[url];
    cache[url] = { status: 'loading' };
    if (!origin && typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform && Capacitor.isNativePlatform()) {
      var FS = window.Fellowship, rl = FS && FS.relays;
      if (rl && rl.length) origin = String(rl[0]).replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/relay\/?$/, '').replace(/\/+$/, '');
    }
    var endpoint = (origin || '') + '/link-preview?url=' + encodeURIComponent(url);
    fetch(endpoint).then(function (r) { return r.json(); }).then(function (data) {
      if (data.error) { cache[url] = { status: 'error' }; } else { cache[url] = { status: 'ready', title: data.title || '', description: data.description || '', image: data.image || '', siteName: data.siteName || '', url: data.url || url }; }
      notify(url);
    }).catch(function () { cache[url] = { status: 'error' }; notify(url); });
    return cache[url];
  }

  function notify(url) { var cbs = listeners[url]; if (cbs) for (var i = 0; i < cbs.length; i++) try { cbs[i](); } catch (e) {} }
  function subscribe(url, cb) { if (!listeners[url]) listeners[url] = []; listeners[url].push(cb); return function () { var a = listeners[url]; if (a) { var i = a.indexOf(cb); if (i !== -1) a.splice(i, 1); } }; }

  function PreviewCard({ url, origin, hidden }) {
    var ref = React.useRef(null);
    var _s = React.useState(0), tick = _s[1];
    var _img = React.useState(false), showImg = _img[0], setShowImg = _img[1];
    React.useEffect(function () { fetchPreview(url, origin); return subscribe(url, function () { tick(function (n) { return n + 1; }); }); }, [url, origin]);

    var data = cache[url];
    if (!data || data.status === 'loading' || data.status === 'error' || hidden) return null;
    if (!data.title && !data.description) return null;

    return (
      <div ref={ref} style={{ marginTop: 6, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--line)', background: 'var(--surface-2)', maxWidth: 340, cursor: 'pointer' }}
        onClick={function () { TrinityLinkify.open(data.url || url); }}>
        {data.image ? (
          showImg
            ? <img src={data.image} alt="" style={{ width: '100%', maxHeight: 180, objectFit: 'cover', display: 'block' }} onError={function (e) { e.target.style.display = 'none'; }} />
            : <div onClick={function (e) { e.stopPropagation(); setShowImg(true); }} style={{ padding: '12px 14px', background: 'var(--surface-3)', display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><rect x="1" y="3" width="14" height="10" rx="2" stroke="var(--ink-3)" strokeWidth="1.5" fill="none"/><circle cx="5.5" cy="6.5" r="1.5" fill="var(--ink-3)"/><path d="M1 11l3.5-3 2.5 2 3-3.5L14 11" stroke="var(--ink-3)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none"/></svg>
                <span style={{ fontFamily: 'var(--font-ui)', fontSize: 12, color: 'var(--ink-3)' }}>Tap to show image</span>
              </div>
        ) : null}
        <div style={{ padding: '10px 14px' }}>
          {data.siteName ? <div style={{ fontFamily: 'var(--font-ui)', fontSize: 11, color: 'var(--ink-3)', marginBottom: 2, textTransform: 'uppercase', letterSpacing: '0.03em' }}>{data.siteName}</div> : null}
          {data.title ? <div style={{ fontFamily: 'var(--font-ui)', fontSize: 14, fontWeight: 600, color: 'var(--ink)', lineHeight: 1.3, marginBottom: data.description ? 4 : 0, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{data.title}</div> : null}
          {data.description ? <div style={{ fontFamily: 'var(--font-ui)', fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{data.description}</div> : null}
        </div>
      </div>
    );
  }

  function Previews({ text, origin, hidden }) {
    if (typeof text !== 'string' || !text) return null;
    var segs = TrinityLinkify.split(text);
    var urls = [];
    for (var i = 0; i < segs.length && urls.length < 3; i++) {
      if (segs[i].t === 'url' && segs[i].href) urls.push(segs[i].href);
    }
    if (!urls.length) return null;
    return (
      <>{urls.map(function (u) { return <PreviewCard key={u} url={u} origin={origin} hidden={hidden} />; })}</>
    );
  }

  return { PreviewCard: PreviewCard, Previews: Previews, cache: cache, fetch: fetchPreview };
})();
