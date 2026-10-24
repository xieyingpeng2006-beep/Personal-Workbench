//! Public artist biography from Kugou's own PC catalogue. No script execution.
use super::http::mclient;
use html5ever::tokenizer::{BufferQueue, StartTag, Token, TokenSink, TokenSinkResult, Tokenizer};
use std::{
    cell::{Cell, RefCell},
    time::Duration,
};

fn invalid() -> String {
    "[invalid_response] 酷狗歌手简介格式异常，请稍后重试".into()
}

fn biography(body: &str, id: &str) -> Result<String, String> {
    // The page includes a numeric identity independently of the requested URL.
    let identity = body
        .split_once("var singerID = '")
        .and_then(|(_, s)| s.split_once('\''))
        .map(|(id, _)| id)
        .ok_or_else(invalid)?;
    if identity != id {
        return Err(invalid());
    }
    #[derive(Default)]
    struct Profile {
        depth: Cell<usize>,
        text: RefCell<String>,
    }
    impl TokenSink for Profile {
        type Handle = ();
        fn process_token(&self, token: Token, _: u64) -> TokenSinkResult<()> {
            match token {
                Token::TagToken(tag) => {
                    if tag.name.as_ref() == "div" {
                        if tag.kind == StartTag {
                            if self.depth.get() > 0
                                || tag.attrs.iter().any(|a| {
                                    a.name.local.as_ref() == "id" && a.value.as_ref() == "profile"
                                })
                            {
                                self.depth.set(self.depth.get() + 1);
                            }
                        } else {
                            self.depth.set(self.depth.get().saturating_sub(1));
                        }
                    }
                    if self.depth.get() > 0 && matches!(tag.name.as_ref(), "p" | "br") {
                        self.text.borrow_mut().push('\n');
                    }
                }
                Token::CharacterTokens(text) if self.depth.get() > 0 => {
                    self.text.borrow_mut().push_str(&text)
                }
                _ => {}
            }
            TokenSinkResult::Continue
        }
    }
    let parser = Tokenizer::new(Profile::default(), Default::default());
    let input = BufferQueue::default();
    input.push_back(body.into());
    let _ = parser.feed(&input);
    parser.end();
    Ok(parser
        .sink
        .text
        .into_inner()
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

pub(super) async fn load(id: &str) -> Result<String, String> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid());
    }
    tokio::time::timeout(Duration::from_secs(8), async {
        let mut r = mclient()?
            .get(format!(
                "https://pc.service.kugou.com/yueku/v8/singer/home/{id}-0-2-z.html"
            ))
            .send()
            .await
            .map_err(|_| "[network] 酷狗歌手简介读取失败".to_string())?;
        if !r.status().is_success() {
            return Err("[upstream_rejected] 酷狗歌手简介暂不可用".into());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = r.chunk().await.map_err(|_| invalid())? {
            if bytes.len() + chunk.len() > 2 * 1024 * 1024 {
                return Err(invalid());
            }
            bytes.extend_from_slice(&chunk);
        }
        biography(std::str::from_utf8(&bytes).map_err(|_| invalid())?, id)
    })
    .await
    .map_err(|_| "[timeout] 酷狗歌手简介读取超时".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn extracts_complete_profile_and_checks_identity() {
        let html = "<p id='shortIntro'>short...</p><div id='profile'><p>A &amp; B<br>C</p><div>更多</div></div><p>unrelated</p><script>var singerID = '7016';</script>";
        assert_eq!(biography(html, "7016").unwrap(), "A & B\nC\n更多");
        assert!(biography(html, "7220").is_err());
        assert!(biography("challenge page", "7016").is_err());
    }
}
