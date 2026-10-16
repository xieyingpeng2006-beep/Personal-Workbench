//! Separate HTTP capability: no app credentials, proxy, cookie jar, arbitrary
//! headers, upload, nonstandard ports or automatically followed redirects.
use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    Url,
};
use std::{
    net::IpAddr,
    sync::{Arc, OnceLock},
    time::Duration,
};

#[derive(Clone)]
pub struct Policy {
    domains: Vec<String>,
}
impl Policy {
    pub fn new(mut domains: Vec<String>) -> Result<Self, String> {
        if domains.len() > 16 {
            return Err("domain_limit".into());
        }
        for domain in &mut domains {
            *domain = domain.to_ascii_lowercase();
            if !domain.is_ascii()
                || domain.len() > 253
                || !domain.contains('.')
                || domain.parse::<IpAddr>().is_ok()
                || domain.split('.').any(|label| {
                    label.is_empty()
                        || label.len() > 63
                        || label.starts_with('-')
                        || label.ends_with('-')
                        || !label
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                })
                || ["localhost", "local", "internal", "invalid", "test", "onion"]
                    .iter()
                    .any(|suffix| domain.ends_with(&format!(".{suffix}")))
            {
                return Err("domain_invalid".into());
            }
            // URL parsing rejects alternative numeric IP spellings as domains.
            let url = Url::parse(&format!("https://{domain}/")).map_err(|_| "domain_invalid")?;
            if url.host_str() != Some(domain.as_str()) {
                return Err("domain_invalid".into());
            }
        }
        domains.sort();
        domains.dedup();
        Ok(Self { domains })
    }
    pub fn domains(&self) -> &[String] {
        &self.domains
    }
    pub fn validate(&self, url: &Url) -> Result<(), String> {
        if url.as_str().len() > 2048
            || url.scheme() != "https"
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
            || url.port_or_known_default() != Some(443)
        {
            return Err("url_forbidden".into());
        }
        let host = url.host_str().ok_or("url_forbidden")?;
        if !self.domains.iter().any(|d| d == host) {
            if cfg!(debug_assertions) {
                eprintln!(
                    "[lx-broker] outcome=domain_forbidden host={host:?} allowed_domains={:?}",
                    self.domains
                );
            }
            return Err("domain_forbidden".into());
        }
        Ok(())
    }
}

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(a == 0
                || a == 10
                || a == 127
                || a >= 224
                || (a == 100 && (64..=127).contains(&b))
                || (a == 169 && b == 254)
                || (a == 172 && (16..=31).contains(&b))
                || (a == 192
                    && (b == 168 || (b == 0 && (c == 0 || c == 2)) || (b == 88 && c == 99)))
                || (a == 198 && (b == 18 || b == 19 || (b == 51 && c == 100)))
                || (a == 203 && b == 0 && c == 113))
        }
        IpAddr::V6(ip) => {
            let s = ip.segments();
            (s[0] & 0xe000) == 0x2000
                && !(s[0] == 0x2001 && (s[1] < 0x200 || s[1] == 0xdb8))
                && s[0] != 0x2002
                && s[0] != 0x3fff
        }
    }
}
fn checked_addresses(
    addresses: Vec<std::net::SocketAddr>,
) -> Result<Addrs, Box<dyn std::error::Error + Send + Sync>> {
    if addresses.is_empty()
        || addresses.len() > 16
        || addresses.iter().any(|address| !public(address.ip()))
    {
        return Err(std::io::Error::other("dns_forbidden").into());
    }
    Ok(Box::new(addresses.into_iter()))
}
struct PublicDns;
impl Resolve for PublicDns {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let addresses = tokio::time::timeout(
                Duration::from_secs(2),
                tokio::net::lookup_host((name.as_str(), 443)),
            )
            .await??;
            checked_addresses(addresses.take(17).collect())
        })
    }
}
#[derive(Clone)]
pub struct Broker {
    policy: Policy,
    client: reqwest::Client,
    #[cfg(test)]
    fixture: Option<std::net::SocketAddr>,
}
impl Broker {
    #[cfg(test)]
    pub(crate) fn fixture(policy: Policy, address: std::net::SocketAddr) -> Self {
        Self {
            policy,
            fixture: Some(address),
            client: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap(),
        }
    }

    pub fn validate_url(&self, url: &str) -> Result<(), String> {
        self.policy
            .validate(&Url::parse(url).map_err(|_| "url_forbidden")?)
    }

    pub fn new(policy: Policy) -> Result<Self, String> {
        static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
        let client = CLIENT
            .get_or_init(|| {
                reqwest::Client::builder()
                    .no_proxy()
                    .redirect(reqwest::redirect::Policy::none())
                    .dns_resolver(Arc::new(PublicDns))
                    .connect_timeout(Duration::from_secs(2))
                    .pool_max_idle_per_host(1)
                    .pool_idle_timeout(Duration::from_secs(15))
                    .https_only(true)
                    .no_gzip()
                    .no_brotli()
                    .no_deflate()
                    .no_zstd()
                    .build()
                    .map_err(|_| "broker_unavailable".into())
            })
            .clone()?;
        Ok(Self {
            policy,
            client,
            #[cfg(test)]
            fixture: None,
        })
    }

    pub async fn get(&self, raw: &str) -> Result<String, String> {
        let response = self.request(raw, Default::default(), 256 * 1024).await?;
        if !(200..300).contains(&response.status.unwrap_or(0)) {
            return Err("http_status".into());
        }
        response.body.ok_or_else(|| "http_encoding".into())
    }
    pub async fn download(&self, raw: &str) -> Result<String, String> {
        let response = self
            .request(raw, Default::default(), super::protocol::MAX_SCRIPT)
            .await?;
        if !(200..300).contains(&response.status.unwrap_or(0)) {
            return Err("http_status".into());
        }
        response.body.ok_or_else(|| "http_encoding".into())
    }
    pub async fn request(
        &self,
        raw: &str,
        options: super::protocol::HttpOptions,
        limit: usize,
    ) -> Result<super::protocol::HttpReply, String> {
        let timeout = options.timeout.unwrap_or(3000).clamp(1, 3000);
        tokio::time::timeout(Duration::from_millis(timeout), async {
            let mut response = self.open(raw, &options, None).await?;
            let status = response.status().as_u16();
            let headers = response
                .headers()
                .iter()
                .filter(|(name, _)| matches!(name.as_str(), "content-type" | "content-length"))
                .filter_map(|(name, value)| {
                    value
                        .to_str()
                        .ok()
                        .map(|v| (name.to_string(), v.to_string()))
                })
                .collect();
            if response.content_length().is_some_and(|n| n > limit as u64) {
                return Err("http_body_limit".into());
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| "http_unavailable")? {
                if bytes.len() + chunk.len() > limit {
                    return Err("http_body_limit".into());
                }
                bytes.extend_from_slice(&chunk);
            }
            let body = String::from_utf8(bytes).map_err(|_| "http_encoding")?;
            Ok(super::protocol::HttpReply {
                sequence: 0,
                body: Some(body),
                error: None,
                status: Some(status),
                headers,
            })
        })
        .await
        .map_err(|_| "http_timeout".to_string())?
    }
    pub async fn open(
        &self,
        raw: &str,
        options: &super::protocol::HttpOptions,
        range: Option<&str>,
    ) -> Result<reqwest::Response, String> {
        self.open_inner(raw, options, range, false).await
    }

    /// Native media requests only. No plugin headers or application credentials.
    pub async fn open_media(
        &self,
        raw: &str,
        method: reqwest::Method,
        range: Option<&str>,
    ) -> Result<reqwest::Response, String> {
        self.open_inner(
            raw,
            &super::protocol::HttpOptions {
                method: Some(method.to_string()),
                ..Default::default()
            },
            range,
            true,
        )
        .await
    }

    async fn open_inner(
        &self,
        raw: &str,
        options: &super::protocol::HttpOptions,
        range: Option<&str>,
        media: bool,
    ) -> Result<reqwest::Response, String> {
        if raw.len() > 2048 {
            return Err("url_forbidden".into());
        }
        let mut url = Url::parse(raw).map_err(|_| "url_forbidden")?;
        let mut headers =
            validate_options(options, !media && official_cookie_scope(&url, options))?;
        let mut method =
            reqwest::Method::from_bytes(options.method.as_deref().unwrap_or("GET").as_bytes())
                .map_err(|_| "method_forbidden")?;
        let mut body = options.body.clone();
        for hop in 0..=3 {
            self.policy.validate(&url)?;
            if let Some(referer) = headers.get("referer") {
                self.policy
                    .validate(&Url::parse(referer).map_err(|_| "header_forbidden")?)?;
            }
            let transport_url = url.clone();
            #[cfg(test)]
            let transport_url = if let Some(address) = self.fixture {
                let mut target = transport_url;
                target.set_scheme("http").unwrap();
                target.set_host(Some("127.0.0.1")).unwrap();
                target.set_port(Some(address.port())).unwrap();
                target
            } else {
                transport_url
            };
            let mut request = self
                .client
                .request(method.clone(), transport_url)
                .header("Accept-Encoding", "identity");
            for (key, value) in &headers {
                request = request.header(key, value);
            }
            // A fixed public platform origin, derived anew for each validated hop.
            // Never reuse a plugin-supplied Referer or forward it to another CDN.
            let referer = media.then(|| media_referer(&url)).flatten();
            if let Some(referer) = referer {
                request = request.header("Referer", referer);
            }
            if media && cfg!(debug_assertions) {
                eprintln!("[lx-media] upstream_start host={:?} method={method} hop={hop} range={} netease_referer={}", url.host_str(), range.is_some(), referer.is_some());
            }
            if let Some(body) = &body {
                request = request.body(body.clone());
            }
            if let Some(range) = range {
                request = request.header("Range", range);
            }
            let response = tokio::time::timeout(Duration::from_secs(3), request.send())
                .await
                .map_err(|_| "http_timeout")?
                .map_err(|_| "http_unavailable")?;
            if media && cfg!(debug_assertions) {
                eprintln!(
                    "[lx-media] upstream_response host={:?} hop={hop} status={}",
                    url.host_str(),
                    response.status().as_u16()
                );
            }
            if response.status().is_redirection() {
                if hop == 3 {
                    return Err("redirect_limit".into());
                }
                let location = response
                    .headers()
                    .get("location")
                    .and_then(|v| v.to_str().ok())
                    .ok_or("redirect_invalid")?;
                let next = url.join(location).map_err(|_| "redirect_invalid")?;
                // Explicit MUSIC_U input belongs only to the original official API
                // request. Never forward it, even on a same-origin 307/308.
                if headers.remove("cookie").is_some() {
                    eprintln!("[lx-broker] header_dropped name=cookie reason=redirect_stripped");
                }
                self.policy.validate(&next)?;
                // Never forward a POST body to a different origin, even if both
                // domains were granted for independent requests.
                if method == reqwest::Method::POST && next.origin() != url.origin() {
                    return Err("redirect_body_forbidden".into());
                }
                if next.origin() != url.origin() {
                    // Domain grants do not authorize forwarding a service key to
                    // another origin. Removal is permanent across the redirect chain.
                    for key in ["x-request-key", "referer"] {
                        if headers.remove(key).is_some() {
                            eprintln!("[lx-broker] header_dropped name={key} reason=cross_origin_redirect");
                        }
                    }
                }
                if response.status().as_u16() == 303
                    || (method == reqwest::Method::POST
                        && matches!(response.status().as_u16(), 301 | 302))
                {
                    method = reqwest::Method::GET;
                    body = None;
                }
                url = next;
                continue;
            }
            if response
                .headers()
                .get("content-encoding")
                .is_some_and(|v| v != "identity")
            {
                return Err("encoding_forbidden".into());
            }
            return Ok(response);
        }
        Err("redirect_limit".into())
    }
}

fn media_referer(url: &Url) -> Option<&'static str> {
    let host = url.host_str()?;
    ["music.126.net", "music.163.com"]
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
        .then_some("https://music.163.com/")
}

fn official_cookie_scope(url: &Url, options: &super::protocol::HttpOptions) -> bool {
    options.method.as_deref() == Some("POST")
        && url.as_str() == "https://music.163.com/api/song/enhance/player/url"
}

fn filter_music_u(value: &str) -> Result<(String, usize), String> {
    // Bound the pasted browser header before parsing, then apply the ordinary
    // outbound header limit to the single retained field. Never log input names/values.
    if value.len() > 8192 || value.bytes().any(|b| !(0x20..=0x7e).contains(&b)) {
        return Err("invalid_value".into());
    }
    let mut retained = None;
    let mut discarded = 0;
    for part in value
        .split(';')
        .map(str::trim)
        .filter(|part| !part.is_empty())
    {
        if let Some((name, token)) = part.split_once('=') {
            if name.trim() == "MUSIC_U" {
                let token = token.trim();
                if retained.is_some()
                    || token.is_empty()
                    || token
                        .bytes()
                        .any(|b| !(0x21..=0x7e).contains(&b) || matches!(b, b',' | b'"' | b'\\'))
                {
                    return Err("invalid_or_duplicate_music_u".into());
                }
                retained = Some(format!("MUSIC_U={token}"));
                continue;
            }
        }
        discarded += 1;
    }
    let retained = retained
        .filter(|value| value.len() <= 2048)
        .ok_or_else(|| "missing_or_oversize_music_u".to_string())?;
    Ok((retained, discarded))
}

fn validate_options(
    options: &super::protocol::HttpOptions,
    official_cookie: bool,
) -> Result<std::collections::BTreeMap<String, String>, String> {
    if !matches!(
        options.method.as_deref().unwrap_or("GET"),
        "GET" | "POST" | "HEAD"
    ) {
        return Err("method_forbidden".into());
    }
    if options.body.as_ref().is_some_and(|b| b.len() > 65536) || options.headers.len() > 8 {
        return Err("request_limit".into());
    }
    if options.method.as_deref() != Some("POST") && options.body.is_some() {
        return Err("body_forbidden".into());
    }
    let mut seen = std::collections::HashSet::new();
    let mut headers = std::collections::BTreeMap::new();
    for (key, value) in &options.headers {
        let normalized = key.to_ascii_lowercase();
        if normalized == "cookie" && !official_cookie {
            log_header_rejection("cookie", "official_music_u_only");
            return Err("header_forbidden".into());
        }
        // The user's explicit MUSIC_U exception never grants other credentials.
        if matches!(
            normalized.as_str(),
            "authorization" | "host" | "proxy-authorization" | "set-cookie"
        ) {
            log_header_rejection(&normalized, "forbidden_header");
            return Err("header_forbidden".into());
        }
        if !matches!(
            normalized.as_str(),
            "accept" | "content-type" | "referer" | "user-agent" | "x-request-key" | "cookie"
        ) {
            log_header_rejection(&normalized, "not_allowlisted");
            return Err("header_forbidden".into());
        }
        let value = if normalized == "cookie" {
            let (filtered, discarded) = filter_music_u(value).map_err(|reason| {
                log_header_rejection("cookie", &reason);
                "header_forbidden".to_string()
            })?;
            eprintln!("[lx-broker] header_sanitized name=cookie retained=MUSIC_U discarded_fields={discarded}");
            filtered
        } else {
            value.clone()
        };
        if value.len() > 2048 || reqwest::header::HeaderValue::from_str(&value).is_err() {
            log_header_rejection(&normalized, "invalid_value");
            return Err("header_forbidden".into());
        }
        if !seen.insert(normalized.clone()) {
            log_header_rejection(&normalized, "duplicate_name");
            return Err("header_forbidden".into());
        }
        headers.insert(normalized, value);
    }
    Ok(headers)
}

fn header_log_name(key: &str) -> &str {
    // Only fixed names are logged: even an arbitrary header name can contain a secret.
    match key {
        "cookie"
        | "authorization"
        | "host"
        | "proxy-authorization"
        | "set-cookie"
        | "range"
        | "accept"
        | "content-type"
        | "referer"
        | "user-agent"
        | "x-request-key" => key,
        _ => "[unlisted]",
    }
}

fn log_header_rejection(key: &str, reason: &str) {
    eprintln!(
        "[lx-broker] header_rejected name={} reason={reason} outcome=header_forbidden",
        header_log_name(key)
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pasted_cookie_is_filtered_before_the_outbound_limit_without_ambiguous_fields() {
        let input = format!(
            "tracking={}; MUSIC_U=fixture; __csrf=discard;",
            "x".repeat(3000)
        );
        assert_eq!(
            filter_music_u(&input).unwrap(),
            ("MUSIC_U=fixture".into(), 2)
        );
        for input in [
            "MUSIC_U=first; MUSIC_U=second",
            "MUSIC_U=; MUSIC_U=valid",
            "tracking=only",
            "MUSIC_U=ok; tracking=bad\r\nInjected: x",
        ] {
            assert!(filter_music_u(input).is_err());
        }
        assert!(filter_music_u(&format!("MUSIC_U={}", "x".repeat(2041))).is_err());
        assert!(filter_music_u(&format!("tracking={}; MUSIC_U=ok", "x".repeat(8192))).is_err());
    }
    #[tokio::test]
    async fn manual_music_u_is_scoped_to_the_exact_official_api_and_never_redirected() {
        use super::super::protocol::HttpOptions;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (tx, mut received) = tokio::sync::mpsc::unbounded_channel();
        let server = tokio::spawn(async move {
            for index in 0..3 {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut data = Vec::new();
                let end = loop {
                    let mut buf = [0; 2048];
                    let n = stream.read(&mut buf).await.unwrap();
                    assert!(n > 0 && data.len() + n <= 16384);
                    data.extend_from_slice(&buf[..n]);
                    if let Some(end) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                        break end + 4;
                    }
                };
                let head = String::from_utf8(data[..end].to_vec())
                    .unwrap()
                    .to_ascii_lowercase();
                let length: usize = head
                    .lines()
                    .find_map(|line| line.strip_prefix("content-length: "))
                    .unwrap_or("0")
                    .parse()
                    .unwrap();
                while data.len() < end + length {
                    let mut buf = [0; 2048];
                    let n = stream.read(&mut buf).await.unwrap();
                    assert!(n > 0);
                    data.extend_from_slice(&buf[..n]);
                }
                tx.send(head).unwrap();
                let response = match index {
                    0 => "HTTP/1.1 307 Temporary Redirect\r\nLocation: https://music.163.com/redirected\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    1 => "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
                    _ => "HTTP/1.1 307 Temporary Redirect\r\nLocation: https://other.example/final\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                };
                stream.write_all(response.as_bytes()).await.unwrap();
            }
        });
        let broker = Broker::fixture(
            Policy::new(vec!["music.163.com".into(), "other.example".into()]).unwrap(),
            address,
        );
        let endpoint = "https://music.163.com/api/song/enhance/player/url";
        let options = HttpOptions {
            method: Some("POST".into()),
            headers: [(
                "cOoKiE".into(),
                "tracking=discard; MUSIC_U=fixture-only; __csrf=discard;".into(),
            )]
            .into(),
            body: Some("ids=%5B1%5D&br=128000".into()),
            ..Default::default()
        };
        for target in [
            "https://other.example/api/song/enhance/player/url",
            "https://music.163.com.evil.com/api/song/enhance/player/url",
            "https://music.163.com/other",
            "https://music.163.com/api/song/enhance/player/url?x=1",
            "http://music.163.com/api/song/enhance/player/url",
            "https://user@music.163.com/api/song/enhance/player/url",
            "https://music.163.com:444/api/song/enhance/player/url",
        ] {
            assert_eq!(
                broker
                    .request(target, options.clone(), 1024)
                    .await
                    .unwrap_err(),
                "header_forbidden"
            );
        }
        for value in [
            "",
            "MUSIC_U=",
            "other=fixture",
            "MUSIC_U=first; MUSIC_U=second",
            "MUSIC_U=fixture\r\nHost: other.example",
            "MUSIC_U=fixture,other",
            "MUSIC_U=has space",
        ] {
            let mut invalid = options.clone();
            invalid.headers.insert("cOoKiE".into(), value.into());
            assert_eq!(
                broker.request(endpoint, invalid, 1024).await.unwrap_err(),
                "header_forbidden"
            );
        }
        let mut get = options.clone();
        get.method = Some("GET".into());
        get.body = None;
        assert_eq!(
            broker.request(endpoint, get, 1024).await.unwrap_err(),
            "header_forbidden"
        );
        let mut duplicate = options.clone();
        duplicate
            .headers
            .insert("Cookie".into(), "MUSIC_U=other".into());
        assert_eq!(
            broker.request(endpoint, duplicate, 1024).await.unwrap_err(),
            "header_forbidden"
        );
        for forbidden in ["Authorization", "Host", "Proxy-Authorization"] {
            let mut invalid = options.clone();
            invalid.headers.insert(forbidden.into(), "fixture".into());
            assert_eq!(
                broker.request(endpoint, invalid, 1024).await.unwrap_err(),
                "header_forbidden"
            );
        }
        let denied = Broker::fixture(Policy::new(vec![]).unwrap(), address);
        assert_eq!(
            denied
                .request(endpoint, options.clone(), 1024)
                .await
                .unwrap_err(),
            "domain_forbidden"
        );
        assert!(received.try_recv().is_err());
        assert_eq!(
            broker
                .request(endpoint, options.clone(), 1024)
                .await
                .unwrap()
                .status,
            Some(200)
        );
        let first = received.recv().await.unwrap();
        assert!(first.contains("cookie: music_u=fixture-only\r\n"));
        assert!(
            !first.contains("tracking=")
                && !first.contains("__csrf=")
                && !first.contains("discard")
        );
        assert!(!received.recv().await.unwrap().contains("cookie:"));
        assert_eq!(
            broker.request(endpoint, options, 1024).await.unwrap_err(),
            "redirect_body_forbidden"
        );
        assert!(received
            .recv()
            .await
            .unwrap()
            .contains("cookie: music_u=fixture-only\r\n"));
        server.await.unwrap();
        assert!(received.try_recv().is_err());
    }
    #[tokio::test]
    async fn request_options_reject_credentials_headers_methods_and_body_limits_before_network() {
        use super::super::protocol::HttpOptions;
        let broker = Broker::new(Policy::new(vec!["example.com".into()]).unwrap()).unwrap();
        for header in [
            "Cookie",
            "cOoKiE",
            "Authorization",
            "AUTHORIZATION",
            "Host",
            "hOsT",
            "Proxy-Authorization",
            "Range",
            "Set-Cookie",
            "X-Unlisted",
        ] {
            let options = HttpOptions {
                headers: [(header.into(), "secret".into())].into(),
                ..Default::default()
            };
            assert_eq!(
                broker
                    .request("https://example.com/", options, 1024)
                    .await
                    .unwrap_err(),
                "header_forbidden"
            );
        }
        for (options, error) in [
            (
                HttpOptions {
                    method: Some("PUT".into()),
                    ..Default::default()
                },
                "method_forbidden",
            ),
            (
                HttpOptions {
                    body: Some("body".into()),
                    ..Default::default()
                },
                "body_forbidden",
            ),
            (
                HttpOptions {
                    method: Some("POST".into()),
                    body: Some("x".repeat(65537)),
                    ..Default::default()
                },
                "request_limit",
            ),
            (
                HttpOptions {
                    headers: [("Accept".into(), "audio/*\r\nCookie:secret".into())].into(),
                    ..Default::default()
                },
                "header_forbidden",
            ),
        ] {
            assert_eq!(
                broker
                    .request("https://example.com/", options, 1024)
                    .await
                    .unwrap_err(),
                error
            );
        }
    }
    #[test]
    fn custom_headers_are_bounded_case_insensitive_and_logs_use_fixed_names() {
        use super::super::protocol::HttpOptions;
        assert!(validate_options(
            &HttpOptions {
                headers: [
                    ("User-Agent".into(), "lx-music-desktop/2.0.0".into()),
                    ("X-Request-Key".into(), "fixture-key".into())
                ]
                .into(),
                ..Default::default()
            },
            false
        )
        .is_ok());
        for headers in [
            [
                ("user-agent".into(), "ok".into()),
                ("User-Agent".into(), "duplicate".into()),
            ]
            .into(),
            [("x-request-key".into(), "x".repeat(2049))].into(),
            [("user-agent".into(), "ok\r\nCookie: fixture".into())].into(),
            [("x-request-key".into(), "bad\0value".into())].into(),
        ] {
            assert_eq!(
                validate_options(
                    &HttpOptions {
                        headers,
                        ..Default::default()
                    },
                    false
                )
                .unwrap_err(),
                "header_forbidden"
            );
        }
        assert_eq!(header_log_name("cookie"), "cookie");
        assert_eq!(header_log_name("authorization"), "authorization");
        assert_eq!(header_log_name("secret-in-header-name\n"), "[unlisted]");
    }

    #[tokio::test]
    async fn allowed_headers_reach_server_rejections_are_isolated_and_redirects_strip_keys() {
        use super::super::protocol::HttpOptions;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (tx, mut received) = tokio::sync::mpsc::unbounded_channel();
        let server = tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut data = Vec::new();
                while !data.ends_with(b"\r\n\r\n") {
                    let mut buf = [0; 1024];
                    let n = stream.read(&mut buf).await.unwrap();
                    assert!(n > 0 && data.len() + n <= 16384);
                    data.extend_from_slice(&buf[..n]);
                }
                let request = String::from_utf8(data).unwrap().to_ascii_lowercase();
                let path = request.split_whitespace().nth(1).unwrap().to_string();
                tx.send(request).unwrap();
                let target = match path.as_str() {
                    "/same" => Some("https://example.com/final"),
                    "/cross" => Some("https://other.example/back"),
                    "/back" => Some("https://example.com/final"),
                    "/denied" => Some("https://unapproved.example/final"),
                    "/media-hop" => Some("https://m2.music.126.net/media-away"),
                    "/media-away" => Some("https://other.example/final"),
                    _ => None,
                };
                let response = if let Some(target) = target {
                    format!("HTTP/1.1 302 Found\r\nLocation: {target}\r\nSet-Cookie: fixture=never-forward\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".into()
                };
                stream.write_all(response.as_bytes()).await.unwrap();
            }
        });
        let broker = Broker::fixture(
            Policy::new(vec!["example.com".into(), "other.example".into()]).unwrap(),
            address,
        );
        let options = HttpOptions {
            headers: [
                ("uSeR-aGeNt".into(), "fixture-agent".into()),
                ("X-Request-Key".into(), "fixture-key".into()),
                ("Referer".into(), "https://example.com/origin".into()),
            ]
            .into(),
            ..Default::default()
        };
        let blocked = HttpOptions {
            headers: [("Cookie".into(), "never-forward".into())].into(),
            ..Default::default()
        };
        let (bad, good) = tokio::join!(
            broker.request("https://example.com/final", blocked, 1024),
            broker.request("https://example.com/final", options.clone(), 1024)
        );
        assert_eq!(bad.unwrap_err(), "header_forbidden");
        assert_eq!(good.unwrap().body.as_deref(), Some("ok"));
        let first = received.recv().await.unwrap();
        assert!(first.contains("user-agent: fixture-agent\r\n"));
        assert!(first.contains("x-request-key: fixture-key\r\n"));
        assert!(!first.contains("cookie:") && !first.contains("authorization:"));
        assert!(received.try_recv().is_err());
        assert!(broker
            .request("https://unapproved.example/final", options.clone(), 1024)
            .await
            .is_err());
        assert!(received.try_recv().is_err());
        broker
            .request("https://example.com/same", options.clone(), 1024)
            .await
            .unwrap();
        for _ in 0..2 {
            let request = received.recv().await.unwrap();
            assert!(request.contains("x-request-key: fixture-key\r\n"));
            assert!(!request.contains("cookie:"));
        }
        broker
            .request("https://example.com/cross", options.clone(), 1024)
            .await
            .unwrap();
        assert!(received.recv().await.unwrap().contains("x-request-key:"));
        for _ in 0..2 {
            let request = received.recv().await.unwrap();
            assert!(
                !request.contains("x-request-key:")
                    && !request.contains("referer:")
                    && !request.contains("cookie:")
            );
            assert!(request.contains("user-agent: fixture-agent\r\n"));
        }
        assert_eq!(
            broker
                .request("https://example.com/denied", options, 1024)
                .await
                .unwrap_err(),
            "domain_forbidden"
        );
        received.recv().await.unwrap();
        assert!(received.try_recv().is_err());
        let media_broker = Broker::fixture(
            Policy::new(vec![
                "m1.music.126.net".into(),
                "m2.music.126.net".into(),
                "other.example".into(),
            ])
            .unwrap(),
            address,
        );
        media_broker
            .open_media(
                "https://m1.music.126.net/media-hop",
                reqwest::Method::GET,
                Some("bytes=0-127"),
            )
            .await
            .unwrap();
        for _ in 0..2 {
            let request = received.recv().await.unwrap();
            assert!(request.contains("referer: https://music.163.com/\r\n"));
            assert!(request.contains("range: bytes=0-127\r\n"));
            assert!(
                !request.contains("cookie:")
                    && !request.contains("x-request-key:")
                    && !request.contains("authorization:")
            );
        }
        assert!(!received.recv().await.unwrap().contains("referer:"));
        // Media grants stay exact even when the target looks like a NetEase CDN.
        assert_eq!(
            media_broker
                .open_media(
                    "https://unapproved.music.126.net/final",
                    reqwest::Method::GET,
                    None
                )
                .await
                .unwrap_err(),
            "domain_forbidden"
        );
        assert!(received.try_recv().is_err());
        // Native Referer is not implicitly added to script/API requests.
        media_broker
            .open(
                "https://m1.music.126.net/final",
                &HttpOptions::default(),
                None,
            )
            .await
            .unwrap();
        assert!(!received.recv().await.unwrap().contains("referer:"));
        server.abort();
        let _ = server.await;
    }
    #[test]
    fn media_referer_is_limited_to_netease_domain_boundaries() {
        for host in ["music.163.com", "m1.music.126.net", "music.126.net"] {
            assert_eq!(
                media_referer(&Url::parse(&format!("https://{host}/")).unwrap()),
                Some("https://music.163.com/")
            );
        }
        for host in ["music.126.net.evil.com", "fakemusic.126.net", "example.com"] {
            assert_eq!(
                media_referer(&Url::parse(&format!("https://{host}/")).unwrap()),
                None
            );
        }
    }
    #[test]
    fn exact_domains_and_url_boundary() {
        let p = Policy::new(vec!["EXAMPLE.COM".into()]).unwrap();
        assert!(p
            .validate(&Url::parse("https://example.com/a").unwrap())
            .is_ok());
        for url in [
            "http://example.com",
            "https://example.com:444/",
            "https://example.com.evil.org",
            "https://sub.example.com",
            "https://user@example.com",
            "https://example.com/#secret",
            "https://127.0.0.1",
            "https://[::1]",
            "https://example.com./",
        ] {
            assert!(p.validate(&Url::parse(url).unwrap()).is_err(), "{url}");
        }
        for d in [
            "*.example.com",
            "127.1",
            "2130706433",
            "0x7f000001",
            "host.local",
            "example.com/",
            "example.com:",
            "例子.中国",
        ] {
            assert!(Policy::new(vec![d.into()]).is_err(), "{d}");
        }
    }
    #[test]
    fn reserved_and_mixed_dns_are_rejected() {
        for ip in [
            "0.0.0.0",
            "10.1.2.3",
            "127.0.0.1",
            "100.100.100.200",
            "169.254.169.254",
            "172.16.0.1",
            "192.168.1.1",
            "192.0.0.1",
            "192.0.2.1",
            "192.88.99.1",
            "198.18.0.1",
            "198.51.100.1",
            "203.0.113.1",
            "224.0.0.1",
            "240.1.1.1",
            "::1",
            "::ffff:8.8.8.8",
            "fc00::1",
            "fe80::1",
            "64:ff9b::808:808",
            "2001:db8::1",
            "2002:808:808::1",
            "3fff::1",
        ] {
            assert!(!public(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "1.1.1.1", "2606:4700::1111"] {
            assert!(public(ip.parse().unwrap()));
        }
        assert!(checked_addresses(vec![
            "8.8.8.8:443".parse().unwrap(),
            "127.0.0.1:443".parse().unwrap()
        ])
        .is_err());
        assert!(checked_addresses(vec![]).is_err());
    }
    #[tokio::test]
    async fn real_http_redirect_body_and_timeout_limits() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut request = vec![0; 4096];
                let count = stream.read(&mut request).await.unwrap();
                let request = String::from_utf8_lossy(&request[..count]);
                assert!(!request.to_lowercase().contains("cookie:"));
                assert!(!request.to_lowercase().contains("authorization:"));
                let path = request.split_whitespace().nth(1).unwrap();
                let response=match path {
                    "/ok"=>"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".into(),
                    "/redirect"=>"HTTP/1.1 302 Found\r\nLocation: https://example.com/ok\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
                    "/internal"=>"HTTP/1.1 302 Found\r\nLocation: https://127.0.0.1/secret\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
                    "/loop"=>"HTTP/1.1 302 Found\r\nLocation: /loop\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
                    "/large"=>"HTTP/1.1 200 OK\r\nContent-Length: 999999\r\nConnection: close\r\n\r\n".into(),
                    "/chunk"=>format!("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n40001\r\n{}\r\n0\r\n\r\n", "x".repeat(262145)),
                    "/gzip"=>"HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".into(),
                    "/slow"=> { tokio::time::sleep(Duration::from_secs(5)).await; String::new() },
                    _=>panic!("unexpected route")
                };
                let _ = stream.write_all(response.as_bytes()).await;
            }
        });
        let broker = Broker {
            policy: Policy::new(vec!["example.com".into()]).unwrap(),
            client: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .unwrap(),
            fixture: Some(address),
        };
        assert_eq!(broker.get("https://example.com/ok").await.unwrap(), "ok");
        assert_eq!(
            broker.get("https://example.com/redirect").await.unwrap(),
            "ok"
        );
        for (path, error) in [
            ("internal", "domain_forbidden"),
            ("loop", "redirect_limit"),
            ("large", "http_body_limit"),
            ("chunk", "http_body_limit"),
            ("gzip", "encoding_forbidden"),
            ("slow", "http_timeout"),
        ] {
            assert_eq!(
                broker
                    .get(&format!("https://example.com/{path}"))
                    .await
                    .unwrap_err(),
                error
            );
        }
        server.abort();
        let _ = server.await;
    }
}
