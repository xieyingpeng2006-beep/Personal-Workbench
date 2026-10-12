use std::{sync::OnceLock, time::Duration};
static MUSIC_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
pub(super) const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
pub(super) fn mclient() -> Result<&'static reqwest::Client, String> {
    MUSIC_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .connect_timeout(Duration::from_secs(3))
                .redirect(reqwest::redirect::Policy::none())
                .user_agent(USER_AGENT)
                .build()
                .map_err(|e| format!("创建音乐 HTTP 客户端失败: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}
