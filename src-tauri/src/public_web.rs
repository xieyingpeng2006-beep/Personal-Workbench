use crate::requests::Requests;
use html5ever::tokenizer::{
    states::RawKind, BufferQueue, StartTag, Token, TokenSink, TokenSinkResult, Tokenizer,
};
use reqwest::{Client, Url};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    net::{IpAddr, SocketAddr},
    time::Duration,
};

pub(crate) fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, c, _] = v.octets();
            !v.is_private()
                && !v.is_loopback()
                && !v.is_link_local()
                && !v.is_documentation()
                && !matches!(a, 0 | 224..=255)
                && !(a == 100 && (64..=127).contains(&b))
                && !(a == 198 && matches!(b, 18 | 19))
                && !(a == 192 && ((b == 0 && c == 0) || (b == 88 && c == 99)))
                && v.octets() != [168, 63, 129, 16]
        }
        IpAddr::V6(v) => {
            let [a, b, ..] = v.segments();
            (0x2000..=0x3fff).contains(&a)
                && a != 0x2002
                && !(a == 0x2001 && (b <= 0x1ff || b == 0xdb8))
                && a != 0x3fff
        }
    }
}
fn check(url: &Url) -> Result<&str, String> {
    let host = url.domain().ok_or("仅允许公共域名")?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !host.contains('.')
        || host.ends_with('.')
        || [".local", ".internal", ".localhost", ".home.arpa"]
            .iter()
            .any(|tail| host.ends_with(tail))
    {
        return Err("仅允许标准 HTTPS 公共网页".into());
    }
    Ok(host)
}
async fn fetch(mut url: Url, json_only: bool) -> Result<(Url, String), String> {
    for _ in 0..5 {
        let host = check(&url)?;
        let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host, 443))
            .await
            .map_err(|_| "域名解析失败")?
            .collect();
        if addresses.is_empty() || addresses.iter().any(|a| !public_ip(a.ip())) {
            return Err("该地址不属于公共网络".into());
        }
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(host, &addresses)
            .timeout(Duration::from_secs(9))
            .user_agent("Hourchord/1.0")
            .build()
            .map_err(|_| "网络初始化失败")?;
        let mut resp = client
            .get(url.clone())
            .send()
            .await
            .map_err(|_| "网络请求失败，请检查网络或重试")?;
        if resp.status().is_redirection() {
            let dest = resp
                .headers()
                .get("location")
                .and_then(|x| x.to_str().ok())
                .ok_or("无效跳转")?;
            let next = url.join(dest).map_err(|_| "地址不合法")?;
            if json_only && next.host_str() != url.host_str() {
                return Err("天气服务返回意外跳转".into());
            }
            url = next;
            continue;
        }
        if !resp.status().is_success() {
            return Err(format!("来源返回 HTTP {}", resp.status().as_u16()));
        }
        let mime = resp
            .headers()
            .get("content-type")
            .and_then(|h| h.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !(if json_only {
            mime.contains("application/json")
        } else {
            mime.starts_with("text/html") || mime.starts_with("text/plain") || mime.contains("xml")
        }) {
            return Err("不支持此网页类型".into());
        }
        let mut buf = vec![];
        while let Some(block) = resp.chunk().await.map_err(|_| "读取中断")? {
            if buf.len() + block.len() > 2 * 1024 * 1024 {
                return Err("网页超过 2 MiB".into());
            }
            buf.extend_from_slice(&block);
        }
        let encoding = if mime.contains("gbk") || mime.contains("gb2312") {
            encoding_rs::GBK
        } else {
            encoding_rs::UTF_8
        };
        return Ok((url, encoding.decode(&buf).0.into_owned()));
    }
    Err("跳转次数过多".into())
}

#[derive(Default)]
struct Page {
    text: String,
    skip: bool,
    link: Option<(String, String)>,
    links: Vec<(String, String)>,
}
#[derive(Default)]
struct Reader(RefCell<Page>);
impl TokenSink for Reader {
    type Handle = ();
    fn process_token(&self, t: Token, _: u64) -> TokenSinkResult<()> {
        let mut p = self.0.borrow_mut();
        match t {
            Token::TagToken(t) => {
                let start = t.kind == StartTag;
                match t.name.as_ref() {
                    "script" | "style" => {
                        p.skip = start;
                        if start {
                            return TokenSinkResult::RawData(if t.name.as_ref() == "script" {
                                RawKind::ScriptData
                            } else {
                                RawKind::Rawtext
                            });
                        }
                    }
                    "p" | "br" | "article" | "div" | "h1" | "h2" | "li" => p.text.push('\n'),
                    "a" if start => {
                        let attr = |key: &str| {
                            t.attrs
                                .iter()
                                .find(|a| a.name.local.as_ref() == key)
                                .map(|a| a.value.as_ref())
                                .unwrap_or("")
                        };
                        if attr("class")
                            .split_whitespace()
                            .any(|c| matches!(c, "result__a" | "result-link"))
                        {
                            let href = attr("href");
                            if let Ok(u) = Url::parse("https://duckduckgo.com").unwrap().join(href)
                            {
                                let dest = u
                                    .query_pairs()
                                    .find(|(k, _)| k == "uddg")
                                    .map(|(_, v)| v.into_owned())
                                    .unwrap_or_else(|| u.to_string());
                                if let Ok(target) = Url::parse(&dest) {
                                    if check(&target).is_ok() && dest.len() <= 2048 {
                                        p.link = Some((dest, String::new()));
                                    }
                                }
                            }
                        }
                    }
                    "a" => {
                        if let Some(pair) = p.link.take() {
                            if p.links.len() < 8 && !pair.1.is_empty() {
                                p.links.push(pair)
                            }
                        }
                    }
                    _ => {}
                }
            }
            Token::CharacterTokens(s) if !p.skip => {
                p.text.push_str(&s);
                if let Some((_, title)) = p.link.as_mut() {
                    title.push_str(&s);
                }
            }
            _ => {}
        }
        TokenSinkResult::Continue
    }
}
fn parse(body: &str) -> Page {
    let tokenizer = Tokenizer::new(Reader::default(), Default::default());
    let input = BufferQueue::default();
    input.push_back(body.into());
    let _ = tokenizer.feed(&input);
    tokenizer.end();
    tokenizer.sink.0.into_inner()
}
fn compact(s: &str, n: usize) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(n)
        .collect()
}
fn search_order(engine: &str) -> [&'static str; 2] {
    const DDG: &str = "https://html.duckduckgo.com/html/";
    const BING: &str = "https://www.bing.com/search";
    if engine == "bing" {
        [BING, DDG]
    } else {
        [DDG, BING]
    }
}

async fn lookup(mode: String, query: String, engine: Option<String>) -> Result<Value, String> {
    if query.trim().is_empty() || query.len() > 2048 {
        return Err("请缩短查询或提供公开 HTTPS 链接".into());
    }
    if mode == "read" {
        let (url, html) = fetch(Url::parse(&query).map_err(|_| "网址无效")?, false).await?;
        let text = compact(&parse(&html).text, 12000);
        if text.len() < 20 {
            return Err("网页无可读正文，可能需要登录或脚本".into());
        }
        let host = url.host_str().unwrap_or_default();
        return Ok(
            json!({"provider":host,"text":text,"sources":[{"url":url.as_str(),"title":host}]}),
        );
    }
    if mode != "search" {
        return Err("未知联网操作".into());
    }
    let requested = match engine.as_deref() {
        Some("ddg") | Some("bing") => engine.as_deref().unwrap_or("auto"),
        _ => "auto",
    };
    let mut failures: Vec<String> = vec![];
    for (index, endpoint) in search_order(requested).into_iter().enumerate() {
        let bing = endpoint.contains("bing");
        let label = if bing { "Bing" } else { "DuckDuckGo" };
        let mut url = Url::parse(endpoint).unwrap();
        url.query_pairs_mut().append_pair("q", &query);
        if bing {
            url.query_pairs_mut().append_pair("format", "rss");
        }
        let html = match fetch(url, false).await {
            Ok((_, html)) => html,
            Err(reason) => {
                failures.push(format!("{label}：{reason}"));
                continue;
            }
        };
        let results = if bing {
            let Ok(doc) = roxmltree::Document::parse(&html) else {
                failures.push(format!("{label} 返回了无法解析的结果"));
                continue;
            };
            doc.descendants()
                .filter(|n| n.has_tag_name("item"))
                .filter_map(|node| {
                    let field = |name: &str| {
                        node.children()
                            .find(|n| n.has_tag_name(name))
                            .and_then(|c| c.text())
                    };
                    let u = Url::parse(field("link")?).ok()?;
                    check(&u).ok()?;
                    Some((
                        u.to_string(),
                        format!(
                            "{} · {}",
                            field("title")?,
                            field("description").unwrap_or("")
                        ),
                    ))
                })
                .take(8)
                .collect()
        } else {
            parse(&html).links
        };
        if !results.is_empty() {
            let sources: Vec<_> = results
                .iter()
                .map(|(url, title)| json!({"url":url,"title":compact(title,160)}))
                .collect();
            let text = results
                .iter()
                .enumerate()
                .map(|(i, (_, title))| format!("{}. {}", i + 1, compact(title, 400)))
                .collect::<Vec<_>>()
                .join("\n");
            let fallback_reason = if index == 0 { String::new() } else { failures.join("；") };
            return Ok(json!({
                "provider": label,
                "engine": if bing { "bing" } else { "ddg" },
                "requestedEngine": requested,
                "fallbackReason": fallback_reason,
                "text": text,
                "sources": sources
            }));
        }
        failures.push(format!("{label} 未返回可核实的结果"));
    }
    Err(format!(
        "公共搜索未返回可核实的结果，可能超时或被来源限制（{}）。请改用具体网页链接。",
        failures.join("；")
    ))
}
#[tauri::command]
pub async fn public_lookup(
    window: tauri::Window,
    requests: tauri::State<'_, Requests>,
    request_id: String,
    mode: String,
    query: String,
    engine: Option<String>,
) -> Result<Value, String> {
    requests
        .run(window.label(), Some(request_id), async {
            tokio::time::timeout(Duration::from_secs(22), lookup(mode, query, engine))
                .await
                .map_err(|_| "搜索超时")?
        })
        .await
}
async fn weather(city: String) -> Result<Value, String> {
    if city.trim().is_empty() || city.len() > 128 {
        return Err("请输入城市".into());
    }
    let mut geo = Url::parse("https://geocoding-api.open-meteo.com/v1/search").unwrap();
    geo.query_pairs_mut()
        .append_pair("name", city.trim())
        .append_pair("language", "zh")
        .append_pair("count", "1");
    let res: Value =
        serde_json::from_str(&fetch(geo, true).await?.1).map_err(|_| "城市查询异常")?;
    let place = &res["results"][0];
    let mut url = Url::parse("https://api.open-meteo.com/v1/forecast").unwrap();
    for key in ["latitude", "longitude"] {
        url.query_pairs_mut().append_pair(
            key,
            &place[key]
                .as_f64()
                .ok_or("未找到城市，请改用全名")?
                .to_string(),
        );
    }
    url.query_pairs_mut()
        .append_pair("timezone", "auto")
        .append_pair("forecast_days", "7")
        .append_pair(
            "daily",
            "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
        );
    let data: Value =
        serde_json::from_str(&fetch(url, true).await?.1).map_err(|_| "天气服务数据异常")?;
    if !data["daily"]["time"].is_array() {
        return Err("天气数据不可用".into());
    }
    Ok(json!({"city":place["name"],"region":place["admin1"],"daily":data["daily"]}))
}
#[tauri::command]
pub async fn calendar_weather(
    window: tauri::Window,
    requests: tauri::State<'_, Requests>,
    request_id: String,
    city: String,
) -> Result<Value, String> {
    requests
        .run(window.label(), Some(request_id), async {
            tokio::time::timeout(Duration::from_secs(18), weather(city))
                .await
                .map_err(|_| "天气查询超时")?
        })
        .await
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires public internet"]
    fn public_network_smoke() {
        tauri::async_runtime::block_on(async {
            let attempts = tokio::join!(
                lookup("read".into(),"https://example.org/".into(), None),
                lookup("search".into(),"Open Meteo documentation".into(), None),
                weather("Hangzhou".into())
            );
            for (kind, result) in [("page",&attempts.0),("search",&attempts.1),("weather",&attempts.2)] {
                println!("{kind} {:?}",result.as_ref().map(|v|v["provider"].as_str().unwrap_or("forecast")));
            }
            assert!(attempts.0.is_ok() && attempts.1.is_ok() && attempts.2.is_ok());
        });
    }
    #[test]
    fn rejects_local_and_non_https() {
        for s in [
            "http://example.org",
            "https://localhost",
            "https://user@example.org",
            "https://site.local",
            "https://example.org:8443",
            "https://127.0.0.1",
        ] {
            assert!(check(&Url::parse(s).unwrap()).is_err())
        }
        for s in [
            "127.0.0.1",
            "10.2.2.2",
            "169.254.169.254",
            "100.64.0.1",
            "::ffff:127.0.0.1",
            "fc00::1",
        ] {
            assert!(!public_ip(s.parse().unwrap()))
        }
    }
    #[test]
    fn extracts_plain_content_and_links() {
        let p=parse("<style>style_secret</style><script>script_secret</script><a class='result__a' href='//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fnews'>About &amp; <b>news</b></a>");
        assert!(!p.text.contains("secret"));
        assert_eq!(
            p.links[0],
            ("https://example.org/news".into(), "About & news".into())
        );
    }
}
