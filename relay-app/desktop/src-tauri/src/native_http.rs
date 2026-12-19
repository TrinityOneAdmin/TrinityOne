//! Provider-agnostic native HTTP pipe for the import connectors (ChurchSuite first). The webview calls
//! `native_http`; this module is the security boundary: an explicit allow-list of named hosts, https only,
//! GET/POST only, no userinfo, no redirects, bounded time and size. Nothing here logs or persists the URL,
//! headers, body or token, and every error handed to JS is a fixed generic string.
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::Serialize;
use std::collections::HashMap;
use std::time::Duration;

/// Allowed hosts, exact match after lowercasing. One entry per named host, added deliberately with its
/// connector. ChurchSuite's two must stay in step with TOKEN_URL / API in app/churchsuite.jsx;
/// Planning Center's one with API in app/planningcenter.jsx.
pub const ALLOWED_HOSTS: &[&str] = &["login.churchsuite.com", "api.churchsuite.com", "api.planningcenteronline.com"];

const MAX_BODY_BYTES: usize = 16 * 1024 * 1024;
const GENERIC_ERR: &str = "request failed";

/// Pure check: no network, no side effects. Returns the parsed URL and method only if every rule holds.
pub fn validate_request(method: &str, url: &str) -> Result<(reqwest::Method, reqwest::Url), ()> {
    let m = match method {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        _ => return Err(()),
    };
    let u = reqwest::Url::parse(url).map_err(|_| ())?;
    if u.scheme() != "https" {
        return Err(());
    }
    if !u.username().is_empty() || u.password().is_some() {
        return Err(());
    }
    let host = u.host_str().ok_or(())?.to_ascii_lowercase();
    if !ALLOWED_HOSTS.iter().any(|h| *h == host) {
        return Err(());
    }
    Ok((m, u))
}

#[derive(Serialize)]
pub struct NativeHttpResponse {
    status: u16,
    headers: HashMap<String, String>,
    body_text: String,
}

async fn do_request(
    method: String,
    url: String,
    headers: HashMap<String, String>,
    body: Option<String>,
) -> Result<NativeHttpResponse, ()> {
    let (m, u) = validate_request(&method, &url)?;
    let mut hm = HeaderMap::new();
    for (k, v) in headers.iter() {
        let name = HeaderName::from_bytes(k.as_bytes()).map_err(|_| ())?;
        let val = HeaderValue::from_str(v).map_err(|_| ())?;
        hm.append(name, val);
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| ())?;
    let mut req = client.request(m, u).headers(hm);
    if let Some(b) = body {
        req = req.body(b);
    }
    let mut resp = req.send().await.map_err(|_| ())?;
    let status = resp.status().as_u16();
    let mut out_headers = HashMap::new();
    for (k, v) in resp.headers().iter() {
        if let Ok(s) = v.to_str() {
            out_headers.insert(k.as_str().to_string(), s.to_string());
        }
    }
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|_| ())? {
        if buf.len() + chunk.len() > MAX_BODY_BYTES {
            return Err(());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(NativeHttpResponse {
        status,
        headers: out_headers,
        body_text: String::from_utf8_lossy(&buf).into_owned(),
    })
}

#[tauri::command]
pub async fn native_http(
    method: String,
    url: String,
    headers: HashMap<String, String>,
    body: Option<String>,
) -> Result<NativeHttpResponse, String> {
    do_request(method, url, headers, body).await.map_err(|_| GENERIC_ERR.to_string())
}

/// JS injected into steward.html at page load (single source: also loaded by the JS unit test).
pub const BRIDGE_JS: &str = include_str!("../resources/native-http-bridge.js");

#[cfg(test)]
mod tests {
    use super::validate_request as v;

    #[test]
    fn rejects_bad_scheme_host_userinfo_method() {
        assert!(v("GET", "http://api.churchsuite.com/x").is_err());
        assert!(v("GET", "https://evil.com/x").is_err());
        assert!(v("GET", "https://api.churchsuite.com.evil.com/x").is_err());
        assert!(v("GET", "https://xapi.churchsuite.com/x").is_err());
        assert!(v("GET", "https://user:pw@api.churchsuite.com/x").is_err());
        assert!(v("GET", "https://user@api.churchsuite.com/x").is_err());
        assert!(v("PUT", "https://api.churchsuite.com/x").is_err());
        assert!(v("DELETE", "https://api.churchsuite.com/x").is_err());
        assert!(v("get", "https://api.churchsuite.com/x").is_err());
        assert!(v("GET", "https://93.184.216.34/x").is_err());
        assert!(v("GET", "not a url").is_err());
    }

    #[test]
    fn accepts_allowed_hosts_case_insensitively() {
        assert!(v("GET", "https://API.ChurchSuite.com/v2/x").is_ok());
        assert!(v("POST", "https://login.churchsuite.com/oauth2/token").is_ok());
        assert!(v("GET", "https://api.churchsuite.com:443/x?a=1").is_ok());
    }

    #[test]
    fn allow_list_is_exactly_the_expected_hosts() {
        assert_eq!(super::ALLOWED_HOSTS, &["login.churchsuite.com", "api.churchsuite.com", "api.planningcenteronline.com"]);
    }

    #[test]
    fn planning_center_host_is_exact() {
        assert!(v("GET", "https://api.planningcenteronline.com/people/v2/people").is_ok());
        assert!(v("GET", "https://api.planningcenteronline.com.evil.com/x").is_err());
        assert!(v("GET", "https://upload.planningcenteronline.com/x").is_err());
    }

    #[test]
    fn bridge_js_is_embedded() {
        assert!(super::BRIDGE_JS.contains("__t1NativeHttp"));
    }
}
