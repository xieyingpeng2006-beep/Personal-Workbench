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
        validate_options(options)?;
        if raw.len() > 2048 {
            return Err("url_forbidden".into());
        }
        let mut url = Url::parse(raw).map_err(|_| "url_forbidden")?;
        let mut method =
            reqwest::Method::from_bytes(options.method.as_deref().unwrap_or("GET").as_bytes())
                .map_err(|_| "method_forbidden")?;
        let mut body = options.body.clone();
        for hop in 0..=3 {
            self.policy.validate(&url)?;
            if let Some(referer) = options
                .headers
                .iter()
                .find(|(key, _)| key.eq_ignore_ascii_case("referer"))
                .map(|(_, value)| value)
            {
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
            for (key, value) in &options.headers {
                request = request.header(key, value);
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
                self.policy.validate(&next)?;
                // Never forward a POST body to a different origin, even if both
                // domains were granted for independent requests.
                if method == reqwest::Method::POST && next.origin() != url.origin() {
                    return Err("redirect_body_forbidden".into());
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

fn validate_options(options: &super::protocol::HttpOptions) -> Result<(), String> {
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
    for (key, value) in &options.headers {
        if !matches!(
            key.to_ascii_lowercase().as_str(),
            "accept" | "content-type" | "referer"
        ) || value.len() > 2048
            || value.contains(['\r', '\n'])
        {
            return Err("header_forbidden".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn request_options_reject_credentials_headers_methods_and_body_limits_before_network() {
        use super::super::protocol::HttpOptions;
        let broker = Broker::new(Policy::new(vec!["example.com".into()]).unwrap()).unwrap();
        for header in [
            "Cookie",
            "Authorization",
            "Host",
            "Proxy-Authorization",
            "Range",
            "Set-Cookie",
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
