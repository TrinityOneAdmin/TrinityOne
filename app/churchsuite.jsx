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
      // ChurchSuite REQUIRES a space-delimited `scope` on the token request (%20 = space).
      // Read scopes: Address Book + Children (people) and Small Groups + Calendar
      // (groups/events previews). Access is still capped by the API user permissions.
      body: 'grant_type=client_credentials&scope=addressbook.read%20children.read%20smallgroups.read%20calendar.read',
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
      if (!res || res.status < 200 || res.status >= 300) { var e = new Error('ChurchSuite request failed (HTTP ' + (res && res.status) + ')'); e.status = res && res.status; throw e; }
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

  // SAFEGUARDING, FAIL-SAFE. An Address-Book contact is an adult UNLESS a date of birth puts them under 18 (a child held only in
  // the Address Book used to import as an adult). This only ever ADDS a child flag: absent or unparseable DOB changes nothing
  // here, and the per-row steward review in the import modal remains the human gate. The field name is UNVERIFIED (ChurchSuite's
  // API docs were not retrievable), so several likely names are tried.
  function dobIsMinor(r, ref) {
    var raw = r && (r.date_of_birth || r.dob || r.birth_date || r.birthdate || r.birthday);
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw || ''));
    if (!m) return false;
    var age = ref.getUTCFullYear() - Number(m[1]);
    var mo = Number(m[2]), d = Number(m[3]);
    if (ref.getUTCMonth() + 1 < mo || (ref.getUTCMonth() + 1 === mo && ref.getUTCDate() < d)) age--;
    return age < 18;
  }

  async function toImportRows(people, options) {
    var transcode = options && options.transcode;
    // `now` MUST default INSIDE this function: the modal calls toImportRows(people) with one argument.
    var nowOpt = options && options.now;
    var ref = (nowOpt != null) ? new Date(nowOpt) : new Date();
    var contacts = (people && people.contacts) || [], children = (people && people.children) || [];
    var rows = [], seen = {};
    // Children first: if the same person id appears in both modules the CHILD record wins (safer).
    // Contact and child ids come from separate modules and can collide for DIFFERENT people, so a
    // person counts as "in both" only when id AND name match; an id clash alone keeps both rows.
    var childKeys = {};
    children.forEach(function (c) { if (c && c.id != null) childKeys[String(c.id) + '|' + nameOf(c).toLowerCase()] = true; });

    async function row(r, isChild, idKind) {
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
        externalId: 'cs:' + (idKind || (isChild ? 'child' : 'contact')) + ':' + String(r.id),
      };
    }

    for (var i = 0; i < children.length; i++) {
      var c = await row(children[i] || {}, true, 'child');
      if (c && !seen[c.externalId]) { seen[c.externalId] = 1; rows.push(c); }
    }
    for (var j = 0; j < contacts.length; j++) {
      var k = contacts[j] || {};
      if (k.id != null && childKeys[String(k.id) + '|' + nameOf(k).toLowerCase()]) continue; // also in children module: keep child only
      var a = await row(k, dobIsMinor(k, ref), 'contact');
      if (a && !seen[a.externalId]) { seen[a.externalId] = 1; rows.push(a); }
    }
    return rows;
  }

  // ---- Phase-3 slice 1: groups & events, PURE mapping (no publishing) --------------------------------
  // Field names are from the ChurchSuite OpenAPI: GET /smallgroups/groups -> Group1 {id,name,day,time,
  // location{name,type,address,url},starts_at,ends_at,frequency}; /smallgroups/members -> Member2
  // {id,group_id,person{type:'addressbook_contact'|'children_child',id},status:'active'|'pending',role_ids[]};
  // /smallgroups/roles -> Role2 {id,name,my_edit,...}; /calendar/events -> Event {id,name,description,starts_at,
  // ends_at,status:'confirmed'|'cancelled'|'pending',location{name,...}|null}; /calendar/signups -> Signup.
  // NOTE: the API has NO "leader" flag on a role (Role2 has none). Leader is therefore a HEURISTIC: a role
  // whose name contains "lead" (case-insensitive) or that carries my_edit:true ("can edit the group and its
  // member list"). The steward must confirm leaders at the runtime step before anyone is granted anything.
  // SAFEGUARDING: this slice only MAPS and FLAGS. containsChildren is surfaced so the runtime UI can ASK the
  // steward; it never creates a room. A church may deliberately have no group rooms for its children, and
  // recreating them silently is wrong, so room creation is gated at the runtime step (not built here).

  async function fetchGroups(token, http, options) {
    var o = options || {};
    var opts = { onProgress: o.onProgress, wait: o.wait || defaultWait };
    var groups = await pageAll('/smallgroups/groups', 'groups', token, http, opts);
    var members = await pageAll('/smallgroups/members', 'group-members', token, http, opts);
    var roles = await pageAll('/smallgroups/roles', 'group-roles', token, http, opts);
    return { groups: groups, members: members, roles: roles };
  }

  async function fetchEvents(token, http, options) {
    var o = options || {};
    var opts = { onProgress: o.onProgress, wait: o.wait || defaultWait };
    var events = await pageAll('/calendar/events', 'events', token, http, opts);
    var signups = await pageAll('/calendar/signups', 'signups', token, http, opts);
    return { events: events, signups: signups };
  }

  function isLeaderRole(r) {
    return !!r && (r.my_edit === true || /lead/i.test(String(r.name || '')));
  }

  function toGroupModel(data, maps) {
    var d = data || {}, m = maps || {};
    var pubkeyBy = m.pubkeyByExternalId || {}, childBy = m.isChildByExternalId || {};
    var leaderRole = {};
    (d.roles || []).forEach(function (r) { if (r && r.id != null && isLeaderRole(r)) leaderRole[String(r.id)] = true; });
    var byGroup = {};
    (d.members || []).forEach(function (mem) {
      if (!mem || mem.group_id == null) return;
      (byGroup[String(mem.group_id)] = byGroup[String(mem.group_id)] || []).push(mem);
    });
    return (d.groups || []).filter(function (g) { return g && g.id != null; }).map(function (g) {
      var model = {
        sourceId: 'cs:group:' + String(g.id), name: String(g.name || '').trim(), description: '',
        day: g.day || '', time: g.time || '', location: (g.location && g.location.name) || '',
        memberPubkeys: [], leaderPubkeys: [], containsChildren: false, skipped: [],
      };
      var seen = {};
      (byGroup[String(g.id)] || []).forEach(function (mem) {
        var p = mem.person || {};
        if (p.id == null || (p.type !== 'addressbook_contact' && p.type !== 'children_child')) {
          model.skipped.push({ externalId: '', reason: 'unrecognised-person' });
          return;
        }
        var extId = 'cs:' + (p.type === 'children_child' ? 'child' : 'contact') + ':' + String(p.id);
        if (mem.status === 'pending') { model.skipped.push({ externalId: extId, reason: 'pending' }); return; }
        var pk = Object.prototype.hasOwnProperty.call(pubkeyBy, extId) ? pubkeyBy[extId] : '';
        if (!pk) { model.skipped.push({ externalId: extId, reason: 'not-imported' }); return; } // never invent a key
        if (seen[pk]) return;
        seen[pk] = true;
        model.memberPubkeys.push(pk);
        if ((mem.role_ids || []).some(function (id) { return leaderRole[String(id)]; })) model.leaderPubkeys.push(pk);
        if (p.type === 'children_child' || childBy[extId] === true) model.containsChildren = true;
      });
      return model;
    });
  }

  // Times are passed through verbatim (ChurchSuite sends ISO-8601 with a Z). Converting to the church's
  // local date/time is the runtime step's job: it knows the church timezone, this pure slice does not.
  function toEventModel(data) {
    var d = data || {};
    return (d.events || []).filter(function (e) { return e && e.id != null && e.status !== 'cancelled'; }).map(function (e) {
      return {
        sourceId: 'cs:event:' + String(e.id), title: String(e.name || '').trim() || 'Event',
        description: String(e.description || ''), startsAt: e.starts_at || '', endsAt: e.ends_at || '',
        location: (e.location && e.location.name) || '',
      };
    });
  }

  window.ChurchSuiteImport = { getToken: getToken, fetchPeople: fetchPeople, toImportRows: toImportRows,
    fetchGroups: fetchGroups, fetchEvents: fetchEvents, toGroupModel: toGroupModel, toEventModel: toEventModel };
})();
