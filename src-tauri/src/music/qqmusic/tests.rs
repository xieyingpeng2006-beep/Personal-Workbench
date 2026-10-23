use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
};

fn reply(data: Value) -> Value {
    json!({"code":0,"req_0":{"code":0,"data":data}})
}

#[test]
fn official_suggestions_keep_real_identity_and_do_not_fabricate_vip_or_duration() {
    let data = json!({"code":0,"data":{"song":{"itemlist":[{"mid":"003aAYrm3GE0Ac","name":"稻香","singer":"周杰伦"}]}}});
    let rows = response::suggestions(&data).unwrap();
    assert_eq!(rows[0].id, "003aAYrm3GE0Ac");
    assert_eq!(rows[0].fee, -1);
    assert_eq!(rows[0].duration_ms, 0);
    assert!(
        response::suggestions(&json!({"code":0,"data":{"song":{"itemlist":[]}}}))
            .unwrap()
            .is_empty()
    );
    assert!(response::suggestions(&json!({"code":0,"data":{}})).is_err());
    assert!(response::suggestions(
        &json!({"code":0,"data":{"song":{"itemlist":[{"name":"fake"}]}}})
    )
    .is_err());
}

#[test]
fn desktop_search_comm_matches_official_web_release_without_credentials() {
    let envelope = request::envelope(Operation::Search, json!({"query":"test"}), None);
    assert_eq!(envelope["comm"]["ct"], 24);
    assert_eq!(envelope["comm"]["cv"], 4747474);
    assert_eq!(envelope["req_0"]["method"], "DoSearchForQQMusicDesktop");
    assert!(envelope["comm"].get("authst").is_none());
}

#[test]
#[ignore = "explicit anonymous official suggestion network check"]
fn official_suggestions_live_smoke() {
    tauri::async_runtime::block_on(async {
        let data = request::suggestions("稻香").await.unwrap();
        let rows = response::suggestions(&data).unwrap();
        assert!(!rows.is_empty());
        assert!(rows.iter().any(|song| song.name.contains("稻香")));
        println!(
            "anonymous QQ official suggestions: {} real candidates",
            rows.len()
        );
    });
}
fn search_reply() -> Value {
    reply(
        json!({"code":0,"body":{"song":{"list":[{"mid":"0039MnYb0qxYhV","name":"测试歌曲","singer":[{"name":"歌手甲"},{"name":"歌手乙"}],"album":{"mid":"004Abc","name":"专辑"},"interval":215,"pay":{"pay_play":1}}]}}}),
    )
}
fn playback(purl: Value) -> Value {
    reply(
        json!({"sip":["http://isure.stream.qqmusic.qq.com/"],"midurlinfo":[{"songmid":"0039MnYb0qxYhV","purl":purl,"pneedbuy":0}]}),
    )
}

#[test]
fn search_maps_mid_metadata_milliseconds_and_explicit_access() {
    let rows = response::search(&search_reply()).unwrap();
    assert_eq!(rows.len(), 1);
    let song = &rows[0];
    assert_eq!(song.source, "qqmusic");
    assert_eq!(song.id, "0039MnYb0qxYhV");
    assert_eq!(song.name, "测试歌曲");
    assert_eq!(song.artist, "歌手甲/歌手乙");
    assert_eq!(song.album, "专辑");
    assert!(song.pic.ends_with("004Abc.jpg"));
    assert_eq!(song.duration_ms, 215000);
    assert_eq!(song.fee, 1);
}

#[test]
fn search_distinguishes_empty_list_missing_fields_and_invalid_metadata() {
    assert!(
        response::search(&reply(json!({"body":{"song":{"list":[]}}})))
            .unwrap()
            .is_empty()
    );
    for data in [
        reply(json!({})),
        reply(json!({"body":{"song":{"list":null}}})),
        json!({"req_0":{"code":0,"data":{}}}),
    ] {
        assert!(response::search(&data)
            .err()
            .unwrap()
            .starts_with("[invalid_response]"));
    }
    for field in ["mid", "name", "interval"] {
        let mut data = search_reply();
        data["req_0"]["data"]["body"]["song"]["list"][0][field] = json!(-1);
        assert!(response::search(&data).is_err());
    }
    for mid in ["", "../song", "a?cookie=private", "歌曲"] {
        assert!(response::input_mid(mid).is_err());
    }
}

#[test]
fn checks_http_top_module_and_nested_codes_independently() {
    for (status, kind) in [
        (401, "auth_required"),
        (403, "permission"),
        (404, "unavailable"),
        (429, "upstream_rejected"),
        (500, "service"),
    ] {
        assert!(
            response::http_status(reqwest::StatusCode::from_u16(status).unwrap())
                .unwrap_err()
                .starts_with(&format!("[{kind}]"))
        );
    }
    for path in [
        vec!["code"],
        vec!["req_0", "code"],
        vec!["req_0", "data", "code"],
    ] {
        let mut data = reply(json!({"code":0}));
        let mut target = &mut data;
        for key in path {
            target = &mut target[key];
        }
        *target = json!(2000);
        assert!(response::payload(&data)
            .unwrap_err()
            .starts_with("[upstream_rejected]"));
    }
    let mut data = reply(json!({}));
    data["req_0"]["code"] = json!(1000);
    assert!(response::payload(&data)
        .unwrap_err()
        .starts_with("[auth_required]"));
}

#[test]
fn parses_base64_and_plain_lrc_with_entities_and_zero_timestamp() {
    let lrc = "[00:00.00]你好 &amp; 世界&#10;[00:01.25]第二句";
    for text in [lrc.to_string(), STANDARD.encode(lrc.as_bytes())] {
        assert_eq!(
            response::lyric(&reply(json!({"lyric":text}))).unwrap(),
            "[00:00.00]你好 & 世界\n[00:01.25]第二句"
        );
    }
    assert_eq!(
        response::lyric(&reply(json!({"lyric":"&#91;00:00.00&#93;Hello"}))).unwrap(),
        "[00:00.00]Hello"
    );
}

#[test]
fn no_lyrics_is_normal_but_corrupt_or_encrypted_lyrics_are_errors() {
    assert_eq!(response::lyric(&reply(json!({"lyric":"  "}))).unwrap(), "");
    assert_eq!(
        response::lyric(&reply(json!({"nolyric":true}))).unwrap(),
        ""
    );
    for data in [
        json!({}),
        json!({"lyric":"%%%bad%%%"}),
        json!({"lyric":STANDARD.encode([0xff,0xfe])}),
        json!({"lyric":"[00:00]bad&#0;"}),
        json!({"lyric":"x".repeat(1024*1024+1)}),
    ] {
        assert!(response::lyric(&reply(data))
            .unwrap_err()
            .starts_with("[invalid_response]"));
    }
}

#[test]
fn empty_vkey_is_unavailable_and_never_a_successful_url() {
    for value in [Value::Null, json!(""), json!("   ")] {
        let error = response::play_url(&playback(value), "0039MnYb0qxYhV").unwrap_err();
        assert!(error.starts_with("[unavailable]"));
        assert!(error.contains("未取得完整播放地址，请在官方平台查看歌曲权限或稍后重试"));
    }
    assert!(response::play_url(&reply(json!({"midurlinfo":[]})), "mid")
        .unwrap_err()
        .starts_with("[unavailable]"));
    assert!(response::play_url(&playback(json!(42)), "0039MnYb0qxYhV")
        .unwrap_err()
        .starts_with("[invalid_response]"));
}

#[test]
fn vkey_validates_identity_pay_flags_and_https_cdn() {
    let valid = playback(json!("C400test.m4a?vkey=private-key&uin=123456"));
    let url = response::play_url(&valid, "0039MnYb0qxYhV").unwrap();
    assert_eq!(
        url,
        "https://isure.stream.qqmusic.qq.com/C400test.m4a?vkey=private-key&uin=123456"
    );
    assert!(response::play_url(&valid, "anotherMid").is_err());
    let mut data = valid;
    data["req_0"]["data"]["midurlinfo"][0]["pneedbuy"] = json!(1);
    assert!(response::play_url(&data, "0039MnYb0qxYhV")
        .unwrap_err()
        .starts_with("[unavailable]"));
}

#[test]
fn rejects_error_pages_foreign_hosts_and_credential_injected_urls() {
    for url in [
        "//evil.example/a.mp3",
        "https://evil.example/a.mp3",
        "https://qq.com.evil.example/a.mp3",
        "javascript:alert(1)",
        "https://name:password@stream.qq.com/a.mp3",
        "https://stream.qq.com:444/a.mp3",
        "error.html",
        "a.mp3#fragment",
        "a\\b.mp3",
    ] {
        let error = response::play_url(&playback(json!(url)), "0039MnYb0qxYhV").unwrap_err();
        assert!(error.starts_with("[invalid_response]"));
        assert!(!error.contains("password"));
    }
}

#[test]
fn cookie_requires_consistent_identity_and_key_without_header_injection() {
    for cookie in [
        "",
        "tracking=value",
        "uin=123456",
        "qqmusic_key=test-secret",
        "uin=0; qqmusic_key=test-secret",
        "uin=123456; qqmusic_key=12345678",
        "uin=123456; qqmusic_key=one-secret; qqmusic_key=two-secret",
        "uin=123456; wxuin=987654; qqmusic_key=test-secret",
        "uin=123456; qqmusic_key=one-secret; qm_keyst=two-secret",
        "uin=123456; qqmusic_key=test-secret\r\nInjected: bad",
        "uin=123456; qqmusic_key=test-secret; tmeLoginType=99",
    ] {
        assert!(Credentials::parse(cookie)
            .err()
            .unwrap()
            .starts_with("[auth_required]"));
    }
    let qq = Credentials::parse("uin=o00123456; qqmusic_key=test-secret; qm_keyst=test-secret;")
        .unwrap();
    assert_eq!(qq.uin, "123456");
    assert_eq!(qq.login_type, "2");
    let wx = Credentials::parse("wxuin=123456; musickey=W_X_test-secret").unwrap();
    assert_eq!(wx.login_type, "1");
    assert_ne!(wx.gtk(), qq.gtk());
}

#[test]
fn account_never_accepts_nickname_only_anonymous_or_mismatched_identity() {
    let current =
        json!({"info":{"retCode":0,"nick":"test profile","logo":"https://y.qq.com/test-avatar"}});
    assert!(response::account(&reply(current.clone()), "123456").is_ok());
    let mut failed = current.clone();
    failed["info"]["retCode"] = 1.into();
    assert!(response::account(&reply(failed), "123456").is_err());
    let mut mismatch = current;
    mismatch["info"]["uin"] = "654321".into();
    assert!(response::account(&reply(mismatch), "123456").is_err());
    assert!(
        response::account(&reply(json!({"info":{"nick":"public profile"}})), "123456")
            .unwrap_err()
            .starts_with("[unsupported]")
    );
    assert!(response::account(&reply(json!({"info":{"uin":0}})), "123456").is_err());
    assert!(
        response::account(&reply(json!({"info":{"uin":"654321"}})), "123456")
            .unwrap_err()
            .starts_with("[auth_required]")
    );
    assert!(response::account(&reply(json!({"info":{"uin":123456}})), "123456").is_ok());
    assert!(
        response::account(&json!({"code":0,"req_0":{"code":1000}}), "123456")
            .unwrap_err()
            .starts_with("[auth_required]")
    );
}

#[test]
fn signed_request_uses_the_exact_transmitted_bytes_and_shared_client() {
    assert_eq!(
        request::legacy_sign("{}"),
        "zzb54b0bca3tbwb1hw2zskxzu8buwbpq83199399"
    );
    let credentials = Credentials::parse("uin=123456; qqmusic_key=test-secret").unwrap();
    let request = request::build(
        Operation::Search,
        json!({"query":"中文 搜索"}),
        Some(&credentials),
        Signing::LegacyZzb,
    )
    .unwrap()
    .build()
    .unwrap();
    let body = std::str::from_utf8(request.body().unwrap().as_bytes().unwrap()).unwrap();
    assert_eq!(request.url().host_str(), Some("u.y.qq.com"));
    assert_eq!(request.url().path(), "/cgi-bin/musics.fcg");
    assert_eq!(
        request
            .url()
            .query_pairs()
            .find(|(key, _)| key == "sign")
            .unwrap()
            .1,
        request::legacy_sign(body)
    );
    let data: Value = serde_json::from_str(body).unwrap();
    assert_eq!(data["comm"]["authst"], "test-secret");
    assert_eq!(data["comm"]["uin"], "123456");
    assert_eq!(data["req_0"]["param"]["query"], "中文 搜索");
    assert_eq!(request.headers()["cookie"], credentials.cookie);
    assert_eq!(request.timeout(), Some(&Duration::from_secs(5)));
    assert!(std::ptr::eq(
        crate::music::http::mclient().unwrap(),
        crate::music::http::mclient().unwrap()
    ));
}

#[test]
fn vkey_uses_server_resolved_filename_instead_of_guessing_media_mid() {
    let data = request::envelope(
        Operation::Vkey,
        json!({"songmid":["mid"],"songtype":[0],"uin":"0","loginflag":0}),
        None,
    );
    assert_eq!(data["req_0"]["method"], "CgiGetVkey");
    assert_eq!(data["comm"]["ct"], 19);
    assert!(data["req_0"]["param"].get("filename").is_none());
    assert!(data["comm"].get("authst").is_none());
}

#[test]
fn diagnostics_never_echo_credentials_keywords_lyrics_urls_or_upstream_messages() {
    let data = reply(
        json!({"code":0,"lyric":"private lyrics","authst":"private credential","body":{"song":{"list":[{"name":"private keyword"}]}},"midurlinfo":[{"purl":"song.m4a?vkey=private","uin":"private identity"}]}),
    );
    let safe = diagnostics::summary(&data);
    assert_eq!(safe["search_items"], 1);
    assert_eq!(safe["lyric_characters"], 14);
    assert_eq!(safe["audio_url_present"], true);
    assert!(!safe.to_string().contains("private"));
    assert_eq!(
        diagnostics::kind("[network] private upstream error"),
        "network"
    );
    assert_eq!(diagnostics::kind("raw private upstream error"), "unknown");
}

#[test]
fn empty_search_retries_once_then_reports_ambiguous_restriction() {
    tauri::async_runtime::block_on(async {
        let count = AtomicUsize::new(0);
        let error = search_with(|signing| {
            let attempt = count.fetch_add(1, Ordering::SeqCst);
            assert_eq!(signing == Signing::LegacyZzb, attempt == 1);
            async { Ok(reply(json!({"body":{"song":{"list":[]}}}))) }
        })
        .await
        .err()
        .unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 2);
        assert!(error.starts_with("[upstream_rejected]"));
        assert!(error.contains("暂无匹配或接口/签名受限"));
    });
}

#[test]
fn search_stops_on_network_auth_or_format_errors_and_accepts_signature_recovery() {
    tauri::async_runtime::block_on(async {
        for kind in ["network", "timeout", "auth_required", "invalid_response"] {
            let count = AtomicUsize::new(0);
            assert!(search_with(|_| {
                count.fetch_add(1, Ordering::SeqCst);
                async { Err(response::error(kind, "test")) }
            })
            .await
            .is_err());
            assert_eq!(count.load(Ordering::SeqCst), 1);
        }
        let count = AtomicUsize::new(0);
        let rows = search_with(|_| {
            let attempt = count.fetch_add(1, Ordering::SeqCst);
            async move {
                if attempt == 0 {
                    Err(response::error("upstream_rejected", "test"))
                } else {
                    Ok(search_reply())
                }
            }
        })
        .await
        .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(count.load(Ordering::SeqCst), 2);
    });
}

#[test]
fn unavailable_vkey_retries_once_and_cannot_loop_or_return_empty() {
    tauri::async_runtime::block_on(async {
        let count = AtomicUsize::new(0);
        let error = play_with("0039MnYb0qxYhV", |_| {
            count.fetch_add(1, Ordering::SeqCst);
            async { Ok(playback(json!(""))) }
        })
        .await
        .unwrap_err();
        assert_eq!(count.load(Ordering::SeqCst), 2);
        assert!(error.starts_with("[unavailable]"));
    });
}

#[test]
fn vkey_service_rejection_retains_code_and_explicit_playback_notice() {
    tauri::async_runtime::block_on(async {
        let data = json!({"code":0,"req_0":{"code":104009}});
        let error = play_with("mid", |_| async {
            response::payload(&data).map(|_| data.clone())
        })
        .await
        .unwrap_err();
        assert!(error.starts_with("[service]"));
        assert!(error.contains("104009"));
        assert!(error.contains("未取得完整播放地址，请在官方平台查看歌曲权限或稍后重试"));
    });
}

// The real shared reqwest client exercises body reads, status handling and future disposal.
fn server(
    status: u16,
    body: impl Into<String>,
    delay: Duration,
) -> (String, Arc<AtomicBool>, std::thread::JoinHandle<()>) {
    let body = body.into();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/fixture", listener.local_addr().unwrap());
    let accepted = Arc::new(AtomicBool::new(false));
    let mark = accepted.clone();
    let thread = std::thread::spawn(move || {
        listener.set_nonblocking(true).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        let mut stream = loop {
            match listener.accept() {
                Ok((stream, _)) => break stream,
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    assert!(std::time::Instant::now() < deadline);
                    std::thread::sleep(Duration::from_millis(5));
                }
                Err(error) => panic!("{error}"),
            }
        };
        stream.set_nonblocking(false).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut length = 0;
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" {
                break;
            }
            if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                length = value.trim().parse().unwrap();
            }
        }
        let mut request = vec![0; length];
        reader.read_exact(&mut request).unwrap();
        mark.store(true, Ordering::SeqCst);
        let _=write!(stream,"HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len());
        let _ = stream.flush();
        std::thread::sleep(delay);
        let _ = stream.write_all(body.as_bytes());
    });
    (url, accepted, thread)
}

#[test]
fn transport_rejects_http_and_non_json_errors_without_echoing_payloads() {
    tauri::async_runtime::block_on(async {
        for (status, body, kind) in [
            (429, "private service detail", "upstream_rejected"),
            (
                200,
                "<html>private sign challenge</html>",
                "invalid_response",
            ),
        ] {
            let (url, _, thread) = server(status, body, Duration::ZERO);
            let error =
                request::execute(crate::music::http::mclient().unwrap().post(url).body("{}"))
                    .await
                    .unwrap_err();
            assert!(error.starts_with(&format!("[{kind}]")));
            assert!(!error.contains("private"));
            thread.join().unwrap();
        }
    });
}

#[test]
fn transport_timeout_includes_slow_body_and_limits_size() {
    tauri::async_runtime::block_on(async {
        let (url, _, thread) = server(200, "{}", Duration::from_millis(150));
        let error = request::execute(
            crate::music::http::mclient()
                .unwrap()
                .post(url)
                .body("{}")
                .timeout(Duration::from_millis(50)),
        )
        .await
        .unwrap_err();
        assert!(error.starts_with("[timeout]"));
        thread.join().unwrap();
        let (url, _, thread) = server(200, "x".repeat(2 * 1024 * 1024 + 1), Duration::ZERO);
        let error = request::execute(crate::music::http::mclient().unwrap().post(url).body("{}"))
            .await
            .unwrap_err();
        assert!(error.starts_with("[invalid_response]"));
        assert!(error.contains("大小限制"));
        thread.join().unwrap();
    });
}

#[test]
fn existing_request_id_cancels_live_transport_and_allows_reuse() {
    tauri::async_runtime::block_on(async {
        let (url, accepted, thread) = server(200, "{}", Duration::from_millis(200));
        let requests = crate::requests::Requests::default();
        let task = requests.run("qq-test", Some("qq-request".into()), async {
            request::execute(crate::music::http::mclient().unwrap().post(url).body("{}"))
                .await
                .map(|_| ())
        });
        futures_util::pin_mut!(task);
        assert!(futures_util::poll!(&mut task).is_pending());
        for _ in 0..100 {
            if accepted.load(Ordering::SeqCst) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
            assert!(futures_util::poll!(&mut task).is_pending());
        }
        assert!(accepted.load(Ordering::SeqCst));
        requests.cancel("qq-test", "qq-request").unwrap();
        assert_eq!(task.await.unwrap_err(), "请求已取消");
        assert_eq!(
            requests
                .run("qq-test", Some("qq-request".into()), async { Ok(42) })
                .await
                .unwrap(),
            42
        );
        thread.join().unwrap();
    });
}

#[test]
fn total_budget_caps_pending_work() {
    tauri::async_runtime::block_on(async {
        assert_eq!(TOTAL_BUDGET, Duration::from_secs(12));
        let error = budget::<()>(Operation::Vkey, futures_util::future::pending())
            .await
            .unwrap_err();
        assert!(error.starts_with("[timeout]"));
    });
}

#[test]
#[ignore = "Explicit anonymous official-network smoke; no stored account or personal data"]
fn live_anonymous_gateway_smoke() {
    tauri::async_runtime::block_on(async {
        let search = budget(
            Operation::Search,
            search_with(|signing| {
                request::call(
                    Operation::Search,
                    json!({"query":"晴天","page_num":1,"num_per_page":2,"search_type":0}),
                    None,
                    signing,
                )
            }),
        )
        .await;
        println!(
            "[qqmusic.smoke] search={}",
            match &search {
                Ok(rows) => format!("items:{}", rows.len()),
                Err(error) => diagnostics::kind(error).into(),
            }
        );
        if let Err(error) = search {
            assert!(
                error.starts_with("[upstream_rejected]"),
                "unexpected search category: {}",
                diagnostics::kind(&error)
            );
        }
        let lyrics = request::call(
            Operation::Lyric,
            json!({"songMid":"0039MnYb0qxYhV"}),
            None,
            Signing::Unsigned,
        )
        .await
        .unwrap();
        let lrc = response::lyric(&lyrics).unwrap();
        assert!(!lrc.is_empty());
        println!("[qqmusic.smoke] lyric_characters={}", lrc.len());
        let url=budget(Operation::Vkey,play_with("0039MnYb0qxYhV",|signing|request::call(Operation::Vkey,json!({"guid":"1234567890","songmid":["0039MnYb0qxYhV"],"songtype":[0],"uin":"0","loginflag":0,"platform":"20"}),None,signing))).await;
        println!(
            "[qqmusic.smoke] vkey={}",
            match &url {
                Ok(_) => "url_present",
                Err(error) => diagnostics::kind(error),
            }
        );
        if let Err(error) = url {
            if diagnostics::kind(&error) == "service" {
                assert!(error.contains("104009"));
                assert!(error.contains("未取得完整播放地址，请在官方平台查看歌曲权限或稍后重试"));
            } else {
                assert!(["unavailable", "upstream_rejected", "auth_required"]
                    .contains(&diagnostics::kind(&error)));
            }
        }
        let account = request::call(Operation::Account, json!({}), None, Signing::Unsigned)
            .await
            .unwrap_err();
        assert!(account.starts_with("[auth_required]"));
    });
}
#[test]
fn search_suggestions_fallback_accepts_gateway_failures_but_not_cancellation_or_storage() {
    for kind in [
        "timeout",
        "network",
        "service",
        "invalid_response",
        "auth_required",
        "upstream_rejected",
    ] {
        assert!(super::search_can_fallback(&format!("[{kind}] test")));
    }
    for kind in ["cancelled", "storage", "permission"] {
        assert!(!super::search_can_fallback(&format!("[{kind}] test")));
    }
}
