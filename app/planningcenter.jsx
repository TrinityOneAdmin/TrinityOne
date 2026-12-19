// Planning Center import CLIENT (people-only). Classic script; exposes window.PlanningCenterImport.
// PURE library: the HTTP adapter is an ARGUMENT (same contract as app/churchsuite.jsx). No network, DOM or
// storage here. The credential is only ever used to build one Basic header in memory; it is never logged,
// stored or returned beyond the Basic value the modal holds for the session.
//
// http adapter contract:
//   http.get(url, { headers })  -> Promise<{ status, headers, body }>
// `body` is the parsed JSON (or null), `headers` a plain object (any case; read case-insensitively).
//
// AUTH: Planning Center uses a Personal Access Token as HTTP Basic (Application ID : Secret). There is no
// token exchange, so getToken only BUILDS the Basic value and verifies it with one cheap request.
// Field names are from Planning Center's own OpenAPI: People are JSON:API items { id:string, attributes:
// { first_name, given_name, last_name, name, birthdate, child, grade, passed_background_check, avatar } }.
// Lists carry meta.total_count; rate limiting is HTTP 429 + Retry-After (seconds).
// Groups and events are deliberately NOT implemented (people-only slice).
(function () {
  var API = 'https://api.planningcenteronline.com/people/v2/people';
  var API_VERSION = '2026-10-05'; // pinned: X-PCO-API-Version
  var PER_PAGE = 100;
  var MAX_RETRIES = 5;
  var MAX_PAGES = 1000; // runaway guard against a server that never ends the list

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

  function headers(basic) {
    return { Authorization: 'Basic ' + basic, Accept: 'application/json', 'X-PCO-API-Version': API_VERSION };
  }

  async function getToken(creds, http) {
    var id = creds && creds.clientId, secret = creds && creds.clientSecret;
    if (!id || !secret) throw new Error('Planning Center Application ID and secret are both required');
    var basic = b64(id + ':' + secret);
    var res = await http.get(API + '?per_page=1', { headers: headers(basic) });
    if (!res || res.status !== 200) {
      // Deliberately generic: never echo the request (it carries the secret) back into a message.
      throw new Error('Planning Center sign-in failed (HTTP ' + (res && res.status) + ')');
    }
    return { token: basic, expiresIn: 0 }; // a Personal Access Token does not expire; token IS the Basic value
  }

  function defaultWait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function getJson(url, token, http, wait) {
    for (var attempt = 0; ; attempt++) {
      var res = await http.get(url, { headers: headers(token) });
      if (res && res.status === 429) {
        if (attempt >= MAX_RETRIES) throw new Error('Planning Center rate limit: gave up after ' + MAX_RETRIES + ' retries');
        var ra = Number(hdr(res.headers, 'Retry-After'));
        var secs = isFinite(ra) && ra >= 0 ? ra : Math.pow(2, attempt); // no header: backoff 1,2,4,8,16
        await wait(secs * 1000);
        continue;
      }
      if (!res || res.status < 200 || res.status >= 300) { var e = new Error('Planning Center request failed (HTTP ' + (res && res.status) + ')'); e.status = res && res.status; throw e; }
      return res.body || {};
    }
  }

  // Paginates by OFFSET only. The absolute links.next is deliberately never followed (host safety).
  async function fetchPeople(token, http, options) {
    var o = options || {};
    var wait = o.wait || defaultWait;
    var out = [], offset = 0;
    for (var n = 0; n < MAX_PAGES; n++) {
      var b = await getJson(API + '?per_page=' + PER_PAGE + '&offset=' + offset, token, http, wait);
      var data = Array.isArray(b.data) ? b.data : [];
      for (var i = 0; i < data.length; i++) out.push(data[i]);
      if (o.onProgress) o.onProgress({ phase: 'people', page: n + 1, count: out.length });
      offset += PER_PAGE;
      var total = b.meta && Number(b.meta.total_count);
      if (data.length < PER_PAGE || (isFinite(total) && total > 0 && offset >= total)) break;
    }
    return { people: out };
  }

  function nameOf(a) {
    var n = (String(a.given_name || a.first_name || '') + ' ' + String(a.last_name || '')).replace(/\s+/g, ' ').trim();
    return n || String(a.name || '').trim();
  }

  // SAFEGUARDING, FAIL-SAFE. A person is a child if ANY signal says so: child === true, OR a school grade
  // is set, OR a birthdate puts them under 18. NEVER trust child === false (or null) on its own: Planning
  // Center's flag is hand-maintained and often unset. An unparseable birthdate is ignored (the other tiers
  // still apply); it never clears anyone.
  function isChildOf(a, ref) {
    if (a.child === true) return true;
    if (a.grade != null) return true;
    if (a.birthdate) {
      var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(a.birthdate));
      if (m) {
        var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
        var age = ref.getUTCFullYear() - y;
        if (ref.getUTCMonth() + 1 < mo || (ref.getUTCMonth() + 1 === mo && ref.getUTCDate() < d)) age--;
        if (age < 18) return true;
      }
    }
    return false;
  }

  // The modal calls toImportRows(await fetchPeople(...)) with ONE argument, so `now` is undefined in
  // production. It MUST default here, inside this function, or age is NaN and the birthdate tier is dead.
  async function toImportRows(data, options) {
    var now = options && options.now;
    var ref = (now != null) ? new Date(now) : new Date();
    var people = (data && data.people) || [];
    var rows = [], seen = {};
    for (var i = 0; i < people.length; i++) {
      var p = people[i] || {}, a = p.attributes || {};
      var name = nameOf(a);
      if (!name || p.id == null) continue;
      var externalId = 'pco:person:' + String(p.id);
      if (seen[externalId]) continue;
      seen[externalId] = 1;
      rows.push({
        name: name,
        isChild: isChildOf(a, ref),
        about: '',
        // Photos are a later slice: the avatar read-URL host is unverified and not on the bridge allow-list.
        photo: '',
        // DELIBERATELY IGNORES a.passed_background_check. It is a US-centric check, not a UK DBS, and
        // owner policy is no auto-clearance: a steward confirms safeguarding by hand.
        safeguardChecked: false,
        source: 'planningcenter',
        externalId: externalId,
      });
    }
    return rows;
  }

  window.PlanningCenterImport = { getToken: getToken, fetchPeople: fetchPeople, toImportRows: toImportRows };
})();
