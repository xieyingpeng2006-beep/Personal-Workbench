//! Official QQ Music. Existing IPC owns window/request cancellation.
pub(super) mod browse;
mod credentials;
mod diagnostics;
mod request;
mod response;

use super::{account::read_cookie, MusicItem};
use credentials::Credentials;
use request::{Operation, Signing};
use std::{future::Future, time::Duration};

const TOTAL_BUDGET: Duration = Duration::from_secs(12);

async fn credentials(app: &tauri::AppHandle) -> Result<Option<Credentials>, String> {
    read_cookie(app, "qqmusic")
        .await
        .map_err(|_| response::error("storage", "账号配置读取失败，请检查配置文件"))?
        .map(|cookie| Credentials::parse(&cookie))
        .transpose()
}

pub(super) fn validate_cookie_format(cookie: &str) -> Result<(), String> {
    Credentials::parse(cookie).map(|_| ())
}

async fn budget<T>(
    operation: Operation,
    task: impl Future<Output = Result<T, String>>,
) -> Result<T, String> {
    tokio::time::timeout(TOTAL_BUDGET, task)
        .await
        .map_err(|_| {
            diagnostics::failure(operation, "total_budget", "timeout");
            response::error("timeout", "请求超时，请稍后重试")
        })?
}

fn may_retry(error: &str) -> bool {
    error.starts_with("[upstream_rejected]")
}

fn decoded<T>(operation: Operation, result: Result<T, String>) -> Result<T, String> {
    result.inspect_err(|error| diagnostics::failure(operation, "decode", diagnostics::kind(error)))
}

pub(super) async fn search(
    app: &tauri::AppHandle,
    keyword: &str,
) -> Result<Vec<MusicItem>, String> {
    let keyword = keyword.trim();
    if keyword.is_empty() || keyword.chars().count() > 256 {
        return Err(response::error(
            "invalid_response",
            "请输入1–256字的搜索关键词",
        ));
    }
    // The official web catalogue suppresses anonymous requests. Use the saved
    // session when available; malformed old credentials must not block public fallback.
    let auth = match credentials(app).await {
        Ok(auth) => auth,
        Err(error) if error.starts_with("[auth_required]") => None,
        Err(error) => return Err(error),
    };
    budget(Operation::Search, async {
        let params = serde_json::json!({"query":keyword,"page_num":1,"num_per_page":30,"search_type":0,
            "remoteplace":"yqq.yqq.yqq","searchid":(uuid::Uuid::new_v4().as_u128() % 10_000_000_000_000_000u128).to_string()});
        match search_with(|signing| request::call(Operation::Search, params.clone(), auth.as_ref(), signing)).await {
            Ok(rows) if !rows.is_empty() => Ok(rows),
            Err(error) if !search_can_fallback(&error) => Err(error),
            _ => {
                // Official web search currently suppresses desktop results. Its own
                // smartbox provides a bounded, real candidate list without login.
                diagnostics::failure(Operation::Search, "desktop", "using_official_suggestions");
                request::suggestions(keyword).await.and_then(|data| response::suggestions(&data))
            }
        }
    })
    .await
}

fn search_can_fallback(error: &str) -> bool {
    [
        "[upstream_rejected]",
        "[auth_required]",
        "[timeout]",
        "[network]",
        "[service]",
        "[invalid_response]",
    ]
    .iter()
    .any(|kind| error.starts_with(kind))
}

async fn search_with<F, Fut>(mut fetch: F) -> Result<Vec<MusicItem>, String>
where
    F: FnMut(Signing) -> Fut,
    Fut: Future<Output = Result<serde_json::Value, String>>,
{
    // A successful but empty gateway response can be suppression, not a genuine no-match.
    // Try one bounded legacy signature, then report the ambiguity instead of inventing songs.
    for signing in [Signing::Unsigned, Signing::LegacyZzb] {
        match fetch(signing)
            .await
            .and_then(|data| decoded(Operation::Search, response::search(&data)))
        {
            Ok(rows) if !rows.is_empty() => return Ok(rows),
            Ok(_) => diagnostics::failure(Operation::Search, signing.label(), "empty_search"),
            Err(error) if signing == Signing::Unsigned && may_retry(&error) => {}
            Err(error) => return Err(error),
        }
    }
    Err(response::error(
        "upstream_rejected",
        "未返回可用搜索结果，可能暂无匹配或接口/签名受限，请稍后重试",
    ))
}

pub(super) async fn lyric(app: &tauri::AppHandle, mid: &str) -> Result<String, String> {
    response::input_mid(mid)?;
    let credentials = credentials(app).await?;
    budget(Operation::Lyric, async {
        let params = serde_json::json!({"songMid":mid});
        let data = request::call(
            Operation::Lyric,
            params,
            credentials.as_ref(),
            Signing::Unsigned,
        )
        .await?;
        decoded(Operation::Lyric, response::lyric(&data))
    })
    .await
}

pub(super) async fn play_url(app: &tauri::AppHandle, mid: &str) -> Result<String, String> {
    response::input_mid(mid)?;
    let credentials = credentials(app).await?;
    budget(Operation::Vkey, async {
        let params = serde_json::json!({
            "guid":(uuid::Uuid::new_v4().as_u128() % 10_000_000_000u128).to_string(),
            "songmid":[mid],"songtype":[0],
            "uin":credentials.as_ref().map_or("0", |value| value.uin.as_str()),
            "loginflag":i32::from(credentials.is_some()),"platform":"20"
        });
        play_with(mid, |signing| {
            request::call(
                Operation::Vkey,
                params.clone(),
                credentials.as_ref(),
                signing,
            )
        })
        .await
    })
    .await
}

async fn play_with<F, Fut>(mid: &str, mut fetch: F) -> Result<String, String>
where
    F: FnMut(Signing) -> Fut,
    Fut: Future<Output = Result<serde_json::Value, String>>,
{
    for signing in [Signing::Unsigned, Signing::LegacyZzb] {
        match fetch(signing)
            .await
            .and_then(|data| decoded(Operation::Vkey, response::play_url(&data, mid)))
        {
            Ok(url) => return Ok(url),
            Err(error)
                if signing == Signing::Unsigned
                    && (may_retry(&error) || error.starts_with("[unavailable]")) => {}
            Err(error) => return Err(response::playback_failure(error)),
        }
    }
    Err(response::unavailable())
}

pub(super) async fn validate_account_cookie(cookie: &str) -> Result<(), String> {
    let credentials = Credentials::parse(cookie)?;
    budget(Operation::Account, async {
        let data = request::call(
            Operation::Account,
            serde_json::json!({}),
            Some(&credentials),
            Signing::Unsigned,
        )
        .await?;
        decoded(
            Operation::Account,
            response::account(&data, &credentials.uin),
        )
    })
    .await
}

pub(super) async fn membership(
    cookie: &str,
) -> Result<Option<super::account::membership::Membership>, String> {
    let auth = Credentials::parse(cookie)?;
    let data = request::call(
        Operation::Membership,
        serde_json::json!({"uin_list":[auth.uin]}),
        Some(&auth),
        Signing::Unsigned,
    )
    .await?;
    let data = response::payload(&data)?;
    Ok(super::account::membership::qqmusic(
        &data["infoMap"][&auth.uin],
    ))
}

#[cfg(test)]
mod tests;
