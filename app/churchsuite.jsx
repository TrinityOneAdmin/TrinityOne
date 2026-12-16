// ChurchSuite import CLIENT (Phase-2 slice 1). Classic script; exposes window.ChurchSuiteImport.
// PURE library: the HTTP adapter and the image transcoder are ARGUMENTS. No network, DOM, canvas or
// storage here. Slice 2 supplies the real native-HTTP bridge (a webview fetch would hit CORS and expose
// the secret) and the canvas transcoder. The client secret is only ever used to build one Basic header
// in memory; it is never logged, stored or returned.
//
// http adapter contract (slice 2 implements it natively):
//   http.get(url, { headers })        -> Promise<{ status, headers, body }>
//   http.post(url, { headers, body }) -> Promise<{ status, headers, body }>
// `body` is the parsed JSON (or null), `headers` a plain object (any case; read case-insensitively).
//
// Field names are from the ChurchSuite OpenAPI (addressbook Contact, children Child): id, first_name,
// last_name, formal_name, image{thumbnail,small,medium,large,uploaded_at}|null; lists return
// { data:[...], pagination:{ next_page:int|null } }; 429 carries a Retry-After header (seconds).
(function () {
  var TOKEN_URL = 'https://login.churchsuite.com/oauth2/token';
  var API = 'https://api.churchsuite.com/v2';
  var MAX_RETRIES = 5;
  var MAX_PAGES = 1000; // runaway guard against a server that never returns next_page:null

  function hdr(h, name) {
    if (!h) return undefined;
    var l = name.toLowerCase();
    for (var k in h) if (Object.prototype.hasOwnProperty.call(h, k) && k.toLowerCase() === l) return h[k];
    return undefined;
  }

  // UTF-8-safe base64 with no dependence on btoa/Buffer (neither is guaranteed in the webview/vm).
  function b64(str) {
    var bytes = [], i, c;
    var s = unescape(encodeURIComponent(String(str)));
    for (i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
    var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', out = '';
    for (i = 0; i < bytes.length; i += 3) {
      c = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += A[(c >> 18) & 63] + A[(c >> 12) & 63] +
        (i + 1 < bytes.length ? A[(c >> 6) & 63] : '=') + (i + 2 < bytes.length ? A[c & 63] : '=');
    }
    return out;
  }

  async function getToken(creds, http) {
    var id = creds && creds.clientId, secret = creds && creds.clientSecret;
    if (!id || !secret) throw new Error('ChurchSuite client id and secret are both required');
    var res = await http.post(TOKEN_URL, {
      headers: {
        Authorization: 'Basic ' + b64(id + ':' + secret),
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    if (!res || res.status < 200 || res.status >= 300) {
      // Deliberately generic: never echo the request (it carries the secret) back into a message.
      throw new Error('ChurchSuite sign-in failed (HTTP ' + (res && res.status) + ')');
    }
    var b = res.body || {};
    if (!b.access_token) throw new Error('ChurchSuite sign-in returned no access token');
    return { token: b.access_token, expiresIn: Number(b.expires_in) || 0 };
  }

  function defaultWait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function getJson(url, token, http, wait) {
    for (var attempt = 0; ; attempt++) {
      var res = await http.get(url, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } });
      if (res && res.status === 429) {
        if (attempt >= MAX_RETRIES) throw new Error('ChurchSuite rate limit: gave up after ' + MAX_RETRIES + ' retries');
        var ra = Number(hdr(res.headers, 'Retry-After'));
        var secs = isFinite(ra) && ra >= 0 ? ra : Math.pow(2, attempt); // no header: backoff 1,2,4,8,16
        await wait(secs * 1000);
        continue;
      }
      if (!res || res.status < 200 || res.status >= 300) throw new Error('ChurchSuite request failed (HTTP ' + (res && res.status) + ')');
      return res.body || {};
    }
  }

  async function pageAll(path, phase, token, http, opts) {
    var out = [], page = 1;
    for (var n = 0; page && n < MAX_PAGES; n++) {
      var b = await getJson(API + path + '?per_page=250&page=' + page, token, http, opts.wait);
      var data = Array.isArray(b.data) ? b.data : [];
      for (var i = 0; i < data.length; i++) out.push(data[i]);
      if (opts.onProgress) opts.onProgress({ phase: phase, page: page, count: out.length });
      page = b.pagination && b.pagination.next_page ? b.pagination.next_page : null;
    }
    return out;
  }

  async function fetchPeople(token, http, options) {
    var o = options || {};
    var opts = { onProgress: o.onProgress, wait: o.wait || defaultWait };
    var contacts = await pageAll('/addressbook/contacts', 'contacts', token, http, opts);
    var children = await pageAll('/children/children', 'children', token, http, opts);
    return { contacts: contacts, children: children };
  }

  function nameOf(r) {
    var n = ((r.first_name || '') + ' ' + (r.last_name || '')).replace(/\s+/g, ' ').trim();
    return n || String(r.formal_name || r.name || '').trim();
  }
  function imageUrl(r) {
    var im = r && r.image;
    return im ? (im.medium || im.small || im.large || '') : '';
  }

  async function toImportRows(people, options) {
    var transcode = options && options.transcode;
    var contacts = (people && people.contacts) || [], children = (people && people.children) || [];
    var rows = [], seen = {};
    // Children first: if the same person id appears in both modules the CHILD record wins (safer).
    // Contact and child ids come from separate modules and can collide for DIFFERENT people, so a
    // person counts as "in both" only when id AND name match; an id clash alone keeps both rows.
    var childKeys = {};
    children.forEach(function (c) { if (c && c.id != null) childKeys[String(c.id) + '|' + nameOf(c).toLowerCase()] = true; });

    async function row(r, isChild) {
      var name = nameOf(r);
      if (!name) return null;
      var photo = '';
      var url = imageUrl(r);
      // Photos are produced for everyone here, children included. WHETHER a child's photo may be
      // published (kidPhotosAllowed) and the publish ordering are enforced at MINT in slice 2.
      // Never attach the raw remote URL: the app rejects those; only the transcoded data: URI.
      if (transcode && url) {
        try { photo = (await transcode(url)) || ''; } catch (e) { photo = ''; }
        if (photo && photo.indexOf('data:') !== 0) photo = '';
      }
      return {
        name: name, isChild: isChild, about: '', photo: photo,
        safeguardChecked: false, // ChurchSuite exposes no DBS status via the API
        source: 'churchsuite',
        externalId: 'cs:' + (isChild ? 'child' : 'contact') + ':' + String(r.id),
      };
    }

    for (var i = 0; i < children.length; i++) {
      var c = await row(children[i] || {}, true);
      if (c && !seen[c.externalId]) { seen[c.externalId] = 1; rows.push(c); }
    }
    for (var j = 0; j < contacts.length; j++) {
      var k = contacts[j] || {};
      if (k.id != null && childKeys[String(k.id) + '|' + nameOf(k).toLowerCase()]) continue; // also in children module: keep child only
      var a = await row(k, false);
      if (a && !seen[a.externalId]) { seen[a.externalId] = 1; rows.push(a); }
    }
    return rows;
  }

  window.ChurchSuiteImport = { getToken: getToken, fetchPeople: fetchPeople, toImportRows: toImportRows };
})();
