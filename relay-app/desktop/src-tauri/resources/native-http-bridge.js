// Native HTTP bridge (Suite only). Injected by Rust (on_page_load, steward.html) and loaded by
// scripts/native-http-bridge.test.mjs. Defines ONLY window.__t1NativeHttp. The Rust command
// native_http enforces the host allow-list; this file is transport glue, not a security boundary.
(function () {
  function call(method, url, opts) {
    var o = opts || {};
    var inv = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
    return inv('native_http', {
      method: method,
      url: url,
      headers: o.headers || {},
      body: o.body == null ? null : o.body,
    }).then(function (r) {
      var parsed = null;
      try { parsed = JSON.parse(r.body_text); } catch (e) { parsed = null; }
      return { status: r.status, headers: r.headers || {}, body: parsed };
    });
  }
  window.__t1NativeHttp = {
    get: function (url, opts) { return call('GET', url, opts); },
    post: function (url, opts) { return call('POST', url, opts); },
  };
})();
