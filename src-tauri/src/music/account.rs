use tauri::Manager;
static COOKIE_WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());
pub(super) fn cookie_file(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| format!("配置目录不可用: {e}"))?
        .join("music.cookie"))
}

pub(super) fn parse_cookie_map(raw: &str) -> Result<serde_json::Value, String> {
    let text = raw.trim();
    if text.is_empty() {
        return Ok(serde_json::json!({}));
    }
    if text.starts_with('{') || text.starts_with('[') {
        let value: serde_json::Value =
            serde_json::from_str(text).map_err(|_| "账号配置格式损坏，请修复配置文件")?;
        if !value.is_object() {
            return Err("账号配置必须是 JSON 对象".into());
        }
        Ok(value)
    } else {
        Ok(serde_json::json!({ "netease": text }))
    }
}

pub(super) fn read_cookie_map(app: &tauri::AppHandle) -> Result<serde_json::Value, String> {
    let raw = crate::files::read_optional(&cookie_file(app)?)?.unwrap_or_default();
    parse_cookie_map(&raw)
}

pub(super) fn read_cookie(
    app: &tauri::AppHandle,
    platform: &str,
) -> Result<Option<String>, String> {
    let map = read_cookie_map(app)?;
    let Some(value) = map[platform]
        .as_str()
        .map(str::trim)
        .filter(|v| !v.is_empty())
    else {
        return Ok(None);
    };
    Ok(Some(if platform != "netease" || value.contains('=') {
        value.to_string()
    } else {
        format!("MUSIC_U={value}")
    }))
}

pub(super) async fn set_music_cookie_impl(
    app: tauri::AppHandle,
    platform: String,
    cookie: String,
) -> Result<(), String> {
    let path = cookie_file(&app)?;
    let is_qqmusic = platform == "qqmusic";
    save_cookie_with(&path, &platform, &cookie, |candidate| async move {
        if is_qqmusic {
            super::qqmusic::validate_account_cookie(&candidate).await
        } else {
            super::netease::validate_account_cookie(&candidate).await
        }
    })
    .await
}

fn invalid_cookie() -> String {
    "[auth_required] Cookie 无效，请检查账号凭证".into()
}

fn candidate_cookie(platform: &str, cookie: &str) -> Result<String, String> {
    if !matches!(platform, "netease" | "kugou" | "qqmusic") {
        return Err("[unsupported] 未知音源".into());
    }
    let cookie = cookie.trim();
    if cookie.is_empty() {
        return Ok(String::new());
    }
    if cookie.len() > 16384 || cookie.bytes().any(|byte| !(32..=126).contains(&byte)) {
        return Err(invalid_cookie());
    }
    if platform == "qqmusic" {
        super::qqmusic::validate_cookie_format(cookie)?;
        return Ok(cookie.into());
    }
    let bare_token = cookie.trim_end_matches('=');
    if platform == "netease"
        && !cookie.starts_with("MUSIC_U=")
        && !bare_token.contains('=')
        && !cookie.contains(';')
    {
        if bare_token.is_empty()
            || !bare_token
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.%+/".contains(&byte))
            || bare_token.bytes().all(|byte| byte.is_ascii_digit())
        {
            return Err(invalid_cookie());
        }
        return Ok(format!("MUSIC_U={cookie}"));
    }
    let mut music_u = None;
    for pair in cookie
        .split(';')
        .map(str::trim)
        .filter(|pair| !pair.is_empty())
    {
        let (name, value) = pair.split_once('=').ok_or_else(invalid_cookie)?;
        if name.is_empty()
            || !name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
            || value.is_empty()
        {
            return Err(invalid_cookie());
        }
        if name == "MUSIC_U"
            && (music_u.replace(value).is_some() || value.bytes().all(|byte| byte.is_ascii_digit()))
        {
            return Err(invalid_cookie());
        }
    }
    if platform == "netease" && music_u.is_none() {
        return Err(invalid_cookie());
    }
    if platform == "kugou" {
        // No reliable account verifier exists in the supported legacy Kugou adapter.
        // A syntactically valid cookie or tracking token must never imply login.
        return Err("[unsupported] 暂无法可靠验证酷狗账号，未保存，请使用网易云账号".into());
    }
    Ok(cookie.into())
}

async fn save_cookie_with<F, Fut>(
    path: &std::path::Path,
    platform: &str,
    cookie: &str,
    verify: F,
) -> Result<(), String>
where
    F: FnOnce(String) -> Fut,
    Fut: std::future::Future<Output = Result<(), String>>,
{
    let candidate = candidate_cookie(platform, cookie)?;
    // Validation uses only the candidate, without reading or overwriting stored credentials.
    if !candidate.is_empty() {
        verify(candidate.clone()).await?;
    }
    commit_cookie(path, platform, &candidate).map_err(|error| format!("[storage] {error}"))
}

fn commit_cookie(path: &std::path::Path, platform: &str, cookie: &str) -> Result<(), String> {
    let _guard = COOKIE_WRITE.lock().map_err(|_| "账号配置状态不可用")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let raw = crate::files::read_optional(path)?.unwrap_or_default();
    let mut map = parse_cookie_map(&raw)?;
    map[platform] = cookie.into();
    crate::files::atomic_write(
        path,
        serde_json::to_string(&map)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )
}

pub(super) fn has_music_cookie_impl(
    app: tauri::AppHandle,
    platform: String,
) -> Result<bool, String> {
    Ok(read_cookie(&app, &platform)?.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static NEXT: AtomicUsize = AtomicUsize::new(0);
    struct Fixture(std::path::PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "wb-cookie-test-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::SeqCst)
            ));
            std::fs::create_dir(&path).unwrap();
            std::fs::write(
                path.join("music.cookie"),
                br#"{"netease":"old-test-only","kugou":"old-kugou"}"#,
            )
            .unwrap();
            Self(path)
        }
        fn path(&self) -> std::path::PathBuf {
            self.0.join("music.cookie")
        }
        fn read(&self) -> Vec<u8> {
            std::fs::read(self.path()).unwrap()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            std::fs::remove_file(self.path()).unwrap();
            std::fs::remove_dir(&self.0).unwrap();
        }
    }

    #[test]
    fn invalid_input_never_verifies_or_changes_old_file() {
        let fixture = Fixture::new();
        let old = fixture.read();
        tauri::async_runtime::block_on(async {
            for platform in ["netease", "kugou"] {
                for cookie in [
                    "123456",
                    "乱码",
                    "abc\r\nHeader: bad",
                    "MUSIC_U=",
                    "MUSIC_U=123456",
                ] {
                    let error = save_cookie_with(&fixture.path(), platform, cookie, |_| async {
                        panic!("invalid input reached network")
                    })
                    .await
                    .unwrap_err();
                    assert!(error.starts_with("[auth_required]"));
                    assert_eq!(fixture.read(), old);
                }
            }
            for cookie in ["tracking=value", "MUSIC_U=abc; MUSIC_U=def"] {
                assert!(
                    save_cookie_with(&fixture.path(), "netease", cookie, |_| async {
                        panic!("missing token reached network")
                    })
                    .await
                    .is_err()
                );
                assert_eq!(fixture.read(), old);
            }
        });
    }

    #[test]
    fn normalizes_raw_and_complete_netease_tokens_without_guessing_authentication() {
        assert_eq!(
            candidate_cookie("netease", "test-only==").unwrap(),
            "MUSIC_U=test-only=="
        );
        assert_eq!(
            candidate_cookie("netease", "MUSIC_U=test-only==; _csrf=abc").unwrap(),
            "MUSIC_U=test-only==; _csrf=abc"
        );
        assert!(candidate_cookie("netease", "MUSIC_U=").is_err());
        assert!(candidate_cookie("netease", "tracking=value").is_err());
    }

    #[test]
    fn failed_identity_timeout_or_service_validation_preserves_exact_file() {
        let fixture = Fixture::new();
        let old = fixture.read();
        tauri::async_runtime::block_on(async {
            for kind in [
                "auth_required",
                "timeout",
                "service",
                "network",
                "invalid_response",
            ] {
                let failure = format!("[{kind}] test failure");
                let error =
                    save_cookie_with(&fixture.path(), "netease", "test-only-token", |_| async {
                        Err(failure.clone())
                    })
                    .await
                    .unwrap_err();
                assert_eq!(error, failure);
                assert_eq!(fixture.read(), old);
            }
        });
    }

    #[test]
    fn verified_cookie_commits_normalized_candidate_and_preserves_other_platform() {
        let fixture = Fixture::new();
        tauri::async_runtime::block_on(async {
            save_cookie_with(
                &fixture.path(),
                "netease",
                "  test-only-token  ",
                |candidate| async move {
                    assert_eq!(candidate, "MUSIC_U=test-only-token");
                    // Verifying does not hold the file-write mutex.
                    drop(COOKIE_WRITE.lock().unwrap());
                    Ok(())
                },
            )
            .await
            .unwrap();
        });
        let data: serde_json::Value = serde_json::from_slice(&fixture.read()).unwrap();
        assert_eq!(data["netease"], "MUSIC_U=test-only-token");
        assert_eq!(data["kugou"], "old-kugou");
        assert_eq!(std::fs::read_dir(&fixture.0).unwrap().count(), 1);
    }

    #[test]
    fn clearing_accounts_does_not_require_network_including_kugou() {
        let fixture = Fixture::new();
        tauri::async_runtime::block_on(async {
            for platform in ["netease", "kugou"] {
                save_cookie_with(&fixture.path(), platform, "", |_| async {
                    panic!("clear tried network")
                })
                .await
                .unwrap();
            }
        });
        let data: serde_json::Value = serde_json::from_slice(&fixture.read()).unwrap();
        assert_eq!(data["netease"], "");
        assert_eq!(data["kugou"], "");
    }

    #[test]
    fn syntactically_valid_kugou_cookie_is_not_an_authenticated_account() {
        let fixture = Fixture::new();
        let old = fixture.read();
        tauri::async_runtime::block_on(async {
            let error =
                save_cookie_with(&fixture.path(), "kugou", "tracking=test-only", |_| async {
                    panic!("kugou sent to netease")
                })
                .await
                .unwrap_err();
            assert!(error.starts_with("[unsupported]"));
            assert_eq!(fixture.read(), old);
        });
    }

    #[test]
    fn corrupt_config_is_preserved_even_after_successful_validation() {
        let fixture = Fixture::new();
        std::fs::write(fixture.path(), "{broken").unwrap();
        tauri::async_runtime::block_on(async {
            let error = save_cookie_with(&fixture.path(), "netease", "test-only", |_| async {
                Ok(())
            })
            .await
            .unwrap_err();
            assert!(error.starts_with("[storage]"));
            assert_eq!(fixture.read(), b"{broken");
        });
    }

    #[test]
    fn qqmusic_validation_failure_preserves_file_and_success_preserves_other_accounts() {
        let fixture = Fixture::new();
        let old = fixture.read();
        tauri::async_runtime::block_on(async {
            for kind in [
                "auth_required",
                "unsupported",
                "timeout",
                "network",
                "service",
                "invalid_response",
            ] {
                let failure = format!("[{kind}] QQ validation fixture");
                let error = save_cookie_with(
                    &fixture.path(),
                    "qqmusic",
                    "uin=123456; qqmusic_key=test-secret",
                    |_| async { Err(failure.clone()) },
                )
                .await
                .unwrap_err();
                assert_eq!(error, failure);
                assert_eq!(fixture.read(), old);
            }
            save_cookie_with(
                &fixture.path(),
                "qqmusic",
                "uin=123456; qqmusic_key=test-secret",
                |candidate| async move {
                    assert!(candidate.starts_with("uin=123456"));
                    drop(COOKIE_WRITE.lock().unwrap());
                    Ok(())
                },
            )
            .await
            .unwrap();
            let saved: serde_json::Value = serde_json::from_slice(&fixture.read()).unwrap();
            assert_eq!(saved["netease"], "old-test-only");
            assert_eq!(saved["kugou"], "old-kugou");
            assert_eq!(saved["qqmusic"], "uin=123456; qqmusic_key=test-secret");
            save_cookie_with(&fixture.path(), "qqmusic", "", |_| async {
                panic!("QQ clear tried network")
            })
            .await
            .unwrap();
            let cleared: serde_json::Value = serde_json::from_slice(&fixture.read()).unwrap();
            assert_eq!(cleared["qqmusic"], "");
            assert_eq!(cleared["netease"], saved["netease"]);
        });
    }

    #[test]
    fn invalid_qqmusic_cookie_never_reaches_verifier_or_mutates_file() {
        let fixture = Fixture::new();
        let old = fixture.read();
        tauri::async_runtime::block_on(async {
            for candidate in [
                "tracking=value",
                "uin=123456",
                "uin=123456; qqmusic_key=test-secret\r\nHeader: bad",
            ] {
                assert!(
                    save_cookie_with(&fixture.path(), "qqmusic", candidate, |_| async {
                        panic!("invalid QQ input reached network")
                    })
                    .await
                    .is_err()
                );
                assert_eq!(fixture.read(), old);
            }
        });
    }

    #[test]
    fn real_http_validation_failures_preserve_file_and_success_commits() {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
            time::{Duration, Instant},
        };
        for (status, body, delay, kind) in [
            (
                "200 OK",
                r#"{"code":200,"profile":null}"#,
                0,
                Some("auth_required"),
            ),
            (
                "401 Unauthorized",
                r#"{"code":401}"#,
                0,
                Some("auth_required"),
            ),
            (
                "503 Service Unavailable",
                "test-only-private-body",
                0,
                Some("service"),
            ),
            ("200 OK", "broken-json", 0, Some("invalid_response")),
            (
                "200 OK",
                r#"{"code":200,"profile":{"userId":123}}"#,
                400,
                Some("timeout"),
            ),
            (
                "200 OK",
                r#"{"code":200,"profile":{"userId":123}}"#,
                0,
                None,
            ),
        ] {
            let fixture = Fixture::new();
            let old = fixture.read();
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            listener.set_nonblocking(true).unwrap();
            let server = std::thread::spawn(move || {
                let deadline = Instant::now() + Duration::from_secs(3);
                let mut stream = loop {
                    match listener.accept() {
                        Ok((stream, _)) => break stream,
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            assert!(Instant::now() < deadline);
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        Err(error) => panic!("{error}"),
                    }
                };
                stream.set_nonblocking(false).unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                }
                std::thread::sleep(Duration::from_millis(delay));
                let _ = write!(stream,"HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
            });
            let result = tauri::async_runtime::block_on(save_cookie_with(
                &fixture.path(),
                "netease",
                "test-only-token",
                |candidate| async move {
                    super::super::netease::validate_account_request(
                        super::super::http::mclient()?
                            .get(format!("http://{address}/"))
                            .header("Cookie", candidate)
                            .timeout(Duration::from_millis(if delay > 0 { 100 } else { 2000 })),
                    )
                    .await
                },
            ));
            server.join().unwrap();
            if let Some(kind) = kind {
                let error = result.unwrap_err();
                assert!(error.starts_with(&format!("[{kind}]")), "{error}");
                assert!(!error.contains("test-only-private-body"));
                assert_eq!(fixture.read(), old);
            } else {
                result.unwrap();
                let data: serde_json::Value = serde_json::from_slice(&fixture.read()).unwrap();
                assert_eq!(data["netease"], "MUSIC_U=test-only-token");
            }
        }
    }
}
