use super::super::MusicItem;
use serde_json::Value;

pub(super) fn error(kind: &str, message: &str) -> String {
    format!("[{kind}] 网易云{message}")
}

pub(super) fn status(status: reqwest::StatusCode) -> Result<(), String> {
    if status.is_success() {
        return Ok(());
    }
    let kind = match status.as_u16() {
        401 => "auth_required",
        403 => "permission",
        404 => "unavailable",
        405 | 429 => "upstream_rejected",
        _ => "service",
    };
    Err(error(
        kind,
        &format!("请求失败（HTTP {}）", status.as_u16()),
    ))
}

pub(super) fn success(data: &Value) -> Result<(), String> {
    let code = data["code"]
        .as_i64()
        .ok_or_else(|| error("invalid_response", "响应缺少有效状态码"))?;
    match code {
        200 => Ok(()),
        301 | 302 | 401 => Err(error(
            "auth_required",
            "账号未登录或已过期，请重新配置 cookie",
        )),
        403 => Err(error("permission", "拒绝访问，请检查账号权限")),
        404 => Err(error("unavailable", "内容不可用")),
        405 | 429 => Err(error(
            "upstream_rejected",
            &format!("服务暂时拒绝请求（code {code}），请稍后重试"),
        )),
        _ => Err(error("service", &format!("服务返回错误（code {code}）"))),
    }
}

pub(super) fn id(value: &Value) -> Result<String, String> {
    let parsed = value
        .as_u64()
        .or_else(|| value.as_str()?.parse::<u64>().ok());
    parsed
        .filter(|id| *id > 0)
        .map(|id| id.to_string())
        .ok_or_else(|| error("invalid_response", "响应缺少有效 ID"))
}

pub(super) fn input_id(value: &str) -> Result<String, String> {
    id(&Value::String(value.to_string())).map_err(|_| error("unavailable", "歌曲或歌单 ID 无效"))
}

fn track(song: &Value) -> Result<MusicItem, String> {
    let name = song["name"]
        .as_str()
        .filter(|name| !name.trim().is_empty())
        .ok_or_else(|| error("invalid_response", "歌曲名称缺失"))?;
    // Search/legacy playlist and modern playlist metadata use different field names.
    let artists = song.get("artists").or_else(|| song.get("ar"));
    let album = song.get("album").or_else(|| song.get("al"));
    Ok(MusicItem {
        source: "netease".into(),
        id: id(&song["id"])?,
        name: name.into(),
        artist: artists
            .and_then(Value::as_array)
            .map(|rows| {
                rows.iter()
                    .filter_map(|row| row["name"].as_str())
                    .collect::<Vec<_>>()
                    .join("/")
            })
            .unwrap_or_default(),
        album: album
            .and_then(|album| album["name"].as_str())
            .unwrap_or("")
            .into(),
        pic: album
            .and_then(|album| album["picUrl"].as_str())
            .unwrap_or("")
            .into(),
        duration_ms: song
            .get("duration")
            .or_else(|| song.get("dt"))
            .and_then(Value::as_i64)
            .filter(|duration| *duration >= 0)
            .unwrap_or(0),
        fee: song["fee"].as_i64().unwrap_or(-1),
    })
}

pub(super) fn search(data: &Value) -> Result<Vec<MusicItem>, String> {
    success(data)?;
    let result = &data["result"];
    if let Some(songs) = result["songs"].as_array() {
        return songs.iter().map(track).collect();
    }
    if result["songCount"].as_u64() == Some(0) && result["songs"].is_null() {
        return Ok(Vec::new());
    }
    Err(error("invalid_response", "搜索响应缺少歌曲列表"))
}

pub(super) fn lyric(data: &Value) -> Result<String, String> {
    success(data)?;
    if let Some(lrc) = data["lrc"]["lyric"].as_str() {
        return Ok(if lrc.trim().is_empty() {
            String::new()
        } else {
            lrc.into()
        });
    }
    if data["nolyric"].as_bool() == Some(true) || data["uncollected"].as_bool() == Some(true) {
        return Ok(String::new());
    }
    Err(error("invalid_response", "歌词响应格式异常"))
}

pub(super) fn account(data: &Value) -> Result<String, String> {
    success(data)?;
    if data.get("profile") == Some(&Value::Null) {
        return Err(error("auth_required", "cookie 无效或已过期，请重新获取"));
    }
    id(&data["profile"]["userId"])
}

pub(super) fn playlists(data: &Value) -> Result<Vec<Value>, String> {
    success(data)?;
    let rows = data["playlist"]
        .as_array()
        .ok_or_else(|| error("invalid_response", "歌单响应缺少列表"))?;
    for row in rows {
        id(&row["id"])?;
        if row["name"].as_str().is_none() || row["trackCount"].as_u64().is_none() {
            return Err(error("invalid_response", "歌单元数据格式异常"));
        }
    }
    Ok(rows.clone())
}

pub(super) fn playlist_tracks(data: &Value) -> Result<Vec<MusicItem>, String> {
    success(data)?;
    let result = data
        .get("result")
        .or_else(|| data.get("playlist"))
        .ok_or_else(|| error("invalid_response", "歌单详情缺失"))?;
    let rows = result["tracks"]
        .as_array()
        .ok_or_else(|| error("invalid_response", "歌单响应缺少歌曲列表"))?;
    rows.iter().map(track).collect()
}

pub(super) fn https_url(value: &str) -> Result<String, String> {
    let mut url =
        reqwest::Url::parse(value).map_err(|_| error("invalid_response", "播放地址格式异常"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(error("invalid_response", "播放地址协议异常"));
    }
    url.set_scheme("https")
        .map_err(|_| error("invalid_response", "播放地址协议异常"))?;
    Ok(url.into())
}

pub(super) fn playback(data: &Value) -> Result<Option<String>, String> {
    success(data)?;
    let item = data["data"]
        .as_array()
        .and_then(|items| items.first())
        .ok_or_else(|| error("invalid_response", "播放响应缺少歌曲数据"))?;
    let code = item["code"]
        .as_i64()
        .ok_or_else(|| error("invalid_response", "播放响应缺少歌曲状态码"))?;
    match code {
        200 => match item.get("url") {
            Some(Value::String(url)) if !url.trim().is_empty() => https_url(url).map(Some),
            Some(Value::Null) | Some(Value::String(_)) => Ok(None),
            _ => Err(error("invalid_response", "播放响应缺少有效地址字段")),
        },
        404 => Ok(None), // Explicitly unavailable account resource: try public outer URL.
        301 | 302 | 401 => Err(error(
            "auth_required",
            "账号未登录或已过期，请重新配置 cookie",
        )),
        403 => Err(error("permission", "账号没有该歌曲的播放权限")),
        405 | 429 => Err(error(
            "upstream_rejected",
            &format!("歌曲服务暂时拒绝请求（code {code}）"),
        )),
        _ => Err(error(
            "service",
            &format!("歌曲服务返回错误（code {code}）"),
        )),
    }
}

// Called only after playback() has validated the response and returned None.
pub(super) fn playback_missing(data: &Value) -> String {
    let code = data["data"][0]["code"].as_i64().unwrap_or_default();
    error(
        "unavailable",
        &if code == 404 {
            "服务端未提供该版本音频（歌曲 code 404，url=null）".to_string()
        } else {
            format!("服务返回空音频地址（歌曲 code {code}）")
        },
    )
}

pub(super) fn outer_url(
    status_code: reqwest::StatusCode,
    url: &str,
    content_type: Option<&str>,
) -> Result<String, String> {
    status(status_code)?;
    let parsed =
        reqwest::Url::parse(url).map_err(|_| error("invalid_response", "播放地址格式异常"))?;
    let content_type = content_type.unwrap_or("").to_ascii_lowercase();
    if content_type.contains("text/html")
        || content_type.contains("application/json")
        || (parsed.host_str() == Some("music.163.com")
            && (parsed.path().contains("404") || parsed.path().contains("/song/media/outer/url")))
    {
        return Err(error(
            "unavailable",
            "未返回可播放的音频，该歌曲可能受版权或账号权限限制",
        ));
    }
    https_url(url)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn service_rejection_is_distinct_from_account_expiry_and_does_not_succeed() {
        for code in [405, 429] {
            assert!(success(&json!({"code":code}))
                .unwrap_err()
                .starts_with("[upstream_rejected]"));
            assert!(status(reqwest::StatusCode::from_u16(code).unwrap())
                .unwrap_err()
                .starts_with("[upstream_rejected]"));
            assert!(
                playback(&json!({"code":200,"data":[{"code":code,"url":null}]}))
                    .unwrap_err()
                    .starts_with("[upstream_rejected]")
            );
        }
        assert!(
            playback(&json!({"code":200,"data":[{"code":401,"url":null}]}))
                .unwrap_err()
                .starts_with("[auth_required]")
        );
    }

    #[test]
    fn empty_address_and_explicit_missing_version_have_distinct_reasons() {
        let empty = json!({"code":200,"data":[{"code":200,"url":null}]});
        let absent = json!({"code":200,"data":[{"code":404,"url":null}]});
        assert_eq!(playback(&empty).unwrap(), None);
        assert_eq!(playback(&absent).unwrap(), None);
        assert!(playback_missing(&empty).contains("空音频地址"));
        assert!(playback_missing(&absent).contains("歌曲 code 404"));
        assert_ne!(playback_missing(&empty), playback_missing(&absent));
        assert_eq!(
            playback(&json!({"code":200,"data":[{"code":200,"url":"   "}]})).unwrap(),
            None
        );
    }

    #[test]
    fn empty_search_requires_an_explicit_valid_empty_result() {
        assert!(search(&json!({"code":200,"result":{"songs":[]}}))
            .unwrap()
            .is_empty());
        assert!(search(&json!({"code":200,"result":{"songCount":0}}))
            .unwrap()
            .is_empty());
        for data in [
            json!({"code":200}),
            json!({"code":200,"result":{"songCount":2}}),
            json!({"code":200,"result":{"songCount":0,"songs":"broken"}}),
        ] {
            assert!(search(&data)
                .err()
                .unwrap()
                .starts_with("[invalid_response]"));
        }
    }

    #[test]
    fn service_and_auth_failures_are_not_empty_results() {
        for (code, kind) in [
            (301, "auth_required"),
            (401, "auth_required"),
            (403, "permission"),
            (404, "unavailable"),
            (429, "upstream_rejected"),
            (500, "service"),
        ] {
            let data = json!({"code":code,"result":{"songs":[]},"playlist":[],"nolyric":true});
            let prefix = format!("[{kind}]");
            assert!(search(&data).err().unwrap().starts_with(&prefix));
            assert!(lyric(&data).unwrap_err().starts_with(&prefix));
            assert!(playlists(&data).unwrap_err().starts_with(&prefix));
        }
        assert!(success(&json!({"code":"200"}))
            .unwrap_err()
            .starts_with("[invalid_response]"));
    }

    #[test]
    fn tracks_require_real_ids_and_preserve_legacy_and_modern_metadata() {
        for data in [
            json!({"name":"歌"}),
            json!({"id":0,"name":"歌"}),
            json!({"id":-1,"name":"歌"}),
            json!({"id":"broken","name":"歌"}),
            json!({"id":1}),
        ] {
            assert!(track(&data).is_err());
        }
        let legacy = track(
            &json!({"id":12,"name":"歌","artists":[{"name":"甲"},{"name":"乙"}],
            "album":{"name":"专辑","picUrl":"cover"},"duration":123000,"fee":1}),
        )
        .unwrap();
        let modern = track(
            &json!({"id":"12","name":"歌","ar":[{"name":"甲"},{"name":"乙"}],
            "al":{"name":"专辑","picUrl":"cover"},"dt":123000,"fee":1}),
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(legacy).unwrap(),
            serde_json::to_value(modern).unwrap()
        );
    }

    #[test]
    fn lyrics_distinguish_explicit_absence_from_malformed_payloads() {
        for data in [
            json!({"code":200,"nolyric":true}),
            json!({"code":200,"uncollected":true}),
            json!({"code":200,"lrc":{"lyric":""}}),
        ] {
            assert_eq!(lyric(&data).unwrap(), "");
        }
        assert_eq!(
            lyric(&json!({"code":200,"lrc":{"lyric":"[00:01]歌词"}})).unwrap(),
            "[00:01]歌词"
        );
        for data in [json!({"code":200}), json!({"code":200,"lrc":{"lyric":123}})] {
            assert!(lyric(&data).unwrap_err().starts_with("[invalid_response]"));
        }
    }

    #[test]
    fn expired_accounts_differ_from_malformed_account_responses() {
        assert_eq!(
            account(&json!({"code":200,"profile":{"userId":123}})).unwrap(),
            "123"
        );
        assert!(account(&json!({"code":200,"profile":null}))
            .unwrap_err()
            .starts_with("[auth_required]"));
        assert!(account(&json!({"code":200}))
            .unwrap_err()
            .starts_with("[invalid_response]"));
        assert!(account(&json!({"code":500,"profile":null}))
            .unwrap_err()
            .starts_with("[service]"));
    }

    #[test]
    fn empty_playlists_and_tracks_require_actual_arrays() {
        assert!(playlists(&json!({"code":200,"playlist":[]}))
            .unwrap()
            .is_empty());
        assert!(playlists(&json!({"code":200})).is_err());
        assert!(
            playlists(&json!({"code":200,"playlist":[{"name":"无ID","trackCount":1}]})).is_err()
        );
        for key in ["result", "playlist"] {
            assert!(playlist_tracks(&json!({"code":200,key:{"tracks":[]}}))
                .unwrap()
                .is_empty());
        }
        assert!(playlist_tracks(&json!({"code":200,"result":{}})).is_err());
    }

    #[test]
    fn playback_validates_status_and_only_explicit_unavailability_allows_outer_fallback() {
        assert_eq!(
            playback(
                &json!({"code":200,"data":[{"code":200,"url":"http://cdn.test/audio.mp3?token=x"}]})
            )
            .unwrap(),
            Some("https://cdn.test/audio.mp3?token=x".into())
        );
        for data in [
            json!({"code":200,"data":[{"code":200,"url":null}]}),
            json!({"code":200,"data":[{"code":404,"url":null}]}),
        ] {
            assert_eq!(playback(&data).unwrap(), None);
        }
        for data in [
            json!({"code":200,"data":[]}),
            json!({"code":200,"data":[{"code":200}]}),
            json!({"code":200,"data":[{"code":200,"url":"javascript:broken"}]}),
        ] {
            assert!(playback(&data)
                .unwrap_err()
                .starts_with("[invalid_response]"));
        }
        assert!(
            playback(&json!({"code":200,"data":[{"code":500,"url":null}]}))
                .unwrap_err()
                .starts_with("[service]")
        );
        assert!(
            playback(&json!({"code":301,"data":[{"code":200,"url":"https://cdn.test/a"}]}))
                .unwrap_err()
                .starts_with("[auth_required]")
        );
    }

    #[test]
    fn outer_resources_reject_error_pages_without_guessing_vip_entitlement() {
        use reqwest::StatusCode;
        assert_eq!(
            outer_url(StatusCode::OK, "http://cdn.test/a.mp3", Some("audio/mpeg")).unwrap(),
            "https://cdn.test/a.mp3"
        );
        for (status, url, mime) in [
            (StatusCode::NOT_FOUND, "https://cdn.test/a", None),
            (StatusCode::OK, "https://music.163.com/404", None),
            (
                StatusCode::OK,
                "https://cdn.test/a",
                Some("text/html; charset=utf-8"),
            ),
            (
                StatusCode::OK,
                "https://music.163.com/song/media/outer/url?id=1",
                None,
            ),
        ] {
            assert!(outer_url(status, url, mime)
                .unwrap_err()
                .starts_with("[unavailable]"));
        }
        assert!(
            outer_url(StatusCode::SERVICE_UNAVAILABLE, "https://cdn.test/a", None)
                .unwrap_err()
                .starts_with("[service]")
        );
    }

    #[test]
    fn input_ids_cannot_inject_url_or_form_parameters() {
        assert_eq!(input_id("123").unwrap(), "123");
        for id in ["0", "-1", "1&cookie=secret", "[1,2]", ""] {
            assert!(input_id(id).is_err());
        }
    }
}
