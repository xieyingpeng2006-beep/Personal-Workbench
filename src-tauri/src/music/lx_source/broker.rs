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
    fn validate(&self, url: &Url) -> Result<(), String> {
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
pub struct Broker {
    policy: Policy,
    client: reqwest::Client,
    #[cfg(test)]
    fixture: Option<std::net::SocketAddr>,
}
impl Broker {
    pub fn new(policy: Policy) -> Result<Self, String> {
        static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
        let client = CLIENT
            .get_or_init(|| {
                reqwest::Client::builder()
                    .no_proxy()
                    .redirect(reqwest::redirect::Policy::none())
                    .dns_resolver(Arc::new(PublicDns))
                    .connect_timeout(Duration::from_secs(2))
                    .timeout(Duration::from_secs(3))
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
        if raw.len() > 2048 {
            return Err("url_forbidden".into());
        }
        tokio::time::timeout(Duration::from_secs(3), self.fetch(raw))
            .await
            .map_err(|_| "http_timeout".to_string())?
    }
    async fn fetch(&self, raw: &str) -> Result<String, String> {
        let mut url = Url::parse(raw).map_err(|_| "url_forbidden")?;
        for hop in 0..=3 {
            self.policy.validate(&url)?;
            let transport_url = url.clone();
            // Unit tests route the already validated URL to their own local
            // HTTP fixture. This branch does not exist in production builds.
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
            // The connector resolves through PublicDns and connects directly to
            // those checked addresses. There is no second unchecked DNS lookup.
            let mut response = self
                .client
                .get(transport_url)
                .header("Accept-Encoding", "identity")
                .send()
                .await
                .map_err(|_| "http_unavailable")?;
            if response.status().is_redirection() {
                if hop == 3 {
                    return Err("redirect_limit".into());
                }
                let location = response
                    .headers()
                    .get(reqwest::header::LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .ok_or("redirect_invalid")?;
                url = url.join(location).map_err(|_| "redirect_invalid")?;
                continue;
            }
            if !response.status().is_success() {
                return Err("http_status".into());
            }
            if response
                .headers()
                .get(reqwest::header::CONTENT_ENCODING)
                .is_some_and(|value| value != "identity")
            {
                return Err("encoding_forbidden".into());
            }
            const MAX_BODY: usize = 256 * 1024;
            if response
                .content_length()
                .is_some_and(|length| length > MAX_BODY as u64)
            {
                return Err("http_body_limit".into());
            }
            let mut body = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| "http_unavailable")? {
                if body.len() + chunk.len() > MAX_BODY {
                    return Err("http_body_limit".into());
                }
                body.extend_from_slice(&chunk);
            }
            return String::from_utf8(body).map_err(|_| "http_encoding".into());
        }
        Err("redirect_limit".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
